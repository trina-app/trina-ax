// Trina AX in Chrome, QA run 3 (docs/decisions/20261130-browser-relink-and-phone.md, plan
// docs/AGENTS/plan/20261129-2053-chrome-qa-run3.md): any relink of one browser profile renews its one link (the app's
// profile key, the profile the desktop app finds holding the extension's mark, the Connect page's profile tag), the
// link names its real browser, a phone's chat says the phone is why, an Always pressed after a language change holds, the
// MCP list keeps its folder hints, the history switch clears an MCP app's no, and a history search with no profile asks
// only where none allows it.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { API, type ChromeComputerAsk, type ChromeHistoryResult, type TurnRequest } from '@mycel/shared/api'
import { appProfileKey } from '@mycel/shared/chrome-native'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { browserOfKey, distinctLabel } from '../../server/src/chrome/store'
import { COMPUTER_LIMITS } from '../../server/src/chrome/computer'
import { sameCard } from '../../server/src/chat/open-questions'
import { loadPrincipal } from '../../server/src/policy/access'
import { buildTurnContext, buildTurnPrompt, NO_BROWSER_RULE, phoneBrowserRule, type PromptInput } from '../../server/src/chat/prompt'
import { phoneTurn } from '../../server/src/chat/turn'
import { remoteBrowserOf } from '../../server/src/connectors/remote-mcp/browser'
import { runHistorySearch } from '../../server/src/chrome/history'
import type { ChromeProfile } from '../../server/src/chrome/profiles'

setDefaultTimeout(40_000)
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
const COMPUTER = 'b'.repeat(32)
const chromeDefault = appProfileKey(COMPUTER, 'chrome', 'Default')
const edgeDefault = appProfileKey(COMPUTER, 'edge', 'Default')

let h: Harness
const saved = { ...COMPUTER_LIMITS }
beforeAll(async () => {
  h = await startHarness({ name: 'chrome-qa-run3' })
  Object.assign(COMPUTER_LIMITS, { findMs: 800 })
})
afterAll(async () => { Object.assign(COMPUTER_LIMITS, saved); await h.close() })

const wipe = (user: string) => h.ctx.db.query('DELETE FROM chrome_links WHERE user_id = ?').run(user)
/** a pair code (as the team page or the desktop app's page asks for it) spent by an extension */
async function link(user: string, o: { label?: string; appProfile?: string; profileTag?: string; mark?: string; browser?: string; wrongVerifier?: boolean } = {}): Promise<{ status: number; body: { token: string; linkId: string; label: string } }> {
  h.ctx.db.query('DELETE FROM login_attempts').run()
  const verifier = secret()
  const { code } = await h.api(user).call(API.chromePair, { body: { challenge: challengeOf(verifier), ...(o.appProfile ? { appProfile: o.appProfile } : {}), ...(o.profileTag ? { profileTag: o.profileTag } : {}) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier: o.wrongVerifier ? secret() : verifier, label: o.label ?? 'Chrome on Mac', version: '0.8.2', browser: o.browser ?? 'Chrome on Mac', ...(o.mark ? { mark: o.mark } : {}) }) })
  return { status: r.status, body: r.status === 200 ? await r.json() as { token: string; linkId: string; label: string } : { token: '', linkId: '', label: '' } }
}
const links = (user: string) => h.api(user).call(API.chromeLinks, {}).then((r) => r.links)

/** a desktop window that answers `find` with `found` (what the app's chromeProfiles.find says) */
function desktopFinder(win: TestSocket, found: (mark: string) => string | null) {
  const asked: ChromeComputerAsk[] = []
  const done = new Set<string>()
  const timer = setInterval(() => {
    for (const f of win.frames) {
      if (f.type !== 'chrome.computer' || done.has(f.data.ask.id)) continue
      const ask = f.data.ask
      done.add(ask.id)
      asked.push(ask)
      if (ask.op === 'find') win.send({ type: 'chrome.computer.answer', answer: { id: ask.id, found: found(ask.mark) } })
    }
  }, 10)
  return { asked, stop: () => clearInterval(timer) }
}

