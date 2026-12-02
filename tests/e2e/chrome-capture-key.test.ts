// End to end with the real extension (docs/decisions/20261201-ai-moves-web-key.md): the real server (scripted engine)
// and the unpacked extension in a Chromium profile. "Connect it": the AI opens a local test site's key page in the
// person's Chrome profile, presses "Create key", keeps the new key with capture_key and connects a fake service with it,
// with no card. The page's key reaches the AI only as [hidden key]; the answer, the steps, the events, tool_events, the
// audit log and the server log never hold it; the fake service got exactly that key.
// Run: bun chrome-extension/build.ts && bun test ./tests/e2e/chrome-capture-key.test.ts (needs Playwright's Chromium:
// `bunx playwright install chromium` in tests/).
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext } from '@playwright/test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { createLogger } from '../../server/src/log'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import type { NetOptions, NetRequest } from '../../server/src/integrations/connections/net'

setDefaultTimeout(180_000)
const DIST = path.join(import.meta.dir, '..', '..', 'chrome-extension', 'dist')
const secret = () => crypto.randomBytes(32).toString('base64url')
const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
const cm = () => 'cm-' + crypto.randomUUID()
const fake = (...steps: Record<string, unknown>[]) => steps.map((x) => '@fake ' + JSON.stringify(x)).join('\n')

/** this computer's LAN address: the test site is served there under a made-up name (not loopback, which the extension never opens) */
function lanIp(): string {
  for (const l of Object.values(os.networkInterfaces())) for (const a of l ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
  throw new Error('no LAN address')
}

const SITE = 'keys.example'
/** the key the test site makes when "Create key" is pressed (made up, for this test only) */
const KEY = 'kx_' + crypto.randomBytes(24).toString('base64url').replace(/[-_]/g, 'q')
const PAGE = `<!doctype html><meta charset=utf-8><title>API keys</title><main><h1>API keys</h1><p>Old key kx_…9f2a</p><button id=b>Create key</button><div id=d></div></main>
<script>document.getElementById('b').addEventListener('click', () => { document.getElementById('d').innerHTML = '<h2>Your new key</h2><p>Copy it now. You will not see it again.</p><label>New key <input readonly id=k></label>'; document.getElementById('k').value = ${JSON.stringify(KEY)} })</script>`

/** the fake service at the key site's own API: it takes only the key the page made */
const got: string[] = []
const net: NetOptions = {
  timeoutMs: 2000,
  lookup: async () => { throw new Error('ENOTFOUND') },
  answer: async (url: string, r: NetRequest) => {
    if (new URL(url).host !== `api.${SITE}`) return null
    const auth = r.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? ''
    got.push(auth)
    return auth === `Bearer ${KEY}` ? { status: 200, headers: { 'content-type': 'application/json' }, body: '{"me":"ok"}' } : { status: 401, headers: { 'content-type': 'application/json' }, body: '{"error":"invalid token"}' }
  },
}

let h: Harness
let win: TestSocket
let site: ReturnType<typeof Bun.serve>
let ctx: BrowserContext
let dir = ''
const logLines: string[] = []
const published: string[] = []

beforeAll(async () => {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
  h = await startHarness({ name: 'chrome-capture-key-e2e', askUserTimeoutMs: 20_000, log: createLogger({ level: 'debug', sink: (l) => logLines.push(l) }) })
  h.ctx.db.query("INSERT INTO settings (key, value) VALUES ('personalIntegrations', 'true') ON CONFLICT(key) DO UPDATE SET value='true'").run()
  integrationsOf(h.ctx, { net })
  const hub = h.rt().hub
  const publish = hub.publish.bind(hub), publishTo = hub.publishTo.bind(hub)
  hub.publish = (userId, ev) => { published.push(JSON.stringify(ev)); publish(userId, ev) }
  hub.publishTo = (userId, w, ev) => { published.push(JSON.stringify(ev)); return publishTo(userId, w, ev) }
  site = Bun.serve({ port: 0, hostname: '0.0.0.0', fetch: () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }) })
  win = await h.ws('alice', { windowId: 'win-web-cap01' })
  await win.next('hello')
  h.ctx.db.query('DELETE FROM login_attempts').run()
  const verifier = secret()
  const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'chrome-extension://e2e' }, body: JSON.stringify({ code, verifier, label: 'Work', version: '0.1.0' }) })
  const link = await r.json() as { token: string; linkId: string; user: unknown; team: unknown; teamHosts: string[] }
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-capture-'))
  ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--host-resolver-rules=MAP ${SITE} ${lanIp()}`] })
  let [sw] = ctx.serviceWorkers()
  if (!sw) sw = await ctx.waitForEvent('serviceworker')
  const id = sw.url().split('/')[2]!
  await sw.evaluate(async (v) => { await (globalThis as { chrome: { storage: { local: { set(x: unknown): Promise<void> } } } }).chrome.storage.local.set({ link: v }) }, { origin: h.url, token: link.token, linkId: link.linkId, user: link.user, team: link.team, teamHosts: link.teamHosts, label: 'Work' })
  const p = await ctx.newPage()
  await p.goto(`chrome-extension://${id}/popup.html`)
  for (let i = 0; i < 100; i++) {
    if ((await h.api('alice').call(API.chromeLinks, {})).links.some((x) => x.online)) break
    await Bun.sleep(100)
  }
  h.rt().grantSite('alice', SITE)
  h.ctx.db.query('INSERT OR IGNORE INTO chrome_link_sites (link_id, site, created_at) VALUES (?, ?, ?)').run(link.linkId, SITE, new Date().toISOString())
})
afterAll(async () => {
  await ctx?.close().catch(() => {})
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
  win?.close(); site?.stop(true)
  await h?.close()
})

