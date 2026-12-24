// A closed linked profile opens by itself when the AI needs it (docs/decisions/20261207-browser-profile-opens-itself.md):
// the server asks the desktop window of the computer that holds the profile (its app key's computer id) to open it,
// waits for its extension to connect, and the call goes on; no question to the person. Only that computer's app is
// asked; an app that cannot says so and the AI hears it; a profile that never connects is not opened again and again.
// A fake desktop page stands in for web/src/lib/chromeAppLink.ts and a fake extension for the real one.
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { API, ChromeComputerAsk, type ChromeComputerOutcome } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { remoteOAuthOf, type RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { remoteToolsOf } from '../../server/src/connectors/remote-mcp/tools'
import { COMPUTER_LIMITS, parseAppProfile, versionAtLeast, WAKE_PAGE_VERSION } from '../../server/src/chrome/computer'
import { notConnectedFix, pickProfile, wakeNote, type ChromeProfile } from '../../server/src/chrome/profiles'
import { CHROME_ASKED_RULE, profilesOfflineRule, profilesRule } from '../../server/src/chat/prompt'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'
import { runHistorySearch } from '../../server/src/chrome/history'

setDefaultTimeout(40_000)
const ORIGIN = 'https://team.example'
const MAC_APP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) TrinaAX/0.43.0 Chrome/138.0.7204.100 Electron/37.2.0 Safari/537.36'
const MAC_WEB = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MAC_ID = 'a'.repeat(32)
const OTHER_ID = 'b'.repeat(32)
const cm = () => 'cm-' + crypto.randomUUID()

let h: Harness
let oauth: RemoteOAuth
const saved = { ...COMPUTER_LIMITS }
beforeAll(async () => {
  h = await startHarness({ name: 'chrome-profile-open' })
  oauth = remoteOAuthOf(h.ctx, { origin: ORIGIN })
  Object.assign(COMPUTER_LIMITS, { openMs: 1500, wakeMs: 3000, pollMs: 50 })
})
afterAll(async () => { Object.assign(COMPUTER_LIMITS, saved); await h.close() })

