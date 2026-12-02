// Every answer the person gives counts as a secret source (docs/AGENTS/plan/20261202-0337-ask-answer-secrets.md). QA on
// 0.32.1: a password the person typed on the AI's question card (ask_user) stayed in the clear in the call's step detail
// and in the step record of its result, because the turn's redactor read only the person's role='user' messages. Now a
// live card answer (TurnExec.answer), a card answered after its answer ended (open_questions.answer) and the answers kept
// with a later message (answered_questions) all join it. The wording: the "don't give the AI passwords" line only on a
// card asked while connecting a service, the connect rule about service keys only, the browser rule asks then types, and
// an old desktop app is told to update.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { harness, withOwner, type Harness } from './a-lib'
import { getChatRuntime, type ChatRuntime } from '../../server/src/chat/runtime'
import { TurnExec } from '../../server/src/chat/turn'
import { newId } from '../../server/src/db'
import { waitFor } from '../lib/wait'
import { answeredSecrets, answerTexts, secretsGiven, typedFromAnswers } from '../../server/src/chat/typed-secrets'
import { CONNECT_RULE } from '../../server/src/chat/prompt'
import { LIKE_CLAUDE_WEB_RULE } from '../../server/src/chat/web-action-rule'
import { deviceSection } from '../../server/src/chat/device-line'
import type { DeviceFacts } from '../../shared/src/device'
import { en } from '../../web/src/i18n/en'

const PASSWORD = 'Kx8-mint-22'
const OTP = '482913'

describe('answeredSecrets: what a card answer gives', () => {
  test('a password typed on a card that asks for one', () => {
    expect(answeredSecrets([{ question: 'What is the password for the shop site?', answer: PASSWORD }])).toEqual([PASSWORD])
    expect(answeredSecrets([{ question: '비밀번호를 알려 주세요', answer: 'sunny7day' }])).toEqual(['sunny7day'])
  })
  test('a one-time code typed on a card that asks for the code', () => {
    expect(answeredSecrets([{ question: 'Enter the 6-digit code the site sent you by text', answer: OTP }])).toEqual([OTP])
  })
  test('the value inside a longer answer, never an address', () => {
    expect(answeredSecrets([{ question: 'Which email and password should I use?', answer: `mina@example.org / ${PASSWORD}` }])).toEqual([PASSWORD])
  })
  test('"password: X" in an answer to any question', () => {
    expect(answeredSecrets([{ question: 'Anything else before I sign in?', answer: `the password is ${PASSWORD}` }])).toEqual([PASSWORD])
  })
  test('an ordinary answer stays (independent review of #937: a question with a word like key, code or 암호 in it)', () => {
    const plain: [string, string][] = [
      ['Which file should I use?', 'report-2024.xlsx'],
      ['Which key points should the summary cover?', 'pricing'],
      ['어떤 키워드로 검색할까요?', '2024년 매출'],
      ['¿Qué palabras clave uso?', 'ventas 2025'],
      ['Which key dates should I add?', 'Q3 2026, 12/15'],
      ['어떤 암호화폐를 볼까요?', '비트코인'],
      ['Which pins should I keep on the map?', 'Seoul'],
      ['Which code file should I open?', 'src/app.ts'],
      ['What is the error code?', 'E-4021'],
      ['Which code version should I use?', 'v2'],
      ['What is the error code?', '4021'],
      ['우편번호가 뭐예요?', '06236'],
      ['주문번호를 알려 주세요', '20261202'],
      ['Should I save the password in the browser?', 'sure'],
      ['Did the verification code arrive?', 'Nope'],
      ['Which account is the password reset for?', 'work'],
      ['비밀번호를 바꿀까요?', '바꿔줘요'],
    ]
    for (const [question, answer] of plain) expect({ question, got: answeredSecrets([{ question, answer }]) }).toEqual({ question, got: [] })
  })
  test('a picked option is never the person\'s text', () => {
    expect(answerTexts('keep', [{ value: 'keep' }])).toEqual([])
    expect(answerTexts(['keep', PASSWORD], [{ value: 'keep' }])).toEqual([PASSWORD])
  })
  test('a value typed into a page from a card answer counts as given, also when the question names no secret', () => {
    expect(typedFromAnswers(['Kx8mint22'], [{ question: 'How should I sign in to the shop?', answer: 'Kx8mint22' }])).toEqual(['Kx8mint22'])
    expect(typedFromAnswers(['sunny7day'], [{ question: '로그인 정보를 알려 주세요', answer: 'mina / sunny7day' }])).toEqual(['sunny7day'])
    expect(typedFromAnswers(['hunter22'], [{ question: 'What should I enter on the sign-in page?', answer: 'hunter22' }])).toEqual(['hunter22'])
    // a user name, a search of several words, and a value never given stay
    expect(typedFromAnswers(['mina'], [{ question: '로그인 정보를 알려 주세요', answer: 'mina / sunny7day' }])).toEqual([])
    expect(typedFromAnswers(['blue lamp'], [{ question: 'What should I search for?', answer: 'blue lamp' }])).toEqual([])
    expect(typedFromAnswers(['other99'], [{ question: 'How should I sign in?', answer: 'hunter22' }])).toEqual([])
    // ordinary values typed into a search or a form (re-review of #937)
    expect(typedFromAnswers(['headphones'], [{ question: 'What should I search for?', answer: 'headphones' }])).toEqual([])
    expect(typedFromAnswers(['2026'], [{ question: 'Which year?', answer: '2026' }])).toEqual([])
    expect(typedFromAnswers(['iPhone15'], [{ question: 'Which model should I look up?', answer: 'iPhone15' }])).toEqual([])
    // "password: X" in an answer reads like one in a message
    expect(secretsGiven([PASSWORD], [`password: ${PASSWORD}`])).toEqual([PASSWORD])
  })
})

