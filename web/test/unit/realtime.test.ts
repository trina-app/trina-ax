import { describe, expect, test } from 'bun:test'
import { uuidv7, WsClose, type ServerEvent } from '@mycel/shared/api'
import { backoffMs, OUTBOX_MAX_BYTES, OUTBOX_MAX_FRAMES, RealtimeClient, UNREADABLE_RESYNC_EVERY_MS, UNREADABLE_RESYNC_MS, type ConnState, type RealtimeOptions, type Timers, type WsLike } from '../../src/lib/realtime'

class FakeSocket implements WsLike {
  readyState = 0
  sent: string[] = []
  onopen: WsLike['onopen'] = null
  onclose: WsLike['onclose'] = null
  onmessage: WsLike['onmessage'] = null
  onerror: WsLike['onerror'] = null
  constructor(public url: string, public protocols: string[]) {}
  send(d: string) {
    this.sent.push(d)
  }
  close(code = 1000) {
    this.readyState = 3
    this.onclose?.({ code })
  }
  open() {
    this.readyState = 1
    this.onopen?.({})
  }
  recv(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) })
  }
  drop(code: number) {
    this.readyState = 3
    this.onclose?.({ code })
  }
}

class FakeTimers implements Timers {
  t = 0
  q: { id: number; at: number; fn: () => void }[] = []
  n = 0
  setTimeout(fn: () => void, ms: number) {
    const id = ++this.n
    this.q.push({ id, at: this.t + ms, fn })
    return id
  }
  clearTimeout(id: unknown) {
    this.q = this.q.filter((x) => x.id !== id)
  }
  now() {
    return this.t
  }
  advance(ms: number) {
    const end = this.t + ms
    for (;;) {
      this.q.sort((a, b) => a.at - b.at)
      const next = this.q[0]
      if (!next || next.at > end) break
      this.q.shift()
      this.t = next.at
      next.fn()
    }
    this.t = end
  }
}

const CHAT = uuidv7()
const MSG = uuidv7()
const delta = (seq: number, offset: number, text: string) => ({ type: 'message.delta', seq, at: 0, data: { chatId: CHAT, messageId: MSG, offset, text } })
const hello = (epoch: string, seq: number, resumed = false) => ({ type: 'hello', epoch, seq, resumed, windowId: 'w1234567', serverVersion: '1.0.0', pingIntervalMs: 20000 })

function setup(extra: Partial<RealtimeOptions> = {}) {
  const sockets: FakeSocket[] = []
  const events: ServerEvent[] = []
  const reloads: string[] = []
  const states: ConnState[] = []
  const versions: string[] = []
  const timers = new FakeTimers()
  let win = 'w1234567'
  const client = new RealtimeClient({
    baseUrl: 'ws://team.localhost',
    windowId: () => win,
    renewWindowId: () => (win = 'w' + (sockets.length + 1) + 'abcdefg'),
    createSocket: (url, p) => {
      const s = new FakeSocket(url, p)
      sockets.push(s)
      return s
    },
    onEvent: (e) => events.push(e),
    onReload: (r) => reloads.push(r),
    onState: (s) => states.push(s),
    onHello: (h) => versions.push(h.serverVersion),
    timers,
    random: () => 0.5,
    ...extra,
  })
  return { client, sockets, events, reloads, states, timers, versions, win: () => win }
}

