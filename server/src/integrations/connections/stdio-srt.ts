// Programs on the team server as connectors (docs/decisions/20261206-paste-connect.md; the plan
// docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md D6, PR-3). A connection whose LocalAppSpec says
// runsOn 'server' is an ordinary MCP connection whose transport (McpClient's `send`) is not the network: each JSON-RPC
// message goes to one long-lived srt run of its program (server/src/devenv/srt/stdio.ts, the stdio bridge), and the
// program's answer comes back as an HTTP-like answer McpClient reads.
//
// This file holds the registry of running programs, one process per connection:
//   - calls from every member of a team program share it: JSON-RPC ids are rewritten to the registry's own and back,
//     at most MAX_IN_FLIGHT calls run at once, at most MAX_WAITING wait behind them (more: "busy", never buffered);
//   - back-pressure (review N3 of #1157): a write that fills the connection's buffer (ConnectorRun.send false) stops
//     every further write until the buffer drained, so a program that stops reading cannot make the server buffer
//     without bound; what waits is the bounded queue above;
//   - MCP's handshake: the client's first `initialize` is kept, and a program started again (after an idle stop or a
//     crash) gets it again before any call; a second client's `initialize` is answered from the run's own answer;
//   - idle stop after IDLE_MS with no call, a stop when the connection is no longer allowed (the sweep), the count cap
//     (stdio.ts connectorCap/pickToStop: the least recently used program with no call in flight makes room; when
//     every one has one, the start is refused for now), and the crash rule (CRASH_LIMIT crashes within
//     CRASH_WINDOW_MS: "needs a look" with the redacted stderr tail, no start again until someone checks it again).
import { NetError, TIMEOUT_MS, type NetRequest, type NetResponse } from './net'
import { ConnectorServerError, pickToStop, START_MS, type ConnectorRun, type ConnectorSpec } from '../../devenv/srt/stdio'
import type { Reason } from './text'

/** what the AI hears on a server whose budget holds no program (it runs one), when that one is working */
export const NO_ROOM = 'this server has memory for only one program at a time, and another program is working on it now; try again in a minute, connect this one on a computer from the desktop app, or give the server more memory'

/** at most this many calls of one program run at once (the plan's per-process limit) */
export const MAX_IN_FLIGHT = 4
/** at most this many calls wait behind them; one more is refused for now, never buffered */
export const MAX_WAITING = 32
/** a program with no call for this long is stopped (it starts again at its next call) */
export const IDLE_MS = 15 * 60_000
/** this many crashes (or failed starts) within CRASH_WINDOW_MS: the connection needs a look */
export const CRASH_LIMIT = 3
export const CRASH_WINDOW_MS = 10 * 60_000
/** how often idle and no-longer-allowed programs are looked for */
export const SWEEP_MS = 60_000
/** how long a call's `initialize` may take when its request has no deadline of its own: the program starts (npx may
 * download it first) */
export const INIT_MS = 120_000

/** Why a program call did not run, in words the AI can pass on. `busy`/`full` are for now only (nothing about the
 * connection changes); the others are stored on the connection (service.ts statusOf). */
export class ProgramError extends Error {
  name = 'ProgramError'
  constructor(readonly code: 'busy' | 'full' | 'needs_look' | 'no_room' | 'start_failed' | 'stopped' | 'server_setup', message: string) { super(message) }
  /** the reason stored on the connection (text.ts), or null for a refusal that is only for now. server_setup: the
   * server cannot run programs (not the command's fault) */
  get reason(): Reason | null {
    return this.code === 'needs_look' ? 'program_crashed' : this.code === 'server_setup' ? 'program_unavailable' : this.code === 'start_failed' || this.code === 'stopped' ? 'program_failed' : null
  }
}

/** What starts the connection's program now: `key` changes with the connection's version or command (a new key stops
 * the old process); `hide` is the connection's redactor (its stderr is read only through it). */
