// Live, opt-in: the side panel's local engines end to end (docs/decisions/20261129-chrome-local-engines.md). The real
// server, the unpacked extension in a throwaway Chromium profile linked through the app (no click), the real native
// helper in its stream mode, the app's runner (desktop/src/main/local-engines.ts) on the app's pair socket, and the real
// `claude` and `codex` of this computer under their own sign-ins (real AI turns, so it never runs in CI). The panel's
// engine (chrome-extension/src/panel-local.ts) runs in an extension page of that profile, exactly as the panel uses it:
// start, send with "this page", streamed events, the CLI's session for the next message, Stop. The AI acts in that same
// profile through the Trina AX MCP browser tools (a test token: `explicitMcp`, which the app never sets).
//   bun chrome-extension/build.ts && bash desktop/native/chrome-host/build.sh &&
//   LOCAL_ENGINE_LIVE=1 LOCAL_ENGINE_OUT=<folder for logs> bun test ./tests/e2e/chrome-local-engine.test.ts
// (macOS; Playwright's Chromium). LOCAL_ENGINE_CODEX=0 skips Codex.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type Browser, type Page } from '@playwright/test'
import { API } from '@mycel/shared/api'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { startHarness, type Harness } from '../lib/b-harness'
import { ChromeProfilesHost, type PageLike } from '../../desktop/src/main/chrome-profiles'
import { LocalEngines } from '../../desktop/src/main/local-engines'
import { remoteOAuthOf, type RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { remoteBrowserOf } from '../../server/src/connectors/remote-mcp/browser'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'

const LIVE = process.env.LOCAL_ENGINE_LIVE === '1'
const OUT = process.env.LOCAL_ENGINE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), 'local-engine-'))
setDefaultTimeout(600_000)
const ROOT = path.join(import.meta.dir, '..', '..')
const DIST = path.join(ROOT, 'chrome-extension', 'dist')
const HELPER = path.join(ROOT, 'desktop', 'native-build', 'chrome-host')
const DEV = CHROME_EXTENSION_IDS.dev
const SITE = 'shop.example'

let h: Harness
let oauth: RemoteOAuth
let ud: string, userData: string, ext: string
let browser: ChildProcess | undefined
let cdp: Browser | undefined
let host: ChromeProfilesHost
let engines: LocalEngines
let site: ReturnType<typeof Bun.serve>
let approver: ReturnType<typeof setInterval> | undefined
let panel: Page
const tokens: Record<string, string> = {}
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
const audits = (action: string, since: number) => (h.ctx.db.query('SELECT detail FROM audit_log WHERE action = ? AND rowid > ? ORDER BY rowid').all(action, since) as { detail: string }[]).map((r) => JSON.parse(r.detail) as Record<string, unknown>)
const lastRow = () => (h.ctx.db.query('SELECT MAX(rowid) AS n FROM audit_log').get() as { n: number | null }).n ?? 0

/** the panel's engine in the extension page: start, one send, every event until the answer is done */
async function ask(engine: 'claude-code' | 'codex', text: string, o: { chatId?: string; cancelAfterMs?: number; page?: unknown } = {}) {
  return panel.evaluate(async ({ engine, text, o }) => {
    const w = window as unknown as { engines: Record<string, any>; LocalEngine: any }
    w.engines ??= {}
    const e = (w.engines[engine] ??= new w.LocalEngine(engine))
    if (!e.state().ready) await e.start()
    if (!e.state().ready) return { state: e.state(), events: [] as unknown[], message: null, chatId: null }
    const events: unknown[] = []
    let resolveDone!: (m: unknown) => void
    const done = new Promise((r) => { resolveDone = r })
    const off = e.subscribe((x: { type: string; message?: unknown }) => { events.push(x); if (x.type === 'done') resolveDone(x.message) })
    const r = await e.send(o.chatId ?? null, { text, page: o.page ?? null })
    if (o.cancelAfterMs !== undefined) {
      // Stop once the answer started (its first text or step), as a person would
      const t0 = Date.now()
      while (!events.some((x: any) => x.type === 'delta' || x.type === 'step') && Date.now() - t0 < 5000) await new Promise((res) => setTimeout(res, 100))
      await new Promise((res) => setTimeout(res, o.cancelAfterMs))
      await e.cancel(r.chat.id)
    }
    const message = await done
    off()
    return { state: e.state(), note: e.note(), events, message, chatId: r.chat.id }
  }, { engine, text, o })
}

