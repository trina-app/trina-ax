// A shared chat as a group chat with Trina in it (docs/decisions/20261210-shared-chat-group-chat.md; plan Phase 3b):
// the rules the chat page draws by, with no React, so they are unit tested (test/unit/group-chat.test.ts).
//   - the timeline: the conversation with the AI (its branch, `messages`) and the people messages
//     (GET /api/chats/:id/people-messages) merged by time; an answer stays where it started;
//   - the box's switch ("✦ to Trina / to people"), remembered per chat on this device, starting on Trina;
//   - "Ask Trina" under my fresh people message, until someone else writes or a minute passes;
//   - an "@name" of a teammate who cannot see the chat: plain text, and a hint to the sender alone.
import { mentionCanStart } from './rooms'
import { readDraft, writeDraft } from './localData'
import { REPLY_QUOTE_MAX, type PeopleMessage, type ReplyQuote } from '@mycel/shared/api'

/** one row of the merged timeline: a message of the conversation (its index in `messages`) or a people message */
export type TimelineItem<M> = { kind: 'message'; m: M; i: number } | { kind: 'people'; p: PeopleMessage }

/** The conversation and the people messages by time. The conversation keeps its own order (its branch); each people
 * message goes before the first message of the conversation made after it. Each list loads its older pages only when
 * the reader scrolls up (lib/groupChat.ts olderToLoad), so while one still has older ones to read, the other shows nothing
 * older than the first it shows: the timeline starts at the later of the two (nothing out of order at the top).
 * `messagesComplete` / `peopleComplete`: that list has no older page left. */
export function mergeTimeline<M extends { createdAt: string }>(messages: readonly M[], people: readonly PeopleMessage[], messagesComplete: boolean, peopleComplete = true): TimelineItem<M>[] {
  const cutM = !messagesComplete && messages.length ? messages[0]!.createdAt : null
  const cutP = !peopleComplete && people.length ? people[0]!.createdAt : null
  const cut = cutM && cutP ? (cutM > cutP ? cutM : cutP) : cutM ?? cutP
  const ps = cut ? people.filter((p) => p.createdAt >= cut) : people
  const out: TimelineItem<M>[] = []
  let j = 0
  messages.forEach((m, i) => {
    if (cut && m.createdAt < cut) return
    while (j < ps.length && ps[j]!.createdAt < m.createdAt) out.push({ kind: 'people', p: ps[j++]! })
    out.push({ kind: 'message', m, i })
  })
  while (j < ps.length) out.push({ kind: 'people', p: ps[j++]! })
  return out
}

/** Which list reads its next older page when the reader reaches the top: the one the timeline starts at (its oldest
 * shown is the later of the two), or the one that still has older pages. Never both at once, never on opening. */
export function olderToLoad(firstMessageAt: string | null, convCursor: string | null, people: readonly PeopleMessage[], peopleCursor: string | null): 'conversation' | 'people' | null {
  if (!convCursor) return peopleCursor ? 'people' : null
  if (!peopleCursor) return 'conversation'
  const oldestPeople = people[0]?.createdAt
  if (!oldestPeople || !firstMessageAt) return 'conversation'
  return oldestPeople > firstMessageAt ? 'people' : 'conversation'
}

export type Side = 'trina' | 'people'

const sideKey = (chatId: string) => `addr:${chatId}`
/** The switch's side for this chat, as I left it on this device (a new chat: Trina) */
export const readSide = (userId: string, chatId: string): Side => (readDraft(userId, sideKey(chatId)) === 'people' ? 'people' : 'trina')
/** Kept with the drafts (gone at sign-out); Trina, the default, is not stored */
export const writeSide = (userId: string, chatId: string, side: Side) => writeDraft(userId, sideKey(chatId), side === 'people' ? 'people' : '')

/** how long "Ask Trina" stays under my fresh people message */
export const ASK_AI_MS = 60_000

/** The people message "Ask Trina" stands under now: my newest people message, if nobody else wrote after it (a people
 * message or a question to Trina of someone else's), it is less than a minute old, not deleted, and not asked already. */
export function askAiTarget<M extends { createdAt: string; role: string; author?: { id: string } | null; local?: unknown }>(items: readonly TimelineItem<M>[], meId: string, now: number, asked: ReadonlySet<string>): PeopleMessage | null {
  for (let k = items.length - 1; k >= 0; k--) {
    const it = items[k]!
    if (it.kind === 'people') {
      if (it.p.author?.id !== meId) return null
      // (a photo or a file sent alone has no words to ask her with)
      if (it.p.deleted || asked.has(it.p.id) || it.p.id.startsWith('local:') || !it.p.content.trim()) return null
      return now - Date.parse(it.p.createdAt) < ASK_AI_MS ? it.p : null
    }
    // a question someone else put to Trina after mine ends it; my own (or Trina's answer to me) does not count as
    // "someone else wrote"
    if (it.m.role === 'user' && it.m.author && it.m.author.id !== meId) return null
    if (it.m.role === 'user' && it.m.author?.id === meId && !it.m.local) return null
  }
  return null
}

