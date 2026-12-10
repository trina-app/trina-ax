// A room's title as the person sees it in their own sidebar, in their language: post_to_room's card, the room copies of
// a chat file, the hidden-answer refusal of "대화방에 보내기" (chat/answer-share.ts). Kept apart from post-to-room.ts so
// answer-share.ts can use it without importing the module that imports it.
import type { Database } from 'bun:sqlite'
import type { Locale } from '@mycel/shared/api'
import { groupName, type MemberRow, type RoomRow } from '../rooms/store'
import { tr } from './i18n'

/** one line of a room name, cut at `n` characters */
const oneLine = (s: string, n: number) => { const v = s.replace(/\s+/g, ' ').trim(); return v.length > n ? `${v.slice(0, n - 1)}…` : v }
const memberCount = (db: Database, roomId: string) => (db.query('SELECT COUNT(*) n FROM room_members WHERE room_id = ?').get(roomId) as { n: number }).n

/** The room as the person sees it, in their language: "#영업팀", "#전체", "김민지님과의 1:1 대화", a group chat's name or
 * its first members. */
export function roomTitleFor(db: Database, room: RoomRow, me: Pick<MemberRow, 'user_id'>, L: Locale): string {
  if (room.kind === 'team') return `#${oneLine(room.name || groupName(db, room) || tr('postRoomTeam', L), 60)}`
  if (room.kind === 'all') return `#${oneLine(room.name || tr('postRoomEveryone', L), 60)}`
  const peers = (db.query('SELECT u.name FROM room_members m JOIN users u ON u.id = m.user_id WHERE m.room_id = ? AND m.user_id <> ? ORDER BY m.joined_at, u.name LIMIT 4').all(room.id, me.user_id) as { name: string }[]).map((r) => r.name)
  if (room.kind === 'dm') return tr('postRoomDm', L, { name: oneLine(peers[0] ?? '?', 40) })
  if (room.name) return oneLine(room.name, 60)
  // an unnamed group chat: its first members, as the app lists it
  const more = Math.max(0, memberCount(db, room.id) - 1 - Math.min(3, peers.length))
  return peers.length ? `${oneLine(peers.slice(0, 3).join(', '), 60)}${more ? ` +${more}` : ''}` : tr('postRoomGroup', L)
}