// ---------------- the turn: step detail and step record ----------------
let h: Harness, rt: ChatRuntime
const spies: { mockRestore(): void }[] = []
const engines = new Map<string, (exec: TurnExec) => Promise<void>>()
const execs: TurnExec[] = []
async function setup(name: string) {
  spies.push(spyOn(TurnExec.prototype as any, 'execute').mockImplementation(async function (this: TurnExec) {
    execs.push(this)
    await engines.get(this.spec.chatId)?.(this)
  }))
  h = await harness(`ask-secrets-${name}`); await withOwner(h)
  rt = getChatRuntime(h.ctx)
}
afterEach(async () => {
  for (const s of spies.splice(0)) s.mockRestore()
  engines.clear(); execs.length = 0
  if (h) await h.close()
})
function newChat() {
  const id = newId()
  h.ctx.db.query('INSERT INTO chats(id,user_id) VALUES(?,?)').run(id, 'olga')
  return id
}
const send = (chatId: string, content = 'sign in to the shop site for me') => rt.createTurn({ chat: rt.store.chatRow(chatId)!, userId: 'olga', locale: 'en', windowId: null, clientKind: 'web', engine: 'api', model: null,
  user: { content, parentId: null, attachments: [], clientMessageId: crypto.randomUUID() } })
const execOf = (chatId: string) => execs.find((e) => e.spec.chatId === chatId)

/** an engine whose AI asks on a card (as the ask_user tool does: its step, the wait, the detail, the result) */
function asking(question: string, done: { resolve(): void }) {
  return async (exec: TurnExec) => {
    const x = exec as any
    x.onEvent({ type: 'tool_start', id: 'call-ask', name: 'mcp__team__ask_user', input: { question, allowText: true } }, [])
    const answer = await exec.waitForPerson({ kind: 'ask_user', requestId: crypto.randomUUID(), question, allowText: true } as any, { timeoutMs: 60_000 })
    exec.patchToolStep('ask_user', () => ({ detail: String(answer) }))
    x.onEvent({ type: 'tool_end', id: 'call-ask', ok: true, output: JSON.stringify({ answer }) }, [])
    done.resolve()
  }
}

async function cardReply(name: string, question: string, reply: string) {
  await setup(name)
  const chat = newChat()
  let resolve!: () => void
  const ended = new Promise<void>((r) => (resolve = r))
  engines.set(chat, asking(question, { resolve }))
  send(chat)
  expect(await waitFor(() => !!execOf(chat)?.waitingForPerson)).toBe(true)
  const exec = execOf(chat)!
  const card = exec.openRequests()[0]!.request.requestId
  expect(exec.answer(card, 'ask_user', reply)).toBe('ok')
  await ended
  return exec
}

