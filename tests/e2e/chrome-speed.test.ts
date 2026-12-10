// End to end: the speed of Trina in Chrome over MCP (docs/AGENTS/plan/20261129-0526-chrome-mcp-speed.md), with the
// real server and the unpacked extension in a throwaway Chromium profile, the MCP browser tools called directly (no
// AI). 1) An action waits for what it started (content filled in later, a page it opened) and says where the page went,
// so no wait or screenshot step is needed. 2) wait ends once the page is ready. 3) A bot check page that lets the
// browser through by itself is waited out by navigate. 4) Reads carry no fixed delay. 5) Many sessions at once and back
// to back never find the profile busy: a session between calls holds no window.
// Run: bun chrome-extension/build.ts && bun test ./tests/e2e/chrome-speed.test.ts (needs Playwright's Chromium:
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
import { BROWSER_WAIT, MCP_RUN_IDLE, remoteBrowserOf, RUNS_PER_CONNECTION } from '../../server/src/connectors/remote-mcp/browser'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'

setDefaultTimeout(180_000)
const DIST = path.join(import.meta.dir, '..', '..', 'chrome-extension', 'dist')
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const SITE = 'shop.example', OTHER = 'news.example'
const MENU = '<nav aria-label="Site"><input type="search" aria-label="Search the shop">' + Array.from({ length: 8 }, (_, i) => `<a href="/m${i}">Menu link ${i}</a>`).join('') + '</nav>'
/** the test site's pages: a button that fills in results later, a link to another page, a bot check page that lets the
 * browser through after a few seconds */
const PAGES: Record<string, string> = {
  later: '<!doctype html><title>Later</title><button id="go" onclick="fetch(\'/slow\').then((r) => r.text()).then((t) => { const p = document.createElement(\'p\'); p.textContent = t; document.body.append(p) })">Search</button>',
  links: '<!doctype html><title>Links</title><a id="next" href="#" onclick="history.pushState({}, \'\', \'/second\'); document.title = \'Second\'; return false">Second page</a>',
  check: '<!doctype html><title>Just a moment...</title><p>Performing security verification</p><script>setTimeout(() => location.replace(\'/passed\'), 3000)</script>',
  stuck: '<!doctype html><title>Just a moment...</title><p>Performing security verification</p>',
  // results that take longer than the page's DOM quiet (2.5 s): the action waits for the request it started
  slower: '<!doctype html><title>Slower</title><button id="go" onclick="fetch(\'/slow2\').then((r) => r.text()).then((t) => { const p = document.createElement(\'p\'); p.textContent = t; document.body.append(p) })">Search</button>',
  // what read_page shows (docs/AGENTS/plan/20261129-0844-browser-read-verify.md): hidden menus left out, a drawn
  // aria-hidden slide kept, a select's chosen text, a same-origin frame read in place, a closed <details> body left out
  outline: '<!doctype html><title>Outline</title><nav style="display:none"><a href="/m1">Hidden menu item</a></nav>' +
    '<div aria-hidden="true"><p>Other slide text</p></div><div style="visibility:hidden"><p>Invisible box</p><p style="visibility:visible">Shown inside invisible</p></div>' +
    '<label>Sort <select><option value="r">Relevance</option><option value="p" selected>Price: low to high</option></select></label>' +
    '<details><summary>More filters</summary><p>Folded filter</p></details><p>' + 'Long paragraph '.repeat(30) + 'end of paragraph</p>' +
    '<iframe src="/framed" title="Framed"></iframe>',
  // the change list after an action on the same page, and a menu the session already got folded on the next page
  delta: '<!doctype html><title>Delta</title>' + MENU + '<main><button id="go" onclick="document.getElementById(\'st\').textContent = \'Filter applied: 3 left\'">Apply filter</button><p id="st">No filter</p><ul>' +
    Array.from({ length: 40 }, (_, i) => `<li>Product number ${i}</li>`).join('') + '</ul></main>',
  delta2: '<!doctype html><title>Delta two</title>' + MENU + '<main><h1>Second page</h1></main>',
  framed: '<!doctype html><title>Framed</title><p>Text inside the frame</p><button onclick="this.textContent = \'Frame button pressed\'">Frame button</button>',
}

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
  h = await startHarness({ name: 'chrome-speed', askUserTimeoutMs: 20_000 })
  oauth = remoteOAuthOf(h.ctx, { origin: 'https://team.example' })
  BROWSER_WAIT.noticeMs = 20_000
  site = Bun.serve({ port: 0, hostname: '0.0.0.0', fetch: async (req) => {
    const name = new URL(req.url).pathname.slice(1)
    hits.push('/' + name)
    // the search results, a moment later
    if (name === 'slow') { await Bun.sleep(700); return new Response('Results are in') }
    if (name === 'slow2') { await Bun.sleep(2500); return new Response('Slow results are in') }
    return new Response(PAGES[name] ?? `<!doctype html><title>${name || 'home'}</title><h1>Page ${name || 'home'}</h1><p>plain text</p>`, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  } })
  port = site.port!
  const ip = lanIp()
  const verifier = secret()
  const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'chrome-extension://e2e' }, body: JSON.stringify({ code, verifier, label: 'Bench', version: '0.1.0' }) })
  const link = await r.json() as { token: string; linkId: string; user: unknown; team: unknown; teamHosts: string[] }
  linkId = link.linkId
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-speed-'))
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
  // the person answers every ask on the Trina page (Always), as one who wants the task done (none is expected here)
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

