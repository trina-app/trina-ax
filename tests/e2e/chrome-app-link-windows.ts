// App-led linking on a real Windows computer (docs/decisions/20261203-desktop-chrome-pair-winlinux.md): the app's pair
// module (main/chrome-profiles.ts) in this process, the real helper (mycel-term.exe, a development build) registered in
// HKCU, Chrome for Testing with the unpacked dev extension in a throwaway profile "Work", and a stand-in team server that
// answers the extension's redeem (the team's code itself comes from a fake team page, as tests/e2e/chrome-app-link.test.ts
// gets it from the real server on a Mac and Linux). connect() opens the profile on the pair page the way the app does;
// the extension asks the app through the helper and the named pipe (key first), spends the code at the team and tells
// the app, which shows its notice. Then the pipe's key is checked: a connection with a wrong key gets nothing. The HKCU
// keys it writes are removed at the end and checked gone. Run by hand on the Windows QA PC (not a CI test):
//   bun build --compile --target=bun-windows-x64 tests/e2e/chrome-app-link-windows.ts --outfile e2e-pair.exe
//   e2e-pair.exe <work folder> <chrome.exe of Chrome for Testing> <the unpacked dev extension> <mycel-term.exe> [release]
// `release`: the helper is a release build (build.sh win) and this runner is copied next to it as "<product>.exe" (the
// app's program name): the pipe and the key file are the ones both sides work out by themselves (APPDATA and
// LOCALAPPDATA pointed at throwaway folders by the caller), with no development overrides, and the helper's check that
// the pipe's server is the app next to it is the real one.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { ChromeProfilesHost, type PageLike } from '../../desktop/src/main/chrome-profiles'
import { WINDOWS_HOST_KEYS } from '../../desktop/src/common/chrome-profiles'

const [work, chrome, ext, helper, mode] = process.argv.slice(2)
const release = mode === 'release'
if (!work || !chrome || !ext || !helper) { console.log('usage: e2e-pair <work> <chrome.exe> <extension> <mycel-term.exe>'); process.exit(2) }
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
// a release run: the app's default folder (in the throwaway APPDATA), so the pipe and key are the fixed ones
const userData = release ? path.join(process.env.APPDATA!, 'Team AX') : path.join(work, 'userData')
fs.mkdirSync(path.join(ud, 'Default'), { recursive: true })
fs.mkdirSync(userData, { recursive: true })
fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }))

// the stand-in team: only the redeem the extension makes (CORS for extensions, no cookies)
const redeemed: unknown[] = []
const team = Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const cors = { 'access-control-allow-origin': req.headers.get('origin') ?? '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' }
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (new URL(req.url).pathname === '/api/chrome/redeem' && req.method === 'POST') {
      redeemed.push(await req.json())
      return Response.json({ token: secret(), linkId: 'link-1', label: 'Work', user: { name: 'Kim', username: 'kim' }, team: { name: 'Acme' }, teamHosts: ['127.0.0.1'] }, { headers: cors })
    }
    return new Response('not here', { status: 404, headers: cors })
  },
})
const origin = `http://127.0.0.1:${team.port}`

const notices: unknown[] = []
const page: PageLike = {
  isDestroyed: () => false,
  send: (channel, payload: any) => {
    if (channel === 'bridge:chrome-linked') return void notices.push(payload)
    if (channel === 'bridge:chrome-pair-request') setTimeout(() => host.answer(page, payload.id, { code: secret() }), 50)
  },
}
const env = { ...process.env, MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${chrome}`, MYCEL_CHROME_HOST_HELPER: helper }
const host = new ChromeProfilesHost({ userData, dataDirName: 'Team AX', dev: true, execPath: path.join(work, 'nowhere', 'Electron.exe'), team: () => ({ origin, name: 'Acme', page }), env: { platform: 'win32', home: process.env.USERPROFILE!, overrides: true, env } })
host.start()
const pipe = host.socket!
const keyFile = release
  ? fs.readdirSync(path.join(process.env.LOCALAPPDATA!, 'Team AX', 'chrome')).map((n) => path.join(process.env.LOCALAPPDATA!, 'Team AX', 'chrome', n)).find((f) => f.endsWith('.key'))!
  : path.join(userData, 'chrome', 'pair.key')
console.log(`pipe ${pipe}; key file ${keyFile}`)
// a development run tells the browser (and so the helper it starts) its pipe and key; a release helper ignores them
if (!release) {
  process.env.MYCEL_CHROME_PAIR_SOCKET = pipe
  process.env.MYCEL_CHROME_PAIR_KEY = keyFile
}
const regq = (k: string) => spawnSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'), ['query', k], { encoding: 'utf8' })
const keys = Object.values(WINDOWS_HOST_KEYS).map((k) => `${k}\\com.mycel.chrome_host`)

const browser = spawn(chrome, [`--user-data-dir=${ud}`, '--profile-directory=Default', '--lang=en-US', `--load-extension=${ext}`, `--disable-extensions-except=${ext}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore', env: process.env })
try {
  const files = host.register()
  check(files.length === 1 + keys.length && regq(keys[0]!).status === 0, `registered: ${files[0]} and ${files.length - 1} HKCU keys`)
  check(fs.existsSync(keyFile) && /^[0-9a-f]{64}$/.test(fs.readFileSync(keyFile, 'utf8')), 'the pipe\'s key in the app\'s folder')
  await until(() => host.list().some((p) => p.installed), 'the extension in the profile', 60_000)
  check(await host.unavailable() === null, 'the app can pair (pipe listening, helper, registered)')
  const r = await host.connect({ browser: 'chrome', dir: 'Default' })
  check(r === 'pair', `connect opened the profile on the pair page: ${r}`)
  const notice = await until(() => notices[0], 'linked notice', 60_000)
  check(!!notice && redeemed.length === 1, `linked with no click: ${JSON.stringify(notice)}`)
  // a connection without the right key gets nothing
  const got = await new Promise<string>((resolve) => {
    let out = ''
    const c = net.connect(pipe, () => c.write(`${JSON.stringify({ key: 'f'.repeat(64) })}\n${JSON.stringify({ origin: 'chrome-extension://mjajhjlbdnncdbjdmlncmhdpcombjjgk/', request: { type: 'hello' } })}\n`))
    c.on('data', (d) => { out += d.toString() })
    c.on('close', () => resolve(out))
    c.on('error', () => resolve(out))
    setTimeout(() => { c.destroy(); resolve(`${out}(open)`) }, 5000)
  })
  check(got === '', `a wrong key gets nothing (${JSON.stringify(got)})`)
} finally {
  browser.kill()
  host.stop()
  team.stop(true)
  for (const k of keys) spawnSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'), ['delete', k, '/f'], { stdio: 'ignore' })
}
check(keys.every((k) => regq(k).status !== 0), 'no HKCU key of ours left')
console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
process.exit(failures ? 1 : 0)
