// 더보기 (docs/decisions/20261209-simple-member-ui.md, plan docs/AGENTS/plan/20261209-0655-simple-member-ui.md Phase 1a):
// the places a member rarely needs, in one list. On a computer it is the rail's last place and this panel beside it; on
// a phone the photo in each tab's top bar opens it as a page (pages/More.tsx), with Settings and Sign out under it.
// Its rows: 대화방 · DM (only while the team hides its chat rooms, lib/teamChat.ts: they are not in the rail then),
// 예약 작업 and 스킬 (never a guest's; no scheduled tasks in a free-roam demo), and in the desktop app "Claude Code에서
// 이어하기" (the recent Claude Code sessions of this computer, which left Home: pages/More.tsx). While a room is on screen
// (an old /rooms/<id> link, a notice) and the rooms are hidden, every room of mine is listed under the rows
// (panels/RoomsByKind.tsx), as the 대화방 panel would list them.
import clsx from 'clsx'
import { BookMarked, CalendarClock, Hash, SquareTerminal } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { useT } from '../../i18n'
import { desktop } from '../../lib/desktop'
import { isGuestMe } from '../../lib/guests'
import { badgeText, isProjectRoom } from '../../lib/rooms'
import { useRoomsHidden } from '../../lib/teamChat'
import { useFreeRoam } from '../../store/demo'
import { useRooms } from '../../store/rooms'
import { useMe } from '../../store/session'
import { useSkillsWaiting } from '../../store/skillsWaiting'
import { CountPill } from '../CountPill'
import { ListRow } from '../list/List'
import { unreadRooms } from '../rail/railBadges'
import { PanelFrame, panelRowActive } from './PanelFrame'
import { RoomsByKind } from './RoomsByKind'

/** The desktop app can list this computer's Claude Code sessions (the bridge has the method). */
export const claudeSessionsHere = (): boolean => !!desktop()?.terminalChat?.recentClaudeSessions

export interface MoreRow {
  id: 'rooms' | 'scheduled' | 'skills' | 'claude'
  to: string
  label: string
  icon: ReactNode
  /** a count on the row's end, with its words for screen readers */
  count?: { n: number; label: string }
  testId: string
}

/** 더보기's rows for this person, in order (see the top of this file). `computer`: the desktop app's row may show. */
export function useMoreRows(computer: boolean): MoreRow[] {
  const t = useT()
  const guest = isGuestMe(useMe())
  const hidden = useRoomsHidden()
  const freeRoam = useFreeRoam()
  const waiting = useSkillsWaiting(!guest)
  // (general rooms and DMs: a project's own room counts on 프로젝트, where it opens from)
  const unread = useRooms((s) => (hidden ? unreadRooms(s.rooms.filter((r) => !isProjectRoom(r))) : 0))
  // (the rooms' list, for the row's count, read once where no other place read it: a phone's 더보기)
  const loaded = useRooms((s) => s.loaded)
  useEffect(() => { if (hidden && !loaded && !guest) void useRooms.getState().loadRooms().catch(() => {}) }, [hidden, loaded, guest])
  if (guest) return []
  const rows: MoreRow[] = []
  if (hidden) rows.push({ id: 'rooms', to: '/rooms', label: t('more.rooms'), icon: <Hash size={16} aria-hidden />, ...(unread > 0 ? { count: { n: unread, label: t('rail.unreadRooms', { n: unread }) } } : {}), testId: 'more-rooms' })
  if (!freeRoam) rows.push({ id: 'scheduled', to: '/scheduled', label: t('sidebar.scheduled'), icon: <CalendarClock size={16} aria-hidden />, testId: 'nav-scheduled' })
  rows.push({ id: 'skills', to: '/skills', label: t('more.skills'), icon: <BookMarked size={16} aria-hidden />, ...(waiting > 0 ? { count: { n: waiting, label: t('skills.waitingReview', { n: waiting }) } } : {}), testId: 'nav-skills' })
  if (computer && claudeSessionsHere()) rows.push({ id: 'claude', to: '/more', label: t('claudeSession.homeTitle'), icon: <SquareTerminal size={16} aria-hidden />, testId: 'more-claude' })
  return rows
}

const countOf = (r: MoreRow) => (r.count ? <CountPill text={badgeText(r.count.n)} label={r.count.label} className="ml-auto" testId={`${r.testId}-count`} /> : null)

/** The computer's panel beside the rail. */
export function MorePanel() {
  const t = useT()
  const rows = useMoreRows(true)
  const hidden = useRoomsHidden()
  const { pathname } = useLocation()
  const inRooms = pathname === '/rooms' || pathname.startsWith('/rooms/')
  return (
    <PanelFrame
      title={t('more.title')}
      testId="more-panel"
      top={
        <>
          {rows.map((r) => (
            // 대화방 · DM stays lit on any room's page; the others on their own pages; Claude Code only on /more itself
            <NavLink key={r.id} to={r.to} end={r.id === 'claude'} className={({ isActive }) => clsx(panelRowActive({ isActive: isActive || (r.id === 'rooms' && inRooms) }))} data-testid={r.testId}>
              <span className="text-muted">{r.icon}</span> <span className="truncate">{r.label}</span>
              {countOf(r)}
            </NavLink>
          ))}
          {hidden && <p className="px-3 pt-2 text-xs text-muted text-pretty" data-testid="more-rooms-hint">{t('more.roomsHint')}</p>}
        </>
      }
    >
      {hidden && inRooms ? <RoomsByKind /> : null}
    </PanelFrame>
  )
}

/** The phone's rows (pages/More.tsx), in the lists' look (components/list/List.tsx). */
export function MoreList({ onNavigate }: { onNavigate?: () => void }) {
  const rows = useMoreRows(false)
  const { pathname } = useLocation()
  return (
    <ul data-testid="more-list">
      {rows.map((r) => (
        <ListRow key={r.id} to={r.to} selected={pathname === r.to} onClick={onNavigate} icon={r.icon} name={r.label} end={countOf(r) ?? undefined} testId={r.testId} />
      ))}
    </ul>
  )
}
