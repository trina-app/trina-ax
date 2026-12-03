// Settings › Security's "your password was reset" notice (audit 12-02 #80: it stayed 11 days with no way to close it).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { installDom, removeDom } from './dom-host'
import { RESET_NOTICE_DAYS, resetNoticeClosed, resetNoticeFresh } from '../../src/pages/Settings'

beforeAll(() => installDom())
afterAll(() => removeDom())

test('shown for 7 days after the reset, then gone by itself', () => {
  const at = '2026-11-21T03:58:00.000Z'
  const day = 24 * 3600_000
  expect(RESET_NOTICE_DAYS).toBe(7)
  expect(resetNoticeFresh(at, Date.parse(at) + 6 * day)).toBe(true)
  expect(resetNoticeFresh(at, Date.parse(at) + 7 * day + 1)).toBe(false)
  expect(resetNoticeFresh(at, Date.parse('2026-12-02T10:00:00.000Z'))).toBe(false)
})

test('closed for that reset only: a newer reset shows again', () => {
  localStorage.setItem('mycel.resetNoticeClosed', '2026-11-21T03:58:00.000Z')
  expect(resetNoticeClosed('2026-11-21T03:58:00.000Z')).toBe(true)
  expect(resetNoticeClosed('2026-12-03T01:00:00.000Z')).toBe(false)
  localStorage.removeItem('mycel.resetNoticeClosed')
})
