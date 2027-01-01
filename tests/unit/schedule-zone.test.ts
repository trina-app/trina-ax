// A scheduled task's time on the reader's clock (shared/src/schedule-zone.ts; audit 2026-12-02 A3): a person in
// Jakarta on a Seoul team asked for "every Monday at 9", the answer said 9:00 and the card and the Scheduled page said
// 11:00. Every surface now says 9:00 with "11:00 Seoul time" as a note, and the plain create card is title, schedule and
// the instruction, without the "nobody watching … addresses" warning (A16).
import { describe, expect, test } from 'bun:test'
import { teamTimeNote, timingInZone, zoneOffset } from '../../shared/src/schedule-zone'
import { scheduleCard, scheduleWhen } from '../../server/src/tools/schedules'

const AT = new Date('2026-12-07T02:00:00Z')

describe('timingInZone', () => {
  test('offsets', () => {
    expect(zoneOffset('Asia/Seoul', AT)).toBe(540)
    expect(zoneOffset('Asia/Jakarta', AT)).toBe(420)
    expect(zoneOffset('Not/AZone', AT)).toBeNull()
  })
  test('the same zone, or none for the reader: unchanged, no note', () => {
    const t = { repeat: 'weekly', time: '11:00', weekdays: [1] }
    for (const v of ['Asia/Seoul', null, undefined, 'Asia/Tokyo' /* same offset */]) {
      const z = timingInZone(t, 'Asia/Seoul', v, AT)
      expect(z.shifted).toBe(false)
      expect(z.timing).toBe(t)
      expect(teamTimeNote(z, 'Asia/Seoul', 'en')).toBe('')
    }
  })
  test('Seoul 11:00 every Monday reads 09:00 every Monday in Jakarta, with the team time as a note', () => {
    const z = timingInZone({ repeat: 'weekly', time: '11:00', weekdays: [1] }, 'Asia/Seoul', 'Asia/Jakarta', AT)
    expect(z.timing.time).toBe('09:00')
    expect(z.timing.weekdays).toEqual([1])
    expect(teamTimeNote(z, 'Asia/Seoul', 'en')).toBe('11:00 Seoul time')
    expect(teamTimeNote(z, 'Asia/Seoul', 'ko')).toBe('서울 시간 11:00')
  })
  test('crossing midnight moves the days', () => {
    // Seoul Monday 01:00 = Jakarta Sunday 23:00
    const w = timingInZone({ repeat: 'weekly', time: '01:00', weekdays: [1, 3] }, 'Asia/Seoul', 'Asia/Jakarta', AT)
    expect(w.timing).toMatchObject({ time: '23:00', weekdays: [0, 2] })
    const wd = timingInZone({ repeat: 'weekdays', time: '01:00' }, 'Asia/Seoul', 'Asia/Jakarta', AT)
    expect(wd.timing).toMatchObject({ repeat: 'weekly', time: '23:00', weekdays: [0, 1, 2, 3, 4] })
    const once = timingInZone({ repeat: 'once', time: '01:00', date: '2027-01-01' }, 'Asia/Seoul', 'Asia/Jakarta', AT)
    expect(once.timing).toMatchObject({ time: '23:00', date: '2026-12-31' })
    // Jakarta 23:30 Sunday = Seoul 01:30 Monday
    const fwd = timingInZone({ repeat: 'weekly', time: '23:30', weekdays: [6] }, 'Asia/Jakarta', 'Asia/Seoul', AT)
    expect(fwd.timing).toMatchObject({ time: '01:30', weekdays: [0] })
    const daily = timingInZone({ repeat: 'daily', time: '01:00' }, 'Asia/Seoul', 'Asia/Jakarta', AT)
    expect(daily.timing).toMatchObject({ repeat: 'daily', time: '23:00' })
  })
  test('what cannot be said on the reader clock keeps the team time and names the zone', () => {
    const cron = timingInZone({ repeat: 'cron', time: '00:00', cron: '0 9 * * 1' }, 'Asia/Seoul', 'Asia/Jakarta', AT)
    expect(cron).toMatchObject({ shifted: true, exact: false })
    expect(teamTimeNote(cron, 'Asia/Seoul', 'en')).toBe('Seoul time')
    const first = timingInZone({ repeat: 'monthly', time: '01:00', day: 1 }, 'Asia/Seoul', 'Asia/Jakarta', AT)
    expect(first.exact).toBe(false)
    expect(first.timing.day).toBe(1)
    const mid = timingInZone({ repeat: 'monthly', time: '01:00', day: 15 }, 'Asia/Seoul', 'Asia/Jakarta', AT)
    expect(mid.timing).toMatchObject({ day: 14, time: '23:00' })
  })
  test('moving a monthly date must preserve which months have a run', () => {
    const t = { repeat: 'monthly' as const, time: '07:15', day: 29 }
    const z = timingInZone(t, 'Asia/Seoul', 'UTC', AT)
    expect(z).toMatchObject({ shifted: true, exact: false, timing: t })
    expect(scheduleWhen(t, 'ko', { team: 'Asia/Seoul', viewer: 'UTC', at: AT })).toBe('매월 29일 07:15 (29일이 없는 달은 건너뛰어요) (서울 시간)')
    // A 25-hour offset difference can even move the 30th back to the 28th.
    const thirtieth = { ...t, time: '00:15', day: 30 }
    expect(timingInZone(thirtieth, 'Pacific/Kiritimati', 'Pacific/Pago_Pago', AT)).toMatchObject({ exact: false, timing: thirtieth })
  })
  test('monthly dates still move when both days always exist or only the clock changes', () => {
    const t = { repeat: 'monthly', time: '07:15', day: 28 }
    expect(timingInZone(t, 'Asia/Seoul', 'UTC', AT)).toMatchObject({ exact: true, timing: { day: 27, time: '22:15' } })
    expect(timingInZone({ ...t, day: 29 }, 'Asia/Seoul', 'Asia/Jakarta', AT)).toMatchObject({ exact: true, timing: { day: 29, time: '05:15' } })
  })
  test('a half-hour zone', () => {
    const z = timingInZone({ repeat: 'daily', time: '09:00' }, 'Asia/Seoul', 'Asia/Kolkata', AT)
    expect(z.timing.time).toBe('05:30')
  })
})

