// WebSocket client for GET /api/ws (protocol: shared/src/api/ws.ts).
//
// - One socket per window. Resume after a drop with ?epoch=E&after=N; the server replays what was missed, or says
//   `reset` (server restarted) / `resync` (we fell out of its buffer) and the app reloads from REST.
// - Events carry a per-user seq; anything at or below the last applied seq is a duplicate and is dropped. A resumed
//   hello says the user's seq at that moment: the events up to it are the replay of what was missed (`replay: true`),
//   so nothing that reacts to new things (the room sound, lib/roomSound.ts) takes them for new.
// - Reconnect: 0–1 s random, then 1, 2, 4 … s up to 10 s. After 30 s without a connection the state becomes
//   'offline' (the banner then says "can't reach the team server"); a dropped link alone is 'reconnecting'.
// - Close 4401 = signed out, 4428 = signed in with a step left (the code: no reconnect either), 4409 = the same window id connected elsewhere (duplicated tab): take a
//   new window id and reconnect. App-level ping every 20 s; no pong within 10 s → treat the link as dead.
// - `presence` (who is online or away, docs/DECISIONS.md "접속 상태") is a state, not an event: the whole list after
//   each hello, then changes, never replayed (onPresence). Read person by person (readPresence): an entry this page
//   cannot read (a state a later server adds) is skipped, not the whole frame, so an older page keeps every other dot.
//   This window's own `presence` frame is never queued while disconnected (only the newest state matters, and it is
//   sent again after each hello).
// - `room.typing` (someone else is writing in a room's or thread's box, docs/DECISIONS.md "입력 중 표시") is a state too:
//   no seq, never replayed (onTyping). This window's own `room.typing` is never queued while disconnected (a "typing"
//   from a minute ago would be wrong when it arrives; the receivers expire it anyway).
import { ClientFrame, frameOverPostSize, PresenceFrame as PresenceFrameSchema, ServerEvent as ServerEventSchema, ServerFrame, WS_PATH, WS_PROTOCOL, WsClose, type PresenceFrame, type RoomTypingFrame, type ServerEvent } from '@mycel/shared/api'

/** the event names this page knows (one it cannot read is then a shape it no longer agrees with) */
const KNOWN_EVENTS: ReadonlySet<string> = new Set(ServerEventSchema.options.map((o) => o.shape.type.value as string))
/** unreadable events within this long make one reload of the app's state, and such reloads come at most this often (a
 * page left open on an old version would otherwise reload everything during each streamed answer) */
export const UNREADABLE_RESYNC_MS = 2000
export const UNREADABLE_RESYNC_EVERY_MS = 60_000

export type ConnState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'offline' | 'signed-out'

export interface WsLike {
  readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  onopen: ((ev: unknown) => void) | null
  onclose: ((ev: { code: number; reason?: string }) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onerror: ((ev: unknown) => void) | null
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(id: unknown): void
  now(): number
}

export interface RealtimeOptions {
  /** ws(s)://host — default: from location */
  baseUrl: string
  windowId: () => string
  /** the desktop app's in-app browser version (DesktopBridge.browser.version; 0 or absent: none): sent as `pane=` so
   * the server offers the tools this app runs (file_upload) */
  pane?: () => number
  /** the desktop app's computer (DesktopBridge.device): sent as `dn=`, `dv=`, `dc=` (docs/decisions/20261201-device-facts-phase0.md) */
  device?: () => { name?: string; osVersion?: string; computer?: string } | undefined
  renewWindowId: () => string
  createSocket: (url: string, protocols: string[]) => WsLike
  /** send one frame (its JSON) by POST /api/ws/frames instead of the socket; true: the server took it. A frame larger than
   * FRAME_POST_BYTES goes this way when given: a team reached through the relay closes a socket whose message is over
   * 4 MB (docs/decisions/20261223-large-frames-over-http.md) */
  postFrame?: (json: string) => Promise<boolean>
  /** replay: sent again after a reconnect (it happened while this window was away), not just now */
  onEvent: (ev: ServerEvent, meta: { replay: boolean }) => void
  /** server restarted / we missed too much: reload chats and messages from REST */
  onReload: (reason: 'reset' | 'resync') => void
  /** code: the close code that signed this link out (4401, 4428), when a close did (not session.ended) */
  onState?: (s: ConnState, code?: number) => void
  /** server version from hello (to notice an update) */
  onHello?: (h: { serverVersion: string; resumed: boolean; epoch: string }) => void
  /** who is online or away: the whole list (full) after each hello, then changes */
  onPresence?: (f: PresenceFrame) => void
  /** someone else is writing in a room's or thread's box, or stopped */
  onTyping?: (f: RoomTypingFrame) => void
  timers?: Timers
  random?: () => number
  pingIntervalMs?: number
  pongTimeoutMs?: number
  offlineAfterMs?: number
}

const realTimers: Timers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
}