describe('one link per browser profile, whichever way it is linked again (A-75)', () => {
  test('linked through the app, the extension removed and added, Connect from its icon: the desktop app finds the mark, the same link is renewed (sites kept, no ghost row)', async () => {
    wipe('alice')
    const a = await link('alice', { label: 'Your Chrome', appProfile: chromeDefault })
    h.ctx.db.query("INSERT INTO chrome_link_sites (link_id, site, created_at) VALUES (?, 'kept.example', ?)").run(a.body.linkId, new Date().toISOString())
    const win = await h.ws('alice', { windowId: 'win-run3-desk1', client: 'desktop', pane: 3 })
    await win.next('hello')
    const mark = secret()
    const page = desktopFinder(win, (m) => (m === mark ? chromeDefault : null))
    try {
      const b = await link('alice', { label: 'Chrome on Mac', mark })
      expect(b.status).toBe(200)
      expect(b.body.linkId).toBe(a.body.linkId)
      expect(page.asked.filter((x) => x.op === 'find').length).toBe(1)
      const ls = await links('alice')
      expect(ls.length).toBe(1)
      expect(ls[0]!.sites).toEqual(['kept.example'])
      expect(ls[0]!.appProfile).toBe(chromeDefault)
      // the audit says the profile was found by the app
      const row = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'chrome.link' ORDER BY rowid DESC LIMIT 1").get() as { detail: string }
      expect(JSON.parse(row.detail)).toMatchObject({ replaced: a.body.linkId, found: true })
    } finally { page.stop(); win.close() }
  })

  test('the app finds no mark (another profile, an older app): one more link, as before; a wrong verifier never makes the app look', async () => {
    wipe('alice')
    await link('alice', { label: 'Your Chrome', appProfile: chromeDefault })
    const win = await h.ws('alice', { windowId: 'win-run3-desk2', client: 'desktop', pane: 3 })
    await win.next('hello')
    const page = desktopFinder(win, () => null)
    try {
      const b = await link('alice', { label: 'Chrome on Mac', mark: secret() })
      expect(b.status).toBe(200)
      expect((await links('alice')).length).toBe(2)
      const before = page.asked.length
      const bad = await link('alice', { label: 'Chrome on Mac', mark: secret(), wrongVerifier: true })
      expect(bad.status).toBe(410)
      expect(page.asked.length).toBe(before)
    } finally { page.stop(); win.close() }
  })

  test('the Connect page\'s profile tag: Connect from the icon in the same profile again renews its link; another profile\'s tag is another link', async () => {
    wipe('alice')
    const tag = secret()
    const a = await link('alice', { label: 'Work', profileTag: tag })
    h.ctx.db.query("INSERT INTO chrome_link_sites (link_id, site, created_at) VALUES (?, 'work.example', ?)").run(a.body.linkId, new Date().toISOString())
    // the extension was removed (its own token gone) and added again in the same profile
    const b = await link('alice', { label: 'Work', profileTag: tag })
    expect(b.body.linkId).toBe(a.body.linkId)
    expect((await links('alice')).map((l) => l.sites)).toEqual([['work.example']])
    const c = await link('alice', { label: 'Home', profileTag: secret() })
    expect(c.body.linkId).not.toBe(a.body.linkId)
    // a tag of another person never reaches alice's link
    const d = await link('bob', { label: 'Work', profileTag: tag })
    expect(d.body.linkId).not.toBe(a.body.linkId)
    wipe('bob')
    // not a tag: refused at the door
    const bad = await h.req('alice', API.chromePair.path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ challenge: challengeOf(secret()), profileTag: 'short' }) })
    expect(bad.status).toBe(400)
  })

  test('a renewed link keeps the name the person gave it; an automatic name gives way to the profile\'s', async () => {
    wipe('alice')
    const tag = secret()
    const a = await link('alice', { label: 'Chrome on Mac', profileTag: tag })
    expect((await link('alice', { label: 'Work', profileTag: tag })).body.label).toBe('Work')
    await h.api('alice').call(API.chromeUpdateLink, { params: { id: a.body.linkId }, body: { label: 'Mail and docs' } })
    const b = await link('alice', { label: 'Chrome on Mac', profileTag: tag })
    expect([b.body.linkId, b.body.label]).toEqual([a.body.linkId, 'Mail and docs'])
  })

  test('an older extension (no mark) and an older page (no tag) link as before', async () => {
    wipe('alice')
    const a = await link('alice', { label: 'Work' })
    const b = await link('alice', { label: 'Work' })
    expect(b.body.linkId).not.toBe(a.body.linkId)
    expect(b.body.label).toBe('Work 2')
  })
})

