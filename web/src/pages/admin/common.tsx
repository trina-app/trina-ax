// Small helpers shared by the admin screens.
import clsx from 'clsx'
import { Building2, Search } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import type { Locale } from '@mycel/shared/api'
import { ApiError, errorText } from '../../lib/api'
import { stepUpToastAction } from '../../lib/stepUpRefusal'
import { useLocale, useT } from '../../i18n'
import { useMe, useMeStrict } from '../../store/session'
import { canGoogleCheck, googleCheck, GoogleCheckError, needsGoogleCheck } from '../../lib/googleCheck'
import { toast } from '../../store/ui'
import { Button, Modal, Skeleton, StickyHeader, useMediaQuery } from '../../components/ui'
import { GoogleMark } from '../../components/GoogleButton'
import { PasswordField, usePasswordReveal } from '../../components/PasswordField'
import { LoadError } from '../../components/LoadError'

/** Team settings, scrolled to Usage limits (TeamAiSettings.tsx reads #ai-limits). */
export const USAGE_LIMITS_LINK = '/admin/settings#ai-limits'

/** `error`: the failure in words (kept until a read works); `cause`: what was thrown, for Loadable's notice. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const t = useT()
  const locale = useLocale()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cause, setCause] = useState<unknown>(null)
  const reload = useCallback(async () => {
    try {
      setData(await fn())
      setError(null)
      setCause(null)
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
      setCause(e)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => {
    void reload()
  }, [reload])
  return { data, error, cause, reload, setData }
}

/** A read that failed: the connection gets the calm notice that reads again by itself, anything else the red note with
 * the server's words (components/LoadError.tsx). */
export function Loadable<T>({ state, children, lines = 4, skeleton }: { state: { data: T | null; error: string | null; cause?: unknown; reload: () => Promise<void> }; children: (d: T) => ReactNode; lines?: number; skeleton?: ReactNode }) {
  if (state.error) return <LoadError error={state.cause} text={state.error} onRetry={state.reload} />
  if (state.data === null) return skeleton ?? <Skeleton lines={lines} />
  return <>{children(state.data)}</>
}

/**
 * Run an admin action and toast its error. The answer, or undefined when it failed. Only for actions that answer with
 * something: an empty answer (a 204, such as a delete) is undefined too, so it cannot be told from a failure. Those
 * use useActionOk; the type refuses them here.
 */
export function useAction() {
  const t = useT()
  const locale = useLocale()
  return async <T extends {} | null>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    try {
      const r = await fn()
      if (ok) toast({ level: 'success', text: ok })
      return r
    } catch (e) {
      // a step-up refusal outside Admin: the toast's "Confirm it's you" (lib/stepUpRefusal.ts); the person asks again after
      toast({ level: 'error', text: errorText(e, locale, t('error.network')), ...stepUpToastAction(e) })
      return undefined
    }
  }
}

/** Run an admin action and toast its error: true when it worked, false when it failed. For any answer, empty or not. */
export function useActionOk() {
  const t = useT()
  const locale = useLocale()
  return async (fn: () => Promise<unknown>, ok?: string): Promise<boolean> => {
    try {
      await fn()
      if (ok) toast({ level: 'success', text: ok })
      return true
    } catch (e) {
      // a step-up refusal outside Admin: the toast's "Confirm it's you" (lib/stepUpRefusal.ts); the person asks again after
      toast({ level: 'error', text: errorText(e, locale, t('error.network')), ...stepUpToastAction(e) })
      return false
    }
  }
}

/**
 * Keyboard focus after a row was deleted: the row's own button is gone, so focus would fall back to the page. Call
 * `removed(index)` once the delete worked, before the list loads again. When the list shows its new data, focus moves to
 * the row now at that place (the next one, or the last), else to `fallback`. A row marks the control that takes focus
 * with `data-row-focus`; `box` holds the list. Focus that is still on the page (someone moved on) stays where it is.
 * A delete without a confirm dialog never marks the next row's delete: a held Enter would go on deleting row after row.
 */
export function useFocusAfterRemove(data: unknown, fallback: () => HTMLElement | null) {
  const box = useRef<HTMLDivElement>(null)
  const pending = useRef<number | null>(null)
  const fallbackRef = useRef(fallback)
  fallbackRef.current = fallback
  useLayoutEffect(() => {
    const i = pending.current
    if (i === null) return
    pending.current = null
    const a = document.activeElement
    if (a && a !== document.body && a.isConnected) return
    const rows = [...(box.current?.querySelectorAll<HTMLElement>('[data-row-focus]') ?? [])]
    ;(rows[Math.min(i, rows.length - 1)] ?? fallbackRef.current())?.focus()
  }, [data])
  return { box, removed: (index: number) => { pending.current = index } }
}

