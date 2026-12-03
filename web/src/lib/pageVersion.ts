// The team server's version this page started with (the first /api/me it read), and loading the page again when the
// server now answers with another one. A page stays open across a server update (the desktop app's window for days):
// it cannot know a sign-in step the new version added (the second factor, 0.34.0) and would take that step's refusal
// for a sign-out. Read where the live link refused the sign-in (store/live.ts afterLinkSignedOut), before saying
// "session expired" (docs/AGENTS/plan/20261202-2355-mfa-pending-bounce.md).

let first: string | null = null
const KEY = 'mycel.reloadedForServer'

/** the version of the first /api/me answer of this page (later ones change nothing) */
export function notePageServer(version: string | undefined) {
  if (first === null && version) first = version
}

/** the server answers with another version than the one this page started with */
export const pageServerChanged = (version: string | undefined): boolean => first !== null && !!version && version !== first

/** tests replace it */
export const pageReload = { reload: () => location.reload() }

/** Loads the page again for `version`, once per version for this tab (a page that still differs after the reload, a
 * cached copy, does not loop): returns whether it did. `before`: what to keep first (store/live.ts: the unsent text as
 * drafts, as its serverHello does; not imported here, lib/reload-guard.ts reads the session store that imports this). */
export function reloadForServer(version: string, before: () => void = () => {}): boolean {
  try {
    if (sessionStorage.getItem(KEY) === version) return false
    sessionStorage.setItem(KEY, version)
  } catch {
    return false
  }
  before()
  pageReload.reload()
  return true
}

/** tests: forget the page's version */
export function resetPageServerForTests() {
  first = null
}
