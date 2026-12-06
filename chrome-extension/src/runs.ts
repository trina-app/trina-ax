// Runs: each chat (or scheduled task run) the AI works for gets its own background window in the person's Chrome, its
// tabs in one tab group named "<app> · <run title>". A run sees and drives only the tabs of its own group (the tabs it
// opened, tabs those open, and tabs the person drags in); another run's tab ids are "no such tab". Windows open
// without focus and are never raised; the person's own windows and tabs are not touched. At most MAX_RUNS runs have a
// window at once. A new run takes the window of a finished run (the server's run.end: an MCP session that ended, a
// chat answer that finished) at once, else of the run idle longest past RUN_YIELD_MS (never one with a call running or
// starting), else waits up to RUN_SLOT.waitMs (the 2026-11-29 benchmarks: finished sessions held the windows for a
// minute and new ones waited). A run whose window went that way is told so, and opens a new one on its next navigate.
// A run's window closes after RUN_IDLE_MS without a call, and at once when its MCP session ended; when the person
// closes it themselves, the run stops (calls.ts). A tab that holds input nobody sent (a form the AI filled for the person
// to finish, text the person typed there) is never closed that way: its window stays with that tab in a group "Left for
// you", the run lets go of it, and the popup lists it (keep-work.ts). Sub-agents share their chat's run, so the tab a
// call acts on when it names none is kept per turn.
import { PRODUCT } from '../../shared/src/product'
import { LOCAL_RUN_PREFIX, LOCAL_RUNS_MAX } from '../../shared/src/chrome-local'
import { ToolError } from '../../desktop/src/common/input'
import { aiTabId, parseAiTabId } from './ids'
import { detach, LET_GO_MS, sweepDebugger, tabState, unsentInput } from './tabs'
import { t } from './i18n'
import { forgetAccounts } from './keep-work'

export interface Run {
  id: string
  title: string
  windowId: number | null
  groupId: number | null
  lastCall: number
  /** the tab each turn used last (sub-agents of one chat run side by side): turnId -> tab */
  lastTabs: Record<string, number>
  /** the server said its work ended (run.end without close: a chat answer finished): its window stays for the next
   * message but no longer holds one of the MAX_RUNS; its next call makes it live again */
  finished?: boolean
  /** a turn from this profile's side panel (BrowserCall.run.here, docs/decisions/20261129-chrome-side-panel.md): the run
   * works in the person's own window (windowId is theirs: never closed by us, never one of the MAX_RUNS), its group
   * there holds the tab they were on and the tabs the AI opens */
  personal?: true
  /** the tabs the person was on when they asked from the panel (no script runs in them: tools.ts) */
  personTabs?: number[]
  /** of those, the ones kept outside the run's group (pinned, or in a group of the person's own): the run sees them
   * without moving them */
  adopted?: number[]
}

/** windows of runs at once (background windows: a page each, mostly; the server keeps an MCP app to fewer) */
export const MAX_RUNS = 8
export const RUN_IDLE_MS = 10 * 60_000
/** a new run waits this long at most for a window when no run may give one up, then says busy */
export const RUN_SLOT = { waitMs: 45_000 }
/** an unfinished run gives its window up only after this long without a call (a session thinking between two steps
 * keeps it; a finished one, which Claude Code never says, gives it up after this): finished runs give it up at once */
export const RUN_YIELD_MS = 15_000
/** runs whose call is starting (between runFor and the call counting as running): never reclaimed */
const starting = new Map<string, number>()
const SLOT_POLL_MS = 500
/** the runs with a call running now (calls.ts; set by the worker, so runs.ts imports nothing from calls.ts) */
let busyRuns: () => ReadonlySet<string> = () => new Set()
export function setBusyRuns(f: () => ReadonlySet<string>) { busyRuns = f }
/** tabs in one run's window at most */
export const MAX_TABS = 20

const runs = new Map<string, Run>()
let loaded: Promise<void> | null = null
/** windows this extension closes itself (an idle run): not the person stopping the run */
const closingByUs = new Set<number>()
let onUserClosed: ((runId: string) => void) | null = null

const shortTitle = (title: string) => Array.from(title.replace(/\s+/g, ' ').trim()).slice(0, 30).join('') || '…'
export const runTitle = (title: string) => `${PRODUCT.displayName} · ${shortTitle(title)}`

