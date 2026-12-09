// End to end: the AI's tab says whose it is in its title, "[Trina|treesoop] <title>" (chrome-extension/src/title-mark.ts;
// plan docs/AGENTS/plan/20261209-0806-chrome-trina-title-prefix.md), with the real server and the unpacked extension in a
// throwaway Chromium profile, the MCP browser tools called directly (no AI). A page that rewrites its own title on a
// timer keeps one mark, also after the debugger let go and came back; the AI reads the title without it; a tab taken
// out of the run's group gets its real title back and keeps it. The wake window's mark comes from the worker.
// Run: bun chrome-extension/build.ts && bun test ./tests/e2e/chrome-title-mark.test.ts (needs Playwright's Chromium:
// `bunx playwright install chromium` in tests/).
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Page, type Worker } from '@playwright/test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { remoteOAuthOf, type RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { remoteToolsOf } from '../../server/src/connectors/remote-mcp/tools'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'
import { MARK_BRAND } from '../../chrome-extension/src/title-mark'

setDefaultTimeout(180_000)
const DIST = path.join(import.meta.dir, '..', '..', 'chrome-extension', 'dist')
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const SITE = 'shop.example'
const LABEL = 'treesoop'
const MARK = `[${MARK_BRAND}|${LABEL}] `
/** where screenshots go (a folder given by the person running it), else nowhere */
const SHOTS = process.env.TITLE_MARK_SHOTS ?? ''

function lanIp(): string {
  for (const l of Object.values(os.networkInterfaces())) for (const a of l ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
  throw new Error('no LAN address')
}

let h: Harness, oauth: RemoteOAuth, ctx: BrowserContext, sw: Worker, extId = '', dir = '', site: ReturnType<typeof Bun.serve>, port = 0, linkId = ''
const url = (p: string) => `http://${SITE}:${port}/${p}`
const kit = () => mcpBrowserKit(() => h, () => oauth)
const tool = (token: string, name: string, args: unknown, session: string) => remoteToolsOf(h.ctx).browser(token, name, args, undefined, session)
const textOf = (r: { content: { type: string; text?: string }[] }) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
const pageAt = (p: string) => ctx.pages().find((x) => x.url().endsWith(`:${port}/${p}`))
/** the titles a page shows over `ms` (its own timer rewrites it every 200 ms) */
async function titlesOver(p: Page, ms: number): Promise<string[]> {
  const out: string[] = []
  for (const end = Date.now() + ms; Date.now() < end;) { out.push(await p.title()); await Bun.sleep(150) }
  return out
}
/** the tab id of a page (the debugger's target list: the extension has no "tabs" permission) */
/** headed run with TITLE_MARK_SHOTS=<folder>: the task window, and Chrome's Window menu open over it (macOS; the menu
 * needs the accessibility permission, else only the window) */
async function shoot(p: Page) {
  const tabId = await tabIdOf(p.url())
  const w = await sw.evaluate(async (id) => { const t = await chrome.tabs.get(id); await chrome.windows.update(t.windowId, { focused: true, state: 'normal' }); const g = (await chrome.windows.get(t.windowId)) as unknown as { left?: number; top?: number; width?: number; height?: number }; return { left: g.left ?? 0, top: g.top ?? 0, width: g.width ?? 900, height: g.height ?? 480 } }, tabId)
  await Bun.sleep(800)
  const region = `-R0,0,${w.left + w.width + 360},${w.top + w.height + 20}`
  Bun.spawnSync(['screencapture', '-x', region, path.join(SHOTS, 'task-tab-marked.png')])
  Bun.spawnSync(['osascript', '-e', 'tell application "System Events" to tell (first process whose frontmost is true) to click menu bar item "Window" of menu bar 1'])
  await Bun.sleep(800)
  Bun.spawnSync(['screencapture', '-x', region, path.join(SHOTS, 'task-window-menu.png')])
  Bun.spawnSync(['osascript', '-e', 'tell application "System Events" to key code 53'])
}
const tabIdOf = (u: string) => sw.evaluate(async (u) => (await chrome.debugger.getTargets()).find((t) => t.type === 'page' && t.url === u)?.tabId ?? -1, u)

beforeAll(async () => {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
  h = await startHarness({ name: 'chrome-title-mark', askUserTimeoutMs: 20_000 })
  oauth = remoteOAuthOf(h.ctx, { origin: 'https://team.example' })
  site = Bun.serve({ port: 0, hostname: '0.0.0.0', fetch: (req) => {
    const name = new URL(req.url).pathname.slice(1)
    // a page that rewrites its own title, as Gmail and Notion do
    const body = name === 'ticker'
      ? '<!doctype html><title>나무숲 회신 | Notion</title><h1>Ticker</h1><script>let n = 0; setInterval(() => { document.title = `나무숲 회신 (${++n}) | Notion` }, 200)</script>'
      : `<!doctype html><title>${name || 'home'}</title><h1>Page ${name || 'home'}</h1>`
    return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  } })
  port = site.port!
  const ip = lanIp()
  const verifier = secret()
  const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'chrome-extension://e2e' }, body: JSON.stringify({ code, verifier, label: LABEL, version: '0.1.0' }) })
  const link = await r.json() as { token: string; linkId: string; user: unknown; team: unknown; teamHosts: string[] }
  linkId = link.linkId
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-title-mark-'))
  ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: !SHOTS, args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--host-resolver-rules=MAP ${SITE} ${ip}`] })
  sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker')
  extId = sw.url().split('/')[2]!
  await sw.evaluate(async (v) => { await chrome.storage.local.set({ link: v }) }, { origin: h.url, token: link.token, linkId: link.linkId, user: link.user, team: link.team, teamHosts: link.teamHosts, label: LABEL })
  await (await ctx.newPage()).goto(`chrome-extension://${extId}/popup.html`)
  for (let i = 0; i < 150; i++) { const l = await h.api('alice').call(API.chromeLinks, {}); if (l.links.some((x) => x.online)) break; await Bun.sleep(100) }
  h.rt().grantSite('alice', SITE)
  h.ctx.db.query('INSERT OR IGNORE INTO chrome_link_sites (link_id, site, created_at) VALUES (?, ?, ?)').run(linkId, SITE, new Date().toISOString())
})
afterAll(async () => {
  await ctx?.close().catch(() => {})
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
  site?.stop(true)
  await h?.close()
})

