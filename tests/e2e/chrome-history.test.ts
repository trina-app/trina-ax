// End to end: search_browser_history with the real extension in throwaway Chromium profiles
// (docs/decisions/20261129-browser-history-search.md). One profile has the history permission already (a copy of the
// build with `history` and `sessions` moved to the required permissions: Chrome's own prompt cannot be clicked by a
// test), its history seeded by visiting local test pages; the search finds them, newest first, without the banking page
// and with the secret query value removed. The other profile has the build as shipped (optional permissions): the
// first search opens the extension's window that asks, and "Don't allow" there tells the AI no.
// Run: bun chrome-extension/build.ts && bun test ./tests/e2e/chrome-history.test.ts (Playwright's Chromium:
// `bunx playwright install chromium` in tests/).
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'

setDefaultTimeout(180_000)
const DIST = path.join(import.meta.dir, '..', '..', 'chrome-extension', 'dist')
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const cm = () => 'cm-' + crypto.randomUUID()
const lines = (...steps: Record<string, unknown>[]) => steps.map((x) => '@fake ' + JSON.stringify({ ...x, sayResult: true })).join('\n')

function lanIp(): string {
  for (const l of Object.values(os.networkInterfaces())) for (const a of l ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
  throw new Error('no LAN address')
}

const TITLES: Record<string, string> = { quote: 'Q4 견적서 Acme', pricing: 'Figma pricing plans', bank: 'My bank 견적 login', reset: 'Reset 견적 link' }
let h: Harness
let win: TestSocket
let site: ReturnType<typeof Bun.serve>
const dirs: string[] = []
const ctxs: BrowserContext[] = []
let granted: { ctx: BrowserContext; id: string }
let asking: { ctx: BrowserContext; id: string }

async function profile(name: string, dist: string, ip: string): Promise<{ ctx: BrowserContext; id: string }> {
  h.ctx.db.query('DELETE FROM login_attempts').run()
  const verifier = secret()
  const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'chrome-extension://e2e' }, body: JSON.stringify({ code, verifier, label: name, version: '0.6.0' }) })
  const link = await r.json() as { token: string; linkId: string; user: unknown; team: unknown; teamHosts: string[] }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-hist-e2e-'))
  dirs.push(dir)
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: 'chromium', headless: true,
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, `--host-resolver-rules=MAP docs.example ${ip},MAP www.mybank.example ${ip},MAP app.example ${ip}`],
  })
  ctxs.push(ctx)
  let [sw] = ctx.serviceWorkers()
  if (!sw) sw = await ctx.waitForEvent('serviceworker')
  const id = sw.url().split('/')[2]!
  await sw.evaluate(async (v) => { await (globalThis as { chrome: { storage: { local: { set(x: unknown): Promise<void> } } } }).chrome.storage.local.set({ link: v }) }, { origin: h.url, token: link.token, linkId: link.linkId, user: link.user, team: link.team, teamHosts: link.teamHosts, label: name })
  // the popup wakes the worker, which connects with the link
  const p = await ctx.newPage()
  await p.goto(`chrome-extension://${id}/popup.html`)
  return { ctx, id }
}

async function online(n: number) {
  for (let i = 0; i < 150; i++) {
    const l = await h.api('alice').call(API.chromeLinks, {})
    if (l.links.filter((x) => x.online).length >= n) return
    await Bun.sleep(100)
  }
  throw new Error('profiles did not come online')
}

