// End to end on a real Windows computer or Linux machine (docs/decisions/20261202-chrome-local-installer.md): the path
// a person takes, in throwaway folders and a throwaway browser profile. Run there by hand (the release's QA; not a CI
// test; the Mac's is tests/e2e/chrome-standalone.test.ts):
//   Windows: bun build --compile --target=bun-windows-x64 tests/e2e/chrome-standalone-installer.ts --outfile e2e.exe
//            e2e.exe <work folder> <chrome.exe of Chrome for Testing> <the unpacked dev extension> <the installer exe>
//            (USERPROFILE, LOCALAPPDATA, APPDATA pointed at throwaway folders; it writes HKCU keys and checks the
//            removal at the end takes every one away again)
//   Linux:   bun tests/e2e/chrome-standalone-installer.ts <work> <chromium> <extension> <the .deb>   (as root in a
//            throwaway container: dpkg installs the package, as the Software app does)
// Steps: the browser (headless, a throwaway profile "Work", the dev extension) → the popup's Download → the guide page
// waits → the installer (Windows: the exe with no arguments; Linux: the package) → the guide says "almost done" by
// itself (Linux: after the connector set up this person's AI apps, asked by the guide) → an MCP session as Claude Code
// starts it → "in use" → it opens a page of this computer after the site question (Always allow in the extension's
// window) and reads its secret word → the popup's "Remove from this computer" → nothing of ours left.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const [work, chrome, ext, installer] = process.argv.slice(2)
if (!work || !chrome || !ext || !installer) { console.log('usage: e2e <work> <browser> <extension folder> <installer>'); process.exit(2) }
const WIN = process.platform === 'win32'
const DEV = 'mjajhjlbdnncdbjdmlncmhdpcombjjgk'
const SECRET = `PERIWINKLE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
const ud = path.join(work, 'ud')
const base = WIN ? path.join(process.env.LOCALAPPDATA!, 'trina-chrome') : path.join(os.homedir(), '.trina-chrome')
const program = WIN ? path.join(base, 'bin', 'trina-chrome.exe') : '/opt/trina-chrome/trina-chrome'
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

fs.mkdirSync(path.join(ud, 'Default'), { recursive: true })
fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }))
// a development run lets the dev extension id in (the installer never takes it from outside)
fs.mkdirSync(base, { recursive: true })
fs.writeFileSync(path.join(base, 'dev'), 'x')
// a stand-in for Claude Code (its npm command on Windows): it records how setup called it
const fakeBin = path.join(os.homedir(), '.local', 'bin')
fs.mkdirSync(fakeBin, { recursive: true })
if (WIN) fs.writeFileSync(path.join(fakeBin, 'claude.cmd'), `@echo %* >> "${path.join(work, 'claude-calls.txt')}"\r\n`)
else fs.writeFileSync(path.join(fakeBin, 'claude'), `#!/bin/sh\necho "$*" >> "${path.join(work, 'claude-calls.txt')}"\n`, { mode: 0o755 })
const env = { ...process.env, MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${chrome}`, TRINA_CHROME_NO_DIALOG: '1' }

const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response(`<!doctype html><title>Local test page</title><p>The secret word is ${SECRET}.</p>`, { headers: { 'content-type': 'text/html' } }) })
const browser = spawn(chrome, [`--user-data-dir=${ud}`, '--profile-directory=Default', '--headless=new', '--lang=en-US', ...(WIN ? [] : ['--no-sandbox']), '--host-resolver-rules=MAP trina.app 0.0.0.0', `--load-extension=${ext}`, `--disable-extensions-except=${ext}`, '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore', env })

const devtools = () => `http://127.0.0.1:${fs.readFileSync(path.join(ud, 'DevToolsActivePort'), 'utf8').split('\n')[0]}`
const targets = async () => (await (await fetch(`${devtools()}/json/list`)).json()) as { url: string; webSocketDebuggerUrl: string }[]
function evalIn(ws: string, expression: string): Promise<unknown> {
  return new Promise((resolve) => {
    const s = new WebSocket(ws)
    const t = setTimeout(() => { s.close(); resolve(undefined) }, 5000)
    s.onopen = () => s.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
    s.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id === 1) { clearTimeout(t); s.close(); resolve(m.result?.result?.value) } }
    s.onerror = () => { clearTimeout(t); resolve(undefined) }
  })
}
// plain spaces: t() keeps product names together with no-break spaces
const textOf = async (ws: string) => String(await evalIn(ws, 'document.querySelector("main")?.innerText ?? ""')).replace(/\u00a0/g, ' ')

