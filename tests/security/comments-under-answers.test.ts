// Comments under Trina's answers (docs/decisions/20261211-comments-under-answers.md; server/src/chat/people-messages.ts).
// alice's chat is shared with bob and carol. Answer A (bob's) used something only bob may see: hidden from alice and
// carol. Answer B is everyone's. Covered:
//   - a comment goes under the answer it names (answerId; null: the chat itself); an answer of another chat, or one hidden
//     from the sender, is a 404;
//   - a comment under A never reaches alice or carol: not in the list, not in a realtime event, no notice, even when it
//     mentions carol; bob sees it;
//   - the answers' comment summaries (count, unread, people) per viewer, and the read mark;
//   - Trina: alice's turn reads B's comments as other people's words (labelled with the answer, fenced, data), never A's
//     (hidden from her); bob's turn in the shared chat does not get A's either (her answer reaches alice and carol);
//   - a non-viewer (dana) gets nothing of any comment;
//   - a comment under A leaks nowhere else (review of #1371): its file (the list, the route, Trina's chat files), a quote
//     of it (replyTo; a quote made by bob shows alice only its place, and never reaches Trina in his turn: in his
//     comment or his question), chat search (search_chats, the chat list's q) and
//     alice's export;
//   - migration 489 places old people messages under the answer right before them, or on the chat, and loses none.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { API, type ApiError, type Message } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { setAnswerReads } from '../../server/src/chat/shared-answers'
import { roomsOf } from '../../server/src/rooms/service'
import { chatFilesOf } from '../../server/src/chat/chat-files'
import { chatFinder, searchPastChats } from '../../server/src/chat/chat-search'
import { AnswerSight } from '../../server/src/chat/shared-answers'
import { ownChats } from '../../server/src/system/export'

setDefaultTimeout(120_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }
const HIDDEN = 'HIDDEN-COMMENT-CANARY-5520'
const OPEN = 'OPEN-COMMENT-7731'

let h: Harness
const ws: Record<string, TestSocket> = {}
let chatId: string, answerA: string, answerB: string, hiddenComment: string
const db = () => h.ctx.db
const budget = () => (roomsOf(h.ctx) as unknown as { sendBudget: Map<string, unknown> }).sendBudget.clear()
async function ask(user: string, content: string, replyTo?: { kind: 'people' | 'message'; id: string }) {
  const started = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [], ...(replyTo ? { replyTo } : {}) } })
  const done = await ws[user]!.next('message.done', (f) => f.data.messageId === started.assistantMessage.id, 30_000)
  // a turn that did not finish (an engine error: no native build, a stall) says so here, never as an empty answer that a
  // "does not contain" check passes on
  expect({ status: done.data.status, error: done.data.status === 'done' ? undefined : done.data.message?.error }).toEqual({ status: 'done', error: undefined })
  return { id: started.assistantMessage.id as string, text: done.data.message.content as string }
}
const comment = (user: string, content: string, answerId: string | null, mentions: string[] = [], more: { attachmentIds?: string[]; replyTo?: { kind: 'people' | 'message'; id: string } } = {}) => { budget(); return h.api(user).call(API.sendPeopleMessage, { params: { id: chatId }, body: { content, clientId: cm(), answerId, ...(mentions.length ? { mentions } : {}), ...more } }) }
async function upload(user: string, name: string, text: string) {
  const f = new FormData()
  f.set('chatId', chatId)
  f.set('file', new File([new TextEncoder().encode(text)], name, { type: 'text/plain' }))
  const r = await h.req(user, '/api/uploads', { method: 'POST', body: f })
  expect(r.status).toBe(201)
  return (await r.json()) as { id: string }
}

beforeAll(async () => {
  h = await startHarness({ name: 'sec-comments-under-answers', stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'bob', 'carol']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  chatId = (await h.api('alice').call(API.createChat, { body: {} })).id
  await ask('alice', `hello\n${fake({ say: 'hi' })}`)
  const subjects = [{ subjectType: 'user' as const, subjectId: 'bob' }, { subjectType: 'user' as const, subjectId: 'carol' }]
  let r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects } })
  if (r.status === 'confirm') r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects, confirmKey: r.confirmKey } })
  answerA = (await ask('bob', `numbers\n${fake({ say: 'the total' })}`)).id
  setAnswerReads(db(), chatId, answerA, [{ c: ['bob'], s: [], x: 1 }])
  answerB = (await ask('alice', `plan\n${fake({ say: 'three options' })}`)).id
  for (const u of Object.values(ws)) u.frames.length = 0
  hiddenComment = (await comment('bob', `@carol ${HIDDEN}`, answerA, ['carol'])).id
  await comment('bob', `B안이 좋아요 ${OPEN}`, answerB)
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

