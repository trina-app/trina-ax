// End to end: the real server (scripted engine) and the unpacked extension in two Chromium profiles of one person
// (docs/decisions/20261128-trina-in-chrome.md). One answer switches profiles per call (`profile`), types and clicks on
// a local test page in each, each run gets its own window there, "Allow all sites in this profile" stops the site
// cards there, "모든 프로필에 적용" stops them in every profile (one linked later too), Stop in the popup ends the run, and
// Disconnect in Settings ends that profile's link only, and a typed bank-like address still gets the site card (TC-9607).
// Run: bun chrome-extension/build.ts && bun test ./tests/e2e/chrome-extension.test.ts (needs Playwright's Chromium:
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

/** this computer's LAN address: the test page is served there under a made-up name (not loopback, which the extension never opens) */
function lanIp(): string {
  for (const l of Object.values(os.networkInterfaces())) for (const a of l ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
  throw new Error('no LAN address')
}
let PORT_OF_SITE = 0
const PAGE = (who: string) => `<!doctype html><title>Shop ${who}</title><h1>Hello ${who}</h1>
<label>Name <input id=name></label><button id=go onclick="document.getElementById('out').textContent='ordered by '+document.getElementById('name').value">Order</button>
<p id=out>not yet</p><a id=away href="http://news.example:${PORT_OF_SITE}/news">News</a>
<a id=blog href="http://blog.example:${PORT_OF_SITE}/blog">Blog</a> <a id=mall href="http://mall.example:${PORT_OF_SITE}/mall">Mall</a>
<a id=docs href="http://docs.example:${PORT_OF_SITE}/docs">Docs</a> <a id=wiki href="http://wiki.example:${PORT_OF_SITE}/wiki">Wiki</a>`

/** a web mail's compose page: one file field that lists what it holds */
const COMPOSE = `<!doctype html><title>Compose</title><label>Attach <input id=file type=file onchange="document.getElementById('got').textContent=[...this.files].map(f=>f.name+':'+f.size).join(',')"></label><p id=got>none</p>`

let h: Harness
let win: TestSocket
let site: ReturnType<typeof Bun.serve>
const profiles: { name: string; ctx: BrowserContext; id: string; linkId: string; dir: string }[] = []
const SITE = 'shop.example'
/** the test page's refs as read_page and find give them (the page's outline, in document order) */
const REF = { name: 'ref_4', order: 'ref_5', News: 'ref_7', Blog: 'ref_8', Mall: 'ref_9', Docs: 'ref_10', Wiki: 'ref_11' } as const

async function openProfile(name: string, ip: string, port: number) {
  h.ctx.db.query('DELETE FROM login_attempts').run()
  const verifier = secret()
  const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'chrome-extension://e2e' }, body: JSON.stringify({ code, verifier, label: name, version: '0.1.0' }) })
  const link = await r.json() as { token: string; linkId: string; user: unknown; team: unknown; teamHosts: string[] }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-e2e-'))
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: 'chromium', headless: true,
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--host-resolver-rules=MAP ${SITE} ${ip},MAP news.example ${ip},MAP blog.example ${ip},MAP mall.example ${ip},MAP docs.example ${ip},MAP wiki.example ${ip},MAP mybank.example ${ip}`],
  })
  let [sw] = ctx.serviceWorkers()
  if (!sw) sw = await ctx.waitForEvent('serviceworker')
  const id = sw.url().split('/')[2]!
  // the pairing page's result, as the extension keeps it after a redeem (the page itself is QA'd on a real team)
  await sw.evaluate(async (v) => { await (globalThis as { chrome: { storage: { local: { set(x: unknown): Promise<void> } } } }).chrome.storage.local.set({ link: v }) }, { origin: h.url, token: link.token, linkId: link.linkId, user: link.user, team: link.team, teamHosts: link.teamHosts, label: name })
  const p = await ctx.newPage()
  await p.goto(`chrome-extension://${id}/popup.html`)
  profiles.push({ name, ctx, id, linkId: link.linkId, dir })
  void port
}

const online = async (n: number) => {
  for (let i = 0; i < 100; i++) {
    const l = await h.api('alice').call(API.chromeLinks, {})
    if (l.links.filter((x) => x.online).length >= n) return
    await Bun.sleep(100)
  }
  throw new Error('profiles did not come online')
}
const tabOf = async (ctx: BrowserContext, title: string): Promise<Page> => {
  for (let i = 0; i < 100; i++) {
    const p = ctx.pages().find((x) => !x.url().startsWith('chrome-extension://') && x.url().includes(SITE))
    if (p && (await p.title()).includes(title)) return p
    await Bun.sleep(100)
  }
  throw new Error(`no tab with ${title}`)
}

