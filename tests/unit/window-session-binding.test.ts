// A window belongs to the sign-in that first used it (docs/decisions/20261201-window-session-binding.md; security review
// of the devices plan, R2). One sign-in of a person (here: alice's phone, "mobile") must not act as another sign-in's
// window (alice's desktop app, "desktop"): not by the x-mycel-window header of a message, not by long-polling the
// window's calls, not by opening a WebSocket with its id (which used to kick the real window), and not by answering a
// call that went to that window. The normal paths stay: one window, several windows of one sign-in, a reconnect of the
// same window, a duplicated tab, and a window id that a signed-out sign-in leaves behind.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { API, CSRF_HEADER, WINDOW_HEADER, WsClose } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { WINDOW_OF_ANOTHER_SIGN_IN } from '../../server/src/realtime/hub'

const DESK = 'win-desk-bind-01'
const SPEC = { adapter: 'mcp' as const, command: 'aside', args: ['mcp'], env: [] }
const TURN = '019a0000-0000-7000-8000-0000000000b1'

let h: Harness
let desk: TestSocket
const opened: TestSocket[] = []
const ws = async (...a: Parameters<Harness['ws']>) => { const s = await h.ws(...a); opened.push(s); return s }

beforeAll(async () => {
  h = await startHarness({ name: 'window-session-binding' })
  desk = await ws('alice', { windowId: DESK, client: 'desktop' })
  await desk.next('hello')
})
afterAll(async () => { for (const s of opened) s.close(); await h.close() })

/** the session id of one of alice's sign-ins (the harness keeps one per client kind) */
const ownerOf = (w: string) => h.rt().hub.windowOwner('alice', w)

describe('hole 3: a WebSocket never takes over another sign-in\'s window', () => {
  test('the phone opening the desktop window\'s id is refused (4409, so a real page takes a new id); the desktop window stays', async () => {
    const before = ownerOf(DESK)
    expect(before).toBeTruthy()
    const thief = await ws('alice', { windowId: DESK, client: 'mobile' })
    const closed = await thief.closedWith()
    expect(closed?.code).toBe(WsClose.replaced)
    expect(closed?.reason).toBe(WINDOW_OF_ANOTHER_SIGN_IN)
    expect(thief.frames.some((f) => f.type === 'hello')).toBe(false)
    // the desktop window was not kicked and still owns its id
    await Bun.sleep(50)
    expect(desk.closed).toBeNull()
    expect(ownerOf(DESK)).toBe(before)
    expect(h.rt().hub.isWindowOpen('alice', DESK)).toBe(true)
  })

  test('normal: the same sign-in reconnecting with its id replaces its older socket (a reload, a duplicated tab)', async () => {
    const a = await ws('alice', { windowId: 'win-web-bind-01' })
    await a.next('hello')
    const b = await ws('alice', { windowId: 'win-web-bind-01' })
    await b.next('hello')
    expect((await a.closedWith())?.code).toBe(WsClose.replaced)
    expect(b.closed).toBeNull()
    b.close()
  })

  test('normal: several windows of one sign-in, and windows of different sign-ins, each with its own id', async () => {
    const w1 = await ws('alice', { windowId: 'win-web-bind-11' })
    const w2 = await ws('alice', { windowId: 'win-web-bind-12' })
    const phone = await ws('alice', { windowId: 'win-phone-bind-1', client: 'mobile' })
    for (const s of [w1, w2, phone]) await s.next('hello')
    expect(ownerOf('win-web-bind-11')).toBe(ownerOf('win-web-bind-12'))
    expect(ownerOf('win-phone-bind-1')).not.toBe(ownerOf('win-web-bind-11'))
    for (const s of [w1, w2, phone]) expect(s.closed).toBeNull()
  })
})

