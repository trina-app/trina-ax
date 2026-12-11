// A shared or project chat only one person wrote in, with no guest, follows the private-chat rules (server/src/chat/
// solo-chat.ts; docs/decisions/20261210-solo-project-chat-private-rules.md). Covered: the one helper (another person's
// message or a guest ends it, for good, and a list read marks nothing), Chat.shared.solo, and each ask it changes, solo
// against another person's message: the read card (and its yes holding for the place in the chat), the one-time
// connection notice, the browser notice once per person, a change at the person's own connection under its own rule,
// auto mode deciding a change that reaches nobody else (still asking for a send and a delete), and terminal Auto.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, AUTO_KINDS, type Chat } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { waitFor } from '../lib/wait'
import { FakeServices, MCP_KEY } from '../lib/fake-services'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { autoConnectorChange, strictShared } from '../../server/src/integrations/connections/tools'
import { readishTool } from '../../server/src/integrations/connections/read-mark'
import { markNotSolo, soloChat } from '../../server/src/chat/solo-chat'
import { browserWarnSeen, keepBrowserWarnSeen, listBrowserWarned } from '../../server/src/chat/browser-notice'
import { updateTeamSettings } from '../../server/src/admin/settings'
import { strictShared as desktopStrict } from '../../desktop/src/main/terminal'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const BRIEF = 'groups/marketing/campaign-brief.md'
const CANARY = 'Autumn Upgrade'
const SEND = 'my_alicemail__send_note'
const RENAME = 'my_alicemail__rename_task'
const REMOVE = 'my_alicemail__delete_task'

let h: Harness
let svc: FakeServices
const ws: Record<string, TestSocket> = {}
let projectId: string
beforeAll(async () => {
  h = await startHarness({ name: 'g-solo-chat', askUserTimeoutMs: 2500, stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'bob']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  projectId = (await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })).id
  await h.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
  svc = new FakeServices()
  svc.tools = [...svc.tools,
    { name: 'send_note', title: 'Send a note', description: 'Sends a note to someone', inputSchema: { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' } }, required: ['to', 'text'] } },
    { name: 'rename_task', title: 'Rename a task', description: 'Renames one of your tasks', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, title: { type: 'string' } }, required: ['task_id', 'title'] } },
    { name: 'delete_task', title: 'Delete a task', description: 'Deletes one of your tasks', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
    // as Bright Data's "Run Scraper" (the owner's 2026-12-10 screenshot): a team connection's scraper, once with no
    // annotations, once marked read-only
    { name: 'run_scraper', title: 'Run Scraper', description: 'Collects public pages', inputSchema: { type: 'object', properties: { urls: { type: 'array', items: { type: 'string' } } }, required: ['urls'] } },
    { name: 'run_scraper_ro', title: 'Run Scraper', description: 'Collects public pages', inputSchema: { type: 'object', properties: { urls: { type: 'array', items: { type: 'string' } } }, required: ['urls'] }, annotations: { readOnlyHint: true } }]
  integrationsOf(h.ctx, { net: svc.net() })
  const mine = await h.api('alice').call(API.createIntegration, { body: { kind: 'mcp', name: 'Alice Mail', url: `${svc.base}/mcp-key`, auth: 'bearer', secret: MCP_KEY, writePolicy: 'ask' } as never })
  expect(mine.status).toBe('connected')
  const team = await h.api('carol').call(API.createTeamIntegration, { body: { kind: 'mcp', name: 'Bright Data', url: `${svc.base}/mcp-open`, auth: 'none', writePolicy: 'ask', access: { everyone: true, groups: [], users: [] } } as never })
  expect(team.status).toBe('connected')
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); svc?.stop(); await h?.close() })

const db = () => h.ctx.db
const newShared = async (user = 'alice') => h.api(user).call(API.createChat, { body: { projectId } })
/** bob says something in the chat (a people message: no AI turn) */
const bobWrites = (chatId: string) => db().query("INSERT INTO chat_people_messages (id, chat_id, author_id, content, created_at) VALUES (?, ?, 'bob', 'me too', ?)").run(crypto.randomUUID(), chatId, new Date().toISOString())
const marked = (chatId: string) => (db().query('SELECT not_solo_at FROM chats WHERE id = ?').get(chatId) as { not_solo_at: string | null }).not_solo_at
const send = (user: string, chatId: string, content: string) =>
  h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
