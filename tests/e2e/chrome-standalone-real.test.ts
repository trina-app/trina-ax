// End to end on the REAL Google Chrome of this Mac (docs/decisions/20261201-chrome-standalone-local-mcp.md): the unpacked
// extension loaded over the DevTools protocol (Extensions.loadUnpacked: branded Chrome dropped --load-extension) into a
// throwaway user data folder, the setup script (chrome-extension/local/dist/install.sh) into a throwaway HOME, the
// popup's Check, then an MCP session and the real `claude -p` (this Mac's own sign-in; the MCP given with
// --mcp-config --strict-mcp-config, so no real setting changes) open a page of this computer: the extension asks in its
// own window (answered here: Always allow) and the page's secret word comes back. Codex the same way when installed and
// signed in. Never the real Chrome profiles, HOME or AI app settings. (Playwright's Chromium 1248 does not finish a
// navigation started by an extension's debugger on this Mac, in team mode either: tests/e2e/chrome-standalone.test.ts
// covers setup, Check and Connect all profiles there.)
// Run: bun chrome-extension/build.ts && bun chrome-extension/local/build.ts && bun test ./tests/e2e/chrome-standalone-real.test.ts
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'

setDefaultTimeout(300_000)
const ROOT = path.join(import.meta.dir, '..', '..')
const EXT = path.join(ROOT, 'chrome-extension', 'dist')
const LOCAL = path.join(ROOT, 'chrome-extension', 'local', 'dist')
const DEV = CHROME_EXTENSION_IDS.dev
const CHROME = process.env.MYCEL_TEST_REAL_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const CLAUDE = [path.join(os.homedir(), '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude'].find((f) => fs.existsSync(f))
const CODEX = ['/opt/homebrew/bin/codex', '/usr/local/bin/codex'].find((f) => fs.existsSync(f))
const ready = process.platform === 'darwin' && fs.existsSync(CHROME)

let home: string
let ud: string
let work: string
let browser: ChildProcess | undefined
let env: Record<string, string>
let server: ReturnType<typeof Bun.serve>
const port = () => server.port!
const SECRET = `MARIGOLD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
const asked: string[] = []

const until = async <T>(f: () => T | Promise<T>, what: string, ms = 30_000): Promise<NonNullable<T>> => {
  const end = Date.now() + ms
  for (;;) {
    const v = await f()
    if (v) return v as NonNullable<T>
    if (Date.now() > end) throw new Error(`timed out: ${what}`)
    await Bun.sleep(250)
  }
}
const program = () => path.join(home, '.trina-chrome', 'bin', 'trina-chrome')
const devtools = () => `http://127.0.0.1:${fs.readFileSync(path.join(ud, 'DevToolsActivePort'), 'utf8').split('\n')[0]}`
const targets = async () => (await (await fetch(`${devtools()}/json/list`)).json()) as { url: string; type: string; webSocketDebuggerUrl: string }[]

/** one CDP command on a target's own socket */
function send(wsUrl: string, method: string, params: object = {}, ms = 5000): Promise<any> {
  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl)
    const t = setTimeout(() => { ws.close(); resolve(undefined) }, ms)
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }))
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id === 1) { clearTimeout(t); ws.close(); resolve(m) } }
    ws.onerror = () => { clearTimeout(t); resolve(undefined) }
  })
}
const evalIn = async (wsUrl: string, expression: string) => (await send(wsUrl, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))?.result?.result?.value

