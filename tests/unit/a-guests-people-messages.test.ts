// Guests in a shared chat that is a group chat (docs/decisions/20261210-shared-chat-group-chat.md "Rule, guests"): a
// guest who sees a shared chat writes people messages there; to Trina only while their AI is on (403 guest_ai_off, and
// nothing saved: a send, a regenerate, an edit, a card answer that starts the next turn). The people routes are on the guest allow-list on purpose; chatFor is the real check, so a member's
// shared chat of the same project is the 404 of a missing chat for them. (No engine in this harness.)
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, harness, withOwner, type Harness } from './a-lib'
import { addGuest } from './guest-lib'

setDefaultTimeout(60_000)
let h: Harness
afterEach(async () => { await h?.close() })

test('a guest writes to the people of their own shared chat, asks Trina only with an AI; a member\'s chat is the 404', async () => {
  h = await harness('a-guests-people-messages')
  const owner = await withOwner(h)
  const mia = await addMember(h, owner, { username: 'mia' })
  const project = await mia.client.call('POST', '/api/projects', { name: 'Quote', participants: [] })
  const g = await addGuest(h, mia.client, { username: 'gus', place: { kind: 'project', id: project.id } })
  const own = await g.client.call('POST', '/api/chats', { projectId: project.id })
  expect(own.shared).toBeTruthy()

  // people messages: 201, seen by the project's member, who answers there too
  const p = await g.client.try('POST', `/api/chats/${own.id}/people-messages`, { content: 'Which seal do we use?', clientId: 'cid-guest-p001' })
  expect(p.status).toBe(201)
  expect(p.body).toMatchObject({ author: { id: g.id }, content: 'Which seal do we use?', canEdit: true, canDelete: true })
  const back = await mia.client.try('POST', `/api/chats/${own.id}/people-messages`, { content: 'The corporate one.', clientId: 'cid-mia-p001', mentions: [g.id], replyTo: { kind: 'people', id: p.body.id } })
  expect(back.status).toBe(201)
  // the guest made the chat: a mention of them is kept
  expect(back.body.mentions).toEqual([g.id])
  const list = await g.client.try('GET', `/api/chats/${own.id}/people-messages`)
  expect(list.status).toBe(200)
  expect(list.body.items.map((x: { content: string }) => x.content)).toEqual(['Which seal do we use?', 'The corporate one.'])
  expect((await g.client.try('GET', `/api/chats/${own.id}/mention-people`)).body.people.map((x: { id: string }) => x.id)).toContain(mia.id)

  // to Trina: refused while their AI is off (the default for a guest without a team connection), nothing saved
  const ask = await g.client.try('POST', `/api/chats/${own.id}/messages`, { content: 'Trina, which seal?', clientMessageId: 'cm-guest-0001', attachmentIds: [] })
  expect(ask.status).toBe(403)
  expect(ask.body.error.params.reason).toBe('guest_ai_off')
  expect(h.ctx.db.query('SELECT COUNT(*) n FROM messages WHERE chat_id = ?').get(own.id)).toEqual({ n: 0 })

  // what they asked while their AI was on (rows straight in the tables): a regenerate, an edit and an answer to the
  // card that waits there are refused the same way now, before anything is stored
  const db = h.ctx.db
  const q = crypto.randomUUID(), a = crypto.randomUUID(), t = crypto.randomUUID(), req = 'req-guest-0001', at = new Date().toISOString()
  db.query("INSERT INTO messages (id, chat_id, parent_id, role, author_id, content, created_at) VALUES (?, ?, NULL, 'user', ?, 'which seal?', ?)").run(q, own.id, g.id, at)
  db.query("INSERT INTO turns (id, chat_id, user_id, engine, status, started_at) VALUES (?, ?, ?, 'claude', 'done', ?)").run(t, own.id, g.id, at)
  db.query("INSERT INTO messages (id, chat_id, parent_id, role, content, status, turn_id, created_at) VALUES (?, ?, ?, 'assistant', 'Which one?', 'done', ?, ?)").run(a, own.id, q, t, at)
  db.query('INSERT INTO open_questions (request_id, chat_id, message_id, turn_id, user_id, request, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(req, own.id, a, t, g.id, JSON.stringify({ kind: 'ask_user', requestId: req, question: 'Which seal?', options: [{ label: 'Corporate' }] }), at)
  const counts = () => ({ messages: db.query('SELECT COUNT(*) n FROM messages WHERE chat_id = ?').get(own.id), turns: db.query('SELECT COUNT(*) n FROM turns WHERE chat_id = ?').get(own.id), open: db.query('SELECT COUNT(*) n FROM open_questions WHERE request_id = ? AND answer IS NULL').get(req) })
  const before = counts()
  for (const [path, body] of [
    [`/api/chats/${own.id}/messages/${a}/regenerate`, {}],
    [`/api/chats/${own.id}/messages/${q}/edit`, { content: 'which seal now?', clientMessageId: 'cm-guest-0002', attachmentIds: [] }],
    [`/api/turns/${t}/answer`, { kind: 'ask_user', requestId: req, answer: 'Corporate' }],
  ] as const) {
    const r = await g.client.try('POST', path, body)
    expect(r.status).toBe(403)
    expect(r.body.error.params.reason).toBe('guest_ai_off')
  }
  expect(counts()).toEqual(before)

  // mia's own shared chat of the project: never the guest's (the one 404 of a missing chat, on every people route)
  const hers = await mia.client.call('POST', '/api/chats', { projectId: project.id })
  for (const [method, path, body] of [
    ['GET', `/api/chats/${hers.id}/people-messages`, undefined],
    ['POST', `/api/chats/${hers.id}/people-messages`, { content: 'x', clientId: 'cid-guest-p002' }],
    ['GET', `/api/chats/${hers.id}/mention-people`, undefined],
    ['PUT', `/api/chats/${hers.id}/notify-level`, { level: 'off' }],
  ] as const) expect((await g.client.try(method, path, body)).status).toBe(404)
})
