// A card the AI raises never shows alone (docs/decisions/20261201-card-never-alone.md). The owner: "왜 설명도 안 해 주고
// 카드만 띄우냐": an answer that was only a connect card. Guard over every card kind (TurnRequest) and every app
// language: each kind has its plain line, and a turn that shows a card always has words, from the AI or the server.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, Locale, TurnRequest, type Message } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { CARD_LEAD, cardEnd, cardLead, type CardOutcome } from '../../server/src/chat/card-lead'
import { tr } from '../../server/src/chat/i18n'
import { CARD_NOT_ALONE_RULE } from '../../server/src/chat/prompt'

setDefaultTimeout(60_000)

const KINDS = TurnRequest.options.map((o) => o.shape.kind.value)
const LOCALES = Locale.options

/** several cards of every kind: names, hosts and flags that change the line (held-out values, no one service) */
const SAMPLES: Record<TurnRequest['kind'], TurnRequest[]> = {
  connect_service: [
    { kind: 'connect_service', requestId: 'r1', target: 'service', name: 'Acme Notes', scope: 'personal' },
    { kind: 'connect_service', requestId: 'r2', target: 'google_drive', name: 'Google Drive', scope: 'personal', reconnect: true },
    { kind: 'connect_service', requestId: 'r3', target: 'google_app', name: 'Kalender Tim', scope: 'personal' },
  ],
  ask_user: [
    { kind: 'ask_user', requestId: 'r4', question: 'Which of the two price lists should the quote use?' },
    { kind: 'ask_user', requestId: 'r5', question: 'Move 3 files to the trash?', origin: 'server' },
  ],
  browser_site: [
    { kind: 'browser_site', requestId: 'r6', url: 'http://10.0.0.7/wiki', host: '10.0.0.7' },
    { kind: 'browser_site', requestId: 'r7', url: 'https://shop.example.org/cart', host: 'shop.example.org', chrome: true },
  ],
  dev_env_site: [{ kind: 'dev_env_site', requestId: 'r8', host: 'registry.example.net' }],
}

describe('every card kind has its line in every app language', () => {
  test('the kinds with a line are exactly the TurnRequest kinds (a new kind needs one)', () => {
    expect(Object.keys(CARD_LEAD).sort()).toEqual([...KINDS].sort())
    expect(Object.keys(SAMPLES).sort()).toEqual([...KINDS].sort())
  })
  for (const kind of KINDS) {
    test(`${kind}: a plain line per locale, its name or host in it, no placeholder left`, () => {
      for (const r of SAMPLES[kind]) {
        TurnRequest.parse(r)
        const en = cardLead(r, 'en')
        for (const L of LOCALES) {
          const line = cardLead(r, L)
          expect(line.trim().length, `${kind} ${L}`).toBeGreaterThan(10)
          expect(line, `${kind} ${L}`).not.toMatch(/\{\w+\}/)
          if (L !== 'en') expect(line, `${kind} ${L} is translated`).not.toBe(en)
          // a card's own name or host, never its id or a raw path
          if (r.kind === 'connect_service') expect(line).toContain(r.name)
          if (r.kind === 'browser_site' || r.kind === 'dev_env_site') expect(line).toContain(r.host)
          expect(line).not.toContain(r.requestId)
        }
      }
    })
  }
  test('every outcome has its line in every language', () => {
    for (const o of ['open', 'waiting', 'answered', 'timeout', 'ended'] satisfies CardOutcome[]) {
      for (const L of LOCALES) {
        const line = cardEnd(o, L)
        expect(line.trim().length, `${o} ${L}`).toBeGreaterThan(5)
        expect(line).not.toMatch(/\{\w+\}/)
      }
    }
    // Korean particles after a value come out in their read form
    expect(tr('cardLeadConnect', 'ko', { name: 'Acme' })).not.toContain('(')
  })
  test('the prompt rule is one general sentence pair: no service, site or tool name', () => {
    expect(CARD_NOT_ALONE_RULE).not.toMatch(/Google|Gmail|Drive|Slack|connect_service|ask_user|delete_files|Chrome/)
    expect(CARD_NOT_ALONE_RULE).toMatch(/before a call/i)
    expect(CARD_NOT_ALONE_RULE).toMatch(/after the card closes/i)
  })
})

