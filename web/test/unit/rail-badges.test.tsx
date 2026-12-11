// The new navigation's rail (docs/AGENTS/plan/20261112-1839-nav-rail.md §2.1, phase P1): the marks on its places
// (components/rail/railBadges.ts), when the list panel folds (rail/railPanel.ts), and the rail itself: the five places in
// order with their names, the lit one, a member's logo that is not a button.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { Me } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { BottomTabs } from '../../src/components/BottomTabs'
import { Rail } from '../../src/components/rail/Rail'
import { activityMark, aiMark, chatsMark, projectsMark, unreadRooms } from '../../src/components/rail/railBadges'
import { attentionCount } from '@mycel/shared/api'
import { roomFolderPill } from '../../src/components/nav/NavFolders'
import { readChatMentions, resetChatMentions } from '../../src/store/chatMentions'
import { PANEL_ALWAYS_BOTH_PX, panelAlwaysBothPx, panelState } from '../../src/components/rail/railPanel'
import { THREE_MIN } from '../../src/lib/roomColumns'
import { useInbox } from '../../src/store/inbox'
import { useChats } from '../../src/store/chats'
import { useRooms } from '../../src/store/rooms'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'
import { room } from './rooms-fixtures'

const ko = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('ko', k, p)

describe('marks', () => {
  test('트리나: "?" when an AI chat waits on me, a dot for an unseen answer, nothing otherwise', () => {
    expect(aiMark({ chats: 0, chatAsk: false })).toBeNull()
    expect(aiMark({ chats: 2, chatAsk: true })).toEqual({ kind: 'ask' })
    expect(aiMark({ chats: 1, chatAsk: false })).toEqual({ kind: 'dot' })
  })

  test('대화: the rooms\' part of the app icon\'s number (messages, not conversations), muted and hidden left out; no dot for notices', () => {
    // the second, a channel at its default (mentions only) with plain messages, is only bold: not counted; nor is the
    // third, read to its end with a followed thread's new replies (they are notices in 활동: QA TC-5363)
    const rooms = [room({ kind: 'group', unreadCount: 12 }), room({ unreadCount: 7 }), room({ unreadCount: 0, threadsUnread: 2 }), room({ unreadCount: 4, muted: true }), room({ unreadCount: 3, hidden: true }), room()]
    expect(unreadRooms(rooms)).toBe(1)
    // the group chat's 12 messages, as the icon counts them (the owner 12-11: icon 14, the app 4 conversations)
    expect(chatsMark(rooms)).toEqual({ kind: 'count', n: 12 })
    expect(attentionCount([], rooms).rooms).toBe(12)
    // a DM with 10 messages, a group chat with 3, a channel that mentions me (1, not its 40): the icon's 14 is 대화's 14
    const owner = [room({ kind: 'dm', unreadCount: 10 }), room({ kind: 'group', unreadCount: 3 }), room({ unreadCount: 40, mentioned: true })]
    expect(attentionCount([], owner).n).toBe(14)
    expect(chatsMark(owner)).toEqual({ kind: 'count', n: attentionCount([], owner).n })
    // mixed: a muted DM, a hidden DM, a mention-only channel with plain messages, one with a mention, one with only a
    // mention in a thread, a followed thread's reply without a mention, a group chat; 대화 is always the icon's rooms part
    const mixed = [
      room({ kind: 'dm', unreadCount: 6, muted: true }), room({ kind: 'dm', unreadCount: 5, hidden: true }), room({ unreadCount: 9 }),
      room({ unreadCount: 30, mentioned: true }), room({ unreadCount: 0, threadsUnread: 1, mentioned: true }), room({ kind: 'group', unreadCount: 0, threadsUnread: 4 }),
      room({ kind: 'group', unreadCount: 2 }),
    ]
    expect(attentionCount([], mixed).rooms).toBe(4)
    expect(chatsMark(mixed)).toEqual({ kind: 'count', n: attentionCount([], mixed).rooms })
    expect(roomFolderPill(mixed.filter((r) => !r.mentioned))).toEqual({ kind: 'unread', n: attentionCount([], mixed.filter((r) => !r.mentioned)).rooms })
    // a hidden room does not mark the rail (it shows nowhere)
    expect(chatsMark([room({ unreadCount: 1, hidden: true })])).toBeNull()
    // a mention row unread in Activity, its room read meanwhile: 활동 counts it, 대화 does not (one Activity)
    expect(chatsMark([room()])).toBeNull()
  })

  test('프로젝트: projects with an unread mention of me or unread messages I did not mute (projects, not messages)', () => {
    const c = (id: string, projectId: string | null, o: object = {}) => ({ id, projectId, ...o })
    expect(projectsMark([], [c('a', 'p1')])).toBeNull()
    // a mention in p1 (the list's count), unread messages in p1 and p2, a muted chat in p3, a chat outside projects
    expect(projectsMark(['p1'], [c('a', 'p1', { unreadCount: 4 }), c('b', 'p2', { unreadCount: 1 }), c('m', 'p3', { unreadCount: 9, muted: true }), c('x', null, { unreadCount: 2 })])).toEqual({ kind: 'count', n: 2 })
    expect(projectsMark(['p1', 'p2'], [])).toEqual({ kind: 'count', n: 2 })
  })

  test('알림: a number for the unread rows that call me (mentions, Trina\'s answers), else a dot for any unread row', () => {
    expect(activityMark(0, 0)).toBeNull()
    expect(activityMark(3, 5)).toEqual({ kind: 'count', n: 3 })
    expect(activityMark(0, 4)).toEqual({ kind: 'dot' })
  })
})

