// Notices in shared chats follow the 대화방 room rules (docs/decisions/20261210-shared-chat-group-chat.md "Rule, notices";
// chat/message-notices.ts): a level per person and chat, 'all' / 'mentions' / 'off'; mine for the chat, else my room
// default ('none' → off, 'all' → all), else the chat's kind (a chat shared with people: all; a project's chat: mentions,
// as its room). A stored mute is 'off', and 'off' is quiet. Every message makes a notice (the bold row, the receipts); the
// level decides the number and the ring. In a project chat a mention rings at 'mentions' (chatMessageWanted no longer
// refuses every project chat) and a plain message does not, unless someone chose 'all'. Trina's answers never ring.
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { chatCounts, chatMessageWanted, levelFrom, levelOf } from '../../server/src/chat/message-notices'
import { savePreferences } from '../../server/src/notifications/preferences'
import { roomsOf } from '../../server/src/rooms/service'

setDefaultTimeout(90_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()

let h: Harness
const ws: Record<string, TestSocket> = {}
let projectChat: string
let peopleChat: string
const db = () => h.ctx.db
const post = (user: string, chat: string, content: string, mentions?: string[]) =>
  h.api(user).call(API.sendPeopleMessage, { params: { id: chat }, body: { content, clientId: cm(), ...(mentions ? { mentions } : {}) } })
const notice = (user: string, source: string) => db().query('SELECT id, quiet, mention, kind FROM chat_notices_all WHERE user_id = ? AND source_id = ?').get(user, source) as { id: string; quiet: number; mention: number; kind: string } | null
const view = (user: string, chat: string) => h.api(user).call(API.getChat, { params: { id: chat } })
const seen = (user: string, chat: string) => h.api(user).call(API.markChatSeen, { params: { id: chat } })

beforeAll(async () => {
  h = await startHarness({ name: 'b-chat-notify-levels', stallTimeoutMs: 60_000 })
  db().query("INSERT INTO group_members (group_id, user_id) VALUES ('finance', 'erin')").run()
  for (const u of ['alice', 'bob', 'erin']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  const p = await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })
  await h.api('alice').call(API.updateProject, { params: { id: p.id }, body: { shareChats: true } })
  projectChat = (await h.api('alice').call(API.createChat, { body: { projectId: p.id } })).id
  peopleChat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const s = await h.api('alice').call(API.sendMessage, { params: { id: peopleChat }, body: { content: 'hi\n' + fake({ say: 'hello' }), clientMessageId: cm(), attachmentIds: [] } })
  await ws.alice!.next('message.done', (f) => f.data.messageId === s.assistantMessage.id, 30_000)
  const subjects = [{ subjectType: 'user' as const, subjectId: 'bob' }]
  let r = await h.api('alice').call(API.putChatAudience, { params: { id: peopleChat }, body: { subjects } })
  if (r.status === 'confirm') r = await h.api('alice').call(API.putChatAudience, { params: { id: peopleChat }, body: { subjects, confirmKey: r.confirmKey } })
  expect(r.status).toBe('saved')
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })
beforeEach(() => (roomsOf(h.ctx) as unknown as { sendBudget: Map<string, unknown> }).sendBudget.clear())

describe('the rule', () => {
  test('own, else room default, else the kind; and what each level shows', () => {
    const people = { shared_at: null, project_id: null, people_shared_at: 'x' }
    const project = { shared_at: 'x', project_id: 'p', people_shared_at: null }
    expect(levelFrom(null, { roomLevel: 'direct' }, people)).toBe('all')
    expect(levelFrom(null, { roomLevel: 'direct' }, project)).toBe('mentions')
    expect(levelFrom(null, { roomLevel: 'all' }, project)).toBe('all')
    expect(levelFrom(null, { roomLevel: 'none' }, people)).toBe('off')
    expect(levelFrom('mentions', { roomLevel: 'none' }, people)).toBe('mentions')
    expect(chatCounts('all', { n: 3, mention: false })).toEqual({ number: 3, bold: true, mention: false, quiet: false })
    expect(chatCounts('mentions', { n: 3, mention: false })).toEqual({ number: 0, bold: true, mention: false, quiet: false })
    expect(chatCounts('mentions', { n: 3, mention: true })).toEqual({ number: 3, bold: true, mention: true, quiet: false })
    expect(chatCounts('off', { n: 3, mention: true })).toEqual({ number: 0, bold: false, mention: false, quiet: true })
  })
})

