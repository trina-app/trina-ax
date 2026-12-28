// A "…" button with a small menu (a message's reply / copy / edit / delete): arrow keys move, Esc closes and gives the
// keyboard back, a click or a touch outside closes. On a computer the menu stays in the window (`menuSpot`): under the
// button with their right edges in line, above it where it would run off the bottom, moved in 8px from a side it would
// run off (a list panel row's menu wider than the panel slides right), and fixed to the window, so a scroll box (the
// list panel) does not cut it; it moves with the button when something scrolls, and closes once the button is
// scrolled out of sight. On a touch screen
// the button is hidden and a long press on the message opens the same menu (`openSignal`, useLongPress). Below 768px the
// menu is a bottom sheet with 48px rows. `header`: something above the rows where there is no hover row to hold it (a
// message's reactions on a touch screen); hidden where a mouse points. A menu of choices (a room's notifications): items
// with `checked` are radio items (the chosen one ticked), `heading` names the menu above them and `icon` replaces the "…".
// `openRequest`: opened from somewhere else as a click would (a right-click on a row, another menu's item), the keyboard
// in it; `tip`: the tooltip's word when the button's name says more (a row's "⋯": "더 보기" for the eye, the room's name
// for a screen reader); `sheetTitle`: what the menu is about, on a phone's sheet only (a row's long press: the room's
// name, as the row is under the scrim); `focusBack`: where the keyboard goes when a menu without a button of its own
// closes (a row's level menu: the row's "⋯"); `footer`: words under the rows, such as why some items are off (an item's
// `describedBy` points at them); `dot`: a small mark on the button (something new inside: a phone's room header);
// `describedBy`: the id of the words that describe the button (a phone's choice row: its short line, phone/PhoneChoice.tsx).
// `startAligned`: under the button with their left edges in line (a sender's name at a message's left, AppSender).
// `at`: a right-click's menu (components/FileMenu.tsx, a row's: useRowMenu below): on a computer it opens at that point
// of the window (its top left corner there, moved in where it would run off), not by the button, and a scroll closes it.
// `rowBack`: where the keyboard goes when a menu its row opened closes (the row's link: useRowMenu's).
// `body`: a card above the rows, always shown (a person's card, components/PersonCard.tsx): its own control with
// role="menuitem" takes the keyboard as a row does, and `close` closes the menu and gives the keyboard back. `bare`: the
// button has no look of its own (a face, a name in a sentence): only `buttonClassName`. `closeOnScroll`: a computer's
// menu goes when anything behind it scrolls, instead of following its button. `inline`: the button sits in a line of
// text (a mention in a message's paragraph): its box is a <span>, not a <div>, and its menu is drawn outside the
// paragraph (a portal into the dialog it is in, else <body>). A phone's sheet also closes on a swipe down
// (lib/sheetSwipe.ts).
import clsx from 'clsx'
import { Check, MoreHorizontal } from 'lucide-react'
import { Tooltip } from '../Tooltip'
import { dismissKeyboard } from '../../lib/viewport'
import { useOverlayEntry } from '../../lib/backCloses'
import { useSwipeDown } from '../../lib/sheetSwipe'
import { isMenuKey } from '../../lib/fileMenu'
import { createPortal } from 'react-dom'
import { unscaledRect } from '../../lib/popoverFit'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'

export interface MenuItem {
  label: string
  icon?: ReactNode
  onSelect: () => void
  danger?: boolean
  testId?: string
  /** a choice: true for the chosen one (a radio item with a tick), false for the others */
  checked?: boolean
  /** quieter words after the label (what a default stands for now) */
  hint?: string
  /** shown but off (greyed, skipped by the arrow keys); `describedBy`: the id of the words saying why (the menu's
   * `footer`), read out with it */
  disabled?: boolean
  describedBy?: string
  /** the keyboard shortcut that does the same (aria-keyshortcuts, e.g. "Meta+F") */
  keys?: string
  /** a small mark after the label (something new under it: 활동's "⋯" filters), these words for a screen reader */
  dot?: string
}

/** The items in a phone's sheet (below 768px): what cannot be undone (delete) last, whatever order the caller gave,
 * under a hairline (`dangerLine` on the first of them), as iOS sheets have it; a computer's menu keeps the order. */
