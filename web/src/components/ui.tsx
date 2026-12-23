// Shared building blocks. Every icon-only button takes an aria-label (translated); modals trap focus and give it
// back to where it was (tab 5 "접근성").
import clsx from 'clsx'
import { Check, ChevronDown, CircleAlert, Copy, ExternalLink, Loader2, X } from 'lucide-react'
import { cloneElement, createContext, isValidElement, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type Ref, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { useT } from '../i18n'
import { useUi, type Toast } from '../store/ui'
import { writeRich } from '../lib/clipboard'
import { edgeFade } from '../lib/edgeFade'
import { confirmThenRetry, isStepUpRefusal } from '../lib/stepUpRefusal'
import { useOverlayEntry } from '../lib/backCloses'
import { useSwipeDown } from '../lib/sheetSwipe'
import { Tooltip } from './Tooltip'
import { MenuButton } from './rooms/MenuButton'

/** A dialog goes into <body> through a portal; rendered to a string (no document, as in a unit test), it stays in place. */
const inBody = (node: ReactNode, body: Element | null) => (body ? createPortal(node, body) : node)

/** Phones (below 768 px, the width the phone layout starts at): every Button, IconButton, tab and text field is at least
 * 44 px (Apple's minimum touch target; Material's is 48 dp) and a Switch takes taps from a 44 px box around it; fields
 * show 16 px text (index.css), so iOS Safari does not zoom in on them. Computers and tablets keep the sizes below. */
const PHONE_TARGET = 'max-md:min-h-11'

/** primary: the one main action; secondary (default): a bordered button; ghost: no border (also a plain "no": Deny on a
 * permission card, Skip, Reject of a suggestion, like Claude Code's "No"); danger: a destructive action with a border;
 * ghost-danger: a quiet destructive action beside others that removes or discards something (Delete a project, turn off
 * a grant), never a plain "no". Don't recolour a variant with className: the classes are not merged, and the variant's
 * own colour can win. */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'ghost-danger'
/** The look of a Button, also for a link that must look like one (LinkButton) */
export function buttonClass({ variant = 'secondary', size = 'md', busy, className }: { variant?: Variant; size?: 'sm' | 'md'; busy?: boolean; className?: string } = {}) {
  return clsx(
    // a busy button is working, not off: it keeps its full colour (at half opacity a busy main button turned a muddy
    // brown in dark mode, which read as broken: the owner's step-up screenshot, 2026-12-15) and shows the wait cursor
    'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition',
    busy ? 'disabled:cursor-wait' : 'disabled:cursor-not-allowed disabled:opacity-50',
    size === 'sm' ? 'h-8 px-2.5 text-label' : 'h-9 px-3.5 text-sm',
    PHONE_TARGET,
    'max-md:min-w-11',
    // a busy main button keeps its colour under the pointer too (it is working, nothing to press)
    variant === 'primary' && (busy ? 'bg-accent text-accent-ink' : 'bg-accent text-accent-ink hover:bg-accent-hover'),
    // dark mode: the half-transparent accent turned a muddy brown with dim text; a disabled main button is neutral
    // (a busy one, with its spinner, keeps the accent: it is working, not off)
    // with a quiet edge, so it still reads as a button that is off (and not as one to press) (QA: "Create link" vanished on a dialog)
    variant === 'primary' && !busy && 'dark:disabled:bg-hover dark:disabled:text-faint dark:disabled:opacity-100 dark:disabled:ring-1 dark:disabled:ring-line-strong dark:disabled:ring-inset dark:disabled:hover:bg-hover',
    // the edge of a bordered button is what marks it as one on a card: --c-field-border (>= 3:1), not the hairline
    variant === 'secondary' && 'border border-field-border bg-surface text-ink hover:bg-hover',
    variant === 'ghost' && 'text-muted hover:bg-hover hover:text-ink',
    variant === 'danger' && 'border border-danger/70 bg-surface text-danger hover:bg-danger-soft',
    variant === 'ghost-danger' && 'text-danger hover:bg-danger-soft',
    className,
  )
}

export function Button({ variant = 'secondary', size = 'md', busy, className, children, disabled, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; busy?: boolean; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || busy}
      // busy disables; a caller that must keep the focus (an action that asks the server first) says busy itself
      aria-busy={busy || props['aria-busy'] || undefined}
      className={buttonClass({ variant, size, busy, className })}
    >
      {busy && <Loader2 size={14} className="animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

/** A link to another site (a sign-in or approval page) that looks like a Button: it opens in a new tab and carries the
 * external-link mark. Not for links inside text. */
export function LinkButton({ variant = 'secondary', size = 'md', className, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: Variant; size?: 'sm' | 'md' }) {
  return (
    <a target="_blank" rel="noopener noreferrer" {...props} className={buttonClass({ variant, size, className })}>
      {children}
      <ExternalLink size={size === 'sm' ? 13 : 14} aria-hidden />
    </a>
  )
}

/** A text-only action in a line or a row ("How to connect", "Show the step", "Regenerate", "Remove app"): it looks like
 * a link but is a button, and its own box is a real tap target, at least 44 px tall on a phone and 24 px on a computer
 * (WCAG 2.5.8), not a small box with a bigger invisible one. `tone`: accent (default) or danger (a destructive one). In a
 * line of text it sits in the line's middle (items-center on the line), so the line grows to its height on a phone. */
export function TextAction({ tone = 'accent', className, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'accent' | 'danger' }) {
  return (
    <button
      type="button"
      {...props}
      className={clsx(
        'inline-flex min-h-6 shrink-0 items-center rounded-md text-left font-medium hover:underline disabled:cursor-not-allowed disabled:opacity-40 max-md:min-h-11',
        tone === 'danger' ? 'text-danger' : 'text-accent-text',
        className,
      )}
    >
      {children}
    </button>
  )
}

/** The first step of a sign-in in another tab: Open (a LinkButton) and Copy link beside it, for the browser or device
 * that is signed in to the service. `primary`: Open is the dialog's main action; the caller passes false once it was
 * used, so the next step's button (Connect) is the only primary one. */
export function SignInLinks({ url, label, copyLabel, primary = true, size = 'md', onOpen, testId }: { url: string; label: string; copyLabel: string; primary?: boolean; size?: 'sm' | 'md'; onOpen?: () => void; testId?: string }) {
  const t = useT()
  const { copied, copy } = useCopy()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <LinkButton href={url} variant={primary ? 'primary' : 'secondary'} size={size} onClick={onOpen} data-testid={testId}>{label}</LinkButton>
      <Button size={size} variant="secondary" onClick={() => void copy(url)}>
        {copied ? <Check size={14} className="text-ok" aria-hidden /> : <Copy size={14} aria-hidden />}
        <span>{copied ? t('common.copied') : copyLabel}</span>
      </Button>
    </div>
  )
}

/** onKeyDown of a button that acts at once (a delete with no confirm dialog): a held Enter repeats keydown, and each
 * repeat would press the button again, or the next one the focus lands on. */
export const noKeyRepeat = (e: React.KeyboardEvent) => {
  if (e.repeat) e.preventDefault()
}

/** An icon-only button: `label` is its name (aria-label) and its tooltip (components/Tooltip.tsx), shown on hover and
 * keyboard focus. `tip`: other words for the tooltip, when the icon needs more than its name (they describe the button);
 * `tip={false}` only inside a <Tooltip> of its own. `danger`: a destructive icon action (Delete) that turns red on hover.
 * `compact`: inside a chip or a line whose height it must not change, it keeps its size on a phone and takes taps from a
 * 44 px box around it instead (touch-hit; not for a button placed with absolute/fixed). */
export function IconButton({ label, danger, compact, className, children, tip = true, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; danger?: boolean; compact?: boolean; tip?: boolean | string }) {
  const button = (
    <button type="button" aria-label={label} {...props} className={clsx('inline-flex items-center justify-center rounded-md p-1.5 text-muted transition disabled:opacity-40 max-sm:p-2', compact ? 'touch-hit' : [PHONE_TARGET, 'max-md:min-w-11'], danger ? 'hover:bg-danger-soft hover:text-danger' : 'hover:bg-hover hover:text-ink', className)}>
      {children}
    </button>
  )
  if (tip === false) return button
  return typeof tip === 'string' ? <Tooltip label={tip} description>{button}</Tooltip> : <Tooltip label={label}>{button}</Tooltip>
}

export const inputCls =
  'h-9 w-full rounded-lg border border-field-border bg-surface px-3 text-sm text-ink outline-none transition placeholder:text-faint focus:border-accent focus:ring-1 focus:ring-accent disabled:opacity-60 max-md:min-h-11'

/** A labelled field. The hint / error sit outside the <label> (so they are not part of the field's name) and are
 * tied to the control with aria-describedby. `aside` (a password field's eye button) sits over the control's right edge, outside the label, so
 * the control's name stays the label's words; the control then keeps room for it (pr-11). The box is the field's
 * height (44 px on a phone), so a 44 px button sits in its middle. */
export function Field({ label, children, hint, error, aside }: { label: string; children: ReactNode; hint?: string; error?: ReactNode; aside?: ReactNode }) {
  const id = useId()
  const note = error || hint
  const control = note && isValidElement(children) ? cloneElement(children as React.ReactElement<{ 'aria-describedby'?: string; 'aria-invalid'?: boolean }>, { 'aria-describedby': id, 'aria-invalid': error ? true : undefined }) : children
  const labelled = (
    <label className="block">
      <span className="mb-1.5 block text-label font-medium text-ink">{label}</span>
      {control}
    </label>
  )
  return (
    <div className="block" data-field>
      {aside ? <div className="relative">{labelled}<div className="absolute right-0 bottom-0 flex h-9 items-center max-md:h-11" data-testid="field-aside">{aside}</div></div> : labelled}
      {hint && !error && (
        <span id={id} className="mt-1 block text-xs text-faint">
          {hint}
        </span>
      )}
      {error && (
        <span id={id} role="alert" className="mt-1 block text-xs text-danger">
          {error}
        </span>
      )}
    </div>
  )
}

export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <span role="status" className={clsx('inline-flex items-center gap-2 text-sm text-faint', className)}>
      <Loader2 size={16} className="animate-spin" aria-hidden />
      {label && <span>{label}</span>}
    </span>
  )
}

