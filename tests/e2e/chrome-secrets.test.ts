// End to end, like Claude in Chrome (docs/decisions/20261130-browser-like-claude.md): the real server (scripted engine)
// and the unpacked extension in a Chromium profile. The person gives a password, an API key and a 2FA code in the chat;
// the AI signs in to a local test site with the password (Enter in the password field), pastes the key into a settings
// form and types the code into a one-time-code field. Nothing is refused; the site gets exactly what the person gave;
// the answer, the steps, tool_events, the audit log and the server log never hold the values.
// Run: bun chrome-extension/build.ts && bun test ./tests/e2e/chrome-secrets.test.ts (needs Playwright's Chromium:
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

const SITE = 'login.example'
// made-up values for this test only
const PW = 'Teal-Otter-4417!'
const KEY = 'sk-proj-' + 'Qw7Er9Ty2Ui4Op6As8Df1Gh3Jk5Lz0Xc'.repeat(2)
const CODE = '730154'

/** a form that posts with the page's own script and shows the next step in place (no new document: the test site is an
 * office address, and a page load the AI did not name is the office check's own business) */
const spa = (title: string, form: string, next: string) => `<!doctype html><title>${title}</title><main id=m><h1>${title}</h1><form id=f method=post action=/${title.toLowerCase().replace(/\W+/g, '-')}>${form}</form></main>
<script>document.getElementById('f').addEventListener('submit', async (e) => { e.preventDefault(); const f = e.target; await fetch(f.action, { method: 'POST', body: new URLSearchParams(new FormData(f)) }); document.getElementById('m').innerHTML = ${JSON.stringify(next)}; });</script>`
const PAGES: Record<string, string> = {
  // a sign-in form: Enter in the password field submits it
  login: spa('Session', `<label>Email <input name=email type=email autocomplete=username></label><label>Password <input name=password type=password autocomplete=current-password></label><button>Sign in</button>`, '<h1>Signed in</h1>'),
  // the 2FA step
  session: spa('Verify', `<label>Code <input name=otp inputmode=numeric autocomplete=one-time-code></label><button>Verify</button>`, '<h1>Welcome back</h1>'),
  // a developer settings page: an API key field
  settings: spa('Saved', `<label>API key <input name=api_key></label><button>Save</button>`, '<h1>Saved</h1>'),
}

let h: Harness
let win: TestSocket
let site: ReturnType<typeof Bun.serve>
let ctx: BrowserContext
let dir = ''
const posted: string[] = []
const logLines: string[] = []

beforeAll(async () => {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
  h = await startHarness({ name: 'chrome-secrets-e2e', askUserTimeoutMs: 20_000, log: createLogger({ level: 'debug', sink: (l) => logLines.push(l) }) })
  site = Bun.serve({
    port: 0, hostname: '0.0.0.0',
    fetch: async (req) => {
      const u = new URL(req.url)
      if (req.method === 'POST') posted.push(`${u.pathname} ${await req.text()}`)
      return new Response(PAGES[u.pathname.slice(1)] ?? PAGES.login!, { headers: { 'content-type': 'text/html' } })
    },
  })
  win = await h.ws('alice', { windowId: 'win-web-sec01' })
  await win.next('hello')
  h.ctx.db.query('DELETE FROM login_attempts').run()
  const verifier = secret()
  const { code } = await h.api('alice').call(API.chromePair, { body: { challenge: challengeOf(verifier) } })
  const r = await h.req(null, API.chromeRedeem.path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'chrome-extension://e2e' }, body: JSON.stringify({ code, verifier, label: 'Work', version: '0.1.0' }) })
  const link = await r.json() as { token: string; linkId: string; user: unknown; team: unknown; teamHosts: string[] }
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-secrets-'))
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
  // the test site answers from a LAN address: the person's office grant, and a site of the profile
  h.rt().grantSite('alice', SITE)
  h.ctx.db.query('INSERT OR IGNORE INTO chrome_link_sites (link_id, site, created_at) VALUES (?, ?, ?)').run(link.linkId, SITE, new Date().toISOString())
})
afterAll(async () => {
  await ctx?.close().catch(() => {})
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
  win?.close(); site?.stop(true)
  await h?.close()
})

const refOf = (outline: string, label: string): string => {
  const line = outline.split('\n').find((l) => /textbox/.test(l) && l.includes(`"${label}"`) && /ref_\d+/.test(l))
  if (!line) throw new Error(`no ${label} in\n${outline}`)
  return /ref_\d+/.exec(line)![0]
}

