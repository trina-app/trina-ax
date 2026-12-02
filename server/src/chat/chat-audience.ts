// Who sees a chat outside projects that its creator shared with chosen people and groups (docs/DECISIONS.md "Chats
// shared with people and groups"; migration 298). The low-level reads only, with no import from the rest of the chat
// code, so every place that decides who sees a chat (chat/shared.ts chatFor, the lists, search, the realtime fan-out,
// attachments, artifacts, export, notifications) can use the same predicate.
//
//   chats.people_shared_at   set while it is shared that way (project_id NULL, shared_at NULL: an older build sees an
//                            ordinary private chat of its creator)
//   chat_audience            the people (by name) and the groups it is shared with
//   chat_list_hidden         "Hide from my list", per person
//   chat_audience_past       who was one of its people at some point (migration 404): their old link says "This chat is
//                            no longer shared with you" instead of the plain 404 (QA TC-2009)
//
// The people who see it now are its creator and the active people listed or in a listed group, read per request: a
// group's new member sees it at once, someone who leaves the group or whose account is disabled loses it at once.
//
//   chats.room_shared_at     a room's side chat shared with the people of its room (migration 477; docs/decisions/
//                            20261202-side-chat-share-room.md): no chat_audience rows; its people are the room's active
//                            members who are not guests, read per request, only while the room is not archived and the
//                            chat's creator is still in it. Never anyone outside the room.
import type { Database } from 'bun:sqlite'

/** A chat row that is shared with chosen people and groups: marked, and in no project (a move into a project by an
 * older build makes it its creator's private project chat; chat/people-share.ts undoes the mark at start). */
export const isPeopleRow = (r: { people_shared_at: string | null; project_id: string | null }): boolean => !!r.people_shared_at && !r.project_id

/** A chat row that is a shared project chat (made shared and still in a project) or a chat outside projects shared with
 * chosen people and groups: seen by more people than its creator, each turn its sender's. */
export const isSharedRow = (r: { shared_at: string | null; project_id: string | null; people_shared_at: string | null }): boolean => (!!r.shared_at && !!r.project_id) || isPeopleRow(r)

/** Is this chat a shared chat of either kind? (one read) */
export function isSharedChat(db: Database, chatId: string): boolean {
  const r = db.query('SELECT shared_at, project_id, people_shared_at FROM chats WHERE id = ?').get(chatId) as { shared_at: string | null; project_id: string | null; people_shared_at: string | null } | null
  return !!r && isSharedRow(r)
}

/** One entry of a chat's audience. */
export interface AudienceSubject { type: 'user' | 'group'; id: string }

/** A chat's audience entries as stored (people first, then groups; by id). */
export function subjectsOf(db: Database, chatId: string): AudienceSubject[] {
  return (db.query("SELECT subject_type AS type, subject_id AS id FROM chat_audience WHERE chat_id = ? ORDER BY subject_type DESC, subject_id").all(chatId) as AudienceSubject[])
}

/** The active people the entries name (by name or as members of a listed group), sorted, without duplicates. */
export function resolveSubjects(db: Database, subjects: readonly AudienceSubject[]): string[] {
  const users = subjects.filter((s) => s.type === 'user').map((s) => s.id)
  const groups = subjects.filter((s) => s.type === 'group').map((s) => s.id)
  if (!users.length && !groups.length) return []
  // never a guest (docs/DECISIONS.md "Guests: only what they were invited to": a chat shared with people is no place of theirs)
  return (db.query(`SELECT id FROM users WHERE status = 'active' AND deleted_at IS NULL AND guest = 0 AND (id IN (SELECT value FROM json_each(?1))
    OR id IN (SELECT user_id FROM group_members WHERE group_id IN (SELECT value FROM json_each(?2)))) ORDER BY id`).all(JSON.stringify(users), JSON.stringify(groups)) as { id: string }[]).map((r) => r.id)
}

/**
 * SQL condition: the room member row `m` (of room `rr`) sees the room at least as far as the member row `k` of the chat's
 * creator does, so nothing the creator's side chat read from the room is new to them (security review of
 * docs/decisions/20261202-side-chat-share-room.md): their history starts no later (rooms: history_from_seq once worked
 * out, else visible_from_seq, the room's last seq when they joined a group chat) and no old answer is hidden from them
 * that the creator sees (room_hidden_answers). A later joiner of a group chat, or someone an old answer is kept from,
 * does not see the chat.
 */
