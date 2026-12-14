// One tooltip for icon buttons (and anything else that needs a word on hover):
//
//   <Tooltip label="반응 추가"><button aria-label="반응 추가">…</button></Tooltip>
//   <Tooltip label="읽기 전용: 볼 수만 있어요" description><Lock aria-label="읽기 전용" /></Tooltip>
//   <IconButton label="닫기">…</IconButton>   (IconButton brings its own; ui.tsx)
//
// - Wraps exactly one element that takes a ref and pointer / focus / key handlers (a <button>, IconButton, a link). Its
//   own handlers still run.
// - Shows after 500 ms of a mouse or pen resting on it, at once when it gets keyboard focus (the browser's
//   :focus-visible: not the focus a click gives, nor a dialog's first button focused after a click opened it); hides on
//   pointer leave, a click, blur, Esc (the Esc still reaches the page, e.g. to close a menu), any scroll, and while the
//   element says it has a menu open (aria-expanded="true").
// - Not while the element shows the same words itself (a button whose words a narrow window hides: the tip shows only
//   when they are hidden).
// - Never on touch: not for a finger, and not at all on a device without a fine pointer (phones, tablets). On a phone
//   with a pen too (its any-pointer is fine), focus the last tap or click moved (a dialog focusing its first button) shows
//   none: only focus after a key press does; and a tap or click anywhere takes a tip away (QA N5: a stuck "Close").
// - A small label on the raised surface in ink (12px/500, a soft border and the popups' shadow: not the inverted chip it
//   was, loud as a cream chip on a dark page; docs/decisions/20261209-ui-polish-t3-chrome.md), above the element; below
//   it when there is no room above, kept inside the window. Rendered into <body> (a portal), so no scroll box clips it and nothing moves.
// - role="tooltip". The element is described by it (aria-describedby) only when the tip says something its own name
//   does not: by default when the element's aria-label does not already hold `label` (a row's "가나 더 보기" with the tip
//   "더 보기" is not read twice), or always with `description`.
// - No animation beyond a short fade, none with reduced motion.
// - `focusFrom`: for something that takes no focus itself inside a control that does (the faces in a project page's
//   chat row, inside the row's link): that control's keyboard focus shows the tip as well, its blur and a press on it
//   hide it.
import clsx from 'clsx'
import { cloneElement, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent, type ReactElement, type Ref, type RefObject } from 'react'
import { createPortal } from 'react-dom'

/** ms a mouse rests on the element before the tip shows */
export const TOOLTIP_DELAY_MS = 500
const GAP = 6
const EDGE = 4

type Child = ReactElement<{
  ref?: Ref<HTMLElement>
  'aria-label'?: string
  'aria-describedby'?: string
  onPointerEnter?: (e: PointerEvent<HTMLElement>) => void
  onPointerLeave?: (e: PointerEvent<HTMLElement>) => void
  onPointerDown?: (e: PointerEvent<HTMLElement>) => void
  onFocus?: (e: FocusEvent<HTMLElement>) => void
  onBlur?: (e: FocusEvent<HTMLElement>) => void
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void
}>

/** May this device show tooltips at all: it has a mouse or a pen (a fine pointer). */
const finePointer = () => {
  try { return typeof window !== 'undefined' && !!window.matchMedia?.('(any-pointer: fine)').matches } catch { return false }
}

/** When the person last pressed a key and last pressed a pointer (finger, mouse, pen) anywhere on the page. */
const lastInput = { key: 0, pointer: 0 }
/** the page whose key and pointer presses are watched (once per page, from the first tooltip on it) */
let watched: Document | null = null
const watchInput = () => {
  if (typeof document === 'undefined' || watched === document) return
  watched = document
  // a new page knows nothing of what was pressed on another
  lastInput.key = 0
  lastInput.pointer = 0
  document.addEventListener('keydown', () => { lastInput.key = Date.now() }, true)
  document.addEventListener('pointerdown', () => { lastInput.pointer = Date.now() }, true)
}
/** The last thing the person did was a tap or a click, not a key: focus now came from it (or from a script after it). */
const afterPointer = () => lastInput.pointer > lastInput.key

/** Focus the keyboard gave (or a script after a key): the browser's :focus-visible, where it knows it. */
const keyboardFocus = (el: HTMLElement) => {
  try { return typeof CSS === 'undefined' || !CSS.supports?.('selector(:focus-visible)') || el.matches(':focus-visible') } catch { return true }
}

/** The element shows these words already: a part of it says the label and is drawn larger than the 1px box of the
 * screen-reader-only kind (`sr-only`, also `max-md:sr-only` at that width), and whole: words cut with "…" at their box's
 * width (`truncate`: a long file name on a room's file card) do not say it, so the tip shows the whole; `display: none`
 * draws no box at all. */
const saysIt = (el: HTMLElement | null, label: string) => {
  if (!el?.querySelectorAll) return false
  const drawn = (s: HTMLElement) => [...(s.getClientRects?.() ?? [])].some((r) => r.width > 1 && r.height > 1)
  const whole = (s: HTMLElement) => !(s.scrollWidth > s.clientWidth + 1)
  return [...el.querySelectorAll<HTMLElement>('span')].some((s) => s.textContent?.trim() === label.trim() && drawn(s) && whole(s))
}