describe('RealtimeClient', () => {
  test('connects with the window id and the mycel.v1 subprotocol; open after hello', () => {
    const r = setup()
    r.client.start()
    const s = r.sockets[0]!
    expect(s.url).toBe('ws://team.localhost/api/ws?windowId=w1234567')
    expect(s.protocols).toEqual(['mycel.v1'])
    s.open()
    expect(r.client.connState).toBe('connecting')
    s.recv(hello('E1', 5))
    expect(r.client.connState).toBe('open')
    expect(r.client.position).toEqual({ epoch: 'E1', seq: 5 })
    expect(r.versions).toEqual(['1.0.0'])
  })

  test('events are applied once, in seq order; unknown frames are ignored', () => {
    const r = setup()
    r.client.start()
    const s = r.sockets[0]!
    s.open()
    s.recv(hello('E1', 0))
    s.recv(delta(1, 0, 'Hel'))
    s.recv(delta(1, 0, 'Hel')) // replayed twice
    s.recv({ type: 'future.event', seq: 2, at: 0, data: {} })
    s.recv(delta(2, 3, 'lo'))
    expect(r.events.map((e) => e.seq)).toEqual([1, 2])
  })

  test('navFolders.changed (docs/DECISIONS.md "List folders") is read and passed on; the stream goes on after it', () => {
    const r = setup()
    r.client.start()
    const s = r.sockets[0]!
    s.open()
    s.recv(hello('E1', 0))
    s.recv({ type: 'navFolders.changed', seq: 1, at: 0, data: { kind: 'rooms' } })
    s.recv(delta(2, 0, 'Hi'))
    expect(r.events.map((e) => [e.type, e.seq])).toEqual([['navFolders.changed', 1], ['message.delta', 2]])
    expect(r.reloads).toEqual([])
  })

  test('an event this page knows by name but cannot read (the server was updated under it): a reload of the state, at most one a minute', () => {
    const r = setup()
    r.client.start()
    const s = r.sockets[0]!
    s.open()
    s.recv(hello('E1', 0))
    // (the server already asked for a reload on this connection)
    s.recv({ type: 'resync', epoch: 'E1', seq: 0, reason: 'buffer_overflow' })
    expect(r.reloads).toEqual(['resync'])
    // a room read on my phone in a shape this page does not know: lost, so its badge would stay
    s.recv({ type: 'room.read', seq: 1, at: 0, data: { roomId: uuidv7(), lastReadSeq: 'four' } })
    s.recv({ type: 'room.updated', seq: 2, at: 0, data: { roomId: uuidv7(), change: 'sideways' } })
    expect(r.reloads).toEqual(['resync'])
    r.timers.advance(UNREADABLE_RESYNC_MS)
    expect(r.reloads).toEqual(['resync', 'resync'])
    // the events after them still arrive; one this page has never heard of reloads nothing
    s.recv(delta(3, 0, 'ok'))
    s.recv({ type: 'future.event', seq: 4, at: 0, data: {} })
    r.timers.advance(UNREADABLE_RESYNC_MS * 2)
    expect(r.events.map((e) => e.seq)).toEqual([3])
    expect(r.reloads).toHaveLength(2)
    // more unreadable ones (an answer streaming to a page left on an old version): the next reload a minute after the last
    for (let i = 5; i < 25; i++) s.recv({ type: 'message.delta', seq: i, at: 0, data: {} })
    r.timers.advance(UNREADABLE_RESYNC_MS)
    expect(r.reloads).toHaveLength(2)
    r.timers.advance(UNREADABLE_RESYNC_EVERY_MS)
    expect(r.reloads).toHaveLength(3)
    // a reload the server asks for (here: a new connection the server could not resume) covers a pending one
    s.recv({ type: 'room.read', seq: 25, at: 0, data: {} })
    s.drop(1006)
    r.timers.advance(500)
    const s2 = r.sockets[1]!
    s2.open()
    s2.recv(hello('E2', 0))
    expect(r.reloads).toEqual(['resync', 'resync', 'resync', 'reset'])
    r.timers.advance(UNREADABLE_RESYNC_EVERY_MS * 2)
    expect(r.reloads).toHaveLength(4)
    // none once stopped
    s2.recv({ type: 'room.read', seq: 1, at: 0, data: {} })
    r.client.stop()
    r.timers.advance(UNREADABLE_RESYNC_EVERY_MS * 2)
    expect(r.reloads).toHaveLength(4)
  })

  test('inside the desktop app the in-app browser version goes along (pane=), so the server offers file_upload; none: no pane', () => {
    const sockets: FakeSocket[] = []
    const make = (pane: () => number) => new RealtimeClient({
      baseUrl: 'ws://team.localhost', windowId: () => 'w1234567', renewWindowId: () => 'w7654321', pane,
      createSocket: (url, p) => { const s = new FakeSocket(url, p); sockets.push(s); return s },
      onEvent: () => {}, onReload: () => {}, timers: new FakeTimers(), random: () => 0.5,
    })
    make(() => 1).start()
    make(() => 0).start()
    expect(sockets[0]!.url).toBe('ws://team.localhost/api/ws?windowId=w1234567&pane=1')
    expect(sockets[1]!.url).toBe('ws://team.localhost/api/ws?windowId=w1234567')
  })

  test('a resumed connection marks what the server replays (up to its hello seq) as a replay, nothing after it', () => {
    const replays: [number, boolean][] = []
    const sockets: FakeSocket[] = []
    const timers = new FakeTimers()
    const client = new RealtimeClient({
      baseUrl: 'ws://team.localhost', windowId: () => 'w1234567', renewWindowId: () => 'w7654321',
      createSocket: (url, p) => { const s = new FakeSocket(url, p); sockets.push(s); return s },
      onEvent: (e, meta) => replays.push([e.seq, meta.replay]), onReload: () => {}, timers, random: () => 0.5,
    })
    client.start()
    sockets[0]!.open()
    sockets[0]!.recv(hello('E1', 0))
    sockets[0]!.recv(delta(1, 0, 'a'))
    sockets[0]!.drop(1006)
    timers.advance(500)
    sockets[1]!.open()
    sockets[1]!.recv(hello('E1', 3, true))
    sockets[1]!.recv(delta(2, 1, 'b'))
    sockets[1]!.recv(delta(3, 2, 'c'))
    sockets[1]!.recv(delta(4, 3, 'd'))
    // a server that could not resume: what follows its hello is new again
    sockets[1]!.drop(1006)
    timers.advance(500)
    sockets[2]!.open()
    sockets[2]!.recv(hello('E2', 9))
    sockets[2]!.recv(delta(10, 4, 'e'))
    expect(replays).toEqual([[1, false], [2, true], [3, true], [4, false], [10, false]])
    client.stop()
  })

  test('resumes with epoch and after; replays continue without a reload', () => {
    const r = setup()
    r.client.start()
    r.sockets[0]!.open()
    r.sockets[0]!.recv(hello('E1', 0))
    r.sockets[0]!.recv(delta(1, 0, 'a'))
    r.sockets[0]!.drop(1006)
    expect(r.client.connState).toBe('reconnecting')
    r.timers.advance(500) // first retry: 0–1 s random (random() = 0.5)
    const s2 = r.sockets[1]!
    expect(s2.url).toContain('epoch=E1')
    expect(s2.url).toContain('after=1')
    s2.open()
    s2.recv(hello('E1', 3, true))
    s2.recv(delta(2, 1, 'b'))
    s2.recv(delta(3, 2, 'c'))
    expect(r.events.map((e) => e.seq)).toEqual([1, 2, 3])
    expect(r.reloads).toEqual([])
  })

  test('server restart (new epoch) asks for a reload once', () => {
    const r = setup()
    r.client.start()
    r.sockets[0]!.open()
    r.sockets[0]!.recv(hello('E1', 4))
    r.sockets[0]!.drop(WsClose.serviceRestart)
    r.timers.advance(1000)
    const s2 = r.sockets[1]!
    s2.open()
    s2.recv(hello('E2', 0))
    s2.recv({ type: 'reset', epoch: 'E2', seq: 0, reason: 'epoch_mismatch' })
    expect(r.reloads).toEqual(['reset'])
    expect(r.client.position).toEqual({ epoch: 'E2', seq: 0 })
  })

  test('resync when we fell out of the buffer', () => {
    const r = setup()
    r.client.start()
    r.sockets[0]!.open()
    r.sockets[0]!.recv(hello('E1', 1))
    r.sockets[0]!.recv({ type: 'resync', epoch: 'E1', seq: 900, reason: 'buffer_overflow' })
    expect(r.reloads).toEqual(['resync'])
    r.sockets[0]!.recv(delta(900, 0, 'old'))
    r.sockets[0]!.recv(delta(901, 0, 'new'))
    expect(r.events.map((e) => e.seq)).toEqual([901])
  })

  test('4401 means signed out: no reconnect', () => {
    const r = setup()
    r.client.start()
    r.sockets[0]!.drop(WsClose.unauthorized)
    r.timers.advance(60_000)
    expect(r.sockets).toHaveLength(1)
    expect(r.client.connState).toBe('signed-out')
  })

  test('4428 (signed in, the code step left) stops too: the app asks /api/me and shows the step', () => {
    const r = setup()
    r.client.start()
    r.sockets[0]!.drop(WsClose.signInStep)
    r.timers.advance(60_000)
    expect(r.sockets).toHaveLength(1)
    expect(r.client.connState).toBe('signed-out')
  })

  test('session.ended stops the client too', () => {
    const r = setup()
    r.client.start()
    r.sockets[0]!.open()
    r.sockets[0]!.recv(hello('E1', 0))
    r.sockets[0]!.recv({ type: 'session.ended', seq: 1, at: 0, data: { reason: 'password_changed' } })
    expect(r.client.connState).toBe('signed-out')
    expect(r.events).toHaveLength(1)
  })

  test('4409 (same window elsewhere) takes a new window id', () => {
    const r = setup()
    r.client.start()
    r.sockets[0]!.drop(WsClose.replaced)
    r.timers.advance(1000)
    expect(r.win()).not.toBe('w1234567')
    expect(r.sockets[1]!.url).toContain(`windowId=${r.win()}`)
  })

  test('backoff 0–1 s, then 1, 2, 4, 8, 10 s; offline after 30 s', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((n) => backoffMs(n, () => 0.25))).toEqual([250, 1000, 2000, 4000, 8000, 10000, 10000])
    const r = setup()
    r.client.start()
    r.sockets[0]!.drop(1006)
    for (let i = 0; i < 6; i++) {
      r.timers.advance(10_000)
      r.sockets.at(-1)!.drop(1006)
    }
    expect(r.states).toContain('offline')
    // back online: nudge connects at once and hello clears the state
    r.client.nudge()
    const s = r.sockets.at(-1)!
    s.open()
    s.recv(hello('E1', 0))
    expect(r.client.connState).toBe('open')
  })

  test("the browser's offline event: the link is down at once (no ping wait), and it reconnects as after a drop", () => {
    const r = setup()
    r.client.start()
    const s = r.sockets[0]!
    s.open()
    s.recv(hello('E1', 0))
    r.client.lost()
    expect(r.client.connState).toBe('reconnecting')
    expect(s.readyState).toBe(3)
    // a second offline event, or one while not open, changes nothing
    r.client.lost()
    expect(r.sockets).toHaveLength(1)
    r.timers.advance(1000)
    expect(r.sockets).toHaveLength(2)
  })

  test('app-level ping; no pong within the timeout = dead link, reconnect', () => {
    const r = setup()
    r.client.start()
    const s = r.sockets[0]!
    s.open()
    s.recv(hello('E1', 0))
    r.timers.advance(20_000)
    expect(JSON.parse(s.sent.at(-1)!).type).toBe('ping')
    r.timers.advance(10_000)
    expect(r.client.connState).toBe('reconnecting')
    r.timers.advance(1000)
    expect(r.sockets).toHaveLength(2)
  })

  test('pong keeps the link', () => {
    const r = setup()
    r.client.start()
    const s = r.sockets[0]!
    s.open()
    s.recv(hello('E1', 0))
    r.timers.advance(20_000)
    s.recv({ type: 'pong', t: 1 })
    r.timers.advance(15_000)
    expect(r.client.connState).toBe('open')
    expect(r.sockets).toHaveLength(1)
  })

  test('frames sent while disconnected wait in the outbox (except pings)', () => {
    const r = setup()
    r.client.start()
    r.client.send({ type: 'browser.ack', callId: 'c1' })
    r.client.send({ type: 'ping', t: 1 })
    const s = r.sockets[0]!
    s.open()
    expect(s.sent).toEqual([])
    s.recv(hello('E1', 0))
    expect(s.sent.map((x) => JSON.parse(x).type)).toEqual(['browser.ack'])
  })

  test('the outbox is bounded while the link is down: oldest frames go first, by count and by size', () => {
    const r = setup()
    r.client.start()
    for (let i = 0; i < OUTBOX_MAX_FRAMES + 50; i++) r.client.send({ type: 'browser.ack', callId: `c${i}` })
    expect(r.client.queued).toBe(OUTBOX_MAX_FRAMES)
    const s = r.sockets[0]!
    s.open()
    s.recv(hello('E1', 0))
    expect(JSON.parse(s.sent[0]!).callId).toBe('c50')
    expect(r.client.queued).toBe(0)
    s.drop(1006)
    // big screenshots: the byte cap holds well below the frame cap
    const big = 'x'.repeat(1_900_000)
    for (let i = 0; i < 10; i++) r.client.send({ type: 'browser.result', result: { callId: `b${i}`, ok: true, content: [{ type: 'text', text: big }] } })
    expect(r.client.queued).toBeLessThanOrEqual(Math.ceil(OUTBOX_MAX_BYTES / big.length))
    expect(r.client.queued).toBeGreaterThan(0)
  })
})

