// A browser profile connects by itself when the extension is added, on a real Windows computer (docs/decisions/
// 20261205-chrome-install-connects-itself.md). The app's pair module (main/chrome-profiles.ts) in this process, the real
// helper (mycel-term.exe, a development build) registered for Chrome for Testing, which on Windows reads Google Chrome's
// key (HKCU\Software\Google\Chrome\NativeMessagingHosts): that key's value (an installed app's) is kept and put back
// exactly at the end; Edge's and Brave's are never written. A throwaway
// profile "Work" without the extension, and a stand-in team server that answers the extension's redeem. Settings' "Add
// to Chrome" opens the store page (recorded: Chrome for Testing has no store); then the extension is added to the profile
// (the browser starts with it: onInstalled "install"), asks the app through the helper and the named pipe, and links with
// no Connect and no pair page; the app shows its notice, knows the profile's link, and the profile shows one "Connected"
// tab (a screenshot of it in <work>/connected-tab.png). The key it wrote is removed at the end and checked gone.
// Run by hand on the Windows QA PC (not a CI test):
//   bun build --compile --target=bun-windows-x64 tests/e2e/chrome-app-autoconnect-windows.ts --outfile e2e-autoconnect.exe
//   e2e-autoconnect.exe <work folder> <chrome.exe of Chrome for Testing> <the unpacked dev extension> <mycel-term.exe>
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ChromeProfilesHost, type PageLike } from '../../desktop/src/main/chrome-profiles'
import { systemReg, WINDOWS_HOST_KEYS, type WinReg } from '../../desktop/src/common/chrome-profiles'

const [work, chrome, ext, helper] = process.argv.slice(2)
if (!work || !chrome || !ext || !helper) { console.log('usage: e2e-autoconnect <work> <chrome.exe> <extension> <mycel-term.exe>'); process.exit(2) }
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

