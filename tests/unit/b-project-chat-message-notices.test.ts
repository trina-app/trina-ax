// A team project's shared chat follows its project room's rule, 멘션만 (owner 2026-12-10, docs/decisions/
// 20261210-shared-chat-group-chat.md "Rule, notices", which replaces the "no mark" line of 20261126-project-chat-
// mention-only; chat/message-notices.ts): someone else's message there, a new chat or one I wrote in, Trina's answers and
// a scheduled run's answer give a quiet notice (the bold row), never a number, a push or a ring; a mention of me in the
// main box rings and is pushed (docs/decisions/20261210-main-box-mentions.md); someone who picked 모든 메시지 hears every
// message (b-chat-notify-levels.test.ts). Old unread rows from before stay quiet (migration 457 reads them). Threads under
// answers are read-only now (409 threads_closed).
// Falcon is on projects/falcon: alice writes it, the finance group (bob, and erin for this file) reads it; carol (admin)
// and dana (owner) are not members.
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type ServerFrame } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { chatMessageWanted, noteSharedAnswer, unreadByUser } from '../../server/src/chat/message-notices'
import { getPreferences, pushEventEnabled } from '../../server/src/notifications/preferences'
import { pushBadge } from '../../server/src/notifications/push-badge'
import { roomsOf } from '../../server/src/rooms/service'
import { CONFIRMED } from '../lib/schedule-card'
import { waitFor } from '../lib/wait'

setDefaultTimeout(90_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()

let h: Harness
const ws: Record<string, TestSocket> = {}
let projectId: string
let chatId: string
const db = () => h.ctx.db
async function say(user: string, content: string, o: { chat?: string; mentions?: string[] } = {}) {
  const started = await h.api(user).call(API.sendMessage, { params: { id: o.chat ?? chatId }, body: { content: fake({ say: content }), clientMessageId: cm(), attachmentIds: [], ...(o.mentions ? { mentions: o.mentions } : {}) } })
  await ws[user]!.next('message.done', (f) => f.data.messageId === started.assistantMessage.id, 30_000)
  return started
}
type Row = { id: string; source_id: string; kind: string; quiet: number; mention: number; read_at: string | null }
const notices = (user: string, chat = chatId) => db().query('SELECT id, source_id, kind, quiet, mention, read_at FROM chat_message_notices WHERE user_id = ? AND chat_id = ? ORDER BY created_at, rowid').all(user, chat) as Row[]
const unread = (user: string) => notices(user).filter((n) => !n.read_at)
const of = (user: string, messageId: string) => notices(user).filter((n) => n.source_id === messageId)
const updates = (user: string) => ws[user]!.frames.filter((f): f is Extract<ServerFrame, { type: 'chat.updated' }> => f.type === 'chat.updated' && f.data.chatId === chatId)

beforeAll(async () => {
  h = await startHarness({ name: 'b-project-chat-message-notices', stallTimeoutMs: 60_000 })
  // a third member: erin reads falcon through the finance group in this file
  db().query("INSERT INTO group_members (group_id, user_id) VALUES ('finance', 'erin')").run()
  for (const u of ['alice', 'bob', 'erin', 'carol']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  projectId = (await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })).id
  await h.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
  chatId = (await h.api('alice').call(API.createChat, { body: { projectId } })).id
  await say('alice', 'kickoff')
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })
beforeEach(() => (roomsOf(h.ctx) as unknown as { sendBudget: Map<string, unknown> }).sendBudget.clear())