describe('a link the app made names its real browser (A-07, B-04)', () => {
  test('the browser comes from the app\'s profile key; the system part from the extension', () => {
    expect(browserOfKey(edgeDefault, 'Chrome on Mac')).toBe('Edge on Mac')
    expect(browserOfKey(appProfileKey(COMPUTER, 'brave', 'Profile 2'), 'Chrome on Windows')).toBe('Brave on Windows')
    expect(browserOfKey(edgeDefault, undefined)).toBe('Edge')
    expect(browserOfKey(null, 'Chrome on Mac')).toBe('Chrome on Mac')
  })

  test('Chrome then Edge, both "Your Chrome": "Your Chrome" (Chrome on Mac) and "Your Chrome (Edge)" (Edge on Mac)', async () => {
    wipe('alice')
    const a = await link('alice', { label: 'Your Chrome', appProfile: chromeDefault })
    const b = await link('alice', { label: 'Your Chrome', appProfile: edgeDefault, browser: 'Chrome on Mac' })
    expect([a.body.label, b.body.label]).toEqual(['Your Chrome', 'Your Chrome (Edge)'])
    expect((await links('alice')).map((l) => l.browser)).toEqual(['Chrome on Mac', 'Edge on Mac'])
    // a name that is the browser's own gets a number, not "(Chrome)"
    expect(distinctLabel(h.ctx.db, 'alice', 'Your Chrome', null, 'Edge')).toBe('Your Chrome 2')
  })
})

describe('a phone\'s chat says the phone is why (A-76)', () => {
  test('a phone turn of a person with linked profiles: the phone rule, never "not connected" or "connect it in Settings"', () => {
    const base: PromptInput = { user: loadPrincipal(h.ctx.db, 'alice')!, groupNames: [], locale: 'en', timeZone: 'UTC', memories: [], project: null, browser: false, tools: [], history: null, now: new Date('2026-11-30T09:00:00Z') }
    const both = (i: PromptInput) => buildTurnPrompt(h.ctx.files, i) + buildTurnContext(h.ctx.files, i)
    const text = both({ ...base, browserInDesktopApp: true, browserOnPhone: ['Work'] })
    expect(text).toContain(phoneBrowserRule(['Work']))
    expect(text).not.toContain(NO_BROWSER_RULE)
    // a confidential chat says why on its own: no browser words
    expect(both({ ...base, browserInDesktopApp: true, browserOnPhone: ['Work'], confidential: 'chat' })).not.toContain(phoneBrowserRule(['Work']))
    expect(phoneBrowserRule(['Work'])).toContain('sent from a phone or tablet')
    expect(phoneBrowserRule(['Work'])).toContain('Do not say it is not connected')
    // no linked profile: the old rule
    expect(both({ ...base, browserInDesktopApp: true })).toContain(NO_BROWSER_RULE)
  })
  test('a phone turn: the phone app, or a web window on a phone; never a computer\'s window', () => {
    expect(phoneTurn('mobile', () => false)).toBe(true)
    expect(phoneTurn('web', () => true)).toBe(true)
    expect(phoneTurn('web', () => false)).toBe(false)
    expect(phoneTurn('desktop', () => true)).toBe(false)
    expect(phoneTurn('schedule', () => true)).toBe(false)
  })
})

