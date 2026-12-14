// Which project an address's room belongs to, from the rooms list (lib/teamChat.ts: a project's own room is never
// hidden; lib/rail.ts and lib/screens.ts light 프로젝트 for it and put it under its project). Its own module: lib/tabs.ts
// and lib/teamChat.ts stay free of the rooms store.
import { useRooms } from '../store/rooms'
import { isProjectRoom } from './rooms'
/** The address's room when it is a project's own room, from the rooms list: its project's id ('' when the person cannot
 * open the project now), else null (another room, not listed, or not a room's address). */
export function projectOfRoomNow(pathname: string): string | null {
  const id = /^\/rooms\/([^/?#]+)/i.exec(pathname)?.[1]
  const room = id ? useRooms.getState().rooms.find((r) => r.id === id) : undefined
  return room && isProjectRoom(room) ? room.project?.id ?? '' : null
}
