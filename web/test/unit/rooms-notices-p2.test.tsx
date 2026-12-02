// Full audit 2026-12-02, area C (docs/decisions/20261202-activity-quiet-cleanup.md): Activity's same-day folds, the
// words of a reviewed skill suggestion and of being added to a group chat, the rooms list's preview and dates.
import { describe, expect, test } from 'bun:test'
import type { InboxNotification } from '@mycel/shared/api'
import { foldable, foldSame } from '../../src/lib/activityKinds'
import { listTime } from '../../src/lib/format'
import { previewLine } from '../../src/lib/rooms'
import { noticeLink, noticeText } from '../../src/components/settings/Notifications'
import { translate } from '../../src/i18n'

const t = ((key: string, vars?: Record<string, unknown>) => translate('en', key as never, vars as never)) as never
const tk = ((key: string, vars?: Record<string, unknown>) => translate('ko', key as never, vars as never)) as never
const base = (over: Partial<InboxNotification>): InboxNotification => ({ id: 'n1', eventType: 'team.joined', sourceId: 's', code: 'team.joined', createdAt: '2026-12-02T01:00:00.000Z', readAt: null, chatId: null, link: null, outcome: null, ...over }) as InboxNotification

describe('Activity folds the same words on one day', () => {
  test('identical keys fold into the first (newest); null keys never fold; order kept', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }]
    const key: Record<string, string | null> = { a: 'x', b: null, c: 'x', d: 'y', e: 'x' }
    const out = foldSame(items, (i) => key[i.id]!)
    expect(out.map((r) => [r.item.id, r.more.map((m) => m.id)])).toEqual([['a', ['c', 'e']], ['b', []], ['d', []]])
  })
  test('requests, handovers and conversation rows never fold', () => {
    expect(foldable(base({ code: 'team.joined' }))).toBe(true)
    expect(foldable(base({ code: 'project.joined' }))).toBe(true)
    for (const code of ['file.access_requested', 'access.requested', 'service.request', 'room.mention', 'room.dm', 'chat.thread_reply'] as const) expect(foldable(base({ code, eventType: code }))).toBe(false)
    expect(foldable(base({ handover: { state: 'pending' } as never }))).toBe(false)
  })
})

describe('a reviewed suggestion says which skill and how', () => {
  test('approved and declined, a new skill and an edit', () => {
    const r = (outcome: 'approved' | 'declined', edit = false) => noticeText(base({ code: 'skill.reviewed', eventType: 'skill.reviewed', skillReview: { name: 'Weekly report', outcome }, ...(edit ? { skillEdit: true as const } : {}) }), t, 'en')
    expect(r('approved')).toBe('Your skill suggestion "Weekly report" was approved. It\'s in Team skills now.')
    expect(r('declined')).toBe('Your skill suggestion "Weekly report" was declined.')
    expect(r('approved', true)).toBe('Your edit to "Weekly report" was approved.')
    expect(r('declined', true)).toBe('Your edit to "Weekly report" was declined.')
  })
  test('an older server without skillReview keeps the plain line', () => {
    expect(noticeText(base({ code: 'skill.reviewed', eventType: 'skill.reviewed', skillEdit: true }), t, 'en')).toBe('Your suggested edit was reviewed. See the result in Team skills.')
  })
})

describe('added to a group chat', () => {
  const added = (roomAdded: NonNullable<InboxNotification['roomAdded']>) => base({ code: 'room.added', eventType: 'room.added', link: roomAdded.gone ? null : 'room', roomAdded })
  test('who and which chat; an unnamed group chat is "a group chat"; one I left names none and opens nothing', () => {
    expect(noticeText(added({ by: 'Mina', roomId: 'r1', name: 'Launch' }), t, 'en')).toBe('Mina added you to Launch.')
    expect(noticeText(added({ by: 'Mina', roomId: 'r1', name: null }), t, 'en')).toBe('Mina added you to a group chat.')
    expect(noticeText(added({ by: null, roomId: 'r1', name: null }), t, 'en')).toBe('You were added to a group chat.')
    expect(noticeText(added({ by: 'Mina', roomId: null, name: null, gone: true }), t, 'en')).toBe("Mina added you to a chat you're no longer in.")
    expect(noticeText(added({ by: 'Mina', roomId: 'r1', name: null }), tk, 'ko')).toBe('Mina님이 그룹 대화에 초대했어요.')
    expect(noticeLink(added({ by: 'Mina', roomId: 'r1', name: null }))).toEqual({ to: '/rooms/r1', testId: 'notification-room-added-link' })
    expect(noticeLink(added({ by: 'Mina', roomId: null, name: null, gone: true }))).toBeNull()
  })
})

describe('the rooms list', () => {
  test("an app's card that starts with the app's name says it once", () => {
    expect(previewLine('QA1130 Notice', 'QA1130 Notice: the long text')).toBe('QA1130 Notice: the long text')
    expect(previewLine('QA1130 Notice', 'QA1130 Notice')).toBe('QA1130 Notice')
    expect(previewLine('Mina', 'hello')).toBe('Mina: hello')
    expect(previewLine(null, 'hello')).toBe('hello')
  })
  test('times: today the time, yesterday the word, the last week a weekday, this year no year', () => {
    const now = new Date(2026, 11, 2, 15, 0)
    const at = (d: number, h = 10) => new Date(2026, 11, d, h, 0).toISOString()
    expect(listTime(at(2), 'en', 'Yesterday', now)).toMatch(/10:00/)
    expect(listTime(at(1), 'en', 'Yesterday', now)).toBe('Yesterday')
    expect(listTime(new Date(2026, 10, 28, 10).toISOString(), 'en', 'Yesterday', now)).toBe('Sat')
    expect(listTime(new Date(2026, 10, 26, 10).toISOString(), 'en', 'Yesterday', now)).toBe('Thu')
    expect(listTime(new Date(2026, 10, 25, 10).toISOString(), 'en', 'Yesterday', now)).toBe('Nov 25')
    expect(listTime(new Date(2025, 10, 25, 10).toISOString(), 'en', 'Yesterday', now)).toMatch(/2025/)
  })
})
