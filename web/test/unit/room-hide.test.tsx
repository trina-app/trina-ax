// A conversation's "⋯" and hidden conversations (docs/DECISIONS.md "대화 숨기기"; components/rooms/RoomMenu.tsx):
// - the menu by kind: 알림 설정, 이름 바꾸기 for those who may, 링크 복사, then a group chat's 대화방 나가기, a DM's 대화
//   숨기기, a team room's and the everyone room's 숨기기, a hidden room's 다시 보이기; 알림 설정 opens the room's levels;
//   이름 바꾸기 is the info's name field in a prompt; hiding is sent, shown at once and put back when the server refuses;
// - hidden rooms stay out of the lists, the 대화 tab's count, the one count n and the room sound; the conversations page
//   lists them under "숨긴 대화 N" with 다시 보이기;
// - a 대화 list row's "⋯" and its right-click; a long press on a row of the 대화 list opens the menu with the room's name
//   on top (a sheet on a phone), and the finger lifting opens no room.
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { type Me, type Room } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { BottomTabs } from '../../src/components/BottomTabs'
import { DialogHost } from '../../src/components/ui'
import { RoomMenu, roomMenuActions, roomLink } from '../../src/components/rooms/RoomMenu'
import { RoomRow } from '../../src/components/nav/RoomsList'
import { shownInLists, roomWantsMe, totalUnread } from '../../src/lib/rooms'
import { attentionCount } from '../../src/lib/sessionMarkers'
import { shouldRing } from '../../src/lib/roomSound'
import { openedByChoice } from '../../src/pages/Room'
import RoomsPage from '../../src/pages/Rooms'
import { useRooms, withHidden } from '../../src/store/rooms'
import { useSession } from '../../src/store/session'
import { FakeEvent, installDom, mount, removeDom, type FakeElement } from './dom-host'
import { BEN, CY, ME, message, room } from './rooms-fixtures'

setDefaultTimeout(30_000)
const ko = (k: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('ko', k, p)
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
const me = { user: { id: ME.id, username: ME.id, name: ME.name, email: null, role: 'member', locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} }, groups: [],
  team: { name: 'Acme', defaultLocale: 'ko' }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' }, server: { version: '0', dev: false } } as unknown as Me

let refuse = false
/** PATCH /api/rooms/:id answers with this room */
let renamed: (name: string | null) => Room = () => { throw new Error('no rename expected') }
const sent: { key: string; body: unknown }[] = []
const realFetch = globalThis.fetch
const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
let wide = true
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'ko' })
  ;(globalThis as Record<string, unknown>).matchMedia = (q: string) => ({ matches: wide ? q === '(min-width: 768px)' || q === '(any-pointer: fine)' : q === '(max-width: 767.98px)', addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    sent.push({ key, body })
    if (/^PATCH \/api\/rooms\/[^/]+$/.test(key)) return json(renamed(body.name))
    const hide = /^PUT \/api\/rooms\/(.+)\/hidden$/.exec(key)
    if (hide) {
      if (refuse) return json({ error: { code: 'forbidden', message: 'no' } }, 403)
      const r = useRooms.getState().rooms.find((x) => x.id === hide[1])!
      const { hidden: _h, ...rest } = r
      return json(body.hidden ? { ...rest, hidden: true } : rest)
    }
    return json({ error: { code: 'not_found', message: key } }, 404)
  }) as unknown as typeof fetch
})
afterEach(() => {
  sent.length = 0
  refuse = false
  wide = true
  useRooms.getState().reset()
  useSession.setState({ status })
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale })
})

const body = (m: { container: FakeElement }) => m.container.ownerDocument!.body
const menuItems = (m: { container: FakeElement }) => body(m).querySelectorAll('[role="menuitem"]').map((x) => x.textContent)
const at = (min: number) => new Date(Date.parse('2026-11-07T09:00:00.000Z') - min * 60_000).toISOString()