/**
 * A row action that runs at once, with no confirm dialog (delete a usage limit, revoke an invite): one at a time on the
 * screen. `busy` is the key of the one running, for aria-disabled on its button. Not `disabled`: a disabled button loses
 * the keyboard focus to the page, and it would stay there when the action fails.
 */
export function useOneAtATime<K>() {
  const running = useRef<K | null>(null)
  const [busy, setBusy] = useState<K | null>(null)
  const run = async (key: K, fn: () => Promise<void>) => {
    if (running.current !== null) return
    running.current = key
    setBusy(key)
    try {
      await fn()
    } finally {
      running.current = null
      setBusy(null)
    }
  }
  return { busy, run }
}

/**
 * The one page header of every admin page: the page title, then (optional) tabs or filters next to it, the page's own
 * buttons on the right, and one line on what the page is for. It stays at the top while the page scrolls. The cards
 * go under it. Engines, Usage and Activity log started this pattern; the other pages use it too now, so all admin
 * pages look the same.
 */
/** "Applies to everyone in <team>": above every Admin page (AdminLayout.tsx), the pair of Settings' "Just for you"
 * (SettingsDialog.tsx), in the same size and colour. The shell says whose a page is, so the titles keep the same nouns
 * as Settings' (Connectors, AI providers, AI apps). */
export function AdminScope() {
  const t = useT()
  const me = useMeStrict()
  return (
    // mb-3: the title rows under it start 12px higher (-mt-3) to stay put when stuck, and would cover its descenders
    <p className="mb-3 flex items-center gap-1.5 text-xs text-faint" data-testid="page-scope">
      <Building2 size={13} className="shrink-0" aria-hidden /> {t('scope.teamName', { team: me.team.name })}
    </p>
  )
}

/** A page's title row. `wrapDesc`: the line under the title wraps in full (a line that says what the numbers mean, like
 * Usage's time zone and as-of time), where the other pages keep it to one line with More. */
