// A linked profile the desktop app opened for the AI whose extension did not connect is Not connected, in Settings and
// for the AI, until it connects again (docs/decisions/20261224-browser-opened-not-connected.md). The 12-24 report: the
// app opened the "Trina" profile twice, the AI said "not connected" each time, and Settings › AI browser kept saying
// Connected, because Settings read "an app that could open it is open" and never what the opening did.
// A fake desktop page stands in for web/src/lib/chromeAppLink.ts and a fake extension for the real one.
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { API, ChromeComputerAsk, type ChromeComputerProfile } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { remoteOAuthOf, type RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { remoteToolsOf } from '../../server/src/connectors/remote-mcp/tools'
import { COMPUTER_LIMITS } from '../../server/src/chrome/computer'
import { notConnectedFix, wakeNote } from '../../server/src/chrome/profiles'
import { profilesRule } from '../../server/src/chat/prompt'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'

setDefaultTimeout(40_000)
const ORIGIN = 'https://team.example'
const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
const MAC_APP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) TrinaAX/0.43.0 Chrome/138.0.7204.100 Electron/37.2.0 Safari/537.36'
const MAC_ID = 'c'.repeat(32)
const KEY = `${MAC_ID}:chrome/Profile 6`
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')

let h: Harness
let oauth: RemoteOAuth
const saved = { ...COMPUTER_LIMITS }
beforeAll(async () => {
  h = await startHarness({ name: 'chrome-opened-not-connected' })
  oauth = remoteOAuthOf(h.ctx, { origin: ORIGIN })
  Object.assign(COMPUTER_LIMITS, { openMs: 1500, wakeMs: 1500, pollMs: 50, listMs: 600, connectMs: 1500, callMs: 6000 })
})
afterAll(async () => { Object.assign(COMPUTER_LIMITS, saved); await h.close() })

const kit = mcpBrowserKit(() => h, () => oauth)
const call = (token: string, name: string, args: unknown = {}) => remoteToolsOf(h.ctx).browser(token, name, args, undefined, 'sess-onc')
const textOf = (r: { content: { type: string; text?: string }[] }) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
let mark = 0
beforeEach(() => {
  for (const t of ['chrome_links', 'remote_mcp_limits', 'remote_mcp_browser_pauses']) h.ctx.db.query(`DELETE FROM ${t}`).run()
  ;(h.rt().computers as unknown as { hits: Map<string, number[]> }).hits.clear()
  mark = (h.ctx.db.query('SELECT MAX(rowid) AS n FROM audit_log').get() as { n: number | null }).n ?? 0
})
const opens = () => (h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'chrome.profile_open' AND rowid > ? ORDER BY rowid").all(mark) as { detail: string }[]).map((r) => (JSON.parse(r.detail) as { outcome: string }).outcome)
const links = async () => (await h.api('alice').call(API.chromeLinks, {})).links
const of = async (id: string) => (await links()).find((x) => x.id === id)!

/** the person's desktop app on MAC_ID with the one profile `profile`: `open` opens it (its extension never connects),
 * `connect` runs `onConnect` (what the pair page does) */
async function desktop(win: string, profile: ChromeComputerProfile, onConnect: () => Promise<'pair' | 'failed'> = async () => 'failed') {
  const sock: TestSocket = await h.ws('alice', { windowId: win, client: 'desktop', pane: 3, userAgent: MAC_APP, query: { dc: MAC_ID, dn: 'MacBook Pro' } })
  await sock.next('hello')
  const asks: ChromeComputerAsk[] = []
  const done = new Set<string>()
  const timer = setInterval(() => {
    for (const f of sock.frames) {
      if (f.type !== 'chrome.computer' || done.has(f.data.ask.id)) continue
      done.add(f.data.ask.id)
      const ask = ChromeComputerAsk.parse(f.data.ask)
      asks.push(ask)
      if (ask.op === 'list') sock.send({ type: 'chrome.computer.answer', answer: { id: ask.id, profiles: [profile] } })
      else if (ask.op === 'find') sock.send({ type: 'chrome.computer.answer', answer: { id: ask.id, found: null } })
      else if (ask.op === 'open') sock.send({ type: 'chrome.computer.answer', answer: { id: ask.id, outcome: 'opened' } })
      else if (ask.op === 'connect') void onConnect().then((outcome) => sock.send({ type: 'chrome.computer.answer', answer: { id: ask.id, outcome } }))
    }
  }, 10)
  return { asks, stop: () => { clearInterval(timer); sock.close() } }
}

/** the pair page the app opens in that profile: a code for that profile (its app key), spent by the extension */
async function pairPage(): Promise<'pair'> {
  h.ctx.db.query('DELETE FROM login_attempts').run()
  const verifier = secret()
  const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier), appProfile: KEY } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier, label: 'Trina (contact@trina.example)', version: '0.20.5' }) })
  expect(r.status).toBe(200)
  return 'pair'
}

