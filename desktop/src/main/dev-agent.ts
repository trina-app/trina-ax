// Local Claude Code, the app's side (docs/decisions/20261208-dev-mode-local-claude.md; wire: shared/src/api/dev-agent.ts;
// pure parts: common/dev-agent.ts). The team server sends DEVAGENT_RUN_CALL to the window that sent the turn; this starts
// the person's own `claude` (found as the Chrome local engines find it, main/local-engines.ts) in the chat's linked
// folder, with the folder's own settings and CLAUDE.md, and:
// - a loopback server on 127.0.0.1 (a random port, a per-run secret path) that forwards the CLI's model calls to the
//   team's dev proxy route through the team session with the turn's dev token (never in the CLI's environment, argv or
//   on disk), streaming the answer back, and serves the permission prompt tool (MCP over HTTP, one tool `approve`)
//   whose asks go to the team (the card in the chat) and back; and the team's tools (MCP server `mycel_team`), each
//   message forwarded to the turn's MCP route on the team server with the dev token, the answer streamed back
//   (docs/decisions/20261208-local-claude-team-tools.md); the team's context goes in a 0600 file for
//   --append-system-prompt-file, deleted at the end;
// - the CLI's stdout lines to the team in batches (common/dev-agent.ts EventPipe), then its end.
// One run per chat. Stop, the app quitting, the team refusing the events or the backstop end its process group.
// No Electron import (tests drive it directly with a fake `claude` and a fake team).
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { DEV_AGENT_ASK_MAX_MS, DEV_AGENT_ASK_POLL_MS, DEV_AGENT_HEARTBEAT_MS, DEV_PROXY_BODY_MAX, DEV_TEAM_MCP_MAX, DEV_TOKEN_RENEW_MS, DevAgentAskResult, DevAgentRunArgs, DevAgentToken } from '@mycel/shared/api/dev-agent'
import type { AppBrowserResult } from '@mycel/shared/api/browser-app'
import { answerHeaders, approvalText, cliVersionOf, devAgentArgs, devAgentEnv, devMcpConfig, devProxyTarget, editInFolder, EventPipe, forwarderRoute, forwardHeaders, hasAppendFileFlag, hasEffortFlag, mcpCallResult, mcpStep, sessionIdOf, stdinMessage, teamMcpHeaders, turnPathOk, versionAtLeast, type ApproveArgs, type DevAgentHttp, type EventPipeOptions } from '../common/dev-agent'
import type { EngineLaunch } from '../common/local-engine'
import { REWIND_MIN_CLI } from '@mycel/shared/api/dev-checkpoints'
import { withRewind } from '../common/checkpoints'
import { rewindFlagOk, type DevAgentCheckpointHooks } from './dev-checkpoints'

/** what the runner needs of main/local-engines.ts (the same search, environment, checks and stop as the Chrome engines) */
export interface DevAgentEngines {
  locate(engine: 'claude-code'): Promise<{ program: string; launch: EngineLaunch } | { program: string; refused: string } | null>
  env(): NodeJS.ProcessEnv
  check(l: EngineLaunch, args: string[], env: NodeJS.ProcessEnv, cwd: string): Promise<{ code: number; out: string } | null>
  endTree(child: { pid?: number; kill: (s?: NodeJS.Signals) => boolean }, hard: boolean): void
}

export interface DevAgentDeps {
  /** the app's data folder: the run's MCP config file is written under it (0600) and deleted at the end */
  userData: string
  engines: DevAgentEngines
  spawn?: typeof nodeSpawn
  platform?: string
  log?: (msg: string, detail?: unknown) => void
  /** a run ends after this long (default 2 hours) */
  backstopMs?: number
  /** tests: the event batches' timing */
  pipe?: EventPipeOptions
  /** tests: an ask's whole wait (default DEV_AGENT_ASK_MAX_MS and a little) */
  askMaxMs?: number
  /** tests: how long a run call waits for the chat's ending run (default DEV_AGENT_ENDING_WAIT_MS) */
  endingWaitMs?: number
  /** tests: the heartbeat (default DEV_AGENT_HEARTBEAT_MS) and the token's renewal (default DEV_TOKEN_RENEW_MS) */
  heartbeatMs?: number
  renewMs?: number
  /** the folder's checkpoints before and after each run (main/dev-checkpoints.ts) */
  checkpoints?: DevAgentCheckpointHooks
}