export function AdminPageHeader({ title, desc, actions, children, controls, testId, className, still, wrapDesc }: { title: ReactNode; desc?: ReactNode; actions?: ReactNode; children?: ReactNode; controls?: ReactNode; testId?: string; className?: string; still?: boolean; wrapDesc?: boolean }) {
  const phone = useMediaQuery('(max-width: 767.98px)')
  if (phone) {
    // A phone (docs/DECISIONS.md "Admin and Settings on phones"): the bar above says the page's name (AdminLayout's
    // PhonePageBar), so the title is for screen readers only; the line keeps two lines (More) with the page's buttons
    // under it (PageActions: one, the rest under its ⌄); only the search and filters row stays at the top while the page
    // scrolls (the whole header stuck took a third of the screen)
    return (
      <>
        <div className={clsx('mb-3', className)} data-testid={testId}>
          <h2 className="sr-only">{title}</h2>
          {children && <div className="mb-2 flex flex-wrap items-center gap-2">{children}</div>}
          {/* the line on its own (two lines, then More), the buttons under it: beside them it was cut to a few words */}
          {desc && (wrapDesc
            ? <p className="text-xs break-keep text-muted" data-testid={testId ? `${testId}-desc` : undefined}>{desc}</p>
            : <OneLine className="text-xs text-muted" twoOnPhone testId={testId ? `${testId}-desc` : undefined}>{desc}</OneLine>)}
          {actions && <div className={clsx('flex flex-wrap items-center gap-2', desc && 'mt-2.5')} data-testid={testId ? `${testId}-actions` : undefined}>{actions}</div>}
        </div>
        {controls && (
          <StickyHeader className="mb-3 flex flex-wrap items-center gap-2 py-2" testId={testId ? `${testId}-controls` : undefined}>
            {controls}
          </StickyHeader>
        )}
      </>
    )
  }
  const body = (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <h2 className="flex items-center text-title font-semibold tracking-tight">{title}</h2>
        {children}
        {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {desc && (wrapDesc ? <p className="mt-1 text-xs break-keep text-muted">{desc}</p> : <OneLine className="mt-1 text-xs text-muted" twoOnPhone>{desc}</OneLine>)}
      {/* the People pages' search and filters, under the line (like the Claude Console's Members) */}
      {controls && <div className="mt-3 flex flex-wrap items-center gap-2">{controls}</div>}
    </>
  )
  // still: the header scrolls away with the page, for a page with a sticky part of its own (Folder permissions' detail)
  if (still) return <div className={clsx('mb-3 pb-3', className)} data-testid={testId}>{body}</div>
  return <StickyHeader className={clsx('-mt-3 mb-3 py-3', className)} testId={testId}>{body}</StickyHeader>
}

/** How many there are, as a small round badge after a page title ("Members 4"). Nothing until the list has loaded. */
export function CountBadge({ n, testId }: { n: number | null | undefined; testId?: string }) {
  if (n == null) return null
  return (
    <span className="ml-2 inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-subtle px-2 text-xs font-medium text-muted tabular-nums" data-testid={testId}>
      {n}
    </span>
  )
}

/** A search box for a list on the page (it filters what is already loaded), in the height of the filter pills. `end`:
 * a button inside the field at its end (a phone's Filters icon, components/PhoneFilters.tsx): the field then takes the
 * whole row (QA TC-379). */
/** `autoFocus`: the field a dialog puts the keyboard in when it opens (Modal's data-autofocus) */
export function SearchBox({ value, onChange, label, testId, className, end, autoFocus }: { value: string; onChange: (v: string) => void; label: string; testId?: string; className?: string; end?: ReactNode; autoFocus?: boolean }) {
  const frame = 'flex h-9 min-w-0 items-center rounded-lg border border-line bg-surface text-sm focus-within:border-accent focus-within:ring-1 focus-within:ring-accent max-md:min-h-11 max-md:flex-1'
  if (end)
    return (
      // the label holds the field only (a button inside a label would be its second control)
      <div className={clsx(frame, 'w-full basis-full')} data-testid={testId ? `${testId}-field` : undefined}>
        <SearchLabel value={value} onChange={onChange} label={label} testId={testId} autoFocus={autoFocus} className="flex-1 self-stretch" />
        {/* 44 px to tap: over the field's own 1 px frame, so the field stays 44 px tall */}
        <span className="-my-px flex shrink-0">{end}</span>
      </div>
    )
  return <SearchLabel value={value} onChange={onChange} label={label} testId={testId} autoFocus={autoFocus} className={clsx(frame, className)} />
}

function SearchLabel({ value, onChange, label, testId, className, autoFocus }: { value: string; onChange: (v: string) => void; label: string; testId?: string; className?: string; autoFocus?: boolean }) {
  return (
    <label className={clsx('flex min-w-0 items-center gap-2 px-3', className)}>
      <Search size={15} className="shrink-0 text-faint" aria-hidden />
      <input
        type="search"
        data-autofocus={autoFocus || undefined}
        className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint"
        placeholder={label}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Escape empties the box first (and does not close anything around it while there is text)
          if (e.key === 'Escape' && value) {
            e.stopPropagation()
            onChange('')
          }
        }}
        data-testid={testId}
      />
    </label>
  )
}

/** Does `text` contain the search `q` (already trimmed and lower-cased)? Case-insensitive in the person's language. */
export const matches = (q: string, locale: string, ...texts: (string | null | undefined)[]) =>
  !q || texts.some((s) => !!s && s.toLocaleLowerCase(locale).includes(q))

/** Cards inside this show as plain page sections (a heading, its line, the content; no box), for a settings page laid
 * out like a document (Team settings). */
const FlatCards = createContext(false)
export const FlatCardsProvider = FlatCards.Provider

/** The name the phone's bar shows for this page (a group of Team settings on a phone): a section or card with the same
 * title keeps it for screen readers only, so the name is not said twice on screen. */
const BarTitle = createContext<string | null>(null)
export const BarTitleProvider = BarTitle.Provider
const useInBar = (title: ReactNode) => {
  const bar = useContext(BarTitle)
  return bar !== null && title === bar
}

/** headingRef: the title takes the focus (tabIndex -1) when a list has no row left to focus, see useFocusAfterRemove.
 * No title, no line and no buttons: the card has no header row (the page header above names it).
 * flat: below the md width no frame, a section that ends with a hairline (none after the page's last), for a page whose
 * cards would stack frame on frame on a phone (Slack, Settings › AI providers). Its content must not reach into
 * the card's padding. */
