// End to end: the extension's own Connect never takes an arbitrary site as the team (decision
// 20261201-extension-team-address; the owner's 0.9.3 report: Connect on a Google tab opened google.com/connect-chrome,
// a 404). The real server (a team) and the unpacked extension in Chromium; a fake website that redirects /api/health as
// most websites do. The popup opened on the website's tab offers no "Connect to <site>", shows the "Team address" field,
// and a typed website address opens no tab and says it is not a team; on the team's tab the popup offers the team, and
// its Connect opens the team's Connect page and links once the page hands back a code.
// Chrome's prompt for the address cannot be clicked from a test, nor the toolbar icon (whose click lets the popup read
// the address of the page in front, activeTab): the copy of the build allows http://localhost and 127.0.0.1 already
// (Chrome then answers the request without a prompt, and the popup reads the tab's address), as after Allow.
// Run: bun chrome-extension/build.ts && bun test ./tests/e2e/chrome-connect-team.test.ts (Playwright's Chromium).
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Page, type Worker } from '@playwright/test'
import { API } from '@mycel/shared/api'
import { MESSAGES } from '../../chrome-extension/src/messages'
import { startHarness, type Harness } from '../lib/b-harness'

setDefaultTimeout(180_000)
const DIST = path.join(import.meta.dir, '..', '..', 'chrome-extension', 'dist')
const SHOTS = process.env.E2E_SHOTS

let h: Harness
let site: ReturnType<typeof Bun.serve>
let ctx: BrowserContext
let sw: Worker
let id = ''
let dir = ''
let ext = ''
const siteUrl = () => `http://localhost:${site.port}`

beforeAll(async () => {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
  h = await startHarness({ name: 'chrome-connect-team' })
  // a website: a page, and /api/health redirects (naver.com → www.naver.com, mail.google.com → www.google.com)
  site = Bun.serve({ port: 0, fetch: (req) => new URL(req.url).pathname === '/api/health'
    ? new Response(null, { status: 301, headers: { location: `http://localhost:${site.port}/www/api/health` } })
    : new Response('<!doctype html><html lang="ko"><title>검색</title><h1>어떤 웹사이트</h1><p>여기는 팀이 아니에요. 그냥 웹사이트예요.</p>', { headers: { 'content-type': 'text/html' } }) })
  // the build, allowed http://localhost already (see above)
  ext = fs.mkdtempSync(path.join(os.tmpdir(), 'cct-ext-'))
  fs.cpSync(DIST, ext, { recursive: true })
  const m = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'))
  m.host_permissions = ['http://localhost/*', 'http://127.0.0.1/*']
  fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(m))
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cct-'))
  ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, locale: 'ko-KR', args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--lang=ko'] })
  ;[sw] = ctx.serviceWorkers()
  if (!sw) sw = await ctx.waitForEvent('serviceworker')
  id = sw.url().split('/')[2]!
  // Chrome's one-time ask to read the profile's Google account is a prompt too: answered before (no) in this profile
  await sw.evaluate(async () => { await (globalThis as unknown as { chrome: { storage: { local: { set(x: unknown): Promise<void> } } } }).chrome.storage.local.set({ emailAsked: true }) })
})
afterAll(async () => {
  await ctx?.close().catch(() => {})
  site?.stop(true)
  await h?.close()
  for (const d of [dir, ext]) if (d) fs.rmSync(d, { recursive: true, force: true })
})

/** The popup as the toolbar icon opens it on `front`: the popup page loads in a background tab of the same window, so
 * the page in front is `front` (chrome.tabs.query active + currentWindow), as when the person presses the icon. */
async function popupOn(front: Page): Promise<Page> {
  // the popup reads the page in front once, as it starts (activeTab: the tab and its address at the click)
  const p = await ctx.newPage()
  await p.goto(`chrome-extension://${id}/popup.html`)
  await front.bringToFront()
  // Chrome's own idea of the active tab follows a moment later
  const want = front.url()
  for (let i = 0; ; i++) {
    if (i === 100) throw new Error('the page did not come to the front')
    const active = await sw.evaluate(async () => (await (globalThis as unknown as { chrome: { tabs: { query(q: unknown): Promise<{ url?: string }[]> } } }).chrome.tabs.query({ active: true, currentWindow: true }))[0]?.url)
    if (active === want) break
    await Bun.sleep(100)
  }
  await p.reload({ waitUntil: 'commit' })
  // the popup reads the page in front once, as it starts: it stays behind until it rendered its first screen (and the
  // check of a team, at most 1.5 s before that), then comes forward to be read and clicked (a background tab does not
  // paint in headless Chromium)
  for (let i = 0; i < 100; i++) {
    if (await p.evaluate(() => !!document.querySelector('button.primary, #team-address')).catch(() => false)) break
    await Bun.sleep(100)
  }
  await p.bringToFront()
  await p.waitForSelector('h1')
  // nothing linked: the first screen is "Use with Claude Code or Codex" (its installer button); the team's Connect is the
  // link under it (docs/decisions/20261202-chrome-local-installer.md)
  const team = p.locator('button.link', { hasText: /Trina AX|team|팀/ }).last()
  if (await p.locator('[data-testid=local-download]').count()) await team.click()
  // the check of the page in front (at most 3 s) has finished when a Connect button or the address field shows
  await p.waitForSelector('button.primary:not([data-testid=local-download]), #team-address', { timeout: 10_000 })
  return p
}

