// End to end: the side panel of the unpacked extension in a real Chromium profile, against the real server (scripted
// engine) (docs/decisions/20261129-chrome-side-panel.md). The panel signs in with the profile's link only (no sign-in in
// the profile), the person asks about the page they are on, and the AI types and clicks in that very tab (no new
// window); the answer streams into the panel; Open in the app points at the same chat.
// Run: bun chrome-extension/build.ts && bun test ./tests/e2e/chrome-panel.test.ts (needs Playwright's Chromium).
// PANEL_SHOTS=<folder>: screenshots of the panel and the page there.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { API } from '@mycel/shared/api'
import { startHarness, testSessions, type Harness } from '../lib/b-harness'
import { AuthService } from '../../server/src/auth/service'

setDefaultTimeout(180_000)
const DIST = path.join(import.meta.dir, '..', '..', 'chrome-extension', 'dist')
const SHOTS = process.env.PANEL_SHOTS ?? ''
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const lines = (...steps: Record<string, unknown>[]) => steps.map((x) => '@fake ' + JSON.stringify({ ...x, sayResult: true })).join('\n')

function lanIp(): string {
  for (const l of Object.values(os.networkInterfaces())) for (const a of l ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
  throw new Error('no LAN address')
}
const SITE = 'shop.example'
const PAGE = `<!doctype html><title>Shop home</title><h1>Hello shop</h1><p>Price: 12,000 won</p>
<label>Name <input id=name></label><button id=go onclick="document.getElementById('out').textContent='ordered by '+document.getElementById('name').value">Order</button>
<p id=out>not yet</p>`

let h: Harness
let site: ReturnType<typeof Bun.serve>
let ctx: BrowserContext
let dir = ''
let extId = ''
let linkId = ''
let shop: Page

beforeAll(async () => {
  if (!fs.existsSync(path.join(DIST, 'panel.html'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
  h = await startHarness({ name: 'chrome-panel-e2e', askUserTimeoutMs: 20_000 })
  // the panel's own session is a real one (made from the link): the real lookup for it, the test sessions for the rest
  const real = new AuthService(h.ctx)
  const test = h.ctx.services.sessions
  h.ctx.services.sessions = { async resolve(req, info, o) { return (await real.resolve(req, info, o)) ?? (await test.resolve(req, info, o)) }, verifyPassword: testSessions.verifyPassword, verifyReauth: testSessions.verifyReauth }
  site = Bun.serve({ port: 0, hostname: '0.0.0.0', fetch: () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }) })
  const ip = lanIp()
  // the profile's link, as pairing leaves it
  const verifier = secret()
  const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'chrome-extension://e2e' }, body: JSON.stringify({ code, verifier, label: 'Work', version: '0.6.0' }) })
  const link = await r.json() as { token: string; linkId: string; user: unknown; team: unknown; teamHosts: string[] }
  linkId = link.linkId
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-panel-e2e-'))
  ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, viewport: { width: 900, height: 760 }, args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--host-resolver-rules=MAP ${SITE} ${ip}`] })
  let [sw] = ctx.serviceWorkers()
  if (!sw) sw = await ctx.waitForEvent('serviceworker')
  extId = sw.url().split('/')[2]!
  await sw.evaluate(async (v) => { await (globalThis as { chrome: { storage: { local: { set(x: unknown): Promise<void> } } } }).chrome.storage.local.set({ link: v }) }, { origin: h.url, token: link.token, linkId: link.linkId, user: link.user, team: link.team, teamHosts: link.teamHosts, label: 'Work' })
  // the worker connects on its next wake-up: open its popup once
  const pop = await ctx.newPage()
  await pop.goto(`chrome-extension://${extId}/popup.html`)
  for (let i = 0; i < 100; i++) { if ((await h.api('alice').call(API.chromeLinks, {})).links.some((l) => l.online)) break; await Bun.sleep(100) }
  await pop.close()
  h.rt().grantSite('alice', SITE)
  h.ctx.db.query('INSERT OR IGNORE INTO chrome_link_sites (link_id, site, created_at) VALUES (?, ?, ?)').run(linkId, SITE, new Date().toISOString())
  shop = ctx.pages()[0] ?? (await ctx.newPage())
  await shop.goto(`http://${SITE}:${site.port}/`)
})
afterAll(async () => {
  await ctx?.close().catch(() => {})
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
  site?.stop(true)
  await h?.close()
})

