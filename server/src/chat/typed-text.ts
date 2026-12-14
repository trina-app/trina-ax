// What the person typed themselves in a user message (deep server review 2026-12-02, P1-1; re-audit 2026-12-03b P2-5).
//
// Most user messages are the person's own words; a message the server starts a turn with (a scheduled run's task, a
// skill draft's or a files ranking's ask) counts as before (re-audit 2026-12-03b keeps that: a scheduled run's task is
// its owner's text, and schedules the AI made are held by tools/schedules.ts madeWithoutCard). What does not count:
//   - an answer to the AI's cards (chat/open-questions.ts answerWords): with several questions it holds each question the
//     AI wrote and the option labels the AI wrote; only text the person typed into the card (an answer that is not one of
//     its options, a question's text box, the message box: chat/ask-form.ts) is theirs (`own`; a row saved before it
//     carries none: nothing counts). An answer from the message box that held the app's text keeps only the person's
//     words (recordAnswer keeps where they came from per question);
//   - a rewrite request in a skill draft chat (its list is the AI's draft) and a skill share's merge request (other
//     people's skill titles): NOT_TYPED_CID;
//   - text the app wrote into a send (web lib/provenance.ts: SendMessageBody prefill / notTyped, sentTyped): only what
//     the person changed or added; it is kept in answered_questions as one `typedOnly` entry (saveTypedOnly);
//   - a NEW message made from an existing one (an Edit: routes/chats.ts editMessage; a fork's copy: chat/fork.ts; rows
//     made before this by either: db-steps typedProvenanceBackfill): only the words the person changed or added count
//     (typedAfterEdit). Here the earlier message is read as its source (sourceTyped): a scheduled run's task, a server
//     ask (SERVER_CID) and another person's message are words the person did not write in this message.
// Every check that trusts "the person typed it" (the web address gate's typed links and sites, an explicit ask that
// skips a card, the person's own words for a paste or a name) reads a message through typedText, never its content.
import type { Database } from 'bun:sqlite'
import { siteOfHost } from '@mycel/shared/web-site'
import { extractUrls, typedHosts } from '../tools/url-extract'

/** client ids of user messages whose text the server put together from the AI's or other people's words, or wrote itself
 * (the continue after a restart, "rsm-": chat/restart-resume.ts): not typed */
const NOT_TYPED_CID = /^(answer|skd-rewrite|ssm|rsm)-/
/** client ids the server gives the user messages it writes itself (an answer to cards, a scheduled run "s-"/"n-",
 * onboarding and skill drafts, skill shares, a files ranking): as the SOURCE of a new message (an Edit, a fork's copy:
 * sourceTyped) none of it is the words the person writes there. A client-chosen id can only lower what counts. */
export const SERVER_CID = /^(answer|skd|skd-rewrite|skf|ssj|ssm|tfr|onb|s|n|rsm)-/

/** The columns typedText reads, for a messages row aliased `m` (content, its client id, its card answers). */
export const TYPED_COLS = (m: string) =>
  `${m}.content AS content, ${m}.client_message_id AS cid, ${m}.auto_sent AS auto, (SELECT aq.questions FROM answered_questions aq WHERE aq.message_id = ${m}.id) AS answered`

/** `auto`: messages.auto_sent (the server sent it: a scheduled run): read only as the source of a new message
 * (sourceTyped); absent in rows built by hand counts as 0 */
export interface TypedRow { content: string | null; cid: string | null; answered: string | null; auto?: number | null }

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
  if (r.answered === null) return NOT_TYPED_CID.test(r.cid ?? '') ? '' : r.content ?? ''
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

/** What of a message counts as the person's own when a NEW message is made from it (an Edit, a fork's copy): as typedText,
 * but a scheduled run's task (auto_sent), a message the server wrote (SERVER_CID) and a row marked so (`auto`: another
 * person's message, text the app wrote) count as none of it. */
export function sourceTyped(r: TypedRow): string {
  if (r.answered !== null) return typedText(r)
  return r.auto || SERVER_CID.test(r.cid ?? '') ? '' : r.content ?? ''
}

/** typedText of one message by id ('' for a missing one). */
export function typedTextOf(db: Database, messageId: string): string {
  const r = typedRowOf(db, messageId)
  return r ? typedText(r) : ''
}

