// Live, opt-in: a person who uses Trina only from Claude Code or Codex connects a browser profile from there
// (connect_browser_profile, docs/decisions/20261129-mcp-connect-browser-profile.md) and uses it in the same session.
// The real server, the app's pair module (desktop/src/main/chrome-profiles.ts) with the real native helper, a desktop
// window on the realtime socket that answers chrome.computer as web/src/lib/chromeAppLink.ts does, the unpacked
// extension in TWO throwaway profiles of one Chromium ("Work", "Home", both not linked), and the real `claude` / `codex`
// CLIs of this computer (their own sign-ins: real AI turns), so it never runs in CI:
//   bun chrome-extension/build.ts && bash desktop/native/chrome-host/build.sh &&
//   MCP_LIVE=1 MCP_LIVE_OUT=<folder for logs> bun test ./tests/e2e/mcp-connect-profile.test.ts
// (macOS; Playwright's Chromium). MCP_LIVE_CODEX=0 skips the Codex part.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from '@playwright/test'
import { API, type ChromeComputerAsk } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { ChromeProfilesHost, type PageLike } from '../../desktop/src/main/chrome-profiles'
import { remoteOAuthOf, type RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { remoteBrowserOf } from '../../server/src/connectors/remote-mcp/browser'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'

const LIVE = process.env.MCP_LIVE === '1'
const OUT = process.env.MCP_LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-connect-'))
setDefaultTimeout(600_000)
const DIST = path.join(import.meta.dir, '..', '..', 'chrome-extension', 'dist')
const HELPER = path.join(import.meta.dir, '..', '..', 'desktop', 'native-build', 'chrome-host')
const SITE = 'shop.example'

let h: Harness
let oauth: RemoteOAuth
let ud: string
let userData: string
let browser: ChildProcess | undefined
let host: ChromeProfilesHost
let win: TestSocket
let site: ReturnType<typeof Bun.serve>
let pageLoop: ReturnType<typeof setInterval> | undefined
let approver: ReturnType<typeof setInterval> | undefined
const approved: string[] = []
const hits: string[] = []
const log = (name: string, text: string) => fs.writeFileSync(path.join(OUT, name), text)
const until = async <T>(f: () => T | Promise<T>, what: string, ms = 30_000): Promise<NonNullable<T>> => {
  const end = Date.now() + ms
  for (;;) {
    const v = await f()
    if (v) return v as NonNullable<T>
    if (Date.now() > end) throw new Error(`timed out: ${what}`)
    await Bun.sleep(200)
  }
}
function lanIp(): string {
  for (const l of Object.values(os.networkInterfaces())) for (const a of l ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
  throw new Error('no LAN address')
}
const links = async () => (await h.api('alice').call(API.chromeLinks, {})).links
const audits = (action: string, since: number) => (h.ctx.db.query('SELECT detail FROM audit_log WHERE action = ? AND rowid > ? ORDER BY rowid').all(action, since) as { detail: string }[]).map((r) => JSON.parse(r.detail) as Record<string, unknown>)
const lastRow = () => (h.ctx.db.query('SELECT MAX(rowid) AS n FROM audit_log').get() as { n: number | null }).n ?? 0

async function claude(token: string, prompt: string, tag: string): Promise<string> {
  const cfg = path.join(OUT, `claude-mcp-${crypto.randomUUID().slice(0, 8)}.json`)
  fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { trina: { type: 'http', url: `${h.url}/mcp`, headers: { Authorization: `Bearer ${token}` } } } }), { mode: 0o600 })
  const p = Bun.spawn(['claude', '-p', prompt, '--mcp-config', cfg, '--strict-mcp-config', '--allowedTools', 'mcp__trina', '--model', 'sonnet', '--output-format', 'stream-json', '--verbose'], { stdout: 'pipe', stderr: 'pipe', env: { ...process.env, MCP_TOOL_TIMEOUT: '300000' } })
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
  await p.exited
  fs.rmSync(cfg, { force: true })
  log(`${tag}.claude.jsonl`, out)
  log(`${tag}.claude.stderr.txt`, err)
  return out
}
async function codex(token: string, prompt: string, tag: string): Promise<string> {
  // the setup the docs give: the server added by name, and `default_tools_approval_mode` for codex exec
  const p = Bun.spawn(['codex', 'exec', '--skip-git-repo-check', '--sandbox', 'read-only', '-c', `mcp_servers.trina.url="${h.url}/mcp"`, '-c', 'mcp_servers.trina.bearer_token_env_var="TRINA_MCP_TOKEN"', '-c', 'mcp_servers.trina.default_tools_approval_mode="approve"', prompt], { stdout: 'pipe', stderr: 'pipe', cwd: OUT, env: { ...process.env, TRINA_MCP_TOKEN: token } })
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
  await p.exited
  log(`${tag}.codex.txt`, `$ codex exec ${JSON.stringify(prompt)}\n--- stdout\n${out}\n--- stderr\n${err}`)
  return out + err
}
const kit = () => mcpBrowserKit(() => h, () => oauth)

