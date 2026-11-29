// Trina AX in Chrome, QA run 2 (docs/decisions/20261130-browser-qa-run2.md, plan
// docs/AGENTS/plan/20261129-1842-chrome-qa-run2.md): "Once" covers the site for the rest of the chat (A-22), "Only these
// sites" holds for a typed and an AI-chosen address alike (A-26), a phone's browser never drives the person's Chrome
// (A-76), and a link the desktop app made knows its profile (Settings and the MCP list match by it; a relink renews it).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { API, CHROME_WS_PATH, CHROME_WS_PROTOCOL, linkOfProfile, type BrowserCall, type ChromeServerFrame } from '@mycel/shared/api'
import { appProfileKey } from '@mycel/shared/chrome-native'
import { startHarness, type Harness } from '../lib/b-harness'
import { mobileUserAgent } from '../../server/src/realtime/device'
import { ownListRefusal } from '../../server/src/chrome/profiles'
import { ChromeComputers } from '../../server/src/chrome/computer'
import type { LinkRow } from '../../server/src/chrome/store'

setDefaultTimeout(40_000)
const cm = () => 'cm-' + crypto.randomUUID()
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
const COMPUTER = 'a'.repeat(32)
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

let h: Harness
beforeAll(async () => { h = await startHarness({ name: 'chrome-qa-run2', askUserTimeoutMs: 5000, relay: { windowGoneMs: 600, sweepMs: 100 } }) })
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
async function link(user: string, label: string, appProfile?: string): Promise<{ token: string; linkId: string }> {
  h.ctx.db.query('DELETE FROM login_attempts').run()
  const verifier = secret()
  const { code } = await h.api(user).call(API.chromePair, { body: { challenge: challengeOf(verifier), ...(appProfile ? { appProfile } : {}) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier, label, version: '0.4.0', browser: 'Chrome on Mac' }) })
  expect(r.status).toBe(200)
  return await r.json() as { token: string; linkId: string }
}
const hostOf = (c: BrowserCall) => { try { return new URL(String((c.args as { url?: string }).url)).hostname.replace(/^www\./, '') } catch { return '' } }
const covers = (sites: readonly string[], host: string) => sites.some((s) => host === s || host.endsWith('.' + s))
/** an extension that opens only what `sites` holds (else site_needed), as the real one does */
function serve(e: Ext) {
  const done = new Set<string>()
  const timer = setInterval(() => {
    for (const c of e.calls()) {
      if (done.has(c.callId)) continue
      done.add(c.callId)
      const host = hostOf(c)
      const ok = !host || covers(c.sites ?? [], host)
      e.send({ type: 'browser.ack', callId: c.callId })
      e.send({ type: 'browser.result', result: ok ? { callId: c.callId, ok: true, content: [{ type: 'text', text: 'ok' }] } : { callId: c.callId, ok: false, content: [], error: `site_needed: ${host}`, needSite: { host } } })
    }
  }, 20)
  return () => clearInterval(timer)
}
const wipe = (user: string) => h.ctx.db.query('DELETE FROM chrome_links WHERE user_id = ?').run(user)
/** the address in the person's own message (typed) */
const typed = (url: string) => '@fake ' + JSON.stringify({ tool: 'navigate', args: { url }, sayResult: true })
/** the same with no address in the message (written with /): an address the AI chose */
const chosen = (url: string) => typed(url).replace(/\//g, '\\u002f')

describe('"Once" (A-22)', () => {
  test('Once on the site card covers that site for the rest of the chat: another page of it in the next message asks nothing', async () => {
    wipe('alice')
    const { token } = await link('alice', 'Home Chrome')
    const e = await ext(token)
    const win = await h.ws('alice', { windowId: 'win-run2-once', userAgent: MAC })
    await win.next('hello')
    const stop = serve(e)
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-run2-once', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: chosen('https://en.wikipedia.org/wiki/Seoul'), clientMessageId: cm(), attachmentIds: [] } })
      const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId, 25_000)
      const req = card.data.request as { kind: string; requestId: string; site?: string }
      expect(req.kind).toBe('browser_site')
      expect(req.site).toBe('wikipedia.org')
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: req.requestId, decision: 'once' } })
      await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      // the next message, another Wikipedia page the AI chose: no card, it opens
      const r2 = await h.api('alice', { window: 'win-run2-once', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: chosen('https://en.wikipedia.org/wiki/Busan'), clientMessageId: cm(), attachmentIds: [] } })
      const d2 = await win.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 20_000)
      expect(win.frames.some((f) => f.type === 'turn.request' && f.data.turnId === r2.turnId)).toBe(false)
      expect(d2.data.message.content).not.toContain('did not allow')
      const c2 = e.calls().filter((c) => c.turnId === r2.turnId)
      expect(c2.length).toBe(1)
      expect(covers(c2[0]!.sites ?? [], 'en.wikipedia.org')).toBe(true)
      // nothing kept for good: another chat asks again
      const chat2 = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r3 = await h.api('alice', { window: 'win-run2-once', client: 'web' }).call(API.sendMessage, { params: { id: chat2 }, body: { content: chosen('https://en.wikipedia.org/wiki/Daegu'), clientMessageId: cm(), attachmentIds: [] } })
      const card3 = await win.next('turn.request', (f) => f.data.turnId === r3.turnId, 15_000)
      await h.api('alice').call(API.answerTurn, { params: { id: r3.turnId }, body: { kind: 'browser_site', requestId: (card3.data.request as { requestId: string }).requestId, decision: 'deny' } })
      await win.next('message.done', (f) => f.data.messageId === r3.assistantMessage.id, 20_000)
    } finally { stop(); win.close(); e.ws.close() }
  })
})

