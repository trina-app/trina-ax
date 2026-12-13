// A phone's lists keep their place (the owner: "on mobile there's a chat list; when I go into a chat and come back, the
// scroll jumps to the top"). A phone shows one screen at a time: a list is a page of its own (대화, 프로젝트, a project's
// chats, 알림, a Drive folder) or the 트리나 ☰ drawer, and opening a row replaces that page, so the list's scrolling element
// goes away with it; Back (the bar's ‹, the phone's Back, the iPhone app's edge swipe: lib/screenHistory.ts) makes a new
// one at the top. The window itself never scrolls in the app (index.css html.app-shell), so the browser's own scroll
// restoration has nothing to keep.
//
// `useKeptScroll(key)` on a list's scrolling element keeps, in memory for the session and by the list's key, where it was
// and the row last tapped in it (its `data-row-key`, else its link, and how far below the list's top it was). When a
// list with that key shows again, the tapped row goes back to that same height, as Slack and KakaoTalk do, and gets the
// focus (a screen reader is where it was); without it (a row gone, a list left by a tab tap after scrolling) the scroll
// offset. It keeps doing so while the list fills in (rows that load late, new rows on top while the chat was open) until
// the person touches the list, or it has been still for a moment once the place could be reached. Phones only (below
// 768 px, followed as the window turns or is resized): on a computer the lists stay on screen beside the page
// (components/rail/RailColumns.tsx). The places are one person's: App.tsx drops them when nobody is signed in or another
// person is (placesBelongTo).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isPhone } from './screenHistory'

/** A tapped row: what finds it again (its `data-row-key`, or its link's address), which of the list's rows with that
 * value it was, and how far its top was below the list's top (px; negative when it was partly scrolled away above). */
export interface KeptRow { by: 'key' | 'href'; value: string; nth: number; offset: number }
/** A list's place: its scroll offset, and the row tapped last when nothing moved the list since. */
export interface Place { top: number; row?: KeptRow }

type Box = Pick<HTMLElement, 'scrollTop' | 'getBoundingClientRect'>

/** the lists kept at most (the oldest place goes first: a person who opens many Drive folders) */
export const MAX_PLACES = 200
const places = new Map<string, Place>()
/** whose places they are (placesBelongTo) */
let owner: string | null = null

/** The place kept for a list (tests, and a list that wants to know whether it has one). */
export const keptPlace = (key: string): Place | undefined => places.get(key)
/** Keep a list's place (the newest last; past MAX_PLACES the oldest goes). */
export function keepPlace(key: string, place: Place) {
  places.delete(key)
  places.set(key, place)
  while (places.size > MAX_PLACES) {
    const oldest = places.keys().next().value
    if (oldest === undefined) break
    places.delete(oldest)
  }
}
/** Forget every list's place (tests). */
export function forgetPlaces() {
  places.clear()
}
/** The person signed in now (null: nobody, or not known: a sign-out, a session that ended, the server not answering):
 * another person, or nobody, never gets the last one's places and tapped rows. */
export function placesBelongTo(userId: string | null) {
  if (userId === null || userId !== owner) forgetPlaces()
  owner = userId
}

/** Where the list should be scrolled to (its scrollTop) to show its place: the tapped row at the height it was, when
 * `row` (that row found again in the list) is given, else the offset kept. */
export function placeTop(list: Box, place: Place, row: Pick<HTMLElement, 'getBoundingClientRect'> | null): number {
  if (place.row && row) return list.scrollTop + row.getBoundingClientRect().top - list.getBoundingClientRect().top - place.row.offset
  return place.top
}

const ROW = '[data-row-key], a[href]'
/** The rows of a list with that key or address. */
const rowsOf = (list: Pick<HTMLElement, 'querySelectorAll'>, by: KeptRow['by'], value: string) =>
  Array.from(list.querySelectorAll<HTMLElement>(by === 'key' ? '[data-row-key]' : 'a[href]')).filter((r) => r.getAttribute(by === 'key' ? 'data-row-key' : 'href') === value)

/** The row a tap in the list was on (the nearest `data-row-key` or link around it), as a `KeptRow`; null when the tap was
 * not on one. */
export function tappedRow(list: HTMLElement, target: EventTarget | null): KeptRow | null {
  const r = target instanceof Element ? target.closest<HTMLElement>(ROW) : null
  if (!r || !list.contains(r)) return null
  const key = r.getAttribute('data-row-key')
  const by: KeptRow['by'] = key !== null ? 'key' : 'href'
  const value = key ?? r.getAttribute('href')
  if (!value) return null
  const nth = Math.max(0, rowsOf(list, by, value).indexOf(r))
  return { by, value, nth, offset: r.getBoundingClientRect().top - list.getBoundingClientRect().top }
}

/** The tapped row found again in the list (the same key or address, the same one of them when there are several), or
 * null. */
export function findRow(list: Pick<HTMLElement, 'querySelectorAll'>, row: KeptRow | undefined): HTMLElement | null {
  if (!row) return null
  const all = rowsOf(list, row.by, row.value)
  return all[Math.min(row.nth, all.length - 1)] ?? null
}

/** Whether the place can be shown now: the tapped row is there again, or (no row kept) the list is long enough to
 * scroll to the offset. Until then the list is still filling in, and a still moment does not end the putting back. */
