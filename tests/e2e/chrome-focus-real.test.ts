// End to end, headed, on this Mac: AI work in the person's Chrome never takes their focus (owner report 2026-12-22,
// "가끔 창을 열면 바로 거기로 가버리는 케이스"). The real server (scripted engine) and the unpacked extension in a visible
// Playwright Chromium window; the person's own window with a page is the focused one. Then the AI opens its background
// window, clicks a link with target=_blank, a button that opens a popup window and a button that calls window.open in
// its page. Chrome itself raises a window a page opens a tab or a window in (measured before the fix: the task window or
// the popup became the focused window every time); the extension gives the focus back (focus-guard.ts). Every focus
// change is recorded in the extension's worker (chrome.windows.onFocusChanged) and the frontmost app is asked from
// macOS (osascript). A window can only be focused on a real screen, so this runs headed, on macOS only.
// Run: bun chrome-extension/build.ts && bun test ./tests/e2e/chrome-focus-real.test.ts
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Worker } from '@playwright/test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'

setDefaultTimeout(240_000)
const DIST = path.join(import.meta.dir, '..', '..', 'chrome-extension', 'dist')
const ready = process.platform === 'darwin' && fs.existsSync(path.join(DIST, 'manifest.json'))
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const cm = () => 'cm-' + crypto.randomUUID()
const lines = (...steps: Record<string, unknown>[]) => steps.map((x) => '@fake ' + JSON.stringify({ ...x, sayResult: true })).join('\n')
const SITE = 'focus.example'

function lanIp(): string {
  for (const l of Object.values(os.networkInterfaces())) for (const a of l ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
  throw new Error('no LAN address')
}
const TASK = `<!doctype html><title>TASK</title><style>*{margin:0}a,button{display:block;width:300px;height:40px}</style>
<a id=blank href="/other" target=_blank>new tab link</a>
<button id=pop onclick="window.open('/other','pp','popup,width=420,height=360')">popup</button>
<button id=win onclick="window.open('/other','_blank')">window.open tab</button>`

let h: Harness
let win: TestSocket
let site: ReturnType<typeof Bun.serve>
let ctx: BrowserContext
let sw: Worker
let dir = ''
let personWin = 0
const osa = (s: string) => spawnSync('osascript', ['-e', s], { encoding: 'utf8' }).stdout.trim()
const osFront = () => osa('tell application "System Events" to get name of first process whose frontmost is true')
const sev = <T>(f: string, arg?: unknown): Promise<T> => sw.evaluate(new Function('arg', `return (${f})(arg)`) as never, arg)

beforeAll(async () => {
  if (!ready) return
  h = await startHarness({ name: 'chrome-focus-real' })
  site = Bun.serve({ port: 0, hostname: '0.0.0.0', fetch: (req) => {
    const p = new URL(req.url).pathname
    const html = p === '/task' ? TASK : p === '/person' ? '<!doctype html><title>PERSON</title><h1>my own page</h1>' : '<!doctype html><title>OTHER</title>other'
    return new Response(html, { headers: { 'content-type': 'text/html' } })
  } })
  win = await h.ws('alice', { windowId: 'win-web-focus01' })
  await win.next('hello')
  const verifier = secret()
  const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'chrome-extension://e2e' }, body: JSON.stringify({ code, verifier, label: 'Work', version: '0.1.0' }) })
  const link = await r.json() as { token: string; linkId: string; user: unknown; team: unknown; teamHosts: string[] }
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-focus-'))
  ctx = await chromium.launchPersistentContext(dir, {
    channel: 'chromium', headless: false, viewport: null,
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--host-resolver-rules=MAP ${SITE} ${lanIp()}`],
  })
  sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker')
  await sw.evaluate(async (v) => { await (globalThis as { chrome: { storage: { local: { set(x: unknown): Promise<void> } } } }).chrome.storage.local.set({ link: v }) }, { origin: h.url, token: link.token, linkId: link.linkId, user: link.user, team: link.team, teamHosts: link.teamHosts, label: 'Work' })
  // the popup connects the link at once (else the worker's alarm does within a minute)
  const popup = await ctx.newPage()
  await popup.goto(`chrome-extension://${sw.url().split('/')[2]}/popup.html`)
  const person = ctx.pages()[0]!
  await person.goto(`http://${SITE}:${site.port}/person`)
  for (let i = 0; ; i++) {
    if ((await h.api('alice').call(API.chromeLinks, {})).links.some((x) => x.online)) break
    if (i > 200) throw new Error('the profile did not come online')
    await Bun.sleep(100)
  }
  await popup.close()
  h.rt().grantSite('alice', SITE)
  h.ctx.db.query('INSERT OR IGNORE INTO chrome_link_sites (link_id, site, created_at) VALUES (?, ?, ?)').run(link.linkId, SITE, new Date().toISOString())
  await sev(`async () => { globalThis.__focus = []; chrome.windows.onFocusChanged.addListener((id) => globalThis.__focus.push([id, Date.now()])) }`)
  personWin = await sev<number>(`async () => (await chrome.windows.getLastFocused()).id`)
})
afterAll(async () => {
  await ctx?.close().catch(() => {})
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
  win?.close(); site?.stop(true)
  await h?.close()
})