describe('"Only these sites" (A-26)', () => {
  test('a typed and an AI-chosen address outside the list are refused with no card and never reach the extension; a listed site opens', async () => {
    wipe('alice')
    const { token, linkId } = await link('alice', 'Work profile')
    h.ctx.db.query('UPDATE chrome_links SET only_listed = 1 WHERE id = ?').run(linkId)
    h.ctx.db.query("INSERT INTO chrome_link_sites (link_id, site, created_at) VALUES (?, 'example.org', ?)").run(linkId, new Date().toISOString())
    const e = await ext(token)
    const win = await h.ws('alice', { windowId: 'win-run2-only', userAgent: MAC })
    await win.next('hello')
    const stop = serve(e)
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      for (const content of [typed('https://en.wikipedia.org/wiki/Seoul'), chosen('https://en.wikipedia.org/wiki/Busan')]) {
        const r = await h.api('alice', { window: 'win-run2-only', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
        const d = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
        expect(win.frames.some((f) => f.type === 'turn.request' && f.data.turnId === r.turnId)).toBe(false)
        expect(e.calls().filter((c) => c.turnId === r.turnId).length).toBe(0)
        expect(d.data.message.content).toContain('limited to its own sites')
      }
      const r3 = await h.api('alice', { window: 'win-run2-only', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: chosen('https://example.org/page'), clientMessageId: cm(), attachmentIds: [] } })
      await win.next('message.done', (f) => f.data.messageId === r3.assistantMessage.id, 20_000)
      const c3 = e.calls().filter((c) => c.turnId === r3.turnId)
      expect(c3.length).toBe(1)
      // the extension hears the profile's own list only, nothing the chat allowed or typed
      expect(c3[0]!.sites).toEqual(['example.org'])
    } finally { stop(); win.close(); e.ws.close() }
  })

  test('ownListRefusal: only for a profile limited to its list, subdomains of a listed site pass', () => {
    const p = { label: 'Work', sites: ['example.org'], onlyListed: true }
    expect(ownListRefusal(p, 'www.example.org')).toBeNull()
    expect(ownListRefusal(p, 'docs.example.org')).toBeNull()
    expect(ownListRefusal(p, 'en.wikipedia.org')).toContain('limited to its own sites')
    expect(ownListRefusal({ ...p, onlyListed: false }, 'en.wikipedia.org')).toBeNull()
    expect(ownListRefusal({ ...p, app: true }, 'en.wikipedia.org')).toBeNull()
  })
})

describe('a phone never drives the person\'s Chrome (A-76)', () => {
  test('device type from the User-Agent, never the width', () => {
    expect(mobileUserAgent(IPHONE)).toBe(true)
    expect(mobileUserAgent('Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36')).toBe(true)
    expect(mobileUserAgent('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1')).toBe(true)
    expect(mobileUserAgent(MAC)).toBe(false)
    expect(mobileUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0')).toBe(false)
    expect(mobileUserAgent(null)).toBe(false)
    // Chromium's client hint says so where the User-Agent does not (a phone's "desktop site" mode sends it as ?1 too)
    expect(mobileUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', '?1')).toBe(true)
    expect(mobileUserAgent(MAC, '?0')).toBe(false)
  })

  test('a web chat from an iPhone browser gets no browser profiles: nothing goes to the linked Chrome; the computer\'s window does', async () => {
    wipe('alice')
    const { token, linkId } = await link('alice', 'Home Chrome')
    h.ctx.db.query("INSERT INTO chrome_link_sites (link_id, site, created_at) VALUES (?, 'example.com', ?)").run(linkId, new Date().toISOString())
    const e = await ext(token)
    const phone = await h.ws('alice', { windowId: 'win-run2-phone', userAgent: IPHONE })
    await phone.next('hello')
    const stop = serve(e)
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-run2-phone', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: typed('https://example.com/'), clientMessageId: cm(), attachmentIds: [] } })
      await phone.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(e.calls().filter((c) => c.turnId === r.turnId).length).toBe(0)
      const mac = await h.ws('alice', { windowId: 'win-run2-mac', userAgent: MAC })
      await mac.next('hello')
      try {
        const r2 = await h.api('alice', { window: 'win-run2-mac', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: typed('https://example.com/'), clientMessageId: cm(), attachmentIds: [] } })
        await mac.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 20_000)
        expect(e.calls().filter((c) => c.turnId === r2.turnId).length).toBe(1)
      } finally { mac.close() }
    } finally { stop(); phone.close(); e.ws.close() }
  })
})

