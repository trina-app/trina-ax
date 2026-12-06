// A room's side chat shared with the people of its room (docs/decisions/20261202-side-chat-share-room.md; migration 477):
// who sees it is read per request (chat/chat-audience.ts), so someone out of the room cannot open it any more at once.
// This file does the rest when people leave a room (or are taken out, or the last one leaves and it is archived): what
// runs or waits there for them stops (S7, as a save that removes someone), their windows drop the chat, their notices
// of it go, and a later link of theirs says "This chat is no longer shared with you". When the chat's creator is the
// one who left, the chat goes back to being theirs alone (no longer shared: invited back, it is not shared again
// without the check). An archived room: rooms/service.ts and rooms/project-room.ts unshare its side chats in their write
// (chat-audience.ts unshareRoomSideChats).
import type { AppContext } from '../context'
import { rememberAudience } from './chat-audience'
import { unshareRoomSideChatsWithFolders } from '../sync/chat-folder-at'
import { forgetChatNotices } from './message-notices'
import { getChatRuntime, stopTurnsIn } from './runtime'

/** After people are out of room `roomId` (rooms/service.ts afterDrop): its side chats shared with the room. */
export function sideChatsAfterRoomDrop(ctx: AppContext, roomId: string, gone: readonly string[]): void {
  const db = ctx.db
  const chats = db.query(`SELECT id, user_id FROM chats WHERE side_room_id = ? AND room_shared_at IS NOT NULL AND people_shared_at IS NOT NULL
    AND project_id IS NULL AND deleted_at IS NULL`).all(roomId) as { id: string; user_id: string }[]
  if (!chats.length || !gone.length) return
  const left = new Set(gone)
  const still = (db.query('SELECT user_id FROM room_members WHERE room_id = ?').all(roomId) as { user_id: string }[]).map((x) => x.user_id)
  let rt: ReturnType<typeof getChatRuntime> | null = null
  try { rt = getChatRuntime(ctx) } catch { rt = null }
  const at = new Date().toISOString()
  for (const c of chats) {
    // its creator left: everyone else in the room loses it too; else only the people who left
    const lost = (left.has(c.user_id) ? [...new Set([...still, ...gone])] : [...left]).filter((id) => id !== c.user_id)
    // its creator left: theirs alone again, even when nobody else saw it (invited back, never shared again unchecked)
    if (left.has(c.user_id)) db.transaction(() => unshareRoomSideChatsWithFolders(db, roomId, c.user_id))()
    if (!lost.length) continue
    for (const id of lost) stopTurnsIn(ctx, id, [c.id])
    db.transaction(() => {
      for (const id of lost) {
        db.query('DELETE FROM chat_list_hidden WHERE chat_id = ? AND user_id = ?').run(c.id, id)
        forgetChatNotices(db, id, c.id)
      }
      rememberAudience(db, c.id, lost, at)
    })()
    if (!rt) continue
    rt.forgetLiveViewers()
    for (const id of lost) rt.hub.publish(id, { type: 'chat.updated', data: { chatId: c.id, change: 'deleted', chat: null } })
    // everyone still in it hears how many see it now
    rt.publishChat(c.user_id, c.id, 'updated')
  }
}
