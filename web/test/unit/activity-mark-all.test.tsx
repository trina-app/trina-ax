// 알림's "Mark all as read" (pages/Activity.tsx, QA TC-457; docs/decisions/20261209-simple-member-ui-2.md): shown only
// while the open tab (전체 or 나를 부른 것) has something unread, one call for the tab (POST /api/notifications/read),
// the tab's rows and dot read at once, the rest left as it is.
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { activityTabHas, InboxNotification, uuidv7, type ActivityTab, type Me } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { useRooms } from '../../src/store/rooms'
import { useSession } from '../../src/store/session'
import Activity from '../../src/pages/Activity'
import { installDom, mount, removeDom, type Mounted } from './dom-host'
import { ME } from './rooms-fixtures'

setDefaultTimeout(30_000)
const minute = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
const roomRow = (n: number, code: 'room.dm' | 'room.mention', room: Record<string, unknown>) => InboxNotification.parse({
  id: uuidv7(), eventType: code, sourceId: uuidv7(), code, createdAt: minute(n), readAt: null, chatId: null, link: 'room', outcome: null,
  room: { id: uuidv7(), from: '민준', fromId: 'minjun', message: uuidv7(), preview: `line ${n}`, count: 1, people: 1, at: minute(n), ...room },
})
const fresh = () => [
  roomRow(1, 'room.mention', { kind: 'team', name: '마케팅', reason: 'mention' }),
  roomRow(2, 'room.dm', { kind: 'dm', name: null, reason: 'reply', thread: uuidv7() }),
  InboxNotification.parse({ id: uuidv7(), eventType: 'connection.reconnect', sourceId: 's-1', code: 'connection.reconnect', createdAt: minute(3), readAt: null, chatId: null, link: 'connections', outcome: null }),
]

const me = { user: { id: ME.id, username: ME.id, name: ME.name, email: null, role: 'member', locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} }, groups: [],
  team: { name: 'Acme', defaultLocale: 'ko' }, session: { id: uuidv7(), client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' }, server: { version: '0', dev: false, timeZone: 'Asia/Seoul' } } as unknown as Me
const realFetch = globalThis.fetch
const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })

/** the server's inbox, as the fake server keeps it, and what "Mark all as read" was sent */
let inbox: InboxNotification[] = []
const sent: { tab: ActivityTab; only?: 'rooms' }[] = []
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'ko' })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x')
    const method = init?.method ?? 'GET'
    if (method === 'GET' && url.pathname === '/api/notifications') {
      const items = url.searchParams.get('only') === 'rooms' ? inbox.filter((x) => x.room) : inbox
      const unread = inbox.filter((x) => !x.readAt)
      return json({ items, nextCursor: null, unreadCount: unread.length, callsUnreadCount: unread.filter((x) => activityTabHas(x, 'calls')).length, roomUnreadCount: unread.filter((x) => x.room).length })
    }
    if (method === 'POST' && url.pathname === '/api/notifications/read') {
      const body = JSON.parse(String(init?.body)) as { tab: ActivityTab; only?: 'rooms' }
      sent.push(body)
      let read = 0
      inbox = inbox.map((x) => {
        if (x.readAt || !activityTabHas(x, body.tab) || (body.only === 'rooms' && !x.room)) return x
        read++
        return { ...x, readAt: new Date().toISOString() }
      })
      return json({ read })
    }
    return json({ error: { code: 'not_found', message: url.pathname } }, 404)
  }) as unknown as typeof fetch
})
afterEach(() => {
  sent.length = 0
  useRooms.getState().reset()
  useSession.setState({ status })
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale })
})

async function open(search: string): Promise<Mounted> {
  useSession.setState({ status: { kind: 'signed-in', me } } as never)
  useRooms.setState({ rooms: [], loaded: true })
  const m = await mount(<MemoryRouter initialEntries={[`/activity${search}`]}><Activity /></MemoryRouter>)
  await m.until(() => m.find('notification-item'), 'the rows')
  return m
}
const unreadRows = (m: Mounted) => m.container.ownerDocument!.body.querySelectorAll('[data-unread]').length

test('나를 부른 것 (an old ?tab=mentions link picks it): one call for the tab; its rows (the mention and the DM\'s reply) and dot read at once, the app\'s notice stays; gone when nothing is left', async () => {
  inbox = fresh()
  const m = await open('?tab=mentions')
  try {
    expect(m.get('activity-tab-calls').getAttribute('aria-selected')).toBe('true')
    expect(m.find('activity-tab-calls-unread')).not.toBeNull()
    await m.click('activity-mark-all-read')
    await m.until(() => !m.find('activity-tab-calls-unread'), 'the dot gone')
    expect(sent).toEqual([{ tab: 'calls' }])
    expect(m.find('activity-mark-all-read')).toBeNull()
    expect(inbox.filter((x) => !x.readAt).map((x) => x.code)).toEqual(['connection.reconnect'])
  } finally { await m.unmount() }
})

test('two tabs only: 전체 · 나를 부른 것; an old ?tab=dms or ?tab=threads opens 전체 with every row; no 안 읽음 switch', async () => {
  for (const old of ['dms', 'threads']) {
    inbox = fresh()
    const m = await open(`?tab=${old}`)
    try {
      const tabs = [...m.get('activity-tabs').querySelectorAll('[role="tab"]')].map((x) => x.getAttribute('data-testid'))
      expect(tabs).toEqual(['activity-tab-all', 'activity-tab-calls'])
      expect(m.get('activity-tab-all').getAttribute('aria-selected')).toBe('true')
      expect(unreadRows(m)).toBe(3)
      expect(m.find('activity-unreads')).toBeNull()
    } finally { await m.unmount() }
  }
})

test('All: every unread notice, the app\'s own too; no button once all is read', async () => {
  inbox = fresh()
  const m = await open('')
  try {
    expect(unreadRows(m)).toBe(3)
    await m.click('activity-mark-all-read')
    await m.until(() => unreadRows(m) === 0, 'every row read')
    expect(sent).toEqual([{ tab: 'all' }])
    expect(m.find('activity-mark-all-read')).toBeNull()
    for (const tab of ['all', 'calls']) expect(m.find(`activity-tab-${tab}-unread`)).toBeNull()
    expect(inbox.every((x) => x.readAt)).toBe(true)
  } finally { await m.unmount() }
})

test('an old link to 대화\'s 멘션·스레드 (?in=chats) opens the one Activity: every row, and All marks them all', async () => {
  inbox = fresh()
  const m = await open('?in=chats')
  try {
    expect(unreadRows(m)).toBe(3)
    await m.click('activity-mark-all-read')
    await m.until(() => sent.length === 1, 'the call')
    expect(sent).toEqual([{ tab: 'all' }])
    await m.until(() => unreadRows(m) === 0, 'every row read')
  } finally { await m.unmount() }
})

test('nothing unread in the tab: no button', async () => {
  // the mention and the DM's reply read: nothing calls me
  inbox = fresh().map((x) => (x.room ? { ...x, readAt: minute(0) } : x))
  const m = await open('?tab=mentions')
  try {
    await m.settle(50)
    expect(m.find('activity-mark-all-read')).toBeNull()
  } finally { await m.unmount() }
})
