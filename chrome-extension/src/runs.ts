// Runs: each chat (or scheduled task run, or AI app session, or one task of such a session) the AI works for gets its own
// background window in the person's Chrome, its tabs in one tab group named "<app> · <run title>". A run sees and
// drives only the tabs of its own group (the tabs it opened, tabs those open, and tabs the person drags in); another
// run's tab ids are "no such tab". Windows open without focus and are never raised; the person's own windows and tabs
// are not touched. At most MAX_RUNS runs have a window at once. A new run takes the window of a finished run (the
// server's or the AI app's run.end: an MCP session that ended or went quiet, a chat answer that finished), never one
// whose work goes on, however long it thinks between two steps (owner report 2026-12-23: sessions on one profile took
// each other's windows after 15 s; docs/decisions/20261223-chrome-runs-per-task.md); else it waits up to
// RUN_SLOT.waitMs and hears the profile is busy. A run whose window went that way is told so, and opens a new one on
// its next navigate. A run's window closes after RUN_IDLE_MS without a call, and at once when its MCP session ended;
// when the person closes it themselves, the run stops (calls.ts). Calls of one run that need a window at once get one
// window, never one each. Sub-agents of a chat share its run, so the tab a call acts on when it names none is kept per
// turn.
import { PRODUCT } from '../../shared/src/product'
import { LOCAL_RUN_PREFIX, LOCAL_RUNS_MAX } from '../../shared/src/chrome-local'
import { ToolError } from '../../desktop/src/common/input'
import { aiTabId, parseAiTabId } from './ids'
import { addNotice, detach, LET_GO_MS, sweepDebugger, tabState } from './tabs'
import { markTab } from './title-mark'
import { aiOpened } from './focus-guard'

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

export const runTitle = (title: string) => `${PRODUCT.displayName} · ${Array.from(title.replace(/\s+/g, ' ').trim()).slice(0, 30).join('') || '…'}`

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

/** what the AI hears when its click made the page open a popup window (often a sign-in or a permission step) */
export const POPUP_LEFT = 'The page opened a pop-up window (often a sign-in or a permission step). The AI cannot see or use pop-up windows; it is open in the user\'s Chrome for them. Ask the user to finish it there and tell you when it is done; do not click the button again.'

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
/** a call stopped (cancelled, its deadline) while it waited for a window */
export const WINDOW_WAIT_STOPPED = 'The call was stopped while it waited for a window in this browser profile; nothing was opened.'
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

/** The run whose window a new run may take: a finished one (its server or AI app said its work ended: the local and the
 * team MCP say so after a minute without a browser call), the one idle longest first; never one with a call running or
 * starting, never `r`. A run whose work goes on keeps its window however long it thinks between two steps: taking it
 * after 15 s made sessions on one profile take each other's tabs in turn (owner report 2026-12-23). */
function reclaimable(r: Run, localOnly = false): Run | undefined {
  const busy = busyRuns()
  return [...runs.values()]
    .filter((x) => x !== r && x.windowId !== null && (!localOnly || isLocal(x)) && !x.personal && !busy.has(x.id) && !starting.has(x.id) && x.finished)
    .sort((a, b) => a.lastCall - b.lastCall)[0]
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
    // a call stopped while it waited is not the profile being busy (its run's other calls waiting for this window try
    // again themselves: createRunTab)
    if (signal?.aborted) throw new ToolError(WINDOW_WAIT_STOPPED)
    if (Date.now() >= until) throw new ToolError(localFull ? LOCAL_BUSY : PROFILE_BUSY)
    await new Promise((res) => setTimeout(res, SLOT_POLL_MS))
    if (!kept(r)) throw new ToolError(RUN_ENDED)
    for (const x of [...runs.values()]) if (x.windowId !== null) await windowAlive(x)
  }
}

/** runs whose window is being made now (createRunTab): their other calls wait for it */
const opening = new Map<string, Promise<Error | null>>()

/** A new tab for the run: in its window (a new background window for the run's first tab). A run that ended meanwhile
 * gets none: a call still going after Stop never opens a window of nobody's (released-app QA of 0.22.0). */
export async function createRunTab(r: Run, turnId: string, active: boolean, signal?: AbortSignal): Promise<number> {
  await load()
  // its window went to another run while this call was starting: the run is kept again, with a new window
  // (only that very run object: a run stopped or ended since is never brought back)
  if (!kept(r) && yielded.get(r.id) === r && !runs.has(r.id) && !signal?.aborted) { r.windowId = null; r.groupId = null; runs.set(r.id, r) }
  if (!kept(r)) throw new ToolError(RUN_ENDED)
  if (!(await windowAlive(r))) {
    // one window per run: a call that needs a tab while another call of the run makes its window waits for that window,
    // then opens its tab there (three calls at once made three windows, and the run kept only the last: the others'
    // tabs were nobody's). Checked and set with no wait between.
    // A window that could not be made because the profile stayed busy for RUN_SLOT.waitMs is the waiting calls' answer
    // too: they do not each wait again in turn. Any other failure (that call cancelled, Chrome failing) is that call's
    // own: a waiting call tries to open the window itself.
    const other = opening.get(r.id)
    if (other) {
      const failed = await other
      if (failed && (failed.message === PROFILE_BUSY || failed.message === LOCAL_BUSY)) throw failed
      return createRunTab(r, turnId, active, signal)
    }
    const made = openRunWindow(r, turnId, signal)
    const gate = made.then(() => null, (e: unknown) => (e instanceof Error ? e : new ToolError(String(e))))
    opening.set(r.id, gate)
    try { return await made } finally { if (opening.get(r.id) === gate) opening.delete(r.id) }
  }
  if ((await runTabs(r)).length >= MAX_TABS) throw new ToolError(`This task already has ${MAX_TABS} tabs open. Close some with tabs_close first.`)
  const t = await chrome.tabs.create({ windowId: r.windowId!, url: 'about:blank', active })
  await ensureGroup(r, t.id!)
  useTab(r, turnId, t.id!)
  await save()
  return t.id!
}