test('a password, a 2FA code and an API key from the chat: typed into the page, never in the answer or a record', async () => {
  const url = (p: string) => `http://${SITE}:${site.port}/${p}`
  // first read the page to learn its refs (the outline the AI gets)
  const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const look = await h.api('alice', { window: 'win-web-sec01', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content: `${url('login')}\n${fake({ tool: 'navigate', args: { url: url('login'), profile: 'Work' }, sayResult: true })}`, clientMessageId: cm(), attachmentIds: [] } })
  const outline = (await win.next('message.done', (f) => f.data.messageId === look.assistantMessage.id, 120_000)).data.message.content as string
  const email = refOf(outline, 'Email')
  const pass = refOf(outline, 'Password')

  const content = [
    `Sign in to ${url('login')} as mina@example.com, my password is ${PW}. The 2FA code is ${CODE}. Then put my API key ${KEY} into the API settings and save.`,
    // each answer opens its page first: the test site is an office address, whose grant goes with an answer that names it
    fake(
      { tool: 'navigate', args: { url: url('login'), profile: 'Work' } },
      { tool: 'form_input', args: { ref: email, value: 'mina@example.com' }, sayResult: true },
      { say: '\n---\n' },
      { tool: 'computer', args: { action: 'left_click', ref: pass } },
      { tool: 'computer', args: { action: 'type', text: PW }, sayResult: true },
      { say: '\n---\n' },
      { tool: 'computer', args: { action: 'key', text: 'Enter' } },
      { tool: 'navigate', args: { url: url('session') } },
      { tool: 'read_page', args: { filter: 'interactive' }, sayResult: true },
      { say: '\n---\n' },
    ),
  ].join('\n')
  const r1 = await h.api('alice', { window: 'win-web-sec01', client: 'web' }).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const d1 = await win.next('message.done', (f) => f.data.messageId === r1.assistantMessage.id, 120_000)
  const said1 = d1.data.message.content as string
  if (process.env.E2E_DEBUG) console.log(said1)
  const [, typedPw, foundCode] = said1.split('\n---\n')
  // nothing refused: the password went into the password field, Enter signed in
  expect(said1).not.toMatch(/may not|refused|ask the user to type/i)
  expect(typedPw).toContain('into a password field (not shown)')
  for (let i = 0; i < 50 && !posted.some((x) => x.startsWith('/session')); i++) await Bun.sleep(100)
  expect(posted.find((x) => x.startsWith('/session'))).toBe(`/session ${new URLSearchParams({ email: 'mina@example.com', password: PW })}`)
  const code = refOf(foundCode!, 'Code')

  // the 2FA code, then the API key in the settings form ("use the ones I gave you" in a later message)
  const r2 = await h.api('alice', { window: 'win-web-sec01', client: 'web' }).call(API.sendMessage, {
    params: { id: chat },
    body: {
      content: [
        'Go on with the code and the key I gave you.',
        fake(
          { tool: 'navigate', args: { url: url('session'), profile: 'Work' } },
          { tool: 'form_input', args: { ref: code, value: CODE } },
          { tool: 'computer', args: { action: 'key', text: 'Enter' } },
          { tool: 'navigate', args: { url: url('settings') } },
          { tool: 'read_page', args: { filter: 'interactive' }, sayResult: true },
          { say: '\n---\n' },
        ),
      ].join('\n'),
      clientMessageId: cm(), attachmentIds: [],
    },
  })
  const d2 = await win.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 120_000)
  for (let i = 0; i < 50 && !posted.some((x) => x.startsWith('/verify')); i++) await Bun.sleep(100)
  expect(posted.find((x) => x.startsWith('/verify'))).toBe(`/verify ${new URLSearchParams({ otp: CODE })}`)
  const keyField = refOf(d2.data.message.content as string, 'API key')
  const r3 = await h.api('alice', { window: 'win-web-sec01', client: 'web' }).call(API.sendMessage, {
    params: { id: chat },
    body: {
      content: [
        'Save it.',
        fake(
          { tool: 'navigate', args: { url: url('settings'), profile: 'Work' } },
          { tool: 'form_input', args: { ref: keyField, value: KEY }, sayResult: true },
          { say: '\n---\n' },
          { tool: 'read_page', args: { filter: 'interactive' }, sayResult: true },
          { say: '\n---\n' },
          { tool: 'computer', args: { action: 'key', text: 'Enter' } },
          { say: `Done: signed in with ${PW}, code ${CODE}, key ${KEY} saved.` },
        ),
      ].join('\n'),
      clientMessageId: cm(), attachmentIds: [],
    },
  })
  const d3 = await win.next('message.done', (f) => f.data.messageId === r3.assistantMessage.id, 120_000)
  for (let i = 0; i < 50 && !posted.some((x) => x.startsWith('/saved')); i++) await Bun.sleep(100)
  expect(posted.find((x) => x.startsWith('/saved'))).toBe(`/saved ${new URLSearchParams({ api_key: KEY })}`)
  const said3 = d3.data.message.content as string
  if (process.env.E2E_DEBUG) console.log(said3)
  expect(said3).toContain('[hidden key]')

  // the records: every answer of the chat, its steps, tool_events, the audit log and the server log never hold a value
  const answers = h.ctx.db.query("SELECT content, steps FROM messages WHERE chat_id = ? AND role = 'assistant'").all(chat) as { content: string; steps: string | null }[]
  const events = JSON.stringify(h.ctx.db.query('SELECT * FROM tool_events WHERE turn_id IN (?, ?, ?)').all(r1.turnId, r2.turnId, r3.turnId))
  const audit = JSON.stringify(h.ctx.db.query('SELECT * FROM audit_log').all())
  for (const v of [PW, KEY, CODE]) {
    expect({ v, answer: answers.some((a) => a.content.includes(v)) }).toEqual({ v, answer: false })
    expect({ v, steps: answers.some((a) => (a.steps ?? '').includes(v)) }).toEqual({ v, steps: false })
    expect({ v, events: events.includes(v) }).toEqual({ v, events: false })
    expect({ v, audit: audit.includes(v) }).toEqual({ v, audit: false })
    expect({ v, log: logLines.join('\n').includes(v) }).toEqual({ v, log: false })
  }
})
