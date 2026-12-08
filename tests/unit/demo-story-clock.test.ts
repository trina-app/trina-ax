// The free-roam snapshot's story clock (scripts/demo/free-roam/build-snapshot.ts storyNow): a copy's team writes in
// its language's working afternoon, whatever time the nightly build runs (demo QA 12-07: 1 to 4 in the night).
import { describe, expect, test } from 'bun:test'
import { storyNow } from '../../scripts/demo/free-roam/build-snapshot'

const hourIn = (zone: string, t: number) => Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', hour: '2-digit' }).format(new Date(t)))

describe('storyNow', () => {
  const nightly = Date.parse('2026-12-07T20:00:00Z') // the 05:00 Seoul build
  test('the Korean story moves to the afternoon before: 17:30 Seoul time', () => {
    expect(new Date(storyNow('ko', nightly)).toISOString()).toBe('2026-12-07T08:30:00.000Z')
  })
  test('every language ends its story in the working afternoon of its zone, also 4 hours back', () => {
    const zones: Record<string, string> = { en: 'America/New_York', es: 'America/Mexico_City', ko: 'Asia/Seoul', ja: 'Asia/Tokyo', zh: 'Asia/Shanghai', id: 'Asia/Jakarta' }
    for (let h = 0; h < 24; h++) {
      const built = Date.parse('2026-12-07T00:00:00Z') + h * 3_600_000
      for (const [l, zone] of Object.entries(zones)) {
        const at = storyNow(l, built)
        expect(at).toBeLessThanOrEqual(built)
        expect(hourIn(zone, at)).toBeGreaterThanOrEqual(13)
        expect(hourIn(zone, at)).toBeLessThanOrEqual(18)
        expect(hourIn(zone, at - 240 * 60_000)).toBeGreaterThanOrEqual(9)
      }
    }
  })
  test('a build already in the afternoon keeps its own time; an unknown language too', () => {
    expect(storyNow('en', nightly)).toBe(nightly)
    expect(storyNow('xx', nightly)).toBe(nightly)
  })
})