describe('panel', () => {
  test('always from 1052 px; below, folded by a thread or side panel, hidden by the person', () => {
    expect(panelState({ wide: true, crowded: true, hidden: true })).toBe('shown')
    expect(panelState({ wide: false, crowded: false, hidden: false })).toBe('shown')
    expect(panelState({ wide: false, crowded: true, hidden: false })).toBe('folded')
    expect(panelState({ wide: false, crowded: false, hidden: true })).toBe('hidden')
    expect(panelState({ wide: false, crowded: true, hidden: true })).toBe('hidden')
  })
  test('a room with its thread and side chat both open: folded below 1448 px, whatever the person chose; back when one closes', () => {
    // (`both`: the two are open and the window is narrower than PANEL_ALWAYS_BOTH_PX)
    expect(panelState({ wide: true, crowded: true, hidden: false, both: true })).toBe('folded')
    expect(panelState({ wide: true, crowded: true, hidden: true, both: true })).toBe('folded')
    expect(panelState({ wide: false, crowded: true, hidden: false, both: true })).toBe('folded')
    expect(panelState({ wide: false, crowded: true, hidden: true, both: true })).toBe('hidden')
    expect(panelState({ wide: true, crowded: true, hidden: false, both: false })).toBe('shown')
    // the rail at its widest, the list at its widest default and the three columns
    expect(PANEL_ALWAYS_BOTH_PX).toBe(88 + 300 + THREE_MIN)
    expect(PANEL_ALWAYS_BOTH_PX).toBe(1448)
  })
  test('a list the person dragged wider (or narrower) moves the fold line with its real width', () => {
    expect(panelAlwaysBothPx(null)).toBe(1448)
    expect(panelAlwaysBothPx(400)).toBe(88 + 400 + THREE_MIN)
    expect(panelAlwaysBothPx(240)).toBe(88 + 240 + THREE_MIN)
  })
})

const me = (role: 'owner' | 'member') => ({
  user: { id: 'mina', username: 'mina', name: 'Mina', title: null, email: null, role, locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'ko', chatTrashRetentionDays: 14 }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'hosted' },
}) as unknown as Me
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })

describe('Rail', () => {
  const realFetch = globalThis.fetch
  const localeBefore = useLocaleStore.getState().locale
  const sessionBefore = useSession.getState().status
  const roomsBefore = useRooms.getState()
  beforeAll(() => {
    installDom()
    useLocaleStore.setState({ locale: 'ko' })
    ;(globalThis as Record<string, unknown>).matchMedia = (q: string) => ({ matches: q === '(min-width: 768px)', addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
    globalThis.fetch = (async (input: RequestInfo | URL) =>
      String(input).includes('/api/notifications') ? json({ items: [], nextCursor: null, unreadCount: 5, roomUnreadCount: 2 }) : json({ error: { code: 'not_found', message: String(input) } }, 404)) as unknown as typeof fetch
  })
  afterAll(() => {
    globalThis.fetch = realFetch
    removeDom()
    useLocaleStore.setState({ locale: localeBefore })
    useSession.setState({ status: sessionBefore })
  })
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
  })
  afterEach(() => {
    useRooms.setState(roomsBefore, true)
    useInbox.setState({ unread: 0 })
  })

  const draw = async (role: 'owner' | 'member', path: string) => {
    useSession.setState({ status: { kind: 'signed-in', me: me(role) } } as never)
    useRooms.setState({ rooms: [room({ kind: 'group', unreadCount: 3 }), room({ unreadCount: 6 }), room({ unreadCount: 1, mentioned: true }), room({ unreadCount: 9, muted: true })], loaded: true, failed: null })
    const m = await mount(<MemoryRouter initialEntries={[path]}><Rail showList={false} /></MemoryRouter>)
    // the notices' count arrives from GET /api/notifications
    await m.until(() => m.find('rail-activity-mark'), 'the notices counted')
    return m
  }

  test('ja labels in full on up to two lines, never an ellipsis (プロジ…, アクテ…: QA 2026-11-22 F15)', async () => {
    useLocaleStore.setState({ locale: 'ja' })
    const m = await draw('owner', '/rooms')
    try {
      const labels = m.container.querySelectorAll('[data-testid="rail-label"]')
      expect(labels.length).toBe(5)
      expect(labels.map((l) => l.textContent)).toContain(translate('ja', 'projects.title'))
      expect(labels.map((l) => l.textContent)).toContain(translate('ja', 'inbox.title'))
      for (const l of labels) {
        expect(l.getAttribute('class')).toContain('line-clamp-2')
        expect(l.getAttribute('class')).not.toContain('truncate')
      }
    } finally {
      await m.unmount()
      useLocaleStore.setState({ locale: 'ko' })
    }
  })

  test('five places in the phone tabs\' order, each with its name; the page\'s place lit; 대화 counts rooms, 활동 every notice', async () => {
    const m = await draw('owner', '/rooms')
    try {
      // Tab stops in order: the logo, the five places, my photo (no 더보기: docs/decisions/20261210-remove-more-menu.md)
      const stops = m.container.querySelectorAll('[data-rail-stop]')
      expect(stops.map((a) => a.getAttribute('data-testid'))).toEqual(['team-menu', 'rail-ai', 'rail-chats', 'rail-projects', 'rail-files', 'rail-activity', 'account-menu'])
      const names = ['트리나', ko('tabs.chats'), ko('projects.title'), ko('sidebar.files'), ko('inbox.title')]
      stops.slice(1, 6).forEach((a, i) => expect(a.textContent).toContain(names[i]!))
      expect(m.get('rail-chats').getAttribute('aria-current')).toBe('page')
      expect(m.get('rail-ai').getAttribute('aria-current')).toBeNull()
      // the app icon's rooms part: the group chat's 3 messages and 1 for the channel that mentions me (the muted one and
      // the channel's plain messages left out), not two conversations
      expect(m.get('rail-chats-mark').getAttribute('data-n')).toBe('4')
      // 5 notices, 2 of them conversation rows: all 5 on 활동, the one Activity
      expect(m.get('rail-activity-mark').getAttribute('data-n')).toBe('5')
      expect(m.container.querySelector('[data-testid="rail-files-mark"]')).toBeNull()
      expect(m.container.querySelector('[data-testid="rail-projects-mark"]')).toBeNull()
      // owners and admins: the logo opens the team menu
      expect(m.get('team-menu').tagName.toLowerCase()).toBe('button')
    } finally {
      await m.unmount()
    }
  })

  test('the team hides its chat rooms: no 대화방 and no 더보기; a room\'s address (its notice) lights 알림; the tab bar has no 대화방', async () => {
    const base = me('member')
    useSession.setState({ status: { kind: 'signed-in', me: { ...base, team: { ...base.team, teamChat: 'hidden' } } } } as never)
    useRooms.setState({ rooms: [room({ kind: 'group', unreadCount: 2 })], loaded: true, failed: null })
    const m = await mount(<MemoryRouter initialEntries={['/rooms/r1']}><Rail showList={false} /></MemoryRouter>)
    const tabs = await mount(<MemoryRouter initialEntries={['/files']}><BottomTabs /></MemoryRouter>)
    try {
      await m.until(() => m.find('rail-activity'), 'the rail')
      expect(m.find('rail-chats')).toBeNull()
      expect(m.find('rail-more')).toBeNull()
      expect(m.get('rail-activity').getAttribute('aria-current')).toBe('page')
      expect(tabs.find('tab-chats')).toBeNull()
      expect(tabs.find('tab-files')).not.toBeNull()
    } finally {
      await m.unmount()
      await tabs.unmount()
    }
  })

  test('the phone\'s 대화 tab shows the rail\'s number for the same rooms (one rule: the app icon\'s rooms part)', async () => {
    const rail = await draw('member', '/files')
    const tabs = await mount(<MemoryRouter initialEntries={['/files']}><BottomTabs /></MemoryRouter>)
    try {
      await tabs.until(() => tabs.find('tab-chats-unread'), 'the 대화 tab counted')
      const n = rail.get('rail-chats-mark').getAttribute('data-n')
      expect(n).toBe('4')
      expect(tabs.get('tab-chats-unread').textContent).toBe(`${n}${ko('rail.unreadRooms', { n: 4 })}`)
    } finally {
      await tabs.unmount()
      await rail.unmount()
    }
  })

  // the owner 11-22: a team project's row showed "1" and the rail's 프로젝트 nothing ("모바일도 잘 생각해줘")
  test('프로젝트 on the rail and the phone tab: the projects with an unread thread mention of me; opening the chat clears both', async () => {
    const chatsBefore = useChats.getState()
    const mention = { id: 'n1', eventType: 'chat.thread_reply', sourceId: 'root1', code: 'chat.thread_reply', createdAt: '2026-11-22T00:00:00.000Z', readAt: null, outcome: null, chatId: 'c1', link: 'chat_thread', chatThread: { chatId: 'c1', rootId: 'root1', name: 'Bora', title: 'Launch plan', mention: true } }
    let read = false
    const fetchBefore = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input)
      if (u.includes('/api/notifications/n1/read') && init?.method === 'POST') { read = true; return json({ ok: true }) }
      if (u.includes('/api/notifications')) return json({ items: read ? [] : [mention], nextCursor: null, unreadCount: read ? 0 : 1, roomUnreadCount: 0 })
      return json({ error: { code: 'not_found', message: u } }, 404)
    }) as unknown as typeof fetch
    resetChatMentions()
    useChats.setState({ chats: [{ id: 'c1', title: 'Launch plan', projectId: 'p1', runState: 'idle', updatedAt: '2026-11-22T00:00:00.000Z' }], chatsLoaded: true } as never)
    const rail = await draw('member', '/files')
    const tabs = await mount(<MemoryRouter initialEntries={['/files']}><BottomTabs /></MemoryRouter>)
    try {
      await rail.until(() => rail.find('rail-projects-mark'), 'the 프로젝트 mark')
      expect(rail.get('rail-projects-mark').getAttribute('data-n')).toBe('1')
      expect(rail.get('rail-projects-mark-words').textContent).toBe(`, ${ko('rail.unreadProjects', { n: 1 })}`)
      await tabs.until(() => tabs.find('tab-projects-unread'), 'the 프로젝트 tab counted')
      expect(tabs.get('tab-projects-unread').textContent).toBe(`1${ko('rail.unreadProjects', { n: 1 })}`)
      // the chat opened (pages/Chat.tsx): both marks go, without a reload
      await readChatMentions('c1')
      expect(read).toBe(true)
      await rail.until(() => !rail.find('rail-projects-mark'), 'the 프로젝트 mark cleared')
      await tabs.until(() => !tabs.find('tab-projects-unread'), 'the 프로젝트 tab cleared')
    } finally {
      await tabs.unmount()
      await rail.unmount()
      globalThis.fetch = fetchBefore
      resetChatMentions()
      useChats.setState(chatsBefore, true)
    }
  })

  // UX review S2: the waiting chat may sit far down the list; 트리나's "?" opens it, from another place only (no loop)
  test('트리나 with "?" from another place opens the first waiting chat; lit, it opens its start', async () => {
    const chatsBefore = useChats.getState()
    const c = (id: string, o: object = {}) => ({ id, title: id, projectId: null, runState: 'idle', updatedAt: '2026-11-13T00:00:00.000Z', ...o })
    useChats.setState({ chats: [c('seen'), c('asks', { waiting: true }), c('asks2', { waiting: true })], chatsLoaded: true } as never)
    try {
      for (const [path, href] of [['/rooms', '/c/asks'], ['/files', '/c/asks'], ['/', '/'], ['/c/asks', '/']] as const) {
        const m = await draw('owner', path)
        try {
          expect(m.get('rail-ai-mark').getAttribute('data-mark')).toBe('ask')
          expect(m.get('rail-ai').getAttribute('href')).toBe(href)
        } finally {
          await m.unmount()
        }
      }
    } finally {
      useChats.setState(chatsBefore, true)
    }
  })

  // QA 12-02 #76: the "?" says what it means, and a card already seen (Chat.askSeen) no longer marks the rail; its row
  // keeps the "?" (the question still waits)
  test('트리나\'s "?" says it waits for my answer; a card I already saw does not keep it', async () => {
    const chatsBefore = useChats.getState()
    const c = (id: string, o: object = {}) => ({ id, title: id, projectId: null, runState: 'idle', updatedAt: '2026-11-13T00:00:00.000Z', ...o })
    try {
      useChats.setState({ chats: [c('asks', { waiting: true })], chatsLoaded: true } as never)
      let m = await draw('owner', '/rooms')
      try {
        expect(m.get('rail-ai-mark').getAttribute('data-mark')).toBe('ask')
        // QA 12-11: the standard dot in amber, as the phone's 트리나 tab, no "?" glyph
        expect(m.get('rail-ai-mark').textContent).toBe('')
        expect(m.get('rail-ai-mark').getAttribute('class')).toContain('bg-warn')
        expect(m.get('rail-ai-mark-words').textContent).toBe(', 트리나가 답을 기다려요')
      } finally { await m.unmount() }
      useChats.setState({ chats: [c('asks', { waiting: true, askSeen: true })], chatsLoaded: true } as never)
      m = await draw('owner', '/rooms')
      try { expect(m.find('rail-ai-mark')).toBeNull() } finally { await m.unmount() }
      // QA 12-04 #76: a card waiting inside a running answer that I saw (the server says askSeen) does not keep it either;
      // one I have not seen (a new one) does
      useChats.setState({ chats: [c('asks', { waiting: true, askSeen: true, runState: 'running' })], chatsLoaded: true } as never)
      m = await draw('owner', '/rooms')
      try { expect(m.find('rail-ai-mark')).toBeNull() } finally { await m.unmount() }
      useChats.setState({ chats: [c('asks', { waiting: true, runState: 'running' })], chatsLoaded: true } as never)
      m = await draw('owner', '/rooms')
      try { expect(m.get('rail-ai-mark').getAttribute('data-mark')).toBe('ask') } finally { await m.unmount() }
    } finally {
      useChats.setState(chatsBefore, true)
    }
  })

  // the owner 2026-11-18: a member's logo opens the team menu too (다른 팀으로 전환), with no admin item in it
  test("a member's logo is the team menu's button (closed); Admin is nowhere on the rail", async () => {
    const m = await draw('member', '/files')
    try {
      expect(m.get('team-menu').tagName.toLowerCase()).toBe('button')
      expect(m.get('team-menu').textContent).toContain('Acme')
      expect(m.find('team-dropdown')).toBeNull()
      expect(m.get('rail-files').getAttribute('aria-current')).toBe('page')
      expect(m.container.textContent).not.toContain(ko('sidebar.admin'))
    } finally {
      await m.unmount()
    }
  })
})
