// The phone's screens (below 768 px): one table for every address of the app, saying which tab's stack it starts, the
// screen one level up (its parent), what makes two addresses the same screen, and its name for a ‹ label. The phone's
// history (lib/screenHistory.ts) keeps each tab's stack as the screen hierarchy with it: Back goes to the parent, an
// address opened from outside gets its parents put under it, and a folder in Files always has the folder above it under
// it. docs/decisions/20261201-phone-activity-tab.md (the tabs, lib/tabs.ts: 트리나 · 대화 · 프로젝트 · 파일 · 활동; 나
// opens from the photo, on top of the tab on show), docs/DECISIONS.md "Admin and Settings on phones: a list you tap
// into" (lib/backStack.ts).
//
// Parents: a page under a tab's list → that tab's root (트리나 /, 대화 /rooms, 프로젝트 /projects, 파일 /files, 활동
// /activity); 나's list (/settings) is no tab's and has no parent, its pages are under it; a new chat (/new) → /, a project's new chat (/new?project=, /?project=) and its files → the project, a
// project → /projects (프로젝트's list); 파일's places (/files) are its root, and its top folders, a project's folder and my own
// folder are under it (not under the projects/ or users/ folder above them), a folder → the folder above it, a file →
// its folder, the Trash → /files; a room's thread → the room; a Settings section → /settings (the account deletion page
// → the profile); Admin → /settings; one notice (/activity/<id>) → /activity; an Admin page and what is under it: pages/admin/adminScreens.ts; a
// connector's page → /settings/connectors (Connectors' old /connectors addresses are the same screens of 나).
// One chat (/c/:id) → / (트리나), always: a chat opened from outside (a link, a notification that loads the page) lands
// on 트리나 whatever the chat list has loaded by then (its project is not known from the address). A chat opened inside
// the app stays on the stack it was opened from (a project's page: Back returns to the project): a push keeps the
// stack's tab (lib/screenHistory.ts).
import { parsePath } from 'react-router-dom'
import { useCallback } from 'react'
import { WELCOME_COUNTED, type WelcomeStep } from '@mycel/shared/api'
import { useT, type MessageKey } from '../i18n'
import { settingsPageName } from '../pages/settingsTabs'
import { useChats } from '../store/chats'
import { useProjects } from '../store/projects'
import { useRooms } from '../store/rooms'
import { useRoomTitle } from '../components/rooms/RoomIcon'
import { useFolderName } from './folderLabels'
import { aiName, TAB_ROOT, type Tab } from './tabs'
import { roomsHiddenNow } from './teamChat'
import { projectOfRoomNow } from './projectRoomNow'
import { prevStep } from './welcome'
import { adminParent } from '../pages/admin/adminScreens'

export interface Screen {
  /** the tab whose stack the address starts when it is opened from outside (null: none, e.g. the sign-in pages) */
  tab: Tab | null
  /** the address one level up (null: a tab's root, or no parent) */
  parent: string | null
  /** what makes two addresses the same screen (two Files addresses of one folder are one screen, whatever else their
   * query says: a row picked out, a panel to open; the Trash is one screen whatever folder it was opened from) */
  id: string
  /** Files' folders and files: a tree, where Back is always the folder above */
  tree?: boolean
}

const q = (search: string) => new URLSearchParams(search)
const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const folder = (p: string) => (p ? `/files?path=${encodeURIComponent(p)}` : '/files')

/** An old link to 대화's 멘션·스레드 (`/activity?in=chats`, removed: docs/decisions/20261126-one-activity.md): Activity
 * opens it as itself (pages/Activity.tsx), and a kept stack or place drops it. */
export const oldChatsActivity = (to: string) => /^\/activity(\?|$)/i.test(to) && q(to.slice(to.indexOf('?') + 1)).get('in') === 'chats'

/** The pieces of an address ("/files?path=a#x" → pathname, search, hash). */
function split(to: string) {
  const p = parsePath(to)
  return { pathname: p.pathname || '/', search: p.search ?? '' }
}

