// App frame: on a computer the rail and its one list panel (components/rail/RailColumns.tsx; docs/DECISIONS.md
// "Computers: an icon rail with labels"), on a phone the tab bar (components/BottomTabs.tsx); the page, and the
// right-hand panel (artifact / file preview / browser), which is a full-screen sheet below 768 px. Also: connection
// banner, keyboard shortcuts, the new-version reload.
import clsx from 'clsx'
import { Loader2, ShieldAlert, WifiOff } from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { matchPath, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useReportLooking } from './LookingReporter'
import { PRODUCT } from '@mycel/shared'
import { useOverlayEntry } from '../lib/backCloses'
import { mayReloadNow } from '../lib/reload-guard'
import { setNavigator } from '../lib/nav'
import { closeSidePanel, escapeAction, expandable, getSidePanel, keepsFilePanel, openArtifact, panelExpandedNow, panelGuarded, setPanelExpanded, setSidePanel, typingOnPhone, usePanelExpanded, usePanelRefusals, useSidePanel } from '../lib/sidePanel'
import { useImageViewer } from '../lib/imageViewer'
import { newChatPath } from '../lib/newChat'
import { searchShortcut } from '../lib/searchKeys'
import { platform } from '../lib/pwa'
import { useT } from '../i18n'
import { useChats } from '../store/chats'
import { useMe } from '../store/session'
import { useAttention } from '../store/sessionMarkers'
import { useUi } from '../store/ui'
import OfficeUpdateBanner from './OfficeUpdateBanner'
import ManagedNoticesBanner from './ManagedNoticesBanner'
import ScheduleReviewBanner from './ScheduleReviewBanner'
import SearchDialog from './SearchDialog'
import { TeamInviteDialog } from './TeamMenu'
import { BottomTabs } from './BottomTabs'
import { PhoneTopBar } from './PhoneTopBar'
import { TrinaDrawer } from './phone/TrinaDrawer'
import { PhonePushAsk } from './settings/PushNotifications'
import { WebPushAsk } from './WebPushAsk'
import { useRoomsSync } from './rooms/useRoomsSync'
import { ChunkErrorBoundary } from './ChunkErrorBoundary'
import { DemoBar, useDemoInfo } from './demo/Demo'
import { DemoLimitDialog } from './demo/FreeRoam'
import { Spinner, useMediaQuery } from './ui'
import SidePanelFrame from './SidePanelFrame'
import { RailColumns } from './rail/RailColumns'
import { PANEL_ID } from './panels/PanelFrame'
const ArtifactPanel = lazy(() => import('./ArtifactPanel'))
const FilePanel = lazy(() => import('./FilePanel'))
const BrowserPanel = lazy(() => import('./BrowserPanel'))

