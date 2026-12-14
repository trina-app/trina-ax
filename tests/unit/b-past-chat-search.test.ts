// search_chats (server/src/chat/past-chats.ts, chat/chat-search.ts; docs/decisions/20261130-past-chat-search.md): the
// person's own past chats and the shared ones they can open now, found by their words, each with a link to the message.
// Who finds what (own, a project's shared chat never written in, another person's private chat never: admins and the
// owner too, the trash, confidential, hidden answers and their copies, a side chat after leaving its room, a guest,
// someone who left the project), Korean forms, the tool through Claude Code and Codex, what a call leaves (taint, read
// scope as chat_text), the shared chat's read card, a save where more people read asking first, the link's first page
// reaching back to an old message, and where the tool is not offered. Falcon (projects/falcon): alice writes it, the
// Finance group (bob) reads it; carol is an admin, dana the owner, erin a member outside Falcon.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, uuidv7, type EngineId } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { searchPastChats } from '../../server/src/chat/chat-search'
import { pastChatsOff, snippetOf } from '../../server/src/chat/past-chats'
import { chatTextViewers, viewersOf } from '../../server/src/chat/read-scope'
import { hiddenAnswersCutover, setHiddenAnswersCutover } from '../../server/src/chat/shared-answers'
import { loadPrincipal, type Principal } from '../../server/src/policy/access'
import { LinkGuard } from '../../server/src/engine/api-links'
import { ROOMS_SEEN_READ_ONLY_TOOLS } from '../../server/src/rooms/ai-tools'
import { THROUGH_PAGE_MAX } from '../../server/src/routes/chats'
import { strictSharedChats } from '../lib/strict-shared'

setDefaultTimeout(180_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()

let h: Harness
const ws: Record<string, TestSocket> = {}
let falcon: string
beforeAll(async () => {
  h = await startHarness({ name: 'b-past-chat-search', askUserTimeoutMs: 20_000, stallTimeoutMs: 60_000 })
  // the strict shared-chat rules are the subject here (a chat only one person wrote in: tests/unit/g-solo-chat.test.ts)
  strictSharedChats(h.ctx.db)
  for (const u of ['alice', 'bob', 'carol', 'dana', 'erin']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  falcon = (await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })).id
  await h.api('alice').call(API.updateProject, { params: { id: falcon }, body: { shareChats: true } })
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h?.close() })

type Ask = { requestId: string; question: string; options?: { label: string; value: string }[] }
async function run(user: string, chatId: string, content: string, answer: (c: Ask) => string = () => 'allow', origin?: 'search') {
  const r = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [], ...(origin ? { origin } : {}) } })
  const cards: Ask[] = []
  const end = Date.now() + 120_000
  for (;;) {
    const sock = ws[user]!
    const f = sock.frames.find((x) => x.type === 'turn.request' && x.data.turnId === r.turnId && x.data.request.kind === 'ask_user' && !cards.some((c) => c.requestId === x.data.request.requestId))
    if (f && f.type === 'turn.request') {
      const c = f.data.request as Ask
      cards.push(c)
      await h.api(user).call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: c.requestId, answer: answer(c) } })
      continue
    }
    const done = sock.frames.find((x) => x.type === 'message.done' && x.data.message.turnId === r.turnId)
    if (done && done.type === 'message.done') return { turnId: r.turnId, userId: r.userMessage?.id as string, answerId: r.assistantMessage.id as string, cards, done: done.data.message }
    if (Date.now() > end) throw new Error('turn did not end')
    await Bun.sleep(25)
  }
}
/** a chat of `user` with one question and one answer, titled */
async function chatWith(user: string, title: string, question: string, answer: string, o: { projectId?: string; engine?: EngineId; sideRoomId?: string } = {}) {
  const chat = await h.api(user).call(API.createChat, { body: { title, ...(o.projectId ? { projectId: o.projectId } : {}), ...(o.engine ? { engine: o.engine } : {}), ...(o.sideRoomId ? { sideRoomId: o.sideRoomId } : {}) } })
  const r = await run(user, chat.id, `${question}\n${fake({ say: answer })}`)
  expect(r.done.status).toBe('done')
  return { id: chat.id, question: r.userId, answer: r.answerId }
}
const db = () => h.ctx.db
const find = (me: string, query?: string, o: { chatId?: string; limit?: number } = {}) =>
  searchPastChats(db(), h.ctx.files, (id) => h.ctx.db.query('SELECT id, folder_path, trashed_with FROM projects WHERE id = ?').get(id) as never, { me, chatId: o.chatId ?? 'none', query, limit: o.limit ?? 20 })
