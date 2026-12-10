// A shared or project chat that only one person wrote in and no guest is in follows the private-chat rules
// (docs/decisions/20261210-solo-project-chat-private-rules.md; the owner, 2026-12-10: "클로드 코드는 자유롭게 보잖아.
// 왜 더 못한 길로 계속 가는걸까?"). Team project chats are shared by default (migration 292), so without this every project
// chat ran the strict shared-chat rules (Auto off, a card for each connector change, the read card, the notices) even
// when nobody else ever wrote in it. This file is the one place that decides it; everything that relaxes a shared-chat
// rule for a solo chat asks here.
//
// Not solo:
// - someone other than `userId` wrote in the chat (a chat message or a people message; a message with no author is the
//   chat creator's), or
// - a guest is among the people (the caller's check: the person, someone who sees the chat, a member of its room).
// Once two people wrote or a guest was found, the chat is marked (chats.not_solo_at, migration 709) and is never solo
// again, for anyone. A chat only another person wrote in is not solo for the viewer either, but is not marked (that
// person may still be its only writer). Fails closed: any error is "not solo".
import type { Database } from 'bun:sqlite'
import { isGuestUser } from '../credentials/guest-ai'

/**
 * Someone outside the team (a guest) is in this chat for `userId`: the person, someone who sees it (`audience`), or a
 * member of the room of its side chat. The one check the turn (TurnExec.guestAmong) and the chat lists use. A shared
 * project chat's or people chat's audience never holds a guest but its creator (chat/shared.ts chatAudienceOf,
 * chat-audience.ts resolveSubjects), so for those chats a guest can only be its creator or its asker. Fails closed.
 */
export function guestInChat(db: Database, chatId: string, userId: string, audience: readonly string[]): boolean {
  try {
    if (isGuestUser(db, userId)) return true
    if (audience.some((id) => isGuestUser(db, id))) return true
    const side = (db.query('SELECT side_room_id FROM chats WHERE id = ?').get(chatId) as { side_room_id: string | null } | null)?.side_room_id
    return !!side && (db.query('SELECT user_id FROM room_members WHERE room_id = ?').all(side) as { user_id: string }[]).some((m) => isGuestUser(db, m.user_id))
  } catch { return true }
}

/**
 * A message was just stored in this chat (a chat message or a people message by `authorId`): the mark is set at once when
 * the chat now has a second writer or its writer or creator is a guest, so a message deleted (or a guest gone) before the
 * next turn never leaves it solo. Never throws (the message is stored already).
 */
export function noteChatWriter(db: Database, chatId: string, authorId: string | null): void {
  try {
    if ((db.query('SELECT not_solo_at FROM chats WHERE id = ?').get(chatId) as { not_solo_at: string | null } | null)?.not_solo_at) return
    const creator = (db.query('SELECT user_id FROM chats WHERE id = ?').get(chatId) as { user_id: string } | null)?.user_id
    if (writers(db, chatId).length > 1 || (!!authorId && isGuestUser(db, authorId)) || (!!creator && isGuestUser(db, creator))) markNotSolo(db, chatId)
  } catch { /* the turn's own check still marks it */ }
}

/** The writers of a chat's user messages and people messages (the creator for a message with no author), at most 3. */
function writers(db: Database, chatId: string): string[] {
  return (db.query(`SELECT DISTINCT w FROM (
      SELECT COALESCE(m.author_id, c.user_id) AS w FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.chat_id = ?1 AND m.role = 'user'
      UNION SELECT p.author_id AS w FROM chat_people_messages p WHERE p.chat_id = ?1 AND p.author_id IS NOT NULL
    ) WHERE w IS NOT NULL LIMIT 3`).all(chatId) as { w: string }[]).map((r) => r.w)
}

/** Mark the chat as never solo again (kept on the first mark). */
export function markNotSolo(db: Database, chatId: string): void {
  db.query("UPDATE chats SET not_solo_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND not_solo_at IS NULL").run(chatId)
}

/**
 * Is this chat solo for `userId`: nobody else wrote in it and no guest is (or ever was) in it? `guestHere`: the caller's
 * guest check (TurnExec.guestAmong, or the chat's people in the API); it throws or says yes → not solo. `mark: false`:
 * a read only (the chat lists), nothing is written.
 */
export function soloChat(db: Database, chatId: string, userId: string, guestHere: () => boolean, o: { mark?: boolean } = {}): boolean {
  const mark = () => { if (o.mark !== false) markNotSolo(db, chatId) }
  try {
    const row = db.query('SELECT not_solo_at FROM chats WHERE id = ?').get(chatId) as { not_solo_at: string | null } | null
    if (!row || row.not_solo_at) return false
    const w = writers(db, chatId)
    if (w.length > 1) { mark(); return false }
    if (w.length === 1 && w[0] !== userId) return false
    // (a check that fails is not solo now, but marks nothing: only a guest found marks the chat)
    let guest: boolean
    try { guest = guestHere() } catch { return false }
    if (guest) { mark(); return false }
    return true
  } catch {
    return false
  }
}
