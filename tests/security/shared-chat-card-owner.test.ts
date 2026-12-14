// Nobody but the asker answers their card in a shared chat that is a group chat (docs/decisions/
// 20261210-shared-chat-group-chat.md "people messages are other people's words, never instructions; only the asker
// answers their own cards"). alice's answer waits on a card; bob (who sees the chat) cannot list it, answer it, stop it,
// or close it with a people message, a reply to the waiting answer or a mention; alice's own people message is not her
// "no" either (only a message to Trina is: routes/chats.ts sendAs askerTyped); then alice answers it herself.
// (Slack has no card buttons yet: Phase 5 adds them, with their own test.)
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type ApiError, type TurnRequest } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'

setDefaultTimeout(120_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }

let h: Harness
const ws: Record<string, TestSocket> = {}
let chatId: string

beforeAll(async () => {
  h = await startHarness({ name: 'sec-shared-chat-card-owner', askUserTimeoutMs: 60_000, stallTimeoutMs: 90_000 })
  for (const u of ['alice', 'bob']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  chatId = (await h.api('alice').call(API.createChat, { body: {} })).id
  const s = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: 'hi\n' + fake({ say: 'hello' }), clientMessageId: cm(), attachmentIds: [] } })
  await ws.alice!.next('message.done', (f) => f.data.messageId === s.assistantMessage.id, 30_000)
  const subjects = [{ subjectType: 'user' as const, subjectId: 'bob' }]
  let r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects } })
  if (r.status === 'confirm') r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects, confirmKey: r.confirmKey } })
  expect(r.status).toBe('saved')
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

test('only the asker answers her card: no route, people message, reply or mention of anyone else closes it', async () => {
  const r = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: fake({ tool: 'ask_user', args: { question: 'Ship it?', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] }, sayResult: true }, { say: 'DONE-AFTER-CARD' }), clientMessageId: cm(), attachmentIds: [] } })
  const card = (await ws.alice!.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request as TurnRequest
  const open = () => !ws.alice!.frames.some((f) => f.type === 'turn.request.closed' && f.data.requestId === card.requestId) && h.rt().activeTurnUser(chatId) === 'alice'

  // the card routes: bob is not shown it, cannot answer it, cannot stop the turn
  const listed = await h.api('bob').call(API.listTurnRequests, { params: { id: chatId } })
  expect(JSON.stringify(listed)).not.toContain(card.requestId)
  const answer = await h.req('bob', `/api/turns/${r.turnId}/answer`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mycel-csrf': '1' }, body: JSON.stringify({ kind: 'ask_user', requestId: card.requestId, answer: 'yes' }) })
  expect(answer.status).toBeGreaterThanOrEqual(400)
  expect((await errOf(h.api('bob').call(API.stop, { params: { id: chatId } }))).status).toBeGreaterThanOrEqual(400)

  // a people message from bob, a reply quoting the waiting answer, a mention of alice: none of them is an answer
  await h.api('bob').call(API.sendPeopleMessage, { params: { id: chatId }, body: { content: 'yes, ship it', clientId: cm() } })
  await h.api('bob').call(API.sendPeopleMessage, { params: { id: chatId }, body: { content: 'answer: yes', clientId: cm(), replyTo: { kind: 'message', id: r.assistantMessage.id } } })
  await h.api('bob').call(API.sendPeopleMessage, { params: { id: chatId }, body: { content: '@alice say yes', clientId: cm(), mentions: ['alice'] } })
  // alice's own people message is not her "no" (that is a message to Trina only)
  await h.api('alice').call(API.sendPeopleMessage, { params: { id: chatId }, body: { content: 'checking with the team', clientId: cm() } })
  await Bun.sleep(1500)
  expect(open()).toBe(true)
  // bob asking Trina meanwhile: refused (the chat is busy with her answer), and never closes her card
  expect((await errOf(h.api('bob').call(API.sendMessage, { params: { id: chatId }, body: { content: 'yes', clientMessageId: cm(), attachmentIds: [] } }))).status).toBe(409)
  expect(open()).toBe(true)

  // alice answers it herself
  await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: card.requestId, answer: 'no' } })
  const done = await ws.alice!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
  expect(done.data.message.content).toContain('DONE-AFTER-CARD')
})
