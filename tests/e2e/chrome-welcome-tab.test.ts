// End to end: the first install's one tab (chrome-extension/src/welcome.ts). Each case is a fresh throwaway Chromium
// user data folder (a new install: onInstalled "install", as from the store) and a throwaway HOME:
//   1. nothing on this computer: one tab "Do you have a Trina AX team?", Claude Code big, "I have a team invite or
//      address" small; the small link goes on to the team's Connect in the same tab; "Not now" closes it for good
//   2. only the Claude Code / Codex connector (the real compiled program, chrome-extension/local/dist): Claude Code big
//   3. the desktop app's helper (the real helper, the app's pair module in this process) but the app did not open the
//      store page (an install from anywhere else): Claude Code and the team as two equal buttons, Claude Code first
//   4. the app's "Add to Chrome" (it opened the store page): it links by itself, only the "Connected" tab, no welcome
// Run: bun chrome-extension/build.ts && bun chrome-extension/local/build.ts --only=<os>-<arch> &&
//      bash desktop/native/chrome-host/build.sh && bun test ./tests/e2e/chrome-welcome-tab.test.ts
// (Linux under xvfb-run with CHROME_HOST_HELPER=desktop/native-build/term/linux-<arch>/mycel-term). SHOTS=<folder>:
// a screenshot of each screen there. CHROME_BIN: Chromium or Chrome for Testing, never Google Chrome.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { API } from '@mycel/shared/api'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { startHarness, type Harness } from '../lib/b-harness'
import { ChromeProfilesHost, type PageLike } from '../../desktop/src/main/chrome-profiles'

setDefaultTimeout(240_000)
const ROOT = path.join(import.meta.dir, '..', '..')
const DIST = path.join(ROOT, 'chrome-extension', 'dist')
const LOCAL_DIST = path.join(ROOT, 'chrome-extension', 'local', 'dist')
const HELPER = process.env.CHROME_HOST_HELPER ? path.resolve(process.env.CHROME_HOST_HELPER) : path.join(ROOT, 'desktop', 'native-build', 'chrome-host')
const DEV = CHROME_EXTENSION_IDS.dev
const SHOTS = process.env.SHOTS ? path.resolve(process.env.SHOTS) : null
const EXT = `chrome-extension://${DEV}/`

let h: Harness
const dirs: string[] = []
let browser: BrowserContext | undefined
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d }

const until = async <T>(f: () => T | Promise<T>, what: string, ms = 45_000): Promise<NonNullable<T>> => {
  const end = Date.now() + ms
  for (;;) {
    const v = await f()
    if (v) return v as NonNullable<T>
    if (Date.now() > end) throw new Error(`timed out: ${what} (pages: ${pageUrls().join(', ')})`)
    await Bun.sleep(250)
  }
}
const pageUrls = () => (browser?.pages() ?? []).map((p) => p.url())
const extPages = (file: string) => (browser?.pages() ?? []).filter((p) => p.url().startsWith(`${EXT}${file}`))

/** the compiled Claude Code / Codex connector for this computer */
function localProgram(): string {
  const f = fs.readdirSync(LOCAL_DIST).find((x) => x.startsWith('trina-chrome-') && !x.endsWith('.sha256') && x.includes(process.platform === 'darwin' ? 'darwin' : 'linux'))
  if (!f) throw new Error('build the connector first: bun chrome-extension/local/build.ts --only=<os>-<arch>')
  return path.join(LOCAL_DIST, f)
}

/** A fresh browser on a new user data folder with the extension added (onInstalled "install"). */
async function startBrowser(ud: string, home: string) {
  browser = await chromium.launchPersistentContext(ud, {
    headless: false,
    ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}),
    env: { ...process.env, HOME: home } as Record<string, string>,
    viewport: { width: 1000, height: 720 },
    args: ['--profile-directory=Default', `--load-extension=${DIST}`, `--disable-extensions-except=${DIST}`, '--window-size=1000,800', '--lang=en-US'],
  })
}
async function stopBrowser() {
  const b = browser
  browser = undefined
  await b?.close().catch(() => {})
}
async function shot(p: Page, name: string) {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  await p.bringToFront().catch(() => {})
  // (a window that has just opened under Xvfb may not paint yet: "Unable to capture screenshot" once or twice)
  for (let i = 0; ; i++) {
    try { await p.screenshot({ path: path.join(SHOTS, `${name}.png`) }); return } catch (e) { if (i >= 5) throw e; await Bun.sleep(1000) }
  }
}
/** the page's words with plain spaces (t() keeps product names together with no-break spaces) */
const plain = (s: string) => s.replace(/\u00a0/g, ' ')
const text = async (p: Page) => plain(await p.evaluate(() => document.body.innerText))

/** a fresh folder pair; the browser's own Local State names the profile "Work" */
function fresh(name: string) {
  const ud = tmp(`chwt-${name}-ud-`)
  const home = tmp(`chwt-${name}-home-`)
  fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }))
  return { ud, home }
}