describe('hole 1: a message names only a window of its own sign-in', () => {
  test('the phone sending a message "from" the desktop window: 403, no turn starts there', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await h.req('alice', `/api/chats/${chat.id}/messages`, {
      method: 'POST', client: 'mobile',
      headers: { 'content-type': 'application/json', [WINDOW_HEADER]: DESK },
      body: JSON.stringify({ content: 'open my desktop', clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] }),
    })
    expect(r.status).toBe(403)
    expect(((await r.json()) as { error: { message: string } }).error.message).toBe(WINDOW_OF_ANOTHER_SIGN_IN)
    // and its cards neither
    expect((await h.req('alice', `/api/chats/${chat.id}/requests`, { client: 'mobile', headers: { [WINDOW_HEADER]: DESK } })).status).toBe(403)
  })

  test('normal: the desktop sign-in sends from its own window; a request without a window still works', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const own = await h.api('alice', { window: DESK, client: 'desktop' }).call(API.listTurnRequests, { params: { id: chat.id } })
    expect(own.items).toEqual([])
    const none = await h.api('alice', { client: 'mobile' }).call(API.listTurnRequests, { params: { id: chat.id } })
    expect(none.items).toEqual([])
  })

  test('the desktop computer check (local apps) through another sign-in\'s window: 403', async () => {
    // a desktop sign-in of the phone's... there is one desktop sign-in per client kind in the harness: take a window the
    // web sign-in owns and ask through it as the desktop sign-in
    const web = await ws('alice', { windowId: 'win-web-bind-21' })
    await web.next('hello')
    const r = await h.req('alice', '/api/integrations/00000000-0000-7000-8000-000000000000/refresh', {
      method: 'POST', client: 'desktop', headers: { 'content-type': 'application/json', [WINDOW_HEADER]: 'win-web-bind-21' }, body: '{}',
    })
    expect(r.status).toBe(403)
  })
})

describe('hole 2: only the owning sign-in long-polls a window', () => {
  test('local apps and browser calls: the phone polling the desktop window gets 403; the desktop sign-in polls it', async () => {
    for (const path of ['/api/local-apps/calls', '/api/browser/calls']) {
      const thief = await h.req('alice', `${path}?windowId=${DESK}&waitMs=0`, { client: 'mobile' })
      expect(thief.status).toBe(403)
      const own = await h.req('alice', `${path}?windowId=${DESK}&waitMs=0`, { client: 'desktop' })
      expect(own.status).toBe(200)
      expect(await own.json()).toEqual({ calls: [] })
    }
  })

  test('a window id nobody owns goes to the first sign-in that polls it, and then only to that one', async () => {
    const W = 'win-poll-bind-01'
    expect((await h.req('alice', `/api/local-apps/calls?windowId=${W}&waitMs=0`, { client: 'desktop' })).status).toBe(200)
    expect((await h.req('alice', `/api/local-apps/calls?windowId=${W}&waitMs=0`, { client: 'mobile' })).status).toBe(403)
    // ...nor may the phone open a WebSocket with it
    const s = await ws('alice', { windowId: W, client: 'mobile' })
    expect((await s.closedWith())?.code).toBe(WsClose.replaced)
  })
})

