// A shared chat as a group chat with Trina in it (docs/decisions/20261210-shared-chat-group-chat.md; plan Phase 3b):
// the rules the chat page draws by, with no React, so they are unit tested (test/unit/group-chat.test.ts).
//   - the timeline: the conversation with the AI (its branch, `messages`) and the people messages
//     (GET /api/chats/:id/people-messages) merged by time; an answer stays where it started;
//   - where a send goes: shared/src/chat-send-route.ts ("@Trina" in the text asks her; docs/decisions/20261210-group-chat-at-only.md);
//   - an "@name" of a teammate who cannot see the chat: plain text, and a hint to the sender alone.
import { mentionCanStart, mentionParts, plainLine, type RunItem } from './rooms'
import type { MessageKey } from '../i18n/ko'
import { REPLY_QUOTE_MAX, type PeopleMessage, type ReplyQuote } from '@mycel/shared/api'
import { AI_CALL_NAMES, onlyCalls, withoutCalls } from '@mycel/shared'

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

/** One item of a group chat's runs (components/rooms/MessageRun.tsx MessageRuns, the rooms' own layout;
 * docs/decisions/20261210-group-chat-rooms-look.md): a row of the timeline, or a line about who changed its people. */
export type GroupRunItem<M, E> = RunItem & ({ kind: 'people' | 'message'; row: TimelineItem<M> } | { kind: 'event'; e: E })

/** The timeline as run items, as a room's messages: a person's people messages and their questions to Trina are one
 * author (a message to her starts no run of its own), each of her answers is the AI's, a who-sees line (`events`, oldest
 * first) is an event line in its place by time. A quiet line under an answer (the answer to its cards, the server's
 * continue after a restart) joins the run above it. `allHere`: nothing older is left to read (no line goes above the
 * first row read before that). */