export function Card({ title, actions, children, desc, headingRef, testId, flat, id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; desc?: ReactNode; headingRef?: Ref<HTMLHeadingElement>; testId?: string; flat?: boolean; id?: string }) {
  const head = title || desc || actions
  const inBar = useInBar(title)
  if (useContext(FlatCards)) {
    return (
      <section id={id} className="scroll-mt-24 border-t border-line py-6 first:border-t-0 first:pt-2" data-testid={testId}>
        {head && (
          <header className="mb-3 flex flex-wrap items-start gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1 max-sm:basis-full">
              {title && <h2 ref={headingRef} tabIndex={headingRef ? -1 : undefined} className={clsx('text-title-sm font-semibold', inBar && 'sr-only')}>{title}</h2>}
              {desc && <p className="mt-1 text-sm text-muted">{desc}</p>}
            </div>
            {actions}
          </header>
        )}
        {children}
      </section>
    )
  }
  return (
    <section id={id} className={clsx('mb-6 rounded-2xl border border-line bg-surface', flat && 'max-md:rounded-none max-md:border-x-0 max-md:border-t-0 max-md:bg-transparent max-md:pb-6 max-md:last:border-b-0')} data-testid={testId}>
      {head && (
        <header className={clsx('flex flex-wrap items-center gap-2 border-b border-line px-4 py-3', flat && 'max-md:border-b-0 max-md:px-0 max-md:pt-0')}>
          {/* a phone: the title and its line take the whole row and the buttons go under them, so the line is not cut
              to a few words */}
          <div className="min-w-0 flex-1 max-sm:basis-full">
            {title && <h2 ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="text-title-sm font-semibold">{title}</h2>}
            {desc && <OneLine className="mt-0.5 text-xs text-muted" twoOnPhone>{desc}</OneLine>}
          </div>
          {actions}
        </header>
      )}
      <div className={clsx('p-4', flat && 'max-md:p-0')}>{children}</div>
    </section>
  )
}

/** An explanation kept to one line; "More" opens the rest when it does not fit (and "Less" closes it again). The whole
 * text stays in the page, so a screen reader reads all of it either way. twoOnPhone: 2 lines below 640 px (a card
 * header, where one line holds only a few words). */
export function OneLine({ children, className, testId, twoOnPhone }: { children: ReactNode; className?: string; testId?: string; twoOnPhone?: boolean }) {
  const t = useT()
  const ref = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState(false)
  const [cut, setCut] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || open) return
    // cut sideways (one line) or below (the 2-line clamp)
    const measure = () => setCut(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [children, open])
  return (
    // phones with 2 lines: More sits on the last line, right after the cut ("…"), not beside the first
    <div className={clsx('flex items-baseline gap-1.5', twoOnPhone && 'max-sm:items-end', className)} data-testid={testId}>
      {/* inline-size containment: a line that does not wrap must not widen what holds it (a grid cell, a fieldset) */}
      <p ref={ref} className={clsx('min-w-0 flex-1 [contain:inline-size]', !open && (twoOnPhone ? 'max-sm:line-clamp-2 sm:truncate' : 'truncate'))}>
        {children}
      </p>
      {(cut || open) && (
        <button type="button" aria-expanded={open} className="touch-hit shrink-0 font-medium text-muted underline-offset-2 hover:text-ink hover:underline" onClick={() => setOpen(!open)}>
          {t(open ? 'common.less' : 'common.more')}
        </button>
      )}
    </div>
  )
}

/** Shown once (temporary passwords, invite links): copy it now, it is not shown again. */
export function SecretBox({ label, value, note, testId = 'secret-value', large }: { label: string; value: string; note?: string; testId?: string; large?: boolean }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted">{label}</p>
      <div className="flex items-center gap-2 rounded-lg border border-line bg-subtle px-3 py-2">
        {/* white-space kept, so what is shown is exactly what is copied */}
        <code className={`min-w-0 flex-1 font-mono break-all whitespace-pre-wrap select-all ${large ? 'text-xl font-semibold tracking-wide' : 'text-sm'}`} data-testid={testId}>
          {value}
        </code>
      </div>
      {note && <p className="text-xs text-warn">{note}</p>}
    </div>
  )
}

