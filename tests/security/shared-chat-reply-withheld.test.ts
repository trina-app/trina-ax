// A quote-reply never carries an answer to someone it is hidden from (docs/decisions/20261210-shared-chat-group-chat.md
// "Rule, replies"; server/src/chat/reply-quote.ts): the quote is rendered at read time from the quoted row with each
// viewer's hidden-answer check, never copied. bob's answer A is hidden from alice and carol (its record says they did not
// see what it used); bob quotes it in a people message (mentioning carol) and in a message to Trina. carol
// gets "An answer you can't see" and never its text in the page, the API, realtime, search, the 알림 row, the push and
// desktop notice preview, an export and her Trina's input; a deleted original reads "deleted"; a reply to another chat's
// message or to one the sender cannot see is refused.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type ApiError } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { setAnswerReads } from '../../server/src/chat/shared-answers'
import { chatMessageLabel } from '../../server/src/chat/message-notices'
import { ownChats } from '../../server/src/system/export'
import { roomsOf } from '../../server/src/rooms/service'

setDefaultTimeout(120_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }
const CANARY = 'WITHHELD-CANARY-991'
const HIDDEN = "An answer you can't see"

let h: Harness
const ws: Record<string, TestSocket> = {}
let chatId: string, answerId: string, peopleReplyId: string, trinaReplyId: string
const db = () => h.ctx.db
async function ask(user: string, content: string, replyTo?: { kind: 'message' | 'people'; id: string }) {
  const started = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [], ...(replyTo ? { replyTo } : {}) } })
  const done = await ws[user]!.next('message.done', (f) => f.data.messageId === started.assistantMessage.id, 30_000)
  return { started, text: done.data.message.content }
}

beforeAll(async () => {
  h = await startHarness({ name: 'sec-shared-chat-reply-withheld', stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'bob', 'carol']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  chatId = (await h.api('alice').call(API.createChat, { body: {} })).id
  const subjects = [{ subjectType: 'user' as const, subjectId: 'bob' }, { subjectType: 'user' as const, subjectId: 'carol' }]
  await ask('alice', `hello\n${fake({ say: 'hi' })}`)
  let r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects } })
  if (r.status === 'confirm') r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects, confirmKey: r.confirmKey } })
  expect(r.status).toBe('saved')
  // bob's answer A used something only he may see: hidden from alice and carol (never from its asker)
  const a = await ask('bob', `numbers\n${fake({ say: 'the total' })}`)
  answerId = a.started.assistantMessage.id
  // (its text set here: the question's own words name what the fake engine says, and the question is not hidden)
  db().query('UPDATE messages SET content = ? WHERE id = ?').run(`The total is ${CANARY}.`, answerId)
  setAnswerReads(db(), chatId, answerId, [{ c: ['bob'], s: [], x: 1 }])
  ;(roomsOf(h.ctx) as unknown as { sendBudget: Map<string, unknown> }).sendBudget.clear()
  const p = await h.api('bob').call(API.sendPeopleMessage, { params: { id: chatId }, body: { content: '@carol see this one', clientId: cm(), mentions: ['carol'], replyTo: { kind: 'message', id: answerId } } })
  peopleReplyId = p.id
  expect(p.replyTo).toMatchObject({ kind: 'message', ai: true })
  expect(p.replyTo!.text).toContain(CANARY)
  const t = await ask('bob', `is it right?\n${fake({ say: 'checked' })}`, { kind: 'message', id: answerId })
  trinaReplyId = t.started.userMessage!.id
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