describe('an Always pressed after a language change holds (F1)', () => {
  const card = (o: Partial<Extract<TurnRequest, { kind: 'browser_site' }>> = {}): TurnRequest => ({ kind: 'browser_site', requestId: 'r1', url: 'https://www.python.org/', host: 'python.org', chrome: true, profile: 'R3 Work', site: 'python.org', reason: 'May the AI use python.org in your browser profile \'R3 Work\'?', ...o } as TurnRequest)
  test('the same site card in another language is the same card; another site or profile is not', () => {
    expect(sameCard(card(), card({ requestId: 'r2', reason: "AI가 내 브라우저 프로필 'R3 Work'에서 python.org을(를) 써도 될까요?" }))).toBe(true)
    expect(sameCard(card(), card({ host: 'go.dev', url: 'https://go.dev/', site: 'go.dev' }))).toBe(false)
    expect(sameCard(card(), card({ profile: 'Home' }))).toBe(false)
    expect(sameCard(card(), card({ url: 'https://www.python.org/downloads/' }))).toBe(false)
  })
})

describe('history: the switch clears an MCP app\'s no; no profile named asks only where none allows it', () => {
  test('turning history on in Settings forgets an MCP app\'s earlier no or unanswered window there', async () => {
    wipe('alice')
    const a = await link('alice', { label: 'Work' })
    const rb = remoteBrowserOf(h.ctx) as unknown as { historyDenied: Map<string, number> }
    rb.historyDenied.set(`alice\0${a.body.linkId}`, Date.now() + 120_000)
    await h.api('alice').call(API.chromeUpdateLink, { params: { id: a.body.linkId }, body: { history: false } })
    expect(rb.historyDenied.has(`alice\0${a.body.linkId}`)).toBe(true)
    await h.api('alice').call(API.chromeUpdateLink, { params: { id: a.body.linkId }, body: { history: true } })
    expect(rb.historyDenied.has(`alice\0${a.body.linkId}`)).toBe(false)
  })

  test('two open profiles, one allows history: it is searched, the other gets no window', async () => {
    wipe('alice')
    const a = await link('alice', { label: 'Work' }), b = await link('alice', { label: 'Home' })
    const calls: { linkId: string; ask: boolean }[] = []
    const chrome = {
      online: () => true, historyReady: () => true,
      searchHistory: async (_u: string, linkId: string, q: { ask: boolean }): Promise<ChromeHistoryResult> => {
        calls.push({ linkId, ask: q.ask })
        return linkId === a.body.linkId ? { outcome: 'ok', items: [{ url: 'https://pricing.example/', title: 'Pricing', lastVisitTime: Date.now() - 1000, visitCount: 1 }] } as unknown as ChromeHistoryResult : { outcome: 'needed' } as ChromeHistoryResult
      },
    }
    const ps = [a, b].map((x, i) => ({ linkId: x.body.linkId, label: i ? 'Home' : 'Work', email: null, online: true, sites: [], onlyListed: false })) as ChromeProfile[]
    const r = await runHistorySearch({ db: h.ctx.db, chrome: chrome as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 1000, quiet: 500 } }, { query: 'pricing' })
    expect(r.isError).toBe(false)
    expect(calls.every((c) => !c.ask)).toBe(true)
    expect(r.text).toContain('Not searched')
    // one allows it, the other gives no answer quietly: no window there either, and no second search (review)
    calls.length = 0
    const slow = { ...chrome, searchHistory: async (_u: string, linkId: string, q: { ask: boolean }) => { calls.push({ linkId, ask: q.ask }); return linkId === a.body.linkId ? { outcome: 'ok', items: [] } as unknown as ChromeHistoryResult : null } }
    await runHistorySearch({ db: h.ctx.db, chrome: slow as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 1000, quiet: 500 } }, { query: 'pricing' })
    expect(calls).toEqual([{ linkId: a.body.linkId, ask: false }, { linkId: b.body.linkId, ask: false }])
    // none allows it: the window asks (one at a time)
    calls.length = 0
    const none = { ...chrome, searchHistory: async (_u: string, linkId: string, q: { ask: boolean }) => { calls.push({ linkId, ask: q.ask }); return { outcome: q.ask ? 'denied' : 'needed' } as ChromeHistoryResult } }
    await runHistorySearch({ db: h.ctx.db, chrome: none as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 1000, quiet: 500 } }, { query: 'pricing' })
    expect(calls.filter((c) => c.ask).length).toBe(2)
  })

  test('a profile that stays silent never holds the answer: once another answered, a moment more, then the answer goes (gap QA 2026-12-02)', async () => {
    wipe('alice')
    const a = await link('alice', { label: 'Work' }), b = await link('alice', { label: 'Home' })
    const ps = [b, a].map((x) => ({ linkId: x.body.linkId, label: x === a ? 'Work' : 'Home', email: null, online: true, sites: [], onlyListed: false })) as ChromeProfile[]
    const calls: { linkId: string; ask: boolean }[] = []
    // Home is asked first and never answers until its own wait runs out (or the search lets it go); Work answers at once
    const chrome = {
      online: () => true, historyReady: () => true,
      searchHistory: (_u: string, linkId: string, q: { ask: boolean }, o: { timeoutMs: number; signal?: AbortSignal }): Promise<ChromeHistoryResult | null> => {
        calls.push({ linkId, ask: q.ask })
        if (linkId === a.body.linkId) return Promise.resolve({ outcome: 'ok', items: [{ url: 'https://pricing.example/', title: 'Pricing', lastVisitTime: Date.now() - 1000, visitCount: 1 }] } as unknown as ChromeHistoryResult)
        return new Promise((resolve) => {
          const t = setTimeout(() => resolve(null), o.timeoutMs)
          o.signal?.addEventListener('abort', () => { clearTimeout(t); resolve(null) }, { once: true })
        })
      },
    }
    const t0 = Date.now()
    const r = await runHistorySearch({ db: h.ctx.db, chrome: chrome as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 20_000, quiet: 10_000 }, graceMs: 100 }, { query: 'pricing' })
    expect(Date.now() - t0).toBeLessThan(2_000)
    expect(r.isError).toBe(false)
    expect(r.hits.map((x) => x.url)).toEqual(['https://pricing.example/'])
    expect(r.text).toContain('The profile "Home" did not answer in time.')
    // no window asked anywhere, and nothing searched twice
    expect(calls.every((c) => !c.ask)).toBe(true)
    expect(calls).toHaveLength(2)
  })

  test('none allows it yet: the window asks first in the profile the person is at (the side panel\'s)', async () => {
    wipe('alice')
    const a = await link('alice', { label: 'Work' }), b = await link('alice', { label: 'Home' })
    const ps = [
      { linkId: a.body.linkId, label: 'Work', email: null, online: true, sites: [], onlyListed: false },
      { linkId: b.body.linkId, label: 'Home', email: null, online: true, sites: [], onlyListed: false, here: true },
    ] as ChromeProfile[]
    const asks: string[] = []
    const chrome = {
      online: () => true, historyReady: () => true,
      searchHistory: async (_u: string, linkId: string, q: { ask: boolean }) => {
        if (q.ask) asks.push(linkId)
        return { outcome: q.ask ? 'denied' : 'needed' } as ChromeHistoryResult
      },
    }
    await runHistorySearch({ db: h.ctx.db, chrome: chrome as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 1000, quiet: 500 } }, { query: 'pricing' })
    expect(asks).toEqual([b.body.linkId, a.body.linkId])
  })
})
