// A room's side chat shared with the people of its room (docs/decisions/20261202-side-chat-share-room.md; server/src/chat/
// people-share.ts room mode, chat-audience.ts, side-share.ts). The audience never goes past the room: members see it
// (lists, open, continue), non-members, admins and the owner outside the room get the 404 of a missing chat, a guest in
// the room never sees it, someone who leaves the room (or is taken out) loses it at once, a new member sees it, the
// creator leaving takes it from everyone else, and names or groups are refused on a side chat. People: alice makes the
// side chat in a group chat with bob and erin; carol (admin) and dana (owner) are not in the room.
import crypto from 'node:crypto'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, ApiError, uuidv7, type PutChatAudienceResult } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { roomsOf } from '../../server/src/rooms/service'
import { peopleAudience } from '../../server/src/chat/chat-audience'
import { historyWhere } from '../../server/src/chat/history-list'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()

let h: Harness
const ws: Record<string, TestSocket> = {}
let clock = Date.now()
beforeAll(async () => {
  h = await startHarness({ name: 'b-side-chat-share-room', askUserTimeoutMs: 2500, stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'bob', 'carol', 'erin']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  roomsOf(h.ctx).clock = () => (clock += 10_000)
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

const db = () => h.ctx.db
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }
const reason = async (p: Promise<unknown>) => { const e = await errOf(p); return [e.status, e.body.params?.reason] }
const status = async (user: string, p: string) => (await h.req(user, p)).status
const listIds = async (user: string) => (await h.api(user).call(API.listChats, { query: {} })).items.map((c) => c.id)
async function ask(user: string, chatId: string, content: string) {
  const started = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  await ws[user]!.next('message.done', (f) => f.data.messageId === started.assistantMessage.id, 30_000)
  return started
}
const put = (user: string, chatId: string, body: { subjects?: { subjectType: 'user' | 'group'; subjectId: string }[]; room?: boolean; confirmKey?: string }): Promise<PutChatAudienceResult> =>
  h.api(user).call(API.putChatAudience, { params: { id: chatId }, body: { subjects: body.subjects ?? [], ...(body.room !== undefined ? { room: body.room } : {}), ...(body.confirmKey ? { confirmKey: body.confirmKey } : {}) } })
async function shareRoom(user: string, chatId: string) {
  let r = await put(user, chatId, { room: true })
  if (r.status === 'confirm') r = await put(user, chatId, { room: true, confirmKey: r.confirmKey })
  if (r.status !== 'saved') throw new Error('not saved')
  return r
}
async function room(members = ['bob', 'erin']) {
  return (await h.api('alice').call(API.createRoom, { body: { kind: 'group', userIds: members, name: `side-${uuidv7().slice(-6)}` } })).id
}
async function sideChat(roomId: string, user = 'alice') {
  const c = await h.api(user).call(API.createChat, { body: { sideRoomId: roomId } })
  await ask(user, c.id, `about the room\n${fake({ say: 'answer about the room' })}`)
  return c.id
}
/** the list's own SQL (history-list.ts historyWhere) agrees with the per-row rule */
const inList = (user: string, chatId: string) => { const w = historyWhere(db(), user); return !!db().query(`SELECT 1 FROM chats WHERE id = ? AND ${w.sql}`).get(chatId, ...w.args) }
const inListOn = (user: string, chatId: string) => { const w = historyWhere(db(), user, { on: 'c' }); return !!db().query(`SELECT 1 FROM chats c WHERE c.id = ? AND ${w.sql}`).get(chatId, ...w.args) }

describe('a side chat shared with its room', () => {
  test('names and groups are refused on a side chat; room mode only on a side chat; only its creator', async () => {
    const r = await room()
    const id = await sideChat(r)
    expect(await reason(put('alice', id, { subjects: [{ subjectType: 'user', subjectId: 'bob' }] }))).toEqual([409, 'side_chat'])
    expect(await reason(put('alice', id, { subjects: [{ subjectType: 'user', subjectId: 'bob' }], room: true }))).toEqual([409, 'side_chat'])
    expect(await reason(put('alice', id, { subjects: [{ subjectType: 'group', subjectId: 'marketing' }], room: true }))).toEqual([409, 'side_chat'])
    const plain = (await h.api('alice').call(API.createChat, { body: {} })).id
    expect(await reason(put('alice', plain, { room: true }))).toEqual([400, 'room_only_side_chat'])
    // anyone else: the chat is not there for them (the creator's alone so far)
    for (const u of ['bob', 'carol', 'dana']) expect((await errOf(put(u, id, { room: true }))).status).toBe(404)
    // the audience view offers the room to its creator
    const a = await h.api('alice').call(API.getChatAudience, { params: { id } })
    expect(a).toMatchObject({ kind: 'private', canEdit: true, room: { id: r, members: 3, shared: false } })
  })

  test('members see, open and continue it; non-members, admins and the owner get the 404', async () => {
    const r = await room()
    const id = await sideChat(r)
    // the check first (a confirm with its key, or saved at once when nothing applies), then saved
    const saved = await shareRoom('alice', id)
    expect(saved.chat.shared).toMatchObject({ kind: 'people', audience: 3 })
    expect(saved.chat.sideRoomId).toBe(r)
    expect(db().query('SELECT people_shared_at IS NOT NULL AS p, room_shared_at IS NOT NULL AS r FROM chats WHERE id = ?').get(id)).toEqual({ p: 1, r: 1 })
    expect(db().query('SELECT COUNT(*) AS n FROM chat_audience WHERE chat_id = ?').get(id)).toEqual({ n: 0 })
    expect(peopleAudience(db(), { id, user_id: 'alice' })).toEqual(['alice', 'bob', 'erin'])
    for (const u of ['bob', 'erin']) {
      expect(await status(u, `/api/chats/${id}`)).toBe(200)
      expect(await listIds(u)).toContain(id)
      expect(inList(u, id)).toBe(true)
      expect(inListOn(u, id)).toBe(true)
    }
    for (const u of ['carol', 'dana']) {
      expect(await status(u, `/api/chats/${id}`)).toBe(404)
      expect(await status(u, `/api/chats/${id}/messages`)).toBe(404)
      expect(await listIds(u)).not.toContain(id)
      expect(inList(u, id)).toBe(false)
      expect(inListOn(u, id)).toBe(false)
    }
    // bob continues it as himself
    const b = await ask('bob', id, `from bob\n${fake({ say: 'ok bob' })}`)
    expect(db().query('SELECT user_id FROM turns WHERE id = ?').get(b.turnId)).toEqual({ user_id: 'bob' })
    // only its creator changes who sees it
    expect(await reason(put('bob', id, { room: false }))).toEqual([403, 'chat_share_creator_only'])
    const bobs = await h.api('bob').call(API.getChatAudience, { params: { id } })
    expect(bobs).toMatchObject({ kind: 'people', canEdit: false, room: { id: r, shared: true } })
  })

  test('a guest in the room never sees it', async () => {
    const r = await room()
    const id = await sideChat(r)
    db().query('UPDATE users SET guest = 1 WHERE id = ?').run('erin')
    try {
      // the dialog's number leaves the guest out and says how many guests that is (QA 12-03 NEW-B-4)
      expect((await h.api('alice').call(API.getChatAudience, { params: { id } })).room).toMatchObject({ members: 2, guests: 1 })
      await shareRoom('alice', id)
      expect(peopleAudience(db(), { id, user_id: 'alice' })).toEqual(['alice', 'bob'])
      expect(await status('erin', `/api/chats/${id}`)).toBe(404)
      expect(inList('erin', id)).toBe(false)
      expect(inListOn('erin', id)).toBe(false)
      expect(await status('bob', `/api/chats/${id}`)).toBe(200)
    } finally { db().query('UPDATE users SET guest = 0 WHERE id = ?').run('erin') }
  })

  test('leaving the room loses it at once; a new member sees it', async () => {
    const r = await room()
    const id = await sideChat(r)
    await shareRoom('alice', id)
    expect(await status('erin', `/api/chats/${id}`)).toBe(200)
    await h.api('erin').call(API.leaveRoom, { params: { id: r } })
    const gone = await errOf(h.api('erin').call(API.getChat, { params: { id } }))
    expect(gone.status).toBe(404)
    // she was in it: her link says it is no longer shared with her
    expect(gone.body.params?.reason).toBe('no_longer_shared')
    expect(await listIds('erin')).not.toContain(id)
    expect(inList('erin', id)).toBe(false)
    // taken out by the room's manager: the same
    await h.api('alice').call(API.removeRoomMember, { params: { id: r, userId: 'bob' } })
    expect(await status('bob', `/api/chats/${id}`)).toBe(404)
    // carol joins the group chat later: she does not see what was said before she came, so not the chat either
    await h.api('alice').call(API.inviteRoomMembers, { params: { id: r }, body: { userIds: ['carol'] } })
    expect(await status('carol', `/api/chats/${id}`)).toBe(404)
    expect(inList('carol', id)).toBe(false)
    // once her history reaches as far back as alice's (a team room's whole history), she sees it (an admin, as a member)
    db().query('UPDATE room_members SET history_from_seq = 0 WHERE room_id = ? AND user_id = ?').run(r, 'carol')
    expect(await status('carol', `/api/chats/${id}`)).toBe(200)
    expect(inList('carol', id)).toBe(true)
    expect(inListOn('carol', id)).toBe(true)
    expect(peopleAudience(db(), { id, user_id: 'alice' })).toEqual(['alice', 'carol'])
  })

  test('a member an old answer of the room is kept from (and alice is not) does not see it', async () => {
    const r = await room()
    const id = await sideChat(r)
    await shareRoom('alice', id)
    const msg = db().query('SELECT id, seq FROM room_messages WHERE room_id = ? ORDER BY seq LIMIT 1').get(r) as { id: string; seq: number }
    db().query('INSERT INTO room_hidden_answers (room_id, user_id, message_id, see_seq) VALUES (?, ?, ?, ?)').run(r, 'bob', msg.id, msg.seq)
    expect(await status('bob', `/api/chats/${id}`)).toBe(404)
    expect(inList('bob', id)).toBe(false)
    expect(await status('erin', `/api/chats/${id}`)).toBe(200)
    // hidden from alice too: nothing of it is in her side chat, so bob sees it again
    db().query('INSERT INTO room_hidden_answers (room_id, user_id, message_id, see_seq) VALUES (?, ?, ?, ?)').run(r, 'alice', msg.id, msg.seq)
    expect(await status('bob', `/api/chats/${id}`)).toBe(200)
  })

  test('its creator leaving the room takes it from everyone else; stop sharing makes it theirs alone', async () => {
    const r = await room()
    const id = await sideChat(r)
    await shareRoom('alice', id)
    await h.api('alice').call(API.leaveRoom, { params: { id: r } })
    for (const u of ['bob', 'erin']) expect(await status(u, `/api/chats/${id}`)).toBe(404)
    expect(await status('alice', `/api/chats/${id}`)).toBe(200)
    // hers alone again: invited back, it is not shared again without the check
    expect(db().query('SELECT people_shared_at, room_shared_at FROM chats WHERE id = ?').get(id)).toEqual({ people_shared_at: null, room_shared_at: null })
    expect(await reason(put('alice', id, { room: true }))).toEqual([409, 'side_chat_room_gone'])
    await h.api('bob').call(API.inviteRoomMembers, { params: { id: r }, body: { userIds: ['alice'] } })
    expect(await status('bob', `/api/chats/${id}`)).toBe(404)

    const r2 = await room()
    const id2 = await sideChat(r2)
    await shareRoom('alice', id2)
    const off = await put('alice', id2, { room: false })
    expect(off.status).toBe('saved')
    if (off.status === 'saved') expect(off.chat.shared).toBeUndefined()
    for (const u of ['bob', 'erin']) expect(await status(u, `/api/chats/${id2}`)).toBe(404)
  })

  test('its creator leaving a room where nobody else saw it still unshares it', async () => {
    const r = await room(['erin'])
    const id = await sideChat(r)
    db().query('UPDATE users SET guest = 1 WHERE id = ?').run('erin')
    try {
      await shareRoom('alice', id)
      await h.api('alice').call(API.leaveRoom, { params: { id: r } })
      expect(db().query('SELECT people_shared_at, room_shared_at FROM chats WHERE id = ?').get(id)).toEqual({ people_shared_at: null, room_shared_at: null })
    } finally { db().query('UPDATE users SET guest = 0 WHERE id = ?').run('erin') }
  })

  test('a room archived when its group goes: its side chats are their creators\' own again', async () => {
    const r = await room()
    const id = await sideChat(r)
    await shareRoom('alice', id)
    const { unshareRoomSideChats } = await import('../../server/src/chat/chat-audience')
    expect(unshareRoomSideChats(db(), r)).toEqual([id])
    expect(db().query('SELECT people_shared_at, room_shared_at FROM chats WHERE id = ?').get(id)).toEqual({ people_shared_at: null, room_shared_at: null })
    expect(await status('bob', `/api/chats/${id}`)).toBe(404)
  })

  test('an archived room shows it to nobody else', async () => {
    const r = await room()
    const id = await sideChat(r)
    await shareRoom('alice', id)
    db().query('UPDATE rooms SET archived_at = ? WHERE id = ?').run(new Date().toISOString(), r)
    try {
      expect(peopleAudience(db(), { id, user_id: 'alice' })).toEqual(['alice'])
      expect(await status('bob', `/api/chats/${id}`)).toBe(404)
    } finally { db().query('UPDATE rooms SET archived_at = NULL WHERE id = ?').run(r) }
  })
})