beforeAll(async () => {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
  h = await startHarness({ name: 'chrome-e2e', askUserTimeoutMs: 20_000 })
  site = Bun.serve({ port: 0, hostname: '0.0.0.0', fetch: (req) => {
    const at = new URL(req.url).pathname.slice(1) || 'home'
    return new Response(at === 'compose' ? COMPOSE : PAGE(at), { headers: { 'content-type': 'text/html' } })
  } })
  PORT_OF_SITE = site.port!
  const ip = lanIp()
  win = await h.ws('alice', { windowId: 'win-web-e2e01' })
  await win.next('hello')
  await openProfile('Work mail', ip, site.port!)
  await openProfile('Personal', ip, site.port!)
  await online(2)
  // the test page's name points at a LAN address: allowed as an office address for alice, and as a site in both profiles
  h.rt().grantSite('alice', SITE)
  h.rt().grantSite('alice', 'news.example')
  // (a LAN address: the office grant only; neither is a site of either profile)
  h.rt().grantSite('alice', 'blog.example')
  h.rt().grantSite('alice', 'mall.example')
  h.rt().grantSite('alice', 'docs.example')
  h.rt().grantSite('alice', 'wiki.example')
  h.rt().grantSite('alice', 'mybank.example')
  for (const p of profiles) h.ctx.db.query('INSERT OR IGNORE INTO chrome_link_sites (link_id, site, created_at) VALUES (?, ?, ?)').run(p.linkId, SITE, new Date().toISOString())
})
afterAll(async () => {
  for (const p of profiles) { await p.ctx.close().catch(() => {}); fs.rmSync(p.dir, { recursive: true, force: true }) }
  win?.close(); site?.stop(true)
  await h?.close()
})

test('one answer works in two profiles back to back: each gets its own window, typing and a click land there', async () => {
  const url = (p: string) => `http://${SITE}:${site.port}/${p}`
  const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const content = lines(
    { tool: 'navigate', args: { url: url('work'), profile: 'Work mail' } },
    { tool: 'find', args: { query: 'Name' } },
    { tool: 'navigate', args: { url: url('personal'), profile: 'Personal' } },
    { tool: 'read_page', args: { filter: 'interactive' } },
    { tool: 'computer', args: { action: 'left_click', ref: REF.name } },
    { tool: 'computer', args: { action: 'type', text: 'Mina' } },
    { tool: 'computer', args: { action: 'left_click', ref: REF.order } },
    { tool: 'get_page_text', args: {} },
    { tool: 'get_page_text', args: { profile: 'Work mail' } },
  )
  const r = await h.api('alice', { window: 'win-web-e2e01', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: `${url('work')} ${url('personal')}\n${content}`, clientMessageId: cm(), attachmentIds: [] } })
  const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 120_000)
  const said = done.data.message.content
  if (process.env.E2E_DEBUG) console.log(said)
  const work = await tabOf(profiles[0]!.ctx, 'Shop work')
  const pers = await tabOf(profiles[1]!.ctx, 'Shop personal')
  expect(await pers.locator('#out').innerText()).toBe('ordered by Mina')
  expect(await work.locator('#out').innerText()).toBe('not yet')
  expect(said).toContain('Hello personal')
  expect(said).toContain('Hello work')
  // the person's own first window in each profile is untouched: the AI's tab is in another window
  for (const p of profiles) expect(p.ctx.pages().filter((x) => x.url().includes(SITE)).length).toBe(1)
})

test('a site the profile does not allow yet (a link the AI followed): the card names the profile; Always keeps it there only', async () => {
  const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const start = `http://${SITE}:${site.port}/start`
  const r = await h.api('alice', { window: 'win-web-e2e01', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: `${start}\n${lines({ tool: 'navigate', args: { url: start, profile: 'Work mail' } }, { tool: 'find', args: { query: 'News' } }, { tool: 'computer', args: { action: 'left_click', ref: REF.News } }, { tool: 'get_page_text', args: {} })}`, clientMessageId: cm(), attachmentIds: [] } })
  const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 60_000)
  const req = card.data.request as { requestId: string; chrome?: boolean; profile?: string }
  expect(req).toMatchObject({ chrome: true, profile: 'Work mail' })
  await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: req.requestId, decision: 'always' } })
  const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 60_000)
  // the click itself was held back (a page the AI drives may not take it to a site nobody allowed); the read after
  // the card is of that tab
  expect(done.data.message.content).toContain('which the user has not allowed for the AI; it was not loaded')
  const l = await h.api('alice').call(API.chromeLinks, {})
  expect(l.links.find((x) => x.id === profiles[0]!.linkId)!.sites).toContain('news.example')
  expect(l.links.find((x) => x.id === profiles[1]!.linkId)!.sites).not.toContain('news.example')
})