describe('the schedule card', () => {
  const task = { title: 'Weekly report reminder', prompt: "Remind me that it's Monday: time to send the weekly report to my manager. Reply with a short reminder only.", repeat: 'weekly' as const, time: '11:00', weekdays: [1] }
  const zone = { team: 'Asia/Seoul', viewer: 'Asia/Jakarta', at: AT }
  test('says the reader time with the team time as a note, in every language', () => {
    expect(scheduleWhen(task, 'en', zone)).toBe('every Monday at 09:00 (11:00 Seoul time)')
    for (const L of ['ko', 'id', 'ja', 'es', 'zh'] as const) {
      const w = scheduleWhen(task, L, zone)
      expect(w, L).toContain('09:00')
      expect(w, L).toContain('11:00')
    }
    // the same zone: no note
    expect(scheduleWhen(task, 'en', { team: 'Asia/Seoul', viewer: 'Asia/Seoul', at: AT })).toBe('every Monday at 11:00')
  })
  test('a plain task: title, schedule and the instruction (never folded: a run acts on every line); no warning, no "addresses"', () => {
    const c = scheduleCard(task, [], 'en', 'create', { zone })
    expect(c.question).toContain('Title: Weekly report reminder')
    expect(c.question).toContain('every Monday at 09:00 (11:00 Seoul time)')
    expect(c.question).not.toContain('nobody watching')
    expect(c.question).not.toContain('addresses')
    expect(c.extra.details?.[0]).toMatchObject({ text: task.prompt })
    expect(c.extra.details?.[0]?.hidden).toBeUndefined()
  })
  test('a task with an address says why and keeps the instruction open', () => {
    const c = scheduleCard({ ...task, prompt: 'Read https://example.com/news and summarise it.' }, [], 'en', 'create', { zone })
    expect(c.question).toContain('nobody watching')
    expect(c.question).toContain('the instruction and its addresses')
    expect(c.extra.details?.[0]?.hidden).toBeUndefined()
  })
  test('a task that may send says why; "addresses" only with addresses', () => {
    const c = scheduleCard(task, ['Team Slack'], 'en', 'create', { zone })
    expect(c.question).toContain('nobody watching')
    expect(c.question).not.toContain('addresses')
  })
  test('review and edit cards name addresses only when there are some', () => {
    for (const mode of ['review', 'edit'] as const) {
      expect(scheduleCard(task, [], 'en', mode).question).not.toContain('addresses')
      expect(scheduleCard({ ...task, prompt: 'Read https://example.com' }, [], 'en', mode).question).toContain('its addresses')
      expect(scheduleCard(task, [], 'ko', mode).question).toContain('지시문을 확인')
    }
  })
})