async function load() {
  loaded ??= chrome.storage.session.get('runs').then((v) => {
    for (const r of (v.runs ?? []) as Run[]) if (r && typeof r.id === 'string') runs.set(r.id, { ...r, lastTabs: r.lastTabs ?? {} })
  }, () => {})
  await loaded
}

async function save() {
  await chrome.storage.session.set({ runs: [...runs.values()] }).catch(() => {})
}

/** The person closed a run's window: calls.ts stops that run. */
export function setRunClosedHandler(f: (runId: string) => void) {
  onUserClosed = f
}

/** The run of a call (made on its first call; no window until a call needs a tab). */
export async function runFor(id: string, title: string): Promise<Run> {
  starting.set(id, (starting.get(id) ?? 0) + 1)
  try {
    return await claimRun(id, title)
  } finally {
    const n = (starting.get(id) ?? 1) - 1
    if (n > 0) starting.set(id, n); else starting.delete(id)
  }
}

async function claimRun(id: string, title: string): Promise<Run> {
  await load()
  let r = runs.get(id)
  if (!r) {
    r = { id, title, windowId: null, groupId: null, lastCall: Date.now(), lastTabs: {} }
    runs.set(id, r)
  }
  r.lastCall = Date.now()
  r.finished = false
  if (title && title !== r.title) {
    r.title = title
    if (r.groupId !== null) await chrome.tabGroups.update(r.groupId, { title: runTitle(title) }).catch(() => {})
  }
  await save()
  return r
}

export async function allRuns(): Promise<Run[]> {
  await load()
  return [...runs.values()]
}

/** windows a run is making now (between its slot and windows.create): they count, so two waiting runs never open a
 * fifth */
let reserved = 0
const openCount = () => [...runs.values()].filter((r) => r.windowId !== null && !r.personal).length + reserved
/** standalone runs (the person's own AI app on this computer) hold at most LOCAL_RUNS_MAX of the windows */
const isLocal = (r: { id: string }) => r.id.startsWith(LOCAL_RUN_PREFIX)
const openLocal = () => [...runs.values()].filter((r) => r.windowId !== null && !r.personal && isLocal(r)).length + reservedLocal
let reservedLocal = 0

async function windowAlive(r: Run): Promise<boolean> {
  if (r.windowId === null) return false
  const w = await chrome.windows.get(r.windowId).catch(() => null)
  if (w) return true
  r.windowId = null
  r.groupId = null
  // a panel run whose window (the person's) went: its next tab is in a background window of its own, as any run's
  delete r.personal
  delete r.personTabs
  delete r.adopted
  return false
}

export const LOCAL_BUSY = `This browser profile already runs ${LOCAL_RUNS_MAX} tasks of AI apps on this computer (the most at once); finish or stop one, or try again in a minute.`
export const PROFILE_BUSY = `The browser profile is busy with ${MAX_RUNS} other tasks; try again in a minute.`

/** Remember the tab a turn used (bounded: the newest turns only). */
export function useTab(r: Run, turnId: string, tabId: number) {
  delete r.lastTabs[turnId]
  r.lastTabs[turnId] = tabId
  const keys = Object.keys(r.lastTabs)
  for (const k of keys.slice(0, Math.max(0, keys.length - 20))) delete r.lastTabs[k]
}

/** The run's tab group in its window (made again when the person ungrouped every tab). */
async function ensureGroup(r: Run, tabId: number): Promise<void> {
  if (r.groupId !== null) {
    const ok = await chrome.tabs.group({ groupId: r.groupId, tabIds: [tabId] }).then(() => true, () => false)
    if (ok) return
  }
  r.groupId = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId: r.windowId! } })
  await chrome.tabGroups.update(r.groupId, { title: runTitle(r.title), color: 'green' }).catch(() => {})
}

/** what a call of a run that ended meanwhile (Stop, its window closed, Disconnect) is told: nothing more opens for it */
export const RUN_ENDED = 'This task was stopped in the user\'s Chrome; nothing more is opened for it. Do not retry; ask the user what to do.'

/** The run is still kept (not ended by Stop, a closed window or Disconnect since the call took it). */
const kept = (r: Run) => runs.get(r.id) === r

