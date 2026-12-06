// A program that a team connects as an MCP server (stdio) runs on the team server as a long-lived srt run in the
// connector profile (config.ts connectorSettings: its own home, no team folder, Full internet with the deny lists).
// docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md D6.
//
// An srt run sends its stdout and stderr to files, never a pipe, so the run's first program is the stdio bridge
// (scripts/dev-env/srt/stdio-bridge.mjs, /opt/trina/devenv): it listens on 127.0.0.1:<port> in the run's own network
// and takes one connection, after a 32-byte token. The server reaches that port
//   - Linux with systemd: through `mycel-sandbox port-forward --cgroup` to a unix socket (the preview's forwarder;
//     system.ts forward), which enters the run's network namespace;
//   - Linux with no systemd (MYCEL_DEV_ENV_SRT_DIRECT=1, the Docker image): `mycel-sandbox port-forward --pid` with the
//     run's first process (system.ts connectorForward): srt's own network namespace makes the container's 127.0.0.1
//     another place, so a plain connect there reaches nothing (tests/linux/srt-connector.ts checks both);
//   - a Mac team server (one localhost): the run slot's own port (system-mac.ts slotOf), which srt-mac.mjs lets that run
//     bind; the token keeps other runs and local users out.
// The program's own values (env: its keys and tokens) never go into an argv or a file: the bridge's argv holds the
// token's SHA-256, and the server sends the token and then the values over the connection. The run's arguments file
// (systemd, <base>/devenv/run/<runId>.args) is removed once the bridge answers (run-wrap read it by then). The raw
// stderr file (0600, in the connector's run folder, which the sandbox does not see) is read only through the
// connection's redactor and removed when the run ends.
//
// This file starts, connects, frames and stops one run, and holds the limits and the start-up sweep. The registry of
// running programs (idle stop, crash rule, the count cap) belongs to the connection's client (PR-3).
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { CONNECTOR_LIMITS, connectorEnv, connectorEnvReserved, connectorPaths, connectorSettings, connectorSettingsProblems, connectorTmp, devenvPaths, devPlatform, RUN_ID_RE, SAFE_ID_RE, SRT_PATHS, type DevPlatform, type ScopeLimits } from './config'
import { heldSocket, openOwnFile, rmTreeHeld } from './held'
import { containerMemory, slicePath, type Forwarder, type Spawned, type SrtSystem } from './system'

/** The bridge script, next to run-wrap (install-srt.sh, install-srt-mac.sh) */
export const BRIDGE_SCRIPT = '/opt/trina/devenv/stdio-bridge.mjs'
/** the longest line either way (a tools/list of a large server, a file a tool returns): the connection ends past it */
export const MAX_LINE_BYTES = 16 << 20
/** how long a start may take: srt, the bridge, and the forwarder (the program itself starts after the handshake) */
export const START_MS = 30_000
/** the stderr tail kept for "needs a look", after the redactor */
export const STDERR_TAIL_BYTES = 64 << 10
/** all connector programs together use at most this share of the slice's (the container's, the VM's) memory */
export const CONNECTOR_BUDGET_SHARE = 0.25
/** the count cap of connector programs, and on the direct path (one container, no slice) */
export const CONNECTOR_MAX = 6, DIRECT_CONNECTOR_MAX = 2
/** the word in the bridge's argv where a secret argument's value goes (stdio-bridge.mjs SECRET_ARG): the value comes
 * over the connection with the environment values, so it is in no argv or file of the server's */
export const SECRET_ARG = '@trina-secret-arg'

const rid = () => [...crypto.randomBytes(16)].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')
const rmFile = (f: string) => { try { fs.rmSync(f, { force: true }) } catch {} }

// ---------------- the limits ----------------

/** How many connector programs may run at once: CONNECTOR_BUDGET_SHARE of `memoryBytes` (the devenv slice's MemoryMax,
 * on the direct path the container's limit, with neither the machine's memory) in programs of `perProgramMiB`, at most
 * CONNECTOR_MAX (DIRECT_CONNECTOR_MAX on the direct path). 0 when not even one fits in the budget: the registry still
 * runs one (stdio-srt.ts; its own memory limit bounds it, and it stops when idle), and a second waits for it with
 * 'no_room' (the coordinator's call of 2026-12-06: one program on a small server beats none). Memory that cannot be
 * read: 1. */
