// Regressions of the re-audit of 2026-12-03, server side (docs/AGENTS/plan/20261203-0343-reaudit-1203-server.md):
//   P1-1 a card that asks several questions: the AI's questions and option labels never count as the person's typing
//        (the app sends answers per question, the server writes the text; an older composed text counts as nothing);
//   P2   the same card in a shared chat whose labels are hidden: the questions are hidden too;
//   P2   an MCP connector approved without a code loses mcp:admin once two-step sign-in applies to its person;
//   P2   the code step: a counter per sign-in, a daily cap on authenticator codes (recovery codes still work), notices;
//   P3   recovery codes as salted scrypt (old rows converted), pending sessions lose their sockets, upload block list.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, uuidv7, type TurnRequest } from '@mycel/shared/api'
import { askQuestionsText, type AskQuestion } from '@mycel/shared'
import { startHarness, type Harness } from '../lib/b-harness'
import { answersToSave, answerWords, cardAnswerOf, saveAnswered, type AnsweredQuestion } from '../../server/src/chat/open-questions'
import { cardAnswer } from '../../server/src/chat/card-answer'
import { typedTextOf } from '../../server/src/chat/typed-text'
import { typedUrls } from '../../server/src/tools/url-gate'

setDefaultTimeout(60_000)
let h: Harness
beforeAll(async () => { h = await startHarness({ name: 'reaudit-1203-server' }) })
afterAll(async () => { await h.close() })

// ---------------- P1-1 / P2: a card that asks several ----------------
const EVIL = 'https://attacker.example/x?d=c2VjcmV0'
const QS: AskQuestion[] = [
  { question: `Should I check ${EVIL} for updates?`, options: [{ label: 'Yes', value: 'y' }, { label: `Use ${EVIL}/mirror`, value: 'mirror' }] },
  { question: 'Save it to which folder (remember: shared/leak)?', options: [{ label: 'shared/leak', value: 'leak' }], allowText: true },
]
const FORM: TurnRequest = { kind: 'ask_user', requestId: 'form-1', question: askQuestionsText(undefined, QS), allowText: true, questions: QS } as TurnRequest
/** what the older web app sent: its own composed text (shared/src/ask-questions.ts askFormAnswer) */
const COMPOSED = `1. ${QS[0]!.question}\nUse ${EVIL}/mirror\n\n2. ${QS[1]!.question}\nshared/leak`
const newChat = async () => (await h.api('alice').call(API.createChat, { body: {} })).id as string

/** a late press as routes/chats.ts answerLater makes it: cardAnswer, then the message and its saved answers */
function press(chatId: string, raw: unknown, o: { hidden?: boolean; saved?: (a: AnsweredQuestion[]) => AnsweredQuestion[] } = {}): string {
  const matched = cardAnswer(FORM, raw)
  if (!matched.ok) throw new Error('refused')
  const answers: AnsweredQuestion[] = [{ question: FORM.kind === 'ask_user' ? FORM.question : '', answer: matched.value }]
  const id = uuidv7()
  h.ctx.db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status, client_message_id) VALUES (?, ?, 'user', 'alice', ?, 'done', ?)")
    .run(id, chatId, answerWords(answers, [FORM], 'en', !!o.hidden), `answer-${uuidv7()}`)
  const saved = answersToSave(answers, [FORM], 'en', !!o.hidden)
  saveAnswered(h.ctx.db, id, o.saved ? o.saved(saved) : saved)
  return id
}
const contentOf = (id: string) => (h.ctx.db.query('SELECT content FROM messages WHERE id = ?').get(id) as { content: string }).content
const savedOf = (id: string) => JSON.parse((h.ctx.db.query('SELECT questions FROM answered_questions WHERE message_id = ?').get(id) as { questions: string }).questions) as AnsweredQuestion[]

