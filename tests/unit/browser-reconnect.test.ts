// A linked browser profile whose connection dropped a moment ago (chrome/links.ts reconnecting): it still counts as
// connected, and a call waits for the extension to come back instead of failing with "not connected" (the 2026-12-18
// report: "still connecting", then "disconnected again" mid-task). The same for Trina's own AI and the person's MCP apps.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { remoteOAuthOf, type RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { remoteToolsOf } from '../../server/src/connectors/remote-mcp/tools'
import { RECONNECT } from '../../server/src/chrome/links'
import { BROWSER_WAIT, MCP_CALL_BUDGET } from '../../server/src/connectors/remote-mcp/browser'
import { getChatRuntime } from '../../server/src/chat/runtime'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'

setDefaultTimeout(40_000)
const ORIGIN = 'https://team.example'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

let h: Harness
let oauth: RemoteOAuth
beforeAll(async () => {
  h = await startHarness({ name: 'browser-reconnect', askUserTimeoutMs: 5000, relay: { windowGoneMs: 600, sweepMs: 100 } })
  oauth = remoteOAuthOf(h.ctx, { origin: ORIGIN })
})
afterAll(async () => { await h.close() })

const { ext, link, serve, connect } = mcpBrowserKit(() => h, () => oauth)
const call = (token: string, name: string, args: unknown = {}, session: string | null = 'sess-r') => remoteToolsOf(h.ctx).browser(token, name, args, undefined, session)
const textOf = (r: { content: { type: string; text?: string }[] }) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
const wipe = (user: string) => { h.ctx.db.query('DELETE FROM chrome_links WHERE user_id = ?').run(user); h.ctx.db.query('DELETE FROM remote_mcp_browser_pauses').run(); h.ctx.db.query('DELETE FROM remote_mcp_limits').run() }
const chrome = () => getChatRuntime(h.ctx).chrome
const closed = async (linkId: string) => { const end = Date.now() + 5000; while (chrome().online(linkId)) { if (Date.now() > end) throw new Error('still online'); await Bun.sleep(20) } }

