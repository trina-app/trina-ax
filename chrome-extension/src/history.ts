// The person's browsing history for the team's AI (search_browser_history; docs/decisions/20261129-browser-history-search.md).
// `history` and `sessions` are optional permissions: nothing at install. The first search the person asks for opens a
// small window of this extension (history.html) that says what it is for; its button asks Chrome (Chrome's own prompt,
// "Read and change your browsing history on all your signed-in devices"). A scheduled run never opens it (`ask` false:
// the answer is `needed`). Turned off in Settings › Browser: the permission is dropped and every search answers `off`.
//
// What leaves this browser: title, address, the newest visit in the range and the visit count, of web pages only. Never
// the team's own addresses, account-security and password pages, banking, payment and crypto sites, or the parts of an
// address that look like a secret (history-filter.ts). Incognito windows never write to Chrome's history.
import { CHROME_HISTORY_MAX, type ChromeHistoryResult, type ChromeHistorySearch } from '../../shared/src/api/chrome'
import { filterClosed, filterPages, HISTORY_PERMISSIONS, type RawPage } from './history-filter'

// ---------------------------------------------------------------- Chrome

type Send = (f: ChromeHistoryResult | { type: 'history.asking'; id: string }) => void

/** history search is off for this profile (Settings › Browser): kept so an offline toggle still holds */
const OFF_KEY = 'historyOff'
export async function historyOff(): Promise<boolean> {
  return (await chrome.storage.local.get(OFF_KEY).catch(() => ({} as Record<string, unknown>)))[OFF_KEY] === true
}
/** The person turned it on or off in Settings: off drops Chrome's permission at once (no prompt needed for that). */
export async function setHistoryAccess(on: boolean): Promise<void> {
  await chrome.storage.local.set({ [OFF_KEY]: !on }).catch(() => {})
  if (!on) await chrome.permissions.remove(HISTORY_PERMISSIONS).catch(() => false)
}

/** the extension may read the history now */
export const hasHistory = () => chrome.permissions.contains({ permissions: ['history'] }).catch(() => false)

/** the ask windows open now: search id -> its answer; one window at a time (a second search waits for the same answer) */
/** the window's answer: yes, no (its No, or closed), or none before the time ran out (not a no: the person may not have
 * seen it), or the window could not open */
type AskAnswer = 'yes' | 'no' | 'none' | 'fail'
interface Asking { windowId: number | undefined; answer: Promise<AskAnswer>; resolve(a: AskAnswer): void; ids: Set<string> }
let asking: Asking | null = null

/** the ask window's buttons (history-page.ts through the worker): its answer, for the search it was opened for */
export function answerAsk(id: string, ok: boolean): void {
  if (asking?.ids.has(id)) asking.resolve(ok ? 'yes' : 'no')
}

chrome.windows?.onRemoved?.addListener((windowId) => {
  // closed without an answer: no
  if (asking && asking.windowId === windowId) asking.resolve('no')
})

/** Open the window that asks (once for every search waiting now): 'yes' when Chrome's permission is there after it,
 * 'no' when the person said no or closed it, 'none' when the time ran out first. */
async function askPermission(id: string, untilMs: number): Promise<AskAnswer> {
  let a = asking
  if (!a) {
    let resolve!: (x: AskAnswer) => void
    const answer = new Promise<AskAnswer>((r) => { resolve = r })
    const me: Asking = { windowId: undefined, answer, resolve: (x: AskAnswer) => resolve(x), ids: new Set([id]) }
    asking = a = me
    const timer = setTimeout(() => me.resolve('none'), Math.max(1000, untilMs - Date.now()))
    void answer.then(async () => {
      clearTimeout(timer)
      if (asking === me) asking = null
      if (me.windowId !== undefined) await chrome.windows.remove(me.windowId).catch(() => {})
    })
    try {
      const w = await chrome.windows.create({ url: chrome.runtime.getURL(`history.html#id=${encodeURIComponent(id)}`), type: 'popup', width: 460, height: 420, focused: true })
      me.windowId = w.id
      // Chrome may not be the app in front (the person asked from another app, an MCP app in a terminal): the Dock
      // icon or taskbar button calls for them
      if (w.id !== undefined) await chrome.windows.update(w.id, { focused: true, drawAttention: true }).catch(() => {})
    } catch {
      me.resolve('fail')
    }
  } else a.ids.add(id)
  const got = await a.answer
  if (await hasHistory()) return 'yes'
  return got === 'no' ? 'no' : got
}