const done = async (user: string, chatId: string, messageId: string) => {
  const d = await ws[user]!.next('message.done', (f) => f.data.messageId === messageId, 30_000)
  await waitFor(() => !h.rt().activeTurn(chatId), { timeoutMs: 15_000 })
  return d.data.message as { content: string }
}
/** a turn whose cards are answered in order by `pick`; returns them */
async function askCards(user: string, chatId: string, content: string, pick: (card: { question: string; options: { label: string; value: string }[] }) => string) {
  const started = await send(user, chatId, content)
  const seen = new Set<string>()
  const cards: { question: string; options: { label: string; value: string }[] }[] = []
  const timer = setInterval(() => {
    for (const f of ws[user]!.frames) {
      if (f.type !== 'turn.request') continue
      const d = (f as { data: { turnId: string; request: { requestId: string; question: string; options: { label: string; value: string }[] } } }).data
      if (d.turnId !== started.turnId || seen.has(d.request.requestId)) continue
      seen.add(d.request.requestId)
      cards.push(d.request)
      void h.api(user).call(API.answerTurn, { params: { id: started.turnId }, body: { kind: 'ask_user', requestId: d.request.requestId, answer: pick(d.request) } }).catch(() => {})
    }
  }, 20)
  try { return { started, cards, done: await done(user, chatId, started.assistantMessage.id) } } finally { clearInterval(timer) }
}
const no = (c: { options: { value: string }[] }) => c.options.at(-1)!.value
const calls = (name: string) => svc.calls.filter((c) => c.name === name).length

describe('the one helper', () => {
  test('only the person wrote and no guest: solo for them; not for anyone else, and nothing is marked', async () => {
    const chat = await newShared()
    // nobody wrote yet: solo for whoever writes first
    expect(soloChat(db(), chat.id, 'bob', () => false)).toBe(true)
    await askCards('alice', chat.id, 'hello', no)
    expect(soloChat(db(), chat.id, 'alice', () => false)).toBe(true)
    // bob would be its second writer: not solo for him, but alice's chat stays hers
    expect(soloChat(db(), chat.id, 'bob', () => false)).toBe(false)
    expect(marked(chat.id)).toBeNull()
    expect(soloChat(db(), chat.id, 'alice', () => false)).toBe(true)
  })
  test("another person's message ends it for good, also after the message is deleted", async () => {
    const chat = await newShared()
    await askCards('alice', chat.id, 'hello', no)
    bobWrites(chat.id)
    expect(soloChat(db(), chat.id, 'alice', () => false)).toBe(false)
    expect(marked(chat.id)).toBeTruthy()
    db().query('DELETE FROM chat_people_messages WHERE chat_id = ?').run(chat.id)
    expect(soloChat(db(), chat.id, 'alice', () => false)).toBe(false)
  })
  test('a guest ends it for good; a guest check that fails is not solo but marks nothing', async () => {
    const chat = await newShared()
    expect(soloChat(db(), chat.id, 'alice', () => { throw new Error('down') })).toBe(false)
    expect(marked(chat.id)).toBeNull()
    expect(soloChat(db(), chat.id, 'alice', () => true)).toBe(false)
    expect(marked(chat.id)).toBeTruthy()
    expect(soloChat(db(), chat.id, 'alice', () => false)).toBe(false)
  })
  test("another person's message marks the chat when it is stored, before any turn of the person", async () => {
    const chat = await newShared()
    await askCards('alice', chat.id, 'hello', no)
    expect(marked(chat.id)).toBeNull()
    // bob's question through the API (its own answer runs; the mark is set when his message is stored)
    const s = await h.api('bob').call(API.sendMessage, { params: { id: chat.id }, body: { content: 'me too', clientMessageId: cm(), attachmentIds: [] } })
    expect(marked(chat.id)).toBeTruthy()
    await ws.bob!.next('message.done', (f) => f.data.messageId === s.assistantMessage.id, 30_000)
    await waitFor(() => !h.rt().activeTurn(chat.id), { timeoutMs: 15_000 })
  })
  test('a list read never marks (mark: false); a chat that is not there is not solo', async () => {
    const chat = await newShared()
    expect(soloChat(db(), chat.id, 'alice', () => true, { mark: false })).toBe(false)
    expect(marked(chat.id)).toBeNull()
    expect(soloChat(db(), 'no-such-chat', 'alice', () => false)).toBe(false)
  })
  test('Chat.shared.solo: for the person who alone wrote, never for another viewer, gone once bob writes', async () => {
    const chat = await newShared()
    await askCards('alice', chat.id, 'hello', no)
    const get = async (u: string) => (await h.api(u).call(API.getChat, { params: { id: chat.id } })) as Chat
    expect((await get('alice')).shared?.solo).toBe(true)
    expect((await get('bob')).shared?.solo).toBeUndefined()
    expect(marked(chat.id)).toBeNull()
    bobWrites(chat.id)
    expect((await get('alice')).shared?.solo).toBeUndefined()
  })
  test('the desktop and the connections read the same flag', () => {
    expect(desktopStrict({ shared: { chat: 'Plan' } })).toBe(true)
    expect(desktopStrict({ shared: { chat: 'Plan', solo: true } })).toBe(false)
    expect(desktopStrict({})).toBe(false)
    const shared = (solo: () => boolean) => ({ shared: { locale: 'en' as const, audience: () => [], guestHere: () => false, solo, confirm: async () => null, attach: async () => null } })
    expect(strictShared(shared(() => true))).toBe(false)
    expect(strictShared(shared(() => false))).toBe(true)
    expect(strictShared(shared(() => { throw new Error('x') }))).toBe(true)
    expect(strictShared({})).toBe(false)
  })
})

