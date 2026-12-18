// Owner report 2026-12-18: after the AI's question card was answered, the chat kept neither the card nor the answer.
// The answered question stays in the chat, as Claude Code keeps it: the question's step under the asking answer holds
// "question → choice" (Step.answer) and no longer waits, after a reload (GET messages) and however the answer came
// (inside the call, or after the call's wait from the next message: chat/turn.ts settleAskStep), for the Claude and the
// Codex engine, in a private and a project chat. A question nobody answered says so. An answered card is never open
// again: GET …/requests leaves it out and a second answer is refused.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type Message, type Step, type TurnRequest } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { waitFor } from '../lib/wait'

setDefaultTimeout(90_000)
const opaque = (j: string) => j.replace(/"(?:[^"\\]|\\.)*"/g, (q) => q.replace(/\\.|[\p{L}\p{N}]/gu, (c) => (c.length > 1 ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)))
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + opaque(JSON.stringify(d))).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const OPTS = [{ label: 'Send all', value: 'send' }, { label: 'Not yet', value: 'wait' }]
const ASK = { tool: 'ask_user', args: { question: 'Send these 4 replies?', content: 'To: kim@example.com\nThanks, see you Monday.', options: OPTS }, sayResult: true }

let fast: Harness, slow: Harness
let wsFast: TestSocket, wsSlow: TestSocket
let projectId: string
beforeAll(async () => {
  // fast: the card's wait inside the call runs out at once, so it stays open after the answer (chat/open-questions.ts)
  fast = await startHarness({ name: 'b-ask-card-history-later', askUserTimeoutMs: 1200, stallTimeoutMs: 60_000 })
  slow = await startHarness({ name: 'b-ask-card-history', stallTimeoutMs: 60_000 })
  wsFast = await fast.ws('alice'); await wsFast.next('hello')
  wsSlow = await slow.ws('alice'); await wsSlow.next('hello')
  const p = await oldProject(slow, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })
  projectId = p.id
  await slow.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
})
afterAll(async () => { wsFast.close(); wsSlow.close(); await fast.close(); await slow.close() })

