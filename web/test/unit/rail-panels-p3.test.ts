// Phase P3 of the new navigation (docs/AGENTS/plan/20261112-1839-nav-rail.md): the rules under 활동's and 대화's lists
// beside the rail. 알림's two filters (lib/activityKinds.ts), its rows by day; 대화
// lists every room by kind (panels/RoomsByKind.tsx) and draws long lists in budgets.
import { describe, expect, test } from 'bun:test'
import { ACTIVITY_CHIPS, byDay, callsCount, chipOf, chipOfParam, inChip, newestFirst } from '../../src/lib/activityKinds'
import { ROOMS_BUDGET, roomsByKind, rowsToDraw } from '../../src/components/panels/RoomsByKind'
import type { Room } from '@mycel/shared/api'

describe('알림: 전체 · 나를 부른 것 (docs/decisions/20261209-simple-member-ui-2.md)', () => {
  test("a notice's kind for its icon: Trina's answer to my ask, something that waits for me, or neither", () => {
    expect(chipOf({ code: 'schedule.success' })).toBe('trina')
    expect(chipOf({ code: 'schedule.failure' })).toBe('trina')
    expect(chipOf({ code: 'skill.suggested' })).toBe('requests')
    expect(chipOf({ code: 'connection.reconnect' })).toBe('requests')
    // a team template no longer for me: nothing to do (QA TC-2980)
    expect(chipOf({ code: 'integration.template_reconnect' })).toBe('requests')
    expect(chipOf({ code: 'integration.template_reconnect', templateLeft: true })).toBeNull()
    expect(chipOf({ code: 'service.request' })).toBe('requests')
    expect(chipOf({ code: 'team.joined' })).toBeNull()
  })
  test('two filters; 나를 부른 것 follows the server\'s rule: mentions of me and Trina\'s answers, nothing else', () => {
    expect(ACTIVITY_CHIPS).toEqual(['all', 'calls'])
    const at = (kind: 'team' | 'dm' | 'group', o: object = {}) => ({ id: 'r', kind, reason: 'mention', ...o }) as never
    const mention = { code: 'room.mention', room: at('team') } as const
    const dmMention = { code: 'room.mention', room: at('dm') } as const
    const threadReply = { code: 'room.dm', room: at('team', { reason: 'reply', thread: 'm1' }) } as const
    const chatReply = { code: 'chat.thread_reply', chatThread: { mention: false } as never } as const
    const chatMention = { code: 'chat.thread_reply', chatThread: { mention: true } as never } as const
    expect(inChip(mention, 'calls')).toBe(true)
    expect(inChip(dmMention, 'calls')).toBe(true)
    expect(inChip(chatMention, 'calls')).toBe(true)
    expect(inChip({ code: 'schedule.success' }, 'calls')).toBe(true)
    expect(inChip({ code: 'dev_env.job' }, 'calls')).toBe(true)
    expect(inChip(threadReply, 'calls')).toBe(false)
    // a direct or group DM's row is a call (as Slack counts DMs)
    expect(inChip({ code: 'room.dm', room: at('dm', { reason: 'message' }) } as never, 'calls')).toBe(true)
    expect(inChip({ code: 'room.dm', room: at('group', { reason: 'reply', thread: 'm1' }) } as never, 'calls')).toBe(true)
    expect(inChip(chatReply, 'calls')).toBe(false)
    expect(inChip({ code: 'team.joined' }, 'calls')).toBe(false)
    expect(inChip({ code: 'connection.reconnect' }, 'calls')).toBe(false)
    for (const x of [mention, threadReply, chatReply, { code: 'team.joined' }] as never[]) expect(inChip(x, 'all')).toBe(true)
  })
  test('a link picks a filter: ?tab=calls and an old ?tab=mentions open 나를 부른 것, any other old tab 전체', () => {
    expect(chipOfParam('calls')).toBe('calls')
    expect(chipOfParam('mentions')).toBe('calls')
    for (const old of ['all', 'dms', 'threads', 'trina', 'requests']) expect(chipOfParam(old)).toBe('all')
    expect(chipOfParam('nope')).toBeNull()
    expect(chipOfParam(null)).toBeNull()
  })
  test("the number: the server's callsUnreadCount; an older server that does not say counts every unread row", () => {
    expect(callsCount({ unreadCount: 5, callsUnreadCount: 2 })).toBe(2)
    expect(callsCount({ unreadCount: 5, callsUnreadCount: 0 })).toBe(0)
    expect(callsCount({ unreadCount: 5 })).toBe(5)
  })
  test('newest first, read and unread together; a conversation by its newest message', () => {
    const n = (id: string, at: string, read: boolean, room?: { at: string }) => ({ id, createdAt: at, readAt: read ? at : null, ...(room ? { room } : {}) })
    expect(newestFirst([n('a', '2026-11-01', true), n('b', '2026-11-03', false), n('c', '2026-11-02', false), n('d', '2026-11-04', true)]).map((x) => x.id)).toEqual(['d', 'b', 'c', 'a'])
    expect(newestFirst([n('a', '2026-11-02', true), n('r', '2026-11-01', false, { at: '2026-11-05' })]).map((x) => x.id)).toEqual(['r', 'a'])
  })
  test('grouped by day (오늘, 어제, a date), newest first, the order within a day kept', () => {
    const rows = [{ id: '1', t: '2026-12-10T09:00' }, { id: '2', t: '2026-12-10T08:00' }, { id: '3', t: '2026-12-09T23:00' }, { id: '4', t: '2026-12-01T10:00' }, { id: '5', t: '2026-12-01T09:00' }]
    const days = byDay(rows, (x) => x.t, (iso) => iso.slice(0, 10))
    expect(days.map((d) => [d.day, d.items.map((x) => x.id)])).toEqual([['2026-12-10', ['1', '2']], ['2026-12-09', ['3']], ['2026-12-01', ['4', '5']]])
    expect(byDay([], (x: { t: string }) => x.t, (iso) => iso)).toEqual([])
  })
})

