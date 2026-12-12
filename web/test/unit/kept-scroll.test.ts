// lib/keptScroll.ts: a phone list comes back where it was. The tapped row goes back to the height it was at, also when
// rows came on top of it meanwhile (it is found again by its `data-row-key` or its link); without it, the offset kept.
// The putting back is final only once the place can be shown (the row there, the list long enough). The places are one
// person's: a sign-out or another person drops them; at most MAX_PLACES, the oldest first. The e2e
// (test/e2e/phone-list-place.spec.ts) checks it in the browser.
import { beforeEach, expect, test } from 'bun:test'
import { findRow, forgetPlaces, keepPlace, keptPlace, MAX_PLACES, placeReady, placesBelongTo, placeTop, type Place } from '../../src/lib/keptScroll'

beforeEach(() => forgetPlaces())

const box = (top: number) => ({ getBoundingClientRect: () => ({ top }) as DOMRect })
const list = (scrollTop: number, top = 100) => ({ scrollTop, ...box(top) })
const href = (value: string, offset = 300, nth = 0) => ({ by: 'href' as const, value, nth, offset })

test('no tapped row: the offset kept', () => {
  expect(placeTop(list(0), { top: 640 }, null)).toBe(640)
})

test('the tapped row found: back at the height it was below the list top', () => {
  const place: Place = { top: 640, row: href('/c/a') }
  // a fresh list at the top: the row is 1040 px down in it (list top 100) → scroll 1040 - 100 - 300 = 640
  expect(placeTop(list(0), place, box(1040))).toBe(640)
  // three rows of 56 px came on top while the chat was open: the row is 168 px lower, so is the place
  expect(placeTop(list(0), place, box(1208))).toBe(808)
  // already scrolled part of the way: the rest
  expect(placeTop(list(500), place, box(540))).toBe(640)
})

test('a row kept but not found again (gone): the offset', () => {
  expect(placeTop(list(0), { top: 640, row: href('/c/gone') }, null)).toBe(640)
})

test('findRow: by link or by data-row-key, the same one of several, the last one when fewer are left', () => {
  const el = (attr: string, value: string, id: string) => ({ id, getAttribute: (n: string) => (n === attr ? value : null) })
  const links = [el('href', '/c/a', 'a1'), el('href', '/rooms/r', 'r1'), el('href', '/c/a', 'a2')]
  const keyed = [el('data-row-key', 'n1', 'k1'), el('data-row-key', 'groups/a.txt', 'k2')]
  const lst = { querySelectorAll: (sel: string) => (sel === 'a[href]' ? links : keyed) } as unknown as HTMLElement
  const id = (x: unknown) => (x as { id: string } | null)?.id ?? null
  expect(id(findRow(lst, href('/rooms/r', 0)))).toBe('r1')
  expect(id(findRow(lst, href('/c/a', 0, 1)))).toBe('a2')
  expect(id(findRow(lst, href('/c/a', 0, 5)))).toBe('a2')
  expect(id(findRow(lst, { by: 'key', value: 'groups/a.txt', nth: 0, offset: 0 }))).toBe('k2')
  expect(findRow(lst, href('/c/none', 0))).toBeNull()
  expect(findRow(lst, undefined)).toBeNull()
})

test('placeReady: the row found, or (no row) the list long enough; never a list still too short', () => {
  const tall = { scrollHeight: 3000, clientHeight: 700 }
  const short = { scrollHeight: 900, clientHeight: 700 }
  expect(placeReady(tall, { top: 640 }, null)).toBe(true)
  expect(placeReady(short, { top: 640 }, null)).toBe(false)
  expect(placeReady(tall, { top: 640, row: href('/c/a') }, null)).toBe(false)
  expect(placeReady(short, { top: 640, row: href('/c/a') }, {})).toBe(true)
})

test('a sign-out, a session that ended or another person: the places go; the same person keeps them', () => {
  placesBelongTo('olga')
  keepPlace('rooms', { top: 500, row: href('/rooms/r') })
  placesBelongTo('olga')
  expect(keptPlace('rooms')?.top).toBe(500)
  placesBelongTo(null)
  expect(keptPlace('rooms')).toBeUndefined()
  placesBelongTo('olga')
  keepPlace('rooms', { top: 500 })
  placesBelongTo('bob')
  expect(keptPlace('rooms')).toBeUndefined()
})

test(`at most ${MAX_PLACES} lists: the oldest goes first, a list used again is the newest`, () => {
  for (let i = 0; i < MAX_PLACES; i++) keepPlace(`files:${i}`, { top: i })
  keepPlace('files:0', { top: 1 })
  keepPlace('files:new', { top: 9 })
  expect(keptPlace('files:0')?.top).toBe(1)
  expect(keptPlace('files:1')).toBeUndefined()
  expect(keptPlace('files:new')?.top).toBe(9)
})
