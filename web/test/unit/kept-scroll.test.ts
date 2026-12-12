// lib/keptScroll.ts: a phone list comes back where it was. The tapped row goes back to the height it was at, also when
// rows came on top of it meanwhile (it is found again by its link); without it, the offset kept. The e2e
// (test/e2e/phone-list-place.spec.ts) checks it in the browser.
import { expect, test } from 'bun:test'
import { findRow, placeTop, type Place } from '../../src/lib/keptScroll'

const box = (top: number) => ({ getBoundingClientRect: () => ({ top }) as DOMRect })
const list = (scrollTop: number, top = 100) => ({ scrollTop, ...box(top) })

test('no tapped row: the offset kept', () => {
  expect(placeTop(list(0), { top: 640 }, null)).toBe(640)
})

test('the tapped row found: back at the height it was below the list top', () => {
  const place: Place = { top: 640, row: { href: '/c/a', nth: 0, offset: 300 } }
  // a fresh list at the top: the row is 1040 px down in it (list top 100) → scroll 1040 - 100 - 300 = 640
  expect(placeTop(list(0), place, box(1040))).toBe(640)
  // three rows of 56 px came on top while the chat was open: the row is 168 px lower, so is the place
  expect(placeTop(list(0), place, box(1208))).toBe(808)
  // already scrolled part of the way: the rest
  expect(placeTop(list(500), place, box(540))).toBe(640)
})

test('a row kept but not found again (gone): the offset', () => {
  expect(placeTop(list(0), { top: 640, row: { href: '/c/gone', nth: 0, offset: 300 } }, null)).toBe(640)
})

test('findRow: the same link, the same one of several, the last one when fewer are left', () => {
  const a = (href: string, id: string) => ({ id, getAttribute: (n: string) => (n === 'href' ? href : null) })
  const links = [a('/c/a', 'a1'), a('/rooms/r', 'r1'), a('/c/a', 'a2')]
  const el = { querySelectorAll: () => links } as unknown as HTMLElement
  const id = (x: unknown) => (x as { id: string } | null)?.id ?? null
  expect(id(findRow(el, { href: '/rooms/r', nth: 0, offset: 0 }))).toBe('r1')
  expect(id(findRow(el, { href: '/c/a', nth: 1, offset: 0 }))).toBe('a2')
  expect(id(findRow(el, { href: '/c/a', nth: 5, offset: 0 }))).toBe('a2')
  expect(findRow(el, { href: '/c/none', nth: 0, offset: 0 })).toBeNull()
  expect(findRow(el, undefined)).toBeNull()
})
