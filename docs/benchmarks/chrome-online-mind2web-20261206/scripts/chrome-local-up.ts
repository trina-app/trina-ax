// Benchmark helper: real Google Chrome + the dev extension (unpacked) + the local program, all in throwaway folders.
// Mirrors tests/e2e/chrome-standalone-real.test.ts. Prints a JSON state file and stays alive until killed (by PID).
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const ROOT = process.env.TRINA_AX_REPO! // a checkout of Trina AX at the pinned SHA, built: chrome-extension/build.ts and chrome-extension/local/build.ts
const EXT = path.join(ROOT, 'chrome-extension', 'dist')
const LOCAL = process.env.LOCAL_DIST || path.join(ROOT, 'chrome-extension', 'local', 'dist')
const DEV = 'mjajhjlbdnncdbjdmlncmhdpcombjjgk' // CHROME_EXTENSION_IDS.dev (shared/src/chrome-native.ts)
const CHROME = process.env.MYCEL_TEST_REAL_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const OUT = process.argv[2]!
const base = process.argv[3]!
const until = async <T>(f: () => T | Promise<T>, what: string, ms = 30_000): Promise<NonNullable<T>> => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v as NonNullable<T>; if (Date.now() > end) throw new Error('timed out: ' + what); await Bun.sleep(250) } }
const home = fs.realpathSync(fs.mkdtempSync(path.join(base, 'home-')))
const ud = fs.realpathSync(fs.mkdtempSync(path.join(base, 'ud-')))
fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Bench', user_name: 'bench@example.invalid' } } } }))
const env = { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${CHROME}`, TRINA_CHROME_FROM: LOCAL }
const r = spawnSync('/bin/sh', [path.join(LOCAL, 'install.sh'), '--dev', '--profiles=none'], { env, encoding: 'utf8', timeout: 120_000 })
console.log(r.stdout, r.stderr)
if (r.status !== 0) process.exit(1)
const browser = spawn(CHROME, [`--user-data-dir=${ud}`, '--profile-directory=Default', '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--window-position=-3000,-3000', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore', env: { ...process.env, MYCEL_CHROME_DATA_DIRS: env.MYCEL_CHROME_DATA_DIRS, MYCEL_CHROME_BINARIES: env.MYCEL_CHROME_BINARIES } })
await until(() => fs.existsSync(path.join(ud, 'DevToolsActivePort')), 'browser up')
const devtools = () => `http://127.0.0.1:${fs.readFileSync(path.join(ud, 'DevToolsActivePort'), 'utf8').split('\n')[0]}`
const targets = async () => (await (await fetch(`${devtools()}/json/list`)).json()) as { url: string; webSocketDebuggerUrl: string }[]
function send(wsUrl: string, method: string, params: object = {}, ms = 5000): Promise<any> { return new Promise((resolve) => { const ws = new WebSocket(wsUrl); const t = setTimeout(() => { ws.close(); resolve(undefined) }, ms); ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params })); ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id === 1) { clearTimeout(t); ws.close(); resolve(m) } }; ws.onerror = () => { clearTimeout(t); resolve(undefined) } }) }
const evalIn = async (ws: string, expression: string) => (await send(ws, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))?.result?.result?.value
const ver = (await (await fetch(`${devtools()}/json/version`)).json()) as { webSocketDebuggerUrl: string; Browser: string }
const loaded = await send(ver.webSocketDebuggerUrl, 'Extensions.loadUnpacked', { path: EXT }, 20_000)
if (loaded?.result?.id !== DEV) throw new Error('extension not loaded ' + JSON.stringify(loaded))
const popup = ((await (await fetch(`${devtools()}/json/new?chrome-extension://${DEV}/popup.html`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl
const text = async () => String(await evalIn(popup, 'document.querySelector("main")?.innerText ?? ""'))
await until(async () => { const t = await text(); return t.includes('Ready for Claude Code') || t.includes('Use with Claude Code') }, 'first screen')
if (!(await text()).includes('Ready for Claude Code')) { await evalIn(popup, 'document.querySelector("[data-testid=local-check]").click()'); await until(async () => (await text()).includes('Ready for Claude Code'), 'ready', 30_000) }
await evalIn(popup, 'document.getElementById("site-mode-all").click()')
await until(async () => (await evalIn(popup, 'document.getElementById("site-mode-all")?.checked')) === true, 'all sites on', 15_000)
let asks = 0
void (async () => { for (;;) { for (const p of await targets().catch(() => [])) { if (!p.url.includes('/ask.html')) continue; if (await evalIn(p.webSocketDebuggerUrl, `(() => { const b = document.querySelector('[data-decision=always]'); if (!b) return false; b.click(); return true })()`)) { asks++; fs.writeFileSync(OUT + '.asks', String(asks)) } } await Bun.sleep(500) } })()
const cfg = path.join(base, 'trina-local-mcp.json')
fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { 'trina-chrome': { command: path.join(home, '.trina-chrome', 'bin', 'trina-chrome'), args: ['mcp'], env } } }))
fs.writeFileSync(OUT, JSON.stringify({ pid: process.pid, chromePid: browser.pid, home, ud, cfg, chrome: ver.Browser, popup: (await text()).slice(0, 300) }, null, 1))
console.log('READY', ver.Browser)
await new Promise(() => {})
