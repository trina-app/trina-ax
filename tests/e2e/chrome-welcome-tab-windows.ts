// The first install's one tab (chrome-extension/src/welcome.ts) on a real Windows computer, with Chrome for Testing and
// the unpacked dev extension in throwaway user data folders (each a new install: onInstalled "install"):
//   1. nothing on this computer: "Do you have a Trina AX team?", Claude Code big; the small link opens the team's
//      Connect in the same tab; Not now closes it and a restarted browser opens nothing
//   2. only the Claude Code / Codex connector (the compiled trina-chrome-windows-x64.exe): Claude Code big
//   3. the desktop app's helper (mycel-term.exe, the app's pair module in this process), store page not opened by it:
//      Claude Code and the team as two equal buttons, Claude Code first
//   4. the app's Add to Chrome (it opened the store page): linked by itself, only the "Connected" tab
// Chrome for Testing reads Google Chrome's keys and its own (HKCU\Software\Google\Chrome[ for Testing]\
// NativeMessagingHosts): the four values it could read for com.mycel.chrome_host and com.mycel.chrome_local are kept,
// taken away for the run, and put back exactly at the end (checked). Clicks are real mouse events (CDP Input).
// Run by hand on the Windows QA PC (not a CI test):
//   bun build --compile --target=bun-windows-x64 tests/e2e/chrome-welcome-tab-windows.ts --outfile e2e-welcome.exe
//   e2e-welcome.exe <work folder> <chrome.exe of Chrome for Testing> <the unpacked dev extension> <mycel-term.exe> <trina-chrome-windows-x64.exe>
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ChromeProfilesHost, type PageLike } from '../../desktop/src/main/chrome-profiles'
import { systemReg, WINDOWS_HOST_KEYS } from '../../desktop/src/common/chrome-profiles'

const [work, chrome, ext, helper, localExe] = process.argv.slice(2)
if (!work || !chrome || !ext || !helper || !localExe) { console.log('usage: e2e-welcome <work> <chrome.exe> <extension> <mycel-term.exe> <trina-chrome-windows-x64.exe>'); process.exit(2) }
const DEV = 'mjajhjlbdnncdbjdmlncmhdpcombjjgk'
const EXT = `chrome-extension://${DEV}/`
let failures = 0
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failures++ }
const until = async <T>(f: () => T | Promise<T>, what: string, ms = 30_000): Promise<T | null> => {
  const end = Date.now() + ms
  for (;;) {
    const v = await Promise.resolve().then(f).catch(() => null)
    if (v) return v
    if (Date.now() > end) { console.log(`  (timed out: ${what})`); return null }
    await Bun.sleep(300)
  }
}
const secret = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
const shots = path.join(work, 'shots')
fs.mkdirSync(shots, { recursive: true })

// ------------------------------------------------------------------ the registry: kept, cleared, put back
const real = systemReg()
const KEYS = [WINDOWS_HOST_KEYS.chrome, WINDOWS_HOST_KEYS.cft].flatMap((k) => [`${k}\\com.mycel.chrome_host`, `${k}\\com.mycel.chrome_local`])
const before = Object.fromEntries(KEYS.map((k) => [k, real.get(k)]))
console.log(`kept: ${JSON.stringify(before)}`)
const regExe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
const clear = (k: string) => { if (real.get(k) != null) spawnSync(regExe, ['delete', k, '/f'], { stdio: 'ignore' }) }
const clearAll = () => { for (const k of KEYS) clear(k) }
/** the keys as they were: also written down first, to put back by hand if this run is killed */
fs.writeFileSync(path.join(work, 'kept-keys.json'), JSON.stringify(before, null, 2))
function restore() {
  for (const k of KEYS) {
    const v = before[k]
    if (v == null) clear(k)
    else real.set(k, v)
  }
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) process.on(sig, () => { restore(); process.exit(130) })

