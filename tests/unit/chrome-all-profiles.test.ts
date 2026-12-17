// "Don't ask for sites in any profile" (docs/decisions/20261130-browser-all-profiles.md): one choice for every browser
// profile of the person, linked now or later. "모든 프로필에 적용" on the site card, the address card and an MCP app's ask
// page turns it on; Settings › AI browser turns it on and off; a profile limited to its list stays limited; banking sites
// still ask; the team's switches and a confidential chat decide where it holds.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { API, CHROME_WS_PATH, CHROME_WS_PROTOCOL, type BrowserCall, type ChromeServerFrame } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { updateTeamSettings } from '../../server/src/admin/settings'
import { sensitive } from '../../chrome-extension/src/sites'
import { allProfilesOn, linkAllowsAll } from '../../server/src/chrome/all-sites'

setDefaultTimeout(40_000)
const cm = () => 'cm-' + crypto.randomUUID()
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'

let h: Harness
beforeAll(async () => { h = await startHarness({ name: 'chrome-all-profiles', askUserTimeoutMs: 5000, relay: { windowGoneMs: 600, sweepMs: 100 } }) })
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
async function ext(token: string, features?: string[]): Promise<Ext> {
  const ws = new WebSocket(`${h.url.replace('http', 'ws')}${CHROME_WS_PATH}`, { headers: { origin: EXT }, protocols: [CHROME_WS_PROTOCOL] } as unknown as string[])
  const e = new Ext(ws)
  await new Promise<void>((res) => { ws.addEventListener('open', () => res()); ws.addEventListener('error', () => res()) })
  e.send({ type: 'auth', token, version: '0.4.0', ...(features ? { features } : {}) })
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

const say = (url: string, profile?: string) => '@fake ' + JSON.stringify({ tool: 'navigate', args: { url, ...(profile ? { profile } : {}) }, sayResult: true })
// (the one question's record too: it goes with "all sites in every profile" off, as Settings does)
const allOff = (user: string) => { h.ctx.db.query('DELETE FROM user_chrome_all_profiles WHERE user_id = ?').run(user); h.ctx.db.query('DELETE FROM user_chrome_everything WHERE user_id = ?').run(user); h.ctx.db.query('DELETE FROM user_chrome_history_yes WHERE user_id = ?').run(user) }
const put = (user: string, on: boolean) => h.req(user, API.chromeSetAllProfiles.path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on }) })