export interface ProgramStart { key: string; name: string; spec: ConnectorSpec; hide: (s: string) => string }

export interface ProgramsDeps {
  start(p: ProgramStart): Promise<ConnectorRun>
  /** how many programs may run at once (stdio.ts connectorCap; 0: none fits in the budget, one runs anyway) */
  cap(): number
  now?(): number
  /** the program crashed CRASH_LIMIT times within CRASH_WINDOW_MS (`tail`: its stderr, redacted) */
  onNeedsLook?(integrationId: string, tail: string): void
  /** may this connection's program still run (the sweep stops one that may not: removed, switched off) */
  allowed?(integrationId: string): boolean
  log?: { warn(m: string, d?: object): void }
  sweepMs?: number
}

interface Waiter { resolve(): void; reject(e: Error): void }
type Message = Record<string, unknown>

class Program {
  run: ConnectorRun | null = null
  starting: Promise<ConnectorRun> | null = null
  /** its process is being stopped (set before any await): a call waits for it, then starts it again */
  stopping: Promise<void> | null = null
  key = ''
  name = ''
  lastUsed = 0
  /** calls that hold a slot (written, or about to be) */
  active = 0
  waiting: Waiter[] = []
  pending = new Map<number, (m: Message | Error) => void>()
  /** false: the last write filled the connection's buffer; nothing is written until it drained */
  writable = true
  drainWaiters: (() => void)[] = []
  /** the client's first initialize, sent again to a program started again */
  initParams: unknown = undefined
  /** this run's own answer to initialize; a later client's initialize gets it */
  initResult: unknown = undefined
  initializedSent = false
  /** some run of it answered MCP's initialize */
  spoke = false
  /** a run ended by itself (no stop of this registry's) before any run answered initialize: its stderr tail, already
   * redacted. A pasted program that did this is no connector (service.ts createProgram); a start the server's own setup
   * refused, the count cap, a busy queue or a deadline never set it */
  quitBeforeMcp: string | null = null
  crashes: number[] = []
  needsLook: string | null = null
  /** runs this registry stopped (their end is no crash) */
  stopped = new WeakSet<ConnectorRun>()
  nextId = 1
  constructor(readonly id: string) {}
}

export class Programs {
  private progs = new Map<string, Program>()
  private timer: ReturnType<typeof setInterval> | null
  constructor(private deps: ProgramsDeps) {
    this.timer = setInterval(() => { void this.sweep().catch(() => {}) }, deps.sweepMs ?? SWEEP_MS)
    ;(this.timer as { unref?: () => void }).unref?.()
  }
  private now() { return this.deps.now?.() ?? Date.now() }
  private prog(id: string): Program {
    let p = this.progs.get(id)
    if (!p) { p = new Program(id); this.progs.set(id, p) }
    return p
  }

  /** McpClient's `send` for one connection: one JSON-RPC message per request, the program's answer as JSON (or 202
   * for a notification). The request's deadline (`long`) or TIMEOUT_MS ends a call; Stop (its signal) ends it too. */
  transport(id: string, start: () => ProgramStart) {
    return async (_url: string, r: NetRequest): Promise<NetResponse> => {
      let message: Message
      try { message = JSON.parse(r.body?.toString('utf8') ?? '') } catch { throw new ProgramError('stopped', 'the message could not be read') }
      if (!message || typeof message !== 'object' || Array.isArray(message)) throw new ProgramError('stopped', 'the message could not be read')
      const deadline = r.long?.deadline ?? this.now() + (message.method === 'initialize' ? INIT_MS : TIMEOUT_MS)
      const reply = await this.request(id, start, message, { deadline, signal: r.signal, reason: r.long?.reason ?? 'timeout' })
      const body = reply ? Buffer.from(JSON.stringify(reply)) : Buffer.alloc(0)
      if (r.maxBytes && body.length > r.maxBytes) return { status: 200, headers: { 'content-type': 'application/json' }, body: body.subarray(0, r.maxBytes), truncated: true }
      return { status: reply ? 200 : 202, headers: { 'content-type': 'application/json' }, body, truncated: false }
    }
  }