// ------------------------------------------------------------------ the browser over DevTools
let browser: ChildProcess | undefined
let ud = ''
const port = () => (fs.existsSync(path.join(ud, 'DevToolsActivePort')) ? fs.readFileSync(path.join(ud, 'DevToolsActivePort'), 'utf8').split('\n')[0] : null)
type Target = { type: string; url: string; webSocketDebuggerUrl: string }
const targets = async (): Promise<Target[]> => { const p = port(); return p ? ((await (await fetch(`http://127.0.0.1:${p}/json/list`)).json()) as Target[]) : [] }
const pagesOf = async (file: string) => (await targets()).filter((t) => t.type === 'page' && t.url.startsWith(`${EXT}${file}`))

/** one DevTools command on a page */
function cdp(t: Target, method: string, params: Record<string, unknown> = {}): Promise<any> {
  return new Promise((resolve) => {
    const ws = new WebSocket(t.webSocketDebuggerUrl)
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }))
    ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); if (d.id === 1) { ws.close(); resolve(d.result) } }
    ws.onerror = () => resolve(null)
    setTimeout(() => resolve(null), 15_000)
  })
}
const evaluate = async (t: Target, expression: string) => (await cdp(t, 'Runtime.evaluate', { expression, returnByValue: true }))?.result?.value
/** words with plain spaces (t() keeps product names together with no-break spaces) */
const plain = (s: unknown) => typeof s === 'string' ? s.replace(/\u00a0/g, ' ') : s
const textOf = async (t: Target) => String(plain(await evaluate(t, 'document.body.innerText')) ?? '')
async function shot(t: Target, name: string) {
  const r = await cdp(t, 'Page.captureScreenshot', { format: 'png' })
  if (r?.data) fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(r.data, 'base64'))
}
/** a real mouse click in the middle of the element */
async function click(t: Target, selector: string) {
  const at = (await evaluate(t, `(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null })()`)) as { x: number; y: number } | null
  if (!at) throw new Error(`no ${selector}`)
  await cdp(t, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
  await cdp(t, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 })
  await cdp(t, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 })
}

function fresh(name: string): string {
  ud = path.join(work, `ud-${name}`)
  fs.rmSync(ud, { recursive: true, force: true })
  fs.mkdirSync(path.join(ud, 'Default'), { recursive: true })
  fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }))
  return ud
}
function start(env: Record<string, string | undefined> = {}) {
  for (const f of ['DevToolsActivePort']) fs.rmSync(path.join(ud, f), { force: true })
  browser = spawn(chrome, [`--user-data-dir=${ud}`, '--profile-directory=Default', '--lang=en-US', `--load-extension=${ext}`, `--disable-extensions-except=${ext}`, '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--window-size=1000,760', 'about:blank'], { stdio: 'ignore', env: { ...process.env, ...env } })
}
/** closes the browser this run started (DevTools Browser.close, then its own process only) */
async function stop() {
  const p = port()
  if (p) {
    try {
      const v = (await (await fetch(`http://127.0.0.1:${p}/json/version`)).json()) as { webSocketDebuggerUrl: string }
      await cdp({ type: 'browser', url: '', webSocketDebuggerUrl: v.webSocketDebuggerUrl }, 'Browser.close')
    } catch { /* gone */ }
  }
  const b = browser
  browser = undefined
  if (b && b.exitCode === null) await Promise.race([new Promise((r) => b.once('exit', r)), Bun.sleep(8000)])
  if (b && b.exitCode === null) b.kill()
  await Bun.sleep(1000)
}
async function welcomeTab(): Promise<Target | null> {
  const t = await until(async () => (await pagesOf('popup.html?in=tab'))[0], 'the welcome tab', 40_000)
  if (!t) return null
  await until(async () => (await evaluate(t, `!!document.querySelector('[data-testid=welcome-not-now]')`)) === true, 'its buttons', 15_000)
  return t
}
const pickOf = (t: Target) => new URL(t.url).searchParams.get('pick')
const big = async (t: Target) => plain(await evaluate(t, `document.querySelector('[data-testid=welcome-big]')?.textContent`))
const small = async (t: Target) => plain(await evaluate(t, `document.querySelector('[data-testid=welcome-other]')?.textContent`))
const testid = async (t: Target, id: string) => plain(await evaluate(t, `document.querySelector('[data-testid=${id}]')?.textContent`))

