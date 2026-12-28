// The live connection to the team: one WebSocket (CHROME_WS_PATH, subprotocol CHROME_WS_PROTOCOL). The token goes in
// the first frame, never in the address or a header. A ping every 20 s keeps the MV3 worker awake while Chrome runs;
// an alarm reconnects within a minute after Chrome put the worker to sleep. A revoked link (close 4401) is forgotten.
// One attempt at a time: a worker that wakes calls connect() from its top level and from the event that woke it (an
// alarm, onStartup, onInstalled) in the same moment; two sockets with one token made the server replace the first
// (4409), whose close then stopped the second one's pings, so the worker slept and the link dropped again (2026-12-07).
import { CHROME_FRAMES_PATH, CHROME_WS_PATH, CHROME_WS_PROTOCOL, ChromeServerFrame, ChromeWsClose, type ChromeClientFrame } from '../../shared/src/api/chrome'
import { frameOverPostSize } from '../../shared/src/api/frame-post'
import { cancelCall, handleCall, setRunStoppedHandler } from './calls'
import { LOCAL_RUN_PREFIX } from '../../shared/src/chrome-local'

// a stopped run goes to the server: a person's own MCP app's run (its ids start with mcp:, made only by a server that
// knows run.stopped) pauses that app's browser calls at once; a chat's run (only to a server whose hello said runStops:
// an older one closes the socket on a frame it does not know) stops that chat's answer, and the AI asks what next
setRunStoppedHandler((runId, closed) => { if (runId.startsWith(LOCAL_RUN_PREFIX)) return; if (runId.startsWith('mcp:') || live.link?.runStops) send({ type: 'run.stopped', runId, ...(closed ? { closed: true as const } : {}) }) })
import { forgetLink, live, loadLink, refreshBadge, rememberLocale, saveLink, type LinkInfo } from './state'
import { detachAll } from './tabs'
import { allRuns, closeAllRuns, finishRun, finishRunsOf } from './runs'
import { forgetRun } from './outline'
import { forgetTeamHistoryYes, searchHistory, setHistoryAccess } from './history'
import { HISTORY_PERMISSIONS } from './history-filter'
import { setTeamEverything } from './local-rules'
import { forgetPanelSession } from './panel-worker'

const PING_MS = 20_000
const MAX_BACKOFF_MS = 30_000

let ws: WebSocket | null = null
let backoff = 1000
let pingTimer: ReturnType<typeof setInterval> | undefined
let retryTimer: ReturnType<typeof setTimeout> | undefined
/** the attempt under way (connect() called again meanwhile waits for it, never opens a second socket) */
let attempt: Promise<void> | null = null

/** ws(s)://<team>/api/chrome/ws: wss for https, ws only for a developer's own http://localhost. */
export function socketUrl(origin: string): string | null {
  let u: URL
  try {
    u = new URL(origin)
  } catch {
    return null
  }
  if (u.protocol === 'https:') return `wss://${u.host}${CHROME_WS_PATH}`
  if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return `ws://${u.host}${CHROME_WS_PATH}`
  return null
}

/** The team's ask page for one of the person's own AI apps (`ask.open`): built from this link's own origin and the
 * ask's id, never from an address the frame carries. null: not an https team (or a developer's localhost), or a bad id. */
export function askPageUrl(origin: string, id: string): string | null {
  if (!/^[0-9a-f]{32}$/.test(id) || !socketUrl(origin)) return null
  try { return `${new URL(origin).origin}/browser-ask/${id}` } catch { return null }
}

/** an ask tab brought its window to the front this recently: the next one opens without taking the focus again */
export const ASK_FOCUS_MS = 60_000
let askFocusedAt = -Infinity
/** kept in session storage too: a worker that restarted (Chrome put it to sleep, an update applied) keeps the minute */
const ASK_FOCUS_KEY = 'askFocusedAt'
let askFocusLoaded: Promise<void> | null = null
const loadAskFocus = () => (askFocusLoaded ??= chrome.storage.session.get(ASK_FOCUS_KEY).then((v) => {
  const at = (v as Record<string, unknown>)[ASK_FOCUS_KEY]
  if (typeof at === 'number' && at <= Date.now()) askFocusedAt = Math.max(askFocusedAt, at)
}, () => {}))
/** ask ids already opened here (the server sends one once; a frame sent twice opens one tab) */
const askOpened = new Set<string>()

