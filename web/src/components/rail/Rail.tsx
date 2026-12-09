// The rail on computers (768 px and wider; docs/AGENTS/plan/20261112-1839-nav-rail.md §2.1): the team's logo on top
// (TeamMenu.tsx: its menu for every role: Switch team; Invite people and Admin for owners and admins), then five places, each an icon with its name under it, the pressed or hovered one lit as one block behind both (the owner, 2026-11-07: no icon
// without words): 트리나 · 대화 · 프로젝트 · 파일 · 알림, the order of the phone's tabs (프로젝트's mark: useProjectsMark.ts, the phone tab's too); my photo at the bottom (nav/AccountMenu.tsx:
// status, away, Settings, Sign out). A place opens what was open in it last in this browser tab (lib/rail.ts);
// the place already lit opens its start; 트리나 with its "?", pressed from another place, opens the first chat that
// waits on me. Each place's mark is railBadges.ts. Tab goes through the logo, the places and
// the photo in order; Up/Down/Home/End move between them too. The rail takes no shortcut of its own.
import { useGuestHidden } from '../GuestView'
import clsx from 'clsx'
import { Bell, Ellipsis, FolderOpen, MessageCircle, PanelLeftOpen, SquareKanban } from 'lucide-react'
import { useEffect, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useT } from '../../i18n'
import { useMe } from '../../store/session'
import { railItems, railLinkState, railTarget, useRailHere, useRailMemory, type RailItem } from '../../lib/rail'
import { useRoomsHidden } from '../../lib/teamChat'
import { isProjectRoom } from '../../lib/rooms'
import { aiName } from '../../lib/tabs'
import { useActivityCounts } from '../../store/inbox'
import { useChats } from '../../store/chats'
import { loadChatList } from '../../lib/chatListLoad'
import { useRooms } from '../../store/rooms'
import { useAttention, useWaitingChats } from '../../store/sessionMarkers'
import { AiTabIcon } from '../BottomTabs'
import { AccountMenu } from '../nav/AccountMenu'
import { TeamMenu } from '../TeamMenu'
import { Tooltip } from '../Tooltip'
import { activityMark, aiMark, chatsMark, type RailMark } from './railBadges'
import { useRailPanel } from './railPanel'
import { useProjectsMark } from './useProjectsMark'

