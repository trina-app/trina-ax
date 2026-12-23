/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// The extension's live connection (chrome-extension/src/link.ts), the owner's flapping profile on 2026-12-07: a worker
// that wakes calls connect() from its top level and from the event that woke it at once; that opened two sockets with
// one token, the server replaced the first, and the first one's close stopped the second one's pings (the worker then
// slept and the link dropped, again and again). Now: one socket per attempt, an old socket's close changes nothing, and
// a link renewed while connected (the server closes the old token's socket) keeps its new token.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

const local = new Map<string, unknown>()
const store = (m: Map<string, unknown>) => ({
  get: async (k: string | string[]) => Object.fromEntries((Array.isArray(k) ? k : [k]).filter((x) => m.has(x)).map((x) => [x, m.get(x)])),
  set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) m.set(k, v) },
  remove: async (k: string | string[]) => { for (const x of Array.isArray(k) ? k : [k]) m.delete(x) },
})
const ev = () => ({ addListener: () => {} })
/** tabs and windows the extension opened (ask.open) */
const opened: { tabs: { windowId?: number; url?: string; active?: boolean }[]; windows: { url?: string; focused?: boolean; type?: string }[]; focused: number[]; ungrouped: number[]; lastFocused: { id?: number } | null; all: { id: number }[]; groupId: number } = { tabs: [], windows: [], focused: [], ungrouped: [], lastFocused: { id: 7 }, all: [{ id: 7 }], groupId: -1 }
// set in beforeAll and put back in afterAll: other files in the same process (their own chrome, their runs.ts state) run
// before or after this one in any order
const realChrome = (globalThis as unknown as { chrome?: unknown }).chrome
const fakeChrome = {
  storage: { local: store(local), session: store(new Map()) },
  permissions: { contains: async () => false, remove: async () => true, onAdded: ev(), onRemoved: ev() },
  tabs: { query: async () => [], get: async () => ({}), remove: async () => {}, create: async (p: { windowId?: number; url?: string; active?: boolean }) => { opened.tabs.push(p); return { id: 50 + opened.tabs.length, groupId: opened.groupId } }, ungroup: async (id: number) => { opened.ungrouped.push(id) }, onUpdated: ev(), onRemoved: ev(), onActivated: ev(), onCreated: ev() },
  windows: { get: async (id: number) => (opened.all.some((w) => w.id === id) ? { id } : null), getAll: async () => opened.all, remove: async () => {}, onRemoved: ev(),
    getLastFocused: async () => { if (!opened.lastFocused) throw new Error('no window'); return opened.lastFocused },
    create: async (o: { url?: string; focused?: boolean; type?: string }) => { opened.windows.push(o); return {} }, update: async (id: number) => { opened.focused.push(id); return {} } },
  tabGroups: { query: async () => [], onRemoved: ev() },
  debugger: { getTargets: async () => [], detach: async () => {}, onEvent: ev(), onDetach: ev() },
  runtime: { id: 'ext', getURL: (p: string) => `chrome-extension://ext/${p}`, getManifest: () => ({ version: '0.13.0' }), onMessage: ev(), onConnect: ev() },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {}, setPopup: async () => {} },
  sidePanel: { setPanelBehavior: async () => {} },
}

/** a WebSocket the test plays the server of */
class FakeSocket {
  static all: FakeSocket[] = []
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readyState = 0
  sent: { type: string; token?: string }[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) { FakeSocket.all.push(this) }
  send(s: string) { this.sent.push(JSON.parse(s)) }
  close(code = 1000) { this.end(code) }
  /** the server's side */
  open() { this.readyState = 1; this.onopen?.() }
  hello(pingMs = 30) { this.onmessage?.({ data: JSON.stringify({ type: 'hello', linkId: 'l1', user: { name: 'A', username: 'a' }, team: { name: 'T' }, teamHosts: [], pingIntervalMs: pingMs, serverTime: Date.now() }) }) }
  end(code: number) { if (this.readyState === 3) return; this.readyState = 3; queueMicrotask(() => this.onclose?.({ code })) }
  pings() { return this.sent.filter((f) => f.type === 'ping').length }
}
// only while this file runs: other files in the same process use the real WebSocket
const realWebSocket = globalThis.WebSocket