test('Stop in the popup ends that run; Disconnect ends only that profile', async () => {
  const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const r = await h.api('alice', { window: 'win-web-e2e01', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: lines({ tool: 'navigate', args: { url: `http://${SITE}:${site.port}/slow`, profile: 'Personal' } }, { tool: 'computer', args: { action: 'wait', duration: 10 } }), clientMessageId: cm(), attachmentIds: [] } })
  const pers = profiles[1]!
  const popup = await pers.ctx.newPage()
  await popup.goto(`chrome-extension://${pers.id}/popup.html`)
  const stop = popup.getByRole('button', { name: 'Stop' }).first()
  await stop.waitFor({ timeout: 30_000 })
  await stop.click()
  const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 60_000)
  expect(done.data.message.content).toMatch(/stopped|pressed Stop/)
  await h.api('alice').call(API.chromeUnlink, { params: { id: pers.linkId } })
  for (let i = 0; i < 100; i++) {
    const l = await h.api('alice').call(API.chromeLinks, {})
    if (!l.links.some((x) => x.id === pers.linkId) && l.links.find((x) => x.id === profiles[0]!.linkId)?.online) return
    await Bun.sleep(100)
  }
  throw new Error('the other profile did not stay linked and online')
})

// docs/decisions/20261128-browser-profiles-every-turn.md: the owner's bug on 0.21.0 (the extension said online, the
// desktop app's AI said no Chrome was connected). Runs after the test above: only "Work mail" is linked and online.
test('a desktop-app turn, nothing toggled: an unnamed call lands in the linked Chrome; "app" goes to the app\'s own browser', async () => {
  // run alone (-t): end the second profile as the test above does
  if ((await h.api('alice').call(API.chromeLinks, {})).links.some((x) => x.id === profiles[1]!.linkId)) await h.api('alice').call(API.chromeUnlink, { params: { id: profiles[1]!.linkId } })
  await online(1)
  const desk = await h.ws('alice', { windowId: 'win-desk-e2e01', client: 'desktop', pane: 1 })
  await desk.next('hello')
  // the desktop window answers its own browser's calls
  const seen: string[] = []
  const timer = setInterval(() => {
    for (const f of desk.frames) {
      if (f.type !== 'browser.call' || seen.includes(f.data.call.callId)) continue
      seen.push(f.data.call.callId)
      desk.send({ type: 'browser.ack', callId: f.data.call.callId })
      desk.send({ type: 'browser.result', result: { callId: f.data.call.callId, ok: true, content: [{ type: 'text', text: 'the app browser answered' }] } })
    }
  }, 20)
  try {
    const url = `http://${SITE}:${site.port}/desk`
    const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
    const r = await h.api('alice', { window: 'win-desk-e2e01', client: 'desktop' }).call(API.sendMessage, { params: { id: chat }, body: { content: `${url}\n${lines({ tool: 'navigate', args: { url } }, { tool: 'get_page_text', args: {} }, { tool: 'tabs_context', args: { profile: 'app' } })}`, clientMessageId: cm(), attachmentIds: [] } })
    const done = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 120_000)
    const said = done.data.message.content
    if (process.env.E2E_DEBUG) console.log(said)
    expect(said).toContain('Hello desk')
    expect(said).toContain('the app browser answered')
    // the page text came from the Chromium profile (the desktop window answered only tabs_context), and the steps say where
    const steps = done.data.message.steps as { tool: string; label: string }[]
    expect(steps.find((x) => x.tool === 'navigate')!.label).toContain("profile 'Work mail'")
    expect(steps.find((x) => x.tool === 'tabs_context')!.label).toContain('app browser')
    const deskTools = desk.frames.flatMap((f) => f.type === 'browser.call' && f.data.call.turnId === r.turnId ? [f.data.call.tool] : [])
    expect(deskTools).toEqual(['tabs_context'])
  } finally { clearInterval(timer); desk.close() }
})

