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
    // none allows it: ONE window asks, never one per profile (the owner, 2026-12-15)
    calls.length = 0
    const none = { ...chrome, searchHistory: async (_u: string, linkId: string, q: { ask: boolean }) => { calls.push({ linkId, ask: q.ask }); return { outcome: q.ask ? 'denied' : 'needed' } as ChromeHistoryResult } }
    await runHistorySearch({ db: h.ctx.db, chrome: none as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 1000, quiet: 500 } }, { query: 'pricing' })
    expect(calls.filter((c) => c.ask).length).toBe(1)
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

  test('none allows it yet: one window, in the profile the person is at (the side panel\'s)', async () => {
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
    expect(asks).toEqual([b.body.linkId])
  })
})

// The owner's screenshot (2026-12-15): one search opened a window in every profile. Trina's own AI now asks ONCE for all
// the person's profiles, always (docs/decisions/20261215-history-one-ask-all-profiles.md).
describe('history: one yes for all the person\'s profiles (Trina\'s own AI)', () => {
  type Q = { ask: boolean; all?: 'ask' | 'yes' }
  /** profiles by label: Chrome's own permission there or not; `answer`: the one window's answer */
  function browser(perm: Record<string, boolean>, answer: 'yes' | 'no') {
    const calls: { linkId: string; ask: boolean; all?: string }[] = []
    const byId = new Map<string, string>()
    const chrome = {
      online: () => true, historyReady: () => true,
      searchHistory: async (_u: string, linkId: string, q: Q): Promise<ChromeHistoryResult> => {
        calls.push({ linkId, ask: q.ask, ...(q.all ? { all: q.all } : {}) })
        const label = byId.get(linkId)!
        const page = { outcome: 'ok', items: [{ url: `https://${label.toLowerCase()}.example/`, title: label, lastVisitTime: Date.now() - 1000, visitCount: 1 }] }
        if (q.all === 'yes' && perm[label]) return page as unknown as ChromeHistoryResult
        if (!q.ask) return { outcome: 'needed', permission: perm[label] } as ChromeHistoryResult
        if (answer === 'no') return { outcome: 'denied' } as ChromeHistoryResult
        perm[label] = true
        return { ...page, ...(q.all === 'ask' ? { allowedAll: true } : {}) } as unknown as ChromeHistoryResult
      },
    }
    return { chrome, calls, byId }
  }
  async function three() {
    wipe('alice')
    h.ctx.db.query("DELETE FROM user_chrome_history_yes WHERE user_id = 'alice'").run()
    const ls = [await link('alice', { label: 'Work' }), await link('alice', { label: 'Home' }), await link('alice', { label: 'Side' })]
    const ps = ls.map((x, i) => ({ linkId: x.body.linkId, label: ['Work', 'Home', 'Side'][i], email: null, online: true, sites: [], onlyListed: false, ...(i === 1 ? { here: true } : {}) })) as ChromeProfile[]
    return ps
  }
  const run = (ps: ChromeProfile[], chrome: unknown, denied = new Set<string>()) => runHistorySearch({ db: h.ctx.db, chrome: chrome as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 1000, quiet: 500 }, everyProfile: true, denied }, { query: 'x' })
  const yes = () => !!h.ctx.db.query("SELECT 1 FROM user_chrome_history_yes WHERE user_id = 'alice'").get()

  test('one window, where Chrome already allows it; its yes is kept and the others are searched without a window', async () => {
    const ps = await three()
    const b = browser({ Work: true, Home: false, Side: true }, 'yes')
    for (const p of ps) b.byId.set(p.linkId, p.label)
    const r = await run(ps, b.chrome)
    // one window, in Work (Chrome's permission is there: the click is the only step), not in Home (here, but Chrome would ask)
    expect(b.calls.filter((c) => c.ask)).toEqual([{ linkId: ps[0]!.linkId, ask: true, all: 'ask' }])
    expect(yes()).toBe(true)
    // Side (permission, no yes before) is searched again quietly with the yes; Home (no Chrome permission) is named
    expect(r.hits.map((x) => x.title).sort()).toEqual(['Side', 'Work'])
    expect(r.text).toContain('Not searched: "Home"')
    expect(r.text).toContain('Chrome has not allowed history in that profile yet')
    expect(r.text).toContain('Do not call search_browser_history again for it in this answer unless the user asks')
    // the next search: no window anywhere
    b.calls.length = 0
    const again = await run(ps, b.chrome)
    expect(b.calls.every((c) => !c.ask && c.all === 'yes')).toBe(true)
    expect(again.hits).toHaveLength(2)
  })

  // the owner, 12-17: one question for sites and history (docs/decisions/20261217-chrome-ext-one-prompt.md)
  test('the one window also asks for every site where the extension can say so; its Always allow gives both', async () => {
    const ps = await three()
    const b = browser({ Work: true, Home: true, Side: true }, 'yes')
    for (const p of ps) b.byId.set(p.linkId, p.label)
    const sent: { linkId: string; sites?: boolean }[] = []
    const chrome = { ...b.chrome, historySites: (id: string) => id !== ps[2]!.linkId, searchHistory: async (u: string, id: string, q: Q & { sites?: true }) => { sent.push({ linkId: id, ...(q.sites ? { sites: true } : {}) }); return b.chrome.searchHistory(u, id, q) } }
    let given = 0
    const go = (offer: boolean) => runHistorySearch({ db: h.ctx.db, chrome: chrome as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 1000, quiet: 500 }, everyProfile: true, sites: { offer, give: () => { given++ } } }, { query: 'x' })
    await go(true)
    // `sites` only to an extension that shows those words (Side's is older), and only while the yes is not given
    expect(sent.filter((x) => x.sites).map((x) => x.linkId).every((id) => id !== ps[2]!.linkId)).toBe(true)
    expect(sent.some((x) => x.sites)).toBe(true)
    expect(given).toBe(1)
    expect(yes()).toBe(true)
    // the yes kept: no window, no `sites`, nothing given again
    sent.length = 0
    await go(true)
    expect(sent.some((x) => x.sites)).toBe(false)
    expect(given).toBe(1)
    // the team does not let people allow all sites: the window asks for history only
    h.ctx.db.query("DELETE FROM user_chrome_history_yes WHERE user_id = 'alice'").run()
    sent.length = 0
    await go(false)
    expect(sent.some((x) => x.sites)).toBe(false)
    expect(given).toBe(1)
    expect(yes()).toBe(true)
  })

  test('a no holds for every profile in that answer: one window, no second', async () => {
    const ps = await three()
    const b = browser({ Work: false, Home: false, Side: false }, 'no')
    for (const p of ps) b.byId.set(p.linkId, p.label)
    const denied = new Set<string>()
    const r = await run(ps, b.chrome, denied)
    // none holds Chrome's permission: the window opens where the person is (Home)
    expect(b.calls.filter((c) => c.ask).map((c) => c.linkId)).toEqual([ps[1]!.linkId])
    expect(r.text).toContain('The user did not allow history search.')
    expect(yes()).toBe(false)
    b.calls.length = 0
    await run(ps, b.chrome, denied)
    expect(b.calls.some((c) => c.ask)).toBe(false)
  })

  test('the yes kept but no profile holds Chrome\'s permission: one window, Chrome\'s only, where the person is', async () => {
    const ps = await three()
    h.ctx.db.query("INSERT INTO user_chrome_history_yes (user_id, created_at) VALUES ('alice', '2026-12-15')").run()
    const b = browser({ Work: false, Home: false, Side: false }, 'yes')
    for (const p of ps) b.byId.set(p.linkId, p.label)
    const r = await run(ps, b.chrome)
    expect(b.calls.filter((c) => c.ask)).toEqual([{ linkId: ps[1]!.linkId, ask: true, all: 'yes' }])
    expect(r.hits.map((x) => x.title)).toEqual(['Home'])
    expect(r.text).toContain('Not searched: "Work", "Side"')
  })

  test('turning history off for any profile in Settings forgets the yes', async () => {
    const ps = await three()
    h.ctx.db.query("INSERT INTO user_chrome_history_yes (user_id, created_at) VALUES ('alice', '2026-12-15')").run()
    await h.api('alice').call(API.chromeUpdateLink, { params: { id: ps[2]!.linkId }, body: { history: false } })
    expect(yes()).toBe(false)
  })

  test('the person\'s MCP apps (no everyProfile) never send `all`: each profile keeps its own yes', async () => {
    const ps = await three()
    h.ctx.db.query("INSERT INTO user_chrome_history_yes (user_id, created_at) VALUES ('alice', '2026-12-15')").run()
    const b = browser({ Work: false, Home: false, Side: false }, 'no')
    for (const p of ps) b.byId.set(p.linkId, p.label)
    await runHistorySearch({ db: h.ctx.db, chrome: b.chrome as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 1000, quiet: 500 } }, { query: 'x' })
    expect(b.calls.every((c) => c.all === undefined)).toBe(true)
    expect(b.calls.filter((c) => c.ask)).toHaveLength(1)
  })

  test('history turned off in Settings while the window was open: a later Allow does not keep the yes', async () => {
    const ps = await three()
    const b = browser({ Work: true, Home: true, Side: true }, 'yes')
    for (const p of ps) b.byId.set(p.linkId, p.label)
    const inner = b.chrome.searchHistory
    b.chrome.searchHistory = async (u: string, linkId: string, q: Q) => {
      // the person turns history off for Side while the window is open, then presses Allow
      if (q.ask) await h.api('alice').call(API.chromeUpdateLink, { params: { id: ps[2]!.linkId }, body: { history: false } })
      return inner(u, linkId, q)
    }
    const r = await run(ps, b.chrome)
    expect(yes()).toBe(false)
    expect(r.hits).toHaveLength(0)
    expect(r.text).toContain('turned history search off in Settings while the window was open')
  })

  test('the yes goes with the person\'s last linked profile', async () => {
    const ps = await three()
    h.ctx.db.query("INSERT INTO user_chrome_history_yes (user_id, created_at) VALUES ('alice', '2026-12-15')").run()
    await h.api('alice').call(API.chromeUnlink, { params: { id: ps[0]!.linkId } })
    await h.api('alice').call(API.chromeUnlink, { params: { id: ps[1]!.linkId } })
    expect(yes()).toBe(true)
    await h.api('alice').call(API.chromeUnlink, { params: { id: ps[2]!.linkId } })
    expect(yes()).toBe(false)
  })

  test('a Chrome profile the desktop app linked (app_profile) is a real profile: the yes stays while it is linked', async () => {
    // (the app's own browser next to the chat is never a chrome_links row: chat/turn.ts adds it as APP_PROFILE_ID)
    const ps = await three()
    const viaApp = await link('alice', { label: 'Mac Chrome', appProfile: chromeDefault })
    expect(h.ctx.db.query('SELECT app_profile FROM chrome_links WHERE id = ?').get(viaApp.body.linkId)).toEqual({ app_profile: chromeDefault })
    h.ctx.db.query("INSERT INTO user_chrome_history_yes (user_id, created_at) VALUES ('alice', '2026-12-15')").run()
    for (const p of ps) await h.api('alice').call(API.chromeUnlink, { params: { id: p.linkId } })
    expect(yes()).toBe(true)
    await h.api('alice').call(API.chromeUnlink, { params: { id: viaApp.body.linkId } })
    expect(yes()).toBe(false)
  })

  test('its window never opened (another app\'s window was open there): not "did not answer"', async () => {
    const ps = await three()
    const chrome = { online: () => true, historyReady: () => true, searchHistory: async (_u: string, _l: string, q: Q) => ({ outcome: 'needed', permission: true, ...(q.ask ? { waited: true } : {}) }) as ChromeHistoryResult }
    const r = await run([ps[0]!], chrome)
    expect(r.text).toContain('Another question was still open in the browser profile "Work"')
    expect(r.text).not.toContain('did not answer the window')
    expect(r.unanswered).toEqual([])
  })

  // QA after #1511 (3 profiles, none with Chrome's permission): the AI named each remaining profile in a new call and
  // each opened Chrome's short window. At most one window per answer, across all its calls.
  test('one window per answer: later calls in the same answer, even naming a profile, open none', async () => {
    const ps = await three()
    const perm: Record<string, boolean> = { Work: false, Home: false, Side: false }
    const byId = new Map(ps.map((p) => [p.linkId, p.label]))
    const asks: string[] = []
    const chrome = {
      online: () => true, historyReady: () => true,
      searchHistory: async (_u: string, linkId: string, q: Q, o: { asking?: () => void }): Promise<ChromeHistoryResult> => {
        const label = byId.get(linkId)!
        const page = { outcome: 'ok', items: [{ url: `https://${label.toLowerCase()}.example/`, title: label, lastVisitTime: Date.now() - 1000, visitCount: 1 }] }
        if (q.all === 'yes' && perm[label]) return page as unknown as ChromeHistoryResult
        if (!q.ask) return { outcome: 'needed', permission: perm[label] } as ChromeHistoryResult
        // a window opens there (the extension says history.asking), the person allows it, Chrome allows it there
        asks.push(label)
        o.asking?.()
        perm[label] = true
        return { ...page, ...(q.all === 'ask' ? { allowedAll: true } : {}) } as unknown as ChromeHistoryResult
      },
    }
    const window = { shown: false }
    const call = (args: Record<string, unknown>) => runHistorySearch({ db: h.ctx.db, chrome: chrome as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 1000, quiet: 500 }, everyProfile: true, denied: new Set(), window }, args)
    const first = await call({ query: 'x' })
    expect(asks).toEqual(['Home'])
    expect(window.shown).toBe(true)
    expect(first.text).toContain('Not searched: "Work", "Side": Chrome has not allowed history in those profiles yet')
    expect(first.text).toContain('Do not call search_browser_history again for them in this answer unless the user asks')
    // the AI names each remaining profile: no window, the same why
    for (const profile of ['Work', 'Side']) {
      const r = await call({ query: 'x', profile })
      expect(r.text).toContain(`Not searched: "${profile}": Chrome has not allowed history in that profile yet, and only one question is shown per answer`)
    }
    expect(asks).toEqual(['Home'])
    // the next answer (a new turn) may ask once again
    const next = await runHistorySearch({ db: h.ctx.db, chrome: chrome as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 1000, quiet: 500 }, everyProfile: true, denied: new Set(), window: { shown: false } }, { query: 'x', profile: 'Work' })
    expect(asks).toEqual(['Home', 'Work'])
    expect(next.hits.map((x) => x.title)).toEqual(['Work'])
  })

  test('two calls of one answer at the same time: one window (the cap is taken when a profile is picked); a call that needed none gives it back', async () => {
    const ps = await three()
    const byId = new Map(ps.map((p) => [p.linkId, p.label]))
    const asks: string[] = []
    let ready = false
    const chrome = {
      online: () => true, historyReady: () => true,
      searchHistory: async (_u: string, linkId: string, q: Q, o: { asking?: () => void }): Promise<ChromeHistoryResult> => {
        const label = byId.get(linkId)!
        if (!q.ask) return { outcome: 'needed', permission: false } as ChromeHistoryResult
        // the profile turned out ready: searched, no window
        if (ready) return { outcome: 'ok', items: [] } as unknown as ChromeHistoryResult
        asks.push(label)
        o.asking?.()
        await Bun.sleep(50)
        return { outcome: 'denied' } as ChromeHistoryResult
      },
    }
    const window = { shown: false }
    const call = (profile?: string) => runHistorySearch({ db: h.ctx.db, chrome: chrome as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 1000, quiet: 500 }, everyProfile: true, denied: new Set(), window }, profile ? { query: 'x', profile } : { query: 'x' })
    await Promise.all([call('Work'), call('Side'), call()])
    expect(asks).toHaveLength(1)
    // a call that asked but needed no window gives the answer's window back
    ready = true
    const free = { shown: false }
    await runHistorySearch({ db: h.ctx.db, chrome: chrome as never, userId: 'alice', profiles: ps, tz: 'Asia/Seoul', now: Date.now(), teamHosts: [], ask: true, timeoutMs: { ask: 1000, quiet: 500 }, everyProfile: true, denied: new Set(), window: free }, { query: 'x', profile: 'Work' })
    expect(free.shown).toBe(false)
  })
})