describe('a link knows the profile the desktop app opened', () => {
  const chromeDefault = appProfileKey(COMPUTER, 'chrome', 'Default')
  const edgeDefault = appProfileKey(COMPUTER, 'edge', 'Default')

  test('the pair code names it, the link keeps it, and a relink of the same profile renews that link (no ghost row, sites kept)', async () => {
    wipe('alice')
    const a = await link('alice', 'Your Chrome', chromeDefault)
    h.ctx.db.query("INSERT INTO chrome_link_sites (link_id, site, created_at) VALUES (?, 'kept.example', ?)").run(a.linkId, new Date().toISOString())
    const listed = (await h.api('alice').call(API.chromeLinks, {})).links
    expect(listed.map((l) => [l.id, l.appProfile])).toEqual([[a.linkId, chromeDefault]])
    // the extension was removed and added again (its own token gone): the same profile, the same link
    const b = await link('alice', 'Your Chrome', chromeDefault)
    expect(b.linkId).toBe(a.linkId)
    const after = (await h.api('alice').call(API.chromeLinks, {})).links
    expect(after.length).toBe(1)
    expect(after[0]!.sites).toEqual(['kept.example'])
    // another profile is another link
    const c = await link('alice', 'Your Chrome', edgeDefault)
    expect(c.linkId).not.toBe(a.linkId)
    // a key that is not one is refused at the door
    const bad = await h.req('alice', API.chromePair.path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ challenge: challengeOf(secret()), appProfile: 'chrome/Default' }) })
    expect(bad.status).toBe(400)
  })

  test('matching: a link the app made is that profile\'s only, whatever the names; an icon-made link is matched by account and name as before', () => {
    const links = [
      { id: 'edge-made', label: 'Your Chrome', email: null, browser: 'Chrome on Mac', appProfile: edgeDefault },
      { id: 'icon-made', label: 'Work', email: null, browser: 'Chrome on Mac', appProfile: null },
    ]
    // the Chrome row named "Your Chrome" is NOT the Edge profile's link (QA run 2: the wrong row was hidden)
    expect(linkOfProfile({ browser: 'chrome', dir: 'Default', name: 'Your Chrome', installed: true, key: chromeDefault } as never, links)).toBeUndefined()
    expect(linkOfProfile({ browser: 'edge', dir: 'Default', name: 'Your Chrome', installed: true, key: edgeDefault } as never, links)?.id).toBe('edge-made')
    expect(linkOfProfile({ browser: 'chrome', dir: 'Profile 2', name: 'Work', installed: true, key: appProfileKey(COMPUTER, 'chrome', 'Profile 2') } as never, links)?.id).toBe('icon-made')
    // an older app (no key): only the icon-made links are guessed by name
    expect(linkOfProfile({ browser: 'chrome', name: 'Your Chrome' }, links)).toBeUndefined()
  })

  test('the server (MCP list, connect_browser_profile) matches its link rows by app_profile too: a same-named profile is not hidden (review)', () => {
    const row = (o: Partial<LinkRow>): LinkRow => ({ id: 'l1', user_id: 'u', label: 'Your Chrome', version: null, only_listed: 0, all_sites: 0, history_off: 0, created_at: '', last_seen_at: null, email: null, browser: 'Chrome on Mac', app_profile: null, ...o })
    const p = (dir: string) => ({ browser: 'chrome' as const, dir, name: 'Your Chrome', installed: true, key: appProfileKey(COMPUTER, 'chrome', dir), windowId: 'w' })
    const left = ChromeComputers.unlinked([p('Default'), p('Profile 1')], [row({ app_profile: chromeDefault })])
    expect(left.map((x) => x.dir)).toEqual(['Profile 1'])
  })
})
