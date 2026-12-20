// The person's browsing history for the team's AI (search_browser_history; docs/decisions/20261129-browser-history-search.md).
// `history` and `sessions` are optional permissions: nothing at install. The first search the person asks for opens a
// small window of this extension (history.html) that says what it is for; its button asks Chrome (Chrome's own prompt,
// "Read and change your browsing history on all your signed-in devices"). A scheduled run never opens it (`ask` false:
// the answer is `needed`). Turned off in Settings › AI browser: the permission is dropped and every search answers `off`.
//
// What leaves this browser: title, address, the newest visit in the range and the visit count, of web pages only. Never
// the team's own addresses, account-security and password pages, banking, payment and crypto sites, or the parts of an
// address that look like a secret (history-filter.ts). Incognito windows never write to Chrome's history.
import { CHROME_HISTORY_MAX, type ChromeHistoryResult, type ChromeHistorySearch } from '../../shared/src/api/chrome'
import { filterClosed, filterPages, HISTORY_PERMISSIONS, type RawPage } from './history-filter'
import { LOCAL_SETTINGS_KEY, parseSettings } from './local-rules'

// ---------------------------------------------------------------- Chrome

type Send = (f: ChromeHistoryResult | { type: 'history.asking'; id: string }) => void

/** history search is off for this profile (Settings › AI browser): kept so an offline toggle still holds */
const OFF_KEY = 'historyOff'
export async function historyOff(): Promise<boolean> {
  return (await chrome.storage.local.get(OFF_KEY).catch(() => ({} as Record<string, unknown>)))[OFF_KEY] === true
}
/** The person turned it on or off in Settings: off drops Chrome's permission at once (no prompt needed for that). */
export async function setHistoryAccess(on: boolean): Promise<void> {
  await chrome.storage.local.set({ [OFF_KEY]: !on }).catch(() => {})
  if (!on) {
    await chrome.permissions.remove(HISTORY_PERMISSIONS).catch(() => false)
    await forgetTeamHistoryYes()
  }
}

// The person's yes is per audience (client review E-2): Chrome's `history` permission is one for the whole profile, so
// it is not enough by itself. A team's searches also need this team link's own yes (its linkId), as the AI apps on this
// computer need theirs (local.ts historyAllowed). Unlinking or turning history off forgets it. Trina's own AI uses the
// person's one yes for all their profiles instead, which the server keeps (the search's `all`).
const TEAM_YES_KEY = 'historyTeamYes'
/** set once: links that had Chrome's permission before this rule keep it, when no standalone yes could have given it */
const TEAM_YES_MIGRATED = 'historyTeamYesMigrated'

async function stored(): Promise<Record<string, unknown>> {
  return chrome.storage.local.get([TEAM_YES_KEY, TEAM_YES_MIGRATED, LOCAL_SETTINGS_KEY]).catch(() => ({} as Record<string, unknown>))
}

/** this team link's person said yes to history search */
export async function teamHistoryYes(linkId: string): Promise<boolean> {
  const s = await stored()
  if (s[TEAM_YES_KEY] === linkId) return true
  if (s[TEAM_YES_MIGRATED] !== true) {
    await chrome.storage.local.set({ [TEAM_YES_MIGRATED]: true }).catch(() => {})
    // before this rule only a team or the AI apps here could have asked; with no standalone yes, it was this team
    if (parseSettings(s[LOCAL_SETTINGS_KEY]).history !== true && (await hasHistory())) {
      await chrome.storage.local.set({ [TEAM_YES_KEY]: linkId }).catch(() => {})
      return true
    }
  }
  return false
}
async function rememberTeamHistoryYes(linkId: string) {
  await chrome.storage.local.set({ [TEAM_YES_KEY]: linkId, [TEAM_YES_MIGRATED]: true }).catch(() => {})
}
/** Unlink, or history turned off: the next team asks again */
export async function forgetTeamHistoryYes(): Promise<void> {
  await chrome.storage.local.set({ [TEAM_YES_MIGRATED]: true }).catch(() => {})
  await chrome.storage.local.remove(TEAM_YES_KEY).catch(() => {})
}

/** the extension may read the history now */
export const hasHistory = () => chrome.permissions.contains({ permissions: ['history'] }).catch(() => false)

/** the ask windows open now: search id -> its answer; one window at a time (a second search waits for the same answer) */
/** the window's answer: yes, no (its No, or closed), or none before the time ran out (not a no: the person may not have
 * seen it), or the window could not open */
type AskAnswer = 'yes' | 'no' | 'none' | 'fail'
interface Asking { windowId: number | undefined; answer: Promise<AskAnswer>; resolve(a: AskAnswer): void; ids: Set<string>; audience: string; mode: AskMode; sites: boolean }
let asking: Asking | null = null

/** the ask window's buttons (history-page.ts through the worker): its answer, for the search it was opened for */
export function answerAsk(id: string, ok: boolean): void {
  if (asking?.ids.has(id)) asking.resolve(ok ? 'yes' : 'no')
}

chrome.windows?.onRemoved?.addListener((windowId) => {
  // closed without an answer: no
  if (asking && asking.windowId === windowId) asking.resolve('no')
})

/** What the window says (history-page.ts): `profile` this profile's own yes (the AI apps here, an MCP app); `all` one yes
 * for every browser profile of the person, always (Trina's own AI); `chrome` that yes is given, only Chrome's own
 * permission is missing in this profile (one button, Chrome's prompt). */
