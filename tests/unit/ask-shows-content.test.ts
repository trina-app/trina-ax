// A question never asks about something the person cannot see (docs/decisions/20261216-ask-shows-content.md). The owner
// asked for a mail reply: the AI read the mail, thought, and asked "send the reply with this draft?" with no draft in
// the chat. `content` of ask_user says what the question is about; the server writes it into the answer above the card.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type Message, type TurnRequest } from '@mycel/shared/api'
import { ASK_CONTENT_MAX, AskUserInput } from '@mycel/shared'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { cardLead } from '../../server/src/chat/card-lead'
import { onlyNotes } from '../../server/src/chat/narration'
import { B_TOOL_DESCRIPTIONS } from '../../server/src/chat/tools'

setDefaultTimeout(60_000)

const cm = () => crypto.randomUUID()
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const DRAFT = '**받는 사람** mina@acme.example\n**제목** Re: 일정 문의\n\n이사님, 안녕하세요.\n\n화요일 오후 3시에 뵙겠습니다.'
const ENGLISH = 'Hi Mina,\n\nTuesday at 3 works for us. I will bring the two samples\n\nBest regards,\nCarol'
const OPTIONS = [{ label: '이대로 보내기', value: 'send' }, { label: '고칠 부분 있음', value: 'change' }]
const ask = (content?: string | null, more: Record<string, unknown> = {}) => ({ tool: 'ask_user', args: { question: '이대로 답장을 보낼까요?', options: OPTIONS, ...(content === undefined ? {} : { content }) }, ...more })
const letters = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '')

describe('the argument', () => {
  test('required: a call that leaves it out says why; "" is a question that stands alone; bounded', () => {
    const r = AskUserInput.safeParse({ question: 'Send it?' })
    expect(r.success).toBe(false)
    expect(r.error!.issues[0]!.message).toContain('give the whole text the question is about')
    expect(AskUserInput.safeParse({ question: 'Friday or Monday?', content: '' }).success).toBe(true)
    expect(AskUserInput.safeParse({ question: 'Send it?', content: 'x'.repeat(ASK_CONTENT_MAX + 1) }).success).toBe(false)
  })
  test('a send is not asked twice: the description leaves it to the tool\'s own card, for no one service', () => {
    expect(B_TOOL_DESCRIPTIONS.ask_user).toContain('call the tool: its card shows it all and asks. But if they said to check with them first, always ask here first')
    expect(B_TOOL_DESCRIPTIONS.ask_user + AskUserInput.shape.content.description).not.toMatch(/gmail|outlook|slack|초안/i)
  })
  test('a working note is told from a text of its own by its shape', () => {
    expect(onlyNotes('Two files match. I need to ask which one.')).toBe(true)
    expect(onlyNotes('The 견적서.pdf is missing.\n\nAsking the user.')).toBe(true)
    expect(onlyNotes(ENGLISH)).toBe(false)
  })
})