describe('a card reply is hidden in the step and its record', () => {
  test('a card reply carrying a password', async () => {
    const exec = await cardReply('pw', 'What is the password for the shop site?', PASSWORD)
    const step = exec.steps.find((s) => s.tool === 'ask_user')!
    expect(step.detail).toBeDefined()
    expect(step.detail).not.toContain(PASSWORD)
    const notes = JSON.stringify((exec as any).stepNotes)
    expect(notes).not.toContain(PASSWORD)
    // and from here on in the answer, its audit lines and browser results
    expect(exec.redact(`signed in with ${PASSWORD}`)).not.toContain(PASSWORD)
  })
  test('a card reply carrying a one-time code', async () => {
    const exec = await cardReply('otp', 'Enter the 6-digit code the site sent you by text', OTP)
    const step = exec.steps.find((s) => s.tool === 'ask_user')!
    expect(step.detail).not.toContain(OTP)
    expect(JSON.stringify((exec as any).stepNotes)).not.toContain(OTP)
  })
  test('a card reply to a question that names no secret: hidden on its step once the AI types it into a page', async () => {
    const exec = await cardReply('typed', 'How should I sign in to the shop?', 'Kx8mint22')
    expect(exec.steps.find((s) => s.tool === 'ask_user')!.detail).toBe('Kx8mint22')
    exec.noteTypedSecrets('mcp__team__computer', { action: 'type', text: 'Kx8mint22' })
    expect(exec.steps.find((s) => s.tool === 'ask_user')!.detail).not.toContain('Kx8mint22')
    expect(JSON.stringify((exec as any).stepNotes)).not.toContain('Kx8mint22')
    expect(exec.redact('typed Kx8mint22')).not.toContain('Kx8mint22')
  })
  test('a question asked after connect_service in the same answer is marked as one about a key', async () => {
    const exec = await cardReply('keyask', 'Which file should I use?', 'a.txt')
    expect(exec.calledTool('connect_service')).toBe(false)
    exec.addStep({ kind: 'tool', tool: 'connect_service', label: 'Connecting', status: 'ok' })
    expect(exec.calledTool('connect_service')).toBe(true)
  })
  test('an ordinary card reply stays as the person wrote it', async () => {
    const exec = await cardReply('plain', 'Which file should I use?', 'report-2024.xlsx')
    expect(exec.steps.find((s) => s.tool === 'ask_user')!.detail).toBe('report-2024.xlsx')
  })
})

describe('the other ask paths', () => {
  /** a later message of the person that answered the AI's card after its answer ended (answered_questions) */
  test('a card answered after its answer ended: the next turns hide it', async () => {
    await setup('later')
    const chat = newChat()
    const msg = newId()
    h.ctx.db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status, created_at) VALUES (?, ?, 'user', 'olga', ?, 'done', ?)").run(msg, chat, PASSWORD, new Date(Date.now() - 60_000).toISOString())
    h.ctx.db.query('INSERT INTO answered_questions (message_id, questions) VALUES (?, ?)').run(msg, JSON.stringify([{ question: 'What is the password for the shop site?', answer: PASSWORD, typed: true }]))
    let resolve!: () => void
    const ran = new Promise<void>((r) => (resolve = r))
    let said = ''
    engines.set(chat, async (exec) => { said = exec.redact(`I typed ${PASSWORD} into the page`); resolve() })
    send(chat, 'go on')
    await ran
    expect(said).not.toContain(PASSWORD)
  })
  test('a card answered while its next turn has not started (open_questions.answer)', async () => {
    await setup('open')
    const chat = newChat()
    let resolve!: () => void
    const ran = new Promise<void>((r) => (resolve = r))
    let said = '', given: string[] = []
    engines.set(chat, async (exec) => {
      // a card of an earlier answer of this chat, answered and waiting for its turn
      const asked = newId()
      h.ctx.db.query("INSERT INTO messages (id, chat_id, role, content, status, created_at) VALUES (?, ?, 'assistant', 'asked', 'done', ?)").run(asked, chat, new Date().toISOString())
      h.ctx.db.query('INSERT INTO open_questions (request_id, chat_id, message_id, turn_id, user_id, request, answer, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(crypto.randomUUID(), chat, asked, 'turn-before', 'olga', JSON.stringify({ kind: 'ask_user', requestId: 'r1', question: 'Enter the verification code', allowText: true }), JSON.stringify(OTP), new Date().toISOString())
      said = exec.redact(`the code ${OTP} worked`)
      given = exec.givenAmong([OTP])
      resolve()
    })
    send(chat, 'continue')
    await ran
    expect(said).not.toContain(OTP)
    expect(given).toEqual([OTP])
  })
})

describe('the wording', () => {
  test('the card\'s line is about a service\'s key and the connect card, not passwords', () => {
    expect(en['ask.noSecrets']).toMatch(/key or token/)
    expect(en['ask.noSecrets']).not.toMatch(/password/i)
  })
  test('the connect rule covers keys for connecting a service, not a browser sign-in', () => {
    expect(CONNECT_RULE).toContain('This is only about keys and tokens for connecting a service: it does not cover signing in to a website in the browser')
    expect(CONNECT_RULE).not.toContain('Never ask for a key, token or password in the chat')
  })
  test('the browser rule: ask for a missing password, then type it; no "change it afterwards"', () => {
    expect(LIKE_CLAUDE_WEB_RULE).toContain('ask them for it, then type it yourself')
    expect(LIKE_CLAUDE_WEB_RULE).toContain('never tell them to change it afterwards')
  })
  test('an old desktop app: the AI tells the person to update it, in everyday words', () => {
    const old: DeviceFacts = { kind: 'desktop', os: 'windows', appVersion: '0.20.1' } as DeviceFacts
    const s = deviceSection({ current: old, others: [], changedFrom: null, appBrowser: true })
    expect(s).toContain('this desktop app needs an update before you can type passwords for them')
    expect(s).toContain('without version numbers or technical terms')
  })
})
