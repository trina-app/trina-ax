// Trina in Chrome's side panel (docs/decisions/20261129-chrome-side-panel.md): the panel signs in with the profile's
// link (a panel session), reaches only the panel's endpoints and its chats' events, ends with the link, and a turn sent
// from its window drives that profile on the person's own tab (run.here).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { API, CHROME_PANEL_SESSIONS_MAX, CHROME_WS_PATH, CHROME_WS_PROTOCOL, WINDOW_HEADER, WS_PATH, WS_PROTOCOL, type BrowserCall, type ChromeServerFrame } from '@mycel/shared/api'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { startHarness, testSessions, type Harness } from '../lib/b-harness'
import { AuthService } from '../../server/src/auth/service'
import { PANEL_ENDPOINTS, panelMayRequest } from '../../server/src/auth/panel-endpoints'
import { buildTurnPrompt, type PromptInput } from '../../server/src/chat/prompt'
import { WEB_ACTION_CHECK_RULE } from '../../server/src/chat/web-action-rule'
import { PANEL_ACT_RULE } from '@mycel/shared/local-engine'

setDefaultTimeout(40_000)
const cm = () => 'cm-' + crypto.randomUUID()
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const EXT = `chrome-extension://${CHROME_EXTENSION_IDS.dev}`
const fakeLines = (...steps: Record<string, unknown>[]) => steps.map((x) => '@fake ' + JSON.stringify({ ...x, sayResult: true })).join('\n')

let h: Harness
beforeAll(async () => {
  h = await startHarness({ name: 'chrome-panel', askUserTimeoutMs: 5000 })
  // the real session lookup for panel sessions (their tokens are real sessions), the test sessions for everyone else
  const real = new AuthService(h.ctx)
  const test = h.ctx.services.sessions
  h.ctx.services.sessions = {
    async resolve(req, info, o) { return (await real.resolve(req, info, o)) ?? (await test.resolve(req, info, o)) },
    verifyPassword: testSessions.verifyPassword,
    verifyReauth: testSessions.verifyReauth,
  }
})
afterAll(async () => { await h.close() })

class Sock {
  frames: { type: string; data?: any }[] = []
  closed: { code: number } | null = null
  constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (e) => this.frames.push(JSON.parse(String(e.data))))
    ws.addEventListener('close', (e) => { this.closed = { code: e.code } })
  }
  send(f: unknown) { this.ws.send(JSON.stringify(f)) }
  async until<T>(get: () => T | undefined | null | false, ms = 10_000): Promise<T> {
    const end = Date.now() + ms
    for (;;) { const v = get(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await Bun.sleep(20) }
  }
  calls(): BrowserCall[] { return (this.frames as ChromeServerFrame[]).filter((f) => f.type === 'browser.call').map((f) => (f as { call: BrowserCall }).call) }
}
async function open(url: string, protocols: string[], headers: Record<string, string> = {}): Promise<Sock> {
  const ws = new WebSocket(url, { headers, protocols } as unknown as string[])
  const s = new Sock(ws)
  await new Promise<void>((res) => { ws.addEventListener('open', () => res()); ws.addEventListener('close', () => res()); ws.addEventListener('error', () => res()) })
  return s
}
async function ext(token: string): Promise<Sock> {
  const e = await open(`${h.url.replace('http', 'ws')}${CHROME_WS_PATH}`, [CHROME_WS_PROTOCOL], { origin: EXT })
  e.send({ type: 'auth', token, version: '0.6.0' })
  await e.until(() => e.frames.find((f) => f.type === 'hello'))
  return e
}
async function link(user: string, label: string): Promise<{ token: string; linkId: string }> {
  h.ctx.db.query('DELETE FROM login_attempts').run()
  const verifier = secret()
  const { code } = await h.api(user).call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier, label, version: '0.6.0' }) })
  expect(r.status).toBe(200)
  return await r.json() as { token: string; linkId: string }
}
const mint = (linkToken: string | null) => fetch(`${h.url}${API.chromePanelSession.path}`, { method: 'POST', headers: { ...(linkToken ? { authorization: `Bearer ${linkToken}` } : {}), origin: EXT } })
async function panel(linkToken: string): Promise<string> {
  const r = await mint(linkToken)
  expect(r.status).toBe(200)
  return ((await r.json()) as { token: string }).token
}
const as = (token: string, path: string, init: RequestInit & { win?: string } = {}) => {
  const headers = new Headers(init.headers)
  headers.set('authorization', `Bearer ${token}`)
  if (init.win) headers.set(WINDOW_HEADER, init.win)
  return fetch(`${h.url}${path}`, { ...init, headers })
}
const json = (body: unknown) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

