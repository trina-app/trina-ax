// The phone tab bar (below 768 px; Layout.tsx, and the Settings dialog; docs/decisions/20261201-phone-activity-tab.md,
// docs/decisions/20261209-simple-member-ui.md; the order since docs/decisions/20261210-rail-order.md): 트리나 (the AI:
// its list first, a new chat behind its button), 대화방 (rooms, DMs and group chats; only while the team shows its rooms,
// lib/teamChat.ts), 프로젝트 (every project, panels/ProjectsPanel.tsx), 드라이브 (the team folder's places) and 알림 (every notice, pages/Activity.tsx; 활동 before
// docs/decisions/20261209-simple-member-ui-2.md): the computer rail's places in
// its order (lib/rail.ts). There is no 더보기 (docs/decisions/20261210-remove-more-menu.md). 나 is no tab: the person's
// photo at the right of each tab's own top bar opens it (MeButton.tsx). lib/tabs.ts says which tab an address belongs
// to and which one the app opens on. A hairline above, no frame; the tab on show in ink and medium weight. Each label
// takes at most two lines (a long word may break), cut with "…" after the second when a language's words do not fit a
// fifth of a narrow phone at a large text size. Each unread thing counted once (QA TC-256): on 대화 the rail's own mark
// (rail/railBadges.ts chatsMark: the rooms' part of the app icon's number, shared roomsCount: each unread message of a
// DM or group chat, 1 for a channel that mentions me; the same number the computer shows), on
// 프로젝트 the rail's own mark (rail/useProjectsMark.ts: how many projects have an unread mention of me or unread
// messages), on 알림 the rail's own mark (rail/railBadges.ts activityMark: a number for what calls me, else a dot for any
// unread notice), on 트리나 the AI
// chats' mark (a dot, amber while a chat waits on me, else the accent for a new answer: store/sessionMarkers.ts; a "?"
// before, phone review 12-11). Not
// shown inside a conversation (a room, an AI chat): their message box needs the bottom. 트리나's icon is Trina's own
// star (TrinaStar, as the room header's ✦, the AI's face in rooms and the rail's 트리나) where the product is named
// after its AI, in its own orange (the owner, 2026-11-12: "AI 아이콘은 색넣는게 좋지 않을까?"), dimmed while another tab
// is on show so the bar still marks where you are; the sparkle in the core edition, in the tab's colours (as
// rooms/AiFace.tsx). The star is thin (it fills about 4/5 of its box), so it is drawn 26 px to read as big as the 22 px
// icons, overhanging its 22 px slot so the bar keeps its height (the owner, 2026-11-12: "모바일에서는 트리나 아이콘이 달라서
// 좀 헷갈리는듯").
// A tap never adds a history entry (lib/screenHistory.ts switchTab): another tab puts its own stack back where it was
// left, the tab on show goes back to its root, so the phone's Back never walks from one tab into another. The tab
// marked is the stack's: 나 opened from 알림's photo (and its pages) keeps 알림 marked; 나 opened from outside (a link, a
// notification) marks none.
import { useGuestHidden } from './GuestView'
import clsx from 'clsx'
import { Bell, FolderOpen, MessageCircle, Sparkles, SquareKanban } from 'lucide-react'
import { useEffect, type MouseEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { PRODUCT_NAMED_AFTER_AI } from '@mycel/shared/api'
import { useT } from '../i18n'
import { useRealPath } from '../lib/realPath'
import { useRoomsHidden } from '../lib/teamChat'
import { badgeText } from '../lib/rooms'
import { settleOpened, stackNow, switchTab } from '../lib/screenHistory'
import { aiName, hidesTabs, tabOf, TAB_ROOT, type Tab } from '../lib/tabs'
import { useChats } from '../store/chats'
import { loadChatList } from '../lib/chatListLoad'
import { useActivityCounts } from '../store/inbox'
import { useAttention } from '../store/sessionMarkers'
import { useRooms } from '../store/rooms'
import { useMe } from '../store/session'
import { activityMark, chatsMark } from './rail/railBadges'
import { useProjectsMark } from './rail/useProjectsMark'
import { TrinaStar } from './TrinaStar'

/** 트리나's tab icon (see the top of this file); `active`: its tab is on show; `named`: this build's
 * PRODUCT_NAMED_AFTER_AI, a prop for the tests */
export function AiTabIcon({ active = false, named = PRODUCT_NAMED_AFTER_AI }: { active?: boolean; named?: boolean }) {
  return named ? <TrinaStar size={26} className={clsx('-m-0.5', !active && 'opacity-55')} /> : <Sparkles size={22} aria-hidden />
}

/** `pageFailed`: the page's part could not load (Layout's ChunkErrorBoundary): the bar shows in a room or an AI chat
 * too, whose message box would otherwise have the bottom. */
export function BottomTabs({ pageFailed = false }: { pageFailed?: boolean } = {}) {
  const t = useT()
  // under the Settings dialog the page below it is what the router shows; the bar marks "나" by the real address
  const path = useRealPath()
  // 대화's mark is the rail's (one function, so the phone and the computer never show two numbers); a room I hid counts
  // nowhere (docs/DECISIONS.md "대화 숨기기": what is for me brings it back first)
  const rooms = useRooms((s) => s.rooms)
  const chats = chatsMark(rooms)
  // 프로젝트's mark is the rail's too (rail/useProjectsMark.ts): projects with an unread mention of me or unread messages
  const projects = useProjectsMark()
  // 알림: the number of what calls me, else a dot for any unread notice (the rail's mark too; docs/decisions/20261209-simple-member-ui-2.md)
  const counts = useActivityCounts()
  const notices = activityMark(counts.calls, counts.unread)
  const user = useMe()?.user.id ?? ''
  const attention = useAttention()
  // a guest: no 파일, no 프로젝트 without one, no 대화 for a guest in a project with none (components/GuestView.tsx)
  const guestHidden = useGuestHidden()
  // the team hides its chat rooms (lib/teamChat.ts): no 대화방 tab (a DM or a mention comes to 알림)
  const roomsHidden = useRoomsHidden()
  // 트리나's mark counts the AI chats of the chat list: read it whichever tab opens first, as the rail does
  const chatsLoaded = useChats((s) => s.chatsLoaded)
  useEffect(() => {
    if (!chatsLoaded) void loadChatList().catch(() => {})
  }, [chatsLoaded])
  // the signed-in app shows its first entry: one opened from outside gets its parents put under it
  useEffect(() => settleOpened(), [])
  if (hidesTabs(path) && !pageFailed) return null
  const current = stackNow()?.tab ?? tabOf(path)
  const go = (tab: Tab) => (e: MouseEvent<HTMLAnchorElement>) => {
    // a new browser tab or window (a modified click) is the link's own
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    if (switchTab(tab, user)) e.preventDefault()
  }
  return (
    <nav aria-label={t('tabs.label')} className="flex shrink-0 border-t border-line bg-canvas pb-[max(0.75rem,var(--safe-bottom))] md:hidden in-[.keyboard-open]:hidden" data-bottom-bar data-testid="bottom-tabs">
      {!guestHidden.has('ai') && (
      <TabLink to={TAB_ROOT.ai} active={current === 'ai'} icon={<AiTabIcon active={current === 'ai'} />} label={aiName(t)} testId="tab-ai" onClick={go('ai')}>
        {/* the standard dot (as 알림's): amber while an AI chat waits on my answer (a card), as the ☰'s dot in the top
            bar, else the accent. A "?" was there before: unclear on a tab (phone review 12-11) */}
        {attention.chats > 0 && (
          <span className={clsx('absolute -top-0.5 left-1/2 ml-2.5 size-2.5 rounded-full ring-2 ring-canvas', attention.chatAsk ? 'bg-warn' : 'bg-accent')} data-testid="tab-ai-mark" data-ask={attention.chatAsk ? '' : undefined}>
            <span className="sr-only">{attention.chatAsk ? t('rail.aiWaiting', { ai: aiName(t) }) : t('marker.chats', { n: attention.chats })}</span>
          </span>
        )}
      </TabLink>
      )}
      {/* 트리나 · 대화방 · 프로젝트 · 드라이브 · 알림 (lib/tabs.ts PHONE_TABS; docs/decisions/20261210-rail-order.md) */}
      {!guestHidden.has('chats') && !roomsHidden && (
      <TabLink to={TAB_ROOT.chats} active={current === 'chats'} icon={<MessageCircle size={22} aria-hidden />} label={t('tabs.chats')} testId="tab-chats" onClick={go('chats')}>
        {chats?.kind === 'count' && <Count n={chats.n} label={t('rail.unreadRooms', { n: chats.n })} testId="tab-chats-unread" />}
      </TabLink>
      )}
      {!guestHidden.has('projects') && (
      <TabLink to={TAB_ROOT.projects} active={current === 'projects'} icon={<SquareKanban size={22} aria-hidden />} label={t('projects.title')} testId="tab-projects" onClick={go('projects')}>
        {projects?.kind === 'count' && <Count n={projects.n} label={t('rail.unreadProjects', { n: projects.n })} testId="tab-projects-unread" />}
      </TabLink>
      )}
      {!guestHidden.has('files') && <TabLink to={TAB_ROOT.files} active={current === 'files'} icon={<FolderOpen size={22} aria-hidden />} label={t('sidebar.files')} testId="tab-files" onClick={go('files')} />}
      <TabLink to={TAB_ROOT.activity} active={current === 'activity'} icon={<Bell size={22} aria-hidden />} label={t('inbox.title')} testId="tab-activity" onClick={go('activity')}>
        {notices?.kind === 'count' && <Count n={notices.n} label={t('feed.callsUnread', { count: notices.n })} testId="tab-activity-unread" />}
        {notices?.kind === 'dot' && (
          <span className="absolute -top-0.5 left-1/2 ml-2.5 size-2.5 rounded-full bg-accent ring-2 ring-canvas" data-testid="tab-activity-dot">
            <span className="sr-only">{t('feed.otherUnread')}</span>
          </span>
        )}
      </TabLink>
    </nav>
  )
}

/** a count on a tab's icon: the number for the eye, the words for a screen reader */
function Count({ n, label, testId }: { n: number; label: string; testId: string }) {
  return (
    <span className="absolute -top-1 left-1/2 ml-2 min-w-4 rounded-full bg-accent px-1 text-center text-nano leading-4 font-medium text-accent-ink" data-testid={testId}>
      <span aria-hidden>{badgeText(n)}</span>
      <span className="sr-only">{label}</span>
    </span>
  )
}

function TabLink({ to, active, icon, label, testId, onClick, children }: { to: string; active: boolean; icon: ReactNode; label: string; testId: string; onClick: (e: MouseEvent<HTMLAnchorElement>) => void; children?: ReactNode }) {
  return (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={clsx('flex min-h-12 min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 px-0.5 pt-2 text-micro', active ? 'font-medium text-ink' : 'text-faint')}
      data-testid={testId}
    >
      <span className="relative">
        {icon}
        {children}
      </span>
      {/* up to two lines at the tab's width, never an ellipsis (ja "アクティビティ": QA 2026-11-22 F15) */}
      <span className="line-clamp-2 max-w-full text-center leading-tight [overflow-wrap:anywhere]" data-testid="bottom-tab-label">{label}</span>
    </Link>
  )
}