// ------------------------------------------------------------------ the app's pair module and a stand-in team
const redeemed: unknown[] = []
const team = Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const cors = { 'access-control-allow-origin': req.headers.get('origin') ?? '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' }
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (new URL(req.url).pathname === '/api/chrome/redeem' && req.method === 'POST') {
      redeemed.push(await req.json())
      return Response.json({ token: secret(), linkId: 'link-work', label: 'Work', user: { name: 'Kim', username: 'kim' }, team: { name: 'Acme' }, teamHosts: ['127.0.0.1'] }, { headers: cors })
    }
    return new Response('not here', { status: 404, headers: cors })
  },
})
const origin = `http://127.0.0.1:${team.port}`
/** the app's pair module of the case running now (stopped in finally whatever happens) */
let current: ChromeProfilesHost | undefined
function appHost(name: string, storeOpened: boolean): ChromeProfilesHost {
  const userData = path.join(work, `app-${name}`)
  fs.rmSync(userData, { recursive: true, force: true })
  fs.mkdirSync(userData, { recursive: true })
  const page: PageLike = {
    isDestroyed: () => false,
    send: (channel, payload: any) => { if (channel === 'bridge:chrome-pair-request') setTimeout(() => host.answer(page, payload.id, { code: secret() }), 50) },
  }
  const env = { ...process.env, MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${chrome}`, MYCEL_CHROME_HOST_HELPER: helper }
  const host: ChromeProfilesHost = new ChromeProfilesHost({
    userData, dataDirName: 'Team AX', dev: true, execPath: path.join(work, 'nowhere', 'Electron.exe'),
    // only the two keys Chrome for Testing reads for the helper
    reg: { get: (k) => (KEYS.includes(k) ? real.get(k) : null), set: (k, v) => (KEYS.includes(k) ? real.set(k, v) : true) },
    team: () => ({ origin, name: 'Acme', page }), env: { platform: 'win32', home: process.env.USERPROFILE!, overrides: true, env },
    exec: async () => true,
  })
  const hello = host.hello.bind(host)
  host.hello = async (h) => { const r = await hello(h); console.log(`  hello ${Object.keys(h).join(',')} -> ${r.type}${r.type === 'error' ? ` ${r.reason}` : ''}`); return r }
  host.start()
  current = host
  process.env.MYCEL_CHROME_PAIR_SOCKET = host.socket!
  process.env.MYCEL_CHROME_PAIR_KEY = path.join(userData, 'chrome', 'pair.key')
  host.register()
  if (storeOpened) host.noteStoreOpened('chrome', 'Default')
  return host
}

try {
  clearAll()
  check(KEYS.every((k) => real.get(k) == null), 'no helper is registered for the run')

  console.log('=== 1. nothing on this computer')
  fresh('none')
  start()
  let t = await welcomeTab()
  check(!!t && pickOf(t) === 'ask', `one welcome tab, "do you have a team": ${t?.url}`)
  if (t) {
    check((await textOf(t)).includes('Do you have a Trina AX team?'), 'it asks whether they have a team')
    check((await big(t)) === 'Use with Claude Code or Codex' && (await small(t)) === 'I have a team invite or address', 'Claude Code big, the team invite small')
    check((await targets()).filter((x) => x.type === 'page' && x.url.startsWith(EXT)).length === 1, 'exactly one tab of the extension')
    await shot(t, '1-none-choice-tab')
    await click(t, '[data-testid=welcome-other]')
    check(!!(await until(async () => (await textOf(t!)).includes('Team address'), 'the team Connect', 10_000)), 'the small link opens the team Connect in the same tab')
    await shot(t, '1b-none-team-connect')
  }
  await stop()

  console.log('=== 1c. Not now closes it for good')
  fresh('none2')
  start()
  t = await welcomeTab()
  if (t) {
    await click(t, '[data-testid=welcome-big]')
    check(!!(await until(async () => (await evaluate(t!, `!!document.querySelector('[data-testid=local-download]')`)) === true, 'the download button', 10_000)), 'the big button goes on to the Claude Code setup (the Windows installer)')
    await shot(t, '1c-none-claude-code-path')
  }
  await stop()
  fresh('none3')
  start()
  t = await welcomeTab()
  if (t) {
    await click(t, '[data-testid=welcome-not-now]')
    check(!!(await until(async () => (await pagesOf('popup.html')).length === 0, 'the tab closed', 10_000)), 'Not now closes the tab')
  }
  await stop()
  start()
  await Bun.sleep(8000)
  check((await pagesOf('popup.html')).length === 0, 'a restarted browser opens it never again')
  await stop()

  console.log('=== 2. only the Claude Code / Codex connector')
  fresh('local')
  const home = path.join(work, 'home-local')
  fs.mkdirSync(home, { recursive: true })
  const manifest = path.join(work, 'com.mycel.chrome_local.json')
  fs.writeFileSync(manifest, JSON.stringify({ name: 'com.mycel.chrome_local', description: 'test', path: localExe, type: 'stdio', allowed_origins: [EXT] }))
  for (const k of [WINDOWS_HOST_KEYS.cft, WINDOWS_HOST_KEYS.chrome]) real.set(`${k}\\com.mycel.chrome_local`, manifest)
  start({ USERPROFILE: home, HOME: home })
  t = await welcomeTab()
  check(!!t && pickOf(t) === 'local', `Claude Code is the big button: ${t?.url}`)
  if (t) {
    check((await big(t)) === 'Use with Claude Code or Codex' && (await small(t)) === 'Connect to your Trina AX team', 'the team is the small link')
    await shot(t, '2-local-only-claude-code-big')
  }
  await stop()
  clearAll()

  console.log('=== 3. the desktop app is here, the store page not opened by it')
  fresh('app')
  let host = appHost('app', false)
  start()
  t = await welcomeTab()
  check(!!t && pickOf(t) === 'team', `the app is here: ${t?.url}`)
  if (t) {
    check((await testid(t, 'welcome-local')) === 'Use with Claude Code or Codex' && (await testid(t, 'welcome-team')) === 'Connect to your Trina AX team', 'Claude Code first, then the team')
    check((await evaluate(t, `(() => { const [a, b] = ['welcome-local', 'welcome-team'].map((i) => document.querySelector('[data-testid=' + i + ']')); const r = (e) => e.getBoundingClientRect(); return a.className === b.className && r(a).width === r(b).width && r(a).height === r(b).height && r(a).top < r(b).top && !document.querySelector('button.primary') })()`)) === true, 'the two buttons weigh the same, neither one filled')
    check((await textOf(t)).includes('The Trina AX app is on this computer'), 'it says the app is here')
    await shot(t, '3-app-not-store-two-equal')
  }
  check(redeemed.length === 0, 'nothing linked')
  await stop()
  host.stop()
  current = undefined
  clearAll()

  console.log("=== 4. the app's Add to Chrome")
  fresh('appled')
  host = appHost('appled', true)
  start()
  const done = await until(async () => (await pagesOf('pair.html'))[0], 'the Connected tab', 60_000)
  check(!!done, `the Connected tab: ${done?.url}`)
  if (done) {
    check(!!(await until(async () => /Connected to/.test(await textOf(done)), 'Connected text', 15_000)), 'it says Connected')
    await Bun.sleep(6000)
    check((await pagesOf('popup.html')).length === 0, 'no welcome tab')
    check((await targets()).filter((x) => x.type === 'page' && x.url.startsWith(EXT)).length === 1, 'exactly one tab of the extension')
    await shot(done, '4-app-led-connected-only')
  }
  check(redeemed.length === 1, 'linked once, by itself')
  await stop()
  host.stop()
  current = undefined
} catch (e) {
  check(false, `stopped: ${(e as Error).stack ?? e}`)
} finally {
  await stop().catch(() => {})
  current?.stop()
  team.stop(true)
  restore()
}
check(KEYS.every((k) => real.get(k) === before[k]), `the keys are as they were: ${JSON.stringify(KEYS.map((k) => real.get(k)))}`)
console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
process.exit(failures ? 1 : 0)