const ud = path.join(work, 'ud')
const userData = path.join(work, 'userData')
fs.rmSync(ud, { recursive: true, force: true })
fs.mkdirSync(path.join(ud, 'Default'), { recursive: true })
fs.mkdirSync(userData, { recursive: true })
fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }))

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
const notices: unknown[] = []
const known: unknown[] = []
const page: PageLike = {
  isDestroyed: () => false,
  send: (channel, payload: any) => {
    if (channel === 'bridge:chrome-linked') return void notices.push(payload)
    if (channel === 'bridge:chrome-profile-known') return void known.push(payload)
    if (channel === 'bridge:chrome-pair-request') setTimeout(() => host.answer(page, payload.id, { code: secret() }), 50)
  },
}
// Chrome for Testing reads Google Chrome's key (and its own): only those two, each put back as it was at the end
const CFT = `${WINDOWS_HOST_KEYS.cft}\\com.mycel.chrome_host`
const CHROME = `${WINDOWS_HOST_KEYS.chrome}\\com.mycel.chrome_host`
const OURS = [CFT, CHROME]
const real = systemReg()
const reg: WinReg = { get: (k) => (OURS.includes(k) ? real.get(k) : null), set: (k, v) => (OURS.includes(k) ? real.set(k, v) : true) }
const before = Object.fromEntries(OURS.map((k) => [k, real.get(k)]))
console.log(`kept: ${JSON.stringify(before)}`)
const opened: string[][] = []
const env = { ...process.env, MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${chrome}`, MYCEL_CHROME_HOST_HELPER: helper }
const host = new ChromeProfilesHost({
  userData, dataDirName: 'Team AX', dev: true, execPath: path.join(work, 'nowhere', 'Electron.exe'), reg,
  team: () => ({ origin, name: 'Acme', page }), env: { platform: 'win32', home: process.env.USERPROFILE!, overrides: true, env },
  exec: async (_f, args) => { opened.push(args); return true },
})
// what the extension asked and what the app answered (and, when it did not find the profile, what it could read)
const hello = host.hello.bind(host)
host.hello = async (h) => {
  const r = await hello(h)
  console.log(`  hello ${Object.keys(h).join(',')} -> ${r.type}${r.type === 'error' ? ` ${r.reason}` : ''}`)
  if (r.type === 'error') {
    const dir = path.join(ud, 'Default', 'Local Extension Settings')
    for (const id of fs.existsSync(dir) ? fs.readdirSync(dir) : []) for (const f of fs.readdirSync(path.join(dir, id))) {
      let how = 'read'
      try { how = fs.readFileSync(path.join(dir, id, f)).includes(Buffer.from(h.mark)) ? 'read, has the mark' : 'read' } catch (e) { how = String((e as Error).message).slice(0, 80) }
      console.log(`    ${id}/${f}: ${how}`)
    }
  }
  return r
}
host.start()
process.env.MYCEL_CHROME_PAIR_SOCKET = host.socket!
process.env.MYCEL_CHROME_PAIR_KEY = path.join(userData, 'chrome', 'pair.key')
let browser: ReturnType<typeof spawn> | undefined
try {
  const files = host.register()
  check(OURS.every((k) => real.get(k) === path.join(userData, 'chrome', 'com.mycel.chrome_host.json')), 'registered for Chrome for Testing (its key and Google Chrome\'s) only')
  check(host.list().length === 1 && !host.list()[0]!.installed, 'the profile "Work" has no extension yet')
  const r = await host.connect({ browser: 'chrome', dir: 'Default' })
  check(r === 'store' && opened.flat().some((a) => a.includes('chromewebstore.google.com')), `Add to Chrome opened the store page: ${r}`)
  // the extension is added to that profile (the browser starts with it: onInstalled "install")
  const t0 = Date.now()
  browser = spawn(chrome, [`--user-data-dir=${ud}`, '--profile-directory=Default', '--lang=ko', `--load-extension=${ext}`, `--disable-extensions-except=${ext}`, '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--window-size=1000,700', 'about:blank'], { stdio: 'ignore', env: process.env })
  const notice = await until(() => notices[0], 'linked notice', 60_000)
  if (!notice) {
    // what Chrome answers the extension's native message, asked in its own worker
    const port = fs.existsSync(path.join(ud, 'DevToolsActivePort')) ? fs.readFileSync(path.join(ud, 'DevToolsActivePort'), 'utf8').split('\n')[0] : null
    const targets = port ? ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[]) : []
    let w = targets.find((t) => t.type === 'service_worker' && t.url.includes('worker.js'))
    if (!w && port) w = (await (await fetch(`http://127.0.0.1:${port}/json/new?chrome-extension://mjajhjlbdnncdbjdmlncmhdpcombjjgk/history.html`, { method: 'PUT' })).json()) as typeof w
    await Bun.sleep(1500)
    console.log(`  worker: ${w?.url}`)
    if (w) console.log('  native answer:', await new Promise<string>((resolve) => {
      const ws = new WebSocket(w.webSocketDebuggerUrl)
      ws.onopen = () => ws.send(JSON.stringify({ id: 3, method: 'Runtime.evaluate', params: { awaitPromise: true, returnByValue: true, expression: `chrome.runtime.sendNativeMessage('com.mycel.chrome_host', { type: 'hello', mark: '${'A'.repeat(43)}' }).then((r) => JSON.stringify(r), (e) => 'error: ' + e.message)` } }))
      ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); if (d.id === 3) { ws.close(); resolve(JSON.stringify(d.result?.result?.value ?? d)) } }
      ws.onerror = () => resolve('ws error')
      setTimeout(() => resolve('timeout'), 40_000)
    }))
  }
  check(!!notice && redeemed.length === 1, `linked by itself in ${Math.round((Date.now() - t0) / 1000)} s, no Connect: ${JSON.stringify(notice)}`)
  check(opened.flat().every((a) => !a.includes('pair.html')), 'no pair page was opened by the app')
  const listed = await until(() => host.list().find((p) => p.linkId === 'link-work'), 'the profile knows its link', 30_000)
  check(!!listed, `Settings would show "Work" connected (its link known): ${JSON.stringify(listed)}`)
  check(known.length > 0, 'the team page was told which link the profile holds')
  // the "Connected" tab, from the browser's DevTools list, and a screenshot of it
  const port = await until(() => fs.existsSync(path.join(ud, 'DevToolsActivePort')) && fs.readFileSync(path.join(ud, 'DevToolsActivePort'), 'utf8').split('\n')[0], 'devtools port')
  const tab = await until(async () => ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { url: string; webSocketDebuggerUrl: string }[]).find((p) => p.url.includes('/pair.html')), 'the Connected tab')
  check(!!tab && !tab.url.includes('nonce='), `the Connected tab: ${tab?.url}`)
  if (tab) {
    // the page reads the team's language first (up to 3 s), then says where it connected
    const evalText = () => new Promise<string>((resolve) => {
      const ws = new WebSocket(tab.webSocketDebuggerUrl)
      ws.onopen = () => ws.send(JSON.stringify({ id: 2, method: 'Runtime.evaluate', params: { expression: 'document.body.innerText', returnByValue: true } }))
      ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); if (d.id === 2) { ws.close(); resolve(String(d.result?.result?.value ?? '')) } }
      ws.onerror = () => resolve('')
      setTimeout(() => resolve(''), 10_000)
    })
    const text = (await until(async () => { const t = await evalText(); return t.includes('Acme') ? t : null }, 'the Connected text', 15_000)) ?? ''
    const png = await new Promise<string | null>((resolve) => {
      const ws = new WebSocket(tab.webSocketDebuggerUrl)
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: { format: 'png' } }))
      ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); if (d.id === 1) { ws.close(); resolve(d.result?.data ?? null) } }
      ws.onerror = () => resolve(null)
      setTimeout(() => resolve(null), 10_000)
    })
    if (png) fs.writeFileSync(path.join(work, 'connected-tab.png'), Buffer.from(png, 'base64'))
    check(text.includes('Acme'), `it says connected to the team: ${JSON.stringify(text.slice(0, 120))}`)
  }
} finally {
  browser?.kill()
  host.stop()
  team.stop(true)
  for (const k of OURS) {
    const v = before[k]
    if (v == null) spawnSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'), ['delete', k, '/f'], { stdio: 'ignore' })
    else real.set(k, v)
  }
}
check(OURS.every((k) => real.get(k) === before[k]), `the keys are as they were: ${JSON.stringify(OURS.map((k) => real.get(k)))}`)
console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
process.exit(failures ? 1 : 0)