export type AskMode = 'profile' | 'all' | 'chrome'

/** Open the window that asks (once for every search waiting now): 'yes' when Chrome's permission is there after it,
 * 'no' when the person said no or closed it, 'none' when the time ran out first. */
async function askPermission(id: string, untilMs: number, audience: string, mode: AskMode, sites = false): Promise<{ got: AskAnswer; shown?: AskMode; waited?: true }> {
  // one window answers for one audience and one question only: a team's search waits while the window asks for the AI
  // apps here (and the other way round), and a search that needs another yes on the same link (Trina's AI asking for
  // every profile, an MCP app asking for this profile only) waits too, then gets its own window: a yes is only ever
  // the one whose words the person read (review of #1511)
  while (asking && (asking.audience !== audience || asking.mode !== mode || asking.sites !== sites)) {
    const other = asking
    // which one came first decides, not the clock read after it: a timer may fire a moment before Date.now() reaches
    // its time (Linux), and waiting on for the other window's answer then would miss this search's own deadline
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = await Promise.race([
      other.answer.then(() => false),
      new Promise<boolean>((r) => { timer = setTimeout(() => r(true), Math.max(0, untilMs - Date.now())) }),
    ])
    clearTimeout(timer)
    if (late || Date.now() >= untilMs) return { got: 'none', waited: true }
    if (asking === other) await other.answer
  }
  // Chrome's permission already there (given for another audience): only the window's own Allow is a yes here
  const before = await hasHistory()
  let a = asking
  if (!a) {
    let resolve!: (x: AskAnswer) => void
    const answer = new Promise<AskAnswer>((r) => { resolve = r })
    const me: Asking = { windowId: undefined, answer, resolve: (x: AskAnswer) => resolve(x), ids: new Set([id]), audience, mode, sites }
    asking = a = me
    const timer = setTimeout(() => me.resolve('none'), Math.max(1000, untilMs - Date.now()))
    void answer.then(async () => {
      clearTimeout(timer)
      if (asking === me) asking = null
      if (me.windowId !== undefined) await chrome.windows.remove(me.windowId).catch(() => {})
    })
    try {
      const w = await chrome.windows.create({ url: chrome.runtime.getURL(`history.html#id=${encodeURIComponent(id)}&mode=${mode}${sites ? '&sites=1' : ''}${audience === 'local' ? '&who=local' : ''}`), type: 'popup', width: 460, height: 440, focused: true })
      me.windowId = w.id
      // Chrome may not be the app in front (the person asked from another app, an MCP app in a terminal): the Dock
      // icon or taskbar button calls for them
      if (w.id !== undefined) await chrome.windows.update(w.id, { focused: true, drawAttention: true }).catch(() => {})
    } catch {
      me.resolve('fail')
    }
  } else a.ids.add(id)
  const got = await a.answer
  // the permission came with this window (Chrome's own prompt), or the window's Allow with it there
  if ((got === 'yes' || !before) && (await hasHistory())) return { got: 'yes', shown: a.mode }
  return { got: got === 'yes' ? 'none' : got, shown: a.mode }
}

/** One search the server sent: the answer goes back on the same socket, once. `team`: a team link's search (its
 * linkId), which needs that link's own yes besides Chrome's permission; none: the AI apps on this computer, whose own
 * yes local.ts checked first. */
export async function searchHistory(f: ChromeHistorySearch, teamHosts: readonly string[], clockOffset: number, send: Send, o: { team?: string } = {}): Promise<void> {
  const done = (r: Omit<ChromeHistoryResult, 'type' | 'id'>) => send({ type: 'history.result', id: f.id, ...r })
  try {
    if (await historyOff()) return done({ outcome: 'off' })
    // Trina's own AI (a team's search with `all`): the person's one yes for every profile is kept on the server
    // (docs/decisions/20261215-history-one-ask-all-profiles.md), never this link's own yes, so turning history off
    // anywhere forgets it everywhere
    const all = o.team !== undefined ? f.all : undefined
    const permission = await hasHistory()
    const ready = permission && (o.team === undefined || (all ? all === 'yes' : await teamHistoryYes(o.team)))
    let allowedAll = false
    if (!ready) {
      if (!f.ask) return done({ outcome: 'needed', permission })
      send({ type: 'history.asking', id: f.id })
      // the server's deadline in this computer's clock, less a moment for the answer to travel
      const { got, shown, waited } = await askPermission(f.id, f.deadline - clockOffset - 1500, o.team === undefined ? 'local' : `team:${o.team}`, o.team === undefined || all === 'yes' ? 'chrome' : all === 'ask' ? 'all' : 'profile', all === 'ask' && f.sites === true)
      // no answer in time is not a no: 'needed' (the server says to look at the browser), never a no that holds
      if (got === 'none') return done({ outcome: 'needed', permission: await hasHistory(), ...(waited ? { waited: true as const } : {}) })
      if (got === 'fail') return done({ outcome: 'failed' })
      if (got === 'no') return done({ outcome: 'denied' })
      // only a window that showed the all-profiles words gives that yes (askPermission joins only a window of the same mode)
      if (all === 'ask' && shown === 'all') allowedAll = true
      else if (o.team !== undefined && !all) await rememberTeamHistoryYes(o.team)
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
      ...(allowedAll ? { allowedAll: true as const } : {}),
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