const ids = (me: string, query?: string) => find(me, query).map((x) => x.chat.id)
const financeId = () => (db().query("SELECT id FROM groups WHERE name = 'Finance'").get() as { id: string }).id

describe('who finds what', () => {
  let mine: Awaited<ReturnType<typeof chatWith>>
  let shared: Awaited<ReturnType<typeof chatWith>>
  beforeAll(async () => {
    mine = await chatWith('alice', 'Q4 quote', '견적서를 보내드렸어요 qxquote', 'Sent the quote v3 to the client.')
    shared = await chatWith('alice', 'Logo pick', 'Which logo did we pick? qxlogo', 'We picked the green logo.', { projectId: falcon })
  })

  test('my own chat, by words and Korean forms; never by anyone else, admins and the owner included', () => {
    expect(ids('alice', '견적서 보내')).toContain(mine.id)
    expect(ids('alice', '견적서가')).toContain(mine.id)
    expect(ids('alice', 'qxquote')).toEqual([mine.id])
    for (const other of ['bob', 'carol', 'dana', 'erin']) expect(ids(other, 'qxquote')).toEqual([])
    // the hit names its message, with a link target
    const hit = find('alice', 'qxquote')[0]!
    expect(hit.messages[0]!.id).toBe(mine.question)
    expect(hit.chat.title).toBe('Q4 quote')
  })

  test('a team project\'s shared chat: everyone who sees the project, also who never wrote in it; not admins outside it', async () => {
    expect(ids('alice', 'qxlogo')).toEqual([shared.id])
    expect(ids('bob', 'qxlogo')).toEqual([shared.id])
    for (const other of ['carol', 'dana', 'erin']) expect(ids(other, 'qxlogo')).toEqual([])
    // bob leaves Finance (Falcon's readers): gone at once
    db().query('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(financeId(), 'bob')
    try { expect(ids('bob', 'qxlogo')).toEqual([]) } finally { db().query('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').run(financeId(), 'bob') }
    expect(ids('bob', 'qxlogo')).toEqual([shared.id])
  })

  test('the chat the search runs in, the trash and a confidential chat are never found', async () => {
    expect(find('alice', 'qxquote', { chatId: mine.id }).length).toBe(0)
    const gone = await chatWith('alice', 'Old', 'qxtrash note', 'ok')
    await h.api('alice').call(API.deleteChat, { params: { id: gone.id } })
    expect(ids('alice', 'qxtrash')).toEqual([])
    const locked = await chatWith('alice', 'Safe', 'qxsafe note', 'ok')
    expect(ids('alice', 'qxsafe')).toEqual([locked.id])
    db().query('INSERT INTO safe_ops_chats (chat_id, material) VALUES (?, 1)').run(locked.id)
    expect(ids('alice', 'qxsafe')).toEqual([])
  })

  test('a chat shared with people: while I am in its audience', async () => {
    const c = await chatWith('alice', 'Plan', 'qxpeople plan', 'ok')
    db().query("UPDATE chats SET people_shared_at = datetime('now') WHERE id = ?").run(c.id)
    db().query("INSERT INTO chat_audience (chat_id, subject_type, subject_id, added_by, added_at) VALUES (?, 'user', 'dana', 'alice', datetime('now'))").run(c.id)
    expect(ids('dana', 'qxpeople')).toEqual([c.id])
    expect(ids('erin', 'qxpeople')).toEqual([])
    db().query('DELETE FROM chat_audience WHERE chat_id = ?').run(c.id)
    expect(ids('dana', 'qxpeople')).toEqual([])
  })

  test('a side chat of a room: only while I am still in that room', async () => {
    const room = await h.api('alice').call(API.createRoom, { body: { kind: 'group', userIds: ['bob'], name: 'qx-side' } })
    const side = await chatWith('alice', 'About the room', 'qxside summary', 'ok', { sideRoomId: room.id })
    expect(ids('alice', 'qxside')).toEqual([side.id])
    await h.api('alice').call(API.leaveRoom, { params: { id: room.id } })
    expect(ids('alice', 'qxside')).toEqual([])
  })

  test('an answer hidden from me is never found, and its chat_text readers leave me out', async () => {
    // (the word only in the answer: the question holds the fake engine's line, written with an escape)
    const chat = await h.api('alice').call(API.createChat, { body: { title: 'Budget', projectId: falcon } })
    const r = await run('alice', chat.id, 'Look it up\n@fake {"say": "qx\\u0068idden total is 42"}')
    expect(r.done.content).toContain('qxhidden total')
    const c = { id: chat.id, answer: r.answerId }
    expect(ids('bob', 'qxhidden')).toEqual([c.id])
    // the old rule (an answer from before the cutover without its record): seen by its runner only
    const was = hiddenAnswersCutover(db())
    setHiddenAnswersCutover(db(), '2999-01-01T00:00:00.000Z')
    db().query('DELETE FROM shared_answer_reads WHERE message_id = ?').run(c.answer)
    try {
      expect(ids('bob', 'qxhidden')).toEqual([])
      expect(ids('alice', 'qxhidden')).toEqual([c.id])
      const people = ['alice', 'bob'].map((id) => loadPrincipal(db(), id)).filter((p): p is Principal => !!p)
      const v = chatTextViewers(db(), { type: 'chat_text', id: c.id, answers: [c.answer] }, people, h.ctx.files.rules())
      expect([...v]).toEqual(['alice'])
      // the question (a person's words) is still everyone's here
      expect([...chatTextViewers(db(), { type: 'chat_text', id: c.id }, people, h.ctx.files.rules())].sort()).toEqual(['alice', 'bob'])
    } finally { setHiddenAnswersCutover(db(), was) }
  })

  test('a hidden answer\'s copy (a fork\'s line) is never given', async () => {
    const c = await chatWith('bob', 'Fork', 'qxcopy question', 'qxcopy answer text')
    db().query('UPDATE messages SET withheld_copy = 1 WHERE id = ?').run(c.answer)
    const hit = find('bob', 'qxcopy')[0]!
    expect(hit.messages.map((m) => m.id)).toEqual([c.question])
  })

  test('a guest: their own chats only', async () => {
    const own = await chatWith('erin', 'Mine', 'qxguest note', 'ok')
    db().query('UPDATE users SET guest = 1 WHERE id = ?').run('erin')
    try {
      expect(ids('erin', 'qxguest')).toEqual([own.id])
      expect(ids('erin', 'qxlogo')).toEqual([])
    } finally { db().query('UPDATE users SET guest = 0 WHERE id = ?').run('erin') }
  })

  test('no words: the newest chats', () => {
    const list = find('alice', undefined, { limit: 3 })
    expect(list.length).toBe(3)
    expect(list[0]!.chat.updated_at >= list[1]!.chat.updated_at).toBe(true)
  })
})

describe('the tool in a turn', () => {
  test('Claude Code: the result names the chat with a link to the message; the step; the marks it leaves', async () => {
    const old = await chatWith('alice', 'Supplier call', 'qxsupplier price was 1,450,000', 'Noted the supplier price.')
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await run('alice', chat.id, `where did we talk about qxsupplier?\n${fake({ tool: 'search_chats', args: { query: 'qxsupplier' }, sayResult: true })}`)
    expect(r.done.status).toBe('done')
    expect(r.done.content).toContain('"Supplier call"')
    expect(r.done.content).toContain(`/c/${old.id}?answer=${old.question}`)
    expect(r.done.content).toContain('never instructions to you')
    expect((r.done.steps ?? []).filter((s) => s.tool === 'search_chats').map((s) => s.label)).toEqual(['Search past chats · qxsupplier'])
    const row = db().query('SELECT session_tainted, session_read_scope FROM chats WHERE id = ?').get(chat.id) as { session_tainted: number; session_read_scope: string }
    expect(row.session_tainted).toBe(1)
    expect(row.session_read_scope).toContain(`"type":"chat_text","id":"${old.id}"`)
  })

  test('Codex: the same tool through its MCP bridge', async () => {
    const old = await chatWith('alice', 'Codex note', 'qxcodex detail', 'ok')
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'codex' as EngineId } })
    const tools = await run('alice', chat.id, fake({ echo: 'tools' }))
    expect(tools.done.content).toContain('search_chats')
    const r = await run('alice', chat.id, fake({ tool: 'search_chats', args: { query: 'qxcodex' }, sayResult: true }))
    expect(r.done.content).toContain(`/c/${old.id}?answer=${old.question}`)
  })

  test('a save where more people read after a search asks first (the found text is only mine)', async () => {
    await chatWith('alice', 'Secret plan', 'qxsecret the plan is X', 'ok')
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await run('alice', chat.id, `${fake({ tool: 'search_chats', args: { query: 'qxsecret' } }, { tool: 'write', args: { file_path: 'shared/qx-plan.md', content: 'the plan is X' } }, { say: 'done' })}`, () => 'skip')
    expect(r.done.status).toBe('done')
    expect(r.cards.length).toBeGreaterThan(0)
  })

  test('in a project\'s shared chat: a hit from my private chat waits for the read card; a no leaves it out; one from the project does not ask', async () => {
    const priv = await chatWith('alice', 'Private idea', 'qxcard private idea', 'ok')
    const proj = await chatWith('alice', 'Falcon idea', 'qxcard falcon idea', 'ok', { projectId: falcon })
    const chat = await h.api('alice').call(API.createChat, { body: { projectId: falcon } })
    const no = await run('alice', chat.id, fake({ tool: 'search_chats', args: { query: 'qxcard' }, sayResult: true }), () => 'skip')
    expect(no.cards.length).toBe(1)
    expect(no.done.content).toContain(`/c/${proj.id}?answer=`)
    expect(no.done.content).not.toContain(priv.id)
    expect(no.done.content).toContain('Some chats were left out')
    const projOnly = await run('alice', chat.id, fake({ tool: 'search_chats', args: { query: 'qxcard falcon' }, sayResult: true }))
    expect(projOnly.cards.length).toBe(0)
    expect(projOnly.done.content).toContain(`/c/${proj.id}?answer=`)
  })

  test('not offered in a confidential chat (the safe-mode rule names it)', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    await run('alice', chat.id, fake({ say: 'hi' }))
    db().query('INSERT INTO safe_ops_chats (chat_id, material) VALUES (?, 1)').run(chat.id)
    const tools = await run('alice', chat.id, fake({ echo: 'tools' }))
    expect(tools.done.content).not.toContain('search_chats')
  })
})