export default function Layout() {
  const t = useT()
  // what this window shows, told to the server for the AI's looking_at tool (the one place that reports it)
  useReportLooking()
  const setSearchOpen = useUi((s) => s.setSearchOpen)
  const panel = useSidePanel()
  // "크게 보기" (lib/sidePanel.ts): the panel takes the page's place beside the rail; the page stays mounted, hidden
  const big = usePanelExpanded() && expandable(panel)
  // the image and file viewer (components/ImageViewer.tsx, over the whole window): the app under it is out of reach
  const viewerOpen = !!useImageViewer()
  const navigate = useNavigate()
  const location = useLocation()
  const autoOpen = useChats((s) => s.autoOpen)
  // the team chat rooms: the list (the 대화 panel, the rail's and the phone tab's count) stays loaded while the app is open
  useRoomsSync()

  // banners raised by the server (e.g. a changed team skill) open app addresses through the router
  useEffect(() => {
    setNavigator((to, o) => navigate(to, o))
    return () => setNavigator(null)
  }, [navigate])

  // keyboard: ⌘/Ctrl+K and ⌘/Ctrl+F search (lib/searchKeys.ts), ⌘/Ctrl+Shift+O new chat, Esc: a big side panel back
  // side by side, then closed
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      const ui = useUi.getState()
      const box = document.querySelector<HTMLElement>('[data-testid="search-palette"]')
      const panelNow = getSidePanel()
      const key = searchShortcut(e, {
        open: ui.searchOpen,
        // another dialog (the image and file viewer is one too): ⌘F is left alone. Not a room's thread or side chat drawn
        // as a sheet in a narrow window (pages/Room.tsx data-sheet): that is the conversation itself
        dialog: !!document.querySelector('[role="dialog"]:not([data-testid="search-palette"]):not([data-sheet])'),
        path: window.location.pathname,
        reading: panelNow?.kind === 'file' || panelNow?.kind === 'artifact',
        mac: platform() === 'mac' || platform() === 'ios',
      })
      if (key.do === 'open') {
        e.preventDefault()
        setSearchOpen(true, undefined, key.here)
      } else if (key.do === 'focus') {
        e.preventDefault()
        const input = box?.querySelector<HTMLInputElement>('input[role="combobox"]')
        input?.focus()
        input?.select()
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        navigate(newChatPath())
      } else if (e.key === 'Escape') {
        const step = escapeAction({ dialog: !!document.querySelector('[role="dialog"]'), expanded: panelExpandedNow() })
        if (step === 'side-by-side') setPanelExpanded(false)
        else if (step === 'close') closeSidePanel()
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [navigate, setSearchOpen])

  // the AI started writing an artifact in the chat on screen, or saved an intro deck, a promo video or a card news: open
  // it (Claude parity). A new chat's first answer (the welcome steps' intro deck) can start before its page is on
  // screen (the chat page loads lazily and the route changes in a transition), so the request waits for the chat to
  // show and is used once; moving to another chat drops it. Checking only when the event arrived lost it on slower
  // machines (e2e on a 2-vCPU Linux server). On a phone the panel is a full-screen sheet (closed by its ✕ or Esc): it
  // never covers a draft being written; the card under the answer opens it.
  useEffect(() => {
    if (!autoOpen) return
    if (location.pathname === `/c/${autoOpen.chatId}`) {
      // not over a file being edited with changes not saved (it would ask the person to discard them unasked)
      if (!typingOnPhone() && !panelGuarded()) openArtifact(autoOpen.chatId, autoOpen.key)
      useChats.setState({ autoOpen: null })
    } else if (location.pathname.startsWith('/c/')) useChats.setState({ autoOpen: null })
  }, [autoOpen, location.pathname])

  // a file panel belongs to the page it was opened on (fileFrom: that page's address)
  const fileFrom = useRef<{ key: number; path: string } | null>(null)
  useEffect(() => {
    if (panel?.kind !== 'file') fileFrom.current = null
    else if (fileFrom.current?.key !== panel.key) fileFrom.current = { key: panel.key, path: location.pathname }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel])

  // a chat's artifact panel doesn't belong to another chat; a file panel stays only on its own page, on the Files page
  // (open in folder, a file link) and in the chat a new-chat page's first message opens: not in another or a new chat
  useEffect(() => {
    if (panel?.kind === 'artifact' && location.pathname !== `/c/${panel.chatId}`) setSidePanel(null)
    const from = fileFrom.current
    if (panel?.kind === 'file' && from && from.path !== location.pathname) {
      if (keepsFilePanel(from.path, location.pathname)) from.path = location.pathname
      else setSidePanel(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname])

  // phones: Back closes a full-screen side panel (file preview, artifact, browser), and only then leaves the page (QA
  // TC-141, lib/backCloses.ts). A panel kept across a move (open in folder) holds a new entry on the new page
  const phone = !useMediaQuery('(min-width: 768px)')
  // a computer: the rail and its list panel; a phone: the tab bar
  const rail = !phone
  // whether the rail's list panel shows (RailColumns sets it while the rail is on): the skip link "목록으로" goes there
  const [listShown, setListShown] = useState(false)
  // a phone's panel makes the page inert, which takes the focus from what opened it: it goes back there when the panel
  // closes (when nothing else took it meanwhile). The last focus inside the page is kept as it moves.
  const covered = phone && !!panel
  const lastFocus = useRef<HTMLElement | null>(null)
  const wasCovered = useRef(false)
  useLayoutEffect(() => {
    const was = wasCovered.current
    wasCovered.current = covered
    if (covered || !was) return
    const back = lastFocus.current
    if (back?.isConnected && (document.activeElement === document.body || !document.activeElement)) back.focus({ preventScroll: true })
  }, [covered])
  // `refusals`: after a Back that was answered No the entry was used up, so a new one is held
  const refusals = usePanelRefusals()
  useOverlayEntry(!!panel, closeSidePanel, { at: `${location.key}:${refusals}` })
  // any move (the rail's 파일, a folder link, a link to the page already open): side by side again, so the page
  // shows beside a panel it keeps. The image viewer's own history entry is not a move (lib/imageViewer.ts)
  useEffect(() => setPanelExpanded(false), [location.key])

  // the page part that could not load (ChunkErrorBoundary onFailed), by its address: the phone's bars show there
  const [failedAt, setFailedAt] = useState<string | null>(null)
  const pageFailed = failedAt === location.pathname

  // the app is exactly the window: only the areas inside it scroll (index.css html.app-shell)
  useEffect(() => {
    document.documentElement.classList.add('app-shell')
    return () => document.documentElement.classList.remove('app-shell')
  }, [])

  return (
    <div className="flex h-full min-h-0 flex-col" inert={viewerOpen || undefined} aria-hidden={viewerOpen || undefined} data-testid="app-layout">
      {/* a big side panel hides the page: the panel is what there is to skip to */}
      <a href={big ? '#side-panel' : '#main'} className="sr-only-focusable absolute top-2 left-2 z-[70] rounded bg-surface px-3 py-2 text-sm shadow">
        {t('a11y.skip')}
      </a>
      {rail && listShown && (
        <a href={`#${PANEL_ID}`} className="sr-only-focusable absolute top-2 left-2 z-[70] rounded bg-surface px-3 py-2 text-sm shadow" data-testid="skip-list">
          {t('rail.skipList')}
        </a>
      )}
      <DemoOrDevBanner />
      <ConnectionBanner />
      <OfficeUpdateBanner />
      <ManagedNoticesBanner />
      <ScheduleReviewBanner />
      <div className="flex min-h-0 flex-1">
        {/* a computer: the rail and its list panel (a phone has the tab bar at the bottom instead) */}
        {rail && <RailColumns onList={setListShown} />}
        {/* phones: a side panel (a file's preview, an artifact, the browser) is a full-screen sheet over the page, and the
            page behind it is out of reach (no tap, scroll or focus goes there) until it closes */}
        <main id="main" tabIndex={-1} onFocus={(e) => { if (e.target instanceof HTMLElement) lastFocus.current = e.target }} inert={covered || undefined} aria-hidden={covered || undefined} className={clsx('flex min-w-0 flex-1 flex-col outline-none', big && 'md:hidden')}>
          {/* a web browser not asked about notifications yet: one line, here on a computer (components/WebPushAsk.tsx) */}
          <WebPushAsk at="top" />
          {/* phones: where you are and one action at most (components/PhoneTopBar.tsx); not in a room or an AI chat */}
          <PhoneTopBar pageFailed={pageFailed} />
          <div className="min-h-0 flex-1">
            {/* a page that cannot be loaded after a server update: here, with the rail still there (another page resets it);
                on a phone the top bar and the tab bar come back while it failed (a room's own header never came) */}
            <ChunkErrorBoundary resetKey={location.pathname} onFailed={(f) => setFailedAt(f ? location.pathname : null)}>
              <Outlet />
            </ChunkErrorBoundary>
          </div>
          {/* the phone app's own question before the OS prompt (only while the OS has not been asked); a phone browser's
              line, above the tab bar */}
          <PhonePushAsk />
          <WebPushAsk at="bottom" />
          {/* phones: 트리나 · 대화 · 파일 · 나 (gone inside a room or an AI chat, whose message box needs the bottom) */}
          <BottomTabs pageFailed={pageFailed} />
          {/* phones: the 트리나 tab's ☰ drawer (the AI's history) */}
          <TrinaDrawer />
        </main>
        {panel && (
          // beside an open thread (a file a reply links to) the panel leaves the room and the thread their minimums
          <SidePanelFrame besideThread={!!(matchPath('/rooms/:roomId/t/:messageId', location.pathname) || matchPath('/c/:chatId/t/:messageId', location.pathname))} expanded={big}>
            <ChunkErrorBoundary resetKey={panel.kind === 'file' ? `file:${panel.key}` : panel.kind === 'artifact' ? `artifact:${panel.chatId}:${panel.artifactKey}:${panel.versionId ?? ''}` : panel.kind}>
              <Suspense fallback={<Spinner className="p-6" />}>
                {panel.kind === 'artifact' && <ArtifactPanel chatId={panel.chatId} artifactKey={panel.artifactKey} versionId={panel.versionId} onClose={closeSidePanel} />}
                {panel.kind === 'file' && <FilePanel key={panel.key} file={panel.file} onClose={closeSidePanel} />}
                {panel.kind === 'browser' && <BrowserPanel onClose={closeSidePanel} />}
              </Suspense>
            </ChunkErrorBoundary>
          </SidePanelFrame>
        )}
      </div>
      <SearchDialog />
      {/* "Invite people" from the team menu or ⌘K (TeamMenu.tsx): one dialog for the window */}
      <TeamInviteDialog />
      {/* a free-roam demo at its limit (components/demo/FreeRoam.tsx): one dialog for the window */}
      <DemoLimitDialog />
      <UpdateWatcher />
      <AttentionTitle />
    </div>
  )
}

/** A demo server (`bun run demo:company`) shows the demo bar instead of the development-mode banner: one strip, and the
 * banner's words are in the bar's sheet (components/demo/Demo.tsx). */
function DemoOrDevBanner() {
  const { info } = useDemoInfo()
  return info ? <DemoBar /> : <DevModeBanner />
}

/**
 * Tab 5 "개발 모드 배너": a server in DEV mode runs the engines as the signed-in Mac user, without the engine account,
 * firewall or sandbox. Everyone sees it on every screen and it cannot be closed.
 */
function DevModeBanner() {
  const t = useT()
  const dev = useMe()?.server.dev
  if (!dev) return null
  return (
    <div role="note" className="flex items-center justify-center gap-2 bg-warn-soft px-3 py-1 text-center text-xs font-medium text-warn" data-testid="dev-banner">
      <ShieldAlert size={14} className="shrink-0" aria-hidden />
      {t('dev.banner')}
    </div>
  )
}

/** "다시 연결하는 중…" while the socket is down; after 30 s "지금 연결이 안 돼요. 계속 다시 연결하고 있어요…" (answers on
 * screen stay). The one place that says it: a list that could not be read meanwhile waits quietly under it
 * (components/LoadError.tsx). The neutral surface, not amber or red: a dropped connection usually passes by itself, and
 * there is nothing to fix on this screen (docs/DECISIONS.md "How we show errors"). */
function ConnectionBanner() {
  const t = useT()
  const conn = useUi((s) => s.conn)
  if (conn !== 'reconnecting' && conn !== 'offline') return null
  const offline = conn === 'offline'
  return (
    <div role="status" className="flex items-center justify-center gap-2 border-b border-line bg-subtle px-3 py-1.5 text-center text-xs font-medium text-muted" data-testid="conn-banner" data-state={conn}>
      {offline ? <WifiOff size={14} className="shrink-0" aria-hidden /> : <Loader2 size={14} className="shrink-0 animate-spin" aria-hidden />}
      {offline ? t('conn.offline') : t('conn.reconnecting')}
    </div>
  )
}

/**
 * Session markers (docs/DECISIONS.md "Session markers"): while the tab is hidden its title starts with "(n) ", n = the
 * AI chats showing "?" or a new answer (each once) plus, for each room that wants me, its unread messages (at least 1)
 * when it is set to every message, else 1 (shared/src/api/attention.ts attentionCount;
 * docs/decisions/20261120-push-every-message.md): the same number as the dock badge and the phone icon.
 */
export function AttentionTitle() {
  const { n: count } = useAttention()
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden)
  useEffect(() => {
    const h = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', h)
    return () => document.removeEventListener('visibilitychange', h)
  }, [])
  const n = hidden ? count : 0
  useEffect(() => {
    document.title = n > 0 ? `(${n}) ${PRODUCT.displayName}` : PRODUCT.displayName
  }, [n])
  return null
}

/** After the server reports a new version: reload by itself once nothing would be lost and the server can be reached
 * (lib/reload-guard.ts; checked every 60 s). */
function UpdateWatcher() {
  const ready = useUi((s) => s.updateReady)
  useEffect(() => {
    if (!ready) return
    const timer = setInterval(() => {
      if (mayReloadNow()) location.reload()
    }, 60_000)
    return () => clearInterval(timer)
  }, [ready])
  return null
}
