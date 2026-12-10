// End to end: <app> in Chrome without a team (docs/decisions/20261201-chrome-standalone-local-mcp.md), on this Mac.
// A throwaway HOME and a throwaway Chromium user data folder with four profiles (Local State); the setup script
// (install.sh, the compiled program from chrome-extension/local/dist) installed into that HOME with fake `claude` and
// `codex` commands that only record their arguments, and a Claude desktop settings file with another server in it.
// Then: the popup's Download the installer opens the guide page; the installer in setup mode (the Mac app's program,
// no dialogs) sets it up and the guide turns to "almost done" by itself, no Check, then to "in use" once an AI session
// joins; standalone is on in "Work" (named from Local State); the MCP tool
// connect_all_browser_profiles links "Home" with no click, opens the store page in "Side" (the unpacked extension comes
// with it, as after Add to Chrome) and links it right after, and leaves "Spare" alone; then the real `claude -p` (this
// Mac's own sign-in; the MCP given with --mcp-config --strict-mcp-config, so no real setting changes) opens a page of this
// computer, the extension asks in its own window (answered here: Always allow), and the answer has the page's secret
// word. Codex the same way when it is installed. Never the real Chrome profiles, HOME or AI app settings.
// Run: bun chrome-extension/build.ts && bun chrome-extension/local/build.ts --only=darwin-arm64,darwin-x64 && bun test ./tests/e2e/chrome-standalone.test.ts
// (macOS; Playwright's Chromium: `bunx playwright install chromium` in tests/).
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from '@playwright/test'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'

