// The divider on a panel's edge: drag it (or focus it and use the arrow keys) to resize the panel, double-click to
// reset. Used by the right-hand panel beside the chat (components/SidePanelFrame.tsx), a thread beside its room
// (components/rooms/ThreadPanel.tsx) and the list panel beside the rail (components/panels/PanelFrame.tsx), so they all
// look and behave the same.
//
// It resizes its PARENT element, the panel: from md up the panel is positioned relative, its width is the CSS variable
// --panel-w with the panel's own default as the fallback, and its minimum width is the sizing's minimum. A panel on the
// right of its row (`side` 'end', the default) has the divider on its left edge and shares the row with its previous
// sibling; the list panel ('start') has it on its right edge and shares the row with its next sibling (<main>). The
// divider fits the panel again when the window, the row or that column changes size (the list panel widening shrinks
// the chat beside a right-hand panel). A default wider than the limits allow (a narrow window, the
// right-hand panel beside an open thread) is shown at the largest width without being remembered. Phones (< 768 px)
// get no divider (the panel is full screen there). While dragging the width is written straight to the variable once
// per animation frame: nothing in the panel or the column beside it re-renders because of it. Widths and limits:
// lib/panelWidth.ts.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import clsx from 'clsx'
import { clampPanel, fitPanel, keyWidth, panelLimits, readPanelFraction, settlePanel, writePanelFraction, type PanelSizing } from '../lib/panelWidth'

const DRAG_SLOP = 3

/** Call `fn` when `el` changes size. No ResizeObserver (an old browser, a test without a DOM): nothing is watched. */
function watch(el: Element, fn: () => void): ResizeObserver | undefined {
  if (typeof globalThis.ResizeObserver === 'undefined') return undefined
  const ro = new ResizeObserver(fn)
  ro.observe(el)
  return ro
}

/** `sizing`: one of the constants in lib/panelWidth.ts (the same object on every render: a new one measures again).
 * `testId`, `overlayTestId`: the divider's test id and that of the cover laid over the panel while dragging.
 * `onRemember`: told what is remembered after a width is set for good (null: forgotten, the default again).
 * `floating`: the panel floats (components/floatPanel.ts): the grab fills the 8px gap on its left, its line in the
 * middle of the gap. */
