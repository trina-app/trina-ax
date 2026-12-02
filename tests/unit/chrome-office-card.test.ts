// The office-network card in the person's own Chrome (QA TC-9642): "In my Chrome, open events.dawnroute.lan:8088" worked
// in the linked Chrome, but its allow card said "...in the in-app browser". Every office-network card on the Chrome path
// now carries `chrome`, `office` and the profile (the address the AI types, and an office address the extension reports
// on the way); the desktop app's own browser keeps the in-app browser's office card.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import crypto from 'node:crypto'
import dns from 'node:dns/promises'
import { API, CHROME_WS_PATH, CHROME_WS_PROTOCOL, type BrowserCall, type ChromeServerFrame } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { officeSiteCard } from '../../server/src/chat/tools'
import { en } from '../../web/src/i18n/en'
import { ko } from '../../web/src/i18n/ko'

setDefaultTimeout(40_000)
const cm = () => 'cm-' + crypto.randomUUID()
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'

let h: Harness
// the public example.org names look up to a public address here (a name this server cannot look up asks the office
// question itself since the deep server review of 12-02, P3-4; these tests are about the office address on the way)
const realLookup = dns.lookup.bind(dns)
const lookup = spyOn(dns, 'lookup').mockImplementation((async (host: string, o?: unknown) =>
  /(^|\.)example\.org$/.test(host) ? [{ address: '93.184.215.14', family: 4 }] : realLookup(host, o as never)) as unknown as typeof dns.lookup)
beforeAll(async () => { h = await startHarness({ name: 'chrome-office-card', askUserTimeoutMs: 5000, relay: { windowGoneMs: 600, sweepMs: 100 } }) })
afterAll(async () => { lookup.mockRestore(); await h.close() })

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
/** a Chrome that opens every address it is allowed, and reports `officeHost` as an office-network address it was not
 * allowed (a page that sends the tab on into the office network) until the call carries it */
function serve(e: Ext, officeHost?: string) {
  const done = new Set<string>()
  const timer = setInterval(() => {
    for (const c of e.calls()) {
      if (done.has(c.callId)) continue
      done.add(c.callId)
      const need = officeHost && !(c.office ?? []).includes(officeHost)
      e.send({ type: 'browser.ack', callId: c.callId })
      e.send({ type: 'browser.result', result: need ? { callId: c.callId, ok: false, content: [], error: `site_needed: ${officeHost}`, needSite: { host: officeHost, office: true } } : { callId: c.callId, ok: true, content: [{ type: 'text', text: 'ok' }] } })
    }
  }, 20)
  return () => clearInterval(timer)
}
const say = (url: string, profile: string) => '@fake ' + JSON.stringify({ tool: 'navigate', args: { url, profile }, sayResult: true })
type Card = { requestId: string; chrome?: boolean; office?: boolean; profile?: string; reason?: string; host: string }

async function cardFor(windowId: string, url: string): Promise<Card> {
  h.ctx.db.query('DELETE FROM chrome_links WHERE user_id = ?').run('alice')
  const work = await link('alice', 'Work')
  const e = await ext(work.token)
  const win = await h.ws('alice', { windowId })
  await win.next('hello')
  const stop = serve(e, url.includes('to.') ? 'events.dawnroute.lan' : undefined)
  try {
    const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
    const r = await h.api('alice', { window: windowId, client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: say(url, 'Work'), clientMessageId: cm(), attachmentIds: [] } })
    const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 15_000)
    const req = card.data.request as Card
    await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: req.requestId, decision: 'deny' } })
    await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
    return req
  } finally { stop(); win.close(); e.ws.close() }
}

describe('the office-network card in a Chrome profile names Chrome and the profile (QA TC-9642)', () => {
  test('an office address the AI opens there', async () => {
    const req = await cardFor('win-office-1', 'http://10.1.2.3:8088/')
    expect(req).toMatchObject({ host: '10.1.2.3', chrome: true, office: true, profile: 'Work' })
    expect(req.reason).toContain('Work')
  })

  test('an office address the extension reports on the way', async () => {
    const req = await cardFor('win-office-2', 'https://to.news.example.org/')
    expect(req).toMatchObject({ host: 'events.dawnroute.lan', chrome: true, office: true, profile: 'Work' })
    expect(req.reason).toContain('Work')
  })

  test('the desktop app\'s own browser keeps the in-app office card; Always names the host it keeps', () => {
    const exec = { spec: { locale: 'en' } } as Parameters<typeof officeSiteCard>[0]
    for (const p of [null, { label: 'app', app: true }]) {
      const c = officeSiteCard(exec, 'http://10.1.2.3/', '10.1.2.3', true, p)
      expect(c.chrome).toBeUndefined()
      expect(c.office).toBeUndefined()
      expect(c.profile).toBeUndefined()
    }
    expect(officeSiteCard(exec, 'http://10.1.2.3/', '10.1.2.3', true, { label: 'Work' })).toMatchObject({ chrome: true, office: true, profile: 'Work', site: '10.1.2.3' })
    expect(officeSiteCard(exec, 'http://10.1.2.3/', '10.1.2.3', false, { label: 'Work' })).toMatchObject({ noAlways: true })
    expect(officeSiteCard(exec, 'http://10.1.2.3/', '10.1.2.3', false, { label: 'Work' }).site).toBeUndefined()
  })

  test('the web card\'s words say Chrome profile, not the in-app browser', () => {
    for (const d of [en, ko] as Record<string, string>[]) {
      expect(d['ask.chromeOfficeTitle']).toContain('{profile}')
      expect(d['ask.chromeOfficeTitle']).toContain('{host}')
    }
    expect(en['ask.chromeOfficeTitle']).not.toContain('in-app')
  })
})