const room = (id: string, kind: Room['kind'], o: Partial<Room> = {}) => ({ id, kind, name: id, pinnedAt: null, ...o }) as unknown as Room

describe('대화: every room by kind, no cap', () => {
  test('고정 first, then 채널 (전체 first, by name; named group rooms are private channels among them), then 다이렉트 메시지: 1:1s and unnamed group rooms together by latest activity; a pin is only under 고정', () => {
    // in the store's order, latest activity first: g1 (no name) between dm1 and dm3; p-c a named group room
    const rooms = [room('dm1', 'dm'), room('t-b', 'team'), room('g1', 'group', { name: null }), room('p-c', 'group'), room('all', 'all'), room('t-a', 'team'), room('g2', 'group', { name: '  ' }), room('dm3', 'dm'), room('dm2', 'dm', { pinnedAt: '2026-11-10T00:00:00Z' })]
    const s = roomsByKind(rooms, (r) => r.id, 'ko')
    expect(s.map((x) => [x.key, x.rooms.map((r) => r.id)])).toEqual([
      ['pinned', ['dm2']],
      ['team', ['all', 'p-c', 't-a', 't-b']],
      ['dm', ['dm1', 'g1', 'g2', 'dm3']],
    ])
  })

  test('renaming moves a group room: a name puts it under 채널, clearing it brings it back to 다이렉트 메시지', () => {
    const before = [room('t-a', 'team'), room('g1', 'group', { name: null }), room('dm1', 'dm')]
    const where = (rs: Room[]) => roomsByKind(rs, (r) => r.id, 'ko').find((x) => x.rooms.some((r) => r.id === 'g1'))!.key
    expect(where(before)).toBe('dm')
    const named = before.map((r) => (r.id === 'g1' ? { ...r, name: 'Launch' } : r))
    expect(where(named)).toBe('team')
    expect(where(named.map((r) => (r.id === 'g1' ? { ...r, name: null } : r)))).toBe('dm')
  })

  test('300 rooms: all are listed, 200 drawn first; the room on screen is always drawn', () => {
    const many = Array.from({ length: 300 }, (_, i) => room(`d${i}`, 'dm'))
    expect(roomsByKind(many, (r) => r.id, 'ko')[0]!.rooms).toHaveLength(300)
    expect(rowsToDraw(ROOMS_BUDGET, -1)).toBe(200)
    expect(rowsToDraw(ROOMS_BUDGET, 250)).toBe(251)
  })
})