function sheetOrder(items: MenuItem[]): MenuItem[] {
  if (typeof window === 'undefined' || window.matchMedia?.('(min-width: 48rem)').matches) return items
  return [...items.filter((it) => !it.danger), ...items.filter((it) => it.danger)]
}
const dangerLine = "max-md:relative max-md:mt-2 max-md:before:absolute max-md:before:inset-x-3 max-md:before:-top-1 max-md:before:border-t max-md:before:border-line max-md:before:content-['']"
/** a computer's menu: a hairline before the first item that cannot be undone (Delete) too, under the other items, so it
 * does not sit flush with them (docs/decisions/20261209-ui-polish-t3-chrome.md) */
const dangerLineComputer = "md:relative md:mt-[9px] md:before:absolute md:before:inset-x-1 md:before:-top-[5px] md:before:border-t md:before:border-line md:before:content-['']"

/** A computer's menu box (from 768px; a phone's sheet adds its own): as wide as its longest item, never narrower than
 * 176px, so a longer word does not wrap ("Pindahkan ke proyek", "Answering or waiting for you"); a window narrower
 * than that: as wide as the window less its edges, the words wrap and the row grows with them. Every menu of the app
 * uses it, this one and those that place their own boxes (the Trina history's filter, nav/HistoryList.tsx). No transition
 * (md:transition-none): a menu is placed where it is measured, at once (with reduced motion every property has a short
 * one, index.css, which left a placed box at 0,0 for a frame). */
export const menuBoxCls = 'border border-line-soft bg-surface shadow-pop md:animate-pop-in md:transition-none md:rounded-lg md:p-1 md:w-max md:max-w-[calc(100vw-1rem)] md:min-w-44 md:max-h-[calc(100dvh-1rem)] md:overflow-y-auto'
/** A menu's row: no fixed height, it grows with its words (a row of a fixed height let a wrapped label run over the
 * next one, TC-1030); the colour and hover are the caller's (an item, a danger item, the chosen one) */
export const menuRowCls = 'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm'

/** px a computer's menu keeps clear of the window's edges, and between it and its button */
export const MENU_EDGE = 8
const MENU_GAP = 4

/** Where a computer's menu goes, in window px: under its button (`at`) with their right edges in line; above it when it
 * would run off the bottom and fits there; moved in to stay MENU_EDGE clear of each side (a menu wider than the room
 * left of its button slides right rather than off the window's left). Taller than the window either way: its bottom
 * kept in, its top never above the edge (the menu scrolls). */
export function menuSpot(at: { top: number; right: number; bottom: number }, size: { width: number; height: number }, view: { width: number; height: number }): { x: number; y: number } {
  const x = Math.max(MENU_EDGE, Math.min(at.right - size.width, view.width - MENU_EDGE - size.width))
  const below = at.bottom + MENU_GAP, above = at.top - MENU_GAP - size.height
  const y = below + size.height <= view.height - MENU_EDGE ? below : above >= MENU_EDGE ? above : Math.max(MENU_EDGE, view.height - MENU_EDGE - size.height)
  return { x, y }
}

type Point = { x: number; y: number }

/** What a row's hook (useRowMenu) hands its menu, spread on MenuButton or RoomMenu: the two ways it was opened, the
 * point (a right-click's, a long press's; null: by the "···", as the keyboard opens it) and where the keyboard goes back */
export interface RowMenuOpen {
  openSignal: number
  openRequest: number
  at: Point | null
  rowBack: () => void
}

/** where a right-click keeps the browser's own menu (copy, paste, spelling): a text box, and a picture or file chip with
 * its own menu (components/FileMenu.tsx, `data-own-menu`) */
const OWN_MENU = 'input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [data-own-menu]'
const ownsMenu = (t: EventTarget | null) => !!(t as Element | null)?.closest?.(OWN_MENU)
/** what in a row the keyboard goes back to: what the person right-clicked or pressed on (the link, the "···"), else the
 * row's own link */
