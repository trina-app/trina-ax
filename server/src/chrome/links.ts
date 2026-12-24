// The live connections of the Chromes people linked (docs/decisions/20261128-trina-in-chrome.md). Each extension holds
// one WebSocket (routes/chrome.ts) that authenticates with its link token in the first frame and then carries only
// browser calls to it and acks and results back. It is not a window of the realtime hub: it gets no chat, file or
// presence event, the person does not look online for it, and it does not count as an open window for notifications.
// To the browser relay (realtime/browser-relay.ts) a linked Chrome is one more window, `chrome:<linkId>`, of its person.
import {
  BrowserResult, CHROME_AUTH_WAIT_MS, ChromeClientFrame, ChromeWsClose, Locale, type ChromeHistoryResult, type ChromeHistorySearch, type ChromeServerFrame, type ServerEventInput,
} from '@mycel/shared/api'
import { BROWSER_BRIDGE_VERSION } from '@mycel/shared'
import type { RealtimeConn } from '../services'
import type { AppContext } from '../context'
import { getTeamSettings } from '../admin/settings'
import { CHROME_WINDOW_PREFIX, isChromeWindow, type WindowTransport } from '../realtime/call-relay'
import { linkByToken, linkOf, touchLink, updateLink } from './store'
import { audit } from '../admin/audit'
import { teamHosts } from './team-hosts'
import { endPanelSessions } from './panel'
import { linkAllowsAll } from './all-sites'
import { everythingOn } from './history-yes'

export const PING_INTERVAL_MS = 20_000
/** last_seen_at is written at most this often per link */
const TOUCH_EVERY_MS = 5 * 60_000
/** A link whose socket closed `recentMs` ago or less (not by Disconnect or a revoke) is reconnecting: the extension comes
 * back on its own (chrome-extension/src/link.ts: backoff up to 30 s, an alarm within a minute after Chrome put its worker
 * to sleep), so it still counts as connected and a call waits for it up to `waitMs` (under Codex's 60 s tool timeout)
 * instead of failing at once (the 2026-12-18 report: "the browser is disconnected again" mid-task). */
export const RECONNECT = { recentMs: 2 * 60_000, waitMs: 30_000, listMs: 15_000 }

export const chromeWindowOf = (linkId: string) => `${CHROME_WINDOW_PREFIX}${linkId}`

/** `features`: what the extension said it can do beyond the browser tools (its auth frame) */
/** `locale`: the language this socket was last told (hello, then a `locale` frame when users.locale changes) */
interface LinkSocket { conn: RealtimeConn; userId: string; linkId: string; windowId: string; openedAt: number; touchedAt: number; closed: boolean; features: Set<string>; locale?: string; everything?: boolean; revoked?: boolean }

/** a history search waiting for its answer: only from the socket it went to */
interface PendingHistory { socket: LinkSocket; resolve(r: ChromeHistoryResult | null): void; asking?: () => void }
/** history searches one profile may have waiting at once */
const HISTORY_PENDING_PER_LINK = 4

type FrameListener = (userId: string, windowId: string, f: { type: 'browser.ack'; callId: string } | { type: 'browser.result'; result: BrowserResult }) => void

/** the first frame at most this long; sockets waiting for it per address at most */
const PREAUTH_MAX_CHARS = 2048
const PREAUTH_PER_IP = 20

export class ChromeLinks implements WindowTransport {
  private byLink = new Map<string, LinkSocket>()
  private waiting = new Map<string, number>()
  private history = new Map<string, PendingHistory>()

  /** May another socket from this address wait for its first frame? */
  mayOpen(ip: string): boolean { return (this.waiting.get(ip) ?? 0) < PREAUTH_PER_IP }
  private windowListeners: ((userId: string, windowId: string, state: 'open' | 'closed') => void)[] = []
  private frameListeners: FrameListener[] = []
  private stopListeners: ((userId: string, runId: string, closed: boolean) => void)[] = []

  /** the person stopped a run in their browser: an MCP app's (remote-mcp/browser.ts) or a chat's (chat/runtime.ts) */
  onRunStopped(l: (userId: string, runId: string, closed: boolean) => void) { this.stopListeners.push(l) }

  /** link id -> when its socket went away (not revoked): it is reconnecting for RECONNECT.recentMs */
  private droppedAt = new Map<string, { at: number; userId: string }>()
  /** links that did not come back within a wait: not reconnecting any more until they connect again */
  private gaveUp = new Set<string>()

