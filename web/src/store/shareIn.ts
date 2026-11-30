// What another app shared to the phone app (share-in-v1, lib/mobile.ts takeShareFromApp;
// docs/decisions/20261130-share-into-trina.md) or to the Mac app through the share menu (lib/desktop.ts
// takeShareFromDesktop; docs/decisions/20261130-mac-share-extension.md), while a signed-in page shows it in the share sheet
// (components/ShareInSheet.tsx). The app keeps its copies until the person is done with it (finishShareIn): a reload,
// a sign-in or a team change shows it again. Only while a signed-in page is up (watchShareIn, from Layout): the
// sign-in page never takes it.
import { create } from 'zustand'
import { desktop, desktopTakesShares, takeShareFromDesktop } from '../lib/desktop'
import { appTakesShares, finishShareInApp, reportMobileError, takeShareFromApp, type SharedFromApp } from '../lib/mobile'

export const useShareIn = create<{ share: SharedFromApp | null }>(() => ({ share: null }))

let taking = false
/** the app said a new share came while a take was under way: take again when it ends */
let again = false
/** The shares the person is done with on this page. Their `share-done` may not reach the app: on Android a step of the
 * page's history (Ask opens the new-chat box) can put the bridge in again, and a message under the old bridge is
 * dropped. A take that brings one back is not shown again; the app is told again under the new bridge. */
const finished = new Set<string>()
/** a signed-in page is up (watchShareIn) */
let watching = false
/** A take the page cut off (the session reset that comes with a sign-in fences every request on its way): asked again
 * a moment later, a few times, while the page is up. */
export const SHARE_RETRY_MS = 500
const RETRIES = 4
/** Takes what waits in the app. `fresh`: the app said a new share came (it replaces the one on screen). */
export async function checkShareIn(fresh = false, tries = 0): Promise<void> {
  if (taking && fresh) again = true
  const fromDesktop = !appTakesShares() && desktopTakesShares()
  if ((!appTakesShares() && !fromDesktop) || taking || (!fresh && useShareIn.getState().share)) return
  taking = true
  let retry = false
  try {
    const done = (id: string) => finished.has(id)
    const s = fromDesktop ? await takeShareFromDesktop(done) : await takeShareFromApp(done)
    if (s && s.shareId !== useShareIn.getState().share?.shareId) useShareIn.setState({ share: s })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') retry = tries < RETRIES
    else reportMobileError(e)
  } finally {
    taking = false
    if (again) { again = false; void checkShareIn(true) }
    else if (retry) setTimeout(() => { if (watching) void checkShareIn(fresh, tries + 1) }, SHARE_RETRY_MS)
  }
}

/** The person sent it, asked about it or put it away: the sheet closes and the app deletes its copies. */
export function finishShareIn(): void {
  const s = useShareIn.getState().share
  useShareIn.setState({ share: null })
  if (!s) return
  finished.add(s.shareId)
  if (!appTakesShares() && desktopTakesShares()) desktop()?.shareIn?.done(s.shareId)
  else void finishShareInApp(s.shareId).catch(() => {})
}

/** While a signed-in page is up: what waits now, what comes later (`mycel:mobile-share`, the Mac app's onShare), and again when the bridge comes
 * (a new document). Stopping forgets the one on screen; the app still has it for the next page. */
export function watchShareIn(): () => void {
  if (typeof window === 'undefined') return () => {}
  watching = true
  void checkShareIn()
  const fresh = () => void checkShareIn(true)
  const ready = () => void checkShareIn()
  window.addEventListener('mycel:mobile-share', fresh)
  window.addEventListener('mycel:mobile-ready', ready)
  // the Mac app: a new share came while the page is up
  const offDesktop = desktop()?.shareIn?.onShare(fresh)
  return () => {
    watching = false
    offDesktop?.()
    window.removeEventListener('mycel:mobile-share', fresh)
    window.removeEventListener('mycel:mobile-ready', ready)
    useShareIn.setState({ share: null })
  }
}