const PROFILE: ChromeComputerProfile = { browser: 'chrome', dir: 'Profile 6', name: 'Trina', email: 'contact@trina.example', installed: true, key: KEY }

describe('opened for the AI, its extension did not connect', () => {
  test('Settings and the AI say the same: Not connected (no_connect) with what to do; the window is not opened again and again', async () => {
    const l = await kit.link('alice', 'Trina (contact@trina.example)')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(KEY, l.linkId)
    const app = await desktop('win-onc-01', PROFILE)
    const c = kit.connect('alice', true, 'Claude Code')
    try {
      // before any opening: the app opens it, so Connected (docs/decisions/20261207-browser-two-states.md)
      expect(await of(l.linkId)).toMatchObject({ online: false, available: true })
      const first = await call(c.token, 'navigate', { url: 'https://example.org/', profile: 'Trina (contact@trina.example)' })
      expect(first.isError).toBe(true)
      expect(textOf(first)).toContain(wakeNote('timeout').trim())
      expect(textOf(first)).toContain('connect_browser_profile')
      expect(opens()).toEqual(['timeout'])
      // now Settings shows what the AI saw
      expect(await of(l.linkId)).toMatchObject({ online: false, available: false, notConnected: 'no_connect' })
      const list = JSON.parse(textOf(await call(c.token, 'list_browser_profiles')).split('\n')[0]!) as { name: string; state: string; whatToDo?: string }[]
      expect(list.find((p) => p.name.startsWith('Trina'))).toMatchObject({ state: 'not connected', whatToDo: notConnectedFix('no_connect') })
      // the next call says so at once: no second window
      const t0 = Date.now()
      const again = await call(c.token, 'navigate', { url: 'https://example.org/', profile: 'Trina (contact@trina.example)' })
      expect(textOf(again)).toContain(notConnectedFix('no_connect'))
      expect(Date.now() - t0).toBeLessThan(1000)
      expect(app.asks.filter((a) => a.op === 'open').length).toBe(1)
      expect(opens()).toEqual(['timeout'])
      // the in-app AI's list says it too
      expect(h.rt().computers.closedState('alice', KEY, l.linkId)).toEqual({ notConnected: 'no_connect' })
      expect(profilesRule({ browserProfiles: [{ name: 'Trina', id: l.linkId, online: false, notConnected: 'no_connect' }] })).toContain(`not connected now: ${notConnectedFix('no_connect')}`)
    } finally { app.stop() }
  })

  test('it connects a moment later (by itself or the person opened it): Connected again, and it opens by itself again after', async () => {
    const l = await kit.link('alice', 'Trina (contact@trina.example)')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(KEY, l.linkId)
    const app = await desktop('win-onc-02', PROFILE)
    try {
      expect(await h.rt().computers.wake('alice', l.linkId, () => h.rt().chrome.online(l.linkId))).toBe('timeout')
      expect(await of(l.linkId)).toMatchObject({ available: false, notConnected: 'no_connect' })
      // the server restarted meanwhile: the record is the audit log's, not memory
      expect(h.rt().computers.openFailed('alice', l.linkId)).toBe(true)
      const e = await kit.ext(l.token)
      for (let i = 0; i < 50 && !(await of(l.linkId)).online; i++) await Bun.sleep(30)
      expect(await of(l.linkId)).toMatchObject({ online: true, available: true })
      e.ws.close()
      for (let i = 0; i < 50 && (await of(l.linkId)).online; i++) await Bun.sleep(30)
      const back = await of(l.linkId)
      expect(back).toMatchObject({ online: false, available: true })
      expect(back.notConnected).toBeUndefined()
      expect(h.rt().computers.opens('alice', KEY, l.linkId)).toBe(true)
    } finally { app.stop() }
  })

  test('connect_browser_profile connects that profile again (the same link renewed) instead of "already connected"', async () => {
    const l = await kit.link('alice', 'Trina (contact@trina.example)')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(KEY, l.linkId)
    const app = await desktop('win-onc-03', PROFILE, pairPage)
    const c = kit.connect('alice', true, 'Claude Code')
    try {
      // while it opens by itself, it is connected: nothing to do
      expect(textOf(await call(c.token, 'connect_browser_profile', { profile: 'Trina' }))).toContain('already connected')
      expect(await h.rt().computers.wake('alice', l.linkId, () => h.rt().chrome.online(l.linkId))).toBe('timeout')
      const r = await call(c.token, 'connect_browser_profile', { profile: 'Trina' })
      expect(r.isError).toBeFalsy()
      expect(textOf(r)).toContain('connected.')
      expect(textOf(r)).not.toContain('already connected')
      expect(app.asks.filter((a) => a.op === 'connect').length).toBe(1)
      // the same link, renewed: one row, its id kept, no longer stuck
      const rows = await links()
      expect(rows.map((x) => x.id)).toEqual([l.linkId])
      expect(rows[0]!.notConnected).toBeUndefined()
      // also by the link's own name or id, and from "connect every one not connected yet"
      expect(await h.rt().computers.wake('alice', l.linkId, () => h.rt().chrome.online(l.linkId))).toBe('timeout')
      expect(textOf(await call(c.token, 'connect_browser_profile'))).toContain('connected.')
      expect(app.asks.filter((a) => a.op === 'connect').length).toBe(2)
    } finally { app.stop() }
  })
})