/** `showList`: the panel is hidden by the person (below 1052 px): a button to bring it back */
export function Rail({ showList }: { showList: boolean }) {
  const t = useT()
  const current = useRailHere()
  // a guest: no 파일, no 프로젝트 without one, no 대화 for a guest in a project with none (components/GuestView.tsx)
  const guestHidden = useGuestHidden()
  const last = useRailMemory((s) => s.last)
  const attention = useAttention()
  // 트리나's mark counts the AI chats of the chat list: read it here, whichever place opens first (대화, 파일, 활동), not
  // only when 트리나's list mounts (QA: eight unseen answers showed no mark until 트리나 was visited)
  const chatsLoaded = useChats((s) => s.chatsLoaded)
  useEffect(() => {
    if (!chatsLoaded) void loadChatList().catch(() => {})
  }, [chatsLoaded])
  const rooms = useRooms((s) => s.rooms)
  const notices = useActivityCounts()
  const projects = useProjectsMark()
  // the team hides its chat rooms (lib/teamChat.ts): no 대화방 place; 더보기, where they are, carries their mark as a dot
  const roomsHidden = useRoomsHidden()
  const roomsMark = chatsMark(roomsHidden ? rooms.filter((r) => !isProjectRoom(r)) : rooms)
  const marks: Record<RailItem, RailMark> = { ai: aiMark(attention), chats: roomsMark, projects, files: null, activity: activityMark(notices.calls, notices.unread), more: roomsHidden && roomsMark ? { kind: 'dot' } : null }
  // 트리나 with its "?": the first chat that waits on me (not the one on screen), wherever it sits in the list, so it
  // never waits below the project groups (UX review S2); without one the place opens as any place does
  const waiting = useWaitingChats()
  const onScreen = /^\/c\/([^/]+)/.exec(useLocation().pathname)?.[1]
  // only from another place: the lit 트리나 opens its start, where the waiting row sits on top (never a loop between chats)
  const firstWaiting = marks.ai?.kind === 'ask' && current !== 'ai' ? waiting.find((c) => c.id !== onScreen) : undefined
  const label: Record<RailItem, string> = { ai: aiName(t), chats: t('tabs.chats'), projects: t('projects.title'), files: t('sidebar.files'), activity: t('inbox.title'), more: t('more.title') }
  const icon = (item: RailItem, lit: boolean): ReactNode =>
    item === 'ai' ? <AiTabIcon active={lit} /> : item === 'chats' ? <MessageCircle size={22} aria-hidden /> : item === 'projects' ? <SquareKanban size={22} aria-hidden /> : item === 'files' ? <FolderOpen size={22} aria-hidden /> : item === 'more' ? <Ellipsis size={22} aria-hidden /> : <Bell size={22} aria-hidden />
  // Up/Down/Home/End between the rail's stops, as an extra to Tab (no roving tabindex)
  // 파일 opens the person's own folder (lib/rail.ts railRoot)
  const meId = useMe()?.user.id ?? null
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-rail-stop]')]
    const i = stops.indexOf(document.activeElement as HTMLElement)
    if (i < 0) return
    e.preventDefault()
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? stops.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + stops.length) % stops.length
    stops[n]?.focus()
  }
  /** one place: its icon, its name under it and its mark */
  const place = (item: RailItem) => {
    const lit = item === current
    const to = item === 'ai' && firstWaiting ? `/c/${firstWaiting.id}` : railTarget(item, current, last, meId)
    return (
      <li key={item}>
        {/* 트리나's "?" says what it means on hover (QA 12-02 #76: an amber "?" with no words); the other places' names
            are on screen already, so their tip stays away */}
        <Tooltip label={item === 'ai' && marks.ai?.kind === 'ask' ? t('rail.aiWaiting', { ai: label.ai }) : label[item]}>
          <Link
            to={to}
            state={railLinkState(item)}
            aria-current={lit ? 'page' : undefined}
            className={clsx('flex w-full flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-micro leading-tight focus-visible:-outline-offset-2', lit ? 'bg-hover font-semibold text-ink' : 'text-muted hover:bg-hover hover:text-ink')}
            data-rail-stop=""
            data-testid={`rail-${item}`}
          >
            <span className="relative flex h-8 w-11 items-center justify-center">
              {icon(item, lit)}
              <Mark mark={marks[item]} item={item} />
            </span>
            {/* up to two lines, never an ellipsis: ja "プロジェクト", "アクティビティ" were cut (QA 2026-11-22 F15). It
                takes the item's side padding too (the lit block is behind it: 8 px more, so the lit item's
                bolder "Projects", "Activity" fit on one line, QA 12-03 NEW-B-1/2); a word too wide even then is
                hyphenated where the page's language allows before it is broken (break-words) */}
            <span className="-mx-1 line-clamp-2 self-stretch text-center leading-tight break-words hyphens-auto" data-testid="rail-label">{label[item]}</span>
            <MarkWords mark={marks[item]} item={item} />
          </Link>
        </Tooltip>
      </li>
    )
  }
  return (
    <nav aria-label={t('rail.label')} onKeyDown={onKey} className="flex h-full w-[clamp(72px,4.5rem,88px)] shrink-0 flex-col items-stretch border-r border-line bg-subtle" data-testid="rail">
      <TeamMenu />
      <ul className="mt-2 flex flex-col gap-1 px-1">
        {railItems(roomsHidden).filter((item) => !guestHidden.has(item)).map(place)}
      </ul>
      <div className="mt-auto flex flex-col items-center">
        {/* 더보기 (pages/More.tsx): at the bottom, over my photo; never a guest's */}
        {!guestHidden.has('more') && <ul className="mb-1 flex w-full flex-col px-1">{place('more')}</ul>}
        {showList && (
          <Tooltip label={t('rail.showList')}>
            <button type="button" aria-label={t('rail.showList')} onClick={() => useRailPanel.getState().setHidden(false)} className="mb-1 flex size-11 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink" data-rail-stop="" data-testid="rail-show-list">
              <PanelLeftOpen size={18} aria-hidden />
            </button>
          </Tooltip>
        )}
        <AccountMenu />
      </div>
    </nav>
  )
}

/** A place's mark at the top right of its icon, for the eyes only: MarkWords says it after the place's name ("대화, 안 읽은
 * 대화 1개", not the count before the name). */
function Mark({ mark, item }: { mark: RailMark; item: RailItem }) {
  if (!mark) return null
  const at = 'absolute -top-1 right-0'
  const testId = `rail-${item}-mark`
  if (mark.kind === 'ask')
    return (
      <span aria-hidden className={clsx(at, 'min-w-4 rounded-full bg-warn px-1 text-center text-nano leading-4 font-bold text-canvas')} data-testid={testId} data-mark="ask">
        ?
      </span>
    )
  if (mark.kind === 'dot') return <span aria-hidden className={clsx(at, 'right-1.5 size-2 rounded-full bg-accent')} data-testid={testId} data-mark="dot" />
  return (
    <span aria-hidden className={clsx(at, 'min-w-4 rounded-full bg-accent px-1 text-center text-nano leading-4 font-medium text-accent-ink')} data-testid={testId} data-mark="count" data-n={mark.n}>
      {mark.n > 99 ? '99+' : mark.n}
    </span>
  )
}

/** A place's mark in words for screen readers, after its name. */
function MarkWords({ mark, item }: { mark: RailMark; item: RailItem }) {
  const t = useT()
  if (!mark) return null
  const words =
    mark.kind === 'ask' ? (item === 'ai' ? t('rail.aiWaiting', { ai: aiName(t) }) : t('marker.card'))
    : mark.kind === 'dot' ? t('marker.new')
    : item === 'chats' ? t('rail.unreadRooms', { n: mark.n }) : item === 'projects' ? t('rail.unreadProjects', { n: mark.n }) : t('feed.callsUnread', { count: mark.n })
  return <span className="sr-only" data-testid={`rail-${item}-mark-words`}>, {words}</span>
}