/** The wait inside a file preview (the side panel, the Files screen, a chat's file, the full-page viewer, a shared
 * link): the spinner and its words in the middle of the preview area, whatever the viewer behind it is. It fills the
 * scroll box it sits in (`h-full`, at least 10rem when that box has no height of its own), so the paper page around it
 * keeps its size when the file appears. `overlay`: for a viewer that draws into a host beside it (a Word file, slides, a
 * PDF's pages): it takes no space, it lies over the `relative` box around that host (which is as tall as the scroll
 * box, `min-h-full`), so content already drawn never moves when the wait ends. */
export function PreviewLoading({ label, overlay, testId = 'preview-loading' }: { label: string; overlay?: boolean; testId?: string }) {
  return (
    <div role="status" className={clsx('flex items-center justify-center gap-2 p-6 text-sm text-faint', overlay ? 'pointer-events-none absolute inset-0' : 'h-full min-h-40 w-full')} data-testid={testId}>
      <Loader2 size={14} className="animate-spin" aria-hidden />
      <span>{label}</span>
    </div>
  )
}

/** A wait people can see (QA TC-2132): the spinner, what it waits for, and under it how long it can take (`hint`: a
 * truthful limit, from the constant that ends the wait). One `status` region for both lines. */
export function WaitLine({ text, hint, className, testId }: { text: ReactNode; hint?: ReactNode; className?: string; testId?: string }) {
  return (
    <span role="status" className={clsx('flex min-w-0 items-start gap-2', className)} data-testid={testId}>
      <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-faint" aria-hidden />
      <span className="min-w-0">
        <span className="block break-words">{text}</span>
        {hint && <span className="block text-xs break-words text-faint" data-testid={testId ? `${testId}-hint` : undefined}>{hint}</span>}
      </span>
    </span>
  )
}

/** A progress bar: `value` from 0 to 1 (rounded for screen readers); the accent fill on the subtle track. One look for
 * every bar that says how far something is (a folder upload, Find work files' look). */
export function ProgressBar({ value, label, className, testId }: { value: number; label: string; className?: string; testId?: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100)
  return (
    <div className={clsx('h-1.5 overflow-hidden rounded-full bg-subtle', className)} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label} data-testid={testId}>
      <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
    </div>
  )
}

export function Skeleton({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={clsx('space-y-2', className)} aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="h-4 animate-pulse rounded bg-subtle" style={{ width: `${90 - ((i * 17) % 40)}%` }} />
      ))}
    </div>
  )
}

/** `screen`: the page's whole content is this empty state (an empty folder, no projects yet, not found): its line is a
 * display heading (24px, 22px on phones). Without it (a search with no match, an empty list inside a card, a pane or a
 * dialog) the line is a section title (17px). */
export function EmptyState({ icon, title, children, screen }: { icon?: ReactNode; title: ReactNode; children?: ReactNode; screen?: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {icon && <div className="text-faint">{icon}</div>}
      <p className={clsx('max-w-md font-semibold text-balance break-words text-ink', screen ? 'text-display' : 'text-title-sm')}>{title}</p>
      {children && <div className="max-w-md text-sm text-balance text-muted">{children}</div>}
    </div>
  )
}

/** An error with an icon, the message in the body colour and an optional small detail (such as "HTTP 503") under it.
 * `onRetry`: its one button, "다시 시도" unless `retryLabel` names another way out (LoadError's "본인 확인하기"). */
/** A red line with what went wrong and, with `onRetry`, "다시 시도". `error`: the error it says; a refusal for the admin
 * step-up outside Admin (lib/stepUpRefusal.ts) gets "본인 확인하기" in place of "다시 시도", which would only be refused
 * again: it opens "Confirm it's you", then `onRetry` once confirmed (without `onRetry` the button is there all the same). */