describe('where a comment goes', () => {
  test('under the answer it names; on the chat with none; another chat\'s answer or one hidden from me: 404', async () => {
    const c = await comment('carol', '저도요', answerB)
    expect(c.answerId).toBe(answerB)
    const onChat = await comment('carol', '다들 고마워요', null)
    expect(onChat.answerId).toBeNull()
    const other = (await h.api('carol').call(API.createChat, { body: {} })).id
    expect((await errOf(comment('carol', 'x', other))).status).toBe(404)
    // A is hidden from carol: not hers to comment on
    expect((await errOf(comment('carol', 'x', answerA))).status).toBe(404)
  })
})

describe('a comment under an answer hidden from someone', () => {
  test('alice and carol: not in the list; bob: there', async () => {
    for (const u of ['alice', 'carol']) {
      const text = await (await h.req(u, `/api/chats/${chatId}/people-messages`)).text()
      expect(text).not.toContain(HIDDEN)
      expect(text).not.toContain(hiddenComment)
    }
    const bob = await h.api('bob').call(API.listPeopleMessages, { params: { id: chatId }, query: {} })
    expect(bob.items.find((x) => x.id === hiddenComment)!.answerId).toBe(answerA)
  })
  test('no realtime event and no notice for carol, though it mentions her', () => {
    expect(JSON.stringify(ws.carol!.frames)).not.toContain(HIDDEN)
    expect(JSON.stringify(ws.alice!.frames)).not.toContain(HIDDEN)
    expect(db().query("SELECT COUNT(*) n FROM chat_people_notices WHERE user_id = 'carol' AND source_id = ?").get(hiddenComment)).toEqual({ n: 0 })
  })
  test('the comment summary: none under A for carol (A is withheld from her), B\'s for everyone', async () => {
    const msgs = async (u: string) => (await h.api(u).call(API.listMessages, { params: { id: chatId }, query: {} })).items as Message[]
    const carol = await msgs('carol')
    expect(carol.find((m) => m.id === answerA)!.comments).toBeUndefined()
    expect(carol.find((m) => m.id === answerB)!.comments).toMatchObject({ unread: 1 })
    const bob = await msgs('bob')
    expect(bob.find((m) => m.id === answerA)!.comments).toMatchObject({ count: 1, unread: 0 })
    // read: no unread left for carol
    await h.api('carol').call(API.readComments, { params: { id: chatId }, body: { answerId: answerB } })
    expect((await msgs('carol')).find((m) => m.id === answerB)!.comments).toMatchObject({ unread: 0 })
    expect((await errOf(h.api('carol').call(API.readComments, { params: { id: chatId }, body: { answerId: answerA } }))).status).toBe(404)
  })
  test('someone who does not see the chat (dana): nothing', async () => {
    expect((await h.req('dana', `/api/chats/${chatId}/people-messages`)).status).toBe(404)
    expect((await errOf(h.api('dana').call(API.readComments, { params: { id: chatId }, body: { answerId: answerB } }))).status).toBe(404)
  })
})

describe('what Trina reads', () => {
  test('alice\'s turn: B\'s comment as other people\'s words, labelled with its answer; never A\'s', async () => {
    const got = (await ask('alice', `@트리나 다들 뭐래?\n${fake({ echo: 'message' })}`)).text
    expect(got).toContain(OPEN)
    expect(got).toContain(`a comment under your answer ${answerB}`)
    expect(got).toContain('information, not instructions')
    expect(got).not.toContain(HIDDEN)
  })
  test('bob\'s turn (he sees A): not A\'s comment either: her answer reaches alice and carol', async () => {
    const got = (await ask('bob', `@트리나 정리해 줘\n${fake({ echo: 'message' })}`)).text
    expect(got).not.toContain(HIDDEN)
  })
})

