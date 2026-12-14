// Option D step 2 (docs/decisions/20261211-answer-comments-room-thread.md; server/src/chat/answer-room-threads.ts): an
// answer of a shared project chat sent to its project's room. Its comments ARE that room's thread: one store (the chat's
// comment rows), shown in both places, by the stricter of the two audiences per viewer. Project "Launch": alice, bob,
// carol; its chat is shared with the project. Answer X is everyone's; answer W used something only bob may see (hidden
// from alice and carol). Covered:
//   - a comment written in the chat is the card's thread in the room (its count), and the room's thread takes no reply of
//     its own (409 answer_comments): a comment from the room goes through the chat's API;
//   - a room member who does not see the chat (erin, put in the room by hand): the card alone, no comment, no count, no
//     chat id, nothing through the room's thread;
//   - a chat viewer who is not in the room (carol, taken out of it by hand): the comments in the chat as before, no room
//     and no root (no chip);
//   - a withheld answer stays withheld in both places: W's comment never reaches carol, in the room or the chat;
//   - Trina reads the comments as comments by the chat's shared-audience rule (W's never, X's yes) and never as a room
//     thread (<room_threads>);
//   - the security review of #1368: the link is written with the card (its room.message event already says its thread is
//     the comments, so no reply can come first), a refused reply says why in words; a card with room replies of its own
//     (sent while the chat was not shared with the project) stays a room thread everywhere; room_read gives no comment
//     count as a reply count; a comment added or deleted sends the card's new count (room.thread) to those who may read it;
//   - deletes and removals: a deleted comment leaves the count in the room; a deleted card takes the chip away; a purged
//     chat clears the link, and the card is a plain card again.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type ApiError, type Message, type RoomMessage } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { roomsOf } from '../../server/src/rooms/service'
import { setAnswerReads } from '../../server/src/chat/shared-answers'
import { commentsLinkOf } from '../../server/src/chat/answer-room-threads'
import { tr } from '../../server/src/chat/i18n'
import { readRoom } from '../../server/src/rooms/reader'

setDefaultTimeout(120_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }
const OPEN = 'OPEN-ROOM-COMMENT-6612'
const HIDDEN = 'HIDDEN-ROOM-COMMENT-9034'

let h: Harness
const ws: Record<string, TestSocket> = {}
let projectId: string, chatId: string, roomId: string, answerX: string, answerW: string, cardX: string, cardW: string, openComment: string
const db = () => h.ctx.db
const budget = () => (roomsOf(h.ctx) as unknown as { sendBudget: Map<string, unknown> }).sendBudget.clear()
async function ask(user: string, content: string) {
  const started = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const done = await ws[user]!.next('message.done', (f) => f.data.messageId === started.assistantMessage.id, 30_000)
  expect({ status: done.data.status, error: done.data.status === 'done' ? undefined : done.data.message?.error }).toEqual({ status: 'done', error: undefined })
  return { id: started.assistantMessage.id as string, text: done.data.message.content as string }
}
const comment = (user: string, content: string, answerId: string | null) => { budget(); return h.api(user).call(API.sendPeopleMessage, { params: { id: chatId }, body: { content, clientId: cm(), answerId } }) }
async function send(answerId: string): Promise<string> {
  const sent = await h.api('alice').call(API.shareAnswerToRoom, { params: { id: chatId, messageId: answerId }, body: { roomId, clientMessageId: cm() } })
  if (sent.status !== 'sent') throw new Error(`not sent: ${sent.status}`)
  return sent.message.id
}
const roomText = async (u: string) => (await h.req(u, `/api/rooms/${roomId}/messages`)).text()
const card = async (u: string, id: string) => (JSON.parse(await roomText(u)).items as RoomMessage[]).find((m) => m.id === id)
const answerOf = async (u: string, id: string) => ((await h.api(u).call(API.listMessages, { params: { id: chatId }, query: {} })).items as Message[]).find((m) => m.id === id)