// A frame larger than a relayed socket takes (the relay closes a message over 4 MB with 1009) goes by POST
// /api/ws/frames (docs/decisions/20261223-large-frames-over-http.md)
describe('RealtimeClient large frames', () => {
  const big = (id: string) => ({ type: 'browser.result' as const, result: { callId: id, ok: true, content: [{ type: 'text' as const, text: 'x'.repeat(1_500_000) }] } })
  const flush = () => new Promise((r) => setTimeout(r, 0))

  test('a frame over 1 MB goes by POST, a small one on the socket', async () => {
    const posted: string[] = []
    const r = setup({ postFrame: async (j) => { posted.push(j); return true } })
    r.client.start()
    const s = r.sockets[0]!
    s.open()
    s.recv(hello('E1', 0))
    r.client.send({ type: 'browser.ack', callId: 'c1' })
    r.client.send(big('c1'))
    await flush()
    expect(s.sent.map((x) => JSON.parse(x).type)).toEqual(['browser.ack'])
    expect(posted.map((x) => JSON.parse(x).result.callId)).toEqual(['c1'])
  })

  test('a POST the server did not take goes on the open socket; while disconnected it waits and is posted after the reconnect', async () => {
    let ok = false
    const posted: string[] = []
    const r = setup({ postFrame: async (j) => { posted.push(j); return ok } })
    r.client.start()
    const s = r.sockets[0]!
    s.open()
    s.recv(hello('E1', 0))
    r.client.send(big('c1'))
    await flush()
    expect(s.sent.map((x) => JSON.parse(x).result.callId)).toEqual(['c1'])
    // the socket drops while the POST is out: the frame waits for the reconnect
    let release = (_: boolean) => {}
    const r2 = setup({ postFrame: (j) => { posted.push(j); return new Promise<boolean>((res) => { release = res }) } })
    r2.client.start()
    const a = r2.sockets[0]!
    a.open()
    a.recv(hello('E1', 0))
    r2.client.send(big('c2'))
    a.drop(1006)
    release(false)
    await flush()
    expect(r2.client.queued).toBe(1)
    r2.timers.advance(1000)
    const b = r2.sockets[1]!
    b.open()
    b.recv(hello('E1', 0))
    // posted again (still out), not put on the new socket
    expect(b.sent).toEqual([])
    expect(posted.filter((x) => JSON.parse(x).result.callId === 'c2').length).toBe(2)
  })

  test('without postFrame (tests, an older page): on the socket as before', () => {
    const r = setup()
    r.client.start()
    const s = r.sockets[0]!
    s.open()
    s.recv(hello('E1', 0))
    r.client.send(big('c1'))
    expect(s.sent.length).toBe(1)
  })
})