const textOf2 = textOf
const run = async (token: string, session: string, name: string, args: unknown) => {
  const t0 = performance.now()
  const r = await tool(token, name, args, session)
  return { r, t: textOf2(r), ms: performance.now() - t0 }
}

test('an action waits for what it started and says where the page went: no wait or screenshot step needed', async () => {
  const c = kit().connect('alice', true, 'Claude Code')
  const s = 'tax_mcp_s_settle'
  expect((await run(c.token, s, 'navigate', { url: url(SITE, 'later') })).t).toContain('Later')
  const ref = /\[(ref_\d+)\]/.exec((await run(c.token, s, 'find', { query: 'Search' })).t)![1]
  const click = await run(c.token, s, 'computer', { action: 'left_click', ref })
  expect(click.r.isError ?? false).toBe(false)
  // the results came 700 ms after the click: the click's answer waited for them
  expect((await run(c.token, s, 'get_page_text', {})).t).toContain('Results are in')
  expect(click.ms).toBeLessThan(3000)
  await run(c.token, s, 'navigate', { url: url(SITE, 'links') })
  const link = /\[(ref_\d+)\]/.exec((await run(c.token, s, 'find', { query: 'Second' })).t)![1]
  const moved = await run(c.token, s, 'computer', { action: 'left_click', ref: link })
  expect(moved.t).toContain(`The page is now ${url(SITE, 'second')} — Second`)
})

// one connection for the two outline tests (a connection per test would reach the OAuth rate limit of the last test)
let outlineApp: ReturnType<ReturnType<typeof kit>['connect']> | undefined
const outlineConn = () => (outlineApp ??= kit().connect('alice', true, 'Claude Code'))

test('an action and navigate end with the page outline; an action waits for the request it started', async () => {
  const c = outlineConn()
  const s = 'tax_mcp_s_outline'
  const nav = await run(c.token, s, 'navigate', { url: url(SITE, 'slower') })
  expect(nav.t).toContain('The page now (outline as read_page gives it')
  expect(nav.t).toMatch(/button "Search" \[ref_\d+\]/)
  const ref = /button "Search" \[(ref_\d+)\]/.exec(nav.t)![1]
  const click = await run(c.token, s, 'computer', { action: 'left_click', ref })
  // the results came 2.5 s after the click: the click waited for the request and its result shows them
  expect(click.t).toContain('Slow results are in')
  expect(click.ms).toBeLessThan(7000)
  // a batch: the outline once, after its last action
  const b = await run(c.token, s, 'browser_batch', { actions: [{ name: 'navigate', input: { url: url(SITE, 'later') } }, { name: 'find', input: { query: 'Search' } }, { name: 'navigate', input: { url: url(SITE, 'links') } }] })
  expect(b.t.split('The page now (outline').length - 1).toBe(1)
  expect(b.t.lastIndexOf('The page now (outline')).toBeGreaterThan(b.t.indexOf('[3/3]'))
})