export function screenOf(to: string): Screen {
  const { pathname, search } = split(to)
  const exact = `${pathname}${search}`
  const seg = pathname.split('/').filter(Boolean)
  const [a, b, c, d] = seg
  const s = (tab: Tab | null, parent: string | null, id = exact): Screen => ({ tab, parent, id })
  if (pathname === '/') {
    const project = q(search).get('project')
    // a project's new chat is reached from the project; Home with ?prompt= (from a file's menu) is Home
    return project ? s('projects', `/projects/${encodeURIComponent(project)}`, `/?project=${project}`) : s('ai', null, '/')
  }
  switch (a) {
    case 'new': {
      // a new chat: under 트리나's list, a project's under the project (one screen, whatever its ?prompt=)
      const project = q(search).get('project')
      return project ? s('projects', `/projects/${encodeURIComponent(project)}`, `/new?project=${project}`) : s('ai', '/', '/new')
    }
    case 'c':
      // under 트리나, never looked up in the chat list (see the top of this file)
      return s('ai', '/', pathname)
    case 'projects':
      // a project's files (pages/Projects.tsx ProjectFiles; ?dir= is a folder in the project's folder): the folder above,
      // then the project
      if (b && c === 'files') {
        const dir = (q(search).get('dir') ?? '').split('/').filter(Boolean).join('/')
        const up = dirOf(dir)
        return s('projects', dir ? `/projects/${b}/files${up ? `?dir=${encodeURIComponent(up)}` : ''}` : `/projects/${b}`, `project-files:${b}:${dir}`)
      }
      // 프로젝트's list is the tab's root; a project is under it
      return b ? s('projects', '/projects', pathname) : s('projects', null)
    case 'scheduled':
      return b ? s('ai', '/scheduled', pathname) : s('ai', '/')
    case 'skills':
      // the ready-made skills unfolded (?catalog=open) are the same page
      return b === 'share' && c ? s('ai', '/skills') : s('ai', '/', '/skills')
    case 'trash':
      return s('ai', '/')
    case 'sent-files':
      // "Files you sent" (pages/SentFiles.tsx): the person's own files, under 파일's places
      return s('files', '/files')
    case 'more':
      // 더보기 (pages/More.tsx), the photo's page: no tab's, as 나's (lib/tabs.ts isMePath)
      return s(null, null, '/more')
    case 'welcome':
      // Getting started (pages/Welcome.tsx), a flow of its own over the tabs: each step a screen (?step=), under the step
      // a phone shows before it (도구 연결 is a computer's: lib/welcome.ts prevStep), the first one (and the AI step, which
      // is over once AI answers) under Home; the end screen under the invite
      return s(null, welcomeParent(q(search).get('step')))
    case 'connectors':
      if (b === 'authorize') return s(null, null)
      // an old address (App.tsx leads it to Settings › Connectors): the screen it opens there
      return screenOf(`/settings${pathname}${search}`)
    case 'rooms':
      // a room or a thread with a message picked out (?m=) is the same screen. While the team hides its chat rooms
      // (lib/teamChat.ts) they are no tab's: the list is under 더보기 (/more), where it opens from
      if (roomsHiddenNow()) {
        // a project's own room is never hidden: it is the project's, under its page (or the projects' list)
        const project = projectOfRoomNow(pathname)
        if (b && c === 't' && d) return s(project !== null ? 'projects' : null, `/rooms/${b}`, pathname)
        if (b && project !== null) return s('projects', project ? `/projects/${encodeURIComponent(project)}` : '/projects', pathname)
        return b ? s(null, '/rooms', pathname) : s(null, '/more', '/rooms')
      }
      if (b && c === 't' && d) return s('chats', `/rooms/${b}`, pathname)
      return b ? s('chats', '/rooms', pathname) : s('chats', null)
    case 'files': {
      const path = q(search).get('path') ?? ''
      return filesScreen(b, path, q(search).get('view'), q(search).has('team'))
    }
    case 'settings':
      // a page under a section (the account deletion request is under the profile; 보안 › 비밀번호, 보안 › 기기 under 보안)
      // 나 is no tab's (docs/decisions/20261201-phone-activity-tab.md): opened from the photo it goes on the stack of the
      // tab on show; opened from outside (a link, a notification) it is a stack of its own, no tab marked
      if (b === 'account' && c === 'delete') return s(null, '/settings/profile')
      // a connector's page and one of the person's connections are under Connectors
      if (b === 'connectors' && c) return s(null, '/settings/connectors')
      if (c) return s(null, `/${seg.slice(0, -1).join('/')}`)
      return b ? s(null, '/settings') : s(null, null)
    case 'activity':
      // the one Activity, with every notice (docs/decisions/20261126-one-activity.md), the 활동 tab: its list is one
      // screen whatever its filter (?tab=, ?n=); one notice by its id (a phone notification's tap) is under it
      return b ? s('activity', '/activity', pathname) : s('activity', null, '/activity')
    case 'admin':
      // Admin's own table (pages/admin/adminScreens.ts): a page → /admin, a group of Team settings → /admin/settings,
      // an item's page → its page (a connector, a plugin, an engine, a person, a group, a record), the rule editor →
      // its folder → the tree, a person in By person → By person
      return s(null, adminParent(`${pathname}${search}`))
    default:
      return s(null, null)
  }
}

/** 파일's screens: its places (/files) the tab's root; 최근 파일, Shared with me, the trash and the team
 * folder's own top (/files?team=1) under them; a
 * folder under the folder above it, except that the team's top folders, a project's folder (projects/x) and my own
 * folder (users/me) are under the places, as 파일's list shows them; a file under its folder. */
function filesScreen(b: string | undefined, path: string, view: string | null, team: boolean): Screen {
  const up = (p: string) => {
    const d = dirOf(p)
    return d === '' || d === 'projects' || d === 'users' ? '/files' : folder(d)
  }
  if (b === 'view') return { tab: 'files', parent: path ? up(path) : '/files', id: `file:${path}`, tree: true }
  if (b) return { tab: 'files', parent: '/files', id: `/files/${b}` }
  if (view === 'trash') return { tab: 'files', parent: '/files', id: 'trash', tree: true }
  if (view === 'recent') return { tab: 'files', parent: '/files', id: 'recent' }
  if (view === 'shared') return { tab: 'files', parent: '/files', id: 'shared' }
  // the team folder's own top (its files kept loose there), from the 팀 폴더 label of the places
  if (!path && team) return { tab: 'files', parent: '/files', id: 'team-root' }
  return path ? { tab: 'files', parent: up(path), id: `folder:${path}`, tree: true } : { tab: 'files', parent: null, id: 'folder:', tree: true }
}

