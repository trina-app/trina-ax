// browser.call from the team server: ack at once, run once per callId (a replay after a reconnect gets the kept
// result), within the call's deadline (server clock), and answer browser.result in the shared contract's shape. Stop
// (the popup's Stop of one task, closing that task's window, or closing Chrome's debugging bar on one of its tabs) ends
// that run's calls and refuses its further calls for a while.
import { BrowserResult, type BrowserCall } from '../../shared/src/api/browser'
import type { ChromeClientFrame } from '../../shared/src/api/chrome'
import { parseBrowserToolInput } from '../../shared/src/browser-tools'
import { errorResult, resultBytes, toBrowserResult } from '../../desktop/src/common/browser-result'
import { ToolError } from '../../desktop/src/common/input'
import { live, refreshBadge } from './state'
import { allRuns, endRun, hereRun, runFor } from './runs'
import { panelTargetOf, panelTargetOfKey } from './panel-targets'
import { takeNotices } from './tabs'
import { stripMark } from './title-mark'
import { hardBlock, hostKey, office, sensitive, type SiteRules } from './sites'
import { runTool, type CallCtx, type ToolOut } from './tools'

export const STOPPED = 'The user stopped the AI in Chrome. Do not retry; ask the user what to do.'
export const WINDOW_CLOSED = "The user closed this task's window in Chrome, which stops the AI there. Do not retry; ask the user what to do."
/** a stopped run's calls are refused this long */
const STOP_HOLD_MS = 2 * 60_000
const KEEP_MS = 15 * 60_000
const KEEP_COUNT = 300
const KEEP_BYTES = 48 * 1024 * 1024
/** longest a call may run whatever deadline it carries */
const MAX_CALL_MS = 30 * 60_000

type Send = (f: ChromeClientFrame) => void

const running = new Map<string, CallCtx>()
const kept = new Map<string, { result: BrowserResult; at: number; bytes: number }>()
let keptBytes = 0
/** runs the person stopped: their calls are refused until `until`, with that sentence. `turns`: only the calls of the
 * answers that were running then (the person's next message in that chat works at once); null: the whole run (an MCP
 * app's, or a server that does not stop the chat's answer itself) */
const stoppedRuns = new Map<string, { until: number; why: string; turns: Set<string> | null }>()
/** calls the person stopped (not a deadline or the turn's own stop): their result says stopped, so an MCP app pauses */
const stoppedCalls = new Set<string>()
/** the answer each run's last call came from, and when: a Stop between two calls of an answer holds it too */
const lastTurn = new Map<string, { turnId: string; at: number }>()
const LAST_TURN_MS = 10 * 60_000

export function runningCalls(): CallCtx[] {
  return [...running.values()]
}

/** How a call came: `local`, the person's own AI app on this computer over the native port (local.ts); its `rules` are
 * this profile's own standalone settings, never the call's `sites`/`office`/`anySite` (chosen by the transport) */
export interface CallSource { local: true; rules: SiteRules }

export function handleCall(call: BrowserCall, send: Send, source?: CallSource): void {
  send({ type: 'browser.ack', callId: call.callId })
  const prev = kept.get(call.callId)
  if (prev) return send({ type: 'browser.result', result: prev.result })
  if (running.has(call.callId)) return
  void runOnce(call, source).then((result) => {
    // a needSite answer is not kept: the server sends the same call again once the person allowed the site
    if (!result.needSite) keep(call.callId, result)
    send({ type: 'browser.result', result })
  })
}

export function cancelCall(callId: string): void {
  const c = running.get(callId)
  if (c) cancel(c, 'The turn was stopped.')
}

/** Stop one run: its running calls end, and its calls for the next two minutes are refused with `why`. */
/** told when the person stops a run (link.ts tells the server about an MCP app's run) */
const onStopped: ((runId: string, closed: boolean) => void)[] = []
/** each transport hears its own runs' stops (link.ts the team's, local.ts the standalone ones) */
export function setRunStoppedHandler(f: (runId: string, closed: boolean) => void) { onStopped.push(f) }

/** `closed`: the run's window closed (the person closed it, or quit the browser), not a Stop they pressed: an MCP app's
 * run is not held and its connection does not pause (its next call opens a new window, or hears the profile is closed) */
