// The AI's browser in the person's own Chrome (docs/decisions/20261128-trina-in-chrome.md): pairing (PKCE), the
// extension's WebSocket, which turns reach it, the site card loop, revocation and the upload tickets.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { API, CHROME_WS_PATH, CHROME_WS_PROTOCOL, type BrowserCall, type ChromeServerFrame } from '@mycel/shared/api'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { BrowserUploads } from '../../server/src/realtime/browser-uploads'
import { CHROME_WINDOW_PREFIX } from '../../server/src/realtime/call-relay'
import { chromeWindowOf } from '../../server/src/chrome/links'

/** an address that is not plain (plainBrowserAddress: a fragment over 40 characters): the address card shows it */
const LONG_FRAGMENT = 'https://docs.example.net/guide#' + 'section-'.repeat(8)
setDefaultTimeout(30_000)
const cm = () => 'cm-' + crypto.randomUUID()
const step = (tool: string, args: Record<string, unknown>) => '@fake ' + JSON.stringify({ tool, args, sayResult: true }).replace(/\//g, '\\u002f')
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'

let h: Harness
beforeAll(async () => { h = await startHarness({ name: 'chrome-link', askUserTimeoutMs: 5000, relay: { windowGoneMs: 600, sweepMs: 100 } }) })
afterAll(async () => { await h.close() })

class Ext {
  frames: ChromeServerFrame[] = []
  closed: { code: number } | null = null
  constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (e) => this.frames.push(JSON.parse(String(e.data))))
    ws.addEventListener('close', (e) => { this.closed = { code: e.code } })
  }
  send(f: unknown) { this.ws.send(JSON.stringify(f)) }
  async until<T>(get: () => T | undefined | null | false, ms = 8000): Promise<T> {
    const end = Date.now() + ms
    for (;;) { const v = get(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await Bun.sleep(20) }
  }
  calls(): BrowserCall[] { return this.frames.filter((f) => f.type === 'browser.call').map((f) => (f as { call: BrowserCall }).call) }
}
async function ext(token: string | null, origin: string = EXT): Promise<Ext> {
  const ws = new WebSocket(`${h.url.replace('http', 'ws')}${CHROME_WS_PATH}`, { headers: { origin }, protocols: [CHROME_WS_PROTOCOL] } as unknown as string[])
  const e = new Ext(ws)
  await new Promise<void>((res) => { ws.addEventListener('open', () => res()); ws.addEventListener('close', () => res()); ws.addEventListener('error', () => res()) })
  if (token && ws.readyState === WebSocket.OPEN) e.send({ type: 'auth', token, version: '0.1.0' })
  return e
}
async function link(user: string, label = 'Chrome on Mac', previous?: string): Promise<{ token: string; linkId: string }> {
  // the per-person limit on codes (10 per 15 minutes) is the route's own; tests link more than that
  h.ctx.db.query('DELETE FROM login_attempts').run()
  const verifier = secret()
  const { code } = await h.api(user).call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier, label, version: '0.1.0', ...(previous ? { previous } : {}) }) })
  expect(r.status).toBe(200)
  return await r.json() as { token: string; linkId: string }
}
const unlinkAllOf = (user: string) => h.ctx.db.query('DELETE FROM chrome_links WHERE user_id = ?').run(user)
/** a profile that answers every call: `answer` decides the result */
function serve(e: Ext, answer: (c: BrowserCall) => Record<string, unknown>) {
  const done = new Set<string>()
  const timer = setInterval(() => {
    for (const c of e.calls()) {
      if (done.has(c.callId)) continue
      done.add(c.callId)
      e.send({ type: 'browser.ack', callId: c.callId })
      e.send({ type: 'browser.result', result: { callId: c.callId, ok: true, content: [{ type: 'text', text: 'ok' }], ...answer(c) } })
    }
  }, 20)
  return () => clearInterval(timer)
}
const fakeLines = (...steps: Record<string, unknown>[]) => steps.map((x) => '@fake ' + JSON.stringify({ ...x, sayResult: true })).join('\n')

describe('pairing', () => {
  test('a code is spent with the verifier only; a copied code without it is useless, even later with it', async () => {
    const verifier = secret()
    const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
    const post = (v: string) => h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier: v, label: 'x', version: '1' }) })
    expect((await post(secret())).status).toBe(410)
    expect((await post(verifier)).status).toBe(410)
  })

  test('only the person\'s own browser session makes a code (not a bearer token)', async () => {
    const r = await h.req(null, API.chromePair.path, { method: 'POST', headers: { authorization: 'Bearer test-alice', 'content-type': 'application/json' }, body: JSON.stringify({ challenge: challengeOf(secret()) }) })
    expect(r.status).toBe(403)
  })

  test('each profile is its own link; a re-link of the same install renews its own row; the 21st is refused', async () => {
    unlinkAllOf('alice')
    const a = await link('alice', 'Work')
    const first = await ext(a.token)
    const hello = await first.until(() => first.frames.find((f) => f.type === 'hello'))
    expect(hello).toMatchObject({ type: 'hello', user: { username: 'alice' } })
    const b = await link('alice', 'Personal')
    expect(first.closed).toBeNull()
    const again = await link('alice', 'Work 2', a.token)
    expect(again.linkId).toBe(a.linkId)
    await first.until(() => first.closed)
    const links = await h.api('alice').call(API.chromeLinks, {})
    expect(links.links.map((l) => [l.id, l.label])).toEqual([[a.linkId, 'Work 2'], [b.linkId, 'Personal']])
    for (let i = 0; i < 18; i++) await link('alice', `P${i}`)
    const verifier = secret()
    const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
    const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier, label: 'one too many', version: '1' }) })
    expect(r.status).toBe(409)
    expect((await h.api('alice').call(API.chromeLinks, {})).links.length).toBe(20)
    unlinkAllOf('alice')
  })
})

