// The side panel's local engines, the app's side (docs/decisions/20261129-chrome-local-engines.md): the pair socket
// (common/chrome-pair.ts) hands over an `engine.*` connection from an allowed extension origin; this answers
// `engine.status` with one line, and runs `engine.run` as the person's own `claude` or `codex`, streaming its events
// on the same connection until it ends, `engine.cancel` comes, or the connection closes (the panel went away).
//
// What it never does: run any other program, pass the person's words or the page in argv (stdin only), use a shell,
// or hold a Trina token (the CLIs use their own sign-in and their own Trina AX MCP connection; `explicitMcp` exists for
// tests only and main.ts never sets it). No Electron import (tests drive it directly).
import { execFile, spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type net from 'node:net'
import { LOCAL_ENGINE_LINE_MAX, LocalEngineRequest, localEnginePrompt, type LocalEngineEvent, type LocalEngineId, type LocalEngineMcp, type LocalEngineStatus, type LocalRunError } from '@mycel/shared/local-engine'
import { claudeMcpFrom, codexMcpFrom, ENGINE_PROGRAM, EngineReader, engineArgs, engineSearchDirs, type ExplicitMcp } from '../common/local-engine'
import { defaultSearchPath, envFor } from '../common/local-apps'

export interface LocalEnginesDeps {
  /** the app's data folder: the CLIs' working folders are under it */
  userData: string
  home?: string
  /** tests: where the programs are looked for (default: PATH, the app's usual places and the CLIs' own) */
  searchPath?: () => string[]
  /** tests: another way to start the programs (the same argument list, never a shell) */
  spawn?: typeof nodeSpawn
  /** tests only: a Trina AX MCP server named directly instead of the CLI's own list */
  explicitMcp?: (engine: LocalEngineId, origin: string) => ExplicitMcp | null
  log?: (msg: string, detail?: unknown) => void
  /** at most this many runs at once (default 2) */
  maxRuns?: number
  /** a run ends after this long (default 15 minutes) */
  runMs?: number
}

const STATUS_TTL_MS = 5 * 60_000
const STATUS_RETRY_MS = 20_000
const CHECK_MS = 20_000
const KILL_GRACE_MS = 3000
const TEXT_CHUNK = 16_000

interface Found { status: LocalEngineStatus; bin?: string; mcpUrl?: string; at: number }

/** run a CLI with fixed arguments, no shell, a time limit; its output (null: it did not start or timed out) */
function check(bin: string, args: string[], env: NodeJS.ProcessEnv, cwd: string): Promise<{ code: number; out: string } | null> {
  return new Promise((resolve) => {
    try {
      execFile(bin, args, { env, cwd, timeout: CHECK_MS, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout) => {
        const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1) : 0
        if (err && (err as { killed?: boolean }).killed) return resolve(null)
        resolve({ code, out: String(stdout ?? '') })
      })
    } catch { resolve(null) }
  })
}

export class LocalEngines {
  private cache = new Map<string, Found>()
  private pending = new Map<string, Promise<Found>>()
  private runs = new Map<string, { child: ChildProcessWithoutNullStreams; stop: (why: 'stopped' | 'too_long') => void }>()
  private readonly home: string

  constructor(private d: LocalEnginesDeps) { this.home = d.home ?? os.homedir() }

  private dirs(): string[] { return engineSearchDirs(this.home, this.d.searchPath ? this.d.searchPath() : defaultSearchPath()) }
  /** the CLIs' environment: the app's without Electron's, a PATH with their folders and the system's (they run git,
   * node and the system's tools themselves) */
  private env(extra: Record<string, string> = {}): NodeJS.ProcessEnv { return envFor(extra, [...new Set([...this.dirs(), '/usr/bin', '/bin', '/usr/sbin', '/sbin'])]) }
  private workDir(engine: LocalEngineId): string {
    const dir = path.join(this.d.userData, 'local-engine', engine)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    return dir
  }

