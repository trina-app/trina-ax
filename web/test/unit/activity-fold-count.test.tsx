// 알림's number and the rows of 나를 부른 것 (QA 12-11: the rail said 6 over 4 dots, one of them a "3회" fold). The number
// is the server's callsUnreadCount, the unread notices (lib/activityKinds.ts callsCount; the server does not fold: the
// fold is by the person's own day and words). A fold of the same words that day (foldSame) stands for as many as it
// holds unread, and its mark says that number (rowUnread), so the rows' marks add up to the number on the rail.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { activityTabHas, InboxNotification, uuidv7, type Me } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { useSession } from '../../src/store/session'
import { ActivityPanel } from '../../src/components/panels/ActivityPanel'
import { callsCount, rowUnread } from '../../src/lib/activityKinds'
import { installDom, mount, removeDom } from './dom-host'
import { ME } from './rooms-fixtures'

setDefaultTimeout(30_000)
// one day for every row (a fold is within a day): today at noon, a few minutes apart
const at = (min: number) => { const d = new Date(); d.setHours(12, min, 0, 0); return d.toISOString() }
const mention = (min: number, read = false) => InboxNotification.parse({
  id: uuidv7(), eventType: 'room.mention', sourceId: uuidv7(), code: 'room.mention', createdAt: at(min), readAt: read ? at(min) : null, chatId: null, link: 'room', outcome: null,
  room: { id: uuidv7(), kind: 'team', name: '마케팅', from: '민준', fromId: 'minjun', message: uuidv7(), preview: '확인해 주세요', count: 1, people: 1, at: at(min), reason: 'mention' },
})
// Trina's answer to my ask, three times the same words that day: one row, "3회"
const done = (min: number, read = false) => InboxNotification.parse({ id: uuidv7(), eventType: 'dev_env.job', sourceId: uuidv7(), code: 'dev_env.job', createdAt: at(min), readAt: read ? at(min) : null, chatId: null, link: null, outcome: null })

const me = { user: { id: ME.id, username: ME.id, name: ME.name, email: null, role: 'member', locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} }, groups: [],
  team: { name: 'Acme', defaultLocale: 'ko' }, session: { id: uuidv7(), client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' }, server: { version: '0', dev: false, timeZone: 'Asia/Seoul' } } as unknown as Me
const realFetch = globalThis.fetch
const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
let inbox: InboxNotification[] = []
let read = false
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'ko' })
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://x')
    if (url.pathname === '/api/notifications') {
      read = true
      // as the server counts (notifications/service.ts list): every unread notice under 나를 부른 것, unfolded
      const calls = inbox.filter((x) => !x.readAt && activityTabHas(x, 'calls')).length
      return new Response(JSON.stringify({ items: inbox, nextCursor: null, unreadCount: inbox.filter((x) => !x.readAt).length, callsUnreadCount: calls }), { headers: { 'content-type': 'application/json' } })
    }
    return new Response('{"error":{"code":"not_found","message":"x"}}', { status: 404, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  useSession.setState({ status })
  useLocaleStore.setState({ locale })
  removeDom()
})

test('rowUnread: its own and the unread ones folded under it', () => {
  expect(rowUnread(done(1))).toBe(1)
  expect(rowUnread(done(1, true))).toBe(0)
  expect(rowUnread(done(3), [done(2), done(1)])).toBe(3)
  expect(rowUnread(done(3), [done(2, true), done(1, true)])).toBe(1)
  expect(rowUnread(done(3, true), [done(2), done(1, true)])).toBe(1)
})

test('나를 부른 것: the rows\' marks add up to 알림\'s number; a fold of three unread says 3', async () => {
  inbox = [mention(30), done(20), done(19), done(18), mention(10), mention(5, true)]
  const number = callsCount({ unreadCount: 0, callsUnreadCount: inbox.filter((x) => !x.readAt && activityTabHas(x, 'calls')).length })
  expect(number).toBe(5)
  useSession.setState({ status: { kind: 'signed-in', me } } as never)
  const m = await mount(<MemoryRouter initialEntries={['/activity?tab=calls']}><ActivityPanel /></MemoryRouter>)
  try {
    await m.until(() => read && m.container.ownerDocument!.body.querySelectorAll('[data-testid="activity-panel-row"]').length > 0, 'the rows')
    const body = m.container.ownerDocument!.body
    // four rows: two mentions, the fold, a read mention
    expect(body.querySelectorAll('[data-testid="activity-panel-row"]').length).toBe(4)
    expect(m.get('activity-panel-times').textContent).toContain('3회')
    const marks = [...body.querySelectorAll('[data-testid="activity-panel-dot"]')]
    expect(marks.length).toBe(3)
    // the fold's mark says 3; the others are plain dots
    expect(marks.map((d) => d.getAttribute('data-count'))).toContain('3')
    const sum = marks.reduce((n, d) => n + Number(d.getAttribute('data-count') ?? 1), 0)
    expect(sum).toBe(number)
  } finally { await m.unmount() }
})