  constructor(private ctx: AppContext, private unlinkHook: (userId: string, linkId: string) => void = () => {}, private clock: () => number = Date.now) {}

  // ---------------- the relay's side (WindowTransport) ----------------
  onWindow(l: (userId: string, windowId: string, state: 'open' | 'closed') => void) { this.windowListeners.push(l) }
  onFrame(l: FrameListener) { this.frameListeners.push(l) }

  isWindowOpen(userId: string, windowId: string): boolean {
    const s = this.byLink.get(windowId.slice(CHROME_WINDOW_PREFIX.length))
    return !!s && !s.closed && s.userId === userId && isChromeWindow(windowId)
  }

  /** a linked Chrome runs every tool of the current contract, file_upload too */
  paneOfWindow(userId: string, windowId: string): number | undefined {
    return this.isWindowOpen(userId, windowId) ? BROWSER_BRIDGE_VERSION : undefined
  }

  /** browser.call and browser.cancel as the relay frames them, in the extension's own frames; anything else is dropped */
  publishTo(userId: string, windowId: string, ev: ServerEventInput): number {
    const s = this.byLink.get(windowId.slice(CHROME_WINDOW_PREFIX.length))
    if (!s || s.closed || s.userId !== userId) return 0
    const d = ev.data as { call?: unknown; callId?: unknown }
    let f: ChromeServerFrame | null = null
    if (ev.type === 'browser.call' && d?.call) f = { type: 'browser.call', call: d.call as Extract<ChromeServerFrame, { type: 'browser.call' }>['call'] }
    else if (ev.type === 'browser.cancel' && typeof d?.callId === 'string') f = { type: 'browser.cancel', callId: d.callId }
    if (!f) return 0
    this.send(s, f)
    return 1
  }

  /** This person's browser profiles that are connected now and still linked (link id and window id), oldest first. */
  onlineLinks(userId: string): { linkId: string; windowId: string }[] {
    const out: { linkId: string; windowId: string; at: number }[] = []
    for (const s of [...this.byLink.values()]) {
      if (s.closed || s.userId !== userId) continue
      if (this.stillLinked(s)) out.push({ linkId: s.linkId, windowId: s.windowId, at: s.openedAt })
    }
    return out.sort((a, b) => a.at - b.at).map(({ linkId, windowId }) => ({ linkId, windowId }))
  }

  /** the link row is still there (ended by Disconnect, a new link or the person's sessions ending: the socket closes) */
  private stillLinked(s: LinkSocket): boolean {
    let ok = false
    try { ok = !!this.ctx.db.query('SELECT 1 FROM chrome_links WHERE id = ? AND user_id = ?').get(s.linkId, s.userId) } catch { ok = false }
    if (!ok) { this.close(s, ChromeWsClose.revoked, 'link ended'); endPanelSessions(this.ctx, s.linkId) }
    return ok
  }

  online(linkId: string): boolean {
    const s = this.byLink.get(linkId)
    return !!s && !s.closed
  }

  /** Not online now, but its connection went away a moment ago and the extension
   * is coming back by itself: connected for the AI and the person (docs/decisions/20261207-browser-two-states.md). A
   * link that was disconnected or revoked, or that did not come back within a wait, is not. */
  reconnecting(linkId: string): boolean {
    if (this.online(linkId) || this.gaveUp.has(linkId)) return false
    const t = this.clock()
    const at = this.droppedAt.get(linkId)?.at
    if (at === undefined) return false
    if (t - at <= RECONNECT.recentMs) return true
    this.droppedAt.delete(linkId)
    return false
  }

  /** Open the ask page for `askId` as a tab in this profile (an MCP app's site ask, the owner 2026-12-18). false: not
   * sent (the profile is not online, or its extension cannot: the AI's text keeps the link). */
  openAsk(userId: string, linkId: string, askId: string): boolean {
    const s = this.byLink.get(linkId)
    if (!s || s.closed || s.userId !== userId || !s.features.has('ask-tab') || !/^[0-9a-f]{32}$/.test(askId)) return false
    this.send(s, { type: 'ask.open', id: askId })
    return !s.closed
  }