  /** One message to the connection's program (started first when it is not running). Resolves with the program's
   * answer under the caller's id, or null for a notification. */
  async request(id: string, start: () => ProgramStart, message: Message, o: { deadline: number; signal?: AbortSignal; reason?: Reason }): Promise<Message | null> {
    const p = this.prog(id)
    if (p.needsLook !== null) throw needsLookError(p)
    const isRequest = message.id !== undefined && message.id !== null
    if (!isRequest) {
      // a notification needs no slot and starts nothing: a program that is not running has no request to cancel, and
      // a program started again gets `initialized` from the registry (launch)
      const run = p.run
      if (!run) return null
      if (message.method === 'notifications/initialized') { if (p.initializedSent) return null; p.initializedSent = true }
      await this.write(p, run, JSON.stringify(message), o).catch(() => {})
      return null
    }
    if (message.method === 'initialize') {
      if (p.initParams === undefined) p.initParams = message.params
      if (p.run && p.initResult !== undefined) return { jsonrpc: '2.0', id: message.id, result: p.initResult }
    }
    await this.slot(p, o)
    try {
      const run = await this.ensure(p, start)
      if (message.method === 'initialize' && p.initResult !== undefined) return { jsonrpc: '2.0', id: message.id, result: p.initResult }
      const reply = await this.exchange(p, run, message, o)
      if (message.method === 'initialize' && reply.result !== undefined && p.run === run) { p.initResult = reply.result; p.spoke = true }
      p.lastUsed = this.now()
      return { ...reply, id: message.id }
    } finally { this.release(p) }
  }

  /** A slot of MAX_IN_FLIGHT, or a place among MAX_WAITING behind them; more is refused for now. */
  private slot(p: Program, o: { deadline: number; signal?: AbortSignal; reason?: Reason }): Promise<void> {
    if (p.active < MAX_IN_FLIGHT && !p.waiting.length) { p.active++; return Promise.resolve() }
    if (p.waiting.length >= MAX_WAITING) return Promise.reject(new ProgramError('full', `${p.name || 'The program'} has too many calls waiting; try again in a minute`))
    return new Promise<void>((resolve, reject) => {
      const end = (e: Error | null) => {
        clearTimeout(t); o.signal?.removeEventListener('abort', abort)
        const i = p.waiting.indexOf(w)
        if (i >= 0) p.waiting.splice(i, 1)
        e ? reject(e) : resolve()
      }
      const w: Waiter = { resolve: () => end(null), reject: (e) => end(e) }
      const t = setTimeout(() => end(new NetError(o.reason ?? 'timeout')), Math.max(0, o.deadline - this.now()))
      const abort = () => end(new NetError('timeout'))
      if (o.signal?.aborted) return end(new NetError('timeout'))
      o.signal?.addEventListener('abort', abort, { once: true })
      p.waiting.push(w)
    })
  }

  private release(p: Program) {
    p.active--
    p.lastUsed = this.now()
    while (p.active < MAX_IN_FLIGHT && p.waiting.length) { p.active++; p.waiting.shift()!.resolve() }
  }

  /** The running process for the connection's command now: started (or started again under a new key). */
  private async ensure(p: Program, start: () => ProgramStart): Promise<ConnectorRun> {
    for (;;) {
      if (p.needsLook !== null) throw needsLookError(p)
      const s = start()
      p.name = s.name
      if (p.starting) { await p.starting.catch(() => {}); continue }
      // being stopped (to make room, idle, a new key): never handed out; the call waits, then starts it again
      if (p.stopping) { await p.stopping; continue }
      if (p.run && p.key === s.key) return p.run
      // what it starts with changed (its command or its sealed values): swapped only once no other call is in flight
      // (this call holds one slot); until then every call keeps the process it has (review of #1162)
      if (p.run && p.active > 1) return p.run
      if (p.run) { await this.stop(p.id, 'its command changed'); continue }
      p.starting = this.launch(p, s)
      try { return await p.starting } finally { p.starting = null }
    }
  }