describe('every profile', () => {
  test('"모든 프로필에 적용" on the site card: kept for the person; a new site in a second profile opens with no card, and a profile linked later too', async () => {
    wipe('alice'); allOff('alice')
    const work = await link('alice', 'Work')
    const home = await link('alice', 'Home')
    const ew = await ext(work.token), eh = await ext(home.token)
    const win = await h.ws('alice', { windowId: 'win-web-every1' })
    await win.next('hello')
    const s1 = serve(ew, { readsAnySite: true }), s2 = serve(eh, { readsAnySite: true })
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-every1', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: say('https://to.drive.google.com/', 'Work'), clientMessageId: cm(), attachmentIds: [] } })
      const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 15_000)
      const req = card.data.request as { requestId: string; allSites?: boolean; allProfiles?: boolean }
      expect(req).toMatchObject({ allSites: true, allProfiles: true })
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: req.requestId, decision: 'all_profiles' } })
      await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(allProfilesOn(h.ctx.db, 'alice')).toBe(true)
      // the profile's own choice is untouched (it comes back if the person turns "every profile" off)
      expect(h.ctx.db.query('SELECT all_sites FROM chrome_links WHERE id = ?').get(work.linkId)).toEqual({ all_sites: 0 })
      expect(h.ctx.db.query("SELECT 1 FROM audit_log WHERE action = 'ai.always_allow' AND detail LIKE '%chrome_all_profiles%'").get()).toBeTruthy()
      const listed = await h.api('alice').call(API.chromeLinks, {})
      // the older "all profiles" answer gave sites alone: the switch (sites, history and the AI apps) reads off
      expect(listed.allProfiles).toEqual({ on: false, sites: true, offered: true })

      // another chat, a new site in the second profile: no card, anySite sent there
      const chat2 = (await h.api('alice').call(API.createChat, { body: {} })).id
      const before = win.frames.filter((f) => f.type === 'turn.request').length
      const r2 = await h.api('alice', { window: 'win-web-every1', client: 'web' }).call(API.sendMessage, { params: { id: chat2 }, body: { content: say('https://to.news.example.org/', 'Home'), clientMessageId: cm(), attachmentIds: [] } })
      const d2 = await win.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 20_000)
      expect(win.frames.filter((f) => f.type === 'turn.request').length).toBe(before)
      expect(d2.data.message.content).not.toContain('did not allow')
      const c2 = eh.calls().filter((c) => c.turnId === r2.turnId)
      expect(c2.length).toBe(1)
      expect(c2[0]!.anySite).toBe(true)
    } finally { s1(); s2(); win.close(); ew.ws.close(); eh.ws.close() }
    // a profile linked after the choice: all sites there too
    const later = await link('alice', 'Later')
    const row = h.ctx.db.query('SELECT * FROM chrome_links WHERE id = ?').get(later.linkId) as { all_sites: number; only_listed: number; user_id: string }
    expect(linkAllowsAll(h.ctx.db, row)).toBe(true)
  })

  test('one question for everything (12-17): the card says `everything`, and its Always allow keeps every site and the history of all profiles', async () => {
    wipe('alice'); allOff('alice')
    h.ctx.db.query('DELETE FROM user_chrome_history_yes WHERE user_id = ?').run('alice')
    const work = await link('alice', 'Work')
    const ew = await ext(work.token)
    const win = await h.ws('alice', { windowId: 'win-web-every0' })
    await win.next('hello')
    const s1 = serve(ew, { readsAnySite: true })
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-every0', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: say('https://to.drive.google.com/', 'Work'), clientMessageId: cm(), attachmentIds: [] } })
      const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 15_000)
      const req = card.data.request as { requestId: string; everything?: boolean }
      expect(req.everything).toBe(true)
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: req.requestId, decision: 'everything' } })
      const d = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(d.data.message.content).not.toContain('did not allow')
      expect(allProfilesOn(h.ctx.db, 'alice')).toBe(true)
      expect(h.ctx.db.query('SELECT 1 FROM user_chrome_history_yes WHERE user_id = ?').get('alice')).toBeTruthy()
      expect(h.ctx.db.query("SELECT 1 FROM audit_log WHERE action = 'ai.always_allow' AND detail LIKE '%chrome_history_all_profiles%' AND detail LIKE '%\"via\":\"card\"%'").get()).toBeTruthy()
      // ...and the record that covers the AI apps connected to Trina AX (migration 493)
      expect(h.ctx.db.query("SELECT via FROM user_chrome_everything WHERE user_id = 'alice'").get()).toEqual({ via: 'card' })
    } finally { s1(); win.close(); ew.ws.close() }
    h.ctx.db.query('DELETE FROM user_chrome_history_yes WHERE user_id = ?').run('alice')
  })

  test('the one Always allow reaches the AI apps on the computer: hello says `everything`, and a change goes out at the next ping (`consent`)', async () => {
    wipe('alice'); allOff('alice')
    h.ctx.db.query('DELETE FROM user_chrome_history_yes WHERE user_id = ?').run('alice')
    const l = await link('alice', 'Work')
    const e = await ext(l.token, ['history', 'consent'])
    const old = await ext((await link('alice', 'Old')).token)
    try {
      expect(e.frames.find((f) => f.type === 'hello')).toMatchObject({ everything: false })
      expect(old.frames.find((f) => f.type === 'hello')).not.toHaveProperty('everything')
      h.ctx.db.query("INSERT OR IGNORE INTO user_chrome_all_profiles (user_id, via, created_at) VALUES ('alice', 'settings', ?)").run(new Date().toISOString())
      h.ctx.db.query('INSERT OR IGNORE INTO user_chrome_history_yes (user_id, created_at) VALUES (?, ?)').run('alice', new Date().toISOString())
      // the one question's own record (migration 493): the older answers alone never say `everything`
      e.send({ type: 'ping', t: Date.now() })
      await Bun.sleep(150)
      expect(e.frames.some((f) => f.type === 'consent')).toBe(false)
      h.ctx.db.query("INSERT OR IGNORE INTO user_chrome_everything (user_id, via, created_at) VALUES ('alice', 'card', ?)").run(new Date().toISOString())
      e.send({ type: 'ping', t: Date.now() })
      expect(await e.until(() => e.frames.find((f) => f.type === 'consent'))).toEqual({ type: 'consent', everything: true })
      // turned off in Settings (history off for a profile clears it): the next ping says so
      const r = await h.req('alice', `/api/chrome/links/${l.linkId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ history: false }) })
      expect(r.status).toBe(200)
      expect(h.ctx.db.query("SELECT 1 FROM user_chrome_everything WHERE user_id = 'alice'").get()).toBeNull()
      e.send({ type: 'ping', t: Date.now() })
      expect(await e.until(() => e.frames.filter((f) => f.type === 'consent')[1])).toEqual({ type: 'consent', everything: false })
      // an extension that did not say `consent` never gets the frame
      old.send({ type: 'ping', t: Date.now() })
      await Bun.sleep(150)
      expect(old.frames.some((f) => f.type === 'consent')).toBe(false)
    } finally { e.ws.close(); old.ws.close(); allOff('alice') }
  })

  // review of #1530 (e25f753e): the helper program's `everything` ignores a profile limited to its own list
  test('review: a profile limited to its list is not told `everything` (its helper apps keep the list)', async () => {
    wipe('alice'); allOff('alice')
    const l = await link('alice', 'Listed')
    h.ctx.db.query('UPDATE chrome_links SET only_listed = 1 WHERE id = ?').run(l.linkId)
    h.ctx.db.query("INSERT OR IGNORE INTO user_chrome_all_profiles (user_id, via, created_at) VALUES ('alice', 'settings', ?)").run(new Date().toISOString())
    h.ctx.db.query('INSERT OR IGNORE INTO user_chrome_history_yes (user_id, created_at) VALUES (?, ?)').run('alice', new Date().toISOString())
    const e = await ext(l.token, ['history', 'consent'])
    try {
      // Trina's own AI keeps this profile to its list (linkAllowsAll false)...
      expect(linkAllowsAll(h.ctx.db, h.ctx.db.query('SELECT * FROM chrome_links WHERE id = ?').get(l.linkId) as never)).toBe(false)
      // ...so the AI apps on this computer must not get every site there either
      expect(e.frames.find((f) => f.type === 'hello')).toMatchObject({ everything: false })
    } finally { e.ws.close(); allOff('alice'); h.ctx.db.query('DELETE FROM user_chrome_history_yes WHERE user_id = ?').run('alice') }
  })

  // review of #1530 (b8a2a540): two answers given before this PR, neither naming the AI apps on this computer
  test('review: an older "all sites in this profile" plus the 12-15 history yes do not tell the helper `everything`', async () => {
    wipe('alice'); allOff('alice')
    const l = await link('alice', 'Old')
    h.ctx.db.query('UPDATE chrome_links SET all_sites = 1 WHERE id = ?').run(l.linkId)
    h.ctx.db.query('INSERT OR IGNORE INTO user_chrome_history_yes (user_id, created_at) VALUES (?, ?)').run('alice', '2026-12-15T09:00:00.000Z')
    const e = await ext(l.token, ['history', 'consent'])
    try {
      expect(e.frames.find((f) => f.type === 'hello')).toMatchObject({ everything: false })
    } finally { e.ws.close(); allOff('alice'); h.ctx.db.query('DELETE FROM user_chrome_history_yes WHERE user_id = ?').run('alice') }
  })

  test('the one question\'s record (migration 493) goes with "all sites in every profile" off in Settings and with the last unlink', async () => {
    wipe('alice'); allOff('alice')
    const row = () => h.ctx.db.query("SELECT 1 FROM user_chrome_everything WHERE user_id = 'alice'").get()
    const set = () => h.ctx.db.query("INSERT OR IGNORE INTO user_chrome_everything (user_id, via, created_at) VALUES ('alice', 'card', ?)").run(new Date().toISOString())
    const l = await link('alice', 'Work')
    set()
    expect((await put('alice', false)).status).toBe(200)
    expect(row()).toBeNull()
    set()
    expect((await h.req('alice', `/api/chrome/links/${l.linkId}`, { method: 'DELETE' })).status).toBeLessThan(300)
    expect(row()).toBeNull()
  })

  test('a profile limited to its list stays limited; a bank still gets the card; Settings turns it off and the profiles ask again', async () => {
    wipe('alice'); allOff('alice')
    const listed = await link('alice', 'Listed')
    const open = await link('alice', 'Open')
    h.ctx.db.query('UPDATE chrome_links SET only_listed = 1 WHERE id = ?').run(listed.linkId)
    expect((await (await put('alice', true)).json())).toEqual({ on: true, sites: true, offered: true })
    const rowOf = (id: string) => h.ctx.db.query('SELECT * FROM chrome_links WHERE id = ?').get(id) as { all_sites: number; only_listed: number; user_id: string }
    expect(linkAllowsAll(h.ctx.db, rowOf(listed.linkId))).toBe(false)
    expect(linkAllowsAll(h.ctx.db, rowOf(open.linkId))).toBe(true)
    const e = await ext(open.token)
    const win = await h.ws('alice', { windowId: 'win-web-every2' })
    await win.next('hello')
    const stop = serve(e, { readsAnySite: true })
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-web-every2', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: say('https://to.kbstar.com/', 'Open'), clientMessageId: cm(), attachmentIds: [] } })
      const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 15_000)
      expect((card.data.request as { allSites?: boolean }).allSites).toBeUndefined()
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: (card.data.request as { requestId: string }).requestId, decision: 'deny' } })
      await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
    } finally { stop(); win.close(); e.ws.close() }
    expect((await (await put('alice', false)).json())).toEqual({ on: false, sites: false, offered: true })
    expect(linkAllowsAll(h.ctx.db, rowOf(open.linkId))).toBe(false)
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'ai.always_allow' AND target = 'alice' AND detail LIKE '%chrome_all_profiles%' AND detail LIKE '%settings%'").get()).toEqual({ n: 2 })
  })

  // the owner, 2026-12-18 (docs/decisions/20261218-settings-switch-equals-always-allow.md): the Settings switch is the
  // card's Always allow, on and off
  test('Settings switch = Always allow: on keeps all sites, the history yes and the AI apps\' record; off clears all three; a list-limited or history-off profile keeps its own', async () => {
    wipe('alice'); allOff('alice')
    h.ctx.db.query('DELETE FROM user_chrome_history_yes WHERE user_id = ?').run('alice')
    const rows = () => ({
      sites: !!h.ctx.db.query("SELECT 1 FROM user_chrome_all_profiles WHERE user_id = 'alice'").get(),
      history: !!h.ctx.db.query("SELECT 1 FROM user_chrome_history_yes WHERE user_id = 'alice'").get(),
      apps: !!h.ctx.db.query("SELECT 1 FROM user_chrome_everything WHERE user_id = 'alice'").get(),
    })
    const work = await link('alice', 'Work'), listed = await link('alice', 'Listed'), quiet = await link('alice', 'Quiet')
    h.ctx.db.query('UPDATE chrome_links SET only_listed = 1 WHERE id = ?').run(listed.linkId)
    h.ctx.db.query('UPDATE chrome_links SET history_off = 1 WHERE id = ?').run(quiet.linkId)
    const ew = await ext(work.token, ['history', 'consent']), el = await ext(listed.token, ['history', 'consent']), eq = await ext(quiet.token, ['history', 'consent'])
    try {
      expect(ew.frames.find((f) => f.type === 'hello')).toMatchObject({ everything: false })
      const kinds = ['chrome_all_profiles', 'chrome_history_all_profiles', 'chrome_everything']
      const audited = () => kinds.map((kind) => (h.ctx.db.query(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'ai.always_allow' AND target = 'alice' AND detail LIKE '%"kind":"${kind}"%' AND detail LIKE '%"on":true%' AND detail LIKE '%"via":"settings"%'`).get() as { n: number }).n)
      const before = audited()
      expect((await (await put('alice', true)).json())).toEqual({ on: true, sites: true, offered: true })
      expect(rows()).toEqual({ sites: true, history: true, apps: true })
      expect(h.ctx.db.query("SELECT via FROM user_chrome_everything WHERE user_id = 'alice'").get()).toEqual({ via: 'settings' })
      // the helper's apps on the computer hear it at the next ping, as after the card
      ew.send({ type: 'ping', t: Date.now() })
      expect(await ew.until(() => ew.frames.find((f) => f.type === 'consent'))).toEqual({ type: 'consent', everything: true })
      // a profile limited to its list is not widened, for Trina's AI nor for the helper
      const rowOf = (id: string) => h.ctx.db.query('SELECT * FROM chrome_links WHERE id = ?').get(id) as { all_sites: number; only_listed: number; user_id: string }
      expect(linkAllowsAll(h.ctx.db, rowOf(listed.linkId))).toBe(false)
      el.send({ type: 'ping', t: Date.now() })
      await Bun.sleep(150)
      expect(el.frames.some((f) => f.type === 'consent')).toBe(false)
      // a profile with its history off stays off
      expect(eq.frames.find((f) => f.type === 'hello')).toMatchObject({ historyOff: true })
      expect((h.ctx.db.query('SELECT history_off FROM chrome_links WHERE id = ?').get(quiet.linkId) as { history_off: number }).history_off).toBe(1)
      expect(audited()).toEqual(before.map((n) => n + 1))
      // off: all three go, and the helper hears it
      expect((await (await put('alice', false)).json())).toEqual({ on: false, sites: false, offered: true })
      expect(rows()).toEqual({ sites: false, history: false, apps: false })
      ew.send({ type: 'ping', t: Date.now() })
      expect(await ew.until(() => ew.frames.filter((f) => f.type === 'consent')[1])).toEqual({ type: 'consent', everything: false })
      expect(linkAllowsAll(h.ctx.db, rowOf(work.linkId))).toBe(false)
    } finally { ew.ws.close(); el.ws.close(); eq.ws.close(); allOff('alice') }
  })

  // review of #1531 (271f7706): after one profile's history is turned off the switch must not read "on"
  test('the switch reads on only while sites, the history yes and the AI apps\' record all hold; pressing it again restores them; the history-off profile stays off', async () => {
    wipe('alice'); allOff('alice')
    const l = await link('alice', 'Work')
    const e = await ext(l.token, ['history', 'consent'])
    try {
      expect((await (await put('alice', true)).json())).toEqual({ on: true, sites: true, offered: true })
      // told at once, not at the next ping (review of #1531)
      expect(await e.until(() => e.frames.find((f) => f.type === 'consent'))).toEqual({ type: 'consent', everything: true })
      const p = await h.req('alice', `/api/chrome/links/${l.linkId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ history: false }) })
      expect(p.status).toBe(200)
      expect(await e.until(() => e.frames.filter((f) => f.type === 'consent')[1])).toEqual({ type: 'consent', everything: false })
      expect((await h.api('alice').call(API.chromeLinks, {})).allProfiles).toEqual({ on: false, sites: true, offered: true })
      expect((await (await put('alice', true)).json())).toEqual({ on: true, sites: true, offered: true })
      expect((h.ctx.db.query('SELECT history_off FROM chrome_links WHERE id = ?').get(l.linkId) as { history_off: number }).history_off).toBe(1)
    } finally { e.ws.close(); allOff('alice') }
  })

  test('the team does not allow it: Settings cannot turn it on (403), a row kept does not count; off is always possible', async () => {
    wipe('alice'); allOff('alice')
    const l = await link('alice', 'Team')
    expect((await put('alice', true)).status).toBe(200)
    updateTeamSettings(h.ctx.db, { webAllowAll: false } as never)
    try {
      const row = h.ctx.db.query('SELECT * FROM chrome_links WHERE id = ?').get(l.linkId) as { all_sites: number; only_listed: number; user_id: string }
      expect(linkAllowsAll(h.ctx.db, row)).toBe(false)
      expect((await h.api('alice').call(API.chromeLinks, {})).allProfiles).toEqual({ on: true, sites: true, offered: false })
      allOff('alice')
      expect((await put('alice', true)).status).toBe(403)
      expect((await put('alice', false)).status).toBe(200)
    } finally { updateTeamSettings(h.ctx.db, { webAllowAll: true } as never) }
    // only the person's own: bob's choice is his
    expect(allProfilesOn(h.ctx.db, 'bob')).toBe(false)
  })

  test('a confidential chat: the choice does not count there', async () => {
    wipe('alice'); allOff('alice')
    const l = await link('alice', 'Conf')
    await put('alice', true)
    const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
    h.ctx.db.query('INSERT INTO safe_ops_chats (chat_id, material) VALUES (?, 1)').run(chat)
    const row = h.ctx.db.query('SELECT * FROM chrome_links WHERE id = ?').get(l.linkId) as { all_sites: number; only_listed: number; user_id: string }
    expect(linkAllowsAll(h.ctx.db, row, chat)).toBe(false)
    expect(linkAllowsAll(h.ctx.db, row)).toBe(true)
  })
})