  /** Reconnecting, and dropped no longer than `ms` ago (the profile list says "connected" only then, unless its desktop
   * app opens it: a profile the person closed reads as connected for a few seconds at most) */
  droppedWithin(linkId: string, ms: number): boolean {
    const at = this.droppedAt.get(linkId)?.at
    return at !== undefined && this.reconnecting(linkId) && this.clock() - at <= ms
  }

  /** Not reconnecting any more (it did not come back, or its desktop app could not open it) until it connects again */
  giveUp(linkId: string) {
    if (!this.droppedAt.has(linkId)) return
    this.droppedAt.delete(linkId)
    if (this.gaveUp.size >= 4096) this.gaveUp.delete(this.gaveUp.values().next().value!)
    this.gaveUp.add(linkId)
  }

  /** a link that ended (Disconnect, unlink, the person's sessions): never reconnecting, with or without a socket */
  private forget(linkId: string) { this.droppedAt.delete(linkId); this.gaveUp.delete(linkId) }

  /** Wait until the link is online, at most `ms` (or until `signal`). true: online. A link that did not come back is no
   * longer reconnecting (the next call hears "not connected" at once, or its desktop app opens it). */
  async waitOnline(linkId: string, ms: number, signal?: AbortSignal): Promise<boolean> {
    const end = this.clock() + ms
    while (!this.online(linkId)) {
      if (signal?.aborted) return false
      if (this.clock() >= end) { this.giveUp(linkId); return false }
      await Bun.sleep(100)
    }
    return true
  }

  /** Close a link's connection now (Disconnect, a new link, the person's sessions ended): the extension forgets its token.
   * `renewed`: the same link got a new token (a relink of that profile): closed as replaced, so the extension keeps the
   * new token its pair page is saving instead of forgetting the link (2026-12-07). */
  drop(linkId: string, renewed = false) {
    const s = this.byLink.get(linkId)
    if (s) this.close(s, renewed ? ChromeWsClose.replaced : ChromeWsClose.revoked, renewed ? 'link renewed' : 'link ended')
    // ended while its socket was down: not reconnecting either (a renewed one is: its extension comes back)
    if (!renewed) this.forget(linkId)
    // its side panel's sessions and their sockets too (chrome/panel.ts)
    endPanelSessions(this.ctx, linkId)
  }

  /** A run's work ended (frame run.end): `close` an MCP session ended, so the extension closes its window; else a chat
   * answer finished, so the run frees its slot. To `linkIds` (the profiles the run used), else to every profile of the
   * person (an extension that does not know the run ignores it). */
  endRun(userId: string, runId: string, close: boolean, linkIds?: Iterable<string>) {
    const only = linkIds ? new Set(linkIds) : null
    for (const s of [...this.byLink.values()]) if (!s.closed && s.userId === userId && (!only || only.has(s.linkId))) this.send(s, { type: 'run.end', runId: runId.slice(0, 100), close })
  }

  /** The person's language changed since this socket was told it (their own choice in Settings, or the team default
   * they follow): one `locale` frame, so the popup and the side panel follow the account like the web app (QA TC-9608).
   * Checked on each ping (every 20 s): one indexed read, no hook in every place that changes users.locale. */
  private tellLocale(s: LinkSocket) {
    let now: string | null = null
    try { now = (this.ctx.db.query('SELECT locale FROM users WHERE id = ?').get(s.userId) as { locale: string | null } | null)?.locale ?? null } catch { return }
    const l = Locale.safeParse(now)
    if (!l.success || l.data === s.locale) return
    s.locale = l.data
    this.send(s, { type: 'locale', locale: l.data })
  }

  /** The person's one Always allow holds for this profile (every site here as Trina's AI has it, and the history yes):
   * the helper program's AI apps on this computer use it too (docs/decisions/20261217-chrome-ext-one-prompt.md). Per
   * link, never wider than the profile's own choice: a profile limited to its list (only_listed) is never "every site"
   * (linkAllowsAll: also the team's switches and the profile's or the person's all-sites row) (review of #1530) */
  private everythingOf(userId: string, linkId: string): boolean {
    try {
      const l = linkOf(this.ctx.db, userId, linkId)
      // the one question's own record only (user_chrome_everything): the older answers named Trina's AI alone
      return !!l && linkAllowsAll(this.ctx.db, l) && everythingOn(this.ctx.db, userId)
    } catch { return false }
  }

