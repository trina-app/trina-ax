// Browser relay (tab 4 "브라우저 중계를 WebSocket으로"): the engine calls a browser tool -> browser.call goes to the
// one window that sent the turn (WebSocket, or the long-poll fallback) -> the desktop app runs it on its Browser
// pane -> browser.result comes back (WebSocket frame or POST). Calls are deduplicated by callId on both sides;
// calls still open when a window reconnects are sent again; a window that stays away 60 s fails the call.
// Ported from Saram server/src/browser.ts (long-poll only there). The common part is call-relay.ts (shared with the
// apps on the person's computer, local-relay.ts).
import { APP_ONLY_CALLS, AppBrowserResult as BrowserResult, BROWSER_CALL_SITES_MAX, BrowserSiteKey, TerminalToolName, type AppBrowserCall as BrowserCall, type AppCallTool as BrowserCallTool, type TerminalAutoVerdict } from '@mycel/shared/api'
import { uuidv7 } from '@mycel/shared'
import type { Hub } from './hub'
import type { Logger } from '../log'
import { CallRelay, CHROME_WINDOW_PREFIX, isChromeWindow, type CallRelayOptions, type WindowTransport } from './call-relay'
import { BrowserUploads } from './browser-uploads'
import { TerminalOutTickets } from './terminal-out'
import { TerminalVerdicts } from './terminal-verdicts'
import { createHash } from 'node:crypto'
import { RECONNECT, type ChromeLinks } from '../chrome/links'

/** The relay's windows: the hub's desktop windows, and the person's linked Chrome (`chrome:<linkId>`, chrome/links.ts) */
class BrowserWindows implements WindowTransport {
  constructor(private hub: Hub, private chrome: ChromeLinks | null) {}
  onWindow(l: (userId: string, windowId: string, state: 'open' | 'closed') => void) { this.hub.onWindow(l); this.chrome?.onWindow(l) }
  isWindowOpen(userId: string, windowId: string) { return isChromeWindow(windowId) ? !!this.chrome?.isWindowOpen(userId, windowId) : this.hub.isWindowOpen(userId, windowId) }
  paneOfWindow(userId: string, windowId: string) { return isChromeWindow(windowId) ? this.chrome?.paneOfWindow(userId, windowId) : this.hub.paneOfWindow(userId, windowId) }
  publishTo(userId: string, windowId: string, ev: Parameters<Hub['publishTo']>[2]) { return isChromeWindow(windowId) ? (this.chrome?.publishTo(userId, windowId, ev) ?? 0) : this.hub.publishTo(userId, windowId, ev) }
}

export { MAX_POLLERS_PER_USER } from './call-relay'
/** a call waits at most this long for its result (site prompts on the desktop wait up to 3 min) */
/** `chromeSlowMs` / `chromePickUpMs`: a linked Chrome that has not picked up a call (its ack) this long after it went out:
 * the step says the AI is waking that Chrome up, then the call fails with CHROME_NOT_PICKED_UP (QA TC-9609: a profile
 * that had just woken up spun "Open page" for 2 min 40 s) */
export type BrowserRelayOptions = CallRelayOptions & { chromeSlowMs?: number; chromePickUpMs?: number }

/** What the AI is told when the person's Chrome did not pick up a call in time: nothing ran, and what the person does. */
export const CHROME_NOT_PICKED_UP = (seconds: number) => `browser_unavailable: the user's browser profile did not pick up this step within ${seconds} seconds (its Chrome may be asleep, minimised for a long time, or busy), so nothing was done there. Tell the user to click that Chrome window (or the extension's icon in it) so it wakes up, then try the step once more; do not switch to another profile on your own.`

const fail = (callId: string, error: string): BrowserResult => ({ callId, ok: false, content: [], error })

/** The error of a call whose wait on the server ran out (CallRelay's timeout): the terminal step tells it apart from an
 * app that went away (chat/terminal-tools.ts). */
export const relayTimeoutError = (tool: string) => `browser tool ${tool} timed out`

export class BrowserRelay extends CallRelay<BrowserCall, BrowserResult> {
  /** file_upload's single-use tickets (browser-uploads.ts) */
  readonly uploads = new BrowserUploads()
  /** terminal_files out's single-use upload tickets (terminal-out.ts) */
  readonly terminalOut = new TerminalOutTickets()
  /** Auto mode's verdicts as the server gave them, for the desktop app's own check (terminal-verdicts.ts) */
  readonly verdicts = new TerminalVerdicts()