test('two profiles with one name are told apart: the second "Chrome on Mac" becomes "Chrome on Mac 2", a re-link keeps its own', async () => {
  unlinkAllOf('alice')
  const redeem = async (label: string, previous?: string) => {
    h.ctx.db.query('DELETE FROM login_attempts').run()
    const verifier = secret()
    const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
    const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier, label, version: '0.1.0', ...(previous ? { previous } : {}) }) })
    return await r.json() as { token: string; linkId: string; label: string }
  }
  const a = await redeem('Chrome on Mac')
  expect(a.label).toBe('Chrome on Mac')
  expect((await redeem('chrome on mac')).label).toBe('chrome on mac 2')
  expect((await redeem('Chrome on Mac')).label).toBe('Chrome on Mac 3')
  // the same install linking again keeps its own name (not a number against itself)
  expect((await redeem('Chrome on Mac', a.token)).label).toBe('Chrome on Mac')
  // a long name stays within 60 units with its number
  const long = 'x'.repeat(60)
  await redeem(long)
  const b = await redeem(long)
  expect(b.label).toBe(`${'x'.repeat(58)} 2`)
  const listed = (await h.api('alice').call(API.chromeLinks, {})).links.map((l) => l.label).sort()
  expect(new Set(listed).size).toBe(listed.length)
  unlinkAllOf('alice')
})

test('a shared chat shows a profile named after its Google account only up to the @', async () => {
  const { sharedChatLabel } = await import('../../server/src/chrome/profiles')
  expect(sharedChatLabel('ann@example.com')).toBe('ann@…')
  expect(sharedChatLabel(' Ann.Lee@mail.example.co.kr ')).toBe('Ann.Lee@…')
  expect(sharedChatLabel('Work')).toBe('Work')
  expect(sharedChatLabel('Work (ann@example.com)')).toBe('Work (ann@…)')
  expect(sharedChatLabel('Work (ann@example.com) 2')).toBe('Work (ann@…) 2')
  expect(sharedChatLabel('Chrome on Mac 2')).toBe('Chrome on Mac 2')
  expect(sharedChatLabel('me @ home')).toBe('me @ home')
})

describe('the extension\'s connection', () => {
  test('an unknown token, a page origin or a missing auth frame is refused', async () => {
    const bad = await ext(secret())
    await bad.until(() => bad.closed)
    expect(bad.closed!.code).toBe(4401)
    const { token } = await link('bob')
    const page = await ext(token, 'https://evil.example')
    await page.until(() => page.closed)
    expect(page.frames.length).toBe(0)
  })

  test('Disconnect in Settings closes it at once; the list shows it online before', async () => {
    const { token, linkId } = await link('bob')
    const e = await ext(token)
    await e.until(() => e.frames.find((f) => f.type === 'hello'))
    expect((await h.api('bob').call(API.chromeLinks, {})).links.find((l) => l.id === linkId)).toMatchObject({ id: linkId, online: true })
    await h.api('bob').call(API.chromeUnlink, { params: { id: linkId } })
    await e.until(() => e.closed)
    expect(e.closed!.code).toBe(4401)
    // someone else's link: 404
    const other = await link('alice')
    const r = await h.req('bob', `/api/chrome/links/${other.linkId}`, { method: 'DELETE' })
    expect(r.status).toBe(404)
  })

  test('the person\'s sessions all ending ends their links', async () => {
    const { token } = await link('erin')
    const e = await ext(token)
    await e.until(() => e.frames.find((f) => f.type === 'hello'))
    h.rt().hub.disconnectUser('erin', 'logout_all' as never)
    await e.until(() => e.closed)
    expect((h.ctx.db.query("SELECT COUNT(*) AS n FROM chrome_links WHERE user_id = 'erin'").get() as { n: number }).n).toBe(0)
  })
})