export function ErrorNote({ children, onRetry, detail, retryLabel, retryTestId, error }: { children: ReactNode; onRetry?: () => void; detail?: ReactNode; retryLabel?: string; retryTestId?: string; error?: unknown }) {
  const t = useT()
  if (error !== undefined && isStepUpRefusal(error)) {
    retryLabel = t('stepUp.confirm')
    retryTestId = retryTestId ?? 'error-step-up'
    const retry = onRetry
    onRetry = () => confirmThenRetry(retry)
  }
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-danger-soft px-3 py-2.5 text-sm text-ink">
      {/* at least ~12rem for the text: on a phone the button wraps below instead of squeezing it to a column */}
      <span className="flex min-w-0 flex-[1_1_12rem] items-start gap-2">
        <CircleAlert size={16} className="mt-0.5 shrink-0 text-danger" aria-hidden />
        <span className="min-w-0">
          {children}
          {detail && <span className="mt-0.5 block text-xs text-muted">{detail}</span>}
        </span>
      </span>
      {onRetry && (
        <Button size="sm" variant="secondary" className="ml-auto" onClick={onRetry} data-testid={retryTestId}>
          {retryLabel ?? t('common.retry')}
        </Button>
      )}
    </div>
  )
}

export function Badge({ tone = 'neutral', children, className }: { tone?: 'neutral' | 'accent' | 'warn' | 'danger' | 'ok'; children: ReactNode; className?: string }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-micro font-medium whitespace-nowrap',
        tone === 'neutral' && 'bg-subtle text-muted',
        tone === 'accent' && 'bg-accent-soft text-accent-text',
        tone === 'warn' && 'bg-warn-soft text-warn',
        tone === 'danger' && 'bg-danger-soft text-danger',
        tone === 'ok' && 'bg-ok-soft text-ok',
        className,
      )}
    >
      {children}
    </span>
  )
}

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])'

/** Keep Tab inside `ref` while open; Esc calls onClose; focus returns to `returnTo` (when still in the page) or else
 *  to the opener on close. */
/** Open dialogs, innermost last: only the top one handles Esc / Tab / focus (a prompt over a picker, …). */
const trapStack: HTMLElement[] = []

export function useFocusTrap(ref: React.RefObject<HTMLElement | null>, open: boolean, onClose: () => void, returnTo?: HTMLElement | null) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const returnRef = useRef(returnTo)
  returnRef.current = returnTo
  useLayoutEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    const el = ref.current
    const first = el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>(FOCUSABLE)
    // the dialog below (Settings under a confirm) is out of reach while this one is open: inert, and hidden from
    // assistive technology, like the page behind a modal
    const below = trapStack[trapStack.length - 1]
    below?.setAttribute('inert', '')
    below?.setAttribute('aria-hidden', 'true')
    if (el) trapStack.push(el) // before focusing, so the dialog below doesn't pull focus back
    ;(first ?? el)?.focus()
    const onTop = () => !!el && trapStack[trapStack.length - 1] === el
    // Esc after the dialog's own controls had their say: one that closes or cancels something of its own (an edit
    // field, a menu) stops it, and the dialog stays open
    const onEscape = (e: KeyboardEvent) => {
      if (!onTop() || e.key !== 'Escape' || e.defaultPrevented) return
      e.stopPropagation()
      closeRef.current()
    }
    const onKey = (e: KeyboardEvent) => {
      if (!onTop()) return
      if (e.key !== 'Tab' || !el) return
      // not a part the dialog made inert meanwhile (the image viewer's file under a phone's sheet): focus cannot go there
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => (x.offsetParent !== null || x === document.activeElement) && !x.closest('[inert]'))
      if (!items.length) return
      const a = items[0]!
      const z = items[items.length - 1]!
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault()
        z.focus()
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault()
        a.focus()
      }
    }
    // something behind the dialog grabbing focus (an autofocus effect) gets it sent back (to its first control still in
    // reach when the first one went inert)
    const onFocusIn = (e: FocusEvent) => {
      if (!onTop() || !el || !(e.target instanceof Node) || el.contains(e.target)) return
      // the first control may be gone (a dialog that swapped its content): then the first one there now
      const to = first?.isConnected && !first.closest('[inert]') ? first : [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].find((x) => x.offsetParent !== null && !x.closest('[inert]'))
      ;(to ?? el).focus()
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('keydown', onEscape)
    document.addEventListener('focusin', onFocusIn)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('keydown', onEscape)
      document.removeEventListener('focusin', onFocusIn)
      const i = el ? trapStack.lastIndexOf(el) : -1
      if (i >= 0) trapStack.splice(i, 1)
      if (below && !trapStack.slice(trapStack.indexOf(below) + 1).length) {
        below.removeAttribute('inert')
        below.removeAttribute('aria-hidden')
      }
      const back = returnRef.current
      ;(back?.isConnected ? back : prev)?.focus?.()
    }
  }, [open, ref])
}

/** The footer of the Modal around it, set by what is inside (a step of a dialog whose buttons change with it): its
 * buttons go to the Modal's footer row, which stays in sight under the scrolling body (the sheet's bottom padding and
 * the phone's safe area kept), the same row as Modal's `footer`. Outside a Modal: drawn where it is. */
const ModalFooterSlot = createContext<{ slot: HTMLElement | null; use: (on: boolean) => void; close: () => void } | null>(null)
/** Closes the Modal around it; null outside one. */
export const useModalClose = (): (() => void) | null => useContext(ModalFooterSlot)?.close ?? null
export function ModalFooter({ children }: { children: ReactNode }) {
  const ctx = useContext(ModalFooterSlot)
  const use = ctx?.use
  useLayoutEffect(() => {
    if (!use) return
    use(true)
    return () => use(false)
  }, [use])
  if (!ctx) return <>{children}</>
  return ctx.slot ? createPortal(children, ctx.slot) : null
}

/** A dialog's size on a computer (a phone: always the bottom sheet). Owner 12-12: "여전히 세로로 엄청 길고 폭이 좁네" —
 * a dialog whose body is a long list or a catalog is never a tall narrow column (docs/decisions/20261212-wide-dialogs-1212.md):
 *   - `list`: a long list of one-line rows (files, people, versions): wide, and no taller than MODAL_LIST_MAX_H, so it is
 *     never taller than it is wide; its height follows its content up to that
 *   - `catalog`: a CatalogPicker grid, wide enough for its four columns (its container query), as short
 *   - none: a form or a notice, `width` (default 480)
 * A list or a catalog dialog passes its size (guard: web/test/unit/wide-dialogs.test.tsx, LIST_DIALOGS). */
export type ModalSize = 'list' | 'catalog'
export const MODAL_SIZES: Record<ModalSize, number> = { list: 760, catalog: 880 }
/** the most a list or catalog dialog is high on a computer (40rem at 16 px: under MODAL_SIZES.list) */
export const MODAL_LIST_MAX_H = 'sm:max-h-[min(calc(var(--app-h,100dvh)-4rem),40rem)]'