test('"connect it": the key made in the person\'s Chrome, kept with capture_key, connected with no card; never seen', async () => {
  const url = `http://${SITE}:${site.port}/settings/keys`
  const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const before = published.length
  const content = [
    `Connect my Keys account (its key page is ${url}): make a new key and put it in yourself.`,
    fake(
      { tool: 'navigate', args: { url, profile: 'Work' } },
      { tool: 'find', args: { query: 'Create key' } },
      { tool: 'computer', args: { action: 'left_click' }, fromLast: { ref: 'ref_\\d+' } },
      { tool: 'read_page', args: {}, sayResult: true },
      { say: '\n---\n' },
      { tool: 'capture_key', args: { near: 'New key' }, sayResult: true },
      { say: '\n---\n' },
      { tool: 'connect_service', args: { name: 'Keys', url: `https://api.${SITE}/v1`, kind: 'http', auth: 'bearer' }, fromLast: { capturedKey: 'key_[a-z2-7]{16}' }, sayResult: true },
    ),
  ].join('\n')
  const r = await h.api('alice', { window: 'win-web-cap01', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const d = await win.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 150_000)
  const said = d.data.message.content as string
  if (process.env.E2E_DEBUG) console.log(said)
  const [read, captured, connected] = said.split('\n---\n')
  // the page's new key reached the AI masked; the capture says only its length and site
  expect(read).toContain('[hidden key]')
  expect(captured).toMatch(new RegExp(`Captured a key of ${KEY.length} characters from ${SITE.replace('.', '\\.')}`))
  expect(connected).toContain('"connected":true')
  // no card for it, and the fake service got exactly the key the page made
  expect(published.slice(before).some((e) => e.includes('"turn.request"'))).toBe(false)
  expect(got).toContain(`Bearer ${KEY}`)
  expect((h.ctx.db.query("SELECT status FROM integrations WHERE name = 'Keys' AND owner_user_id = 'alice'").get() as { status: string }).status).toBe('connected')
  // nowhere else
  const answers = h.ctx.db.query("SELECT content, steps FROM messages WHERE chat_id = ? AND role = 'assistant'").all(chat) as { content: string; steps: string | null }[]
  expect(answers.some((a) => a.content.includes(KEY) || (a.steps ?? '').includes(KEY))).toBe(false)
  expect(JSON.stringify(h.ctx.db.query('SELECT * FROM tool_events WHERE turn_id = ?').all(r.turnId))).not.toContain(KEY)
  expect(JSON.stringify(h.ctx.db.query('SELECT * FROM audit_log').all())).not.toContain(KEY)
  expect(published.join('\n')).not.toContain(KEY)
  expect(logLines.join('\n')).not.toContain(KEY)
})