const OPEN = 1
export const OUTBOX_MAX_FRAMES = 200

/** When this window last heard its live connection (any frame: an event, presence, a pong). A link quiet for longer than
 * a ping and its answer (LIVE_QUIET_MS) may be dead without the browser knowing yet, a computer waking from sleep: what
 * it would have said meanwhile is not known (store/rooms.ts keptFor). */
let heard = 0
export const lastHeard = () => heard
export const noteHeard = (at = Date.now()) => { heard = at }
/** a ping every 20 s, its answer within 10 s */
export const LIVE_QUIET_MS = 30_000

const PRESENCE_ENTRY = PresenceFrameSchema.shape.people.element
/** A `presence` frame read leniently: each entry it can read (an id and a known state), the others skipped (a state a
 * later server adds must not blank every dot of an older page). Null when the frame itself is not one (no `full`, no
 * list). */
export function readPresence(json: unknown): PresenceFrame | null {
  const f = json as { type?: unknown; full?: unknown; people?: unknown } | null
  if (!f || f.type !== 'presence' || typeof f.full !== 'boolean' || !Array.isArray(f.people)) return null
  const people: PresenceFrame['people'] = []
  for (const p of f.people) {
    const r = PRESENCE_ENTRY.safeParse(p)
    if (r.success) people.push(r.data)
  }
  return { type: 'presence', full: f.full, people }
}
export const OUTBOX_MAX_BYTES = 16 * 1024 * 1024

/** Backoff before reconnect attempt n (0-based): first 0–1 s random, then 1, 2, 4, 8, 10, 10 … s. */
export function backoffMs(attempt: number, random: () => number): number {
  if (attempt <= 0) return Math.floor(random() * 1000)
  return Math.min(10_000, 1000 * 2 ** (attempt - 1))
}

export class RealtimeClient {
  private ws: WsLike | null = null
  private epoch: string | null = null
  private lastSeq = 0
  /** a resumed hello's seq: events up to it are the server's replay */
  private replayUpTo = 0
  private attempt = 0
  private state: ConnState = 'idle'
  private stopped = true
  private retryTimer: unknown = null
  private pingTimer: unknown = null
  private pongTimer: unknown = null
  private downSince: number | null = null
  private offlineTimer: unknown = null
  private outbox: string[] = []
  private outboxBytes = 0
  /** a reset/resync already asked the app to reload on this connection (hello may say "not resumed" too) */
  private reloadedThisConn = false
  /** a reload asked for after an event this page could not read, and when the last such reload ran */
  private unreadableTimer: unknown = null
  private unreadableAt = -Infinity
  private readonly t: Timers
  private readonly rnd: () => number

  constructor(private o: RealtimeOptions) {
    this.t = o.timers ?? realTimers
    this.rnd = o.random ?? Math.random
  }

  get connState() { return this.state }
  get position() { return { epoch: this.epoch, seq: this.lastSeq } }

  start() {
    if (!this.stopped) return
    this.stopped = false
    this.connect()
  }

  stop() {
    this.stopped = true
    this.clearTimers()
    const ws = this.ws
    this.ws = null
    if (ws) {
      ws.onclose = null
      ws.onmessage = null
      try { ws.close(1000, 'bye') } catch { /* already closed */ }
    }
    this.setState('idle')
  }

  /** Reconnect right away (browser came back online, tab became visible after a long sleep). */
  nudge() {
    if (this.stopped || this.state === 'open' || this.state === 'connecting' || this.state === 'signed-out') return
    if (this.retryTimer) this.t.clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.attempt = 0
    this.connect()
  }

  /** The browser says it went offline: the link is taken as down at once, so the banner and a message waiting to send
   * say so now, not after the next ping's wait (audit 12-02 #38: about 10 seconds). It reconnects as after any drop. */
  lost() {
    if (this.stopped || this.state !== 'open' || !this.ws) return
    const dead = this.ws
    dead.onclose = null
    try { dead.close(4000, 'offline') } catch { /* ignore */ }
    this.onClose(4000)
  }

  /**
   * Send a client frame; queued while disconnected (browser.result must not get lost). The queue is bounded (a
   * browser.result can carry a screenshot): past OUTBOX_MAX_FRAMES or OUTBOX_MAX_BYTES the oldest frames are dropped —
   * the server has long given up on those calls by then.
   */
  send(frame: ClientFrame): boolean {
    const s = JSON.stringify(ClientFrame.parse(frame))
    if (this.ws && this.ws.readyState === OPEN && this.state === 'open') { this.out(this.ws, s); return true }
    // (`looking`, what this window shows: only the newest state matters, and it goes again after each hello,
    // lib/lookingAt.ts)
    if (frame.type !== 'ping' && frame.type !== 'presence' && frame.type !== 'room.typing' && frame.type !== 'looking') this.queue(s)
    return false
  }