/** `headerEnd`: an action in the title row before the close button (a list's "폴더에서 보기 ›"), in reach without scrolling */
export function Modal({ open, onClose, title, children, width: widthIn = 480, size, footer, headerEnd, returnTo }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; width?: number; size?: ModalSize; footer?: ReactNode; headerEnd?: ReactNode; returnTo?: HTMLElement | null }) {
  const width = size ? MODAL_SIZES[size] : widthIn
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useFocusTrap(ref, open, onClose, returnTo)
  // phones: Back closes the dialog (the one on top first), not the page under it (lib/backCloses.ts)
  useOverlayEntry(open, onClose)
  // phones: the sheet goes on a swipe down too, as the menus' sheets (lib/sheetSwipe.ts; below 640 px, where it is one)
  useSwipeDown(ref, open, onClose, '(max-width: 639.98px)')
  // a footer set from inside (ModalFooter): its row, and how many ask for it
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [inner, setInner] = useState(0)
  const use = useCallback((on: boolean) => setInner((n) => n + (on ? 1 : -1)), [])
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const slotCtx = useMemo(() => ({ slot, use, close: () => closeRef.current() }), [slot, use])
  const hasFooter = !!footer || inner > 0
  if (!open) return null
  return (
    // in <body>, so a dialog opened from inside another dialog (Settings) is not inside it: the one below goes inert
    inBody(
    // phones: a bottom sheet; tall content scrolls inside so the header and close button stay reachable. With the
    // keyboard up it ends on the keyboard and is at most as high as what is left (lib/viewport.ts --kb-inset, --app-h:
    // iOS Safari keeps the fixed layer's bottom under the keyboard), its footer's buttons in sight. The image
    // viewer's level (ImageViewer.tsx): of the two, the one opened last is on top (each goes to the end of <body>), so a
    // confirm or Share to room from the viewer's column is over the viewer, and a picture opened from a dialog over it
    <div className="fixed inset-0 z-[55] flex animate-scrim-in items-end justify-center bg-scrim max-sm:bottom-[var(--kb-inset,0px)] sm:items-center sm:p-4" onMouseDown={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        // phones: below the status bar; without a footer the body keeps clear of the home indicator itself
        className={clsx('flex max-h-[min(calc(var(--app-h,100dvh)*0.92),calc(var(--app-h,100dvh)-var(--safe-top)-0.5rem))] w-full flex-col rounded-t-2xl bg-surface text-ink shadow-pop outline-none [--sticky-bg:var(--c-surface)] sm:animate-pop-in sm:rounded-2xl sm:border sm:border-line-soft', size ? MODAL_LIST_MAX_H : 'sm:max-h-[calc(100dvh-2rem)]', !hasFooter && 'max-sm:pb-[var(--safe-bottom)]')}
        style={{ maxWidth: width }}
        data-size={size}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* the title 20px in from the top and side, no rule under it: the body's own 20px sets it apart
            (docs/decisions/20261211-ui-polish-composer.md) */}
        <div className="flex shrink-0 items-center justify-between gap-2 pt-4 pr-3 pl-5 max-sm:pr-2.5 max-sm:pl-4" data-testid="modal-header">
          <h2 id={titleId} className="min-w-0 text-title-sm font-semibold">
            {title}
          </h2>
          {headerEnd && <span className="ml-auto flex shrink-0 items-center">{headerEnd}</span>}
          <IconButton label={t('common.close')} onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>
        <div className="scroll-thin min-h-0 overflow-y-auto overscroll-contain p-5 max-sm:px-4"><ModalFooterSlot.Provider value={slotCtx}>{children}</ModalFooterSlot.Provider></div>
        {/* the footer row: a leading part that is not a button and not a row of its own (`mr-auto`, not `w-full`: Copy
            link and its line, a status) takes the room the buttons leave and wraps inside it, so Cancel and Save stay
            on one row on a phone (QA 0.50.0 walk: "저장" alone on a second row) unless they cannot fit */}
        <div ref={setSlot} className={clsx('shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3 pb-[max(0.75rem,var(--safe-bottom))] max-sm:px-4 [&>.mr-auto:not(.w-full):not(button)]:flex-[1_1_0%]', hasFooter ? 'flex' : 'hidden')} data-testid="modal-footer">{footer}</div>
      </div>
    </div>,
    typeof document === 'undefined' ? null : document.body,
    )
  )
}

// ---------------- confirm / prompt dialogs (promise based) ----------------
type DialogReq = { returnTo: HTMLElement | null } & (
  | { kind: 'confirm'; title: string; body?: ReactNode; confirm: string; cancel?: string; danger?: boolean; resolve: (ok: boolean) => void }
  | { kind: 'prompt'; title: string; body?: ReactNode; label: string; initial: string; select?: number; confirm: string; validate?: (v: string) => string | null; placeholder?: string; allowEmpty?: boolean; maxLength?: number; quiet?: boolean; resolve: (v: string | null) => void }
  | { kind: 'choice'; title: string; body?: ReactNode; choices: DialogChoice[]; resolve: (v: string | null) => void }
)
/** One button of choiceDialog: the last one is the main (primary) button. */
export interface DialogChoice { value: string; label: string; testId?: string }

const useDialogs = create<{ req: DialogReq | null; set: (r: DialogReq | null) => void }>((set) => ({ req: null, set: (req) => set({ req }) }))

/** A dialog opened from a menu item: the item unmounts when its menu closes, so focus would end on BODY (B-W41-2).
 *  Find the menu's trigger now, while the menu is still in the page: the expanded control beside the menu. */
export function menuOpener(): HTMLElement | null {
  const menu = document.activeElement?.closest<HTMLElement>('[role="menu"]')
  const btns = menu?.parentElement?.querySelectorAll<HTMLElement>('[aria-expanded="true"]') ?? []
  return [...btns].find((b) => !menu!.contains(b)) ?? null
}

/** `cancel`: the words of the button that keeps things as they are (Cancel by default; "Keep editing" for a discard). */
/** Close the dialog on screen as cancelled (a link in its body that goes elsewhere: the dialog goes with it). */
export function cancelDialog() {
  const { req, set } = useDialogs.getState()
  if (!req) return
  set(null)
  if (req.kind === 'confirm') req.resolve(false)
  else req.resolve(null)
}
/** A question with a few answers (QA TC-7241: "Replace" or "Keep both"): the value of the button pressed, or null for
 * Cancel or a close. The last choice is the main button. */
export function choiceDialog(o: { title: string; body?: ReactNode; choices: DialogChoice[] }): Promise<string | null> {
  const returnTo = menuOpener()
  return new Promise((resolve) => useDialogs.getState().set({ kind: 'choice', ...o, returnTo, resolve }))
}
export function confirmDialog(o: { title: string; body?: ReactNode; confirm: string; cancel?: string; danger?: boolean }): Promise<boolean> {
  const returnTo = menuOpener()
  return new Promise((resolve) => useDialogs.getState().set({ kind: 'confirm', ...o, returnTo, resolve }))
}
/** `select`: the first characters of `initial` that start selected (a file name without its extension). `allowEmpty`:
 * an empty field may be saved too ('' comes back: a room's name, whose empty value is its own default, shown as the
 * `placeholder`). */
/** `quiet`: the button is a secondary one (turning something down is not the screen's main action). */
export function promptDialog(o: { title: string; body?: ReactNode; label: string; initial?: string; select?: number; confirm: string; validate?: (v: string) => string | null; placeholder?: string; allowEmpty?: boolean; maxLength?: number; quiet?: boolean }): Promise<string | null> {
  const returnTo = menuOpener()
  return new Promise((resolve) => useDialogs.getState().set({ kind: 'prompt', initial: '', ...o, returnTo, resolve }))
}