export function connectorCap(o: { memoryBytes: number | null; perProgramMiB?: number; direct?: boolean }): number {
  const per = (o.perProgramMiB ?? CONNECTOR_LIMITS.memoryMiB) * 1024 * 1024
  const max = o.direct ? DIRECT_CONNECTOR_MAX : CONNECTOR_MAX
  if (!o.memoryBytes || !Number.isFinite(o.memoryBytes) || o.memoryBytes <= 0) return 1
  return Math.max(0, Math.min(max, Math.floor((o.memoryBytes * CONNECTOR_BUDGET_SHARE) / per)))
}

/** The memory the connector budget is a share of: the devenv slice's MemoryMax (systemd), the container's limit (the
 * direct path), else the machine's. */
export function connectorMemoryBase(o: { id: string; direct: boolean; cgroupRoot?: string; total?: number }): number {
  const total = o.total ?? os.totalmem()
  if (o.direct) return containerMemory(o.cgroupRoot)?.max ?? total
  try {
    const t = fs.readFileSync(path.join(o.cgroupRoot ?? '/sys/fs/cgroup', slicePath(`${o.id}-devenv.slice`), 'memory.max'), 'utf8').trim()
    const n = Number(t)
    if (t !== 'max' && Number.isFinite(n) && n > 0) return n
  } catch {}
  return total
}

/** The limits of one connector program: CONNECTOR_LIMITS, with the admin's per-program memory (within the budget). */
export function connectorLimits(memoryMiB?: number | null): ScopeLimits {
  const m = memoryMiB && Number.isInteger(memoryMiB) ? Math.max(128, Math.min(memoryMiB, 4096)) : CONNECTOR_LIMITS.memoryMiB
  return { ...CONNECTOR_LIMITS, memoryMiB: m }
}

/** At the cap, which running program makes room for a new one: the least recently used one with no call in flight. A
 * program with a call in flight is never stopped; when every one has one, the start is refused for now. */
export function pickToStop(runs: readonly { key: string; lastUsed: number; inFlight: number }[], cap: number): { stop: string | null } | { refuse: string } {
  if (runs.length < cap) return { stop: null }
  const idle = runs.filter((r) => r.inFlight === 0).sort((a, b) => a.lastUsed - b.lastUsed)
  if (!idle.length) return { refuse: 'too many programs are working; try again in a minute' }
  return { stop: idle[0]!.key }
}

// ---------------- the bridge's command and the handshake ----------------

