// End to end: a browser profile connects by itself when the extension is added to it (docs/decisions/
// 20261205-chrome-install-connects-itself.md). The real server, the real native helper registered for a temp Chromium
// user data folder with two profiles, the app's pair module (main/chrome-profiles.ts) in this process with a fake team
// page that answers as the web page does (a pair code as alice; a profile's key kept on its link). Settings' "Add to
// Chrome" opens the store page (recorded here: Chromium has no store); the extension is then added to the profile
// (Chromium starts with it: the same `onInstalled` "install" as a store install) and links with no Connect, no pair
// page and no window of the app, and opens one "Connected" tab. A link whose profile the team forgot (as one made from
// the icon) gets it back at the browser's next start, from the extension's own word.
// Run: bun chrome-extension/build.ts && bash desktop/native/chrome-host/build.sh &&
//      bun test ./tests/e2e/chrome-app-autoconnect.test.ts (macOS; Linux: the terminal helper as in chrome-app-link.test.ts,
//      CHROME_HOST_HELPER=desktop/native-build/term/linux-<arch>/mycel-term under xvfb-run). Windows:
//      tests/e2e/chrome-app-link-windows.ts AUTOCONNECT=1.
// SHOTS=<folder>: a screenshot of each "Connected" tab there. CHROME_BIN: Chromium or Chrome for Testing, never Google
// Chrome (it ignores --load-extension).
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext } from '@playwright/test'
import { API } from '@mycel/shared/api'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { startHarness, type Harness } from '../lib/b-harness'
import { ChromeProfilesHost, type PageLike } from '../../desktop/src/main/chrome-profiles'

setDefaultTimeout(240_000)
// EXT_DIST: another build of the extension (an older one, to see the bug this fixes)
const DIST = process.env.EXT_DIST ? path.resolve(process.env.EXT_DIST) : path.join(import.meta.dir, '..', '..', 'chrome-extension', 'dist')
const HELPER = process.env.CHROME_HOST_HELPER ? path.resolve(process.env.CHROME_HOST_HELPER) : path.join(import.meta.dir, '..', '..', 'desktop', 'native-build', 'chrome-host')
const DEV = CHROME_EXTENSION_IDS.dev
const SHOTS = process.env.SHOTS ? path.resolve(process.env.SHOTS) : null

let h: Harness
let ud: string
let userData: string
let bin: string
let browser: BrowserContext | undefined
let host: ChromeProfilesHost
const notices: { linkId: string; label: string }[] = []
const known: { linkId: string; appProfile: string }[] = []
const opened: string[][] = []
/** what the extension asked the app and what it answered (said when a step times out) */
const hellos: string[] = []
/** the browser's last output lines (said when a step times out) */
let browserLog = ''

const until = async <T>(f: () => T | Promise<T>, what: string, ms = 45_000): Promise<NonNullable<T>> => {
  const end = Date.now() + ms
  for (;;) {
    const v = await f()
    if (v) return v as NonNullable<T>
    if (Date.now() > end) throw new Error(`timed out: ${what} (hellos: ${hellos.join('; ') || 'none'}; native answer: ${await nativeAnswer()}; targets: ${await targets()}; browser said: ${browserLog.split('\n').slice(-15).join(' | ')})`)
    await Bun.sleep(250)
  }
}
/** the browser's pages and workers now */
async function targets(): Promise<string> {
  // (the browser's version and the extension folder it was given, for a run elsewhere)
  try { const v = (await (await fetch(`http://127.0.0.1:${port()}/json/version`)).json()) as { Browser?: string }; browserLog += `version ${v.Browser}; dist ${DIST} has manifest: ${fs.existsSync(path.join(DIST, 'manifest.json'))}\n` } catch {}
  // what the profile's Preferences say of the extension (installed? turned off, and why?)
  for (const f of ['Secure Preferences', 'Preferences']) {
    try {
      const e = JSON.parse(fs.readFileSync(path.join(ud, 'Default', f), 'utf8'))?.extensions?.settings?.[DEV]
      browserLog += `${f}: ${e ? JSON.stringify({ state: e.state, disable_reasons: e.disable_reasons, location: e.location, path: e.path, withholding: e.withholding_permissions }) : 'no entry'}\n`
    } catch (err) { browserLog += `${f}: ${String(err).slice(0, 80)}\n` }
  }
  try { return ((await (await fetch(`http://127.0.0.1:${port()}/json/list`)).json()) as { type: string; url: string }[]).map((t) => `${t.type}:${t.url}`).join(', ') } catch (e) { return String(e) }
}
/** what Chrome answers the extension's native message now, asked in an extension page of the running browser */
async function nativeAnswer(): Promise<string> {
  try {
    if (!fs.existsSync(path.join(ud, 'DevToolsActivePort'))) return 'no browser'
    const t = (await (await fetch(`http://127.0.0.1:${port()}/json/new?chrome-extension://${DEV}/history.html`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string }
    await Bun.sleep(1000)
    return await new Promise<string>((resolve) => {
      const ws = new WebSocket(t.webSocketDebuggerUrl)
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { awaitPromise: true, returnByValue: true, expression: `chrome.runtime.sendNativeMessage('com.mycel.chrome_host', { type: 'hello', mark: '${'A'.repeat(43)}' }).then((r) => JSON.stringify(r), (e) => 'error: ' + e.message)` } }))
      ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); if (d.id === 1) { ws.close(); resolve(String(d.result?.result?.value ?? JSON.stringify(d))) } }
      ws.onerror = () => resolve('ws error')
      setTimeout(() => resolve('timeout'), 35_000)
    })
  } catch (e) { return String(e) }
}
const links = async () => (await h.api('alice').call(API.chromeLinks, {})).links
const port = () => fs.readFileSync(path.join(ud, 'DevToolsActivePort'), 'utf8').split('\n')[0]
const pages = async () => (await (await fetch(`http://127.0.0.1:${port()}/json/list`)).json()) as { url: string; webSocketDebuggerUrl?: string }[]

