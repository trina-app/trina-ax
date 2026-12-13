// A small (?) beside a control, for an explanation that would clutter the screen as a paragraph under it (owner,
// 2026-12-13: "도움말 아이콘이 있고 hover하면 보이게"):
//
//   <HelpTip label="About API keys" text="Get a key at …" testId="welcome-ai-keys-help" />
//
// - A mouse resting on it or keyboard focus shows `text` in the shared Tooltip (components/Tooltip.tsx).
// - A press (a tap on a phone, where the Tooltip never shows, a click, Enter or Space) opens the same words in a bubble
//   under it (above only when there is no room below), so it never covers the heading; a press anywhere else, Esc, a scroll or leaving it closes it again.
// - Screen readers: `label` is its name and `text` its description (aria-describedby on words kept in the page, hidden),
//   so the words are read without opening anything, and only once (the Tooltip does not describe it again).
// - 44 px to tap on a phone; on a computer it is a 28 px circle.
import clsx from 'clsx'
import { CircleHelp } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Tooltip } from './Tooltip'

const GAP = 6
const EDGE = 4

export function HelpTip({ label, text, className, testId }: { label: string; text: string; className?: string; testId?: string }) {
  const id = useId()
  const button = useRef<HTMLButtonElement | null>(null)
  const bubble = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const close = useCallback(() => {
    setOpen(false)
    setPos(null)
  }, [])

  useLayoutEffect(() => {
    if (!open || !button.current || !bubble.current) return
    // under the (?), so it never covers the heading above it (a phone's tap); above only when there is no room below
    const a = button.current.getBoundingClientRect()
    const b = bubble.current.getBoundingClientRect()
    const room = window.innerHeight - a.bottom - GAP - EDGE >= b.height
    const top = room ? a.bottom + GAP : Math.max(EDGE, a.top - GAP - b.height)
    const left = Math.max(EDGE, Math.min(a.left + a.width / 2 - b.width / 2, window.innerWidth - b.width - EDGE))
    setPos({ top, left })
  }, [open])

  // while open: a press elsewhere, Esc and any scroll close it (Esc still goes on to the page, e.g. a dialog)
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (!button.current?.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('keydown', key, true)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('keydown', key, true)
      window.removeEventListener('scroll', close, true)
    }
  }, [open, close])

  return (
    <>
      <Tooltip label={text} description describes={false} disabled={open}>
        <button
          ref={button}
          type="button"
          aria-label={label}
          aria-describedby={`${id}-text`}
          aria-expanded={open}
          onClick={() => (open ? close() : setOpen(true))}
          onBlur={close}
          className={clsx('inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-hover hover:text-ink max-md:size-11', className)}
          data-testid={testId}
        >
          <CircleHelp size={16} aria-hidden />
        </button>
      </Tooltip>
      <span id={`${id}-text`} hidden>{text}</span>
      {open && typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={bubble}
            className={clsx(
              'pointer-events-none fixed z-[200] max-w-64 rounded-md border border-line-soft bg-surface px-2 py-1 text-nano leading-snug font-medium break-words break-keep text-ink shadow-pop transition-opacity duration-100 motion-reduce:transition-none',
              pos ? 'opacity-100' : 'opacity-0',
            )}
            style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0 }}
            aria-hidden
            data-testid={testId ? `${testId}-text` : undefined}
          >
            {text}
          </div>,
          document.body,
        )}
    </>
  )
}