/** One word for bash, single-quoted: nothing in it is shell syntax. */
export const shellWord = (w: string) => {
  if (w.includes('\0')) throw new Error('a NUL in an argument')
  return `'${w.replace(/'/g, `'\\''`)}'`
}

/** The command srt runs for a connector: the bridge, then the program and its arguments as words (no shell syntax of
 * the program's survives: each is one quoted word). `exec`: no shell stays between srt and the bridge. */
export function bridgeCommand(o: { port: number | 'env' | 'any'; hash: string; command: string; args: readonly string[]; node?: string; script?: string }): string {
  if (!o.command || o.command.length > 4096) throw new Error('a connector needs its program')
  if (o.args.length > 256) throw new Error('too many arguments')
  if (!/^[0-9a-f]{64}$/.test(o.hash)) throw new Error('not a token hash')
  return ['exec', shellWord(o.node ?? SRT_PATHS.node), shellWord(o.script ?? BRIDGE_SCRIPT), '--port', String(o.port), '--token-sha256', o.hash, '--', shellWord(o.command), ...o.args.map(shellWord)].join(' ')
}

/** A new token and its SHA-256 (what the bridge's argv holds). */
export function newToken(): { token: string; hash: string } {
  const t = crypto.randomBytes(32)
  return { token: t.toString('hex'), hash: crypto.createHash('sha256').update(t).digest('hex') }
}

/** Splits a byte stream into lines (newline-delimited JSON-RPC). A line longer than `max` is an error (the connection
 * ends): nothing is cut silently. */
export class LineFramer {
  private parts: Buffer[] = []
  private size = 0
  constructor(private readonly onLine: (line: string) => void, private readonly max = MAX_LINE_BYTES) {}
  push(chunk: Buffer): void {
    let from = 0
    for (;;) {
      const at = chunk.indexOf(10, from)
      if (at < 0) {
        const rest = chunk.length - from
        if (this.size + rest > this.max) throw new Error(`a line is longer than ${this.max} bytes`)
        if (rest) { this.parts.push(chunk.subarray(from)); this.size += rest }
        return
      }
      if (this.size + (at - from) > this.max) throw new Error(`a line is longer than ${this.max} bytes`)
      const tail = chunk.subarray(from, at)
      const line = this.parts.length ? Buffer.concat([...this.parts, tail]) : tail
      this.parts = []; this.size = 0
      from = at + 1
      const s = line.toString('utf8').replace(/\r$/, '')
      if (s) this.onLine(s)
    }
  }
}

/** The connection's side of the handshake: token, then the program's own values; resolves when the bridge says the
 * program started, with the bytes that came after that line. Rejects with the bridge's reason, or when the connection
 * closes first. */
export function handshake(sock: net.Socket, token: string, env: Record<string, string>, timeoutMs = START_MS, args?: Readonly<Record<number, string>>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0)
    const done = (err: Error | null, rest?: Buffer) => { clearTimeout(t); sock.off('data', onData); sock.off('close', onClose); sock.off('error', onErr); err ? reject(err) : resolve(rest!) }
    const t = setTimeout(() => done(new Error('the program did not start in time')), timeoutMs)
    const onClose = () => done(new Error('the bridge closed the connection (wrong token, or the program could not start)'))
    const onErr = (e: Error) => done(new Error(`the bridge's connection failed: ${e.message}`))
    const onData = (d: Buffer) => {
      buf = Buffer.concat([buf, d])
      const at = buf.indexOf(10)
      if (at < 0) { if (buf.length > 64 << 10) done(new Error('the bridge sent no answer line')); return }
      let v: { 'trina-bridge'?: string; message?: string } = {}
      try { v = JSON.parse(buf.subarray(0, at).toString('utf8')) } catch {}
      sock.pause()
      if (v['trina-bridge'] === 'started') done(null, buf.subarray(at + 1))
      else done(new Error(v['trina-bridge'] === 'failed' ? String(v.message ?? 'the program could not start').slice(0, 300) : 'the bridge sent something else first'))
    }
    sock.on('data', onData); sock.on('close', onClose); sock.on('error', onErr)
    sock.write(`${token}\n${JSON.stringify({ env, ...(args && Object.keys(args).length ? { args } : {}) })}\n`)
  })
}

// ---------------- one run ----------------

export interface ConnectorSpec {
  /** the connection's id: its folders are devenv/connectors/<id>/ */
  integrationId: string
  /** the program and its arguments as the card showed them (no shell) */
  command: string
  args: readonly string[]
  /** the program's own environment values (every one a secret): over the connection only */
  env: Record<string, string>
  /** the values of the arguments that are SECRET_ARG in `args` (by index), over the connection only */
  secretArgs?: Readonly<Record<number, string>>
  /** the admin's per-program memory (connectorLimits) */
  memoryMiB?: number | null
}

export interface ConnectorContext {
  base: string
  id: string
  teamRoot: string
  system: SrtSystem
  platform?: DevPlatform
  denyHosts: readonly string[]
  denyAddrs: readonly string[]
  serverPaths?: readonly string[]
  connectedSources?: readonly string[]
  /** the connection's redactor: the only way the stderr tail is read */
  hide: (s: string) => string
  /** tests: the node and the bridge script the command names, and the time a start may take */
  bridge?: { node: string; script: string }
  startMs?: number
}