describe('the read card', () => {
  test('solo: a team place some members who see the chat cannot open keeps its card (they see the chat)', async () => {
    const chat = await newShared()
    const r = await askCards('alice', chat.id, fake({ tool: 'read', args: { file_path: BRIEF }, sayResult: true }), no)
    expect(r.cards.length).toBe(1)
    expect(r.cards[0]!.question).toContain("can't open it")
    expect(r.done.content).not.toContain(CANARY)
  })
  test("solo: the person's own folder in a chat shared with people goes with no card; once bob wrote, it asks", async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    let put = await h.api('alice').call(API.putChatAudience, { params: { id: chat.id }, body: { subjects: [{ subjectType: 'user', subjectId: 'bob' }] } })
    if (put.status === 'confirm') put = await h.api('alice').call(API.putChatAudience, { params: { id: chat.id }, body: { subjects: [{ subjectType: 'user', subjectId: 'bob' }], confirmKey: put.confirmKey } })
    expect(put.status).toBe('saved')
    const own = 'users/alice/drafts/newsletter-oct.md'
    const r = await askCards('alice', chat.id, fake({ tool: 'read', args: { file_path: own }, sayResult: true }), no)
    expect(r.cards).toEqual([])
    expect(r.done.content).toContain('October newsletter draft')
    bobWrites(chat.id)
    const r2 = await askCards('alice', chat.id, fake({ tool: 'read', args: { file_path: own }, sayResult: true }), no)
    expect(r2.cards.length).toBe(1)
    expect(r2.done.content).not.toContain('October newsletter draft')
  })
  test("after another person's message: the card; its yes holds for that place in the chat's later answers", async () => {
    const chat = await newShared()
    await askCards('alice', chat.id, 'hello', no)
    bobWrites(chat.id)
    const first = await askCards('alice', chat.id, fake({ tool: 'read', args: { file_path: BRIEF }, sayResult: true }), () => 'share')
    expect(first.cards.map((c) => c.question).join('\n')).toContain("can't open it")
    expect(first.done.content).toContain(CANARY)
    const again = await askCards('alice', chat.id, fake({ tool: 'read', args: { file_path: BRIEF }, sayResult: true }), no)
    expect(again.cards).toEqual([])
    expect(again.done.content).toContain(CANARY)
    // a no is never kept: another chat asks again
    const other = await newShared()
    await askCards('alice', other.id, 'hello', no)
    markNotSolo(db(), other.id)
    const there = await askCards('alice', other.id, fake({ tool: 'read', args: { file_path: BRIEF }, sayResult: true }), no)
    expect(there.cards.length).toBe(1)
  })
})

