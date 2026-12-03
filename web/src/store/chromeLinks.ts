// How many browser profiles the person linked for the AI (GET /api/chrome/links; docs/decisions/
// 20261128-trina-in-chrome.md), for the setup guidance that shows only before the first one (docs/decisions/
// 20261130-chrome-extension-guide.md): Home's "My setup" row and the chat's one line. Read once, again when the window
// gets focus (the person linked a profile in Chrome and came back), and set by Settings › AI browser's own reads. `count`
// stays null until a read answered, and for good on a server without browser links (404): nothing guides then.
import { create } from 'zustand'
import { api, API, isApiError } from '../lib/api'

interface State {
  /** linked profiles; null: not known (not read yet, a failed read, or a server without browser links) */
  count: number | null
  /** a server without browser links answered 404: never asked again in this page */
  absent: boolean
  load: () => Promise<void>
  /** what another read saw (Settings › AI browser, the desktop app's link notice) */
  set: (count: number) => void
  reset: () => void
}

let generation = 0
let reading: Promise<void> | null = null

export const useChromeLinks = create<State>((set, get) => ({
  count: null,
  absent: false,
  load() {
    if (get().absent) return Promise.resolve()
    if (reading) return reading
    const g = generation
    reading = api.call(API.chromeLinks).then(
      (r) => { if (g === generation) set({ count: r.links.length }) },
      (e: unknown) => { if (g === generation && isApiError(e, 'not_found')) set({ absent: true, count: null }) },
    ).finally(() => { reading = null })
    return reading
  },
  set(count) { if (!get().absent) set({ count }) },
  reset() { generation++; reading = null; set({ count: null, absent: false }) },
}))

let watching = 0
const onFocus = () => void useChromeLinks.getState().load()
/** Read the count while a part that needs it is on screen, and again when the window gets focus. */
export function watchChromeLinks(): () => void {
  if (watching++ === 0) window.addEventListener('focus', onFocus)
  void useChromeLinks.getState().load()
  return () => { if (--watching === 0) window.removeEventListener('focus', onFocus) }
}