  /** Sent when it changed (checked at every ping: a turn-off in Settings reaches the profile within a ping) */
  private tellConsent(s: LinkSocket) {
    if (!s.features.has('consent')) return
    const now = this.everythingOf(s.userId, s.linkId)
    if (now === s.everything) return
    s.everything = now
    this.send(s, { type: 'consent', everything: now })
  }

  /** The person's one Always allow changed (Settings › AI browser): their open profiles hear it now, not at the next ping. */
  consentChanged(userId: string) {
    for (const s of [...this.byLink.values()]) if (!s.closed && s.userId === userId) this.tellConsent(s)
  }

  /** The person renamed this profile in Settings: its popup shows the new name. */
  tellLabel(linkId: string, label: string) {
    const s = this.byLink.get(linkId)
    if (s) this.send(s, { type: 'label', label })
  }

  /** The person turned history search on or off for this profile (Settings › AI browser). */
  tellHistory(linkId: string, on: boolean) {
    const s = this.byLink.get(linkId)
    if (s && s.features.has('history')) this.send(s, { type: 'history.access', on })
  }

  /** This profile's extension can search its history (it said so when it connected). */
  historyReady(linkId: string): boolean {
    const s = this.byLink.get(linkId)
    return !!s && !s.closed && s.features.has('history')
  }

  /** This profile's extension takes a side panel's key with an outside AI app's call (`run.panelKey`, extension 0.19.0;
   * docs/decisions/20261218-panel-local-tab.md) */
  panelKeys(linkId: string): boolean {
    const s = this.byLink.get(linkId)
    return !!s && !s.closed && s.features.has('panel-key')
  }

  /** This profile's window that asks can also ask for every site in all profiles (`sites` on a search; extension 0.18.0) */
  historySites(linkId: string): boolean {
    const s = this.byLink.get(linkId)
    return !!s && !s.closed && s.features.has('history-sites')
  }

  /**
   * Search one profile's browsing history (docs/decisions/20261129-browser-history-search.md). Only the person's own
   * link, only an extension that said it can. null: offline, an older extension, no answer in time, cancelled or too
   * many waiting. `asking`: the extension opened its window that asks Chrome's permission.
   */
  searchHistory(userId: string, linkId: string, q: Omit<ChromeHistorySearch, 'type' | 'id' | 'deadline'>, o: { timeoutMs: number; signal?: AbortSignal; asking?: () => void; now?: () => number }): Promise<ChromeHistoryResult | null> {
    const s = this.byLink.get(linkId)
    if (!s || s.closed || s.userId !== userId || !s.features.has('history') || !this.stillLinked(s)) return Promise.resolve(null)
    if ([...this.history.values()].filter((p) => p.socket === s).length >= HISTORY_PENDING_PER_LINK) return Promise.resolve(null)
    if (o.signal?.aborted) return Promise.resolve(null)
    const id = crypto.randomUUID()
    const now = (o.now ?? Date.now)()
    return new Promise((resolve) => {
      let done = false
      const finish = (r: ChromeHistoryResult | null) => {
        if (done) return
        done = true
        clearTimeout(timer)
        o.signal?.removeEventListener('abort', onAbort)
        this.history.delete(id)
        resolve(r)
      }
      const onAbort = () => finish(null)
      const timer = setTimeout(() => finish(null), o.timeoutMs)
      ;(timer as { unref?: () => void }).unref?.()
      o.signal?.addEventListener('abort', onAbort, { once: true })
      this.history.set(id, { socket: s, resolve: finish, ...(o.asking ? { asking: o.asking } : {}) })
      this.send(s, { type: 'history.search', id, ...q, deadline: now + o.timeoutMs })
    })
  }

  dropUser(userId: string) {
    for (const s of [...this.byLink.values()]) if (s.userId === userId) this.close(s, ChromeWsClose.revoked, 'link ended')
    for (const [id, d] of [...this.droppedAt]) if (d.userId === userId) this.forget(id)
  }