describe.skipIf(!LIVE)('live: Claude Code and Codex in the side panel, through the desktop app', () => {
  beforeAll(async () => {
    if (process.platform !== 'darwin') throw new Error('macOS only (the helper is a Mac program)')
    if (!fs.existsSync(path.join(DIST, 'manifest.json'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
    if (!fs.existsSync(HELPER)) throw new Error('build the helper first: bash desktop/native/chrome-host/build.sh')
    fs.mkdirSync(OUT, { recursive: true })
    // the extension as built, plus one page that loads the panel's engine (as the panel does)
    ext = fs.mkdtempSync(path.join(os.tmpdir(), 'le-ext-'))
    fs.cpSync(DIST, ext, { recursive: true })
    const entry = path.join(ext, '..', `le-entry-${path.basename(ext)}.ts`)
    fs.writeFileSync(entry, `import { LocalEngine } from ${JSON.stringify(path.join(ROOT, 'chrome-extension', 'src', 'panel-local.ts'))}\n;(window as any).LocalEngine = LocalEngine\n`)
    const b = await Bun.build({ entrypoints: [entry], outdir: ext, naming: 'local-test.js', target: 'browser', format: 'esm' })
    fs.rmSync(entry, { force: true })
    if (!b.success) throw new Error(`test page build failed: ${b.logs.join('\n')}`)
    fs.writeFileSync(path.join(ext, 'local-test.html'), '<!doctype html><meta charset="utf-8"><title>local engine test</title><script type="module" src="local-test.js"></script>')

    h = await startHarness({ name: 'local-engine-live' })
    oauth = remoteOAuthOf(h.ctx, { origin: 'https://team.example' })
    const kit = mcpBrowserKit(() => h, () => oauth)
    tokens['claude-code'] = kit.connect('alice', true, 'Claude Code').token
    tokens.codex = kit.connect('alice', true, 'Codex').token
    site = Bun.serve({ port: 0, hostname: '0.0.0.0', fetch: (req) => { const u = new URL(req.url); hits.push(u.pathname); return new Response(`<!doctype html><title>Shop</title><h1>Hello from ${u.pathname.slice(1) || 'home'}</h1>`, { headers: { 'content-type': 'text/html' } }) } })
    // the test site is on this computer's LAN address: an office address the person allowed for good
    h.rt().grantSite('alice', SITE)
    ud = fs.mkdtempSync(path.join(os.tmpdir(), 'le-ud-'))
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'le-'))
    fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }))
    const bin = chromium.executablePath()
    const page: PageLike = {
      isDestroyed: () => false,
      send: (channel, payload: any) => {
        if (channel !== 'bridge:chrome-pair-request') return
        h.ctx.db.query('DELETE FROM login_attempts').run()
        void h.api('alice').call(API.chromePair, { body: { challenge: payload.challenge } }).then((r) => host.answer(page, payload.id, { code: r.code }), () => host.answer(page, payload.id, null))
      },
    }
    // the app's runner: the real CLIs of this computer; the MCP server named directly with alice's test token
    engines = new LocalEngines({ userData, explicitMcp: (engine) => ({ url: `${h.url}/mcp`, token: tokens[engine]! }), log: (m, d) => console.warn('[engines]', m, d ?? '') })
    host = new ChromeProfilesHost({
      userData, dataDirName: 'Team AX', dev: true, execPath: '/nowhere/Electron',
      env: { platform: 'darwin', home: os.homedir(), overrides: true, env: { MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${bin}`, MYCEL_CHROME_HOST_HELPER: HELPER } },
      team: () => ({ origin: h.url, name: 'Acme', page }),
      engine: (c) => engines.handle(c),
    })
    host.start()
    host.register()
    browser = spawn(bin, [`--user-data-dir=${ud}`, '--profile-directory=Default', `--load-extension=${ext}`, `--disable-extensions-except=${ext}`, `--host-resolver-rules=MAP ${SITE} ${lanIp()}`, '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--window-position=-3000,-3000', '--window-size=900,700', 'about:blank'], { stdio: 'ignore' })
    await until(() => fs.existsSync(path.join(ud, 'DevToolsActivePort')), 'browser up')
    await until(() => host.list().filter((p) => p.installed).length === 1, 'the extension in the profile')
    expect(await host.connect({ browser: 'chrome', dir: 'Default' })).toBe('pair')
    await until(async () => (await h.api('alice').call(API.chromeLinks, {})).links.filter((l) => l.online).length === 1, 'linked and online')
    // the person on Trina's page: allows each site the app asks about (the page a token cannot answer)
    const asks = remoteBrowserOf(h.ctx).asks as unknown as { asks: Map<string, { userId: string }> }
    const approved = new Set<string>()
    approver = setInterval(() => {
      for (const [id, a] of asks.asks) {
        if (a.userId !== 'alice' || approved.has(id)) continue
        approved.add(id)
        void h.req('alice', `/api/chrome/asks/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'always' }) })
      }
    }, 300)
    cdp = await chromium.connectOverCDP(`http://127.0.0.1:${fs.readFileSync(path.join(ud, 'DevToolsActivePort'), 'utf8').split('\n')[0]}`)
    panel = await cdp.contexts()[0]!.newPage()
    await panel.goto(`chrome-extension://${DEV}/local-test.html`)
    await panel.waitForFunction(() => typeof (window as unknown as { LocalEngine?: unknown }).LocalEngine === 'function')
  })
  afterAll(async () => {
    if (approver) clearInterval(approver)
    engines?.stopAll()
    await cdp?.close().catch(() => {})
    host?.stop()
    browser?.kill()
    site?.stop(true)
    await h?.close()
    for (const d of [ud, userData, ext]) if (d) fs.rmSync(d, { recursive: true, force: true })
  })

  const finalText = (r: { message: unknown }) => String((r.message as { content?: string } | null)?.content ?? '')

  for (const engine of ['claude-code', 'codex'] as const) {
    const skip = engine === 'codex' && process.env.LOCAL_ENGINE_CODEX === '0'
    test.skipIf(skip)(`${engine}: asks about the page, acts in this same profile with the Trina AX MCP, answers in the panel`, async () => {
      const work = (await h.api('alice').call(API.chromeLinks, {})).links.find((l) => l.label === 'Work')!
      const from = lastRow()
      const r = await ask(engine, `Open http://${SITE}:${site.port}/${engine}-e1 in my browser and tell me the page heading in one line.`, { page: { title: 'Start page', url: 'https://example.com/' } })
      log(`${engine}-e1.json`, JSON.stringify(r, null, 2))
      expect(r.state).toEqual({ ready: true })
      expect((r.message as { status: string }).status).toBe('done')
      expect(finalText(r)).toContain(`Hello from ${engine}-e1`)
      expect(hits).toContain(`/${engine}-e1`)
      // the tool calls ran in the panel's own profile
      const used = audits('remote_mcp.browser', from).filter((a) => a.ok && a.profile === work.id)
      expect(used.length).toBeGreaterThan(0)
      // steps streamed to the panel
      expect((r.events as { type: string }[]).some((x) => x.type === 'step')).toBe(true)
      expect((r.events as { type: string }[]).some((x) => x.type === 'delta')).toBe(true)
      // the chat's next message continues the same CLI session (it remembers)
      const r2 = await ask(engine, 'What was the address you just opened? Answer with only the path part.', { chatId: r.chatId! })
      log(`${engine}-e2.json`, JSON.stringify(r2, null, 2))
      expect(finalText(r2)).toContain(`${engine}-e1`)
    })
    test.skipIf(skip)(`${engine}: Stop ends the CLI on this computer`, async () => {
      const r = await ask(engine, 'Write a numbered list from 1 to 400, one number per line, with a short word after each number. Do not use tools.', { cancelAfterMs: 1500 })
      log(`${engine}-stop.json`, JSON.stringify(r, null, 2))
      expect((r.message as { status: string }).status).toBe('stopped')
      // the runner holds no run any more
      await until(() => (engines as unknown as { runs: Map<string, unknown> }).runs.size === 0, 'the run ended', 10_000)
    })
  }
})