  /** the program, as an executable file in the search folders (never a name the extension sent) */
  find(engine: LocalEngineId): string | null {
    const name = ENGINE_PROGRAM[engine]
    for (const dir of this.dirs()) {
      if (!path.isAbsolute(dir)) continue
      const p = path.join(dir, name)
      try {
        const real = fs.realpathSync(p)
        if (!fs.statSync(real).isFile()) continue
        fs.accessSync(real, fs.constants.X_OK)
        return p
      } catch { /* not here */ }
    }
    return null
  }

  /** installed, signed in, and this team's Trina AX MCP in the CLI's own list (cached a few minutes) */
  status(engine: LocalEngineId, origin: string, fresh = false): Promise<Found> {
    const key = `${engine} ${origin}`
    const c = this.cache.get(key)
    if (!fresh && c && Date.now() - c.at < (c.status.ready ? STATUS_TTL_MS : STATUS_RETRY_MS)) return Promise.resolve(c)
    const p = this.pending.get(key)
    if (p) return p
    const run = this.look(engine, origin).then((f) => { this.cache.set(key, f); return f }).finally(() => this.pending.delete(key))
    this.pending.set(key, run)
    return run
  }

  private async look(engine: LocalEngineId, origin: string): Promise<Found> {
    const at = Date.now()
    const base = { type: 'engine.status' as const, engine }
    if (process.platform === 'win32') return { status: { ...base, ready: false, block: 'unsupported' }, at }
    const bin = this.find(engine)
    if (!bin) return { status: { ...base, ready: false, block: 'not_installed' }, at }
    const env = this.env(), cwd = this.workDir(engine)
    const explicit = this.d.explicitMcp?.(engine, origin) ?? null
    const [ver, auth, mcpOut] = await Promise.all([
      check(bin, ['--version'], env, cwd),
      check(bin, engine === 'claude-code' ? ['auth', 'status'] : ['login', 'status'], env, cwd),
      explicit ? Promise.resolve(null) : check(bin, engine === 'claude-code' ? ['mcp', 'list'] : ['mcp', 'list', '--json'], env, cwd),
    ])
    const version = ver?.code === 0 ? ver.out.trim().split('\n')[0]!.slice(0, 80) : undefined
    if (!ver) return { status: { ...base, ready: false, block: 'not_installed' }, at }
    // Claude Code: `auth status` is JSON with loggedIn (an older CLI without it: assume signed in, the run says);
    // Codex: `login status` exits 0 when signed in
    let signedIn = true
    if (engine === 'claude-code') {
      try { if (auth && auth.out.trim().startsWith('{')) signedIn = (JSON.parse(auth.out) as { loggedIn?: unknown }).loggedIn !== false } catch { /* unknown: the run says */ }
    } else signedIn = auth?.code === 0
    if (!signedIn) return { bin, status: { ...base, ready: false, block: 'signed_out', ...(version ? { version } : {}) }, at }
    let mcp: LocalEngineMcp = { state: 'missing' }
    let mcpUrl: string | undefined
    if (explicit) { mcp = { state: 'ready', name: 'trina' }; mcpUrl = explicit.url }
    else if (mcpOut) {
      mcp = engine === 'claude-code' ? claudeMcpFrom(mcpOut.out, origin) : codexMcpFrom(mcpOut.out, origin)
      if (mcp.state !== 'missing') mcpUrl = `${origin}/mcp`
    }
    return { bin, mcpUrl, status: { ...base, ready: true, ...(version ? { version } : {}), mcp }, at }
  }

  /** a connection the pair socket handed over: its first request, then (a run) its further lines */
  handle(c: { origin: string; request: unknown; socket: net.Socket; rest: Buffer }): void {
    const sock = c.socket
    const r = LocalEngineRequest.safeParse(c.request)
    const send = (o: unknown) => { if (!sock.destroyed) sock.write(JSON.stringify(o) + '\n') }
    if (!r.success || r.data.type === 'engine.cancel') { send({ type: 'error', reason: 'refused' }); return void sock.end() }
    if (r.data.type === 'engine.status') {
      const q = r.data
      void this.status(q.engine, q.origin, q.fresh === true).then((f) => { send(f.status); sock.end() }, () => { send({ type: 'error', reason: 'refused' }); sock.end() })
      return
    }
    this.run(r.data, sock, c.rest)
  }