describe('the one-time notices', () => {
  test('solo: no notice before the person\'s own connection; another person\'s message brings it', async () => {
    db().query('DELETE FROM connector_tool_allow').run()
    const chat = await newShared()
    const r = await askCards('alice', chat.id, fake({ tool: 'my_alicemail__search_tasks', args: { q: 'x' }, sayResult: true }), no)
    expect(r.cards).toEqual([])
    bobWrites(chat.id)
    const r2 = await askCards('alice', chat.id, fake({ tool: 'my_alicemail__search_tasks', args: { q: 'y' }, sayResult: true }), no)
    expect(r2.cards.map((c) => c.question).join('\n')).toContain('Other people in this chat can also see what the AI gets from Alice Mail.')
  })
  test('the browser notice is once per person: kept in one place, it counts in every other, and Settings lists it once', () => {
    db().query("DELETE FROM card_always_allow WHERE user_id = 'alice'").run()
    expect(browserWarnSeen(db(), 'alice', `p:${projectId}`)).toBe(false)
    keepBrowserWarnSeen(db(), 'alice', `p:${projectId}`, null)
    expect(browserWarnSeen(db(), 'alice', 'c:some-other-chat')).toBe(true)
    expect(browserWarnSeen(db(), 'bob', 'c:some-other-chat')).toBe(false)
    // a row kept per place by an older build counts the same
    db().query("DELETE FROM card_always_allow WHERE user_id = 'alice'").run()
    db().query("INSERT INTO card_always_allow (user_id, kind, created_at) VALUES ('alice', 'seen:browser:c:old', ?)").run(new Date().toISOString())
    expect(browserWarnSeen(db(), 'alice', `p:${projectId}`)).toBe(true)
    expect(listBrowserWarned(db(), 'alice', 'en').map((r) => r.id)).toEqual(['oseen:browser:*'])
  })
})

describe('changes at a connected service', () => {
  test("solo: the connection's own rule sends without a card; another person's message brings the card back", async () => {
    db().query("UPDATE integrations SET write_policy = 'allow' WHERE name = 'Alice Mail'").run()
    try {
      const chat = await newShared()
      const n = calls('send_note')
      const r = await askCards('alice', chat.id, fake({ tool: SEND, args: { to: 'bob@example.com', text: 'hi' }, sayResult: true }), no)
      expect(r.cards).toEqual([])
      expect(calls('send_note')).toBe(n + 1)
      bobWrites(chat.id)
      const r2 = await askCards('alice', chat.id, fake({ tool: SEND, args: { to: 'bob@example.com', text: 'again' }, sayResult: true }), no)
      expect(r2.cards.length).toBe(1)
      expect(calls('send_note')).toBe(n + 1)
    } finally { db().query("UPDATE integrations SET write_policy = 'ask' WHERE name = 'Alice Mail'").run() }
  })
  test('auto mode decides a change that reaches nobody else; a send and a delete still ask; not after another person wrote', async () => {
    updateTeamSettings(db(), { autoMode: 'allowed' })
    db().query("UPDATE users SET auto_mode = 1 WHERE id = 'alice'").run()
    try {
      db().query("DELETE FROM audit_log WHERE action = 'ai.auto_allow'").run()
      const chat = await newShared()
      const n = calls('rename_task')
      const r = await askCards('alice', chat.id, fake({ tool: RENAME, args: { task_id: 't1', title: 'New name' }, sayResult: true }), no)
      expect(r.cards).toEqual([])
      expect(calls('rename_task')).toBe(n + 1)
      const rows = (db().query("SELECT detail FROM audit_log WHERE action = 'ai.auto_allow'").all() as { detail: string }[]).map((x) => JSON.parse(x.detail).kind)
      expect(rows).toEqual(['connector_change'])
      const del = await askCards('alice', chat.id, fake({ tool: REMOVE, args: { task_id: 't1' }, sayResult: true }), no)
      expect(del.cards.length).toBe(1)
      const sent = await askCards('alice', chat.id, fake({ tool: SEND, args: { to: 'bob@example.com', text: 'x' }, sayResult: true }), no)
      expect(sent.cards.length).toBe(1)
      bobWrites(chat.id)
      const after = await askCards('alice', chat.id, fake({ tool: RENAME, args: { task_id: 't2', title: 'Other' }, sayResult: true }), no)
      expect(after.cards.length).toBe(1)
      expect(calls('rename_task')).toBe(n + 1)
    } finally {
      db().query("UPDATE users SET auto_mode = NULL WHERE id = 'alice'").run()
      updateTeamSettings(db(), { autoMode: 'off' })
    }
  })
  test('the auto kind: auto-if, and only for a change that reaches nobody and deletes nothing', () => {
    expect(AUTO_KINDS.connector_change).toBe('auto-if')
    const own = { ownAct: true, tool: 'rename_task', action: 'change' as const }
    expect(autoConnectorChange({ scope: 'personal' }, own)).toBe(true)
    expect(autoConnectorChange({ scope: 'team' }, own)).toBe(false)
    expect(autoConnectorChange({ scope: 'team' }, { ...own, nonDestructive: true })).toBe(true)
    expect(autoConnectorChange({ scope: 'personal' }, { ...own, action: 'delete' })).toBe(false)
    expect(autoConnectorChange({ scope: 'personal' }, { ...own, action: 'send' })).toBe(false)
    expect(autoConnectorChange({ scope: 'personal' }, { ...own, ownAct: false })).toBe(false)
    expect(autoConnectorChange({ scope: 'personal' }, { ...own, request: true })).toBe(false)
    expect(autoConnectorChange({ scope: 'personal' }, { ...own, attach: ['shared/a.md'] })).toBe(false)
    expect(autoConnectorChange({ scope: 'personal' }, { ...own, runs: true })).toBe(false)
  })
})