test('ask about this page in the panel: the AI acts in the same tab, the answer streams in, no sign-in in the profile', async () => {
  const sw = ctx.serviceWorkers()[0]!
  // the shop tab's window; the panel page opened for that window (Chrome's own side panel needs a click Playwright cannot make)
  const shopWindow = await sw.evaluate(async () => (await (globalThis as unknown as { chrome: { tabs: { query(q: unknown): Promise<{ windowId: number; url?: string }[]> } } }).chrome.tabs.query({ active: true }))[0]!.windowId)
  const before = await sw.evaluate(async () => (await (globalThis as unknown as { chrome: { windows: { getAll(): Promise<unknown[]> } } }).chrome.windows.getAll()).length)
  const panelP = ctx.waitForEvent('page')
  await sw.evaluate(async (w) => { await (globalThis as unknown as { chrome: { windows: { create(o: unknown): Promise<unknown> } } }).chrome.windows.create({ url: `panel.html?window=${w}`, type: 'popup', width: 400, height: 720, focused: false }) }, shopWindow)
  const panel = await panelP
  await panel.waitForLoadState()
  // the chip names the page in front
  await panel.locator('.chip.on').first().waitFor({ timeout: 20_000 })
  expect(await panel.locator('.chip.on').first().innerText()).toContain('Shop home')
  if (SHOTS) await panel.screenshot({ path: path.join(SHOTS, 'e2e-1-panel-open.png') })
  const ask = `What does this page sell? Order it for Mina.\n${lines(
    { tool: 'tabs_context', args: {} },
    { tool: 'get_page_text', args: {} },
    { tool: 'read_page', args: { filter: 'interactive' } },
    { tool: 'computer', args: { action: 'left_click', ref: 'ref_1' } },
    { tool: 'computer', args: { action: 'type', text: 'Mina' } },
    { tool: 'computer', args: { action: 'left_click', ref: 'ref_2' } },
  )}`
  await panel.locator('textarea').fill(ask)
  await panel.locator('button.send').click()
  // the AI typed and clicked in the person's own tab
  for (let i = 0; i < 300 && (await shop.locator('#out').innerText()) !== 'ordered by Mina'; i++) await Bun.sleep(200)
  expect(await shop.locator('#out').innerText()).toBe('ordered by Mina')
  // the answer is in the panel (streamed), with the page attached as a file
  await panel.locator('.msg.ai .md', { hasText: 'Hello shop' }).first().waitFor({ timeout: 60_000 })
  await panel.locator('.msg.user .file', { hasText: 'page-shop.example.txt' }).waitFor({ timeout: 10_000 })
  if (SHOTS) { await panel.screenshot({ path: path.join(SHOTS, 'e2e-2-panel-answer.png') }); await shop.screenshot({ path: path.join(SHOTS, 'e2e-3-same-tab.png') }) }
  // no window of its own: only the panel's window was added
  const after = await sw.evaluate(async () => (await (globalThis as unknown as { chrome: { windows: { getAll(): Promise<unknown[]> } } }).chrome.windows.getAll()).length)
  expect(after).toBe(before + 1)
  // the same chat in the app: one history
  const chats = await h.api('alice').call(API.listChats, { query: {} })
  const chat = chats.items[0]!
  const msgs = await h.api('alice').call(API.listMessages, { params: { id: chat.id }, query: {} })
  expect(msgs.items.some((m) => m.role === 'user' && m.attachments.some((a) => a.name === 'page-shop.example.txt'))).toBe(true)
  expect(await panel.locator('header a.icon').getAttribute('href')).toBe(`${h.url}/c/${chat.id}`)
  // its browser calls went to this profile with run.here; the person's tab is out of the task's group once it ends
  const audit = h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'chrome.panel_session' AND target = ?").get(linkId) as { n: number }
  expect(audit.n).toBeGreaterThan(0)
})