/** answer the extension's site question in its window whenever one opens */
function answerAsks(stop: { done: boolean }, decision = 'always') {
  void (async () => {
    while (!stop.done) {
      for (const p of await targets().catch(() => [])) {
        if (!p.url.includes('/ask.html')) continue
        if (await evalIn(p.webSocketDebuggerUrl, `(() => { const b = document.querySelector('[data-decision=${decision}]'); if (!b) return false; b.click(); return true })()`)) asked.push(p.url)
      }
      await Bun.sleep(300)
    }
  })()
}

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
  if (!ready) return
  for (const f of [path.join(EXT, 'manifest.json'), path.join(LOCAL, 'install.sh')]) if (!fs.existsSync(f)) throw new Error(`build first: ${f}`)
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcr-')))
  ud = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcr-ud-')))
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'tcr-cwd-'))
  fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work', user_name: 'kim@acme.example' } } } }))
  env = { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${CHROME}`, TRINA_CHROME_FROM: LOCAL }
  const r = spawnSync('/bin/sh', [path.join(LOCAL, 'install.sh'), '--dev', '--profiles=none'], { env, encoding: 'utf8', timeout: 120_000 })
  console.log(r.stdout, r.stderr)
  expect(r.status).toBe(0)
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response(`<!doctype html><title>Local test page</title><h1>Hello</h1><p>The secret word is ${SECRET}.</p>`, { headers: { 'content-type': 'text/html' } }) })
  browser = spawn(CHROME, [`--user-data-dir=${ud}`, '--profile-directory=Default', '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--window-position=-3000,-3000', '--window-size=900,700', 'about:blank'], { stdio: 'ignore', env: { ...process.env, MYCEL_CHROME_DATA_DIRS: env.MYCEL_CHROME_DATA_DIRS!, MYCEL_CHROME_BINARIES: env.MYCEL_CHROME_BINARIES! } })
  await until(() => fs.existsSync(path.join(ud, 'DevToolsActivePort')), 'browser up')
  const ver = (await (await fetch(`${devtools()}/json/version`)).json()) as { webSocketDebuggerUrl: string }
  const loaded = await send(ver.webSocketDebuggerUrl, 'Extensions.loadUnpacked', { path: EXT }, 20_000)
  expect(loaded?.result?.id).toBe(DEV)
})

afterAll(async () => {
  browser?.kill()
  server?.stop(true)
  await Bun.sleep(500)
  for (const d of [home, ud, work]) if (d && path.isAbsolute(d) && d.startsWith(fs.realpathSync(os.tmpdir()))) fs.rmSync(d, { recursive: true, force: true })
})

test.skipIf(!ready)('Check in the popup turns standalone on in "Work (kim@acme.example)"', async () => {
  const popup = ((await (await fetch(`${devtools()}/json/new?chrome-extension://${DEV}/popup.html`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl
  // plain spaces: t() keeps product names together with no-break spaces
  const text = async () => String(await evalIn(popup, 'document.querySelector("main")?.innerText ?? ""')).replace(/\u00a0/g, ' ')
  await until(async () => (await text()).includes('Use with Claude Code or Codex'), 'the first screen')
  await evalIn(popup, 'document.querySelector("[data-testid=local-check]").click()')
  await until(async () => (await text()).includes('Ready for Claude Code · Codex'), 'ready', 20_000)
  await until(async () => (await text()).includes('This profile: Work (kim@acme.example)'), 'named from Local State')
})

test.skipIf(!ready)('an MCP session opens a page of this computer after the site question and reads it', async () => {
  asked.length = 0
  const stop = { done: false }
  answerAsks(stop)
  const s = mcpSession()
  await s.rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'e2e' } })
  const nav = await s.rpc('tools/call', { name: 'navigate', arguments: { url: `http://localhost:${server.port}/` } })
  console.log('navigate:', JSON.stringify(nav).slice(0, 400))
  const text = await s.rpc('tools/call', { name: 'get_page_text', arguments: {} })
  stop.done = true
  s.close()
  expect(JSON.stringify(text)).toContain(SECRET)
  expect(asked.length).toBe(1)
  // another port of this computer is its own site: asked again, here refused
  const s2 = mcpSession()
  await s2.rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'e2e' } })
  const stop2 = { done: false }
  answerAsks(stop2, 'no')
  const other = await s2.rpc('tools/call', { name: 'navigate', arguments: { url: `http://localhost:${port() + 1}/` } })
  stop2.done = true
  s2.close()
  expect(other.result.isError).toBe(true)
  expect(other.result.content[0].text).toContain('did not allow')
})

test.skipIf(!ready || !CLAUDE)('claude -p reads a page of this computer through the tools', async () => {
  const f = path.join(work, 'mcp.json')
  fs.writeFileSync(f, JSON.stringify({ mcpServers: { 'trina-chrome': { command: program(), args: ['mcp'], env } } }))
  const url = `http://localhost:${server.port}/?from=claude`
  const p = spawn(CLAUDE!, ['-p', `Use the trina-chrome browser tools. Open ${url} in my Chrome and tell me the secret word written on that page. Reply with just the word.`,
    '--mcp-config', f, '--strict-mcp-config', '--dangerously-skip-permissions', '--model', 'sonnet'], { cwd: work, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  p.stdout!.on('data', (c) => (out += c))
  p.stderr!.on('data', (c) => (out += c))
  const code = await new Promise((res) => p.on('exit', res))
  console.log(out.slice(-1500))
  expect(code).toBe(0)
  expect(out).toContain(SECRET)
}, 400_000)

test.skipIf(!ready || !CODEX)('codex exec reads the same page through the same tools', async () => {
  const cfg = (k: string, v: unknown) => ['-c', `mcp_servers.trina_chrome.${k}=${JSON.stringify(v)}`]
  const envToml = `{ ${Object.entries(env).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')} }`
  const p = spawn(CODEX!, ['exec', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', ...cfg('command', program()), ...cfg('args', ['mcp']), '-c', `mcp_servers.trina_chrome.env=${envToml}`, ...cfg('default_tools_approval_mode', 'approve'),
    `Use the trina_chrome browser tools. Open http://localhost:${server.port}/?from=codex in my Chrome and tell me the secret word written on that page. Reply with just the word.`], { cwd: work, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  p.stdout!.on('data', (c) => (out += c))
  p.stderr!.on('data', (c) => (out += c))
  const code = await new Promise((res) => p.on('exit', res))
  console.log(out.slice(-1500))
  if (/usage limit/i.test(out)) return console.log('SKIPPED: this Mac\'s Codex account is at its usage limit')
  expect(code).toBe(0)
  expect(out).toContain(SECRET)
}, 400_000)