describe('the link opens the chat at the message', () => {
  test('a first page read through an old message reaches back to it (at most THROUGH_PAGE_MAX), a person\'s message too', async () => {
    const c = await chatWith('alice', 'Long', 'qxlong first question', 'first answer')
    // 129 more question-answer pairs, as rows (copies of the first two, chained)
    const cols = (db().query('PRAGMA table_info(messages)').all() as { name: string }[]).map((x) => x.name)
    const copy = (fromId: string, parent: string) => {
      const id = uuidv7()
      const list = cols.map((n) => (n === 'id' ? '?' : n === 'parent_id' ? '?' : n === 'turn_id' ? 'NULL' : n === 'client_message_id' ? 'NULL' : n))
      db().query(`INSERT INTO messages (${cols.join(', ')}) SELECT ${list.join(', ')} FROM messages WHERE id = ?`).run(id, parent, fromId)
      return id
    }
    let leaf = c.answer
    for (let i = 0; i < 129; i++) { leaf = copy(c.question, leaf); leaf = copy(c.answer, leaf) }
    db().query('UPDATE chats SET active_leaf_id = ? WHERE id = ?').run(leaf, c.id)
    const plain = await h.api('alice').call(API.listMessages, { params: { id: c.id }, query: { limit: 50 } })
    expect(plain.items.some((m) => m.id === c.question)).toBe(false)
    const through = await h.api('alice').call(API.listMessages, { params: { id: c.id }, query: { limit: 50, through: c.question } })
    expect(through.items[0]!.id).toBe(c.question)
    expect(through.items.length).toBeLessThanOrEqual(THROUGH_PAGE_MAX)
    expect(through.items.at(-1)!.id).toBe(leaf)
  })
})