describe('carol, from whom the answer is hidden', () => {
  test('the page and the API: the quote says it is hidden, nothing of it', async () => {
    const people = await h.api('carol').call(API.listPeopleMessages, { params: { id: chatId }, query: {} })
    expect(people.items.find((x) => x.id === peopleReplyId)!.replyTo).toEqual({ kind: 'message', id: answerId, author: null, ai: true, text: '', withheld: true })
    expect(JSON.stringify(people)).not.toContain(CANARY)
    const msgs = await h.api('carol').call(API.listMessages, { params: { id: chatId }, query: {} })
    expect(msgs.items.find((m) => m.id === trinaReplyId)!.replyTo).toMatchObject({ withheld: true, text: '' })
    expect(JSON.stringify(msgs)).not.toContain(CANARY)
    // bob, who sees it, gets its text
    const bob = await h.api('bob').call(API.listPeopleMessages, { params: { id: chatId }, query: {} })
    expect(bob.items.find((x) => x.id === peopleReplyId)!.replyTo!.text).toContain(CANARY)
  })

  test('realtime, search and the 알림 row carry nothing of it', async () => {
    expect(JSON.stringify(ws.carol!.frames)).not.toContain(CANARY)
    const found = await h.api('carol').call(API.listChats, { query: { q: CANARY } })
    expect(found.items.some((c) => c.id === chatId)).toBe(false)
    const inbox = await h.api('carol').call(API.listNotifications, { query: {} })
    expect(inbox.items.some((i) => i.code === 'chat.message')).toBe(true)
    expect(JSON.stringify(inbox)).not.toContain(CANARY)
  })

  test('the push and desktop notice preview: "An answer you can\'t see" in her words, never the text', () => {
    const n = db().query('SELECT id FROM chat_people_notices WHERE user_id = ? AND source_id = ?').get('carol', peopleReplyId) as { id: string }
    const label = chatMessageLabel(h.ctx, n.id, 'en', true)!
    expect(label.body).toContain(HIDDEN)
    expect(label.body).not.toContain(CANARY)
    expect(chatMessageLabel(h.ctx, n.id, 'ko', true)!.body).toContain('볼 수 없는 답변')
  })

  test('the export of the chat\'s creator, from whom it is hidden too, says it is hidden', () => {
    // alice made the chat and exports it; A is hidden from her (the export's own withheld rule: chat/shared-answers.ts)
    const out = [...ownChats(db(), { ownerId: 'alice', sharedVisible: () => true, sharedWithheld: () => new Set([answerId]), locale: 'en' })].find((x) => x.chat.id === chatId)!
    const reply = out.msgs.find((m) => m.id === peopleReplyId)!
    expect(reply.content).toContain(HIDDEN)
    expect(reply.content).not.toContain(CANARY)
  })

  test('her Trina\'s input: the quote is the hidden-answer line, never the text', async () => {
    const r = await ask('carol', `what did bob ask?\n${fake({ echo: 'system' })}`)
    expect(r.text).not.toContain(CANARY)
    expect(r.text).toContain('the person asking you now cannot see')
    const m = await ask('carol', `again\n${fake({ echo: 'message' })}`)
    expect(m.text).not.toContain(CANARY)
  })

  test('she cannot quote it, nor another chat\'s message', async () => {
    expect((await errOf(h.api('carol').call(API.sendPeopleMessage, { params: { id: chatId }, body: { content: 'x', clientId: cm(), replyTo: { kind: 'message', id: answerId } } }))).body.params?.reason).toBe('reply_not_found')
    const other = await h.api('carol').call(API.createChat, { body: {} })
    const s = await h.api('carol').call(API.sendMessage, { params: { id: other.id }, body: { content: `mine\n${fake({ say: 'ok' })}`, clientMessageId: cm(), attachmentIds: [] } })
    await ws.carol!.next('message.done', (f) => f.data.messageId === s.assistantMessage.id, 30_000)
    expect((await errOf(h.api('carol').call(API.sendPeopleMessage, { params: { id: chatId }, body: { content: 'x', clientId: cm(), replyTo: { kind: 'message', id: s.assistantMessage.id } } }))).body.params?.reason).toBe('reply_not_found')
    expect((await errOf(h.api('carol').call(API.sendMessage, { params: { id: chatId }, body: { content: 'x', clientMessageId: cm(), attachmentIds: [], replyTo: { kind: 'message', id: answerId } } }))).status).toBe(404)
  })
})

