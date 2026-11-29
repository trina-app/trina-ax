// End to end: the three root causes of the 2026-11-29 benchmark (docs/AGENTS/plan/20261129-0226-chrome-bench-root-causes.md),
// with the real server and the unpacked extension in a throwaway Chromium profile, the MCP browser tools called
// directly (no AI). 1) A finished MCP session's task window closes by itself and many sessions in a row never find the
// profile busy. 2) The saved public pages (tests/fixtures/public-pages) are read and photographed: no key screen.
// 3) A batch that needs a site nobody allowed goes on from that step after the person allows it, in one answer.
// Run: bun chrome-extension/build.ts && bun test ./tests/e2e/chrome-bench-fixes.test.ts (needs Playwright's Chromium:
// `bunx playwright install chromium` in tests/).
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext } from '@playwright/test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { remoteOAuthOf, type RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { remoteToolsOf } from '../../server/src/connectors/remote-mcp/tools'
import { BROWSER_WAIT, MCP_RUN_IDLE, remoteBrowserOf } from '../../server/src/connectors/remote-mcp/browser'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'

setDefaultTimeout(180_000)
const DIST = path.join(import.meta.dir, '..', '..', 'chrome-extension', 'dist')
const PUBLIC = path.join(import.meta.dir, '..', 'fixtures', 'public-pages')
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const SITE = 'shop.example', OTHER = 'news.example'

