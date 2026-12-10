// The desktop app's system notifications for the team page (DesktopBridge.notify, docs/DECISIONS.md "Session
// markers"): shown only while the window is not focused, at most 10 a minute, one per tag (a newer one with the same
// tag replaces the old one: one per chat), and a click brings the window up and opens the address the page named
// ("/c/<chatId>": that chat; "/rooms/<id>": that room). Before, a click only focused the window. A team switch closes
// every notification the team page made (closeAll): they name that team's chats, and a click must not open an address
// in the next team's page. Also the dock badge's number (or its dot), and Settings › Notifications' test notification
// (test): shown even while the window is focused, and it says whether the system took it.
// macOS asks the person about an app's notifications once, when the app first touches them, and an app that quits
// before the answer is left with them off for good. The first notification only comes while the window is in the back,
// so the question would come while nobody looks: ask() touches them while the window is in front (a team page has
// loaded, or the window got focus). And macOS takes a notification it will not show (off, or the question still
// waiting) without an error, so there the test answers unknown, never shown (the page's desktopNotify.unknown: "Test
// notification sent. If it does not show, turn notifications on in System Settings › Notifications › <the app's name>.").
// Pure (Electron is passed in): unit-tested in tests/unit/e-notify.test.ts; used by main/app-window.ts.

/** at most this many notifications a minute (a page cannot flood the system's list) */
export const NOTIFY_PER_MINUTE = 10

/** An address of the team page a notification may open: an app path ("/c/<chat id>", "/rooms/<id>"), never another
 * origin, a protocol or a path with dots, a query or odd characters. Anything else: null (the click only focuses). */
export function openPathOf(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 200) return null
  return /^\/(?:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)?$/.test(v) ? v : null
}

/** A tag as the page gave it (one notification per tag), or null. */
export function tagOf(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= 100 && /^[A-Za-z0-9_:.-]+$/.test(v) ? v : null
}

/** A room notification's "Mark as read" (the page's `read`): "<room id>@<seq>", or "<room id>/<thread root id>@<seq>"
 * for a reply in a thread. Anything else: null (no button). */
export function readTokenOf(v: unknown): string | null {
  return typeof v === 'string' && /^[0-9a-f-]{36}(?:\/[0-9a-f-]{36})?@\d{1,15}$/.test(v) ? v : null
}

/** The dock badge: a whole number 0..9999 (anything else: 0, which clears it). */
export function badgeCountOf(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? Math.min(v, 9999) : 0
}

/** The dock's plain dot: rooms have unread messages the number does not count (docs/DECISIONS.md "The Dock's dot for
 * unread rooms"), as Slack and Discord show. */
export const DOCK_DOT = '•'
/** What the dock shows from the page's bridge:badge: the number (badgeCountOf), else the dot when the page's flag is
 * exactly true, else 0 (clears it). Nothing else reaches the Dock: the page never sends text. */
export function dockBadgeOf(n: unknown, dot: unknown): number | typeof DOCK_DOT {
  const count = badgeCountOf(n)
  return count > 0 ? count : dot === true ? DOCK_DOT : 0
}

/** how long a test notification waits for the system's answer (show / failed) before it says 'unknown' */
export const TEST_WAIT_MS = 5000
/** test notifications a minute: a budget of their own, so clicking the button never holds back a real notification */
export const TEST_PER_MINUTE = 3
/** the tag of the test notification: a newer test replaces the older one */
export const TEST_TAG = 'notify-test'