  private run(q: Extract<LocalEngineRequest, { type: 'engine.run' }>, sock: net.Socket, rest: Buffer): void {
    const runId = q.runId
    const send = (e: LocalEngineEvent) => {
      if (sock.destroyed) return
      if (e.type === 'engine.text' && e.text.length > TEXT_CHUNK) {
        for (let i = 0; i < e.text.length; i += TEXT_CHUNK) send({ ...e, text: e.text.slice(i, i + TEXT_CHUNK) })
        return
      }
      const line = JSON.stringify(e)
      if (Buffer.byteLength(line) <= LOCAL_ENGINE_LINE_MAX) sock.write(line + '\n')
    }
    let ended = false
    const end = (status: 'done' | 'error' | 'stopped', o: { sessionId?: string; error?: LocalRunError; detail?: string } = {}) => {
      if (ended) return
      ended = true
      send({ type: 'engine.end', runId, status, ...(o.sessionId ? { sessionId: o.sessionId } : {}), ...(o.error ? { error: o.error } : {}), ...(o.detail ? { detail: o.detail.slice(0, 500) } : {}) })
      sock.end()
    }
    if (this.runs.has(runId)) return end('error', { error: 'bad_request' })
    if (this.runs.size >= (this.d.maxRuns ?? 2)) return end('error', { error: 'busy' })
    // hold the slot while the status is read
    this.runs.set(runId, { child: null as unknown as ChildProcessWithoutNullStreams, stop: () => end('stopped') })
    let gone = false
    sock.on('close', () => { gone = true; this.runs.get(runId)?.stop('stopped') })
    sock.on('error', () => { gone = true; this.runs.get(runId)?.stop('stopped') })
    // further lines: engine.cancel for this run only
    let buf = rest
    const lines = () => {
      for (let i = buf.indexOf(0x0a); i >= 0; i = buf.indexOf(0x0a)) {
        const raw = buf.subarray(0, i).toString('utf8')
        buf = buf.subarray(i + 1)
        let m: unknown
        try { m = JSON.parse(raw) } catch { continue }
        const req = LocalEngineRequest.safeParse((m as { request?: unknown })?.request)
        if (req.success && req.data.type === 'engine.cancel' && req.data.runId === runId) this.runs.get(runId)?.stop('stopped')
      }
      if (buf.length > LOCAL_ENGINE_LINE_MAX) buf = Buffer.alloc(0)
    }
    sock.on('data', (chunk: Buffer) => { buf = Buffer.concat([buf, chunk]); lines() })
    lines()

    void this.status(q.engine, q.origin).then((f) => {
      if (gone || ended) { this.runs.delete(runId); return }
      if (!f.status.ready || !f.bin) {
        this.runs.delete(runId)
        return end('error', { error: f.status.block === 'signed_out' ? 'signed_out' : f.status.block === 'unsupported' ? 'unsupported' : 'not_installed' })
      }
      const mcpReady = f.status.mcp?.state === 'ready'
      const explicit = this.d.explicitMcp?.(q.engine, q.origin) ?? null
      const cwd = this.workDir(q.engine)
      let configFile: string | undefined
      if (explicit && q.engine === 'claude-code') {
        const dir = path.join(this.d.userData, 'local-engine', 'tmp')
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
        configFile = path.join(dir, `${runId}.json`)
        fs.writeFileSync(configFile, JSON.stringify({ mcpServers: { trina: { type: 'http', url: explicit.url, headers: { Authorization: `Bearer ${explicit.token}` } } } }), { mode: 0o600 })
      }
      const { args, env } = engineArgs(q.engine, { ...(q.resume ? { resume: q.resume } : {}), server: mcpReady && f.status.mcp?.state === 'ready' ? f.status.mcp.name : null, explicit: explicit ? { ...explicit, ...(configFile ? { configFile } : {}) } : null })
      const prompt = localEnginePrompt({ text: q.text, ...(q.page ? { page: q.page } : {}), ...(q.profile ? { profile: q.profile } : {}), mcp: mcpReady, resume: !!q.resume })
      let mcpOrigin: string | null = null
      try { mcpOrigin = f.mcpUrl ? new URL(f.mcpUrl).origin : null } catch { mcpOrigin = null }
      const reader = new EngineReader(q.engine, runId, mcpOrigin)
      let child: ChildProcessWithoutNullStreams
      try {
        child = (this.d.spawn ?? nodeSpawn)(f.bin, args, { cwd, env: this.env(env), stdio: 'pipe', detached: true, windowsHide: true, shell: false }) as ChildProcessWithoutNullStreams
      } catch (err) {
        this.runs.delete(runId)
        if (configFile) fs.rmSync(configFile, { force: true })
        this.d.log?.('local engine did not start', { engine: q.engine, err: String((err as Error)?.message ?? err) })
        return end('error', { error: 'failed' })
      }
      let why: 'stopped' | 'too_long' | null = null
      const kill = () => {
        try { if (child.pid) process.kill(-child.pid, 'SIGTERM') } catch { try { child.kill('SIGTERM') } catch { /* gone */ } }
        const t = setTimeout(() => { try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch { /* gone */ } }, KILL_GRACE_MS)
        t.unref?.()
      }
      const timer = setTimeout(() => { why = 'too_long'; kill() }, this.d.runMs ?? 15 * 60_000)
      timer.unref?.()
      this.runs.set(runId, { child, stop: (w) => { if (!why) { why = w; kill() } } })
      if (gone) { why = 'stopped'; kill() }
      let out = ''
      let errTail = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (s: string) => {
        out += s
        for (let i = out.indexOf('\n'); i >= 0; i = out.indexOf('\n')) {
          const line = out.slice(0, i)
          out = out.slice(i + 1)
          for (const e of reader.line(line)) send(e)
        }
        // one line past 8 MB from the CLI: not something we read
        if (out.length > 8 * 1024 * 1024) out = ''
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (s: string) => { errTail = (errTail + s).slice(-2000) })
      child.stdin.on('error', () => { /* the CLI closed stdin early: its exit says why */ })
      child.stdin.end(prompt)
      child.on('error', () => { /* exit follows */ })
      child.on('close', (code) => {
        clearTimeout(timer)
        this.runs.delete(runId)
        if (configFile) fs.rmSync(configFile, { force: true })
        if (out) for (const e of reader.line(out)) send(e)
        const sessionId = reader.sessionId
        if (why === 'stopped') return end('stopped', { ...(sessionId ? { sessionId } : {}) })
        if (why === 'too_long') return end('error', { error: 'too_long', ...(sessionId ? { sessionId } : {}) })
        if (reader.ended?.ok || (code === 0 && !reader.ended)) return end('done', { ...(sessionId ? { sessionId } : {}) })
        const detail = (reader.ended?.detail ?? errTail.trim().split('\n').slice(-3).join('\n')).slice(0, 500)
        const signedOut = /not logged in|log ?in again|please run .*login|invalid api key|unauthori[sz]ed|authentication/i.test(detail)
        this.d.log?.('local engine run failed', { engine: q.engine, code })
        end('error', { error: signedOut ? 'signed_out' : 'failed', ...(sessionId ? { sessionId } : {}), ...(detail ? { detail } : {}) })
      })
    }, () => { this.runs.delete(runId); end('error', { error: 'failed' }) })
  }

  /** the app quits: every run ends */
  stopAll(): void { for (const r of this.runs.values()) r.stop('stopped') }
}