/** The window for an ask tab: the person's own, never an AI task's window (a run's, `allRuns`), so it is not closed or
 * handed to another task with the run. The last focused normal window when it is the person's, else their most recent
 * other normal window; null: none (a new window). */
async function askWindow(): Promise<number | null> {
  const ai = new Set((await allRuns().catch(() => [])).filter((r) => !r.personal && r.windowId !== null).map((r) => r.windowId!))
  const mine = (w: chrome.windows.Window | null | undefined) => w?.id !== undefined && w.id >= 0 && !ai.has(w.id)
  const last = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null)
  if (mine(last)) return last!.id!
  const all = (await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => [])).filter(mine)
  return all.length ? all[all.length - 1]!.id! : null
}

/** Open the ask page as a tab in the person's own window (or a new window); it takes the focus at most once a minute
 * (ASK_FOCUS_MS), so several asks in a row do not keep pulling the window to the front. */
export async function openAskTab(id: string, url: string): Promise<void> {
  if (askOpened.has(id)) return
  if (askOpened.size >= 100) askOpened.delete(askOpened.values().next().value!)
  askOpened.add(id)
  await loadAskFocus()
  const focus = Date.now() - askFocusedAt >= ASK_FOCUS_MS
  if (focus) {
    askFocusedAt = Date.now()
    void chrome.storage.session.set({ [ASK_FOCUS_KEY]: askFocusedAt }).catch(() => {})
  }
  const win = await askWindow()
  if (win === null) { await chrome.windows.create({ url, focused: focus, type: 'normal' }); return }
  // inactive when the focus is not due: Chrome raises the window for an active tab (QA walk of 0.18.2), so a later ask
  // only shows in the tab strip
  const t = await chrome.tabs.create({ windowId: win, url, active: focus })
  // a tab Chrome put into a tab group (opened beside grouped tabs) leaves it: it is the person's, not a task's
  if (t.id !== undefined && t.groupId !== undefined && t.groupId !== -1) await chrome.tabs.ungroup(t.id).catch(() => {})
  if (focus) await chrome.windows.update(win, { focused: true }).catch(() => {})
}

export function send(frame: ChromeClientFrame): void {
  const sock = ws
  if (sock?.readyState !== WebSocket.OPEN) return
  const json = JSON.stringify(frame)
  // a large frame (a browser.result with screenshots or a long page's text) goes over HTTPS when the server takes it
  // there: a team reached through the relay closes a socket whose message is over 4 MB (1009), and the browser tool
  // would fail (docs/decisions/20261223-large-frames-over-http.md)
  const l = live.link
  if (l?.postFrames && frameOverPostSize(json)) { void postFrame(l, sock, json); return }
  sock.send(json)
}

/** One frame by POST (CHROME_FRAMES_PATH) with the link token, as file_upload fetches its files. When the POST fails (the
 * network, a server busy or restarting) the frame goes on the socket as before (a team on its own address takes up to
 * 16 MB there); not after 401 (the link ended: its socket closes with 4401). */
export async function postFrame(l: LinkInfo, sock: WebSocket, json: string, f: typeof fetch = fetch): Promise<'posted' | 'socket' | 'dropped'> {
  try {
    const r = await f(`${l.origin}${CHROME_FRAMES_PATH}`, { method: 'POST', headers: { authorization: `Bearer ${l.token}`, 'content-type': 'application/json' }, body: json, credentials: 'omit', cache: 'no-store' })
    if (r.ok) return 'posted'
    if (r.status === 401) return 'dropped'
  } catch {
    // below: the socket
  }
  if (ws !== sock || sock.readyState !== WebSocket.OPEN) return 'dropped'
  sock.send(json)
  return 'socket'
}