/** The run whose window a new run may take: a finished one at once, else the one idle longest past RUN_YIELD_MS (never
 * one with a call running or starting, never `r`). A finished Claude Code session says nothing, and its window must not
 * keep a new task waiting for a minute; a session thinking between two steps keeps its page. */
function reclaimable(r: Run, localOnly = false): Run | undefined {
  const busy = busyRuns(), now = Date.now()
  return [...runs.values()]
    .filter((x) => x !== r && x.windowId !== null && (!localOnly || isLocal(x)) && !x.personal && !busy.has(x.id) && !starting.has(x.id) && (x.finished || now - x.lastCall >= RUN_YIELD_MS))
    .sort((a, b) => Number(!!b.finished) - Number(!!a.finished) || a.lastCall - b.lastCall)[0]
}

/** runs whose window another run took (newest last, bounded): their next call is told why its tab is gone */
const yielded = new Map<string, Run>()
export const WINDOW_YIELDED = 'This task\'s window was given to another task while this one was between calls, so its tabs are gone. Open the page again with navigate.'
export const wasYielded = (runId: string) => yielded.has(runId)

/** A window slot for `r`: free, taken from a finished or idle run, or waited for (RUN_SLOT.waitMs). Reserved when
 * it returns (the caller lets it go once its window is made or failed). */
async function slotFor(r: Run, signal?: AbortSignal): Promise<void> {
  const until = Date.now() + RUN_SLOT.waitMs
  for (;;) {
    const localFull = isLocal(r) && openLocal() >= LOCAL_RUNS_MAX
    if (openCount() < MAX_RUNS && !localFull) { reserved++; if (isLocal(r)) reservedLocal++; return }
    const idle = reclaimable(r, localFull)
    if (idle) {
      yielded.delete(idle.id)
      yielded.set(idle.id, idle)
      if (yielded.size > 64) yielded.delete(yielded.keys().next().value!)
      await closeRun(idle)
      continue
    }
    if (Date.now() >= until || signal?.aborted) throw new ToolError(localFull ? LOCAL_BUSY : PROFILE_BUSY)
    await new Promise((res) => setTimeout(res, SLOT_POLL_MS))
    if (!kept(r)) throw new ToolError(RUN_ENDED)
    for (const x of [...runs.values()]) if (x.windowId !== null) await windowAlive(x)
  }
}

/** A new tab for the run: in its window (a new background window for the run's first tab). A run that ended meanwhile
 * gets none: a call still going after Stop never opens a window of nobody's (released-app QA of 0.22.0). */
export async function createRunTab(r: Run, turnId: string, active: boolean, signal?: AbortSignal): Promise<number> {
  await load()
  // its window went to another run while this call was starting: the run is kept again, with a new window
  // (only that very run object: a run stopped or ended since is never brought back)
  if (!kept(r) && yielded.get(r.id) === r && !runs.has(r.id) && !signal?.aborted) { r.windowId = null; r.groupId = null; runs.set(r.id, r) }
  if (!kept(r)) throw new ToolError(RUN_ENDED)
  if (!(await windowAlive(r))) {
    await slotFor(r, signal)
    let w: Awaited<ReturnType<typeof chrome.windows.create>>
    try { w = await chrome.windows.create({ focused: false, state: 'normal', url: 'about:blank' }) } finally { reserved--; if (isLocal(r)) reservedLocal-- }
    if (!kept(r)) {
      // the run ended while Chrome made the window: it goes again
      await chrome.windows.remove(w.id!).catch(() => {})
      throw new ToolError(RUN_ENDED)
    }
    r.windowId = w.id!
    yielded.delete(r.id)
    const first = w.tabs?.[0]?.id ?? (await chrome.tabs.query({ windowId: r.windowId }))[0]?.id
    if (first === undefined) throw new ToolError('Chrome did not open a window for this task. Ask the user to check Chrome.')
    r.groupId = null
    await ensureGroup(r, first)
    useTab(r, turnId, first)
    await save()
    return first
  }
  if ((await runTabs(r)).length >= MAX_TABS) throw new ToolError(`This task already has ${MAX_TABS} tabs open. Close some with tabs_close first.`)
  const t = await chrome.tabs.create({ windowId: r.windowId!, url: 'about:blank', active })
  await ensureGroup(r, t.id!)
  useTab(r, turnId, t.id!)
  await save()
  return t.id!
}