describe('turns', () => {
  test('a web turn drives the person\'s profile; a site nobody allowed gets the chat\'s card, kept for that profile only', async () => {
    unlinkAllOf('alice')
    const { token, linkId } = await link('alice', 'Work')
    const e = await ext(token)
    await e.until(() => e.frames.find((f) => f.type === 'hello'))
    const win = await h.ws('alice', { windowId: 'win-web-aaaa1' })
    await win.next('hello')
    const stop = serve(e, (c) => (c.sites ?? []).includes('example.org') ? {} : { ok: false, content: [], error: 'site_needed: news.example.org', needSite: { host: 'news.example.org' } })
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-aaaa1', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: fakeLines({ tool: 'navigate', args: { url: 'https://news.example.org/' } }), clientMessageId: cm(), attachmentIds: [] } })
      const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 15_000)
      const req = card.data.request as { requestId: string; chrome?: boolean; site?: string; profile?: string }
      expect(req).toMatchObject({ chrome: true, site: 'example.org', profile: 'Work' })
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: req.requestId, decision: 'always' } })
      await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      const calls = e.calls().filter((c) => c.turnId === r.turnId)
      expect(calls.length).toBe(2)
      expect(calls[1]!.sites).toContain('example.org')
      expect(calls[1]!.run).toEqual({ id: chat, title: expect.any(String) })
      expect((await h.api('alice').call(API.chromeLinks, {})).links.find((l) => l.id === linkId)!.sites).toEqual(['example.org'])
      // the person's own site for the address check too (no second card for its next plain address)
      expect(h.ctx.db.query("SELECT 1 FROM user_allowed_sites WHERE user_id = 'alice' AND site = 'example.org'").get()).toBeTruthy()
      expect(win.frames.some((f) => f.type === 'browser.call')).toBe(false)
    } finally { stop(); win.close(); e.ws.close() }
  })

  test('a batch the site card stopped goes on from that step once allowed (one answer); the finished answer frees its run', async () => {
    unlinkAllOf('alice')
    const { token } = await link('alice', 'Work')
    const e = await ext(token)
    await e.until(() => e.frames.find((f) => f.type === 'hello'))
    const win = await h.ws('alice', { windowId: 'win-web-batch1' })
    await win.next('hello')
    // the extension's batch: step 1 reads the open page, step 2 needs news.example.org until it is allowed
    const stop = serve(e, (c) => {
      const acts = (c.args.actions as { name: string }[])
      const allowed = (c.sites ?? []).includes('example.org')
      if (acts[0]!.name === 'get_page_text' && !allowed) return { ok: false, content: [{ type: 'text', text: '[1/3] get_page_text:' }, { type: 'text', text: 'start page' }, { type: 'text', text: '[2/3] navigate failed:' }, { type: 'text', text: 'not allowed yet' }, { type: 'text', text: 'Stopped at action 2; the remaining 1 were not run.' }], error: 'site_needed: news.example.org', needSite: { host: 'news.example.org' } }
      return { ok: true, content: acts.flatMap((a, i) => [{ type: 'text', text: `[${i + 1}/${acts.length}] ${a.name}:` }, { type: 'text', text: `did ${a.name}` }]) }
    })
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const actions = [{ name: 'get_page_text', input: {} }, { name: 'navigate', input: { url: 'https://news.example.org/' } }, { name: 'find', input: { query: 'headline' } }]
      const r = await h.api('alice', { window: 'win-web-batch1', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: fakeLines({ tool: 'browser_batch', args: { actions } }), clientMessageId: cm(), attachmentIds: [] } })
      const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 15_000)
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: (card.data.request as { requestId: string }).requestId, decision: 'once' } })
      const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      const calls = e.calls().filter((c) => c.turnId === r.turnId)
      // the second call holds only the steps from the one that stopped: step 1 is not run again
      expect(calls.map((c) => (c.args.actions as { name: string }[]).map((a) => a.name))).toEqual([['get_page_text', 'navigate', 'find'], ['navigate', 'find']])
      const said = done.data.message.content as string
      for (const line of ['[1/3] get_page_text:', 'start page', '[2/3] navigate:', 'did navigate', '[3/3] find:', 'did find']) expect(said).toContain(line)
      expect(said).not.toContain('run the remaining steps again')
      expect(said).not.toContain('[1/2]')
      // the answer finished: its run (the chat) frees its slot in the profile; the window stays (close: false)
      const end = await e.until(() => e.frames.find((f) => f.type === 'run.end'))
      expect(end).toEqual({ type: 'run.end', runId: chat, close: false })
    } finally { stop(); win.close(); e.ws.close() }
  })

  test('one run switches profiles per call (profile by name), and a call without one stays in the last', async () => {
    unlinkAllOf('alice')
    const work = await link('alice', 'Work mail')
    const pers = await link('alice', 'Personal')
    const ew = await ext(work.token), ep = await ext(pers.token)
    await ew.until(() => ew.frames.find((f) => f.type === 'hello'))
    await ep.until(() => ep.frames.find((f) => f.type === 'hello'))
    h.ctx.db.query("INSERT INTO chrome_link_sites (link_id, site, created_at) VALUES (?, 'example.org', '2026-11-28'), (?, 'example.com', '2026-11-28')").run(work.linkId, pers.linkId)
    const win = await h.ws('alice', { windowId: 'win-web-aaaa2' })
    await win.next('hello')
    const s1 = serve(ew, () => ({})), s2 = serve(ep, () => ({}))
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const content = fakeLines(
        { tool: 'navigate', args: { url: 'https://example.com/', profile: 'Personal' } },
        { tool: 'navigate', args: { url: 'https://example.org/', profile: 'work mail' } },
        { tool: 'read_page', args: {} },
        { tool: 'tabs_context', args: { profile: pers.linkId } },
      )
      const r = await h.api('alice', { window: 'win-web-aaaa2', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
      await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      const inW = ew.calls().filter((c) => c.turnId === r.turnId).map((c) => c.tool)
      const inP = ep.calls().filter((c) => c.turnId === r.turnId).map((c) => c.tool)
      expect(inP).toEqual(['navigate', 'tabs_context'])
      expect(inW).toEqual(['navigate', 'read_page'])
      // what reaches the extension never carries `profile`, and each profile hears only its own sites
      for (const c of [...ew.calls(), ...ep.calls()]) expect('profile' in c.args).toBe(false)
      expect(ew.calls().every((c) => !(c.sites ?? []).includes('example.com'))).toBe(true)
      // the prompt lists both profiles
      const sys = await h.api('alice', { window: 'win-web-aaaa2', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: '@fake {"echo":"system"}', clientMessageId: cm(), attachmentIds: [] } })
      const done = await win.next('message.done', (f) => f.data.messageId === sys.assistantMessage.id, 20_000)
      expect(done.data.message.content).toContain('"Work mail"')
      expect(done.data.message.content).toContain('"Personal"')
    } finally { s1(); s2(); win.close(); ew.ws.close(); ep.ws.close() }
  })

  test('several profiles open and no pin: the AI is told to name one; a named profile that is closed is never swapped', async () => {
    unlinkAllOf('alice')
    const a = await link('alice', 'A'), b = await link('alice', 'B')
    await link('alice', 'Closed one')
    const ea = await ext(a.token), eb = await ext(b.token)
    await ea.until(() => ea.frames.find((f) => f.type === 'hello'))
    await eb.until(() => eb.frames.find((f) => f.type === 'hello'))
    const win = await h.ws('alice', { windowId: 'win-web-aaaa3' })
    await win.next('hello')
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-aaaa3', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: fakeLines({ tool: 'navigate', args: { url: 'https://example.net/' } }, { tool: 'navigate', args: { url: 'https://example.net/', profile: 'Closed one' } }), clientMessageId: cm(), attachmentIds: [] } })
      const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(done.data.message.content).toContain('Several browser profiles are open')
      expect(done.data.message.content).toContain('is not connected now')
      expect([...ea.calls(), ...eb.calls()].filter((c) => c.turnId === r.turnId).length).toBe(0)
    } finally { win.close(); ea.ws.close(); eb.ws.close() }
  })

  test('another member\'s turn never reaches my Chrome, and my page window cannot answer my Chrome\'s call', async () => {
    unlinkAllOf('alice')
    const { token, linkId } = await link('alice')
    const e = await ext(token)
    await e.until(() => e.frames.find((f) => f.type === 'hello'))
    const bobWin = await h.ws('bob', { windowId: 'win-web-bbbb1' })
    await bobWin.next('hello')
    try {
      const chat = (await h.api('bob').call(API.createChat, { body: {} })).id
      const r = await h.api('bob', { window: 'win-web-bbbb1', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: step('navigate', { url: 'https://example.org/' }), clientMessageId: cm(), attachmentIds: [] } })
      await bobWin.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(e.calls().some((c) => c.turnId === r.turnId)).toBe(false)
    } finally { bobWin.close() }
    const relay = h.rt().relay
    const done = relay.call({ userId: 'alice', windowId: `${CHROME_WINDOW_PREFIX}${linkId}`, turnId: crypto.randomUUID(), chatId: crypto.randomUUID(), tool: 'tabs_context', args: {}, run: { id: 'r1', title: 't' } })
    const c = await e.until(() => e.calls().at(-1))
    expect(relay.result('alice', { callId: c.callId, ok: true, content: [{ type: 'text', text: 'forged' }] }, 'win-web-aaaa1')).toBe(false)
    expect(relay.result('alice', { callId: c.callId, ok: true, content: [{ type: 'text', text: 'forged' }] })).toBe(false)
    e.send({ type: 'browser.result', result: { callId: c.callId, ok: true, content: [{ type: 'text', text: 'real' }] } })
    expect((await done).content[0]).toEqual({ type: 'text', text: 'real' })
    // a side panel's key (docs/decisions/20261218-panel-local-tab.md): it goes alone, with its page site; with `here`
    // (the team's own panel turn) it is dropped, and a malformed one never goes
    const send = async (run: { id: string; title: string; here?: true; pageSite?: true; panelKey?: string }) => {
      const p = relay.call({ userId: 'alice', windowId: `${CHROME_WINDOW_PREFIX}${linkId}`, turnId: crypto.randomUUID(), chatId: crypto.randomUUID(), tool: 'tabs_context', args: {}, run })
      const before = e.calls().length
      const got = await e.until(() => (e.calls().length > before ? e.calls().at(-1) : undefined))
      e.send({ type: 'browser.result', result: { callId: got.callId, ok: true, content: [{ type: 'text', text: 'ok' }] } })
      await p
      return got.run
    }
    const key = 'a1'.repeat(16)
    expect(await send({ id: 'r2', title: 't', panelKey: key, pageSite: true })).toEqual({ id: 'r2', title: 't', panelKey: key, pageSite: true })
    expect(await send({ id: 'r3', title: 't', here: true, pageSite: true, panelKey: key })).toEqual({ id: 'r3', title: 't', here: true, pageSite: true })
    expect(await send({ id: 'r4', title: 't', panelKey: 'nope' })).toEqual({ id: 'r4', title: 't' })
    // a Chrome call without a run is never sent
    const noRun = await relay.call({ userId: 'alice', windowId: `${CHROME_WINDOW_PREFIX}${linkId}`, turnId: crypto.randomUUID(), chatId: crypto.randomUUID(), tool: 'tabs_context', args: {} })
    expect(noRun.ok).toBe(false)
    e.ws.close()
  })
})