const history = async (h: Harness, chatId: string): Promise<Message[]> => (await h.api('alice').call(API.listMessages, { params: { id: chatId }, query: {} } as never)).items as Message[]
const askStep = (m: Message | undefined): Step | undefined => m?.steps.find((s) => s.tool === 'ask_user')
const openCards = async (h: Harness, chatId: string) => (await h.api('alice').call(API.listTurnRequests, { params: { id: chatId } })).items
const answer = (h: Harness, turnId: string, requestId: string, value: unknown) =>
  h.req('alice', `/api/turns/${turnId}/answer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'ask_user', requestId, answer: value }) })

async function start(h: Harness, ws: TestSocket, body: { engine?: 'claude-code' | 'codex'; projectId?: string }, script: unknown[]) {
  const chatId = (await h.api('alice').call(API.createChat, { body })).id as string
  const r = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: `draft the replies\n${fake(...script)}`, clientMessageId: cm(), attachmentIds: [] } })
  const card = (await ws.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request as Extract<TurnRequest, { kind: 'ask_user' }>
  return { chatId, turnId: r.turnId as string, answerId: r.assistantMessage.id as string, card }
}
const idle = (h: Harness, chatId: string) => waitFor(() => h.rt().runState(chatId) === 'idle', { timeoutMs: 20_000 })

describe('answered inside the call', () => {
  for (const [name, body] of [['Claude', {}], ['Codex', { engine: 'codex' as const }], ['a project chat', { projectId: 'project' }]] as const) {
    test(`${name}: the question and the choice stay after a reload, and the card is not open again`, async () => {
      const b = 'projectId' in body ? { projectId } : body
      const s = await start(slow, wsSlow, b, [{ say: 'Here are the drafts.' }, ASK, { say: 'Sent.' }])
      expect((await answer(slow, s.turnId, s.card.requestId, 'send')).status).toBe(204)
      await wsSlow.next('message.done', (f) => f.data.messageId === s.answerId, 40_000)
      await idle(slow, s.chatId)
      const st = askStep((await history(slow, s.chatId)).find((m) => m.id === s.answerId))
      expect(st?.kind).toBe('ask_user')
      expect(st?.answer).toBe('Send these 4 replies? → Send all')
      expect(st?.waiting).toBeUndefined()
      expect(await openCards(slow, s.chatId)).toEqual([])
      expect((await answer(slow, s.turnId, s.card.requestId, 'wait')).status).toBe(409)
    })
  }

  test('typed words: the question with "answered", never the words', async () => {
    const s = await start(slow, wsSlow, {}, [{ tool: 'ask_user', args: { question: 'Which subject line?', content: 'Draft A', allowText: true } }])
    expect((await answer(slow, s.turnId, s.card.requestId, 'my secret subject')).status).toBe(204)
    await wsSlow.next('message.done', (f) => f.data.messageId === s.answerId, 40_000)
    await idle(slow, s.chatId)
    const st = askStep((await history(slow, s.chatId)).find((m) => m.id === s.answerId))
    expect(st?.answer).toBe("Which subject line? → (Answered the AI's question)")
    // (the fake engine says the call's result in its answer; the step, the card's record, never holds the words)
    expect(JSON.stringify((await history(slow, s.chatId)).flatMap((m) => m.steps))).not.toContain('my secret subject')
  })

  test('a card of several questions: one line per question, a blank one as skipped', async () => {
    const questions = [{ question: 'Which day?', options: [{ label: 'Monday', value: 'mon' }, { label: 'Friday', value: 'fri' }] }, { question: 'How many?', options: [{ label: 'Two', value: '2' }] }]
    const s = await start(slow, wsSlow, {}, [{ tool: 'ask_user', args: { question: 'The lunch', content: 'Lunch plan', questions }, sayResult: true }])
    expect((await answer(slow, s.turnId, s.card.requestId, { form: ['fri', null] })).status).toBe(204)
    await wsSlow.next('message.done', (f) => f.data.messageId === s.answerId, 40_000)
    await idle(slow, s.chatId)
    const st = askStep((await history(slow, s.chatId)).find((m) => m.id === s.answerId))
    expect(st?.answer).toBe('Which day? → Friday\nHow many? → (Skipped the question)')
  })
})

describe('answered after the call\'s wait (the card stayed open after the answer)', () => {
  for (const [name, body] of [['Claude', {}], ['Codex', { engine: 'codex' as const }]] as const) {
    test(`${name}: the asking step stops waiting and holds the answer; the card is not open again`, async () => {
      const s = await start(fast, wsFast, body, [{ say: 'Here are the drafts.' }, ASK])
      await wsFast.next('message.done', (f) => f.data.messageId === s.answerId, 40_000)
      await idle(fast, s.chatId)
      // before the answer: the step waits and the card is still listed (a reload shows it, answerable)
      expect(askStep((await history(fast, s.chatId)).find((m) => m.id === s.answerId))?.waiting).toBe(true)
      expect((await openCards(fast, s.chatId)).map((c) => c.request.requestId)).toEqual([s.card.requestId])
      expect((await answer(fast, s.turnId, s.card.requestId, 'send')).status).toBe(204)
      expect(await waitFor(async () => (await history(fast, s.chatId)).length >= 4, { timeoutMs: 20_000 })).toBe(true)
      await idle(fast, s.chatId)
      const all = await history(fast, s.chatId)
      const st = askStep(all.find((m) => m.id === s.answerId))
      expect(st?.waiting).toBeUndefined()
      expect(st?.answer).toBe('Send these 4 replies? → Send all')
      // the person's answer is its own message too (the quiet "Chose Send all" line)
      expect(all.find((m) => m.role === 'user' && m.parentId === s.answerId)?.cardAnswer).toEqual({ choices: ['Send all'] })
      expect(await openCards(fast, s.chatId)).toEqual([])
      expect((await answer(fast, s.turnId, s.card.requestId, 'wait')).status).toBe(409)
    })
  }

  test('a new message instead of an answer: the step says it was not answered, and waits no more', async () => {
    const s = await start(fast, wsFast, {}, [ASK])
    await wsFast.next('message.done', (f) => f.data.messageId === s.answerId, 40_000)
    await idle(fast, s.chatId)
    const r = await fast.api('alice').call(API.sendMessage, { params: { id: s.chatId }, body: { content: 'never mind', clientMessageId: cm(), attachmentIds: [] } })
    await wsFast.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 40_000)
    await idle(fast, s.chatId)
    const st = askStep((await history(fast, s.chatId)).find((m) => m.id === s.answerId))
    expect(st?.waiting).toBeUndefined()
    expect(st?.answer).toBeUndefined()
    expect(st?.detail).toBe('Not answered')
    expect(await openCards(fast, s.chatId)).toEqual([])
  })
})
