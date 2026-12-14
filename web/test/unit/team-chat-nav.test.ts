// The team's chat rooms on screen or reached only from their notices (Me.team.teamChat, lib/teamChat.ts; docs/decisions/
// 20261209-simple-member-ui.md, plan Phase 1a): the rail's places and the phone's tabs per teamChat, the place an old
// /rooms/<id> link lights, a room's phone parent, who it applies to, and the welcome card's count without "Say hi".
import { afterEach, describe, expect, test } from 'bun:test'
import type { Me } from '@mycel/shared/api'
import { railItems, railOf, railState } from '../../src/lib/rail'
import { phoneTabs, tabOf, isMePath } from '../../src/lib/tabs'
import { screenOf } from '../../src/lib/screens'
import { roomsHiddenFor, roomsHiddenNow } from '../../src/lib/teamChat'
import { countedSteps } from '../../src/components/onboarding/MemberWelcome'
import { useSession } from '../../src/store/session'
import { useRooms } from '../../src/store/rooms'
import { room } from './rooms-fixtures'

const me = (role: 'owner' | 'admin' | 'member' | 'guest', teamChat?: 'hidden') => ({ user: { id: 'u1', role }, team: { name: 'Acme', ...(teamChat ? { teamChat } : {}) } }) as unknown as Me
const signIn = (m: Me) => useSession.setState({ status: { kind: 'signed-in', me: m } } as never)
afterEach(() => { useSession.setState({ status: { kind: 'signed-out' } } as never); useRooms.setState({ rooms: [] }) })

describe('who it applies to', () => {
  test('hidden for owners, admins and members; never a guest; absent (an older server) is shown', () => {
    for (const r of ['owner', 'admin', 'member'] as const) expect(roomsHiddenFor(me(r, 'hidden'))).toBe(true)
    expect(roomsHiddenFor(me('guest', 'hidden'))).toBe(false)
    expect(roomsHiddenFor(me('member'))).toBe(false)
    expect(roomsHiddenFor(null)).toBe(false)
    signIn(me('member', 'hidden'))
    expect(roomsHiddenNow()).toBe(true)
  })
})

describe('the rail and the tabs', () => {
  test('hidden: 트리나 · 프로젝트 · 드라이브 · 알림 (no 더보기); shown: 대화방 after 트리나 (docs/decisions/20261210-rail-order.md)', () => {
    expect(railItems(true)).toEqual(['ai', 'projects', 'files', 'activity'])
    expect(railItems(false)).toEqual(['ai', 'chats', 'projects', 'files', 'activity'])
    expect(phoneTabs(true)).toEqual(['ai', 'projects', 'files', 'activity'])
    expect(phoneTabs(false)).toEqual(['ai', 'chats', 'projects', 'files', 'activity'])
  })
  test('a /rooms/<id> link (a DM\'s or a mention\'s notice) lights 알림 while hidden, 대화방 while shown', () => {
    for (const p of ['/rooms', '/rooms/r1', '/rooms/r1/t/m1', '/rooms/r1/m/m2']) {
      expect(railOf(p, '', true)).toBe('activity')
      expect(railOf(p, '', false)).toBe('chats')
    }
    // scheduled tasks and skills are 트리나's either way (no 더보기: docs/decisions/20261210-remove-more-menu.md)
    for (const p of ['/scheduled', '/scheduled/s1', '/skills']) expect(railOf(p, '', false)).toBe('ai')
    expect(railOf('/more', '', false)).toBeNull()
    expect(railOf('/c/x', '', true)).toBe('ai')
    // a 대화방 entry kept from before the switch lights 알림
    signIn(me('member', 'hidden'))
    expect(railState({ rail: 'chats' })).toBe('activity')
    expect(railState({ rail: 'more' })).toBeNull()
  })
  test('a phone: a room is no tab\'s while hidden, its list under 알림', () => {
    expect(tabOf('/rooms/r1', true)).toBeNull()
    expect(tabOf('/rooms/r1', false)).toBe('chats')
    expect(isMePath('/more')).toBe(false)
    signIn(me('member', 'hidden'))
    expect(screenOf('/rooms')).toMatchObject({ tab: null, parent: '/activity' })
    expect(screenOf('/rooms/r1')).toMatchObject({ tab: null, parent: '/activity' })
    signIn(me('member'))
    expect(screenOf('/rooms')).toMatchObject({ tab: 'chats', parent: null })
    expect(screenOf('/rooms/r1')).toMatchObject({ tab: 'chats', parent: '/rooms' })
  })
})

