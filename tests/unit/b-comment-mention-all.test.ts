// "@전체" (@everyone) in a shared chat's comments (docs/decisions/20261221-comment-mention-everyone.md;
// server/src/chat/people-messages.ts mentionAllOf). alice (member) makes a chat and shares it with bob and carol; erin
// never sees it. Covered: GET …/mention-people says who may use it; a comment with mentionsAll tells everyone who sees
// the chat as a mention (never the writer, never erin), with the text's word required (400); the mark on the comment,
// kept by an edit only while the word stays, never added by one, gone with a delete; a chat every active member sees
// takes it only from an owner or admin (403 chat_mention_all), as the rooms' everyone room.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type ApiError } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { roomsOf } from '../../server/src/rooms/service'

setDefaultTimeout(120_000)
const cm = () => 'cm-' + crypto.randomUUID()
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }

let h: Harness
let chatId: string
const db = () => h.ctx.db
type Sub = { subjectType: 'user' | 'group'; subjectId: string }
async function shareWith(id: string, subjects: Sub[]) {
  const put = (confirmKey?: string) => h.api('alice').call(API.putChatAudience, { params: { id }, body: { subjects, ...(confirmKey ? { confirmKey } : {}) } })
  let r = await put()
  if (r.status === 'confirm') r = await put(r.confirmKey)
  expect(r.status).toBe('saved')
}
const post = (user: string, content: string, o: { chat?: string; mentions?: string[]; mentionsAll?: boolean } = {}) => {
  ;(roomsOf(h.ctx) as unknown as { sendBudget: Map<string, unknown> }).sendBudget.clear()
  return h.api(user).call(API.sendPeopleMessage, { params: { id: o.chat ?? chatId }, body: { content, clientId: cm(), ...(o.mentions ? { mentions: o.mentions } : {}), ...(o.mentionsAll ? { mentionsAll: true } : {}) } })
}
const notice = (u: string, id: string) => db().query('SELECT mention FROM chat_people_notices WHERE user_id = ? AND source_id = ?').get(u, id) as { mention: number } | null
const offer = async (user: string, chat = chatId) => h.api(user).call(API.chatMentionPeople, { params: { id: chat } })

beforeAll(async () => {
  h = await startHarness({ name: 'b-comment-mention-all' })
  chatId = (await h.api('alice').call(API.createChat, { body: {} })).id
  await shareWith(chatId, [{ subjectType: 'user', subjectId: 'bob' }, { subjectType: 'user', subjectId: 'carol' }])
})
afterAll(async () => { await h.close() })

describe('@전체 in a shared chat', () => {
  test('mention-people offers it to whoever sees a chat that is not the whole team', async () => {
    expect((await offer('alice')).everyone).toBe(true)
    expect((await offer('bob')).everyone).toBe(true)
  })

  test('a comment with mentionsAll tells everyone who sees the chat as a mention, never the writer or an outsider', async () => {
    const m = await post('bob', '@everyone lunch at noon?', { mentionsAll: true })
    expect(m.mentionsAll).toBe(true)
    // the stored mentions stay the picked people (none here)
    expect(m.mentions).toEqual([])
    expect(notice('alice', m.id)?.mention).toBe(1)
    expect(notice('carol', m.id)?.mention).toBe(1)
    expect(notice('bob', m.id)).toBeNull()
    expect(notice('erin', m.id)).toBeNull()
    // every viewer reads the mark
    const seen = (await h.api('carol').call(API.listPeopleMessages, { params: { id: chatId }, query: {} })).items.find((x) => x.id === m.id)
    expect(seen?.mentionsAll).toBe(true)
    // a plain comment: plain notices, no mark
    const p = await post('bob', 'plain words')
    expect(p.mentionsAll).toBeUndefined()
    expect(notice('alice', p.id)?.mention).toBe(0)
    // each language's word counts (Korean here)
    const ko = await post('carol', '@전체 확인해 주세요', { mentionsAll: true })
    expect(ko.mentionsAll).toBe(true)
    expect(notice('bob', ko.id)?.mention).toBe(1)
  })

  test('the text must show the word', async () => {
    const e = await errOf(post('bob', 'no word here', { mentionsAll: true }))
    expect(e.status).toBe(400)
    // inside a word it is no mention
    expect((await errOf(post('bob', 'mail@everyone.com', { mentionsAll: true }))).status).toBe(400)
  })

  test('an edit keeps the mark only while the word stays and never adds it; a delete takes it', async () => {
    const m = await post('bob', '@everyone draft is up', { mentionsAll: true })
    const kept = await h.api('bob').call(API.editPeopleMessage, { params: { id: chatId, messageId: m.id }, body: { content: '@everyone the draft is up' } })
    expect(kept.mentionsAll).toBe(true)
    const gone = await h.api('bob').call(API.editPeopleMessage, { params: { id: chatId, messageId: m.id }, body: { content: 'the draft is up' } })
    expect(gone.mentionsAll).toBeUndefined()
    const back = await h.api('bob').call(API.editPeopleMessage, { params: { id: chatId, messageId: m.id }, body: { content: '@everyone again' } })
    expect(back.mentionsAll).toBeUndefined()
    const p = await post('bob', '@everyone bye', { mentionsAll: true })
    await h.api('bob').call(API.deletePeopleMessage, { params: { id: chatId, messageId: p.id } })
    expect((db().query('SELECT mentions_all FROM chat_people_messages WHERE id = ?').get(p.id) as { mentions_all: number }).mentions_all).toBe(0)
  })

  test('a chat the whole team sees: only an owner or admin may use it (the everyone room rule)', async () => {
    const all = (await h.api('alice').call(API.createChat, { body: {} })).id
    const everyone = (db().query("SELECT id FROM users WHERE status = 'active' AND deleted_at IS NULL AND guest = 0 AND id <> 'alice'").all() as { id: string }[]).map((r) => r.id)
    await shareWith(all, everyone.map((id) => ({ subjectType: 'user' as const, subjectId: id })))
    // alice and bob are members: not offered, refused
    expect((await offer('alice', all)).everyone).toBeUndefined()
    expect((await offer('bob', all)).everyone).toBeUndefined()
    const e = await errOf(post('bob', '@everyone hi', { chat: all, mentionsAll: true }))
    expect([e.status, e.body.params?.reason]).toEqual([403, 'chat_mention_all'])
    // a single mention still works there
    const one = await post('bob', '@Alice Kim hi', { chat: all, mentions: ['alice'] })
    expect(one.mentions).toEqual(['alice'])
    // carol is an admin: offered, and her comment tells everyone else
    expect((await offer('carol', all)).everyone).toBe(true)
    const m = await post('carol', '@everyone all hands at 3', { chat: all, mentionsAll: true })
    expect(m.mentionsAll).toBe(true)
    for (const id of everyone.filter((x) => x !== 'carol').concat('alice')) expect(notice(id, m.id)?.mention).toBe(1)
    expect(notice('carol', m.id)).toBeNull()
  })
})
