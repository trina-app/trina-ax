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
let wsFast: TestSocket, wsSlow: TestSocket, wsBob: TestSocket
let projectId: string, fastProject: string
beforeAll(async () => {
  // fast: the card's wait inside the call runs out at once, so it stays open after the answer (chat/open-questions.ts)
  fast = await startHarness({ name: 'b-ask-card-history-later', askUserTimeoutMs: 1200, stallTimeoutMs: 60_000 })
  slow = await startHarness({ name: 'b-ask-card-history', stallTimeoutMs: 60_000 })
  wsFast = await fast.ws('alice'); await wsFast.next('hello')
  wsSlow = await slow.ws('alice'); await wsSlow.next('hello')
  wsBob = await fast.ws('bob'); await wsBob.next('hello')
  const fp = await oldProject(fast, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })
  fastProject = fp.id
  await fast.api('alice').call(API.updateProject, { params: { id: fastProject }, body: { shareChats: true } })
  const p = await oldProject(slow, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })
  projectId = p.id
  await slow.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
})
afterAll(async () => { wsFast.close(); wsSlow.close(); wsBob.close(); await fast.close(); await slow.close() })

const history = async (h: Harness, chatId: string, user = 'alice'): Promise<Message[]> => (await h.api(user).call(API.listMessages, { params: { id: chatId }, query: {} } as never)).items as Message[]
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

  test('a late typed answer: the words are nowhere in the stored step', async () => {
    const s = await start(fast, wsFast, {}, [{ tool: 'ask_user', args: { question: 'Which subject line?', content: 'Draft A', allowText: true } }])
    await wsFast.next('message.done', (f) => f.data.messageId === s.answerId, 40_000)
    await idle(fast, s.chatId)
    expect((await answer(fast, s.turnId, s.card.requestId, 'my late secret subject')).status).toBe(204)
    expect(await waitFor(async () => !askStep((await history(fast, s.chatId)).find((m) => m.id === s.answerId))?.waiting, { timeoutMs: 20_000 })).toBe(true)
    await idle(fast, s.chatId)
    const stored = (fast.ctx.db.query('SELECT steps FROM messages WHERE id = ?').get(s.answerId) as { steps: string }).steps
    expect(stored).not.toContain('my late secret subject')
    expect(askStep((await history(fast, s.chatId)).find((m) => m.id === s.answerId))?.answer).toBe("Which subject line? → (Answered the AI's question)")
  })

  test('a project chat read by another member: the settled answer stays hidden from them, stored and live', async () => {
    const s = await start(fast, wsFast, { projectId: fastProject }, [{ say: 'Here are the drafts.' }, ASK])
    await wsFast.next('message.done', (f) => f.data.messageId === s.answerId, 40_000)
    await idle(fast, s.chatId)
    const live = wsBob.next('message.step', (f) => f.data.messageId === s.answerId && f.data.step.tool === 'ask_user' && !f.data.step.waiting, 20_000)
    expect((await answer(fast, s.turnId, s.card.requestId, 'send')).status).toBe(204)
    const frame = await live
    expect(frame.data.step.answer).toBeUndefined()
    expect(JSON.stringify(frame.data.step)).not.toContain('Send all')
    await idle(fast, s.chatId)
    // the asker sees it settled; Bob sees the step without its answer
    expect(askStep((await history(fast, s.chatId)).find((m) => m.id === s.answerId))?.answer).toBe('Send these 4 replies? → Send all')
    const bobs = askStep((await history(fast, s.chatId, 'bob')).find((m) => m.id === s.answerId))
    expect(bobs).toBeDefined()
    expect(bobs?.answer).toBeUndefined()
    expect(JSON.stringify(bobs)).not.toContain('Send all')
  })
})

describe('questions saved before they kept their step (no askStep)', () => {
  const q = (question: string, options: { label: string; value: string }[]) => ({ tool: 'ask_user', args: { question, content: 'Draft', options } })
  async function twoWaiting(qa: string, qb: string) {
    const chatId = (await fast.api('alice').call(API.createChat, { body: {} })).id as string
    const r = await fast.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: `ask both\n${fake(q(qa, [{ label: 'Kim yes', value: 'k' }]), q(qb, [{ label: 'Lee yes', value: 'l' }]))}`, clientMessageId: cm(), attachmentIds: [] } })
    await wsFast.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 40_000)
    await idle(fast, chatId)
    const rows = fast.ctx.db.query('SELECT request_id, request FROM open_questions WHERE chat_id = ?').all(chatId) as { request_id: string; request: string }[]
    expect(rows.length).toBe(2)
    // as an older server saved them: no step id
    fast.ctx.db.query('UPDATE open_questions SET call_meta = NULL WHERE chat_id = ?').run(chatId)
    const byQ = new Map(rows.map((x) => [(JSON.parse(x.request) as { question: string }).question, x.request_id]))
    return { chatId, turnId: r.turnId as string, answerId: r.assistantMessage.id as string, byQ }
  }
  const settle = async (w: Awaited<ReturnType<typeof twoWaiting>>, a: string, b: string) => {
    expect((await answer(fast, w.turnId, w.byQ.get(a)!, 'k')).status).toBe(204)
    expect((await answer(fast, w.turnId, w.byQ.get(b) ?? [...w.byQ.values()].find((id) => id !== w.byQ.get(a))!, 'l')).status).toBe(204)
    expect(await waitFor(async () => (await history(fast, w.chatId)).length >= 4, { timeoutMs: 20_000 })).toBe(true)
    await idle(fast, w.chatId)
    return (await history(fast, w.chatId)).find((m) => m.id === w.answerId)!.steps.filter((x) => x.tool === 'ask_user')
  }

  test('two closing together: each step gets its own answer by its question', async () => {
    const w = await twoWaiting('Send to Kim?', 'Send to Lee?')
    const steps = await settle(w, 'Send to Kim?', 'Send to Lee?')
    expect(steps.map((x) => x.answer)).toEqual(['Send to Kim? → Kim yes', 'Send to Lee? → Lee yes'])
    expect(steps.every((x) => !x.waiting)).toBe(true)
  })

  test('two that cannot be told apart: neither step is guessed', async () => {
    const chatId = (await fast.api('alice').call(API.createChat, { body: {} })).id as string
    const r = await fast.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: `ask twice\n${fake(q('Send it?', [{ label: 'Kim yes', value: 'k' }]), q('Send it?', [{ label: 'Lee yes', value: 'l' }]))}`, clientMessageId: cm(), attachmentIds: [] } })
    await wsFast.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 40_000)
    await idle(fast, chatId)
    const ids = (fast.ctx.db.query('SELECT request_id FROM open_questions WHERE chat_id = ? ORDER BY created_at').all(chatId) as { request_id: string }[]).map((x) => x.request_id)
    expect(ids.length).toBe(2)
    fast.ctx.db.query('UPDATE open_questions SET call_meta = NULL WHERE chat_id = ?').run(chatId)
    expect((await answer(fast, r.turnId, ids[0]!, 'k')).status).toBe(204)
    expect((await answer(fast, r.turnId, ids[1]!, 'l')).status).toBe(204)
    expect(await waitFor(async () => (await history(fast, chatId)).length >= 4, { timeoutMs: 20_000 })).toBe(true)
    await idle(fast, chatId)
    const steps = (await history(fast, chatId)).find((m) => m.id === r.assistantMessage.id)!.steps.filter((x) => x.tool === 'ask_user')
    expect(steps.length).toBe(2)
    expect(steps.every((x) => x.answer === undefined)).toBe(true)
  })
})