export interface ConnectorRun {
  runId: string
  integrationId: string
  /** one JSON-RPC message (a line is added). false: the connection's buffer is full; write nothing more until
   * drained() resolves (the client's back-pressure: stdio-srt.ts) */
  send(message: string): boolean
  /** resolves when what was written has gone out (or the run ended) */
  drained(): Promise<void>
  /** each line the program writes on stdout */
  onLine(cb: (line: string) => void): void
  /** resolves once when the run has ended, with why ('' when the program ended by itself) */
  exited: Promise<{ why: string }>
  /** the end of the program's stderr through the redactor (at most STDERR_TAIL_BYTES), live or as kept at the end */
  stderrTail(): string
  /** close the connection (the bridge ends the program), then stop the run. Resolves when it has ended. */
  stop(why?: string): Promise<void>
}

/** The files of one connector run. */
export const connectorRunFiles = (base: string, integrationId: string, runId: string) => {
  const { run } = connectorPaths(base, integrationId)
  const r = devenvPaths(base).run
  return {
    settings: path.join(r, `${runId}.json`), args: path.join(r, `${runId}.args`), state: path.join(r, `${runId}.conn`), socket: path.join(r, `${runId}-bridge.sock`),
    stdout: path.join(run, `${runId}.out`), stderr: path.join(run, `${runId}.err`), exit: path.join(run, `${runId}.exit`),
  }
}

/** The tail of a file the run account may write: never through a link, a regular file with one name. */
function tailOf(file: string, max: number): string {
  let fd: number
  try { fd = openOwnFile(file, fs.constants.O_RDONLY) } catch { return '' }
  try {
    const size = fs.fstatSync(fd).size
    const n = Math.min(size, max)
    const buf = Buffer.alloc(n)
    fs.readSync(fd, buf, 0, n, size - n)
    return buf.toString('utf8')
  } catch { return '' } finally { fs.closeSync(fd) }
}

/** the port the bridge listens on, from its first listening line (Linux: `--port any`, a free port of the run's own
 * network, so it never meets srt's relays or another listener). The bridge writes it before it starts the program */
export function listeningPort(tail: string): number | null {
  const m = /^stdio-bridge: listening on 127\.0\.0\.1:([0-9]{1,5})$/m.exec(tail)
  const n = m ? Number(m[1]) : 0
  return n >= 1 && n <= 65535 ? n : null
}

/** A connector program did not start because of the server's own setup (the forwarder's helper cannot run as a run
 * unit, there is no forwarder), not because of the program or its command: the same on every try, until whoever runs
 * the server fixes it (the message says how). Programs (connections/stdio-srt.ts) tells the AI and the log so. */
export class ConnectorServerError extends Error {
  name = 'ConnectorServerError'
}

/** what the bridge writes on stderr once it listens (stdio-bridge.mjs) */
const LISTENING = 'stdio-bridge: listening on 127.0.0.1:'

/** Connect to the bridge: through the forwarder (Linux) or the slot's port (macOS), once the bridge says it listens,
 * trying again a few times while the forwarder or the port is not there yet. */
async function reach(ctx: ConnectorContext, runId: string, files: ReturnType<typeof connectorRunFiles>, deadline: number, alive: () => boolean, tail: () => string): Promise<{ sock: net.Socket; forwarder: Forwarder | null }> {
  const sys = ctx.system as SrtSystem & { slotOf?: (runId: string) => { port: number } | null }
  // srt and the bridge start first (one forwarder per try is a unit of its own with a run account)
  while (Date.now() < deadline && alive() && !tail().includes(LISTENING)) await Bun.sleep(100)
  let last = alive() ? '' : 'the run ended'
  const port = listeningPort(tail()) ?? 0
  if (!sys.slotOf && !port && alive()) last = tail().includes(LISTENING) ? 'the bridge named no port' : 'the bridge did not start listening'
  for (let wait = 100; Date.now() < deadline && alive() && (sys.slotOf || port); await Bun.sleep(wait), wait = Math.min(wait * 2, 1000)) {
    if (sys.slotOf) {
      const slot = sys.slotOf(runId)
      if (!slot) { last = 'the run has no slot'; continue }
      const s = await dial({ host: '127.0.0.1', port: slot.port }).catch((e: Error) => { last = e.message; return null })
      if (s) return { sock: s, forwarder: null }
      continue
    }
    const fwd = sys.connectorForward ?? sys.forward
    if (!fwd) throw new ConnectorServerError('this server cannot reach a program in the dev environment (no forwarder: MYCEL_SANDBOX_HELPER)')
    const f = await fwd({ runId, port, socket: files.socket }).catch((e: Error) => ({ error: e.message }))
    if ('error' in f) {
      // the helper cannot run at all (QA 2026-12-06: exit 126): no point in trying again until the deadline
      if ('server' in f && f.server) throw new ConnectorServerError(`the server cannot reach the program: ${f.error}`.slice(0, 400))
      last = f.error
      continue
    }
    // the run's first process was reaped while the forwarder started: nothing goes to it
    if (!alive()) { f.stop(); last = 'the run ended'; break }
    // the socket by its own inode, never through a link (a forwarder of the run account: held.ts)
    const held = heldSocket(f.socket)
    const s = held ? await dial({ path: held.path }).catch((e: Error) => { last = e.message; return null }) : null
    held?.close()
    if (!held) last = 'the forwarder\'s socket is not a socket of its folder\'s account'
    if (s) return { sock: s, forwarder: f }
    f.stop()
  }
  throw new Error(`cannot reach the program's bridge: ${last || 'it did not start in time'}`.slice(0, 300))
}