const LINK = { origin: 'http://localhost:9', token: 'T'.repeat(43), linkId: 'l1', user: { name: 'A', username: 'a' }, team: { name: 'T' }, teamHosts: [] }
let link: typeof import('../../chrome-extension/src/link')
let state: typeof import('../../chrome-extension/src/state')
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))
beforeAll(async () => {
  ;(globalThis as unknown as { chrome: unknown }).chrome = fakeChrome
  ;(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeSocket
  link = await import('../../chrome-extension/src/link')
  state = await import('../../chrome-extension/src/state')
})
afterAll(async () => {
  await link.forgetLocally()
  globalThis.WebSocket = realWebSocket
  ;(globalThis as unknown as { chrome: unknown }).chrome = realChrome
})
beforeEach(async () => {
  await link.forgetLocally()
  local.clear()
  local.set('link', { ...LINK })
  state.live.link = null
  FakeSocket.all = []
})

describe('one socket at a time', () => {
  test('connect() from the top level and from the wake event at once (the link not read yet): one socket', async () => {
    await Promise.all([link.connect(), link.connect(), link.connect()])
    expect(FakeSocket.all.length).toBe(1)
    const s = FakeSocket.all[0]!
    s.open()
    expect(s.sent).toEqual([expect.objectContaining({ type: 'auth', token: LINK.token })])
    s.hello()
    expect(state.live.online).toBe(true)
    // open: another wake opens nothing
    await link.connect()
    expect(FakeSocket.all.length).toBe(1)
    await tick(80)
    expect(s.pings()).toBeGreaterThanOrEqual(2)
  })

  test('an old socket closing late never stops the current one\'s pings or marks it offline', async () => {
    await link.connect()
    const a = FakeSocket.all[0]!
    a.open(); a.hello()
    // a new link (the pair page): the old socket closes, a new one opens
    local.set('link', { ...LINK, token: 'N'.repeat(43) })
    a.onclose = ((h) => (e: { code: number }) => setTimeout(() => h?.(e), 30))(a.onclose)
    await link.linked()
    const b = FakeSocket.all[1]!
    b.open(); b.hello()
    expect(b.sent[0]).toMatchObject({ type: 'auth', token: 'N'.repeat(43) })
    // a's close arrives after b's hello
    await tick(60)
    expect(state.live.online).toBe(true)
    const before = b.pings()
    await tick(80)
    expect(b.pings()).toBeGreaterThan(before)
    expect(FakeSocket.all.length).toBe(2)
  })
})

describe('closes', () => {
  test('4401 after the link was renewed (the server dropped the old token\'s socket): the new token stays and connects', async () => {
    await link.connect()
    const a = FakeSocket.all[0]!
    a.open(); a.hello()
    // the pair page kept the renewed link, then the server closed the old socket as revoked
    local.set('link', { ...LINK, token: 'R'.repeat(43) })
    a.end(4401)
    await tick(20)
    expect(local.get('link')).toMatchObject({ token: 'R'.repeat(43) })
    expect(FakeSocket.all.length).toBe(2)
    FakeSocket.all[1]!.open()
    expect(FakeSocket.all[1]!.sent[0]).toMatchObject({ type: 'auth', token: 'R'.repeat(43) })
  })

  test('the link drops (the team server restarts on every deploy): its chats\' runs are finished, so a new task may take their windows; an AI app\'s are not touched', async () => {
    const runs = await import('../../chrome-extension/src/runs')
    await link.connect()
    const a = FakeSocket.all[0]!
    a.open(); a.hello()
    const chat = await runs.runFor('chat-deploy', 'Chat')
    const app = await runs.runFor('mcp:local:keep', 'Claude Code')
    a.end(1006)
    await tick(20)
    expect(chat.finished).toBe(true)
    expect(app.finished).toBeFalsy()
    // the chat's next call makes it live again
    expect((await runs.runFor('chat-deploy', 'Chat')).finished).toBe(false)
    await runs.endRun('chat-deploy'); await runs.endRun('mcp:local:keep')
  })

  test('an update waits for the tasks: a run between two calls counts as going on until its idle limit or its end', async () => {
    const runs = await import('../../chrome-extension/src/runs')
    expect(await runs.tasksActive(new Set())).toBe(false)
    // a call running now
    expect(await runs.tasksActive(new Set(['r1']))).toBe(true)
    // the AI between two steps: no call runs, the run is open
    const r = await runs.runFor('r1', 'Task')
    expect(await runs.tasksActive(new Set())).toBe(true)
    // ten minutes without a call: over, as the sweep sees it
    expect(await runs.tasksActive(new Set(), r.lastCall + runs.RUN_IDLE_MS)).toBe(false)
    // ended (Stop, the server's run.end with close)
    await runs.endRun('r1')
    expect(await runs.tasksActive(new Set())).toBe(false)
  })

  test('4401 for the token it holds: forgotten, as before', async () => {
    await link.connect()
    const a = FakeSocket.all[0]!
    a.open(); a.hello()
    a.end(4401)
    await tick(20)
    expect(local.has('link')).toBe(false)
    expect(state.live.link).toBeNull()
    expect(FakeSocket.all.length).toBe(1)
  })
})

// review of #1530 (e25f753e): the helper's copy of the one Always allow outlives the connection
describe('review: team everything only while connected', () => {
  test('the socket drops (offline, team down): the AI apps here no longer use the team\'s Always allow', async () => {
    const rules = await import('../../chrome-extension/src/local-rules')
    await link.connect()
    const s = FakeSocket.all[0]!
    s.open()
    s.onmessage?.({ data: JSON.stringify({ type: 'hello', linkId: 'l1', user: { name: 'A', username: 'a' }, team: { name: 'T' }, teamHosts: [], pingIntervalMs: 30, serverTime: Date.now(), everything: true }) })
    await tick(20)
    expect(await rules.teamEverything()).toBe(true)
    // the network goes (not a revoke): the person may turn it off at the team now, and no `consent` frame can arrive
    s.end(1006)
    await tick(20)
    expect(await rules.teamEverything()).toBe(false)
  })
})

describe('ask.open: an MCP app\'s site ask opens as a tab here (the owner, 2026-12-18)', () => {
  const frame = (f: unknown) => JSON.stringify(f)
  let n = 0
  const id = () => (++n).toString(16).padStart(32, 'a')
  const connected = async () => { await link.connect(); const s = FakeSocket.all.at(-1)!; s.open(); s.hello(); return s }
  const ask = async (s: FakeSocket, i: string, extra: Record<string, unknown> = {}) => { s.onmessage?.({ data: frame({ type: 'ask.open', id: i, ...extra }) }); await tick(30) }
  beforeEach(() => { opened.tabs = []; opened.windows = []; opened.focused = []; opened.ungrouped = []; opened.lastFocused = { id: 7 }; opened.all = [{ id: 7 }]; opened.groupId = -1 })

  test('says ask-tab; the page is built from the link\'s own origin, never the frame\'s; a bad id or the same id again opens nothing more', async () => {
    const s = await connected()
    expect((s.sent[0] as { features?: string[] }).features).toContain('ask-tab')
    const a = id()
    await ask(s, a, { url: 'https://evil.example/' })
    expect(opened.tabs).toEqual([{ windowId: 7, url: `http://localhost:9/browser-ask/${a}`, active: true }])
    // the first ask brings its window to the front
    expect(opened.focused).toEqual([7])
    await ask(s, '../../x')
    await ask(s, a)
    expect(opened.tabs.length).toBe(1)
  })

  test('never in an AI task\'s window: the person\'s other window, else a new one; a grouped tab leaves its group', async () => {
    const runs = await import('../../chrome-extension/src/runs')
    const r = await runs.runFor('mcp:test-run', 'Task')
    r.windowId = 7
    try {
      opened.all = [{ id: 3 }, { id: 7 }]
      opened.groupId = 12
      const s = await connected()
      await ask(s, id())
      expect(opened.tabs.at(-1)!.windowId).toBe(3)
      expect(opened.ungrouped).toEqual([50 + opened.tabs.length])
      // only the AI's window: a new one
      opened.all = [{ id: 7 }]
      await ask(s, id())
      expect(opened.windows.length).toBe(1)
      expect(opened.windows[0]!.url).toContain('/browser-ask/')
    } finally { r.windowId = null }
  })

  test('the window comes to the front at most once a minute; later asks only open their tab (runs after the first test of this block)', async () => {
    const s = await connected()
    await ask(s, id())
    await ask(s, id())
    // the first test's ask took the focus moments ago: these only open their tabs, inactive (Chrome raises the window
    // for an active tab: QA walk of 0.18.2)
    expect(opened.tabs.length).toBe(2)
    expect(opened.focused).toEqual([])
    expect(opened.tabs.map((t) => t.active)).toEqual([false, false])
    expect(link.ASK_FOCUS_MS).toBe(60_000)
    // kept in session storage too: a worker Chrome restarted (put to sleep, an update applied) keeps the minute
    const kept = (await fakeChrome.storage.session.get('askFocusedAt')).askFocusedAt
    expect(typeof kept).toBe('number')
    expect(Date.now() - (kept as number)).toBeLessThan(link.ASK_FOCUS_MS)
  })

  test('askPageUrl: https teams and a developer\'s localhost only, 32 hex ids only', () => {
    const ID = 'ab'.repeat(16)
    expect(link.askPageUrl('https://team.example/', ID)).toBe(`https://team.example/browser-ask/${ID}`)
    expect(link.askPageUrl('http://team.example', ID)).toBeNull()
    expect(link.askPageUrl('https://team.example', 'x'.repeat(32))).toBeNull()
  })
})

// A frame larger than a relayed socket takes (the relay closes a message over 4 MB with 1009) goes over HTTPS, only to a
// server whose hello said postFrames (docs/decisions/20261223-large-frames-over-http.md)
describe('large frames over HTTPS', () => {
  const big = () => ({ type: 'browser.result' as const, result: { callId: 'c1', ok: true, content: [{ type: 'image' as const, mime: 'image/jpeg' as const, data: 'A'.repeat(1_200_000) }] } })
  const small = { type: 'browser.ack' as const, callId: 'c1' }
  const realFetch = globalThis.fetch
  let posts: { url: string; init: RequestInit }[] = []
  let answer: () => Promise<Response> = async () => new Response(null, { status: 204 })
  beforeEach(() => {
    posts = []
    answer = async () => new Response(null, { status: 204 })
    globalThis.fetch = (async (url: string, init: RequestInit) => { posts.push({ url: String(url), init }); return answer() }) as typeof fetch
  })
  afterAll(() => { globalThis.fetch = realFetch })
  const linked = async (postFrames?: boolean) => {
    await link.connect()
    const s = FakeSocket.all[0]!
    s.open()
    s.onmessage?.({ data: JSON.stringify({ type: 'hello', linkId: 'l1', user: { name: 'A', username: 'a' }, team: { name: 'T' }, teamHosts: [], pingIntervalMs: 60_000, serverTime: Date.now(), ...(postFrames === undefined ? {} : { postFrames }) }) })
    s.sent = []
    return s
  }

  test('a server that takes them: a frame over 1 MB goes by POST with the link token, a small one on the socket', async () => {
    const s = await linked(true)
    link.send(small)
    link.send(big())
    await tick()
    expect(s.sent).toEqual([small])
    expect(posts.length).toBe(1)
    expect(posts[0]!.url).toBe(`${LINK.origin}/api/chrome/frames`)
    expect(posts[0]!.init).toMatchObject({ method: 'POST', credentials: 'omit', headers: { authorization: `Bearer ${LINK.token}`, 'content-type': 'application/json' } })
    expect(JSON.parse(String(posts[0]!.init.body))).toEqual(big())
  })

  test('an older server (no postFrames in hello): every frame on the socket, as before', async () => {
    const s = await linked()
    link.send(big())
    await tick()
    expect(posts.length).toBe(0)
    expect(s.sent.length).toBe(1)
  })

  test('a POST that fails goes on the socket (a direct team takes 16 MB there); after 401 it is dropped', async () => {
    const s = await linked(true)
    answer = async () => { throw new TypeError('network') }
    link.send(big())
    await tick()
    expect(s.sent.map((f) => f.type)).toEqual(['browser.result'])
    s.sent = []
    answer = async () => new Response(null, { status: 503 })
    link.send(big())
    await tick()
    expect(s.sent.map((f) => f.type)).toEqual(['browser.result'])
    s.sent = []
    answer = async () => new Response(null, { status: 401 })
    link.send(big())
    await tick()
    expect(s.sent).toEqual([])
  })

  test('UTF-8 bytes count, not characters: 400 000 Korean characters (1.2 MB) go by POST', async () => {
    const s = await linked(true)
    link.send({ type: 'browser.result', result: { callId: 'c2', ok: true, content: [{ type: 'text', text: '가'.repeat(400_000) }] } })
    await tick()
    expect(posts.length).toBe(1)
    expect(s.sent).toEqual([])
  })
})