test('a run tab keeps one mark while the site rewrites its title; the AI reads the title without it; out of the group it is restored', async () => {
  const c = kit().connect('alice', true, 'Claude Code')
  const s = 'tax_mcp_s_title'
  const nav = await tool(c.token, 'navigate', { url: url('ticker') }, s)
  expect(textOf(nav)).toContain('Navigated')
  // the AI's result: the page's own title, no mark
  expect(textOf(nav)).not.toContain(`[${MARK_BRAND}`)
  const p = pageAt('ticker')!
  expect(p).toBeTruthy()
  // the site rewrites its title five times a second: the mark stays in front, once
  for (let i = 0; i < 40 && !(await p.title()).startsWith(MARK); i++) await Bun.sleep(100)
  const seen = await titlesOver(p, 2000)
  expect(seen.every((t) => t.startsWith(MARK) && t.indexOf(`[${MARK_BRAND}`, 1) === -1)).toBe(true)
  expect(new Set(seen).size).toBeGreaterThan(3) // the site really kept changing it
  if (SHOTS) await shoot(p)

  // read_page names the page by its title: the real one (javascript_tool is not offered over MCP; its result is
  // stripped in toResult, unit-tested)
  const read = textOf(await tool(c.token, 'read_page', { filter: 'all' }, s))
  expect(read).toContain('나무숲 회신')
  expect(read).not.toContain(`[${MARK_BRAND}`)

  // a new document in the tab (a navigation) is marked again
  expect(textOf(await tool(c.token, 'navigate', { url: url('ticker') }, s))).toContain('Navigated')
  for (let i = 0; i < 40 && !(await p.title()).startsWith(MARK); i++) await Bun.sleep(100)
  expect((await p.title()).startsWith(MARK)).toBe(true)

  // the debugger lets go after a minute without calls: the page keeps its mark; the next call comes back without a
  // second one
  const tabId = await tabIdOf(p.url())
  expect(tabId).toBeGreaterThan(0)
  // tabs.ts IDLE_DETACH_MS (60 s); Playwright's own debugger session hides whether the extension's went, so the time
  // is waited out
  await Bun.sleep(65_000)
  const afterDetach = await titlesOver(p, 1200)
  expect(afterDetach.every((t) => t.startsWith(MARK))).toBe(true)
  const text = textOf(await tool(c.token, 'get_page_text', {}, s))
  expect(text).not.toContain(`[${MARK_BRAND}`)
  const again = await titlesOver(p, 1200)
  expect(again.every((t) => t.startsWith(MARK) && t.indexOf(`[${MARK_BRAND}`, 1) === -1)).toBe(true)

  // the tab leaves the run's group: its real title is back, and the site's next titles stay unmarked
  await sw.evaluate(async (id) => { await chrome.tabs.ungroup(id) }, tabId)
  for (let i = 0; i < 40 && (await p.title()).includes(`[${MARK_BRAND}`); i++) await Bun.sleep(100)
  const restored = await titlesOver(p, 1500)
  expect(restored.every((t) => t.startsWith('나무숲 회신') && !t.includes(`[${MARK_BRAND}`))).toBe(true)
})

test('the wake window: the worker gives this profile\'s mark', async () => {
  const popup = ctx.pages().find((x) => x.url().includes('/popup.html'))!
  const mark = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'titleMark' }))
  expect(mark).toBe(MARK)
})