const kit = mcpBrowserKit(() => h, () => oauth)
const call = (token: string, name: string, args: unknown = {}) => remoteToolsOf(h.ctx).browser(token, name, args, undefined, 'sess-open')
const textOf = (r: { content: { type: string; text?: string }[] }) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
let mark = 0
beforeEach(() => {
  for (const t of ['chrome_links', 'remote_mcp_limits', 'remote_mcp_browser_pauses']) h.ctx.db.query(`DELETE FROM ${t}`).run()
  ;(h.rt().computers as unknown as { hits: Map<string, number[]> }).hits.clear()
  mark = (h.ctx.db.query('SELECT MAX(rowid) AS n FROM audit_log').get() as { n: number | null }).n ?? 0
})
const opens = () => (h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'chrome.profile_open' AND rowid > ? ORDER BY rowid").all(mark) as { detail: string }[]).map((r) => JSON.parse(r.detail) as { outcome: string; browser: string })

/** the person's desktop app on computer `computer`: answers `open` with `outcome` and, when it opens, `then` runs (the
 * profile's extension connecting) */
async function desktop(win: string, computer: string, outcome: ChromeComputerOutcome, then: () => Promise<unknown> = async () => {}, ua = MAC_APP) {
  const sock = await h.ws('alice', { windowId: win, client: 'desktop', pane: 3, userAgent: ua, query: { dc: computer, dn: 'MacBook Pro' } })
  await sock.next('hello')
  const asks: Extract<ChromeComputerAsk, { op: 'open' }>[] = []
  const done = new Set<string>()
  const timer = setInterval(() => {
    for (const f of sock.frames) {
      if (f.type !== 'chrome.computer' || done.has(f.data.ask.id)) continue
      done.add(f.data.ask.id)
      const ask = ChromeComputerAsk.parse(f.data.ask)
      if (ask.op !== 'open') continue
      asks.push(ask)
      void (async () => { if (outcome === 'opened') await then(); sock.send({ type: 'chrome.computer.answer', answer: { id: ask.id, outcome } }) })()
    }
  }, 10)
  return { sock, asks, stop: () => { clearInterval(timer); sock.close() } }
}

describe('picking a profile names the closed one to open', () => {
  const ps: ChromeProfile[] = [
    { linkId: 'l1', label: 'Work', email: null, online: false, sites: ['mail.example'], onlyListed: false, opens: true, here: true },
    { linkId: 'l2', label: 'Home', email: null, online: false, sites: [], onlyListed: false, here: true },
  ]
  const ready = (p: ChromeProfile) => p.online
  test('named, pinned by its site, or the only one that opens by itself', () => {
    expect(pickProfile(ps, null, ready, 'navigate', { url: 'https://x.example', profile: 'Home' })).toMatchObject({ why: 'offline', wake: 'l2' })
    expect(pickProfile(ps, null, ready, 'navigate', { url: 'https://mail.example/inbox' })).toMatchObject({ why: 'pinned offline', wake: 'l1' })
    expect(pickProfile(ps, null, ready, 'navigate', { url: 'https://x.example' })).toMatchObject({ why: 'none open', wake: 'l1' })
    // the profile this run used last comes first
    expect(pickProfile(ps.map((p) => ({ ...p, opens: true })), 'l2', ready, 'navigate', { url: 'https://x.example' })).toMatchObject({ wake: 'l2' })
    // several that open by themselves and none used yet: none is guessed (the AI asks)
    const both = pickProfile(ps.map((p) => ({ ...p, opens: true })), null, ready, 'navigate', { url: 'https://x.example' })
    expect('wake' in both).toBe(false)
    // ...and they are connected, never "none is open" (docs/decisions/20261207-browser-two-states.md)
    expect((both as { refused: string }).refused).toContain('connected browser profiles ("Work", "Home") are not in use yet')
  })
  test('the prompt has two states (docs/decisions/20261207-browser-two-states.md): a profile that opens by itself is connected; one that cannot says why, never "open"/"closed"', () => {
    const r = profilesRule({ browserProfiles: [{ name: 'Live', id: 'l0', online: true }, { name: 'Work', id: 'l1', online: false, opens: true }, { name: 'Home', id: 'l2', online: false, notConnected: 'no_app' }, { name: 'Old', id: 'l3', online: false, notConnected: 'old_app' }, { name: 'Icon', id: 'l4', online: false, notConnected: 'unknown' }] })
    expect(r).toContain('"Live" (id l0); connected')
    expect(r).toContain('"Work" (id l1); connected (a call opens its browser window by itself when needed)')
    expect(r).toContain(`"Home" (id l2); not connected now: ${notConnectedFix('no_app')}`)
    expect(r).toContain(`"Old" (id l3); not connected now: ${notConnectedFix('old_app')}`)
    expect(r).toContain(`"Icon" (id l4); not connected now: ${notConnectedFix('unknown')}`)
    expect(r).toContain('never tell the user a connected profile is closed, off or must be opened')
    expect(r).not.toContain('not open now')
    expect(notConnectedFix('no_app')).toContain('open the Trina AX app on that computer')
    expect(notConnectedFix('old_app')).toContain('update the Trina AX app on that computer')
    expect(notConnectedFix('unknown')).toContain('open that browser profile once')
    // the rule for an explicit ask for the browser, and the one for a turn with no profile connected
    expect(CHROME_ASKED_RULE).toContain('If the profile they need is not connected')
    expect(CHROME_ASKED_RULE).not.toContain('not open now')
    expect(profilesOfflineRule({ browserProfiles: [{ name: 'Home', id: 'l2', online: false, notConnected: 'no_app' }] })).toContain('none of them is connected now')
  })
  test('a profile that cannot open by itself is refused with its reason and never woken; one with no known reason is woken', () => {
    const ps: ChromeProfile[] = [{ linkId: 'l1', label: 'Work', email: null, online: false, sites: ['mail.example'], onlyListed: false, notConnected: 'old_app', here: true }]
    const named = pickProfile(ps, null, (p) => p.online, 'navigate', { url: 'https://x.example', profile: 'Work' })
    expect(named).toMatchObject({ why: 'offline' })
    expect('wake' in named).toBe(false)
    expect((named as { refused: string }).refused).toContain(`is not connected now: ${notConnectedFix('old_app')}`)
    const pinned = pickProfile(ps, null, (p) => p.online, 'navigate', { url: 'https://mail.example/' })
    expect('wake' in pinned).toBe(false)
    expect((pinned as { refused: string }).refused).toContain(notConnectedFix('old_app'))
    const none = pickProfile([{ ...ps[0]!, sites: [] }], null, (p) => p.online, 'navigate', { url: 'https://x.example' })
    expect((none as { refused: string }).refused).toContain(`None of the user's browser profiles is connected now. "Work": ${notConnectedFix('old_app')}`)
    // its app closed after the list was made: the refusal gets the reason from the wake's outcome
    expect(wakeNote('no_app')).toContain(notConnectedFix('no_app'))
  })
  test('app keys and versions', () => {
    expect(parseAppProfile(`${MAC_ID}:chrome/Profile 1`)).toEqual({ computer: MAC_ID, browser: 'chrome', dir: 'Profile 1' })
    expect(parseAppProfile(`${MAC_ID}:chrome/../x`)).toBeNull()
    expect(parseAppProfile('nope')).toBeNull()
    expect(versionAtLeast('0.12.7', WAKE_PAGE_VERSION)).toBe(false)
    expect(versionAtLeast(WAKE_PAGE_VERSION, WAKE_PAGE_VERSION)).toBe(true)
    expect(versionAtLeast('1.0.0', '0.13.0')).toBe(true)
    expect(versionAtLeast(null, '0.13.0')).toBe(false)
  })
})

describe("a person's MCP app", () => {
  test('a closed profile on the computer whose app is open: opened, its extension connects, the call goes on; audited', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Profile 1`, l.linkId)
    let stopServe = () => {}
    let e: Awaited<ReturnType<typeof kit.ext>> | null = null
    const app = await desktop('win-open-01', MAC_ID, 'opened', async () => { e = await kit.ext(l.token); stopServe = kit.serve(e) })
    try {
      const c = kit.connect('alice', true, 'Claude Code')
      const r = await call(c.token, 'navigate', { url: 'https://example.org/', profile: 'Work' })
      expect(r.isError).toBeFalsy()
      expect(app.asks).toEqual([expect.objectContaining({ op: 'open', browser: 'chrome', dir: 'Profile 1', page: false })])
      expect(e!.calls().length).toBe(1)
      expect(opens()).toEqual([expect.objectContaining({ outcome: 'online', browser: 'chrome' })])
      // open now: nothing is asked again
      await call(c.token, 'navigate', { url: 'https://example.org/2', profile: 'Work' })
      expect(app.asks.length).toBe(1)
    } finally { stopServe(); (e as { ws: WebSocket } | null)?.ws.close(); app.stop() }
  })

  test('only the app of the computer that holds the profile is asked; another computer\'s app is not', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Default`, l.linkId)
    const other = await desktop('win-open-02', OTHER_ID, 'opened')
    try {
      const c = kit.connect('alice', true, 'Claude Code')
      const r = await call(c.token, 'navigate', { url: 'https://example.org/', profile: 'Work' })
      expect(r.isError).toBe(true)
      expect(textOf(r)).toContain('is not connected now')
      expect(other.asks.length).toBe(0)
    } finally { other.stop() }
  })

  test('an app that cannot open it: the AI hears so; a profile that never connects is not opened again and again', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:edge/Default`, l.linkId)
    const failing = await desktop('win-open-03', MAC_ID, 'failed')
    const c = kit.connect('alice', true, 'Claude Code')
    try {
      const r = await call(c.token, 'navigate', { url: 'https://example.org/', profile: 'Work' })
      expect(textOf(r)).toContain('desktop app could not open it')
    } finally { failing.stop() }
    // an app too old for `open` (its page answers unsupported): the AI hears that
    const old = await desktop('win-open-03b', MAC_ID, 'unsupported')
    try {
      expect(textOf(await call(c.token, 'navigate', { url: 'https://example.org/', profile: 'Work' }))).toContain('too old to open it by itself')
    } finally { old.stop() }
    // opened, but its extension never connects: the AI hears how to connect it again, and the next call is told so at
    // once, with no second window (docs/decisions/20261224-browser-opened-not-connected.md)
    const silent = await desktop('win-open-04', MAC_ID, 'opened')
    try {
      expect(textOf(await call(c.token, 'navigate', { url: 'https://example.org/', profile: 'Work' }))).toContain(wakeNote('timeout').trim())
      const third = await call(c.token, 'navigate', { url: 'https://example.org/', profile: 'Work' })
      expect(textOf(third)).toContain(notConnectedFix('no_connect'))
      expect(silent.asks.length).toBe(1)
      expect(opens().map((o) => o.outcome)).toEqual(['failed', 'unsupported', 'timeout'])
    } finally { silent.stop() }
  })
})

describe('review of #1196', () => {
  test('two calls share one opening; one call\'s Stop ends only its own wait, at once, also while the app is still opening it', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Default`, l.linkId)
    let e: Awaited<ReturnType<typeof kit.ext>> | null = null
    // the app takes a while to open it, then the extension connects
    const app = await desktop('win-open-06', MAC_ID, 'opened', async () => { await Bun.sleep(400); e = await kit.ext(l.token) })
    try {
      const online = () => h.rt().chrome.online(l.linkId)
      const stop = new AbortController()
      const t0 = Date.now()
      const first = h.rt().computers.wake('alice', l.linkId, online, { signal: stop.signal })
      const second = h.rt().computers.wake('alice', l.linkId, online, { signal: new AbortController().signal })
      setTimeout(() => stop.abort(), 50)
      expect(await first).toBe('stopped')
      expect(Date.now() - t0).toBeLessThan(300)
      expect(await second).toBe('online')
      expect(app.asks.length).toBe(1)
    } finally { (e as { ws: WebSocket } | null)?.ws.close(); app.stop() }
  })

  test('a desktop app older than the one that can open profiles is never listed as opening one', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Default`, l.linkId)
    const old = await desktop('win-open-07', MAC_ID, 'unsupported', async () => {}, MAC_APP.replace('TrinaAX/0.43.0', 'TrinaAX/0.42.0'))
    try {
      expect(h.rt().computers.opens('alice', `${MAC_ID}:chrome/Default`)).toBe(false)
    } finally { old.stop() }
    const now = await desktop('win-open-08', MAC_ID, 'opened')
    try {
      expect(h.rt().computers.opens('alice', `${MAC_ID}:chrome/Default`)).toBe(true)
      expect(h.rt().computers.opens('alice', `${OTHER_ID}:chrome/Default`)).toBe(false)
    } finally { now.stop() }
  })
})

describe('two states: Settings and the AI read one rule (docs/decisions/20261207-browser-two-states.md)', () => {
  test('GET /api/chrome/links and list_browser_profiles: connected when online or opened by the computer\'s app; else not connected with why (app not open, too old, computer unknown)', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Default`, l.linkId)
    const icon = await kit.link('alice', 'Icon')
    const c = kit.connect('alice', true, 'Claude Code')
    const links = async () => (await h.api('alice').call(API.chromeLinks, {})).links
    const of = async (id: string) => (await links()).find((x) => x.id === id)!
    const listed = async () => JSON.parse(textOf(await call(c.token, 'list_browser_profiles')).split('\n')[0]!) as { name: string; state: string; whatToDo?: string; open?: unknown }[]
    // no desktop app of that computer open
    expect(await of(l.linkId)).toMatchObject({ online: false, available: false, notConnected: 'no_app' })
    expect(await of(icon.linkId)).toMatchObject({ online: false, available: false, notConnected: 'unknown' })
    let list = await listed()
    expect(list.find((p) => p.name === 'Work')).toMatchObject({ state: 'not connected', whatToDo: notConnectedFix('no_app') })
    expect(list.find((p) => p.name === 'Icon')).toMatchObject({ state: 'not connected', whatToDo: notConnectedFix('unknown') })
    expect(list.every((p) => !('open' in p))).toBe(true)
    // an app older than 0.43.0 on that computer
    const old = await desktop('win-two-01', MAC_ID, 'unsupported', async () => {}, MAC_APP.replace('TrinaAX/0.43.0', 'TrinaAX/0.42.0'))
    try {
      expect(await of(l.linkId)).toMatchObject({ available: false, notConnected: 'old_app' })
    } finally { old.stop() }
    // an app that opens it: Connected, though its window is closed
    const app = await desktop('win-two-02', MAC_ID, 'opened')
    try {
      const w = await of(l.linkId)
      expect(w).toMatchObject({ online: false, available: true })
      expect(w.notConnected).toBeUndefined()
      list = await listed()
      expect(list.find((p) => p.name === 'Work')).toMatchObject({ state: 'connected' })
      expect(list.find((p) => p.name === 'Work')!.whatToDo).toBeUndefined()
      // another computer's app does not make the icon-made link connected
      expect(await of(icon.linkId)).toMatchObject({ available: false, notConnected: 'unknown' })
    } finally { app.stop() }
    // online: connected whatever the app
    const e = await kit.ext(icon.token)
    try {
      for (let i = 0; i < 50 && !(await of(icon.linkId)).online; i++) await Bun.sleep(50)
      expect(await of(icon.linkId)).toMatchObject({ online: true, available: true })
    } finally { e.ws.close() }
  })
})