test('send ahead: a message sent while the answer runs waits under the conversation (Don\'t send works) and goes when it ends', async () => {
  const sw = ctx.serviceWorkers()[0]!
  const shopWindow = await sw.evaluate(async () => (await (globalThis as unknown as { chrome: { tabs: { query(q: unknown): Promise<{ windowId: number }[]> } } }).chrome.tabs.query({ active: true }))[0]!.windowId)
  const panelP = ctx.waitForEvent('page')
  await sw.evaluate(async (w) => { await (globalThis as unknown as { chrome: { windows: { create(o: unknown): Promise<unknown> } } }).chrome.windows.create({ url: `panel.html?window=${w}`, type: 'popup', width: 400, height: 720, focused: false }) }, shopWindow)
  const panel = await panelP
  await panel.waitForLoadState()
  await panel.locator('textarea:not([disabled])').waitFor({ timeout: 20_000 })
  // a new chat, without the page: a slow answer
  await panel.locator('[data-testid="panel-new"]').click()
  if (await panel.locator('.chip.on .x').count()) await panel.locator('.chip.on .x').first().click()
  await panel.locator('textarea').fill(`slow one\n${'@fake ' + JSON.stringify({ sleep: 6000 })}\n${'@fake ' + JSON.stringify({ say: 'first answer' })}`)
  await panel.locator('button.send').click()
  await panel.locator('button.stop').waitFor({ timeout: 20_000 })
  // the box keeps working, with the web app's hint
  const hint = await panel.locator('textarea').getAttribute('placeholder')
  expect(['Sends after this answer', '답이 끝나면 보낼 메시지']).toContain(hint!)
  await panel.locator('textarea').fill(`next one\n${'@fake ' + JSON.stringify({ say: 'second answer' })}`)
  // the clock "send when the answer is done" next to Stop; Enter does the same
  await panel.locator('[data-testid="panel-send-later"]').waitFor()
  await panel.locator('textarea').press('Enter')
  await panel.locator('[data-testid="panel-queue"] .bubble', { hasText: 'next one' }).waitFor({ timeout: 10_000 })
  await panel.locator('textarea').fill('take me back')
  await panel.locator('[data-testid="panel-send-later"]').click()
  const queue = panel.locator('[data-testid="panel-queue"]')
  await queue.locator('.bubble', { hasText: 'take me back' }).waitFor({ timeout: 10_000 })
  expect(await queue.locator('li').count()).toBe(2)
  // never a failure
  expect(await panel.locator('footer .error').count()).toBe(0)
  if (SHOTS) await panel.screenshot({ path: path.join(SHOTS, 'e2e-4-queue.png') })
  // Don't send
  await queue.locator('li', { hasText: 'take me back' }).locator('[data-testid="panel-queue-remove"]').click()
  await queue.locator('li', { hasText: 'take me back' }).waitFor({ state: 'detached', timeout: 10_000 })
  // the answer ends: the waiting one goes as the next message, and its answer comes
  await panel.locator('.msg.user .bubble', { hasText: 'next one' }).waitFor({ timeout: 30_000 })
  await panel.locator('.msg.ai .md', { hasText: 'second answer' }).waitFor({ timeout: 30_000 })
  expect(await queue.count()).toBe(0)
  const chat = (await h.api('alice').call(API.listChats, { query: {} })).items[0]!
  const msgs = (await h.api('alice').call(API.listMessages, { params: { id: chat.id }, query: {} })).items
  expect(msgs.filter((m) => m.role === 'user').map((m) => m.content.split('\n')[0])).toEqual(['slow one', 'next one'])
  if (SHOTS) await panel.screenshot({ path: path.join(SHOTS, 'e2e-5-queue-sent.png') })
  await panel.close()
})