/** Where the tip goes: above the anchor, centred; below it when there is no room above; inside the window. */
export function placeTip(anchor: { top: number; bottom: number; left: number; width: number }, tip: { width: number; height: number }, view: { width: number; height: number }): { top: number; left: number; below: boolean } {
  const below = anchor.top - GAP - tip.height < EDGE
  const top = below ? Math.min(anchor.bottom + GAP, view.height - tip.height - EDGE) : anchor.top - GAP - tip.height
  const left = Math.max(EDGE, Math.min(anchor.left + anchor.width / 2 - tip.width / 2, view.width - tip.width - EDGE))
  return { top, left, below }
}

export function Tooltip({ label, children, description = false, disabled = false, focusFrom, describes: describesIn }: { label: string; children: ReactElement; description?: boolean; disabled?: boolean; focusFrom?: RefObject<HTMLElement | null>; describes?: boolean }) {
  const id = useId()
  const anchor = useRef<HTMLElement | null>(null)
  const tipRef = useRef<HTMLDivElement | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pointerAt = useRef(0)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  const clear = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  const hide = useCallback(() => {
    clear()
    setOpen(false)
    setPos(null)
  }, [])
  const show = useCallback(() => {
    if (disabled || !label || !finePointer()) return
    // a menu of its own is open: the menu is what the person looks at
    if (anchor.current?.getAttribute('aria-expanded') === 'true') return
    if (!description && saysIt(anchor.current, label)) return
    setOpen(true)
  }, [disabled, label, description])
  useEffect(() => {
    watchInput()
    return () => clear()
  }, [])
  useEffect(() => { if (disabled) hide() }, [disabled, hide])
  // the control around it that takes the focus for it: its keyboard focus shows the tip too (not the focus a click
  // gives), its blur and a press on it hide it
  useEffect(() => {
    const el = focusFrom?.current
    if (!el) return
    const focus = () => {
      if (Date.now() - pointerAt.current > 500 && !afterPointer() && keyboardFocus(el)) { clear(); show() }
    }
    const down = () => {
      pointerAt.current = Date.now()
      hide()
    }
    el.addEventListener('focusin', focus)
    el.addEventListener('focusout', hide)
    el.addEventListener('pointerdown', down)
    return () => {
      el.removeEventListener('focusin', focus)
      el.removeEventListener('focusout', hide)
      el.removeEventListener('pointerdown', down)
    }
  }, [focusFrom, show, hide])
  // the element's own ref, kept: one stable callback (a new one each render would detach and attach it every commit)
  const childRef = isValidElement(children) ? (children as Child).props.ref : undefined
  const setRef = useCallback((el: HTMLElement | null) => {
    anchor.current = el
    if (typeof childRef === 'function') childRef(el)
    else if (childRef && typeof childRef === 'object') (childRef as { current: HTMLElement | null }).current = el
  }, [childRef])

  // placed once it is drawn (its size is known), before it is painted
  useLayoutEffect(() => {
    if (!open || !anchor.current || !tipRef.current) return
    const a = anchor.current.getBoundingClientRect()
    const t = tipRef.current.getBoundingClientRect()
    const p = placeTip(a, t, { width: window.innerWidth, height: window.innerHeight })
    setPos({ top: p.top, left: p.left })
  }, [open, label])

  // while it shows: Esc, any scroll and a tap or click anywhere take it away (Esc still goes on to the page)
  useEffect(() => {
    if (!open) return
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') hide() }
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', hide, true)
    window.addEventListener('scroll', hide, true)
    return () => {
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerdown', hide, true)
      window.removeEventListener('scroll', hide, true)
    }
  }, [open, hide])

  if (!isValidElement(children)) return children
  const child = children as Child
  const p = child.props
  // `describes={false}`: the element is described by the same words already (HelpTip's hidden copy), so not twice
  const describes = describesIn ?? (!!label && (description || !p['aria-label']?.includes(label)))
  const trigger = cloneElement(child, {
    ref: setRef,
    ...(describes && open ? { 'aria-describedby': [p['aria-describedby'], id].filter(Boolean).join(' ') } : {}),
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      p.onPointerEnter?.(e)
      if (e.pointerType === 'touch') return
      clear()
      timer.current = setTimeout(show, TOOLTIP_DELAY_MS)
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      p.onPointerLeave?.(e)
      hide()
    },
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      p.onPointerDown?.(e)
      pointerAt.current = Date.now()
      hide()
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      p.onFocus?.(e)
      // focus from the keyboard (a click focuses too, right after its pointerdown: no tip for that)
      if (Date.now() - pointerAt.current > 500 && !afterPointer() && keyboardFocus(e.currentTarget)) { clear(); show() }
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      p.onBlur?.(e)
      hide()
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      p.onKeyDown?.(e)
      if (e.key === 'Escape') hide()
    },
  })
  return (
    <>
      {trigger}
      {open && typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tipRef}
            id={id}
            role="tooltip"
            className={clsx(
              'pointer-events-none fixed z-[200] max-w-64 rounded-md border border-line-soft bg-surface px-2 py-1 text-nano leading-snug font-medium break-words break-keep text-ink shadow-pop transition-opacity duration-100 motion-reduce:transition-none',
              pos ? 'opacity-100' : 'opacity-0',
            )}
            style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0 }}
            data-testid="tooltip"
          >
            {label}
          </div>,
          document.body,
        )}
    </>
  )
}
