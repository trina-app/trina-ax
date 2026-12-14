// End to end on the REAL Google Chrome of this Mac (docs/decisions/20261209-chrome-local-file-upload.md): file_upload of
// a file of this computer through the local helper. The unpacked extension loaded over the DevTools protocol into a
// throwaway user data folder, the setup script into a throwaway HOME (as chrome-standalone-real.test.ts), the popup's
// Check, then one MCP session (as Claude Code runs it) attaches ~/Downloads/quote.pdf (2.5 MB of random bytes: five
// pieces of the native port) to a page of this computer: once into its <input type=file>, once through the file picker a
// button opens. Each page hashes what it received (crypto.subtle) and shows it; the hash must be the file's. Never the
// real Chrome profiles, HOME or AI app settings.
// Run: bun chrome-extension/build.ts && bun chrome-extension/local/build.ts --only=darwin-arm64 && bun test ./tests/e2e/chrome-standalone-upload.test.ts
// Linux (a container with Playwright's Chromium and Xvfb): build with --only=linux-<arch>, then
//   MYCEL_TEST_REAL_CHROME=<chromium> MYCEL_TEST_LOAD_EXTENSION=1 xvfb-run -a bun test ./tests/e2e/chrome-standalone-upload.test.ts
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { CHROME_LOCAL_FILE_CHUNK } from '@mycel/shared/chrome-local'

setDefaultTimeout(300_000)
const ROOT = path.join(import.meta.dir, '..', '..')
const EXT = path.join(ROOT, 'chrome-extension', 'dist')
const LOCAL = path.join(ROOT, 'chrome-extension', 'local', 'dist')
const DEV = CHROME_EXTENSION_IDS.dev
const CHROME = process.env.MYCEL_TEST_REAL_CHROME || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome')
const ready = (process.platform === 'darwin' || process.platform === 'linux') && fs.existsSync(CHROME)
/** branded Chrome dropped --load-extension (loaded over DevTools); Chromium (Linux, Playwright's) still takes it */
const BY_FLAG = process.env.MYCEL_TEST_LOAD_EXTENSION === '1'
/** root in a container: Chromium needs no sandbox there */
const ROOT_USER = process.platform === 'linux' && process.getuid?.() === 0

let home: string
let ud: string
let browser: ChildProcess | undefined
let env: Record<string, string>
let server: ReturnType<typeof Bun.serve>
/** what the test pages said they received (each page posts its own hashes) */
const received: string[] = []
const BYTES = randomBytes(2_500_000)
const SHA = createHash('sha256').update(BYTES).digest('hex')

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

