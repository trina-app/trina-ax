/**
 * The in-app browser pane (design tab 5), the way the Claude desktop app does it: real browser tabs
 * (WebContentsView) inside the app window, driven over the Chrome DevTools Protocol through Electron's
 * webContents.debugger. Ported from Saram desktop/src/pane.ts and extended for this app:
 *
 *  - every call comes from the team server as a BrowserCall (shared/src/api/browser.ts) and its input is checked
 *    against shared/src/browser-tools.ts; the result goes back as a BrowserResult
 *  - "Allowed sites" (once = this turn / always = saved per team / deny), asked in the pane's own toolbar UI,
 *    not in the team page (a page served through the relay cannot answer the person's prompts)
 *  - office-network (private) addresses always need the person's approval, also for redirects and
 *    sub-requests (net-guard.ts)
 *  - password and payment-card fields are typed into like any other (what the person gave, like Claude:
 *    docs/decisions/20261130-browser-like-claude.md); a result says such a field's kind and length, never its value; script runs and network-body reads are logged every time (the
 *    pane's activity log; only what needs the person now is shown over the page: common/pane-activity.ts)
 *  - site access "all" (the person's setting, unless the team turned the choice off): public websites need no
 *    question; office addresses still do. After a few site questions in a row the card says where that setting is.
 *  - "AI is using" state, a stop button (cancels the running call), and turn cancellation (browser.cancel)
 *
 * Each team has its own pane and its own session partition.
 */
import { siteToKeep } from '@mycel/shared/web-site'
import { app as electronApp, BaseWindow, BrowserWindow, WebContentsView, type Rectangle, type Session, type WebContents } from 'electron'
import { parseBrowserToolInput, type BrowserToolInput, type ParsedBrowserCall } from '@mycel/shared/browser-tools'
import { BROWSER_UPLOAD_PATH, type BrowserCall, type BrowserResult } from '@mycel/shared/api/browser'
import type { DesktopPaneState, DesktopPaneTab } from '@mycel/shared/desktop-bridge'
import { errorResult, PendingAlways, resultBytes, toBrowserResult, withAlways, type PaneContent, type PaneResult } from '../../common/browser-result'
import { MOD_BITS, parseKeyCombo, redactUrl, ToolError } from '../../common/input'
import { RepeatPromptHint, sameSite, siteKey, SitePermissions, type PermissionDecision, type SiteAccess, type SiteScope, type SiteSettings } from '../../common/site-permissions'
import { isNotice, type PaneActivity } from '../../common/pane-activity'
import { BROWSER_TOOLS } from '@mycel/shared/browser-tools'
import { IN_APP_BROWSER_UA_MARK } from '@mycel/shared/desktop-bridge'
import { PRODUCT } from '@mycel/shared/product'
import { WEB_ALLOW_ALL_WARNING_VERSION } from '@mycel/shared/web-allow-all'
import { blockedMessage, blockedUrl, type BlockReason } from '../../common/browser-block'
import { isBlankPage, RUNS_AI_SCRIPT } from '../../common/net-policy'
import { paneGrab } from '../../common/pane-width'
import { externalUrl } from '../../common/pane-chrome'
import { HostClassifier } from './classify'
import { installNetGuard, stopIfRebound } from './net-guard'
import { clearSessionData, type ClearResult } from '../clear-session'
import { debug } from '../debug'
import { cleanUploadName, sha256Hex, uploadOrder, uploadRoot, UploadTemp, type UploadHow } from '../../common/upload-files'

export interface PanePrompt {
  id: string
  scope: SiteScope
  host: string
  url: string
  tool: string
  /** the third site question in a row: the card says where "Allow all websites" is (once per pane) */
  hint?: boolean
  /** the site an Always keeps for the person (shared siteToKeep), named on the Always button; absent: this host only */
  keepSite?: string
}
export type { PaneActivity } from '../../common/pane-activity'

/** What the pane needs from the window around it. */
export interface PaneHost {
  win: BaseWindow
  /** the toolbar UI (pane.html), already created by the window */
  chrome: WebContentsView
  /** the pane opened or closed: the window re-splits and calls setBounds */
  onOpenChange(open: boolean): void
  onState(state: DesktopPaneState): void
  onPrompts(prompts: PanePrompt[]): void
  onActivity(a: PaneActivity): void
  /** saved permissions changed */
  onSavePermissions(p: ReturnType<SitePermissions['toJSON']>): void
  /** hostnames of every team this app knows (relay and office addresses): never opened in the pane */
  teamHosts(): ReadonlySet<string>
  /** a tab of the pane got the keyboard (the window gives it back there, common/keyboard-focus.ts) */
  onKeys?(view: WebContentsView): void
  /** the person pressed a key or the mouse in a tab (not the AI's own clicks while it drives) */
  onPersonActed?(view: WebContentsView): void
  /** the window's own views that stay above the browser (the find bar): the toolbar and the tab are not raised over them */
  overlays?(): readonly WebContentsView[]
  /** the pane placed its views (the window puts its overlays back on top) */
  onLayout?(): void
  /** GET a path of the team server through the team page's own session (file_upload's tickets) */
  fetchTeam?(path: string, signal: AbortSignal): Promise<Response>
}

interface ConsoleEntry {
  level: string
  text: string
  host: string
}
interface NetworkEntry {
  id: string
  method: string
  url: string
  type: string
  status?: number | string
}
interface Tab {
  id: string
  view: WebContentsView
  wc: WebContents
  console: ConsoleEntry[]
  network: Map<string, NetworkEntry>
  host: string
  /** a page-opened popup window, not a pane tab */
  popup?: BrowserWindow
  forceLeave?: boolean
  /** the AI ran javascript_tool in the current document: its requests to other sites are held back (net-guard.ts) */
  scripted?: boolean
  /** a real page (not the empty about:blank a tab starts with) has committed: the tab is drawn from then on (layout) */
  drawn?: boolean
  /** its last page was stopped before anything of it came (load): 'timeout' it did not answer within the wait,
   * 'stopped' the open was stopped (Stop, the call's deadline). The panel says so in place of the loading line, until
   * the next page commits or loads */
  failed?: { url: string; why: 'timeout' | 'stopped' }
  /** file choosers are intercepted (while the AI drives: none opens over the person's screen) */
  intercepting?: boolean
  /** file_upload waits for the chooser its click opens (`frame`: the frame it opened in; `child`: an out-of-process
   * frame of another site, reached through auto-attach) */
  chooser?: (p: { backendNodeId: number; mode: string; frameId: string; child: boolean }) => void
  /** out-of-process frames of the tab (Target.setAutoAttach): file choosers are intercepted there too while the AI drives */
  frames?: Set<string>
}
/** The call being run (for prompts raised by the net guard during it). */
interface CallCtx {
  callId: string
  turnId?: string
  tool: string
  cancelled: boolean
  /** the person pressed stop, or the turn ended */
  abort: AbortController
  /** the person's answers during this call, sent along with the result (the server logs them in tool_events) */
  notes: string[]
}

interface FrameNode { frame: { id: string; url: string; securityOrigin?: string }; childFrames?: FrameNode[] }

const MAX_LOG = 500
/** one console entry / one URL kept in the logs at most this long (a page can log megabytes) */
const MAX_ENTRY_CHARS = 10_000
/** tabs and page-opened popups at most (a page cannot open windows without end) */
const MAX_TABS = 20
/** key presses in one computer key action at most (keys × repeat) */
const MAX_KEY_PRESSES = 1000
/** questions waiting for the person at most; more are denied at once (a page cannot flood the toolbar) */
const MAX_PROMPTS = 5
/** finished results kept for replays after a reconnect: count, total size, age */
const KEEP_RESULTS = 300
const KEEP_RESULT_BYTES = 64 * 1024 * 1024
const KEEP_RESULT_MS = 15 * 60_000
/** longest a single call may run whatever deadline it carries (setTimeout overflows past 2^31 ms) */
const MAX_CALL_MS = 30 * 60_000
const PROMPT_TIMEOUT_MS = 180_000
/** Opening a page (navigate, preview_start, the person's own address) waits at most this long. A site that never
 * answers, or sends a page whose body never ends (a long poll, a stalled stream), settles neither did-finish-load nor
 * did-fail-load: without a bound the call waited for the server's deadline (4 min) and the panel showed its loading
 * line for ever (owner's report 2026-12-07, docs/decisions/20261207-app-browser-open-timeout.md). */
export const OPEN_WAIT_MS = 30_000
/** OPEN_WAIT_MS, or a shorter wait the desktop e2e sets (never in a packaged app) */
function openWaitMs(): number {
  const t = Number(process.env.MYCEL_DESKTOP_TEST_OPEN_WAIT_MS)
  return !electronApp.isPackaged && t > 0 ? t : OPEN_WAIT_MS
}
/** after DOMContentLoaded, the page's load event gets this long more; then the open returns (the page is readable) */
const DOM_GRACE_MS = 5_000
/** one CDP command or page capture at most (a hung renderer never answers; javascript_tool's own limit is 30 s) */
const CDP_WAIT_MS = 45_000
/** how an open returned (load): its load event came, DOMContentLoaded came (the rest still loads), or it was stopped at
 * the wait with what had arrived */
type LoadOutcome = 'loaded' | 'ready' | 'stopped'
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
const PRESETS: Record<string, { width: number; height: number; mobile: boolean } | null> = {
  mobile: { width: 375, height: 812, mobile: true },
  tablet: { width: 768, height: 1024, mobile: false },
  desktop: null,
}
/** isolated world for the desktop's own checks (the page cannot replace these functions) */
const CHECK_WORLD = 1201
/** password / payment-card fields (same rules as isPw in page-script.js): returns "password", "payment" or "" (a
 * result about one says its kind and length, never the value) */
const PW_CHECK = `(() => {
  const isPw = (el) => {
    if (!el || el.tagName !== 'INPUT') return '';
    const ac = el.getAttribute('autocomplete') || '';
    if ((el.getAttribute('type') || '').toLowerCase() === 'password' || /(^|\\s)(current-|new-)?password(\\s|$)/i.test(ac)) return 'password';
    if (/(^|\\s)cc-(number|csc|exp|exp-month|exp-year)(\\s|$)/i.test(ac)) return 'payment';
    const id = (el.getAttribute('name') || '') + ' ' + (el.id || '');
    if (/card|cvc|cvv|\\bcsc\\b|cc-?num|cc-?exp|security-?_?code/i.test(id)) return 'payment';
    return '';
  };
  const deep = (el) => { while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement; return el; };
  return {
    focused: () => { const el = deep(document.activeElement); return { pw: isPw(el), inFrame: !!el && (el.tagName === 'IFRAME' || el.tagName === 'FRAME') }; },
  };
})()`


const ok = (text: string, images: PaneContent[] = []): PaneResult => ({ content: [{ type: 'text', text }, ...images], isError: false })
const err = (text: string): PaneResult => ({ content: [{ type: 'text', text }], isError: true })
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
  })
/** `p`, or a ToolError with `what` after `ms` (the call ends with words instead of waiting for its deadline) */
function bounded<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    t = setTimeout(() => reject(new ToolError(what)), ms)
  })
  return Promise.race([p, late]).finally(() => clearTimeout(t))
}
/** file_upload's chooser step: the click's file picker comes this soon or not at all */
const CHOOSER_WAIT_MS = 3000
const FRAME_CHOOSER_SUPPRESSED = 'A file picker opened inside a frame of another site on this page and was closed without choosing anything: files are only attached to the page itself, never to an embedded frame of another site.'
/**
 * What a point of the top document lands on (isolated world), followed into frames of the top's own origin (srcdoc
 * too) with the point moved by the frame's position, border and padding, down to the element that would get a click
 * or a drop: 'ok', or 'frame' (a frame of another origin, an opaque one, or deeper than 8), 'embed' (a plug-in), 'none'.
 * `mark` 'set' keeps that element (window.__uploadPoint, this world only); 'same' says 'moved' when it is not the one
 * kept (the page moved something under the point between dragOver and drop).
 */
