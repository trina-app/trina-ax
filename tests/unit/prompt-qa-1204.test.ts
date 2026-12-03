// QA 12-04 #19 (docs/AGENTS/plan/20261203-2002-final-qa-a-1204.md): "What day is it today?" still got "(17:38 UTC)" and
// "in the team's time zone (Seoul) it's already Friday". The rule against it was in the line; the line itself handed
// the AI a second clock (the instant again in UTC) and the team zone as a fact about now. One clock now: the zone's
// offset (what converting tool-result times needs) instead of a UTC copy, and the team zone named for what it is for.
import { describe, expect, test } from 'bun:test'
import { apiTimeContext, timeLine, utcOffsetText } from '../../server/src/chat/prompt'

describe('#19: one clock in the time line', () => {
  test('no UTC copy of now: only the local time with its zone and offset', () => {
    const l = timeLine(new Date('2026-12-03T17:38:00Z'), 'Asia/Seoul', 'UTC')
    expect(l).toContain('Now: Thursday, December 3, 2026 at 5:38 PM (UTC).')
    expect(l).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
    const s = timeLine(new Date('2026-12-03T17:38:00Z'), 'Asia/Seoul')
    expect(s).toContain('Now: Friday, December 4, 2026 at 2:38 AM (Asia/Seoul, UTC+9).')
    expect(s).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
    expect(apiTimeContext(new Date('2026-12-03T17:38:21Z'), 'Asia/Seoul')).not.toMatch(/Z UTC/)
  })

  test('the team zone is named for schedules and questions about it, not for saying the time or date', () => {
    const l = timeLine(new Date('2026-12-03T17:38:00Z'), 'Asia/Seoul', 'UTC')
    expect(l).toContain('Asia/Seoul is the team time zone, read from the team settings; it is for schedules and for questions about the team\'s time zone, not for saying the time or date.')
    expect(l).toContain("give it in UTC only, and add a time zone name, UTC or another zone's time or date only when the user asks for it")
  })

  test('offsets: whole hours, half hours, west of UTC, DST, UTC itself', () => {
    expect(utcOffsetText(new Date('2026-12-03T00:00:00Z'), 'Asia/Seoul')).toBe('UTC+9')
    expect(utcOffsetText(new Date('2026-12-03T00:00:00Z'), 'Asia/Kolkata')).toBe('UTC+5:30')
    expect(utcOffsetText(new Date('2026-12-03T00:00:00Z'), 'America/St_Johns')).toBe('UTC-3:30')
    expect(utcOffsetText(new Date('2026-07-01T12:00:00Z'), 'America/New_York')).toBe('UTC-4')
    expect(utcOffsetText(new Date('2026-12-01T12:00:00Z'), 'America/New_York')).toBe('UTC-5')
    expect(utcOffsetText(new Date('2026-12-01T12:00:00Z'), 'UTC')).toBe('')
    expect(utcOffsetText(new Date('2026-12-01T12:00:00Z'), 'Europe/London')).toBe('UTC+0')
  })
})