function mcp() {
  const p = spawn(program, ['mcp'], { env, stdio: ['pipe', 'pipe', 'inherit'] })
  let buf = ''
  const waiting = new Map<number, (m: any) => void>()
  p.stdout!.on('data', (c) => {
    buf += c.toString()
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)?.(m) }
  })
  let n = 0
  const rpc = (method: string, params: unknown = {}) => new Promise<any>((resolve) => { const id = ++n; waiting.set(id, resolve); p.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`) })
  return { rpc, close: () => { p.stdin!.end(); setTimeout(() => p.kill(), 1000) } }
}

try {
  await until(() => fs.existsSync(path.join(ud, 'DevToolsActivePort')), 'browser up')
  await Bun.sleep(3000)
  const popup = ((await (await fetch(`${devtools()}/json/new?chrome-extension://${DEV}/popup.html`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl
  const first = await until(async () => { const t = await textOf(popup); return t.includes('Download the installer') ? t : null }, 'the popup')
  check(!!first && !first.includes('coming soon'), `popup offers this system's installer: ${JSON.stringify(first?.split('\n')[1] ?? '')}`)
  await evalIn(popup, 'document.querySelector("[data-testid=local-download]").click()')
  const guide = (await until(async () => (await targets()).find((t) => t.url.startsWith(`chrome-extension://${DEV}/setup.html`)), 'guide'))?.webSocketDebuggerUrl ?? ''
  const waiting = await until(async () => { const t = await textOf(guide); return t.includes('Waiting for the installer') ? t : null }, 'guide waits')
  check(!!waiting && (WIN ? waiting.includes('Trina-AX-Chrome-Setup-') && waiting.includes('Run anyway') : waiting.includes('.deb') && waiting.includes('Software app')), 'guide shows this system\'s steps and waits')

  const key = 'HKCU\\Software\\Google\\Chrome for Testing\\NativeMessagingHosts\\com.mycel.chrome_local'
  const regq = (k: string) => spawnSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'), ['query', k], { encoding: 'utf8' })
  if (WIN) {
    const r = spawnSync(installer, [], { env, encoding: 'utf8', timeout: 120_000, cwd: path.dirname(installer) })
    console.log(r.stdout)
    check(r.status === 0, 'the installer (no arguments) finished')
    // the installer writes the store ids only and turns the public dev id off (re-audit 2026-12-03 P3-3); this test's
    // extension is the dev build: it is let in again the way a development run does
    check(regq('HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.mycel.chrome_local').status === 0, 'the installer registered the helper with Chrome')
    const dev = spawnSync(program, ['install', '--dev', '--profiles=none'], { env, encoding: 'utf8', timeout: 120_000 })
    check(dev.status === 0 && regq(key).status === 0, 'install --dev for this test\'s extension (and Chrome for Testing)')
    // Chrome refused the dev build's id until then (the extension shows "blocked" and does not retry by itself)
    await evalIn(guide, `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === 'Check again'); b?.click() })()`)
  } else {
    const r = spawnSync('dpkg', ['-i', installer], { encoding: 'utf8', timeout: 120_000 })
    console.log(r.stdout, r.stderr)
    check(r.status === 0, 'the package installed')
    const sys = JSON.parse(fs.readFileSync('/etc/chromium/native-messaging-hosts/com.mycel.chrome_local.json', 'utf8'))
    check(sys.path === program && sys.allowed_origins.length === 1, 'the package\'s manifest: our program, the store id')
    check(!fs.existsSync(path.join(base, 'state.json')), 'the package wrote nothing in the home folder')
    // the dev extension's id is not the store's: a per-user manifest for this test run only (as install --dev writes),
    // in the folder a browser started with --user-data-dir reads
    const userDir = path.join(ud, 'NativeMessagingHosts')
    fs.mkdirSync(userDir, { recursive: true })
    fs.writeFileSync(path.join(userDir, 'com.mycel.chrome_local.json'), JSON.stringify({ ...sys, allowed_origins: [`chrome-extension://${DEV}/`] }))
  }
  const almost = await until(async () => { const t = await textOf(guide); return t.includes('Almost done') ? t : null }, 'almost done', 60_000)
  check(!!almost, `the guide noticed by itself: ${JSON.stringify(almost?.split('\n').find((l) => l.includes('Almost')) ?? '')}`)

  const s = mcp()
  await s.rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' } })
  const list = (await s.rpc('tools/call', { name: 'list_browser_profiles', arguments: {} })).result.content[0].text as string
  console.log(list)
  check(/"Work".* · connected/.test(list) && !/not connected/.test(list), `MCP session sees the profile "Work" over its ${WIN ? 'named pipe' : 'socket'}`)
  check(!!(await until(async () => (await textOf(guide)).includes('Claude Code is using this Chrome'), 'in use', 20_000)), 'the guide says Claude Code is using this Chrome')
  let stop = false
  void (async () => { while (!stop) { for (const t of await targets().catch(() => [])) if (t.url.includes('/ask.html')) await evalIn(t.webSocketDebuggerUrl, 'document.querySelector("[data-decision=always]")?.click()'); await Bun.sleep(300) } })()
  await Promise.race([s.rpc('tools/call', { name: 'navigate', arguments: { url: `http://localhost:${server.port}/`, profile: 'Work' } }), Bun.sleep(60_000)])
  const page = await Promise.race([s.rpc('tools/call', { name: 'get_page_text', arguments: { profile: 'Work' } }), Bun.sleep(30_000).then(() => null)])
  stop = true
  check(JSON.stringify(page).includes(SECRET), 'navigate + get_page_text read the page of this computer')
  const run = fs.readdirSync(path.join(base, 'run'))
  check(WIN ? run.some((n) => n.endsWith('.json')) && !run.some((n) => n.endsWith('.sock')) : run.some((n) => n.endsWith('.sock')), `endpoint files: ${run.join(', ')}`)
  s.close()

  check(fs.readFileSync(path.join(work, 'claude-calls.txt'), 'utf8').includes(`mcp add --scope user trina-chrome -- ${program} mcp`), `Claude Code${WIN ? ' (npm .cmd)' : ''} got the MCP server`)
  // "Remove from this computer" in the popup, as a person does it: the helper runs the uninstall while Chrome runs
  await evalIn(popup, 'location.reload()')
  const click = (label: string) => evalIn(popup, `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.replace(/\\u00a0/g, ' ') === ${JSON.stringify(label)}); b?.click(); return !!b })()`)
  await until(async () => (await textOf(popup)).includes('Stop using with Claude Code'), 'popup ready')
  check(await click('Stop using with Claude Code · Codex') === true, 'Stop using asks first')
  await until(async () => (await textOf(popup)).includes('remove it from this computer too'), 'the question')
  check(await click('Remove from this computer') === true, 'Remove from this computer pressed')
  if (WIN) {
    const gone = await until(() => regq('HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.mycel.chrome_local').status !== 0 && regq('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TrinaAXChrome').status !== 0, 'keys gone', 30_000)
    check(!!gone && regq(key).status !== 0, 'the popup\'s remove left no registry key')
  } else {
    check(!!(await until(() => fs.readFileSync(path.join(work, 'claude-calls.txt'), 'utf8').includes('mcp remove --scope user trina-chrome'), 'removed from Claude Code', 30_000)), 'the popup\'s remove took it out of Claude Code')
  }
  check(!!(await until(async () => (await textOf(popup)).includes('Removed from this computer'), 'removed line', 15_000)), 'the popup says it was removed')
  check(!!(await until(() => !fs.existsSync(base), 'folder gone', 30_000)), 'the program folder is gone (the helper cleaned up as it ended)')
  if (WIN) {
    const temp = process.env.TEMP ?? ''
    check(!!(await until(() => !fs.readdirSync(temp).some((n) => n.startsWith('trina-chrome-removed-')), 'temp copy gone', 60_000)), 'no copy left in the temporary folder')
  } else {
    const r = spawnSync('dpkg', ['-r', 'trina-chrome'], { encoding: 'utf8' })
    check(r.status === 0 && !fs.existsSync(program) && !fs.existsSync('/etc/chromium/native-messaging-hosts/com.mycel.chrome_local.json'), 'removing the package takes the program and the manifests')
  }
} finally {
  browser.kill()
  server.stop(true)
}
console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
process.exit(failures ? 1 : 0)