export function DialogHost() {
  const t = useT()
  const req = useDialogs((s) => s.req)
  const setReq = useDialogs((s) => s.set)
  const [value, setValue] = useState(() => (req?.kind === 'prompt' ? req.initial : ''))
  const [touched, setTouched] = useState(false)
  // a new dialog starts from its own text in the first frame, so the field is focused (Modal) with it in place
  const [shownReq, setShownReq] = useState(req)
  if (shownReq !== req) {
    setShownReq(req)
    if (req?.kind === 'prompt') setValue(req.initial)
    setTouched(false)
  }
  const input = useRef<HTMLInputElement>(null)
  // after Modal focused the field (a child's layout effect runs first)
  useLayoutEffect(() => {
    if (req?.kind === 'prompt' && req.select !== undefined) input.current?.setSelectionRange(0, req.select)
  }, [req])
  if (!req) return null
  const close = (ok: boolean) => {
    setReq(null)
    if (req.kind === 'confirm') req.resolve(ok)
    else if (req.kind === 'choice') req.resolve(null)
    else req.resolve(ok ? value.trim() : null)
  }
  const choose = (v: string) => {
    setReq(null)
    if (req.kind === 'choice') req.resolve(v)
  }
  const problem = req.kind === 'prompt' ? req.validate?.(value) ?? null : null
  return (
    <Modal
      open
      onClose={() => close(false)}
      title={req.title}
      returnTo={req.returnTo}
      footer={req.kind === 'choice' ? (
        <>
          <Button variant="ghost" onClick={() => close(false)} data-testid="dialog-cancel">{t('common.cancel')}</Button>
          {req.choices.map((c, i) => (
            <Button key={c.value} variant={i === req.choices.length - 1 ? 'primary' : 'secondary'} onClick={() => choose(c.value)} data-testid={c.testId ?? `dialog-choice-${c.value}`}>
              {c.label}
            </Button>
          ))}
        </>
      ) :
        <>
          <Button variant="ghost" onClick={() => close(false)} data-testid="dialog-cancel">
            {(req.kind === 'confirm' && req.cancel) || t('common.cancel')}
          </Button>
          <Button variant={req.kind === 'confirm' && req.danger ? 'danger' : req.kind === 'prompt' && req.quiet ? 'secondary' : 'primary'} disabled={req.kind === 'prompt' && ((!req.allowEmpty && !value.trim()) || !!problem)} onClick={() => close(true)} data-testid="dialog-confirm">
            {req.confirm}
          </Button>
        </>
      }
    >
      {req.body && <div className="mb-3 text-sm text-muted">{req.body}</div>}
      {req.kind === 'prompt' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            setTouched(true)
            if ((req.allowEmpty || value.trim()) && !problem) close(true)
          }}
        >
          <Field label={req.label} error={value || touched ? problem : null}>
            <input ref={input} data-autofocus className={inputCls} value={value} placeholder={req.placeholder} maxLength={req.maxLength} onBlur={() => setTouched(true)} onChange={(e) => { setValue(e.target.value); setTouched(true) }} data-testid="dialog-input" />
          </Field>
        </form>
      )}
    </Modal>
  )
}

// ---------------- toasts ----------------
/** How far above the window's bottom edge the highest bottom bar starts (the tab bar, a message box with the line under
 * it: marked data-bottom-bar), so toasts sit above it instead of over it. On a phone every bar counts; on a wider screen
 * only a bar under the toasts' column (the right edge, TOAST_COLUMN wide), so a message box beside the column moves
 * nothing. null with no such bar on screen. While a
 * toast shows it is measured again, one frame after anything that can move the bars has settled: a resize of the
 * window or the visual viewport (the phone keyboard), a bar resizing, and the page changing under it (another route
 * mounts another bar). */
const TOAST_COLUMN = 12 + 384
/** the most notices a phone shows at once */
const PHONE_TOASTS = 2
function useBottomBarLift(toasts: unknown[]) {
  const [lift, setLift] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!toasts.length) return
    let frame = 0
    let watched: HTMLElement[] = []
    let last: number | null | undefined
    const bars = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => later())
    const measure = () => {
      frame = 0
      const phone = typeof window.matchMedia === 'function' && !window.matchMedia('(min-width: 768px)').matches
      // (the column of the toasts on a wider screen: right-3, w-96)
      const columnLeft = window.innerWidth - TOAST_COLUMN
      const els = [...document.querySelectorAll<HTMLElement>('[data-bottom-bar]')].filter((el) => phone || el.getBoundingClientRect().right > columnLeft)
      // watch the bars only when they are other elements than before: observing again makes the observer report again,
      // which would measure again every frame
      if (els.length !== watched.length || els.some((el, i) => el !== watched[i])) {
        bars?.disconnect()
        for (const el of els) bars?.observe(el)
        watched = els
      }
      const tops = els.map((el) => el.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => r.top)
      const next = tops.length ? Math.max(0, window.innerHeight - Math.min(...tops)) : null
      if (next !== last) setLift((last = next))
    }
    // after layout has settled: a resize or a route change is measured on the next frame, not in the middle of it
    const later = () => { if (!frame) frame = requestAnimationFrame(measure) }
    measure()
    const page = typeof MutationObserver === 'undefined' ? null : new MutationObserver(later)
    page?.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', later)
    window.visualViewport?.addEventListener('resize', later)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      bars?.disconnect()
      page?.disconnect()
      window.removeEventListener('resize', later)
      window.visualViewport?.removeEventListener('resize', later)
    }
  }, [toasts])
  return lift
}

/** a plain notice ("복사했어요": no action, not sticky, not an error or a warning): no ✕ of its own; a tap on it or Esc
 * puts it away */
/** Esc is someone else's: typed in a field (an input, a textarea, a select, an editable box), or a dialog is open (a
 * Modal's focus trap, as its onTop reads it, or any other modal dialog): the plain notices stay */
function escTakenElsewhere(target: EventTarget | null): boolean {
  const el = target as (HTMLElement & { isContentEditable?: boolean }) | null
  const tag = typeof el?.tagName === 'string' ? el.tagName.toUpperCase() : ''
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return true
  if (trapStack.length > 0) return true
  try {
    return !!document.querySelector('[role="dialog"][aria-modal="true"],[role="alertdialog"]')
  } catch {
    return false
  }
}

/** a download's bar under its notice (Toast.progress): the share received, or a moving stripe when the size is not
 * known; read by screen readers as a progress bar, never announced on every step */
function ToastBar({ progress }: { progress: NonNullable<Toast['progress']> }) {
  const known = !!progress.total && progress.total > 0
  const pct = known ? Math.max(0, Math.min(100, Math.floor((progress.done / progress.total!) * 100))) : 0
  return (
    <span
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      {...(known ? { 'aria-valuenow': pct } : {})}
      className="relative mt-1.5 block h-[3px] w-full overflow-hidden rounded-full bg-line"
      data-testid="toast-progress"
    >
      {known ? (
        <span className="absolute inset-y-0 left-0 rounded-full bg-accent transition-[width] duration-200" style={{ width: `${pct}%` }} />
      ) : (
        <span className="absolute inset-y-0 w-1/3 animate-toast-stripe rounded-full bg-accent" data-testid="toast-progress-stripe" />
      )}
    </span>
  )
}

