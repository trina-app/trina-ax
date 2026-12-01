// A card whose call's result never reached the AI (docs/decisions/20261201-connect-check-and-card-outcome.md): the
// answer was stopped, failed or ended while the card was open or its call was finishing, so the engine's session keeps
// that call as "interrupted / no result" (Claude Code fills in a call it never got an answer for). The person may still
// have done what the card asked: a connect card's connection is made the moment they press Connect. The turn keeps
// each such card (TurnExec.finish), and the person's next message in the same chat carries what each one really came
// to (earlierCardsBlock): a connect card's outcome is read from its connection as it is then, any other card's from how
// it closed. Kept in memory on the runtime, taken once; a server restart loses it (that answer then says it was
// interrupted by the restart, and the history has the rest).
import type { TurnRequest } from '@mycel/shared/api'
import { neutralizeTags } from './prompt'

export type CardClose = 'answered' | 'timeout' | 'turn_ended' | null

export interface EarlierCard {
  tool: string | null
  kind: TurnRequest['kind']
  /** what the card was about, in a few words (cardWhat) */
  what: string
  closed: CardClose
  answer: unknown
  /** the card's own outcome as it is now (connect-service.ts registers one), else null for the plain one */
  describe?: (closed: CardClose, answer: unknown) => string | null
}

/** how many cards one chat keeps for its person's next message (the newest) */
const KEEP_MAX = 10
const WHAT_MAX = 160
const ANSWER_MAX = 300

const kept = new WeakMap<object, Map<string, { why: string; cards: EarlierCard[] }>>()
const keyOf = (chatId: string, userId: string) => `${chatId}\n${userId}`

/** what a card was about: its question, its service or its site, short */
export function cardWhat(r: TurnRequest): string {
  const w = r.kind === 'ask_user' ? r.question : r.kind === 'connect_service' ? r.name : r.host
  const one = String(w ?? '').replace(/\s+/g, ' ').trim()
  return one.length > WHAT_MAX ? `${one.slice(0, WHAT_MAX - 1)}…` : one
}

/** The turn ended with these cards' results never given to the AI (`why`: how the answer ended, in words). */
export function keepEarlierCards(rt: object, chatId: string, userId: string, why: string, cards: EarlierCard[]): void {
  if (!cards.length) return
  let m = kept.get(rt)
  if (!m) { m = new Map(); kept.set(rt, m) }
  const k = keyOf(chatId, userId)
  const before = m.get(k)?.cards ?? []
  m.set(k, { why, cards: [...before, ...cards].slice(-KEEP_MAX) })
}

/** The cards kept for this person's next message in this chat, taken once (null: none). */
export function takeEarlierCards(rt: object, chatId: string, userId: string): { why: string; cards: EarlierCard[] } | null {
  const m = kept.get(rt)
  const k = keyOf(chatId, userId)
  const v = m?.get(k) ?? null
  if (v) m!.delete(k)
  return v
}

/** a card's outcome when it has no describer of its own: how it closed */
export function plainOutcome(closed: CardClose, answer: unknown): string {
  if (closed === 'answered') {
    const a = JSON.stringify(answer ?? null)
    return `the person answered ${a.length > ANSWER_MAX ? `${a.slice(0, ANSWER_MAX - 1)}…` : a} on the card, but the call's result never reached you, so whether the call then did its work is not known: check before you say it was done`
  }
  if (closed === 'timeout') return 'nobody answered the card in time; nothing was done through it'
  return 'the card closed unanswered when your answer ended; nothing was done through it'
}

/** The block in front of the person's next message: each card and what it came to. '' for none. */
export function earlierCardsBlock(v: { why: string; cards: EarlierCard[] } | null): string {
  if (!v?.cards.length) return ''
  const lines = v.cards.map((c) => {
    let outcome: string | null = null
    try { outcome = c.describe?.(c.closed, c.answer) ?? null } catch { outcome = null }
    return `- ${c.tool ?? c.kind} ${JSON.stringify(c.what)}: ${outcome ?? plainOutcome(c.closed, c.answer)}`
  })
  return [
    '<earlier_cards>',
    `Note from the server (the user did not write this): your previous answer in this chat ended (${v.why}) before the result of the card${v.cards.length > 1 ? 's' : ''} below reached you, so your session may show ${v.cards.length > 1 ? 'those calls' : 'that call'} as interrupted or with no result. What each card really came to, as it is now:`,
    neutralizeTags(lines.join('\n')),
    'Tell the user only these outcomes about them (never "interrupted" or "no result"). Do not raise the same card again unless its outcome says it is still needed or the user asks.',
    '</earlier_cards>',
  ].join('\n')
}