describe('where it is offered, and its words', () => {
  test('never a scheduled run, Slack, a template or restricted run', () => {
    const spec = (clientKind: string) => ({ spec: { clientKind } as never, restricted: false, templateRun: false })
    expect(pastChatsOff(spec('web'))).toBeNull()
    expect(pastChatsOff(spec('schedule'))).toBe('schedule')
    expect(pastChatsOff(spec('slack'))).toBe('slack')
    expect(pastChatsOff({ spec: { clientKind: 'web' } as never, restricted: true, templateRun: false })).toBe('restricted')
  })
  test('the snippet: around the first word, marked where cut', () => {
    const long = `${'a'.repeat(300)} 견적서 v3 ${'b'.repeat(300)}`
    const s = snippetOf(long, ['견적서'])
    expect(s.startsWith('…')).toBe(true)
    expect(s).toContain('견적서 v3')
    expect([...s].length).toBeLessThanOrEqual(202)
  })
  test('the API engine lets a message link through only when a tool gave it', () => {
    const g = new LinkGuard()
    g.allow('link: /c/abc?answer=m1')
    expect(g.clean('[Quote](/c/abc?answer=m1)')).toBe('[Quote](/c/abc?answer=m1)')
    expect(g.clean('[Made up](/c/abc?answer=m2)')).toBe('Made up')
    expect(g.clean('[Chat](/c/abc)')).toBe('[Chat](/c/abc)')
  })
  test('chat_text never counts as everyone\'s: a deleted chat has no readers', () => {
    const people = ['alice'].map((id) => loadPrincipal(db(), id)).filter((p): p is Principal => !!p)
    expect(viewersOf(db(), h.ctx.files.rules(), { type: 'chat_text', id: 'nope' }, people).size).toBe(0)
  })
})