  private chromeSlowMs: number
  private chromePickUpMs: number

  constructor(hub: Hub, log: Logger, o: BrowserRelayOptions = {}, private chrome: ChromeLinks | null = null) {
    super(new BrowserWindows(hub, chrome), log, {
      callFrame: (windowId, call) => ({ type: 'browser.call', data: { windowId, call } }),
      cancelFrame: (windowId, callId) => ({ type: 'browser.cancel', data: { windowId, callId } }),
      failure: fail,
      parse: (raw) => { const r = BrowserResult.safeParse(raw); return r.success ? r.data : null },
      noWindow: 'browser_unavailable: the browser this answer uses is not connected (the desktop app window, or the user\'s Chrome)',
      windowGone: 'browser_unavailable: the browser this answer uses did not come back (the desktop app window, or the user\'s Chrome)',
      name: (call) => `browser ${call.tool}`,
    }, o)
    this.chromeSlowMs = o.chromeSlowMs ?? 10_000
    this.chromePickUpMs = o.chromePickUpMs ?? 60_000
    hub.onClientFrame((s, f) => {
      if (f.type === 'browser.ack') this.ack(s.userId, f.callId, s.windowId)
      else if (f.type === 'browser.result') this.result(s.userId, f.result, s.windowId)
    })
    chrome?.onFrame((userId, windowId, f) => {
      if (f.type === 'browser.ack') this.ack(userId, f.callId, windowId)
      else this.result(userId, f.result, windowId)
    })
  }

  /** Run one browser tool on the window's pane. Never throws: failures come back as ok:false results. `prepare`: the
   * call's arguments made with its callId and deadline (file_upload's tickets), or a refusal (nothing is sent). */
  async call(o: { userId: string; windowId: string; turnId: string; chatId: string; tool: BrowserCallTool; args: Record<string, unknown>; signal?: AbortSignal; sites?: string[]; office?: string[]; anySite?: true; terminal?: { user: string; alwaysOff?: true; auto?: TerminalAutoVerdict }; run?: { id: string; title: string; here?: true; pageSite?: true; panelKey?: string }; prepare?: (callId: string, deadline: number) => Record<string, unknown> | string; /** a linked Chrome has not picked the call up after a while (the step says it is waking up) */ onSlow?: () => void; /** at most this long waiting for a linked Chrome that is reconnecting (default RECONNECT.waitMs; an MCP call's what is left of its budget) */ reconnectMs?: number; /** a terminal tool's call in a shared chat: its title for the desktop's bar, and whether it is solo (BrowserCall.shared) */ shared?: { chat: string; solo?: true } }): Promise<BrowserResult> {
    const callId = uuidv7()
    // a call to a linked Chrome always names its run: the extension keeps each run's tabs apart by it
    if (isChromeWindow(o.windowId) && !o.run) return { callId, ok: false, content: [], error: 'browser_unavailable: no run for this call' }
    // the desktop terminal's tools go to the desktop app's own window only, never to a linked Chrome
    if (isChromeWindow(o.windowId) && TerminalToolName.safeParse(o.tool).success) return { callId, ok: false, content: [], error: 'terminal tools run only in the desktop app' }
    // the turn's folder sync (docs/decisions/20261202-folder-sync.md): the desktop app's own window only, too
    // (and Auto mode's turn-start report and rule check, docs/decisions/20261206-terminal-auto-mode.md)
    if (isChromeWindow(o.windowId) && APP_ONLY_CALLS.includes(o.tool)) return { callId, ok: false, content: [], error: 'the folder sync runs only in the desktop app' }
    // a linked Chrome whose connection dropped a moment ago comes back by itself: the call waits for it instead of
    // failing with "not connected" (chrome/links.ts reconnecting); nothing was sent yet, so nothing runs twice
    if (isChromeWindow(o.windowId) && this.chrome && !this.windowAlive(o.userId, o.windowId)) {
      const linkId = o.windowId.slice(CHROME_WINDOW_PREFIX.length)
      const ms = Math.min(RECONNECT.waitMs, o.reconnectMs ?? RECONNECT.waitMs)
      if (ms > 0 && this.chrome.reconnecting(linkId)) await this.chrome.waitOnline(linkId, ms, o.signal)
    }
    const deadline = Date.now() + this.o.callTimeoutMs
    let args = o.args
    if (o.prepare) {
      const made = o.prepare(callId, deadline)
      if (typeof made === 'string') return { callId, ok: false, content: [], error: made }
      args = made
    }
    try { return await this.send(o, callId, deadline, args) } finally { this.uploads.revokeCall(callId); this.terminalOut.revokeCall(callId); this.verdicts.revokeCall(callId) }
  }