const ROW_FOCUS = '[data-row-focus], a[href], button, [tabindex]:not([tabindex="-1"])'
/** text selected where the right-click is (its Copy is the browser's) */
const selectedAt = (t: EventTarget | null) => {
  const sel = typeof window === 'undefined' ? null : window.getSelection?.()
  return !!sel && !sel.isCollapsed && !!sel.toString().trim() && !!t && sel.containsNode?.(t as Node, true) === true
}
/** an event that is not the row's own: one React passes up from a dialog the row renders through a portal (a room row's
 * section picker), or one from inside the row's open menu or its scrim (those have their own keys and presses) */
const notRows = (e: { currentTarget: HTMLElement; target: EventTarget | null }) => {
  const t = e.target as Element | null
  if (!t || !e.currentTarget.contains(t as Node)) return true
  const inMenu = t.closest?.('[role="menu"], [data-menu-scrim], [role="dialog"]')
  return !!inMenu && e.currentTarget.contains(inMenu)
}

/**
 * The one way from a list row to its "···" menu (every row with one: ListRow `rowMenu`, a chat's, a room's, a project's,
 * a file's row, a section's header; web/test/unit/row-context-menu.test.tsx guards it). Spread `row` on the row's
 * element (its <li>, <tr>, a section's header) and `open` on its MenuButton or RoomMenu; `guard` on the row link's click
 * (the finger lifting after a long press opens nothing).
 * - a right-click: the menu at the pointer (its top left there, kept inside the window: menuSpot); Shift+right-click and
 *   a right-click in a text box keep the browser's own menu, and so does a row with no menu (`off`). The event is
 *   cancelled, so the desktop app's own menu (desktop/src/main/context-menu.ts) does not open as well.
 * - a long press with a finger: the same menu (a sheet on a phone), at the finger on a touch screen wider than a phone;
 *   `longPress: false` where the row's long press does something else (a phone's file row selects it).
 * - Shift+F10 or the menu key on the focused row: by the row's "···".
 * Esc or a pick gives the keyboard back to what had it in the row (`rowBack`); a click outside closes it, and opening
 * another row's menu closes this one (MenuButton closes on any press outside it).
 */
export function useRowMenu({ off = false, longPress: pressOn = true }: { off?: boolean; longPress?: boolean } = {}) {
  const [openSignal, setPress] = useState(0)
  const [openRequest, setRequest] = useState(0)
  const [at, setAt] = useState<Point | null>(null)
  const pressedAt = useRef(0)
  const keyAt = useRef(0)
  const touchedAt = useRef(0)
  const pressPoint = useRef<Point | null>(null)
  /** the element in the row the keyboard goes back to */
  const from = useRef<HTMLElement | null>(null)
  const remember = (row: HTMLElement, target: EventTarget | null) => {
    const inRow = (target as Element | null)?.closest?.<HTMLElement>(ROW_FOCUS)
    from.current = inRow && row.contains(inRow) ? inRow : row.querySelector<HTMLElement>(ROW_FOCUS) ?? row
  }
  const longPress = useLongPress(() => {
    pressedAt.current = Date.now()
    setAt(pressPoint.current)
    setPress((n) => n + 1)
  })
  const rowBack = () => from.current?.isConnected && from.current.focus({ preventScroll: true })
  const row = off
    ? {}
    : {
        onPointerDown: (e: PointerEvent<HTMLElement>) => {
          if (e.pointerType === 'touch') touchedAt.current = Date.now()
          if (!pressOn || ownsMenu(e.target) || notRows(e)) return
          pressPoint.current = { x: e.clientX, y: e.clientY }
          remember(e.currentTarget, e.target)
          longPress.onPointerDown(e)
        },
        onPointerMove: longPress.onPointerMove,
        onPointerUp: longPress.onPointerUp,
        onPointerCancel: longPress.onPointerCancel,
        onContextMenu: (e: MouseEvent<HTMLElement>) => {
          if (notRows(e)) return
          if (pressOn) longPress.onContextMenu(e)
          // a finger's long press where the row's long press does something else (`longPress: false`): not the menu
          else if (Date.now() - touchedAt.current < 1500) return
          // a finger's long press opened it already (and kept the phone's own menu away), or something inside the row
          // took the right-click for its own menu
          if (e.defaultPrevented || ownsMenu(e.target)) return
          // the menu key opened it on its key press: the browser's contextmenu after it (no mouse button) is the same press
          if (e.button !== 2 && Date.now() - keyAt.current < 1000) return e.preventDefault()
          // Shift keeps the browser's own menu (open in a new tab, copy the address), and so does a right-click on text
          // the person selected (to copy it)
          if (e.shiftKey || selectedAt(e.target)) return
          e.preventDefault()
          remember(e.currentTarget, e.target)
          // from the keyboard (a screen reader, a key the page did not hear) the browser gives no pointer: by the "···"
          setAt(e.button === 2 || e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : null)
          setRequest((n) => n + 1)
        },
        onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
          // (not from inside the open menu, which sits in the row: its own keys)
          if (!isMenuKey(e) || ownsMenu(e.target) || notRows(e)) return
          e.preventDefault()
          keyAt.current = Date.now()
          remember(e.currentTarget, e.target)
          setAt(null)
          setRequest((n) => n + 1)
        },
        // the finger lifting after a long press that opened the menu is no click on the row (its link, a section's ▸);
        // a click in the menu itself is its own
        onClickCapture: (e: MouseEvent<HTMLElement>) => {
          if (Date.now() - pressedAt.current >= 800 || (e.target as Element | null)?.closest?.('[role="menu"], [data-menu-scrim]')) return
          e.preventDefault()
          e.stopPropagation()
        },
      }
  const open: RowMenuOpen = { openSignal, openRequest, at, rowBack }
  return {
    openSignal,
    openRequest,
    open,
    row,
    guard: (e: MouseEvent) => {
      if (Date.now() - pressedAt.current < 800) e.preventDefault()
    },
  }
}

