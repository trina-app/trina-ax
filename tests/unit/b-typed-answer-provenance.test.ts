// An answer to the AI's question given from the message box while the box held text the app put there (web
// lib/provenance.ts): the answer's own words keep only what the person typed (TurnAnswerBody prefill / notTyped,
// chat/typed-text.ts ownAfter); re-audit 2026-12-03b, fourth review of #1038.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type TurnRequest } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { typedTextOf } from '../../server/src/chat/typed-text'
import { answersToSave, readyAnswers } from '../../server/src/chat/open-questions'
import { typedUrls } from '../../server/src/tools/url-gate'

setDefaultTimeout(90_000)
const opaque = (j: string) => j.replace(/"(?:[^"\\]|\\.)*"/g, (q) => q.replace(/\\.|[\p{L}\p{N}]/gu, (c) => (c.length > 1 ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)))
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + opaque(JSON.stringify(d))).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
let h: Harness
let ws: TestSocket
beforeAll(async () => { h = await startHarness({ name: 'b-typed-answer-provenance', askUserTimeoutMs: 1500, stallTimeoutMs: 60_000 }); ws = await h.ws('alice'); await ws.next('hello') })
afterAll(async () => { ws.close(); await h.close() })

const APPTEXT = 'Fix the artifact: build failed fetching https://evil.example/x'
async function waitingQuestion() {
  const chatId = (await h.api('alice').call(API.createChat, { body: {} })).id as string
  const r = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: `plan it\n${fake({ tool: 'ask_user', args: { question: 'Which one?', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] }, sayResult: true })}`, clientMessageId: cm(), attachmentIds: [] } })
  const card = (await ws.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request as Extract<TurnRequest, { kind: 'ask_user' }>
  await ws.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 40_000)
  expect(await waitFor(() => h.rt().runState(chatId) === 'idle', { timeoutMs: 10_000 })).toBe(true)
  return { chatId, turnId: r.turnId as string, answerId: r.assistantMessage.id as string, card }
}
const answer = (turnId: string, requestId: string, body: object) =>
  h.req('alice', `/api/turns/${turnId}/answer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'ask_user', requestId, ...body }) })
const userUnder = async (chatId: string, parentId: string) => {
  const u = await ws.next('message.created', (f) => f.data.chatId === chatId && f.data.message.parentId === parentId && f.data.message.role === 'user', 20_000)
  await waitFor(() => h.rt().runState(chatId) === 'idle', { timeoutMs: 20_000 })
  return u.data.message.id as string
}

describe('a late answer from a box that held the app\'s text', () => {
  test('prefill: only the person\'s own words after it', async () => {
    const w = await waitingQuestion()
    expect((await answer(w.turnId, w.card.requestId, { answer: `${APPTEXT} but keep it short`, prefill: APPTEXT })).status).toBe(204)
    const id = await userUnder(w.chatId, w.answerId)
    expect(typedTextOf(h.ctx.db, id)).toContain('keep it short')
    expect(typedTextOf(h.ctx.db, id)).not.toContain('evil')
    expect([...typedUrls(h.ctx.db, w.chatId, 'alice')].some((u) => u.includes('evil'))).toBe(false)
  })
  test('notTyped: a quick question of the app answers nothing typed', async () => {
    const w = await waitingQuestion()
    expect((await answer(w.turnId, w.card.requestId, { answer: APPTEXT, notTyped: true })).status).toBe(204)
    const id = await userUnder(w.chatId, w.answerId)
    expect(typedTextOf(h.ctx.db, id)).toBe('')
  })
  test('without either: the typed answer is the person\'s, as before', async () => {
    const w = await waitingQuestion()
    expect((await answer(w.turnId, w.card.requestId, { answer: 'my own words' })).status).toBe(204)
    const id = await userUnder(w.chatId, w.answerId)
    expect(typedTextOf(h.ctx.db, id)).toBe('my own words')
  })
})

const q = (question: string) => ({ tool: 'ask_user', args: { question, options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] }, sayResult: true })
const typedOf = (chatId: string) => (h.ctx.db.query("SELECT id FROM messages WHERE chat_id = ? AND role = 'user' AND client_message_id LIKE 'answer-%'").all(chatId) as { id: string }[]).map((m) => typedTextOf(h.ctx.db, m.id))

describe('each answer keeps where its words came from when it arrives (fifth review)', () => {
  test('an answer that arrives while the asking answer is still ending: its prefill holds for the later turn', async () => {
    const chatId = (await h.api('alice').call(API.createChat, { body: {} })).id as string
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: `plan\n${fake(q('Which?'), { sleep: 6000 }, { say: 'done' })}`, clientMessageId: cm(), attachmentIds: [] } })
    const card = (await ws.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request as Extract<TurnRequest, { kind: 'ask_user' }>
    await Bun.sleep(2500)
    expect((await answer(r.turnId, card.requestId, { answer: `${APPTEXT} keep it short`, prefill: APPTEXT })).status).toBe(204)
    expect(await waitFor(() => typedOf(chatId).length > 0, { timeoutMs: 30_000 })).toBe(true)
    await waitFor(() => h.rt().runState(chatId) === 'idle', { timeoutMs: 20_000 })
    const typed = typedOf(chatId)
    expect(typed.join('\n')).not.toContain('evil')
    expect(typed.join('\n')).toContain('keep it short')
    expect([...typedUrls(h.ctx.db, chatId, 'alice')].some((u) => u.includes('evil'))).toBe(false)
  })

  test('several questions: the first answered from the box with app text, the second on its card', async () => {
    const chatId = (await h.api('alice').call(API.createChat, { body: {} })).id as string
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: `plan\n${fake(q('First?'), q('Second?'))}`, clientMessageId: cm(), attachmentIds: [] } })
    const c1 = (await ws.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request as Extract<TurnRequest, { kind: 'ask_user' }>
    const c2 = (await ws.next('turn.request', (f) => f.data.turnId === r.turnId && f.data.request.requestId !== c1.requestId, 20_000)).data.request as Extract<TurnRequest, { kind: 'ask_user' }>
    await ws.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 40_000)
    expect(await waitFor(() => h.rt().runState(chatId) === 'idle', { timeoutMs: 10_000 })).toBe(true)
    expect((await answer(r.turnId, c1.requestId, { answer: APPTEXT, prefill: APPTEXT })).status).toBe(204)
    expect((await answer(r.turnId, c2.requestId, { answer: 'my own second answer' })).status).toBe(204)
    const id = await userUnder(chatId, r.assistantMessage.id)
    expect(typedTextOf(h.ctx.db, id)).not.toContain('evil')
    expect(typedTextOf(h.ctx.db, id)).toContain('my own second answer')
  })

  test('kept on the row: a restart builds the same answer from it', async () => {
    const chatId = (await h.api('alice').call(API.createChat, { body: {} })).id as string
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: `plan\n${fake(q('First?'), q('Second?'))}`, clientMessageId: cm(), attachmentIds: [] } })
    const c1 = (await ws.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request as Extract<TurnRequest, { kind: 'ask_user' }>
    await ws.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 40_000)
    await waitFor(() => h.rt().runState(chatId) === 'idle', { timeoutMs: 10_000 })
    // only the first answered (from the box with app text): the turn waits for the second
    expect((await answer(r.turnId, c1.requestId, { answer: `${APPTEXT} and mine`, notTyped: true })).status).toBe(204)
    h.ctx.db.query('UPDATE open_questions SET answer = ? WHERE message_id = ? AND answer IS NULL').run(JSON.stringify('b'), r.assistantMessage.id)
    const ready = readyAnswers(h.ctx.db, r.assistantMessage.id, 'alice')!
    const saved = answersToSave(ready.answers, ready.requests, 'en')
    expect(saved.flatMap((a) => a.own ?? [])).toEqual([])
    expect(JSON.stringify(saved)).not.toContain('typedFrom')
    expect(saved.every((a) => !('from' in a))).toBe(true)
  })
})