describe('someone else\'s message in a project chat', () => {
  const noRing = (user: string, from: number, messageId: string) => expect(updates(user).slice(from).some((f) => f.data.notice?.messageId === messageId)).toBe(false)

  test('a message in a chat I wrote in: a quiet notice (the bold row), no number, push or ring; nobody outside gets one', async () => {
    await h.api('alice').call(API.markChatSeen, { params: { id: chatId } })
    const before = { alice: updates('alice').length, erin: updates('erin').length }
    const s = await say('bob', 'Can we ship on Friday?')
    const msg = s.userMessage!.id
    for (const u of ['alice', 'erin']) {
      expect(of(u, msg)).toMatchObject([{ kind: 'message', quiet: 1, mention: 0 }])
      expect(chatMessageWanted(h.ctx, of(u, msg)[0]!.id)).toBe(false)
    }
    for (const u of ['bob', 'carol', 'dana']) expect(of(u, msg)).toEqual([])
    noRing('alice', before.alice, msg)
    noRing('erin', before.erin, msg)
    for (const f of updates('erin').slice(before.erin)) expect(f.data.chat?.unreadCount).toBeUndefined()
    const a = await h.api('alice').call(API.getChat, { params: { id: chatId } })
    expect(a).toMatchObject({ notifyLevel: 'mentions', unseen: true })
    expect(a.unreadCount).toBeUndefined()
  })

  test('a new chat a teammate starts in the project: quiet notices only, nothing in the unread list or the badge', async () => {
    const theirs = (await h.api('bob').call(API.createChat, { body: { projectId } })).id
    await say('bob', 'a new idea', { chat: theirs })
    expect((db().query('SELECT COUNT(*) n FROM chat_message_notices WHERE chat_id = ? AND quiet = 0').get(theirs) as { n: number }).n).toBe(0)
    for (const u of ['alice', 'erin']) expect(ws[u]!.frames.some((f) => f.type === 'chat.updated' && f.data.chatId === theirs && !!f.data.notice)).toBe(false)
    for (const u of ['alice', 'erin']) {
      await h.api(u).call(API.markChatSeen, { params: { id: chatId } })
      expect((await h.api(u).call(API.listChats, { query: { unread: '1' } })).items).toEqual([])
      expect(pushBadge(h.ctx, u)).toBe(0)
    }
  })

  test('an "@" in the main box rings at 멘션만 (the mention notice, pushed, the ring); Trina\'s answer never rings', async () => {
    const before = updates('erin').length
    const ping = await say('bob', '@Erin Yoo look', { mentions: ['erin', 'carol'] })
    expect(ping.userMessage!.mentions).toEqual(['erin'])
    const n = of('erin', ping.userMessage!.id)
    expect(n).toMatchObject([{ kind: 'message', quiet: 0, mention: 1 }])
    expect(chatMessageWanted(h.ctx, n[0]!.id)).toBe(true)
    expect(updates('erin').slice(before).some((f) => f.data.notice?.messageId === ping.userMessage!.id)).toBe(true)
    // alice was not mentioned: quiet
    expect(of('alice', ping.userMessage!.id)).toMatchObject([{ quiet: 1, mention: 0 }])
    // carol is no member: nothing
    expect(of('carol', ping.userMessage!.id)).toEqual([])
    expect(of('erin', ping.assistantMessage.id)).toMatchObject([{ kind: 'answer', quiet: 1 }])
    const chat = h.ctx.db.query('SELECT * FROM chats WHERE id = ?').get(chatId) as Parameters<typeof noteSharedAnswer>[1]
    expect(noteSharedAnswer(h.ctx, chat, ping.assistantMessage.id, 'bob').size).toBe(0)
    // erin's row: the number (all unread, once one mentions her) and the "@"
    const e = await h.api('erin').call(API.getChat, { params: { id: chatId } })
    expect(e.mentioned).toBe(true)
    expect(e.unreadCount).toBeGreaterThan(0)
    await h.api('erin').call(API.markChatSeen, { params: { id: chatId } })
  })

  test('an unread row made before 2026-11-26 stays quiet at 멘션만, and migration 457 reads it', async () => {
    // (a message of its own: every message has its quiet notice now)
    const msg = crypto.randomUUID()
    db().query("INSERT INTO messages (id, chat_id, role, author_id, content, status, created_at) VALUES (?, ?, 'user', 'bob', 'old one', 'done', ?)").run(msg, chatId, new Date().toISOString())
    const id = crypto.randomUUID()
    db().query(`INSERT INTO chat_message_notices (id, user_id, event_type, source_id, chat_id, by_user, kind, created_at, suppressed, quiet, mention)
      VALUES (?, 'erin', 'chat.message', ?, ?, 'bob', 'message', ?, 0, 0, 0)`).run(id, msg, chatId, new Date().toISOString())
    expect((await h.api('erin').call(API.getChat, { params: { id: chatId } })).unreadCount).toBeUndefined()
    expect((await h.api('erin').call(API.listChats, { query: { unread: '1' } })).items).toEqual([])
    expect(pushBadge(h.ctx, 'erin')).toBe(0)
    expect(chatMessageWanted(h.ctx, id)).toBe(false)
    expect(unreadByUser(db(), chatId).get('erin')?.n).toBe(1)
    db().exec(await Bun.file(new URL('../../server/migrations/457_b_project_chat_notices_read.sql', import.meta.url)).text())
    expect(unread('erin')).toEqual([])
  })

  test('the audience still lists the chat\'s people but me (who "@" may mention)', async () => {
    const a = await h.api('bob').call(API.getChatAudience, { params: { id: chatId } })
    expect(a.mentionable?.map((p) => p.id).sort()).toEqual(['alice', 'erin'])
  })
})