/** the call's context the window checked: the team, the person signed in (never ids from the call), the chat's folder */
export interface DevAgentContext {
  http: DevAgentHttp
  folder: { folder: string } | { no: 'no_folder' | 'refused_folder' }
}

interface Run {
  turnId: string
  chatId: string
  /** the chat's folder by its real path (Auto-edit's edits inside it run without a card: common/dev-agent.ts editInFolder) */
  folder: string
  /** the turn's dev token now (renewed while the CLI runs) */
  token: string
  child: ChildProcessWithoutNullStreams | null
  server: http.Server | null
  mcpFile: string | null
  /** the team context's file (--append-system-prompt-file), deleted at the end */
  contextFile: string | null
  aborts: Set<AbortController>
  stopped: string | null
  ended: boolean
  timer: ReturnType<typeof setTimeout> | null
  /** the heartbeat and the token's renewal */
  beat: ReturnType<typeof setInterval> | null
  renew: ReturnType<typeof setTimeout> | null
  /** the CLI has exited: what is left is its checkpoint and its end to the team (a next run of the chat waits for it) */
  closed: boolean
  /** resolved when the run is gone (cleanup) */
  gone: Promise<void>
  release: () => void
}

const STDERR_KEEP = 4000
/** A run call for a chat whose last run is ending (its CLI exited, or Stop or the team ended it) waits this long for that
 * end before it is busy: the team ends the turn when it takes the end (or at once on Stop) and then sends the next
 * waiting message (server/src/chat/send-queue.ts), while the app still writes the checkpoint and ends the process. */
export const DEV_AGENT_ENDING_WAIT_MS = 15_000
/** the per-run files under <userData>/dev-agent (written below with these names) */
export const STALE_RUN_FILE = /^(mcp-[0-9a-f]{16}\.json|context-[0-9a-f]{16}\.md)$/
const NO = {
  no_claude: 'no_claude: Claude Code (`claude`) is not installed on this computer, or the app cannot find it. Install it, then send again.',
  no_folder: 'no_folder: This chat has no folder linked on this computer. Link a folder to the chat first.',
  refused_folder: 'refused_folder: The folder linked to this chat is the home folder, a drive or app data; Local Claude Code does not run there. Link a project folder.',
  busy: 'busy: Local Claude Code is already running in this chat on this computer.',
}

export class DevAgent {
  private runs = new Map<string, Run>()
  /** calls waiting for the chat's ending run (chatFree), by turn: a Stop during the wait marks them (review of #1284) */
  private waiting = new Map<string, { stopped: string | null }>()
  /** the app quits: a waiting call starts nothing */
  private quitting = false
  /** Windows: no process groups; the program's PID tree is ended (local-engines endTree) */
  private helpCache = new Map<string, { effort: boolean; appendFile: boolean }>()
  constructor(private d: DevAgentDeps) { this.sweep() }

  /** At start (no run yet): the run files a crash left behind (an MCP config naming a dead loopback's secret path, the
   * team context), only names this runner writes */
  private sweep() {
    const dir = path.join(this.d.userData, 'dev-agent')
    let names: string[] = []
    try { names = fs.readdirSync(dir) } catch { return }
    for (const n of names) if (STALE_RUN_FILE.test(n)) { try { fs.rmSync(path.join(dir, n), { force: true }) } catch {} }
  }

  private win() { return (this.d.platform ?? process.platform) === 'win32' }
  private log(msg: string, detail?: unknown) { this.d.log?.(msg, detail) }

  /** runs now (tests, quitting) */
  get running(): number { return this.runs.size }

