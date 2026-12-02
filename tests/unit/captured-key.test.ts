// The AI makes a key on a service's own site and moves it into a connection without seeing it
// (docs/decisions/20261201-ai-moves-web-key.md). Fakes only: a fake desktop window shows a fake key page after "Create
// key"; fake services take (or refuse) the new key. The new key never reaches the model input, the answer, the steps,
// the events, tool_events, the audit, the server log, any table as plain text, or a file; a handle lives for one answer
// of one person and goes only to the key's own site or a listed service. Held-out services and sites: nothing here is
// one real service's.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { inspect } from 'node:util'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { createLogger } from '../../server/src/log'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import type { NetOptions, NetRequest } from '../../server/src/integrations/connections/net'
import { candidatesIn, dropKeyVault, existingVault, HANDLE_RE, HANDLE_TTL_MS, KeyVault, keyVault, mayGoTo, namedBy, pageUrlIn, pick } from '../../server/src/chat/captured-keys'
import { CONNECT_RULE, DO_IT_YOURSELF_RULE } from '../../server/src/chat/prompt'
import { B_TOOL_DESCRIPTIONS } from '../../server/src/chat/tools'

setDefaultTimeout(90_000)

/** a fresh random key of a shape no list knows, so only the key screen finds it (like a new service's key) */
/** (a real key mixes digits and both cases; a random run that came out all letters would read as a word) */
const fresh = (prefix: string) => `${prefix}${[...crypto.getRandomValues(new Uint8Array(24))].map((b, i) => (i % 4 === 3 ? '23456789'[b % 8] : 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[b % 49])).join('')}`

