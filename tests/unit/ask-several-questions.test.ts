// ask_user asks several things on one card (docs/decisions/20261202-ask-several-questions.md; audit 2026-12-02 A#2:
// "Help me plan a team lunch" gave one card with six questions packed into its text and three chips that answered only
// one of them). Like Claude Code's AskUserQuestion: `questions` (1-4), each with its own options; the old single
// question stays valid. With the fake engine through the real launcher: the card carries its questions (and still one
// text naming them all, for an app that knows only that), a kept card keeps them in the database, and the one text the
// card sends comes back to the AI naming each question with its answer.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type Message } from '@mycel/shared/api'
import { askFormAnswer, AskUserInput, stepLabel } from '@mycel/shared'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { answeredNote } from '../../server/src/chat/open-questions'
import { typedTextOf } from '../../server/src/chat/typed-text'
import { askOne, B_TOOL_DESCRIPTIONS } from '../../server/src/chat/tools'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()

const LUNCH = [
  { question: 'Which day works best?', options: [{ label: 'Tuesday', value: 'tue' }, { label: 'Friday', value: 'fri' }] },
  { question: 'About how many people?', options: [{ label: 'Under 10', value: 'small' }, { label: '10-25', value: 'mid' }] },
  { question: 'Budget per person?', allowText: true },
]

describe('the input', () => {
  test('the old single question is unchanged; questions take 1-4 items; options go on each item', () => {
    expect(AskUserInput.safeParse({ content: '', question: 'Which?', options: [{ label: 'A', value: 'a' }], allowText: true }).success).toBe(true)
    expect(AskUserInput.safeParse({ content: '', questions: LUNCH }).success).toBe(true)
    expect(AskUserInput.safeParse({ content: '', question: 'For the lunch', questions: LUNCH }).success).toBe(true)
    expect(AskUserInput.safeParse({ content: '' }).success).toBe(false)
    expect(AskUserInput.safeParse({ content: '', questions: [] }).success).toBe(false)
    expect(AskUserInput.safeParse({ content: '', questions: [...LUNCH, ...LUNCH] }).success).toBe(false)
    expect(AskUserInput.safeParse({ content: '', questions: LUNCH, options: [{ label: 'A', value: 'a' }] }).success).toBe(false)
  })

  test('the card: one item reads as the old card; several keep their items and one text naming them all', () => {
    expect(askOne({ question: 'Which?', options: [{ label: 'A', value: 'a' }], multiple: false })).toEqual({ question: 'Which?', options: [{ label: 'A', value: 'a' }], multiple: false })
    expect(askOne({ question: 'For the lunch', questions: [LUNCH[0]!] })).toEqual({ question: 'For the lunch\n\nWhich day works best?', options: LUNCH[0]!.options })
    expect(askOne({ question: 'For the lunch', questions: LUNCH })).toEqual({
      question: 'For the lunch\n\n1. Which day works best?\n2. About how many people?\n3. Budget per person?', allowText: true, questions: LUNCH, intro: 'For the lunch',
    })
  })

  test('the description asks one thing per item and never a list in one question', () => {
    expect(B_TOOL_DESCRIPTIONS.ask_user).toContain('Each thing to know is its own item in questions (1-4)')
    expect(B_TOOL_DESCRIPTIONS.ask_user).toContain('Never pack a list of questions into one question\'s text')
    expect(B_TOOL_DESCRIPTIONS.ask_user).not.toContain('ask about all of them in this one question')
    // the API engine cuts a description at 1024 characters (engine/api-agent.ts apiToolsOf)
    expect(B_TOOL_DESCRIPTIONS.ask_user.length).toBeLessThanOrEqual(1024)
  })

  test('the step names the questions when there is no line above them', () => {
    expect(stepLabel('ask_user', { questions: LUNCH.slice(0, 2) }, 'en', new Set())).toBe('Question: Which day works best? · About how many people?')
    expect(stepLabel('ask_user', { question: 'For the lunch', questions: LUNCH }, 'en', new Set())).toBe('Question: For the lunch')
  })

  test('the answer names each question with its answer; a blank one says so; typed words alone answer it all', () => {
    expect(askFormAnswer(LUNCH, ['fri', ['small'], null], '(no answer)')).toBe('1. Which day works best?\nFriday\n\n2. About how many people?\nUnder 10\n\n3. Budget per person?\n(no answer)')
    expect(askFormAnswer(LUNCH, [null, null, '  '], '(no answer)')).toBeNull()
    expect(askFormAnswer(LUNCH, [], '(no answer)', 'Tuesday, 8 of us')).toBe('Tuesday, 8 of us')
  })
})