describe('the menu by kind', () => {
  test('a group chat leaves, a DM and a team or everyone room hide, a hidden one shows again; 알림 설정 and 링크 복사 first', () => {
    // 상단에 고정 first (docs/DECISIONS.md "Pinned conversations"), 고정 해제 on a pinned one
    expect(roomMenuActions({ kind: 'group' })).toEqual(['pin', 'notify', 'copyLink', 'leave'])
    expect(roomMenuActions({ kind: 'dm' })).toEqual(['pin', 'notify', 'copyLink', 'hide'])
    expect(roomMenuActions({ kind: 'team' })).toEqual(['pin', 'notify', 'copyLink', 'hide'])
    expect(roomMenuActions({ kind: 'all' })).toEqual(['pin', 'notify', 'copyLink', 'hide'])
    expect(roomMenuActions({ kind: 'dm', pinnedAt: at(1) })).toEqual(['unpin', 'notify', 'copyLink', 'hide'])
    // a hidden one: no pin (hiding unpins it), 다시 보이기 at the end
    expect(roomMenuActions({ kind: 'dm', hidden: true })).toEqual(['notify', 'copyLink', 'show'])
    // a group chat is left, never hidden, even if a server marked one
    expect(roomMenuActions({ kind: 'group', hidden: true })).toEqual(['pin', 'notify', 'copyLink', 'leave'])
    // 이름 바꾸기 after 링크 복사 (the one list: docs/decisions/20261126-shared-menus.md), for those who may (Room.canRename: never a DM)
    expect(roomMenuActions({ kind: 'group', canRename: true })).toEqual(['pin', 'notify', 'copyLink', 'rename', 'leave'])
    expect(roomMenuActions({ kind: 'team', canRename: true })).toEqual(['pin', 'notify', 'copyLink', 'rename', 'hide'])
    expect(roomMenuActions({ kind: 'all', canRename: false })).toEqual(['pin', 'notify', 'copyLink', 'hide'])
    expect(roomLink('019a5f00-0000-7000-8000-00000000a001', 'https://acme.trina.app')).toBe('https://acme.trina.app/rooms/019a5f00-0000-7000-8000-00000000a001')
  })

  test('rendered: its words per kind, "더 보기" as its tooltip; 알림 설정 opens the levels; 숨기기 is sent and shown at once', async () => {
    useSession.setState({ status: { kind: 'signed-in', me } } as never)
    const rs = [room({ kind: 'group', name: 'Plan', canRename: true, groupId: null }), room({ kind: 'dm', name: null, peers: [BEN], groupId: null }), room({ kind: 'team' }), room({ kind: 'all', name: null, groupId: null })]
    useRooms.setState({ rooms: rs, loaded: true })
    const Menu = ({ id }: { id: string }) => <RoomMenu room={useRooms((s) => s.rooms.find((r) => r.id === id)!)} />
    const words = [ko('rooms.menu.notify'), ko('rooms.menu.copyLink')]
    const pin = ko('chat.pin')
    // "앱 추가" (docs/DECISIONS.md "Apps posting in rooms"): any member of a group chat or a DM; a team room's and the
    // everyone room's only for owners and admins (this person is a member)
    const apps = ko('roomApps.menuAdd')
    const want = [[pin, ...words, ko('chat.rename'), apps, ko('rooms.info.leavePrivate')], [pin, ...words, apps, ko('chat.hide')], [pin, ...words, ko('chat.hide')], [pin, ...words, ko('chat.hide')]]
    for (const [i, r] of rs.entries()) {
      const m = await mount(<MemoryRouter><Menu id={r.id} /></MemoryRouter>)
      try {
        expect(m.get('room-menu').getAttribute('aria-label')).toBe(ko('rooms.menu.label'))
        await m.click('room-menu')
        expect(menuItems(m)).toEqual(want[i]!)
        if (r.kind === 'team') {
          // 알림 설정: the room's own four levels
          await m.click('room-menu-notify')
          await m.until(() => body(m).querySelectorAll('[role="menuitemradio"]').length === 4, 'the levels')
          expect(body(m).querySelectorAll('[role="menuitemradio"]').map((x) => x.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false'])
        }
        if (r.kind === 'dm') {
          await m.click('room-menu-hide')
          // shown at once, then the server's copy
          expect(useRooms.getState().rooms.find((x) => x.id === r.id)!.hidden).toBe(true)
          await m.until(() => sent.some((s) => s.key === `PUT /api/rooms/${r.id}/hidden`), 'the PUT')
          expect(sent.find((s) => s.key === `PUT /api/rooms/${r.id}/hidden`)!.body).toEqual({ hidden: true })
          // the same menu now offers it back
          await m.click('room-menu')
          expect(menuItems(m)).toEqual([...words, apps, ko('rooms.menu.show')])
        }
      } finally { await m.unmount() }
    }
  })

  test('이름 바꾸기 of a private channel (a named group room): a name is required, so it stays a channel', async () => {
    useSession.setState({ status: { kind: 'signed-in', me } } as never)
    const r = room({ kind: 'group', name: 'Plan', canRename: true, groupId: null, peers: [BEN, CY] })
    useRooms.setState({ rooms: [r], loaded: true })
    renamed = (name) => ({ ...r, name })
    const m = await mount(<MemoryRouter><RoomMenu room={r} /><DialogHost /></MemoryRouter>)
    try {
      await m.click('room-menu')
      await m.click('room-menu-rename')
      const input = await m.until(() => m.find('dialog-input'), 'the prompt')
      expect(input.getAttribute('value') ?? (input as unknown as { value: string }).value).toBe('Plan')
      expect(body(m).textContent).toContain(ko('rooms.info.nameLabelPrivate'))
      // no way back to an unnamed group DM from here
      await m.type(input, '  ')
      expect(m.get('dialog-confirm').getAttribute('disabled')).not.toBeNull()
      await m.type(input, 'Launch')
      await m.click('dialog-confirm')
      await m.until(() => sent.find((x) => x.key === `PATCH /api/rooms/${r.id}`), 'the PATCH')
      expect(sent.find((x) => x.key === `PATCH /api/rooms/${r.id}`)!.body).toEqual({ name: 'Launch' })
    } finally { await m.unmount() }
  })

  test('a group DM (no name) offers "Turn into a private channel" in place of 이름 바꾸기: the name it is given moves it to Channels', async () => {
    useSession.setState({ status: { kind: 'signed-in', me } } as never)
    const r = room({ kind: 'group', name: null, canRename: true, groupId: null, peers: [BEN, CY] })
    useRooms.setState({ rooms: [r], loaded: true })
    renamed = (name) => ({ ...r, name })
    const m = await mount(<MemoryRouter><RoomMenu room={r} /><DialogHost /></MemoryRouter>)
    try {
      await m.click('room-menu')
      expect(menuItems(m)).toContain(ko('rooms.menu.makePrivate'))
      expect(menuItems(m)).toContain(ko('rooms.info.leave'))
      await m.click('room-menu-rename')
      const input = await m.until(() => m.find('dialog-input'), 'the prompt')
      expect(body(m).textContent).toContain(ko('rooms.menu.makePrivateBody'))
      expect(m.get('dialog-confirm').getAttribute('disabled')).not.toBeNull()
      await m.type(input, 'Launch')
      await m.click('dialog-confirm')
      await m.until(() => sent.find((x) => x.key === `PATCH /api/rooms/${r.id}`), 'the PATCH')
      expect(sent.find((x) => x.key === `PATCH /api/rooms/${r.id}`)!.body).toEqual({ name: 'Launch' })
      await m.until(() => useRooms.getState().rooms[0]!.name === 'Launch', 'the server\'s copy')
    } finally { await m.unmount() }
  })

  test('a refused hide is put back', async () => {
    useSession.setState({ status: { kind: 'signed-in', me } } as never)
    const r = room({ kind: 'team' })
    useRooms.setState({ rooms: [r], loaded: true })
    refuse = true
    await expect(useRooms.getState().setHidden(r.id, true)).rejects.toBeTruthy()
    expect(useRooms.getState().rooms[0]!.hidden).toBeUndefined()
  })

  test('withHidden marks or clears one room, nothing else', () => {
    const a = room(), b = room()
    const d = { rooms: [a, b], openRoomId: null, timeline: null, threadViews: {} }
    const hidden = withHidden(d, a.id, true)
    expect(hidden.rooms.map((r) => !!r.hidden)).toEqual([true, false])
    expect('hidden' in withHidden(hidden, a.id, false).rooms[0]!).toBe(false)
    expect(withHidden(d, a.id, false)).toEqual(d)
  })
})

describe('opening a hidden room shows it again only when it was a choice', () => {
  test('a tap, a link or a notice: yes; Back or Forward in the app, or the page reloading: no', () => {
    // in the app: a tap on a row, a notice's click (navigateTo), a redirect
    expect(openedByChoice('PUSH', false, 'navigate')).toBe(true)
    expect(openedByChoice('REPLACE', false, 'reload')).toBe(true)
    // the page opened on the room (a link, a push notice): the router's first entry, loaded by navigation
    expect(openedByChoice('POP', true, 'navigate')).toBe(true)
    expect(openedByChoice('POP', true, undefined)).toBe(true)
    // Back or Forward inside the app
    expect(openedByChoice('POP', false, 'navigate')).toBe(false)
    // a refresh, the app reloading itself after an update, the browser's back into the page
    expect(openedByChoice('POP', true, 'reload')).toBe(false)
    expect(openedByChoice('POP', true, 'back_forward')).toBe(false)
  })
})

describe('a row\'s 알림 설정 and its sheet', () => {
  test('Esc in a row\'s level menu gives the keyboard back to the row\'s "⋯"; a finger held on an item is no new long press', async () => {
    useSession.setState({ status: { kind: 'signed-in', me } } as never)
    const r = room({ kind: 'team', notify: { own: null, byDefault: 'mentions', level: 'mentions' } })
    useRooms.setState({ rooms: [r], loaded: true })
    let pressed = 0
    const m = await mount(<MemoryRouter><ul><li onPointerDown={() => pressed++}><RoomMenu room={r} title="t" /></li></ul></MemoryRouter>)
    try {
      const more = m.get('room-menu')
      // the bare level menu's button is not on screen (display: none): the fake document has no layout, so say so
      Object.defineProperty(m.get('room-notify-row'), 'offsetParent', { get: () => null })
      await m.click('room-menu')
      await m.click('room-menu-notify')
      await m.until(() => body(m).querySelectorAll('[role="menuitemradio"]').length === 4, 'the levels')
      const item = body(m).querySelector('[role="menuitemradio"]')!
      // a finger on the item: the row under it hears nothing
      item.dispatchEvent(Object.assign(new FakeEvent('pointerdown', { bubbles: true, cancelable: true }), { pointerType: 'touch', clientX: 1, clientY: 1 }))
      expect(pressed).toBe(0)
      await m.settle(0)
      // the keyboard is in the level menu (its chosen one)
      expect(m.container.ownerDocument!.activeElement).toBe(item)
      const esc = Object.assign(new FakeEvent('keydown', { bubbles: true, cancelable: true }), { key: 'Escape' })
      item.dispatchEvent(esc)
      await m.until(() => body(m).querySelectorAll('[role="menuitemradio"]').length === 0, 'the levels closed')
      expect(m.container.ownerDocument!.activeElement).toBe(more)
    } finally { await m.unmount() }
  })
})

describe('hidden rooms count nowhere', () => {
  const hiddenDm = room({ kind: 'dm', name: null, peers: [CY], unreadCount: 4, mentioned: true, hidden: true, notify: { own: null, byDefault: 'all', level: 'all' } })
  const shown = room({ kind: 'dm', name: null, peers: [BEN], unreadCount: 2, notify: { own: null, byDefault: 'all', level: 'all' } })

  test('the 대화 tab, the one count n, a room that wants me, the sound', () => {
    expect(totalUnread([hiddenDm, shown])).toBe(2)
    expect(roomWantsMe(hiddenDm)).toBe(false)
    expect(roomWantsMe(shown)).toBe(true)
    expect(attentionCount([], [hiddenDm, shown]).n).toBe(2)
    expect(shownInLists([hiddenDm, shown]).map((r) => r.id)).toEqual([shown.id])
    // the room on screen stays in the lists, hidden or not
    expect(shownInLists([hiddenDm, shown], hiddenDm.id)).toHaveLength(2)
    const msg = message({ roomId: hiddenDm.id, seq: 9, author: CY })
    expect(shouldRing({ roomId: hiddenDm.id, room: hiddenDm, message: msg, meId: ME.id, replay: false, seen: false, viewing: null })).toBe(false)
    expect(shouldRing({ roomId: shown.id, room: shown, message: msg, meId: ME.id, replay: false, seen: false, viewing: null })).toBe(true)
  })

  test('the 대화 tab on a phone: its count and its "?" leave the hidden room out', async () => {
    wide = false
    useRooms.setState({ rooms: [hiddenDm, shown], loaded: true })
    const m = await mount(<MemoryRouter initialEntries={['/rooms']}><BottomTabs /></MemoryRouter>)
    try {
      expect(m.get('tab-chats-unread').getAttribute('data-ai-waits')).toBeNull()
      // the shown DM's 2 messages (what the app icon counts for it), the hidden one's 4 left out
      expect(m.get('tab-chats-unread').textContent).toStartWith('2')
    } finally { await m.unmount() }
  })

  test('a row of the 대화 list: its "⋯" named after the room; a right-click opens it', async () => {
    useSession.setState({ status: { kind: 'signed-in', me } } as never)
    const r = room({ name: '방 1', activityAt: at(1) })
    useRooms.setState({ rooms: [r], loaded: true, failed: null })
    const m = await mount(<MemoryRouter initialEntries={['/']}><ul><RoomRow room={r} onNavigate={() => {}} /></ul></MemoryRouter>)
    try {
      const row = m.get('sidebar-room-row')
      expect(row.querySelector('[data-testid="sidebar-room-menu"]')!.getAttribute('aria-label')).toBe(ko('rooms.menu.rowLabel', { name: '방 1' }))
      const e = new FakeEvent('contextmenu', { bubbles: true, cancelable: true })
      await m.settle(0)
      row.querySelector('[data-testid="sidebar-room"]')!.dispatchEvent(e)
      await m.until(() => menuItems(m).length === 5, 'the menu')
      expect(e.defaultPrevented).toBe(true)
      // Move to section second, under Pin (docs/decisions/20261121-personal-sidebar-sections.md)
      expect(menuItems(m)).toEqual([ko('chat.pin'), ko('sidebarSections.moveTo'), ko('rooms.menu.notify'), ko('rooms.menu.copyLink'), ko('chat.hide')])
    } finally {
      await m.unmount()
    }
  })
})

describe('the conversations page', () => {
  const Where = () => <span data-testid="where">{useLocation().pathname}</span>
  const page = () => (
    <MemoryRouter initialEntries={['/rooms']}>
      <Routes>
        <Route path="/rooms" element={<RoomsPage />} />
        <Route path="/rooms/:id" element={<Where />} />
      </Routes>
    </MemoryRouter>
  )

  test('"숨긴 대화 N" at the end, folded; opened: each with 다시 보이기, which is sent and brings the row back', async () => {
    wide = false
    useSession.setState({ status: { kind: 'signed-in', me } } as never)
    const hid = room({ kind: 'dm', name: null, peers: [CY], hidden: true, groupId: null })
    useRooms.setState({ rooms: [room({ name: '디자인' }), hid], loaded: true, failed: null })
    try { localStorage.removeItem('mycel.rooms.hiddenOpen') } catch { /* none */ }
    const m = await mount(page())
    try {
      expect(body(m).querySelectorAll('[data-testid="rooms-row"]')).toHaveLength(1)
      expect(m.get('rooms-hidden-toggle').textContent).toBe(ko('rooms.hidden.title', { n: 1 }))
      expect(m.get('rooms-hidden-toggle').getAttribute('aria-expanded')).toBe('false')
      expect(m.find('rooms-hidden-row')).toBeNull()
      await m.click('rooms-hidden-toggle')
      expect(m.get('rooms-hidden-row').textContent).toContain(CY.name)
      expect(m.get('rooms-hidden-show').getAttribute('aria-label')).toBe(ko('rooms.menu.showName', { name: CY.name }))
      await m.click('rooms-hidden-show')
      await m.until(() => sent.some((s) => s.key === `PUT /api/rooms/${hid.id}/hidden`), 'the PUT')
      expect(sent.find((s) => s.key === `PUT /api/rooms/${hid.id}/hidden`)!.body).toEqual({ hidden: false })
      await m.until(() => body(m).querySelectorAll('[data-testid="rooms-row"]').length === 2, 'the row back')
      expect(m.find('rooms-hidden')).toBeNull()
    } finally {
      await m.unmount()
      try { localStorage.removeItem('mycel.rooms.hiddenOpen') } catch { /* none */ }
    }
  })

  test('a phone: the panel\'s sections in its order (전체 first); someone with no 1:1 or group yet gets the quiet start line', async () => {
    wide = false
    useSession.setState({ status: { kind: 'signed-in', me } } as never)
    const dm = room({ kind: 'dm', name: null, peers: [CY], groupId: null })
    useRooms.setState({ rooms: [dm, room({ name: '개발팀' }), room({ kind: 'all', name: null })], loaded: true, failed: null })
    const m = await mount(page())
    try {
      const sections = body(m).querySelectorAll('[data-testid="rooms-section"]')
      expect(sections.map((x) => x.getAttribute('data-section'))).toEqual(['team', 'dm'])
      expect(sections[0]!.querySelectorAll('[data-testid="rooms-row"]')).toHaveLength(2)
      expect(m.find('rooms-start-hint')).toBeNull()
      useRooms.setState({ rooms: [room({ kind: 'all', name: null })] })
      await m.until(() => m.find('rooms-start-hint'), 'the start line')
      expect(m.get('rooms-start-hint').textContent).toBe(ko('rooms.startHint'))
    } finally { await m.unmount() }
  })

  test('a phone: a long press on a row opens its menu with the room\'s name on top; the finger lifting opens no room', async () => {
    wide = false
    useSession.setState({ status: { kind: 'signed-in', me } } as never)
    useRooms.setState({ rooms: [room({ name: '개발팀' })], loaded: true, failed: null })
    const m = await mount(page())
    try {
      const row = m.get('rooms-row')
      const press = (type: string) => row.dispatchEvent(Object.assign(new FakeEvent(type, { bubbles: true, cancelable: true }), { pointerType: 'touch', clientX: 20, clientY: 20 }))
      await m.settle(0)
      press('pointerdown')
      await m.settle(600)
      press('pointerup')
      await m.until(() => menuItems(m).length === 5, 'the sheet')
      // the phone's sheet has Move to section too, second (the computer's row "⋯" has it in the same place)
      expect(menuItems(m)).toEqual([ko('chat.pin'), ko('sidebarSections.moveTo'), ko('rooms.menu.notify'), ko('rooms.menu.copyLink'), ko('chat.hide')])
      expect(m.get('menu-sheet-title').textContent).toBe('개발팀')
      // the click that follows the finger lifting is no tap on the row
      await m.click(row)
      expect(m.find('where')).toBeNull()
    } finally { await m.unmount() }
  })
})