export const isPlainToast = (x: Toast) => !x.sticky && !x.action && !x.action2 && (x.level === 'success' || x.level === 'info')

export function Toaster() {
  const t = useT()
  const all = useUi((s) => s.toasts)
  const dismiss = useUi((s) => s.dismiss)
  // on a phone the column is the whole width above the message box: more than two notices cover a card and the box
  // (audit 2026-12-02 A1), so only the newest two show; an older one shows again when one of them goes
  const phone = !useMediaQuery('(min-width: 768px)')
  const toasts = phone ? all.slice(-PHONE_TOASTS) : all
  const lift = useBottomBarLift(toasts)
  // Esc puts the plain notices away (they have no ✕: isPlainToast), as a tap on one does; not an Esc something else
  // took (defaultPrevented), typed in a field, or while a dialog is open (escTakenElsewhere)
  useEffect(() => {
    if (!all.some(isPlainToast)) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || escTakenElsewhere(e.target)) return
      for (const x of useUi.getState().toasts) if (isPlainToast(x)) dismiss(x.id)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [all, dismiss])
  return (
    <div
      className="pointer-events-none fixed right-3 bottom-[calc(0.75rem+var(--safe-bottom))] left-3 z-[60] flex flex-col items-end gap-2 sm:left-auto sm:w-96"
      style={lift === null ? undefined : { bottom: `calc(${lift}px + 0.5rem)` }}
      aria-live="polite"
    >
      {toasts.map((x) => {
        // a plain notice ("복사했어요": no action, not sticky, not an error or a warning) goes by itself and on a tap
        // anywhere on it: no ✕ of its own (phone review 12-11)
        const plain = isPlainToast(x)
        return (
        <div
          key={x.id}
          role={x.level === 'error' ? 'alert' : 'status'}
          onClick={plain ? () => dismiss(x.id) : undefined}
          data-plain={plain ? '' : undefined}
          className={clsx(
            'pointer-events-auto flex w-full animate-toast-in gap-2 rounded-xl border px-3 py-2.5 text-sm shadow-pop',
            plain && 'cursor-default',
            x.image || x.action?.primary ? 'items-center' : 'items-start',
            x.level === 'error' ? 'border-danger/30 bg-danger-soft text-danger' : x.level === 'warn' ? 'border-warn/30 bg-warn-soft text-warn' : x.level === 'success' ? 'border-ok/30 bg-ok-soft text-ok' : 'border-line-soft bg-surface text-ink',
          )}
          data-testid="toast"
        >
          {x.image && <img src={x.image} alt="" className="mr-1 aspect-video w-[72px] shrink-0 rounded border border-line object-cover" data-testid="toast-image" />}
          <span className="min-w-0 flex-1 break-words">
            {x.text}
            {x.count && x.count > 1 && <span className="ml-1.5 text-xs font-medium tabular-nums opacity-70" data-testid="toast-count">×{x.count}</span>}
            {x.detail && <span className={clsx('block text-xs text-faint', x.progress && 'tabular-nums')}>{x.detail}</span>}
            {x.progress && <ToastBar progress={x.progress} />}
          </span>
          {x.action2 && (
            <button
              type="button"
              data-testid="toast-link-2"
              className="shrink-0 rounded-md px-2 py-0.5 font-medium underline underline-offset-2"
              onClick={() => {
                x.action2!.run()
                dismiss(x.id)
              }}
            >
              {x.action2.label}
            </button>
          )}
          {x.action?.primary ? (
            <Button
              size="sm"
              variant="primary"
              className="shrink-0"
              onClick={() => {
                x.action!.run()
                dismiss(x.id)
              }}
              data-testid="toast-action"
            >
              {x.action.label}
            </Button>
          ) : x.action && (
            <button
              type="button"
              data-testid="toast-link"
              className="shrink-0 rounded-md px-2 py-0.5 font-medium underline underline-offset-2"
              onClick={() => {
                x.action!.run()
                dismiss(x.id)
              }}
            >
              {x.action.label}
            </button>
          )}
          {!plain && (
            <Tooltip label={t('common.close')}>
              <button type="button" aria-label={t('common.close')} className="shrink-0 opacity-70 hover:opacity-100" onClick={() => dismiss(x.id)} data-testid="toast-close">
                <X size={15} />
              </button>
            </Tooltip>
          )}
        </div>
        )
      })}
    </div>
  )
}

// ---------------- copy ----------------
export function useCopy(timeout = 1500) {
  const [copied, setCopied] = useState(false)
  // the mark's timer goes with the component (a copy that ends after it is gone sets nothing), and a new copy starts
  // it again
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
    }
  }, [])
  const mark = useCallback(() => {
    if (!live.current) return
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      setCopied(false)
    }, timeout)
  }, [timeout])
  const copy = useCallback(
    /** `html`: formatted text as well (text/html beside the plain text, lib/clipboard.ts). Resolves true when the text
     * reached the clipboard; a refused copy command marks nothing ("Copied" would be a lie) */
    async (text: string, html?: string): Promise<boolean> => {
      if (html !== undefined) {
        await writeRich({ html, plain: text })
        mark()
        return true
      }
      let ok = true
      try {
        await navigator.clipboard.writeText(text)
      } catch {
        // older browsers / insecure contexts: a hidden textarea
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        try {
          ta.select()
          ok = document.execCommand('copy')
        } catch {
          ok = false
        } finally {
          ta.parentNode?.removeChild(ta)
        }
      }
      if (ok) mark()
      return ok
    },
    [mark],
  )
  return { copied, copy }
}

/** `html`: also put formatted text on the clipboard (an answer: lib/richCopy.tsx), made at the click */
/** `copiedLabel`: the words once copied (a message's copy says the shared words, components/messages/MessageActions.tsx);
 * `testId`: the button's test id */
export function CopyButton({ text, html, label, className, showLabel, copiedLabel, testId }: { text: string | (() => string); html?: () => string; label?: string; className?: string; showLabel?: boolean; copiedLabel?: string; testId?: string }) {
  const t = useT()
  const { copied, copy } = useCopy()
  const l = copied ? copiedLabel ?? t('common.copied') : label ?? t('common.copy')
  const click = () => {
    const plain = typeof text === 'function' ? text() : text
    let rich: string | undefined
    // a failure to format still copies the text
    try { rich = html?.() } catch { rich = undefined }
    void copy(plain, rich)
  }
  const button = (
    <button type="button" aria-label={l} onClick={click} className={clsx('inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1 text-xs text-faint transition hover:bg-hover hover:text-ink', PHONE_TARGET, 'max-md:min-w-11', className)} data-testid={testId} data-copied={copied ? '' : undefined}>
      {copied ? <Check size={13} className="text-ok" aria-hidden /> : <Copy size={13} aria-hidden />}
      {showLabel && <span>{l}</span>}
    </button>
  )
  // with its words shown it needs no tip
  return showLabel ? button : <Tooltip label={l}>{button}</Tooltip>
}