const seesRoomAsCreator = (m: string, k: string): string => `COALESCE(${m}.history_from_seq, ${m}.visible_from_seq) <= COALESCE(${k}.history_from_seq, ${k}.visible_from_seq)
  AND NOT EXISTS (SELECT 1 FROM room_hidden_answers hm WHERE hm.room_id = ${m}.room_id AND hm.user_id = ${m}.user_id
    AND NOT EXISTS (SELECT 1 FROM room_hidden_answers hk WHERE hk.room_id = ${k}.room_id AND hk.user_id = ${k}.user_id AND hk.message_id = hm.message_id))`

/**
 * SQL: the members of the room a side chat shared with its room was opened beside (`c`: the alias of its `chats` row),
 * while it is shared that way, the room is not archived and the chat's creator is still in it, and who see the room as
 * far as its creator does (seesRoomAsCreator). Ids from room_members; the caller keeps only active people who are not
 * guests.
 */
const roomMembersSql = (c: string): string => `SELECT rm.user_id FROM rooms rr JOIN room_members rm ON rm.room_id = rr.id
  JOIN room_members rk ON rk.room_id = rr.id AND rk.user_id = ${c}.user_id
  WHERE rr.id = ${c}.side_room_id AND ${c}.room_shared_at IS NOT NULL AND ${c}.people_shared_at IS NOT NULL AND ${c}.project_id IS NULL AND rr.archived_at IS NULL
  AND ${seesRoomAsCreator('rm', 'rk')}`

/** The people who see this people-shared chat now: its creator (while active) and the active people it names or who are
 * in a group it names, or (a side chat shared with its room) the room's members. Sorted. */
export function peopleAudience(db: Database, chat: { id: string; user_id: string }): string[] {
  // a guest is never in someone else's people-shared chat (only its creator could be one, and guests cannot share)
  return (db.query(`SELECT id FROM users WHERE status = 'active' AND deleted_at IS NULL AND (id = ?1
    OR (guest = 0 AND id IN (SELECT subject_id FROM chat_audience WHERE chat_id = ?2 AND subject_type = 'user'))
    OR id IN (SELECT g.user_id FROM group_members g JOIN chat_audience a ON a.subject_type = 'group' AND a.subject_id = g.group_id WHERE a.chat_id = ?2)
    OR (guest = 0 AND EXISTS (SELECT 1 FROM chats rc WHERE rc.id = ?2 AND users.id IN (${roomMembersSql('rc')}))))
    ORDER BY id`).all(chat.user_id, chat.id) as { id: string }[]).map((r) => r.id)
}

/** Is `userId` in this people-shared chat now (its creator, or an active person it names or who is in a group it
 * names)? */
export function inPeopleAudience(db: Database, chat: { id: string; user_id: string }, userId: string): boolean {
  const u = db.query("SELECT guest FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL").get(userId) as { guest: number } | null
  if (!u) return false
  if (chat.user_id === userId) return true
  if (u.guest === 1) return false
  return !!db.query(`SELECT 1 FROM chat_audience a WHERE a.chat_id = ?1 AND ((a.subject_type = 'user' AND a.subject_id = ?2)
    OR (a.subject_type = 'group' AND a.subject_id IN (SELECT group_id FROM group_members WHERE user_id = ?2))) LIMIT 1`).get(chat.id, userId)
    || inSharedRoom(db, chat.id, userId)
}

/** Is `userId` one of the room's members a side chat shared with its room shows it to (roomMembersSql; the caller checked
 * the account is active and not a guest)? */
const inSharedRoom = (db: Database, chatId: string, userId: string): boolean =>
  !!db.query(`SELECT 1 FROM chats rc WHERE rc.id = ?1 AND ?2 IN (${roomMembersSql('rc')})`).get(chatId, userId)