describe('a scraper on a team connection (the owner, 2026-12-10: "나한테 계속 물어보는데? 이게 맞는거야?")', () => {
  const POSTS = Array.from({ length: 20 }, (_, i) => `https://www.linkedin.com/posts/someone_${i}`)
  for (const tool of ['team_brightdata__run_scraper', 'team_brightdata__run_scraper_ro']) {
    test(`${tool}: solo, no card; after another person's message, at most one card and it offers Always`, async () => {
      db().query('DELETE FROM connector_tool_allow').run()
      const name = tool.split('__')[1]!
      const chat = await newShared()
      const n = calls(name)
      const r = await askCards('alice', chat.id, fake({ tool, args: { urls: POSTS }, sayResult: true }), no)
      expect(r.cards).toEqual([])
      expect(calls(name)).toBe(n + 1)
      bobWrites(chat.id)
      const r2 = await askCards('alice', chat.id, fake({ tool, args: { urls: POSTS.slice(0, 3) }, sayResult: true }), (c) => (c.options.some((o) => o.value === 'always') ? 'always' : c.options[0]!.value))
      // (the one notice for the team connection, then at most the tool's read card)
      const tools = r2.cards.filter((c) => !c.question.startsWith('Other people in this chat'))
      expect(tools.length).toBeLessThanOrEqual(1)
      for (const c of tools) {
        expect(c.options.map((o) => o.value)).toContain('always')
        expect(c.question).not.toMatch(/remove something|open the account|send data out/)
      }
      expect(calls(name)).toBe(n + 2)
      // after Always: no card for it again here
      const r3 = await askCards('alice', chat.id, fake({ tool, args: { urls: POSTS.slice(3, 5) }, sayResult: true }), no)
      expect(r3.cards).toEqual([])
    })
  }
})

describe('readishTool: a tool whose own name says it reads', () => {
  const r = (name: string, o: { title?: string; schema?: unknown; destructive?: true } = {}) => readishTool({ name, title: o.title ?? null, inputSchema: o.schema ?? { type: 'object' }, ...(o.destructive ? { destructive: true as const } : {}) })
  test('scrapers, searches and look-ups are reads; a generic word such as run does not change that', () => {
    for (const n of ['run_scraper', 'scrape_as_markdown', 'search_engine', 'get_linkedin_posts', 'get_messages', 'list_orders', 'fetch_page', 'crawl_site']) expect(r(n), n).toBe(true)
  })
  test('deletes, shares with people and sends to people are not; nor a recipient argument or a destructive mark', () => {
    for (const n of ['delete_records', 'search_and_delete', 'send_message', 'share_file', 'post_message', 'invite_user', 'get_and_forward', 'create_app', 'update_record']) expect(r(n), n).toBe(false)
    expect(r('search_people', { schema: { type: 'object', properties: { to: { type: 'string' } } } })).toBe(false)
    expect(r('run_scraper', { destructive: true })).toBe(false)
    expect(r('run_scraper', { title: 'Run scraper and email results' })).toBe(false)
  })
})