  /** DEVAGENT_RUN_CALL: start the CLI, or say why not. Answers once it started (or did not); the run goes on. */
  async run(callId: string, raw: Record<string, unknown>, ctx: DevAgentContext): Promise<AppBrowserResult> {
    const fail = (error: string): AppBrowserResult => ({ callId, ok: false, content: [], error })
    const p = DevAgentRunArgs.safeParse(raw)
    if (!p.success) return fail('bad_call: Malformed Local Claude Code call.')
    let a = p.data
    if (!turnPathOk(a.eventsPath, a.turnId, 'events') || !turnPathOk(a.askPath, a.turnId, 'ask') || (a.tokenPath !== undefined && !turnPathOk(a.tokenPath, a.turnId, 'token')) || (a.mcpPath !== undefined && !turnPathOk(a.mcpPath, a.turnId, 'mcp'))) return fail('bad_call: Unexpected paths.')
    if (this.runs.has(a.turnId) || this.waiting.has(a.turnId)) return fail(NO.busy)
    if (this.quitting) return fail('stopped: Stopped.')
    // the chat's last run still ending (a message that waited during it goes now): its end first; one still working: busy.
    // The call is known while it waits, so a Stop of its turn is not lost (stop() marks it)
    const wait = { stopped: null as string | null }
    this.waiting.set(a.turnId, wait)
    let free: boolean
    try { free = await this.chatFree(a.chatId) } finally { this.waiting.delete(a.turnId) }
    if (wait.stopped || this.quitting) return fail('stopped: Stopped.')
    // looked at again with no await before the slot is taken: two calls woken by one end never both start
    if (!free || [...this.runs.values()].some((r) => r.chatId === a.chatId)) return fail(NO.busy)
    let release = () => {}
    const gone = new Promise<void>((ok) => { release = ok })
    const run: Run = { turnId: a.turnId, chatId: a.chatId, folder: '', token: a.token, child: null, server: null, mcpFile: null, contextFile: null, aborts: new Set(), stopped: null, ended: false, timer: null, beat: null, renew: null, closed: false, gone, release }
    // the chat's slot is taken from here (a second call waits for none of this)
    this.runs.set(a.turnId, run)
    try {
      if ('no' in ctx.folder) return this.release(run, fail(NO[ctx.folder.no]))
      const cwd = ctx.folder.folder
      try { run.folder = fs.realpathSync(cwd) } catch { return this.release(run, fail(NO.no_folder)) }
      const found = await this.d.engines.locate('claude-code')
      if (!found) return this.release(run, fail(NO.no_claude))
      if ('refused' in found) return this.release(run, fail(`no_claude: ${found.refused}`.slice(0, 500)))
      const baseEnv = this.d.engines.env()
      const ver = await this.d.engines.check(found.launch, ['--version'], baseEnv, cwd)
      const cliVersion = ver && ver.code === 0 ? cliVersionOf(ver.out) : null
      if (!cliVersion) return this.release(run, fail(NO.no_claude))
      if (!versionAtLeast(cliVersion, a.minCliVersion)) return this.release(run, fail(`cli_too_old: Claude Code ${cliVersion} is older than ${a.minCliVersion}. Update it (claude update), then send again.`))
      if (run.stopped) return this.release(run, fail('stopped: Stopped.'))
      const flags = a.effort || a.teamContext ? await this.helpFlags(found.launch, found.program, cliVersion, baseEnv, cwd) : { effort: false, appendFile: false }
      const effortFlag = !!a.effort && flags.effort
      // undone turns: the CLI's conversation is cut back (common/checkpoints.ts withRewind); then the folder's checkpoint
      const cut = !!a.rewind?.at && !!a.resume && versionAtLeast(cliVersion, REWIND_MIN_CLI) && await rewindFlagOk({ spawn: this.d.spawn ?? nodeSpawn, file: found.launch.file, pre: found.launch.pre, env: devAgentEnv(baseEnv, 'http://127.0.0.1:9'), cwd, key: `${found.program} ${cliVersion}` })
      const rw = withRewind(a, cut)
      a = rw.a
      // (one run or Undo per folder at a time, any chat: busy)
      if (this.d.checkpoints) {
        if (this.d.checkpoints.busyFolder(run.folder)) return this.release(run, fail(NO.busy))
        await this.d.checkpoints.before(a.turnId, a.chatId, run.folder)
        if (run.stopped) return this.release(run, fail('stopped: Stopped.'))
      }

      // the loopback server: the forwarder and the approve tool, under one secret path
      const secret = randomBytes(24).toString('base64url')
      const server = http.createServer((req, res) => { void this.serve(run, a, ctx.http, secret, req, res) })
      server.requestTimeout = 0
      server.headersTimeout = 60_000
      run.server = server
      const port = await new Promise<number>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port))
      })
      const dir = path.join(this.d.userData, 'dev-agent')
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      run.mcpFile = path.join(dir, `mcp-${randomBytes(8).toString('hex')}.json`)
      const teamTools = !!a.mcpPath
      fs.writeFileSync(run.mcpFile, devMcpConfig(port, secret, teamTools), { mode: 0o600, flag: 'wx' })
      // the team's context (company profile, team skills, connected services) after the CLI's own instructions and the
      // folder's CLAUDE.md; only where this CLI takes it from a file
      if (a.teamContext && flags.appendFile) {
        run.contextFile = path.join(dir, `context-${randomBytes(8).toString('hex')}.md`)
        fs.writeFileSync(run.contextFile, a.teamContext, { mode: 0o600, flag: 'wx' })
      }

      const args = [...devAgentArgs({ mode: a.mode, model: a.model, effort: a.effort, resume: a.resume, mcpConfig: run.mcpFile, effortFlag, teamTools, contextFile: run.contextFile }), ...rw.extra]
      const env = devAgentEnv(baseEnv, `http://127.0.0.1:${port}/${secret}`)
      const child = (this.d.spawn ?? nodeSpawn)(found.launch.file, [...found.launch.pre, ...args], { cwd, env, stdio: 'pipe', detached: !this.win(), windowsHide: true, shell: false }) as ChildProcessWithoutNullStreams
      run.child = child
      const spawned = await new Promise<Error | null>((resolve) => { child.once('spawn', () => resolve(null)); child.once('error', (e) => resolve(e)) })
      if (spawned) { this.log('local claude did not start', String(spawned)); return this.release(run, fail(NO.no_claude)) }
      if (run.stopped) { this.d.engines.endTree(child, true); return this.release(run, fail('stopped: Stopped.')) }
      this.follow(run, a, ctx.http, child, cliVersion)
      return { callId, ok: true, content: [], devagent: { started: true, cliVersion } }
    } catch (err) {
      this.log('local claude not started', String(err))
      return this.release(run, fail('failed: Local Claude Code could not start.'))
    }
  }

  /** No run of the chat, after waiting (at most endingWaitMs) for one that is ending; false: one still works, or its end
   * did not come in time. (Another call may take the chat while this one waits: it is looked at again.) */
  private async chatFree(chatId: string): Promise<boolean> {
    const deadline = Date.now() + (this.d.endingWaitMs ?? DEV_AGENT_ENDING_WAIT_MS)
    for (;;) {
      const prev = [...this.runs.values()].find((r) => r.chatId === chatId)
      if (!prev) return true
      const left = deadline - Date.now()
      if (!(prev.closed || prev.stopped) || left <= 0) return false
      let t: ReturnType<typeof setTimeout> | undefined
      await Promise.race([prev.gone, new Promise<void>((ok) => { t = setTimeout(ok, left) })])
      clearTimeout(t)
    }
  }

  /** DEVAGENT_STOP_CALL: end the run's process group (its end still goes to the team). false: no such run. */
  stop(turnId: string, why = 'stopped'): boolean {
    const w = this.waiting.get(turnId)
    if (w) { w.stopped ??= why; return true }
    const run = this.runs.get(turnId)
    if (!run) return false
    if (!run.stopped) run.stopped = why
    if (run.child) this.d.engines.endTree(run.child, false)
    return true
  }

  /** the app quits: every run ends at once */
  stopAll() {
    this.quitting = true
    for (const w of this.waiting.values()) w.stopped ??= 'app quit'
    for (const run of [...this.runs.values()]) {
      run.stopped ??= 'app quit'
      if (run.child) this.d.engines.endTree(run.child, true)
      this.cleanup(run)
    }
  }

  private release(run: Run, r: AppBrowserResult): AppBrowserResult {
    this.cleanup(run)
    return r
  }

  private cleanup(run: Run) {
    run.ended = true
    if (run.timer) clearTimeout(run.timer)
    if (run.beat) clearInterval(run.beat)
    if (run.renew) clearTimeout(run.renew)
    for (const c of run.aborts) c.abort()
    run.aborts.clear()
    if (run.server) { try { run.server.closeAllConnections(); run.server.close() } catch {} run.server = null }
    if (run.mcpFile) { try { fs.rmSync(run.mcpFile, { force: true }) } catch {} run.mcpFile = null }
    if (run.contextFile) { try { fs.rmSync(run.contextFile, { force: true }) } catch {} run.contextFile = null }
    if (this.runs.get(run.turnId) === run) this.runs.delete(run.turnId)
    this.d.checkpoints?.drop(run.turnId)
    run.release()
  }

  /** what this CLI's --help names: --effort, --append-system-prompt-file (kept per program and version) */
  private async helpFlags(l: EngineLaunch, program: string, version: string, env: NodeJS.ProcessEnv, cwd: string): Promise<{ effort: boolean; appendFile: boolean }> {
    const key = `${program} ${version}`
    const c = this.helpCache.get(key)
    if (c !== undefined) return c
    const help = await this.d.engines.check(l, ['--help'], env, cwd)
    const ok = { effort: !!help && hasEffortFlag(help.out), appendFile: !!help && hasAppendFileFlag(help.out) }
    if (help) this.helpCache.set(key, ok)
    return ok
  }

  /** the started CLI: the message on stdin, its lines to the team, its end */
  private follow(run: Run, a: DevAgentRunArgs, team: DevAgentHttp, child: ChildProcessWithoutNullStreams, cliVersion: string) {
    const pipe = new EventPipe(async (body) => {
      const c = new AbortController()
      run.aborts.add(c)
      const t = setTimeout(() => c.abort(), 60_000)
      try {
        const res = await team.post(a.eventsPath, JSON.stringify(body), { 'content-type': 'application/json', accept: 'application/json' }, c.signal)
        let json: unknown = null
        try { json = await res.json() } catch {}
        return { status: res.status, body: json }
      } finally { clearTimeout(t); run.aborts.delete(c) }
    }, { ...this.d.pipe, onGone: (why) => { this.log('local claude events refused', why); this.stop(run.turnId, 'the team server ended the turn') } })
    let sessionId: string | undefined
    const dec = new StringDecoder('utf8')
    let buf = ''
    const take = (s: string) => {
      buf += s
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '')
        buf = buf.slice(i + 1)
        if (!line.trim()) continue
        sessionId = sessionIdOf(line) ?? sessionId
        pipe.line(line)
      }
    }
    child.stdout.on('data', (d: Buffer) => take(dec.write(d)))
    let errTail = ''
    child.stderr.on('data', (d: Buffer) => { errTail = (errTail + d.toString('utf8')).slice(-STDERR_KEEP) })
    child.stdin.on('error', () => {})
    // the message, then stdin closes: the CLI ends after this one turn. A message typed meanwhile waits on the team server
    // and comes as the next run (docs/decisions/20261209-local-claude-steer.md: a line written into a running CLI joins
    // its turn only at a tool boundary; during the final answer it becomes a second turn of the CLI)
    child.stdin.end(stdinMessage(a.message))
    run.timer = setTimeout(() => this.stop(run.turnId, 'too long'), this.d.backstopMs ?? 2 * 60 * 60_000)
    run.timer.unref?.()
    // while the process lives: a heartbeat (a long silent command is not a stalled turn) and a fresh dev token before
    // this one ends
    run.beat = setInterval(() => pipe.beat(), this.d.heartbeatMs ?? DEV_AGENT_HEARTBEAT_MS)
    run.beat.unref?.()
    if (a.tokenPath) this.scheduleRenew(run, a.tokenPath, team, this.d.renewMs ?? DEV_TOKEN_RENEW_MS)
    child.once('close', (code, signal) => {
      run.closed = true
      if (run.beat) { clearInterval(run.beat); run.beat = null }
      if (run.renew) { clearTimeout(run.renew); run.renew = null }
      take(dec.end() + '\n')
      const tail = errTail.trim().split('\n').slice(-3).join('\n').slice(-480)
      const error = run.stopped ? run.stopped : code !== 0 ? (tail || (signal ? `ended by ${signal}` : `exit ${code ?? '?'}`)) : undefined
      // the folder's checkpoint after the run and what changed go first (main/dev-checkpoints.ts), then the end
      void (this.d.checkpoints?.after(run.turnId, team).catch(() => {}) ?? Promise.resolve()).then(() => pipe.end({ exitCode: code, ...(sessionId ? { sessionId } : {}), cliVersion, ...(error ? { error: error.slice(0, 500) } : {}) }))
        .catch(() => {})
        .finally(() => this.cleanup(run))
    })
  }

  /** A fresh dev token from the team in `ms` (POST tokenPath); a failed try tries again in 30 s (the old token still
   * works until its end, and a turn the team ended refuses the events anyway). */
  private scheduleRenew(run: Run, tokenPath: string, team: DevAgentHttp, ms: number) {
    run.renew = setTimeout(async () => {
      run.renew = null
      if (run.ended || run.stopped) return
      const c = new AbortController()
      run.aborts.add(c)
      const t = setTimeout(() => c.abort(), 30_000)
      let next = Math.min(ms, 30_000)
      try {
        const res = await team.post(tokenPath, '{}', { 'content-type': 'application/json', accept: 'application/json' }, c.signal)
        const r = res.ok ? DevAgentToken.safeParse(await res.json().catch(() => null)) : null
        if (r?.success) { run.token = r.data.token; next = ms }
        else this.log('local claude token not renewed', res.status)
      } catch (err) { this.log('local claude token not renewed', String(err).slice(0, 200)) } finally { clearTimeout(t); run.aborts.delete(c) }
      if (!run.ended && !run.stopped) this.scheduleRenew(run, tokenPath, team, next)
    }, ms)
    run.renew.unref?.()
  }

  /** one request on the run's loopback server */
  private async serve(run: Run, a: DevAgentRunArgs, team: DevAgentHttp, secret: string, req: http.IncomingMessage, res: http.ServerResponse) {
    const notFound = () => { if (!res.headersSent) res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found') }
    const r = forwarderRoute(req.method, req.url, secret)
    // a browser page never reaches it (it sends an Origin); only the CLI does
    if (!r || req.headers.origin || run.ended) { req.resume(); return notFound() }
    // (the team's tools only when the team named their route for this turn)
    if (r.route === 'team-mcp' && !a.mcpPath) { req.resume(); return notFound() }
    const body = await readBody(req, r.route === 'mcp' ? 1024 * 1024 : r.route === 'team-mcp' ? DEV_TEAM_MCP_MAX : DEV_PROXY_BODY_MAX)
    if (!body) { if (!res.headersSent) res.writeHead(413); return res.end() }
    if (r.route === 'mcp') return this.mcp(run, a, team, body, res)
    const c = new AbortController()
    run.aborts.add(c)
    res.on('close', () => { if (!res.writableFinished) c.abort() })
    try {
      // a model call to the dev proxy route, or an MCP message to the turn's team tools: either way the team session and
      // the turn's dev token, the answer streamed back as it comes
      const up = r.route === 'team-mcp'
        ? await team.post(a.mcpPath!, body, teamMcpHeaders(req.headers, run.token), c.signal)
        : await team.post(devProxyTarget(a.proxyPath, r.route, r.search), body, forwardHeaders(req.headers, run.token), c.signal)
      res.writeHead(up.status, answerHeaders(up.headers))
      if (up.body) {
        const reader = up.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (!res.write(value)) await new Promise<void>((ok) => { res.once('drain', ok); res.once('close', ok) })
          if (res.destroyed) { void reader.cancel().catch(() => {}); break }
        }
      }
      res.end()
    } catch (err) {
      this.log('local claude model call not forwarded', String(err).slice(0, 200))
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'The team server could not be reached.' } }))
      } else res.destroy()
    } finally { run.aborts.delete(c) }
  }

  /** the approve tool's JSON-RPC: a tools/call answers as an event stream (a comment now and then while the person
   * decides, so no client timer fires), everything else at once */
  private async mcp(run: Run, a: DevAgentRunArgs, team: DevAgentHttp, body: Buffer, res: http.ServerResponse) {
    let msg: unknown = null
    try { msg = JSON.parse(body.toString('utf8')) } catch {}
    const step = mcpStep(msg)
    if (step.kind === 'accepted') { res.writeHead(202); return res.end() }
    if (step.kind === 'reply') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(step.json)) }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    res.write(': asking\n\n')
    const ping = setInterval(() => res.write(': waiting\n\n'), 15_000)
    try {
      // Auto-edit: an edit inside the chat's folder runs without a card (decided here, where the folder is known); any
      // other call, an edit outside it too, is asked in the chat
      const text = !step.args ? approvalText({ behavior: 'deny', message: 'Malformed permission request.' }, {})
        : a.mode === 'auto-edit' && editInFolder(step.args.tool, step.args.input, run.folder) ? approvalText({ behavior: 'allow' }, step.args.input)
        : await this.ask(run, a, team, step.args)
      res.end(`event: message\ndata: ${JSON.stringify(mcpCallResult(step.id, text))}\n\n`)
    } finally { clearInterval(ping) }
  }

  /** The ask to the team (the card in the chat): `pending` asks again with the same askId; a network error tries
   * again; after DEV_AGENT_ASK_MAX_MS, a refusal or the run's end it is a no. */
  private async ask(run: Run, a: DevAgentRunArgs, team: DevAgentHttp, q: ApproveArgs): Promise<string> {
    const askId = randomBytes(12).toString('base64url')
    const deadline = Date.now() + (this.d.askMaxMs ?? DEV_AGENT_ASK_MAX_MS + 30_000)
    const body = JSON.stringify({ askId, tool: q.tool, input: q.input, ...(q.toolUseId ? { toolUseId: q.toolUseId } : {}) })
    while (!run.ended && !run.stopped && Date.now() < deadline) {
      const c = new AbortController()
      run.aborts.add(c)
      const t = setTimeout(() => c.abort(), DEV_AGENT_ASK_POLL_MS + 20_000)
      try {
        const res = await team.post(a.askPath, body, { 'content-type': 'application/json', accept: 'application/json' }, c.signal)
        if (res.ok) {
          const r = DevAgentAskResult.safeParse(await res.json().catch(() => null))
          if (r.success && r.data.behavior !== 'pending') return approvalText(r.data, q.input)
          if (!r.success) return approvalText({ behavior: 'deny', message: 'The team server gave no answer.' }, q.input)
          continue
        }
        if (res.status !== 429 && res.status < 500) return approvalText({ behavior: 'deny', message: 'The team server did not take the request.' }, q.input)
      } catch { /* the network: try again */ } finally { clearTimeout(t); run.aborts.delete(c) }
      await new Promise((ok) => setTimeout(ok, 1000))
    }
    return approvalText({ behavior: 'deny', message: 'Nobody answered in time, so it did not run.' }, q.input)
  }
}

/** the request's body, or null past `max` bytes */
function readBody(req: http.IncomingMessage, max: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const parts: Buffer[] = []
    let n = 0
    let over = false
    req.on('data', (d: Buffer) => {
      if (over) return
      n += d.length
      if (n > max) { over = true; parts.length = 0; return }
      parts.push(d)
    })
    req.on('end', () => resolve(over ? null : Buffer.concat(parts)))
    req.on('error', () => resolve(null))
  })
}
