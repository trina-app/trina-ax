// A task's time on the reader's clock on the Scheduled pages and under a form's time field (lib/scheduleText.ts
// zonedRepeat, readerTime; audit 2026-12-02 A3: a reader in Jakarta read 11:00, the Seoul team's time, where the chat said
// 9:00). The team's time stays as a small note only when the two zones differ.
import { expect, test } from 'bun:test'
import type { Schedule } from '@mycel/shared/api'
import { translate, type MessageKey, type Params } from '../../src/i18n'
import { cardLine, readerTime, zonedRepeat } from '../../src/lib/scheduleText'

const en = (k: MessageKey, p?: Params) => translate('en', k, p)
const ko = (k: MessageKey, p?: Params) => translate('ko', k, p)
const task = { id: 's1', title: 'Weekly report', prompt: 'x', repeat: 'weekly', time: '11:00', weekday: 1, weekdays: [1], day: null, date: null, everyMinutes: null, cron: null, enabled: true, nextRunAt: '2026-12-07T02:00:00.000Z' } as unknown as Schedule

test('the repeat reads on the reader clock, the team time as a note', () => {
  const r = zonedRepeat(task, en, 'en', 'Asia/Seoul', 'Asia/Jakarta')
  expect(r.text).toContain('09:00')
  expect(r.text).not.toContain('11:00')
  expect(r.note).toBe('11:00 Seoul time')
  expect(zonedRepeat(task, ko, 'ko', 'Asia/Seoul', 'Asia/Jakarta').note).toBe('서울 시간 11:00')
  expect(cardLine(task, en, 'en', { team: 'Asia/Seoul', viewer: 'Asia/Jakarta' }).text).toContain('09:00')
})

test('the same zone, or no team zone (an older server): as stored, no note', () => {
  expect(zonedRepeat(task, en, 'en', 'Asia/Seoul', 'Asia/Seoul')).toMatchObject({ note: '' })
  expect(zonedRepeat(task, en, 'en', 'Asia/Seoul', 'Asia/Seoul').text).toContain('11:00')
  expect(zonedRepeat(task, en, 'en', null, 'Asia/Jakarta').text).toContain('11:00')
})

test('a form time on the reader clock, with the day when it moves', () => {
  expect(readerTime('11:00', null, 'Asia/Seoul', 'Asia/Jakarta', 'en')).toBe('09:00')
  expect(readerTime('01:00', 1, 'Asia/Seoul', 'Asia/Jakarta', 'en')).toBe('Sunday 23:00')
  expect(readerTime('11:00', null, 'Asia/Seoul', 'Asia/Seoul', 'en')).toBeNull()
  expect(readerTime('', null, 'Asia/Seoul', 'Asia/Jakarta', 'en')).toBeNull()
})

test('the 29th in Seoul skips short Februaries even when the next UTC run is on the 28th', () => {
  for (const nextRunAt of ['2027-03-28T22:15:00.000Z', '2028-02-28T22:15:00.000Z']) {
    const monthly: Schedule = { ...task, repeat: 'monthly', day: 29, time: '07:15', weekday: null, weekdays: null, nextRunAt }
    expect(zonedRepeat(monthly, ko, 'ko', 'Asia/Seoul', 'UTC')).toEqual({ text: '매월 29일 07:15', note: '서울 시간', exact: false })
  }
})

test('the list names the team zone only when the repeat stays on the team clock', () => {
  const zones = { team: 'Asia/Seoul', viewer: 'UTC' }
  const monthly: Schedule = { ...task, repeat: 'monthly', day: 29, time: '07:15', weekday: null, weekdays: null }
  expect(cardLine(monthly, ko, 'ko', zones).text).toBe('매월 29일 07:15 (서울 시간)')
  expect(cardLine({ ...monthly, day: 28 }, ko, 'ko', zones).text).toBe('매월 27일 22:15')
  expect(cardLine(monthly, ko, 'ko', { ...zones, viewer: zones.team }).text).toBe('매월 29일 07:15')
  expect(cardLine({ ...monthly, repeat: 'cron', day: null, cron: '15 7 * * *' }, en, 'en', zones).text).toBe('Custom schedule: 15 7 * * * (Seoul time)')
})