describe('security review fixes', () => {
  test('the hosting service\'s domain is always a team host; such a site, a public suffix or junk is never kept', async () => {
    unlinkAllOf('alice')
    const { token, linkId } = await link('alice')
    const e = await ext(token)
    const hello = await e.until(() => e.frames.find((f) => f.type === 'hello')) as { teamHosts: string[] }
    expect(hello.teamHosts).toContain('trina.app')
    for (const bad of ['trina.app', 'b.trina.app', 'com', '127.0.0.1']) {
      const r = await h.req('alice', `/api/chrome/links/${linkId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ addSite: bad }) })
      expect(r.status).toBe(400)
    }
    const ok = await h.api('alice').call(API.chromeUpdateLink, { params: { id: linkId }, body: { addSite: 'news.example.org' } })
    expect(ok.sites).toEqual(['example.org'])
    e.ws.close()
  })

  test('a message posted without a live window of the person (a script\'s token) never reaches their Chrome', async () => {
    unlinkAllOf('alice')
    const { token } = await link('alice')
    const e = await ext(token)
    await e.until(() => e.frames.find((f) => f.type === 'hello'))
    const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
    const r = await h.api('alice', { window: 'win-not-open-1', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: step('tabs_context', {}), clientMessageId: cm(), attachmentIds: [] } })
    for (let i = 0; i < 100; i++) { const row = h.ctx.db.query('SELECT status FROM messages WHERE id = ?').get(r.assistantMessage.id) as { status: string }; if (row.status !== 'streaming' && row.status !== 'pending') break; await Bun.sleep(100) }
    expect(e.calls().some((c) => c.turnId === r.turnId)).toBe(false)
    e.ws.close()
  })

  test('a Chrome\'s connection cannot answer another window\'s call', async () => {
    unlinkAllOf('alice')
    const { token, linkId } = await link('alice')
    const e = await ext(token)
    await e.until(() => e.frames.find((f) => f.type === 'hello'))
    const desk = await h.ws('alice', { windowId: 'win-desk-cccc1', client: 'desktop' })
    await desk.next('hello')
    const relay = h.rt().relay
    const done = relay.call({ userId: 'alice', windowId: 'win-desk-cccc1', turnId: crypto.randomUUID(), chatId: crypto.randomUUID(), tool: 'tabs_context', args: {} })
    const f = await desk.next('browser.call')
    const callId = (f.data as { call: { callId: string } }).call.callId
    expect(relay.result('alice', { callId, ok: true, content: [] }, `${CHROME_WINDOW_PREFIX}${linkId}`)).toBe(false)
    desk.send({ type: 'browser.result', result: { callId, ok: true, content: [{ type: 'text', text: 'desk' }] } })
    expect((await done).content[0]).toEqual({ type: 'text', text: 'desk' })
    desk.close(); e.ws.close()
  })

  test('no first frame in time ends the socket without forgetting the link (4400, not 4401)', async () => {
    const e = await ext(null)
    await e.until(() => e.closed, 15_000)
    expect(e.closed!.code).toBe(4400)
  })

  test('a first frame that is too long ends the socket before it is read', async () => {
    const e = await ext(null)
    e.send({ type: 'auth', token: 'x'.repeat(5000) })
    await e.until(() => e.closed)
    expect(e.closed!.code).toBe(4400)
  })
})

describe('upload tickets', () => {
  test('a Chrome ticket is taken only by that Chrome; a desktop ticket only through the page session', () => {
    const u = new BrowserUploads()
    const base = { userId: 'alice', callId: 'c1', name: 'a.pdf', bytes: Buffer.from('x'), sha256: '0'.repeat(64), expiresAt: Date.now() + 60_000, recheck: () => true }
    const [chromeT] = u.issue([{ ...base, windowId: 'chrome:L1' }])!
    expect(u.take(chromeT!, 'alice')).toBeNull()
    expect(u.take(chromeT!, 'alice', 'chrome:L2')).toBeNull()
    expect(u.take(chromeT!, 'bob', 'chrome:L1')).toBeNull()
    expect(u.take(chromeT!, 'alice', 'chrome:L1')).not.toBeNull()
    const [deskT] = u.issue([{ ...base, windowId: 'win-desk' }])!
    expect(u.take(deskT!, 'alice', 'chrome:L1')).toBeNull()
    expect(u.take(deskT!, 'alice')).not.toBeNull()
  })
})

// docs/decisions/20261128-chrome-app-led-linking.md: profiles linked through the desktop app
describe('app-led linking (server side)', () => {
  test('a link keeps the profile\'s account and browser; the list shows them', async () => {
    unlinkAllOf('bob')
    const verifier = secret()
    const { code } = await h.api('bob').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
    const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier, label: 'Work', version: '0.1.0', email: 'bob@work.example', browser: 'Chrome on Mac' }) })
    expect(r.status).toBe(200)
    const l = (await h.api('bob').call(API.chromeLinks, {})).links[0]!
    expect(l).toMatchObject({ label: 'Work', email: 'bob@work.example', browser: 'Chrome on Mac' })
    // not an email, or markup in the browser name: refused
    const bad = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier, label: 'x', version: '1', email: 'not an email' }) })
    expect(bad.status).toBe(400)
  })

  test('several live codes at once ("Connect all"): each spends with its own verifier', async () => {
    unlinkAllOf('bob')
    h.ctx.db.query('DELETE FROM login_attempts').run()
    const vs = [secret(), secret(), secret()]
    const codes = []
    for (const v of vs) codes.push((await h.api('bob').call(API.chromePair, { body: { challenge: challengeOf(v) } })).code)
    for (let i = 0; i < vs.length; i++) {
      const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code: codes[i], verifier: vs[i], label: `P${i}`, version: '1' }) })
      expect(r.status).toBe(200)
    }
    expect((await h.api('bob').call(API.chromeLinks, {})).links.length).toBe(3)
    // a code's verifier never spends another code
    const v1 = secret(), v2 = secret()
    const c1 = (await h.api('bob').call(API.chromePair, { body: { challenge: challengeOf(v1) } })).code
    await h.api('bob').call(API.chromePair, { body: { challenge: challengeOf(v2) } })
    const cross = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code: c1, verifier: v2, label: 'x', version: '1' }) })
    expect(cross.status).toBe(410)
  })

  test('the redeem answers an extension origin cross-origin (no cookies), and nothing else', async () => {
    const pre = await h.req(null, API.chromeRedeem.path, { method: 'OPTIONS', headers: { origin: EXT, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } })
    expect(pre.status).toBe(204)
    expect(pre.headers.get('access-control-allow-origin')).toBe(EXT)
    expect(pre.headers.get('access-control-allow-credentials')).toBeNull()
    const post = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code: secret(), verifier: secret(), label: 'x', version: '1' }) })
    expect(post.status).toBe(410)
    expect(post.headers.get('access-control-allow-origin')).toBe(EXT)
    // a web page's origin, or another path: no CORS
    const page = await h.req(null, API.chromeRedeem.path, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } })
    expect(page.headers.get('access-control-allow-origin')).toBeNull()
    const other = await h.req(null, API.chromeLinks.path, { method: 'OPTIONS', headers: { origin: EXT, 'access-control-request-method': 'GET' } })
    expect(other.headers.get('access-control-allow-origin')).toBeNull()
  })

  test('the popup asks whether the page in front is a team: /api/health answers our extension ids cross-origin, nobody else', async () => {
    const ours = `chrome-extension://${CHROME_EXTENSION_IDS.chromeStore}`
    const r = await h.req(null, API.health.path, { headers: { origin: ours } })
    expect(r.status).toBe(200)
    expect(r.headers.get('access-control-allow-origin')).toBe(ours)
    expect(r.headers.get('access-control-allow-credentials')).toBeNull()
    for (const o of [EXT, 'https://evil.example']) expect((await h.req(null, API.health.path, { headers: { origin: o } })).headers.get('access-control-allow-origin')).toBeNull()
  })

  // docs/decisions/20261209-chrome-upload-cors.md: an app-led link has no host access, so file_upload's fetch of a
  // ticket is cross-origin (a preflight for the Authorization header); it failed on every try before this
  test('file_upload\'s ticket fetch answers our extension ids cross-origin with a bearer, nobody else', async () => {
    unlinkAllOf('bob')
    const { token, linkId } = await link('bob', 'Mail profile')
    const ours = `chrome-extension://${CHROME_EXTENSION_IDS.chromeStore}`
    const bytes = Buffer.from('%PDF-1.4 test')
    const [ticket] = h.rt().relay.uploads.issue([{ userId: 'bob', windowId: chromeWindowOf(linkId), callId: 'c-' + crypto.randomUUID(), name: 'a.pdf', bytes, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), expiresAt: Date.now() + 60_000, recheck: () => true }])!
    const path = API.chromeUpload.path.replace(':ticket', ticket!)
    const pre = (origin: string, o: { method?: string; headers?: string; at?: string } = {}) => h.req(null, o.at ?? path, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': o.method ?? 'GET', 'access-control-request-headers': o.headers ?? 'authorization' } })
    const ok = await pre(ours)
    expect(ok.status).toBe(204)
    expect(ok.headers.get('access-control-allow-origin')).toBe(ours)
    expect(ok.headers.get('access-control-allow-methods')).toBe('GET')
    expect(ok.headers.get('access-control-allow-headers')).toBe('authorization')
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull()
    // an unknown extension id, a website, another method, no authorization header, a deeper path: no CORS
    for (const o of ['chrome-extension://abcdefghijklmnopabcdefghijklmnop', 'https://evil.example']) expect((await pre(o)).headers.get('access-control-allow-origin')).toBeNull()
    expect((await pre(ours, { method: 'POST' })).headers.get('access-control-allow-origin')).toBeNull()
    expect((await pre(ours, { headers: 'content-type' })).headers.get('access-control-allow-origin')).toBeNull()
    expect((await pre(ours, { at: `${path}/x` })).headers.get('access-control-allow-origin')).toBeNull()
    // the real GET: the bytes, readable by the extension; the route's own rules stay (single use, every failure 404)
    const get = (origin: string) => h.req(null, path, { headers: { origin, authorization: `Bearer ${token}` } })
    const r = await get(ours)
    expect(r.status).toBe(200)
    expect(r.headers.get('access-control-allow-origin')).toBe(ours)
    expect(r.headers.get('access-control-allow-credentials')).toBeNull()
    expect(Buffer.from(await r.arrayBuffer()).equals(bytes)).toBe(true)
    const again = await get(ours)
    expect(again.status).toBe(404)
    const stranger = await get('https://evil.example')
    expect(stranger.status).toBe(404)
    expect(stranger.headers.get('access-control-allow-origin')).toBeNull()
  })

  test('rename from the popup (label frame) and from Settings (pushed to the extension)', async () => {
    unlinkAllOf('bob')
    const { token, linkId } = await link('bob', 'Chrome on Mac')
    const e = await ext(token)
    const hello = await e.until(() => e.frames.find((f) => f.type === 'hello'))
    expect(hello).toMatchObject({ label: 'Chrome on Mac' })
    e.send({ type: 'label', label: 'Work mail' })
    await e.until(() => e.frames.find((f) => f.type === 'label'))
    expect((await h.api('bob').call(API.chromeLinks, {})).links.find((l) => l.id === linkId)!.label).toBe('Work mail')
    await h.api('bob').call(API.chromeUpdateLink, { params: { id: linkId }, body: { label: 'Personal' } })
    await e.until(() => e.frames.some((f) => f.type === 'label' && f.label === 'Personal'))
    e.ws.close()
  })
})

test('the AI\'s profile list names each profile\'s account (only where the turn gives it: not in a shared chat)', async () => {
  const { profilesRule } = await import('../../server/src/chat/prompt')
  const out = profilesRule({ browserProfiles: [
    { name: 'Work', id: 'l1', online: true, email: 'ann@work.example', sites: ['example.org'] },
    { name: 'me@home.example', id: 'l2', online: false, email: 'me@home.example' },
    { name: 'Shared', id: 'l3', online: true },
  ] })
  expect(out).toContain('"Work" (id l1; account ann@work.example); connected; sites allowed there: example.org')
  // the name is the account already: said once
  expect(out).toContain('"me@home.example" (id l2); not connected now')
  expect(out).toContain('"Shared" (id l3)')
  expect(out).toContain('(its name, account or id)')
})

// Manual GUI QA in real Chrome, 2026-11-28 (docs/AGENTS/plan/20261128-1526-chrome-pair-and-run-stop.md)
describe('QA 2026-11-28: profile names, Stop, language', () => {
  test('hello carries the person\'s language and says chat runs may be reported stopped', async () => {
    unlinkAllOf('bob')
    const { token } = await link('bob', 'Home')
    const e = await ext(token)
    const hello = await e.until(() => e.frames.find((f) => f.type === 'hello')) as Extract<ChromeServerFrame, { type: 'hello' }>
    expect(hello.locale).toBe('ko')
    expect(hello.runStops).toBe(true)
    e.ws.close()
  })

  test('a step in the person\'s Chrome names the profile it ran in (D)', async () => {
    unlinkAllOf('alice')
    const { token } = await link('alice', 'Work')
    const e = await ext(token)
    await e.until(() => e.frames.find((f) => f.type === 'hello'))
    const win = await h.ws('alice', { windowId: 'win-web-qa281' })
    await win.next('hello')
    const stop = serve(e, () => ({}))
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-qa281', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: fakeLines({ tool: 'tabs_context', args: {} }), clientMessageId: cm(), attachmentIds: [] } })
      const d = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      const steps = (d.data.message as { steps: { tool?: string; label: string }[] }).steps
      expect(steps.find((s) => s.tool === 'tabs_context')?.label).toBe("List tabs · profile 'Work'")
    } finally { stop(); win.close(); e.ws.close() }
  })

  test('a call that ends before it runs (its card waits after the answer) still names its profile on the step (QA 0.22.0)', async () => {
    unlinkAllOf('alice')
    const a = await link('alice', 'Work'), b = await link('alice', 'Home')
    const ea = await ext(a.token), eb = await ext(b.token)
    await ea.until(() => ea.frames.find((f) => f.type === 'hello'))
    await eb.until(() => eb.frames.find((f) => f.type === 'hello'))
    const win = await h.ws('alice', { windowId: 'win-web-qa283' })
    await win.next('hello')
    const s1 = serve(ea, () => ({})), s2 = serve(eb, () => ({}))
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      // an address the person did not type that is not plain (a long fragment: the address card shows it in full; a plain
      // one goes to the profile's own site card): its card waits, and the call ends having done nothing
      const r = await h.api('alice', { window: 'win-web-qa283', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: step('navigate', { url: LONG_FRAGMENT, profile: 'Home' }), clientMessageId: cm(), attachmentIds: [] } })
      await win.next('turn.request', (f) => f.data.turnId === r.turnId, 15_000)
      const d = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      const steps = (d.data.message as { steps: { tool?: string; label: string }[] }).steps
      expect(steps.find((s) => s.tool === 'navigate')?.label).toEndWith(" · profile 'Home'")
      expect([...ea.calls(), ...eb.calls()].filter((c) => c.turnId === r.turnId).length).toBe(0)
    } finally { s1(); s2(); win.close(); ea.ws.close(); eb.ws.close() }
  })

  test('the address card of a Chrome call names the profile; its Always allow is the one question for every profile (C; 12-17)', async () => {
    unlinkAllOf('alice')
    const { token } = await link('alice', 'Work')
    const e = await ext(token)
    await e.until(() => e.frames.find((f) => f.type === 'hello'))
    const win = await h.ws('alice', { windowId: 'win-web-qa282' })
    await win.next('hello')
    const stop = serve(e, () => ({}))
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      // an address the person did not type (written with /, so the message has no address in it), not plain (a long
      // fragment), so the address card shows it in full
      const r = await h.api('alice', { window: 'win-web-qa282', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: step('navigate', { url: LONG_FRAGMENT }), clientMessageId: cm(), attachmentIds: [] } })
      const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId, 15_000)
      const words = JSON.stringify(card.data.request)
      expect(words).toContain("It opens in your browser profile 'Work'.")
      // the one question (docs/decisions/20261217-chrome-ext-one-prompt.md): Open / Always allow / Don't open, and the line
      // says what Always allow covers
      expect((card.data.request as { options: { value: string }[] }).options.map((o) => o.value)).toEqual(['allow', 'profiles_all_sites', 'deny'])
      expect(words).toContain("Always allow: Trina's AI and your connected AI apps (Claude Code, Codex) use every site and your browsing history in all profiles")
      expect(words).not.toContain('in all your chats from now on. Addresses')
      // "Allow all websites" never reaches a browser profile, so its card does not offer it
      expect(words).not.toContain('Allow all websites')
      await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
    } finally { stop(); win.close(); e.ws.close() }
  })

  test('Stop in the browser: the answer\'s further tools are refused and the AI is told to ask what next (F)', async () => {
    unlinkAllOf('alice')
    const { token } = await link('alice', 'Work')
    const e = await ext(token)
    await e.until(() => e.frames.find((f) => f.type === 'hello'))
    const win = await h.ws('alice', { windowId: 'win-web-qa283' })
    await win.next('hello')
    // the person pressed Stop while the first call ran: its result says stopped
    const stop = serve(e, () => ({ ok: false, content: [], error: 'The user stopped the AI in Chrome.', stopped: true }))
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-qa283', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: fakeLines({ tool: 'tabs_context', args: {} }, { tool: 'tabs_context', args: {} }, { tool: 'list', args: { path: '/' } }), clientMessageId: cm(), attachmentIds: [] } })
      const d = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(e.calls().filter((c) => c.turnId === r.turnId).length).toBe(1)
      const said = d.data.message.content
      // every call after the stop (the browser's and the file tool's) gets the same sentence
      expect(said.split('pressed Stop in their browser').length - 1).toBe(3)
      expect(said).toContain('ask what they want to do next')
    } finally { stop(); win.close(); e.ws.close() }
  })

  test('a run stopped between calls (its window or the debugging bar closed): run.stopped stops that chat\'s answer (F)', async () => {
    unlinkAllOf('alice')
    const { token } = await link('alice', 'Work')
    const e = await ext(token)
    await e.until(() => e.frames.find((f) => f.type === 'hello'))
    const win = await h.ws('alice', { windowId: 'win-web-qa284' })
    await win.next('hello')
    let chat = ''
    // the person closes the task's window while the first call runs; the call itself still ends well
    const stop = serve(e, (c) => { if (c.run?.id === chat) e.send({ type: 'run.stopped', runId: chat }); return {} })
    try {
      chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-qa284', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: fakeLines({ tool: 'tabs_context', args: {} }, { tool: 'tabs_context', args: {} }), clientMessageId: cm(), attachmentIds: [] } })
      const d = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(e.calls().filter((c) => c.turnId === r.turnId).length).toBe(1)
      expect(d.data.message.content).toContain('pressed Stop in their browser')
      // the next message in that chat works as usual (the stop was for that answer)
      const r2 = await h.api('alice', { window: 'win-web-qa284', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: fakeLines({ tool: 'tabs_context', args: {} }), clientMessageId: cm(), attachmentIds: [] } })
      await win.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 20_000)
      expect(e.calls().filter((c) => c.turnId === r2.turnId).length).toBe(1)
    } finally { stop(); win.close(); e.ws.close() }
  })
})

