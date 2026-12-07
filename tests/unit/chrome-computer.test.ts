// connect_browser_profile and the computer's profiles in list_browser_profiles (docs/decisions/
// 20261129-mcp-connect-browser-profile.md): the server asks the person's open desktop window (chrome.computer) and takes
// the answer only from that window; linking waits for the link; no desktop app gives the page to open; limits; audit;
// another person never reaches these windows. A fake desktop page stands in for web/src/lib/chromeAppLink.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { API, type ChromeComputerAsk, type ChromeComputerProfile } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { remoteOAuthOf, type RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { remoteToolsOf } from '../../server/src/connectors/remote-mcp/tools'
import { COMPUTER_LIMITS } from '../../server/src/chrome/computer'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'

setDefaultTimeout(30_000)
const ORIGIN = 'https://team.example'

let h: Harness
let oauth: RemoteOAuth
const saved = { ...COMPUTER_LIMITS }
beforeAll(async () => {
  h = await startHarness({ name: 'chrome-computer' })
  oauth = remoteOAuthOf(h.ctx, { origin: ORIGIN })
  Object.assign(COMPUTER_LIMITS, { listMs: 600, connectMs: 1500, callMs: 6000, pollMs: 50, installPollMs: 300 })
})
afterAll(async () => { Object.assign(COMPUTER_LIMITS, saved); await h.close() })

const { link, connect } = mcpBrowserKit(() => h, () => oauth)
const call = (token: string, name: string, args: unknown = {}) => remoteToolsOf(h.ctx).browser(token, name, args, undefined, 'sess-c')
const textOf = (r: { content: { type: string; text?: string }[] }) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
const wipe = () => { for (const t of ['chrome_links', 'remote_mcp_limits', 'remote_mcp_browser_pauses']) h.ctx.db.query(`DELETE FROM ${t}`).run(); (h.rt().computers as unknown as { hits: Map<string, number[]>; storeOpened: Map<string, number> }).hits.clear(); (h.rt().computers as unknown as { storeOpened: Map<string, number> }).storeOpened.clear() }
let mark = 0
beforeEach(() => { wipe(); mark = (h.ctx.db.query('SELECT MAX(rowid) AS n FROM audit_log').get() as { n: number | null }).n ?? 0 })