for (const engine of ['claude-code', 'codex'] as const) describe(`in a chat (${engine})`, () => {
  let h: Harness
  let carol: TestSocket
  beforeAll(async () => {
    h = await startHarness({ name: `ask-shows-${engine}`, askUserTimeoutMs: 5000, stallTimeoutMs: 60_000 })
    h.ctx.db.query("UPDATE users SET locale = 'ko' WHERE id = 'carol'").run()
    carol = await h.ws('carol', { windowId: `win-ask-shows-${engine}` })
    await carol.next('hello')
  })
  afterAll(async () => { carol?.close(); await h?.close() })

  /** one turn answered with the first option: what was in view when the card opened, the card, the finished answer */
  async function turn(...ds: unknown[]) {
    const chat = await h.api('carol').call(API.createChat, { body: { engine } as never })
    const from = carol.frames.length
    const r = await h.api('carol').call(API.sendMessage, { params: { id: chat.id }, body: { content: `답장 부탁해요\n${fake(...ds)}`, clientMessageId: cm(), attachmentIds: [] } })
    const card = (await carol.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request as Extract<TurnRequest, { kind: 'ask_user' }>
    const cardAt = carol.frames.findIndex((f) => f.type === 'turn.request' && f.data.request.requestId === card.requestId)
    const text = (to: number) => {
      let s = ''
      for (const f of carol.frames.slice(from, to)) if (f.type === 'message.delta' && f.data.messageId === r.assistantMessage.id) s = f.data.reset ? s.slice(0, f.data.offset) : s + f.data.text
      return s
    }
    const steps = new Map<string, string>()
    for (const f of carol.frames.slice(from, cardAt)) if (f.type === 'message.step' && f.data.step.interim) steps.set(f.data.step.id, f.data.step.detail ?? '')
    const seen = [text(cardAt), ...steps.values()].join('\n')
    await h.api('carol').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: card.requestId, answer: 'send' } })
    const done = (await carol.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)).data.message as Message
    expect(text(carol.frames.length)).toBe(done.content)
    const cards = new Set(carol.frames.flatMap((f) => (f.type === 'turn.request' && f.data.turnId === r.turnId ? [f.data.request.requestId] : []))).size
    return { card, cards, seen, done, engine: (h.ctx.db.query('SELECT engine FROM turns WHERE id = ?').get(r.turnId) as { engine: string }).engine }
  }
  const READS = [{ tool: 'list', args: { path: '' } }, { tool: 'list', args: { path: '' } }, { think: 'The reply should confirm Tuesday.' }]

  test('the screenshot: reads, thinking, then the question with no words: the draft is in view before the card, and stays', async () => {
    const t = await turn(...READS, ask(DRAFT), { say: '보냈어요.' })
    expect(t.engine).toBe(engine)
    expect(t.seen).toContain(DRAFT)
    expect(t.seen).not.toContain(cardLead(t.card, 'ko'))
    expect(t.done.content).toBe(`${DRAFT}\n\n보냈어요.`)
    // nothing new on the wire: the card is the one every client knows
    expect(Object.keys(t.card).sort()).toEqual(['kind', 'options', 'question', 'requestId'])
  })

  test('the argument left out: no card opens, the call goes back to the AI, and its next call shows the draft', async () => {
    const t = await turn(...READS, ask(null), ask(DRAFT))
    expect(t.seen).toContain(DRAFT)
    expect(t.cards).toBe(1)
    expect(t.done.steps.filter((s) => s.tool === 'ask_user').map((s) => s.status)).toEqual(['error', 'ok'])
  })

  test('a question that stands on its own opens at once, with the server\'s line as before', async () => {
    const t = await turn({ tool: 'ask_user', args: { question: '금요일이 좋으세요, 월요일이 좋으세요?', options: [{ label: '금요일', value: 'send' }, { label: '월요일', value: 'mon' }], content: '' }, sayResult: true })
    expect(t.seen).toBe(cardLead(t.card, 'ko'))
    expect(t.done.content).toContain('{"answer":"send"}')
    expect(t.done.steps.filter((s) => s.tool === 'ask_user')).toHaveLength(1)
  })

  test('a draft the AI wrote itself is not shown twice', async () => {
    for (const said of [`이렇게 써 봤어요.\n\n> ${DRAFT.replace(/\n/g, '\n> ')}`, ENGLISH]) {
      const t = await turn({ say: said }, ask(said === ENGLISH ? ENGLISH : DRAFT), { say: '보냈어요.' })
      const key = letters(said === ENGLISH ? ENGLISH : DRAFT)
      expect(letters(t.seen).split(key)).toHaveLength(2)
    }
  })

  test('a text in another language than the chat never folds away before the question; a short note still does', async () => {
    // (Korean words enough that the server takes the chat as Korean: the directives are in Latin letters, and three plain
    // Latin words in quotes would count as asking for English: narrationScript)
    const korean = '화요일 만남을 정리해 주세요. '.repeat(30)
    const question = { tool: 'ask_user', args: { question: '이대로 할까요?', options: [{ label: '네', value: 'send' }] } }
    const t = await turn({ korean }, { say: ENGLISH }, question, { say: '끝났어요.' })
    expect(t.done.steps.some((s) => s.interim)).toBe(true)
    expect(letters(t.seen)).toContain(letters(ENGLISH))
    const note = await turn({ korean }, { say: '2 dates fit, so the choice is theirs.' }, question, { say: '끝났어요.' })
    // (in the finished answer: the card may open just before the stream names its call)
    expect(note.done.content).not.toContain('2 dates')
    expect(note.done.steps.some((s) => s.interim)).toBe(false)
  })

  test('the next call does not cut it', async () => {
    const t = await turn(ask(DRAFT), { tool: 'list', args: { path: '' } }, { say: '끝났어요.' })
    expect(t.done.content).toBe(`${DRAFT}\n\n끝났어요.`)
  })
})
