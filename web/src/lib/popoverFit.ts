// A small list that opens from a button (the composer's AI list, "retry with another model"): where it fits in the
// window. It opens on its preferred side when its whole height fits there, else on the other side when it fits there,
// else on the side with more room, capped to that room with its own scroll. Never past the window's edges (the composer
// high on a tall Home cut the list's top off under the desktop app's title bar: Local Claude Code QA 12-08).
import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'

/** the gap between the button and the list, and the room kept free at the window's edges, in CSS pixels */
export const POPOVER_GAP = 4
export const POPOVER_EDGE = 8

export interface PopoverFit { side: 'above' | 'below'; maxHeight: number }

/**
 * The side and the height cap of a list `want` pixels tall (its whole content, at most its own cap) that opens from a
 * button at `anchor`, in a window `view` tall whose top `inset` pixels are taken (the desktop app's title bar).
 */
export function popoverFit(anchor: { top: number; bottom: number }, want: number, view: { height: number; inset?: number }, prefer: 'above' | 'below' = 'above'): PopoverFit {
  const top = Math.max(0, view.inset ?? 0) + POPOVER_EDGE
  const above = Math.max(0, anchor.top - POPOVER_GAP - top)
  const below = Math.max(0, view.height - POPOVER_EDGE - anchor.bottom - POPOVER_GAP)
  const room = { above, below }
  const other = prefer === 'above' ? 'below' : 'above'
  const side = want <= room[prefer] ? prefer : want <= room[other] ? other : room[prefer] >= room[other] ? prefer : other
  return { side, maxHeight: Math.floor(Math.min(want, room[side])) }
}

/** the top of the window the page does not own (the desktop app's title bar: --app-inset-top), in CSS pixels */
function topInset(): number {
  try {
    const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-inset-top'))
    return Number.isFinite(v) ? v : 0
  } catch { return 0 }
}

/**
 * The list's place while it is open: measured before it is drawn and again when the window changes size. `cap`: the
 * list's own largest height (its max-h). Returns the style for the list (top or bottom of its positioned parent, and its
 * max height); a closed list gets none.
 */
export function usePopoverFit(open: boolean, anchor: RefObject<HTMLElement | null>, list: RefObject<HTMLElement | null>, cap: number, prefer: 'above' | 'below' = 'above'): { style: CSSProperties; side: PopoverFit['side'] } {
  const [fit, setFit] = useState<PopoverFit>({ side: prefer, maxHeight: cap })
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const a = anchor.current, l = list.current
      if (!a || !l) return
      const r = a.getBoundingClientRect()
      // its whole content and its border (scrollHeight is the content's, whatever its cap now)
      const want = Math.min(cap, l.scrollHeight ? l.scrollHeight + Math.max(0, l.offsetHeight - l.clientHeight) : cap)
      // (nothing measured, as in a test's DOM: left as it is)
      if (![r.top, r.bottom, want, window.innerHeight].every(Number.isFinite) || !window.innerHeight) return
      const next = popoverFit(r, want, { height: window.innerHeight, inset: topInset() }, prefer)
      setFit((f) => (f.side === next.side && f.maxHeight === next.maxHeight ? f : next))
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open, anchor, list, cap, prefer])
  const style: CSSProperties = fit.side === 'above'
    ? { bottom: '100%', top: 'auto', marginBottom: POPOVER_GAP, maxHeight: fit.maxHeight }
    : { top: '100%', bottom: 'auto', marginTop: POPOVER_GAP, maxHeight: fit.maxHeight }
  return { style, side: fit.side }
}

/**
 * A popup's box as it will stand once its opening scale (index.css animate-pop-in: 98 % to 100 %, from its centre) is
 * done: getBoundingClientRect measures the scaled box, which would place a menu a few px off. Without a scale (a test's
 * DOM, reduced motion, the animation over) it is the measured box.
 */
export function unscaledRect(el: Element): { left: number; top: number; right: number; bottom: number; width: number; height: number } {
  const r = el.getBoundingClientRect()
  let s = 1
  try {
    const v = parseFloat(getComputedStyle(el).scale)
    if (Number.isFinite(v) && v > 0) s = v
  } catch { /* no computed style: as measured */ }
  if (s === 1) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
  const width = r.width / s, height = r.height / s
  const left = r.left + r.width / 2 - width / 2, top = r.top + r.height / 2 - height / 2
  return { left, top, right: left + width, bottom: top + height, width, height }
}