/** the person's window in front, as when they read their own page while the AI works */
async function personInFront() {
  for (let i = 0; i < 10; i++) {
    osa('tell application "System Events" to set frontmost of (first process whose name is "Google Chrome for Testing") to true')
    await sev(`async (id) => { await chrome.windows.update(id, { focused: true }) }`, personWin)
    await Bun.sleep(400)
    // another app on this Mac may take the front now and then: the step starts again
    if (osFront() === 'Google Chrome for Testing') break
  }
  await sev(`async () => { globalThis.__focus = [] }`)
}

/** one AI answer of these steps; then where the focus is */
async function answer(chat: string, steps: Record<string, unknown>[]) {
  await personInFront()
  const before = osFront()
  const url = `http://${SITE}:${site.port}/task`
  const r = await h.api('alice', { window: 'win-web-focus01', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: `${url}\n${lines(...steps)}`, clientMessageId: cm(), attachmentIds: [] } })
  const done = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 120_000)
  if (process.env.E2E_DEBUG) console.log(JSON.stringify(done.data).slice(0, 1500))
  await Bun.sleep(FOCUS_SETTLE_MS)
  const got = await sev<[number, number][]>(`async () => globalThis.__focus`)
  const events = got.map(([id]) => (id === personWin ? 'person' : id))
  // how long a raised window kept the focus before the person's had it back
  const away = got.length > 1 ? got.at(-1)![1] - got[0]![1] : 0
  const last = await sev<{ id: number; focused: boolean }>(`async () => { const w = await chrome.windows.getLastFocused(); return { id: w.id, focused: w.focused } }`)
  const out = { before, after: osFront(), events, away, lastFocused: last.id === personWin ? 'person' : last.id, focused: last.focused, said: done.data.message.content as string }
  console.log(JSON.stringify({ ...out, said: out.said.slice(0, 160) }))
  return out
}
const FOCUS_SETTLE_MS = 2000

test.skipIf(!ready)('the AI\'s window, a link to a new tab, a popup and window.open never leave the person\'s window unfocused', async () => {
  const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const url = `http://${SITE}:${site.port}/task`
  // the run's own background window and its page
  const open = await answer(chat, [{ tool: 'navigate', args: { url } }, { tool: 'get_page_text', args: {} }])
  expect(open.said).toContain('new tab link')
  // the AI clicks: a link to a new tab, a popup, window.open into a tab (each in its own answer, the person in front)
  for (const [y, what] of [[20, 'target=_blank link'], [60, 'popup window'], [100, 'window.open tab']] as const) {
    const r = await answer(chat, [{ tool: 'navigate', args: { url } }, { tool: 'computer', args: { action: 'left_click', coordinate: [60, y] } }])
    expect(r.said).toContain(`left click at (60, ${y})`)
    console.log(`${what}: focus went ${JSON.stringify(r.events)} (back after ${r.away} ms)`)
    // Chrome may raise the window for a moment; the person's window has the focus again, and Chrome is still in front
    expect(r.lastFocused).toBe('person')
    expect(r.focused).toBe(true)
    expect(r.after).toBe('Google Chrome for Testing')
    // a popup waits for the person (a sign-in): the AI hears so and tells them (runs.ts POPUP_LEFT)
    if (what === 'popup window') expect(r.said).toContain('The page opened a pop-up window')
    else expect(r.said).not.toContain('pop-up window')
  }
  // the run's window opened without taking the focus at all
  expect(open.events.filter((e) => e !== 'person')).toEqual([])
})