  private queue(s: string) {
    this.outbox.push(s)
    this.outboxBytes += s.length
    while (this.outbox.length > OUTBOX_MAX_FRAMES || (this.outboxBytes > OUTBOX_MAX_BYTES && this.outbox.length > 1)) this.outboxBytes -= this.outbox.shift()!.length
  }

  /** One frame on the open socket, or by POST when it is larger than a relayed socket takes. A POST the server did not
   * take goes on this socket when it is still the open one (a team on its own address takes 16 MB there), else it waits
   * in the outbox for the reconnect. */
  private out(ws: WsLike, s: string) {
    if (!this.o.postFrame || !frameOverPostSize(s)) { ws.send(s); return }
    void this.o.postFrame(s).catch(() => false).then((ok) => {
      if (ok) return
      if (this.ws === ws && ws.readyState === OPEN && this.state === 'open') ws.send(s)
      else if (!this.stopped) this.queue(s)
    })
  }

  /** Frames waiting for the connection (tests). */
  get queued() { return this.outbox.length }

  private setState(s: ConnState, code?: number) {
    if (this.state === s) return
    this.state = s
    this.o.onState?.(s, code)
  }

  private url(): string {
    const q = new URLSearchParams({ windowId: this.o.windowId() })
    const pane = this.o.pane?.() ?? 0
    if (Number.isInteger(pane) && pane > 0) q.set('pane', String(pane))
    // the desktop app's word on its computer (DesktopBridge.device): display facts for the AI and Settings
    const device = this.o.device?.()
    if (device) {
      if (device.name) q.set('dn', device.name.slice(0, 80))
      if (device.osVersion) q.set('dv', device.osVersion.slice(0, 80))
      if (device.computer) q.set('dc', device.computer.slice(0, 64))
    }
    if (this.epoch) {
      q.set('epoch', this.epoch)
      q.set('after', String(this.lastSeq))
    }
    return `${this.o.baseUrl}${WS_PATH}?${q}`
  }

  private connect() {
    if (this.stopped) return
    this.setState(this.attempt === 0 && this.downSince === null ? 'connecting' : this.state === 'offline' ? 'offline' : 'reconnecting')
    let ws: WsLike
    try {
      ws = this.o.createSocket(this.url(), [WS_PROTOCOL])
    } catch {
      this.scheduleRetry()
      return
    }
    this.ws = ws
    this.reloadedThisConn = false
    ws.onopen = () => { /* wait for hello before calling it open */ }
    ws.onerror = () => { /* onclose follows */ }
    ws.onmessage = (m) => this.onMessage(m.data)
    ws.onclose = (ev) => this.onClose(ev.code)
  }

  private onMessage(raw: unknown) {
    if (typeof raw !== 'string') return
    noteHeard()
    let json: unknown
    try { json = JSON.parse(raw) } catch { return }
    if ((json as { type?: unknown } | null)?.type === 'presence') {
      // a state, read person by person (readPresence); never an event, so it takes no seq
      const f = readPresence(json)
      if (f) this.o.onPresence?.(f)
      return
    }
    const parsed = ServerFrame.safeParse(json)
    if (!parsed.success) {
      // a newer server's event we don't know yet: ignore, don't break the socket. But an event this page knows by name
      // and cannot read (the server was updated under a page that stayed open): what it said is lost, so the app reads
      // its state again over REST (a room read on another device would otherwise leave its badge here for good), once
      // for those that come close together
      const type = (json as { type?: unknown } | null)?.type
      if (typeof type === 'string' && KNOWN_EVENTS.has(type) && !this.unreadableTimer) {
        const wait = Math.max(UNREADABLE_RESYNC_MS, this.unreadableAt + UNREADABLE_RESYNC_EVERY_MS - this.t.now())
        this.unreadableTimer = this.t.setTimeout(() => {
          this.unreadableTimer = null
          if (this.stopped) return
          this.unreadableAt = this.t.now()
          this.o.onReload('resync')
        }, wait)
      }
      return
    }
    const f = parsed.data
    switch (f.type) {
      case 'hello': {
        const restarted = this.epoch !== null && f.epoch !== this.epoch
        this.epoch = f.epoch
        this.replayUpTo = f.resumed ? f.seq : 0
        if (!f.resumed) {
          // fresh window, or the server could not resume us: anything we had may be stale
          if ((restarted || this.lastSeq > 0) && !this.reloadedThisConn) {
            this.reloadedThisConn = true
            this.reload('reset')
          }
          this.lastSeq = f.seq
        }
        this.attempt = 0
        this.downSince = null
        if (this.offlineTimer) this.t.clearTimeout(this.offlineTimer)
        this.offlineTimer = null
        this.setState('open')
        this.o.onHello?.({ serverVersion: f.serverVersion, resumed: f.resumed, epoch: f.epoch })
        this.flushOutbox()
        this.schedulePing()
        return
      }
      case 'reset':
      case 'resync':
        this.epoch = f.epoch
        this.lastSeq = f.seq
        if (!this.reloadedThisConn) this.reload(f.type)
        this.reloadedThisConn = true
        return
      case 'pong':
        if (this.pongTimer) this.t.clearTimeout(this.pongTimer)
        this.pongTimer = null
        return
      case 'error':
        return
      case 'presence':
        return // read above (readPresence)
      case 'room.typing':
        this.o.onTyping?.(f)
        return
      default: {
        if (f.seq <= this.lastSeq) return // replayed twice
        this.lastSeq = f.seq
        this.o.onEvent(f, { replay: f.seq <= this.replayUpTo })
        if (f.type === 'session.ended') this.signedOut()
      }
    }
  }