  /** The count cap, one launch at a time (review of #1177): the pick and the victim's stop hold `room`, so two launches
   * never share a victim nor both start past the cap. A launch that is past it counts as running (`starting`). */
  private room: Promise<void> = Promise.resolve()
  private makeRoom(p: Program): Promise<void> {
    const turn = this.room.then(async () => {
      // the count cap: the least recently used program with no call in flight makes room; none: refused for now
      const others = [...this.progs.values()].filter((q) => q !== p && ((q.run && !q.stopping) || q.starting))
        .map((q) => ({ key: q.id, lastUsed: q.lastUsed, inFlight: q.active + q.waiting.length + (q.starting ? 1 : 0) }))
      // a server whose budget holds no program still runs one (its own memory limit bounds it; it stops when idle); a
      // second one waits for it, in words that say why (for now, like 'busy': no mark on the connection)
      const cap = this.deps.cap()
      const pick = pickToStop(others, Math.max(1, cap))
      if ('refuse' in pick) throw cap < 1 ? new ProgramError('no_room', NO_ROOM) : new ProgramError('busy', pick.refuse)
      if (pick.stop) await this.stop(pick.stop, 'made room for another program')
    })
    this.room = turn.catch(() => {})
    return turn
  }

  private async launch(p: Program, s: ProgramStart): Promise<ConnectorRun> {
    await this.makeRoom(p)
    let run: ConnectorRun
    try { run = await this.deps.start(s) } catch (e) {
      const why = String((e as Error).message ?? e).slice(0, 400)
      // the reason in the server log too (the message is the connection's redactor's: stdio.ts reads stderr through it)
      this.deps.log?.warn('connector program did not start on the team server', { name: s.name, why, server: e instanceof ConnectorServerError })
      if (e instanceof ConnectorServerError) {
        throw new ProgramError('server_setup', `${s.name} could not start on the team server because of the server's own setup, not the command: ${why}. Tell the user that whoever runs the server needs to fix this (the server log has it); the command itself may be fine.`)
      }
      this.noteCrash(p, '')
      throw new ProgramError('start_failed', `${s.name} could not start on the team server: ${why}`)
    }
    p.run = run; p.key = s.key; p.writable = true; p.initResult = undefined; p.initializedSent = false; p.lastUsed = this.now()
    run.onLine((line) => this.fromProgram(p, run, line))
    void run.exited.then(({ why }) => this.ended(p, run, why))
    // a program started again: the client's initialize first (MCP: no call before it), then initialized
    if (p.initParams !== undefined) {
      try {
        const r = await this.exchange(p, run, { jsonrpc: '2.0', id: 0, method: 'initialize', params: p.initParams }, { deadline: this.now() + Math.max(START_MS, INIT_MS) })
        if (r.error || r.result === undefined) throw new Error('it refused to start a session')
        p.initResult = r.result
        p.spoke = true
        p.initializedSent = true
        await this.write(p, run, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), { deadline: this.now() + TIMEOUT_MS })
      } catch (e) {
        await this.stopRun(p, run, 'its session did not start')
        this.noteCrash(p, run.stderrTail())
        throw new ProgramError('start_failed', `${s.name} could not start on the team server: ${String((e as Error).message ?? e).slice(0, 400)}`)
      }
    }
    return run
  }

  /** One request to `run`, under an id of the registry's own; the answer comes back by that id. */
  private exchange(p: Program, run: ConnectorRun, message: Message, o: { deadline: number; signal?: AbortSignal; reason?: Reason }): Promise<Message> {
    const n = p.nextId++
    return new Promise<Message>((resolve, reject) => {
      let settled = false
      const end = (v: Message | Error) => {
        if (settled) return
        settled = true
        clearTimeout(t); o.signal?.removeEventListener('abort', abort)
        p.pending.delete(n)
        if (v instanceof Error) {
          // the program may still be at it: told the request is cancelled, while it reads (never buffered for it)
          if (p.run === run && p.writable) { try { if (!run.send(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: n, reason: 'the caller stopped waiting' } }))) this.blocked(p, run) } catch {} }
          reject(v)
        } else resolve(v)
      }
      const t = setTimeout(() => end(new NetError(o.reason ?? 'timeout')), Math.max(0, o.deadline - this.now()))
      const abort = () => end(new NetError('timeout'))
      if (o.signal?.aborted) return end(new NetError('timeout'))
      o.signal?.addEventListener('abort', abort, { once: true })
      p.pending.set(n, end)
      this.write(p, run, JSON.stringify({ ...message, id: n }), o, () => !settled).catch((e: Error) => end(e))
    })
  }

  /** Write one line once the connection is not full; a write that fills it holds every later one until it drained. */
  private async write(p: Program, run: ConnectorRun, line: string, o: { deadline: number; signal?: AbortSignal }, wanted: () => boolean = () => true): Promise<void> {
    while (!p.writable) {
      if (!wanted()) return
      if (p.run !== run) throw new ProgramError('stopped', 'the program stopped')
      if (this.now() >= o.deadline || o.signal?.aborted) throw new NetError('timeout')
      await new Promise<void>((r) => {
        const t = setTimeout(go, Math.max(0, Math.min(o.deadline - this.now(), 60_000)))
        function go() { clearTimeout(t); r() }
        p.drainWaiters.push(go)
      })
    }
    if (!wanted()) return
    if (p.run !== run) throw new ProgramError('stopped', 'the program stopped')
    if (!run.send(line)) this.blocked(p, run)
  }

  private blocked(p: Program, run: ConnectorRun) {
    if (!p.writable) return
    p.writable = false
    void run.drained().then(() => {
      if (p.run === run) p.writable = true
      const ws = p.drainWaiters.splice(0)
      for (const w of ws) w()
    })
  }

  /** A line the program wrote: an answer to one of ours, a request of its own (answered: ping, else "not supported";
   * never buffered while the connection is full), or a notification (not used). */
  private fromProgram(p: Program, run: ConnectorRun, line: string) {
    let m: Message
    try { m = JSON.parse(line) } catch { return }
    if (!m || typeof m !== 'object' || Array.isArray(m)) return
    if (typeof m.id === 'number' && ('result' in m || 'error' in m) && !('method' in m)) { p.pending.get(m.id)?.(m); return }
    if (typeof m.method === 'string' && m.id !== undefined && m.id !== null && p.run === run && p.writable) {
      const answer = m.method === 'ping' ? { jsonrpc: '2.0', id: m.id, result: {} } : { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'not supported by this client' } }
      try { if (!run.send(JSON.stringify(answer))) this.blocked(p, run) } catch {}
    }
  }

  /** A run ended: its calls fail; an end this registry did not cause is a crash. */
  private ended(p: Program, run: ConnectorRun, why: string) {
    if (p.run !== run) return
    p.run = null; p.writable = true; p.initResult = undefined; p.initializedSent = false
    const msg = `${p.name || 'The program'} stopped${why ? ` (${why})` : ''}`
    for (const end of [...p.pending.values()]) end(new ProgramError('stopped', msg))
    p.pending.clear()
    for (const w of p.drainWaiters.splice(0)) w()
    if (p.stopped.has(run)) return
    if (!p.spoke) p.quitBeforeMcp = run.stderrTail()
    this.deps.log?.warn('connector program ended by itself', { id: p.id, why: why || 'exited' })
    this.noteCrash(p, run.stderrTail())
  }

  private noteCrash(p: Program, tail: string) {
    const now = this.now()
    p.crashes = [...p.crashes.filter((t) => now - t < CRASH_WINDOW_MS), now]
    if (p.crashes.length < CRASH_LIMIT || p.needsLook !== null) return
    p.needsLook = tail
    for (const w of p.waiting.splice(0)) w.reject(needsLookError(p))
    try { this.deps.onNeedsLook?.(p.id, tail) } catch {}
  }

  private async stopRun(p: Program, run: ConnectorRun, why: string) {
    p.stopped.add(run)
    await run.stop(why).catch(() => {})
  }

  /** Stop the connection's program (it starts again at its next call). */
  async stop(id: string, why = 'stopped'): Promise<void> {
    const p = this.progs.get(id)
    if (!p) return
    if (p.starting) await p.starting.catch(() => {})
    if (p.stopping) return p.stopping
    const run = p.run
    if (!run) return
    // marked before any await: a call that comes meanwhile waits for the stop (ensure), never gets this process
    p.stopping = (async () => {
      try { await this.stopRun(p, run, why) } finally { this.ended(p, run, why); p.stopping = null }
    })()
    return p.stopping
  }

  /** The connection went (Remove): its program stops and nothing of it is kept here. */
  async remove(id: string): Promise<void> {
    await this.stop(id, 'removed')
    const p = this.progs.get(id)
    if (p) for (const w of p.waiting.splice(0)) w.reject(new ProgramError('stopped', 'the connection was removed'))
    this.progs.delete(id)
  }

  /** Someone checks the connection again: the crash count and "needs a look" go. */
  reset(id: string): void {
    const p = this.progs.get(id)
    if (p) { p.crashes = []; p.needsLook = null }
  }

  /** Idle programs and programs no longer allowed are stopped (every SWEEP_MS; tests call it). */
  async sweep(): Promise<string[]> {
    const out: string[] = []
    const now = this.now()
    for (const p of [...this.progs.values()]) {
      if (!p.run) continue
      const allowed = this.deps.allowed ? this.deps.allowed(p.id) : true
      if (!allowed) { out.push(p.id); await this.stop(p.id, 'turned off'); continue }
      if (p.active === 0 && !p.waiting.length && now - p.lastUsed >= IDLE_MS) { out.push(p.id); await this.stop(p.id, 'idle') }
    }
    return out
  }

  /** What runs now (tests, Admin's row later): whether it is running, its calls running and waiting, its state. */
  state(id: string): { running: boolean; inFlight: number; waiting: number; needsLook: string | null; crashes: number } {
    const p = this.progs.get(id)
    return { running: !!p?.run, inFlight: p?.active ?? 0, waiting: p?.waiting.length ?? 0, needsLook: p?.needsLook ?? null, crashes: p?.crashes.length ?? 0 }
  }
  /** The program ended by itself before it ever answered MCP's initialize (since this server started): its redacted
   * stderr tail ('' when it printed none), else null (it answered, it is still starting, or something else stopped it) */
  quitBeforeMcp(id: string): string | null { const p = this.progs.get(id); return p && !p.spoke ? p.quitBeforeMcp : null }
  running(): string[] { return [...this.progs.values()].filter((p) => p.run).map((p) => p.id) }

  /** Stop everything (the server stops; tests). */
  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const id of [...this.progs.keys()]) await this.stop(id, 'the server stopped')
  }
}

const needsLookError = (p: Program) => new ProgramError('needs_look', `${p.name || 'The program'} stopped working on the team server (it crashed ${CRASH_LIMIT} times within ${CRASH_WINDOW_MS / 60_000} minutes) and needs a look: whoever manages it checks it in Settings › Connectors${p.needsLook ? `. Its last words: ${p.needsLook.trim().split('\n').slice(-3).join(' | ').slice(0, 300)}` : ''}`)
