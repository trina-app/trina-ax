// The rail (lib/rail.ts; docs/AGENTS/plan/20261112-1839-nav-rail.md §2.1):
// - every route of the signed-in app (App.tsx, the routes under <Layout />) has a decision here: one rail place or
//   none. A route added to App.tsx without one fails this test, so no page is left with nothing lit by mistake;
// - the places: 트리나 (Home, chats, scheduled tasks, team skills, deleted history, connector consent, the
//   welcome steps), 대화 (rooms and threads, and Activity's 멘션·스레드), 프로젝트 (the projects' list and pages), 파일, 활동; none for Admin, the Slack pages
//   and an unknown address;
// - what each place remembers for this browser tab, and where a press goes (the last page there, or its start when it
//   is the lit one).
import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RAIL_ITEMS, RAIL_ROOT, railHere, railHereKept, railLinkState, railOf, railState, railTarget, rememberRail, useRailMemory, type RailItem } from '../../src/lib/rail'
import { clearLocalData } from '../../src/lib/localData'
import { installDom } from './dom-host'

beforeAll(() => installDom())
afterEach(() => useRailMemory.getState().reset())

/** The paths of the routes under <Layout /> in App.tsx (the signed-in app's pages). */
function layoutRoutes(): string[] {
  const src = readFileSync(join(import.meta.dir, '../../src/App.tsx'), 'utf8')
  const start = src.indexOf('<Route element={<Layout />}>')
  expect(start).toBeGreaterThan(0)
  const end = src.indexOf('</Route>', start)
  const block = src.slice(start, end)
  // every <Route …> in the block must be one this reads (a route written another way, or a nested one, fails here
  // instead of being skipped)
  expect(block.includes('</Route>')).toBe(false)
  const paths = [...block.matchAll(/<Route\s+(index|path="([^"]*)")/g)].map((m) => (m[1] === 'index' ? '' : m[2]!))
  // (the block starts with the <Layout /> route itself)
  expect(paths.length).toBe([...block.matchAll(/<Route\b/g)].length - 1)
  expect(paths.length).toBeGreaterThan(20)
  return paths
}

/** The decision for each route, as App.tsx writes it (without the leading "/"; "" is Home). */
const DECIDED: Record<string, RailItem | null> = {
  '': 'ai',
  new: 'ai',
  'c/:chatId': 'ai',
  'c/:chatId/t/:messageId': 'ai',
  'c/:chatId/m/:target': 'ai',
  'c/:chatId/p/:people': 'ai',
  rooms: 'chats',
  'rooms/:roomId': 'chats',
  'rooms/:roomId/t/:messageId': 'chats',
  'rooms/:roomId/m/:target': 'chats',
  'rooms/:roomId/t/:messageId/m/:target': 'chats',
  activity: 'activity',
  'activity/:noticeId': 'activity',
  files: 'files',
  'files/view': 'files',
  'f/batch/:id': 'files',
  'f/:id': 'files',
  projects: 'projects',
  'projects/:projectId': 'projects',
  'projects/:projectId/files': 'projects',
  'projects/:projectId/brand': 'projects',
  admin: null,
  'admin/:section': null,
  'admin/:section/:sub': null,
  'admin/:section/:sub/:item': null,
  trash: 'ai',
  // "Files you sent" (pages/SentFiles.tsx): the person's own files
  'sent-files': 'files',
  // 더보기 is gone (docs/decisions/20261210-remove-more-menu.md): its old address opens Home; scheduled tasks (the
  // account menu) and skills (Settings) are 트리나's, as before it
  more: null,
  skills: 'ai',
  'skills/share/:id': 'ai',
  scheduled: 'ai',
  'scheduled/:id': 'ai',
  welcome: 'ai',
  'connectors/authorize': 'ai',
  'browser-ask/:id': 'ai',
  'slack/link': null,
  'slack/signin-return': null,
  'slack/done': null,
  '*': null,
}
/** a concrete address for a route pattern */
const sample = (route: string) => '/' + route.replace(/:[A-Za-z]+/g, '01900000-0000-7000-8000-000000000001').replace('*', 'no-such-page')

describe('every route has a place or none', () => {
  test('each route under <Layout /> in App.tsx is decided here (add the new one to DECIDED and to lib/rail.ts)', () => {
    const routes = layoutRoutes()
    expect(routes.filter((r) => !(r in DECIDED))).toEqual([])
    // and nothing decided here is gone from App.tsx (a stale row would hide a renamed route)
    expect(Object.keys(DECIDED).filter((r) => !routes.includes(r))).toEqual([])
  })

  for (const [route, item] of Object.entries(DECIDED))
    test(`/${route} → ${item ?? 'none'}`, () => {
      expect(railOf(sample(route))).toBe(item)
    })
})

describe('the places', () => {
  test('five, in the order of the phone tabs: 트리나 · 대화 · 프로젝트 · 파일 · 활동', () => {
    expect(RAIL_ITEMS).toEqual(['ai', 'chats', 'projects', 'files', 'activity'])
    for (const i of RAIL_ITEMS) expect(railOf(new URL(RAIL_ROOT[i], 'http://x').pathname)).toBe(i)
  })

  test('Activity is one place, 활동, whatever its search (an old 멘션·스레드 link too)', () => {
    expect(railOf('/activity', '?in=chats')).toBe('activity')
    expect(railOf('/activity', '?tab=mentions')).toBe('activity')
    expect(railOf('/activity', '')).toBe('activity')
    expect(railOf('/activity', '?tab=all')).toBe('activity')
  })

  test('/new (the phone composer, a later phase) is 트리나; look-alike paths are not', () => {
    expect(railOf('/new')).toBe('ai')
    expect(railOf('/newsletter')).toBeNull()
    expect(railOf('/roomsx')).toBeNull()
    expect(railOf('/filesystem')).toBeNull()
    expect(railOf('/settings')).toBeNull()
  })

  test('as the router matches: any letter case and a trailing slash; an address only "not found" shows lights none', () => {
    expect(railOf('/Rooms')).toBe('chats')
    expect(railOf('/rooms/')).toBe('chats')
    expect(railOf('/FILES/view')).toBe('files')
    for (const p of ['/c', '/files/view/x', '/rooms/a/b/c/d', '/trash/x', '/activity/x/y']) expect(railOf(p)).toBeNull()
  })
})

describe('what each place remembers', () => {
  test('the last page per place; a press goes there, a press on the lit place goes to its start', () => {
    rememberRail('/c/abc')
    rememberRail('/rooms/r1', '')
    rememberRail('/activity', '?tab=mentions')
    rememberRail('/admin/members')
    const { last } = useRailMemory.getState()
    expect(last).toEqual({ ai: '/c/abc', chats: '/rooms/r1', activity: '/activity?tab=mentions' })
    expect(railTarget('ai', 'chats', last)).toBe('/c/abc')
    expect(railTarget('ai', 'ai', last)).toBe('/')
    expect(railTarget('files', 'ai', last)).toBe('/files?view=recent')
  })

  test('the owner\'s setup steps are never kept: 트리나 opens the list, not the wizard (UX review S3)', () => {
    rememberRail('/c/abc')
    rememberRail('/welcome')
    rememberRail('/welcome', '?step=files')
    expect(useRailMemory.getState().last.ai).toBe('/c/abc')
    expect(railOf('/welcome')).toBe('ai')
  })

  test('a kept address is a path of this app (never //host)', () => {
    sessionStorage.setItem('mycel.rail.last', JSON.stringify({ ai: '//evil.example/x', chats: '/rooms/r1', files: 3, activity: 'https://x' }))
    // read again as a new page would
    return import(`../../src/lib/rail?again=${Date.now()}`).then((m: typeof import('../../src/lib/rail')) => {
      expect(m.useRailMemory.getState().last).toEqual({ chats: '/rooms/r1' })
    })
  })

  test('kept for this browser tab (sessionStorage) and dropped on sign-out (reset, and clearLocalData)', () => {
    rememberRail('/files', '?path=shared')
    expect(JSON.parse(sessionStorage.getItem('mycel.rail.last') ?? '{}')).toEqual({ files: '/files?path=shared' })
    useRailMemory.getState().reset()
    expect(useRailMemory.getState().last).toEqual({})
    expect(sessionStorage.getItem('mycel.rail.last')).toBe('{}')
    rememberRail('/files')
    clearLocalData()
    expect(sessionStorage.getItem('mycel.rail.last')).toBeNull()
  })
})

describe("a page opened from another place's list (phase P3: a notice's chat opened from 활동)", () => {
  test("the entry's state names the place lit; never on an address of no place", () => {
    expect(railState({ rail: 'activity' })).toBe('activity')
    expect(railState({ rail: 'nope' })).toBeNull()
    expect(railState(null)).toBeNull()
    expect(railHere('/c/abc', '', { rail: 'activity' })).toBe('activity')
    expect(railHere('/c/abc', '', null)).toBe('ai')
    expect(railHere('/admin/members', '', { rail: 'activity' })).toBeNull()
  })

  test('kept while the page tidies its address in place (a replace with no state); another page lights its own', () => {
    expect(railHereKept('/projects/p1', '?members=1', { rail: 'activity' })).toBe('activity')
    expect(railHereKept('/projects/p1', '', null)).toBe('activity')
    expect(railHereKept('/c/abc', '', null)).toBe('ai')
    expect(railHereKept('/projects/p1', '', null)).toBe('projects')
  })

  test('a project\'s chat opened from its page keeps 프로젝트 lit; from 최근 기록 it is 트리나\'s', () => {
    expect(railHere('/c/abc', '', { rail: 'projects' })).toBe('projects')
    expect(railHere('/c/abc', '', null)).toBe('ai')
  })

  test('kept as what is open in 활동, and a press on 활동 opens it with 활동 lit again', () => {
    rememberRail('/c/abc', '', { rail: 'activity' })
    const { last } = useRailMemory.getState()
    expect(last).toEqual({ activity: '/c/abc' })
    expect(railTarget('activity', 'ai', last)).toBe('/c/abc')
    expect(railLinkState('activity')).toEqual({ rail: 'activity' })
    expect(railLinkState('ai')).toEqual({ rail: 'ai' })
  })

  test("트리나 pressed on the chat 활동 opened (its last chat too: the same address) lights 트리나 (the owner, 11-22)", () => {
    expect(railHereKept('/c/abc', '', { rail: 'activity' })).toBe('activity')
    // the router's replace of the same address, with the press's state
    expect(railHereKept('/c/abc', '', railLinkState('ai'))).toBe('ai')
    // the page tidying its own address after that keeps 트리나
    expect(railHereKept('/c/abc', '', null)).toBe('ai')
    // 활동 pressed (its own place named), then a chip's link (the same path, no state) keeps 활동
    expect(railHereKept('/activity', '', railLinkState('activity'))).toBe('activity')
    expect(railHereKept('/activity', '?tab=mentions', null)).toBe('activity')
  })
})