/** One search the server sent: the answer goes back on the same socket, once. */
export async function searchHistory(f: ChromeHistorySearch, teamHosts: readonly string[], clockOffset: number, send: Send): Promise<void> {
  const done = (r: Omit<ChromeHistoryResult, 'type' | 'id'>) => send({ type: 'history.result', id: f.id, ...r })
  try {
    if (await historyOff()) return done({ outcome: 'off' })
    if (!(await hasHistory())) {
      if (!f.ask) return done({ outcome: 'needed' })
      send({ type: 'history.asking', id: f.id })
      // the server's deadline in this computer's clock, less a moment for the answer to travel
      const got = await askPermission(f.id, f.deadline - clockOffset - 1500)
      // no answer in time is not a no: 'needed' (the server says to look at the browser), never a no that holds
      if (got === 'none') return done({ outcome: 'needed' })
      if (got === 'fail') return done({ outcome: 'failed' })
      if (got === 'no') return done({ outcome: 'denied' })
    }
    const max = Math.min(CHROME_HISTORY_MAX, Math.max(1, f.max))
    const start = f.startTime === undefined ? 0 : f.startTime - clockOffset
    const end = f.endTime === undefined ? undefined : f.endTime - clockOffset
    // more than asked: some go to the rules, and Chrome's word match is looser than the person's words
    const raw = await chrome.history.search({ text: f.text, startTime: start, ...(end !== undefined ? { endTime: end } : {}), maxResults: Math.min(1000, max * 4) })
    const inRange = await visitsInRange(raw, start, end)
    const pages = filterPages(inRange, teamHosts, max)
    let closed: ReturnType<typeof filterClosed> | null = null
    if (f.closed && chrome.sessions && (await chrome.permissions.contains({ permissions: ['sessions'] }).catch(() => false))) {
      const s = await chrome.sessions.getRecentlyClosed({ maxResults: 25 }).catch(() => [])
      closed = filterClosed(s, f.text, start, end, teamHosts, max)
    }
    const at = (ms: number) => ms + clockOffset
    return done({
      outcome: 'ok',
      items: pages.items.map((p) => ({ ...p, lastVisitTime: at(p.lastVisitTime) })),
      ...(closed ? { closed: closed.closed.map((c) => ({ ...c, closedAt: at(c.closedAt) })) } : {}),
      hidden: pages.hidden + (closed?.hidden ?? 0),
    })
  } catch {
    return done({ outcome: 'failed' })
  }
}

/** Chrome gives a page's newest visit overall: for a range that ends before now, the newest visit inside it instead
 * (a page seen last week and again today is "last week" in a search of last week). */
async function visitsInRange(pages: chrome.history.HistoryItem[], start: number, end: number | undefined): Promise<RawPage[]> {
  if (end === undefined) return pages
  const out: RawPage[] = []
  for (const p of pages.slice(0, 100)) {
    if ((p.lastVisitTime ?? 0) <= end || !p.url) { out.push(p); continue }
    const visits = await chrome.history.getVisits({ url: p.url }).catch(() => [])
    const inside = visits.map((v) => v.visitTime ?? 0).filter((t) => t >= start && t <= end)
    if (inside.length) out.push({ ...p, lastVisitTime: Math.max(...inside) })
  }
  return out
}