export function stopRun(runId: string, why = STOPPED, closed = false): void {
  live.stoppedAt = Date.now()
  for (const f of onStopped) try { f(runId, closed) } catch { /* the server learns it from the next result */ }
  const mcp = runId.startsWith('mcp:')
  const turns = new Set([...running.values()].filter((c) => c.run.id === runId).map((c) => c.turnId))
  const last = lastTurn.get(runId)
  if (last && Date.now() - last.at < LAST_TURN_MS) turns.add(last.turnId)
  // an MCP app's run, or a server that does not stop the chat's answer itself: the whole run waits; else the answers
  // that were running or made the run's last call (the server also stops that answer on run.stopped; the next message
  // is a new answer and works at once)
  if (!(closed && mcp)) stoppedRuns.set(runId, { until: Date.now() + STOP_HOLD_MS, why, turns: mcp || !live.link?.runStops ? null : turns })
  while (stoppedRuns.size > 200) stoppedRuns.delete(stoppedRuns.keys().next().value!)
  for (const c of running.values()) if (c.run.id === runId) { if (!(closed && mcp)) stoppedCalls.add(c.callId); cancel(c, why) }
  // its window and tabs go, and with them Chrome's "debugging" bar (unless another task still holds a tab)
  void endRun(runId).catch(() => {})
}

/** Chrome's debugging bar was closed: every run of this profile stops (the bar is the browser's, not one task's), the
 * ones between calls too. */
export function stopAllRuns(): void {
  const ids = new Set([...running.values()].map((c) => c.run.id))
  for (const id of ids) stopRun(id)
  void allRuns().then((rs) => { for (const r of rs) if (!ids.has(r.id)) stopRun(r.id) }, () => {})
}

/** The runs working now, for the popup: title and how many tabs their calls use. */
export function workingRuns(): { id: string; title: string; tabs: number }[] {
  const by = new Map<string, { id: string; title: string; tabs: Set<number> }>()
  for (const c of running.values()) {
    const e = by.get(c.run.id) ?? { id: c.run.id, title: c.run.title, tabs: new Set<number>() }
    for (const t of c.tabs) e.tabs.add(t)
    by.set(c.run.id, e)
  }
  return [...by.values()].map((e) => ({ id: e.id, title: e.title, tabs: e.tabs.size }))
}

function cancel(c: CallCtx, reason: string) {
  if (c.cancelled) return
  c.cancelled = true
  c.abort.abort(new ToolError(reason))
}

function keep(callId: string, result: BrowserResult) {
  const bytes = resultBytes(result)
  kept.set(callId, { result, at: Date.now(), bytes })
  keptBytes += bytes
  const now = Date.now()
  for (const [id, e] of kept) {
    if (kept.size <= KEEP_COUNT && keptBytes <= KEEP_BYTES && now - e.at < KEEP_MS) break
    kept.delete(id)
    keptBytes -= e.bytes
  }
}

function changed() {
  live.running = running.size
  refreshBadge()
}

