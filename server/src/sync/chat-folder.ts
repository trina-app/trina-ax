// The synced folder of a chat with no project (docs/decisions/20261205-folder-sync-solo.md; plan
// docs/AGENTS/plan/20261205-1012-folder-sync-solo.md). The root's row is in sync_chat_roots (migration 705); its folder
// is a folders row, so a move or a trash restore needs no follow-up.
//
// - A chat that is its creator's alone: users/<creator>/Synced/<title>/ (only they can open it).
// - A chat shared by name (chats.people_shared_at): shared/<title>/, a limited folder whose rules are the chat's own
//   people: its creator and every person and group it is shared with, each with edit. Guests never get a rule (they read
//   nothing outside their one project anyway). The rules are "managed by the chat": written only here, in the same
//   transaction as the chat's people (chat/people-share.ts), and refused to everyone else (admin/folder-save.ts,
//   routes/admin.ts deleteFolder: 409 managed_by_chat). Rules carry no `origin`, so invariant 7 holds.
// - The first share moves a folder still in users/ onto a new shared/<title>/ made with those rules first (as a personal
//   project moves onto projects/<name>: TeamFiles.moveFolderOnto), under the root's lock, so a send never runs during
//   the move. The repo is keyed by the root's id: its history and every computer's link stay.
// - The chat gone (its creator's account deleted, the chat purged) or in the trash: no chat manages the folder; it stays
//   with the team and its rules can be changed like any folder's.
import type { Database } from 'bun:sqlite'
import type { FolderRuleInput } from '@mycel/shared/api'
import { badSegment } from '../policy/names'
import { guestsAmong } from '../auth/guests'
import { getFolder, writeFolderAccess } from '../admin/folders'
import { isPeopleRow, subjectsOf } from '../chat/chat-audience'
import { teamDefaultLocale } from '../admin/settings'
import { CHAT_TABLES, hasChatTables } from './tables'
import { inPersonalFiles } from './chat-folder-at'

/** The folder in a person's own files that holds their solo chats' synced folders (English; the name in the person's
 * language: syncedDirName). */
export const SYNCED_DIR = 'Synced'
/** That folder's name per language. A folder made before (any of these names, "Synced" from the first version) is used
 * again as it is (syncedDirFor), so no path that exists changes. */
export const SYNCED_DIR_NAMES = { en: 'Synced', ko: '동기화', ja: '同期', zh: '同步', es: 'Sincronizado', id: 'Sinkron' } as const
/** The name for a person: their own language, else the team's. */
export function syncedDirName(db: Database, userId: string): string {
  const u = db.query('SELECT locale FROM users WHERE id = ?').get(userId) as { locale: string | null } | null
  const l = (u?.locale && u.locale in SYNCED_DIR_NAMES ? u.locale : teamDefaultLocale(db)) as keyof typeof SYNCED_DIR_NAMES
  return SYNCED_DIR_NAMES[l] ?? SYNCED_DIR
}
/** The longest folder name a chat title becomes (in characters). */
export const TITLE_SEGMENT_MAX = 80

export interface ChatRootRow { id: string; chat_id: string; folder_id: string; head: string | null }

/**
 * A chat title as one folder name: NFC; separators, characters Windows cannot store, control and invisible characters
 * become spaces; spaces run together; no dot or space at either end; at most TITLE_SEGMENT_MAX characters. A name the
 * team folder never takes (badSegment: a device name, a short name, a look-alike, …) or nothing left: `fallback`.
 */