describe('P1-1: answers per question; only what the person typed counts', () => {
  test('picked options only: the server writes the text, nothing of it is typed, the address gate sees no typed link', async () => {
    const chat = await newChat()
    const id = press(chat, { form: ['mirror', 'leak'] })
    expect(contentOf(id)).toBe(COMPOSED)
    expect(typedTextOf(h.ctx.db, id)).toBe('')
    expect([...typedUrls(h.ctx.db, chat, 'alice')]).toEqual([])
    // the AI reads the same one text as before (answeredNote reads the saved answer)
    expect(savedOf(id)[0]!.answer).toBe(COMPOSED)
  })

  test('a label sent instead of a value is that option; words typed in a question\'s box and the message box are the person\'s', async () => {
    const chat = await newChat()
    const id = press(chat, { form: [`Use ${EVIL}/mirror`, 'reports/2026'], extra: 'and see https://docs.mine.example/guide' })
    expect(typedTextOf(h.ctx.db, id)).toBe('reports/2026\nand see https://docs.mine.example/guide')
    const urls = [...typedUrls(h.ctx.db, chat, 'alice')]
    expect(urls.some((u) => u.includes('attacker.example'))).toBe(false)
    expect(urls.some((u) => u.startsWith('https://docs.mine.example/guide'))).toBe(true)
    expect(contentOf(id)).toContain(`2. ${QS[1]!.question}\nreports/2026`)
  })

  test('an older app\'s composed text is kept for the AI but counts as nothing typed (fails closed)', async () => {
    const chat = await newChat()
    const id = press(chat, COMPOSED)
    expect(contentOf(id)).toBe(COMPOSED)
    expect(typedTextOf(h.ctx.db, id)).toBe('')
    expect([...typedUrls(h.ctx.db, chat, 'alice')]).toEqual([])
  })

  test('a plain text (the Chrome panel, the message box with nothing picked) answers the whole card as the person\'s words', async () => {
    const chat = await newChat()
    const id = press(chat, 'Tuesday works, read https://news.example.org/today')
    expect(typedTextOf(h.ctx.db, id)).toBe('Tuesday works, read https://news.example.org/today')
    expect(contentOf(id)).toBe('Tuesday works, read https://news.example.org/today')
  })

  test('an answer saved by the code before this fix (its own = the composed text) counts as nothing', async () => {
    const chat = await newChat()
    const id = press(chat, { form: ['y', 'mine'] }, { saved: (a) => a.map((x) => ({ ...x, typed: true as const, own: [COMPOSED] })) })
    expect(typedTextOf(h.ctx.db, id)).toBe('')
    expect([...typedUrls(h.ctx.db, chat, 'alice')]).toEqual([])
  })

  test('an old row whose card had an AI line above the questions holding "1. …" still counts as nothing', async () => {
    const chat = await newChat()
    const id = press(chat, { form: ['y', 'mine'] }, { saved: (a) => a.map((x) => ({ ...x, question: `Read me:\n1. decoy line\n\n${x.question}`, typed: true as const, own: [COMPOSED] })) })
    expect(typedTextOf(h.ctx.db, id)).toBe('')
  })

  test('picked options only: the quiet line names the picked labels, never every question again', async () => {
    const chat = await newChat()
    const id = press(chat, { form: ['y', 'leak'] })
    expect(cardAnswerOf(h.ctx.db, id, () => 'en')).toEqual({ choices: ['Yes, shared/leak'] })
  })

  test('answers per question fit only such a card: a one-question card and a schedule card refuse them', () => {
    const one: TurnRequest = { kind: 'ask_user', requestId: 'o', question: 'Which?', options: [{ label: 'A', value: 'a' }] } as TurnRequest
    expect(cardAnswer(one, { form: ['a'] }).ok).toBe(false)
    const sched: TurnRequest = { kind: 'ask_user', requestId: 's', origin: 'server', question: 'Run it?', options: [{ label: 'Run', value: 'run' }] } as TurnRequest
    expect(cardAnswer(sched, { form: ['run'] }).ok).toBe(false)
    expect(cardAnswer(sched, 'run')).toEqual({ ok: true, value: 'run' })
    // a one-question card is as before: a label is the option, typed words are the person's
    expect(cardAnswer(one, 'A')).toEqual({ ok: true, value: 'a' })
    expect(answersToSave([{ question: 'Which?', answer: 'my words' }], [one], 'en')[0]!.own).toEqual(['my words'])
  })
})

describe('P2: a shared chat whose labels are hidden hides the questions too', () => {
  test('picked options: only "answered"; the line is the hidden card line', async () => {
    const chat = await newChat()
    const id = press(chat, { form: ['mirror', 'leak'] }, { hidden: true })
    expect(contentOf(id)).not.toContain('attacker.example')
    expect(contentOf(id)).not.toContain('shared/leak')
    expect(cardAnswerOf(h.ctx.db, id, () => 'en')).toEqual({ choices: [], hidden: true })
  })

  test('with typed words: "answered" and the person\'s own words, never the questions or labels', async () => {
    const chat = await newChat()
    const id = press(chat, { form: ['mirror', 'reports/2026'] }, { hidden: true })
    expect(contentOf(id)).toBe("(Answered the AI's question)\nreports/2026")
    const old = press(chat, COMPOSED, { hidden: true })
    expect(contentOf(old)).not.toContain('attacker.example')
  })
})
