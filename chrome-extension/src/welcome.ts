// The one tab after a fresh install the desktop app did not link (a store install from anywhere but the app's "Add to
// Chrome"): the two ways to use the extension, weighed by what is on this computer (the desktop app: both the same,
// Claude Code / Codex first; else Claude Code / Codex big and the team as a small link). Opened once,
// on install only, never after an update; a link made by the app meanwhile turns the same tab into "Connected" (never
// two tabs). The tab is the popup page itself (popup.html?in=tab&pick=…). Pure: tests/unit/chrome-welcome-tab.test.ts.

/** what Chrome said when it was asked to start a native helper: it answered, none is registered, or it refused ours */
export type HelperSeen = 'present' | 'missing' | 'blocked' | null

/** team: "Use with Claude Code or Codex" and "Connect to your team" as two equal buttons, in that order (the app links
 * people who use the team by itself); local: "Use with Claude Code or Codex" big; ask: "Do you have a team?" with the
 * Claude Code path big */
export type WelcomePick = 'team' | 'local' | 'ask'

/**
 * The desktop app's helper is there (it answered, or it is there but too old for this copy: the app is on this
 * computer either way): the team. Else the Claude Code / Codex connector answers: that. Else neither: ask.
 */
export function welcomePick(app: HelperSeen, local: HelperSeen): WelcomePick {
  if (app === 'present' || app === 'blocked') return 'team'
  if (local === 'present') return 'local'
  return 'ask'
}

/** the tab's address inside the extension */
export const welcomePath = (pick: WelcomePick) => `popup.html?in=tab&pick=${pick}`

/** the pick from the tab's address (anything else: null, the plain popup) */
export function parsePick(search: string): WelcomePick | null {
  const q = new URLSearchParams(search)
  if (q.get('in') !== 'tab') return null
  const p = q.get('pick')
  return p === 'team' || p === 'local' || p === 'ask' ? p : null
}

/** set when the tab opened (or was skipped because something linked first): it never opens again */
export const WELCOME_KEY = 'welcomeShown'
/** the open tab's id (session storage): "Connected" reuses it */
export const WELCOME_TAB_KEY = 'welcomeTab'

/** Open it now? Only after an install, only once, and only while nothing is linked. */
export function shouldWelcome(o: { reason: string | undefined; shown: boolean; linked: boolean }): boolean {
  return o.reason === 'install' && !o.shown && !o.linked
}