export function placeReady(list: Pick<HTMLElement, 'scrollHeight' | 'clientHeight'>, place: Place, row: unknown): boolean {
  if (place.row) return !!row
  return list.scrollHeight - list.clientHeight >= place.top - 1
}

/** What takes the focus for a row: the row itself when it can, else its first link or button. */
const focusable = (row: HTMLElement): HTMLElement | null =>
  row.matches('a[href], button, [tabindex]') ? row : row.querySelector<HTMLElement>('a[href], button, [tabindex]:not([tabindex="-1"])')

/** how long the list may keep filling in after it shows (ms), and how long it must be still, once the place can be
 * shown, before the place is final */
const MAX_MS = 4000
const STILL_MS = 700
/** what the person does that ends putting the place back (the list is theirs from then on) */
const HANDS = ['touchstart', 'wheel', 'pointerdown', 'keydown'] as const
/** what moves the list by hand, so the tapped row no longer marks the place */
const MOVES = ['touchmove', 'wheel', 'keydown'] as const

const PHONE = '(max-width: 767.98px)'
/** Whether the window is a phone's now, followed when it turns or is resized across 768 px. */
function usePhoneNow(): boolean {
  const [on, setOn] = useState(isPhone)
  useEffect(() => {
    const m = typeof window !== 'undefined' ? window.matchMedia?.(PHONE) : undefined
    if (!m || typeof m.addEventListener !== 'function') return
    const h = () => setOn(m.matches)
    h()
    m.addEventListener('change', h)
    return () => m.removeEventListener('change', h)
  }, [])
  return on
}

/**
 * Keep a phone list's place by `key` (null or false: not kept, e.g. while the list shows something else). Put the
 * returned ref on the element that scrolls. A key that changes on the same element (a Drive folder that opens another)
 * keeps the old one's place and shows the new one's, or its top.
 */
export function useKeptScroll<T extends HTMLElement = HTMLElement>(key: string | null | false): (el: T | null) => void {
  const [el, setEl] = useState<T | null>(null)
  const phone = usePhoneNow()
  // the key the element showed last: a new key on the same element starts at its own place (or the top)
  const shown = useRef<{ el: T; key: string } | null>(null)
  useLayoutEffect(() => {
    if (!el || !key || !phone) return
    const before = shown.current
    shown.current = { el, key }
    const saved = places.get(key)
    // putting the place back: until the person touches the list, or it has been still a moment once the place could be
    // shown, or MAX_MS
    let restoring = !!saved
    let focused = false
    const timers: ReturnType<typeof setTimeout>[] = []
    let still: ReturnType<typeof setTimeout> | undefined
    const observers: { disconnect(): void }[] = []
    const stop = () => {
      if (!restoring) return
      restoring = false
      for (const o of observers) o.disconnect()
      for (const t of timers) clearTimeout(t)
      if (still) clearTimeout(still)
    }
    const apply = () => {
      if (!restoring || !saved) return
      const row = findRow(el, saved.row)
      const to = Math.max(0, Math.round(placeTop(el, saved, row)))
      if (Math.abs(el.scrollTop - to) >= 1) el.scrollTop = to
      // the opened row takes the focus once (a screen reader comes back to it), unless something else has it
      if (row && !focused) {
        focused = true
        const f = focusable(row)
        const active = document.activeElement
        if (f && (!active || active === document.body || active === el)) f.focus({ preventScroll: true })
      }
      if (still) clearTimeout(still)
      still = placeReady(el, saved, row) ? setTimeout(stop, STILL_MS) : undefined
    }
    if (saved) {
      apply()
      // rows that come late, a list that grows or reflows (a font, an avatar): the place again
      if (typeof MutationObserver !== 'undefined') {
        const mo = new MutationObserver(apply)
        mo.observe(el, { childList: true, subtree: true, characterData: true })
        observers.push(mo)
      }
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(apply)
        ro.observe(el)
        for (const c of Array.from(el.children)) ro.observe(c)
        observers.push(ro)
      }
      timers.push(setTimeout(stop, MAX_MS))
    } else if (before && before.el === el && before.key !== key) el.scrollTop = 0

    // what the person does: a touch ends the putting back; a hand move drops the tapped row; a tap on a row marks it
    const hands = () => stop()
    const moved = () => {
      const p = places.get(key)
      if (p?.row) keepPlace(key, { top: el.scrollTop })
    }
    const onScroll = () => {
      if (restoring) return
      const p = places.get(key)
      keepPlace(key, p?.row ? { ...p, top: el.scrollTop } : { top: el.scrollTop })
    }
    const onClick = (e: MouseEvent) => {
      const row = tappedRow(el, e.target)
      keepPlace(key, row ? { top: el.scrollTop, row } : { top: el.scrollTop })
    }
    for (const h of HANDS) el.addEventListener(h, hands, { passive: true, capture: true })
    for (const m of MOVES) el.addEventListener(m, moved, { passive: true, capture: true })
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('click', onClick, { capture: true })
    return () => {
      stop()
      for (const h of HANDS) el.removeEventListener(h, hands, { capture: true })
      for (const m of MOVES) el.removeEventListener(m, moved, { capture: true })
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('click', onClick, { capture: true })
    }
  }, [el, key, phone])
  return setEl
}