/** "@name" of a teammate in the text who cannot see this chat (not in `audience`, not me): their names, for the
 * sender's own hint. `team`: the people this window knows (the directory). The longest name wins where one name starts
 * another, as mentions do. */
export function mentionsOutside(text: string, team: readonly { id: string; name: string }[], audience: readonly { id: string }[], meId: string, aiNames: readonly string[]): string[] {
  if (!text.includes('@')) return []
  const inside = new Set(audience.map((p) => p.id))
  const names = team.filter((p) => p.name).slice().sort((a, b) => b.name.length - a.name.length)
  const ai = aiNames.filter(Boolean).map((n) => n.toLowerCase())
  const out: string[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '@' || !mentionCanStart(text, i)) continue
    const rest = text.slice(i + 1)
    if (ai.some((n) => rest.toLowerCase().startsWith(n))) continue
    const hit = names.find((p) => rest.startsWith(p.name))
    if (hit && hit.id !== meId && !inside.has(hit.id) && !out.includes(hit.name)) out.push(hit.name)
  }
  return out
}

/** The ids of the people the text mentions by "@name" (only people of `audience`, never me), as the server keeps them */
export function mentionIds(text: string, audience: readonly { id: string; name: string }[], meId: string): string[] {
  if (!text.includes('@')) return []
  const names = audience.filter((p) => p.name && p.id !== meId).slice().sort((a, b) => b.name.length - a.name.length)
  const ids: string[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '@' || !mentionCanStart(text, i)) continue
    const hit = names.find((p) => text.startsWith(p.name, i + 1))
    if (hit && !ids.includes(hit.id)) ids.push(hit.id)
  }
  return ids
}

/** What a quote says: its words, or why there are none (deleted, withheld) */
export type QuoteLook = { state: 'text'; text: string } | { state: 'deleted' } | { state: 'withheld' }
export function quoteLook(q: Pick<ReplyQuote, 'text' | 'deleted' | 'withheld'>): QuoteLook {
  if (q.deleted) return { state: 'deleted' }
  if (q.withheld) return { state: 'withheld' }
  return { state: 'text', text: q.text.replace(/\s+/g, ' ').trim() }
}

/** A quote can be tapped to go to its original: not a fork's static copy, and not one with nothing to show */
export const quoteJumps = (q: Pick<ReplyQuote, 'static' | 'deleted' | 'withheld'>) => !q.static && !q.deleted && !q.withheld

/** A reply asks Trina when it quotes one of her answers (the shared sendRoute takes `{ ai }`) */
export const replyAsksAi = (q: Pick<ReplyQuote, 'kind' | 'ai'> | null | undefined) => !!q && q.kind === 'message' && !!q.ai

/** The newest of my people messages: where "read by N" goes */
export function myLatestPeople(people: readonly PeopleMessage[], meId: string): string | null {
  for (let k = people.length - 1; k >= 0; k--) if (people[k]!.author?.id === meId && !people[k]!.deleted) return people[k]!.id
  return null
}

const cutQuote = (s: string) => (s.length > REPLY_QUOTE_MAX ? `${s.slice(0, REPLY_QUOTE_MAX)}…` : s)
/** The quote of a people message, as the box's chip and the message on its way show it until the server's comes */
export const quoteOfPeople = (p: Pick<PeopleMessage, 'id' | 'author' | 'content' | 'attachments'>): ReplyQuote => {
  const files = !p.content.trim() && p.attachments?.length ? { n: p.attachments.length, photos: p.attachments.every((a) => a.kind === 'image') } : undefined
  return { kind: 'people', id: p.id, author: p.author, text: cutQuote(p.content), ...(files ? { files } : {}) }
}
/** The quote of a message of the conversation: one of Trina's answers (`ai`), or someone's question (their own words) */
export function quoteOfMessage(m: { id: string; role: string; author?: { id: string; name: string } | null; content: string; ownText?: string; withheld?: boolean }): ReplyQuote {
  if (m.role === 'assistant') return { kind: 'message', id: m.id, author: null, ai: true, text: m.withheld ? '' : cutQuote(m.content), ...(m.withheld ? { withheld: true as const } : {}) }
  return { kind: 'message', id: m.id, author: m.author ?? null, text: cutQuote(m.ownText ?? m.content) }
}