/** The browser on `profile` with the extension added (the same onInstalled "install" as a store install), started by
 * Playwright. CHROME_BIN must be Chromium or Chrome for Testing: Google Chrome ignores --load-extension (a GitHub
 * runner sets CHROME_BIN=/usr/bin/google-chrome: clear it). */
async function startBrowser(profile: string) {
  for (const f of ['DevToolsActivePort', 'SingletonLock', 'SingletonSocket', 'SingletonCookie']) fs.rmSync(path.join(ud, f), { force: true })
  browser = await chromium.launchPersistentContext(ud, {
    headless: false,
    ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}),
    args: [`--profile-directory=${profile}`, `--load-extension=${DIST}`, `--disable-extensions-except=${DIST}`, '--remote-debugging-port=0', '--window-position=-3000,-3000', '--window-size=900,700'],
  })
}
async function stopBrowser() {
  const b = browser
  browser = undefined
  await b?.close().catch(() => {})
}

beforeAll(async () => {
  if (process.platform !== 'darwin' && process.platform !== 'linux') throw new Error('macOS or Linux (Windows: tests/e2e/chrome-app-link-windows.ts)')
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
  if (!fs.existsSync(HELPER)) throw new Error('build the helper first: bash desktop/native/chrome-host/build.sh')
  h = await startHarness({ name: 'chrome-app-autoconnect' })
  ud = fs.mkdtempSync(path.join(os.tmpdir(), 'chac-ud-'))
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'chac-'))
  fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' }, 'Profile 2': { name: 'Home' } } } }))
  bin = process.env.CHROME_BIN || chromium.executablePath()
  // the team page on screen, as web/src/lib/chromeAppLink.ts answers the app
  const page: PageLike = {
    isDestroyed: () => false,
    send: (channel, payload: any) => {
      if (channel === 'bridge:chrome-linked') return void notices.push(payload)
      if (channel === 'bridge:chrome-profile-known') {
        known.push(payload)
        void (async () => {
          const l = (await links()).find((x) => x.id === payload.linkId)
          if (l && l.appProfile !== payload.appProfile) await h.api('alice').call(API.chromeUpdateLink, { params: { id: payload.linkId }, body: { appProfile: payload.appProfile } })
        })()
        return
      }
      if (channel !== 'bridge:chrome-pair-request') return
      h.ctx.db.query('DELETE FROM login_attempts').run()
      void h.api('alice').call(API.chromePair, { body: { challenge: payload.challenge, ...(payload.appProfile ? { appProfile: payload.appProfile } : {}) } }).then((r) => host.answer(page, payload.id, { code: r.code }), () => host.answer(page, payload.id, null))
    },
  }
  host = new ChromeProfilesHost({
    userData, dataDirName: 'Team AX', dev: true, execPath: '/nowhere/Electron',
    env: { platform: process.platform, home: os.homedir(), overrides: true, env: { MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${bin}`, MYCEL_CHROME_HOST_HELPER: HELPER } },
    team: () => ({ origin: h.url, name: 'Acme', page }),
    // Settings' Add to Chrome: what it would open is recorded (Chromium has no store to add from)
    exec: async (_file, args) => { opened.push(args); return true },
  })
  const hello = host.hello.bind(host)
  host.hello = async (x) => { const r = await hello(x); hellos.push(`${Object.keys(x).join(',')} -> ${r.type}${r.type === 'error' ? ` ${r.reason}` : ''}`); return r }
  host.start()
  expect(host.register()).toEqual([path.join(ud, 'NativeMessagingHosts', 'com.mycel.chrome_host.json')])
})

afterAll(async () => {
  host?.stop()
  await stopBrowser()
  await h?.close()
  for (const d of [ud, userData]) if (d) fs.rmSync(d, { recursive: true, force: true })
})

test('Add to Chrome: each profile links by itself, no Connect, no pair page, and says Connected', async () => {
  expect(host.list().map((p) => [p.dir, p.installed])).toEqual([['Default', false], ['Profile 2', false]])
  // Settings › AI browser › Add to Chrome on "Work": the store page in that profile
  expect(await host.connect({ browser: 'chrome', dir: 'Default' })).toBe('store')
  expect(opened.at(-1)?.at(-1)).toContain('chromewebstore.google.com')
  // the person adds the extension there (the browser installs it: onInstalled "install")
  await startBrowser('Default')
  await until(() => fs.existsSync(path.join(ud, 'DevToolsActivePort')), 'browser up')
  const first = await until(async () => { const l = await links(); return l.length === 1 ? l[0] : null }, 'Work linked by itself')
  expect(first.label).toBe('Work')
  expect(first.appProfile).toMatch(/^[0-9a-f]{32}:chrome\/Default$/)
  // the second profile: Add to Chrome there too (the app opens its store page), then added in the running browser
  expect(await host.connect({ browser: 'chrome', dir: 'Profile 2' })).toBe('store')
  await new Promise((r) => spawn(bin, [`--user-data-dir=${ud}`, '--profile-directory=Profile 2', 'about:blank'], { stdio: 'ignore' }).on('exit', r))
  const both = await until(async () => { const l = await links(); return l.length === 2 ? l : null }, 'Home linked by itself')
  expect(both.map((l) => l.label).sort()).toEqual(['Home', 'Work'])
  expect(both.find((l) => l.label === 'Home')!.appProfile).toMatch(/:chrome\/Profile 2$/)
  // no Connect was pressed: the app opened nothing but the store page (the browser first when it was closed)
  expect(opened.flat().filter((a) => a.includes('://'))).toEqual([expect.stringContaining('chromewebstore.google.com'), expect.stringContaining('chromewebstore.google.com')])
  // the app's notice with Undo for each, and every row of the app's list is connected (its link known)
  await until(() => notices.length === 2, 'the notices with Undo')
  expect(notices.map((n) => n.label).sort()).toEqual(['Home', 'Work'])
  const listed = await until(() => { const l = host.list(); return l.every((p) => p.installed && p.linkId) ? l : null }, 'each profile knows its link')
  expect(Object.fromEntries(listed.map((p) => [p.dir, p.linkId]))).toEqual({ Default: both.find((l) => l.label === 'Work')!.id, 'Profile 2': both.find((l) => l.label === 'Home')!.id })
  await until(async () => (await links()).filter((l) => l.online).length === 2, 'both online')
  // each profile shows one "Connected to Acme" tab, and never a pair page with a nonce
  const done = await until(async () => { const p = (await pages()).filter((x) => x.url.startsWith(`chrome-extension://${DEV}/pair.html`)); return p.length === 2 ? p : null }, 'the Connected tabs')
  expect((await pages()).some((p) => p.url.includes('nonce='))).toBe(false)
  if (SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true })
    const b = await chromium.connectOverCDP(`http://127.0.0.1:${port()}`)
    let i = 0
    for (const ctx of b.contexts()) for (const p of ctx.pages()) if (p.url().startsWith(`chrome-extension://${DEV}/pair.html`)) {
      await p.setViewportSize({ width: 900, height: 600 }).catch(() => {})
      await p.screenshot({ path: path.join(SHOTS, `connected-tab-${++i}.png`) })
    }
    await b.close().catch(() => {})
  }
  expect(done.length).toBe(2)
})