// docs/decisions/20261128-browser-profiles-every-turn.md: the owner's Chrome said "online", yet a desktop-app turn said
// no Chrome was connected (the profiles came only behind a Settings switch, default off)
describe('every turn gets the linked profiles; in the desktop app its own browser is one more ("app")', () => {
  /** the desktop window answers its browser.call frames */
  function serveDesk(sock: TestSocket) {
    const done = new Set<string>()
    const timer = setInterval(() => {
      for (const f of sock.frames) {
        if (f.type !== 'browser.call' || done.has(f.data.call.callId)) continue
        done.add(f.data.call.callId)
        sock.send({ type: 'browser.ack', callId: f.data.call.callId })
        sock.send({ type: 'browser.result', result: { callId: f.data.call.callId, ok: true, content: [{ type: 'text', text: 'desk ok' }] } })
      }
    }, 20)
    return () => clearInterval(timer)
  }
  const deskCalls = (sock: TestSocket, turnId: string) => sock.frames.flatMap((f) => f.type === 'browser.call' && f.data.call.turnId === turnId ? [f.data.call as BrowserCall] : [])

  test('a desktop-app turn, nothing toggled: an unnamed call goes to the online Chrome, "app" to the app\'s browser; the prompt lists both', async () => {
    unlinkAllOf('alice')
    h.ctx.db.query("INSERT INTO user_browser_target (user_id, target, updated_at) VALUES ('alice', 'app', '2026-11-28') ON CONFLICT(user_id) DO UPDATE SET target = 'app'").run()
    const { token } = await link('alice', 'Work', undefined)
    h.ctx.db.query("UPDATE chrome_links SET email = 'alice@work.example' WHERE user_id = 'alice'").run()
    const e = await ext(token)
    await e.until(() => e.frames.find((f) => f.type === 'hello'))
    const desk = await h.ws('alice', { windowId: 'win-desk-dddd1', client: 'desktop', pane: 1 })
    await desk.next('hello')
    const s1 = serve(e, () => ({})), s2 = serveDesk(desk)
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const content = fakeLines(
        { tool: 'navigate', args: { url: 'https://example.org/' } },
        { tool: 'navigate', args: { url: 'https://example.com/', profile: 'app' } },
        { tool: 'read_page', args: {} },
        { tool: 'tabs_context', args: { profile: 'Work' } },
      ) + '\n@fake {"echo":"system"}'
      const r = await h.api('alice', { window: 'win-desk-dddd1', client: 'desktop' }).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
      const done = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(e.calls().filter((c) => c.turnId === r.turnId).map((c) => c.tool)).toEqual(['navigate', 'tabs_context'])
      expect(deskCalls(desk, r.turnId).map((c) => c.tool)).toEqual(['navigate', 'read_page'])
      for (const c of deskCalls(desk, r.turnId)) expect('profile' in c.args).toBe(false)
      const sys = done.data.message.content as string
      expect(sys).toContain("## Browser (the user's own Chrome)")
      expect(sys).toContain('"Work" (id ')
      expect(sys).toContain('account alice@work.example')
      expect(sys).toContain('  - "app": the browser built into this')
      expect(sys).toContain('That request wins over a memory')
      // each step says where it ran
      const steps = done.data.message.steps as { tool: string; label: string }[]
      expect(steps.filter((s) => s.tool === 'navigate').map((s) => s.label.split(' · ').at(-1))).toEqual(["profile 'Work'", 'app browser'])
    } finally { s1(); s2(); desk.close(); e.ws.close(); h.ctx.db.query("DELETE FROM user_browser_target WHERE user_id = 'alice'").run() }
  })

  test('a desktop-app turn with the linked profile closed: an unnamed call uses the app\'s browser; naming the closed one is refused with what to do (two states, docs/decisions/20261207-browser-two-states.md)', async () => {
    unlinkAllOf('alice')
    await link('alice', 'Work')
    const desk = await h.ws('alice', { windowId: 'win-desk-dddd2', client: 'desktop', pane: 1 })
    await desk.next('hello')
    const s2 = serveDesk(desk)
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const content = fakeLines({ tool: 'navigate', args: { url: 'https://example.org/' } }, { tool: 'navigate', args: { url: 'https://example.org/', profile: 'Work' } }) + '\n@fake {"echo":"system"}'
      const r = await h.api('alice', { window: 'win-desk-dddd2', client: 'desktop' }).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
      const done = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(deskCalls(desk, r.turnId).map((c) => c.tool)).toEqual(['navigate'])
      const out = done.data.message.content as string
      expect(out).toContain('The browser profile "Work" is not connected now: ')
      expect(out).toContain('; not connected now: ')
      expect(out).toContain('If the profile they need is not connected, say plainly that it is not connected and the one thing its line says to do')
      // ...and one that is not linked any more is said as such (QA TC-9606)
      expect(out).toContain('opening its browser does not bring it back')
    } finally { s2(); desk.close() }
  })

  test('a web turn with the linked profile closed: no browser tools, and the AI is told the profiles exist and how to connect', async () => {
    unlinkAllOf('alice')
    await link('alice', 'Work')
    const win = await h.ws('alice', { windowId: 'win-web-dddd3' })
    await win.next('hello')
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-dddd3', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: '@fake {"echo":"tools"}\n@fake {"say":" | "}\n@fake {"echo":"system"}', clientMessageId: cm(), attachmentIds: [] } })
      const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      const [tools, sys] = (done.data.message.content as string).split(' | ')
      expect(tools!.split(',')).not.toContain('navigate')
      expect(sys).toContain("## Browser (the user's own browser profiles)")
      expect(sys).toContain('"Work" (id ')
      expect(sys).toContain('say plainly that it is not connected right now and the one thing its line above says to do')
      expect(sys).toContain('none of them is connected now')
      expect(sys).not.toContain('There is no browser in this app')
    } finally { win.close() }
  })

  test('pickProfile: a linked profile before the app\'s browser; several open: ask; none open: the app; nothing at all: how to open one', async () => {
    const { pickProfile, APP_PROFILE_ID } = await import('../../server/src/chrome/profiles')
    const p = (linkId: string, online: boolean, app?: boolean) => ({ linkId, label: linkId, email: null, online, sites: [] as string[], onlyListed: false, ...(app ? { app } : {}) })
    const app = p(APP_PROFILE_ID, true, true)
    const ready = (x: { online: boolean }) => x.online
    const pick = (ps: ReturnType<typeof p>[], raw: Record<string, unknown> = { url: 'https://example.org/' }) => pickProfile(ps, null, ready, 'navigate', raw)
    expect(pick([p('work', true), app])).toMatchObject({ profile: { linkId: 'work' } })
    expect(pick([app, p('work', true)])).toMatchObject({ profile: { linkId: 'work' } })
    expect(pick([p('work', true), p('home', true), app])).toMatchObject({ why: 'which one' })
    expect(pick([p('work', false), app])).toMatchObject({ profile: { linkId: APP_PROFILE_ID } })
    expect(pick([p('work', true), app], { url: 'https://example.org/', profile: 'app' })).toMatchObject({ profile: { linkId: APP_PROFILE_ID } })
    expect(pick([p('work', false)])).toMatchObject({ why: 'none open' })
    expect(pick([p('work', false), app], { url: 'https://example.org/', profile: 'work' })).toMatchObject({ why: 'offline' })
    // a linked profile the person named "app": which one is meant, never the app's browser by itself (review)
    expect(pick([p('l-app', true), app].map((x) => x.linkId === 'l-app' ? { ...x, label: 'App' } : x), { url: 'https://example.org/', profile: 'app' })).toMatchObject({ why: 'same name' })
    // an address pinned to a closed profile in the desktop app: refused, and the AI hears the app's browser is there if the user wants it
    const pinned = pick([{ ...p('work', false), sites: ['example.org'] }, app])
    expect(pinned).toMatchObject({ why: 'pinned offline' })
    expect((pinned as { refused: string }).refused).toContain('profile "app" once they say so')
    // the MCP apps' path (no app profile) is as before
    expect(pick([p('work', true)])).toMatchObject({ profile: { linkId: 'work' } })
  })

  test('pickProfile: a site kept in a closed profile does not hold back the open one (the 2026-11-29 benchmark)', async () => {
    const { pickProfile } = await import('../../server/src/chrome/profiles')
    const p = (linkId: string, online: boolean, sites: string[] = []) => ({ linkId, label: linkId, email: null, online, sites, onlyListed: false })
    const ready = (x: { online: boolean }) => x.online
    const pick = (ps: ReturnType<typeof p>[], raw: Record<string, unknown> = { url: 'https://www.americanexpress.com/' }) => pickProfile(ps, null, ready, 'navigate', raw)
    // an older profile kept the site and is closed now; one other profile is open: that one, no refusal
    expect(pick([p('old', false, ['americanexpress.com']), p('new', true)])).toMatchObject({ profile: { linkId: 'new' } })
    // two open profiles and the site in neither: which one (as before)
    expect(pick([p('old', false, ['americanexpress.com']), p('a', true), p('b', true)])).toMatchObject({ why: 'which one' })
    // the site in an open profile: that one, also next to other open profiles
    expect(pick([p('old', false, ['americanexpress.com']), p('a', true, ['americanexpress.com']), p('b', true)])).toMatchObject({ profile: { linkId: 'a' } })
    // two open profiles both keep it: asked once, never guessed
    expect(pick([p('a', true, ['americanexpress.com']), p('b', true, ['americanexpress.com'])])).toMatchObject({ why: 'which one' })
    // the only open profile is limited to its own sites (it could not open this one): the closed one is named
    expect(pick([p('old', false, ['americanexpress.com']), { ...p('only', true, ['bank.example']), onlyListed: true }])).toMatchObject({ why: 'pinned offline' })
    expect(pick([p('old', false, ['americanexpress.com']), { ...p('only', true, ['bank.example']), onlyListed: true }, p('new', true)])).toMatchObject({ profile: { linkId: 'new' } })
    // no profile open at all: the closed one that keeps it is named
    expect(pick([p('old', false, ['americanexpress.com']), p('b', false)])).toMatchObject({ why: 'pinned offline' })
    // a profile named by the call and closed is still never swapped
    expect(pick([p('old', false, ['americanexpress.com']), p('new', true)], { url: 'https://www.americanexpress.com/', profile: 'old' })).toMatchObject({ why: 'offline' })
  })

  test('Settings › AI browser has no "Use my Chrome" switch any more (PUT /api/chrome/target is gone)', async () => {
    const r = await h.req('alice', '/api/chrome/target', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target: 'chrome' }) })
    expect(r.status).toBe(404)
    expect('target' in (await h.api('alice').call(API.chromeLinks, {}))).toBe(false)
  })
})