function dial(o: { host: string; port: number } | { path: string }): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const s = net.createConnection(o as net.NetConnectOpts)
    const t = setTimeout(() => { s.destroy(); reject(new Error('connect timed out')) }, 5000)
    s.once('connect', () => { clearTimeout(t); s.off('error', reject); resolve(s) })
    s.once('error', (e) => { clearTimeout(t); reject(e) })
  })
}

/** Check a connector's spec before anything is made: a safe id, a program, no NUL, no reserved environment name. */
export function specProblems(spec: ConnectorSpec): string[] {
  const out: string[] = []
  if (!SAFE_ID_RE.test(spec.integrationId)) out.push('not a safe connection id')
  if (!spec.command || spec.command.includes('\0')) out.push('no program')
  if (spec.args.some((a) => a.includes('\0'))) out.push('a NUL in an argument')
  for (const [k, v] of Object.entries(spec.env)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) out.push(`bad environment name ${k.slice(0, 40)}`)
    else if (connectorEnvReserved(k)) out.push(`the runner sets ${k}`)
    if (typeof v !== 'string' || v.includes('\0')) out.push(`bad value for ${k.slice(0, 40)}`)
  }
  if (Object.keys(spec.env).length > 200) out.push('too many environment values')
  for (const [i, v] of Object.entries(spec.secretArgs ?? {})) {
    if (spec.args[Number(i)] !== SECRET_ARG) out.push(`no secret argument at ${i.slice(0, 10)}`)
    if (typeof v !== 'string' || v.includes('\0')) out.push(`bad value for argument ${i.slice(0, 10)}`)
  }
  if (spec.args.some((a, i) => a === SECRET_ARG && typeof spec.secretArgs?.[i] !== 'string')) out.push('a secret argument has no value')
  return out
}

