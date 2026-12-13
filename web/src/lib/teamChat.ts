// The team's chat rooms on screen or hidden (Me.team.teamChat, Admin › Team settings › General;
// docs/decisions/20261209-simple-member-ui.md). Hidden: the rail and the phone's tabs have no 대화방, rooms and DMs open
// from their notices in 알림, and every other room entry point (send to a room, the ✦ side chat, rooms in the share sheet, the welcome
// card's rooms and "Say hi", a person card's Message, ⌘K's rooms and new-DM picker) is off the screen. Only the screen:
// every room and address stays (an old /rooms/<id> link opens, and lights 알림: docs/decisions/20261210-remove-more-menu.md). Never a guest's: their place is their
// room or project (components/GuestView.tsx). A project's own room is never hidden (owner, 2026-12-09): it opens from its
// project's page as before, keeps its ✦ side chat, and its address lights 프로젝트 (lib/projectRoomNow.ts).
//
// Since docs/decisions/20261213-team-chat-switch.md a third value, `off` (written only by the switch in Admin and the
// setup steps), is enforced by the server: a general room or DM
// answers 403 team_chat_off (isTeamChatOff), lists and 알림 leave them out, and the room page and the rooms list say "이
// 팀은 대화를 쓰지 않아요" (components/rooms/TeamChatOff.tsx). A guest whose place is such a room meets the same page.
import { ApiError, type Me } from '@mycel/shared/api'
import { useSession } from '../store/session'

/** The refusal's reason, as server/src/admin/team-chat.ts TEAM_CHAT_OFF_REASON says it. */
export const TEAM_CHAT_OFF_REASON = 'team_chat_off'

/** The server refused a general room or DM because the team's chat is off (403, reason team_chat_off). */
export const isTeamChatOff = (e: unknown): boolean => e instanceof ApiError && e.status === 403 && e.body.params?.reason === TEAM_CHAT_OFF_REASON

/** The team hides its chat rooms for this person, `hidden` or `off` (never a guest; an older server never sends it:
 * shown). */
export const roomsHiddenFor = (me: Pick<Me, 'user' | 'team'> | null | undefined): boolean => !!me && me.user?.role !== 'guest' && (me.team?.teamChat === 'hidden' || me.team?.teamChat === 'off')

/** The team turned its chat off (`off`: the server refuses general rooms and DMs). `hidden` is not off. */
export const teamChatOffFor = (me: Pick<Me, 'user' | 'team'> | null | undefined): boolean => !!me && me.user?.role !== 'guest' && me.team?.teamChat === 'off'

/** roomsHiddenFor whoever is signed in now, for code outside a component (lib/rail.ts, lib/screens.ts). */
export function roomsHiddenNow(): boolean {
  const st = useSession.getState().status
  return st.kind === 'signed-in' && roomsHiddenFor(st.me)
}

/** teamChatOffFor whoever is signed in, as a hook. */
export function useTeamChatOff(): boolean {
  return useSession((s) => s.status.kind === 'signed-in' && teamChatOffFor(s.status.me))
}

/** roomsHiddenFor whoever is signed in, as a hook. */
export function useRoomsHidden(): boolean {
  return useSession((s) => s.status.kind === 'signed-in' && roomsHiddenFor(s.status.me))
}