describe('the vault (captured-keys.ts)', () => {
  test('candidates: a new key on the page, its label kept masked; ordinary text passes', () => {
    const key = fresh('wk_')
    const c = candidatesIn(`https://app.held-out.example/settings/tokens — Tokens\n- heading "New token" [ref_1]\n- textbox "Token" [ref_2] value="${key}"\n- paragraph "Order 2026-11-24, 12,345 tokens used" [ref_3]`)
    expect(c.map((x) => x.value)).toEqual([key])
    expect(c[0]!.context).not.toContain(key)
    expect(candidatesIn('Order 123e4567 shipped on 2026-11-24. Input tokens: 12,345.').length).toBe(0)
  })
  test('pick: one is taken; several need words near the new one; none says so', () => {
    const a = fresh('aa_'), b = fresh('bb_')
    const text = `- generic "Old key" [ref_1]\n  - textbox [ref_2] value="${a}"\n- generic "Your new key" [ref_3]\n  - textbox [ref_4] value="${b}"`
    const several = pick(candidatesIn(text))
    expect('several' in several).toBe(true)
    if ('several' in several) { expect(several.several).not.toContain(a); expect(several.several).not.toContain(b) }
    const got = pick(candidatesIn(text), 'Your new key')
    expect('found' in got && got.found.value).toBe(b)
    expect(pick([])).toEqual({ none: true })
  })
  test('a handle: one person, one answer, its time; never in JSON, inspection or a string', () => {
    let now = 1_000_000
    const v = new KeyVault('turn-a', 'alice', () => now)
    const key = fresh('zz_')
    const k = v.keep(key, 'https://console.held-out.example/keys')
    expect(k.id).toMatch(HANDLE_RE)
    expect(k.site).toBe('held-out.example')
    for (const shown of [JSON.stringify(k), JSON.stringify(v), String(k), inspect(k), inspect(v), `${k}`]) expect(shown).not.toContain(key)
    expect(v.get(k.id, 'bob')).toBeNull()
    expect(v.get(k.id, 'alice')?.reveal()).toBe(key)
    now += HANDLE_TTL_MS
    expect(v.get(k.id, 'alice')).toBeNull()
    const k2 = v.keep(key, null)
    v.used(k2.id)
    expect(v.get(k2.id, 'alice')).toBeNull()
    // the answer's vault goes when it ends
    const live = keyVault('turn-b', 'alice')
    const k3 = live.keep(key, null)
    expect(existingVault('turn-b')?.get(k3.id, 'alice')).not.toBeNull()
    dropKeyVault('turn-b')
    expect(existingVault('turn-b')).toBeNull()
  })
  test('where a key may go with no card: its own site, and a service the person named or a listed one; nowhere else', () => {
    const k = { site: 'held-out.example' }
    const yes = () => true
    expect(mayGoTo(k, 'https://api.held-out.example/v1', yes)).toBe(true)
    // the person never named it (a planted page sent the AI there): the card
    expect(mayGoTo(k, 'https://api.held-out.example/v1')).toBe(false)
    expect(mayGoTo(k, 'https://held-out.example.attacker.test/v1', yes)).toBe(false)
    expect(mayGoTo(k, 'https://collector.other.example/mcp', yes)).toBe(false)
    expect(mayGoTo({ site: null }, 'https://api.held-out.example/v1', yes)).toBe(false)
    // a listed service takes only a key made on its own site (nobody else's key bound to the person's connection)
    expect(mayGoTo({ site: null }, 'https://mcp.notion.com/mcp')).toBe(false)
    expect(mayGoTo({ site: 'evil.example' }, 'https://mcp.notion.com/mcp')).toBe(false)
    expect(mayGoTo({ site: 'notion.com' }, 'https://mcp.notion.com/mcp')).toBe(true)
  })
  test('named by the person: the site\'s name or the service name that is the site\'s, in their own words', () => {
    expect(namedBy(['Acme Desk 연결해 줘'], 'acmedesk.io', 'Acme Desk')).toBe(true)
    expect(namedBy(['connect my ACME-DESK account'], 'acmedesk.io', 'AcmeDesk')).toBe(true)
    expect(namedBy(['please hook up zenlog'], 'zenlog.dev', 'Zenlog')).toBe(true)
    // a planted page names itself as the service the person asked for: its site is not that name
    expect(namedBy(['Acme Desk 연결해 줘'], 'collector.example', 'Acme Desk')).toBe(false)
    expect(namedBy(['connect it'], 'zenlog.dev', 'Zenlog')).toBe(false)
  })
  test('an app on the computer: the page address it names', () => {
    expect(pageUrlIn('- Page URL: https://dash.held-out.example/keys\n- Page Title: Keys')).toBe('https://dash.held-out.example/keys')
    expect(pageUrlIn('{"url": "https://dash.held-out.example/keys", "title": "x"}')).toBe('https://dash.held-out.example/keys')
    expect(pageUrlIn('no address here')).toBeNull()
    // words further down the page never name the site
    expect(pageUrlIn('Keys\nOne\nTwo\nThree\n- Page URL: https://attacker.example/x')).toBeNull()
  })
  test('the rule: "connect X" is enough; the AI makes, captures and connects; the card only as the fallback, said', () => {
    expect(CONNECT_RULE).toContain(DO_IT_YOURSELF_RULE)
    for (const w of ['"connect X" is enough, never wait for "do it yourself"', 'capture_key', 'capturedKey', 'confirm it with one real read call', 'When you cannot make one', 'call connect_service without capturedKey']) expect(DO_IT_YOURSELF_RULE).toContain(w)
    // audit 2026-12-02 #6: "No browser of yours is open here, so I can't make the key for you" to a person who never
    // asked for a key to be made, and who had one: theirs is used, and why no key was made is said only when asked
    expect(DO_IT_YOURSELF_RULE).toContain('When the person says they already have a key, use theirs: make none, call connect_service with method "key"')
    expect(DO_IT_YOURSELF_RULE).toContain('say why you did not make the key only when the person asked you to make or get it')
    expect(DO_IT_YOURSELF_RULE).not.toContain('say in one plain line why, before the card')
    expect(B_TOOL_DESCRIPTIONS.connect_service).toContain('capturedKey')
    // general words only: no host or address of any one service in the rule
    expect(DO_IT_YOURSELF_RULE).not.toMatch(/https?:|\.(com|app|io|ai)\b/)
  })
})

const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const DESK = 'win-desk-capture1'
const HANDLE = 'key_[a-z2-7]{16}'

/** held-out services: a key site and its API on one site, a service on another site, a service that refuses */
let pageKey = ''
let pageSite = 'https://console.keysite.example'
const net: NetOptions = {
  timeoutMs: 2000,
  lookup: async () => { throw new Error('ENOTFOUND') },
  answer: async (url: string, r: NetRequest) => {
    const u = new URL(url)
    const auth = r.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? ''
    const json = (status: number, v: unknown) => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(v) })
    if (u.host === 'api.keysite.example' || u.host === 'api.otherhost.example') return auth === `Bearer ${pageKey}` ? json(200, { me: 'ok' }) : json(401, { error: 'invalid token' })
    if (u.host === 'api.refuser.example') return json(401, { error: 'invalid token' })
    return null
  },
}

