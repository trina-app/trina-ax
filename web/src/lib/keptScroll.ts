// A phone's lists keep their place (the owner: "on mobile there's a chat list; when I go into a chat and come back, the
// scroll jumps to the top"). A phone shows one screen at a time: a list is a page of its own (대화, 프로젝트, a project's
// chats, 알림, a Drive folder) or the 트리나 ☰ drawer, and opening a row replaces that page, so the list's scrolling element
// goes away with it; Back (the bar's ‹, the phone's Back, the iPhone app's edge swipe: lib/screenHistory.ts) makes a new
// one at the top. The window itself never scrolls in the app (index.css html.app-shell), so the browser's own scroll
// restoration has nothing to keep.
//
// `useKeptScroll(key)` on a list's scrolling element keeps, in memory for the session and by the list's key, where it was
// and the row last tapped in it (its link, and how far below the list's top it was). When a list with that key shows
// again, the tapped row goes back to that same height, as Slack and KakaoTalk do; without it (a row gone, a list left by
// a tab tap after scrolling) the scroll offset. It keeps doing so while the list fills in (rows that load late, new rows
// on top while the chat was open) until the person touches the list or it has been still for a moment. Phones only: on
// a computer the lists stay on screen beside the page (components/rail/RailColumns.tsx).
import { useLayoutEffect, useRef, useState } from 'react'
import { isPhone } from './screenHistory'

/** A tapped row: its link's address, which of the list's links with that address it was, and how far its top was below
 * the list's top (px; negative when it was partly scrolled away above). */
export interface KeptRow { href: string; nth: number; offset: number }
/** A list's place: its scroll offset, and the row tapped last when nothing moved the list since. */
export interface Place { top: number; row?: KeptRow }

type Box = Pick<HTMLElement, 'scrollTop' | 'getBoundingClientRect'>

const places = new Map<string, Place>()

/** The place kept for a list (tests, and a list that wants to know whether it has one). */
export const keptPlace = (key: string): Place | undefined => places.get(key)
/** Forget every list's place (a sign-out; tests). */
export function forgetPlaces() {
  places.clear()
}

/** Where the list should be scrolled to (its scrollTop) to show its place: the tapped row at the height it was, when
 * `row` (that row found again in the list) is given, else the offset kept. */
export function placeTop(list: Box, place: Place, row: Pick<HTMLElement, 'getBoundingClientRect'> | null): number {
  if (place.row && row) return list.scrollTop + row.getBoundingClientRect().top - list.getBoundingClientRect().top - place.row.offset
  return place.top
}

/** The links of a list with an address (the rows that open a page). */
const linksOf = (list: HTMLElement, href: string) => Array.from(list.querySelectorAll<HTMLAnchorElement>('a[href]')).filter((a) => a.getAttribute('href') === href)

/** The row a tap in the list was on (its link), as a `KeptRow`; null when the tap was not on a link. */
export function tappedRow(list: HTMLElement, target: EventTarget | null): KeptRow | null {
  const a = target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null
  if (!a || !list.contains(a)) return null
  const href = a.getAttribute('href')
  if (!href) return null
  const nth = Math.max(0, linksOf(list, href).indexOf(a))
  return { href, nth, offset: a.getBoundingClientRect().top - list.getBoundingClientRect().top }
}

/** The tapped row found again in the list (the same address, the same one of them when there are several), or null. */
export function findRow(list: HTMLElement, row: KeptRow | undefined): HTMLElement | null {
  if (!row) return null
  const all = linksOf(list, row.href)
  return all[Math.min(row.nth, all.length - 1)] ?? null
}

/** how long the list may keep filling in after it shows (ms), and how long it must be still before the place is final */
const MAX_MS = 4000
const STILL_MS = 700
/** what the person does that ends putting the place back (the list is theirs from then on) */
const HANDS = ['touchstart', 'wheel', 'pointerdown', 'keydown'] as const
/** what moves the list by hand, so the tapped row no longer marks the place */
const MOVES = ['touchmove', 'wheel', 'keydown'] as const

/**
 * Keep a phone list's place by `key` (null or false: not kept, e.g. while the list shows something else). Put the
 * returned ref on the element that scrolls. A key that changes on the same element (a Drive folder that opens another)
 * keeps the old one's place and shows the new one's, or its top.
 */
export function useKeptScroll<T extends HTMLElement = HTMLElement>(key: string | null | false): (el: T | null) => void {
  const [el, setEl] = useState<T | null>(null)
  // the key the element showed last: a new key on the same element starts at its own place (or the top)
  const shown = useRef<{ el: T; key: string } | null>(null)
  useLayoutEffect(() => {
    if (!el || !key || !isPhone()) return
    const before = shown.current
    shown.current = { el, key }
    const saved = places.get(key)
    // putting the place back: until the person touches the list, or it has been still a moment, or MAX_MS
    let restoring = !!saved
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
      const to = Math.max(0, Math.round(placeTop(el, saved, findRow(el, saved.row))))
      if (Math.abs(el.scrollTop - to) >= 1) el.scrollTop = to
      if (still) clearTimeout(still)
      still = setTimeout(stop, STILL_MS)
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
      if (p?.row) places.set(key, { top: el.scrollTop })
    }
    const onScroll = () => {
      if (restoring) return
      const p = places.get(key)
      places.set(key, p?.row ? { ...p, top: el.scrollTop } : { top: el.scrollTop })
    }
    const onClick = (e: MouseEvent) => {
      const row = tappedRow(el, e.target)
      places.set(key, row ? { top: el.scrollTop, row } : { top: el.scrollTop })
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
  }, [el, key])
  return setEl
}