const POINT_OWNER = `((x, y, mark) => {
  const top = location.origin;
  if (top === 'null') return 'frame';
  let doc = document, el = null;
  for (let depth = 0; ; depth++) {
    if (depth > 8) return 'frame';
    el = doc.elementFromPoint(x, y);
    while (el && el.shadowRoot) { const i = el.shadowRoot.elementFromPoint(x, y); if (!i || i === el) break; el = i; }
    if (!el) return 'none';
    const t = el.tagName;
    if (t === 'EMBED' || t === 'OBJECT') return 'embed';
    if (t !== 'IFRAME' && t !== 'FRAME') break;
    let inner = null;
    try { inner = el.contentDocument; if (!inner || inner.location.origin !== top) return 'frame'; } catch (e) { return 'frame'; }
    const r = el.getBoundingClientRect(), cs = el.ownerDocument.defaultView.getComputedStyle(el);
    x -= r.left + parseFloat(cs.borderLeftWidth || '0') + parseFloat(cs.paddingLeft || '0');
    y -= r.top + parseFloat(cs.borderTopWidth || '0') + parseFloat(cs.paddingTop || '0');
    doc = inner;
  }
  if (mark === 'set') window.__uploadPoint = el;
  if (mark === 'same' && window.__uploadPoint !== el) return 'moved';
  return 'ok';
})`
const CHOOSER_SUPPRESSED = 'A file picker opened on this page and was closed without choosing anything: the AI does not pick files in a picker. To attach files, call file_upload with the ref of that button or file field.'
type SecretField = 'password' | 'payment'
const asSecret = (v: unknown): SecretField | '' => (v === 'payment' ? 'payment' : v ? 'password' : '')
/** what a result says it put into a secret field: its kind and length only */
const secretTyped = (kind: SecretField, n: number) => `${n} character${n === 1 ? '' : 's'} into a ${kind === 'payment' ? 'payment card' : 'password'} field (not shown)`

const reEscape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** the app's own token in Electron's User-Agent ("<app name>/<version>", the name as PRODUCT or package.json say) */
const APP_UA_TOKEN = new RegExp(` \\S*(${[PRODUCT.id, PRODUCT.displayName, PRODUCT.artifactBase].map(reEscape).join('|')})\\S*\\/\\S+`, 'gi')

export class BrowserPane {
  private tabs = new Map<string, Tab>()
  private activeId?: string
  private isOpen = false
  private bounds?: Rectangle
  private toolbarHeight = 76
  private nextTab = 1
  private nextPopup = 1
  private nextActivity = 1
  private driving = 0
  private prompts: (PanePrompt & { settle: (d: PermissionDecision) => void; callId?: string })[] = []
  private calls = new Map<string, CallCtx>()
  /** results by callId (a replayed call returns the first result, never runs twice); bounded by KEEP_RESULT_* */
  private results = new Map<string, { p: Promise<BrowserResult>; settled: boolean; bytes: number; at: number }>()
  private resultBytesKept = 0
  /** server clock minus this computer's clock (call deadlines are server time) */
  private clockOffsetMs = 0
  /** private hosts the person opened themselves from the address bar this session */
  readonly userHosts = new Set<string>()
  /** hosts the person answered "Always allow" to that the team server has not heard yet: they go with the next call's
   * result, so the server keeps them as the person's own allowance on every computer
   * (docs/decisions/20261125-one-site-always-desktop-browser.md) */
  private pendingAlways = new PendingAlways()
  /** the person signed in to the team page now (app-window.ts checkBrowserOwner): an Always belongs to who pressed it */
  private owner: string | null = null
  /** office hosts let through for an allowed office page (net-guard.ts letThroughOffice) */
  readonly officeLetThrough = new Set<string>()
  readonly perms: SitePermissions
  private repeatHint = new RepeatPromptHint()
  readonly classifier: HostClassifier
  private disposed = false
  /** file_upload's files on disk, by tab (common/upload-files.ts) */
  readonly uploads: UploadTemp

  constructor(
    private host: PaneHost,
    readonly session: Session,
    private pageScript: string,
    saved: ConstructorParameters<typeof SitePermissions>[0],
    classifier: HostClassifier,
  ) {
    this.perms = new SitePermissions(saved)
    this.classifier = classifier
    // one pane at a time: what an earlier run (or the last team's pane) left goes now
    // under the app's own data folder (the person's alone), not the shared temp folder (/tmp on Linux)
    this.uploads = new UploadTemp(uploadRoot(electronApp.getPath('userData'), PRODUCT.id))
    this.uploads.sweep()
    this.pageScript = `window.__name = window.__name || ((f) => f);\n${pageScript}`
    // look like plain Chrome (sites flag "Electron/..." or the app name as an outdated browser), plus the
    // in-app browser mark the team server refuses (second line behind the team-address block)
    const ua = session.getUserAgent()
    const chrome = ua
      .replace(` ${IN_APP_BROWSER_UA_MARK}`, '')
      .replace(/ Electron\/\S+/, '')
      .replace(APP_UA_TOKEN, '')
    const marked = `${chrome} ${IN_APP_BROWSER_UA_MARK}`
    if (marked !== ua) session.setUserAgent(marked)
    // sites in the pane get fullscreen and the copy button, nothing else (no camera, location, devices ...)
    const allowed = new Set(['fullscreen', 'clipboard-sanitized-write'])
    session.setPermissionRequestHandler((_wc, permission, done) => done(allowed.has(permission)))
    session.setPermissionCheckHandler((_wc, permission) => allowed.has(permission))
    session.setDevicePermissionHandler(() => false)
    installNetGuard(this)
  }

  // ----------------------------------------------------------- layout / state

  /** Where the pane goes in the window (null = hidden). */
  setBounds(bounds: Rectangle | null) {
    this.bounds = bounds ?? undefined
    this.layout()
  }

  setToolbarHeight(h: number) {
    const v = Math.max(40, Math.min(600, Math.round(h)))
    if (v !== this.toolbarHeight) {
      this.toolbarHeight = v
      this.layout()
    }
  }

  get open() {
    return this.isOpen
  }

  /** the tab on screen (the pane open, its first page drawn), not a popup window */
  shownTab(): WebContentsView | undefined {
    const t = this.isOpen ? this.activeTab() : undefined
    return t && !t.popup && t.drawn && !t.wc.isDestroyed() ? t.view : undefined
  }

  /**
   * Place the toolbar view and the active tab. The toolbar view spans the whole pane and reaches paneGrab px to the
   * left over the team page's edge: that strip is the edge's handle (transparent, common/pane-width.ts), so the
   * toolbar view stays above the team page and the host strip. The active tab sits under the toolbar and above it; it
   * is not drawn (setVisible false) until its first real page commits: before that the toolbar view's own neutral
   * surface and loading state show there, never an empty white tab or a solid colour. The page is not framed or
   * narrowed while the AI drives (the signal is in the toolbar; its row there moves the page down while it shows).
   */
  private layout() {
    if (this.disposed || this.host.win.isDestroyed()) return
    const views = this.host.win.contentView
    const b = this.isOpen && this.bounds && this.bounds.width > 0 ? this.bounds : undefined
    const chrome = this.host.chrome
    const tabViews = new Set([...this.tabs.values()].filter((t) => !t.popup).map((t) => t.view as unknown))
    const overlays = new Set<unknown>(this.host.overlays?.() ?? [])
    if (b) {
      const at = views.children.indexOf(chrome)
      // added, or raised over a view put above it meanwhile (the team page after the team list, the host strip)
      if (at < 0 || views.children.slice(at + 1).some((v) => !tabViews.has(v) && !overlays.has(v))) {
        if (at >= 0) debug('browser toolbar raised')
        views.addChildView(chrome)
      }
      const grab = paneGrab(b.x)
      chrome.setBounds({ x: b.x - grab, y: b.y, width: b.width + grab, height: b.height })
    } else if (views.children.includes(chrome)) views.removeChildView(chrome)
    for (const t of this.tabs.values()) {
      if (t.popup) continue
      if (b && t.id === this.activeId) {
        if (views.children.filter((v) => !overlays.has(v)).at(-1) !== t.view) {
          if (views.children.includes(t.view)) debug('browser tab raised')
          views.addChildView(t.view)
        }
        t.view.setBounds({ x: b.x, y: b.y + this.toolbarHeight, width: b.width, height: Math.max(0, b.height - this.toolbarHeight) })
        const drawn = t.drawn === true
        if (t.view.getVisible() !== drawn) t.view.setVisible(drawn)
      } else if (views.children.includes(t.view)) views.removeChildView(t.view)
    }
    this.host.onLayout?.()
  }

  /** The tab's first real page committed (or failed with an error page): draw it from now on. */
  private drawTab(tab: Tab) {
    if (tab.drawn || tab.popup) return
    tab.drawn = true
    this.layout()
  }

  state(): DesktopPaneState {
    const tabs: DesktopPaneTab[] = [...this.tabs.values()].map((t) => ({
      tabId: t.id,
      title: t.wc.isDestroyed() ? '' : t.wc.getTitle(),
      url: t.wc.isDestroyed() ? '' : t.wc.getURL(),
      active: t.id === this.activeId,
      loading: !t.wc.isDestroyed() && t.wc.isLoading(),
      ...(t.popup ? { popup: true } : {}),
      ...(t.failed && !t.drawn ? { failed: { url: t.failed.url, why: t.failed.why } } : {}),
    }))
    return { open: this.isOpen, activeTabId: this.activeId, driving: this.driving > 0, tabs }
  }

  private emit() {
    if (!this.disposed) this.host.onState(this.state())
  }

  private emitPrompts() {
    this.host.onPrompts(this.prompts.map(({ id, scope, host, url, tool, hint, keepSite }) => ({ id, scope, host, url, tool, ...(hint ? { hint } : {}), ...(keepSite ? { keepSite } : {}) })))
  }

  /** The toolbar's page loaded again (app-window.ts): the questions waiting for the person are told once more. */
  resendPrompts() {
    this.emitPrompts()
  }

  /** The address of the tab on screen for the person's own browser (http/https only), or null. */
  externalUrl(): string | null {
    const t = this.activeTab()
    return t && !t.popup && !t.wc.isDestroyed() ? externalUrl(t.wc.getURL()) : null
  }

  /** Log what happened; `topLevel`: it stopped a whole page load (decides whether it is shown over the page). */
  activity(kind: PaneActivity['kind'], host: string, topLevel = false) {
    this.host.onActivity({ id: this.nextActivity++, kind, host, at: Date.now(), notice: isNotice(kind, topLevel) })
  }

  show() {
    if (this.isOpen) return
    this.isOpen = true
    this.host.onOpenChange(true)
    this.layout()
    this.emit()
  }

  /** The person closed the pane: tabs keep running in the background. */
  hide() {
    if (!this.isOpen) return
    this.isOpen = false
    this.host.onOpenChange(false)
    this.layout()
    this.emit()
  }

  toggle() {
    if (this.isOpen) this.hide()
    else this.show()
  }

  // ------------------------------------------------------------------ tabs