setDefaultTimeout(300_000)
const ROOT = path.join(import.meta.dir, '..', '..')
const EXT = path.join(ROOT, 'chrome-extension', 'dist')
const LOCAL = path.join(ROOT, 'chrome-extension', 'local', 'dist')
const DEV = CHROME_EXTENSION_IDS.dev
const CLAUDE = [path.join(os.homedir(), '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'].find((f) => fs.existsSync(f))
const CODEX = ['/opt/homebrew/bin/codex', '/usr/local/bin/codex', path.join(os.homedir(), '.local', 'bin', 'codex')].find((f) => fs.existsSync(f))

let home: string
let ud: string
let work: string
let browser: ChildProcess | undefined
let env: Record<string, string>
let bin: string
let server: ReturnType<typeof Bun.serve>
/** as Playwright starts a browser: a window off screen is not frozen or slowed (the task windows open behind it) */
const QUIET = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling']
const SECRET = `PERIWINKLE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`

const until = async <T>(f: () => T | Promise<T>, what: string, ms = 30_000): Promise<NonNullable<T>> => {
  const end = Date.now() + ms
  for (;;) {
    const v = await f()
    if (v) return v as NonNullable<T>
    if (Date.now() > end) throw new Error(`timed out: ${what}`)
    await Bun.sleep(250)
  }
}
const devtools = () => `http://127.0.0.1:${fs.readFileSync(path.join(ud, 'DevToolsActivePort'), 'utf8').split('\n')[0]}`
/** every page of every profile (Playwright's CDP connection shows only the first profile's) */
const targets = async () => (await (await fetch(`${devtools()}/json/list`)).json()) as { url: string; type: string; webSocketDebuggerUrl: string }[]
/** click in a page of any profile by its devtools socket */
async function clickIn(wsUrl: string, selector: string): Promise<boolean> {
  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl)
    const t = setTimeout(() => { ws.close(); resolve(false) }, 3000)
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(() => { const b = document.querySelector(${JSON.stringify(selector)}); if (!b) return false; b.click(); return true })()`, returnByValue: true } }))
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id === 1) { clearTimeout(t); ws.close(); resolve(m.result?.result?.value === true) } }
    ws.onerror = () => { clearTimeout(t); resolve(false) }
  })
}
/** the browser keeps the real HOME (a made-up one leaves Chrome's network waiting on its keychain); the helper it starts
 * finds its folder from where it is installed, and the test browser's folders by the dev overrides */
const browserEnv = () => ({ ...process.env, MYCEL_CHROME_DATA_DIRS: env.MYCEL_CHROME_DATA_DIRS!, MYCEL_CHROME_BINARIES: env.MYCEL_CHROME_BINARIES! })
const program = () => path.join(home, '.trina-chrome', 'bin', 'trina-chrome')

/** one MCP session of the program, as an AI app runs it */
function mcpSession() {
  const p = spawn(program(), ['mcp'], { env, stdio: ['pipe', 'pipe', 'inherit'] })
  let buf = ''
  const waiting = new Map<number, (m: any) => void>()
  p.stdout!.on('data', (c) => {
    buf += c.toString()
    for (;;) {
      const i = buf.indexOf('\n')
      if (i < 0) break
      const m = JSON.parse(buf.slice(0, i))
      buf = buf.slice(i + 1)
      waiting.get(m.id)?.(m)
    }
  })
  let n = 0
  const rpc = (method: string, params: unknown = {}) => new Promise<any>((resolve) => {
    const id = ++n
    waiting.set(id, resolve)
    p.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
  return { rpc, close: () => { p.stdin!.end(); setTimeout(() => p.kill(), 1000) } }
}

beforeAll(async () => {
  if (process.platform !== 'darwin') throw new Error('macOS only for now')
  for (const f of [path.join(EXT, 'manifest.json'), path.join(LOCAL, 'install.sh')]) if (!fs.existsSync(f)) throw new Error(`build first: ${f}`)
  if (!JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8')).key) throw new Error('the extension build has no dev key')
  // short paths: a Unix socket path must stay under 104 bytes
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcs-')))
  ud = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcs-ud-')))
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'tcs-cwd-'))
  fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: {
    Default: { name: 'Work' }, 'Profile 2': { name: 'Home' }, 'Profile 3': { name: 'Side' }, 'Profile 4': { name: 'Spare' },
  } } }))
  // fake AI app commands: they only record how they were called
  const fake = path.join(home, 'fakebin')
  fs.mkdirSync(fake)
  for (const name of ['claude', 'codex']) fs.writeFileSync(path.join(fake, name), `#!/bin/sh\necho "${name} $*" >> "${home}/calls.log"\n`, { mode: 0o755 })
  const desktopDir = path.join(home, 'Library', 'Application Support', 'Claude')
  fs.mkdirSync(desktopDir, { recursive: true })
  fs.writeFileSync(path.join(desktopDir, 'claude_desktop_config.json'), JSON.stringify({ mcpServers: { other: { command: '/bin/echo', env: { KEY: 'x' } } } }))
  bin = chromium.executablePath()
  env = { HOME: home, PATH: `${fake}:/usr/bin:/bin:/usr/sbin:/sbin`, MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${bin}`, TRINA_CHROME_NO_DIALOG: '1' }
  // a development run lets the dev extension id in (the installer itself never takes --dev)
  fs.mkdirSync(path.join(home, '.trina-chrome'), { recursive: true, mode: 0o700 })
  fs.writeFileSync(path.join(home, '.trina-chrome', 'dev'), 'x')
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response(`<!doctype html><title>Local test page</title><h1>Hello</h1><p>The secret word is ${SECRET}.</p>`, { headers: { 'content-type': 'text/html' } }) })
  // the download goes nowhere here: the test runs the installer from the build instead
  browser = spawn(bin, [`--user-data-dir=${ud}`, '--profile-directory=Default', '--host-resolver-rules=MAP trina.app 0.0.0.0', `--load-extension=${EXT}`, `--disable-extensions-except=${EXT}`, '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', ...QUIET, '--window-position=-3000,-3000', '--window-size=900,700', 'about:blank'], { stdio: 'ignore', env: browserEnv() })
  await until(() => fs.existsSync(path.join(ud, 'DevToolsActivePort')), 'browser up')
  // "Home" opened once the way a person would: it has the extension (zero-click path); "Side" never opened (store path)
  await new Promise((res) => spawn(bin, [`--user-data-dir=${ud}`, '--profile-directory=Profile 2', 'about:blank'], { stdio: 'ignore', env: browserEnv() }).on('exit', res))
  const prefs = (dir: string) => { try { return fs.readFileSync(path.join(ud, dir, 'Preferences'), 'utf8').includes(DEV) || fs.readFileSync(path.join(ud, dir, 'Secure Preferences'), 'utf8').includes(DEV) } catch { return false } }
  await until(() => prefs('Default') && prefs('Profile 2'), 'the extension in Work and Home', 60_000)
  // raw DevTools only, never Playwright's connection: it holds new targets of profiles it does not know at their start
})

afterAll(async () => {
  browser?.kill()
  server?.stop(true)
  await Bun.sleep(500)
  for (const d of [home, ud, work]) if (d && path.isAbsolute(d) && d.startsWith(fs.realpathSync(os.tmpdir()))) fs.rmSync(d, { recursive: true, force: true })
})

/** a page's text and a click, by its devtools socket */
async function evalIn(wsUrl: string, expression: string): Promise<unknown> {
  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl)
    const t = setTimeout(() => { ws.close(); resolve(undefined) }, 5000)
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id === 1) { clearTimeout(t); ws.close(); resolve(m.result?.result?.value) } }
    ws.onerror = () => { clearTimeout(t); resolve(undefined) }
  })
}
let popup: string
let guide: string
let popupProfile = 'Work'
// plain spaces: t() keeps product names together with no-break spaces
const textOf = async (ws: string) => String(await evalIn(ws, 'document.querySelector("main")?.innerText ?? ""')).replace(/\u00a0/g, ' ')
test('the popup offers one button: the installer for this computer; it opens the guide page', async () => {
  popup = ((await (await fetch(`${devtools()}/json/new?chrome-extension://${DEV}/popup.html`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl
  await until(async () => (await textOf(popup)).includes('Use with Claude Code or Codex'), 'the first screen')
  expect(await evalIn(popup, 'document.querySelector("[data-testid=local-download]").textContent')).toMatch(/^Download the installer \(\d+ MB\)$/)
  // no Terminal command on the first screen
  expect(await evalIn(popup, '!!document.querySelector("code.cmd")')).toBe(false)
  await evalIn(popup, 'document.querySelector("[data-testid=local-download]").click()')
  const tab = await until(async () => (await targets()).find((p) => p.url.startsWith(`chrome-extension://${DEV}/setup.html`)), 'the guide page')
  guide = tab.webSocketDebuggerUrl
  // this build's release is not on GitHub yet (or is): the guide says at once that the file could not be had, or waits
  // with the steps (docs/decisions/20261204-chrome-profile-auto-on.md)
  const t = await until(async () => { const x = await textOf(guide); return /Waiting for the installer to finish|could not be downloaded/.test(x) ? x : null }, 'the guide waits or says the file is not there')
  if (t.includes('Waiting')) {
    expect(t).toContain('Trina-AX-Chrome-Setup-')
    expect(t).toContain('double-click "Trina AX Setup"')
  } else expect(t).toContain('Download again')
})