// docs/decisions/20261129-chrome-profile-allow-all.md (the owner: "이걸 진짜 매번 매번 띄울꺼야???"). Runs last, in "Work mail"
// (the only profile still linked).
test('"Allow all sites in this profile" on the card: the link opens; then another new site gets no card at all', async () => {
  const start = `http://${SITE}:${site.port}/start`
  const follow = (link: keyof typeof REF) => `${start}\n${lines({ tool: 'navigate', args: { url: start, profile: 'Work mail' } }, { tool: 'find', args: { query: link } }, { tool: 'computer', args: { action: 'left_click', ref: REF[link] } }, { tool: 'get_page_text', args: {} })}`
  const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const r = await h.api('alice', { window: 'win-web-e2e01', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: follow('Blog'), clientMessageId: cm(), attachmentIds: [] } })
  const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 60_000)
  const req = card.data.request as { requestId: string; allSites?: boolean; host?: string }
  expect(req).toMatchObject({ allSites: true, site: 'blog.example' })
  await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: req.requestId, decision: 'all' } })
  await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 60_000)
  const l = await h.api('alice').call(API.chromeLinks, {})
  expect(l.links.find((x) => x.id === profiles[0]!.linkId)).toMatchObject({ allSites: true })

  // (the same chat: a profile runs at most 4 tasks at once, and the tests above left 3 in this one; another chat is
  // tests/unit/chrome-profile-all-sites.test.ts)
  const chat2 = chat
  const r2 = await h.api('alice', { window: 'win-web-e2e01', client: 'web' }).call(API.sendMessage, { params: { id: chat2 }, body: { content: follow('Mall'), clientMessageId: cm(), attachmentIds: [] } })
  const done = await win.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 60_000)
  if (process.env.E2E_DEBUG) console.log(done.data.message.content)
  expect(win.frames.some((f) => f.type === 'turn.request' && f.data.turnId === r2.turnId)).toBe(false)
  // the extension let the AI onto the new site (no "not allowed"); this test's sites answer from a LAN address, which
  // is the office check's own business (the person's office grant goes with a call that names the address)
  expect(done.data.message.content).not.toContain('which the user has not allowed')
  expect(done.data.message.content).toMatch(/Hello mall|mall\.example:\d+\/mall answered from an office-network address/)
  // an account page is an ordinary site under "all sites" too, like Claude (docs/decisions/20261130-browser-like-claude.md)
  const r3 = await h.api('alice', { window: 'win-web-e2e01', client: 'web' }).call(API.sendMessage, { params: { id: chat2 }, body: { content: `https://myaccount.google.com/\n${lines({ tool: 'navigate', args: { url: 'https://myaccount.google.com/', profile: 'Work mail' } })}`, clientMessageId: cm(), attachmentIds: [] } })
  const d3 = await win.next('message.done', (f) => f.data.messageId === r3.assistantMessage.id, 60_000)
  expect(d3.data.message.content).not.toContain('account-security or password page')
  expect(win.frames.some((f) => f.type === 'turn.request' && f.data.turnId === r3.turnId)).toBe(false)
})

// docs/decisions/20261130-browser-all-profiles.md (the owner: "모든 프로필 모두 허용도 있는 거지? 어사이드처럼?"). Runs after
// the test above: "Work mail" is the only profile linked; a second one is linked after the choice.
test('"모든 프로필에 적용" on the card: every profile, and a new site in a profile linked later opens with no card', async () => {
  const start = `http://${SITE}:${site.port}/start`
  const follow = (profile: string, link: keyof typeof REF) => `${start}\n${lines({ tool: 'navigate', args: { url: start, profile } }, { tool: 'find', args: { query: link } }, { tool: 'computer', args: { action: 'left_click', ref: REF[link] } }, { tool: 'get_page_text', args: {} })}`
  // "Work mail" asks per site again (the test above turned its own "all sites" on)
  await h.api('alice').call(API.chromeUpdateLink, { params: { id: profiles[0]!.linkId }, body: { allSites: false } })
  const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const r = await h.api('alice', { window: 'win-web-e2e01', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: follow('Work mail', 'Docs'), clientMessageId: cm(), attachmentIds: [] } })
  const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 60_000)
  const req = card.data.request as { requestId: string; allSites?: boolean }
  expect(req.allSites).toBe(true)
  await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: req.requestId, decision: 'all_profiles' } })
  await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 60_000)
  expect((await h.api('alice').call(API.chromeLinks, {})).allProfiles).toEqual({ on: true, offered: true })

  // a second profile, linked after the choice, with nothing allowed in it: a new site there opens with no card
  await openProfile('Home', lanIp(), site.port!)
  await online(2)
  const home = profiles.at(-1)!
  const chat2 = (await h.api('alice').call(API.createChat, { body: {} })).id
  const r2 = await h.api('alice', { window: 'win-web-e2e01', client: 'web' }).call(API.sendMessage, { params: { id: chat2 }, body: { content: follow('Home', 'Wiki'), clientMessageId: cm(), attachmentIds: [] } })
  const done = await win.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 90_000)
  if (process.env.E2E_DEBUG) console.log(done.data.message.content)
  expect(win.frames.some((f) => f.type === 'turn.request' && f.data.turnId === r2.turnId)).toBe(false)
  expect(done.data.message.content).not.toContain('which the user has not allowed')
  expect(done.data.message.content).toMatch(/Hello wiki|wiki\.example:\d+\/wiki answered from an office-network address/)
  // it ran in that profile
  const steps = done.data.message.steps as { tool: string; label: string }[]
  expect(steps.find((x) => x.tool === 'navigate')!.label).toContain("profile 'Home'")
  expect(home.linkId).not.toBe(profiles[0]!.linkId)
})

