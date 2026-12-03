// What the person typed themselves in a user message (deep server review 2026-12-02, P1-1).
//
// Most user messages are the person's own words. Two kinds are not, though they are stored as the person's message
// (author = the person, auto_sent = 0):
//   - an answer to the AI's cards (chat/open-questions.ts answerWords): with several questions it holds each question
//     the AI wrote and the option labels the AI wrote; with one, the label. Only text the person typed into the card
//     (an answer that is not one of its options, a question's text box, the message box: chat/ask-form.ts) is theirs. answersToSave keeps that text per answer (`own`); an
//     answer row saved before it carries none, so nothing of such a message counts (fails closed).
//   - a rewrite request the server sends in a skill draft chat (onboarding/skill-draft.ts askRewrite): its list is
//     taken from the AI's own draft.
// Every check that trusts "the person typed it" (the web address gate's typed links and sites, an explicit ask that
// skips a card, the person's own words for a paste or a name) reads a message through typedText, never its content.
import type { Database } from 'bun:sqlite'

/** client ids of user messages whose text the server put together from the AI's words */
const NOT_TYPED_CID = /^(answer|skd-rewrite)-/

/** The columns typedText reads, for a messages row aliased `m` (content, its client id, its card answers). */
export const TYPED_COLS = (m: string) =>
  `${m}.content AS content, ${m}.client_message_id AS cid, (SELECT aq.questions FROM answered_questions aq WHERE aq.message_id = ${m}.id) AS answered`

export interface TypedRow { content: string | null; cid: string | null; answered: string | null }

/**
 * An `own` that the code before the re-audit of 2026-12-03 (P1-1) saved for a card that asks several: the whole text the
 * app composed, starting with the card's first numbered question (shared/src/ask-questions.ts askFormAnswer and
 * askQuestionsText). It holds the AI's questions and labels, so nothing of it counts (fails closed). The code since
 * keeps only the words of a question's text box and the message box there.
 */
function composedOwn(question: unknown, s: string): boolean {
  if (typeof question !== 'string' || !s.startsWith('1. ')) return false
  // any numbered line of the card's text (the AI writes the line above the questions too, which may hold one)
  const first = s.split('\n')[0]!
  return question.split('\n').some((l) => l === first)
}

/** The text of a user message the person typed themselves ('' when none of it is). */
export function typedText(r: TypedRow): string {
  if (r.answered === null && !NOT_TYPED_CID.test(r.cid ?? '')) return r.content ?? ''
  if (r.answered === null) return ''
  let list: unknown
  try { list = JSON.parse(r.answered) } catch { return '' }
  if (!Array.isArray(list)) return ''
  const out: string[] = []
  for (const a of list) {
    const own = a && typeof a === 'object' ? (a as { own?: unknown }).own : undefined
    const question = a && typeof a === 'object' ? (a as { question?: unknown }).question : undefined
    if (Array.isArray(own)) for (const s of own) if (typeof s === 'string' && s && !composedOwn(question, s)) out.push(s)
  }
  return out.join('\n')
}

/** typedText of one message by id ('' for a missing one). */
export function typedTextOf(db: Database, messageId: string): string {
  const r = db.query(`SELECT ${TYPED_COLS('m')} FROM messages m WHERE m.id = ?`).get(messageId) as TypedRow | null
  return r ? typedText(r) : ''
}