describe('a project chat: 멘션만 by default', () => {
  test('a plain message: a quiet notice, a bold row, no number and no push; a mention rings and counts', async () => {
    await seen('bob', projectChat)
    const plain = await post('alice', projectChat, 'plain words')
    expect(notice('bob', plain.id)).toMatchObject({ quiet: 1, mention: 0 })
    expect(chatMessageWanted(h.ctx, notice('bob', plain.id)!.id)).toBe(false)
    let v = await view('bob', projectChat)
    expect(v).toMatchObject({ notifyLevel: 'mentions', unseen: true })
    expect(v.unreadCount).toBeUndefined()
    const m = await post('alice', projectChat, '@bob please look', ['bob'])
    expect(notice('bob', m.id)).toMatchObject({ quiet: 0, mention: 1 })
    expect(chatMessageWanted(h.ctx, notice('bob', m.id)!.id)).toBe(true)
    v = await view('bob', projectChat)
    expect(v).toMatchObject({ unreadCount: 2, mentioned: true })
    // the live ring for bob says it is a mention
    await ws.bob!.next('chat.people', (f) => f.data.message.id === m.id && f.data.notice === 'mention', 5000)
  })

  test('someone who chose 모든 메시지 there gets plain messages rung; 끄기 is quiet (no number, no push, not even a mention)', async () => {
    await h.api('erin').call(API.setChatNotifyLevel, { params: { id: projectChat }, body: { level: 'all' } })
    await h.api('bob').call(API.setChatNotifyLevel, { params: { id: projectChat }, body: { level: 'off' } })
    const m = await post('alice', projectChat, '@bob @erin plain for all', ['bob', 'erin'])
    expect(notice('erin', m.id)).toMatchObject({ quiet: 0 })
    expect(chatMessageWanted(h.ctx, notice('erin', m.id)!.id)).toBe(true)
    expect(notice('bob', m.id)).toMatchObject({ quiet: 1, mention: 1 })
    const v = await view('bob', projectChat)
    expect(v).toMatchObject({ notifyLevel: 'off', muted: true })
    expect(v.unreadCount).toBeUndefined()
    // back to the default
    await h.api('bob').call(API.setChatNotifyLevel, { params: { id: projectChat }, body: { level: null } })
    expect((await view('bob', projectChat)).notifyLevel).toBe('mentions')
  })

  test('a level changed after the notice was made decides the push (asked again before it goes)', async () => {
    await h.api('erin').call(API.setChatNotifyLevel, { params: { id: projectChat }, body: { level: 'all' } })
    const m = await post('alice', projectChat, 'will erin hear it')
    const id = notice('erin', m.id)!.id
    expect(chatMessageWanted(h.ctx, id)).toBe(true)
    await h.api('erin').call(API.setChatNotifyLevel, { params: { id: projectChat }, body: { level: 'mentions' } })
    expect(chatMessageWanted(h.ctx, id)).toBe(false)
  })
})