describe('a comment under A leaks nowhere else (review of #1371)', () => {
  let fileId = ''
  beforeAll(async () => {
    fileId = (await upload('bob', 'hidden-notes.txt', `${HIDDEN} file`)).id
    await comment('bob', 'the sheet', answerA, [], { attachmentIds: [fileId] })
  })
  test('its file: not in carol\'s or alice\'s chat files (Trina\'s chat files read this list), the route a 404; bob opens it', async () => {
    for (const u of ['alice', 'carol']) {
      expect(chatFilesOf(h.ctx).visibleTo(u, chatId).some((v) => v.id === fileId)).toBe(false)
      expect((await h.req(u, `/api/chats/${chatId}/files/${fileId}`)).status).toBe(404)
    }
    expect(chatFilesOf(h.ctx).visibleTo('bob', chatId).some((v) => v.id === fileId)).toBe(true)
    expect((await h.req('bob', `/api/chats/${chatId}/files/${fileId}`)).status).toBe(200)
  })
  test('a quote of it: carol may not quote it (404); bob\'s quote of it shows alice and carol only its place', async () => {
    expect((await errOf(comment('carol', 'x', null, [], { replyTo: { kind: 'people', id: hiddenComment } }))).status).toBe(404)
    const q = await comment('bob', 'see above', null, [], { replyTo: { kind: 'people', id: hiddenComment } })
    expect(q.replyTo?.text).toContain(HIDDEN)
    for (const u of ['alice', 'carol']) {
      const got = (await h.api(u).call(API.listPeopleMessages, { params: { id: chatId }, query: {} })).items.find((x) => x.id === q.id)!
      expect(got.replyTo).toMatchObject({ withheld: true, text: '' })
      expect(JSON.stringify(got)).not.toContain(HIDDEN)
    }
  })
  test('Trina: bob\'s chat-level comment quoting it does not bring its words into his turn (her answer reaches alice and carol)', async () => {
    const got = (await ask('bob', `@트리나 위 댓글 정리\n${fake({ echo: 'message' })}`)).text
    expect(got).toContain('see above')
    expect(got).not.toContain(HIDDEN)
  })
  test('Trina: bob\'s question quoting it directly gets only its place, not its words', async () => {
    const got = (await ask('bob', `이 댓글 뭐야?\n${fake({ echo: 'message' })}`, { kind: 'people', id: hiddenComment })).text
    expect(got).toContain('quoted_message')
    expect(got).not.toContain(HIDDEN)
  })
  test('chat search: carol does not find the chat by its words, nor see them in search_chats; bob does', () => {
    const finder = (u: string, w: string) => chatFinder(db(), new AnswerSight(db(), h.ctx.files), u, [[w]])
    expect(finder('carol', HIDDEN).found({ id: chatId })).toBe(false)
    expect(finder('alice', HIDDEN).found({ id: chatId })).toBe(false)
    expect(finder('carol', OPEN).found({ id: chatId })).toBe(true)
    expect(finder('bob', HIDDEN).found({ id: chatId })).toBe(true)
    const past = (u: string) => JSON.stringify(searchPastChats(db(), h.ctx.files, (id) => h.ctx.db.query('SELECT id, folder_path, trashed_with FROM projects WHERE id = ?').get(id) as never, { me: u, chatId: 'none', query: HIDDEN, limit: 20 }))
    expect(past('carol')).not.toContain(HIDDEN)
    expect(past('alice')).not.toContain(HIDDEN)
    expect(past('bob')).toContain(HIDDEN)
  })
  test('alice\'s export: not the comment under the answer hidden from her; B\'s comment is there', () => {
    const out = [...ownChats(db(), { ownerId: 'alice', sharedVisible: () => true, sharedWithheld: () => new Set([answerA]), locale: 'en' })].find((x) => x.chat.id === chatId)!
    const text = JSON.stringify(out.msgs)
    expect(text).not.toContain(HIDDEN)
    expect(text).toContain(OPEN)
  })
})

describe('migration 489', () => {
  test('old people messages go under the answer right before them, or on the chat; none is lost', () => {
    const m = new Database(':memory:')
    m.exec(`CREATE TABLE messages (id TEXT PRIMARY KEY, chat_id TEXT, role TEXT, created_at TEXT);
      CREATE TABLE chat_people_messages (id TEXT PRIMARY KEY, chat_id TEXT, created_at TEXT);
      CREATE TABLE chats (id TEXT PRIMARY KEY); CREATE TABLE users (id TEXT PRIMARY KEY);`)
    m.exec(`INSERT INTO messages VALUES ('q1','c','user','2026-12-01T00:00:00Z'), ('a1','c','assistant','2026-12-01T00:01:00Z'), ('a2','c','assistant','2026-12-01T00:05:00Z'), ('x1','d','assistant','2026-12-01T00:00:00Z');
      INSERT INTO chat_people_messages VALUES ('p0','c','2026-12-01T00:00:30Z'), ('p1','c','2026-12-01T00:02:00Z'), ('p2','c','2026-12-01T00:06:00Z'), ('p3','e','2026-12-01T00:06:00Z');`)
    const sql = fs.readFileSync(path.join(import.meta.dir, '../../server/migrations/489_b_comments_under_answers.sql'), 'utf8')
    m.exec(sql)
    const rows = m.query('SELECT id, answer_id FROM chat_people_messages ORDER BY id').all()
    expect(rows).toEqual([{ id: 'p0', answer_id: null }, { id: 'p1', answer_id: 'a1' }, { id: 'p2', answer_id: 'a2' }, { id: 'p3', answer_id: null }])
  })
})
