// AI work never takes the person's focus. A run's window opens without focus (runs.ts), but Chrome raises a window by
// itself when a page in it opens a tab or a window: a link with target=_blank, window.open, an OAuth popup. Measured on
// macOS (Chromium 156, 2026-12-22): the AI's click on such a link in its background window made that window the focused
// one over the person's, every time, also as a background (Cmd) click and from a minimized window; a popup window took
// the focus the same way. No API opens those without the raise, so the focus goes back: when a window the AI's work just
// made or opened something in takes the focus within FOCUS_GRACE_MS, the window the person was in gets it back. Only
// when the person was in Chrome right before (Chrome raised over another app cannot hand that app its focus back).
// The asks that are meant to come to the front (link.ts openAskTab, local.ts and history.ts ask windows, pairing) are
// never marked here. Same on Windows and Linux (one Chrome API; Linux window managers report "no window" between two).

/** a window the AI's work opened something in takes the focus this soon after: it goes back */
export const FOCUS_GRACE_MS = 1500
/** Chrome raised the window this shortly before the AI's opening was known (tabs.onCreated comes after the raise;
 * measured 14-26 ms from the raise to the focus back): longer ago, the person clicked into it themselves */
export const LATE_MS = 500
/** the person's window lost the focus this shortly before the AI's window got it: they were in Chrome (some window
 * managers report "no window" between two windows of one app) */
const HANDOVER_MS = 400

const NONE = -1
/** the focused window now and since when */
let focus = { id: NONE, at: 0 }
/** the last window that had the focus before the current one, and when it lost it */
let before = { id: NONE, leftAt: 0 }
/** windows the AI's work made or opened something in: until when their taking the focus goes back */
const opened = new Map<number, number>()

const isOpened = (id: number, now: number) => (opened.get(id) ?? 0) >= now

function giveBack(now: number): void {
  const to = before.id
  if (to === NONE || to === focus.id || isOpened(to, now)) return
  // Chrome was the app in front: the AI's window took the focus straight from the person's window
  if (focus.at - before.leftAt > HANDOVER_MS) return
  void chrome.windows.update(to, { focused: true }).catch(() => {})
}

/** chrome.windows.onFocusChanged */
export function focusChanged(id: number, now = Date.now()): void {
  if (id === focus.id) return
  if (focus.id !== NONE) before = { id: focus.id, leftAt: now }
  focus = { id, at: now }
  if (id !== NONE && isOpened(id, now)) giveBack(now)
}

/** The AI's work just made window `id` or opened a tab or window there (Chrome may raise it): its focus goes back, also
 * when Chrome raised it before this was known. */
export function aiOpened(id: number | undefined, now = Date.now()): void {
  if (id === undefined || id < 0) return
  opened.set(id, now + FOCUS_GRACE_MS)
  for (const [w, until] of opened) if (until < now) opened.delete(w)
  if (focus.id === id && now - focus.at <= LATE_MS) giveBack(now)
}

/** Added at the worker's top level (an MV3 worker woken by an event must find it). */
export function installFocusGuard(): void {
  chrome.windows.onFocusChanged.addListener((id) => focusChanged(id))
  // the window in front when the worker (re)starts
  void chrome.windows.getLastFocused().then((w) => { if (w.focused && w.id !== undefined && focus.id === NONE) focus = { id: w.id, at: 0 } }, () => {})
}

/** tests */
export function resetFocusGuard(): void {
  focus = { id: NONE, at: 0 }
  before = { id: NONE, leftAt: 0 }
  opened.clear()
}