test('an address the person typed: a bank-like site still gets the site card, even with every profile on "all sites" (QA TC-9607)', async () => {
  // (after the test above: "모든 프로필에 적용" is on; a typed ordinary site opens with no card there)
  expect((await h.api('alice').call(API.chromeLinks, {})).allProfiles?.on).toBe(true)
  const bank = `http://mybank.example:${site.port}/bank`
  const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const r = await h.api('alice', { window: 'win-web-e2e01', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: `${bank}\n${lines({ tool: 'navigate', args: { url: bank, profile: 'Home' } }, { tool: 'get_page_text', args: {} })}`, clientMessageId: cm(), attachmentIds: [] } })
  const card = await win.next('turn.request', (f) => f.data.turnId === r.turnId && (f.data.request as { kind: string }).kind === 'browser_site', 60_000)
  const req = card.data.request as { requestId: string; allSites?: boolean; profile?: string }
  expect(req.profile).toBe('Home')
  // no "all sites" answer for a bank
  expect(req.allSites).toBeFalsy()
  await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: req.requestId, decision: 'once' } })
  const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 90_000)
  expect(done.data.message.content).toMatch(/Hello bank|mybank\.example:\d+\/bank answered from an office-network address/)
})

// docs/decisions/20261209-chrome-upload-cors.md: the extension's fetch of a file_upload ticket goes without cookies and
// works cross-origin (it failed on every try on a real team before that fix). Since 0.18.0 the extension holds host
// access to every https site and localhost from install (docs/decisions/20261217-chrome-ext-one-prompt.md), so the
// profile here has it too; the fetch is the same either way.
test('file_upload into a linked profile: the team file lands in the page\'s file field', async () => {
  const p = profiles[0]!
  const sw = p.ctx.serviceWorkers()[0]!
  const granted = await sw.evaluate(async (o) => (globalThis as unknown as { chrome: { permissions: { contains(x: unknown): Promise<boolean> } } }).chrome.permissions.contains({ origins: [`${o}/*`] }), h.url)
  expect(granted).toBe(true)
  const compose = `http://${SITE}:${site.port}/compose`
  const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const content = lines(
    { tool: 'navigate', args: { url: compose, profile: p.name } },
    { tool: 'find', args: { query: 'Attach file field' } },
    { tool: 'file_upload', args: { ref: 'ref_3', files: ['shared/handbook.pdf'], how: 'input' } },
  )
  const r = await h.api('alice', { window: 'win-web-e2e01', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: `${compose}\n${content}`, clientMessageId: cm(), attachmentIds: [] } })
  const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 120_000)
  const said = done.data.message.content as string
  if (process.env.E2E_DEBUG) console.log(said)
  expect(said).not.toContain('could not be fetched from the team server')
  expect(said).toContain('Attached 1 file')
  const size = fs.statSync(path.join(h.team, 'shared/handbook.pdf')).size
  // (earlier tests left other shop tabs in this profile: pick the compose page itself)
  const tab = p.ctx.pages().find((x) => x.url() === compose)!
  expect(tab).toBeDefined()
  expect(await tab.locator('#got').innerText()).toBe(`handbook.pdf:${size}`)
})