  private async send(o: Parameters<BrowserRelay['call']>[0], callId: string, deadline: number, args: Record<string, unknown>): Promise<BrowserResult> {
    // only keys the desktop app reads (a call it cannot parse would fail as a whole)
    const keys = (l?: string[]) => [...new Set(l ?? [])].filter((k) => BrowserSiteKey.safeParse(k).success).slice(0, BROWSER_CALL_SITES_MAX)
    const sites = keys(o.sites), office = keys(o.office)
    const call: BrowserCall = {
      callId, turnId: o.turnId, chatId: o.chatId, tool: o.tool, args, deadline,
      // what the person already allowed (chat/tools.ts browserTool): sent only when there is something to say
      ...(sites.length ? { sites } : {}), ...(office.length ? { office } : {}),
      // "Allow all sites in this profile" (chrome/all-sites.ts): only ever to a linked Chrome (the desktop app's own
      // browser keeps its own "Allow all websites")
      ...(o.anySite && isChromeWindow(o.windowId) ? { anySite: true as const } : {}),
      // a terminal tool: the person it is for (the desktop app refuses it when another person is signed in there) and
      // whether no Always holds (docs/decisions/20261201-terminal-always-allow.md)
      ...(o.terminal && !isChromeWindow(o.windowId) ? { user: o.terminal.user, ...(o.terminal.alwaysOff ? { alwaysOff: true as const } : {}) } : {}),
      // Auto mode's verdict on a terminal_run (docs/decisions/20261206-terminal-auto-mode.md): the app honours it only in
      // its own Auto mode and below its floors
      ...(o.terminal?.auto && (o.tool === 'terminal_run' || o.tool === 'terminal_write') && !isChromeWindow(o.windowId) ? { auto: { verdict: 'allowed' as const, by: o.terminal.auto.by } } : {}),
      ...(o.shared && TerminalToolName.safeParse(o.tool).success ? { shared: { chat: o.shared.chat.slice(0, 120), ...(o.shared.solo ? { solo: true as const } : {}) } } : {}),
      ...(o.run ? { run: { id: o.run.id.slice(0, 100), title: o.run.title.slice(0, 80), ...(o.run.here ? { here: true as const, ...(o.run.pageSite ? { pageSite: true as const } : {}) } : {}),
        // a side panel's local engine (docs/decisions/20261218-panel-local-tab.md): its key, never together with `here`
        ...(!o.run.here && o.run.panelKey && /^[0-9a-f]{32}$/.test(o.run.panelKey) ? { panelKey: o.run.panelKey, ...(o.run.pageSite ? { pageSite: true as const } : {}) } : {}) } } : {}),
    }
    // Auto mode: the verdict this call carries, kept for the app's own check (GET /api/terminal/verdicts/:callId)
    if (call.auto && call.auto.by === 'classifier' && (o.tool === 'terminal_run' || o.tool === 'terminal_write')) {
      const line = o.tool === 'terminal_run' ? (typeof args.command === 'string' ? args.command : '') : (typeof args.path === 'string' ? args.path : '')
      const sha256 = o.tool === 'terminal_write' ? createHash('sha256').update(typeof args.content === 'string' ? args.content : '', 'utf8').digest('hex') : undefined
      this.verdicts.issue(callId, { userId: o.userId, tool: o.tool, line, chatId: o.chatId, turnId: o.turnId, ...(sha256 ? { sha256 } : {}), expiresAt: deadline })
    }
    // a linked Chrome acks a call the moment it gets it: one that has not after a while is asleep or gone quiet
    const pickUp = isChromeWindow(o.windowId) ? { slowMs: this.chromeSlowMs, ...(o.onSlow ? { onSlow: o.onSlow } : {}), failMs: this.chromePickUpMs, error: CHROME_NOT_PICKED_UP(Math.round(this.chromePickUpMs / 1000)) } : undefined
    const r = await this.open({ userId: o.userId, windowId: o.windowId, call, timeoutError: relayTimeoutError(o.tool), signal: o.signal, ...(pickUp ? { pickUp } : {}) })
    return { ...r, callId }
  }
}