/** The people a side chat shared with its room would show to (or shows to) now: the active members of its room who are
 * not guests and see the room as far as its creator does (seesRoomAsCreator), its creator among them, while the room is
 * not archived and its creator is still in it. Null: not a side chat, or its room is gone for its creator (archived, or
 * they left it). Sorted. */
export function sideRoomPeople(db: Database, chat: { id: string; user_id: string }): string[] | null {
  const r = db.query(`SELECT c.side_room_id AS room FROM chats c JOIN rooms rr ON rr.id = c.side_room_id AND rr.archived_at IS NULL
    WHERE c.id = ? AND EXISTS (SELECT 1 FROM room_members k WHERE k.room_id = rr.id AND k.user_id = c.user_id)`).get(chat.id) as { room: string } | null
  if (!r) return null
  return (db.query(`SELECT u.id FROM room_members m JOIN users u ON u.id = m.user_id JOIN room_members k ON k.room_id = m.room_id AND k.user_id = ?2
    WHERE m.room_id = ?1 AND u.status = 'active' AND u.deleted_at IS NULL AND (u.guest = 0 OR u.id = ?2) AND ${seesRoomAsCreator('m', 'k')}
    ORDER BY u.id`).all(r.room, chat.user_id) as { id: string }[]).map((x) => x.id)
}

/** A room is archived (or its creator left it): its side chats shared with its people become their creators' own again
 * (inside the caller's write; who sees them is read per request, so nobody else saw them from the archive on). The
 * chats' ids. */
export function unshareRoomSideChats(db: Database, roomId: string, creator?: string): string[] {
  const ids = (db.query(`SELECT id FROM chats WHERE side_room_id = ?1 AND room_shared_at IS NOT NULL AND (?2 IS NULL OR user_id = ?2)`).all(roomId, creator ?? null) as { id: string }[]).map((r) => r.id)
  for (const id of ids) {
    db.query('UPDATE chats SET people_shared_at = NULL, room_shared_at = NULL WHERE id = ?').run(id)
    db.query('DELETE FROM chat_list_hidden WHERE chat_id = ?').run(id)
  }
  return ids
}

/** A side chat shared with the people of its room (migration 477): its room's id, else null. */
export const sharedRoomOf = (r: { side_room_id: string | null; room_shared_at?: string | null; people_shared_at: string | null; project_id: string | null }): string | null =>
  r.side_room_id && r.room_shared_at && isPeopleRow(r) ? r.side_room_id : null

/** SQL: the ids of the side chats shared with their room that the person bound at `p` sees as one of the room's members
 * (not as their creator; never a guest: the person must be an active account that is not one). Binds `p` once. */
export const sharedRoomChatsSql = (p: string): string => `SELECT rc.id FROM chats rc JOIN rooms rr ON rr.id = rc.side_room_id AND rr.archived_at IS NULL
  JOIN room_members rm ON rm.room_id = rr.id JOIN users ru ON ru.id = rm.user_id AND ru.guest = 0 AND ru.status = 'active' AND ru.deleted_at IS NULL
  JOIN room_members rk ON rk.room_id = rr.id AND rk.user_id = rc.user_id
  WHERE rm.user_id = ${p} AND rc.room_shared_at IS NOT NULL AND rc.people_shared_at IS NOT NULL AND rc.project_id IS NULL
  AND ${seesRoomAsCreator('rm', 'rk')}`

/**
 * SQL for a list's WHERE (table alias-free, on `chats`): the people-shared chats the person bound at `p` ('?' or '?1')
 * is in through chat_audience (by name or a group; not as their creator) or as a member of the room a side chat is
 * shared with (sharedRoomChatsSql). With '?' it binds the person's id IN_PEOPLE_AUDIENCE_BINDS times.
 */
export const inPeopleAudienceSql = (p: string): string => `(people_shared_at IS NOT NULL AND project_id IS NULL AND (id IN (SELECT a.chat_id FROM chat_audience a
  WHERE (a.subject_type = 'user' AND a.subject_id = ${p}) OR (a.subject_type = 'group' AND a.subject_id IN (SELECT g.group_id FROM group_members g WHERE g.user_id = ${p})))
  OR id IN (${sharedRoomChatsSql(p)})))`
