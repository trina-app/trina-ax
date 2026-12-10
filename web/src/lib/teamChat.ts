// The team's chat rooms on screen or hidden (Me.team.teamChat, Admin › Team settings › General;
// docs/decisions/20261209-simple-member-ui.md). Hidden: the rail and the phone's tabs have no 대화방, rooms and DMs open
// from their notices in 알림, and every other room entry point (send to a room, the ✦ side chat, rooms in the share sheet, the welcome
// card's rooms and "Say hi", a person card's Message, ⌘K's rooms and new-DM picker) is off the screen. Only the screen:
// every room and address stays (an old /rooms/<id> link opens, and lights 알림: docs/decisions/20261210-remove-more-menu.md). Never a guest's: their place is their
// room or project (components/GuestView.tsx). A project's own room is never hidden (owner, 2026-12-09): it opens from its
// project's page as before, keeps its ✦ side chat, and its address lights 프로젝트 (lib/projectRoomNow.ts).
import type { Me } from '@mycel/shared/api'
import { useSession } from '../store/session'

/** The team hides its chat rooms for this person (never a guest; an older server never sends it: shown). */
export const roomsHiddenFor = (me: Pick<Me, 'user' | 'team'> | null | undefined): boolean => !!me && me.user?.role !== 'guest' && me.team?.teamChat === 'hidden'

/** roomsHiddenFor whoever is signed in now, for code outside a component (lib/rail.ts, lib/screens.ts). */
export function roomsHiddenNow(): boolean {
  const st = useSession.getState().status
  return st.kind === 'signed-in' && roomsHiddenFor(st.me)
}

/** roomsHiddenFor whoever is signed in, as a hook. */
export function useRoomsHidden(): boolean {
  return useSession((s) => s.status.kind === 'signed-in' && roomsHiddenFor(s.status.me))
}