describe('threads under answers', () => {
  test('"Replies in threads I\'m part of" is still on by default; a new reply is refused (threads are read-only)', async () => {
    expect(getPreferences(db(), 'nobody-saved-settings').roomThreadReplies).toBe(true)
    expect(pushEventEnabled(getPreferences(db(), 'alice'), 'chat.thread_reply')).toBe(true)
    const root = (await say('alice', 'root answer')).assistantMessage.id
    await expect(h.api('bob').call(API.sendChatThreadReply, { params: { id: chatId, messageId: root }, body: { text: 'late', clientId: cm() } })).rejects.toMatchObject({ status: 409 })
    expect(db().query('SELECT COUNT(*) n FROM chat_thread_replies WHERE root_id = ?').get(root)).toEqual({ n: 0 })
  })
})

// AB4: a scheduled run's answer in a project chat is Trina's, not the reader's own: at 멘션만 it rings nobody (a quiet
// notice only; its owner has the finished notice, notifications/chat-answers.ts)
describe("a scheduled run's answer in a project chat", () => {
  const farTime = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() + 12 * 3_600_000))
  test('no member is rung', async () => {
    const before = updates('bob').length
    const s = h.rt().schedules.create('alice', { title: 'Morning ' + crypto.randomUUID().slice(0, 6), prompt: fake({ say: 'the morning summary' }), repeat: 'daily', time: farTime(), projectId }, undefined, CONFIRMED, { chatId })
    db().query('UPDATE schedules SET next_run_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), s.id)
    expect(h.rt().schedules.runDue(new Date())).toEqual([s.id])
    const t = db().query('SELECT id FROM turns WHERE schedule_id = ? ORDER BY started_at DESC LIMIT 1').get(s.id) as { id: string }
    const answer = () => (db().query("SELECT id, status FROM messages WHERE turn_id = ? AND role = 'assistant'").get(t.id) as { id: string; status: string } | null)
    await waitFor(() => answer()?.status === 'done', { timeoutMs: 30_000 })
    h.rt().schedules.delete('alice', s.id)
    await Bun.sleep(200)
    const a = answer()!.id
    for (const u of ['bob', 'erin']) for (const n of of(u, a)) { expect(n.quiet).toBe(1); expect(chatMessageWanted(h.ctx, n.id)).toBe(false) }
    expect(updates('bob').slice(before).some((f) => (f.data as { notice?: { messageId: string } }).notice?.messageId === a)).toBe(false)
  })
})

// the history list (chat/history-list.ts): a project chat I only wrote people messages in is "a chat I wrote in", as
// one I asked Trina in is (the list's SQL and the per-row form a section reads)
describe('the history list', () => {
  test('a project chat where I only wrote a people message is in my history; before it, it is not', async () => {
    const c = (await h.api('alice').call(API.createChat, { body: { projectId } })).id
    // (a socket of its own: the run above may have closed alice's)
    const a = await h.ws('alice'); await a.next('hello')
    const st = await h.api('alice').call(API.sendMessage, { params: { id: c }, body: { content: fake({ say: 'history kickoff' }), clientMessageId: cm(), attachmentIds: [] } })
    await a.next('message.done', (f) => f.data.messageId === st.assistantMessage.id, 30_000)
    a.close()
    const listed = async () => (await h.api('erin').call(API.listChats, { query: {} })).items.some((x) => x.id === c)
    expect(await listed()).toBe(false)
    await h.api('erin').call(API.sendPeopleMessage, { params: { id: c }, body: { content: 'I will check the numbers', clientId: cm() } })
    expect(await listed()).toBe(true)
    // the per-row form (on: a section's rows, one chat) agrees
    const { historyWhere } = await import('../../server/src/chat/history-list')
    const w = historyWhere(db(), 'erin', { on: 'chats' })
    expect(db().query(`SELECT 1 FROM chats WHERE id = ? AND ${w.sql}`).get(c, ...w.args)).toBeTruthy()
  })
})
