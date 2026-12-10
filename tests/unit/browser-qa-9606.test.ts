// Real-extension QA 0.9.3 findings (docs/decisions/20261130-browser-qa-9606.md, plan
// docs/AGENTS/plan/20261130-1933-browser-qa-9606.md): no text claims sign-in or password pages are blocked (TC-9606),
// a profile the person disconnected is said as such, the AI is kept to what it saw; an address the person typed is their
// OK except a banking, payment or crypto site, whose site card still asks in their Chrome (TC-9607); the popup and the
// side panel follow the account's language (TC-9608); a Chrome that does not pick up a step says it is waking up, then
// ends the step with a clear message (TC-9609).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { API, CHROME_WS_PATH, CHROME_WS_PROTOCOL, type BrowserCall, type ChromeServerFrame } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { NOT_LINKED, pickProfile, type ChromeProfile } from '../../server/src/chrome/profiles'
import { CHROME_ASKED_RULE, profilesOfflineRule } from '../../server/src/chat/prompt'
import { LIKE_CLAUDE_WEB_RULE } from '../../server/src/chat/web-action-rule'
import { setUserLocale } from '../../server/src/auth/users'
import { tr } from '../../server/src/chat/i18n'
import { pageToAttach } from '../../chrome-extension/src/panel-page'

setDefaultTimeout(60_000)
const ROOT = join(import.meta.dir, '..', '..')
const cm = () => 'cm-' + crypto.randomUUID()
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

describe('no text says sign-in or password pages are blocked (TC-9606, the class)', () => {
  // the words of the old rule in the six app languages (20261130-browser-like-claude removed the block)
  const OLD = [/sign-in (and|or) password pages? (stay|are|is) (blocked|off limits)/i, /로그인·비밀번호 페이지는 계속 막/, /halaman masuk serta kata sandi tetap diblokir/i,
    /ログイン・パスワードのページは引き続きブロック/, /páginas de inicio de sesión y contraseñas siguen bloqueadas/i, /登录和密码页面仍会被阻止/]
  const FILES = ['web/src/i18n/en.ts', 'web/src/i18n/ko.ts', 'web/src/i18n/id.ts', 'web/src/i18n/ja.ts', 'web/src/i18n/es.ts', 'web/src/i18n/zh.ts',
    'server/src/tools/url-gate.ts', 'chrome-extension/src/messages.ts', 'chrome-extension/src/local-messages.ts', 'desktop/src/common/i18n.ts',
    'docs/security-and-permissions.md', 'docs/CONNECTIONS.md']
  test('none of the user-facing word tables or docs keeps the old rule', () => {
    const hits = FILES.flatMap((f) => { const s = readFileSync(join(ROOT, f), 'utf8'); return OLD.filter((r) => r.test(s)).map((r) => `${f}: ${r}`) })
    expect(hits).toEqual([])
  })
  test('the Settings lines say what stays off limits now: the team\'s own pages and this computer; banks still ask', () => {
    const en = readFileSync(join(ROOT, 'web/src/i18n/en.ts'), 'utf8')
    for (const k of ['settings.chrome.askEachOff', 'settings.chrome.allProfilesOff', 'settings.chrome.allProfilesOn']) {
      const line = en.split('\n').find((l) => l.includes(`"${k}"`))!
      expect(line).toContain("your team's own pages and this computer stay off limits")
      expect(line).toContain('Banking and payment sites still ask')
    }
    const ko = readFileSync(join(ROOT, 'web/src/i18n/ko.ts'), 'utf8')
    expect(ko.split('\n').find((l) => l.includes('"settings.chrome.allProfilesOn"'))).toContain('팀 페이지와 이 컴퓨터 주소는 계속 열지 않아요')
  })
})