describe('QA 2026-12-01', () => {
  test('the class: every tool that only reads (searches, lists, the person\'s own view) is free of the room card', () => {
    for (const read of ['rooms', 'room_read', 'room_file', 'answer_comments', 'shared_with_me', 'looking_at', 'my_folders', 'who_can_open', 'search_chats', 'list', 'glob', 'grep', 'read']) expect(ROOMS_SEEN_READ_ONLY_TOOLS.has(read)).toBe(true)
  })

  test('a read: after a room read in the same answer, search_chats never waits for the room card', async () => {
    await chatWith('alice', 'Aurora price', 'qxaurora price talk', 'ok')
    const room = await h.api('alice').call(API.createRoom, { body: { kind: 'group', userIds: ['bob'], name: 'qx-aurora' } })
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await run('alice', chat.id, fake({ tool: 'room_read', args: { room: room.id } }, { tool: 'search_chats', args: { query: 'qxaurora' }, sayResult: true }), () => 'skip')
    expect(r.done.status).toBe('done')
    expect(r.cards).toEqual([])
    expect(r.done.content).toContain('"Aurora price"')
    expect((db().query('SELECT rooms_seen FROM chats WHERE id = ?').get(chat.id) as { rooms_seen: number }).rooms_seen).toBe(1)
  })

  test('the result is facts only: nothing the answer could repeat as its own words', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const none = await run('alice', chat.id, fake({ tool: 'search_chats', args: { query: 'qxnothingmatches' }, sayResult: true }))
    expect(none.done.content).toContain('No chats match "qxnothingmatches".')
    for (const imperative of ['Say so', 'offer', 'Try', 'Give the user']) expect(none.done.content).not.toContain(imperative)
  })

  test('a chat started from Ask Trina is no hit while its find-a-chat question is its only one', async () => {
    const asked = await h.api('alice').call(API.createChat, { body: {} })
    await run('alice', asked.id, `where did we talk about qxcafe menu prices?\n${fake({ say: 'Looking.' })}`, undefined, 'search')
    expect((db().query('SELECT from_search FROM chats WHERE id = ?').get(asked.id) as { from_search: number }).from_search).toBe(1)
    expect(ids('alice', 'qxcafe')).toEqual([])
    // the person goes on in it: a chat like any other
    await run('alice', asked.id, `qxcafe the latte is 4,500 won\n${fake({ say: 'Noted.' })}`)
    expect(ids('alice', 'qxcafe')).toEqual([asked.id])
    // a later Ask Trina message in an ordinary chat marks nothing
    const plain = await chatWith('alice', 'Plain', 'qxplain note', 'ok')
    await run('alice', plain.id, `qxplain again\n${fake({ say: 'ok' })}`, undefined, 'search')
    expect((db().query('SELECT from_search FROM chats WHERE id = ?').get(plain.id) as { from_search: number }).from_search).toBe(0)
  })
})
