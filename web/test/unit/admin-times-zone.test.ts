// Admin pages show times in the device's zone, as the rest of the app (docs/decisions/20261117-ai-times-viewer-zone.md);
// the activity log says which zone when the team's is another (gap QA 2026-12-02: Usage said 8:29 PM, the log 6:28 PM
// for the same moment, neither named a zone).
import { describe, expect, test } from 'bun:test'
import { otherZone } from '../../src/lib/format'

describe('the activity log names the zone only when it is not the team\'s', () => {
  test('device and team differ: the device zone; the same or unknown: nothing', () => {
    expect(otherZone('Asia/Seoul', 'Asia/Jakarta')).toBe('Asia/Jakarta')
    expect(otherZone('Asia/Seoul', 'Asia/Seoul')).toBeNull()
    expect(otherZone(null, 'Asia/Jakarta')).toBeNull()
    expect(otherZone(undefined)).toBeNull()
  })
})