const busy = () => !!ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)

/** Open the connection when linked and not open yet (alarms and wake-ups call this freely: one socket at a time). */
export function connect(): Promise<void> {
  if (busy()) return Promise.resolve()
  if (attempt) return attempt
  attempt = open().finally(() => { attempt = null })
  return attempt
}

async function open(): Promise<void> {
  clearTimeout(retryTimer)
  const loaded = live.link ?? (await loadLink())
  // a new link kept while the storage was read (linked()) wins over what was read
  const link = live.link ?? loaded
  live.link = link
  refreshBadge()
  if (!link || busy()) return
  const url = socketUrl(link.origin)
  if (!url) return
  const sock = new WebSocket(url, [CHROME_WS_PROTOCOL])
  ws = sock
  sock.onopen = () => {
    // features: this version answers history.search, its window can ask for every site too (`sites`), it takes the
    // person's one Always allow for the AI apps here (`consent`), and it opens an MCP app's site ask as a tab
    // (`ask-tab`), and it takes a side panel's key with an AI app's call (`panel-key`); an older server ignores the field
    sock.send(JSON.stringify({ type: 'auth', token: link.token, version: chrome.runtime.getManifest().version, features: ['history', 'history-sites', 'consent', 'ask-tab', 'panel-key'] } satisfies ChromeClientFrame))
  }
  sock.onmessage = (ev) => {
    // a socket that is no longer the current one (replaced, closed by Disconnect) speaks for nothing
    if (ws !== sock) return
    let frame: ChromeServerFrame
    try {
      const r = ChromeServerFrame.safeParse(JSON.parse(String(ev.data)))
      if (!r.success) return
      frame = r.data
    } catch {
      return
    }
    switch (frame.type) {
      case 'hello':
        backoff = 1000
        live.online = true
        live.clockOffset = Number.isFinite(frame.serverTime) ? Math.max(-7 * 86_400_000, Math.min(7 * 86_400_000, frame.serverTime - Date.now())) : 0
        if (live.link) {
          live.link = { ...live.link, user: frame.user, team: frame.team, teamHosts: frame.teamHosts, linkId: frame.linkId, ...(frame.label ? { label: frame.label } : {}), locale: frame.locale, runStops: frame.runStops === true, panelKeys: frame.panelKeys === true, postFrames: frame.postFrames === true }
          void saveLink(live.link)
        }
        void rememberLocale(frame.locale)
        // history search turned off for this profile while this browser was away: drop Chrome's permission now
        if (frame.historyOff !== undefined) void setHistoryAccess(!frame.historyOff)
        if (frame.everything !== undefined) void setTeamEverything(frame.everything)
        clearInterval(pingTimer)
        // this socket's own pings (a later socket's timer is never this one's to stop)
        pingTimer = setInterval(() => { if (ws === sock && sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: 'ping', t: Date.now() } satisfies ChromeClientFrame)) }, Math.min(PING_MS, frame.pingIntervalMs))
        refreshBadge()
        break
      case 'browser.call':
        handleCall(frame.call, send)
        break
      case 'browser.cancel':
        cancelCall(frame.callId)
        break
      case 'run.end':
        // the run's work ended on the server (an MCP session, a chat answer): its slot frees, its window may close
        void finishRun(frame.runId, frame.close).catch(() => {})
        // its outlines too: a later call of that run starts from whole pages
        forgetRun(frame.runId)
        break
      case 'history.search': {
        const l = live.link
        // the team's own addresses never show (the address this browser linked through too)
        const hosts = l ? [...l.teamHosts, new URL(l.origin).hostname] : []
        // this link's own yes, not Chrome's permission alone (perhaps given for the AI apps here: history.ts)
        if (!l) send({ type: 'history.result', id: frame.id, outcome: 'failed' })
        else void searchHistory(frame, hosts, live.clockOffset, send, { team: l.linkId })
        break
      }
      case 'history.access':
        void setHistoryAccess(frame.on)
        break
      case 'consent':
        void setTeamEverything(frame.everything)
        break
      case 'ask.open': {
        const url = live.link ? askPageUrl(live.link.origin, frame.id) : null
        if (url) void openAskTab(frame.id, url).catch(() => {})
        break
      }
      case 'pong':
        break
      case 'locale':
        // the person's language changed on the team (Settings, or the team default they follow): the popup and the side
        // panel speak it from their next look (they read it from the link's status)
        if (live.link) {
          live.link = { ...live.link, locale: frame.locale }
          void saveLink(live.link)
        }
        void rememberLocale(frame.locale)
        break
      case 'label':
        if (live.link) {
          live.link = { ...live.link, label: frame.label }
          void saveLink(live.link)
        }
        break
    }
  }
  sock.onclose = (ev) => {
    // only the current socket's close changes anything: an older one's (replaced, closed by Disconnect or a new link)
    // must not stop the current one's pings or mark it offline
    if (ws !== sock) return
    ws = null
    clearInterval(pingTimer)
    live.online = false
    // the team's one Always allow holds only while the team can say otherwise (review of #1530)
    void setTeamEverything(false)
    // the team's runs: nobody can end them now (a deploy restarts the server), so their windows may go to a new task
    void finishRunsOf((id) => !id.startsWith(LOCAL_RUN_PREFIX)).catch(() => {})
    void closed(ev.code, link.token)
  }
  sock.onerror = () => {
    // onclose follows and schedules the retry
  }
}

