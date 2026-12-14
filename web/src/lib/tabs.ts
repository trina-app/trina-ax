// The phone's five tabs (below 768 px; components/BottomTabs.tsx) and where each address belongs
// (docs/decisions/20261201-phone-activity-tab.md, as Slack's Activity tab): 트리나 (the Trina list first: pinned,
// folders, recent chats; a new chat is /new), 대화 (rooms, DMs and group chats), 프로젝트 (every project and its page),
// 파일 (the team folder's places: recent files, team and project folders, 내 파일, the trash) and 활동 (every notice).
// The computer's rail has the same five, in the same order (lib/rail.ts). 나 (Settings, Admin) is no tab: the person's
// photo at the right of each tab's own top bar opens it (components/MeButton.tsx), on top of the tab on show, so its
// pages are in that tab's stack and ‹ goes back to where the person was. The app opens on START_TAB: one line to change.
// A saved entry with a tab that is gone takes its first screen's tab (screenHistory.ts knownTab): an entry of the old
// 나 tab that started on 활동 → 활동, one that started on Settings → no tab.
import { PRODUCT } from '@mycel/shared'
import { PRODUCT_NAMED_AFTER_AI } from '@mycel/shared/api'
import type { MessageKey } from '../i18n'
import { roomsHiddenNow } from './teamChat'

/** The bar's tabs, in its order: 트리나 · 대화방 · 프로젝트 · 드라이브 · 알림 (docs/decisions/20261210-rail-order.md; no 대화방
 * while the team hides its rooms). */
export const PHONE_TABS = ['ai', 'chats', 'projects', 'files', 'activity'] as const
export type Tab = (typeof PHONE_TABS)[number]
/** Is this one of the bar's tabs (an entry saved under a tab that is gone is not). */
export const isTabNow = (tab: string): tab is Tab => (PHONE_TABS as readonly string[]).includes(tab)

/** Where a phone opens (the sign-in landing and the app opened on `/`). 'chats' would open on the 대화 list. */
export const START_TAB: Tab = 'ai'

/** each tab's own list, where its ‹ falls back to and where the tab bar's button goes */
export const TAB_ROOT: Record<Tab, string> = { ai: '/', chats: '/rooms', projects: '/projects', files: '/files', activity: '/activity' }

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`)

/** the AI tab's pages besides its list and the chats: the quiet rows at the end of the list (`/trash` is the deleted AI
 * chats; the team folder's Trash is `/files?view=trash`, 파일's), and an outside AI app's consent page */
const AI_PAGES = ['/scheduled', '/skills', '/trash', '/connectors/authorize', '/browser-ask']

/** The bar's tabs this person has (a guest's are cut further by components/GuestView.tsx useGuestHidden): no 대화방 while
 * the team hides its chat rooms (lib/teamChat.ts; a room or DM opens from its notice in 알림). */
export function phoneTabs(roomsHidden: boolean): Tab[] {
  return PHONE_TABS.filter((t) => !(roomsHidden && t === 'chats'))
}

// `roomsHidden`: the team hides its chat rooms: a room is no tab's (it opens from its notice, on top of the tab on show,
// as 나's pages)
export function tabOf(path: string, roomsHidden = roomsHiddenNow()): Tab | null {
  if (path === '/' || path.startsWith('/c/') || AI_PAGES.some((p) => under(path, p))) return 'ai'
  if (under(path, '/rooms')) return roomsHidden ? null : 'chats'
  // "Files you sent" (pages/SentFiles.tsx) is the person's own files
  if (path === '/sent-files') return 'files'
  // the new chat's own page (/new)
  if (path === '/new') return 'ai'
  if (under(path, '/projects')) return 'projects'
  if (under(path, '/files')) return 'files'
  if (under(path, '/activity')) return 'activity'
  // 나 (Settings, Admin; Connectors' old addresses open Settings › Connectors, App.tsx) belongs to no tab: it opens on
  // top of the tab on show (MeButton.tsx)
  return null
}

/** 나's pages (Settings, Admin, Connectors' old addresses): no tab's (MeButton.tsx opens them on top of a tab) */
export const isMePath = (path: string) => under(path, '/settings') || under(path, '/admin') || under(path, '/connectors')

/** where the bar stays away: inside a room and inside an AI chat (their message box needs the bottom), on the
 * new-chat page (/new, the same box), and on Getting started (/welcome), a full-screen flow with its own
 * bar (pages/Welcome.tsx: ‹ · the step · 나중에) */
export const hidesTabs = (path: string) => /^\/rooms\/[^/]+/.test(path) || path.startsWith('/c/') || path === '/new' || path === '/welcome'

/** A phone's landing address (START_TAB's list); a computer lands on Home. */
export function landingPath(phone: boolean): string {
  return phone ? TAB_ROOT[START_TAB] : '/'
}

/** The pages below a tab's list and the name the phone's top bar gives them (the page keeps its own heading for screen
 * readers only on a phone, so the name is not said twice). A detail page (one project, one task) is named after its
 * list: the bar says where it belongs, the page's own big heading says what it is. */
const PAGE_TITLE: [string, MessageKey][] = [
  ['/projects', 'projects.title'],
  ['/scheduled', 'settings.schedules'],
  ['/skills', 'skills.title'],
  ['/trash', 'trash.title'],
  ['/sent-files', 'sentFiles.title'],
  ['/admin', 'admin.title'],
  ['/activity', 'inbox.title'],
]
export function pageTitleKey(path: string): MessageKey | null {
  return PAGE_TITLE.find(([p]) => under(path, p))?.[1] ?? null
}

/** The AI's one name in the app's chrome (the tab, the rail, the phone's top bar): "트리나" where the product is named
 * after its AI (the Trina edition), else the product's own short name (the core edition). */
export function aiName(t: (key: MessageKey) => string): string {
  return PRODUCT_NAMED_AFTER_AI ? t('rooms.aiName') : PRODUCT.shortName
}

/** `{product}` for copy that sits beside the AI's name ("트리나에게 묻기"): the ready-made skills ("트리나가 준비한 스킬"),
 * who made them, and the invite message. Where the product is named after its AI the UI calls it by that name in each
 * language (as aiName), never by its full name in one place and the AI's in the next; else the product's own
 * name. */
export function namedProduct(t: (key: MessageKey) => string): { product: string } {
  return { product: PRODUCT_NAMED_AFTER_AI ? t('rooms.aiName') : PRODUCT.displayName }
}