// a turn with a fake engine: the calls written so the message quotes no address as the person's own words
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d).replace(/\//g, '\\u002f')).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()

describe('a turn that shows a card always has words', () => {
  let h: Harness
  let alice: TestSocket
  beforeAll(async () => {
    // safety cards wait inside their call here (with a short limit); the AI's questions wait after the answer
    h = await startHarness({ name: 'card-never-alone', askUserTimeoutMs: 1500, stallTimeoutMs: 60_000 })
    alice = await h.ws('alice', { windowId: 'win-cna-main' })
    await alice.next('hello')
  })
  afterAll(async () => { alice?.close(); await h?.close() })

  const put = (rel: string) => { const f = path.join(h.team, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x\n') }
  async function turn(locale: Locale, content: string, onCard?: (turnId: string, r: TurnRequest) => Promise<void>) {
    h.ctx.db.query('UPDATE users SET locale = ? WHERE id = ?').run(locale, 'alice')
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const from = alice.frames.length
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
    const card = (await alice.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request as TurnRequest
    if (onCard) await onCard(r.turnId, card)
    const done = (await alice.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)).data.message as Message
    // what the stream showed agrees with what was saved (the server's line taken back by a reset when words came)
    let streamed = ''
    for (const f of alice.frames.slice(from)) {
      if (f.type !== 'message.delta' || f.data.messageId !== r.assistantMessage.id) continue
      streamed = f.data.reset ? streamed.slice(0, f.data.offset) : streamed + f.data.text
    }
    expect(streamed).toBe(done.content)
    return { card, done }
  }

  test('the AI asks with no words: the server says what the question card is for (en, ko)', async () => {
    for (const L of ['en', 'ko'] as const) {
      const { card, done } = await turn(L, fake({ tool: 'ask_user', args: { question: 'Red or blue?', options: [{ label: 'Red', value: 'red' }, { label: 'Blue', value: 'blue' }] } }))
      expect(card.kind).toBe('ask_user')
      expect(done.content).toBe(cardLead(card, L))
    }
  })

  test('the AI wrote its own line before the card: no server line', async () => {
    const said = 'I need the color first, so here is a question card.'
    const { done } = await turn('en', fake({ say: said }, { tool: 'ask_user', args: { question: 'Red or blue?', options: [{ label: 'Red', value: 'red' }, { label: 'Blue', value: 'blue' }] } }))
    expect(done.content).toBe(said)
  })

  test('Korean words before the card (an interim piece shown at its place): no server line, the words are the answer', async () => {
    const said = '색을 먼저 정해야 해서 질문 카드를 띄울게요.'
    const { done } = await turn('ko', fake({ say: said }, { tool: 'ask_user', args: { question: 'Red or blue?', options: [{ label: 'Red', value: 'red' }, { label: 'Blue', value: 'blue' }] } }))
    expect(done.content).toBe(said)
  })

  test('the AI speaks after the card: its words take the server line\'s place', async () => {
    const { done } = await turn('en', fake({ tool: 'ask_user', args: { question: 'Which month?', allowText: true } }, { say: 'Pick the month on the card and I will make the report.' }))
    expect(done.content).toBe('Pick the month on the card and I will make the report.')
  })

  test('a server confirmation nobody answers: its line, then that nothing was done (es, ja)', async () => {
    for (const L of ['es', 'ja'] as const) {
      put(`users/alice/CNA-${L}/old.txt`)
      const { card, done } = await turn(L, fake({ tool: 'delete_files', args: { paths: [`users/alice/CNA-${L}/old.txt`] } }))
      expect(card).toMatchObject({ kind: 'ask_user', origin: 'server' })
      expect(done.content).toBe(`${cardLead(card, L)}\n\n${cardEnd('timeout', L)}`)
    }
  })

  test('a server confirmation answered with no words after: its line, then the answer was taken (id)', async () => {
    put('users/alice/CNA-id/old.txt')
    const { card, done } = await turn('id', fake({ tool: 'delete_files', args: { paths: ['users/alice/CNA-id/old.txt'] } }), async (turnId, r) => {
      const yes = r.kind === 'ask_user' ? r.options?.[0]?.value : null
      await h.api('alice').call(API.answerTurn, { params: { id: turnId }, body: { kind: 'ask_user', requestId: r.requestId, answer: yes ?? null } })
    })
    expect(done.content).toBe(`${cardLead(card, 'id')}\n\n${cardEnd('answered', 'id')}`)
  })

  test('a connect card with no words: the server names the service and what the card is for (zh)', async () => {
    const { card, done } = await turn('zh', fake({ tool: 'connect_service', args: { name: 'Lumen Notes', kind: 'mcp', url: 'https://lumen.example.com/mcp', auth: 'none' } }))
    expect(card.kind).toBe('connect_service')
    expect(done.content.startsWith(cardLead(card, 'zh'))).toBe(true)
    expect(done.content).toContain('Lumen Notes')
  })
})

// Cards wait inside the call (docs/decisions/20261201-card-never-alone.md "Cards wait inside the call"): like Claude
// Code's permission prompt, a card answered while it waits is the same call's result and the answer goes on; a card
// still open after the wait stays open (kept with its call) and the AI goes on with the rest of the work.
describe('a card answered mid-answer is the same call\'s result, and the answer goes on', () => {
  let h: Harness
  let alice: TestSocket
  beforeAll(async () => {
    h = await startHarness({ name: 'card-waits-in-call', askUserTimeoutMs: 2500, stallTimeoutMs: 60_000, safetyCardsWait: true })
    alice = await h.ws('alice', { windowId: 'win-cwic-main' })
    await alice.next('hello')
  })
  afterAll(async () => { alice?.close(); await h?.close() })

  const abs = (rel: string) => path.join(h.team, ...rel.split('/'))
  const put = (rel: string) => { fs.mkdirSync(path.dirname(abs(rel)), { recursive: true }); fs.writeFileSync(abs(rel), 'x\n') }
  const rows = (table: string, chatId: string) => (h.ctx.db.query(`SELECT COUNT(*) n FROM ${table} WHERE chat_id = ?`).get(chatId) as { n: number }).n
  /** one turn: the card, then (answer) the press while the call waits; the finished answer and what the chat holds */
  async function turn(content: string, answer?: (r: TurnRequest) => unknown) {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
    const card = (await alice.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request as TurnRequest
    if (answer) await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: card.kind as 'ask_user', requestId: card.requestId, answer: answer(card) as string } })
    const done = (await alice.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)).data.message as Message
    const closed = alice.frames.some((f) => f.type === 'turn.request.closed' && f.data.requestId === card.requestId && f.data.reason !== 'answered')
    return { chatId: chat.id, card, done, closed, users: (h.ctx.db.query("SELECT COUNT(*) n FROM messages WHERE chat_id = ? AND role = 'user'").get(chat.id) as { n: number }).n }
  }
  const NEXT = { say: '\n\nNEXT-STEP' }
  const firstOption = (r: TurnRequest) => (r.kind === 'ask_user' ? r.options?.[0]?.value : null)
  const lastOption = (r: TurnRequest) => (r.kind === 'ask_user' ? r.options?.at(-1)?.value : null)

  test('ask_user: the answer comes back to the same call; one message, one turn, nothing left open', async () => {
    const t = await turn(fake({ tool: 'ask_user', args: { question: 'Red or blue?', options: [{ label: 'Red', value: 'red' }, { label: 'Blue', value: 'blue' }] }, sayResult: true }, NEXT), () => 'blue')
    expect(t.card).not.toHaveProperty('expiresAt')
    expect(t.done.content).toContain('{"answer":"blue"}')
    expect(t.done.content).toContain('NEXT-STEP')
    expect(t.users).toBe(1)
    expect(rows('open_questions', t.chatId)).toBe(0)
  })

  test('a server confirmation (delete) pressed yes: the same call runs it and the answer goes on', async () => {
    put('users/alice/CWIC/yes.txt')
    const t = await turn(fake({ tool: 'delete_files', args: { paths: ['users/alice/CWIC/yes.txt'] }, sayResult: true }, NEXT), firstOption)
    expect(t.card).toMatchObject({ kind: 'ask_user', origin: 'server' })
    expect(t.card).not.toHaveProperty('expiresAt')
    expect(fs.existsSync(abs('users/alice/CWIC/yes.txt'))).toBe(false)
    expect(t.done.content).not.toContain('waiting_for_user')
    expect(t.done.content).toContain('NEXT-STEP')
    expect(t.users).toBe(1)
    expect(rows('open_questions', t.chatId)).toBe(0)
  })

  test('pressed no: the call says the person said no, in the same answer, and the answer goes on', async () => {
    put('users/alice/CWIC/no.txt')
    const t = await turn(fake({ tool: 'delete_files', args: { paths: ['users/alice/CWIC/no.txt'] }, sayResult: true }, NEXT), lastOption)
    expect(fs.existsSync(abs('users/alice/CWIC/no.txt'))).toBe(true)
    expect(t.done.content).toContain('The user did not allow this')
    expect(t.done.content).toContain('NEXT-STEP')
    expect(rows('open_questions', t.chatId)).toBe(0)
  })

  test('nobody presses within the wait: the card stays open (kept with its call), the AI is told so and goes on', async () => {
    for (const [what, ds] of [
      ['delete', [{ tool: 'delete_files', args: { paths: ['users/alice/CWIC/later.txt'] }, sayResult: true }]],
      ['question', [{ tool: 'ask_user', args: { question: 'Which month?', allowText: true }, sayResult: true }]],
    ] as const) {
      put('users/alice/CWIC/later.txt')
      const t = await turn(fake(...ds, NEXT))
      expect(t.closed, what).toBe(false)
      expect(rows('open_questions', t.chatId), what).toBe(1)
      expect(t.done.content, what).toMatch(/waiting_for_user|"asked":true/)
      expect(t.done.content, what).not.toContain('End your answer')
      expect(t.done.content, what).toContain('NEXT-STEP')
      expect(fs.existsSync(abs('users/alice/CWIC/later.txt'))).toBe(true)
    }
  })

  test('two deletes in one answer: the second card waits its turn behind the first, never refused as busy', async () => {
    put('users/alice/CWIC/a.txt'); put('users/alice/CWIC/b.txt')
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: fake({ agents: [], alongside: [{ tool: 'delete_files', args: { paths: ['users/alice/CWIC/a.txt'] } }, { tool: 'delete_files', args: { paths: ['users/alice/CWIC/b.txt'] }, delay: 300 }] }, NEXT), clientMessageId: cm(), attachmentIds: [] } })
    const answeredIds = new Set<string>()
    for (let i = 0; i < 2; i++) {
      const c = (await alice.next('turn.request', (f) => f.data.turnId === r.turnId && !answeredIds.has(f.data.request.requestId), 20_000)).data.request as TurnRequest
      answeredIds.add(c.requestId)
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: c.requestId, answer: firstOption(c) as string } })
    }
    const done = (await alice.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)).data.message as Message
    expect(fs.existsSync(abs('users/alice/CWIC/a.txt'))).toBe(false)
    expect(fs.existsSync(abs('users/alice/CWIC/b.txt'))).toBe(false)
    expect(done.content).toContain('NEXT-STEP')
    expect(done.content).not.toContain('another card is waiting')
  })
})