describe("the in-app AI (chat)", () => {
  test('a message from the web on the same Mac: the closed profile is offered, opens by itself and the step runs there', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Profile 1`, l.linkId)
    let stopServe = () => {}
    let e: Awaited<ReturnType<typeof kit.ext>> | null = null
    const app = await desktop('win-open-05', MAC_ID, 'opened', async () => { e = await kit.ext(l.token); stopServe = kit.serve(e) })
    const web = await h.ws('alice', { windowId: 'win-open-web', userAgent: MAC_WEB })
    await web.next('hello')
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const content = '@fake ' + JSON.stringify({ tool: 'navigate', args: { url: 'https://example.org/' }, sayResult: true })
      const r = await h.api('alice', { window: 'win-open-web', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
      await web.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
      expect(app.asks).toEqual([expect.objectContaining({ op: 'open', browser: 'chrome', dir: 'Profile 1' })])
      expect(e!.calls().filter((x) => x.turnId === r.turnId).length).toBe(1)
    } finally { stopServe(); (e as { ws: WebSocket } | null)?.ws.close(); app.stop(); web.close() }
  })
})

describe('a profile that just dropped and its desktop app opens: woken at once, not left waiting (PR #1533 review)', () => {
  const closed = async (id: string) => { const end = Date.now() + 5000; while (h.rt().chrome.online(id)) { if (Date.now() > end) throw new Error('still online'); await Bun.sleep(20) } }
  test('MCP: the call wakes it at once instead of waiting for the reconnect', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Profile 1`, l.linkId)
    const first = await kit.ext(l.token)
    first.ws.close()
    await closed(l.linkId)
    expect(h.rt().chrome.reconnecting(l.linkId)).toBe(true)
    let stopServe = () => {}
    let e: Awaited<ReturnType<typeof kit.ext>> | null = null
    const app = await desktop('win-quick-01', MAC_ID, 'opened', async () => { e = await kit.ext(l.token); stopServe = kit.serve(e) })
    try {
      const c = kit.connect('alice', true, 'Claude Code')
      const t0 = Date.now()
      const r = await call(c.token, 'navigate', { url: 'https://example.org/', profile: 'Work' })
      expect(r.isError).toBeFalsy()
      expect(Date.now() - t0).toBeLessThan(3000)
      expect(app.asks.length).toBe(1)
      expect(e!.calls().length).toBe(1)
    } finally { stopServe(); (e as { ws: WebSocket } | null)?.ws.close(); app.stop() }
  })

  test('Trina\'s own AI: a call without a profile name wakes it at once', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Profile 1`, l.linkId)
    const first = await kit.ext(l.token)
    first.ws.close()
    await closed(l.linkId)
    let stopServe = () => {}
    let e: Awaited<ReturnType<typeof kit.ext>> | null = null
    const app = await desktop('win-quick-02', MAC_ID, 'opened', async () => { e = await kit.ext(l.token); stopServe = kit.serve(e) })
    const web = await h.ws('alice', { windowId: 'win-quick-web', userAgent: MAC_WEB })
    await web.next('hello')
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const content = '@fake ' + JSON.stringify({ tool: 'navigate', args: { url: 'https://example.org/' }, sayResult: true })
      const t0 = Date.now()
      const r = await h.api('alice', { window: 'win-quick-web', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
      await web.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
      expect(Date.now() - t0).toBeLessThan(5000)
      expect(app.asks.length).toBe(1)
      expect(e!.calls().filter((x) => x.turnId === r.turnId).length).toBe(1)
    } finally { stopServe(); (e as { ws: WebSocket } | null)?.ws.close(); app.stop(); web.close() }
  })
})

describe('a reconnecting profile its desktop app cannot open (PR #1533 review)', () => {
  test('Trina\'s own AI: the app answers it could not open it; the answer says so within seconds, and the profile is no longer reconnecting', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Profile 1`, l.linkId)
    const first = await kit.ext(l.token)
    first.ws.close()
    for (let end = Date.now() + 5000; h.rt().chrome.online(l.linkId) && Date.now() < end;) await Bun.sleep(20)
    expect(h.rt().chrome.reconnecting(l.linkId)).toBe(true)
    const app = await desktop('win-fail-01', MAC_ID, 'failed')
    const web = await h.ws('alice', { windowId: 'win-fail-web', userAgent: MAC_WEB })
    await web.next('hello')
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const content = '@fake ' + JSON.stringify({ tool: 'navigate', args: { url: 'https://example.org/' }, sayResult: true })
      const t0 = Date.now()
      const r = await h.api('alice', { window: 'win-fail-web', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
      await web.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
      expect(Date.now() - t0).toBeLessThan(8000)
      expect(app.asks.length).toBe(1)
      const row = h.ctx.db.query('SELECT content, steps FROM messages WHERE id = ?').get(r.assistantMessage.id) as { content: string; steps: string }
      expect(row.content + row.steps).toContain(wakeNote('failed').trim())
      expect(h.rt().chrome.reconnecting(l.linkId)).toBe(false)
    } finally { app.stop(); web.close() }
  })
})