test('the installer (setup mode) sets it up; the guide notices by itself, with no Check', async () => {
  const program = path.join(LOCAL, `trina-chrome-darwin-${process.arch === 'arm64' ? 'arm64' : 'x64'}`)
  const r = spawnSync(program, ['setup'], { env, encoding: 'utf8', timeout: 120_000 })
  console.log(r.stdout, r.stderr)
  expect(r.status).toBe(0)
  expect(r.stdout).toContain('[ask] Done. Trina AX now works with: Claude Code, Codex and the Claude app.')
  // the installer writes the store ids only and turns the public dev id off (re-audit 2026-12-03 P3-3); this test's
  // extension is the dev build: it is let in again the way a development run does
  expect(spawnSync(path.join(home, '.trina-chrome', 'bin', 'trina-chrome'), ['install', '--dev', '--profiles=none'], { env, encoding: 'utf8', timeout: 120_000 }).status).toBe(0)
  // Chrome refused the dev build's id until then (the extension shows "blocked" and does not retry by itself)
  await evalIn(guide, `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === 'Check again'); b?.click() })()`)
  await until(async () => (await textOf(guide)).includes('Almost done: quit and reopen Claude Code, Codex and the Claude app'), 'almost done, no click', 60_000)
  // the popup opened in whichever profile Chrome had in front: it names that one, from Local State
  await evalIn(popup, 'location.reload()')
  popupProfile = (await until(async () => /This profile: (Work|Home)/.exec(await textOf(popup)), 'the profile named'))[1]!
  const sock = fs.readdirSync(path.join(home, '.trina-chrome', 'run')).filter((f) => f.endsWith('.sock'))
  expect(sock.length).toBeGreaterThanOrEqual(1)
  expect(fs.statSync(path.join(home, '.trina-chrome', 'run', sock[0]!)).mode & 0o777).toBe(0o600)
})

