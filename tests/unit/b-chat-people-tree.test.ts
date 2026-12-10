// People messages live in their own table (docs/decisions/20261210-shared-chat-group-chat.md "Rule, people messages",
// migration 484): no query of the conversation tree can take one for a question. They never appear in `children`,
// `siblingIds`, a message's versions, an Edit's siblings or `pathTo`, never move the active branch or a send's parent,
// and an edit or a regenerate never hides them (they are merged by time, outside the tree).
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'

setDefaultTimeout(90_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()

let h: Harness
const ws: Record<string, TestSocket> = {}
let chatId: string
async function ask(user: string, content: string) {
  const s = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  await ws[user]!.next('message.done', (f) => f.data.messageId === s.assistantMessage.id, 30_000)
  return s
}
const post = (user: string, content: string) => h.api(user).call(API.sendPeopleMessage, { params: { id: chatId }, body: { content, clientId: cm() } })

beforeAll(async () => {
  h = await startHarness({ name: 'b-chat-people-tree', stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'bob']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  chatId = (await h.api('alice').call(API.createChat, { body: {} })).id
  await ask('alice', 'first\n' + fake({ say: 'one' }))
  let r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects: [{ subjectType: 'user', subjectId: 'bob' }] } })
  if (r.status === 'confirm') r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects: [{ subjectType: 'user', subjectId: 'bob' }], confirmKey: r.confirmKey } })
  expect(r.status).toBe('saved')
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

test('people messages are never a node of the conversation tree, whatever happens to it', async () => {
  const store = h.rt().store
  const leafBefore = (h.ctx.db.query('SELECT active_leaf_id AS l FROM chats WHERE id = ?').get(chatId) as { l: string }).l
  const p1 = await post('bob', 'between one and two')
  const p2 = await post('alice', 'a note to bob')
  const pids = new Set([p1.id, p2.id])
  // nothing moved: the active branch, and a send's default parent with it
  expect((h.ctx.db.query('SELECT active_leaf_id AS l FROM chats WHERE id = ?').get(chatId) as { l: string }).l).toBe(leafBefore)
  const second = await ask('bob', 'second\n' + fake({ say: 'two' }))
  expect(second.userMessage!.parentId).toBe(leafBefore)
  // an Edit of the first question makes a second version: the versions and its siblings are messages only
  const firstQ = store.pathTo(second.assistantMessage.id)[0]!
  const edited = await h.api('alice').call(API.editMessage, { params: { id: chatId, messageId: firstQ.id }, body: { content: 'first, edited\n' + fake({ say: 'one again' }), attachmentIds: [], clientMessageId: cm() } })
  await ws.alice!.next('message.done', (f) => f.data.messageId === edited.assistantMessage.id, 30_000)
  // a regenerate of the newest answer
  const regen = await h.api('alice').call(API.regenerate, { params: { id: chatId, messageId: edited.assistantMessage.id }, body: {} })
  await ws.alice!.next('message.done', (f) => f.data.messageId === regen.assistantMessage.id, 30_000)
  await post('bob', 'after the edit')

  const all = h.ctx.db.query('SELECT id, parent_id FROM messages WHERE chat_id = ?').all(chatId) as { id: string; parent_id: string | null }[]
  const ids = new Set(all.map((m) => m.id))
  for (const m of all) {
    const row = store.messageRow(m.id)!
    for (const c of store.children(chatId, m.id)) expect(pids.has(c.id)).toBe(false)
    for (const s of store.siblingIds(row)) expect(ids.has(s)).toBe(true)
    for (const x of store.pathTo(m.id)) expect(ids.has(x.id)).toBe(true)
    expect(m.parent_id === null || ids.has(m.parent_id)).toBe(true)
  }
  for (const c of store.children(chatId, null)) expect(ids.has(c.id)).toBe(true)
  // the page of messages and every version's branch: messages only; the people messages are their own list, all there
  const page = await h.api('bob').call(API.listMessages, { params: { id: chatId }, query: {} })
  for (const m of page.items) { expect(pids.has(m.id)).toBe(false); for (const s of m.branch.siblingIds) expect(ids.has(s)).toBe(true) }
  const people = (await h.api('bob').call(API.listPeopleMessages, { params: { id: chatId }, query: {} })).items.map((x) => x.content)
  expect(people).toEqual(['between one and two', 'a note to bob', 'after the edit'])
  // and no people message id is ever a message row
  for (const p of pids) expect(store.messageRow(p)).toBeNull()
})