/** The tabs of the run: its group's (the person may drag tabs in or out), and a panel run's adopted tabs. */
export async function runTabs(r: Run): Promise<chrome.tabs.Tab[]> {
  if (!(await windowAlive(r))) return []
  const grouped = r.groupId === null ? [] : await chrome.tabs.query({ groupId: r.groupId }).catch(() => [] as chrome.tabs.Tab[])
  const extra: chrome.tabs.Tab[] = []
  for (const id of r.adopted ?? []) {
    const t = await chrome.tabs.get(id).catch(() => null)
    if (t && t.windowId === r.windowId && !grouped.some((g) => g.id === id)) extra.push(t)
  }
  return [...grouped, ...extra]
}

async function owns(r: Run, tabId: number): Promise<chrome.tabs.Tab | null> {
  const t = await chrome.tabs.get(tabId).catch(() => null)
  if (!t) return null
  if (r.groupId !== null && t.groupId === r.groupId) return t
  return r.adopted?.includes(tabId) && t.windowId === r.windowId ? t : null
}

/** A tab the person was on when they asked from the side panel (tools.ts runs no script there: letting go of a scripted
 * page sends it to about:blank, which would take the person's page away). */
export const isPersonTab = (r: Run, tabId: number) => !!r.personTabs?.includes(tabId)

/**
 * A turn from this profile's side panel (BrowserCall.run.here): the run works in the person's own window, on the tab
 * they were on when they sent it (`target`, from the panel: chrome-extension/src/panel-targets.ts). That tab joins the
 * run's group in their window ("<app> · <chat>", as Claude in Chrome does), unless it is pinned or in a group of their
 * own: then the run sees it where it is. A run that had a background window gives it up first. Nothing is focused.
 * The first call of each turn acts on that tab when it names none.
 */
export async function hereRun(r: Run, target: { windowId: number; tabId: number }, turnId: string): Promise<void> {
  await load()
  if (!kept(r)) return
  const t = await chrome.tabs.get(target.tabId).catch(() => null)
  if (!t || t.windowId !== target.windowId) return
  if (r.windowId !== null && (!r.personal || r.windowId !== target.windowId)) {
    // its tabs elsewhere (a background window, or the panel's other window) are let go
    const old = { ...r }
    // its background window closes, a tab with unsent input left for the person as at a run's end
    if (!r.personal) await closeWindow(old, r.windowId, false)
    else await ungroupRun(old)
    r.groupId = null
    r.adopted = []
    r.personTabs = []
  }
  r.windowId = target.windowId
  r.personal = true
  r.finished = false
  r.personTabs = [...new Set([...(r.personTabs ?? []), target.tabId])].slice(-MAX_TABS)
  if (!(await owns(r, target.tabId))) {
    const mine = t.groupId >= 0 && t.groupId === r.groupId
    if (t.pinned || (t.groupId >= 0 && !mine)) r.adopted = [...new Set([...(r.adopted ?? []), target.tabId])].slice(-MAX_TABS)
    else await ensureGroup(r, target.tabId)
  }
  if (r.lastTabs[turnId] === undefined) useTab(r, turnId, target.tabId)
  await save()
}

/** A panel run ends: its group goes (the tabs stay where they are, the person's own and the ones the AI opened). */
async function ungroupRun(r: Run): Promise<void> {
  if (r.groupId === null) return
  const tabs = await chrome.tabs.query({ groupId: r.groupId }).catch(() => [] as chrome.tabs.Tab[])
  const ids = tabs.flatMap((t) => (t.id !== undefined ? [t.id] : []))
  if (ids.length) await chrome.tabs.ungroup(ids).catch(() => {})
}

/** The tab a call acts on: its tabId (must be the run's), else the tab this turn used last, else the active tab of the
 * run's window. */