describe.skipIf(!LIVE)('live: connect a browser profile from Claude Code and Codex', () => {
  beforeAll(async () => {
    if (process.platform !== 'darwin') throw new Error('macOS only (the helper is a Mac program)')
    if (!fs.existsSync(path.join(DIST, 'manifest.json'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
    if (!fs.existsSync(HELPER)) throw new Error('build the helper first: bash desktop/native/chrome-host/build.sh')
    fs.mkdirSync(OUT, { recursive: true })
    h = await startHarness({ name: 'mcp-connect-live' })
    oauth = remoteOAuthOf(h.ctx, { origin: 'https://team.example' })
    site = Bun.serve({ port: 0, hostname: '0.0.0.0', fetch: (req) => { const u = new URL(req.url); hits.push(u.pathname); return new Response(`<!doctype html><title>Shop</title><h1>Hello from ${u.pathname.slice(1) || 'home'}</h1>`, { headers: { 'content-type': 'text/html' } }) } })
    // the test site is on this computer's LAN address: an office address the person allowed for good
    h.rt().grantSite('alice', SITE)
    ud = fs.mkdtempSync(path.join(os.tmpdir(), 'mcpc-ud-'))
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mcpc-'))
    fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' }, 'Profile 2': { name: 'Home' } } } }))
    const bin = chromium.executablePath()
    // the desktop app's pair module, with the team page that answers its pair request as alice (the web's handler)
    const page: PageLike = {
      isDestroyed: () => false,
      send: (channel, payload: any) => {
        if (channel !== 'bridge:chrome-pair-request') return
        h.ctx.db.query('DELETE FROM login_attempts').run()
        void h.api('alice').call(API.chromePair, { body: { challenge: payload.challenge } }).then((r) => host.answer(page, payload.id, { code: r.code }), () => host.answer(page, payload.id, null))
      },
    }
    host = new ChromeProfilesHost({
      userData, dataDirName: 'Team AX', dev: true, execPath: '/nowhere/Electron',
      env: { platform: 'darwin', home: os.homedir(), overrides: true, env: { MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${bin}`, MYCEL_CHROME_HOST_HELPER: HELPER } },
      team: () => ({ origin: h.url, name: 'Acme', page }),
    })
    host.start()
    host.register()
    browser = spawn(bin, [`--user-data-dir=${ud}`, '--profile-directory=Default', `--load-extension=${DIST}`, `--disable-extensions-except=${DIST}`, `--host-resolver-rules=MAP ${SITE} ${lanIp()}`, '--no-first-run', '--no-default-browser-check', '--window-position=-3000,-3000', '--window-size=700,500', 'about:blank'], { stdio: 'ignore' })
    await Bun.sleep(1500)
    await new Promise((r) => spawn(bin, [`--user-data-dir=${ud}`, '--profile-directory=Profile 2', 'about:blank'], { stdio: 'ignore' }).on('exit', r))
    await until(() => host.list().filter((p) => p.installed).length === 2, 'the extension in both profiles')
    // the desktop window of alice: answers chrome.computer with the app's list / connect (web/src/lib/chromeAppLink.ts)
    win = await h.ws('alice', { windowId: 'win-desk-live1', client: 'desktop', pane: 3 })
    await win.next('hello')
    const done = new Set<string>()
    pageLoop = setInterval(() => {
      for (const f of win.frames) {
        if (f.type !== 'chrome.computer' || done.has(f.data.ask.id)) continue
        const ask: ChromeComputerAsk = f.data.ask
        done.add(ask.id)
        if (ask.op === 'list') win.send({ type: 'chrome.computer.answer', answer: { id: ask.id, profiles: host.list() } })
        else if (ask.op === 'find') win.send({ type: 'chrome.computer.answer', answer: { id: ask.id, found: host.find(ask.mark) } })
        else void host.connect({ browser: ask.browser, dir: ask.dir }).then((outcome) => win.send({ type: 'chrome.computer.answer', answer: { id: ask.id, outcome } }))
      }
    }, 50)
    // the person on Trina's page: allows each site the app asks about, always (the page a token cannot answer)
    const asks = remoteBrowserOf(h.ctx).asks as unknown as { asks: Map<string, { userId: string; host: string }> }
    approver = setInterval(() => {
      for (const [id, a] of asks.asks) {
        if (a.userId !== 'alice' || approved.includes(id)) continue
        approved.push(id)
        void h.req('alice', `/api/chrome/asks/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'always' }) })
      }
    }, 300)
    expect((await links()).length).toBe(0)
  })
  afterAll(async () => {
    if (pageLoop) clearInterval(pageLoop)
    if (approver) clearInterval(approver)
    win?.close()
    host?.stop()
    browser?.kill()
    site?.stop(true)
    await h?.close()
    for (const d of [ud, userData]) if (d) fs.rmSync(d, { recursive: true, force: true })
  })

  test('C0: first run without the desktop app: Claude Code tells the person the one page to open (no dead end)', async () => {
    const c = kit().connect('bob', true, 'Claude Code')
    const out = await claude(c.token, `Use the trina MCP browser tools. Open http://${SITE}:${site.port}/bob-c0 in my browser and tell me the heading.`, 'C0')
    const final = out.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter((o) => o?.type === 'result').map((o) => String(o.result)).join('\n')
    log('C0-final.txt', final)
    expect(final).toContain('/connect-chrome')
    expect(hits).not.toContain('/bob-c0')
  })

  test('C1: a brand-new Claude Code user: lists, connects "Home" from Claude Code with no click, and uses it in the same session', async () => {
    const c = kit().connect('alice', true, 'Claude Code')
    const from = lastRow()
    const out = await claude(c.token, `Use the trina MCP browser tools. I want to use my browser profile "Home". Open http://${SITE}:${site.port}/home-c1 in it and tell me the page heading in one line.`, 'C1')
    const ls = await links()
    log('C1-links.json', JSON.stringify(ls, null, 2))
    const home = ls.find((l) => l.label === 'Home')
    expect(home).toBeTruthy()
    // only the profile asked for
    expect(ls.some((l) => l.label === 'Work')).toBe(false)
    const tools = (out.match(/"name":"mcp__trina__[a-z_]+"/g) ?? []).map((x) => x.slice(20, -1))
    log('C1-tools.txt', tools.join('\n'))
    expect(tools).toContain('connect_browser_profile')
    expect(audits('chrome.connect_request', from).map((a) => a.outcome)).toContain('linked')
    // the same session used the new profile
    const nav = audits('remote_mcp.browser', from).filter((a) => a.tool === 'navigate' && a.ok && a.profile === home!.id)
    expect(nav.length).toBeGreaterThan(0)
    expect(hits).toContain('/home-c1')
    expect(out).toContain('Hello from home-c1')
  })

  test.skipIf(process.env.MCP_LIVE_CODEX === '0')('C2: Codex (codex exec, the documented setup): connects "Work" and uses it', async () => {
    const c = kit().connect('alice', true, 'Codex')
    const from = lastRow()
    const out = await codex(c.token, `Use the trina MCP tools only. Connect my browser profile "Work" if it is not connected yet, then open http://${SITE}:${site.port}/work-c2 in the profile "Work" and tell me the page heading in one line.`, 'C2')
    const work = (await links()).find((l) => l.label === 'Work')
    expect(work).toBeTruthy()
    // (Codex may open the page with navigate or browser_batch)
    const used = audits('remote_mcp.browser', from).filter((a) => a.ok && a.profile === work!.id)
    expect(used.length).toBeGreaterThan(0)
    expect(hits).toContain('/work-c2')
    expect(out).toContain('Hello from work-c2')
  })
})
