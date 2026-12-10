// Threads on AI answers (docs/decisions/20261116-chat-answer-threads.md) and guests (docs/DECISIONS.md "Guests: only
// what they were invited to"): the four thread endpoints are on the guest allow-list on purpose, and the thread's gate
// (chat/threads.ts threadAccess → chatFor) is the real check. A real guest in a team project replies under an answer of
// their own shared chat there (201, never 403), and gets the 404 of a missing chat for a member's shared chat of the
// same project. Answers are written straight into the database (no engine in this harness).
//
// 2026-12-10: threads are read-only (docs/decisions/20261210-shared-chat-group-chat.md "Rule, replies", superseding
// 20261116-chat-answer-threads.md and 20261118-chat-thread-mentions.md): a guest's send in their own shared chat is 409
// threads_closed (the gate first: a member's chat is still the 404), and the page carries no people to mention. Old
// replies are seeded as an older build kept them (tests/lib/thread-seed.ts): the guest still reads and deletes them.
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import { uuidv7 } from '@mycel/shared/api'
import { addMember, harness, withOwner, type Harness } from './a-lib'
import { addGuest } from './guest-lib'
import { seedReply } from '../lib/thread-seed'

setDefaultTimeout(60_000)
let h: Harness
afterEach(async () => { await h?.close() })

/** a question and a finished answer in `chatId`, as a turn would leave them */
function answered(chatId: string, by: string): string {
  const q = uuidv7(), a = uuidv7(), at = new Date().toISOString()
  h.ctx.db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status, created_at) VALUES (?, ?, 'user', ?, 'Which seal?', 'done', ?)").run(q, chatId, by, at)
  h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, content, status, created_at) VALUES (?, ?, ?, 'assistant', 'The corporate seal.', 'done', ?)").run(a, chatId, q, at)
  h.ctx.db.query('UPDATE chats SET active_leaf_id = ? WHERE id = ?').run(a, chatId)
  return a
}

const count = (chatId: string) => (h.ctx.db.query('SELECT COUNT(*) AS n FROM chat_thread_replies WHERE chat_id = ?').get(chatId) as { n: number }).n

