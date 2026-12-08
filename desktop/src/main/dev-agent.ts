// Local Claude Code, the app's side (docs/decisions/20261208-dev-mode-local-claude.md; wire: shared/src/api/dev-agent.ts;
// pure parts: common/dev-agent.ts). The team server sends DEVAGENT_RUN_CALL to the window that sent the turn; this starts
// the person's own `claude` (found as the Chrome local engines find it, main/local-engines.ts) in the chat's linked
// folder, with the folder's own settings and CLAUDE.md, and:
// - a loopback server on 127.0.0.1 (a random port, a per-run secret path) that forwards the CLI's model calls to the
//   team's dev proxy route through the team session with the turn's dev token (never in the CLI's environment, argv or
//   on disk), streaming the answer back, and serves the permission prompt tool (MCP over HTTP, one tool `approve`)
//   whose asks go to the team (the card in the chat) and back;
// - the CLI's stdout lines to the team in batches (common/dev-agent.ts EventPipe), then its end.
// One run per chat. Stop, the app quitting, the team refusing the events or the backstop end its process group.
// No Electron import (tests drive it directly with a fake `claude` and a fake team).
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { DEV_AGENT_ASK_MAX_MS, DEV_AGENT_ASK_POLL_MS, DEV_PROXY_BODY_MAX, DevAgentAskResult, DevAgentRunArgs } from '@mycel/shared/api/dev-agent'
import type { AppBrowserResult } from '@mycel/shared/api/browser-app'
import { answerHeaders, approvalText, cliVersionOf, devAgentArgs, devAgentEnv, devMcpConfig, devProxyTarget, EventPipe, forwarderRoute, forwardHeaders, hasEffortFlag, mcpCallResult, mcpStep, sessionIdOf, stdinMessage, turnPathOk, versionAtLeast, type ApproveArgs, type DevAgentHttp, type EventPipeOptions } from '../common/dev-agent'
import type { EngineLaunch } from '../common/local-engine'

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
}

/** the call's context the window checked: the team, the person signed in (never ids from the call), the chat's folder */
export interface DevAgentContext {
  http: DevAgentHttp
  folder: { folder: string } | { no: 'no_folder' | 'refused_folder' }
}

interface Run {
  turnId: string
  chatId: string
  child: ChildProcessWithoutNullStreams | null
  server: http.Server | null
  mcpFile: string | null
  aborts: Set<AbortController>
  stopped: string | null
  ended: boolean
  timer: ReturnType<typeof setTimeout> | null
}

const STDERR_KEEP = 4000
const NO = {
  no_claude: 'no_claude: Claude Code (`claude`) is not installed on this computer, or the app cannot find it. Install it, then send again.',
  no_folder: 'no_folder: This chat has no folder linked on this computer. Link a folder to the chat first.',
  refused_folder: 'refused_folder: The folder linked to this chat is the home folder, a drive or app data; Local Claude Code does not run there. Link a project folder.',
  busy: 'busy: Local Claude Code is already running in this chat on this computer.',
}

export class DevAgent {
  private runs = new Map<string, Run>()
  /** Windows: no process groups; the program's PID tree is ended (local-engines endTree) */
  private effortCache = new Map<string, boolean>()
  constructor(private d: DevAgentDeps) {}

  private win() { return (this.d.platform ?? process.platform) === 'win32' }
  private log(msg: string, detail?: unknown) { this.d.log?.(msg, detail) }

  /** runs now (tests, quitting) */
  get running(): number { return this.runs.size }