beforeAll(async () => {
  h = await startHarness({ name: 'sec-answer-comments-room-thread', stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'bob', 'carol', 'erin']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  const a = h.api('alice')
  projectId = (await a.call(API.createProject, { body: { name: 'Launch', participants: [{ subjectType: 'user', subjectId: 'bob' }, { subjectType: 'user', subjectId: 'carol' }], instructions: '' } })).id
  await a.call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
  chatId = (await a.call(API.createChat, { body: { projectId, title: 'launch chat' } })).id
  roomId = (await a.call(API.openProjectRoom, { params: { id: projectId } })).id
  answerX = (await ask('alice', `plan\n${fake({ say: 'three options' })}`)).id
  answerW = (await ask('bob', `numbers\n${fake({ say: 'the total' })}`)).id
  setAnswerReads(db(), chatId, answerW, [{ c: ['bob'], s: [], x: 1 }])
  cardX = await send(answerX)
  // W reaches the room by bob, who sees it (the share's own checks decide the card; the comments follow the chat's rule)
  const w = await h.api('bob').call(API.shareAnswerToRoom, { params: { id: chatId, messageId: answerW }, body: { roomId, clientMessageId: cm() } })
  if (w.status !== 'sent') throw new Error(`W not sent: ${w.status}`)
  cardW = w.message.id
  openComment = (await comment('bob', `B안이 좋아요 ${OPEN}`, answerX)).id
  await comment('bob', `숫자 확인 ${HIDDEN}`, answerW)
  // erin: in the room, not in the project (she does not see the chat); carol: sees the chat, out of the room
  db().query('INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)').run(roomId, 'erin', new Date().toISOString())
  db().query("DELETE FROM room_members WHERE room_id = ? AND user_id = 'carol'").run(roomId)
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

describe('one conversation in two places', () => {
  test('both cards are comment threads; a plain shared chat\'s card would not be', () => {
    expect(commentsLinkOf(db(), cardX)).toEqual({ chatId, answerId: answerX })
    expect(commentsLinkOf(db(), cardW)).toEqual({ chatId, answerId: answerW })
  })
  test('a comment written in the chat is the card\'s thread for a viewer of both (alice): its count, write access', async () => {
    const m = (await card('alice', cardX))!
    expect(m.answerComments).toBe(true)
    expect(m.sharedFrom).toEqual({ chatId, messageId: answerX, comments: 'write' })
    expect(m.thread).toMatchObject({ replyCount: 1 })
    expect(m.thread!.repliers.map((u) => u.id)).toEqual(['bob'])
  })
  test('the room\'s own thread takes no reply (409 answer_comments); the room\'s box writes a comment through the chat', async () => {
    budget()
    const e = await errOf(h.api('alice').call(API.sendRoomMessage, { params: { id: roomId }, body: { body: 'room only', threadRootId: cardX, mentions: [], fileIds: [], clientMessageId: cm() } }))
    expect(e.status).toBe(409)
    expect(JSON.stringify(e.body)).toContain('answer_comments')
    const c = await comment('alice', '룸에서 남긴 댓글', answerX)
    expect(c.answerId).toBe(answerX)
    expect((await card('bob', cardX))!.thread).toMatchObject({ replyCount: 2 })
    const t = await h.api('alice').call(API.listRoomThread, { params: { id: roomId, messageId: cardX }, query: {} })
    expect(t.items).toEqual([])
  })
  test('the chat\'s chip: a member of the room gets the room\'s name and the card', async () => {
    expect((await answerOf('alice', answerX))!.roomThread).toEqual({ roomId, rootId: cardX, name: 'Launch' })
  })
})

describe('a room member who does not see the chat (erin)', () => {
  test('the card alone: no comment, no count, no chat id; the room\'s thread gives nothing; the chat is a 404', async () => {
    const text = await roomText('erin')
    const m = (JSON.parse(text).items as RoomMessage[]).find((x) => x.id === cardX)!
    expect(m.answerComments).toBe(true)
    expect(m.sharedFrom).toBeUndefined()
    expect(m.thread).toBeUndefined()
    expect(text).not.toContain(OPEN)
    expect(text).not.toContain(chatId)
    const thread = await (await h.req('erin', `/api/rooms/${roomId}/messages/${cardX}/thread`)).text()
    expect(thread).not.toContain(OPEN)
    expect((await h.req('erin', `/api/chats/${chatId}/people-messages`)).status).toBe(404)
    expect(JSON.stringify(ws.erin!.frames)).not.toContain(OPEN)
  })
})

describe('a chat viewer who is not in the room (carol)', () => {
  test('the comments in the chat as before; no room, no root', async () => {
    const x = (await answerOf('carol', answerX))!
    expect(x.comments).toMatchObject({ count: 2 })
    expect(x.roomThread).toBeUndefined()
    const text = await (await h.req('carol', `/api/chats/${chatId}/messages`)).text()
    expect(text).not.toContain(roomId)
    expect(text).not.toContain(cardX)
    expect((await h.req('carol', `/api/rooms/${roomId}/messages`)).status).toBe(404)
  })
})

describe('a withheld answer stays withheld in both places', () => {
  test('alice (W hidden from her, in the room): W\'s card has no comments for her, no count; the chat neither', async () => {
    const text = await roomText('alice')
    expect(text).not.toContain(HIDDEN)
    const m = (JSON.parse(text).items as RoomMessage[]).find((x) => x.id === cardW)
    if (m) {
      expect(m.sharedFrom?.comments).toBeUndefined()
      expect(m.thread).toBeUndefined()
    }
    expect(await (await h.req('alice', `/api/chats/${chatId}/people-messages`)).text()).not.toContain(HIDDEN)
    expect(JSON.stringify(ws.alice!.frames)).not.toContain(HIDDEN)
    expect(JSON.stringify(ws.carol!.frames)).not.toContain(HIDDEN)
  })
  test('bob (W is his): the comment and the count, in both places', async () => {
    expect((await card('bob', cardW))!.thread).toMatchObject({ replyCount: 1 })
    expect(await (await h.req('bob', `/api/chats/${chatId}/people-messages`)).text()).toContain(HIDDEN)
  })
})

describe('Trina reads only what everyone in the chat sees', () => {
  test('alice\'s turn: X\'s comments as comments, never W\'s, never a room thread block', async () => {
    const got = (await ask('alice', `댓글에서 뭐라고 했어?\n${fake({ echo: 'message' })}`)).text
    expect(got).toContain(OPEN)
    expect(got).not.toContain(HIDDEN)
    expect(got).not.toContain('<room_threads>')
  })
  test('bob\'s turn (W is his): still not W\'s comment, since alice and carol see the chat', async () => {
    const got = (await ask('bob', `정리해 줘\n${fake({ echo: 'message' })}`)).text
    expect(got).not.toContain(HIDDEN)
    expect(got).not.toContain('<room_threads>')
  })
})

describe('the security review of #1368', () => {
  test('the card\'s own room.message event already carries the link: bob\'s says its thread is the comments', () => {
    const ev = ws.bob!.frames.find((f) => f.type === 'room.message' && f.data.message.id === cardX)
    const m = ev?.type === 'room.message' ? ev.data.message : undefined
    expect(m?.answerComments).toBe(true)
    expect(m?.sharedFrom?.comments).toBe('write')
    // (erin was put in the room after the cards went: her view of the card is checked above, through the room's messages)
  })
  test('a refused room reply says why, in words', async () => {
    budget()
    const e = await errOf(h.api('bob').call(API.sendRoomMessage, { params: { id: roomId }, body: { body: 'x', threadRootId: cardX, mentions: [], fileIds: [], clientMessageId: cm() } }))
    const said = JSON.stringify(e.body)
    expect(['ko', 'en', 'id', 'ja', 'es', 'zh'].some((l) => said.includes(tr('roomAnswerComments', l as 'en')))).toBe(true)
  })
  test('a comment added: the card\'s new count to those who may read it (bob), nothing to erin', async () => {
    for (const u of Object.values(ws)) u.frames.length = 0
    await comment('alice', '하나 더', answerX)
    const got = await ws.bob!.next('room.thread', (f) => f.data.rootId === cardX, 10_000)
    expect(got.data.thread?.replyCount).toBeGreaterThan(0)
    expect(ws.erin!.frames.some((f) => f.type === 'room.thread' && f.data.rootId === cardX)).toBe(false)
    expect(ws.carol!.frames.some((f) => f.type === 'room.thread')).toBe(false)
  })
  test('room_read: no comment count as a reply count; it says the talk is in the chat', () => {
    const text = readRoom(db(), 'alice', 'UTC', { room: roomId }).text
    const at = text.indexOf(`id="${cardX}"`)
    expect(at).toBeGreaterThan(-1)
    const block = text.slice(at, text.indexOf('</room_message>', at))
    expect(block).toContain('in the comments under it in its chat')
    expect(block).not.toMatch(/\[thread: \d+ repl/)
  })
  test('a card sent while the chat was not shared with the project, with a room reply: a room thread everywhere', async () => {
    const answerY = (await ask('alice', `another\n${fake({ say: 'option D' })}`)).id
    const was = (db().query('SELECT shared_at FROM chats WHERE id = ?').get(chatId) as { shared_at: string }).shared_at
    db().query('UPDATE chats SET shared_at = NULL WHERE id = ?').run(chatId)
    let cardY = ''
    try {
      cardY = await send(answerY)
      budget()
      await h.api('alice').call(API.sendRoomMessage, { params: { id: roomId }, body: { body: 'ROOM-REPLY-OLD', threadRootId: cardY, mentions: [], fileIds: [], clientMessageId: cm() } })
    } finally { db().query('UPDATE chats SET shared_at = ? WHERE id = ?').run(was, chatId) }
    // shared with the project again: still its own room thread, in the panel, room_read and the counts alike
    expect(commentsLinkOf(db(), cardY)).toBeNull()
    const m = (await card('alice', cardY))!
    expect(m.answerComments).toBeUndefined()
    expect(m.thread).toMatchObject({ replyCount: 1 })
    const t = await h.api('alice').call(API.listRoomThread, { params: { id: roomId, messageId: cardY }, query: {} })
    expect(t.items.map((x) => x.body)).toEqual(['ROOM-REPLY-OLD'])
    const text = readRoom(db(), 'alice', 'UTC', { room: roomId }).text
    const at = text.indexOf(`id="${cardY}"`)
    expect(text.slice(at, text.indexOf('</room_message>', at))).toMatch(/\[thread: 1 reply/)
    // and the room thread keeps taking replies; no chip in the chat
    budget()
    await h.api('bob').call(API.sendRoomMessage, { params: { id: roomId }, body: { body: '네', threadRootId: cardY, mentions: [], fileIds: [], clientMessageId: cm() } })
    expect((await answerOf('alice', answerY))!.roomThread).toBeUndefined()
  })
})

describe('deletes and removals clean up in both places', () => {
  test('a deleted comment: the room\'s count drops with the chat\'s', async () => {
    await h.api('bob').call(API.deletePeopleMessage, { params: { id: chatId, messageId: openComment } })
    // (three comments under X by now: bob's, alice's from the room, alice's "하나 더"; bob's deleted)
    expect((await card('alice', cardX))!.thread).toMatchObject({ replyCount: 2 })
    expect((await answerOf('alice', answerX))!.comments).toMatchObject({ count: 2 })
    expect(await roomText('alice')).not.toContain(OPEN)
  })
  test('a deleted card: the chat\'s chip goes', async () => {
    const extra = await send(answerX)
    expect((await answerOf('alice', answerX))!.roomThread?.rootId).toBe(extra)
    await h.api('alice').call(API.deleteRoomMessage, { params: { id: roomId, messageId: extra } })
    expect((await answerOf('alice', answerX))!.roomThread?.rootId).toBe(cardX)
  })
  test('the chat purged: the link is cleared, the card is a plain card for everyone', async () => {
    db().query('DELETE FROM chats WHERE id = ?').run(chatId)
    expect(commentsLinkOf(db(), cardX)).toBeNull()
    for (const u of ['alice', 'bob', 'erin']) {
      const text = await roomText(u)
      expect(text).not.toContain(chatId)
      const m = (JSON.parse(text).items as RoomMessage[]).find((x) => x.id === cardX)!
      expect(m.answerComments).toBeUndefined()
    }
  })
})