describe('a chat shared with people: 모든 메시지 by default', () => {
  test('every message rings; the room default "nothing" makes it 끄기; my own level wins over it; mute is 끄기', async () => {
    const m = await post('alice', peopleChat, 'for bob')
    expect(notice('bob', m.id)).toMatchObject({ quiet: 0 })
    expect((await view('bob', peopleChat)).notifyLevel).toBe('all')
    savePreferences(db(), 'bob', { roomLevel: 'none' })
    expect(levelOf(db(), 'bob', { id: peopleChat, shared_at: null, project_id: null, people_shared_at: 'x' })).toBe('off')
    const q = await post('alice', peopleChat, 'into the void')
    expect(notice('bob', q.id)).toMatchObject({ quiet: 1 })
    await h.api('bob').call(API.setChatNotifyLevel, { params: { id: peopleChat }, body: { level: 'all' } })
    const r = await post('alice', peopleChat, 'heard again')
    expect(notice('bob', r.id)).toMatchObject({ quiet: 0 })
    savePreferences(db(), 'bob', { roomLevel: 'direct' })
    // the old "Mute this chat" is 끄기, kept for an older build too; Unmute goes back to the default
    await h.api('bob').call(API.muteChat, { params: { id: peopleChat } })
    expect(db().query('SELECT level FROM chat_notify_levels WHERE chat_id = ? AND user_id = ?').get(peopleChat, 'bob')).toEqual({ level: 'off' })
    expect(db().query('SELECT 1 AS x FROM chat_mutes WHERE chat_id = ? AND user_id = ?').get(peopleChat, 'bob')).toEqual({ x: 1 })
    expect((await view('bob', peopleChat)).muted).toBe(true)
    await h.api('bob').call(API.unmuteChat, { params: { id: peopleChat } })
    expect((await view('bob', peopleChat)).notifyLevel).toBe('all')
    expect(db().query('SELECT 1 FROM chat_mutes WHERE chat_id = ? AND user_id = ?').get(peopleChat, 'bob')).toBeNull()
  })

  test('Chat.notifyLevelSource says where the level comes from: the chat\'s kind, my room default, my own choice', async () => {
    db().query('DELETE FROM chat_notify_levels WHERE chat_id = ? AND user_id = ?').run(peopleChat, 'bob')
    db().query('DELETE FROM chat_mutes WHERE chat_id = ? AND user_id = ?').run(peopleChat, 'bob')
    savePreferences(db(), 'bob', { roomLevel: 'direct' })
    expect(await view('bob', peopleChat)).toMatchObject({ notifyLevel: 'all', notifyLevelSource: 'kind_default' })
    expect(await view('bob', projectChat)).toMatchObject({ notifyLevel: 'mentions', notifyLevelSource: 'kind_default' })
    savePreferences(db(), 'bob', { roomLevel: 'none' })
    expect(await view('bob', peopleChat)).toMatchObject({ notifyLevel: 'off', notifyLevelSource: 'room_default' })
    await h.api('bob').call(API.setChatNotifyLevel, { params: { id: peopleChat }, body: { level: 'mentions' } })
    expect(await view('bob', peopleChat)).toMatchObject({ notifyLevel: 'mentions', notifyLevelSource: 'own' })
    await h.api('bob').call(API.setChatNotifyLevel, { params: { id: peopleChat }, body: { level: null } })
    savePreferences(db(), 'bob', { roomLevel: 'direct' })
    // a chat of one person has neither
    const own = await h.api('bob').call(API.createChat, { body: {} })
    const mine = await view('bob', own.id)
    expect(mine.notifyLevel).toBeUndefined()
    expect(mine.notifyLevelSource).toBeUndefined()
  })

  test('a mute or unmute made by an older build (a rollback) counts after the upgrade: the levels table and chat_mutes are read together', async () => {
    const at = new Date().toISOString()
    const forget = () => { db().query('DELETE FROM chat_notify_levels WHERE chat_id = ? AND user_id = ?').run(peopleChat, 'bob'); db().query('DELETE FROM chat_mutes WHERE chat_id = ? AND user_id = ?').run(peopleChat, 'bob') }
    forget()
    // muted in the older build: only its row in chat_mutes; this build reads it as 끄기, and the push follows
    db().query('INSERT INTO chat_mutes (chat_id, user_id, created_at) VALUES (?, ?, ?)').run(peopleChat, 'bob', at)
    expect((await view('bob', peopleChat)).notifyLevel).toBe('off')
    const m = await post('alice', peopleChat, 'muted in the old build')
    expect(notice('bob', m.id)).toMatchObject({ quiet: 1 })
    // a level of 모든 메시지 from this build, then muted in the older one: 끄기
    forget()
    await h.api('bob').call(API.setChatNotifyLevel, { params: { id: peopleChat }, body: { level: 'mentions' } })
    db().query('INSERT INTO chat_mutes (chat_id, user_id, created_at) VALUES (?, ?, ?)').run(peopleChat, 'bob', at)
    expect((await view('bob', peopleChat)).notifyLevel).toBe('off')
    // 끄기 from this build, then unmuted in the older one (its chat_mutes row gone): back to the default
    forget()
    await h.api('bob').call(API.setChatNotifyLevel, { params: { id: peopleChat }, body: { level: 'off' } })
    db().query('DELETE FROM chat_mutes WHERE chat_id = ? AND user_id = ?').run(peopleChat, 'bob')
    expect((await view('bob', peopleChat)).notifyLevel).toBe('all')
    const n = await post('alice', peopleChat, 'unmuted in the old build')
    expect(notice('bob', n.id)).toMatchObject({ quiet: 0 })
    forget()
  })

  test('Trina\'s answer to someone else never rings anyone: an unread mark only', async () => {
    const s = await h.api('bob').call(API.sendMessage, { params: { id: peopleChat }, body: { content: 'q\n' + fake({ say: 'answer for bob' }), clientMessageId: cm(), attachmentIds: [] } })
    await ws.bob!.next('message.done', (f) => f.data.messageId === s.assistantMessage.id, 30_000)
    const n = notice('alice', s.assistantMessage.id)
    expect(n).toMatchObject({ kind: 'answer', quiet: 1 })
    expect(chatMessageWanted(h.ctx, n!.id)).toBe(false)
  })
})