/** the welcome tab once it has drawn its screen */
async function welcomeTab(): Promise<Page> {
  const p = await until(() => extPages('popup.html?in=tab')[0], 'the welcome tab')
  await until(async () => (await p.locator('[data-testid=welcome-not-now]').count()) > 0, 'its buttons')
  return p
}

beforeAll(async () => {
  if (process.platform !== 'darwin' && process.platform !== 'linux') throw new Error('macOS or Linux (Windows: tests/e2e/chrome-welcome-tab-windows.ts)')
  for (const f of [path.join(DIST, 'manifest.json'), HELPER]) if (!fs.existsSync(f)) throw new Error(`build first: ${f}`)
  h = await startHarness({ name: 'chrome-welcome-tab' })
})

afterAll(async () => {
  await stopBrowser()
  await h?.close()
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
})

test('1. nothing on this computer: one tab asks whether they have a team, Claude Code big; the small link goes to the team; Not now closes it', async () => {
  const { ud, home } = fresh('none')
  await startBrowser(ud, home)
  const p = await welcomeTab()
  expect(new URL(p.url()).searchParams.get('pick')).toBe('ask')
  const body = await text(p)
  expect(body).toContain('Do you have a Trina AX team?')
  expect(plain(await p.locator('[data-testid=welcome-big]').innerText())).toBe('Use with Claude Code or Codex')
  expect(plain(await p.locator('[data-testid=welcome-other]').innerText())).toBe('I have a team invite or address')
  expect(body).toContain('Not now')
  await shot(p, '1-none-choice-tab')
  // exactly one tab of ours, and no "Connected"
  expect(extPages('').length).toBe(1)
  // the small link: the team's Connect, in this same tab
  await p.locator('[data-testid=welcome-other]').click()
  await until(async () => (await text(p)).includes('Team address'), 'the team Connect screen')
  await shot(p, '1b-none-team-connect')
  // back to the choice by reloading the tab (the pick is in its address), then Not now
  await p.reload()
  await welcomeTab()
  await p.locator('[data-testid=welcome-not-now]').click()
  await until(() => extPages('popup.html').length === 0, 'Not now closed the tab')
  // the browser starts again (the worker too): it never opens again
  await stopBrowser()
  await startBrowser(ud, home)
  await Bun.sleep(6000)
  expect(extPages('popup.html').length).toBe(0)
  await stopBrowser()
})

test('1c. the big button: the Claude Code path in the same tab (the installer for this computer)', async () => {
  const { ud, home } = fresh('none2')
  await startBrowser(ud, home)
  const p = await welcomeTab()
  await p.locator('[data-testid=welcome-big]').click()
  await until(async () => (await p.locator('[data-testid=local-download]').count()) > 0, 'the download button')
  await shot(p, '1c-none-claude-code-path')
  await stopBrowser()
})

test('2. only the Claude Code / Codex connector: Claude Code big', async () => {
  const { ud, home } = fresh('local')
  const prog = localProgram()
  fs.mkdirSync(path.join(ud, 'NativeMessagingHosts'), { recursive: true })
  fs.writeFileSync(path.join(ud, 'NativeMessagingHosts', 'com.mycel.chrome_local.json'), JSON.stringify({ name: 'com.mycel.chrome_local', description: 'test', path: prog, type: 'stdio', allowed_origins: [EXT] }))
  await startBrowser(ud, home)
  const p = await welcomeTab()
  expect(new URL(p.url()).searchParams.get('pick')).toBe('local')
  expect(plain(await p.locator('[data-testid=welcome-big]').innerText())).toBe('Use with Claude Code or Codex')
  expect(plain(await p.locator('[data-testid=welcome-other]').innerText())).toBe('Connect to your Trina AX team')
  expect(await text(p)).toContain('This computer is set up for Claude Code and Codex')
  await shot(p, '2-local-only-claude-code-big')
  expect(extPages('pair.html').length).toBe(0)
  await p.locator('[data-testid=welcome-big]').click()
  await until(async () => /Ready|ready|AI app|Claude Code|Codex/.test(await text(p)) && !(await p.locator('[data-testid=welcome-big]').count()), 'the Claude Code screen')
  await shot(p, '2b-local-only-after-click')
  await stopBrowser()
})

/** the desktop app's pair module with the real helper registered for `ud`; `storeOpened`: its Add to Chrome opened the
 * store page in this profile a moment ago */