describe('a profile the person disconnected (TC-9606)', () => {
  const ps: ChromeProfile[] = [{ linkId: 'l1', label: 'Work mail', email: null, online: true, sites: [], onlyListed: false }]
  test('naming it gives the AI the true way back: not "open Chrome", but Connect from the icon or Settings', () => {
    const r = pickProfile(ps, null, (p) => p.online, 'navigate', { url: 'https://example.com', profile: 'Personal' })
    expect('refused' in r).toBe(true)
    const said = (r as { refused: string }).refused
    expect(said).toContain('"Personal" is linked now')
    expect(said).toContain('does not bring it back')
    expect(said).toContain('Settings › AI browser')
    expect(said).not.toMatch(/connects (by itself|automatically)/i)
  })
  test('the prompt\'s browser rules say the same next to "open that browser"', () => {
    expect(CHROME_ASKED_RULE).toContain(NOT_LINKED)
    expect(profilesOfflineRule({ browserProfiles: [{ id: 'l1', name: 'Work mail', email: null }] } as never)).toContain(NOT_LINKED)
  })
  test('one line keeps the AI to what it saw (no guess about accounts or plans), in the rule every browser place shares', () => {
    expect(LIKE_CLAUDE_WEB_RULE).toMatch(/Say only what you saw: never guess about an account, plan, setting or page you have not looked at/)
  })
})

describe('the side panel never attaches a page the AI never uses (TC-9608)', () => {
  test('the team\'s own page or a browser page: nothing; an ordinary page: the page', () => {
    expect(pageToAttach({ title: 'QA-Acme', url: 'https://qa.trina.app/', blocked: true as const })).toBeNull()
    expect(pageToAttach(null)).toBeNull()
    const p: { title: string; url: string; blocked?: true } = { title: 'Example', url: 'https://example.com/' }
    expect(pageToAttach(p)).toBe(p)
  })
})

// ------------------------------------------------------------------ with a server and a fake extension
let h: Harness
beforeAll(async () => { h = await startHarness({ name: 'browser-qa-9606', askUserTimeoutMs: 5000, relay: { windowGoneMs: 600, sweepMs: 100, chromeSlowMs: 300, chromePickUpMs: 1500 } }) })
afterAll(async () => { await h?.close() })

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
  e.send({ type: 'auth', token, version: '0.9.8' })
  await e.until(() => e.frames.find((f) => f.type === 'hello'))
  return e
}
async function link(user: string, label: string): Promise<{ token: string; linkId: string }> {
  h.ctx.db.query('DELETE FROM login_attempts').run()
  const verifier = secret()
  const { code } = await h.api(user).call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier, label, version: '0.9.8', browser: 'Chrome on Mac' }) })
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

describe('an address the person typed (TC-9607)', () => {
  test('an ordinary site opens with no card; a banking, payment or crypto site still gets the site card in their Chrome', async () => {
    wipe('alice')
    const { token } = await link('alice', 'Personal')
    const e = await ext(token)
    const win = await h.ws('alice', { windowId: 'win-9607', userAgent: MAC })
    await win.next('hello')
    const stop = serve(e)
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      // an ordinary site: the typed address is the OK, it goes to the extension as allowed
      const r1 = await h.api('alice', { window: 'win-9607', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: typed('https://example.org/page'), clientMessageId: cm(), attachmentIds: [] } })
      await win.next('message.done', (f) => f.data.messageId === r1.assistantMessage.id, 20_000)
      expect(win.frames.some((f) => f.type === 'turn.request' && f.data.turnId === r1.turnId)).toBe(false)
      const c1 = e.calls().filter((c) => c.turnId === r1.turnId)
      expect(c1.length).toBe(1)
      expect(covers(c1[0]!.sites ?? [], 'example.org')).toBe(true)
      // banking (a name with "bank"), payment and crypto: typed, still the site card
      for (const url of ['https://www.mybank.com/', 'https://www.paypal.com/signin', 'https://upbit.com/exchange']) {
        const host = new URL(url).hostname.replace(/^www\./, '')
        const r = await h.api('alice', { window: 'win-9607', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: typed(url), clientMessageId: cm(), attachmentIds: [] } })
        const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)
        const req = card.data.request as { kind: string; requestId: string; site?: string }
        expect(req.kind).toBe('browser_site')
        const first = e.calls().filter((c) => c.turnId === r.turnId)[0]!
        expect(covers(first.sites ?? [], host)).toBe(false)
        await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: req.requestId, decision: 'once' } })
        await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
        // after the person's own Once it opened
        const again = e.calls().filter((c) => c.turnId === r.turnId)
        expect(again.length).toBe(2)
        expect(covers(again[1]!.sites ?? [], host)).toBe(true)
      }
    } finally { stop(); win.close(); e.ws.close() }
  })
})