  /** `fromScript`: opened by a document the AI ran script in; its first page load counts as the AI's (net-guard.ts). */
  private async createTab(url?: string, foreground = true, fromScript = false): Promise<Tab> {
    if (this.tabs.size >= MAX_TABS) throw new ToolError(`The browser pane already has ${this.tabs.size} tabs. Close some with tabs_close first.`)
    const view = new WebContentsView({
      webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, safeDialogs: true },
    })
    view.setBackgroundColor('#ffffff')
    view.webContents.setUserAgent(this.session.getUserAgent())
    const tab = this.register(`tab-${this.nextTab++}`, view.webContents, view)
    // CDP commands only answer once the tab has a renderer
    await view.webContents.loadURL('about:blank')
    await this.instrument(tab)
    if (foreground || !this.activeId) this.activeId = tab.id
    this.layout()
    // cleared again when the page commits (did-navigate)
    if (fromScript) tab.scripted = true
    if (url) await this.load(tab, url)
    this.emit()
    return tab
  }

  private register(id: string, wc: WebContents, view: WebContentsView, popup?: BrowserWindow): Tab {
    const tab: Tab = { id, view, wc, console: [], network: new Map(), host: '', popup }
    this.tabs.set(id, tab)
    const refresh = () => this.emit()
    wc.on('did-start-loading', refresh)
    wc.on('did-stop-loading', refresh)
    wc.on('page-title-updated', refresh)
    wc.on('did-navigate', (_e, url) => {
      // a new document: the AI's script (and its timers) did not survive the navigation
      tab.scripted = false
      const host = siteKey(url)
      if (host !== tab.host) {
        tab.network.clear()
        // the files attached to the old site's page: that page is gone
        if (tab.host) this.uploads.dropTab(id)
      }
      tab.host = host
      // a page came: no "did not open" line for the tab any more
      if (!isBlankPage(url)) tab.failed = undefined
      if (!isBlankPage(url)) this.drawTab(tab)
      refresh()
    })
    // an error page (no answer, refused): shown as before, in place of the empty tab
    wc.on('did-fail-load', (_e, code, _desc, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) this.drawTab(tab)
    })
    wc.on('did-navigate-in-page', refresh)
    if (!popup) {
      wc.on('focus', () => this.host.onKeys?.(view))
      // the AI's clicks reach the tab as mouse presses too (CDP): only those while it does not drive are the person's
      wc.on('before-input-event', (_e, i) => {
        if (i.type !== 'keyUp' && this.driving === 0) this.host.onPersonActed?.(view)
      })
      wc.on('before-mouse-event', (_e, m) => {
        if (m.type === 'mouseDown' && this.driving === 0) this.host.onPersonActed?.(view)
      })
    }
    wc.on('will-prevent-unload', (e) => {
      if (tab.forceLeave) e.preventDefault()
    })
    wc.on('destroyed', () => {
      this.uploads.dropTab(id)
      this.tabs.delete(id)
      if (this.activeId === id) this.activeId = [...this.tabs.values()].filter((t) => !t.popup).at(-1)?.id
      this.layout()
      this.emit()
    })
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!/^(https?:|about:blank)/i.test(url) || this.tabs.size >= MAX_TABS) return { action: 'deny' }
      // window.open with features = a popup (often a sign-in window): a real window the person handles. Not from a
      // document the AI ran script in: the script would hold a reference to a window outside the checks of
      // net-guard.ts (security r3)
      if (disposition === 'new-window') {
        if (tab.scripted) return { action: 'deny' }
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 520,
            height: 720,
            autoHideMenuBar: true,
            webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false },
          },
        }
      }
      this.createTab(url, disposition === 'foreground-tab', tab.scripted).catch((e) => debug('page-opened tab failed', String((e as Error).message ?? e)))
      return { action: 'deny' }
    })
    wc.on('did-create-window', (child) => {
      const popupTab = this.register(`popup-${this.nextPopup++}`, child.webContents, view, child)
      void this.instrument(popupTab)
      child.on('closed', () => {
        this.tabs.delete(popupTab.id)
        this.emit()
      })
      this.emit()
    })
    return tab
  }

  /** Attach CDP: console, network, dialogs and the ref script on every document. */
  private async instrument(tab: Tab) {
    const dbg = tab.wc.debugger
    if (!dbg.isAttached()) dbg.attach('1.3')
    tab.frames = new Set()
    dbg.on('message', (_e, method, params: any, sessionId?: string) => {
      // an out-of-process frame (another site's iframe): only its file choosers matter here (the AI never puts files
      // there: a picker it opens is closed while the AI drives, and file_upload refuses it)
      if (sessionId) {
        if (method === 'Page.fileChooserOpened' && tab.frames?.has(sessionId)) {
          if (tab.chooser) tab.chooser({ backendNodeId: params.backendNodeId, mode: String(params.mode ?? ''), frameId: String(params.frameId ?? ''), child: true })
          else {
            const c = this.currentCall()
            if (c && !c.notes.includes(FRAME_CHOOSER_SUPPRESSED)) c.notes.push(FRAME_CHOOSER_SUPPRESSED)
          }
        }
        return
      }
      switch (method) {
        case 'Target.attachedToTarget': {
          if (params.targetInfo?.type !== 'iframe') break
          const sid = String(params.sessionId)
          tab.frames?.add(sid)
          void tab.wc.debugger.sendCommand('Page.enable', {}, sid)
            .then(() => (tab.intercepting ? tab.wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }, sid) : undefined))
            .catch(() => {})
          break
        }
        case 'Target.detachedFromTarget':
          tab.frames?.delete(String(params.sessionId))
          break
        case 'Runtime.consoleAPICalled':
          push(tab.console, {
            level: params.type === 'warning' ? 'warn' : params.type,
            text: (params.args ?? [])
              .map((a: any) => (a.value !== undefined ? (typeof a.value === 'string' ? a.value : JSON.stringify(a.value)) : (a.description ?? a.type)))
              .join(' '),
            host: tab.host,
          })
          break
        case 'Runtime.exceptionThrown':
          push(tab.console, { level: 'error', text: params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text ?? 'Uncaught exception', host: tab.host })
          break
        case 'Network.requestWillBeSent':
          tab.network.set(params.requestId, { id: params.requestId, method: String(params.request.method).slice(0, 20), url: String(params.request.url).slice(0, MAX_ENTRY_CHARS), type: String(params.type ?? 'Other').toLowerCase().slice(0, 40) })
          if (tab.network.size > MAX_LOG) tab.network.delete(tab.network.keys().next().value!)
          break
        case 'Network.responseReceived': {
          const e = tab.network.get(params.requestId)
          if (e) e.status = params.response.status
          const resUrl = String(params.response.url)
          const ip = params.response.remoteIPAddress as string | undefined
          void stopIfRebound(this, tab.wc, resUrl, ip).then((stopped) => {
            if (stopped) push(tab.console, { level: 'error', text: `[blocked] ${redactUrl(resUrl)} answered from an office-network address (${ip}); the page was stopped.`, host: tab.host })
          }, () => {})
          break
        }
        case 'Network.loadingFailed': {
          const e = tab.network.get(params.requestId)
          if (e) e.status = `failed (${params.errorText})`
          break
        }
        case 'Page.fileChooserOpened':
          // file_upload's own click: it sets the files. Any other while the AI drives (a computer click on a file
          // field): nothing is chosen, and the AI hears how to attach instead
          if (tab.chooser) tab.chooser({ backendNodeId: params.backendNodeId, mode: String(params.mode ?? ''), frameId: String(params.frameId ?? ''), child: false })
          else {
            const c = this.currentCall()
            if (c && !c.notes.includes(CHOOSER_SUPPRESSED)) c.notes.push(CHOOSER_SUPPRESSED)
          }
          break
        case 'Page.javascriptDialogOpening':
          // while the AI drives, a dialog would block every CDP call: alerts are accepted, confirm/prompt
          // dismissed (the AI reads what it said in the console); otherwise the person answers it
          if (this.driving > 0) {
            push(tab.console, { level: 'warn', text: `[dialog] ${params.type}: ${params.message} (${params.type === 'alert' ? 'closed' : 'dismissed'} automatically)`, host: tab.host })
            void this.cdp(tab, 'Page.handleJavaScriptDialog', { accept: params.type === 'alert' }).catch(() => {})
          }
          break
      }
    })
    await this.cdp(tab, 'Runtime.enable')
    // bodies stay readable for read_network_requests, within bounds (a page can download huge files)
    await this.cdp(tab, 'Network.enable', { maxTotalBufferSize: 32 * 1024 * 1024, maxResourceBufferSize: 4 * 1024 * 1024 })
    await this.cdp(tab, 'Page.enable')
    await this.cdp(tab, 'Page.addScriptToEvaluateOnNewDocument', { source: this.pageScript })
    // other sites' frames run in their own process: attached here so a file picker there is intercepted too while the
    // AI drives (otherwise the system window would open over the person's screen)
    await this.cdp(tab, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: 'iframe' }, { exclude: true }] }).catch(() => {})
  }

  private cdp<T = any>(tab: Tab, method: string, params?: Record<string, unknown>): Promise<T> {
    return bounded(tab.wc.debugger.sendCommand(method, params) as Promise<T>, CDP_WAIT_MS, `The page did not respond within ${CDP_WAIT_MS / 1000} seconds (${method}); it may be busy or frozen. Try once more, or tell the user what you could not do.`)
  }

  /**
   * Open `url` in the tab, bounded (OPEN_WAIT_MS): returns when the page finished loading, DOM_GRACE_MS after its
   * DOMContentLoaded, or at the bound. At the bound the load is stopped (as the person's Esc: what arrived is parsed and
   * readable). 'loaded': the load event came; 'ready': DOMContentLoaded came and the rest still loads (not stopped);
   * 'stopped': the page committed and was stopped at the wait. One of which nothing came fails with a clear error and
   * the panel says it did not open. `signal` (the call's Stop or deadline) stops a load still under way, too.
   */
  private async load(tab: Tab, url: string, signal?: AbortSignal, waitMs = openWaitMs()): Promise<LoadOutcome> {
    const wc = tab.wc
    tab.failed = undefined
    let committed = false
    let domTimer: ReturnType<typeof setTimeout> | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let onDom = () => {}
    let onAbort = () => {}
    const onNav = (_e: unknown, u: string) => {
      if (!isBlankPage(u)) committed = true
    }
    wc.on('did-navigate', onNav)
    const outcome = await new Promise<'done' | 'dom' | 'timeout' | 'aborted' | Error>((resolve) => {
      wc.loadURL(url).then(() => resolve('done'), (e) => resolve(e instanceof Error ? e : new Error(String(e))))
      timer = setTimeout(() => resolve('timeout'), waitMs)
      onDom = () => {
        if (!domTimer) domTimer = setTimeout(() => resolve('dom'), DOM_GRACE_MS)
      }
      wc.on('dom-ready', onDom)
      onAbort = () => resolve('aborted')
      if (signal?.aborted) resolve('aborted')
      else signal?.addEventListener('abort', onAbort, { once: true })
    })
    clearTimeout(timer)
    clearTimeout(domTimer)
    signal?.removeEventListener('abort', onAbort)
    if (!wc.isDestroyed()) {
      wc.off('did-navigate', onNav)
      wc.off('dom-ready', onDom)
    }
    if (outcome === 'done' || outcome === 'dom') return outcome === 'done' ? 'loaded' : 'ready'
    if (outcome === 'timeout' || outcome === 'aborted') {
      if (wc.isDestroyed()) throw new ToolError('The tab was closed while the page was opening.')
      const shown = redactUrl(url)
      // a page that keeps loading (a body that never ends, a request that hangs): stopped, so the panel's loading line
      // ends and what arrived is parsed
      if (wc.isLoading()) wc.stop()
      if (outcome === 'aborted') {
        if (!committed) this.failTab(tab, url, 'stopped')
        throw new ToolError(String((signal?.reason as Error)?.message ?? 'Stopped.'))
      }
      if (committed) return 'stopped'
      this.failTab(tab, url, 'timeout')
      throw new ToolError(
        `The page did not open: ${shown} sent nothing to show within ${Math.round(waitMs / 1000)} seconds, so opening it was stopped (the site may be down, very slow, or not answering this browser). Nothing is on screen. Try it at most once more; if it fails again, stop and tell the user what failed and that they can open the page themselves in their own browser.`,
      )
    }
    // ERR_ABORTED: a redirect or the page navigating again; anything else is a real failure
    const msg = String(outcome.message ?? outcome)
    if (/ERR_BLOCKED_BY_CLIENT/.test(msg)) {
      throw new ToolError(
        `Opening ${redactUrl(url)} was blocked: it led to an address the in-app browser may not open (the team's own address, this computer, or an office-network address the user did not allow).`,
      )
    }
    if (!/ERR_ABORTED/.test(msg)) throw new ToolError(`Could not load ${url}: ${msg.split('\n')[0]}`)
    return 'loaded'
  }

  /** the tab's page did not open: the panel says so (a tab whose page is drawn keeps showing it) */
  private failTab(tab: Tab, url: string, why: 'timeout' | 'stopped') {
    if (tab.drawn || tab.popup) return
    tab.failed = { url: redactUrl(url), why }
    this.emit()
  }

  /** what an open that returned before its page finished loading adds to the result */
  private static partialNote(r: LoadOutcome): string {
    if (r === 'ready') return `\nThe page is ready to read; some of its parts (pictures, ads, background requests) are still loading.`
    if (r === 'stopped') return `\nThe page had not finished loading after ${Math.round(openWaitMs() / 1000)} seconds (a part of it never arrived), so loading was stopped; what arrived is on screen. Read it with read_page / get_page_text or take a screenshot; if what you need is missing, tell the user the page did not load completely.`
    return ''
  }

  /** Let navigations started by an action finish. */
  private async settle(tab: Tab, signal?: AbortSignal) {
    await sleep(150, signal)
    if (!tab.wc.isDestroyed() && tab.wc.isLoading()) {
      await Promise.race([new Promise<void>((r) => tab.wc.once('did-stop-loading', () => r())), sleep(10_000, signal)])
    }
  }

  tabForWebContents(id: number): { tab: Tab; topUrl: string } | undefined {
    for (const t of this.tabs.values()) if (!t.wc.isDestroyed() && t.wc.id === id) return { tab: t, topUrl: t.wc.getURL() }
    return undefined
  }

  // ------------------------------------------------------------ person's controls

  async userNavigate(raw: string) {
    const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`
    if (!/^https?:/i.test(url)) return
    const blocked = await this.forbidden(url)
    if (blocked) {
      this.show()
      this.activity('forbidden', blocked.host || raw.trim().slice(0, 100), true)
      return
    }
    const key = siteKey(url)
    // the person typed it: an office address they open themselves needs no prompt
    if (key) this.userHosts.add(key)
    this.show()
    const tab = this.activeTab() ?? (await this.createTab().catch(() => undefined))
    if (tab) await this.load(tab, url).catch(() => {})
  }

  userHistory(dir: 'back' | 'forward' | 'reload') {
    const t = this.activeTab()
    if (!t) return
    if (dir === 'reload') t.wc.reload()
    else if (dir === 'back') t.wc.navigationHistory.goBack()
    else t.wc.navigationHistory.goForward()
  }

  selectTab(id: string) {
    const t = this.tabs.get(id)
    if (!t) return
    if (t.popup) t.popup.focus()
    else this.activeId = id
    this.layout()
    this.emit()
  }

  closeTab(id: string) {
    const t = this.tabs.get(id)
    if (!t) return
    if (t.popup) t.popup.close()
    else {
      if (this.host.win.contentView.children.includes(t.view)) this.host.win.contentView.removeChildView(t.view)
      t.wc.close()
    }
    if (![...this.tabs.values()].some((x) => !x.popup && x.id !== id)) this.hide()
  }

  async newTab() {
    this.show()
    await this.createTab(undefined, true).catch((e) => debug('new tab failed', String((e as Error).message ?? e)))
  }

  /** The stop button: end every running call and deny open prompts. */
  stop() {
    for (const c of this.calls.values()) this.cancelCtx(c, 'The user stopped the browser action in the browser pane. Do not retry it; ask the user what to do.')
  }

  /** browser.cancel from the server (the turn stopped). */
  cancel(callId: string) {
    const c = this.calls.get(callId)
    if (c) this.cancelCtx(c, 'The turn was stopped.')
  }

  private cancelCtx(c: CallCtx, reason: string) {
    if (c.cancelled) return
    c.cancelled = true
    c.abort.abort(new ToolError(reason))
    for (const p of [...this.prompts]) if (p.callId === c.callId) p.settle('deny')
  }

  /**
   * Another person signed in to this team, or the person signed out (common/browser-owner.ts): end running calls,
   * close every tab, forget allowed sites and kept results, and clear the pane's cookies, storage, cache and HTTP
   * logins. The pane itself stays. Says how the clear went (main/clear-session.ts).
   */
  async resetForNewPerson(): Promise<ClearResult> {
    for (const p of [...this.prompts]) p.settle('deny')
    for (const c of this.calls.values()) this.cancelCtx(c, 'Another person signed in to the team page.')
    for (const t of Array.from(this.tabs.values())) {
      try {
        if (t.wc.debugger.isAttached()) t.wc.debugger.detach()
      } catch {
        // already gone
      }
      if (t.popup && !t.popup.isDestroyed()) t.popup.destroy()
      else if (!t.wc.isDestroyed()) {
        if (!this.host.win.isDestroyed() && this.host.win.contentView.children.includes(t.view)) this.host.win.contentView.removeChildView(t.view)
        t.wc.close()
      }
    }
    this.tabs.clear()
    this.activeId = undefined
    this.results.clear()
    this.resultBytesKept = 0
    this.repeatHint = new RepeatPromptHint()
    this.officeLetThrough.clear()
    // an Always the last person pressed never goes out under the next one
    this.pendingAlways.clear()
    // the files the AI attached for the last person
    this.uploads.dropAll()
    this.owner = null
    if (this.perms.resetForNewPerson()) this.host.onSavePermissions(this.perms.toJSON())
    // closed now, with the old person's tabs: not after the clear, which can end seconds later (a fresh profile's first
    // check runs while the person signs in) and then closed the pane they had just opened (QA TC-940)
    this.hide()
    // an explicit list and a time limit: a clear that never settles must not stop every later AI browser call
    const cleared = await clearSessionData(this.session, 'in-app browser')
    this.emit()
    return cleared
  }

  /** Close every tab (window closing / team switch): detached tabs would otherwise outlive the window. */
  dispose() {
    this.disposed = true
    this.uploads.dropAll()
    for (const p of [...this.prompts]) p.settle('deny')
    for (const c of this.calls.values()) this.cancelCtx(c, 'The desktop app window closed.')
    for (const t of Array.from(this.tabs.values())) {
      try {
        if (t.wc.debugger.isAttached()) t.wc.debugger.detach()
      } catch {
        // already gone
      }
      if (t.popup && !t.popup.isDestroyed()) t.popup.destroy()
      else if (!t.wc.isDestroyed()) {
        if (!this.host.win.isDestroyed() && this.host.win.contentView.children.includes(t.view)) this.host.win.contentView.removeChildView(t.view)
        t.wc.close()
      }
    }
    this.tabs.clear()
  }

  private activeTab(): Tab | undefined {
    return this.activeId ? this.tabs.get(this.activeId) : undefined
  }

  // ------------------------------------------------------------ permission

  /** Ask the person in the pane toolbar. Resolves 'deny' on timeout, stop, cancel or window close. */
  ask(req: Omit<PanePrompt, 'id'>, ctx?: CallCtx): Promise<PermissionDecision> {
    if (this.disposed) return Promise.resolve('deny')
    this.show()
    return new Promise((resolve) => {
      const id = crypto.randomUUID()
      const settle = (d: PermissionDecision) => {
        const i = this.prompts.findIndex((p) => p.id === id)
        if (i < 0) return
        this.prompts.splice(i, 1)
        clearTimeout(timer)
        this.emitPrompts()
        if (ctx && !ctx.cancelled) ctx.notes.push(decisionNote(req, d))
        // kept for the team server until a call's result takes it (also an answer that came after its call ended, was
        // stopped or ran out of time: the next result carries it)
        if (d === 'always') this.pendingAlways.add(req.scope, req.host, this.owner)
        resolve(d)
      }
      const timer = setTimeout(() => settle('deny'), PROMPT_TIMEOUT_MS)
      if (this.prompts.length >= MAX_PROMPTS) {
        clearTimeout(timer)
        if (ctx && !ctx.cancelled) ctx.notes.push(`Too many questions were waiting for the user; ${req.host} was not opened.`)
        return resolve('deny')
      }
      const hint = req.scope === 'site' && this.repeatHint.record(ctx?.turnId)
      const keepSite = req.scope === 'site' ? siteToKeep(req.host) : null
      this.prompts.push({ id, ...req, ...(hint ? { hint } : {}), ...(keepSite ? { keepSite } : {}), settle, callId: ctx?.callId })
      this.emitPrompts()
    })
  }

  answer(id: string, decision: PermissionDecision) {
    this.prompts.find((p) => p.id === id)?.settle(decision)
  }

  /** The call the net guard should attribute a navigation to (the newest running one). */
  currentCall(): CallCtx | undefined {
    return [...this.calls.values()].filter((c) => !c.cancelled).at(-1)
  }

  get isDriving() {
    return this.driving > 0
  }

  /** Some tab holds a document the AI ran javascript_tool in (common/net-policy.ts). */
  get anyScripted(): boolean {
    for (const t of this.tabs.values()) if (t.scripted && !t.wc.isDestroyed()) return true
    return false
  }

  /**
   * Requests of this tab count as the AI's script: the AI ran javascript_tool in its document, or in a tab on the
   * same site (registrable domain: same-origin script, or document.domain, can reach it), or the tab is blank (inherits the origin of whoever opened it).
   */
  scriptedFor(tab: Tab, topUrl: string): boolean {
    if (tab.scripted) return true
    const site = siteKey(topUrl)
    for (const t of this.tabs.values()) {
      if (!t.scripted || t.wc.isDestroyed()) continue
      if (isBlankPage(topUrl) || sameSite(siteKey(t.wc.getURL()), site)) return true
    }
    return false
  }

  /** The result with the Always answers of the person signed in now that have not gone out yet (PendingAlways: each
   * rides exactly one result). */
  private takeAlways(r: BrowserResult): BrowserResult {
    return withAlways(r, this.pendingAlways.take(this.owner))
  }

  /** Who is signed in to the team page now (app-window.ts after its identity check). */
  setOwner(id: string | null) {
    this.owner = id
  }

  /** Record a decision for both the site and (when private) the office-network scope. */
  grant(scopes: SiteScope[], host: string, d: PermissionDecision, turnId?: string) {
    let changed = false
    // one Always is one saved entry (one row in the allowed-sites list, one Delete). A public host without a port keeps
    // the site its button named (siteToKeep, as the server does): it covers the host and its subdomains. A host with a
    // port keeps host:port (a site entry has no port and would allow its other ports); no site to keep: this host.
    for (const s of scopes) {
      const site = d === 'always' && s === 'site' && !scopes.includes('private') && !/:\d+$/.test(host) ? siteToKeep(host) : null
      changed = this.perms.grant(s, site ?? host, d, turnId) || changed
    }
    if (changed) this.host.onSavePermissions(this.perms.toJSON())
  }

  revokeSite(host: string) {
    if (this.perms.revoke(host)) this.host.onSavePermissions(this.perms.toJSON())
  }

  /**
   * The person's site-access setting (pane ⚙, or Settings > AI browser after the app's own confirmation): 'all' lets the
   * AI open public websites without asking. Refused (false) while the team does not allow 'all'.
   */
  setSiteAccess(v: SiteAccess): boolean {
    if (this.perms.setSiteAccess(v)) this.host.onSavePermissions(this.perms.toJSON())
    return this.perms.siteAccess === v
  }

  /** The team's policy from the team server (Admin > Team settings): off turns a saved 'all' back to 'ask'. */
  setTeamPolicy(allowAll: boolean) {
    if (this.perms.setTeamPolicy(allowAll)) this.host.onSavePermissions(this.perms.toJSON())
  }

  /** The person's "Allow all websites" for web reads from the team server (Me.user.webAllowAll): its change from on to
   * off turns this browser back to 'ask'; from off to on (the team allowing it) it opens every public site too. */
  setPersonPolicy(on: boolean) {
    if (this.perms.setPersonPolicy(on)) this.host.onSavePermissions(this.perms.toJSON())
  }

  /** What the pane's settings panel and Settings > AI browser show. */
  siteSettings(): SiteSettings {
    // the "Allow all websites" window (app-window.ts requestAllowAll) shows this version of the risk sentence: the team
    // page skips its own confirm only when it is the version the server asks for
    return { ...this.perms.settings(), riskVersion: WEB_ALLOW_ALL_WARNING_VERSION }
  }

  /** "Clear all" in the allowed-sites list: every saved site and office address of this team. */
  revokeAllSites() {
    if (this.perms.revokeAll()) this.host.onSavePermissions(this.perms.toJSON())
  }

  /** Off limits whatever anyone answers: team addresses, this computer, non-web schemes (common/browser-block.ts). */
  async forbidden(url: string): Promise<{ reason: BlockReason; host: string } | null> {
    const now = this.forbiddenNow(url)
    if (now) return now
    const u = new URL(url)
    return (await this.classifier.isLoopback(u.hostname)) ? { reason: 'loopback', host: u.host } : null
  }

  /** forbidden() without a DNS lookup: team addresses, this computer's names and literals, non-web schemes. */
  forbiddenNow(url: string): { reason: BlockReason; host: string } | null {
    const reason = blockedUrl(url, this.host.teamHosts())
    let host = ''
    try {
      host = new URL(url).host
    } catch {
      return { reason: 'scheme', host }
    }
    return reason ? { reason, host } : null
  }

  /** May the AI act on / open `url` in this call? Asks the person when not allowed yet. */
  private async permit(ctx: CallCtx, url: string, tool: string): Promise<void> {
    const scheme = url.split(':')[0].toLowerCase()
    // the tab's own blank page; data: pages are never opened for the AI (they would need no site permission).
    // The AI's own script never runs on a blank page: there is no site the person could allow or refuse, and the
    // script could still reach any server (security r3: blank tab + fetch('https://attacker/?d=...') with no prompt).
    if (isBlankPage(url)) {
      if (RUNS_AI_SCRIPT.has(tool)) throw new ToolError(`${tool} needs a web page: open one with navigate first (the user will be asked about that site).`)
      return
    }
    if (scheme !== 'http' && scheme !== 'https') throw new ToolError(`Only http(s) pages can be opened in the browser pane (${redactUrl(url).slice(0, 200)}).`)
    const blocked = await this.forbidden(url)
    if (blocked) {
      // refused before any page load: the person sees it in the log too, not only the AI in chat (UX review)
      this.activity('forbidden', blocked.host || redactUrl(url).slice(0, 100))
      throw new ToolError(blockedMessage(blocked.reason, blocked.host))
    }
    const host = siteKey(url)
    const hostname = new URL(url).hostname
    const isPrivate = (await this.classifier.classify(hostname)) === 'private'
    const siteOk = this.perms.isAllowed('site', host, ctx.turnId)
    const privateOk = !isPrivate || this.perms.isAllowed('private', host, ctx.turnId) || this.userHosts.has(host)
    if (siteOk && privateOk) return
    const scope: SiteScope = isPrivate && !privateOk ? 'private' : 'site'
    const d = await this.ask({ scope, host, url: redactUrl(url), tool }, ctx)
    if (ctx.cancelled) throw ctx.abort.signal.reason
    if (d === 'deny') {
      this.activity('denied', host)
      throw new ToolError(
        scope === 'private'
          ? `The user declined opening the office-network address ${host}. Do not try it again; tell the user what you could not do.`
          : `The user declined ${tool} on ${host}. Do not try that site again; tell the user what you could not do.`,
      )
    }
    this.grant(isPrivate ? ['site', 'private'] : ['site'], host, d, ctx.turnId)
  }

  // --------------------------------------------------------------- calls

  /** Server clock minus local clock, measured by the window from the team server's /api/health. */
  setClockOffset(ms: number) {
    this.clockOffsetMs = Number.isFinite(ms) ? Math.max(-7 * 86_400_000, Math.min(7 * 86_400_000, ms)) : 0
  }

  /** Run one browser.call. The same callId twice returns the first result. */
  run(call: BrowserCall): Promise<BrowserResult> {
    const prev = this.results.get(call.callId)
    if (prev) return prev.p
    const entry = { p: this.runOnce(call), settled: false, bytes: 0, at: Date.now() }
    this.results.set(call.callId, entry)
    void entry.p.then((r) => {
      entry.settled = true
      entry.at = Date.now()
      if (this.results.get(call.callId) !== entry) return
      entry.bytes = resultBytes(r)
      this.resultBytesKept += entry.bytes
      this.pruneResults()
    })
    this.pruneResults()
    return entry.p
  }

  /** Forget the oldest finished results beyond the count / size / age limits (running calls always stay). */
  private pruneResults() {
    const now = Date.now()
    for (const [id, e] of this.results) {
      if (this.results.size <= KEEP_RESULTS && this.resultBytesKept <= KEEP_RESULT_BYTES && now - e.at < KEEP_RESULT_MS) break
      if (!e.settled) continue
      this.results.delete(id)
      this.resultBytesKept -= e.bytes
    }
  }

  /** How many results are kept and their total size (tests and diagnostics). */
  keptResults(): { count: number; bytes: number } {
    return { count: this.results.size, bytes: this.resultBytesKept }
  }

  private async runOnce(call: BrowserCall): Promise<BrowserResult> {
    const remaining = call.deadline - (Date.now() + this.clockOffsetMs)
    if (remaining <= 0) return errorResult(call.callId, 'The browser call arrived after its deadline; nothing was done.')
    const parsed = parseBrowserToolInput(call.tool, call.args)
    if (!parsed.ok) return errorResult(call.callId, parsed.error)
    const ctx: CallCtx = { callId: call.callId, turnId: call.turnId, tool: call.tool, cancelled: false, abort: new AbortController(), notes: [] }
    // what the person already allowed on the team server for this call (their sites for good, an address its card or
    // their own message approved, office addresses): allowed for this answer here too, so the same site never asks twice
    this.perms.allowForTurn(call.turnId, call.sites ?? [], call.office ?? [])
    debug('start', call.tool, call.callId)
    this.calls.set(call.callId, ctx)
    this.driving++
    this.emit()
    // the server stops waiting at the deadline; stop working on it too
    const deadline = setTimeout(() => this.cancelCtx(ctx, 'The browser call took too long and was stopped.'), Math.min(remaining, MAX_CALL_MS))
    try {
      const aborted = new Promise<PaneResult>((resolve) =>
        ctx.abort.signal.addEventListener('abort', () => resolve(err(String((ctx.abort.signal.reason as Error)?.message ?? 'Stopped.'))), { once: true }),
      )
      const work = parsed.call.tool === 'browser_batch' ? this.batch(ctx, parsed.call.input) : this.single(ctx, parsed.call)
      const r = await Promise.race([work, aborted])
      debug('end', call.tool, call.callId, r.isError ? `error: ${(r.content[0] as { text?: string })?.text?.slice(0, 300)}` : 'ok')
      const result = toBrowserResult(call.callId, ctx.notes.length ? { ...r, content: [{ type: 'text', text: ctx.notes.join('\n') }, ...r.content] } : r)
      // a call that was stopped or ran out of time: its result does not reach the server, so its Always waits for the next
      return ctx.cancelled ? result : this.takeAlways(result)
    } finally {
      clearTimeout(deadline)
      this.calls.delete(call.callId)
      this.driving = Math.max(0, this.driving - 1)
      // the person drives again: their own file fields open the picker as usual
      if (this.driving === 0) this.stopIntercepting()
      this.emit()
    }
  }

  private async batch(ctx: CallCtx, input: BrowserToolInput['browser_batch']): Promise<PaneResult> {
    const { actions } = input
    if (actions.some((a) => a.name === 'browser_batch')) return err('browser_batch cannot be nested; list the sub-actions directly.')
    if (actions.some((a) => a.name === 'preview_start')) return err('preview_start is not batchable; call it on its own (or start the batch with navigate).')
    if (actions.some((a) => a.name === 'file_upload')) return err('file_upload is not batchable; call it on its own.')
    const content: PaneContent[] = []
    for (let i = 0; i < actions.length; i++) {
      if (ctx.cancelled) return { content: [...content, { type: 'text', text: 'Stopped.' }], isError: true }
      const a = actions[i]
      const sub = { ...a.input }
      if (input.save_to_disk && a.name === 'computer') sub.save_to_disk = true
      const p = parseBrowserToolInput(a.name, sub)
      const r = p.ok ? await this.single(ctx, p.call) : err(p.error)
      content.push({ type: 'text', text: `[${i + 1}/${actions.length}] ${a.name}${r.isError ? ' failed' : ''}:` }, ...r.content)
      if (r.isError) {
        content.push({ type: 'text', text: `Stopped at action ${i + 1}; the remaining ${actions.length - i - 1} were not run.` })
        return { content, isError: true }
      }
    }
    return { content, isError: false }
  }

  private async single(ctx: CallCtx, call: ParsedBrowserCall): Promise<PaneResult> {
    let tab: Tab | undefined
    try {
      if (call.tool !== 'tabs_context') this.show()
      tab = this.target(call)
      const kind = BROWSER_TOOLS[call.tool].kind
      if (tab?.popup && kind === 'mutates-tab') {
        throw new ToolError('That tab is a page-opened popup (often a sign-in window), which the AI may not drive, navigate, or close. Ask the user to finish or close it.')
      }
      let checkedSite: string | undefined
      if (tab && kind !== 'no-tab-target' && call.tool !== 'navigate' && !call.tool.startsWith('tabs_')) {
        const before = tab.wc.getURL()
        await this.permit(ctx, before, call.tool)
        if (tab.wc.getURL() !== before && siteKey(tab.wc.getURL()) !== siteKey(before)) {
          throw new ToolError(`Page navigated from ${siteKey(before)} to ${siteKey(tab.wc.getURL())} during the permission check; retry.`)
        }
        checkedSite = siteKey(before)
      }
      // while the AI drives, a file picker never opens over the person's screen (file_upload takes the one it opens)
      if (tab && kind === 'mutates-tab') await this.intercept(tab)
      const result = await this.exec(ctx, tab, call, checkedSite)
      // a page that moved to another site while it was read (or photographed) must not hand that site's content
      // to the AI without the person's permission
      if (tab && checkedSite !== undefined && returnsPageData(call) && !tab.wc.isDestroyed()) {
        const now = tab.wc.getURL()
        const site = siteKey(now)
        if (site !== checkedSite && now !== 'about:blank' && !this.perms.isAllowed('site', site, ctx.turnId)) {
          throw new ToolError(`The page moved to ${site || now.split(':')[0]} while ${call.tool} ran; nothing from it was returned. Run the tool again (the user will be asked about that site).`)
        }
      }
      if (tab && !tab.wc.isDestroyed()) await this.settle(tab, ctx.abort.signal)
      return result
    } catch (e) {
      return err(e instanceof ToolError ? e.message : `Error: ${String((e as Error).message ?? e).split('\n')[0]}`)
    }
  }

  /** The tab a call acts on: tabId, or the fronted tab. preview_start / navigate open the pane. */
  private target(call: ParsedBrowserCall): Tab | undefined {
    if (call.tool === 'tabs_context' || call.tool === 'tabs_create' || call.tool === 'preview_start' || call.tool === 'browser_batch') return undefined
    const tabId = (call.input as { tabId?: string }).tabId
    if (tabId !== undefined && tabId !== '') {
      const t = this.tabs.get(tabId)
      if (!t) throw new ToolError(`No browser pane tab ${tabId}. Call tabs_context for the open tabs.`)
      return t
    }
    const active = this.activeTab()
    if (active) return active
    if (call.tool === 'navigate') return undefined
    throw new ToolError("The browser pane isn't open. Open it with preview_start or navigate and a url.")
  }

  /** `checkedSite`: the site single() permitted for this call (file_upload puts files only into a page of that site) */
  private async exec(ctx: CallCtx, tab: Tab | undefined, call: ParsedBrowserCall, checkedSite?: string): Promise<PaneResult> {
    const need = () => {
      if (!tab) throw new ToolError("The browser pane isn't open. Open it with preview_start or navigate and a url.")
      return tab
    }
    switch (call.tool) {
      case 'preview_start': {
        const url = normalize(call.input.url)
        await this.permit(ctx, url, call.tool)
        const t = await this.createTab(undefined, true)
        const how = await this.load(t, url, ctx.abort.signal)
        return ok(`Opened ${t.wc.getURL()} in the browser pane — tabId ${t.id}. Title: ${t.wc.getTitle()}${BrowserPane.partialNote(how)}`)
      }
      case 'navigate': {
        const raw = call.input.url
        if (raw === 'back' || raw === 'forward') {
          const t = need()
          if (raw === 'back') t.wc.navigationHistory.goBack()
          else t.wc.navigationHistory.goForward()
          await this.settle(t, ctx.abort.signal)
          return ok(`Went ${raw}: ${t.wc.getURL()} — ${t.wc.getTitle()}`)
        }
        const url = normalize(raw)
        await this.permit(ctx, url, call.tool)
        const t = tab ?? (await this.createTab(undefined, true))
        t.forceLeave = Boolean(call.input.force)
        let how: LoadOutcome
        try {
          how = await this.load(t, url, ctx.abort.signal)
        } finally {
          t.forceLeave = false
        }
        return ok(`Navigated tab ${t.id} to ${t.wc.getURL()} — ${t.wc.getTitle()}${BrowserPane.partialNote(how)}`)
      }
      case 'tabs_context': {
        const tabs = [...this.tabs.values()].map((t) => ({ tabId: t.id, origin: originOf(t.wc.getURL()), isActive: t.id === this.activeId }))
        return ok(`${JSON.stringify({ browserOpen: this.tabs.size > 0, tabs }, null, 2)}\nThe browser pane is ${this.isOpen ? 'displayed' : 'hidden'}.`)
      }
      case 'tabs_create': {
        const t = await this.createTab(undefined, Boolean(call.input.foreground))
        return ok(`Created tab ${t.id}${call.input.foreground ? ' (fronted)' : ' in the background'}. Load a page into it with navigate and this tabId.`)
      }
      case 'tabs_select': {
        const t = need()
        this.selectTab(t.id)
        return ok(`Fronted tab ${t.id}.`)
      }
      case 'tabs_close': {
        const t = need()
        this.closeTab(t.id)
        return ok(`Closed tab ${t.id}.${this.tabs.size ? '' : ' The browser pane is closed.'}`)
      }
      case 'read_page': {
        const t = need()
        const i = call.input
        const r = await this.page(t, `tree(${JSON.stringify({ filter: i.filter === 'interactive' ? 'interactive' : 'all', depth: i.depth ?? 30, refId: i.ref_id, maxChars: i.max_chars ?? 50_000, hidden: i.include_hidden === true })})`)
        if (r.error) throw new ToolError(r.error)
        return ok(`${t.wc.getURL()} — ${t.wc.getTitle()}\n${r.text || '(no elements)'}`)
      }
      case 'find': {
        const t = need()
        const r = await this.page(t, `find(${JSON.stringify(call.input.query)})`)
        if (!r.matches.length) return ok(`No elements match "${call.input.query}". Try other words or read_page.`)
        return ok(`${r.matches.join('\n')}${r.more ? '\nMore than 20 matches; use a more specific query.' : ''}`)
      }
      case 'get_page_text': {
        const t = need()
        const max = call.input.max_chars ?? 50_000
        const text = String(await this.page(t, 'text()')).replace(/\n{3,}/g, '\n\n').trim()
        return ok(`${t.wc.getURL()} — ${t.wc.getTitle()}\n\n${text.length > max ? `${text.slice(0, max)}\n… (truncated)` : text || '(no text)'}`)
      }
      case 'form_input': {
        const t = need()
        const { ref, value } = call.input
        const r = await this.page(t, `setValue(${JSON.stringify(ref)}, ${JSON.stringify(value)})`)
        if (!r.ok) throw new ToolError(r.error)
        const secret = asSecret(r.secret)
        return ok(`Set ${ref}${r.name ? ` "${r.name}"` : ''} ${secret ? `: ${secretTyped(secret, String(value).length)}` : `to ${JSON.stringify(value)}`}`)
      }
      case 'javascript_tool': {
        const t = need()
        // logged every time, also on always-allowed sites (design tab 5): the pane's activity log, and the
        // "AI is using the browser" bar shows it while the AI drives
        this.activity('script', t.host)
        // from now on this document's requests to sites the person has not allowed are held back (net-guard.ts)
        t.scripted = true
        // replMode = DevTools console semantics: top-level await, last expression value
        const r: any = await this.cdp(t, 'Runtime.evaluate', { expression: call.input.text, replMode: true, awaitPromise: true, returnByValue: true, userGesture: true, timeout: 30_000 })
        if (r.exceptionDetails) return err(`Uncaught ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
        const v = r.result
        const out = v.type === 'undefined' ? 'undefined' : v.value !== undefined ? (typeof v.value === 'string' ? v.value : JSON.stringify(v.value, null, 2)) : (v.description ?? v.type)
        return ok(out.length > 20_000 ? `${out.slice(0, 20_000)}\n… (truncated)` : out)
      }
      case 'read_console_messages': {
        const t = need()
        const i = call.input
        let rows = t.console.filter((m) => m.host === t.host)
        if (i.onlyErrors) rows = rows.filter((m) => m.level === 'error')
        if (i.pattern) rows = rows.filter((m) => m.text.includes(i.pattern!))
        const shown = rows.slice(-Math.min(200, i.limit ?? 50))
        if (!shown.length) return ok(`No console messages${i.pattern ? ` containing "${i.pattern}"` : ''} on ${t.host || 'this page'}.`)
        return ok(shown.map((m) => `[${m.level}] ${m.text}`).join('\n'))
      }
      case 'read_network_requests': {
        const t = need()
        const i = call.input
        if (i.requestId) {
          const entry = t.network.get(i.requestId)
          if (!entry) throw new ToolError(`No request ${i.requestId} on this page.`)
          this.activity('network', t.host)
          const body: any = await this.cdp(t, 'Network.getResponseBody', { requestId: entry.id }).catch(() => null)
          if (!body) throw new ToolError(`The body of ${i.requestId} is not available (not finished, or evicted).`)
          const text = body.base64Encoded ? Buffer.from(body.body, 'base64').toString('utf8') : body.body
          return ok(`${entry.method} ${redactUrl(entry.url)} → ${entry.status ?? 'pending'}\n\n${text.length > 20_000 ? `${text.slice(0, 20_000)}\n… (truncated)` : text}`)
        }
        let rows = [...t.network.values()].map((r) => ({ ...r, url: redactUrl(r.url) }))
        if (i.urlPattern) rows = rows.filter((r) => r.url.includes(i.urlPattern!))
        const shown = rows.slice(-(i.limit ?? 50))
        if (!shown.length) return ok('No network requests recorded for this page.')
        return ok(shown.map((r) => `[${r.id}] ${r.method} ${r.url} → ${r.status ?? 'pending'} (${r.type})`).join('\n'))
      }
      case 'resize_window':
        return this.resize(need(), call.input)
      case 'computer':
        return this.computer(ctx, need(), call.input)
      case 'file_upload':
        return this.upload(ctx, need(), call.input, checkedSite)
      case 'browser_batch':
        return err('browser_batch cannot be nested.')
    }
  }

  /** Call a page-script helper (window.__claude.*) and return its value. */
  private async page(tab: Tab, call: string): Promise<any> {
    const has: any = await this.cdp(tab, 'Runtime.evaluate', { expression: 'Boolean(window.__claude)', returnByValue: true })
    if (!has.result?.value) await this.cdp(tab, 'Runtime.evaluate', { expression: this.pageScript })
    const r: any = await this.cdp(tab, 'Runtime.evaluate', { expression: `window.__claude.${call}`, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new ToolError(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result?.value
  }

  /** Secret-field checks in an isolated world (the page cannot swap these functions out). */
  private async check<T>(tab: Tab, expr: string): Promise<T> {
    return (await tab.wc.executeJavaScriptInIsolatedWorld(CHECK_WORLD, [{ code: `${PW_CHECK}.${expr}` }])) as T
  }

  /** The focused field is a password or payment-card field (its kind), or '' . */
  private async passwordFocused(tab: Tab): Promise<SecretField | ''> {
    const top = await this.check<{ pw: unknown; inFrame: boolean }>(tab, 'focused()').catch(() => ({ pw: '', inFrame: false }))
    if (asSecret(top.pw)) return asSecret(top.pw)
    if (!top.inFrame) return ''
    // focus is inside an iframe (card fields usually are: payment providers' frames): ask every subframe
    for (const f of tab.wc.mainFrame.framesInSubtree) {
      if (f === tab.wc.mainFrame) continue
      const r = (await f.executeJavaScript(`${PW_CHECK}.focused()`).catch(() => null)) as { pw?: unknown } | null
      if (asSecret(r?.pw)) return asSecret(r?.pw)
    }
    return ''
  }

  /** CSS viewport size, read in the isolated world (the page can redefine innerWidth in its own world). */
  private async viewport(tab: Tab): Promise<{ width: number; height: number }> {
    const v = (await tab.wc.executeJavaScriptInIsolatedWorld(CHECK_WORLD, [{ code: '[innerWidth, innerHeight]' }]).catch(() => null)) as unknown
    const sane = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 1 && n <= 16_384
    if (Array.isArray(v) && sane(v[0]) && sane(v[1])) return { width: Math.round(v[0]), height: Math.round(v[1]) }
    const b = tab.popup && !tab.popup.isDestroyed() ? tab.popup.getContentBounds() : tab.view.getBounds()
    return { width: Math.max(1, b.width), height: Math.max(1, b.height) }
  }

  private async screenshot(tab: Tab, region?: number[], scale = 1): Promise<{ text: string; data: string }> {
    const vp = await this.viewport(tab)
    // a zoom region is cut to the viewport (a huge region must not become a huge bitmap)
    const fit = (v: number, max: number) => Math.min(Math.max(0, Math.round(v)), Math.max(1, Math.round(max)))
    let rect: Rectangle | undefined
    if (region) {
      const x0 = fit(Math.min(region[0], region[2]), vp.width - 1)
      const y0 = fit(Math.min(region[1], region[3]), vp.height - 1)
      const x1 = fit(Math.max(region[0], region[2]), vp.width)
      const y1 = fit(Math.max(region[1], region[3]), vp.height)
      rect = { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) }
    }
    // a tab whose page did not open: nothing to photograph (drawing it would cover the panel's "did not open" line)
    if (!tab.drawn && !tab.popup && tab.failed) {
      throw new ToolError(`Nothing is on screen: the page ${tab.failed.url} did not open${tab.failed.why === 'stopped' ? ' (opening it was stopped)' : ''}. Do not keep trying; tell the user what failed and that they can open it themselves in their own browser.`)
    }
    // a blank tab is not drawn yet (layout): draw it for the picture
    if (!tab.drawn && !tab.popup) {
      this.drawTab(tab)
      await sleep(150)
    }
    let img = await bounded(tab.wc.capturePage(rect), CDP_WAIT_MS, `The screenshot did not come within ${CDP_WAIT_MS / 1000} seconds (the page may be frozen). Try read_page, or tell the user what you could not do.`)
    if (img.isEmpty()) throw new ToolError('The tab is not being drawn (it is in the background or the pane is hidden). Front it with tabs_select, or read it with read_page / get_page_text.')
    // screenshots in CSS pixels so coordinates match; zoom keeps device pixels for small text
    if (!rect) img = img.resize({ width: vp.width, height: vp.height })
    if (scale < 1) {
      const s = img.getSize()
      img = img.resize({ width: Math.max(1, Math.round(s.width * scale)), height: Math.max(1, Math.round(s.height * scale)) })
    }
    const size = rect ? `region (${region!.join(', ')}) magnified` : `viewport ${vp.width}x${vp.height}`
    const note = scale < 1 ? ` · image scaled to ${Math.round(scale * 100)}%; coordinates stay in the ${vp.width}x${vp.height} frame` : ''
    return { text: `Screenshot · ${size}${note}`, data: img.toJPEG(70).toString('base64') }
  }

  private async point(tab: Tab, input: BrowserToolInput['computer']): Promise<{ x: number; y: number; name?: string }> {
    if (input.ref) {
      const c = await this.page(tab, `center(${JSON.stringify(input.ref)})`)
      if (!c) throw new ToolError(`No element ${input.ref} on the page (it may have changed). Call read_page or find again.`)
      await sleep(50) // let scrollIntoView land
      return { x: c.x, y: c.y, name: c.name }
    }
    const c = input.coordinate
    if (!c) throw new ToolError(`${input.action} needs coordinate [x, y] or ref.`)
    return { x: c[0], y: c[1] }
  }

  private mouse(tab: Tab, type: string, x: number, y: number, extra: Record<string, unknown> = {}) {
    return this.cdp(tab, 'Input.dispatchMouseEvent', { type, x, y, ...extra })
  }

  private async click(tab: Tab, p: { x: number; y: number }, button: 'left' | 'right', clickCount: number, modifiers: number) {
    await this.mouse(tab, 'mouseMoved', p.x, p.y, { modifiers })
    for (let i = 1; i <= clickCount; i++) {
      await this.mouse(tab, 'mousePressed', p.x, p.y, { button, clickCount: i, modifiers, buttons: button === 'left' ? 1 : 2 })
      await this.mouse(tab, 'mouseReleased', p.x, p.y, { button, clickCount: i, modifiers })
    }
  }

  private async key(tab: Tab, combo: string) {
    const { def, modifiers, command } = parseKeyCombo(combo)
    const base = { key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, nativeVirtualKeyCode: def.keyCode, modifiers }
    await this.cdp(tab, 'Input.dispatchKeyEvent', {
      type: def.text ? 'keyDown' : 'rawKeyDown',
      ...base,
      ...(def.text ? { text: def.text, unmodifiedText: def.text } : {}),
      ...(command ? { commands: [command] } : {}),
    })
    await this.cdp(tab, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  }

  private async computer(ctx: CallCtx, tab: Tab, input: BrowserToolInput['computer']): Promise<PaneResult> {
    const action = input.action
    const modifiers = input.modifiers ? input.modifiers.split('+').reduce((m, k) => m | (MOD_BITS[k.trim().toLowerCase()] ?? 0), 0) : 0
    switch (action) {
      case 'screenshot':
      case 'zoom': {
        if (action === 'zoom' && !input.region) throw new ToolError('zoom needs region [x0, y0, x1, y1].')
        const s = await this.screenshot(tab, action === 'zoom' ? input.region : undefined, input.scale ?? 1)
        return ok(`${s.text}${input.save_to_disk ? '\nThe image is shown to the user in the chat.' : ''}`, [
          { type: 'image', data: s.data, mimeType: 'image/jpeg', ...(input.save_to_disk ? { share: true } : {}) },
        ])
      }
      case 'left_click':
      case 'right_click':
      case 'double_click':
      case 'triple_click': {
        const p = await this.point(tab, input)
        const count = action === 'double_click' ? 2 : action === 'triple_click' ? 3 : 1
        await this.click(tab, p, action === 'right_click' ? 'right' : 'left', count, modifiers)
        return ok(`${action.replace('_', ' ')} at (${Math.round(p.x)}, ${Math.round(p.y)})${p.name ? ` on "${p.name}"` : ''}`)
      }
      case 'hover': {
        const p = await this.point(tab, input)
        await this.mouse(tab, 'mouseMoved', p.x, p.y)
        return ok(`Hovered at (${Math.round(p.x)}, ${Math.round(p.y)})${p.name ? ` over "${p.name}"` : ''}`)
      }
      case 'type': {
        if (typeof input.text !== 'string') throw new ToolError('type needs text.')
        const secret = await this.passwordFocused(tab)
        await this.cdp(tab, 'Input.insertText', { text: input.text })
        return ok(secret ? `Typed ${secretTyped(secret, input.text.length)}` : `Typed ${JSON.stringify(input.text)}`)
      }
      case 'key': {
        const text = input.text?.trim()
        if (!text) throw new ToolError('key needs keys in text, e.g. "Enter" or "cmd+a".')
        const keys = text.split(/\s+/)
        if (keys.some((k) => /^(cmd|ctrl|meta|control)\+(=|-|0|\+)$/i.test(k))) throw new ToolError('Page zoom shortcuts are not supported; use the zoom action instead.')
        if (keys.length * (input.repeat ?? 1) > MAX_KEY_PRESSES) {
          throw new ToolError(`At most ${MAX_KEY_PRESSES} key presses per call (keys × repeat); use type for text.`)
        }
        for (const k of keys) parseKeyCombo(k) // throws on unknown keys before anything is pressed
        const repeat = input.repeat ?? 1
        for (let i = 0; i < repeat; i++) {
          for (const k of keys) {
            if (ctx.cancelled) throw new ToolError('Stopped.')
            await this.key(tab, k)
          }
        }
        return ok(`Pressed ${text}${repeat > 1 ? ` ×${repeat}` : ''}`)
      }
      case 'scroll': {
        const vp = await this.viewport(tab)
        const c = input.coordinate ?? [vp.width / 2, vp.height / 2]
        const ticks = input.scroll_amount ?? 3
        const dir = input.scroll_direction ?? 'down'
        const px = ticks * 100
        await this.mouse(tab, 'mouseWheel', c[0], c[1], { deltaX: dir === 'left' ? -px : dir === 'right' ? px : 0, deltaY: dir === 'up' ? -px : dir === 'down' ? px : 0 })
        await sleep(250, ctx.abort.signal)
        return ok(`Scrolled ${dir} ${ticks} ticks at (${Math.round(c[0])}, ${Math.round(c[1])})`)
      }
      case 'scroll_to': {
        if (!input.ref) throw new ToolError('scroll_to needs ref.')
        const p = await this.point(tab, input)
        return ok(`Scrolled ${input.ref} into view; it is now at (${Math.round(p.x)}, ${Math.round(p.y)}).`)
      }
      case 'left_click_drag': {
        const s = input.start_coordinate
        const e = input.coordinate
        if (!s || !e) throw new ToolError('left_click_drag needs start_coordinate and coordinate.')
        const from = { x: s[0], y: s[1] }
        const to = { x: e[0], y: e[1] }
        await this.mouse(tab, 'mouseMoved', from.x, from.y)
        await this.mouse(tab, 'mousePressed', from.x, from.y, { button: 'left', clickCount: 1, buttons: 1 })
        for (let i = 1; i <= 12; i++) {
          await this.mouse(tab, 'mouseMoved', from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12, { buttons: 1 })
        }
        await this.mouse(tab, 'mouseReleased', to.x, to.y, { button: 'left', clickCount: 1 })
        return ok(`Dragged from (${from.x}, ${from.y}) to (${to.x}, ${to.y})`)
      }
      case 'wait': {
        const sec = input.duration ?? 1
        await sleep(sec * 1000, ctx.abort.signal)
        return ok(`Waited ${sec}s`)
      }
    }
  }

  // ----------------------------------------------------------- file_upload

  private async intercept(tab: Tab) {
    if (tab.intercepting || tab.popup || tab.wc.isDestroyed()) return
    tab.intercepting = true
    await this.cdp(tab, 'Page.setInterceptFileChooserDialog', { enabled: true }).catch(() => { tab.intercepting = false })
    // the frames of other sites too (their own sessions)
    for (const sid of tab.frames ?? []) await tab.wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }, sid).catch(() => {})
  }

  private stopIntercepting() {
    for (const t of this.tabs.values()) {
      if (!t.intercepting) continue
      t.intercepting = false
      if (t.wc.isDestroyed()) continue
      void this.cdp(t, 'Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {})
      for (const sid of t.frames ?? []) void t.wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false }, sid).catch(() => {})
    }
  }

  /**
   * file_upload (docs/decisions/20261126-browser-file-upload.md): fetch each ticket from the team server through the
   * team page's session, check its size and sha256, write it to this computer's temp folder (common/upload-files.ts) and
   * put the files into the page: the file field behind the ref (hidden ones too), else the file picker the ref's click
   * opens (intercepted: no window opens), else a drop there. The site was allowed before this ran (single: permit).
   */
  private async upload(ctx: CallCtx, tab: Tab, input: BrowserToolInput['file_upload'], checkedSite: string | undefined): Promise<PaneResult> {
    const fetchTeam = this.host.fetchTeam
    if (!fetchTeam) throw new ToolError('This desktop app window cannot fetch team files. Ask the user to attach them in the page.')
    if (!input.ref && !input.coordinate) throw new ToolError('file_upload needs ref (or coordinate) of the file field, or of the button or area that opens the file picker. Find it with read_page or find.')
    if (input.ref && !(await this.page(tab, `describe(${JSON.stringify(input.ref)})`))) throw new ToolError(`No element ${input.ref} on the page (it may have changed). Call read_page or find again.`)
    // the site the person allowed for this call (single: permit), never one the tab moved to since
    if (checkedSite === undefined || siteKey(tab.wc.getURL()) !== checkedSite) throw new ToolError('The page moved to another site before the files came; nothing was attached. Take a screenshot and try again.')
    const site = checkedSite
    const got: { name: string; bytes: Uint8Array }[] = []
    for (const f of input.files) {
      if (ctx.cancelled) throw new ToolError('Stopped.')
      const gone = new ToolError(`"${f.name}" could not be fetched from the team server (the user can no longer send it, or the call took too long); nothing was attached. Call file_upload again.`)
      let res: Response
      try { res = await fetchTeam(`${BROWSER_UPLOAD_PATH}/${encodeURIComponent(f.ticket)}`, ctx.abort.signal) } catch { throw gone }
      if (!res.ok) throw gone
      const said = res.headers.get('content-length')
      if (said !== null && Number(said) !== f.size) throw new ToolError(`"${f.name}" did not arrive as the server sent it; nothing was attached. Call file_upload again.`)
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (bytes.length !== f.size || sha256Hex(bytes) !== f.sha256) throw new ToolError(`"${f.name}" did not arrive as the server sent it (its size or checksum differs); nothing was attached. Call file_upload again.`)
      got.push({ name: f.name, bytes })
    }
    if (tab.wc.isDestroyed() || siteKey(tab.wc.getURL()) !== site) throw new ToolError('The page moved to another site while the files came; nothing was attached. Take a screenshot and try again.')
    const paths = this.uploads.write(ctx.callId, tab.id, got)
    const names = got.map((f) => cleanUploadName(f.name))
    let done: UploadHow | null = null
    const tried: string[] = []
    try {
      for (const way of uploadOrder(input.how)) {
        if (ctx.cancelled) throw new ToolError('Stopped.')
        const r = await this.uploadBy(way, ctx, tab, input, paths, site)
        if (r === true) { done = way; break }
        tried.push(r)
      }
    } catch (e) {
      this.uploads.dropCall(ctx.callId)
      throw e
    }
    if (!done) {
      this.uploads.dropCall(ctx.callId)
      throw new ToolError(`Nothing was attached: ${tried.join('; ')}. Read the page again and give the ref of the file field or of the button that opens the file picker${input.how && input.how !== 'auto' ? ', or try without how' : ''}.`)
    }
    const n = paths.length
    const via = done === 'input' ? "through the page's file field" : done === 'chooser' ? 'through the file picker the click opened' : 'as a drop on that spot'
    const check = done === 'drop' ? ' A drop cannot be checked from here: take a screenshot to see whether the page took them.' : ' Take a screenshot to check they show in the page.'
    return ok(`Attached ${n} file${n === 1 ? '' : 's'} to ${site} (${names.join(', ')}) ${via}.${check} The page's own button sends them; sending still needs the user's OK.`)
  }

  /** One way of putting the files in: true when they are in, else why not (the next way is tried). Throws to stop. */
  private async uploadBy(way: UploadHow, ctx: CallCtx, tab: Tab, input: BrowserToolInput['file_upload'], paths: string[], site: string): Promise<true | string> {
    const n = paths.length
    /** right before the files go in: still the page of the site allowed for this call */
    const samePage = () => {
      if (tab.wc.isDestroyed() || siteKey(tab.wc.getURL()) !== site) throw new ToolError('The page moved to another site; nothing was attached. Take a screenshot and try again.')
    }
    let topOrigin = ''
    try { topOrigin = new URL(tab.wc.getURL()).origin } catch { topOrigin = '' }
    const otherFrame = 'Nothing was attached: that spot is inside a frame of another site embedded in the page (or a plug-in). Files are only attached to the page itself; ask the user to attach them there.'
    const oneFile = () => new ToolError(`That file field takes one file, and this call has ${n}. Attach one file per call (when the page offers a new field after each), or ask the user to attach the rest.`)
    const take = async (objectId: string): Promise<true | string> => {
      const info: any = await this.cdp(tab, 'Runtime.callFunctionOn', { objectId, functionDeclaration: 'function () { const d = this.ownerDocument; return { multiple: !!this.multiple, disabled: !!this.disabled, file: this.tagName === "INPUT" && String(this.type).toLowerCase() === "file", origin: d && d.defaultView ? d.defaultView.location.origin : "" } }', returnByValue: true })
      const v = info?.result?.value ?? {}
      // a field of this page's own origin only (never a frame's of another origin)
      if (!v.file || !topOrigin || v.origin !== topOrigin) throw new ToolError(otherFrame)
      if (v.disabled) return 'the file field is turned off on the page right now'
      if (!v.multiple && n > 1) throw oneFile()
      samePage()
      await this.cdp(tab, 'DOM.setFileInputFiles', { files: paths, objectId })
      const back: any = await this.cdp(tab, 'Runtime.callFunctionOn', { objectId, functionDeclaration: 'function () { return this.files ? this.files.length : -1 }', returnByValue: true })
      void this.cdp(tab, 'Runtime.releaseObject', { objectId }).catch(() => {})
      return back?.result?.value === n ? true : 'the file field did not take the files'
    }
    const at = async (): Promise<{ x: number; y: number }> => {
      if (input.ref) {
        const c = await this.page(tab, `center(${JSON.stringify(input.ref)})`)
        if (!c) throw new ToolError(`No element ${input.ref} on the page (it may have changed). Call read_page or find again.`)
        await sleep(50)
        return { x: c.x, y: c.y }
      }
      return { x: input.coordinate![0], y: input.coordinate![1] }
    }
    if (way === 'input') {
      const has: any = await this.cdp(tab, 'Runtime.evaluate', { expression: 'Boolean(window.__claude)', returnByValue: true })
      if (!has.result?.value) await this.cdp(tab, 'Runtime.evaluate', { expression: this.pageScript })
      const c = input.coordinate
      const expr = input.ref ? `window.__claude.uploadTarget(${JSON.stringify(input.ref)})` : `window.__claude.uploadTargetAt(${c![0]}, ${c![1]})`
      const r: any = await this.cdp(tab, 'Runtime.evaluate', { expression: expr, returnByValue: false })
      if (r.exceptionDetails || r.result?.subtype !== 'node' || !r.result.objectId) return 'no file field behind it'
      return take(r.result.objectId)
    }
    const p = await at()
    // a click or a drop goes to whatever frame is under the point: never one of another origin (security review of
    // #652: a drop on an allowed page reached an embedded attacker.test frame)
    const ownerAt = (mark: 'set' | 'same') => tab.wc.executeJavaScriptInIsolatedWorld(CHECK_WORLD, [{ code: `${POINT_OWNER}(${Number(p.x)}, ${Number(p.y)}, ${JSON.stringify(mark)})` }]).catch(() => 'frame')
    const owner = await ownerAt('set')
    if (owner !== 'ok' && owner !== 'none') throw new ToolError(otherFrame)
    if (owner === 'none') return 'nothing is at that spot'
    if (way === 'chooser') {
      await this.intercept(tab)
      if (!tab.intercepting) return 'file pickers cannot be taken over on this page'
      let timer: ReturnType<typeof setTimeout> | undefined
      const opened = new Promise<{ backendNodeId: number; mode: string; frameId: string; child: boolean } | null>((resolve) => {
        tab.chooser = resolve
        timer = setTimeout(() => resolve(null), CHOOSER_WAIT_MS)
        ctx.abort.signal.addEventListener('abort', () => resolve(null), { once: true })
      })
      try {
        await this.click(tab, p, 'left', 1, 0)
        const c = await opened
        if (!c) return 'its click opened no file picker'
        // the picker of this page's own document or a frame of the same origin, never another site's frame
        if (c.child || !(await this.sameOriginFrame(tab, c.frameId, topOrigin))) throw new ToolError(otherFrame)
        if (c.mode === 'selectSingle' && n > 1) throw oneFile()
        const node: any = await this.cdp(tab, 'DOM.resolveNode', { backendNodeId: c.backendNodeId })
        if (!node?.object?.objectId) return 'the file picker\'s field was gone'
        return take(node.object.objectId)
      } finally {
        clearTimeout(timer)
        tab.chooser = undefined
      }
    }
    samePage()
    const data = { items: [], files: paths, dragOperationsMask: 1 }
    for (const type of ['dragEnter', 'dragOver'] as const) await this.cdp(tab, 'Input.dispatchDragEvent', { type, x: p.x, y: p.y, data })
    // the page may move a frame under the point once the drag starts: the drop only onto the element checked above
    const still = await ownerAt('same')
    if (still !== 'ok') {
      await this.cdp(tab, 'Input.dispatchDragEvent', { type: 'dragCancel', x: p.x, y: p.y, data }).catch(() => {})
      throw new ToolError(still === 'moved' ? 'Nothing was attached: the page moved something under that spot while the files were being dropped. Take a screenshot and try again.' : otherFrame)
    }
    samePage()
    await this.cdp(tab, 'Input.dispatchDragEvent', { type: 'drop', x: p.x, y: p.y, data })
    return true
  }

  /** Is this frame of the tab's own process the top frame, or one of the top's origin? */
  private async sameOriginFrame(tab: Tab, frameId: string, topOrigin: string): Promise<boolean> {
    try {
      const { frameTree } = await this.cdp<{ frameTree: FrameNode }>(tab, 'Page.getFrameTree')
      if (frameTree.frame.id === frameId) return true
      const find = (n: FrameNode): FrameNode['frame'] | undefined => {
        for (const c of n.childFrames ?? []) { if (c.frame.id === frameId) return c.frame; const d = find(c); if (d) return d }
        return undefined
      }
      const f = find(frameTree)
      return !!f && !!topOrigin && (f.securityOrigin ?? '') === topOrigin
    } catch { return false }
  }

  private async resize(tab: Tab, input: BrowserToolInput['resize_window']): Promise<PaneResult> {
    const notes: string[] = []
    if (input.colorScheme) {
      await this.cdp(tab, 'Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: input.colorScheme }] })
      notes.push(`prefers-color-scheme: ${input.colorScheme}`)
    }
    let size: { width: number; height: number; mobile: boolean } | null | undefined
    if (input.preset) size = PRESETS[input.preset]
    else if (input.width !== undefined || input.height !== undefined) {
      if (!(input.width && input.height)) throw new ToolError('Custom sizes need both width and height.')
      size = { width: input.width, height: input.height, mobile: input.width < 768 }
    }
    if (size === null) {
      await this.cdp(tab, 'Emulation.clearDeviceMetricsOverride')
      await this.cdp(tab, 'Emulation.setTouchEmulationEnabled', { enabled: false })
      await this.cdp(tab, 'Emulation.setUserAgentOverride', { userAgent: tab.wc.session.getUserAgent() })
      notes.push('viewport back to the pane size')
    } else if (size) {
      await this.cdp(tab, 'Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 0, mobile: size.mobile })
      await this.cdp(tab, 'Emulation.setTouchEmulationEnabled', { enabled: size.mobile, maxTouchPoints: size.mobile ? 5 : 1 })
      if (size.mobile) await this.cdp(tab, 'Emulation.setUserAgentOverride', { userAgent: `${MOBILE_UA} ${IN_APP_BROWSER_UA_MARK}` })
      notes.push(`viewport ${size.width}x${size.height}${size.mobile ? ' (mobile device: touch + Android user agent; reload so load-time checks re-run)' : ''}`)
    }
    if (!notes.length) throw new ToolError('Pass a preset, width and height, or colorScheme.')
    return ok(`Tab ${tab.id}: ${notes.join('; ')}.`)
  }
}

/** Tools whose result carries what the page shows (text, tree, pixels, script values). */
function returnsPageData(call: ParsedBrowserCall): boolean {
  if (BROWSER_TOOLS[call.tool].kind === 'reads-tab' || call.tool === 'javascript_tool') return true
  return call.tool === 'computer' && (call.input.action === 'screenshot' || call.input.action === 'zoom')
}

/** The person's answer as the AI and the server log read it. */
function decisionNote(req: Omit<PanePrompt, 'id'>, d: PermissionDecision): string {
  const what = req.scope === 'private' ? `the office-network address ${req.host}` : req.host
  if (d === 'deny') return `The user declined ${what}.`
  return `The user allowed ${what} ${d === 'always' ? 'always (saved)' : 'for this turn'}.`
}

function normalize(url: string): string {
  const u = url.trim()
  if (!u) throw new ToolError('A url is required.')
  return /^[a-z][a-z0-9+.-]*:/i.test(u) && !/^[a-z0-9.-]+:\d+/i.test(u) ? u : `https://${u}`
}

function originOf(url: string): string {
  try {
    const u = new URL(url)
    return u.protocol.startsWith('http') ? u.origin : u.protocol.replace(':', '')
  } catch {
    return url
  }
}

function push(list: ConsoleEntry[], item: ConsoleEntry) {
  if (item.text.length > MAX_ENTRY_CHARS) item.text = `${item.text.slice(0, MAX_ENTRY_CHARS)}… (cut)`
  list.push(item)
  if (list.length > MAX_LOG) list.splice(0, list.length - MAX_LOG)
}