export interface NoteLike {
  /** show: the system took it; failed (macOS, Windows): the system refused it (notifications off for the app) */
  on(event: 'click' | 'close' | 'show' | 'failed' | 'action', listener: () => void): void
  show(): void
  close(): void
}
export interface NotifierDeps {
  /** a system notification (Electron's Notification); `actions`: its buttons (macOS) */
  create(n: { title: string; body: string; actions?: { type: 'button'; text: string }[]; id?: string }): NoteLike
  supported(): boolean
  /** is the window focused now (BaseWindow.isFocused): then nothing shows */
  focused(): boolean
  /** show and focus the window */
  reveal(): void
  /** the team page goes to this address (bridge:open) */
  open(path: string): void
  now?: () => number
  /** TEST_WAIT_MS (tests pass less) */
  testWaitMs?: number
  /** let the system ask the person about notifications now (macOS: Electron asks when it first touches them) */
  ask?: () => void
  /** the system's 'show' means the person sees it (default). false on macOS: it also takes one it will not show */
  showIsSeen?: boolean
  /** the "Mark as read" button's words in the app's language, or null where the system shows no buttons
   * (markReadShown). Absent: no button. */
  markReadLabel?: () => string | null
  /** the button was pressed: the team page marks it read (bridge:read) */
  read?(token: string): void
  /** a fresh id for a notification with "Mark as read" (activated() finds it again); tests pass their own */
  newId?: () => string
}

/** Windows' word for a press that reached the app (Electron's Notification.handleActivation: also after the object is
 * gone, from Action Center) */
export interface Activation { type: string; actionIndex?: number; arguments: string }

/** an id this app gives a notification with "Mark as read": only these are looked for in an activation */
export const READ_ID = /mycel-read-[0-9a-f]{32}/
export interface NotifyInput { title: string; body: string; tag?: unknown; open?: unknown; read?: unknown }
export type TestOutcome = 'shown' | 'off' | 'unsupported' | 'limited' | 'unknown'
export interface Notifier {
  /** the bridge's notify: false when nothing was shown (focused, unsupported, too many) */
  notify(n: NotifyInput): boolean
  /** the bridge's testNotify: one notification now, focused or not (the person asked for it), at most TEST_PER_MINUTE a
   * minute apart from the others; the main process gives its words (never the page). A click only brings the window
   * up. Resolves with what the system said (DesktopNotifyTest). */
  test(n: { title: string; body: string }): Promise<TestOutcome>
  /** a team switch (or the team page closing): every notification it made goes, and a click on one that the system
   * still shows only brings the window up */
  closeAll(): void
  /** a team page is open and may be in front: the system's question about notifications, while the person looks.
   * Once per app run, and only while the window is focused (else at a later call). */
  ask(): void
  /** Windows: a press that reached the app with no live notification object (Action Center, a collected object):
   * "Mark as read" of a notification this run made, once, while the team is the same. Anything else: nothing. */
  activated(a: Activation): void
}

/** Where a room notification carries "Mark as read": Electron's button actions work on macOS, Windows (toast
 * buttons, since Electron 38) and Linux (where the notification daemon shows actions; one that does not shows no
 * button). Every desktop system the app ships on. */
export function markReadShown(platform: string): boolean {
  return platform === 'darwin' || platform === 'win32' || platform === 'linux'
}

/** The platform's part of NotifierDeps. macOS: touching notifications is the system's question (Electron's presenter
 * asks when it is created, by isSupported() too), and its 'show' proves nothing. Elsewhere nothing to ask, and 'show'
 * means it showed. */
export function platformNotifyDeps(platform: string, isSupported: () => boolean): Pick<NotifierDeps, 'ask' | 'showIsSeen'> {
  return platform === 'darwin' ? { ask: () => { isSupported() }, showIsSeen: false } : { showIsSeen: true }
}