describe('the welcome card', () => {
  const w = { kind: 'member' as const, steps: { rooms: true as const, hi: false, photo: false, asked: true, files: false, tools: true } }
  test('hidden: no "Say hi" row, so tools and asked are the count (as the server counts)', () => {
    expect(countedSteps(w, true)).toEqual({ done: 2, total: 2 })
    expect(countedSteps(w, false)).toEqual({ done: 2, total: 3 })
  })
})

describe('Admin › Members\' Chrome how-to while hidden: Copy message', () => {
  test('the same text on the clipboard, a toast that says where it goes, no draft in a room', async () => {
    const { copyChromeAsk, chromeAskMessage } = await import('../../src/lib/chromeAsk')
    const { useUi } = await import('../../src/store/ui')
    const t = ((k: string, p?: Record<string, string>) => `${k}${p ? JSON.stringify(p) : ''}`) as never
    let copied = ''
    const nav = globalThis.navigator as unknown as { clipboard?: unknown }
    const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    Object.defineProperty(globalThis, 'navigator', { value: { ...nav, clipboard: { writeText: async (s: string) => { copied = s } } }, configurable: true })
    try {
      expect(await copyChromeAsk(t, 'acme.example')).toBe(true)
      expect(copied).toBe(chromeAskMessage(t, 'acme.example'))
      expect(useUi.getState().toasts.at(-1)?.text).toBe('chromeGuide.copied')
    } finally {
      if (before) Object.defineProperty(globalThis, 'navigator', before)
    }
  })
})

describe('a project\'s own room is never hidden (owner, 2026-12-09)', () => {
  const PROJECT = '01900000-0000-7000-8000-0000000000p1'.replace('p1', 'a1')
  const projectRoom = room({ kind: 'group', name: 'Launch', projectRoom: true, project: { id: PROJECT, name: 'Launch', folderPath: 'projects/launch', canSave: true, room: true } } as never)
  const general = room({ kind: 'group', name: 'random' })
  test('hidden: its address lights 프로젝트, its phone parent is its project; a general room\'s lights 알림', () => {
    signIn(me('member', 'hidden'))
    useRooms.setState({ rooms: [projectRoom, general], loaded: true })
    expect(railOf(`/rooms/${projectRoom.id}`)).toBe('projects')
    expect(railOf(`/rooms/${general.id}`)).toBe('activity')
    expect(screenOf(`/rooms/${projectRoom.id}`)).toMatchObject({ tab: 'projects', parent: `/projects/${PROJECT}` })
    expect(screenOf(`/rooms/${general.id}`)).toMatchObject({ tab: null, parent: '/activity' })
  })
  test('shown: both are 대화방\'s, as before', () => {
    signIn(me('member'))
    useRooms.setState({ rooms: [projectRoom, general], loaded: true })
    expect(railOf(`/rooms/${projectRoom.id}`)).toBe('chats')
    expect(railOf(`/rooms/${general.id}`)).toBe('chats')
  })
})

describe('the 대화방 list starts with 프로젝트 (owner, 2026-12-09)', () => {
  test('ROOM_SECTIONS, the computer\'s panel and the phone\'s tab: 프로젝트 · 채널 · DM; 프로젝트 only while one is listed', async () => {
    const { ROOM_SECTIONS } = await import('../../src/components/nav/RoomsList')
    const { roomsByKind, withKinds } = await import('../../src/components/panels/RoomsByKind')
    expect([...ROOM_SECTIONS]).toEqual(['project', 'team', 'dm'])
    const team = room({ name: 'random' })
    const dm = room({ kind: 'dm', name: null, groupId: null, memberCount: 2 })
    const proj = room({ kind: 'group', name: 'Launch', projectRoom: true } as never)
    const title = (r: { name?: string | null }) => r.name ?? ''
    // (the phone's 대화방 tab, pages/Rooms.tsx, lists withKinds(roomsByKind(…)) as the panel does)
    expect(withKinds(roomsByKind([team, dm, proj], title, 'en')).map((s) => s.key)).toEqual(['project', 'team', 'dm'])
    expect(withKinds(roomsByKind([team, dm], title, 'en')).map((s) => s.key)).toEqual(['team', 'dm'])
  })
})