const asked: string[] = []
function answerAsks(stop: { done: boolean }) {
  void (async () => {
    while (!stop.done) {
      for (const p of await targets().catch(() => [])) {
        if (!p.url.includes('/ask.html')) continue
        if (await evalIn(p.webSocketDebuggerUrl, `(() => { const b = document.querySelector('[data-decision=always]'); if (!b) return false; b.click(); return true })()`)) asked.push(p.url)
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
  /** one tool call; a call that hangs fails the test with its name (not the whole test's timeout) */
  const tool = async (name: string, args: Record<string, unknown>, ms = 90_000) => {
    const t = Date.now()
    const r = await Promise.race([rpc('tools/call', { name, arguments: args }), Bun.sleep(ms).then(() => null)])
    if (!r) throw new Error(`${name} gave no answer in ${ms / 1000} s`)
    if (process.env.UPLOAD_E2E_LOG) console.log(`[${name} ${Date.now() - t} ms]`, JSON.stringify(r.result).slice(0, 300))
    return r.result as { content: { type: string; text: string }[]; isError?: boolean }
  }
  return { rpc, tool, close: () => { p.stdin!.end(); setTimeout(() => p.kill(), 1000) } }
}

/** the page hashes every file it gets and shows "got <name> <size> <sha256>" */
const RECEIVE = `<script>
async function show(files) {
  const out = []
  for (const f of files) {
    const d = await crypto.subtle.digest('SHA-256', await f.arrayBuffer())
    out.push('got ' + f.name + ' ' + f.size + ' ' + [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join(''))
  }
  document.getElementById('out').textContent = out.join(' | ')
  fetch('/received', { method: 'POST', body: out.join(' | ') })
}
</script>`
const PAGES: Record<string, string> = {
  '/input': `<!doctype html><title>Upload by field</title>${RECEIVE}<h1>Send a quote</h1><label>Quote file <input type="file" id="f" onchange="show(this.files)"></label><p id="out">nothing yet</p>`,
  '/chooser': `<!doctype html><title>Upload by picker</title>${RECEIVE}<h1>Send a quote</h1><button id="b" onclick="document.getElementById('h').click()">Attach a file</button><input type="file" id="h" style="display:none" onchange="show(this.files)"><p id="out">nothing yet</p>`,
}

beforeAll(async () => {
  if (!ready) return
  for (const f of [path.join(EXT, 'manifest.json'), path.join(LOCAL, 'install.sh')]) if (!fs.existsSync(f)) throw new Error(`build first: ${f}`)
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcu-')))
  ud = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcu-ud-')))
  fs.mkdirSync(path.join(home, 'Downloads'))
  fs.writeFileSync(path.join(home, 'Downloads', 'quote.pdf'), BYTES)
  fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }))
  env = { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${CHROME}`, TRINA_CHROME_FROM: LOCAL }
  const r = spawnSync('/bin/sh', [path.join(LOCAL, 'install.sh'), '--dev', '--profiles=none'], { env, encoding: 'utf8', timeout: 120_000 })
  console.log(r.stdout, r.stderr)
  expect(r.status).toBe(0)
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (req) => { if (req.method === 'POST' && new URL(req.url).pathname === '/received') { received.push(await req.text()); return new Response('ok') } const body = PAGES[new URL(req.url).pathname]; return body ? new Response(body, { headers: { 'content-type': 'text/html' } }) : new Response('not here', { status: 404 }) } })
  browser = spawn(CHROME, [`--user-data-dir=${ud}`, '--profile-directory=Default', '--enable-unsafe-extension-debugging', ...(BY_FLAG ? [`--load-extension=${EXT}`, `--disable-extensions-except=${EXT}`] : []), ...(ROOT_USER ? ['--no-sandbox'] : []), '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', (process.env.UPLOAD_E2E_ONSCREEN ? '--window-position=40,40' : '--window-position=-3000,-3000'), '--window-size=900,700', 'about:blank'], { stdio: 'ignore', env: { ...process.env, MYCEL_CHROME_DATA_DIRS: env.MYCEL_CHROME_DATA_DIRS!, MYCEL_CHROME_BINARIES: env.MYCEL_CHROME_BINARIES! } })
  await until(() => fs.existsSync(path.join(ud, 'DevToolsActivePort')), 'browser up')
  const ver = (await (await fetch(`${devtools()}/json/version`)).json()) as { webSocketDebuggerUrl: string }
  if (!BY_FLAG) {
    const loaded = await send(ver.webSocketDebuggerUrl, 'Extensions.loadUnpacked', { path: EXT }, 20_000)
    expect(loaded?.result?.id).toBe(DEV)
  } else void ver
})

afterAll(async () => {
  browser?.kill()
  server?.stop(true)
  await Bun.sleep(500)
  for (const d of [home, ud]) if (d && path.isAbsolute(d) && d.startsWith(fs.realpathSync(os.tmpdir()))) fs.rmSync(d, { recursive: true, force: true })
})

test.skipIf(!ready)('Check in the popup turns standalone on', async () => {
  const popup = ((await (await fetch(`${devtools()}/json/new?chrome-extension://${DEV}/popup.html`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl
  const text = async () => String(await evalIn(popup, 'document.querySelector("main")?.innerText ?? ""')).replace(/ /g, ' ')
  // the profile may have turned itself on already (the program is on this computer); else Check
  await until(async () => { const t = await text(); if (t.includes('Use with Claude Code or Codex')) await evalIn(popup, 'document.querySelector("[data-testid=local-check]")?.click()'); return t.includes('Ready for Claude Code · Codex') }, 'ready', 40_000)
})

/** the ref read_page gives the element whose line matches */
function refOf(outline: string, line: RegExp): string {
  const l = outline.split('\n').find((x) => line.test(x))
  const ref = l && /\[(ref_\d+)\]/.exec(l)?.[1]
  if (!ref) throw new Error(`no ref for ${line} in:\n${outline.slice(0, 2000)}`)
  return ref
}

test.skipIf(!ready)('an MCP session attaches ~/Downloads/quote.pdf (2.5 MB, several pieces) to a file field and through a file picker', async () => {
  expect(Math.ceil(BYTES.length / CHROME_LOCAL_FILE_CHUNK)).toBeGreaterThanOrEqual(4)
  const stop = { done: false }
  answerAsks(stop)
  const s = mcpSession()
  try {
    await s.rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' } })
    const list = (await s.rpc('tools/list')).result.tools as { name: string; inputSchema: { properties: Record<string, unknown> } }[]
    expect(list.find((t) => t.name === 'file_upload')?.inputSchema.properties.paths).toBeDefined()

    // 1. the page's own file field
    const nav = await s.tool('navigate', { url: `http://localhost:${server.port}/input` })
    console.log('navigate:', nav.content[0]?.text.slice(0, 300))
    expect(nav.isError).toBeFalsy()
    const page = (await s.tool('read_page', { filter: 'interactive' })).content.map((c) => c.text).join('\n')
    const field = refOf(page, /file|Quote/i)
    const t0 = Date.now()
    const up = await s.tool('file_upload', { paths: ['~/Downloads/quote.pdf'], ref: field })
    console.log('file_upload (field):', Date.now() - t0, 'ms', up.content.map((c) => c.text).join(' / ').slice(0, 400))
    expect(up.isError).toBeFalsy()
    expect(up.content.map((c) => c.text).join(' ')).toMatch(/Attached 1 file to localhost:\d+ \(quote\.pdf\) through the page's file field/)
    const got = await until(async () => { const t = (await s.tool('get_page_text', {})).content.map((c) => c.text).join(' '); return t.includes('got quote.pdf') ? t : null }, 'the page hashed the file', 20_000)
    expect(got).toContain(`got quote.pdf ${BYTES.length} ${SHA}`)

    // 2. a button that opens the file picker (taken over: no window opens); \`how: chooser\`, as auto finds the hidden
    // field behind this button first
    await s.tool('navigate', { url: `http://localhost:${server.port}/chooser` })
    const page2 = (await s.tool('read_page', { filter: 'interactive' })).content.map((c) => c.text).join('\n')
    const button = refOf(page2, /Attach a file/)
    const up2 = await s.tool('file_upload', { paths: [path.join(home, 'Downloads', 'quote.pdf')], ref: button, how: 'chooser' })
    console.log('file_upload (picker):', up2.content.map((c) => c.text).join(' / ').slice(0, 400))
    expect(up2.isError).toBeFalsy()
    expect(up2.content.map((c) => c.text).join(' ')).toMatch(/Attached 1 file to localhost:\d+ \(quote\.pdf\) through the file picker the click opened/)
    const got2 = await until(async () => { const t = (await s.tool('get_page_text', {})).content.map((c) => c.text).join(' '); return t.includes('got quote.pdf') ? t : null }, 'the picker page hashed the file', 20_000)
    expect(got2).toContain(`got quote.pdf ${BYTES.length} ${SHA}`)

    // 3. what is not a file never reaches the page
    const bad = await s.tool('file_upload', { paths: ['~/Downloads'], ref: button })
    expect(bad.isError).toBe(true)
    expect(bad.content[0]!.text).toContain('is a folder')
    // one site question for the port (Always allow), none for the file
    expect(asked.length).toBe(1)
  } finally {
    stop.done = true
    s.close()
  }
})

const CLAUDE = [path.join(os.homedir(), '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude'].find((f) => fs.existsSync(f))
/** a small real PDF */
function pdf(text: string): Buffer {
  const body = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${body.length} >>\nstream\n${body}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  let out = '%PDF-1.4\n'
  const at: number[] = []
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out)
}

// Opt-in (a real AI turn on this Mac's own Claude sign-in): UPLOAD_E2E_CLAUDE=1. The MCP is given with --mcp-config
// --strict-mcp-config: no setting of the real Claude Code changes.
test.skipIf(!ready || !CLAUDE || process.env.UPLOAD_E2E_CLAUDE !== '1')('claude -p attaches a PDF of this computer to a page when asked in plain words', async () => {
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcu-cwd-')))
  const file = path.join(work, 'invoice-2026-12.pdf')
  const bytes = pdf('Invoice 2026-12 for ACME Example')
  fs.writeFileSync(file, bytes)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const cfg = path.join(work, 'mcp.json')
  fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { 'trina-chrome': { command: program(), args: ['mcp'], env } } }))
  const url = `http://localhost:${server.port}/input?from=claude`
  const prompt = `In my Chrome, open ${url} and attach the PDF ${file} to the quote file field on that page. Don't submit anything. Then tell me what the page says it received.`
  console.log('PROMPT:', prompt)
  const stop = { done: false }
  answerAsks(stop)
  const p = spawn(CLAUDE!, ['-p', prompt, '--mcp-config', cfg, '--strict-mcp-config', '--dangerously-skip-permissions', '--model', 'sonnet', '--verbose', '--output-format', 'stream-json'], { cwd: work, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  p.stdout!.on('data', (c) => (out += c))
  p.stderr!.on('data', (c) => (out += c))
  const code = await new Promise((res) => p.on('exit', res))
  stop.done = true
  for (const l of out.split('\n')) {
    try {
      const m = JSON.parse(l)
      for (const c of m.message?.content ?? []) {
        if (c.type === 'tool_use') console.log('TOOL', c.name, JSON.stringify(c.input).slice(0, 300))
        else if (c.type === 'tool_result') console.log('  ->', JSON.stringify(c.content).slice(0, 300))
      }
      if (m.type === 'result') console.log('RESULT:', m.result)
    } catch { if (l.trim()) console.log(l.slice(0, 300)) }
  }
  expect(code).toBe(0)
  expect(out).toContain('file_upload')
  // the page itself got the exact file: what the page posted, not the AI's answer (its window closed with the session)
  console.log('PAGE:', received.at(-1))
  expect(received).toContain(`got invoice-2026-12.pdf ${bytes.length} ${sha}`)
  fs.rmSync(work, { recursive: true, force: true })
}, 600_000)