export function makeNotifier(d: NotifierDeps): Notifier {
  const now = d.now ?? Date.now
  let times: number[] = []
  const byTag = new Map<string, NoteLike>()
  /** every notification shown and not closed yet (tagged or not) */
  const live = new Set<NoteLike>()
  /** a team switch moves it on: a click on an older one opens nothing */
  let generation = 0
  /** the notifications with "Mark as read" this run made, by their id: the token and the team's generation (at most
   * READ_IDS_MAX, the oldest go first). A press reads once, by whichever way comes first. */
  const readIds = new Map<string, { token: string; born: number }>()
  const readOnce = (id: string) => {
    const r = readIds.get(id)
    if (!r) return
    readIds.delete(id)
    if (r.born === generation) d.read!(r.token)
  }
  /** the system was asked about notifications in this run (ask) */
  let asked = false
  const close = (note: NoteLike) => {
    live.delete(note)
    try { note.close() } catch { /* already gone */ }
  }
  let testTimes: number[] = []
  /** one more this minute in `list`, or false when its limit is reached (the list kept is returned through `set`) */
  const take = (list: number[], limit: number, set: (l: number[]) => void) => {
    const at = now()
    const recent = list.filter((x) => x > at - 60_000)
    set(recent)
    if (recent.length >= limit) return false
    recent.push(at)
    return true
  }
  const allowed = () => take(times, NOTIFY_PER_MINUTE, (l) => { times = l })
  /** a system notification, one per tag; a click brings the window up and opens `open` (when the team is still the same) */
  const post = (n: { title: unknown; body: unknown }, tag: string | null, open: string | null, events?: (note: NoteLike) => void, read: string | null = null) => {
    const born = generation
    const label = read && d.read ? d.markReadLabel?.() ?? null : null
    const readId = label ? (d.newId ?? randomReadId)() : null
    if (readId) {
      readIds.set(readId, { token: read!, born })
      if (readIds.size > READ_IDS_MAX) readIds.delete(readIds.keys().next().value!)
    }
    const note = d.create({ title: String(n.title ?? '').slice(0, 200), body: String(n.body ?? '').slice(0, 1000), ...(label ? { actions: [{ type: 'button' as const, text: label }] } : {}), ...(readId ? { id: readId } : {}) })
    if (tag) {
      const before = byTag.get(tag)
      byTag.delete(tag)
      byTag.set(tag, note)
      if (byTag.size > 100) byTag.delete(byTag.keys().next().value!)
      if (before) close(before)
    }
    live.add(note)
    if (live.size > 200) live.delete(live.values().next().value!)
    note.on('close', () => live.delete(note))
    note.on('click', () => {
      live.delete(note)
      if (tag && byTag.get(tag) === note) byTag.delete(tag)
      d.reveal()
      if (open && born === generation) d.open(open)
    })
    // "Mark as read": the page marks it read; the window stays where it is (only while the team is still the same)
    if (label) note.on('action', () => {
      live.delete(note)
      if (tag && byTag.get(tag) === note) byTag.delete(tag)
      readOnce(readId!)
    })
    events?.(note)
    note.show()
  }
  return {
    notify(n) {
      if (d.focused() || !d.supported()) return false
      if (!allowed()) return false
      post(n, tagOf(n.tag), openPathOf(n.open), undefined, readTokenOf(n.read))
      return true
    },
    test(n) {
      if (!d.supported()) return Promise.resolve('unsupported')
      if (!take(testTimes, TEST_PER_MINUTE, (l) => { testTimes = l })) return Promise.resolve('limited')
      return new Promise<TestOutcome>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const answer = (o: TestOutcome) => {
          if (!timer) return
          clearTimeout(timer)
          timer = undefined
          resolve(o)
        }
        timer = setTimeout(() => answer('unknown'), d.testWaitMs ?? TEST_WAIT_MS)
        try {
          post(n, TEST_TAG, null, (note) => {
            note.on('show', () => answer(d.showIsSeen === false ? 'unknown' : 'shown'))
            note.on('failed', () => answer('off'))
          })
        } catch {
          answer('off')
        }
      })
    },
    closeAll() {
      generation++
      byTag.clear()
      for (const note of [...live]) close(note)
    },
    ask() {
      if (asked || !d.ask || !d.focused()) return
      asked = true
      try { d.ask() } catch { /* no notifications on this system */ }
    },
    activated(a) {
      if (!a || a.type !== 'action' || a.actionIndex !== 0 || typeof a.arguments !== 'string' || a.arguments.length > 2000) return
      const m = READ_ID.exec(a.arguments)
      if (m) readOnce(m[0])
    },
  }
}

/** at most this many "Mark as read" ids are kept for presses from Action Center */
export const READ_IDS_MAX = 100
function randomReadId(): string {
  const b = new Uint8Array(16)
  crypto.getRandomValues(b)
  return 'mycel-read-' + [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}