// ---------------- layout helpers ----------------
/** Whether a media query matches now, and again when it changes (a phone turned, a window resized). */
export function useMediaQuery(query: string) {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches
  const [matches, setMatches] = useState(get)
  useEffect(() => {
    const mq = window.matchMedia?.(query)
    if (!mq) return
    const on = () => setMatches(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [query])
  return matches
}

/** A row that scrolls sideways (class `edge-fade`): marks the edges that have more behind them (data-fade-start,
 * data-fade-end), and index.css fades those edges. Its scroll-padding keeps a margin when a tab scrolls into view. */
export function useEdgeFade<T extends HTMLElement>(ref: React.RefObject<T | null>) {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const f = edgeFade(el.scrollLeft, el.scrollWidth, el.clientWidth)
      for (const [name, on] of [['data-fade-start', f.start], ['data-fade-end', f.end]] as const) {
        if (on) el.setAttribute(name, '')
        else el.removeAttribute(name)
      }
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null
    ro?.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      ro?.disconnect()
    }
  }, [ref])
}

// ---------------- simple tabs ----------------
/** The ids that tie a tab to its panel: `base` is the Tabs' `panels` (one useId per Tabs), `id` the tab's. */
export const tabIds = (base: string, id: string) => ({ tab: `${base}-tab-${id}`, panel: `${base}-panel-${id}` })

/** What the chosen tab shows: role=tabpanel, named by its tab, the one each tab's aria-controls points at. `base`: the
 * same as the Tabs' `panels`; null when no tabs are shown (a plain box then). */
export function TabPanel({ base, value, className, children, ...rest }: { base: string | null; value: string; className?: string; children?: ReactNode } & Omit<React.HTMLAttributes<HTMLDivElement>, 'id' | 'role'>) {
  if (base === null) return <div className={className} {...rest}>{children}</div>
  const ids = tabIds(base, value)
  return (
    <div role="tabpanel" id={ids.panel} aria-labelledby={ids.tab} className={className} {...rest}>
      {children}
    </div>
  )
}

/** `segmented`: the tabs sit in one quiet pill group, for a page's main switch next to its title. The keyboard follows
 * the WAI-ARIA tabs pattern: Tab reaches the chosen tab only; the arrow keys, Home and End choose another. `panels`:
 * the ids of the panels (`useId()`), shared with the TabPanel that shows the chosen tab's content.
 * A phone (below 768px), segmented: the row takes the width it is given (the page's, or what a button beside it
 * leaves: Folder permissions' Filters), its choices of equal width and 44px tall, never scrolling sideways; an item's `short` is its word there ("Mine" for "My suggestions"). When a choice's word does not
 * fit its share (a long language, five choices), the row is one picker row instead, "Available skills ⌄", whose
 * sheet lists them all (rooms/MenuButton.tsx), so nothing is cut or hidden off the side. Computers keep the row. */