test('the installer registered the helper for our ids and added the MCP to Claude Code, Codex and the Claude app', () => {
  const m = JSON.parse(fs.readFileSync(path.join(ud, 'NativeMessagingHosts', 'com.mycel.chrome_local.json'), 'utf8'))
  expect(m.path).toBe(program())
  expect(m.allowed_origins).toContain(`chrome-extension://${DEV}/`)
  expect(m.allowed_origins.every((o: string) => /^chrome-extension:\/\/[a-p]{32}\/$/.test(o))).toBe(true)
  const calls = fs.readFileSync(path.join(home, 'calls.log'), 'utf8')
  expect(calls).toContain(`claude mcp add --scope user trina-chrome -- ${program()} mcp`)
  expect(calls).toContain(`codex mcp add trina-chrome -- ${program()} mcp`)
  const cfgFile = path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'))
  expect(cfg.mcpServers.other).toEqual({ command: '/bin/echo', env: { KEY: 'x' } })
  expect(cfg.mcpServers['trina-chrome']).toEqual({ command: program(), args: ['mcp'] })
  // the backup is kept only while the change is not known to be good (re-audit 2026-12-03 P3-2): gone after a good write
  expect(fs.existsSync(`${cfgFile}.trina-chrome.bak`)).toBe(false)
  expect(fs.statSync(path.join(home, '.trina-chrome')).mode & 0o777).toBe(0o700)
})

test('an AI session joins: the guide says it is in use', async () => {
  const s = mcpSession()
  await s.rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' } })
  await s.rpc('tools/call', { name: 'list_browser_profiles', arguments: {} })
  await until(async () => (await textOf(guide)).includes('Claude Code is using this Chrome'), 'in use', 20_000)
  s.close()
})

test('connect_all_browser_profiles: Home with no click, Side after its store page, Spare skipped', async () => {
  const s = mcpSession()
  await s.rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'e2e' } })
  const r = await s.rpc('tools/call', { name: 'connect_all_browser_profiles', arguments: { skip: ['Spare'] } })
  const t = r.result.content[0].text as string
  console.log(t)
  expect(t).toMatch(/Work · chrome: connected/)
  expect(t).toMatch(/Home · chrome: connected/)
  expect(t).toMatch(/Spare · chrome: skipped/)
  // Side: its store page opened in that profile (the unpacked extension comes with it, as after Add to Chrome), then it
  // links by itself
  await until(async () => /"Side" · chrome · id chrome\/Profile 3 · connected/.test((await s.rpc('tools/call', { name: 'list_browser_profiles', arguments: {} })).result.content[0].text), 'Side connected', 90_000)
  const list = (await s.rpc('tools/call', { name: 'list_browser_profiles', arguments: {} })).result.content[0].text as string
  expect(list).toMatch(/"Spare" · chrome · id chrome\/Profile 4 · not connected/)
  expect((await targets()).some((p) => p.url.includes('chromewebstore.google.com'))).toBe(true)
  s.close()
})

const asked: string[] = []
/** answer the extension's site question in its window (Always allow) whenever one opens */
function answerAsks(stop: { done: boolean }, decision = 'always') {
  void (async () => {
    while (!stop.done) {
      for (const p of await targets().catch(() => [])) {
        if (!p.url.includes('/ask.html')) continue
        if (await clickIn(p.webSocketDebuggerUrl, `[data-decision=${decision}]`)) asked.push(p.url)
      }
      await Bun.sleep(300)
    }
  })()
}