function appHost(ud: string, storeOpened: boolean): ChromeProfilesHost {
  const userData = tmp('chwt-app-')
  const page: PageLike = {
    isDestroyed: () => false,
    send: (channel, payload: any) => {
      if (channel !== 'bridge:chrome-pair-request') return
      h.ctx.db.query('DELETE FROM login_attempts').run()
      void h.api('alice').call(API.chromePair, { body: { challenge: payload.challenge, ...(payload.appProfile ? { appProfile: payload.appProfile } : {}) } }).then((r) => host.answer(page, payload.id, { code: r.code }), () => host.answer(page, payload.id, null))
    },
  }
  const host: ChromeProfilesHost = new ChromeProfilesHost({
    userData, dataDirName: 'Team AX', dev: true, execPath: '/nowhere/Electron',
    env: { platform: process.platform, home: os.homedir(), overrides: true, env: { MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${process.env.CHROME_BIN || chromium.executablePath()}`, MYCEL_CHROME_HOST_HELPER: HELPER } },
    team: () => ({ origin: h.url, name: 'Acme', page }),
    exec: async () => true,
  })
  host.start()
  expect(host.register()).toEqual([path.join(ud, 'NativeMessagingHosts', 'com.mycel.chrome_host.json')])
  if (storeOpened) host.noteStoreOpened('chrome', 'Default')
  return host
}

test('3. the desktop app is here but did not open the store page: Claude Code and the team as two equal buttons, nothing linked', async () => {
  const { ud, home } = fresh('app')
  const host = appHost(ud, false)
  try {
    const before = (await h.api('alice').call(API.chromeLinks, {})).links.length
    await startBrowser(ud, home)
    const p = await welcomeTab()
    expect(new URL(p.url()).searchParams.get('pick')).toBe('team')
    expect(plain(await p.locator('[data-testid=welcome-local]').innerText())).toBe('Use with Claude Code or Codex')
    expect(plain(await p.locator('[data-testid=welcome-team]').innerText())).toBe('Connect to your Trina AX team')
    // the same weight: Claude Code first, the same class and size, neither one the filled primary
    const box = async (id: string) => p.locator(`[data-testid=${id}]`).evaluate((b) => {
      const r = b.getBoundingClientRect()
      return { cls: b.className, w: Math.round(r.width), h: Math.round(r.height), y: r.top, bg: getComputedStyle(b).backgroundColor }
    })
    const local = await box('welcome-local')
    const team = await box('welcome-team')
    expect(local.y).toBeLessThan(team.y)
    expect([local.cls, local.w, local.h, local.bg]).toEqual([team.cls, team.w, team.h, team.bg])
    expect(await p.locator('button.primary').count()).toBe(0)
    expect(await text(p)).toContain('The Trina AX app is on this computer')
    await shot(p, '3-app-not-store-two-equal')
    expect((await h.api('alice').call(API.chromeLinks, {})).links.length).toBe(before)
    expect(extPages('pair.html').length).toBe(0)
    await p.locator('[data-testid=welcome-team]').click()
    await until(async () => (await text(p)).includes('Team address'), 'the team Connect screen')
    await shot(p, '3b-app-team-connect')
  } finally {
    await stopBrowser()
    host.stop()
  }
})

test("4. the app's Add to Chrome: it links by itself and shows only the Connected tab, never the welcome tab", async () => {
  const { ud, home } = fresh('appled')
  const host = appHost(ud, true)
  try {
    const before = (await h.api('alice').call(API.chromeLinks, {})).links.length
    await startBrowser(ud, home)
    const done = await until(() => extPages('pair.html')[0], 'the Connected tab')
    await until(async () => /Connected to/.test(await text(done)), 'Connected to <team>')
    await until(async () => (await h.api('alice').call(API.chromeLinks, {})).links.length === before + 1, 'linked')
    // a while longer: still no welcome tab, and exactly one tab of ours
    await Bun.sleep(5000)
    expect(extPages('popup.html').length).toBe(0)
    expect(extPages('').length).toBe(1)
    await shot(done, '4-app-led-connected-only')
  } finally {
    await stopBrowser()
    host.stop()
  }
})

test('5. the app links later (its Add to Chrome after the welcome tab opened): "Connected" takes the same tab, one tab only', async () => {
  const { ud, home } = fresh('later')
  const host = appHost(ud, false)
  try {
    const before = (await h.api('alice').call(API.chromeLinks, {})).links.length
    await startBrowser(ud, home)
    const p = await welcomeTab()
    expect(new URL(p.url()).searchParams.get('pick')).toBe('team')
    // the app opens the store page for this profile now; the extension's 1-minute ask comes next (brought forward
    // here to Chrome's shortest alarm, 30 s)
    host.noteStoreOpened('chrome', 'Default')
    const sw = await until(() => browser!.serviceWorkers().find((w) => w.url().startsWith(EXT)), 'the worker')
    await sw.evaluate(() => (globalThis as any).chrome.alarms.create('reconnect', { delayInMinutes: 0.5, periodInMinutes: 1 }))
    await until(async () => (await h.api('alice').call(API.chromeLinks, {})).links.length === before + 1, 'linked by the app', 120_000)
    const done = await until(() => extPages('pair.html')[0], 'the Connected tab', 30_000)
    await until(async () => /Connected to/.test(await text(done)), 'Connected to <team>')
    // the welcome tab became "Connected": still exactly one tab of ours
    expect(extPages('popup.html').length).toBe(0)
    expect(extPages('').length).toBe(1)
    expect(done).toBe(p)
    await shot(done, '5-app-links-later-same-tab')
  } finally {
    await stopBrowser()
    host.stop()
  }
})
