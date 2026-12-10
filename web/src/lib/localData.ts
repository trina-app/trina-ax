// What this browser keeps for the signed-in person: unsent drafts (per person, so a shared computer never shows one
// person's draft to the next), messages waiting for an answer to end (lib/sendQueue.ts) and remembered unfinished
// uploads; on a phone, the other tabs' stacks (sessionStorage). Signing out clears them all.

const DRAFT_PREFIX = 'mycel.draft:'
/** lib/sendQueue.ts QUEUE_KEY_PREFIX (not imported: this file stays free of the API schemas) */
const QUEUE_PREFIX = 'mycel.queue:'
export const UPLOADS_KEY = 'mycel.uploads'
/** the files of this tab's room boxes, kept over a reload (store/roomUploads.ts), in sessionStorage */
export const ROOM_UPLOADS_KEY = 'mycel.roomUploads'
/** lib/mobile-push.ts OFF_HERE_PREFIX: a person switched push off for this phone (Settings › Notifications) */
const PUSH_OFF_HERE_PREFIX = 'mycel.phonePush.offHere:'
/** the phone's other tabs' stacks (lib/screenHistory.ts), in sessionStorage: the addresses that person opened. `.v3`:
 * the tabs 트리나 · 대화 · 파일 · 나, so a stack saved under older tabs is never put back under another one; the old keys
 * (the first tabs, and `.v2`: 프로젝트 in place of 파일, QA TC-255) are only cleared */
export const TAB_STACKS_KEY = 'mycel.tabStacks.v3'
const OLD_TAB_STACKS_KEYS = ['mycel.tabStacks', 'mycel.tabStacks.v2']
/** what each place of the rail had open (lib/rail.ts), this browser tab */
export const RAIL_LAST_KEY = 'mycel.rail.last'
/** the notice 활동 last opened and its page (components/panels/ActivityPanel.tsx), this browser tab */
export const ACTIVITY_OPENED_KEY = 'mycel.activity.opened'
/** the phone's one-time line under 활동 that Settings are under the photo (pages/Activity.tsx MeHint), localStorage:
 * shown once on this browser, kept over a sign-out (it is about the app, not the person) */
export const ME_HINT_SEEN_KEY = 'mycel.meHint.seen'

/** Why an upload stops when the person signs out or the session ends, as opposed to a cancel: nothing is dropped on the
 * server (a request would be refused), and the same person can go on from the chunks that are there. */
export const SIGNED_OUT = new DOMException('signed out', 'AbortError')

export const draftKey = (userId: string, id: string) => `${DRAFT_PREFIX}${userId}:${id}`

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>
const local = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readDraft(userId: string, id: string, s: Store | null = local()): string {
  try { return s?.getItem(draftKey(userId, id)) ?? '' } catch { return '' }
}

export function writeDraft(userId: string, id: string, text: string, s: Store | null = local()) {
  try {
    if (text) s?.setItem(draftKey(userId, id), text)
    else s?.removeItem(draftKey(userId, id))
  } catch { /* storage full or blocked */ }
}

/** Forget drafts, waiting messages and remembered uploads of everyone on this browser, the phone app's "push off on this
 * phone" choices, and this tab's saved phone stacks (sign-out). */
/** The welcome steps' company profile reading or review kept for a reload (components/onboarding/ProfileStep.tsx). */
export const PROFILE_DRAFT_PREFIX = 'mycel.profileDraft.'

export function clearLocalData(s: Store | null = local()) {
  if (!s) return
  try {
    const keys: string[] = []
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i)
      if (k && (k.startsWith(DRAFT_PREFIX) || k.startsWith(QUEUE_PREFIX) || k === UPLOADS_KEY || k.startsWith(PUSH_OFF_HERE_PREFIX))) keys.push(k)
    }
    for (const k of keys) s.removeItem(k)
  } catch { /* storage blocked */ }
  try {
    if (typeof sessionStorage !== 'undefined') {
      for (const k of [TAB_STACKS_KEY, ...OLD_TAB_STACKS_KEYS, RAIL_LAST_KEY, ACTIVITY_OPENED_KEY, ROOM_UPLOADS_KEY]) sessionStorage.removeItem(k)
      // the company profile reading or review kept for a reload: another person signing in here never sees it
      const kept: string[] = []
      for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); if (k?.startsWith(PROFILE_DRAFT_PREFIX)) kept.push(k) }
      for (const k of kept) sessionStorage.removeItem(k)
    }
  } catch { /* storage blocked */ }
}
