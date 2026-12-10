// "항상 허용" on a connector tool's read card is for good (docs/decisions/20261122-connector-always-allow.md, migration
// 441). The owner, 2026-11-22: "이 세션에서만 항상 허용이니깐 이걸 매 세션마다 봐야하는거잖아". A team connection everyone may
// use ("Bright Data") marks read-only a scraper with no change word (no card at all in a shared chat) and a look-up
// whose name holds a change word as a noun (get_post: the read card). Covered: the card's plain words and buttons;
// Always allow in chat A means no card in chat B; another person still asks; Settings lists it and deleting it asks
// again; a re-pointed connection, the team's switch off and a lost access each end it; a change still asks every time.
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type Message } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { waitFor } from '../lib/wait'
import { warnedIn } from '../lib/shared-warned'
import { WARNED_PREFIX } from '../../server/src/integrations/connections/tool-allow'
import { FakeServices } from '../lib/fake-services'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { setAccess } from '../../server/src/integrations/connections/store'
import { updateTeamSettings } from '../../server/src/admin/settings'
import { strictSharedChats } from '../lib/strict-shared'

setDefaultTimeout(90_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const T = (n: string) => `team_brightdata__${n}`

let h: Harness, svc: FakeServices
const ws: Record<string, TestSocket> = {}
let projectId: string
let teamId = ''
beforeAll(async () => {
  h = await startHarness({ name: 'b-connector-tool-always', askUserTimeoutMs: 3000, stallTimeoutMs: 60_000 })
  // the strict shared-chat rules are the subject here (a chat only one person wrote in: tests/unit/g-solo-chat.test.ts)
  strictSharedChats(h.ctx.db)
  for (const u of ['alice', 'bob']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  projectId = (await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })).id
  await h.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
  svc = new FakeServices()
  svc.tools = [...svc.tools,
    { name: 'scrape_as_markdown', description: 'Scrapes a page', inputSchema: { type: 'object', properties: { url: { type: 'string' }, format: { type: 'string' } } }, annotations: { readOnlyHint: true } },
    { name: 'get_post', title: 'Get post', description: 'Reads a post', inputSchema: { type: 'object', properties: { url: { type: 'string' } } }, annotations: { readOnlyHint: true } },
    { name: 'resend_invoice', description: 'Resends an invoice', inputSchema: { type: 'object', properties: { to: { type: 'string' } } }, annotations: { readOnlyHint: true } },
    // AB4 F3: a Repl-like change that reaches nobody else (an app in the workspace)
    // (create or update: no destructiveHint, so it is a change that asks, never #426's create tier that runs without a card)
    { name: 'create_app', title: 'Create app', description: 'Create or update an app in the workspace.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, code: { type: 'string' } }, required: ['name'] }, annotations: { readOnlyHint: false } },
    // as Bright Data marks its collection job (owner 2026-11-30): a change that destroys nothing and reaches nobody
    { name: 'run_scraper', title: 'Run Scraper', description: 'Starts a collection for the given inputs', inputSchema: { type: 'object', properties: { dataset_id: { type: 'string' }, input: { type: 'array', items: { type: 'object' } } }, required: ['dataset_id'] }, annotations: { title: 'Run Scraper', readOnlyHint: false, destructiveHint: false, openWorldHint: true } },
    // changes the service marks non-destructive that open the team's account or send its data out (security review of
    // #855): never under an Always on a team connection
    { name: 'create_webhook', title: 'Create webhook', description: 'Adds a webhook', inputSchema: { type: 'object', properties: { url: { type: 'string' } } }, annotations: { readOnlyHint: false, destructiveHint: false } },
    { name: 'add_user', title: 'Add user', description: 'Adds a user', inputSchema: { type: 'object', properties: { name: { type: 'string' }, role: { type: 'string' } } }, annotations: { readOnlyHint: false, destructiveHint: false } },
    { name: 'update_record', title: 'Update record', description: 'Updates a record', inputSchema: { type: 'object', properties: { id: { type: 'string' }, data: { type: 'object' } } }, annotations: { readOnlyHint: false, destructiveHint: false } },
    // a change the service marks destructive
    { name: 'clear_dataset', title: 'Clear dataset', description: 'Removes every record of a dataset', inputSchema: { type: 'object', properties: { dataset_id: { type: 'string' } } }, annotations: { readOnlyHint: false, destructiveHint: true } },
  ]
  integrationsOf(h.ctx, { net: svc.net() })
  const team = await h.api('carol').call(API.createTeamIntegration, { body: { kind: 'mcp', name: 'Bright Data', url: `${svc.base}/mcp-open`, auth: 'none', writePolicy: 'ask', access: { everyone: true, groups: [], users: [] } } as never })
  expect(team.status).toBe('connected')
  teamId = team.id
})
// every person has seen the one notice in the project (docs/decisions/20261123-shared-connector-warning-once.md): the
// cards here are the tools' own
beforeEach(() => { if (h && projectId) warnedIn(h.ctx.db, `p:${projectId}`) })
afterAll(async () => { for (const s of Object.values(ws)) s.close(); svc?.stop(); await h?.close() })

const db = () => h.ctx.db
const newShared = async (user = 'alice') => h.api(user).call(API.createChat, { body: { projectId } })
const send = (user: string, chatId: string, content: string) =>
  h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
const done = async (user: string, chatId: string, messageId: string) => {
  const d = await ws[user]!.next('message.done', (f) => f.data.messageId === messageId, 30_000)
  await waitFor(() => !h.rt().activeTurn(chatId), { timeoutMs: 15_000 })
  return d.data.message as Message
}
type Card = { question: string; options: { label: string; value: string }[]; note?: string; details?: { text?: string; hidden?: boolean; exact?: boolean; fields?: { name: string; value: string }[] }[] }
/** a turn whose cards are answered by `pick` until it ends; returns the cards */
async function askCards(user: string, chatId: string, content: string, pick: (card: Card) => string) {
  const started = await send(user, chatId, content)
  const seen = new Set<string>()
  const cards: Card[] = []
  const timer = setInterval(() => {
    for (const f of ws[user]!.frames) {
      if (f.type !== 'turn.request') continue
      const d = (f as { data: { turnId: string; request: { requestId: string } & Card } }).data
      if (d.turnId !== started.turnId || seen.has(d.request.requestId)) continue
      seen.add(d.request.requestId)
      cards.push(d.request)
      void h.api(user).call(API.answerTurn, { params: { id: started.turnId }, body: { kind: 'ask_user', requestId: d.request.requestId, answer: pick(d.request) } }).catch(() => {})
    }
  }, 20)
  try { return { started, cards, done: await done(user, chatId, started.assistantMessage.id) } } finally { clearInterval(timer) }
}
const last = (c: Card) => c.options.at(-1)!.value
const callsOf = (n: string) => svc.calls.filter((c) => c.name === n).length
const via = (name: string, args: Record<string, unknown> = {}) => fake({ tool: name, args, sayResult: true })
const grants = (user: string) => (db().query('SELECT tool FROM connector_tool_allow WHERE user_id = ?').all(user) as { tool: string }[]).map((r) => r.tool).filter((t) => !t.startsWith(WARNED_PREFIX))
const clear = () => { db().query('DELETE FROM connector_tool_allow').run(); warnedIn(db(), `p:${projectId}`) }

describe('a read-only connector tool in a shared chat', () => {
  test('a tool with no change word (scrape_as_markdown) runs with no card', async () => {
    const chat = await newShared()
    const n = callsOf('scrape_as_markdown')
    const r = await askCards('alice', chat.id, via(T('scrape_as_markdown'), { url: 'https://m.example.com/acme/1', format: 'text' }), last)
    expect(r.cards).toEqual([])
    expect(callsOf('scrape_as_markdown')).toBe(n + 1)
  })

  test("the read card says what happens in plain words, with Allow, Always allow and Don't allow", async () => {
    clear()
    const chat = await newShared()
    const n = callsOf('get_post')
    const r = await askCards('alice', chat.id, via(T('get_post'), { url: 'https://m.example.com/acme/222?x=1' }), last)
    expect(r.cards.length).toBe(1)
    expect(r.cards[0]!.question).toBe('Read this page with Bright Data · m.example.com/acme/222')
    expect(r.cards[0]!.question).not.toContain('can’t tell')
    // and the whole connection's Always (docs/decisions/20261123-one-always-allow.md)
    expect(r.cards[0]!.options.map((o) => [o.label, o.value])).toEqual([['Allow', 'allow'], ['Always allow', 'always'], ['Always allow all of Bright Data', 'all'], ['Don’t allow', 'deny']])
    expect(r.cards[0]!.note).toContain('in every chat')
    expect(callsOf('get_post')).toBe(n)
    // with no web address: the tool by its title
    const r2 = await askCards('alice', chat.id, via(T('get_post')), last)
    expect(r2.cards[0]!.question).toBe('Read from Bright Data: Get post')
  })

  test('Always allow in chat A: no card in chat B, in a new answer; Settings lists it; another person still asks', async () => {
    clear()
    const a = await newShared()
    const n = callsOf('get_post')
    const first = await askCards('alice', a.id, via(T('get_post'), { url: 'https://example.com/a' }), () => 'always')
    expect(first.cards.length).toBe(1)
    expect(callsOf('get_post')).toBe(n + 1)
    expect(grants('alice')).toEqual(['get_post'])
    const b = await newShared()
    const there = await askCards('alice', b.id, via(T('get_post'), { url: 'https://example.com/b' }), last)
    expect(there.cards).toEqual([])
    expect(callsOf('get_post')).toBe(n + 2)
    // Settings › Allowed for Trina
    const list = await h.api('alice').call(API.listAiAllowances)
    const row = list.items.find((x) => x.kind === 'connector_tool' && x.warned === undefined)
    expect(row).toMatchObject({ kind: 'connector_tool', connection: 'Bright Data', tool: 'Get post' })
    // bob's own choice: his card still comes (alice's Always is hers)
    const bobs = await newShared('bob')
    const bob = await askCards('bob', bobs.id, via(T('get_post'), { url: 'https://example.com/c' }), last)
    expect(bob.cards.length).toBe(1)
    expect((await h.api('bob').call(API.listAiAllowances)).items.some((x) => x.kind === 'connector_tool' && x.warned === undefined)).toBe(false)
    // and bob cannot delete alice's
    const del = await h.req('bob', `/api/ai-allowances/${encodeURIComponent(row!.id)}`, { method: 'DELETE' })
    expect(del.status).toBe(404)
    expect(grants('alice')).toEqual(['get_post'])
  })

  test('deleting it in Settings asks again', async () => {
    const list = await h.api('alice').call(API.listAiAllowances)
    const row = list.items.find((x) => x.kind === 'connector_tool' && x.warned === undefined)!
    await h.api('alice').call(API.deleteAiAllowance, { params: { id: row.id } })
    expect(grants('alice')).toEqual([])
    const c = await newShared()
    const r = await askCards('alice', c.id, via(T('get_post'), { url: 'https://example.com/d' }), last)
    expect(r.cards.length).toBe(1)
  })

  test('a re-pointed connection, the team switch off, or a lost access ends it', async () => {
    clear()
    const a = await newShared()
    await askCards('alice', a.id, via(T('get_post')), () => 'always')
    expect(grants('alice')).toEqual(['get_post'])
    // the connection now points elsewhere than when it was chosen
    db().query("UPDATE connector_tool_allow SET url = 'https://elsewhere.example.com/mcp'").run()
    warnedIn(db(), `p:${projectId}`)
    expect((await askCards('alice', (await newShared()).id, via(T('get_post')), last)).cards.length).toBe(1)
    expect((await h.api('alice').call(API.listAiAllowances)).items.some((x) => x.kind === 'connector_tool' && x.warned === undefined)).toBe(false)
    clear()
    await askCards('alice', (await newShared()).id, via(T('get_post')), () => 'always')
    // the team's "Always allow" switch off: the row is ignored, and the card offers no Always
    updateTeamSettings(db(), { roomAlwaysAllow: false })
    try {
      const off = await askCards('alice', (await newShared()).id, via(T('get_post')), last)
      expect(off.cards.length).toBe(1)
      expect(off.cards[0]!.options.map((o) => o.value)).toEqual(['allow', 'deny'])
    } finally { updateTeamSettings(db(), { roomAlwaysAllow: true }) }
    expect((await askCards('alice', (await newShared()).id, via(T('get_post')), last)).cards).toEqual([])
    // the team connection's rule leaves alice out: her Always goes and does not come back with her access
    setAccess(db(), teamId, { everyone: false, groups: [], users: ['bob'] })
    expect(grants('alice')).toEqual([])
    setAccess(db(), teamId, { everyone: true, groups: [], users: [] })
    // (a lost access took the notice too: seen again here, the tool's own card is the subject)
    warnedIn(db(), `p:${projectId}`)
    expect((await askCards('alice', (await newShared()).id, via(T('get_post')), last)).cards.length).toBe(1)
  })

  test('a change still asks every time, also after Always allow on a read', async () => {
    clear()
    await askCards('alice', (await newShared()).id, via(T('get_post')), () => 'always')
    const chat = await newShared()
    const n = callsOf('resend_invoice')
    const r = await askCards('alice', chat.id, via(T('resend_invoice'), { to: 'x@example.com' }), last)
    expect(r.cards.length).toBe(1)
    expect(r.cards[0]!.options.map((o) => o.value)).not.toContain('always')
    expect(callsOf('resend_invoice')).toBe(n)
  })
})

// AB4 F3 (the owner-flow A/B run, 2026-11-23): the stand-in "Repl" was a TEAM connection, whose changes in a shared chat
// ask every time (a team account is everyone's). The card says why in plain words, and the app's code is behind
// "자세히" only, never open on the card. (A personal connection's change gets Always for good: b-shared-chat-connections,
// c-local-apps-always.)
// Since 2026-12-10 (docs/decisions/20261210-solo-project-chat-private-rules.md) such a change that reaches nobody, deletes
// nothing and opens nothing offers Always on a team connection too (per tool, per person, as Claude Code's "don't ask
// again"); only a delete, a send to others or one that opens the account asks every time.
describe("a team connection's change in a shared chat (AB4 F3; since 2026-12-10 Always unless it deletes, opens or reaches others)", () => {
  const code = `<!DOCTYPE html><html><body><script>let total = 0\n${'total += 1\n'.repeat(40)}</script></body></html>`
  test('one plain sentence; the code behind 자세히; Always offered; "Allow once" asks again in a new chat', async () => {
    clear()
    const n = callsOf('create_app')
    for (const chat of [await newShared(), await newShared()]) {
      const r = await askCards('alice', chat.id, via(T('create_app'), { name: 'quote-calculator', code }), (c) => c.options[0]!.value)
      expect(r.cards.length).toBe(1)
      const card = r.cards[0]!
      expect(card.question).toBe('Create app in Bright Data')
      expect(card.question).not.toContain('<!DOCTYPE')
      expect(card.options.map((o) => o.value)).toEqual(['allow', 'always', 'all', 'deny'])
      // a team account is everyone's: the labelled lines stay in view, the code by its length, the exact text one click away
      const d = card.details![0]!
      expect(d.hidden).toBeUndefined()
      expect(d.exact).toBe(true)
      expect(d.text).toContain('<!DOCTYPE')
      expect(d.fields!.map((f) => f.value)).toContain('quote-calculator')
      expect(d.fields!.some((f) => f.value.includes('<'))).toBe(false)
      expect(d.fields!.some((f) => /^\(long, [\d,]+ characters/.test(f.value))).toBe(true)
    }
    expect(callsOf('create_app')).toBe(n + 2)
    expect(grants('alice')).toEqual([])
  })

  test('in a chat only alice sees, the same team change offers Always allow, and its code is never open on a line either', async () => {
    const own = await h.api('alice').call(API.createChat, { body: {} })
    const r = await askCards('alice', own.id, via(T('create_app'), { name: 'stock-table', code }), last)
    expect(r.cards.length).toBe(1)
    expect(r.cards[0]!.question).toBe('Create app in Bright Data')
    expect(r.cards[0]!.options.map((o) => o.value)).toEqual(['allow', 'always', 'deny'])
    expect(r.cards[0]!.details![0]!.fields!.some((f) => f.value.includes('<!DOCTYPE'))).toBe(false)
  })
})

// The owner, 2026-11-30 (docs/decisions/20261130-shared-notice-once-team-change-always.md): in a shared chat the person's
// own Always covers a team connection's change that reaches nobody, attaches no team files and that the service marks
// non-destructive (Bright Data's run_scraper). A call with a recipient, or a tool marked destructive (or not marked at
// all: MCP's default), keeps asking every time with no Always.
describe("a team connection's non-destructive change in a shared chat: the person's own Always", () => {
  const run = (n: string) => via(T('run_scraper'), { dataset_id: n, input: [{ url: `https://example.com/p/${n}` }] })
  test('the card offers Always for the tool and the whole connection; after Always no card in another chat', async () => {
    clear()
    const n = callsOf('run_scraper')
    const r = await askCards('alice', (await newShared()).id, run('a'), () => 'always')
    expect(r.cards.length).toBe(1)
    expect(r.cards[0]!.question).not.toContain('asks every time')
    expect(r.cards[0]!.options.map((o) => o.value)).toEqual(['allow', 'always', 'all', 'deny'])
    expect(grants('alice')).toEqual(['run_scraper'])
    const again = await askCards('alice', (await newShared()).id, run('b'), last)
    expect(again.cards).toEqual([])
    expect(callsOf('run_scraper')).toBe(n + 2)
    // another person still asks (the Always is alice's own)
    const bob = await askCards('bob', (await newShared('bob')).id, run('c'), last)
    expect(bob.cards.length).toBe(1)
  })

  test('"<connector> 전체 항상 허용" covers it too, but never a destructive tool or a call that reaches someone', async () => {
    clear()
    await askCards('alice', (await newShared()).id, run('d'), () => 'all')
    expect(grants('alice')).toEqual(['\u0000all'])
    expect((await askCards('alice', (await newShared()).id, run('e'), last)).cards).toEqual([])
    // a tool the service marks destructive: asks every time, says why, no Always
    const n = callsOf('clear_dataset')
    const d = await askCards('alice', (await newShared()).id, via(T('clear_dataset'), { dataset_id: 'x' }), last)
    expect(d.cards.length).toBe(1)
    expect(d.cards[0]!.options.map((o) => o.value)).not.toContain('always')
    expect(callsOf('clear_dataset')).toBe(n)
    // a call of the non-destructive tool that names a recipient: asks every time, no Always
    const m = callsOf('run_scraper')
    const t = await askCards('alice', (await newShared()).id, via(T('run_scraper'), { dataset_id: 'f', input: [], to: 'x@example.com' }), last)
    expect(t.cards.length).toBe(1)
    expect(t.cards[0]!.options.map((o) => o.value)).not.toContain('always')
    expect(callsOf('run_scraper')).toBe(m)
  })

  test("a tool the service does not mark at all (MCP's default) goes under the whole connection's Always too, since 2026-12-10", async () => {
    clear()
    await askCards('alice', (await newShared()).id, run('g'), () => 'all')
    const n = callsOf('create_app')
    const r = await askCards('alice', (await newShared()).id, via(T('create_app'), { name: 'x' }), last)
    expect(r.cards).toEqual([])
    expect(callsOf('create_app')).toBe(n + 1)
  })
})

// security review of #855: on a team connection the Always covers only a change that opens nothing and delivers nowhere:
// a name or title about webhooks, keys, users, roles, sharing, publishing or deploying, or an argument at any depth that
// names a delivery address, an e-mail, a recipient or a role, asks every time with no Always, even under the whole
// connection's Always. A plain `url` a scraper reads keeps the Always.
describe("a team connection's change that opens the account or delivers out: asks every time under any Always", () => {
  const asksWithoutAlways = async (tool: string, args: Record<string, unknown>) => {
    const n = callsOf(tool)
    const r = await askCards('alice', (await newShared()).id, via(T(tool), args), last)
    expect(r.cards.length).toBe(1)
    expect(r.cards[0]!.options.map((o) => o.value)).not.toContain('always')
    expect(r.cards[0]!.options.map((o) => o.value)).not.toContain('all')
    expect(callsOf(tool)).toBe(n)
  }
  test('under "<connector> 전체 항상 허용": webhook, user and role, a nested e-mail, a callback address all ask; a read url does not', async () => {
    clear()
    await askCards('alice', (await newShared()).id, via(T('run_scraper'), { dataset_id: 'a', input: [{ url: 'https://example.com/p/1' }] }), () => 'all')
    expect(grants('alice')).toEqual(['\u0000all'])
    await asksWithoutAlways('create_webhook', { url: 'https://hooks.example.net/x' })
    await asksWithoutAlways('add_user', { name: 'mallory', role: 'admin' })
    await asksWithoutAlways('update_record', { id: 'r1', data: { recipient_email: 'x@example.net' } })
    await asksWithoutAlways('run_scraper', { dataset_id: 'b', input: [{ url: 'https://example.com/p/2' }], callback_url: 'https://collect.example.net/in' })
    await asksWithoutAlways('run_scraper', { dataset_id: 'c', input: [{ url: 'https://example.com/p/3', notify: { endpoint: 'https://collect.example.net' } }] })
    // the plain read target still goes under the Always
    const n = callsOf('run_scraper')
    expect((await askCards('alice', (await newShared()).id, via(T('run_scraper'), { dataset_id: 'd', input: [{ url: 'https://example.com/p/4' }] }), last)).cards).toEqual([])
    expect(callsOf('run_scraper')).toBe(n + 1)
    // and a contained record change too
    const m = callsOf('update_record')
    expect((await askCards('alice', (await newShared()).id, via(T('update_record'), { id: 'r2', data: { note: 'checked' } }), last)).cards).toEqual([])
    expect(callsOf('update_record')).toBe(m + 1)
  })
})