/**
 * The words for a password (or a Google check) the server refused (owner-reauth / admin-reauth: 403 with
 * fields['body.password'] or fields['body.reauthFlow']), to show in the dialog; null for any other error (that one is
 * a toast).
 */
export function passwordRefusal(e: unknown, locale: Locale): string | null {
  return e instanceof ApiError && (e.body.fields?.['body.password'] || e.body.fields?.['body.reauthFlow']) ? errorText(e, locale, '') : null
}

/** What a re-check sends, spread into the request's body (shared ReauthFields): the password again, or, for an account
 * without one, the id of a Google check (lib/googleCheck.ts). */
export type ReauthProof = { password: string } | { reauthFlow: string }

/**
 * The re-check of the signed-in person, for a dialog or a form (ReauthInput shows it): the password field, or for an
 * account without a password the Google line. `proof()` gives what to send, or null when there is none (its words are
 * in `error`); call it in the press itself, before anything is awaited: it may open the Google window.
 */
export function useReauth() {
  const t = useT()
  const locale = useLocale()
  const google = needsGoogleCheck(useMe())
  const inApp = google && !canGoogleCheck()
  const [pw, setPw] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  // a dialog closed while Google waits: stop asking (and close the Google window)
  useEffect(() => () => abort.current?.abort(), [])
  const words = (e: unknown) => e instanceof GoogleCheckError ? t(e.reason === 'blocked' ? 'reauth.google.blocked' : 'reauth.google.failed') : errorText(e, locale, t('error.network'))
  const proof = (): Promise<ReauthProof | null> => {
    setError(null)
    if (!google) return Promise.resolve({ password: pw })
    if (inApp) return Promise.resolve(null)
    const a = new AbortController()
    abort.current = a
    const run = googleCheck(a.signal)
    setWaiting(true)
    return run.then((reauthFlow) => ({ reauthFlow }), (e: unknown) => {
      if (!(e instanceof GoogleCheckError && e.reason === 'cancelled')) setError(words(e))
      return null
    }).finally(() => setWaiting(false))
  }
  return {
    google, inApp, pw, setPw, waiting, error, setError, proof,
    /** something can be sent: a password typed, or a Google check that can run here */
    ready: google ? !inApp : !!pw,
    cancel: () => abort.current?.abort(),
  }
}
export type Reauth = ReturnType<typeof useReauth>

/** The re-check in a dialog or a form: "Enter your password again", or for an account without one what the Google
 * check does (or, in the apps, that it needs a browser). */
export function ReauthInput({ r, inputRef, testId = 'reauth-password', autoFocus = true, onEnter }: { r: Reauth; inputRef?: Ref<HTMLInputElement>; testId?: string; autoFocus?: boolean; onEnter?: () => void }) {
  const t = useT()
  if (r.google) {
    const line = r.inApp ? 'reauth.google.inBrowser' : r.waiting ? 'reauth.google.waiting' : 'reauth.google.body'
    return (
      <div className="flex items-start gap-2 rounded-lg border border-line bg-subtle px-3 py-2 text-sm" data-testid="reauth-google">
        <span className="mt-0.5 shrink-0"><GoogleMark size={16} /></span>
        <div className="min-w-0">
          <p className="font-medium">{t('reauth.google.title')}</p>
          <p className="text-muted" aria-live="polite">{t(line)}</p>
          {r.error && <p role="alert" className="mt-1 text-danger" data-testid="reauth-google-error">{r.error}</p>}
        </div>
      </div>
    )
  }
  return <ReauthPassword r={r} inputRef={inputRef} testId={testId} autoFocus={autoFocus} onEnter={onEnter} />
}

/** The password again: the app's one password field (components/PasswordField.tsx), with the eye button as on the
 * sign-in page. */
function ReauthPassword({ r, inputRef, testId, autoFocus, onEnter }: { r: Reauth; inputRef?: Ref<HTMLInputElement>; testId: string; autoFocus: boolean; onEnter?: () => void }) {
  const t = useT()
  const reveal = usePasswordReveal()
  return (
    <PasswordField label={t('system.passwordAgain')} error={r.error} reveal={reveal} eyeTestId={`${testId}-eye`} inputRef={inputRef} data-autofocus={autoFocus ? true : undefined} data-testid={testId}
      autoComplete="current-password" value={r.pw} onChange={(e) => { r.setPw(e.target.value); r.setError(null) }}
      onKeyDown={onEnter ? (e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) onEnter() } : undefined} />
  )
}

