// Which chat's synced folder a path is or holds (sync/chat-folder.ts; docs/decisions/20261205-folder-sync-solo.md).
// Reads only the database, with no import from the rest of the server, so the team files (team-files/service.ts) can ask
// it without an import cycle.
import type { Database } from 'bun:sqlite'
import { CHAT_TABLES, hasChatTables } from './tables'
import { unshareRoomSideChats } from '../chat/chat-audience'

/** In someone's own files (users/<id>/…): rules are never read there. */
export const inPersonalFiles = (p: string) => p === 'users' || p.startsWith('users/')

/**
 * The chat whose synced folder is `rel` or inside it, while that chat is live (there, not in the trash, in no project),
 * or null; `where` 'managed': only a folder outside users/ (managingChat). The file screen's, the AI's and every other
 * client's move, rename and trash refuse such a folder (team-files/service.ts: 409 managed_by_chat), so the chat's
 * folder never leaves the place its rules were written for: moved into someone's own files it would be theirs alone,
 * and a solo chat's folder moved out of users/ would carry no rules at all.
 */
export function chatFolderAt(db: Database, rel: string, where: 'managed' | 'any' = 'managed'): { chatId: string; title: string } | null {
  if (!hasChatTables(db) || rel === '') return null
  const rows = db.query(`SELECT s.chat_id, c.title, f.path FROM ${CHAT_TABLES.roots} s JOIN folders f ON f.id = s.folder_id JOIN chats c ON c.id = s.chat_id
    WHERE c.deleted_at IS NULL AND c.project_id IS NULL AND (f.path = ?1 OR substr(f.path, 1, length(?1) + 1) = ?1 || '/') ORDER BY f.path LIMIT 20`).all(rel) as { chat_id: string; title: string; path: string }[]
  const hit = rows.find((r) => where === 'any' || !inPersonalFiles(r.path))
  return hit ? { chatId: hit.chat_id, title: hit.title } : null
}


/** chat/chat-audience.ts unshareRoomSideChats (a room archived, or a side chat's creator left it), and in the same write
 * each of those chats' synced folder rules again (its creator alone now: chat-folder.ts writeChatFolderRules, loaded
 * only when one of them has a synced folder). A room's side chat is never linked today (SyncService.chatPlace refuses
 * it); this keeps "rules follow the chat's people in the same write" true for every path that changes them. The chats'
 * ids. */
export function unshareRoomSideChatsWithFolders(db: Database, roomId: string, creator?: string): string[] {
  const ids = unshareRoomSideChats(db, roomId, creator)
  const linked = ids.length && hasChatTables(db) ? ids.filter((id) => db.query(`SELECT 1 FROM ${CHAT_TABLES.roots} WHERE chat_id = ?`).get(id)) : []
  if (linked.length) {
    const { writeChatFolderRules } = require('./chat-folder') as typeof import('./chat-folder')
    for (const id of linked) writeChatFolderRules(db, id, null)
  }
  return ids
}