export function PanelDivider({ sizing, label, testId = 'panel-divider', overlayTestId = 'panel-drag-overlay', onRemember, floating = false }: { sizing: PanelSizing; label: string; testId?: string; overlayTestId?: string; onRemember?: (kept: number | null) => void; floating?: boolean }) {
  const start = sizing.side === 'start'
  const handle = useRef<HTMLDivElement>(null)
  const [remembered] = useState(() => readPanelFraction(sizing))
  const fraction = useRef(remembered)
  const raf = useRef(0)
  const drag = useRef<{ x: number; moved: boolean; w: number | null } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [m, setM] = useState({ now: 0, min: sizing.min, max: sizing.min })

  const panel = useCallback(() => handle.current?.parentElement ?? null, [])
  /** The column beside the panel: its previous sibling, or its next one for a panel at the row's start. */
  const other = useCallback(() => {
    const box = panel()
    return (start ? box?.nextElementSibling : box?.previousElementSibling) as HTMLElement | null | undefined
  }, [panel, start])
  /** The room the column beside the panel and the panel share. The list panel's is everything right of the rail: the
   * page and a right-hand panel beside it (a file preview), or that panel alone while it is expanded and the page hidden.
   * Counting the page alone would squeeze the list to its minimum whenever a preview opens, and its divider and the
   * preview's would chase each other through the page's width. */
  const avail = useCallback(() => {
    const box = panel()
    if (!start) return (other()?.offsetWidth ?? 0) + (box?.offsetWidth ?? 0)
    let w = box?.offsetWidth ?? 0
    for (let el = box?.nextElementSibling as HTMLElement | null | undefined; el; el = el.nextElementSibling as HTMLElement | null) w += el.offsetWidth ?? 0
    return w
  }, [other, panel, start])

  const measure = useCallback(() => {
    const box = panel()
    if (!box) return
    const { min, max } = panelLimits(avail(), sizing)
    setM((o) => (o.now === box.offsetWidth && o.min === min && o.max === max ? o : { now: box.offsetWidth, min, max }))
  }, [avail, panel, sizing])

  const apply = useCallback((px: number | null) => {
    const box = panel()
    if (!box) return
    if (px === null) box.style.removeProperty('--panel-w')
    else box.style.setProperty('--panel-w', `${px}px`)
  }, [panel])

  // first paint with the remembered width, and again whenever the window or the row around the panel changes size
  // (a larger text size in Settings narrows the column without a window resize)
  const fit = useCallback(() => {
    if (drag.current) return
    const a = avail()
    const w = fitPanel(fraction.current, a, sizing)
    if (w !== null) apply(w)
    else {
      // the default width, but never past the largest one (not remembered: a wider row gets the default again)
      apply(null)
      const { max } = panelLimits(a, sizing)
      if ((panel()?.offsetWidth ?? 0) > max) apply(max)
    }
    measure()
  }, [apply, avail, measure, panel, sizing])

  /** Set the width for good (null: back to the default) and remember it. */
  const commit = useCallback((px: number | null) => {
    const { width, fraction: f } = settlePanel(px, avail(), sizing, fraction.current)
    fraction.current = f
    writePanelFraction(f, sizing)
    onRemember?.(f)
    if (width === null) return fit()
    apply(width)
    measure()
  }, [apply, avail, fit, measure, sizing, onRemember])
  useLayoutEffect(() => {
    fit()
    window.addEventListener('resize', fit)
    const row = panel()?.parentElement
    const ro = row ? watch(row, fit) : undefined
    // the column beside it too: the list panel beside the rail widening shrinks it without the row changing size
    const col = other()
    const roCol = col ? watch(col, fit) : undefined
    return () => {
      window.removeEventListener('resize', fit)
      ro?.disconnect()
      roCol?.disconnect()
      cancelAnimationFrame(raf.current)
    }
  }, [fit, panel, other])
  useEffect(() => {
    const box = panel()
    const ro = box ? watch(box, measure) : undefined
    return () => ro?.disconnect()
  }, [measure, panel])

  const widthAt = (clientX: number) => {
    const r = panel()?.getBoundingClientRect()
    return clampPanel(start ? clientX - (r?.left ?? 0) : (r?.right ?? 0) - clientX, avail(), sizing)
  }
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, moved: false, w: null }
    setDragging(true)
    e.preventDefault()
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    // a click is not a drag: nothing changes until the pointer has gone 3 px
    if (!d.moved && Math.abs(e.clientX - d.x) < DRAG_SLOP) return
    d.moved = true
    const x = e.clientX
    cancelAnimationFrame(raf.current)
    raf.current = requestAnimationFrame(() => {
      d.w = widthAt(x)
      apply(d.w)
    })
  }
  /** End of a drag: pointerup commits where the pointer is; a cancel or lost capture keeps the last width shown (or
   * drops the inline width if none was applied yet). Without a real drag nothing is saved. Either way the DOM and the
   * saved width agree afterwards. */
  const endDrag = (up: PointerEvent<HTMLDivElement> | null) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    cancelAnimationFrame(raf.current)
    setDragging(false)
    if (!d.moved) return measure()
    const w = up ? widthAt(up.clientX) : d.w
    if (w === null) fit()
    else commit(w)
  }
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    endDrag(e.type === 'pointerup' ? e : null)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = keyWidth(e.key, e.shiftKey, panel()?.offsetWidth ?? m.now, m, sizing.side)
    if (next === null) return
    e.preventDefault()
    commit(next)
  }

  return (
    <>
      {/* a thin hit area on the panel's border line; the visible line stays the panel's own border */}
      <div
        ref={handle}
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        aria-valuenow={m.now}
        aria-valuemin={m.min}
        aria-valuemax={m.max}
        tabIndex={0}
        data-testid={testId}
        data-dragging={dragging || undefined}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onLostPointerCapture={() => endDrag(null)}
        onDoubleClick={() => commit(null)}
        onKeyDown={onKey}
        className={clsx(
          'absolute inset-y-0 z-30 hidden w-1.5 cursor-col-resize touch-none select-none md:block',
          // (the list panel's: across its border, half over the column beside it, clear of the list's scroll bar)
          start ? '-right-[3px] after:left-[2px]' : floating ? '-left-2 w-2! after:left-[3px] after:rounded-full' : '-left-px after:left-0',
          'after:absolute after:inset-y-0 after:w-0.5 after:transition-colors',
          'hover:after:bg-accent focus-visible:after:bg-accent data-[dragging]:after:bg-accent focus:outline-none',
        )}
      />
      {/* while dragging, what is in the panel (an iframe, a PDF) must not swallow the moves */}
      {/* (the list panel's: over the whole window, as the pointer goes over the page beside it) */}
      {dragging && <div className={clsx(start ? 'fixed' : 'absolute', 'inset-0 z-20 cursor-col-resize')} data-testid={overlayTestId} />}
    </>
  )
}