test('a link whose profile the team and the app do not know (as from the icon, the app restarted) gets it back from the extension', async () => {
  const work = (await links()).find((l) => l.label === 'Work')!
  h.ctx.db.query('UPDATE chrome_links SET app_profile = NULL WHERE id = ?').run(work.id)
  ;(host as unknown as { held: Map<string, string> }).held.clear()
  expect(host.list().find((p) => p.dir === 'Default')!.linkId).toBeUndefined()
  known.length = 0
  // the browser starts again (a store build hears onStartup; Chromium does not send it to a command-line extension,
  // whose worker start tells the app once its last word is old: made old here)
  const b = await chromium.connectOverCDP(`http://127.0.0.1:${port()}`)
  const workers = b.contexts().flatMap((c) => c.serviceWorkers()).filter((w) => w.url().startsWith(`chrome-extension://${DEV}/`))
  expect(workers.length).toBeGreaterThan(0)
  for (const w of workers) await w.evaluate(() => (globalThis as any).chrome.storage.local.remove('appTold'))
  await b.close().catch(() => {})
  await stopBrowser()
  await startBrowser('Default')
  await until(() => known.some((k) => k.linkId === work.id), 'the extension told the app its link')
  const back = await until(async () => (await links()).find((l) => l.id === work.id && l.appProfile), 'the team keeps the profile on the link')
  expect(back.appProfile).toMatch(/:chrome\/Default$/)
  expect(host.list().find((p) => p.dir === 'Default')!.linkId).toBe(work.id)
  // still one link per profile, nothing new
  expect((await links()).length).toBe(2)
})
