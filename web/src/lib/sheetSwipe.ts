// A phone's bottom sheet goes on a swipe down (phone review 12-11), as iOS and Android sheets do: a finger that starts
// on the sheet while its rows are at their top and moves down takes the sheet with it; let go past 80 px (or a quick
// flick past 24 px) and it closes, else it slides back. Upwards the rows scroll as before. Below 768 px only (a
// computer's menu is no sheet). A finger that dragged it picks no item when it lifts.
import { useEffect, useRef, type RefObject } from 'react'

/** how far down (px) a let-go closes the sheet, and the flick that does it sooner (px per ms past FLICK_MIN px) */
export const SWIPE_CLOSE = 80
const FLICK_MIN = 24
const FLICK_SPEED = 0.5
/** a move this small is still a tap */
const SLOP = 8

/** Swipe down to close the sheet in `ref` while `on`. */
export function useSwipeDown(ref: RefObject<HTMLElement | null>, on: boolean, close: () => void) {
  const closeNow = useRef(close)
  closeNow.current = close
  useEffect(() => {
    const el = ref.current
    if (!on || !el || !window.matchMedia?.('(max-width: 767.98px)').matches) return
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
      start = e.touches.length === 1 && el.scrollTop <= 0 ? { y: e.touches[0]!.clientY, t: e.timeStamp } : null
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
  }, [ref, on])
}