describe('the panel session', () => {
  test('made with a live link token only; every failure is the same 401', async () => {
    expect((await mint(null)).status).toBe(401)
    expect((await mint(secret())).status).toBe(401)
    const { token } = await link('alice', 'Panel A')
    const p = await panel(token)
    expect(p).toMatch(/^[A-Za-z0-9_-]{20,}$/)
    // audited with the link, never the token
    const row = h.ctx.db.query("SELECT target, detail FROM audit_log WHERE action = 'chrome.panel_session' ORDER BY rowid DESC LIMIT 1").get() as { target: string; detail: string }
    expect(row.detail).not.toContain(p)
    // not one of the person's devices
    const sessions = h.ctx.db.query('SELECT COUNT(*) AS n FROM sessions WHERE chrome_link_id IS NOT NULL').get() as { n: number }
    expect(sessions.n).toBeGreaterThan(0)
  })

  test('reaches the panel\'s endpoints only; never by cookie; never settings, files, sessions or links', async () => {
    const { token } = await link('alice', 'Panel B')
    const p = await panel(token)
    expect((await as(p, '/api/chats?limit=5')).status).toBe(200)
    const made = await as(p, API.createChat.path, { method: 'POST', ...json({}) })
    expect(made.status).toBe(201)
    // denied: the person's devices and sign-in, browser settings, files, people, rooms, a connect card, admin
    for (const [method, path] of [['GET', API.mySessions.path], ['GET', API.chromeLinks.path], ['POST', API.logout.path], ['GET', '/api/files/tree?path=shared'], ['GET', '/api/files/content?path=shared/a.md'], ['GET', API.listRooms.path], ['GET', '/api/admin/users']] as const) {
      const r = await as(p, path, { method, ...(method === 'POST' ? json({}) : {}) })
      expect([401, 403]).toContain(r.status)
    }
    // the same token as a cookie is nobody
    const cookie = await fetch(`${h.url}/api/chats`, { headers: { cookie: `mycel-dev-sid=${p}` } })
    expect(cookie.status).toBe(401)
    // a room's side chat is never made from the panel
    const side = await as(p, API.createChat.path, { method: 'POST', ...json({ sideRoomId: '0190a5c0-0000-7000-8000-000000000000' }) })
    expect(side.status).toBe(403)
  })

  test('the allowlist: every endpoint on it is a chat, card or attachment one; the realtime socket is the one raw route', () => {
    const paths = [...PANEL_ENDPOINTS].map((e) => e.path)
    for (const p of paths) expect(p).toMatch(/^\/api\/(me|chats|turns|uploads|attachments)\b/)
    expect(panelMayRequest('GET', WS_PATH)).toBe(true)
    expect(panelMayRequest('GET', '/api/files/list')).toBe(false)
    expect(panelMayRequest('POST', '/api/turns/x/connect')).toBe(false)
    expect(panelMayRequest('GET', '/api/chrome/links')).toBe(false)
    expect(panelMayRequest('POST', '/api/chats/0190a5c0-0000-7000-8000-000000000000/messages')).toBe(true)
    expect(panelMayRequest('POST', '/api/chats/0190a5c0-0000-7000-8000-000000000000/share')).toBe(false)
  })

  test('CORS: the extension\'s own origin with a bearer token only, never credentials', async () => {
    const pre = (origin: string, headers = 'authorization') => fetch(`${h.url}/api/chats`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'GET', 'access-control-request-headers': headers } })
    const ok = await pre(EXT)
    expect(ok.status).toBe(204)
    expect(ok.headers.get('access-control-allow-origin')).toBe(EXT)
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull()
    expect((await pre('chrome-extension://abcdefghijklmnopabcdefghijklmnop')).headers.get('access-control-allow-origin')).toBeNull()
    expect((await pre(EXT, 'content-type')).headers.get('access-control-allow-origin')).toBeNull()
    const off = await fetch(`${h.url}/api/files/list`, { method: 'OPTIONS', headers: { origin: EXT, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' } })
    expect(off.headers.get('access-control-allow-origin')).toBeNull()
  })

  test(`at most ${CHROME_PANEL_SESSIONS_MAX} per link; all end with the link, their sockets at once`, async () => {
    const { token, linkId } = await link('alice', 'Panel C')
    const first = await panel(token)
    const more: string[] = []
    for (let i = 0; i < CHROME_PANEL_SESSIONS_MAX; i++) more.push(await panel(token))
    expect((await as(first, '/api/chats')).status).toBe(401)
    const last = more[more.length - 1]!
    expect((await as(last, '/api/chats')).status).toBe(200)
    const sock = await open(`${h.url.replace('http', 'ws')}${WS_PATH}?windowId=panel-end-1`, [WS_PROTOCOL, `mycel.bearer.${last}`])
    await sock.until(() => sock.frames.find((f) => f.type === 'hello'))
    const r = await h.req('alice', API.chromeUnlink.path.replace(':id', linkId), { method: 'DELETE' })
    expect(r.status).toBe(204)
    await sock.until(() => sock.closed)
    expect((await as(last, '/api/chats')).status).toBe(401)
  })

  test('the panel\'s window hears its chats, not the team\'s rooms, files or presence', async () => {
    const { token } = await link('alice', 'Panel D')
    const p = await panel(token)
    const sock = await open(`${h.url.replace('http', 'ws')}${WS_PATH}?windowId=panel-hear-1`, [WS_PROTOCOL, `mycel.bearer.${p}`])
    await sock.until(() => sock.frames.find((f) => f.type === 'hello'))
    h.rt().hub.publish('alice', { type: 'files.changed', data: { changes: [] } } as never)
    const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
    await sock.until(() => sock.frames.find((f) => f.type === 'chat.updated' && f.data?.chatId === chat))
    expect(sock.frames.some((f) => f.type === 'files.changed' || f.type === 'presence')).toBe(false)
    sock.ws.close()
  })
})

describe('a turn from the panel', () => {
  test('a message sent from the panel while its answer runs waits on the server and goes when it ends (the web\'s queue)', async () => {
    const { token } = await link('alice', 'Panel Q')
    const p = await panel(token)
    const win = 'panel-queue-0001'
    const sock = await open(`${h.url.replace('http', 'ws')}${WS_PATH}?windowId=${win}`, [WS_PROTOCOL, `mycel.bearer.${p}`])
    await sock.until(() => sock.frames.find((f) => f.type === 'hello'))
    try {
      const chat = ((await (await as(p, API.createChat.path, { method: 'POST', ...json({}) })).json()) as { id: string }).id
      const slow = await as(p, API.sendMessage.path.replace(':id', chat), { method: 'POST', win, ...json({ content: 'slow\n' + fakeLines({ sleep: 2500 }, { say: 'first' }), clientMessageId: cm(), attachmentIds: [] }) })
      expect(slow.status).toBe(202)
      // a send now is refused (409: an answer runs); the panel queues it instead
      const busy = await as(p, API.sendMessage.path.replace(':id', chat), { method: 'POST', win, ...json({ content: 'too soon', clientMessageId: cm(), attachmentIds: [] }) })
      expect(busy.status).toBe(409)
      const base = API.listQueued.path.replace(':id', chat)
      const add = (content: string) => as(p, base, { method: 'POST', win, ...json({ id: crypto.randomUUID(), content, attachmentIds: [], provenance: { kind: 'typed' } }) })
      const r1 = await add('one')
      expect(r1.status).toBe(201)
      const r2 = await add('drop me')
      const dropId = ((await r2.json()) as { items: { id: string; content: string }[] }).items.find((i) => i.content === 'drop me')!.id
      // the panel hears its own queue
      await sock.until(() => sock.frames.find((f) => f.type === 'chat.queue' && f.data?.chatId === chat && f.data.queue.items.length === 2))
      // "Don't send"
      const del = await as(p, `${base}/${dropId}`, { method: 'DELETE', win })
      expect(del.status).toBe(200)
      expect(((await (await as(p, base)).json()) as { items: { content: string }[] }).items.map((i) => i.content)).toEqual(['one'])
      // when the answer ends the server sends it as the person
      const sent = await sock.until(() => sock.frames.find((f) => f.type === 'message.created' && f.data?.message?.chatId === chat && f.data.message.role === 'user' && f.data.message.content === 'one'), 25_000)
      expect(sent).toBeTruthy()
      // send-now and stop-sends are open to the panel too
      expect(panelMayRequest('POST', API.sendQueuedNow.path.replace(':id', chat))).toBe(true)
      expect(panelMayRequest('POST', API.queueStopSends.path.replace(':id', chat))).toBe(true)
      expect(panelMayRequest('PATCH', `${base}/${dropId}`)).toBe(false)
    } finally { sock.ws.close() }
  })

  test('drives that profile first, on the person\'s tab (run.here); the AI is told it is in that profile\'s panel', async () => {
    h.ctx.db.query("DELETE FROM chrome_links WHERE user_id = 'alice'").run()
    const work = await link('alice', 'Work')
    const home = await link('alice', 'Home')
    const eWork = await ext(work.token)
    const eHome = await ext(home.token)
    const p = await panel(home.token)
    const win = 'panel-turn-0001'
    const sock = await open(`${h.url.replace('http', 'ws')}${WS_PATH}?windowId=${win}`, [WS_PROTOCOL, `mycel.bearer.${p}`])
    await sock.until(() => sock.frames.find((f) => f.type === 'hello'))
    const serve = (e: Sock) => setInterval(() => {
      for (const c of e.calls()) {
        if ((e as unknown as { done?: Set<string> }).done?.has(c.callId)) continue
        ;((e as unknown as { done?: Set<string> }).done ??= new Set()).add(c.callId)
        e.send({ type: 'browser.ack', callId: c.callId })
        e.send({ type: 'browser.result', result: { callId: c.callId, ok: true, content: [{ type: 'text', text: '{"tabs":[]}' }] } })
      }
    }, 20)
    const t1 = serve(eWork), t2 = serve(eHome)
    try {
      const chat = ((await (await as(p, API.createChat.path, { method: 'POST', ...json({}) })).json()) as { id: string }).id
      const r = await as(p, API.sendMessage.path.replace(':id', chat), { method: 'POST', win, ...json({ content: fakeLines({ tool: 'tabs_context', args: {} }), clientMessageId: cm(), attachmentIds: [] }) })
      expect(r.status).toBe(202)
      const started = (await r.json()) as { assistantMessage: { id: string }; turnId: string }
      await sock.until(() => sock.frames.find((f) => f.type === 'message.done' && f.data?.messageId === started.assistantMessage.id), 25_000)
      const calls = eHome.calls().filter((c) => c.turnId === started.turnId)
      if (calls.length !== 1) console.log(JSON.stringify(sock.frames.find((f) => f.type === 'message.done' && f.data?.messageId === started.assistantMessage.id)?.data?.message), eWork.calls().length)
      expect(calls.length).toBe(1)
      // ...and the page the person asked about there counts as allowed (a profile not limited to its own sites)
      expect(calls[0]!.run).toEqual({ id: chat, title: expect.any(String), here: true, pageSite: true })
      expect(eWork.calls().some((c) => c.turnId === started.turnId)).toBe(false)
      // a profile limited to its own sites: the page site is not sent (the person's own limit holds)
      h.ctx.db.query('UPDATE chrome_links SET only_listed = 1 WHERE id = ?').run(home.linkId)
      const rListed = await as(p, API.sendMessage.path.replace(':id', chat), { method: 'POST', win, ...json({ content: fakeLines({ tool: 'tabs_context', args: {} }), clientMessageId: cm(), attachmentIds: [] }) })
      const started2 = (await rListed.json()) as { assistantMessage: { id: string }; turnId: string }
      await sock.until(() => sock.frames.find((f) => f.type === 'message.done' && f.data?.messageId === started2.assistantMessage.id), 25_000)
      expect(eHome.calls().find((c) => c.turnId === started2.turnId)!.run).toEqual({ id: chat, title: expect.any(String), here: true })
      h.ctx.db.query('UPDATE chrome_links SET only_listed = 0 WHERE id = ?').run(home.linkId)
      // the same chat from an ordinary web window: no run.here
      const web = await h.ws('alice', { windowId: 'win-web-panel1' })
      await web.next('hello')
      const r2 = await h.api('alice', { window: 'win-web-panel1', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: fakeLines({ tool: 'tabs_context', args: { profile: 'Home' } }), clientMessageId: cm(), attachmentIds: [] } })
      await web.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 25_000)
      const plain = eHome.calls().filter((c) => c.turnId === r2.turnId)
      expect(plain.length).toBe(1)
      expect(plain[0]!.run?.here).toBeUndefined()
      web.close()
    } finally { clearInterval(t1); clearInterval(t2); sock.ws.close(); eWork.ws.close(); eHome.ws.close() }
  })

  test('the AI is told to do it on the page, not explain it (the owner, 2026-12-18); only in a panel turn', () => {
    const input = (extra: Partial<PromptInput> = {}): PromptInput => ({
      user: h.ctx.files.principal('alice'), groupNames: [], locale: 'en', timeZone: 'UTC', memories: [], project: null,
      browser: true, browserVia: 'chrome', tools: [], history: null, browserProfiles: [{ name: 'Home', id: 'p1', online: true }], ...extra,
    })
    // general: a question about doing something here means doing it; explaining only when asked how; the ask-first list
    expect(PANEL_ACT_RULE).toContain('"can I add X here?"')
    expect(PANEL_ACT_RULE).toContain('do it on this page now with the browser tools')
    expect(PANEL_ACT_RULE).toContain('Explain how instead only when they ask how it works')
    // a question about doing it here asks for it: only the ask-first list waits before the final click (reconciled with
    // the web action check, which keeps its read-back and stays as it is for every other turn)
    expect(PANEL_ACT_RULE).toContain('counts as the person asking for it')
    expect(PANEL_ACT_RULE).toContain('done after the read-back of its fields')
    // the final step that goes out or cannot be undone waits for one OK whatever the wording (QA: "order it" clicked
    // Submit order with no OK, "buy it" asked), and that one question also asks for the choices the person did not give
    expect(PANEL_ACT_RULE).toContain('placing an order, buying or paying, sending a message, post or form as them, deleting for good) always waits for their OK before the click')
    expect(PANEL_ACT_RULE).toContain('never by how they worded the request: the request itself is not that OK')
    // one card settles it (QA 2026-12-20: the OK came as a numbered line of a free-text question; a typed answer that
    // left it out led to a second question or no send): each missing choice its own question with options, and a yes/no
    expect(PANEL_ACT_RULE).toContain('on one ask_user card when you have it, each required choice or field they did not give as its own question (the page\'s choices as options; never send one blank or guessed)')
    expect(PANEL_ACT_RULE).toContain('last a yes/no question to go ahead with that step, so one answer settles all')
    // the person's language, not the page's (QA 2026-12-20: a Korean chat on an English page got an English reply)
    expect(PANEL_ACT_RULE).toContain('in the language of the person\'s message, not the page\'s')
    expect(PANEL_ACT_RULE).not.toMatch(/pizza|httpbin|주문|submit order/i)
    expect(PANEL_ACT_RULE).not.toMatch(/chatgpt|mcp/i)
    const inPanel = buildTurnPrompt(h.ctx.files, input({ browserPanel: 'Home' }))
    expect(inPanel).toContain('side panel in their browser profile "Home"')
    expect(inPanel).toContain(PANEL_ACT_RULE)
    expect(inPanel).toContain('a request to do something here counts as asking you to open what it needs (the site\'s settings, a menu, another page of it), in this tab or in a new tab of this task')
    // the web action check itself is unchanged, in a panel turn and in any other
    expect(inPanel).toContain(WEB_ACTION_CHECK_RULE)
    expect(buildTurnPrompt(h.ctx.files, input())).toContain(WEB_ACTION_CHECK_RULE)
    expect(buildTurnPrompt(h.ctx.files, input())).not.toContain(PANEL_ACT_RULE)
  })
  test('the panel answers only its own cards (a question, a site), never another kind', async () => {
    const { token } = await link('alice', 'Panel E')
    const p = await panel(token)
    const r = await as(p, '/api/turns/0190a5c0-0000-7000-8000-000000000000/answer', { method: 'POST', ...json({ kind: 'dev_env_site', requestId: 'x', decision: 'once' }) })
    expect(r.status).toBe(403)
    const c = await as(p, '/api/turns/0190a5c0-0000-7000-8000-000000000000/connect', { method: 'POST', ...json({ action: 'skip', requestId: 'x' }) })
    expect([401, 403]).toContain(c.status)
  })
})
