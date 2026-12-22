// How a room's page lays out a thread and the ✦ side chat when both are open (pages/Room.tsx;
// docs/decisions/20261117-thread-plus-trina.md). By the width of the page's own row (the window less the rail, the
// conversation list when it shows and a file preview panel), not the window:
// - 'three' (THREE_MIN or more): room, thread, side chat as three columns. The room keeps ROOM_MIN, each panel
//   PANEL_MIN; the two panels share what the room leaves evenly (components/rooms/RoomSideColumn.tsx `shared`).
// - 'pair' (PAIR_MIN or more): the thread and the side chat share the row half and half over the room, which waits
//   under them as it does under a sheet.
// - 'one' (narrower: a phone, a small window with a file preview): one panel at a time, the side chat over the thread.
// The conversation list folds away first while both are open (components/rail/railPanel.ts panelAlwaysBothPx), so
// three columns fit from a window of about 1132 px.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { SIDE_PANEL, THREAD_PANEL } from './panelWidth'

/** the room's messages keep this beside a panel */
export const ROOM_MIN = THREAD_PANEL.otherMin
/** a thread or the side chat is never narrower */
export const PANEL_MIN = THREAD_PANEL.min
/** the narrowest row that holds the room and both panels */
export const THREE_MIN = ROOM_MIN + 2 * PANEL_MIN

/** the narrowest row that holds both panels side by side */
export const PAIR_MIN = 2 * PANEL_MIN

export type RoomColumns = 'three' | 'pair' | 'one'

/** `row`: the page's row in px (null or 0: not measured, a test without layout: as a wide row). */
export function roomColumns(row: number | null): RoomColumns {
  if (!row || row >= THREE_MIN) return 'three'
  return row >= PAIR_MIN ? 'pair' : 'one'
}

/** One panel (a thread, the side chat or the Files list) alone beside the room: does the row leave the room less than
 * ROOM_MIN beside a PANEL_MIN panel (a file preview beside the page takes the rest)? Then the panel is a sheet over the
 * room (pages/Room.tsx), never a room one character wide. `row`: as roomColumns (not measured: no). `was`: the answer
 * now; a sheet stays one until the row is SQUEEZE_HYSTERESIS px past the line, so a row that rounds to 739 or 740 px
 * from frame to frame (Windows at 125 % or 150 %) or a drag that wobbles around it does not flip the layout. */
export function roomSqueezed(row: number | null, was = false): boolean {
  if (!row) return false
  return Math.round(row) < ROOM_MIN + PANEL_MIN + (was ? SQUEEZE_HYSTERESIS : 0)
}

/** px a sheet's row must pass the line by before the panel goes beside the room again (roomSqueezed) */
export const SQUEEZE_HYSTERESIS = 8

/** The row a thread alone has for the decision above: the page, plus what a file preview beside it gives up for it. A
 * preview beside a room with its thread open (components/SidePanelFrame.tsx, panelWidth.ts SIDE_PANEL_BESIDE_THREAD)
 * narrows itself until the page keeps ROOM_MIN + PANEL_MIN, which is the line itself: the page alone measures 740 px in
 * every window wide enough and a few px less for a frame while the window shrinks, so the decision went by when it was
 * read (the owner's Windows recording, 2026-12-22). The page plus the preview's width over its own minimum depends on
 * the window only, not on the layout either answer makes. `panel`: the preview's width (null: none, or not beside). */
export function yieldingRow(page: number | null, panel: number | null): number | null {
  if (!page) return page
  return page + Math.max(0, (panel ?? 0) - SIDE_PANEL.min)
}

/** The element's width, read before the first paint and again whenever it changes (null until measured, and where
 * nothing lays the page out). A caller that lays itself out by it draws again on every change. `read`: what to keep of
 * the element (its width by default); `also`: more elements whose size goes into it (watched from the first read that
 * finds them, let go at the first read that no longer does). It is read when the ResizeObserver reports, after layout, never on the window's resize event: then a
 * panel beside the element (a file preview fitting itself, components/PanelDivider.tsx) may not have fitted yet, and a
 * width read in between stayed, since the element's final size equals the one last reported and no observation
 * follows. Without ResizeObserver (an old browser) the resize event is all there is. `read` is a constant (a new one
 * reads again). */
export function useElementWidth(
  ref: RefObject<HTMLElement | null>,
  read: (el: HTMLElement) => number | null = (el) => el.offsetWidth || null,
  also: () => (Element | null | undefined)[] = () => [],
): number | null {
  const [width, setWidth] = useState<number | null>(null)
  const reader = useRef({ read, also })
  reader.current = { read, also }
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = typeof globalThis.ResizeObserver === 'undefined' ? null : new ResizeObserver(() => update())
    const watched = new Set<Element>([el])
    function update() {
      const now = new Set(reader.current.also().filter((o): o is Element => !!o))
      // one gone or replaced (a preview closed, another opened): no longer watched or kept
      for (const old of watched) {
        if (old === el || now.has(old)) continue
        watched.delete(old)
        ro?.unobserve(old)
      }
      for (const other of now) {
        if (watched.has(other)) continue
        watched.add(other)
        ro?.observe(other)
      }
      setWidth(reader.current.read(el!))
    }
    update()
    if (!ro) {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  // another way to read it (a constant per case): read again now
  useLayoutEffect(() => {
    if (ref.current) setWidth(read(ref.current))
  }, [ref, read])
  return width
}