  // ---------------- the extension's side ----------------
  /** A new WebSocket from an extension: nothing is sent or taken until its first frame names a live link. */
  attach(conn: RealtimeConn, now: () => number = Date.now, ip = 'unknown'): void {
    let s: LinkSocket | null = null
    let ended = false
    this.waiting.set(ip, (this.waiting.get(ip) ?? 0) + 1)
    let counted = true
    const uncount = () => { if (!counted) return; counted = false; const n = (this.waiting.get(ip) ?? 1) - 1; if (n > 0) this.waiting.set(ip, n); else this.waiting.delete(ip) }
    // no first frame in time: 4400, not 4401 (revoked), which makes the extension forget its link; a late frame
    // (a busy computer, a server that is starting) is not a revoked link, and the extension tries again
    const timer = setTimeout(() => { if (!s) { ended = true; conn.close(ChromeWsClose.badRequest, 'auth expected') } }, CHROME_AUTH_WAIT_MS)
    ;(timer as { unref?: () => void }).unref?.()
    conn.onClose(() => {
      ended = true
      clearTimeout(timer)
      uncount()
      if (s) this.gone(s)
    })
    conn.onMessage((raw) => {
      if (ended) return
      // the first frame is a token and a version: anything larger is not read
      if (!s && raw.length > PREAUTH_MAX_CHARS) { ended = true; conn.close(ChromeWsClose.badRequest, 'bad frame'); return }
      let parsed: ChromeClientFrame
      try {
        const r = ChromeClientFrame.safeParse(JSON.parse(raw))
        if (!r.success) throw new Error('bad frame')
        parsed = r.data
      } catch {
        // one bad frame ends the connection (the extension speaks only this contract)
        ended = true
        conn.close(ChromeWsClose.badRequest, 'bad frame')
        return
      }
      if (!s) {
        if (parsed.type !== 'auth') { ended = true; conn.close(ChromeWsClose.revoked, 'auth expected'); return }
        clearTimeout(timer)
        uncount()
        const link = linkByToken(this.ctx.db, parsed.token, now())
        // the extension forgets its token on this close: said in the log (no token, no link id: it names none), so a
        // profile that "never connects" can be told from one that never tried (the 12-24 report)
        if (!link) { ended = true; this.ctx.log.info('chrome link refused', { reason: 'unknown or ended link', ip, version: parsed.version ?? null }); conn.close(ChromeWsClose.revoked, 'unknown link'); return }
        const prev = this.byLink.get(link.id)
        if (prev) this.close(prev, ChromeWsClose.replaced, 'replaced by a newer connection')
        s = { conn, userId: link.user_id, linkId: link.id, windowId: chromeWindowOf(link.id), openedAt: now(), touchedAt: now(), closed: false, features: new Set(parsed.features ?? []) }
        this.byLink.set(link.id, s)
        this.droppedAt.delete(link.id); this.gaveUp.delete(link.id)
        try { touchLink(this.ctx.db, link.id, parsed.version ?? null, now()) } catch (e) { this.ctx.log.warn('chrome link touch failed', { err: e }) }
        const u = this.ctx.db.query('SELECT name, username, locale FROM users WHERE id = ?').get(link.user_id) as { name: string | null; username: string; locale: string | null } | null
        const locale = Locale.safeParse(u?.locale)
        if (locale.success) s.locale = locale.data
        this.send(s, {
          type: 'hello', linkId: link.id, label: link.label, user: { name: u?.name ?? u?.username ?? '', username: u?.username ?? '' },
          team: { name: getTeamSettings(this.ctx.db).teamName }, teamHosts: teamHosts(this.ctx), pingIntervalMs: PING_INTERVAL_MS, serverTime: now(),
          // the popup speaks the person's language (users.locale is the team default for people who follow it)
          ...(locale.success ? { locale: locale.data } : {}),
          runStops: true,
          panelKeys: true,
          postFrames: true,
          historyOff: link.history_off === 1,
          ...(s.features.has('consent') ? { everything: (s.everything = this.everythingOf(link.user_id, link.id)) } : {}),
        })
        for (const l of this.windowListeners) try { l(s.userId, s.windowId, 'open') } catch (e) { this.ctx.log.error('chrome window listener failed', { err: e }) }
        return
      }
      this.handle(s, parsed, now)
    })
  }