test('on the same page an action returns only what changed; a menu already shown is one line on the next page', async () => {
  const c = outlineConn()
  const s = 'tax_mcp_s_delta'
  const nav = await run(c.token, s, 'navigate', { url: url(SITE, 'delta') })
  expect(nav.t).toContain('Product number 39')
  expect(nav.t).toContain('Menu link 7')
  const ref = /button "Apply filter" \[(ref_\d+)\]/.exec(nav.t)![1]
  const click = await run(c.token, s, 'computer', { action: 'left_click', ref })
  expect(click.t).toContain('only the parts that changed')
  expect(click.t).toContain('Filter applied: 3 left')
  expect(click.t).not.toContain('Product number 39')
  expect(click.t).not.toContain('Menu link 7')
  // the next page of the site: its menu is one line with its ref, its search field stays
  const next = await run(c.token, s, 'navigate', { url: url(SITE, 'delta2') })
  expect(next.t).toContain('Second page')
  expect(next.t).toMatch(/navigation "Site" \[ref_\d+\] \(the same as on an earlier page/)
  expect(next.t).toContain('searchbox "Search the shop"')
  expect(next.t).not.toContain('Menu link 7')
  // read_page still lists everything
  expect((await run(c.token, s, 'read_page', {})).t).toContain('Menu link 7')
})

test('read_page shows what the page shows: no hidden menus, a select\'s chosen text, same-origin frames, whole paragraphs', async () => {
  const c = outlineConn()
  const s = 'tax_mcp_s_tree'
  await run(c.token, s, 'navigate', { url: url(SITE, 'outline') })
  // the frame loads on its own: read until it is in (3 s at most)
  let t = ''
  for (let i = 0; i < 30 && !t.includes('Text inside the frame'); i++) { t = (await run(c.token, s, 'read_page', {})).t; if (!t.includes('Text inside the frame')) await Bun.sleep(100) }
  expect(t).not.toContain('Hidden menu item')
  expect(t).not.toContain('Invisible box')
  expect(t).not.toContain('Folded filter')
  expect(t).not.toContain('(hidden)')
  for (const shown of ['Other slide text', 'Shown inside invisible', 'value="Price: low to high"', 'More filters', 'end of paragraph', 'Text inside the frame']) expect(t).toContain(shown)
  // a ref inside the frame is clicked where it is drawn (its box is in the frame's own viewport)
  const ref = /button "Frame button" \[(ref_\d+)\]/.exec(t)![1]
  expect((await run(c.token, s, 'computer', { action: 'left_click', ref })).t).toContain('Frame button pressed')
  // the key check's read still sees what is not shown, marked
  const all = (await run(c.token, s, 'read_page', { include_hidden: true })).t
  expect(all).toMatch(/Hidden menu item.*\(hidden\)/)
  expect(all).toContain('Folded filter')
})

test('wait ends once the page is ready; reads carry no fixed delay', async () => {
  const c = kit().connect('alice', true, 'Claude Code')
  const s = 'tax_mcp_s_wait'
  await run(c.token, s, 'navigate', { url: url(SITE, 'quiet') })
  const w = await run(c.token, s, 'computer', { action: 'wait', duration: 10 })
  expect(w.t).toContain('the page had loaded and stopped changing')
  expect(w.ms).toBeLessThan(4000)
  const reads: number[] = []
  for (let i = 0; i < 5; i++) reads.push((await run(c.token, s, 'read_page', { filter: 'interactive' })).ms)
  expect(reads.sort((a, b) => a - b)[2]!).toBeLessThan(250)
})

test('navigate waits out a bot check page that lets the browser through; one that does not is said plainly', async () => {
  const c = kit().connect('alice', true, 'Claude Code')
  const passed = await run(c.token, 'tax_mcp_s_check', 'navigate', { url: url(SITE, 'check') })
  expect(passed.t).toContain(`${url(SITE, 'passed')} — passed`)
  expect(passed.t).toContain('The site showed a bot check first')
  const stuck = await run(c.token, 'tax_mcp_s_stuck', 'navigate', { url: url(SITE, 'stuck') })
  expect(stuck.t).toContain('still shows its bot check')
  expect(stuck.t).toContain('Do not click it')
}, 60_000)

test('many sessions at once and back to back never find the profile busy: a finished session gives its window up', async () => {
  const errors: string[] = []
  const slow: number[] = []
  // the server says a session finished after a moment without a call (60 s in production), so its window goes at once
  const before = { ...MCP_RUN_IDLE }
  MCP_RUN_IDLE.ms = 500; MCP_RUN_IDLE.closeMs = 60_000
  try {
  // like the benchmark: apps that never end their session, RUNS_PER_CONNECTION at a time, three rounds
  for (let round = 0; round < 3; round++) {
    await Promise.all(Array.from({ length: RUNS_PER_CONNECTION }, async (_, i) => {
      const k = kit().connect('alice', true, `App ${round}-${i}`)
      const s = `tax_mcp_s_many${round}_${i}`
      for (const [name, args] of [['navigate', { url: url(SITE, `r${round}p${i}`) }], ['get_page_text', {}]] as const) {
        const r = await run(k.token, s, name, args)
        if (r.r.isError) errors.push(r.t)
        slow.push(r.ms)
      }
    }))
    await Bun.sleep(700)
  }
  } finally { Object.assign(MCP_RUN_IDLE, before) }
  expect(errors).toEqual([])
  expect(Math.max(...slow)).toBeLessThan(10_000)
  // the profile keeps its windows bounded: at most the extension's 8
  expect(taskPages().length).toBeLessThanOrEqual(8)
}, 120_000)