export const IN_PEOPLE_AUDIENCE_SQL = inPeopleAudienceSql('?')
/** How many times IN_PEOPLE_AUDIENCE_SQL binds the person's id. */
export const IN_PEOPLE_AUDIENCE_BINDS = 3

/** SQL for a list's WHERE: not hidden from the bound person's own lists ("Hide from my list"). With '?' it binds the id
 * once. */
export const notHiddenSql = (p: string): string => `id NOT IN (SELECT chat_id FROM chat_list_hidden WHERE user_id = ${p})`
export const NOT_HIDDEN_SQL = notHiddenSql('?')

/** Did this person hide the chat from their own lists? */
export const hiddenByMe = (db: Database, userId: string, chatId: string): boolean =>
  !!db.query('SELECT 1 FROM chat_list_hidden WHERE user_id = ? AND chat_id = ?').get(userId, chatId)

/** The people-shared chats each of these people stopped seeing in an access change (groups, accounts): who saw one before
 * (by name or through a group, an active account) and does not now. `before`/`after`: each person's groups (absent:
 * not active then). Only for the chats' recipients (a creator never loses their own chat this way). */
export function peopleChatsLost(db: Database, before: ReadonlyMap<string, readonly string[]>, after: ReadonlyMap<string, readonly string[]>): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const rows = db.query(`SELECT a.chat_id, a.subject_type, a.subject_id, c.user_id FROM chat_audience a JOIN chats c ON c.id = a.chat_id
    WHERE c.people_shared_at IS NOT NULL AND c.project_id IS NULL AND c.deleted_at IS NULL`).all() as { chat_id: string; subject_type: string; subject_id: string; user_id: string }[]
  if (!rows.length) return out
  const byChat = new Map<string, { creator: string; users: Set<string>; groups: Set<string> }>()
  for (const r of rows) {
    let c = byChat.get(r.chat_id)
    if (!c) byChat.set(r.chat_id, (c = { creator: r.user_id, users: new Set(), groups: new Set() }))
    if (r.subject_type === 'user') c.users.add(r.subject_id)
    else c.groups.add(r.subject_id)
  }
  const sees = (groupsOf: ReadonlyMap<string, readonly string[]>, id: string, c: { users: Set<string>; groups: Set<string> }) => {
    const g = groupsOf.get(id)
    return !!g && (c.users.has(id) || g.some((x) => c.groups.has(x)))
  }
  for (const [chatId, c] of byChat) {
    for (const id of before.keys()) {
      if (id === c.creator || !sees(before, id, c) || sees(after, id, c)) continue
      let list = out.get(id)
      if (!list) out.set(id, (list = []))
      list.push(chatId)
    }
  }
  return out
}

/** Record that these people were in this people-shared chat (chat_audience_past, migration 404): a save of its audience
 * that showed it to them or took it away, a group they left, a listed group deleted. Never its creator. */
export function rememberAudience(db: Database, chatId: string, userIds: Iterable<string>, at = new Date().toISOString()): void {
  const ins = db.query('INSERT OR IGNORE INTO chat_audience_past (chat_id, user_id, at) SELECT id, ?, ? FROM chats WHERE id = ? AND user_id <> ?')
  for (const id of userIds) ins.run(id, at, chatId, id)
}

/**
 * Someone who does not see this chat now but was one of its people (chat_audience_past): the reason their link says
 * "This chat is no longer shared with you" (QA TC-2009, TC-2032). Only while the chat is still there and not in the
 * trash (a deleted chat is the one 404 for everyone, as a deleted shared project chat is), and only to an active member
 * account (not a guest): it tells them nothing they did not know (that they were in it and that it still exists). The
 * caller checked that they do not see it now.
 */
export function wasInPeopleChat(db: Database, chat: { id: string; user_id: string; deleted_at: string | null; project_id: string | null }, userId: string): boolean {
  if (chat.deleted_at || chat.project_id || chat.user_id === userId) return false
  try {
    return !!db.query(`SELECT 1 FROM chat_audience_past p JOIN users u ON u.id = p.user_id
      WHERE p.chat_id = ? AND p.user_id = ? AND u.status = 'active' AND u.deleted_at IS NULL AND u.guest = 0`).get(chat.id, userId)
  } catch { return false }
}
