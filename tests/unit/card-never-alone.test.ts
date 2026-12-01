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