/** A long press with a finger (not a mouse): `onLong` after `ms` without moving; scrolling or lifting cancels it. The
 * phone's own long-press menu (text selection, Android's context menu) stays away while it is used. */
export function useLongPress(onLong: () => void, ms = 500) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const touchedAt = useRef(0)
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    start.current = null
  }
  useEffect(() => cancel, [])
  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return
      touchedAt.current = Date.now()
      start.current = { x: e.clientX, y: e.clientY }
      timer.current = setTimeout(() => {
        timer.current = null
        onLong()
      }, ms)
    },
    onPointerMove: (e: PointerEvent) => {
      if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) cancel()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: MouseEvent) => {
      if (Date.now() - touchedAt.current < 1500) e.preventDefault()
    },
  }
}

/** a menu's items the keyboard can reach: those that are not off */
const usable = (menu: HTMLElement | null) => [...(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])].filter((el) => el.getAttribute('disabled') === null)

/** `muted`: the button in the colour of the icons beside it (a panel's header) rather than the quieter one a message's
 * "…" has */
export function MenuButton({ label, items, className, buttonClassName, compact, testId, openSignal = 0, openRequest = 0, muted, header, heading, icon, tip, sheetTitle, buttonRef, focusBack, footer, dot, describedBy, at = null, rowBack, startAligned = false, body, bare = false, closeOnScroll = false, inline = false }: { label: string; items: MenuItem[]; className?: string; buttonClassName?: string; compact?: boolean; testId?: string; openSignal?: number; openRequest?: number; muted?: boolean; header?: (close: () => void) => ReactNode; heading?: string; icon?: ReactNode; tip?: string; sheetTitle?: string; buttonRef?: RefObject<HTMLButtonElement | null>; focusBack?: () => void; footer?: ReactNode; dot?: boolean; describedBy?: string; at?: { x: number; y: number } | null; rowBack?: () => void; startAligned?: boolean; body?: (close: () => void) => ReactNode; bare?: boolean; closeOnScroll?: boolean; inline?: boolean }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement & HTMLSpanElement>(null)
  const Box = inline ? 'span' : 'div'
  const own = useRef<HTMLButtonElement>(null)
  const button = buttonRef ?? own
  const menu = useRef<HTMLDivElement>(null)
  // the keyboard was in the menu while it was open (Safari moves it to the page when an item is tapped, so the menu may
  // not hold it at the moment it closes)
  const hadFocus = useRef(false)
  /** when a long press opened it: the finger lifting right after is no choice of an item */
  const pressedAt = useRef(0)
  /** the point it opened at (`at`, from openRequest or openSignal); null: by its button */
  const openAt = useRef<{ x: number; y: number } | null>(null)
  /** a row opened it (a right-click, a long press, the menu key: openSignal or openRequest with `rowBack`), not its button */
  const byRow = useRef(false)
  // a phone's sheet: Back closes it, not the page under it (lib/backCloses.ts); an item that opens a page or a dialog
  // takes its history entry over
  useOverlayEntry(open, () => close())
  useEffect(() => {
    if (!open) return
    // a phone's sheet over the page: the on-screen keyboard goes down first (a long press while typing), so the sheet
    // is in sight; the draft stays and the keyboard comes back only when the person taps the box again
    if (!window.matchMedia?.('(min-width: 48rem)').matches) dismissKeyboard()
    // the keyboard goes into the menu; a finger that opened it does not need a focus ring on the first item
    // (the ticked one of its items, not a choice in its footer: the AI picker's depth row)
    if (Date.now() - pressedAt.current > 1000) ([...(menu.current?.querySelectorAll<HTMLElement>('[aria-checked="true"]') ?? [])].find((el) => el.parentNode === menu.current) ?? usable(menu.current)[0])?.focus({ preventScroll: true })
    // (the menu too: an `inline` one is drawn outside its box)
    const h = (e: Event) => !box.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('pointerdown', h)
    // a menu opened by a finger holds no focus, so its own Esc (onKey) never hears the key and what is under it (the
    // phone's drawer, Esc at the window) closed instead (QA TC-8343): the top menu takes that Esc first
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const at = document.activeElement
      if (menu.current?.contains(at) || box.current?.contains(at)) return
      if ([...document.querySelectorAll('[role="menu"]')].at(-1) !== menu.current) return
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      giveBack()
    }
    window.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('pointerdown', h)
      window.removeEventListener('keydown', esc, true)
    }
  }, [open])
  /** a computer's menu put in its place (menuSpot), measured as it is drawn: at the window's 0,0 first, which also
   * finds where a parent that holds fixed boxes (a transform) has its corner. Phones: the sheet, nothing to place. */
  const fit = () => {
    const m = menu.current, a = box.current
    if (!m || !a || !window.matchMedia?.('(min-width: 48rem)').matches) return
    m.style.setProperty('--menu-x', '0px')
    m.style.setProperty('--menu-y', '0px')
    // (its size and place without the opening scale, index.css animate-pop-in)
    const o = unscaledRect(m)
    // a right-click's point: the menu's top left there (its right edge lined up `width` past it)
    const p = openAt.current
    const r = a.getBoundingClientRect()
    // left edges in line: its right edge `width` past the button's left
    const spot = p ? { top: p.y, bottom: p.y, right: p.x + o.width } : startAligned ? { top: r.top, bottom: r.bottom, right: r.left + o.width } : r
    const { x, y } = menuSpot(spot, o, { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight })
    m.style.setProperty('--menu-x', `${x - o.left}px`)
    m.style.setProperty('--menu-y', `${y - o.top}px`)
  }
  // before it is first drawn, and again when its words change while it is open
  useLayoutEffect(() => {
    if (open) fit()
  })
  useEffect(() => {
    if (!open) return
    // the button moves under it (the list panel scrolled) or the window changes size: it follows; once the button
    // is scrolled out of its list's sight the menu goes (the list used to cut it off with the button)
    const scrolled = (e: Event) => {
      const list = e.target as Node & Partial<Pick<Element, 'getBoundingClientRect'>>
      if (menu.current?.contains(list)) return
      // a phone's sheet stands on its own, not by the button (hidden on a touch screen): the list moving under it (the
      // keyboard going down as the sheet opens) does not close it
      if (!window.matchMedia?.('(min-width: 48rem)').matches) return
      // at a right-click's point: what was under it moved away
      if (openAt.current || closeOnScroll) return setOpen(false)
      const a = box.current?.getBoundingClientRect(), s = list.getBoundingClientRect?.()
      // only a list the button is in can scroll it out of sight (a chat's messages scrolling under its box's menu do not
      // close it); a menu with no button on screen, opened from another menu's item, has none to scroll away
      const holds = typeof (list as Partial<Node>).contains === 'function' && !!box.current && list.contains(box.current)
      if (a && s && holds && !hiddenButton() && (a.bottom < s.top || a.top > s.bottom)) return setOpen(false)
      fit()
    }
    window.addEventListener('resize', fit)
    document.addEventListener('scroll', scrolled, { capture: true, passive: true })
    return () => {
      window.removeEventListener('resize', fit)
      document.removeEventListener('scroll', scrolled, { capture: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  // the finger lifting after a long press that opened it (a row whose "…" shows on a touch screen: the Trina list on
  // a phone) is no second click that closes it
  const toggle = () => {
    if (open && Date.now() - pressedAt.current < 800) return
    openAt.current = null
    byRow.current = false
    setOpen(!open)
  }
  useEffect(() => {
    if (!openSignal) return
    pressedAt.current = Date.now()
    openAt.current = at
    byRow.current = true
    setOpen(true)
    navigator.vibrate?.(10)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSignal])
  useEffect(() => {
    if (!openRequest) return
    pressedAt.current = 0
    openAt.current = at
    byRow.current = true
    setOpen(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest])
  /** the keyboard back to the button, or where the caller says when there is none on screen */
  const hiddenButton = () => button.current?.offsetParent === null
  // (a menu a row opened: back to that row, `rowBack`)
  const giveBack = () => (byRow.current && rowBack ? rowBack() : hiddenButton() && focusBack ? focusBack() : button.current?.focus())
  /** closes it; a keyboard or screen reader that was in the menu goes back to its button (or where `focusBack` says), so
   * a pick, Back or a tap outside never drops it on the page's top */
  const close = () => {
    const inside = hadFocus.current || !!menu.current?.contains(document.activeElement)
    hadFocus.current = false
    setOpen(false)
    if (inside) giveBack()
  }
  // a phone's sheet goes on a swipe down too (lib/sheetSwipe.ts)
  useSwipeDown(menu, open, close)
  const onKey = (e: KeyboardEvent) => {
    if (!open) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      giveBack()
      return
    }
    if (e.key === 'Tab') return setOpen(false)
    const list = usable(menu.current)
    const i = list.indexOf(document.activeElement as HTMLElement)
    const go = (n: number) => {
      e.preventDefault()
      list[(n + list.length) % list.length]?.focus()
    }
    if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(-1)
  }
  /** the scrim (a phone) and the menu */
  const panel = open && (
    <>
      {open && <div aria-hidden data-menu-scrim className="fixed inset-0 z-30 animate-scrim-in bg-scrim md:hidden" onPointerDown={(e) => e.stopPropagation()} onClick={() => Date.now() - pressedAt.current > 400 && close()} />}
      {open && (
        <div
          ref={menu}
          onFocus={() => { hadFocus.current = true }}
          role="menu"
          // a finger held on an item is no long press of the row or message under it (it would open the menu again and
          // swallow the item), nor a right-click of it
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.stopPropagation()}
          aria-label={heading ?? label}
          className={clsx(
            // above the list panel's resize edge (PanelDivider, z-30), which a menu wider than a narrow list crosses
            'fixed z-40',
            menuBoxCls,
            // where fit() puts it (menuSpot), at once: no transition (with reduced motion every property has a short
            // one, index.css), which would leave it at 0,0 for a frame and spoil fit()'s measure at 0,0
            'md:top-[var(--menu-y,0px)] md:left-[var(--menu-x,0px)] md:transition-none',
            // phones: on the keyboard while it is still up (iOS lets a sheet open under it; lib/viewport.ts
            // --kb-inset), never higher than what is in sight, its rows scrolling
            'max-md:inset-x-0 max-md:bottom-[var(--kb-inset,0px)] max-md:max-h-[calc(var(--app-h,100dvh)-var(--safe-top))] max-md:overflow-y-auto max-md:rounded-t-2xl max-md:px-2 max-md:pt-2 max-md:pb-[max(0.75rem,var(--safe-bottom))]',
            // its words start at the left wherever it sits (a table's right-aligned cell); an item that is off: greyed, no
            // hover, its hint (why it is off) kept readable
            'text-left [&_[role^=menuitem]:disabled]:cursor-not-allowed [&_[role^=menuitem]:disabled]:bg-transparent [&_[role^=menuitem]:disabled_svg]:opacity-40 [&_[role^=menuitem]:disabled_[data-menu-label]]:opacity-40',
          )}
        >
          {header && <div className="mb-1 border-b border-line pb-1 md:pointer-fine:hidden">{header(() => setOpen(false))}</div>}
          {body?.(close)}
          {/* the menu's name (aria-label above), shown: not one of its items */}
          {/* (a phone's long sheet, the time zones: it stays at the top while the rows scroll) */}
          {heading && <p aria-hidden className="px-2 pt-1 pb-1.5 text-xs text-muted max-md:sticky max-md:top-0 max-md:z-[1] max-md:bg-surface max-md:px-3 max-md:pt-2 max-md:pb-2">{heading}</p>}
          {sheetTitle && <p aria-hidden className="truncate px-3 pt-2 pb-2 text-sm text-muted md:hidden" data-testid="menu-sheet-title">{sheetTitle}</p>}
          {sheetOrder(items).map((it, i, all) => (
            <button
              key={it.label}
              role={it.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={it.checked === undefined ? undefined : it.checked}
              type="button"
              disabled={it.disabled}
              aria-describedby={it.describedBy}
              aria-keyshortcuts={it.keys}
              onClick={() => {
                if (Date.now() - pressedAt.current < 400) return
                // the item is gone with the menu: the keyboard goes back to the button (or where it came from) before the
                // item runs, so a dialog it opens gives it back there
                close()
                it.onSelect()
              }}
              className={clsx(menuRowCls, 'max-md:min-h-12 max-md:gap-3 max-md:rounded-lg max-md:px-3', it.danger ? 'text-danger hover:bg-danger-soft' : 'text-ink hover:bg-hover', it.danger && i > 0 && !all[i - 1]!.danger && [dangerLine, dangerLineComputer])}
              data-testid={it.testId}
            >
              {it.icon}
              <span className="min-w-0 flex-1">
                <span data-menu-label>{it.label}</span>
                {it.dot && <span className="ml-1.5 inline-block size-1.5 rounded-full bg-accent align-middle" data-testid={it.testId ? `${it.testId}-dot` : undefined}><span className="sr-only">{it.dot}</span></span>}
                {/* (an item that is off: why, on a line of its own) */}
                {it.hint && <span className={it.disabled ? 'block text-xs text-muted' : 'ml-1.5 text-muted'}>{it.hint}</span>}
              </span>
              {it.checked !== undefined && <Check size={16} aria-hidden className={clsx('shrink-0 text-accent-text', !it.checked && 'invisible')} />}
            </button>
          ))}
          {footer}
        </div>
      )}
    </>
  )
  return (
    <Box ref={box} className={clsx(className?.includes('absolute') || className?.includes('static') ? null : 'relative', className)} onKeyDown={onKey}>
      {/* its name as a tooltip (components/Tooltip.tsx), not while its menu is open */}
      <Tooltip label={tip ?? label}>
        <button
          ref={button}
          type="button"
          aria-label={label}
          aria-describedby={describedBy}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={toggle}
          className={bare ? buttonClassName : clsx('inline-flex items-center justify-center rounded-md p-1.5 transition hover:bg-hover hover:text-ink max-sm:p-2', compact ? 'touch-hit' : 'max-md:min-h-11 max-md:min-w-11', muted ? 'text-muted' : 'text-faint', buttonClassName)}
          data-testid={testId}
        >
          {icon ?? <MoreHorizontal size={16} aria-hidden />}
        </button>
      </Tooltip>
      {dot && <span aria-hidden className="pointer-events-none absolute top-2 right-2 size-1.5 rounded-full bg-accent" data-testid={testId ? `${testId}-dot` : undefined} />}
      {/* phones: a sheet from the bottom with 48px rows over a scrim (a tap on it closes), not a small menu by the finger */}
      {/* (a finger held on it must not reach the message's own long press, which would open the sheet again) */}
      {/* `inline`: drawn outside the line of text it was opened from (a <div> may not stand in a <p>): in the dialog the
          button is in (that dialog keeps the keyboard, and the menu stays over it), else in <body> */}
      {inline && panel ? createPortal(panel, box.current?.closest<HTMLElement>('[role="dialog"]') ?? document.body) : panel}
    </Box>
  )
}