export function groupRunItems<M extends { id: string; createdAt: string; role: string; author?: { id: string } | null; cardAnswer?: unknown; resumed?: unknown; local?: unknown }, E extends { at: string; kind: string; actor: string }>(timeline: readonly TimelineItem<M>[], events: readonly E[], allHere: boolean): GroupRunItem<M, E>[] {
  const out: GroupRunItem<M, E>[] = []
  const lines = (after: string | null, until: string | null) => {
    for (const e of events) if ((after === null || e.at > after) && (until === null || e.at <= until)) out.push({ kind: 'event', e, id: `event:${e.at}:${e.kind}:${e.actor}`, createdAt: e.at, author: null, event: true })
  }
  let prevAt: string | null = null
  timeline.forEach((x, k) => {
    const at = x.kind === 'message' ? x.m.createdAt : x.p.createdAt
    if (k > 0 || allHere) lines(prevAt, at)
    prevAt = at
    if (x.kind === 'people') return void out.push({ kind: 'people', row: x, id: x.p.id, createdAt: x.p.createdAt, author: x.p.author, authorKind: 'user' })
    const m = x.m
    const before = out.at(-1)
    // a quiet line under an answer: in the run above (its time is that run's, so a long answer does not cut it off)
    if (m.role === 'user' && (m.cardAnswer || m.resumed) && !m.local && before && !before.event)
      return void out.push({ kind: 'message', row: x, id: m.id, createdAt: before.createdAt, author: before.author, authorKind: before.authorKind })
    out.push({ kind: 'message', row: x, id: m.id, createdAt: m.createdAt, author: m.role === 'assistant' ? null : m.author ?? null, authorKind: m.role === 'assistant' ? 'ai' : 'user' })
  })
  if (timeline.length || allHere) lines(prevAt, null)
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
export function quoteLook(q: Pick<ReplyQuote, 'text' | 'deleted' | 'withheld'> & { ai?: boolean }, aiNames: readonly string[] = []): QuoteLook {
  if (q.deleted) return { state: 'deleted' }
  if (q.withheld) return { state: 'withheld' }
  return { state: 'text', text: quotePlain(q.text, !q.ai, aiNames) }
}

/** A quote's words as one plain line (docs/decisions/20261210-group-chat-rooms-look.md): no Markdown marks ("- **응답
 * 확인**: …" reads "응답 확인: …", QA 12-10), no code block, no table, no $math$ (an answer's start is often one of
 * them: the words around them stay), and a question's call to Trina taken out ("@트리나 정리해 줘" quotes as "정리해
 * 줘": the orange token said who it was for, the quote says what was asked). Nothing left: the plain text as it was. */
export function quotePlain(text: string, question = false, aiNames: readonly string[] = []): string {
  const words = (question ? withoutCalls(text, aiNames) : text)
    // fenced code (one the quote's cut left open runs to the end)
    .replace(/(^|\n)[ \t]*(```|~~~)[\s\S]*?(\n[ \t]*\2[^\n]*|$)/g, '$1 ')
    // table rows: a line that starts with "|" (its divider too)
    .replace(/^[ \t]*\|.*$/gm, ' ')
    // math: $$…$$ and $…$ (not a price: "$5" has no closing "$" before a space)
    .replace(/\$\$[\s\S]*?(\$\$|$)/g, ' ')
    .replace(/(^|[^\\$\w])\$(?!\s)[^$\n]+?(?<!\s)\$(?![\w$])/g, '$1 ')
  const out = plainLine(words).replace(/\s+/g, ' ').trim()
  return out || plainLine(text).replace(/\s+/g, ' ').trim()
}

/** A quote can be tapped to go to its original: not a fork's static copy, and not one with nothing to show */
export const quoteJumps = (q: Pick<ReplyQuote, 'static' | 'deleted' | 'withheld'>) => !q.static && !q.deleted && !q.withheld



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

/** "Sent a photo", "Sent 3 files": what a photo or a file sent alone says where its words would be (a quote of it, a
 * row of the conversations list or of 알림: the push's words, notifications/push-preview.ts) */
export function sentFilesText(t: (key: MessageKey, v?: Record<string, string | number>) => string, f: { n: number; photos: boolean }): string {
  return f.photos ? (f.n > 1 ? t('chat.group.sentPhotos', { n: f.n }) : t('chat.group.sentPhoto')) : f.n > 1 ? t('chat.group.sentFiles', { n: f.n }) : t('chat.group.sentFile')
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** One comment as a one-line preview ("이 채팅의 댓글", docs/decisions/20261211-comments-under-answers.md), read the
 * way its comment panel reads it: a call to Trina the comment still carries (a people message written before comments
 * moved under answers, migration 489, sometimes began with "@트리나", even glued to the next word or "@name") taken out,
 * its "@name"s of `mentioned` as name tokens (`userId`), one line; a photo or a file sent alone: "Sent a photo", "Sent 2
 * files" (`filesText`). Read time only: the stored words stay as they are. Nothing to show: no parts. */
export function commentPreview(p: { content: string; attachments?: readonly { kind?: string }[] | null }, mentioned: readonly { id: string; name: string }[], aiNames: readonly string[], filesText: (f: { n: number; photos: boolean }) => string): { text: string; userId?: string }[] {
  const names = [...new Set([...AI_CALL_NAMES, ...aiNames].filter(Boolean))].sort((a, b) => b.length - a.length)
  // a call glued to the "@name" after it ("@트리나@QA Member"): a leftover of the old box
  const alt = names.map((n) => escapeRe(n)).join('|')
  let s = p.content.replace(new RegExp(`(^|\\s)@(?:${alt})(?=@)`, 'giu'), '$1')
  // the calls as a question to her reads them ("@트리나야 요약해 줘" → "요약해 줘"), then one still glued to the first word
  // ("@트리나점심 …")
  s = onlyCalls(s, names) ? '' : withoutCalls(s, names)
  s = s.replace(new RegExp(`^\\s*@(?:${alt})(?=[\\p{L}\\p{N}])`, 'iu'), '').replace(/\s+/g, ' ').trim()
  if (!s) {
    const files = p.attachments ?? []
    return files.length ? [{ text: filesText({ n: files.length, photos: files.every((a) => a.kind === 'image') }) }] : []
  }
  const lower = new Set(names.map((n) => n.toLowerCase()))
  return mentionParts(s, mentioned.filter((m) => !lower.has(m.name.toLowerCase())))
}