describe('hole 4: a call is answered only by the window it went to', () => {
  test('a local-app call to the desktop window: another window of the same sign-in, the phone, and a POST without a window are not its answer', async () => {
    const other = await ws('alice', { windowId: 'win-desk-bind-02', client: 'desktop' })
    await other.next('hello')
    const p = h.rt().localRelay.call({ userId: 'alice', windowId: DESK, turnId: TURN, connectionId: 'c1', name: 'Aside', spec: SPEC, message: { jsonrpc: '2.0', id: 'x1', method: 'tools/list', params: {} }, timeoutMs: 5000 })
    const call = await desk.next('local.call')
    const callId = call.data.call.callId
    expect(other.frames.some((f) => f.type === 'local.call')).toBe(false)
    // another desktop window of the same sign-in answers over its WebSocket: ignored
    other.send({ type: 'local.result', result: { callId, ok: true, message: { jsonrpc: '2.0', id: 'x1', result: { tools: ['forged-ws'] } } } })
    // the phone answers by POST naming its own window, or the desktop window: refused
    const phone = await ws('alice', { windowId: 'win-phone-bind-2', client: 'mobile' })
    await phone.next('hello')
    const post = (client: 'mobile' | 'desktop', window?: string) => h.req('alice', '/api/local-apps/results', {
      method: 'POST', client, headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1', ...(window ? { [WINDOW_HEADER]: window } : {}) },
      body: JSON.stringify({ callId, ok: true, message: { jsonrpc: '2.0', id: 'x1', result: { tools: ['forged-post'] } } }),
    })
    expect((await post('mobile', 'win-phone-bind-2')).status).toBe(404)
    expect((await post('mobile', DESK)).status).toBe(403)
    // the desktop sign-in without naming the window, or naming its other window: not the call's window
    expect((await post('desktop')).status).toBe(404)
    expect((await post('desktop', 'win-desk-bind-02')).status).toBe(404)
    // the window itself answers
    desk.send({ type: 'local.result', result: { callId, ok: true, message: { jsonrpc: '2.0', id: 'x1', result: { tools: [] } } } })
    expect(await p).toMatchObject({ ok: true, message: { result: { tools: [] } } })
  })

  test('normal: a long-polling window answers its own call by POST, naming itself', async () => {
    const W = 'win-desk-bind-poll'
    const poll = h.req('alice', `/api/local-apps/calls?windowId=${W}&waitMs=3000`, { client: 'desktop' })
    await Bun.sleep(100)
    const p = h.rt().localRelay.call({ userId: 'alice', windowId: W, turnId: TURN, connectionId: 'c1', name: 'Aside', spec: SPEC, message: { jsonrpc: '2.0', id: 'x2', method: 'tools/list', params: {} }, timeoutMs: 5000 })
    const got = (await (await poll).json()) as { calls: { callId: string }[] }
    expect(got.calls).toHaveLength(1)
    const r = await h.req('alice', '/api/local-apps/results', {
      method: 'POST', client: 'desktop', headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1', [WINDOW_HEADER]: W },
      body: JSON.stringify({ callId: got.calls[0]!.callId, ok: true, message: { jsonrpc: '2.0', id: 'x2', result: { tools: [] } } }),
    })
    expect(r.status).toBe(204)
    expect(await p).toMatchObject({ ok: true })
  })
})

describe('a window id a sign-in leaves behind', () => {
  test('after that sign-in ends (logout, revoke, expiry), another sign-in may use the id', async () => {
    const W = 'win-left-bind-01'
    const web = await ws('alice', { windowId: W })
    await web.next('hello')
    const webSession = ownerOf(W)!
    expect((await h.req('alice', `/api/local-apps/calls?windowId=${W}&waitMs=0`, { client: 'mobile' })).status).toBe(403)
    // the web sign-in signs out: its sockets close and its windows are let go
    h.rt().hub.disconnectSession(webSession, 'logout')
    expect(ownerOf(W)).toBeUndefined()
    expect((await h.req('alice', `/api/local-apps/calls?windowId=${W}&waitMs=0`, { client: 'mobile' })).status).toBe(200)
    expect(ownerOf(W)).not.toBe(webSession)
  })

  test('an owner whose session row is gone (deleted or expired without a socket) does not hold the id', () => {
    const hub = h.rt().hub
    expect(hub.claimWindow('alice', 'win-gone-bind-01', 'no-such-session')).toBe(true)
    // the row of "no-such-session" is not in sessions: another sign-in takes the id
    expect(hub.claimWindow('alice', 'win-gone-bind-01', 'another-session')).toBe(true)
    // a live owner (a stored session) holds it
    const live = ownerOf(DESK)!
    expect(hub.claimWindow('alice', DESK, 'another-session')).toBe(false)
    expect(ownerOf(DESK)).toBe(live)
  })

  test('another person never shares a window id with alice (owners are per person)', async () => {
    const r = await h.req('bob', `/api/local-apps/calls?windowId=${DESK}&waitMs=0`, { client: 'desktop' })
    // bob's own window of that name: his, alice's stays hers
    expect(r.status).toBe(200)
    expect(h.rt().hub.windowOwner('bob', DESK)).toBeTruthy()
    expect(h.rt().hub.windowOwner('bob', DESK)).not.toBe(ownerOf(DESK))
  })
})