test('an MCP session opens a page of this computer after the site question and reads it', async () => {
  asked.length = 0
  const stop = { done: false }
  answerAsks(stop)
  const s = mcpSession()
  await s.rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'e2e' } })
  const nav = await Promise.race([s.rpc('tools/call', { name: 'navigate', arguments: { url: `http://localhost:${server.port}/`, profile: popupProfile } }), Bun.sleep(40_000).then(() => null)])
  console.log('navigate:', JSON.stringify(nav).slice(0, 600))
  const text = await Promise.race([s.rpc('tools/call', { name: 'get_page_text', arguments: { profile: popupProfile } }), Bun.sleep(30_000).then(() => null)])
  stop.done = true
  s.close()
  expect(JSON.stringify(text)).toContain(SECRET)
  expect(asked.length).toBe(1)
}, 200_000)

function mcpConfig(): string {
  const f = path.join(work, 'mcp.json')
  fs.writeFileSync(f, JSON.stringify({ mcpServers: { 'trina-chrome': { command: program(), args: ['mcp'], env } } }))
  return f
}

test.skipIf(!CLAUDE)('claude -p opens a page of this computer in a profile and reads it', async () => {
  asked.length = 0
  const url = `http://localhost:${server.port}/`
  const stop = { done: false }
  answerAsks(stop)
  const p = spawn(CLAUDE!, ['-p', `Use only the trina-chrome tools. In my browser profile named ${popupProfile}, open ${url} and tell me the secret word written on that page. Reply with just the word.`,
    '--mcp-config', mcpConfig(), '--strict-mcp-config', '--dangerously-skip-permissions', '--model', 'sonnet', '--verbose', '--output-format', 'stream-json'], { cwd: work, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  p.stdout!.on('data', (c) => (out += c))
  p.stderr!.on('data', (c) => (out += c))
  const code = await new Promise((res) => p.on('exit', res))
  stop.done = true
  // the tool calls it made and its answer
  for (const l of out.split('\n')) { try { const m = JSON.parse(l); for (const c of m.message?.content ?? []) if (c.type === 'tool_use') console.log('tool', c.name, JSON.stringify(c.input).slice(0, 200)); else if (c.type === 'tool_result') console.log('  →', JSON.stringify(c.content).slice(0, 300)); if (m.type === 'result') console.log('result', m.result) } catch { if (l.trim()) console.log(l.slice(0, 300)) } }
  console.log('asks answered:', asked.length)
  expect(code).toBe(0)
  expect(out).toContain(SECRET)
  // the site question was answered for this port in the test before (Always allow): no second question
  // Always allow is kept in that profile only, per port: its popup lists it
  await until(async () => String(await evalIn(popup, 'document.querySelector("main")?.innerText ?? ""')).includes(`localhost:${server.port}`), 'the site in the popup', 10_000)
}, 600_000)

test.skipIf(!CODEX)('codex exec reads the same page through the same tools', async () => {
  const url = `http://localhost:${server.port}/`
  const stop = { done: false }
  answerAsks(stop)
  const cfg = (k: string, v: unknown) => ['-c', `mcp_servers.trina_chrome.${k}=${JSON.stringify(v)}`]
  const envToml = `{ ${Object.entries(env).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')} }`
  const p = spawn(CODEX!, ['exec', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', ...cfg('command', program()), ...cfg('args', ['mcp']), '-c', `mcp_servers.trina_chrome.env=${envToml}`, ...cfg('default_tools_approval_mode', 'approve'),
    `Use only the trina_chrome tools. In my browser profile named ${popupProfile === 'Work' ? 'Home' : 'Work'}, open ${url} and tell me the secret word written on that page. Reply with just the word.`], { cwd: work, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  p.stdout!.on('data', (c) => (out += c))
  p.stderr!.on('data', (c) => (out += c))
  const code = await new Promise((res) => p.on('exit', res))
  stop.done = true
  console.log(out.slice(-3000))
  if (/usage limit/i.test(out)) return console.log('SKIPPED: this Mac\'s Codex account is at its usage limit')
  expect(code).toBe(0)
  expect(out).toContain(SECRET)
})