/** Start one connector program and connect to it. Throws with the reason; nothing of the run is left then. */
export async function startConnector(ctx: ConnectorContext, spec: ConnectorSpec): Promise<ConnectorRun> {
  const bad = specProblems(spec)
  if (bad.length) throw new Error(bad.join('; '))
  const platform = ctx.platform ?? devPlatform()
  const runId = rid()
  const { home, run: runDir } = connectorPaths(ctx.base, spec.integrationId)
  const tmp = connectorTmp(ctx.base, runId)
  const files = connectorRunFiles(ctx.base, spec.integrationId, runId)
  const input = { base: ctx.base, id: ctx.id, teamRoot: ctx.teamRoot, integrationId: spec.integrationId, runId, denyHosts: ctx.denyHosts, denyAddrs: ctx.denyAddrs, serverPaths: ctx.serverPaths, connectedSources: ctx.connectedSources, platform }
  const settings = connectorSettings(input)
  const problems = connectorSettingsProblems(settings, input)
  if (problems.length) throw new Error(`the connector's sandbox settings are wrong: ${problems.join('; ')}`)
  const { token, hash } = newToken()
  const mac = platform === 'darwin' && !!(ctx.system as { slotOf?: unknown }).slotOf
  const port = mac ? 'env' as const : 'any' as const
  const command = bridgeCommand({ port, hash, command: spec.command, args: spec.args, ...(ctx.bridge ?? {}) })
  let ended = false, why = '', keptTail = ''
  let sp: Spawned | null = null
  let forwarder: Forwarder | null = null
  let sock: net.Socket | null = null
  const cleanup = () => {
    keptTail = readTail()
    forwarder?.stop()
    for (const f of [files.settings, files.args, files.state, files.socket, files.stdout, files.stderr, files.exit, `${files.exit}.tmp`]) rmFile(f)
    rmTreeHeld(tmp)
  }
  const readTail = () => { try { return ctx.hide(tailOf(files.stderr, STDERR_TAIL_BYTES)) } catch { return '' } }
  try {
    for (const d of [devenvPaths(ctx.base).run, devenvPaths(ctx.base).runTmp, home, runDir, tmp]) fs.mkdirSync(d, { recursive: true, mode: 0o700 })
    fs.writeFileSync(files.settings, JSON.stringify(settings), { mode: 0o600, flag: 'wx' })
    // the output files exist before the spawn, 0600, made with O_NOFOLLOW (the run account may write the folder)
    for (const f of [files.stdout, files.stderr]) fs.closeSync(openOwnFile(f, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600))
    // the start-up sweep's record: which run of which connection, while it lives (this process's runs stay, starting too)
    liveRuns.add(runId)
    fs.writeFileSync(files.state, JSON.stringify({ runId, integrationId: spec.integrationId, at: Date.now() }), { mode: 0o600, flag: 'wx' })
    sp = await ctx.system.spawn({ runId, id: ctx.id, cwd: home, env: connectorEnv({ base: ctx.base, integrationId: spec.integrationId, runId, platform }), limits: connectorLimits(spec.memoryMiB),
      exitFile: files.exit, settingsFile: files.settings, command, full: true, stdoutFile: files.stdout, stderrFile: files.stderr, writable: [home, tmp] })
    const deadline = Date.now() + (ctx.startMs ?? START_MS)
    // the direct path says when the run's first process is reaped (before `exited`): from then on nothing is sent to it
    void sp.exited.then(() => { ended = true })
    void sp.rootExited?.then(() => { ended = true })
    const r = await reach(ctx, runId, files, deadline, () => !ended, readTail)
    sock = r.sock; forwarder = r.forwarder
    const rest = await handshake(sock, token, spec.env, Math.max(1000, deadline - Date.now()), spec.secretArgs)
    // run-wrap has read the arguments file by now (the bridge runs): it holds no secret, and goes at once
    rmFile(files.args)
    const live = liveRun(ctx, spec.integrationId, runId, sp, sock, rest, { cleanup, readTail, kept: () => keptTail, setWhy: (w) => { why ||= w }, why: () => why })
    void live.exited.then(() => liveRuns.delete(runId))
    return live
  } catch (e) {
    sock?.destroy()
    if (sp) { await ctx.system.stop(runId, sp.pid); await Promise.race([sp.exited, Bun.sleep(5000)]); await ctx.system.forget(runId) }
    cleanup()
    liveRuns.delete(runId)
    const tail = keptTail.trim().split('\n').filter((l) => !l.startsWith('stdio-bridge: listening')).slice(-3).join(' | ')
    const message = `${(e as Error).message}${tail ? ` (${tail.slice(0, 400)})` : ''}`
    throw e instanceof ConnectorServerError ? new ConnectorServerError(message) : new Error(message)
  }
}