describe('in a chat', () => {
  let h: Harness
  let alice: TestSocket
  beforeAll(async () => {
    h = await startHarness({ name: 'ask-several', askUserTimeoutMs: 1500, stallTimeoutMs: 60_000 })
    alice = await h.ws('alice', { windowId: 'win-ask-several' })
    await alice.next('hello')
  })
  afterAll(async () => { alice?.close(); await h.close() })

  const send = (chatId: string, content: string) => h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const doneOf = async (messageId: string) => (await alice.next('message.done', (f) => f.data.messageId === messageId, 30_000)).data.message as Message
  const answer = (turnId: string, requestId: string, value: string | null) => h.api('alice').call(API.answerTurn, { params: { id: turnId }, body: { kind: 'ask_user', requestId, answer: value } })
  const TEXT = '1. Which day works best?\nFriday\n\n2. About how many people?\nUnder 10\n\n3. Budget per person?\n(no answer)'

  test('answered inside the call: the AI gets one text with each question and its answer', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send(chat.id, fake({ tool: 'ask_user', args: { question: 'For the lunch', questions: LUNCH }, sayResult: true }))
    const card = await alice.next('turn.request', (f) => f.data.turnId === r.turnId)
    expect(card.data.request).toMatchObject({ kind: 'ask_user', intro: 'For the lunch', questions: LUNCH, allowText: true })
    expect((card.data.request as { question: string }).question).toContain('3. Budget per person?')
    await answer(r.turnId, card.data.request.requestId, TEXT)
    expect(JSON.parse((await doneOf(r.assistantMessage.id)).content)).toEqual({ answer: TEXT })
  })

  test('a card kept after the answer keeps its questions (a reload, a restart); the late answer reaches the AI', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send(chat.id, fake({ tool: 'ask_user', args: { questions: LUNCH }, sayResult: true }))
    const card = await alice.next('turn.request', (f) => f.data.turnId === r.turnId)
    await doneOf(r.assistantMessage.id)
    expect(await waitFor(() => h.rt().runState(chat.id) === 'idle', { timeoutMs: 10_000 })).toBe(true)
    const open = await h.api('alice').call(API.listTurnRequests, { params: { id: chat.id } })
    expect(open.items).toHaveLength(1)
    expect(open.items[0]!.request).toMatchObject({ kind: 'ask_user', questions: LUNCH })
    const from = alice.frames.length
    await answer(r.turnId, card.data.request.requestId, TEXT)
    const user = await waitFor(() => alice.frames.slice(from).flatMap((f) => (f.type === 'message.created' && f.data.chatId === chat.id && f.data.message.role === 'user' ? [f.data.message as Message] : []))[0], { timeoutMs: 20_000 })
    expect(user).toMatchObject({ role: 'user', content: TEXT, parentId: r.assistantMessage.id })
    const note = answeredNote(h.ctx.db, (user as Message).id)
    expect(note).toContain('2. About how many people?')
    expect(note).toContain('Under 10')
  })

  // re-audit 2026-12-03 P1-1: the app sends the answers per question; the server writes the text, and only typed words count
  const formAnswer = (turnId: string, requestId: string, value: { form: (string | string[] | null)[]; extra?: string }) =>
    h.api('alice').call(API.answerTurn, { params: { id: turnId }, body: { kind: 'ask_user', requestId, answer: value } })

  test('answers per question inside the call: the AI gets the same one text, written by the server', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send(chat.id, fake({ tool: 'ask_user', args: { question: 'For the lunch', questions: LUNCH }, sayResult: true }))
    const card = await alice.next('turn.request', (f) => f.data.turnId === r.turnId)
    await formAnswer(r.turnId, card.data.request.requestId, { form: ['Friday', 'small', null] })
    expect(JSON.parse((await doneOf(r.assistantMessage.id)).content)).toEqual({ answer: TEXT })
  })

  test('answers per question after the answer ended: the message is the server\'s text; only the typed budget is the person\'s', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send(chat.id, fake({ tool: 'ask_user', args: { questions: LUNCH }, sayResult: true }))
    const card = await alice.next('turn.request', (f) => f.data.turnId === r.turnId)
    await doneOf(r.assistantMessage.id)
    expect(await waitFor(() => h.rt().runState(chat.id) === 'idle', { timeoutMs: 10_000 })).toBe(true)
    const from = alice.frames.length
    await formAnswer(r.turnId, card.data.request.requestId, { form: ['fri', 'small', '20 dollars'] })
    const user = await waitFor(() => alice.frames.slice(from).flatMap((f) => (f.type === 'message.created' && f.data.chatId === chat.id && f.data.message.role === 'user' ? [f.data.message as Message] : []))[0], { timeoutMs: 20_000 })
    expect((user as Message).content).toBe('1. Which day works best?\nFriday\n\n2. About how many people?\nUnder 10\n\n3. Budget per person?\n20 dollars')
    expect(typedTextOf(h.ctx.db, (user as Message).id)).toBe('20 dollars')
  })
})
