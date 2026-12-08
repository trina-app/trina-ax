// The side panel's local engines, the app's side (docs/decisions/20261129-chrome-local-engines.md): the pair socket
// (common/chrome-pair.ts) hands over an `engine.*` connection from an allowed extension origin; this answers
// `engine.status` with one line, and runs `engine.run` as the person's own `claude` or `codex`, streaming its events
// on the same connection until it ends, `engine.cancel` comes, or the connection closes (the panel went away).
//
// What it never does: run any other program, pass the person's words or the page in argv (stdin only), use a shell,
// or hold a team token (the CLIs use their own sign-in and their own <app> MCP connection; `explicitMcp` exists for
// tests only and main.ts never sets it). No Electron import (tests drive it directly).
//
// On a Mac, Linux and Windows alike (docs/decisions/20261203-local-engines-winlinux.md). Windows: the CLI is looked for
// with common/programs.ts' rules (full drive-letter folders only, PATHEXT's order, the registry's Path, never a share, a
// POSIX folder or Downloads) and started as an .exe or through its npm shim's node.exe (engineLaunch: never cmd.exe);
// it is not detached (no process groups there) and is stopped with taskkill /T /F by its own PID.
import { execFile, spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type net from 'node:net'
import { LOCAL_ENGINE_LINE_MAX, LocalEngineRequest, localEnginePrompt, type LocalEngineEvent, type LocalEngineId, type LocalEngineMcp, type LocalEngineStatus, type LocalRunError, type LocalSetupError, type LocalSetupResult } from '@mycel/shared/local-engine'
import { claudeMcpFrom, codexApproveConfig, codexMcpFrom, mcpNamesFrom, setupServerName, ENGINE_PROGRAM, EngineReader, engineArgs, engineDataDir, engineLaunch, engineSearchDirs, setupArgs, setupNameOk, type EngineLaunch, type ExplicitMcp } from '../common/local-engine'
import { defaultSearchPath, envFor } from '../common/local-apps'
import { expandWinVars, findProgram, realProgramHost, systemRoot, type ProgramHost } from '../common/programs'

export interface LocalEnginesDeps {
  /** the app's data folder: the CLIs' working folders are under it */
  userData: string
  home?: string
  /** tests: where the programs are looked for (default: PATH, the app's usual places and the CLIs' own) */
  searchPath?: () => string[]
  /** tests: another way to start the programs (the same argument list, never a shell) */
  spawn?: typeof nodeSpawn
  /** tests: another way to run the status checks (the same argument list, never a shell) */
  execFile?: typeof execFile
  /** tests only: a <app> MCP server named directly instead of the CLI's own list */
  explicitMcp?: (engine: LocalEngineId, origin: string) => ExplicitMcp | null
  log?: (msg: string, detail?: unknown) => void
  /** at most this many runs at once (default 2) */
  maxRuns?: number
  /** a run ends after this long (default 15 minutes) */
  runMs?: number
  /** the setup waits this long for the CLI's sign-in in the browser (default 3 minutes) */
  signinMs?: number
  /** Codex's folder (default CODEX_HOME, else ~/.codex) */
  codexHome?: string
  /** tests: the system (default process.platform) */
  platform?: string
  /** tests: the environment the CLIs' own is made from (default process.env) */
  env?: NodeJS.ProcessEnv
  /** tests: the computer the programs are looked for on (Windows rules on any computer; default: this one) */
  programHost?: Partial<ProgramHost>
  /** tests: Windows, end a process and the processes it started (default: taskkill /T /F by its PID) */
  killTree?: (pid: number) => void
}

const STATUS_TTL_MS = 5 * 60_000
const STATUS_RETRY_MS = 20_000
const CHECK_MS = 20_000
const KILL_GRACE_MS = 3000
const TEXT_CHUNK = 16_000

interface Found { status: LocalEngineStatus; bin?: string; launch?: EngineLaunch; mcpUrl?: string; others?: string[]; names?: string[]; at: number }

const CACHE_MAX = 8
const LOOKS_MAX = 2
const FRESH_MIN_MS = 10_000
const SESSIONS_MAX = 500
const SIGNIN_MS = 3 * 60_000
/** Windows: how long the registry's Path is kept */
const REG_PATH_KEEP_MS = 60_000

export class LocalEngines {
  private cache = new Map<string, Found>()
  private pending = new Map<string, Promise<Found>>()
  private runs = new Map<string, { child: ChildProcessWithoutNullStreams; stop: (why: 'stopped' | 'too_long', hard?: boolean) => void }>()
  /** checks running now, and those waiting for a slot */
  private looking = 0
  private waiting: (() => void)[] = []
  private sessions: Set<string> | null = null
  private readonly home: string
  /** one setup per engine at a time (a second request for the same team waits for it) */
  private setups = new Map<LocalEngineId, { origin: string; done: Promise<LocalSetupResult> }>()
  private setupKids = new Set<{ pid?: number; kill: (s?: NodeJS.Signals) => boolean }>()

  /** Windows: the system's and the person's Path from the registry, expanded, as last read (a CLI installed after the
   * app started is found without a restart) */
  private regPath: { at: number; dirs: string[] } | null = null
  private regReading: Promise<void> | null = null

  constructor(private d: LocalEnginesDeps) { this.home = d.home ?? os.homedir() }

  private platform(): string { return this.d.platform ?? this.d.programHost?.platform ?? process.platform }
  private win(): boolean { return this.platform() === 'win32' }
  private baseEnv(): NodeJS.ProcessEnv { return this.d.env ?? process.env }
  private host(): ProgramHost { return { ...realProgramHost(), env: this.baseEnv(), home: this.home, ...this.d.programHost, platform: this.platform() } }
  private dirs(): string[] {
    const base = this.d.searchPath ? this.d.searchPath() : defaultSearchPath(this.baseEnv(), this.home, this.platform())
    return engineSearchDirs(this.home, this.win() && this.regPath ? [...base, ...this.regPath.dirs] : base, this.platform(), this.baseEnv())
  }
  /** Windows: read the registry's Path again when the copy kept is older than a minute (one read at a time, async) */
  private async readRegistry(): Promise<void> {
    if (!this.win() || (this.regPath && Date.now() - this.regPath.at < REG_PATH_KEEP_MS)) return
    if (!this.regReading) {
      const host = this.host()
      this.regReading = (async () => {
        let raw: string[] | null = null
        try { raw = (await host.registryPath?.()) ?? null } catch { raw = null }
        this.regPath = { at: Date.now(), dirs: (raw ?? []).map((e) => expandWinVars(e, host.env, host.home)).filter((x): x is string => !!x) }
      })().finally(() => { this.regReading = null })
    }
    await this.regReading
  }
  /** the CLIs' environment: the app's without Electron's, one PATH with their folders and (a Mac, Linux) the system's
   * (they run git, node and the system's tools themselves); Windows: no POSIX folder, and a command a CLI runs is never
   * looked for in its current folder first (NoDefaultCurrentDirectoryInExePath) */
  env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    if (this.win()) return envFor({ ...extra, NoDefaultCurrentDirectoryInExePath: '1' }, this.dirs(), this.baseEnv(), 'win32')
    return envFor(extra, [...new Set([...this.dirs(), '/usr/bin', '/bin', '/usr/sbin', '/sbin'])], this.baseEnv(), this.platform())
  }
  /** the folder the CLIs work in and their sessions list (Windows: under %LOCALAPPDATA%, engineDataDir) */
  private dataDir(): string { return engineDataDir({ platform: this.platform(), userData: this.d.userData, env: this.baseEnv() }) }
  private workDir(engine: LocalEngineId): string {
    const dir = path.join(this.dataDir(), engine)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    return dir
  }

  /** the program, found in the search folders (never a name the extension sent), and how it starts: Windows by
   * programs.ts' rules and engineLaunch (an .exe, or an npm shim's node.exe; else `refused` with words) */
  find(engine: LocalEngineId): { program: string; launch: EngineLaunch } | { program: string; refused: string } | null {
    const name = ENGINE_PROGRAM[engine]
    if (this.win()) {
      const host = this.host()
      const program = findProgram(name, this.dirs(), host).program
      if (!program) return null
      // node.exe for an npm shim that names plain `node`: looked for in the CLIs' own PATH
      const l = engineLaunch(program, { ...host, env: { ...host.env, PATH: this.dirs().join(';'), Path: undefined } })
      return 'refused' in l ? { program, refused: l.refused } : { program, launch: l }
    }
    for (const dir of this.dirs()) {
      if (!path.isAbsolute(dir)) continue
      const p = path.join(dir, name)
      try {
        const real = fs.realpathSync(p)
        if (!fs.statSync(real).isFile()) continue
        fs.accessSync(real, fs.constants.X_OK)
        return { program: p, launch: { file: p, pre: [] } }
      } catch { /* not here */ }
    }
    return null
  }

  /** the CLI as find() gives it, after Windows' registry Path was read (Local Claude Code, main/dev-agent.ts) */
  async locate(engine: LocalEngineId): Promise<ReturnType<LocalEngines['find']>> {
    await this.readRegistry()
    return this.find(engine)
  }

  /** start a found CLI with fixed arguments, no shell (Windows: not detached, so taskkill can end its tree by its PID) */
  private start(l: EngineLaunch, args: string[], cwd: string, env: NodeJS.ProcessEnv): ChildProcessWithoutNullStreams {
    return (this.d.spawn ?? nodeSpawn)(l.file, [...l.pre, ...args], { cwd, env, stdio: 'pipe', detached: !this.win(), windowsHide: true, shell: false }) as ChildProcessWithoutNullStreams
  }

  /** run a CLI with fixed arguments, no shell, a time limit; its output (null: it did not start or timed out). Past the
   * limit its whole tree ends (Windows: taskkill; an npm shim's node.exe has the CLI's own .exe under it). */
  check(l: EngineLaunch, args: string[], env: NodeJS.ProcessEnv, cwd: string): Promise<{ code: number; out: string } | null> {
    return new Promise((resolve) => {
      let late = false
      try {
        const child = (this.d.execFile ?? execFile)(l.file, [...l.pre, ...args], { env, cwd, maxBuffer: 1024 * 1024, windowsHide: true, shell: false }, (err, stdout) => {
          clearTimeout(timer)
          if (late) return resolve(null)
          const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1) : 0
          resolve({ code, out: String(stdout ?? '') })
        })
        const timer = setTimeout(() => { late = true; this.endTree(child, true) }, CHECK_MS)
        timer.unref?.()
      } catch { resolve(null) }
    })
  }

  /** end a CLI this app started and what it started: a Mac and Linux its process group (SIGTERM, then SIGKILL after a
   * grace period, or at once when `hard`); Windows taskkill.exe from System32 by full path with /T /F by this PID only,
   * never by a name */
  endTree(child: { pid?: number; kill: (s?: NodeJS.Signals) => boolean }, hard: boolean): void {
    if (this.win()) {
      if (child.pid) { try { (this.d.killTree ?? ((p: number) => this.taskkill(p)))(child.pid) } catch { /* gone */ } }
      try { child.kill() } catch { /* gone */ }
      return
    }
    if (hard) return killGroup(child, 'SIGKILL')
    killGroup(child, 'SIGTERM')
    setTimeout(() => killGroup(child, 'SIGKILL'), KILL_GRACE_MS).unref?.()
  }
  private taskkill(pid: number): void {
    const exe = path.win32.join(systemRoot(this.baseEnv()), 'System32', 'taskkill.exe')
    const k = (this.d.spawn ?? nodeSpawn)(exe, ['/pid', String(pid), '/T', '/F'], { shell: false, stdio: 'ignore', windowsHide: true })
    k.on('error', () => { /* gone */ })
    k.unref?.()
  }

  /** installed, signed in, and this team's <app> MCP in the CLI's own list (cached a few minutes) */
  status(engine: LocalEngineId, origin: string, fresh = false): Promise<Found> {
    const key = `${engine} ${origin}`
    const c = this.cache.get(key)
    // Retry asks the CLI again, at most every few seconds
    const age = c ? Date.now() - c.at : Infinity
    if (c && (fresh ? age < FRESH_MIN_MS : age < (c.status.ready ? STATUS_TTL_MS : STATUS_RETRY_MS))) return Promise.resolve(c)
    const p = this.pending.get(key)
    if (p) return p
    const run = this.slot().then(() => this.look(engine, origin)).then((f) => {
      this.cache.delete(key)
      this.cache.set(key, f)
      while (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value!)
      return f
    }).finally(() => { this.pending.delete(key); this.release() })
    this.pending.set(key, run)
    return run
  }

  /** at most LOOKS_MAX checks at once (each starts the CLI three times) */
  private slot(): Promise<void> {
    if (this.looking < LOOKS_MAX) { this.looking++; return Promise.resolve() }
    return new Promise((r) => this.waiting.push(() => { this.looking++; r() }))
  }
  private release() { this.looking--; this.waiting.shift()?.() }

  /** the CLI sessions this app started (a chat resumes only one of these, never another session of the person's) */
  private sessionsFile() { return path.join(this.dataDir(), 'sessions.json') }
  private knownSessions(): Set<string> {
    if (this.sessions) return this.sessions
    try { this.sessions = new Set((JSON.parse(fs.readFileSync(this.sessionsFile(), 'utf8')) as unknown[]).filter((x): x is string => typeof x === 'string')) } catch { this.sessions = new Set() }
    return this.sessions
  }
  private rememberSession(id: string) {
    const s = this.knownSessions()
    s.delete(id)
    s.add(id)
    while (s.size > SESSIONS_MAX) s.delete(s.values().next().value!)
    try {
      fs.mkdirSync(path.dirname(this.sessionsFile()), { recursive: true, mode: 0o700 })
      fs.writeFileSync(this.sessionsFile(), JSON.stringify([...s]), { mode: 0o600 })
    } catch { /* a resume then starts a new session */ }
  }

  private async look(engine: LocalEngineId, origin: string): Promise<Found> {
    const at = Date.now()
    const base = { type: 'engine.status' as const, engine }
    await this.readRegistry()
    const found = this.find(engine)
    if (!found) return { status: { ...base, ready: false, block: 'not_installed' }, at }
    if ('refused' in found) {
      this.d.log?.('local engine not started', { engine, program: found.program })
      return { status: { ...base, ready: false, block: 'not_installed', detail: found.refused.slice(0, 300) }, at }
    }
    const bin = found.program, launch = found.launch
    const env = this.env(), cwd = this.workDir(engine)
    const explicit = this.d.explicitMcp?.(engine, origin) ?? null
    const [ver, auth, mcpOut] = await Promise.all([
      this.check(launch, ['--version'], env, cwd),
      this.check(launch, engine === 'claude-code' ? ['auth', 'status'] : ['login', 'status'], env, cwd),
      explicit ? Promise.resolve(null) : this.check(launch, engine === 'claude-code' ? ['mcp', 'list'] : ['mcp', 'list', '--json'], env, cwd),
    ])
    const version = ver?.code === 0 ? ver.out.trim().split('\n')[0]!.slice(0, 80) : undefined
    if (!ver) return { status: { ...base, ready: false, block: 'not_installed' }, at }
    // Claude Code: `auth status` is JSON with loggedIn (an older CLI without it: assume signed in, the run says);
    // Codex: `login status` exits 0 when signed in
    let signedIn = true
    if (engine === 'claude-code') {
      try { if (auth && auth.out.trim().startsWith('{')) signedIn = (JSON.parse(auth.out) as { loggedIn?: unknown }).loggedIn !== false } catch { /* unknown: the run says */ }
    } else signedIn = auth?.code === 0
    if (!signedIn) return { bin, launch, status: { ...base, ready: false, block: 'signed_out', ...(version ? { version } : {}) }, at }
    let mcp: LocalEngineMcp = { state: 'missing' }
    let mcpUrl: string | undefined
    let others: string[] | undefined
    let names: string[] | undefined
    if (explicit) { mcp = { state: 'ready', name: 'trina' }; mcpUrl = explicit.url }
    else if (mcpOut) {
      if (engine === 'claude-code') {
        const { others: o, ...m } = claudeMcpFrom(mcpOut.out, origin)
        mcp = m as LocalEngineMcp
        others = o
      } else mcp = codexMcpFrom(mcpOut.out, origin)
      if (mcp.state !== 'missing') mcpUrl = `${origin}/mcp`
      names = mcpNamesFrom(engine, mcpOut.out)
    } else if (engine === 'claude-code') {
      // the list did not come (a timeout): no deny list, so no MCP server is allowed either (the panel says how to add it)
      mcp = { state: 'missing' }
    }
    return { bin, launch, mcpUrl, ...(others ? { others } : {}), ...(names ? { names } : {}), status: { ...base, ready: true, ...(version ? { version } : {}), mcp }, at }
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
    if (r.data.type === 'engine.setup') {
      sock.on('error', () => { /* the panel went away: the setup goes on, the next status shows it */ })
      void this.setup(r.data.engine, r.data.origin).then((res) => { send(res); sock.end() })
      return
    }
    this.run(r.data, sock, c.rest)
  }

  /** connect the CLI to this team's <app> MCP: add it when the CLI's own list does not have it, (Codex) let its tools
   * answer without asking, then the CLI's own sign-in in the browser; the answer carries the fresh status */
  setup(engine: LocalEngineId, origin: string): Promise<LocalSetupResult> {
    const cur = this.setups.get(engine)
    if (cur) return cur.origin === origin ? cur.done : Promise.resolve({ type: 'engine.setup.done', engine, ok: false, error: 'failed', detail: 'another setup is running' })
    const done = this.doSetup(engine, origin).catch((err): LocalSetupResult => {
      this.d.log?.('local engine setup failed', { engine, err: String((err as Error)?.message ?? err) })
      return { type: 'engine.setup.done', engine, ok: false, error: 'failed' }
    }).finally(() => this.setups.delete(engine))
    this.setups.set(engine, { origin, done })
    return done
  }

  private async doSetup(engine: LocalEngineId, origin: string): Promise<LocalSetupResult> {
    const no = (error: LocalSetupError, detail?: string): LocalSetupResult => ({ type: 'engine.setup.done', engine, ok: false, error, ...(detail ? { detail: detail.slice(0, 300) } : {}) })
    const key = `${engine} ${origin}`
    this.cache.delete(key)
    const f = await this.status(engine, origin)
    if (!f.status.ready || !f.launch) return no(f.status.block === 'signed_out' ? 'signed_out' : f.status.block === 'unsupported' ? 'unsupported' : 'not_installed')
    const mcp = f.status.mcp ?? { state: 'missing' as const }
    if (mcp.state === 'ready') return { type: 'engine.setup.done', engine, ok: true, status: f.status }
    // the CLI's own name when it lists the team's server (another name than ours, a claude.ai connector), else ours
    // (never a name the CLI already uses for another server: another team's "trina-ax" stays as it is)
    const name = mcp.state === 'missing' ? (f.names ? setupServerName(origin, f.names) : null) : mcp.name
    if (!name) return no('add_failed', 'another server already uses the name')
    if (!setupNameOk(engine, name)) return no('failed')
    const argv = setupArgs(engine, name, origin)
    if (mcp.state === 'missing') {
      const add = await this.cli(engine, f.launch, argv.add, CHECK_MS, true)
      if (add.code !== 0) return no('add_failed', add.tail)
    }
    if (engine === 'codex') {
      try { this.codexApprove(name, `${origin}/mcp`) } catch (err) {
        // the run passes the same key with -c: the panel still works
        this.d.log?.('codex config not changed', { err: String((err as Error)?.message ?? err) })
      }
    }
    const login = await this.cli(engine, f.launch, argv.login, this.d.signinMs ?? SIGNIN_MS)
    this.cache.delete(key)
    const after = await this.status(engine, origin)
    if (login.timedOut) return { ...no('timeout'), status: after.status }
    if (login.code !== 0) return { ...no('signin_failed', login.tail), status: after.status }
    if (after.status.mcp?.state !== 'ready') return { ...no('signin_failed'), status: after.status }
    return { type: 'engine.setup.done', engine, ok: true, status: after.status }
  }

  /** a setup step: the found program with fixed arguments, no shell, its own process group (ended at the limit) */
  private cli(engine: LocalEngineId, launch: EngineLaunch, args: string[], ms: number, closeStdin = false): Promise<{ code: number; tail: string; timedOut: boolean }> {
    return new Promise((resolve) => {
      let child: ChildProcessWithoutNullStreams
      try {
        child = this.start(launch, args, this.workDir(engine), this.env())
      } catch { return resolve({ code: -1, tail: '', timedOut: false }) }
      this.setupKids.add(child)
      let tail = ''
      let timedOut = false
      const keep = (s: Buffer | string) => { tail = (tail + String(s)).slice(-2000) }
      child.stdout?.on('data', keep)
      child.stderr?.on('data', keep)
      child.stdin?.on('error', () => { /* closed */ })
      // the sign-in keeps stdin open (a CLI may wait there for a pasted address next to the browser's callback)
      if (closeStdin) child.stdin?.end()
      const timer = setTimeout(() => { timedOut = true; this.endTree(child, false) }, ms)
      timer.unref?.()
      let settled = false
      const done = (code: number) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.setupKids.delete(child)
        try { child.stdin?.end() } catch { /* gone */ }
        resolve({ code, timedOut, tail: tail.trim().split('\n').slice(-3).join('\n') })
      }
      child.on('error', () => done(-1))
      child.on('close', (code) => done(typeof code === 'number' ? code : -1))
    })
  }

  /** Codex's config.toml with the approval key in this server's table (codexApproveConfig): the real file behind a
   * link, its bytes otherwise kept, written whole to a new file next to it with the same mode and renamed over it */
  private codexApprove(name: string, url: string): boolean {
    const file = path.join(this.d.codexHome ?? (process.env.CODEX_HOME || path.join(this.home, '.codex')), 'config.toml')
    let real = file
    let text: string | null = null
    let mode = 0o600
    try {
      real = fs.realpathSync(file)
      const raw = fs.readFileSync(real)
      text = raw.toString('utf8')
      // a file that is not plain UTF-8 would not come back byte for byte
      if (!Buffer.from(text, 'utf8').equals(raw)) return false
      mode = fs.statSync(real).mode & 0o777
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err
    }
    const next = codexApproveConfig(text, name, url)
    if (next === null) return false
    const dir = path.dirname(real)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const tmp = path.join(dir, `.config.toml.${process.pid}.${Date.now().toString(36)}.tmp`)
    try {
      fs.writeFileSync(tmp, next, { mode, flag: 'wx' })
      fs.chmodSync(tmp, mode)
      fs.renameSync(tmp, real)
    } catch (err) { fs.rmSync(tmp, { force: true }); throw err }
    return true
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
      if (!f.status.ready || !f.launch) {
        this.runs.delete(runId)
        return end('error', { error: f.status.block === 'signed_out' ? 'signed_out' : f.status.block === 'unsupported' ? 'unsupported' : 'not_installed' })
      }
      const mcpReady = f.status.mcp?.state === 'ready'
      const explicit = this.d.explicitMcp?.(q.engine, q.origin) ?? null
      const cwd = this.workDir(q.engine)
      let configFile: string | undefined
      if (explicit && q.engine === 'claude-code') {
        const dir = path.join(this.dataDir(), 'tmp')
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
        configFile = path.join(dir, `${runId}.json`)
        fs.writeFileSync(configFile, JSON.stringify({ mcpServers: { trina: { type: 'http', url: explicit.url, headers: { Authorization: `Bearer ${explicit.token}` } } } }), { mode: 0o600 })
      }
      // only a session this app started (else a new one: the words still go, without the earlier turns)
      const resume = q.resume && this.knownSessions().has(q.resume) ? q.resume : undefined
      const server = mcpReady && f.status.mcp?.state === 'ready' ? f.status.mcp.name : null
      const { args, env } = engineArgs(q.engine, { ...(resume ? { resume } : {}), server, ...(f.others ? { others: f.others } : {}), explicit: explicit ? { ...explicit, ...(configFile ? { configFile } : {}) } : null })
      const prompt = localEnginePrompt({ text: q.text, ...(q.page ? { page: q.page } : {}), ...(q.profile ? { profile: q.profile } : {}), mcp: mcpReady, resume: !!resume })
      let mcpOrigin: string | null = null
      try { mcpOrigin = f.mcpUrl ? new URL(f.mcpUrl).origin : null } catch { mcpOrigin = null }
      const reader = new EngineReader(q.engine, runId, mcpOrigin, server)
      let child: ChildProcessWithoutNullStreams
      try {
        child = this.start(f.launch, args, cwd, this.env(env))
      } catch (err) {
        this.runs.delete(runId)
        if (configFile) fs.rmSync(configFile, { force: true })
        this.d.log?.('local engine did not start', { engine: q.engine, err: String((err as Error)?.message ?? err) })
        return end('error', { error: 'failed' })
      }
      let why: 'stopped' | 'too_long' | null = null
      // the app quits (`hard`): no time for a grace period (an unref'd timer would not fire)
      const kill = (hard = false) => this.endTree(child, hard)
      const timer = setTimeout(() => { why = 'too_long'; kill() }, this.d.runMs ?? 15 * 60_000)
      timer.unref?.()
      this.runs.set(runId, { child, stop: (w, hard) => { if (!why || hard) { why = why ?? w; kill(hard) } } })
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
        if (sessionId) this.rememberSession(sessionId)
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
  stopAll(): void {
    for (const r of this.runs.values()) r.stop('stopped', true)
    for (const k of this.setupKids) this.endTree(k, true)
  }
}

/** the child's whole process group (a sign-in may start helpers of its own) */
function killGroup(child: { pid?: number; kill: (s?: NodeJS.Signals) => boolean }, sig: NodeJS.Signals) {
  try { if (child.pid) process.kill(-child.pid, sig); else child.kill(sig) } catch { try { child.kill(sig) } catch { /* gone */ } }
}