/** The current socket closed: forget a revoked link, else try again. A link renewed meanwhile (the app's pair page or
 * Connect spent a code: the server closed the old token's socket) keeps its new token and connects with it at once. */
async function closed(code: number, token: string): Promise<void> {
  const stored = await loadLink().catch(() => null)
  if (stored && stored.token !== token) {
    live.link = stored
    backoff = 1000
    void connect()
    return
  }
  if (code === ChromeWsClose.revoked) {
    void forgetLocally()
    return
  }
  refreshBadge()
  if (!live.link) return
  clearTimeout(retryTimer)
  // replaced by another connection with this same token (a copied profile folder): not at once, or the two would take
  // the link from each other every second
  retryTimer = setTimeout(() => void connect(), code === ChromeWsClose.replaced ? MAX_BACKOFF_MS : backoff)
  backoff = Math.min(MAX_BACKOFF_MS, backoff * 2)
}

/** Rename this profile from the popup (only while connected: the team keeps the name). False when offline. */
export function rename(label: string): boolean {
  if (ws?.readyState !== WebSocket.OPEN) return false
  send({ type: 'label', label })
  return true
}

/** The link ends on this Chrome: the token is forgotten and the AI's tabs are let go. */
export async function forgetLocally(): Promise<void> {
  live.link = null
  live.online = false
  clearTimeout(retryTimer)
  clearInterval(pingTimer)
  const old = ws
  ws = null
  try {
    old?.close(1000)
  } catch {
    // already closed
  }
  await forgetLink()
  // the person's yes to history search was for this team: a later link (perhaps another team) asks again
  await chrome.permissions.remove(HISTORY_PERMISSIONS).catch(() => false)
  await forgetTeamHistoryYes()
  await setTeamEverything(false)
  await forgetPanelSession()
  // every task's window closes (its tabs' debugger goes with them), then any tab still held is let go
  await closeAllRuns()
  await detachAll()
  refreshBadge()
}

/** Disconnect in the popup: tell the server when online (it revokes the link), then forget it here anyway. */
export async function unlink(): Promise<void> {
  send({ type: 'unlink' })
  // let the frame leave before the socket closes
  await new Promise((r) => setTimeout(r, 150))
  await forgetLocally()
}

/** A new link from pairing: connect with it at once. */
export async function linked(): Promise<void> {
  const old = ws
  ws = null
  try {
    old?.close(1000)
  } catch {
    // already closed
  }
  live.link = await loadLink()
  backoff = 1000
  await connect()
}