function liveRun(ctx: ConnectorContext, integrationId: string, runId: string, sp: Spawned, sock: net.Socket, rest: Buffer,
  h: { cleanup(): void; readTail(): string; kept(): string; setWhy(w: string): void; why(): string }): ConnectorRun {
  const listeners: ((line: string) => void)[] = []
  const framer = new LineFramer((line) => { for (const l of listeners) { try { l(line) } catch {} } })
  let done = false
  let resolveExit!: (v: { why: string }) => void
  const exited = new Promise<{ why: string }>((r) => { resolveExit = r })
  const finish = async () => {
    if (done) return
    done = true
    sock.destroy()
    // the bridge ends the program when the connection closes; the run's processes go with srt. Stop the unit too
    await ctx.system.stop(runId, sp.pid)
    await Promise.race([sp.exited, Bun.sleep(10_000)])
    if (ctx.system.oomKills(runId)) h.setWhy('out of memory')
    await ctx.system.forget(runId)
    h.cleanup()
    resolveExit({ why: h.why() })
  }
  sock.on('data', (d: Buffer) => { try { framer.push(d) } catch (e) { h.setWhy((e as Error).message); void finish() } })
  sock.once('close', () => { void finish() })
  sock.on('error', () => {})
  void sp.exited.then(() => { void finish() })
  if (rest.length) queueMicrotask(() => { try { framer.push(rest) } catch (e) { h.setWhy((e as Error).message); void finish() } })
  sock.resume()
  return {
    runId, integrationId, exited,
    send(message) {
      if (done) throw new Error('the program is not running')
      if (message.includes('\n')) throw new Error('one message is one line')
      return sock.write(message + '\n')
    },
    drained() {
      if (done || !sock.writableNeedDrain) return Promise.resolve()
      return new Promise<void>((r) => {
        const go = () => { sock.off('drain', go); sock.off('close', go); r() }
        sock.once('drain', go); sock.once('close', go)
      })
    },
    onLine(cb) { listeners.push(cb) },
    stderrTail() { return done ? h.kept() : h.readTail() },
    async stop(w = 'stopped') {
      h.setWhy(w)
      // the connection first: the bridge ends the program's process group; the unit stop follows in finish
      sock.end()
      await Promise.race([exited, Bun.sleep(5000)])
      if (!done) await finish()
      await exited
    },
  }
}

// ---------------- the start-up sweep ----------------

/** At a server's start: every connector run an earlier server left (its record devenv/run/<runId>.conn) is stopped and
 * its files go: the settings and arguments files, the forwarder's socket, the output and exit files, the temp folder.
 * The programs come back at their next call. `live`: runs of this process to keep. Returns the run ids stopped. */
export async function sweepConnectorRuns(base: string, system: SrtSystem, live: ReadonlySet<string> = liveConnectorRuns()): Promise<string[]> {
  const dir = devenvPaths(base).run
  let names: string[] = []
  try { names = fs.readdirSync(dir) } catch { return [] }
  const out: string[] = []
  for (const n of names) {
    const m = /^([a-z0-9]{16})\.conn$/.exec(n)
    if (!m || live.has(m[1]!)) continue
    const runId = m[1]!
    let integrationId = ''
    try { integrationId = String((JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')) as { integrationId?: unknown }).integrationId ?? '') } catch {}
    await system.stop(runId).catch(() => {})
    await system.forget(runId).catch(() => {})
    const files = SAFE_ID_RE.test(integrationId) ? Object.values(connectorRunFiles(base, integrationId, runId)) : [`${runId}.json`, `${runId}.args`, n, `${runId}-bridge.sock`].map((f) => path.join(dir, f))
    for (const f of [...files, ...files.filter((f) => f.endsWith('.exit')).map((f) => `${f}.tmp`)]) rmFile(f)
    if (RUN_ID_RE.test(runId)) rmTreeHeld(connectorTmp(base, runId))
    out.push(runId)
  }
  // output files with no record (a crash between the spawn and the record): nothing reads them
  try {
    const root = path.join(devenvPaths(base).root, 'connectors')
    for (const id of fs.readdirSync(root)) {
      if (!SAFE_ID_RE.test(id)) continue
      const run = connectorPaths(base, id).run
      let fsn: string[] = []
      try { fsn = fs.readdirSync(run) } catch { continue }
      for (const f of fsn) { const r = /^([a-z0-9]{16})\.(out|err|exit|exit\.tmp)$/.exec(f); if (r && !live.has(r[1]!) && !names.includes(`${r[1]}.conn`)) rmFile(path.join(run, f)) }
    }
  } catch {}
  return out
}

/** The connector runs of this process: the start-up sweep and the runner's reconcile keep their units. */
const liveRuns = new Set<string>()
export const liveConnectorRuns = (): ReadonlySet<string> => liveRuns
