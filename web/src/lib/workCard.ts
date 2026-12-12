// The work card beside a chat (components/chat/WorkCard.tsx; plan docs/AGENTS/plan/20261209-2334-shared-chat-3c.md):
// what it lists and where it floats. Pure, so the unit tests read it without a page.
//
// - Files: from the messages this person already has on screen (nothing else is read, so the card never names a file
//   they could not see): what Trina saved (Message.files.saved; one a later step put in the trash is left out) and what
//   people sent from their computer (attachments: an upload, or a file kept with a shared chat; a team file someone
//   pointed at is not this chat's). Newest first, each file once, at most WORK_FILES_MAX.
// - Folder: the chat's project folder; outside projects, the folder of the newest file Trina saved; else none.
// - Room: the card floats in the chat's right margin only when the chat column is at least the message column plus the
//   card and its gaps wide (about a 1440 px window with the chat list open). The message column then moves left as much
//   as it must (`shift`, a right padding of the column's area) so nothing is under the card.
import type { Attachment, FileChangeSummary, UserRef } from '@mycel/shared/api'

export const WORK_FILES_MAX = 3
/** the message column's width at the default chat width and text size (Chat.tsx max-w-(--chat-col), its padding
 * included: lib/chatWidth.ts chatColumnPx) */
export const CHAT_COLUMN = 768
/** the card's width and the gap on each side of it */
export const WORK_CARD_W = 248
export const WORK_CARD_GAP = 16
const RESERVE = WORK_CARD_W + 2 * WORK_CARD_GAP

export type WorkFile = {
  key: string
  name: string
  /** where it is in the team folder ('' for a chat's own file) */
  path: string
  /** a file kept with a shared chat (opened through the chat's own route) */
  chatFileId?: string
  /** who: Trina, or the person who sent it */
  by: { kind: 'ai' } | { kind: 'person'; user: UserRef | null }
  at: string
}

/** what the card reads of a message (a message of the conversation, or a group chat's people message) */
export type WorkMessage = {
  id: string
  role: 'user' | 'assistant'
  author: UserRef | null
  createdAt: string
  attachments?: readonly Attachment[]
  files?: FileChangeSummary | null
}

const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1)

/** The chat's newest files, newest first (each once). */
export function workFiles(messages: readonly WorkMessage[], max = WORK_FILES_MAX): WorkFile[] {
  const out: WorkFile[] = []
  const seen = new Set<string>()
  for (let i = messages.length - 1; i >= 0 && out.length < max; i--) {
    const m = messages[i]!
    const add = (f: WorkFile) => { if (out.length < max && !seen.has(f.key)) { seen.add(f.key); out.push(f) } }
    if (m.role === 'assistant') {
      for (const s of [...(m.files?.saved ?? [])].reverse()) if (!s.trashId && s.path) add({ key: `p:${s.path}`, name: baseName(s.path), path: s.path, by: { kind: 'ai' }, at: m.createdAt })
    }
    for (const a of [...(m.attachments ?? [])].reverse()) {
      if (a.unavailable || a.source === 'team') continue
      const ai = a.origin === 'ai' || a.origin === 'shared-copy'
      if (a.source === 'chat') add({ key: `c:${a.id}`, name: a.name, path: '', chatFileId: a.id, by: ai ? { kind: 'ai' } : { kind: 'person', user: m.author }, at: m.createdAt })
      else if (a.path) add({ key: `p:${a.path}`, name: a.name, path: a.path, by: { kind: 'person', user: m.author }, at: m.createdAt })
    }
  }
  return out
}

/** The folder "Show in folder" opens: the project's, else the folder of the newest file Trina saved there; null: none. */
export function workFolder(projectFolder: string | null | undefined, files: readonly WorkFile[]): string | null {
  if (projectFolder != null) return projectFolder
  const f = files.find((x) => x.by.kind === 'ai' && x.path)
  if (!f) return null
  const i = f.path.lastIndexOf('/')
  return i > 0 ? f.path.slice(0, i) : null
}

/** Whether the card floats in a chat area this wide, and how far the message column (`column` px wide: the person's
 * chat width at their text size) moves left for it. */
export function workCardRoom(width: number, column = CHAT_COLUMN): { floats: boolean; shift: number } {
  if (!(width >= column + RESERVE)) return { floats: false, shift: 0 }
  return { floats: true, shift: Math.max(0, 2 * RESERVE + column - width) }
}

/** Who has a shared chat open now, me included (last): the server's list names only the others (chat/people-messages.ts
 * chatWatchers never names the caller), and my own window has it open, so I am added here from my session. null (not
 * known, the read failed, or a chat that says nothing about who is in it: a confidential one) stays null. */
export function withMe<P extends { id: string }>(others: readonly P[] | null, me: P): P[] | null {
  return others ? [...others.filter((p) => p.id !== me.id), me] : null
}

/** how many of the newest comments the card's 댓글 section shows */
export const WORK_COMMENTS_SHOWN = 2

/** what the card reads of a comment (a people message of the chat, store/peopleMessages.ts ViewPeople) */
export type WorkCommentItem = { id: string; author: UserRef | null; createdAt: string; answerId?: string | null; deleted?: true }

/** The comments I may see, oldest first: deleted ones left out, and every comment under an answer withheld from me (its
 * id in `withheld`; the server leaves those out already, this keeps a comment that came by another way off screen too).
 * "이 채팅의 댓글" (components/chat/Comments.tsx AllComments) and the work card read the same list. */
export function visibleComments<C extends WorkCommentItem>(items: readonly C[], withheld: ReadonlySet<string>): C[] {
  return items.filter((p) => !p.deleted && !(p.answerId && withheld.has(p.answerId)))
}

/** The work card's 댓글 section: how many comments I see, the newest WORK_COMMENTS_SHOWN (newest first) and which of
 * them are unread. `unreadOf(answerId)`: how many of that answer's comments I have not read (its "새 댓글 N"); those
 * are its newest comments by someone else, so a shown line is unread when it is one of them. */
export function workComments<C extends WorkCommentItem>(visible: readonly C[], meId: string, unreadOf: (answerId: string) => number, shown = WORK_COMMENTS_SHOWN): { count: number; unread: number; latest: C[]; unreadIds: Set<string> } {
  const unreadIds = new Set<string>()
  const left = new Map<string, number>()
  let unread = 0
  for (let i = visible.length - 1; i >= 0; i--) {
    const p = visible[i]!
    if (!p.answerId || p.author?.id === meId) continue
    if (!left.has(p.answerId)) { const n = Math.max(0, unreadOf(p.answerId)); left.set(p.answerId, n); unread += n }
    const n = left.get(p.answerId)!
    if (n > 0) { unreadIds.add(p.id); left.set(p.answerId, n - 1) }
  }
  return { count: visible.length, unread, latest: visible.slice(-shown).reverse(), unreadIds }
}

/** Whether the work card (and its header button) shows: only when one of its sections has something, the chat's files
 * or (a shared chat) a comment; UX review 12-11: no empty states. */
export function workCardShows(files: number, comments: number): boolean {
  return files > 0 || comments > 0
}
