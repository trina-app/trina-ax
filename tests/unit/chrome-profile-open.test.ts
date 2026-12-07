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
import { pickProfile, type ChromeProfile } from '../../server/src/chrome/profiles'
import { profilesRule } from '../../server/src/chat/prompt'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'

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
    expect('wake' in pickProfile(ps.map((p) => ({ ...p, opens: true })), null, ready, 'navigate', { url: 'https://x.example' })).toBe(false)
  })
  test('the prompt says a closed profile opens by itself instead of "not open now"', () => {
    const r = profilesRule({ browserProfiles: [{ name: 'Work', id: 'l1', online: false, opens: true }, { name: 'Home', id: 'l2', online: false }] })
    expect(r).toContain('"Work" (id l1) (closed now: a call to it opens it on its computer by itself)')
    expect(r).toContain('"Home" (id l2) (not open now)')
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
      expect(textOf(r)).toContain('is not open now')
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
    // opened, but its extension never connects: "try once more", and after three tries in ten minutes no more windows
    const silent = await desktop('win-open-04', MAC_ID, 'opened')
    try {
      expect(textOf(await call(c.token, 'navigate', { url: 'https://example.org/', profile: 'Work' }))).toContain('has not connected yet')
      const third = await call(c.token, 'navigate', { url: 'https://example.org/', profile: 'Work' })
      expect(textOf(third)).toContain('opened several times')
      expect(silent.asks.length).toBe(1)
      expect(opens().map((o) => o.outcome)).toEqual(['failed', 'unsupported', 'timeout', 'limited'])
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

void ((_: TestSocket) => 0)