/** a desktop page: answers chrome.computer from `profiles`; `onConnect` does what the app would (link, install) */
function desktopPage(win: TestSocket, profiles: ChromeComputerProfile[], onConnect: (a: Extract<ChromeComputerAsk, { op: 'connect' }>) => Promise<'store' | 'pair' | 'failed' | 'unavailable'>) {
  const done = new Set<string>()
  const asks: ChromeComputerAsk[] = []
  const timer = setInterval(() => {
    for (const f of win.frames) {
      if (f.type !== 'chrome.computer' || done.has(f.data.ask.id)) continue
      const ask = f.data.ask
      done.add(ask.id)
      asks.push(ask)
      if (ask.op === 'list') win.send({ type: 'chrome.computer.answer', answer: { id: ask.id, profiles } })
      else if (ask.op === 'find') win.send({ type: 'chrome.computer.answer', answer: { id: ask.id, found: null } })
      else if (ask.op === 'connect') void onConnect(ask).then((outcome) => win.send({ type: 'chrome.computer.answer', answer: { id: ask.id, outcome } }))
    }
  }, 10)
  return { asks, stop: () => clearInterval(timer) }
}
const audits = () => (h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'chrome.connect_request' AND rowid > ? ORDER BY rowid").all(mark) as { detail: string }[]).map((r) => JSON.parse(r.detail) as { via: string; browser: string; outcome: string })

describe('no desktop app', () => {
  test('list says nothing is connected and gives the page to open; connect says the same, never an error the AI stops at', async () => {
    const c = connect('alice', true, 'Claude Code')
    const list = textOf(await call(c.token, 'list_browser_profiles'))
    expect(list).toContain('No browser profile is connected')
    expect(list).toContain(`${ORIGIN}/connect-chrome`)
    expect(list).toContain('chromewebstore.google.com')
    const r = await call(c.token, 'connect_browser_profile')
    expect(r.isError).toBeFalsy()
    expect(textOf(r)).toContain(`${ORIGIN}/connect-chrome`)
    // a browser tool with nothing linked names the next step
    expect(textOf(await call(c.token, 'navigate', { url: 'https://example.com/' }))).toContain('Call connect_browser_profile first')
  })

  test('a web window (not the desktop app) is never asked', async () => {
    const web = await h.ws('alice', { windowId: 'win-web-cc01', client: 'web' })
    try {
      const c = connect('alice', true)
      expect(textOf(await call(c.token, 'list_browser_profiles'))).toContain('desktop app is not open')
      expect(web.frames.some((f) => f.type === 'chrome.computer')).toBe(false)
    } finally { web.close() }
  })
})

describe('with the desktop app open', () => {
  test('lists the computer\'s unlinked profiles; connects one with no click; it is usable at once; audited', async () => {
    const win = await h.ws('alice', { windowId: 'win-desk-cc01', client: 'desktop', pane: 3 })
    await win.next('hello')
    await link('alice', 'Home')
    const page = desktopPage(win, [
      { browser: 'chrome', dir: 'Default', name: 'Home', installed: true },
      { browser: 'chrome', dir: 'Profile 2', name: 'Work', email: 'ann@work.example', installed: true },
    ], async () => { await link('alice', 'Work (ann@work.example)'); return 'pair' })
    try {
      const c = connect('alice', true, 'Claude Code')
      const raw = textOf(await call(c.token, 'list_browser_profiles'))
      const list = JSON.parse(raw.split('\n')[0]!) as { name: string; state: string; id: string; account?: string; extensionInstalled?: boolean }[]
      // the linked one is offline and its computer unknown: not connected, with what to do; the other is not linked yet
      expect(list.map((p) => [p.name, p.state])).toEqual([['Home', 'not connected'], ['Work (ann@work.example)', 'not connected']])
      expect(list[1]).toMatchObject({ whatToDo: expect.stringContaining('not linked yet: call connect_browser_profile') })
      expect(list[1]).toMatchObject({ id: 'chrome/Profile 2', account: 'ann@work.example', extensionInstalled: true })
      expect(raw).toContain('call connect_browser_profile')
      const r = await call(c.token, 'connect_browser_profile', { profile: 'Work' })
      expect(r.isError).toBeFalsy()
      expect(textOf(r)).toContain('"Work (ann@work.example)" (Chrome): connected.')
      expect(textOf(r)).toContain('pass `profile`')
      expect(page.asks.filter((a) => a.op === 'connect')).toEqual([expect.objectContaining({ browser: 'chrome', dir: 'Profile 2' })])
      expect(audits().at(-1)).toMatchObject({ via: 'mcp', browser: 'chrome', outcome: 'linked' })
      // the audit never holds the account or the folder
      expect(JSON.stringify(audits())).not.toContain('ann@work.example')
      expect(JSON.stringify(audits())).not.toContain('Profile 2')
      // again: already connected, nothing opened
      const again = await call(c.token, 'connect_browser_profile', { profile: 'Work' })
      expect(textOf(again)).toContain('already connected')
      expect(page.asks.filter((a) => a.op === 'connect').length).toBe(1)
      // a name not on this computer lists what is there
      expect(textOf(await call(c.token, 'connect_browser_profile', { profile: 'Nope' }))).toContain('Profiles there: "Home"')
    } finally { page.stop(); win.close() }
  })

  test('a profile still to connect whose name a connected one has keeps its folder in the list (QA run 3, B-04)', async () => {
    const win = await h.ws('alice', { windowId: 'win-desk-cc09', client: 'desktop', pane: 3 })
    await win.next('hello')
    const key = 'e'.repeat(32) + ':chrome/Default'
    const l = await link('alice', 'Your Chrome')
    h.ctx.db.query('UPDATE chrome_links SET app_profile = ? WHERE user_id = ?').run(key, 'alice')
    void l
    const page = desktopPage(win, [
      { browser: 'chrome', dir: 'Default', name: 'Your Chrome', installed: true, key },
      { browser: 'brave', dir: 'Default', name: 'Your Chrome', installed: true, key: 'e'.repeat(32) + ':brave/Default' },
    ], async () => 'pair')
    try {
      const c = connect('alice', true, 'Claude Code')
      const list = JSON.parse(textOf(await call(c.token, 'list_browser_profiles')).split('\n')[0]!) as { name: string; state: string; browser: string }[]
      expect(list.map((p) => [p.name, p.state])).toEqual([['Your Chrome', 'not connected'], ['Your Chrome (Default)', 'not connected']])
    } finally { page.stop(); win.close() }
  })

  test('the extension missing: the store page opens, the call waits for Add to Chrome, then pairs with no click', async () => {
    const win = await h.ws('alice', { windowId: 'win-desk-cc02', client: 'desktop', pane: 3 })
    await win.next('hello')
    const profiles: ChromeComputerProfile[] = [{ browser: 'edge', dir: 'Default', name: 'Person 1', email: 'kim@home.example', installed: false }]
    const outcomes: string[] = []
    const page = desktopPage(win, profiles, async () => {
      if (!profiles[0]!.installed) { outcomes.push('store'); setTimeout(() => { profiles[0]!.installed = true }, 1500); return 'store' }
      outcomes.push('pair'); await link('alice', 'kim@home.example'); return 'pair'
    })
    try {
      const c = connect('alice', true, 'Codex')
      const r = await call(c.token, 'connect_browser_profile')
      expect(outcomes).toEqual(['store', 'pair'])
      expect(textOf(r)).toContain('connected.')
      expect(audits().map((a) => a.outcome)).toEqual(['linked'])
    } finally { page.stop(); win.close() }
  })

  test('Add to Chrome not clicked in time: says exactly what the user does; a second call does not reopen the store page', async () => {
    const win = await h.ws('alice', { windowId: 'win-desk-cc03', client: 'desktop', pane: 3 })
    await win.next('hello')
    const page = desktopPage(win, [{ browser: 'chrome', dir: 'Profile 3', name: 'Shop', installed: false }], async () => 'store')
    try {
      const c = connect('alice', true)
      Object.assign(COMPUTER_LIMITS, { callMs: 4000 })
      const r = await call(c.token, 'connect_browser_profile', { profile: 'chrome/Profile 3' })
      expect(r.isError).toBeFalsy()
      expect(textOf(r)).toContain('click Add to Chrome')
      // its own polls did not spend the person's list limit
      expect((h.rt().computers as unknown as { hits: Map<string, number[]> }).hits.get('list\0alice')?.length ?? 0).toBeLessThanOrEqual(2)
      await call(c.token, 'connect_browser_profile', { profile: 'Shop' })
      expect(page.asks.filter((a) => a.op === 'connect').length).toBe(1)
      expect(audits().map((a) => a.outcome)).toEqual(['waiting_install', 'waiting_install'])
    } finally { Object.assign(COMPUTER_LIMITS, { callMs: 6000 }); page.stop(); win.close() }
  })

  test('the app cannot pair on this system (no helper): the answer gives the by-hand route', async () => {
    const win = await h.ws('alice', { windowId: 'win-desk-cc04', client: 'desktop', pane: 3 })
    await win.next('hello')
    const page = desktopPage(win, [{ browser: 'chrome', dir: 'Default', name: 'Work', installed: true }], async () => 'unavailable')
    try {
      const c = connect('alice', true)
      const r = await call(c.token, 'connect_browser_profile')
      expect(r.isError).toBe(true)
      expect(textOf(r)).toContain(`${ORIGIN}/connect-chrome`)
    } finally { page.stop(); win.close() }
  })

  test('limits: at most 6 connects in 15 minutes per person', async () => {
    const win = await h.ws('alice', { windowId: 'win-desk-cc05', client: 'desktop', pane: 3 })
    await win.next('hello')
    await link('alice', 'Only')
    const page = desktopPage(win, [{ browser: 'chrome', dir: 'Default', name: 'Only', installed: true }], async () => 'pair')
    try {
      const c = connect('alice', true)
      for (let i = 0; i < COMPUTER_LIMITS.connectsPer15Min; i++) expect(textOf(await call(c.token, 'connect_browser_profile'))).toContain('already connected')
      expect(textOf(await call(c.token, 'connect_browser_profile'))).toContain('Too many connect requests')
    } finally { page.stop(); win.close() }
  })
})

describe('security', () => {
  test('another person: never reaches these windows; an answer from another window or person is ignored', async () => {
    const win = await h.ws('alice', { windowId: 'win-desk-cc06', client: 'desktop', pane: 3 })
    const bobWin = await h.ws('bob', { windowId: 'win-desk-cc07', client: 'desktop', pane: 3 })
    await win.next('hello'); await bobWin.next('hello')
    try {
      const bob = connect('bob', true)
      // bob's call goes to bob's own window only; alice's gets nothing
      const pending = call(bob.token, 'list_browser_profiles')
      const ask = await bobWin.next('chrome.computer')
      // alice's window answers bob's ask: not taken
      win.send({ type: 'chrome.computer.answer', answer: { id: ask.data.ask.id, profiles: [{ browser: 'chrome', dir: 'Default', name: 'Alice secret', installed: true }] } })
      const out = textOf(await pending)
      expect(out).not.toContain('Alice secret')
      expect(win.frames.some((f) => f.type === 'chrome.computer')).toBe(false)
      // the direct path refuses another window's answer too
      h.rt().computers.answer('alice', 'win-desk-cc06', { id: ask.data.ask.id, profiles: [] })
    } finally { win.close(); bobWin.close() }
  })

  test('without mcp:browser the tool is not listed and refuses', async () => {
    const off = connect('alice', false)
    expect(remoteToolsOf(h.ctx).list(oauth.authenticate(off.token)).map((t) => t.name)).not.toContain('connect_browser_profile')
    expect(textOf(await call(off.token, 'connect_browser_profile'))).toContain('no permission for the browser tools')
  })
})

describe('Trina\'s own AI (chat/connect-browser-profile.ts)', () => {
  const fakeLines = (...steps: Record<string, unknown>[]) => steps.map((x) => '@fake ' + JSON.stringify({ ...x, sayResult: true })).join('\n')
  test('a desktop-app turn connects a profile through the chat\'s own window; audited as the chat', async () => {
    const win = await h.ws('alice', { windowId: 'win-desk-cc10', client: 'desktop', pane: 3 })
    await win.next('hello')
    const page = desktopPage(win, [{ browser: 'chrome', dir: 'Default', name: 'Work', installed: true }], async () => { await link('alice', 'Work'); return 'pair' })
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const r = await h.api('alice', { window: 'win-desk-cc10', client: 'desktop' }).call(API.sendMessage, { params: { id: chat }, body: { content: fakeLines({ tool: 'connect_browser_profile', args: { profile: 'Work' } }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
      const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(done.data.message.content).toContain('"Work" (Chrome): connected.')
      // this answer ran in the app's own browser: the new profile is the next message's
      expect(done.data.message.content).toContain('ask again in a new message')
      expect(audits().at(-1)).toMatchObject({ via: 'chat', outcome: 'linked' })
    } finally { page.stop(); win.close() }
  })

  test('not offered in a turn without the asker\'s own open window (an app\'s token, a script)', async () => {
    const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
    const win = await h.ws('alice', { windowId: 'win-web-cc11', client: 'web' })
    await win.next('hello')
    try {
      const r = await h.api('alice').call(API.sendMessage, { params: { id: chat }, body: { content: fakeLines({ tool: 'connect_browser_profile', args: {} }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
      const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(done.data.message.content).not.toContain('connected.')
      expect(audits().length).toBe(0)
    } finally { win.close() }
  })
})