/** The step a phone shows before a Getting started step, as an address; Home for the first. */
function welcomeParent(step: string | null): string {
  const counted = (WELCOME_COUNTED as readonly string[]).includes(step ?? '')
  const before = step === 'done' ? WELCOME_COUNTED.at(-1)! : counted ? prevStep(step as WelcomeStep, false) : null
  return before ? `/welcome?step=${before}` : '/'
}

/** The parent of an address (see the top of this file), or null. */
export const parentOf = (to: string) => screenOf(to).parent

/** The addresses from the top of its tree down to `to`, `to` last ("/files?path=a/b" → /files, /files?path=a, itself). */
export function chainOf(to: string): string[] {
  const out = [to]
  for (let p = parentOf(to); p && out.length < 64; p = parentOf(p)) out.unshift(p)
  return out
}

/** Are two addresses one screen? */
export const sameScreen = (x: string, y: string) => screenOf(x).id === screenOf(y).id

/** The tab whose root an address is (its own list: /, /rooms, /projects, /files, /activity), else null. */
export function rootTab(to: string): Tab | null {
  const sc = screenOf(to)
  return sc.tab && sc.parent === null && sameScreen(TAB_ROOT[sc.tab], to) ? sc.tab : null
}

const TITLES: [RegExp, MessageKey][] = [
  [/^\/projects$/, 'projects.title'],
  [/^\/scheduled(\/|$)/, 'settings.schedules'],
  [/^\/skills(\/|$)/, 'skills.title'],
  [/^\/trash$/, 'trash.title'],
  [/^\/sent-files$/, 'sentFiles.title'],
  [/^\/admin$/, 'admin.title'],
  [/^\/rooms$/, 'tabs.chats'],
  [/^\/welcome$/, 'welcome.eyebrow'],
  // 더보기 (pages/More.tsx): "‹ 더보기" from its rows' pages and from Settings opened there
  [/^\/more$/, 'more.title'],
]

/**
 * The name of a screen for a ‹ label ("‹ 설정", "‹ 회사", "‹ 프로젝트 이름"), or null when it has none here (an Admin page:
 * Admin names its own, pages/admin/AdminLayout.tsx). Settings' come from pages/settingsTabs.ts.
 */
export function useScreenName(): (to: string) => string | null {
  const t = useT()
  const roomName = useRoomTitle()
  const folderName = useFolderName()
  // the stores as they are when the label is drawn (no new drawing of the page for every chat or room update)
  return useCallback((to: string) => {
    const projects = useProjects.getState().byId
    const chats = useChats.getState().chats
    const rooms = useRooms.getState().rooms
    const { pathname, search } = split(to)
    const seg = pathname.split('/').filter(Boolean)
    if (pathname === '/' || pathname === '/new') {
      const project = q(search).get('project')
      return project ? (projects[project]?.name ?? t('projects.title')) : aiName(t)
    }
    if (seg[0] === 'c' && seg[1]) {
      const chat = chats.find((x) => x.id === seg[1])
      return chat ? chat.title || t('chat.untitled') : aiName(t)
    }
    if (seg[0] === 'projects' && seg[1] && seg[2] === 'files') {
      const dir = q(search).get('dir') ?? ''
      return dir.slice(dir.lastIndexOf('/') + 1) || t('projects.page.files')
    }
    if (seg[0] === 'projects' && seg[1]) return projects[seg[1]]?.name ?? t('projects.title')
    if (seg[0] === 'rooms' && seg[1]) {
      const room = rooms.find((x) => x.id === seg[1])
      return room ? roomName(room) : t('tabs.chats')
    }
    if (seg[0] === 'files') {
      const path = q(search).get('path') ?? ''
      if (seg[1] === 'view') return path.slice(path.lastIndexOf('/') + 1) || null
      if (q(search).get('view') === 'trash') return t('files.trash')
      if (q(search).get('view') === 'recent') return t('filesPanel.recent')
      if (q(search).get('view') === 'shared') return t('filesPanel.shared')
      // 파일's places, or the team folder's own top (?team=1)
      return path ? folderName(path) : !q(search).has('team') ? t('sidebar.files') : t('files.root')
    }
    const settings = settingsPageName(pathname, t)
    if (settings) return settings
    // (the rooms' list while the team hides its rooms is More's 대화방·DM, named as its row: lib/teamChat.ts)
    if (pathname === '/rooms' && roomsHiddenNow()) return t('more.rooms')
    const key = TITLES.find(([re]) => re.test(pathname))?.[1]
    return key ? t(key) : null
  }, [t, roomName, folderName])
}