function lanIp(): string {
  for (const l of Object.values(os.networkInterfaces())) for (const a of l ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
  throw new Error('no LAN address')
}

let h: Harness, oauth: RemoteOAuth, ctx: BrowserContext, dir = '', site: ReturnType<typeof Bun.serve>, port = 0, linkId = ''
let answering = true
const hits: string[] = []
const url = (host: string, p: string) => `http://${host}:${port}/${p}`
const kit = () => mcpBrowserKit(() => h, () => oauth)
const tool = (token: string, name: string, args: unknown, session: string) => remoteToolsOf(h.ctx).browser(token, name, args, undefined, session)
const textOf = (r: { content: { type: string; text?: string }[] }) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
/** the task windows open in the profile now (its own popup page is not one) */
const taskPages = () => ctx.pages().filter((p) => p.url().includes(`:${port}/`))

beforeAll(async () => {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
  h = await startHarness({ name: 'chrome-bench-fixes', askUserTimeoutMs: 20_000 })
  oauth = remoteOAuthOf(h.ctx, { origin: 'https://team.example' })
  BROWSER_WAIT.noticeMs = 20_000
  site = Bun.serve({ port: 0, hostname: '0.0.0.0', fetch: (req) => {
    const name = new URL(req.url).pathname.slice(1)
    hits.push('/' + name)
    const f = path.join(PUBLIC, `${name}.html`)
    const body = /^[a-z-]+$/.test(name) && fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : `<!doctype html><title>${name || 'home'}</title><h1>Page ${name || 'home'}</h1><p>plain text</p>`
    return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  } })
  port = site.port!
  const ip = lanIp()
  const verifier = secret()
  const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'chrome-extension://e2e' }, body: JSON.stringify({ code, verifier, label: 'Bench', version: '0.1.0' }) })
  const link = await r.json() as { token: string; linkId: string; user: unknown; team: unknown; teamHosts: string[] }
  linkId = link.linkId
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-bench-fixes-'))
  ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--host-resolver-rules=MAP ${SITE} ${ip},MAP ${OTHER} ${ip}`] })
  let [sw] = ctx.serviceWorkers()
  if (!sw) sw = await ctx.waitForEvent('serviceworker')
  const id = sw.url().split('/')[2]!
  await sw.evaluate(async (v) => { await (globalThis as { chrome: { storage: { local: { set(x: unknown): Promise<void> } } } }).chrome.storage.local.set({ link: v }) }, { origin: h.url, token: link.token, linkId: link.linkId, user: link.user, team: link.team, teamHosts: link.teamHosts, label: 'Bench' })
  await (await ctx.newPage()).goto(`chrome-extension://${id}/popup.html`)
  for (let i = 0; i < 150; i++) { const l = await h.api('alice').call(API.chromeLinks, {}); if (l.links.some((x) => x.online)) break; await Bun.sleep(100) }
  // the test site is on this computer's LAN address: an office address the person allowed, a site of this profile
  h.rt().grantSite('alice', SITE)
  // the other site: an office address the person allowed too, but not a site of this profile yet (the ask is the site's)
  h.rt().grantSite('alice', OTHER)
  h.ctx.db.query('INSERT OR IGNORE INTO chrome_link_sites (link_id, site, created_at) VALUES (?, ?, ?)').run(linkId, SITE, new Date().toISOString())
  // the person answers every ask on the Trina page (Always), as one who wants the task done
  const asks = (remoteBrowserOf(h.ctx).asks as unknown as { asks: Map<string, unknown> }).asks
  ;(async () => {
    const seen = new Set<string>()
    while (answering) {
      for (const id of [...asks.keys()]) { if (seen.has(id)) continue; seen.add(id); await h.req('alice', `/api/chrome/asks/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'always' }) }) }
      await Bun.sleep(100)
    }
  })()
})
afterAll(async () => {
  answering = false
  await ctx?.close().catch(() => {})
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
  site?.stop(true)
  await h?.close()
})

test('a finished session\'s window closes by itself; eight sessions in a row never find the profile busy', async () => {
  const before = { ...MCP_RUN_IDLE }
  MCP_RUN_IDLE.ms = 800; MCP_RUN_IDLE.closeMs = 1500
  try {
    const c = kit().connect('alice', true, 'Claude Code')
    expect(textOf(await tool(c.token, 'navigate', { url: url(SITE, 'first') }, 'tax_mcp_s_first'))).toContain('Navigated')
    expect(taskPages().length).toBe(1)
    for (let i = 0; i < 60 && taskPages().length; i++) await Bun.sleep(100)
    expect(taskPages().length).toBe(0)
    // like the benchmark: three apps at a time, each a new connection and session, back to back (the profile keeps 4)
    const errors: string[] = []
    const one = async (n: number) => {
      const k = kit().connect('alice', true, `App ${n}`)
      const r = await tool(k.token, 'navigate', { url: url(SITE, `run${n}`) }, `tax_mcp_s_run${n}`)
      if (r.isError) errors.push(textOf(r))
      await Bun.sleep(300)
    }
    for (let i = 0; i < 8; i += 3) await Promise.all([i, i + 1, i + 2].filter((n) => n < 8).map(one))
    expect(errors).toEqual([])
  } finally { Object.assign(MCP_RUN_IDLE, before) }
})

test('the saved public pages are read and photographed: their hidden tokens are hidden, no key screen', async () => {
  const c = kit().connect('alice', true, 'Claude Code')
  for (const name of ['cookpad-search', 'stubhub-home']) {
    const r = await tool(c.token, 'browser_batch', { actions: [{ name: 'navigate', input: { url: url(SITE, name) } }, { name: 'computer', input: { action: 'screenshot' } }] }, `tax_mcp_s_${name}`)
    const t = textOf(r)
    expect({ name, error: r.isError ?? false, images: r.content.filter((x) => x.type === 'image').length, keyScreen: t.includes('shows a key') }).toEqual({ name, error: false, images: 1, keyScreen: false })
    const page = textOf(await tool(c.token, 'read_page', { filter: 'all' }, `tax_mcp_s_${name}`))
    expect(page).toContain('type=hidden value="[hidden key]')
    expect(page).not.toContain('shows a key')
  }
})

test('a batch that needs a site nobody allowed goes on from that step once allowed, in one answer', async () => {
  const c = kit().connect('alice', true, 'Claude Code')
  const r = await tool(c.token, 'browser_batch', { actions: [{ name: 'navigate', input: { url: url(SITE, 'start') } }, { name: 'navigate', input: { url: url(OTHER, 'later') } }, { name: 'get_page_text', input: {} }] }, 'tax_mcp_s_resume')
  const t = textOf(r)
  expect(r.isError ?? false).toBe(false)
  for (const line of ['[1/3] navigate:', '[2/3] navigate:', '[3/3] get_page_text:', 'Page later']) expect(t).toContain(line)
  expect(t).not.toContain('run the remaining steps again')
  // the first step ran once, not again after the allow
  expect(hits.filter((x) => x === '/start')).toEqual(['/start'])
})