export function titleSegment(title: string, fallback: string): string {
  let n = title.normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/[<>:"|?*\\/／＼∕⁄⧸⧹∖﹨╱╲〳〵]/g, ' ')
    .replace(/\s+/g, ' ')
  n = Array.from(n).slice(0, TITLE_SEGMENT_MAX).join('')
  n = n.replace(/^[\s.]+|[\s.]+$/g, '')
  return n && !badSegment(n) ? n : fallback
}

/** The chat root of a chat, or null (also on a database from before 705). */
export function chatRootOf(db: Database, chatId: string): ChatRootRow | null {
  if (!hasChatTables(db)) return null
  return db.query(`SELECT id, chat_id, folder_id, head FROM ${CHAT_TABLES.roots} WHERE chat_id = ?`).get(chatId) as ChatRootRow | null
}

/** The folder of a chat root now (null: its row is gone). */
export function chatRootPath(db: Database, root: Pick<ChatRootRow, 'folder_id'>): string | null {
  return getFolder(db, root.folder_id)?.path ?? null
}

export { chatFolderAt, inPersonalFiles, unshareRoomSideChatsWithFolders } from './chat-folder-at'

/** The rules a chat's folder in shared/ carries: its creator and its people (persons and groups), each with edit;
 * never a guest (a rule would claim their one place: auth/guests.ts). */
export function chatFolderRules(db: Database, chat: { id: string; user_id: string }): FolderRuleInput[] {
  // a chat no longer shared by name (made private, unshared by the start-up guard, moved into a project): its creator's
  // alone, whatever audience rows are left
  const row = db.query('SELECT people_shared_at, project_id FROM chats WHERE id = ?').get(chat.id) as { people_shared_at: string | null; project_id: string | null } | null
  const subjects = row && isPeopleRow(row) ? subjectsOf(db, chat.id) : []
  const people = [...new Set([chat.user_id, ...subjects.filter((s) => s.type === 'user').map((s) => s.id)])]
  const live = new Set((people.length ? db.query(`SELECT id FROM users WHERE deleted_at IS NULL AND id IN (${people.map(() => '?').join(',')})`).all(...people) as { id: string }[] : []).map((r) => r.id))
  const guests = new Set(guestsAmong(db, people))
  const rules: FolderRuleInput[] = people.filter((id) => live.has(id) && !guests.has(id)).map((id) => ({ subjectType: 'user', subjectId: id, access: 'write' }))
  for (const s of subjects) if (s.type === 'group' && db.query('SELECT 1 FROM groups WHERE id = ?').get(s.id)) rules.push({ subjectType: 'group', subjectId: s.id, access: 'write' })
  return rules
}

/** Write the chat's rules on its folder when that folder carries rules (outside users/). Call inside the transaction
 * that changes the chat's people, so nobody removed keeps the folder for a moment. No chat root, or a folder still in
 * users/ (the move after the save writes them): nothing. */
export function writeChatFolderRules(db: Database, chatId: string, actor: string | null): boolean {
  const root = chatRootOf(db, chatId)
  if (!root) return false
  const p = chatRootPath(db, root)
  if (p === null || inPersonalFiles(p) || p.startsWith('.system/') || p === '.system') return false
  const chat = db.query('SELECT id, user_id FROM chats WHERE id = ?').get(chatId) as { id: string; user_id: string } | null
  if (!chat) return false
  writeFolderAccess(db, root.folder_id, { rules: chatFolderRules(db, chat), limited: true }, actor)
  return true
}

/** The chat that manages a folder's access now (see the header), or null: a chat root on this folders row, outside
 * users/, whose chat is there, not in the trash and in no project. */
export function managingChat(db: Database, folderId: string): { chatId: string; title: string } | null {
  if (!hasChatTables(db)) return null
  const row = db.query(`SELECT s.chat_id, c.title, c.deleted_at, c.project_id, f.path FROM ${CHAT_TABLES.roots} s JOIN folders f ON f.id = s.folder_id LEFT JOIN chats c ON c.id = s.chat_id WHERE s.folder_id = ?`).get(folderId) as { chat_id: string; title: string | null; deleted_at: string | null; project_id: string | null; path: string } | null
  if (!row || row.title === null || row.deleted_at || row.project_id || inPersonalFiles(row.path)) return null
  return { chatId: row.chat_id, title: row.title }
}