describe('review of #1575', () => {
  test('a wait cut short (an MCP call with little time left, a slow cold start) is `short`: the profile stays Connected', async () => {
    const l = await kit.link('alice', 'Trina (contact@trina.example)')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(KEY, l.linkId)
    const app = await desktop('win-onc-04', PROFILE)
    try {
      expect(await h.rt().computers.wake('alice', l.linkId, () => h.rt().chrome.online(l.linkId), { waitMs: COMPUTER_LIMITS.wakeMs - 1000 })).toBe('short')
      expect(opens()).toEqual(['short'])
      expect(h.rt().computers.openFailed('alice', l.linkId)).toBe(false)
      const w = await of(l.linkId)
      expect(w).toMatchObject({ online: false, available: true })
      expect(w.notConnected).toBeUndefined()
      // the AI hears to call again, not that opening it does not help
      expect(wakeNote('short')).toContain('call again in a moment')
      expect(wakeNote('short')).not.toContain('does not help')
      // a full wait after it: now it is known
      expect(await h.rt().computers.wake('alice', l.linkId, () => h.rt().chrome.online(l.linkId))).toBe('timeout')
      expect(await of(l.linkId)).toMatchObject({ available: false, notConnected: 'no_connect' })
    } finally { app.stop() }
  })

  test('openFailed reads one index row, however many openings the link has had', () => {
    const plan = (h.ctx.db.query("EXPLAIN QUERY PLAN SELECT at, json_extract(detail, '$.outcome') AS outcome, actor_id FROM audit_log WHERE target = ? AND action = 'chrome.profile_open' ORDER BY rowid DESC LIMIT 1").all('x') as { detail: string }[]).map((r) => r.detail).join(' | ')
    expect(plan).toContain('audit_log_target_action')
    expect(plan).not.toContain('TEMP B-TREE')
    // the same text as the server's query
    const src = require('node:fs').readFileSync(require('node:path').join(import.meta.dir, '../../server/src/chrome/computer.ts'), 'utf8') as string
    expect(src).toContain("WHERE target = ? AND action = 'chrome.profile_open' ORDER BY rowid DESC LIMIT 1")
  })
})