/** the text as compared: NFKC, without zero-width and other format characters (U+200B, U+2060, the bidi marks ...) */
const clean = (s: string): string => s.normalize('NFKC').replace(/\p{Cf}/gu, '')
/** the pieces between white space */
const chunks = (s: string): string[] => s.split(/\s+/).filter(Boolean)
/** the whole words of a text (letters and digits), lower case */
const wordsOf = (s: string): string[] => clean(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** a link as written, up to white space or a quote (also one that does not parse) */
const RAW_LINK = /https?:\/\/[^\s<>"'`]*/gi
/** a host name anywhere, without the gate's look-around (a wider net than typedHosts) */
const ANY_HOST = /(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}/gi
/** the site a host counts as: its registrable domain, else the host itself (an IP address, an unknown ending) */
const siteKey = (host: string): string => { const h = host.toLowerCase().replace(/\.+$/, ''); return siteOfHost(h) ?? h }
/** the host text right after a link's scheme, read without parsing (a link the URL parser refuses still names a host) */
const rawHost = (link: string): string => /^https?:\/\/(?:[^@/?#\s]*@)?([^:/?#\s[\]()<>"'`,;!|{}]+)/i.exec(link)?.[1] ?? ''
const hostOf = (u: string): string => { try { return new URL(u).hostname } catch { return '' } }

/** Every site the text names, read with the gate's own extractors (tools/url-extract.ts extractUrls, typedHosts), the
 * host text of every link (one that does not parse included) and every host name in it. Never skips one. */
function sitesIn(text: string): Set<string> {
  const t = clean(text)
  const out = new Set<string>()
  const add = (h: string) => { if (h) out.add(siteKey(h)) }
  for (const u of extractUrls(t)) add(hostOf(u))
  for (const u of typedHosts(t)) add(hostOf(u))
  for (const m of t.matchAll(RAW_LINK)) add(rawHost(m[0]))
  for (const m of t.matchAll(ANY_HOST)) add(m[0])
  return out
}

/** The piece without every link that does not parse or whose site is one of `sites`, and without every host name of
 * one of `sites`; '' when no word is left. */
function withoutSites(piece: string, sites: Set<string>): string {
  let out = piece.replace(RAW_LINK, (m) => {
    const u = extractUrls(m)[0]
    if (!u) return ''
    return sites.has(siteKey(hostOf(u))) || sites.has(siteKey(rawHost(m))) ? '' : m
  })
  out = out.replace(ANY_HOST, (m) => (sites.has(siteKey(m)) ? '' : m))
  return wordsOf(out).length ? out : ''
}

/** The pieces of a user message that are not the person's own (its content less its typed pieces, each once). */
export function notTypedWords(r: TypedRow): string[] {
  const content = r.content ?? ''
  const typed = sourceTyped(r)
  if (typed === content) return []
  const left = new Map<string, number>()
  for (const w of chunks(typed)) left.set(w, (left.get(w) ?? 0) + 1)
  const out: string[] = []
  for (const w of chunks(content)) {
    const n = left.get(w) ?? 0
    if (n > 0) left.set(w, n - 1)
    else out.push(w)
  }
  return out
}

/**
 * The typed part of a new message `content` the person wrote starting from the message `before` (an Edit of it, its
 * copy): null when all of `before` was typed (the new message is all typed, as any message). Otherwise what the person
 * changed or added, in three steps that do not depend on order:
 *   1. every piece of `content` (between white space) that is exactly a piece of `before`'s words that were not typed
 *      (NFKC, format characters removed) is that piece again, left out (each once);
 *   2. of the rest, a piece whose every whole word occurs in the pieces of `before` step 1 did not match is the AI's
 *      words reworded (a link wrapped, punctuation added), left out;
 *   3. what is left loses every link or host name whose site `before`'s words name (read with the gate's extractors:
 *      sitesIn) and every link that does not parse.
 * Fails closed: a short word of the person's own that a changed piece of the AI's also holds is left out, and so is a
 * link of their own to a site the AI's words name. Lines are kept.
 */
export function typedAfterEdit(before: TypedRow, content: string): string | null {
  if (sourceTyped(before) === (before.content ?? '')) return null
  const ai = notTypedWords(before).map(clean)
  const sites = sitesIn(ai.join(' '))
  const left = new Map<string, number>()
  for (const p of ai) left.set(p, (left.get(p) ?? 0) + 1)
  const lines = clean(content).split('\n').map((line) => chunks(line).filter((p) => {
    const n = left.get(p) ?? 0
    if (n > 0) { left.set(p, n - 1); return false }
    return true
  }))
  const changed = new Set<string>()
  for (const [p, n] of left) if (n > 0) for (const w of wordsOf(p)) changed.add(w)
  return lines
    .map((pieces) => pieces.filter((p) => wordsOf(p).some((w) => !changed.has(w))).map((p) => withoutSites(p, sites)).filter(Boolean).join(' '))
    .filter(Boolean).join('\n')
}

/**
 * What of a send the person typed (SendMessageBody, web lib/provenance.ts): all of it (true) for their own box; nothing
 * for text the app wrote and sent as it is (`notTyped`); only what they changed or added to the text the app put in the
 * box (`prefill`: typedAfterEdit, as an Edit of a message that was not typed). The app's marks only make less count.
 */
export function sentTyped(b: { content: string; prefill?: string; notTyped?: true }): true | string {
  if (b.notTyped) return ''
  if (b.prefill === undefined || !b.prefill.trim()) return true
  return typedAfterEdit({ content: b.prefill, cid: null, answered: null, auto: 1 }, b.content) ?? ''
}

/** One card answer's own words given from the message box (TurnAnswerBody prefill / notTyped, kept on its row by
 * recordAnswer): only what the person typed, never the app's text that was in the box. */
export function ownFrom(own: string[], from: { prefill?: string; notTyped?: true } | undefined): string[] {
  if (!from || (!from.notTyped && (from.prefill === undefined || !from.prefill.trim()))) return own
  return own.map((s) => { const t = sentTyped({ content: s, ...from }); return t === true ? s : t }).filter(Boolean)
}

/** The answered_questions row of a message that answers no card but whose typed part is not all of it (typedAfterEdit):
 * one entry, `typedOnly`, that answeredNote and the card line leave out. */
export function typedOnlyRow(own: string): { question: string; answer: null; typed: true; own: string[]; typedOnly: true }[] {
  return [{ question: '', answer: null, typed: true, own: own ? [own] : [], typedOnly: true }]
}
export function saveTypedOnly(db: Database, messageId: string, own: string): void {
  db.query('INSERT OR REPLACE INTO answered_questions (message_id, questions) VALUES (?, ?)').run(messageId, JSON.stringify(typedOnlyRow(own)))
}

/** The typed row of a message by id (null for a missing one). */
export function typedRowOf(db: Database, messageId: string): TypedRow | null {
  return db.query(`SELECT ${TYPED_COLS('m')} FROM messages m WHERE m.id = ?`).get(messageId) as TypedRow | null
}

/** the settings key that says the rows below were looked at once (db-steps typedProvenanceBackfill) */
export const TYPED_BACKFILL_KEY = 'chat.typedProvenanceBackfill'

/**
 * Rows an Edit or a fork wrote before the typed marks (re-audit 2026-12-03b P2-5) carry no provenance, so all of their
 * text counted as typed. Once, at start: a user row without a mark whose earlier sibling in its chat (same parent: an
 * Edit makes a sibling) was not all typed, or was another person's, keeps only what typedAfterEdit leaves against that sibling (against each such
 * sibling, the shortest: which one was edited is not known, so the strictest); a fork's copy of a row that was not all
 * typed (its original: same time and text in the chat it came from) keeps the original's typed part. Repeated until
 * nothing changes, so an Edit of an Edit and a fork of a fork follow. The count of rows marked.
 */
export function backfillTypedProvenance(db: Database): number {
  const allTyped = (r: TypedRow) => sourceTyped(r) === (r.content ?? '')
  const noMark = 'NOT EXISTS (SELECT 1 FROM answered_questions aq WHERE aq.message_id = m.id)'
  const edits = db.query(`SELECT m.id, m.chat_id, m.parent_id, m.created_at, m.author_id, ${TYPED_COLS('m')} FROM messages m WHERE m.role = 'user' AND m.auto_sent = 0 AND ${noMark}
    AND EXISTS (SELECT 1 FROM messages s WHERE s.chat_id = m.chat_id AND s.role = 'user' AND s.id <> m.id AND s.parent_id IS m.parent_id AND s.created_at <= m.created_at)`)
  const siblings = db.query(`SELECT s.author_id, ${TYPED_COLS('s')} FROM messages s WHERE s.chat_id = ? AND s.role = 'user' AND s.id <> ? AND s.parent_id IS ? AND s.created_at <= ?`)
  const forks = db.query(`SELECT m.id, ${TYPED_COLS('m')}, (SELECT o.id FROM messages o JOIN chats c ON c.fork_of = o.chat_id WHERE c.id = m.chat_id AND o.role = 'user'
    AND o.created_at = m.created_at AND o.content = m.content LIMIT 1) AS orig FROM messages m WHERE m.role = 'user' AND m.fork_copy = 1 AND ${noMark}`)
  let total = 0
  for (let pass = 0; pass < 10; pass++) {
    let n = 0
    for (const m of edits.all() as (TypedRow & { id: string; chat_id: string; parent_id: string | null; created_at: string; author_id: string | null })[]) {
      if (!allTyped(m)) continue
      let own: string | null = null
      for (const s of siblings.all(m.chat_id, m.id, m.parent_id, m.created_at) as (TypedRow & { author_id: string | null })[]) {
        // another person's message (an Edit of it in a fork): none of it was this person's typing
        const src = s.author_id !== m.author_id ? { content: s.content, cid: null, answered: null, auto: 1 } : s
        const t = typedAfterEdit(src, m.content ?? '')
        if (t !== null && (own === null || t.length < own.length)) own = t
      }
      if (own !== null) { saveTypedOnly(db, m.id, own); n++ }
    }
    for (const m of forks.all() as (TypedRow & { id: string; orig: string | null })[]) {
      const o = m.orig ? typedRowOf(db, m.orig) : null
      if (!o || allTyped(o)) continue
      saveTypedOnly(db, m.id, sourceTyped(o)); n++
    }
    total += n
    if (!n) break
  }
  return total
}