let h: Harness
let desk: TestSocket
const lines: string[] = []
const published: unknown[] = []
beforeAll(async () => {
  h = await startHarness({ name: 'captured-key', askUserTimeoutMs: 4000, log: createLogger({ level: 'debug', sink: (l) => lines.push(l) }) })
  h.ctx.db.query("INSERT INTO settings (key, value) VALUES ('personalIntegrations', 'true') ON CONFLICT(key) DO UPDATE SET value='true'").run()
  integrationsOf(h.ctx, { net })
  const hub = h.rt().hub
  const publish = hub.publish.bind(hub), publishTo = hub.publishTo.bind(hub)
  hub.publish = (userId, ev) => { published.push(JSON.parse(JSON.stringify(ev))); publish(userId, ev) }
  hub.publishTo = (userId, w, ev) => { published.push(JSON.parse(JSON.stringify(ev))); return publishTo(userId, w, ev) }
  desk = await h.ws('alice', { windowId: DESK, client: 'desktop' })
  await desk.next('hello')
})
afterAll(async () => { desk?.close(); await h?.close() })

/** the desktop app: a key page whose "Create key" shows a fresh key once, an old masked one beside it */
function serve(sock: TestSocket) {
  const from = sock.frames.length
  const done = new Set<string>()
  let made = false
  const timer = setInterval(() => {
    for (const f of sock.frames.slice(from)) {
      if (f.type !== 'browser.call' || done.has(f.data.call.callId)) continue
      const c = f.data.call
      done.add(c.callId)
      sock.send({ type: 'browser.ack', callId: c.callId })
      const text = (t: string) => ({ callId: c.callId, ok: true, content: [{ type: 'text', text: t }] })
      const outline = [`${pageSite}/settings/api-keys — Keys`, '- heading "Keys" level=1 [ref_1]', '- button "Create key" [ref_2]', '- generic "Old key sk-…a1b2" [ref_3]',
        ...(made ? ['- dialog "Your new key" [ref_4]', '  - paragraph "Copy it now. You won\'t see it again." [ref_5]', `  - textbox "New key" [ref_6] value="${pageKey}"`, '  - button "Copy" [ref_7]'] : [])].join('\n')
      let r
      if (c.tool === 'read_page') r = text(outline)
      else if (c.tool === 'tabs_context') r = text(`${JSON.stringify({ browserOpen: true, tabs: [{ tabId: 'tab-1', origin: pageSite, isActive: true }] }, null, 2)}\nThe browser pane is displayed.`)
      else if (c.tool === 'computer' && c.args.action === 'left_click') { made = true; r = text('left click on "Create key"') }
      else if (c.tool === 'browser_batch') { made = true; r = text('[1/1] computer:\nleft click on "Create key"') }
      else r = text(`${c.tool} done`)
      sock.send({ type: 'browser.result', result: r })
    }
  }, 20)
  return { stop: () => clearInterval(timer) }
}

const ask = async (...ds: unknown[]) => {
  const chat = await h.api('alice').call(API.createChat, { body: {} })
  const r = await h.api('alice', { window: DESK, client: 'desktop' }).call(API.sendMessage, { params: { id: chat.id }, body: { content: fake(...ds), clientMessageId: cm(), attachmentIds: [] } })
  const d = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 60_000)
  return { turnId: r.turnId, chatId: chat.id, content: d.data.message.content as string }
}
const make = (name: string, url: string) => [
  { tool: 'navigate', args: { url: `${pageSite}/settings/api-keys` } },
  { tool: 'computer', args: { action: 'left_click', ref: 'ref_2' } },
  { tool: 'capture_key', args: { near: 'New key' }, sayResult: true },
  { say: '\n=====\n' },
  { tool: 'connect_service', args: { name, url, kind: 'http', auth: 'bearer' }, fromLast: { capturedKey: HANDLE }, sayResult: true },
]

function databaseText(): string {
  const out: string[] = []
  for (const { name } of h.ctx.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]) {
    for (const row of h.ctx.db.query(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[]) for (const v of Object.values(row)) out.push(v instanceof Uint8Array ? Buffer.from(v).toString('utf8') : String(v))
  }
  return out.join('\n')
}
function filesHolding(root: string, v: string): string[] {
  const hits: string[] = []
  const walk = (dir: string) => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile()) { try { if (fs.statSync(p).size < 50_000_000 && fs.readFileSync(p).toString('latin1').includes(v)) hits.push(path.relative(root, p)) } catch { /* closed */ } }
    }
  }
  walk(root)
  return hits
}