describe('the account\'s language reaches the extension (TC-9608)', () => {
  test('a change in Settings while linked: one `locale` frame on the next ping; none while it stays', async () => {
    wipe('bob')
    const { token } = await link('bob', 'Home')
    const e = await ext(token)
    try {
      const hello = e.frames.find((f) => f.type === 'hello') as Extract<ChromeServerFrame, { type: 'hello' }>
      const to = hello.locale === 'ja' ? 'es' : 'ja'
      e.send({ type: 'ping', t: 1 })
      await e.until(() => e.frames.find((f) => f.type === 'pong'))
      expect(e.frames.some((f) => f.type === 'locale')).toBe(false)
      // (as Settings › Language does: PATCH /api/me)
      setUserLocale(h.ctx.db, 'bob', to, { actor: 'bob', source: 'self' })
      e.send({ type: 'ping', t: 2 })
      const f = await e.until(() => e.frames.find((x) => x.type === 'locale')) as Extract<ChromeServerFrame, { type: 'locale' }>
      expect(f.locale).toBe(to)
      e.send({ type: 'ping', t: 3 })
      await e.until(() => e.frames.filter((x) => x.type === 'pong').length >= 3)
      expect(e.frames.filter((x) => x.type === 'locale').length).toBe(1)
    } finally { e.ws.close(); setUserLocale(h.ctx.db, 'bob', 'ko', { actor: 'bob', source: 'self' }) }
  })
})

describe('a Chrome that does not pick up a step (TC-9609)', () => {
  test('the step says it is waking Chrome up, then ends with a clear message, and the call is cancelled there', async () => {
    wipe('carol')
    const { token } = await link('carol', 'Sleepy')
    const e = await ext(token) // never acks: its Chrome is asleep
    const win = await h.ws('carol', { windowId: 'win-9609', userAgent: MAC }) // carol reads Korean
    await win.next('hello')
    try {
      const chat = (await h.api('carol').call(API.createChat, { body: {} })).id
      const r = await h.api('carol', { window: 'win-9609', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: typed('https://example.org/'), clientMessageId: cm(), attachmentIds: [] } })
      const waking = await win.next('message.step', (f) => f.data.messageId === r.assistantMessage.id && String(f.data.step.label).includes(tr('chromeWaking', 'ko')), 15_000)
      expect(waking.data.step.status).toBe('running')
      const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      const step = done.data.message.steps.find((s: { tool?: string }) => s.tool === 'navigate')!
      // the label is the step's own again; the AI heard why
      expect(step.label).not.toContain(tr('chromeWaking', 'ko'))
      expect(step.status).toBe('error')
      expect(done.data.message.content).toContain('did not pick up this step within 2 seconds')
      const call = e.calls().find((c) => c.turnId === r.turnId)!
      await e.until(() => e.frames.find((f) => f.type === 'browser.cancel' && f.callId === call.callId))
    } finally { win.close(); e.ws.close() }
  })

  test('a Chrome that picks up at once never shows the label', async () => {
    wipe('carol')
    const { token } = await link('carol', 'Awake')
    const e = await ext(token)
    const win = await h.ws('carol', { windowId: 'win-9609b', userAgent: MAC })
    await win.next('hello')
    const stop = serve(e)
    try {
      const chat = (await h.api('carol').call(API.createChat, { body: {} })).id
      const r = await h.api('carol', { window: 'win-9609b', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: typed('https://example.org/'), clientMessageId: cm(), attachmentIds: [] } })
      await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(win.frames.some((f) => f.type === 'message.step' && f.data.messageId === r.assistantMessage.id && String(f.data.step.label).includes(tr('chromeWaking', 'ko')))).toBe(false)
    } finally { stop(); win.close(); e.ws.close() }
  })
})