describe('browser follow-ups (docs/AGENTS/plan/*-browser-followups.md)', () => {
  const OLD_APP = MAC_APP.replace('TrinaAX/0.43.0', 'TrinaAX/0.42.0')
  /** the profile's extension answers every history search with one page `title` */
  const answerHistory = (e: Awaited<ReturnType<typeof kit.ext>>, title: string) => setInterval(() => {
    for (const f of e.frames) if (f.type === 'history.search' && !(f as { answered?: boolean }).answered) {
      (f as { answered?: boolean }).answered = true
      e.send({ type: 'history.result', id: f.id, outcome: 'ok', items: [{ title, url: `https://${title.toLowerCase()}.example.com/`, lastVisitTime: Date.now() - 60_000, visitCount: 1 }] })
    }
  }, 20)

  test('two windows of the computer, an older app listed first: the window that can open it is asked, not the first', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Default`, l.linkId)
    let stopServe = () => {}
    let e: Awaited<ReturnType<typeof kit.ext>> | null = null
    const old = await desktop('win-pick-01', MAC_ID, 'unsupported', async () => {}, OLD_APP)
    const now = await desktop('win-pick-02', MAC_ID, 'opened', async () => { e = await kit.ext(l.token); stopServe = kit.serve(e) })
    try {
      expect(h.rt().computers.windowsOfComputer('alice', MAC_ID)).toEqual(['win-pick-01', 'win-pick-02'])
      expect(h.rt().computers.reach('alice', `${MAC_ID}:chrome/Default`)).toBe('opens')
      const c = kit.connect('alice', true, 'Claude Code')
      const r = await call(c.token, 'navigate', { url: 'https://example.org/', profile: 'Work' })
      expect(r.isError).toBeFalsy()
      expect(old.asks.length).toBe(0)
      expect(now.asks.length).toBe(1)
      expect(opens()).toEqual([expect.objectContaining({ outcome: 'online' })])
    } finally { stopServe(); (e as { ws: WebSocket } | null)?.ws.close(); old.stop(); now.stop() }
  })

  test('history search: a connected profile that is closed opens by itself and is searched (named, or the only one)', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Profile 1`, l.linkId)
    const c = kit.connect('alice', true, 'Claude Code')
    for (const args of [{ query: '', profile: 'Work' }, { query: '' }]) {
      let e: Awaited<ReturnType<typeof kit.ext>> | null = null
      let t: ReturnType<typeof setInterval> | undefined
      const app = await desktop(`win-hist-${args.profile ? 'named' : 'only'}`, MAC_ID, 'opened', async () => { e = await kit.ext(l.token, ['history']); t = answerHistory(e, 'Alpha') })
      try {
        const said = textOf(await call(c.token, 'search_browser_history', args))
        expect(said).toContain('https://alpha.example.com/')
        expect(said).not.toContain('not open now')
        expect(app.asks).toEqual([expect.objectContaining({ op: 'open', browser: 'chrome', dir: 'Profile 1' })])
      } finally {
        clearInterval(t); (e as { ws: WebSocket } | null)?.ws.close(); app.stop()
        for (let i = 0; i < 50 && h.rt().chrome.online(l.linkId); i++) await Bun.sleep(20)
      }
    }
    expect(opens().map((o) => o.outcome)).toEqual(['online', 'online'])
  })

  test('history search: a profile that cannot open gets its not-connected reason; an app that cannot open it is not asked', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Default`, l.linkId)
    const c = kit.connect('alice', true, 'Claude Code')
    // no desktop app of that computer open: named, and not named
    let said = textOf(await call(c.token, 'search_browser_history', { query: 'x', profile: 'Work' }))
    expect(said).toContain(`The profile "Work" is not connected now: ${notConnectedFix('no_app')}`)
    expect(said).not.toContain('not open now')
    said = textOf(await call(c.token, 'search_browser_history', { query: 'x' }))
    expect(said).toContain(`None of the user's browser profiles is connected now. "Work": ${notConnectedFix('no_app')}`)
    // only an older app: too old, and it is not asked
    const old = await desktop('win-hist-old', MAC_ID, 'unsupported', async () => {}, OLD_APP)
    try {
      said = textOf(await call(c.token, 'search_browser_history', { query: 'x', profile: 'Work' }))
      expect(said).toContain(notConnectedFix('old_app'))
      expect(old.asks.length).toBe(0)
    } finally { old.stop() }
    // the app tried and could not: the same words as a browser call
    const failing = await desktop('win-hist-fail', MAC_ID, 'failed')
    try {
      said = textOf(await call(c.token, 'search_browser_history', { query: 'x', profile: 'Work' }))
      expect(said).toContain(`The profile "Work" is not connected now.${wakeNote('failed')}`)
      expect(failing.asks.length).toBe(1)
    } finally { failing.stop() }
    expect(opens().map((o) => o.outcome)).toEqual(['failed'])
  })

  test('history search, no profile named: one with history search off is never opened or offered', async () => {
    const work = await kit.link('alice', 'Work'), home = await kit.link('alice', 'Home')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Default`, work.linkId)
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ?, history_off = 1 WHERE id = ?').run(`${MAC_ID}:chrome/Profile 2`, home.linkId)
    const c = kit.connect('alice', true, 'Claude Code')
    let e: Awaited<ReturnType<typeof kit.ext>> | null = null
    let t: ReturnType<typeof setInterval> | undefined
    // two connected, one with history off: the other is the only one, opened and searched (not "pass profile")
    const app = await desktop('win-hist-off', MAC_ID, 'opened', async () => { e = await kit.ext(work.token, ['history']); t = answerHistory(e, 'Alpha') })
    try {
      const said = textOf(await call(c.token, 'search_browser_history', { query: '' }))
      expect(said).toContain('https://alpha.example.com/')
      expect(said).not.toContain('pass `profile`')
      expect(app.asks.map((a) => a.dir)).toEqual(['Default'])
    } finally {
      clearInterval(t); (e as { ws: WebSocket } | null)?.ws.close()
      for (let i = 0; i < 50 && h.rt().chrome.online(work.linkId); i++) await Bun.sleep(20)
    }
    // only the one with history off opens by itself: it says off, it is not opened, and it is not listed to choose
    h.ctx.db.query('DELETE FROM chrome_links WHERE id = ?').run(work.linkId)
    try {
      const said = textOf(await call(c.token, 'search_browser_history', { query: '' }))
      expect(said).toContain('turned history search off for the profile "Home"')
      expect(said).not.toContain('pass `profile`')
      expect(app.asks.length).toBe(1)
    } finally { app.stop() }
  })

  test('history search: a profile where the person just said no is not opened', async () => {
    const l = await kit.link('alice', 'Work')
    const woken: string[] = []
    const profiles: ChromeProfile[] = [{ linkId: l.linkId, label: 'Work', email: null, online: false, sites: [], onlyListed: false, opens: true }]
    const r = await runHistorySearch({
      db: h.ctx.db, chrome: h.rt().chrome, userId: 'alice', profiles, tz: 'UTC', now: Date.now(), teamHosts: [], ask: true,
      timeoutMs: { ask: 5000, quiet: 5000 }, denied: new Set([l.linkId]),
      wake: async (id) => { woken.push(id); return 'online' },
    }, { query: 'x', profile: 'Work' })
    expect(woken).toEqual([])
    expect(r.isError).toBe(true)
    expect(r.text).toContain('History search is not allowed in the profile "Work"')
  })

  test('history search: Stop while the app is opening the profile ends the search at once', async () => {
    const l = await kit.link('alice', 'Work')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(`${MAC_ID}:chrome/Default`, l.linkId)
    // the app opens it, but its extension never connects: the wait would run COMPUTER_LIMITS.wakeMs
    const app = await desktop('win-hist-stop', MAC_ID, 'opened')
    const stop = new AbortController()
    try {
      const profiles: ChromeProfile[] = [{ linkId: l.linkId, label: 'Work', email: null, online: false, sites: [], onlyListed: false, opens: true }]
      const t0 = Date.now()
      setTimeout(() => stop.abort(), 100)
      const r = await runHistorySearch({
        db: h.ctx.db, chrome: h.rt().chrome, userId: 'alice', profiles, tz: 'UTC', now: Date.now(), teamHosts: [], ask: true,
        timeoutMs: { ask: 5000, quiet: 5000 }, signal: stop.signal,
        wake: (id) => h.rt().computers.wake('alice', id, () => h.rt().chrome.online(id), { signal: stop.signal, waitMs: 1500 }),
      }, { query: 'x', profile: 'Work' })
      expect(r).toMatchObject({ isError: true, text: 'Cancelled.' })
      expect(Date.now() - t0).toBeLessThan(1000)
      // the opening itself goes on to its own end (another call may share it); it is over before the next test
      for (let i = 0; i < 100 && (h.rt().computers as unknown as { waking: Map<string, unknown> }).waking.size; i++) await Bun.sleep(50)
      // its wait (1500 ms) is shorter than COMPUTER_LIMITS.wakeMs here: `short`, which leaves the profile Connected
      expect(opens().map((o) => o.outcome)).toEqual(['short'])
    } finally { app.stop() }
  })
})

void ((_: TestSocket) => 0)