  /** A frame of a linked socket (after its auth), from the socket or from POST /api/chrome/frames (postFrame) */
  private handle(me: LinkSocket, parsed: ChromeClientFrame, now: () => number) {
    switch (parsed.type) {
      case 'auth': return
      case 'ping': {
        if (!this.stillLinked(me)) return
        this.send(me, { type: 'pong', t: parsed.t })
        this.tellLocale(me)
        this.tellConsent(me)
        if (now() - me.touchedAt > TOUCH_EVERY_MS) {
          me.touchedAt = now()
          try { touchLink(this.ctx.db, me.linkId, null, now()) } catch (e) { this.ctx.log.warn('chrome link touch failed', { err: e }) }
        }
        return
      }
      case 'label': {
        // the popup's rename: only this link's own name (what Settings › AI browser's pencil does)
        if (!this.stillLinked(me)) return
        try {
          updateLink(this.ctx.db, me.userId, me.linkId, { label: parsed.label })
          audit(this.ctx.db, { actor: me.userId, action: 'chrome.link_update', target: me.linkId, detail: { label: true, via: 'extension' } })
        } catch (e) { this.ctx.log.warn('chrome label failed', { err: e }) }
        this.send(me, { type: 'label', label: parsed.label })
        return
      }
      case 'run.stopped': {
        if (!this.stillLinked(me)) return
        for (const l of this.stopListeners) try { l(me.userId, parsed.runId, parsed.closed === true) } catch (e) { this.ctx.log.warn('chrome run stop listener failed', { err: e }) }
        return
      }
      case 'unlink': {
        try { this.unlinkHook(me.userId, me.linkId) } catch (e) { this.ctx.log.warn('chrome unlink failed', { err: e }) }
        this.close(me, ChromeWsClose.revoked, 'unlinked')
        endPanelSessions(this.ctx, me.linkId)
        return
      }
      case 'history.result':
      case 'history.asking': {
        // only the answer to a search this very socket was sent
        const p = this.history.get(parsed.id)
        if (!p || p.socket !== me) return
        if (parsed.type === 'history.asking') { try { p.asking?.() } catch {} return }
        p.resolve(parsed)
        return
      }
      case 'browser.ack':
      case 'browser.result':
        for (const l of this.frameListeners) try { l(me.userId, me.windowId, parsed) } catch (e) { this.ctx.log.error('chrome frame listener failed', { err: e }) }
        return
    }
  }

  /**
   * One frame the extension sent over HTTPS (POST /api/chrome/frames) instead of its socket, because it is larger than
   * a relayed socket takes (docs/decisions/20261223-large-frames-over-http.md). Handled as if it came on that link's
   * live socket: `unknown` the token names no live link, `offline` the link has no open socket (the call is sent again
   * when it reconnects, and its kept result answers it). An `auth` frame does nothing here.
   */
  postFrame(token: string, frame: ChromeClientFrame, now: () => number = Date.now): 'ok' | 'unknown' | 'offline' {
    const link = linkByToken(this.ctx.db, token, now())
    if (!link) return 'unknown'
    const s = this.byLink.get(link.id)
    if (!s || s.closed || s.userId !== link.user_id) return 'offline'
    if (frame.type !== 'auth') this.handle(s, frame, now)
    return 'ok'
  }

  private send(s: LinkSocket, f: ChromeServerFrame) {
    if (s.closed) return
    try { s.conn.send(JSON.stringify(f)) } catch { this.gone(s) }
  }

  private close(s: LinkSocket, code: number, reason: string) {
    // a revoked link does not come back: it is not reconnecting (a replaced one is already back)
    if (code === ChromeWsClose.revoked) s.revoked = true
    try { s.conn.close(code, reason) } catch {}
    this.gone(s)
  }

  private gone(s: LinkSocket) {
    if (s.closed) return
    s.closed = true
    for (const p of [...this.history.values()]) if (p.socket === s) p.resolve(null)
    if (this.byLink.get(s.linkId) === s) {
      this.byLink.delete(s.linkId)
      if (s.revoked) this.droppedAt.delete(s.linkId)
      else {
        if (this.droppedAt.size >= 4096) this.droppedAt.delete(this.droppedAt.keys().next().value!)
        this.droppedAt.set(s.linkId, { at: this.clock(), userId: s.userId })
        this.gaveUp.delete(s.linkId)
      }
    }
    for (const l of this.windowListeners) try { l(s.userId, s.windowId, 'closed') } catch (e) { this.ctx.log.error('chrome window listener failed', { err: e }) }
  }

  closeAll() {
    for (const s of [...this.byLink.values()]) this.close(s, 1001, 'server shutting down')
  }
}
