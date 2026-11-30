// "Allow all sites in this profile" (docs/decisions/20261129-chrome-profile-allow-all.md): the Chrome site card offers
// it, it is kept for that profile (Rule A: every chat after that, no card), the extension hears anySite, an older
// extension's site_needed is answered without a card, banking sites still ask, the team's switches and Settings ›
// Browser decide where it holds, and an Always in one chat holds in the next.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { API, CHROME_WS_PATH, CHROME_WS_PROTOCOL, type BrowserCall, type ChromeServerFrame } from '@mycel/shared/api'
import { sensitiveName } from '@mycel/shared/sensitive-sites'
import { startHarness, type Harness } from '../lib/b-harness'
import { updateTeamSettings } from '../../server/src/admin/settings'
import { sensitive } from '../../chrome-extension/src/sites'

setDefaultTimeout(40_000)
const cm = () => 'cm-' + crypto.randomUUID()
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
const fakeLines = (...steps: Record<string, unknown>[]) => steps.map((x) => '@fake ' + JSON.stringify({ ...x, sayResult: true })).join('\n')

let h: Harness
beforeAll(async () => { h = await startHarness({ name: 'chrome-profile-all', askUserTimeoutMs: 5000, relay: { windowGoneMs: 600, sweepMs: 100 } }) })
afterAll(async () => { await h.close() })

class Ext {
  frames: ChromeServerFrame[] = []
  constructor(readonly ws: WebSocket) { ws.addEventListener('message', (e) => this.frames.push(JSON.parse(String(e.data)))) }
  send(f: unknown) { this.ws.send(JSON.stringify(f)) }
  async until<T>(get: () => T | undefined | null | false, ms = 8000): Promise<T> {
    const end = Date.now() + ms
    for (;;) { const v = get(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await Bun.sleep(20) }
  }
  calls(): BrowserCall[] { return this.frames.filter((f) => f.type === 'browser.call').map((f) => (f as { call: BrowserCall }).call) }
}
async function ext(token: string): Promise<Ext> {
  const ws = new WebSocket(`${h.url.replace('http', 'ws')}${CHROME_WS_PATH}`, { headers: { origin: EXT }, protocols: [CHROME_WS_PROTOCOL] } as unknown as string[])
  const e = new Ext(ws)
  await new Promise<void>((res) => { ws.addEventListener('open', () => res()); ws.addEventListener('error', () => res()) })
  e.send({ type: 'auth', token, version: '0.4.0' })
  await e.until(() => e.frames.find((f) => f.type === 'hello'))
  return e
}
async function link(user: string, label: string): Promise<{ token: string; linkId: string }> {
  h.ctx.db.query('DELETE FROM login_attempts').run()
  const verifier = secret()
  const { code } = await h.api(user).call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier, label, version: '0.4.0' }) })
  expect(r.status).toBe(200)
  return await r.json() as { token: string; linkId: string }
}
/** an extension that reads only `sites` (an older one, or a host anySite does not cover): site_needed for the rest.
 * The address the person typed is allowed by their own message, so every page here sends the tab on to another site
 * (`to.<host>`, as a sign-in or a share link does): that one is the site the card is about */