  /** DEVAGENT_RUN_CALL: start the CLI, or say why not. Answers once it started (or did not); the run goes on. */
  async run(callId: string, raw: Record<string, unknown>, ctx: DevAgentContext): Promise<AppBrowserResult> {
    const fail = (error: string): AppBrowserResult => ({ callId, ok: false, content: [], error })
    const p = DevAgentRunArgs.safeParse(raw)
    if (!p.success) return fail('bad_call: Malformed Local Claude Code call.')
    const a = p.data
    if (!turnPathOk(a.eventsPath, a.turnId, 'events') || !turnPathOk(a.askPath, a.turnId, 'ask')) return fail('bad_call: Unexpected paths.')
    if ([...this.runs.values()].some((r) => r.chatId === a.chatId) || this.runs.has(a.turnId)) return fail(NO.busy)
    const run: Run = { turnId: a.turnId, chatId: a.chatId, child: null, server: null, mcpFile: null, aborts: new Set(), stopped: null, ended: false, timer: null }
    // the chat's slot is taken from here (a second call waits for none of this)
    this.runs.set(a.turnId, run)
    try {
      if ('no' in ctx.folder) return this.release(run, fail(NO[ctx.folder.no]))
      const cwd = ctx.folder.folder
      const found = await this.d.engines.locate('claude-code')
      if (!found) return this.release(run, fail(NO.no_claude))
      if ('refused' in found) return this.release(run, fail(`no_claude: ${found.refused}`.slice(0, 500)))
      const baseEnv = this.d.engines.env()
      const ver = await this.d.engines.check(found.launch, ['--version'], baseEnv, cwd)
      const cliVersion = ver && ver.code === 0 ? cliVersionOf(ver.out) : null
      if (!cliVersion) return this.release(run, fail(NO.no_claude))
      if (!versionAtLeast(cliVersion, a.minCliVersion)) return this.release(run, fail(`cli_too_old: Claude Code ${cliVersion} is older than ${a.minCliVersion}. Update it (claude update), then send again.`))
      if (run.stopped) return this.release(run, fail('stopped: Stopped.'))
      const effortFlag = a.effort ? await this.effortOk(found.launch, found.program, cliVersion, baseEnv, cwd) : false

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
      fs.writeFileSync(run.mcpFile, devMcpConfig(port, secret), { mode: 0o600, flag: 'wx' })

      const args = devAgentArgs({ mode: a.mode, model: a.model, effort: a.effort, resume: a.resume, mcpConfig: run.mcpFile, effortFlag })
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

  /** DEVAGENT_STOP_CALL: end the run's process group (its end still goes to the team). false: no such run. */
  stop(turnId: string, why = 'stopped'): boolean {
    const run = this.runs.get(turnId)
    if (!run) return false
    if (!run.stopped) run.stopped = why
    if (run.child) this.d.engines.endTree(run.child, false)
    return true
  }

  /** the app quits: every run ends at once */
  stopAll() {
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
    for (const c of run.aborts) c.abort()
    run.aborts.clear()
    if (run.server) { try { run.server.closeAllConnections(); run.server.close() } catch {} run.server = null }
    if (run.mcpFile) { try { fs.rmSync(run.mcpFile, { force: true }) } catch {} run.mcpFile = null }
    if (this.runs.get(run.turnId) === run) this.runs.delete(run.turnId)
  }

  private async effortOk(l: EngineLaunch, program: string, version: string, env: NodeJS.ProcessEnv, cwd: string): Promise<boolean> {
    const key = `${program} ${version}`
    const c = this.effortCache.get(key)
    if (c !== undefined) return c
    const help = await this.d.engines.check(l, ['--help'], env, cwd)
    const ok = !!help && hasEffortFlag(help.out)
    if (help) this.effortCache.set(key, ok)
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
    // the message, then stdin closes: the CLI ends after this one turn (steering mid-turn is for later)
    child.stdin.end(stdinMessage(a.message))
    run.timer = setTimeout(() => this.stop(run.turnId, 'too long'), this.d.backstopMs ?? 2 * 60 * 60_000)
    run.timer.unref?.()
    child.once('close', (code, signal) => {
      take(dec.end() + '\n')
      const tail = errTail.trim().split('\n').slice(-3).join('\n').slice(-480)
      const error = run.stopped ? run.stopped : code !== 0 ? (tail || (signal ? `ended by ${signal}` : `exit ${code ?? '?'}`)) : undefined
      void pipe.end({ exitCode: code, ...(sessionId ? { sessionId } : {}), cliVersion, ...(error ? { error: error.slice(0, 500) } : {}) })
        .catch(() => {})
        .finally(() => this.cleanup(run))
    })
  }

  /** one request on the run's loopback server */
  private async serve(run: Run, a: DevAgentRunArgs, team: DevAgentHttp, secret: string, req: http.IncomingMessage, res: http.ServerResponse) {
    const notFound = () => { if (!res.headersSent) res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found') }
    const r = forwarderRoute(req.method, req.url, secret)
    // a browser page never reaches it (it sends an Origin); only the CLI does
    if (!r || req.headers.origin || run.ended) { req.resume(); return notFound() }
    const body = await readBody(req, r.route === 'mcp' ? 1024 * 1024 : DEV_PROXY_BODY_MAX)
    if (!body) { if (!res.headersSent) res.writeHead(413); return res.end() }
    if (r.route === 'mcp') return this.mcp(run, a, team, body, res)
    const c = new AbortController()
    run.aborts.add(c)
    res.on('close', () => { if (!res.writableFinished) c.abort() })
    try {
      const up = await team.post(devProxyTarget(a.proxyPath, r.route, r.search), body, forwardHeaders(req.headers, a.token), c.signal)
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
      const text = step.args ? await this.ask(run, a, team, step.args) : approvalText({ behavior: 'deny', message: 'Malformed permission request.' }, {})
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