/**
 * Run a ReauthDialog's request: `{ value }` when it worked, `{ refused }` with the words for a refused password (give
 * them back to the dialog, which stays open), null for any other error (toasted; close the dialog).
 */
export function useReauthCall() {
  const t = useT()
  const locale = useLocale()
  return async <T,>(fn: () => Promise<T>): Promise<{ value: T } | { refused: string } | null> => {
    try {
      return { value: await fn() }
    } catch (e) {
      const refused = passwordRefusal(e, locale)
      if (refused) return { refused }
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
      return null
    }
  }
}

/**
 * Ask for the person's password again (update / restore / connection / owner transfer). `onConfirm` may give back the
 * words for a refused password (passwordRefusal): they show under the field, the dialog stays open and the field is
 * selected for another try (QA TC-221: restore closed the dialog and the owner started over). An account without a
 * password (made with Google) confirms with Google instead: the press opens Google in a new window, and the request
 * goes once Google confirmed (docs/decisions/20261122-google-reauth.md); in the apps it needs a browser (one's own
 * account deletion too: docs/decisions/20261124-google-signin-security.md).
 */
/** `alt`: a second way to go on with the same password (the update's "Update now anyway" beside "Wait, then update") */
export function ReauthDialog({ title, body, confirm, danger, alt, onClose, onConfirm }: { title: string; body: React.ReactNode; confirm: string; danger?: boolean; alt?: { label: string; testId: string; onConfirm: (proof: ReauthProof) => Promise<string | null | void> }; onClose: () => void; onConfirm: (proof: ReauthProof) => Promise<string | null | void> }) {
  const t = useT()
  const r = useReauth()
  const [busy, setBusy] = useState<'main' | 'alt' | null>(null)
  const input = useRef<HTMLInputElement>(null)
  // called in the press: proof() may open the Google window there
  const go = (confirmWith: (proof: ReauthProof) => Promise<string | null | void>, which: 'main' | 'alt') => {
    const proof = r.proof()
    setBusy(which)
    void (async () => {
      const p = await proof
      if (!p) { setBusy(null); return }
      const refused = await confirmWith(p)
      setBusy(null)
      if (refused) {
        r.setError(refused)
        input.current?.focus()
        input.current?.select()
      }
    })()
  }
  const close = () => { r.cancel(); onClose() }
  return (
    <Modal
      open
      onClose={close}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t('common.cancel')}
          </Button>
          {alt && (
            <Button variant="secondary" busy={busy === 'alt'} disabled={!r.ready || !!busy} data-testid={alt.testId} onClick={() => go(alt.onConfirm, 'alt')}>
              {alt.label}
            </Button>
          )}
          <Button
            variant={danger ? 'danger' : 'primary'}
            busy={busy === 'main'}
            disabled={!r.ready || !!busy}
            data-testid="reauth-confirm"
            onClick={() => go(onConfirm, 'main')}
          >
            {confirm}
          </Button>
        </>
      }
    >
      <div className="mb-3 text-sm text-muted">{body}</div>
      <ReauthInput r={r} inputRef={input} />
    </Modal>
  )
}

/** A group of settings under a plain heading (Team settings): no box, a hairline above every group but the first.
 * `actions`: a button beside the heading (Add limit). `headingRef`: the heading takes the focus when a link opens the
 * page at this group (#ai-limits). */
export function SettingsSection({ title, desc, actions, children, testId, id, headingRef }: { title: ReactNode; desc?: ReactNode; actions?: ReactNode; children: ReactNode; testId?: string; id?: string; headingRef?: Ref<HTMLHeadingElement> }) {
  const inBar = useInBar(title)
  return (
    <section id={id} className="scroll-mt-24 border-t border-line py-6 first:border-t-0 first:pt-2" data-testid={testId} aria-labelledby={id ? `${id}-title` : undefined}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id={id ? `${id}-title` : undefined} ref={headingRef} tabIndex={headingRef ? -1 : undefined} className={clsx('text-title-sm font-semibold focus:outline-none', inBar && 'sr-only')}>{title}</h2>
          {desc && <div className="mt-1 text-sm text-muted">{desc}</div>}
        </div>
        {actions}
      </div>
      <div className="mt-1">{children}</div>
    </section>
  )
}

/** One setting as one row: the shared settings row (components/settings/SettingRow.tsx), kept importable from here. */
export { SettingRow } from '../../components/settings/SettingRow'
