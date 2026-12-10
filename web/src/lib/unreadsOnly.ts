// 대화's "안 읽음 / Unreads" switch, remembered in this browser. (활동's own switch went with 알림's two filters:
// docs/decisions/20261209-simple-member-ui-2.md.)
import { create } from 'zustand'

/** 대화's "안 읽음 / Unreads" switch (QA audit 12-02 #72: 17 rooms in one flat list and no way to see only the ones with
 * something new), remembered in this browser */
export const ROOMS_UNREADS_ONLY_KEY = 'mycel.rooms.unreadsOnly'
const readRooms = () => {
  try {
    return localStorage.getItem(ROOMS_UNREADS_ONLY_KEY) === 'yes'
  } catch {
    return false
  }
}
export const useRoomsUnreadsOnly = create<{ on: boolean; set: (on: boolean) => void }>((set) => ({
  on: typeof window === 'undefined' ? false : readRooms(),
  set: (on) => {
    try {
      if (on) localStorage.setItem(ROOMS_UNREADS_ONLY_KEY, 'yes')
      else localStorage.removeItem(ROOMS_UNREADS_ONLY_KEY)
    } catch {
      /* not kept: a private window may refuse */
    }
    set({ on })
  },
}))