const connectTabs = () => ctx.pages().filter((x) => x.url().includes('/connect-chrome'))

test('a website in front: no "Connect to <site>", the team address field; its typed address opens no tab and says it is not a team', async () => {
  const web = await ctx.newPage()
  await web.goto(siteUrl())
  const pop = await popupOn(web)
  expect(await pop.locator('button.primary').count()).toBe(0)
  // (the popup speaks the language of the page in front, else the browser's: Korean or English here)
  expect([MESSAGES.ko.teamAddress, MESSAGES.en.teamAddress]).toContain(await pop.locator('label[for="team-address"]').innerText())
  expect(await pop.locator('#team-address').getAttribute('placeholder')).toBe('yourteam.trina.app')
  expect(await pop.locator('body').innerText()).toMatch(/데스크톱 앱|desktop app/)
  if (SHOTS) {
    await pop.setViewportSize({ width: 320, height: 640 })
    await pop.screenshot({ path: path.join(SHOTS, 'no-team.png') })
    await pop.emulateMedia({ colorScheme: 'dark' })
    await pop.screenshot({ path: path.join(SHOTS, 'no-team-dark.png') })
    await pop.emulateMedia({ colorScheme: 'light' })
  }
  // a bad address: said at once, nothing opens
  await pop.locator('#team-address').fill('not an address')
  await pop.locator('form button[type="submit"]').click()
  await pop.waitForSelector('p.error')
  expect([MESSAGES.ko.badAddress, MESSAGES.en.badAddress]).toContain(await pop.locator('p.error').innerText())
  // the website's own address typed in: Chrome allows it (already allowed here), the check says it is not a team
  await pop.locator('#team-address').fill(siteUrl())
  await pop.locator('form button[type="submit"]').click()
  await pop.waitForFunction((t) => t.some((x) => document.body.innerText.includes(x)), [MESSAGES.ko.pairNotTeam, MESSAGES.en.pairNotTeam], { timeout: 15_000 })
  await Bun.sleep(500)
  expect(connectTabs()).toEqual([])
  if (SHOTS) await pop.screenshot({ path: path.join(SHOTS, 'not-team.png') })
  await pop.close()
  await web.close()
})

test('the team\'s page in front: the popup offers it; Connect opens the team\'s Connect page and links with its code', async () => {
  const team = await ctx.newPage()
  await team.goto(`${h.url}/api/health`)
  const pop = await popupOn(team)
  const host = new URL(h.url).host
  expect(await pop.locator('button.primary').innerText()).toContain(host)
  if (SHOTS) {
    await pop.setViewportSize({ width: 320, height: 640 })
    await pop.emulateMedia({ colorScheme: 'dark' })
    await pop.screenshot({ path: path.join(SHOTS, 'team-dark.png') })
  }
  await pop.locator('button.primary').click()
  const tab = await (async () => { for (let i = 0; i < 100; i++) { const t = connectTabs()[0]; if (t) return t; await Bun.sleep(100) } throw new Error('no Connect tab') })()
  const u = new URL(tab.url())
  expect(u.origin).toBe(h.url)
  expect(u.pathname).toBe('/connect-chrome')
  // the signed-in team page's part (web ConnectChrome.tsx): a code for the challenge, handed back in the address
  const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: u.searchParams.get('challenge')! } })
  await tab.goto(`${h.url}/connect-chrome/done#code=${code}`).catch(() => {})
  for (let i = 0; i < 100; i++) {
    const link = await sw.evaluate(async () => (await (globalThis as unknown as { chrome: { storage: { local: { get(k: string): Promise<Record<string, unknown>> } } } }).chrome.storage.local.get('link')).link as { origin?: string } | undefined)
    if (link?.origin === h.url) break
    if (i === 99) throw new Error('not linked')
    await Bun.sleep(100)
  }
  const links = (await h.api('alice').call(API.chromeLinks, {})).links
  expect(links.length).toBe(1)
})
