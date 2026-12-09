// The team's chat rooms on screen or in More only (Me.team.teamChat, Admin › Team settings › General;
// docs/decisions/20261209-simple-member-ui.md). Hidden: the rail and the phone's tabs have no 채팅, rooms and DMs open
// from More, and every other room entry point (send to a room, the ✦ side chat, rooms in the share sheet, the welcome
// card's rooms and "Say hi", a person card's Message, ⌘K's rooms and new-DM picker) is off the screen. Only the screen:
// every room and address stays (an old /rooms/<id> link opens, and lights More). Never a guest's: their place is their
// room or project (components/GuestView.tsx).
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
