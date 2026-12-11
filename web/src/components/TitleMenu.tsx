// A page's name in its top line, opening the few things you rarely do with it (rename, edit, share, delete): a menu,
// like the name at the top of a Claude chat or project. Used by the project page and the chat screen. A phone (below
// 768px): the same items as a bottom sheet with the name on top (rooms/MenuButton.tsx, the one sheet of the app), and
// the name is a 44px button.
import clsx from 'clsx'
import { ChevronDown } from 'lucide-react'
import { MenuButton, menuBoxCls, menuRowCls } from './rooms/MenuButton'
import { useMediaQuery } from './ui'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useOverlayEntry } from '../lib/backCloses'

export interface TitleMenuItem {
  label: string
  icon?: ReactNode
  onSelect: () => void
  danger?: boolean
  testId: string
  /** shown but off, `hint` beside it saying why (rooms/MenuButton.tsx MenuItem) */
  disabled?: boolean
  hint?: string
}

/** heading: the name is the page's heading (the chat screen), with this test id; the menu itself stays outside it.
 * compact: the button only as tall as its text, its 44px tap box from touch-hit. `more`: a phone whose header has a ⋯
 * of its own (a group chat's: pages/Chat.tsx): the name is plain words, and the ⋯ opens this sheet (`more.request`
 * counts up; the keyboard goes back to `more.back` when it closes). */
export function TitleMenu({ name, items, testId, heading, compact = false, more }: { name: string; items: TitleMenuItem[]; testId: string; heading?: string; compact?: boolean; more?: { request: number; back: () => void } }) {
  const phone = useMediaQuery('(max-width: 767.98px)')
  // a phone's sheet: opened as a click would, the keyboard back on the name when it closes
  const [sheet, setSheet] = useState(0)
  const nameButton = useRef<HTMLButtonElement>(null)
  const plain = phone && !!more
  useEffect(() => { if (plain && more.request) setSheet((n) => n + 1) }, [plain, more?.request]) // eslint-disable-line react-hooks/exhaustive-deps
  const box = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  // phones: Back closes the menu, not the page (lib/backCloses.ts)
  useOverlayEntry(open, () => setOpen(false))
  const menuItems = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])]
  useEffect(() => {
    if (!open) return
    menuItems()[0]?.focus()
    // not on losing focus: Safari moves focus off a button when it is pressed, and the click would find the menu gone
    const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])
  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.stopPropagation() // only the menu: not an open file or browser panel too (Layout)
      setOpen(false)
      box.current?.querySelector('button')?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const all = menuItems()
      const at = all.indexOf(document.activeElement as HTMLElement)
      all[(at + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus()
    }
  }
  const button = (
    <button
      ref={nameButton}
      type="button"
      aria-haspopup="menu"
      aria-expanded={phone ? undefined : open}
      aria-current="page"
      onClick={() => (phone ? setSheet((n) => n + 1) : setOpen((v) => !v))}
      className={clsx('flex max-w-full min-w-0 items-center gap-1 rounded-md px-1.5 hover:bg-hover', compact ? 'touch-hit' : 'py-1 max-md:min-h-11')}
      data-testid={testId}
    >
      <span className="truncate" title={name}>{name}</span>
      <ChevronDown size={14} className="shrink-0 text-faint" aria-hidden />
    </button>
  )
  if (plain)
    return (
      <div className="min-w-0">
        <h1 className="min-w-0 px-1.5 font-medium text-ink" data-testid={heading}><span className="block truncate" title={name}>{name}</span></h1>
        <MenuButton label={name} sheetTitle={name} className="contents" buttonClassName="hidden!" openRequest={sheet} focusBack={more.back}
          items={items.map((it) => ({ label: it.label, icon: it.icon, onSelect: it.onSelect, danger: it.danger, testId: it.testId, disabled: it.disabled, hint: it.hint }))} />
      </div>
    )
  return (
    <div ref={box} className="relative min-w-0" onKeyDown={onKeyDown}>
      {heading ? (
        <h1 className="min-w-0" data-testid={heading}>
          {button}
        </h1>
      ) : (
        button
      )}
      {phone && (
        <MenuButton
          label={name}
          sheetTitle={name}
          className="contents"
          buttonClassName="hidden!"
          openRequest={sheet}
          focusBack={() => nameButton.current?.focus()}
          items={items.map((it) => ({ label: it.label, icon: it.icon, onSelect: it.onSelect, danger: it.danger, testId: it.testId, disabled: it.disabled, hint: it.hint }))}
        />
      )}
      {open && !phone && (
        // the app's menu box and row (rooms/MenuButton.tsx): as wide as its longest item, so "Share with project
        // members" stays on one line (QA TC-1083)
        <div role="menu" aria-label={name} className={clsx('absolute top-full left-0 z-30 mt-1', menuBoxCls)}>
          {items.map((it) => (
            <button
              key={it.testId}
              role="menuitem"
              type="button"
              disabled={it.disabled}
              className={clsx(menuRowCls, '-outline-offset-2 hover:bg-hover focus:bg-hover disabled:cursor-not-allowed disabled:bg-transparent', it.danger && 'text-danger')}
              onClick={() => {
                setOpen(false)
                it.onSelect()
              }}
              data-testid={it.testId}
            >
              {/* off: greyed, the hint (why) kept readable, as rooms/MenuButton.tsx */}
              <span className={clsx('contents', it.disabled && '[&>svg]:opacity-40')}>{it.icon}</span>
              <span className="min-w-0 flex-1">
                <span className={clsx(it.disabled && 'opacity-40')}>{it.label}</span>
                {it.hint && <span className={it.disabled ? 'block text-xs text-muted' : 'ml-1.5 text-muted'}>{it.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