export function Tabs<T extends string>({ value, onChange, items, label, segmented, panels }: { value: T; onChange: (v: T) => void; items: { id: T; label: string; short?: string }[]; label: string; segmented?: boolean; panels: string }) {
  const list = useRef<HTMLDivElement>(null)
  useEdgeFade(list)
  const phone = useMediaQuery('(max-width: 767.98px)')
  const fitted = !!segmented && phone
  // on a phone the tabs may not all fit: the chosen one scrolls into the row (a link can choose the last one). Only
  // then, so a row that fits never moves the page.
  useEffect(() => {
    const row = list.current
    const tab = row?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (!row || !tab || row.scrollWidth <= row.clientWidth) return
    const r = row.getBoundingClientRect()
    const b = tab.getBoundingClientRect()
    if (b.left < r.left || b.right > r.right) tab.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [value, items.length])
  // a phone's segmented row: whether every word fits its equal share, measured on a hidden copy of the row (so the
  // picker can turn back into the row when the screen turns wider)
  const probe = useRef<HTMLDivElement>(null)
  const [fits, setFits] = useState(true)
  const words = items.map((it) => it.short ?? it.label).join('\n')
  useLayoutEffect(() => {
    const row = probe.current
    if (!fitted || !row) return
    const measure = () => setFits(items.length <= 5 && [...row.querySelectorAll<HTMLElement>('[data-word]')].every((w) => w.scrollWidth <= w.clientWidth + 0.5))
    measure()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(row)
    return () => ro?.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitted, words])
  // the tabs pattern: one Tab stop (the chosen tab); Left / Right (round), Home and End move to a tab and choose it
  const current = items.some((it) => it.id === value) ? value : items[0]?.id
  // the tab chosen last, also before the page shows it (a choice can render later: keys pressed quickly go on from it)
  const chosen = useRef(current)
  chosen.current = current
  const picker = useRef<HTMLButtonElement>(null)
  const [pick, setPick] = useState(0)
  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = items.findIndex((it) => it.id === chosen.current)
    const n = items.length
    const to = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1
    if (to < 0 || !n) return
    e.preventDefault()
    chosen.current = items[to]!.id
    onChange(items[to]!.id)
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus()
  }
  const segment = 'flex min-h-11 min-w-0 items-center justify-center rounded-md px-2 text-label font-medium'
  if (fitted) {
    const now = items.find((it) => it.id === current)
    return (
      <div className="relative min-w-0 flex-1" data-testid="tabs-phone" data-fits={fits ? 'row' : 'picker'}>
        {/* the row as it would be drawn, out of sight: each word against its share */}
        <div ref={probe} aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 grid h-0 auto-cols-[minmax(0,1fr)] grid-flow-col gap-0.5 overflow-hidden p-0.5">
          {items.map((it) => (
            <span key={it.id} className={segment}>
              <span data-word className="block min-w-0 overflow-hidden whitespace-nowrap">{it.short ?? it.label}</span>
            </span>
          ))}
        </div>
        {fits ? (
          <div ref={list} role="tablist" aria-label={label} onKeyDown={onKeyDown} className="grid w-full auto-cols-[minmax(0,1fr)] grid-flow-col gap-0.5 rounded-lg bg-subtle p-0.5">
            {items.map((it) => (
              <button
                key={it.id}
                role="tab"
                type="button"
                id={tabIds(panels, it.id).tab}
                aria-controls={tabIds(panels, it.id).panel}
                aria-selected={value === it.id}
                tabIndex={it.id === current ? 0 : -1}
                onClick={() => onChange(it.id)}
                className={clsx(segment, 'focus-visible:-outline-offset-2', value === it.id ? 'bg-surface text-ink shadow-sm ring-1 ring-line' : 'text-muted')}
              >
                <span className="truncate">{it.short ?? it.label}</span>
              </button>
            ))}
          </div>
        ) : (
          <>
            {/* the chosen tab's place: it names the panel below (TabPanel's aria-labelledby) */}
            <button
              ref={picker}
              type="button"
              id={current ? tabIds(panels, current).tab : undefined}
              aria-haspopup="menu"
              aria-label={`${label}: ${now?.label ?? ''}`}
              onClick={() => setPick((n) => n + 1)}
              className="flex min-h-11 w-full items-center gap-2 rounded-lg bg-subtle px-3 text-left text-sm font-medium text-ink"
              data-testid="tabs-picker"
            >
              <span className="min-w-0 flex-1 truncate">{now?.label}</span>
              <ChevronDown size={16} className="shrink-0 text-faint" aria-hidden />
            </button>
            <MenuButton
              label={label}
              heading={label}
              className="contents"
              buttonClassName="hidden!"
              openRequest={pick}
              focusBack={() => picker.current?.focus()}
              items={items.map((it) => ({ label: it.label, checked: it.id === current, onSelect: () => onChange(it.id), testId: `tabs-pick-${it.id}` }))}
            />
          </>
        )}
      </div>
    )
  }
  return (
    <div ref={list} role="tablist" aria-label={label} onKeyDown={onKeyDown} className={clsx('edge-fade flex overflow-x-auto', segmented ? 'max-w-full gap-0.5 rounded-lg bg-subtle p-0.5' : 'gap-1')}>
      {items.map((it) => (
        <button
          key={it.id}
          role="tab"
          type="button"
          id={tabIds(panels, it.id).tab}
          aria-controls={tabIds(panels, it.id).panel}
          aria-selected={value === it.id}
          tabIndex={it.id === current ? 0 : -1}
          onClick={() => onChange(it.id)}
          className={clsx(
            'rounded-md font-medium whitespace-nowrap focus-visible:-outline-offset-2',
            PHONE_TARGET,
            segmented ? 'px-3 py-1 text-label' : 'px-2.5 py-1 text-xs',
            segmented ? (value === it.id ? 'bg-surface text-ink shadow-sm ring-1 ring-line' : 'text-muted hover:text-ink') : value === it.id ? 'bg-ink text-canvas' : 'text-muted hover:bg-hover',
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  )
}

/** Toggle switch with a real checkbox underneath (keyboard + screen readers). Off: a --c-field-border track (>= 3:1 on
 * canvas, surface and subtle) with a white knob; on: a --c-accent track with a white knob in light (>= 3:1, as in Claude's
 * apps) and a --c-accent-ink knob in dark (a white one would be 2.85:1 on the dark accent). The focus ring sits 2px
 * outside the track, so it shows on the accent. */
/** `hideLabel`: the label is for screen readers only (a row whose name is already beside the switch). */
/** `id` with `external`: the switch has no text of its own; a `<label htmlFor={id}>` elsewhere on its row names it (a
 * settings row with the words on the left and the switch on the right). */
export function Switch({ checked, onChange, label, disabled, hideLabel, testId, id, external, describedBy }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; hideLabel?: boolean; testId?: string; id?: string; external?: boolean; describedBy?: string }) {
  return (
    <label className={clsx('touch-hit relative isolate inline-flex cursor-pointer items-center gap-2 text-sm', disabled && 'cursor-not-allowed opacity-60')}>
      <input id={id} type="checkbox" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={testId} aria-describedby={describedBy} />
      <span className="relative h-5 w-9 shrink-0 rounded-full bg-field-border transition peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent after:absolute after:top-0.5 after:left-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition peer-checked:after:translate-x-4 dark:peer-checked:after:bg-accent-ink" aria-hidden />
      {/* the words above the 44 px tap box (touch-hit's ::after), so a tap on them lands on them */}
      {!(external && id) && <span className={hideLabel ? 'sr-only' : 'relative z-[1]'}>{label}</span>}
    </label>
  )
}

// ---------------- page header ----------------
/** The box that scrolls `el` (the page's own scrolling area), or null when the page itself does not scroll there. */
function scrollBox(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY
    if (o === 'auto' || o === 'scroll') return p
  }
  return null
}

/** A page's title row that stays at the top while the page scrolls (put `stickyCls` on it). `scrolled`: the page has
 * scrolled, so the row shows its hairline. The scrolling area keeps the row's height free at its top for the keyboard
 * (scroll-padding), so a control that gets focus never hides under the row. */
export function useStickyHeader<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const el = ref.current
    const box = scrollBox(el)
    if (!el || !box) return
    const onScroll = () => setScrolled(box.scrollTop > 0)
    const pad = () => {
      box.style.scrollPaddingTop = `${el.offsetHeight + 8}px`
    }
    onScroll()
    pad()
    box.addEventListener('scroll', onScroll, { passive: true })
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(pad)
    resize?.observe(el)
    return () => {
      box.removeEventListener('scroll', onScroll)
      resize?.disconnect()
      box.style.scrollPaddingTop = ''
    }
  }, [])
  return { ref, scrolled }
}
/** Filled with the surface it sits on (--sticky-bg: the page, or a dialog's panel), so it looks transparent and nothing
 * shows through while it scrolls under the row. */
export const stickyCls = 'sticky top-0 z-20 bg-[var(--sticky-bg)]'

/** A title row (title, tabs, search, the main button) that stays at the top while the page scrolls, with a hairline under
 * it once the page has scrolled (like Claude's Customize page). `bar`: a full-width bar that has its own line already
 * (the project page's top line), so no second one. */
export function StickyHeader({ className, children, testId, bar }: { className?: string; children: ReactNode; testId?: string; bar?: boolean }) {
  const { ref, scrolled } = useStickyHeader<HTMLDivElement>()
  return (
    <div ref={ref} data-sticky-header data-scrolled={scrolled || undefined} data-testid={testId} className={clsx(stickyCls, !bar && 'transition-shadow', !bar && scrolled && 'shadow-[0_1px_0_var(--color-line)]', className)}>
      {children}
    </div>
  )
}

/** A page's content column: centred in the space beside the rail and its list panel, like Claude's Customize page (phones: full width). */
export const pageColumn = 'mx-auto w-full max-w-5xl'

/** A page's full-width title bar: it keeps its line and stays at the top while the page scrolls; its contents line up
 * with the page's column (pageColumn). */
export function PageHeader({ title, desc, actions, testId }: { title: ReactNode; desc?: ReactNode; actions?: ReactNode; testId?: string }) {
  const { ref } = useStickyHeader<HTMLDivElement>()
  return (
    <div ref={ref} data-sticky-header data-testid={testId} className={clsx(stickyCls, 'shrink-0 border-b border-line')}>
      <div className={clsx(pageColumn, 'flex flex-wrap items-end justify-between gap-3 px-4 py-4 sm:px-6 sm:py-5')}>
      <div className="min-w-0">
        {/* phones: the top bar says the page's name (components/PhoneTopBar.tsx); here for screen readers only */}
        <h1 className="text-title font-semibold tracking-tight max-md:sr-only">{title}</h1>
        {desc && <p className="mt-1 text-sm text-muted max-md:mt-0">{desc}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  )
}

/** Live region for short screen-reader status lines ("답변 생성 중" / "답변 완료"). */
const AnnounceCtx = createContext<(text: string) => void>(() => {})
export function AnnounceProvider({ children }: { children: ReactNode }) {
  const [text, setText] = useState('')
  return (
    <AnnounceCtx.Provider value={setText}>
      {children}
      <div role="status" aria-live="polite" className="sr-only">
        {text}
      </div>
    </AnnounceCtx.Provider>
  )
}
export const useAnnounce = () => useContext(AnnounceCtx)