describe('reconnecting profile', () => {
  test('a dropped socket is reconnecting; Disconnect is not; one that does not come back stops counting after the wait', async () => {
    wipe('alice')
    const a = await link('alice', 'Drop')
    const e = await ext(a.token)
    expect(chrome().online(a.linkId)).toBe(true)
    expect(chrome().reconnecting(a.linkId)).toBe(false)
    e.ws.close()
    await closed(a.linkId)
    expect(chrome().reconnecting(a.linkId)).toBe(true)
    // it comes back: online, no longer reconnecting
    const e2 = await ext(a.token)
    expect(await chrome().waitOnline(a.linkId, 1000)).toBe(true)
    expect(chrome().reconnecting(a.linkId)).toBe(false)
    // dropped again and never back: the wait ends and it is not reconnecting any more
    e2.ws.close()
    await closed(a.linkId)
    expect(await chrome().waitOnline(a.linkId, 200)).toBe(false)
    expect(chrome().reconnecting(a.linkId)).toBe(false)
    // Disconnect (a revoke): never reconnecting
    const b = await link('alice', 'Unlinked')
    await ext(b.token)
    chrome().drop(b.linkId)
    await closed(b.linkId)
    expect(chrome().reconnecting(b.linkId)).toBe(false)
  })

  test('MCP: a call to a profile that just dropped waits for it and runs; list_browser_profiles says connected meanwhile', async () => {
    wipe('alice')
    const a = await link('alice', 'Laptop')
    const e = await ext(a.token)
    const stop = serve(e)
    let stop2 = () => {}
    try {
      const c = connect('alice', true)
      expect((await call(c.token, 'navigate', { url: 'https://example.com/', profile: 'Laptop' })).isError).toBeFalsy()
      stop(); e.ws.close()
      await closed(a.linkId)
      const list = JSON.parse(textOf(await call(c.token, 'list_browser_profiles')).split('\n')[0]!) as { name: string; state: string }[]
      expect(list.find((p) => p.name === 'Laptop')?.state).toBe('connected')
      const t0 = Date.now()
      const pending = call(c.token, 'get_page_text', {})
      await Bun.sleep(400)
      const e2 = await ext(a.token)
      stop2 = serve(e2)
      const r = await pending
      expect(r.isError).toBeFalsy()
      expect(textOf(r)).toContain('page text')
      expect(textOf(r)).not.toContain('not connected')
      expect(Date.now() - t0).toBeGreaterThanOrEqual(300)
      expect(e2.calls().length).toBe(1)
    } finally { stop(); stop2() }
  })

  test('MCP: a profile that does not come back within the wait is not connected, as before', async () => {
    wipe('alice')
    const before = RECONNECT.waitMs
    RECONNECT.waitMs = 400
    const a = await link('alice', 'Away')
    const e = await ext(a.token)
    try {
      const c = connect('alice', true)
      e.ws.close()
      await closed(a.linkId)
      const t0 = Date.now()
      const r = await call(c.token, 'get_page_text', { profile: 'Away' })
      expect(Date.now() - t0).toBeGreaterThanOrEqual(350)
      expect(r.isError).toBe(true)
      expect(textOf(r)).toContain('is not connected now')
      // the next call hears it at once
      const t1 = Date.now()
      expect(textOf(await call(c.token, 'get_page_text', { profile: 'Away' }))).toContain('is not connected now')
      expect(Date.now() - t1).toBeLessThan(350)
    } finally { RECONNECT.waitMs = before }
  })

  test('Trina\'s own AI: a message sent while the profile is reconnecting still gets the browser, and the call runs once it is back', async () => {
    wipe('alice')
    const a = await link('alice', 'Home Chrome')
    const e = await ext(a.token)
    e.ws.close()
    await closed(a.linkId)
    const win = await h.ws('alice', { windowId: 'win-reconnect', userAgent: MAC })
    await win.next('hello')
    let stop = () => {}
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const content = '@fake ' + JSON.stringify({ tool: 'get_page_text', args: {}, sayResult: true })
      const r = await h.api('alice', { window: 'win-reconnect', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
      await Bun.sleep(400)
      const e2 = await ext(a.token)
      stop = serve(e2)
      const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(e2.calls().filter((c) => c.turnId === r.turnId).length).toBe(1)
      expect(String(done.data.message.content)).not.toContain('not connected')
    } finally { stop(); win.close() }
  })

  test('Disconnect or the person\'s sessions ending while the socket is down: not reconnecting', async () => {
    wipe('alice')
    const a = await link('alice', 'DownA'), b = await link('alice', 'DownB')
    const ea = await ext(a.token), eb = await ext(b.token)
    ea.ws.close(); eb.ws.close()
    await closed(a.linkId); await closed(b.linkId)
    expect(chrome().reconnecting(a.linkId)).toBe(true)
    expect(chrome().reconnecting(b.linkId)).toBe(true)
    chrome().drop(a.linkId)
    expect(chrome().reconnecting(a.linkId)).toBe(false)
    expect(chrome().reconnecting(b.linkId)).toBe(true)
    chrome().dropUser('alice')
    expect(chrome().reconnecting(b.linkId)).toBe(false)
  })

  test('list_browser_profiles: a dropped profile its desktop app cannot open reads connected only for its first seconds', async () => {
    wipe('alice')
    const before = RECONNECT.listMs
    RECONNECT.listMs = 200
    try {
      const a = await link('alice', 'Shut')
      const e = await ext(a.token)
      const c = connect('alice', true)
      e.ws.close()
      await closed(a.linkId)
      const state = async () => (JSON.parse(textOf(await call(c.token, 'list_browser_profiles')).split('\n')[0]!) as { name: string; state: string }[]).find((p) => p.name === 'Shut')?.state
      expect(await state()).toBe('connected')
      await Bun.sleep(300)
      expect(await state()).toBe('not connected')
    } finally { RECONNECT.listMs = before }
  })

  test('MCP: the connection ends or the profile\'s sites change during the wait: the call reads them again after it', async () => {
    wipe('alice')
    const a = await link('alice', 'Sites')
    const e = await ext(a.token)
    let stop2 = () => {}
    try {
      // sites added while waiting go with the call
      const c = connect('alice', true)
      e.ws.close()
      await closed(a.linkId)
      const pending = call(c.token, 'get_page_text', { profile: 'Sites' })
      await Bun.sleep(200)
      h.ctx.db.query("INSERT INTO chrome_link_sites (link_id, site, created_at) VALUES (?, 'added.example', '2026-12-18T00:00:00Z')").run(a.linkId)
      const e2 = await ext(a.token)
      stop2 = serve(e2)
      expect((await pending).isError).toBeFalsy()
      expect(e2.calls()[0]!.sites).toContain('added.example')
      // the app's connection ends while it waits: nothing goes on
      stop2(); e2.ws.close()
      await closed(a.linkId)
      const c2 = connect('alice', true)
      const pending2 = call(c2.token, 'get_page_text', { profile: 'Sites' })
      await Bun.sleep(200)
      oauth.disconnect(c2.grantId, (await import('../lib/mcp-browser-kit')).mcpBrowserKit(() => h, () => oauth).authOf('alice'))
      const e3 = await ext(a.token)
      const r = await pending2
      expect(r.isError).toBe(true)
      expect(textOf(r)).toContain('Access changed')
      expect(e3.calls().length).toBe(0)
      e3.ws.close()
    } finally { stop2() }
  })

  test('MCP: every wait of one call shares one budget (reconnect, then the repeat site ask)', async () => {
    wipe('alice')
    const saved = { budget: MCP_CALL_BUDGET.ms, again: BROWSER_WAIT.againMs, wait: RECONNECT.waitMs }
    MCP_CALL_BUDGET.ms = 1500
    BROWSER_WAIT.againMs = 40_000
    RECONNECT.waitMs = 30_000
    const a = await link('alice', 'Budget')
    const e = await ext(a.token)
    const answer = (c: { sites?: string[] }) => ((c.sites ?? []).includes('pay.example') ? {} : { ok: false, needSite: { host: 'pay.example' } })
    const stop = serve(e, answer)
    let stop2 = () => {}
    try {
      const c = connect('alice', true)
      const first = await call(c.token, 'navigate', { url: 'https://pay.example/' })
      expect(textOf(first)).toContain('browser-ask/')
      stop(); e.ws.close()
      await closed(a.linkId)
      const t0 = Date.now()
      const pending = call(c.token, 'navigate', { url: 'https://pay.example/' })
      await Bun.sleep(900)
      const e2 = await ext(a.token)
      stop2 = serve(e2, answer)
      const r = await pending
      // reconnected after ~0.9 s, then the ask waited only what was left of 1.5 s (not 40 s)
      expect(Date.now() - t0).toBeLessThan(2500)
      expect(textOf(r)).toContain('the user has not decided yet')
      // and a profile that never comes back: the call ends within the budget, not RECONNECT.waitMs
      stop2(); e2.ws.close()
      await closed(a.linkId)
      const t1 = Date.now()
      const gone = await call(c.token, 'get_page_text', { profile: 'Budget' })
      expect(Date.now() - t1).toBeLessThan(2500)
      expect(textOf(gone)).toContain('is not connected now')
    } finally { stop(); stop2(); MCP_CALL_BUDGET.ms = saved.budget; BROWSER_WAIT.againMs = saved.again; RECONNECT.waitMs = saved.wait }
  })

  test('Trina\'s own AI: after a profile did not come back, the next call without a profile name hears "not connected" at once', async () => {
    wipe('alice')
    const before = RECONNECT.waitMs
    RECONNECT.waitMs = 400
    const a = await link('alice', 'Gone Chrome')
    const e = await ext(a.token)
    e.ws.close()
    await closed(a.linkId)
    const win = await h.ws('alice', { windowId: 'win-reconnect-2', userAgent: MAC })
    await win.next('hello')
    try {
      const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
      const step = '@fake ' + JSON.stringify({ tool: 'get_page_text', args: {}, sayResult: true })
      const send = () => h.api('alice', { window: 'win-reconnect-2', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: step, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
      const r1 = await send()
      await win.next('message.done', (f) => f.data.messageId === r1.assistantMessage.id, 20_000)
      expect(chrome().reconnecting(a.linkId)).toBe(false)
      const t0 = Date.now()
      const r2 = await send()
      await win.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 20_000)
      expect(Date.now() - t0).toBeLessThan(3000)
      const row = h.ctx.db.query('SELECT content, steps FROM messages WHERE id = ?').get(r2.assistantMessage.id) as { content: string; steps: string }
      // no profile is connected or reconnecting: the turn offers no browser, as before the drop (nothing waits)
      expect(row.content + row.steps).toMatch(/not connected|not run|unknown tool/)
    } finally { RECONNECT.waitMs = before; win.close() }
  })
})