const hostOf = (c: BrowserCall) => { try { const h = new URL(String((c.args as { url?: string }).url)).hostname.replace(/^www\./, ''); return h.startsWith('to.') ? h.slice(3) : h } catch { return '' } }
const covers = (sites: readonly string[], host: string) => sites.some((s) => host === s || host.endsWith('.' + s))
function serve(e: Ext, o: { readsAnySite?: boolean } = {}) {
  const done = new Set<string>()
  const timer = setInterval(() => {
    for (const c of e.calls()) {
      if (done.has(c.callId)) continue
      done.add(c.callId)
      const host = hostOf(c)
      const ok = !host || covers(c.sites ?? [], host) || (o.readsAnySite && c.anySite === true && !sensitive(host))
      e.send({ type: 'browser.ack', callId: c.callId })
      e.send({ type: 'browser.result', result: ok ? { callId: c.callId, ok: true, content: [{ type: 'text', text: 'ok' }] } : { callId: c.callId, ok: false, content: [], error: `site_needed: ${host}`, needSite: { host } } })
    }
  }, 20)
  return () => clearInterval(timer)
}
const wipe = (user: string) => h.ctx.db.query('DELETE FROM chrome_links WHERE user_id = ?').run(user)
/** the address is in the person's message (so the address card does not ask): only the site card is left */
const say = (url: string) => fakeLines({ tool: 'navigate', args: { url } })
/** the same with no address in the message (written with \u002f): the address card asks first */
const unseen = (url: string) => '@fake ' + JSON.stringify({ tool: 'navigate', args: { url }, sayResult: true }).replace(/\//g, '\\u002f')

describe('the site card', () => {
  test('offers "all sites"; picking it keeps it for the profile, and the next chat opens a new site with no card', async () => {
    wipe('alice')
    const { token, linkId } = await link('alice', 'Work')
    const e = await ext(token)
    const win = await h.ws('alice', { windowId: 'win-web-all01' })
    await win.next('hello')
    const stop = serve(e, { readsAnySite: true })
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-all01', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: say('https://to.drive.google.com/'), clientMessageId: cm(), attachmentIds: [] } })
      const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 15_000)
      const req = card.data.request as { requestId: string; site?: string; allSites?: boolean }
      // google.com covers drive.google.com (the registrable domain), and "all sites" is offered
      expect(req).toMatchObject({ site: 'google.com', allSites: true })
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: req.requestId, decision: 'all' } })
      await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(h.ctx.db.query('SELECT all_sites, only_listed FROM chrome_links WHERE id = ?').get(linkId)).toEqual({ all_sites: 1, only_listed: 0 })
      expect(e.calls().filter((c) => c.turnId === r.turnId).at(-1)!.anySite).toBe(true)
      expect(h.ctx.db.query("SELECT 1 FROM audit_log WHERE action = 'ai.always_allow' AND detail LIKE '%chrome_all_sites%'").get()).toBeTruthy()
      const listed = (await h.api('alice').call(API.chromeLinks, {})).links.find((l) => l.id === linkId)!
      expect(listed).toMatchObject({ allSites: true, onlyListed: false, allSitesOffered: true })

      // another chat, another site: no card at all
      const chat2 = (await h.api('alice').call(API.createChat, { body: {} })).id
      const before = win.frames.filter((f) => f.type === 'turn.request').length
      const r2 = await h.api('alice', { window: 'win-web-all01', client: 'web' }).call(API.sendMessage, { params: { id: chat2 }, body: { content: say('https://to.news.example.org/'), clientMessageId: cm(), attachmentIds: [] } })
      const d2 = await win.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 20_000)
      expect(win.frames.filter((f) => f.type === 'turn.request').length).toBe(before)
      expect(d2.data.message.content).not.toContain('did not allow')
      const c2 = e.calls().filter((c) => c.turnId === r2.turnId)
      expect(c2.length).toBe(1)
      expect(c2[0]!.anySite).toBe(true)
    } finally { stop(); win.close(); e.ws.close() }
  })

  test('an older extension (no anySite): its site_needed is answered without a card; a bank still gets the card, without "all sites"', async () => {
    wipe('alice')
    const { token, linkId } = await link('alice', 'Old')
    h.ctx.db.query('UPDATE chrome_links SET all_sites = 1 WHERE id = ?').run(linkId)
    const e = await ext(token)
    const win = await h.ws('alice', { windowId: 'win-web-all02' })
    await win.next('hello')
    const stop = serve(e)
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-all02', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: say('https://to.shop.example.net/'), clientMessageId: cm(), attachmentIds: [] } })
      await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      const calls = e.calls().filter((c) => c.turnId === r.turnId)
      expect(calls.length).toBe(2)
      expect(calls[1]!.sites).toContain('shop.example.net')
      expect(win.frames.some((f) => f.type === 'turn.request' && f.data.turnId === r.turnId)).toBe(false)

      const r2 = await h.api('alice', { window: 'win-web-all02', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: say('https://to.kbstar.com/'), clientMessageId: cm(), attachmentIds: [] } })
      const card = await win.next('turn.request', (f) => f.data.turnId === r2.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 15_000)
      expect((card.data.request as { allSites?: boolean }).allSites).toBeUndefined()
      await h.api('alice').call(API.answerTurn, { params: { id: r2.turnId }, body: { kind: 'browser_site', requestId: (card.data.request as { requestId: string }).requestId, decision: 'deny' } })
      await win.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 20_000)
    } finally { stop(); win.close(); e.ws.close() }
  })

  test('the team\'s "Allow all websites" off: not offered, and a profile set to it asks again (kept, not deleted)', async () => {
    wipe('alice')
    const { token, linkId } = await link('alice', 'Team off')
    h.ctx.db.query('UPDATE chrome_links SET all_sites = 1 WHERE id = ?').run(linkId)
    const e = await ext(token)
    const win = await h.ws('alice', { windowId: 'win-web-all03' })
    await win.next('hello')
    const stop = serve(e, { readsAnySite: true })
    updateTeamSettings(h.ctx.db, { webAllowAll: false } as never)
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-all03', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: say('https://to.blog.example.com/'), clientMessageId: cm(), attachmentIds: [] } })
      const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 15_000)
      expect((card.data.request as { allSites?: boolean }).allSites).toBeUndefined()
      expect(e.calls().filter((c) => c.turnId === r.turnId).every((c) => c.anySite === undefined)).toBe(true)
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: (card.data.request as { requestId: string }).requestId, decision: 'deny' } })
      await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      // Settings cannot turn it on now; off is always possible
      const on = await h.req('alice', `/api/chrome/links/${linkId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ allSites: true }) })
      expect(on.status).toBe(403)
      expect((await h.api('alice').call(API.chromeLinks, {})).links.find((l) => l.id === linkId)).toMatchObject({ allSitesOffered: false })
    } finally { updateTeamSettings(h.ctx.db, { webAllowAll: true } as never); stop(); win.close(); e.ws.close() }
  })

  test('an Always on the site card in one chat holds in the next chat (no second card)', async () => {
    wipe('alice')
    const { token } = await link('alice', 'Always')
    const e = await ext(token)
    const win = await h.ws('alice', { windowId: 'win-web-all04' })
    await win.next('hello')
    const stop = serve(e)
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-all04', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: say('https://to.mail.example.io/'), clientMessageId: cm(), attachmentIds: [] } })
      const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 15_000)
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: (card.data.request as { requestId: string }).requestId, decision: 'always' } })
      await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      const chat2 = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r2 = await h.api('alice', { window: 'win-web-all04', client: 'web' }).call(API.sendMessage, { params: { id: chat2 }, body: { content: say('https://to.docs.example.io/'), clientMessageId: cm(), attachmentIds: [] } })
      await win.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 20_000)
      expect(win.frames.some((f) => f.type === 'turn.request' && f.data.turnId === r2.turnId)).toBe(false)
    } finally { stop(); win.close(); e.ws.close() }
  })
})

describe('the address card and Settings', () => {
  test('an address the person did not type: one card only, the site card (no address card first: Chrome QA A-21); "all sites in this profile" there, and after it the next one opens with no card', async () => {
    wipe('alice')
    const { token, linkId } = await link('alice', 'Addr')
    const e = await ext(token)
    const win = await h.ws('alice', { windowId: 'win-web-all05' })
    await win.next('hello')
    const stop = serve(e, { readsAnySite: true })
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      // a plain address the AI chose (percent-encoded words, as a Wikipedia page's): the profile's site card decides
      const r = await h.api('alice', { window: 'win-web-all05', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: unseen('https://guide.example.dev/wiki/%EC%84%9C%EC%9A%B8'), clientMessageId: cm(), attachmentIds: [] } })
      const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId, 15_000)
      const req = card.data.request as { kind: string; requestId: string; site?: string; allSites?: boolean }
      expect(req.kind).toBe('browser_site')
      expect(req).toMatchObject({ site: 'example.dev', allSites: true })
      // the whole address, in words, is on that one card (a path can carry data: the person sees it)
      expect((req as { url?: string }).url).toBe('https://guide.example.dev/wiki/서울')
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: req.requestId, decision: 'all' } })
      await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(win.frames.filter((f) => f.type === 'turn.request' && f.data.turnId === r.turnId).length).toBe(1)
      expect(h.ctx.db.query('SELECT all_sites FROM chrome_links WHERE id = ?').get(linkId)).toEqual({ all_sites: 1 })
      const r2 = await h.api('alice', { window: 'win-web-all05', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: unseen('https://other.example.dev/page'), clientMessageId: cm(), attachmentIds: [] } })
      await win.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 20_000)
      expect(win.frames.some((f) => f.type === 'turn.request' && f.data.turnId === r2.turnId)).toBe(false)
      expect(e.calls().filter((c) => c.turnId === r2.turnId).length).toBe(1)
    } finally { stop(); win.close(); e.ws.close() }
  })

  test('Settings: "Ask for each site" off and on; "Only these sites" and "all sites" exclude each other; audited', async () => {
    wipe('alice')
    const { linkId } = await link('alice', 'Settings')
    const patch = (body: unknown) => h.req('alice', `/api/chrome/links/${linkId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await (await patch({ allSites: true })).json())).toMatchObject({ allSites: true, onlyListed: false })
    expect((await (await patch({ onlyListed: true })).json())).toMatchObject({ allSites: false, onlyListed: true })
    expect((await (await patch({ allSites: true })).json())).toMatchObject({ allSites: true, onlyListed: false })
    expect((await (await patch({ allSites: false })).json())).toMatchObject({ allSites: false, onlyListed: false })
    expect((await patch({ allSites: true, onlyListed: true })).status).toBe(400)
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'chrome.link_update' AND target = ? AND detail LIKE '%allSites%'").get(linkId)).toEqual({ n: 3 })
    // someone else's profile: 404
    expect((await h.req('bob', `/api/chrome/links/${linkId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ allSites: true }) })).status).toBe(404)
  })

  test('one list of banking and payment sites for the extension and the server', () => {
    for (const host of ['kbstar.com', 'www.paypal.com', 'online.mybank.co.kr', 'pay.toss.im', 'pay.naver.com', 'order.pay.naver.com']) {
      expect(sensitiveName(host)).toBe(true)
      expect(sensitive(host)).toBe(true)
    }
    for (const host of ['drive.google.com', 'naver.com', 'mail.naver.com', '10.0.0.1']) expect(sensitiveName(host)).toBe(false)
  })
})