async function runOnce(call: BrowserCall, source?: CallSource): Promise<BrowserResult> {
  // every call names its run (a chat, or a scheduled task's run): its own window and tabs
  if (!call.run) return errorResult(call.callId, 'This browser call names no run (no run); nothing was done. The team server is older than this extension.')
  const runId = call.run.id
  const stopped = stoppedRuns.get(runId)
  if (stopped && stopped.until > Date.now() && (stopped.turns === null || stopped.turns.has(call.turnId))) return { ...errorResult(call.callId, stopped.why), stopped: true }
  if (stopped && stopped.until <= Date.now()) stoppedRuns.delete(runId)
  lastTurn.set(runId, { turnId: call.turnId, at: Date.now() })
  while (lastTurn.size > 200) lastTurn.delete(lastTurn.keys().next().value!)
  const remaining = call.deadline - (Date.now() + live.clockOffset)
  if (remaining <= 0) return errorResult(call.callId, 'The browser call arrived after its deadline; nothing was done.')
  const parsed = parseBrowserToolInput(call.tool, call.args)
  if (!parsed.ok) return errorResult(call.callId, parsed.error)
  const run = await runFor(runId, call.run.title)
  const { here, exact } = callHere(call.run)
  if (here) await hereRun(run, here, call.turnId)
  const ctx: CallCtx = {
    callId: call.callId, turnId: call.turnId, run, abort: new AbortController(), cancelled: false, notes: [], tabs: new Set(),
    // the sites this profile may use (the server's list), and every public site when the person chose "Allow all sites
    // in this profile" (anySite: banking, payment and crypto still need their own Allow; hard blocks always apply)
    rules: source ? source.rules : { sites: call.sites ?? [], office: call.office ?? [], ...(call.anySite ? { anySite: true } : {}), ...(exact ? { exact } : {}) },
    ...(source ? { local: true } : {}),
  }
  running.set(call.callId, ctx)
  live.stoppedAt = 0
  changed()
  const deadline = setTimeout(() => cancel(ctx, 'The browser call took too long and was stopped.'), Math.min(remaining, MAX_CALL_MS))
  try {
    const aborted = new Promise<ToolOut>((resolve) =>
      ctx.abort.signal.addEventListener('abort', () => resolve({ content: [{ type: 'text', text: String((ctx.abort.signal.reason as Error)?.message ?? 'Stopped.') }], isError: true }), { once: true }),
    )
    const out = await Promise.race([runTool(ctx, parsed.call), aborted])
    // what happened between calls (a page the guard stopped, a file picker it closed) goes to the AI now
    const said = [...ctx.notes, ...takeNotices(ctx.tabs)]
    const r = toResult(call.callId, said.length ? { ...out, content: [{ type: 'text', text: said.join('\n') }, ...out.content] } : out)
    return stoppedCalls.has(call.callId) ? { ...r, ok: false, stopped: true } : r
  } catch (e) {
    return errorResult(call.callId, `Error: ${String((e as Error)?.message ?? e).split('\n')[0]}`)
  } finally {
    clearTimeout(deadline)
    running.delete(call.callId)
    stoppedCalls.delete(call.callId)
    changed()
  }
}

/** Where a call works and which page site it may use without a card: sent from this profile's side panel, the run works
 * on the person's own tab there while that panel is open (a local engine's call: by its send's key, bound to the first
 * run that used it; docs/decisions/20261218-panel-local-tab.md), and `pageSite` is that tab's exact host. Neither when
 * the panel's tab does not resolve (an unknown, ended or expired key, another run's key, the panel closed). */
export function callHere(run: NonNullable<BrowserCall['run']>): { here: { windowId: number; tabId: number; url?: string } | null; exact: string[] | null } {
  const here = run.here ? panelTargetOf(run.id) : run.panelKey ? panelTargetOfKey(run.panelKey, run.id) : null
  return { here, exact: here && run.pageSite ? panelPageSite(here.url) : null }
}

/** The page the person asked about from this profile's side panel (its address when they sent): that host exactly
 * needs no site card (they opened it and asked about it; the panel already sent the page with the question). Never an
 * office address, a banking or payment site (those always ask), a team or hard-blocked page, or another subdomain. */
export function panelPageSite(url: string | undefined): string[] {
  if (!url || !/^https?:/i.test(url)) return []
  let u: URL
  try { u = new URL(url) } catch { return [] }
  const host = hostKey(u)
  return host && !office(host) && !sensitive(host) && !hardBlock(u, live.link?.teamHosts ?? []) ? [host] : []
}

/** The wire shape, checked against the contract before it goes out. */
export function toResult(callId: string, out: ToolOut): BrowserResult {
  // the AI never reads its title mark (title-mark.ts): a script's document.title, a page's own text
  out = { ...out, content: out.content.map((c) => (c.type === 'text' ? { ...c, text: stripMark(c.text) } : c)) }
  let r = toBrowserResult(callId, out)
  if (out.needSite) r = { ...r, ok: false, error: `site_needed: ${out.needSite.host}`, needSite: out.needSite }
  const checked = BrowserResult.safeParse(r)
  return checked.success ? checked.data : errorResult(callId, 'The browser result did not fit the answer format; nothing more could be sent.')
}