test('a guest\'s send in their own shared chat is 409 threads_closed; they read and delete old replies there; a member\'s shared chat is the 404 of a missing chat', async () => {
  h = await harness('a-guests-chat-threads')
  const owner = await withOwner(h)
  const mia = await addMember(h, owner, { username: 'mia' })
  const project = await mia.client.call('POST', '/api/projects', { name: 'Quote', participants: [] })
  const g = await addGuest(h, mia.client, { username: 'gus', place: { kind: 'project', id: project.id } })
  const own = await g.client.call('POST', '/api/chats', { projectId: project.id })
  expect(own.shared).toBeTruthy()
  const ownAnswer = answered(own.id, g.id)
  // past the gate (never 403 or 404), then refused like anyone's, with nothing kept
  const post = await g.client.try('POST', `/api/chats/${own.id}/messages/${ownAnswer}/thread`, { text: 'Seal, please.', clientId: 'cid-guest-0001' })
  expect([post.status, post.body?.error?.params?.reason]).toEqual([409, 'threads_closed'])
  expect(count(own.id)).toBe(0)
  // an old reply of the guest's: they read it, with no reply box
  const old = seedReply(h.ctx.db, { chatId: own.id, rootId: ownAnswer, authorId: g.id, content: 'Seal, please.' })
  const list = await g.client.try('GET', `/api/chats/${own.id}/messages/${ownAnswer}/thread`)
  expect(list.status).toBe(200)
  expect(list.body.replies.map((r: { id: string; content: string; canDelete: boolean }) => [r.id, r.content, r.canDelete])).toEqual([[old.id, 'Seal, please.', true]])
  expect([list.body.canReply, 'people' in list.body]).toEqual([false, false])
  // the project's member sees the guest's chat and its thread (owner decision 2026-11-14)
  expect((await mia.client.try('GET', `/api/chats/${own.id}/messages/${ownAnswer}/thread`)).status).toBe(200)
  // the guest marks it read and deletes their own old reply
  expect((await g.client.try('POST', `/api/chats/${own.id}/messages/${ownAnswer}/thread/read`, { upTo: old.id })).status).toBeLessThan(300)
  expect((await g.client.try('DELETE', `/api/chats/${own.id}/thread-replies/${old.id}`)).status).toBeLessThan(300)
  expect(count(own.id)).toBe(0)
  // mia's own shared chat of the same project: never the guest's (the one 404 of a missing chat, for every route)
  const hers = await mia.client.call('POST', '/api/chats', { projectId: project.id })
  const herAnswer = answered(hers.id, mia.id)
  const reply = seedReply(h.ctx.db, { chatId: hers.id, rootId: herAnswer, authorId: mia.id, content: 'members only' })
  for (const [m, p, body] of [
    ['GET', `/api/chats/${hers.id}/messages/${herAnswer}/thread`, undefined],
    ['POST', `/api/chats/${hers.id}/messages/${herAnswer}/thread`, { text: 'x', clientId: 'cid-guest-0002' }],
    ['POST', `/api/chats/${hers.id}/messages/${herAnswer}/thread/read`, { upTo: reply.id }],
    ['DELETE', `/api/chats/${hers.id}/thread-replies/${reply.id}`, undefined],
    // her reply's id under the guest's own chat: no way in either
    ['DELETE', `/api/chats/${own.id}/thread-replies/${reply.id}`, undefined],
  ] as const) {
    const r = await g.client.try(m, p, body)
    expect(`${m} ${p} ${r.status}`).toBe(`${m} ${p} 404`)
    expect(JSON.stringify(r.body ?? {})).not.toContain('members only')
  }
  expect(count(hers.id)).toBe(1)
})

test('mentions and guests: no page offers people; a send mentioning a guest is threads_closed; an old mention of the guest reads as kept', async () => {
  h = await harness('a-guests-chat-thread-mentions')
  const owner = await withOwner(h)
  const mia = await addMember(h, owner, { username: 'mia' })
  const project = await mia.client.call('POST', '/api/projects', { name: 'Quote', participants: [] })
  const g = await addGuest(h, mia.client, { username: 'gus', place: { kind: 'project', id: project.id } })
  // mia's own shared chat of the project (the guest does not see it) and the guest's own chat there
  const hers = await mia.client.call('POST', '/api/chats', { projectId: project.id })
  const herAnswer = answered(hers.id, mia.id)
  const own = await g.client.call('POST', '/api/chats', { projectId: project.id })
  const ownAnswer = answered(own.id, g.id)
  for (const [chat, root] of [[hers.id, herAnswer], [own.id, ownAnswer]] as const) {
    expect('people' in (await mia.client.call('GET', `/api/chats/${chat}/messages/${root}/thread`))).toBe(false)
    const r = await mia.client.try('POST', `/api/chats/${chat}/messages/${root}/thread`, { text: '@gus look', clientId: `cid-mia-${chat}`, mentions: [g.id] })
    expect([r.status, r.body?.error?.params?.reason]).toEqual([409, 'threads_closed'])
  }
  expect(count(hers.id) + count(own.id)).toBe(0)
  expect(h.ctx.db.query('SELECT 1 FROM chat_thread_notices WHERE user_id = ?').get(g.id)).toBeNull()
  // an old reply of mia's that mentioned the guest in the guest's own chat: the guest reads it with its mention
  seedReply(h.ctx.db, { chatId: own.id, rootId: ownAnswer, authorId: mia.id, content: '@gus ok', mentions: [g.id] })
  const asGuest = await g.client.call('GET', `/api/chats/${own.id}/messages/${ownAnswer}/thread`)
  expect(asGuest.replies.map((r: { mentions: string[] }) => r.mentions)).toEqual([[g.id]])
  expect('people' in asGuest).toBe(false)
})