export async function resolveRunTab(r: Run, turnId: string, raw: string | undefined, required: boolean): Promise<number | null> {
  if (raw !== undefined && raw !== '') {
    const id = parseAiTabId(raw)
    if (id === null || !(await owns(r, id))) throw new ToolError(`No tab ${raw} in this task's window. Call tabs_context for the open tabs.`)
    useTab(r, turnId, id)
    return id
  }
  const tabs = await runTabs(r)
  const pick = tabs.find((t) => t.id === r.lastTabs[turnId]) ?? tabs.find((t) => t.active) ?? tabs[0]
  if (pick?.id !== undefined) {
    useTab(r, turnId, pick.id)
    return pick.id
  }
  if (required) throw new ToolError(wasYielded(r.id) ? WINDOW_YIELDED : "No tab is open for this task yet. Open one with navigate or preview_start and a url.")
  return null
}

/** Which run a tab belongs to (by its group), if any. */
export async function runOfTab(tabId: number): Promise<Run | null> {
  await load()
  const t = await chrome.tabs.get(tabId).catch(() => null)
  if (!t) return null
  return [...runs.values()].find((r) => (t.groupId >= 0 && r.groupId === t.groupId) || (r.adopted?.includes(tabId) && r.windowId === t.windowId)) ?? null
}

export const describeTab = (tabId: number) => aiTabId(tabId)

/** Tabs left for the person (a task ended with unsent input in them): the popup lists the ones still open. */
export interface LeftTab { tabId: number; title: string; at: number }
const LEFT_KEY = 'leftTabs'

export async function leftTabs(): Promise<LeftTab[]> {
  const v = ((await chrome.storage.session.get(LEFT_KEY).catch(() => ({}))) as Record<string, unknown>)[LEFT_KEY]
  const all = Array.isArray(v) ? (v as LeftTab[]) : []
  const open: LeftTab[] = []
  for (const x of all) if (x && typeof x.tabId === 'number' && (await chrome.tabs.get(x.tabId).catch(() => null))) open.push(x)
  if (open.length !== all.length) await chrome.storage.session.set({ [LEFT_KEY]: open }).catch(() => {})
  return open
}

async function addLeft(tabIds: number[], title: string) {
  const now = Date.now()
  const list = [...(await leftTabs()).filter((x) => !tabIds.includes(x.tabId)), ...tabIds.map((tabId) => ({ tabId, title, at: now }))].slice(-10)
  await chrome.storage.session.set({ [LEFT_KEY]: list }).catch(() => {})
}

/** The tabs of a run's window that hold unsent input (asked at once, each within a moment). */
async function unsentTabs(windowId: number): Promise<number[]> {
  const ids = (await chrome.tabs.query({ windowId }).catch(() => [] as chrome.tabs.Tab[])).flatMap((x) => (x.id !== undefined ? [x.id] : []))
  const held = await Promise.all(ids.map((id) => unsentInput(id).catch(() => false)))
  return ids.filter((_, i) => held[i])
}

/** Close a run's window (idle, given to another run, or the run ended): the extension's own close, not the person's.
 * Tabs that hold unsent input stay: the other tabs close, the window stays with those tabs in a group "Left for you",
 * and no run holds them any more. `letGo`: every tab is let go first (a scripted page goes to about:blank, the debugger
 * detaches, so Chrome's "debugging" bar goes); waits a moment at most, as closing the window ends the rest. */
export async function closeRun(r: Run, letGo = false): Promise<void> {
  const w = r.windowId
  forgetAccounts(r.id)
  // a panel run is in the person's own window: only its group goes, never the window
  if (r.personal || w === null) {
    runs.delete(r.id)
    await save()
    if (r.personal) await ungroupRun(r)
    return
  }
  // asked while the run still holds its tabs (no sweep lets go of them meanwhile), then the run goes
  const keep = await unsentTabs(w)
  runs.delete(r.id)
  await save()
  await closeWindow(r, w, letGo, keep)
}