async function ask(content: string): Promise<{ turnId: string; said: () => Promise<string> }> {
  const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const r = await h.api('alice', { window: 'win-web-histe1', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  return { turnId: r.turnId, said: async () => (await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 120_000)).data.message.content as string }
}

beforeAll(async () => {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
  h = await startHarness({ name: 'chrome-history-e2e', askUserTimeoutMs: 20_000 })
  site = Bun.serve({ port: 0, hostname: '0.0.0.0', fetch: (req) => { const k = new URL(req.url).pathname.slice(1); return new Response(`<!doctype html><title>${TITLES[k] ?? 'Home'}</title><h1>${k}</h1>`, { headers: { 'content-type': 'text/html; charset=utf-8' } }) } })
  const ip = lanIp()
  // the build with history and sessions already allowed (what the person's Allow gives)
  const allowed = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-hist-dist-'))
  dirs.push(allowed)
  fs.cpSync(DIST, allowed, { recursive: true })
  const m = JSON.parse(fs.readFileSync(path.join(allowed, 'manifest.json'), 'utf8')) as { permissions: string[]; optional_permissions: string[] }
  m.permissions.push('history', 'sessions')
  m.optional_permissions = m.optional_permissions.filter((p) => p !== 'history' && p !== 'sessions')
  fs.writeFileSync(path.join(allowed, 'manifest.json'), JSON.stringify(m))
  win = await h.ws('alice', { windowId: 'win-web-histe1' })
  await win.next('hello')
  granted = await profile('Work', allowed, ip)
  asking = await profile('Home', DIST, ip)
  await online(2)
  // the person's own browsing in the Work profile: the history to search
  const tab: Page = await granted.ctx.newPage()
  const port = site.port
  for (const u of [`http://docs.example:${port}/pricing`, `http://www.mybank.example:${port}/bank`, `http://app.example:${port}/reset?token=Zx81kQ&lang=ko`, `http://docs.example:${port}/quote`]) {
    await tab.goto(u)
    await Bun.sleep(150)
  }
  await tab.close()
})

afterAll(async () => {
  for (const c of ctxs) await c.close().catch(() => {})
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
  win?.close(); site?.stop(true)
  await h?.close()
})

test('the Work profile\'s history: the pages that match, newest first, no banking page, no secret in an address', async () => {
  // the person said Always allow once already (Trina's one question; docs/decisions/20261215-history-one-ask-all-profiles.md)
  h.ctx.db.query('INSERT OR IGNORE INTO user_chrome_history_yes (user_id, created_at) VALUES (?, ?)').run('alice', new Date().toISOString())
  const t = await ask(lines({ tool: 'search_browser_history', args: { query: '견적', when: 'today', profile: 'Work' } }))
  const said = await t.said()
  if (process.env.E2E_DEBUG) console.log(said)
  expect(said).toContain('Browsing history of the profile "Work"')
  const quote = said.indexOf('"Q4 견적서 Acme" http://docs.example:'), reset = said.indexOf('"Reset 견적 link" http://app.example:')
  expect(quote).toBeGreaterThan(-1)
  expect(reset).toBeGreaterThan(quote)
  expect(said).toContain('/reset?token=…&lang=ko')
  expect(said).not.toContain('Zx81kQ')
  expect(said).not.toContain('mybank')
  expect(said).not.toContain('Figma pricing')
  expect(said).toContain('pages are never listed')
})

test('every page of today without words, and the step says what was searched', async () => {
  const t = await ask(lines({ tool: 'search_browser_history', args: { query: '', when: 'today', profile: 'Work', max_results: 10 } }))
  const said = await t.said()
  expect(said).toContain('Figma pricing plans')
  expect(said).toContain('Q4 견적서 Acme')
})

test('the Home profile as shipped: the first search opens the window that asks; Don\'t allow tells the AI no', async () => {
  // no yes yet: Trina's one question opens (Chrome's own prompt would follow its Always allow)
  h.ctx.db.query('DELETE FROM user_chrome_history_yes WHERE user_id = ?').run('alice')
  const t = await ask(lines({ tool: 'search_browser_history', args: { query: 'anything', profile: 'Home' } }))
  let page: Page | undefined
  for (let i = 0; i < 100 && !page; i++) {
    page = asking.ctx.pages().find((p) => p.url().startsWith(`chrome-extension://${asking.id}/history.html`))
    if (!page) await Bun.sleep(100)
  }
  expect(page).toBeTruthy()
  await page!.waitForSelector('[data-testid=history-no]')
  const body = await page!.locator('main').innerText()
  expect(body).toContain('history')
  expect(body).toContain('Banking, payment and account-security pages are left out')
  await page!.locator('[data-testid=history-no]').click()
  const said = await t.said()
  expect(said).toContain('The user did not allow history search')
})