  /** The app reads its state again: what an unreadable event lost is in it too. */
  private reload(reason: 'reset' | 'resync') {
    if (this.unreadableTimer) this.t.clearTimeout(this.unreadableTimer)
    this.unreadableTimer = null
    this.o.onReload(reason)
  }

  private flushOutbox() {
    const ws = this.ws
    while (ws && this.outbox.length && ws.readyState === OPEN) {
      const s = this.outbox.shift()!
      this.outboxBytes -= s.length
      this.out(ws, s)
    }
  }

  private onClose(code: number) {
    this.ws = null
    this.clearPing()
    if (this.stopped) return
    // 4428: signed in with a step left (the second factor): stop like at 4401; the app asks /api/me and shows the step
    if (code === WsClose.unauthorized || code === WsClose.signInStep) return this.signedOut(code)
    if (code === WsClose.replaced) {
      // duplicated tab (same sessionStorage): this one takes a new id
      this.o.renewWindowId()
      this.attempt = 0
    }
    if (code === WsClose.badRequest) this.o.renewWindowId()
    this.scheduleRetry()
  }

  private signedOut(code?: number) {
    this.stopped = true
    this.clearTimers()
    const ws = this.ws
    this.ws = null
    if (ws) {
      ws.onclose = null
      try { ws.close(1000) } catch { /* ignore */ }
    }
    this.setState('signed-out', code)
  }

  private scheduleRetry() {
    if (this.stopped) return
    if (this.downSince === null) {
      this.downSince = this.t.now()
      const after = this.o.offlineAfterMs ?? 30_000
      this.offlineTimer = this.t.setTimeout(() => {
        this.offlineTimer = null
        if (this.state !== 'open' && !this.stopped) this.setState('offline')
      }, after)
    }
    if (this.state !== 'offline') this.setState('reconnecting')
    const wait = backoffMs(this.attempt++, this.rnd)
    this.retryTimer = this.t.setTimeout(() => {
      this.retryTimer = null
      this.connect()
    }, wait)
  }

  private schedulePing() {
    if (this.pingTimer) this.t.clearTimeout(this.pingTimer)
    const every = this.o.pingIntervalMs ?? 20_000
    this.pingTimer = this.t.setTimeout(() => {
      this.pingTimer = null
      const ws = this.ws
      if (!ws || ws.readyState !== OPEN) return
      ws.send(JSON.stringify({ type: 'ping', t: this.t.now() }))
      if (!this.pongTimer) this.pongTimer = this.t.setTimeout(() => {
        // no answer: the link is dead even if the browser hasn't noticed (relay connections can hang)
        this.pongTimer = null
        const dead = this.ws
        if (dead) {
          dead.onclose = null
          try { dead.close(4000, 'ping timeout') } catch { /* ignore */ }
          this.onClose(4000)
        }
      }, this.o.pongTimeoutMs ?? 10_000)
      this.schedulePing()
    }, every)
  }

  private clearPing() {
    if (this.pingTimer) this.t.clearTimeout(this.pingTimer)
    if (this.pongTimer) this.t.clearTimeout(this.pongTimer)
    this.pingTimer = this.pongTimer = null
  }

  private clearTimers() {
    this.clearPing()
    if (this.retryTimer) this.t.clearTimeout(this.retryTimer)
    if (this.offlineTimer) this.t.clearTimeout(this.offlineTimer)
    if (this.unreadableTimer) this.t.clearTimeout(this.unreadableTimer)
    this.retryTimer = this.offlineTimer = this.unreadableTimer = null
  }
}

export function defaultWsBase(): string {
  const { protocol, host } = window.location
  return `${protocol === 'https:' ? 'wss:' : 'ws:'}//${host}`
}