test('a deleted original reads "deleted" for everyone', async () => {
  ;(roomsOf(h.ctx) as unknown as { sendBudget: Map<string, unknown> }).sendBudget.clear()
  const original = await h.api('bob').call(API.sendPeopleMessage, { params: { id: chatId }, body: { content: 'DELETED-ORIGINAL', clientId: cm() } })
  const reply = await h.api('carol').call(API.sendPeopleMessage, { params: { id: chatId }, body: { content: 'agree', clientId: cm(), replyTo: { kind: 'people', id: original.id } } })
  await h.api('bob').call(API.deletePeopleMessage, { params: { id: chatId, messageId: original.id } })
  for (const u of ['alice', 'carol']) {
    const got = (await h.api(u).call(API.listPeopleMessages, { params: { id: chatId }, query: {} })).items.find((x) => x.id === reply.id)!
    expect(got.replyTo).toMatchObject({ kind: 'people', id: original.id, deleted: true, text: '' })
    expect(JSON.stringify(got)).not.toContain('DELETED-ORIGINAL')
  }
})

test('a fork\'s frozen quote of an answer hidden from someone it is shared with: "hidden" for them, never the text', async () => {
  // alice's answer H read an HR file only she may read (its record: only alice saw it); she quotes it in a question to
  // Trina, continues the chat in a fork of her own (the quote frozen as she saw it) and shares the fork with carol
  const HR = 'HR-SALARY-CANARY-5521'
  const hAns = await ask('alice', `salaries\n${fake({ say: 'the salaries' })}`)
  const hId = hAns.started.assistantMessage.id
  db().query('UPDATE messages SET content = ? WHERE id = ?').run(`Salaries: ${HR}.`, hId)
  setAnswerReads(db(), chatId, hId, [{ c: ['alice'], s: [], x: 1 }])
  const q = await ask('alice', `explain the first line\n${fake({ say: 'explained' })}`, { kind: 'message', id: hId })
  const fork = await h.api('alice').call(API.forkChat, { params: { id: chatId }, body: {} })
  // alice, who made the fork, sees her frozen quote with its text
  const mine = (await h.api('alice').call(API.listMessages, { params: { id: fork.id }, query: {} })).items
  const myQuote = mine.find((m) => m.role === 'user' && m.content.startsWith('explain the first line'))!
  expect(myQuote.replyTo).toMatchObject({ ai: true, static: true })
  expect(myQuote.replyTo!.text).toContain(HR)
  expect(myQuote.replyTo!.id).not.toBe(hId) // (the fork's copy of H, not the source's)
  void q
  const subjects = [{ subjectType: 'user' as const, subjectId: 'carol' }]
  let r = await h.api('alice').call(API.putChatAudience, { params: { id: fork.id }, body: { subjects } })
  if (r.status === 'confirm') r = await h.api('alice').call(API.putChatAudience, { params: { id: fork.id }, body: { subjects, confirmKey: r.confirmKey } })
  expect(r.status).toBe('saved')
  const hers = await h.api('carol').call(API.listMessages, { params: { id: fork.id }, query: {} })
  const quote = hers.items.find((m) => m.id === myQuote.id)!.replyTo!
  expect(quote).toMatchObject({ kind: 'message', ai: true, withheld: true, text: '', static: true })
  expect(JSON.stringify(hers)).not.toContain(HR)
  // a frozen quote naming an answer this fork does not hold (another branch): hidden from carol too (fails closed)
  db().query('UPDATE messages SET reply_quote = json_set(reply_quote, \'$.id\', ?) WHERE id = ?').run(hId, myQuote.id)
  const again = await h.api('carol').call(API.listMessages, { params: { id: fork.id }, query: {} })
  expect(again.items.find((m) => m.id === myQuote.id)!.replyTo).toMatchObject({ withheld: true, text: '' })
  expect(JSON.stringify(again)).not.toContain(HR)
})