/** The run's background window (a slot first), with its first tab in the run's group. */
async function openRunWindow(r: Run, turnId: string, signal?: AbortSignal): Promise<number> {
  await slotFor(r, signal)
  let w: Awaited<ReturnType<typeof chrome.windows.create>>
  try { w = await chrome.windows.create({ focused: false, state: 'normal', url: 'about:blank' }) } finally { reserved--; if (isLocal(r)) reservedLocal-- }
  // never focused: should Chrome raise it anyway, the person's window gets the focus back (focus-guard.ts)
  aiOpened(w.id)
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
    if (!r.personal) { closingByUs.add(r.windowId); await chrome.windows.remove(r.windowId).catch(() => closingByUs.delete(old.windowId!)) }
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

/** A panel run's tabs get their real title back (title-mark.ts): those whose debugger is still on; the others' mark
 * ends by itself (PERSONAL_MARK_MS). A background run's window closes with its tabs: nothing to do. */
async function unmarkRun(r: Run, ids: number[]): Promise<void> {
  if (!r.personal) return
  await Promise.race([
    Promise.all([...new Set([...ids, ...(r.adopted ?? [])])].map((id) => { const st = tabState(id); return st ? markTab(st, null) : undefined })),
    new Promise((res) => setTimeout(res, LET_GO_MS)),
  ])
}

/** A panel run ends: its group goes (the tabs stay where they are, the person's own and the ones the AI opened). */
async function ungroupRun(r: Run): Promise<void> {
  if (r.groupId === null) return unmarkRun(r, [])
  const tabs = await chrome.tabs.query({ groupId: r.groupId }).catch(() => [] as chrome.tabs.Tab[])
  const ids = tabs.flatMap((t) => (t.id !== undefined ? [t.id] : []))
  await unmarkRun(r, ids)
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

/** Close a run's window (idle, or the run ended): the extension's own close, not the person's. */
export async function closeRun(r: Run): Promise<void> {
  const w = r.windowId
  runs.delete(r.id)
  await save()
  // a panel run is in the person's own window: only its group goes, never the window
  if (r.personal) { await ungroupRun(r); return }
  if (w !== null) {
    closingByUs.add(w)
    await chrome.windows.remove(w).catch(() => closingByUs.delete(w))
  }
}

/** A run the person stopped (or a link that ended): its tabs let go first (a scripted page goes to about:blank, the
 * debugger detaches, so Chrome's "debugging" bar goes once no other task holds a tab), then its window closes, and any
 * debugger no run holds is let go. Letting go waits a moment at most: the window closes even when Chrome hangs (a
 * system prompt), and closing it ends its pages and their debugger with them. */
export async function endRun(runId: string): Promise<void> {
  await load()
  yielded.delete(runId)
  const r = runs.get(runId)
  if (r) {
    const tabs = (await runTabs(r)).flatMap((t) => (t.id !== undefined ? [t.id] : []))
    // a panel run's tabs stay the person's: their real title back while the debugger is still on
    await unmarkRun(r, tabs)
    await Promise.race([Promise.all(tabs.map((id) => detach(id))), new Promise((res) => setTimeout(res, LET_GO_MS + 500))])
    await closeRun(r)
  }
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

/** The transport of these runs went away (the helper's native port closed, the team link dropped: the team server
 * restarts on every deploy): nobody can say they ended, so they count as finished, and a new run may take their windows
 * at once instead of waiting RUN_IDLE_MS. Their windows stay (a link back in a moment goes on in them); a run with a
 * call running is left as it is. */
export async function finishRunsOf(match: (runId: string) => boolean): Promise<void> {
  await load()
  const busy = busyRuns()
  let any = false
  for (const r of runs.values()) if (match(r.id) && !r.personal && !busy.has(r.id) && !starting.has(r.id) && !r.finished) { r.finished = true; any = true }
  if (any) await save()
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

/** A task may still be going on: a call runs now, or a run had a call within RUN_IDLE_MS (an AI task between two steps
 * runs no call, yet its window, tab group and the secret guard's state are still its own). The extension reloads for an
 * update only when this is false (worker.ts): a reload clears the session storage they live in. */
export async function tasksActive(busy: ReadonlySet<string>, now = Date.now()): Promise<boolean> {
  if (busy.size) return true
  await load()
  return [...runs.values()].some((r) => now - r.lastCall < RUN_IDLE_MS)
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
    // opened by a background run's tab while a call of the run works (the AI's click on a link to a new tab, window.open,
    // a popup): Chrome raised the window it opened in over the person's; the focus goes back (focus-guard.ts). Between
    // calls it is the person's own click there. A panel run works in the person's own window, where they are watching:
    // Chrome's way there.
    void (async () => {
      const r = await runOfTab(tab.openerTabId!)
      if (!r || r.personal || !busyRuns().has(r.id)) return
      const opener = await chrome.tabs.get(tab.openerTabId!).catch(() => null)
      const popup = !!opener && tab.windowId !== opener.windowId
      aiOpened(tab.windowId, { opener: opener?.windowId, popup })
      // the AI cannot use a popup window (it holds no tab group): the person finishes it (a sign-in), the AI tells them
      const st = tabState(tab.openerTabId!)
      if (popup && st && !st.scripted) addNotice(st, POPUP_LEFT)
    })().catch(() => {})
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