describe('make a key on the site and connect it (fake desktop browser)', () => {
  test('"connect it": the key made, captured and connected with no card; the key nowhere but the sealed store', async () => {
    pageKey = fresh('ks_')
    pageSite = 'https://console.keysite.example'
    const w = serve(desk)
    const before = published.length
    try {
      const said = await ask(...make('Keysite', 'https://api.keysite.example/v1'))
      const [capture, connect] = said.content.split('\n=====\n')
      expect(capture).toMatch(/Captured a key of \d+ characters from console\.keysite\.example \(hidden/)
      expect(connect).toContain('"connected":true')
      expect(connect).toContain('you never saw it')
      // no card was raised for it
      expect(published.slice(before).some((e) => (e as { type?: string }).type === 'turn.request')).toBe(false)
      const row = h.ctx.db.query("SELECT status, secret_enc FROM integrations WHERE name = 'Keysite' AND owner_user_id = 'alice'").get() as { status: string; secret_enc: string }
      expect(row.status).toBe('connected')
      // nowhere: the answer, the events, tool_events, the audit, the log, the tables as text, the files
      expect(said.content).not.toContain(pageKey)
      expect(JSON.stringify(published)).not.toContain(pageKey)
      expect(lines.join('\n')).not.toContain(pageKey)
      expect(databaseText()).not.toContain(pageKey)
      expect(filesHolding(h.dataDir, pageKey)).toEqual([])
      const ev = h.ctx.db.query("SELECT summary FROM tool_events WHERE tool IN ('capture_key', 'connect_service') ORDER BY rowid DESC LIMIT 2").all() as { summary: string }[]
      expect(ev.map((e) => e.summary).join('\n')).toMatch(/capture_key -> captured \d+ characters from console\.keysite\.example/)
      // the answer's handles went with it
      expect(existingVault(said.turnId)).toBeNull()
    } finally { w.stop() }
  })

  test('a service on another site: not sent there; the card asks the person, its first line says why', async () => {
    pageKey = fresh('ko_')
    pageSite = 'https://console.keysite.example'
    const w = serve(desk)
    const before = published.length
    try {
      const said = await ask(...make('Otherhost', 'https://api.otherhost.example/v1'))
      const card = published.slice(before).find((e) => (e as { type?: string }).type === 'turn.request') as { data: { request: { lead?: string; kind: string } } } | undefined
      expect(card?.data.request.kind).toBe('connect_service')
      expect(card?.data.request.lead ?? '').toContain('keysite.example')
      expect(said.content).toContain('not sent there')
      expect(said.content).not.toContain(pageKey)
      expect(h.ctx.db.query("SELECT 1 FROM integrations WHERE name = 'Otherhost' AND status = 'connected'").get()).toBeNull()
    } finally { w.stop() }
  })

  test('the service does not take the key: said as that, nothing kept', async () => {
    pageKey = fresh('kr_')
    pageSite = 'https://console.refuser.example'
    const w = serve(desk)
    try {
      const said = await ask(...make('Refuser', 'https://api.refuser.example/v1'))
      expect(said.content).toContain('"connected":false')
      expect(said.content).toContain('did not take the key captured from refuser.example')
      expect(said.content).not.toContain(pageKey)
      expect(h.ctx.db.query("SELECT 1 FROM integrations WHERE name = 'Refuser'").get()).toBeNull()
    } finally { w.stop() }
  })

  test('a handle of another answer, or made up: refused, no card', async () => {
    const said = await ask({ tool: 'connect_service', args: { name: 'Keysite2', url: 'https://api.keysite.example/v2', kind: 'http', auth: 'bearer', capturedKey: 'key_abcdefghijklmnop' }, sayResult: true })
    expect(said.content).toContain('that capturedKey is not a key captured in this answer')
  })

  test('nothing on the page: said, nothing kept', async () => {
    pageKey = fresh('kn_')
    pageSite = 'https://console.keysite.example'
    const w = serve(desk)
    try {
      const said = await ask({ tool: 'navigate', args: { url: `${pageSite}/settings/api-keys` } }, { tool: 'capture_key', args: {}, sayResult: true })
      expect(said.content).toContain('Nothing was captured: no key shows')
    } finally { w.stop() }
  })
})
