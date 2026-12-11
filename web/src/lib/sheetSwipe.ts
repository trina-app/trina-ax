// A phone's bottom sheet goes on a swipe down (phone review 12-11), as iOS and Android sheets do: a finger that starts
// on the sheet while what it is on is scrolled to its top (the sheet's rows, or a scrolling body inside it: a Modal's,
// the AI picker's list) and moves down takes the sheet with it; let go past 80 px (or a quick flick past 24 px) and it
// closes, else it slides back. Inside a list scrolled down a swipe down scrolls the list, as before; upwards the rows
// scroll. Only while `query` matches (a menu's sheet below 768 px, a Modal's below 640 px: wider, they are no sheets).
// A finger that dragged it picks no item when it lifts. Users: rooms/MenuButton.tsx, ui.tsx Modal, chat/ModelPicker.tsx.
import { useEffect, useRef, type RefObject } from 'react'

/** how far down (px) a let-go closes the sheet, and the flick that does it sooner (px per ms past FLICK_MIN px) */
export const SWIPE_CLOSE = 80
const FLICK_MIN = 24
const FLICK_SPEED = 0.5
/** a move this small is still a tap */
const SLOP = 8

/** whether the finger at `target` is on something scrolled down inside `sheet` (the sheet itself included): a swipe
 * down there scrolls it back up instead of moving the sheet */
export function scrolledUnder(target: EventTarget | null, sheet: HTMLElement): boolean {
  for (let n = target instanceof Element ? target : null; n; n = n.parentElement) {
    if (n.scrollTop > 0 && n.scrollHeight > n.clientHeight) return true
    if (n === sheet) break
  }
  return false
}

/** Swipe down to close the sheet in `ref` while `on` (and `query` matches the window). */
export function useSwipeDown(ref: RefObject<HTMLElement | null>, on: boolean, close: () => void, query = '(max-width: 767.98px)') {
  const closeNow = useRef(close)
  closeNow.current = close
  useEffect(() => {
    const el = ref.current
    if (!on || !el || !window.matchMedia?.(query).matches) return
    let start: { y: number; t: number } | null = null
    let dy = 0
    let dragged = false
    const reset = () => {
      el.style.transform = ''
      el.style.transition = ''
    }
    const down = (e: TouchEvent) => {
      dragged = false
      dy = 0
      start = e.touches.length === 1 && !scrolledUnder(e.target, el) ? { y: e.touches[0]!.clientY, t: e.timeStamp } : null
    }
    const move = (e: TouchEvent) => {
      if (!start) return
      dy = e.touches[0]!.clientY - start.y
      if (!dragged && dy <= SLOP) {
        // upwards (or not yet past a tap's move): the rows scroll as they would
        if (dy < -SLOP) start = null
        return
      }
      dragged = true
      e.preventDefault()
      el.style.transition = 'none'
      el.style.transform = `translateY(${Math.max(0, dy)}px)`
    }
    const up = (e: TouchEvent) => {
      if (!start) return
      const speed = dy / Math.max(1, e.timeStamp - start.t)
      start = null
      if (!dragged) return
      if (dy > SWIPE_CLOSE || (dy > FLICK_MIN && speed > FLICK_SPEED)) {
        closeNow.current()
        return
      }
      reset()
    }
    // the lift after a drag is no tap on the item under the finger
    const click = (e: Event) => {
      if (!dragged) return
      dragged = false
      e.stopPropagation()
      e.preventDefault()
    }
    el.addEventListener('touchstart', down, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', up)
    el.addEventListener('touchcancel', up)
    el.addEventListener('click', click, true)
    return () => {
      el.removeEventListener('touchstart', down)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', up)
      el.removeEventListener('touchcancel', up)
      el.removeEventListener('click', click, true)
      reset()
    }
  }, [ref, on, query])
}