/** A run's own background window goes (closeRun), except tabs with unsent input (`keep`, asked here when not given). */
async function closeWindow(r: Run, w: number, letGo: boolean, keep?: number[]): Promise<void> {
  keep ??= await unsentTabs(w)
  const tabs = (await chrome.tabs.query({ windowId: w }).catch(() => [] as chrome.tabs.Tab[])).flatMap((x) => (x.id !== undefined ? [x.id] : []))
  // a kept tab's debugger goes too (it is nobody's task now); its page stays as it is
  const release = letGo ? tabs : keep
  if (release.length) await Promise.race([Promise.all(release.map((id) => detach(id))), new Promise((res) => setTimeout(res, LET_GO_MS + 500))])
  if (!keep.length) {
    closingByUs.add(w)
    await chrome.windows.remove(w).catch(() => closingByUs.delete(w))
    return
  }
  const rest = tabs.filter((id) => !keep.includes(id))
  if (rest.length) await chrome.tabs.remove(rest).catch(() => {})
  const group = await chrome.tabs.group({ tabIds: keep, ...(r.groupId !== null ? { groupId: r.groupId } : { createProperties: { windowId: w } }) }).catch(() => null)
  if (group !== null) await chrome.tabGroups.update(group, { title: `${t('leftGroup')} · ${shortTitle(r.title)}`, color: 'grey' }).catch(() => {})
  await addLeft(keep, r.title)
}

/** A run the person stopped (or a link that ended): its tabs let go, then its window closes (closeRun: a tab with unsent
 * input stays, left for the person), and any debugger no run holds is let go. */
export async function endRun(runId: string): Promise<void> {
  await load()
  yielded.delete(runId)
  const r = runs.get(runId)
  if (r) await closeRun(r, true)
  await sweepStray()
}

/** The server says a run's work ended (run.end). `close`: its MCP session ended, so its tabs are let go and its
 * window closes, as Stop does but without a stop (no hold, nothing told back). Else (a chat answer finished) it is
 * only marked finished. A run with a call running now is left as it is: that call is newer than the server's word. */
export async function finishRun(runId: string, close: boolean): Promise<void> {
  await load()
  const r = runs.get(runId)
  if (!r || busyRuns().has(runId)) return
  if (close) return endRun(runId)
  r.finished = true
  await save()
}

/** Every debugger of this extension on a tab of no live run goes (tabs.ts sweepDebugger). */
export async function sweepStray(): Promise<void> {
  await load()
  await sweepDebugger(async (tabId) => (await runOfTab(tabId)) !== null).catch(() => {})
}

/** Every run's window (Disconnect, the link revoked). */
export async function closeAllRuns(): Promise<void> {
  await load()
  yielded.clear()
  for (const r of [...runs.values()]) await endRun(r.id)
}

/** Close the windows of runs without a call for RUN_IDLE_MS (alarm, every minute). `busy`: runs with a call running. */
export async function sweepRuns(busy: ReadonlySet<string>): Promise<void> {
  await load()
  const now = Date.now()
  for (const r of [...runs.values()]) {
    if (busy.has(r.id) || now - r.lastCall < RUN_IDLE_MS) continue
    await closeRun(r)
  }
  await sweepStray()
}

export function installRunListeners() {
  chrome.windows.onRemoved.addListener((windowId) => {
    void (async () => {
      await load()
      const byUs = closingByUs.delete(windowId)
      // every run in that window (several chats' panel runs share the person's window)
      const gone = [...runs.values()].filter((x) => x.windowId === windowId)
      if (!gone.length) return
      for (const r of gone) runs.delete(r.id)
      await save()
      if (!byUs) for (const r of gone) onUserClosed?.(r.id)
    })()
  })
  chrome.tabGroups.onRemoved.addListener((g) => {
    void load().then(() => {
      for (const r of runs.values()) if (r.groupId === g.id) r.groupId = null
      return save()
    })
  })
  // a tab opened by a run's own tab (a link in a new tab, window.open into a tab) joins that run's group; a page's
  // popup window cannot hold a tab group and stays the person's. Other new tabs never join a run.
  chrome.tabs.onCreated.addListener((tab) => {
    if (tab.openerTabId === undefined || tab.id === undefined) return
    void (async () => {
      if (tabState(tab.openerTabId!)?.scripted) return // closed instead (tabs.ts)
      const opener = await chrome.tabs.get(tab.openerTabId!).catch(() => null)
      if (!opener || opener.groupId < 0 || tab.groupId === opener.groupId || tab.windowId !== opener.windowId) return
      await load()
      const r = [...runs.values()].find((x) => x.groupId === opener.groupId)
      // in the person's own window (a panel run) only while a call of the run works (what the AI's click opened), never a
      // tab the person opens from their own page between calls
      if (r && (!r.personal || busyRuns().has(r.id))) await chrome.tabs.group({ groupId: opener.groupId, tabIds: [tab.id!] }).catch(() => {})
    })()
  })
}
