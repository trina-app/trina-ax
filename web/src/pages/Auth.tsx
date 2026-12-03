// Sign-in, first-run setup (/setup#token=… or /setup?token=), invite acceptance (/invite/:token), the team invite link
// (/join#t=…) and the forced password change.
import clsx from 'clsx'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { APP_DOWNLOADS, PRODUCT } from '@mycel/shared'
import { GUEST_LIMIT, guestPlacePath, inviteDeadReason, inviteGuest, joinLineKey, type GuestPlaceView } from '../lib/guests'
import { type InviteInfo, type Locale, type Me, type PasswordResetInfo, type TeamLinkInfo } from '@mycel/shared/api'
import { api, API, errorText, isApiError } from '../lib/api'
import { formatDateTime } from '../lib/format'
import { browserLocale, loadLocale, LOCALES, storedLocale, storeLocale, translate, useLocale, useLocaleStore, useT, type MessageKey } from '../i18n'
import { removedFrom, removedHow, teamDefaultLocale, useMe, useSession } from '../store/session'
import { toast } from '../store/ui'
import { clientKind, desktop } from '../lib/desktop'
import { googleSignInInApp, mobileApp, phoneGoogleSignIn } from '../lib/mobile'
import { googleAuthorization } from '../lib/driveSignIn'
import { afterGoogleSignIn, appSecretHash, googleSignInWay, keepGoogleSignIn, newAppSecret, readGoogleCode, takeGoogleSignIn, type GoogleSignInWay } from '../lib/googleSignIn'
import { isTextField } from '../lib/viewport'
import { clearLocalData } from '../lib/localData'
import { forgetSetupToken, keptSetupToken, readSetupLink, rememberSetupSite, rememberSetupToken, setupSite, setupTeamOf } from '../lib/setupLink'
import { googleResultOf, keepGoogleSignUp, pendingGoogleSignUp } from '../lib/googleSignUp'
import { setAfterSetup } from '../lib/welcome'
import { afterSetupPath, pageOrigin } from '../lib/open-app'
import { appFirst, appFirstLine, autoTries, browserChosen, canAutoTry, desktopDownloadHref, LAUNCH_FRAME_MS, launchWay, rememberBrowser, takeAutoTry } from '../lib/join-open-app'
import { landingPath } from '../lib/tabs'
import { forgetJoinToken, getAppHref, openInAppHref, openInAppShown, setAfterJoin, tabJoinToken } from '../lib/team-link'
import { safeNext } from '../lib/nav'
import { platform } from '../lib/pwa'
import { copyInTap } from '../lib/copy-in-tap'
import { APP_LINKS } from '@mycel/shared/app-links'
import { SourceCodeLink } from '../components/SourceCodeLink'
import QrCode from '../components/QrCode'
import { RecoveryCodes } from '../components/RecoveryCodes'
import { Button, buttonClass, Field, IconButton, inputCls, TextAction } from '../components/ui'
import { LanguageSelect } from '../components/LanguageSelect'
import { isSignInPath } from '@mycel/shared/team-link'
import { teamAddressHost } from '../lib/team-address'
import { browserTimeZone } from '../lib/time-zones'
import { signedOutLine } from '../lib/signedOut'
import { DemoStart, useDemoInfo } from '../components/demo/Demo'
import { ReauthInput, useReauth } from './admin/common'
import { needsGoogleCheck } from '../lib/googleCheck'
import { FreeRoamStart } from '../components/demo/FreeRoam'
import { freeRoamSignInLocales } from '../lib/freeRoam'
import { useDemo, useFreeRoam } from '../store/demo'
import { GoogleButton } from '../components/GoogleButton'

/** The password rule's minimum (server: server/src/auth/passwords.ts, the same 8 everywhere). */
export const PASSWORD_MIN = 8

/**
 * A username with characters the server refuses (tab 5: the invite screen checks the rule while typing), so the hint
 * turns into an error at once instead of a browser bubble after pressing the button. Length is left to submit.
 */
export const usernameProblem = (v: string) => v.length > 0 && !/^[A-Za-z0-9._@-]*$/.test(v)

/** What is wrong with a username field on submit: empty, characters the server refuses, or not 2–64 characters. */
const usernameCheck = (v: string): MessageKey | null => {
  const u = v.trim()
  if (!u) return 'auth.required'
  return usernameProblem(u) || u.length < 2 || u.length > 64 ? 'auth.usernameHint' : null
}
const requiredCheck = (v: string): MessageKey | null => (v.trim() ? null : 'auth.required')

/**
 * The auth forms check their own fields (they use noValidate), so all errors show in one style under the field and in
 * the screen language, never as the browser's popup. `problems` lists the fields in screen order (the key is the
 * input's `name`). After a submit attempt each field with a problem shows its error; the error goes away as soon as the
 * field is correct. `check` gives the focus to the first field with a problem and says whether the form may be sent.
 */
function useFieldChecks<K extends string>(problems: Record<K, MessageKey | null>) {
  const t = useT()
  const [tried, setTried] = useState(false)
  const errorOf = (k: K) => {
    const key = problems[k]
    return tried && key ? t(key) : null
  }
  const check = (form: HTMLFormElement) => {
    const first = (Object.keys(problems) as K[]).find((k) => problems[k])
    if (!first) return true
    setTried(true)
    const el = form.elements.namedItem(first)
    if (el instanceof HTMLElement) el.focus()
    return false
  }
  return { errorOf, check }
}

/** The language switcher of the sign-in style screens. Before sign-in the pick is kept in this browser (sent with an
 * invite acceptance as the new account's language, saved to the account at sign-in when it has none); without one
 * the team default shows. Signed in (forced password change, reset link) it is the person's own language setting. */
export function LanguageSwitcher() {
  const t = useT()
  const locale = useLocale()
  const pick = useSession((s) => s.pickLocale)
  // a free-roam demo: only the instance's own language and English (lib/freeRoam.ts freeRoamSignInLocales)
  const freeRoam = useFreeRoam()
  // the instance's own language: the account's team, else GET /api/demo (the gate denies GET /api/setup, QA TC-6790)
  const demoOwn = useDemo((s) => s.info?.locale ?? null)
  const own = useMe()?.team.defaultLocale ?? demoOwn ?? teamDefaultLocale()
  return (
    <label className="mt-6 flex items-center justify-center gap-2 text-xs text-faint">
      {t('settings.language')}
      <LanguageSelect compact value={locale} testId="auth-locale" onChange={(l) => pick(l)} only={freeRoam ? freeRoamSignInLocales(own) : undefined} />
    </label>
  )
}

/** An invite page opens in the team's language (DECISIONS: no browser detection after first setup). When the visitor's
 * browser speaks another of our languages, and they have not picked one here, this one line offers it, in that language:
 * a tap shows the page in it and the pick goes with the account as its language (the same pick as the switcher below). */
export function BrowserLanguageOffer() {
  const locale = useLocale()
  const pick = useSession((s) => s.pickLocale)
  const mine = typeof navigator === 'undefined' ? null : browserLocale(navigator.languages?.length ? navigator.languages : [navigator.language])
  // the other language's words load on demand: the line shows once they are here, in that language
  const [loaded, setLoaded] = useState<Locale | null>(null)
  const wanted = mine && mine !== locale && !storedLocale() ? mine : null
  useEffect(() => {
    if (!wanted) return
    let live = true
    loadLocale(wanted).then(() => { if (live) setLoaded(wanted) }, () => {})
    return () => { live = false }
  }, [wanted])
  if (!mine || !wanted || loaded !== wanted) return null
  return (
    <p className="mb-4 text-center text-sm" lang={mine} data-testid="invite-browser-language">
      <button type="button" className="text-accent-text underline max-md:inline-flex max-md:min-h-11 max-md:items-center" onClick={() => pick(mine)}>
        {translate(mine, 'invite.browserLanguage', { language: LOCALES.find((l) => l.id === mine)?.label ?? mine })}
      </button>
    </p>
  )
}

/** The sign-in style screens. From 640px the form is a card in the middle of the screen; on a phone it has no frame
 * (the card's edge sat 16px from the screen's and only boxed the fields in once more) and it starts near the top, so
 * the button is in view and the keyboard does not push the page around. On a phone the page scrolls in its own box,
 * as high as what the keyboard leaves (#root's --app-h, lib/viewport.ts), so a form's button (SubmitBar) can stay on
 * that box's bottom edge, above the keyboard (QA TC-272). Inside the phone app the website's footer (the source code
 * link, the language select) is left out: the app's Settings › About has the source offer, and the language is the
 * person's or the team's. */
export function AuthFrame({ title, children, sub, switcher = true }: { title: string; children: ReactNode; sub?: ReactNode; switcher?: boolean }) {
  const inApp = !!mobileApp()
  const box = useFieldAboveBar()
  return (
    <div ref={box} className="flex min-h-full flex-col items-center justify-center bg-canvas px-4 py-10 max-sm:h-full max-sm:justify-start max-sm:overflow-y-auto max-sm:scroll-pb-28 max-sm:pt-[max(2.5rem,8vh)]" data-testid="auth-frame">
      <main className="w-full max-w-sm">
        <p className="mb-6 flex items-center justify-center gap-2 text-xl font-semibold tracking-tight max-sm:mb-8">
          <img src="/favicon.svg" alt="" aria-hidden className="size-7 rounded-lg dark:ring-1 dark:ring-line" />
          {PRODUCT.displayName}
        </p>
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-[var(--c-shadow)] max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:shadow-none">
          <h1 className={clsx('text-title font-semibold', sub ? 'mb-1' : 'mb-4')}>{title}</h1>
          {sub && <div className="mb-4 text-sm text-balance text-muted">{sub}</div>}
          {children}
        </div>
        <DesktopTeamLine />
        {switcher && !inApp && <LanguageSwitcher />}
        {!inApp && <SourceCodeLink className="mt-4 block text-center text-xs text-faint hover:text-muted" />}
      </main>
    </div>
  )
}

/** Under the sign-in title, in the phone app only: which team this is, by its address (audit 12-02 #44: only the app's
 * small grey footer said it). The address, not the team's name: the server tells an anonymous visitor no name (GET
 * /api/setup teamName, security review round 4), and the address is what the person typed or tapped to get here. */
function PhoneTeamLine({ host }: { host: string }) {
  const t = useT()
  return <span data-testid="login-team-host"><span className="sr-only">{t('system.address')}: </span><bdi className="font-medium text-ink">{host}</bdi></span>
}

/**
 * Under the sign-in card, in the desktop app only: the team address the app connected to and "Switch team", which opens
 * the app's own team screen (the remembered teams, Open, Remove from list, Back; DesktopBridge.openTeams). The app then
 * leaves out its strip above the page (DesktopBridge.hostLine), so the address is shown once, next to the form (owner
 * 2026-11-15). The address is the bridge's teamAddress, never location.host (over the office network the page is at the
 * office address). A plain browser has no team list: nothing. The phone app draws its own footer under the page (host
 * and "다른 팀에 연결"): nothing here either. A desktop app without hostLine keeps its strip: nothing here.
 */
function DesktopTeamLine() {
  const t = useT()
  const { pathname } = useLocation()
  const bridge = desktop()
  const shown = !!bridge?.hostLine && isSignInPath(pathname)
  const [host, setHost] = useState<string | null>(null)
  useEffect(() => {
    if (!shown || !bridge) return
    let live = true
    const take = (c: { teamAddress: string } | null) => {
      if (live) setHost(teamAddressHost(c?.teamAddress))
    }
    const off = bridge.connection.onChange(take)
    void bridge.connection.get().then(take, () => {})
    return () => {
      live = false
      off()
    }
  }, [shown, bridge])
  // said at once (not after the address arrives) and not taken back on leaving: the app keeps it for this team, so a
  // later sign-in page of the same team (a sign-out, a reload) opens without the strip jumping in and out
  useEffect(() => {
    if (shown) bridge?.hostLine?.(true)
  }, [shown, bridge])
  if (!shown || !host) return null
  return (
    <p className="mt-4 flex flex-wrap items-center justify-center gap-x-2 text-center text-xs text-muted" data-testid="auth-team-line">
      <span className="sr-only">{t('system.address')}: </span>
      <span className="min-w-0 truncate font-medium text-ink" data-testid="auth-team-host">{host}</span>
      <span aria-hidden>·</span>
      <TextAction onClick={() => bridge!.openTeams()} data-testid="auth-switch-team">{t('teamMenu.switch')}</TextAction>
    </p>
  )
}

/** On a phone, the field being typed in stays in sight above the button bar (SubmitBar) and the keyboard: when it gets
 * the focus, and when the keyboard opens and the box gets shorter (visualViewport's resize), the box scrolls it (with its
 * hint or error) into view, keeping the bar's height free under it (the box's scroll-padding-bottom). A computer's page does not scroll. */
function useFieldAboveBar() {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current
    const phone = window.matchMedia?.('(max-width: 639.98px)')
    if (!el || !phone) return
    const reveal = () => {
      const f = document.activeElement
      // the whole field (Field's box: its hint or error under it too), not only the input; a group (the password with
      // its note under it, outside the Field's box) as a whole
      if (phone.matches && isTextField(f) && el.contains(f)) (f.closest('[data-field-group]') ?? f.closest('[data-field]') ?? f).scrollIntoView?.({ block: 'nearest' })
    }
    // after the keyboard's own scrolling and the new --app-h have settled; a frame still waiting when the page goes is
    // dropped (it would read a document that may be gone)
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(reveal)
    }
    el.addEventListener('focusin', later)
    window.visualViewport?.addEventListener('resize', later)
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('focusin', later)
      window.visualViewport?.removeEventListener('resize', later)
    }
  }, [])
  return box
}

/** An error on screen: a text key of ours, or what the server said. Drawn in the language on screen: our own texts,
 * network errors and the server's default messages follow a language switch (errorText); a server's own sentence
 * ("Wrong username or password.") stays as it was said, so the error does not vanish. */
type Shown = { key: MessageKey } | { e: unknown }

function useSubmit() {
  const t = useT()
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState<Shown | null>(null)
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setShown(null)
    try {
      await fn()
    } catch (e) {
      setShown({ e })
    } finally {
      setBusy(false)
    }
  }
  const error = !shown ? null : 'key' in shown ? t(shown.key) : errorText(shown.e, locale, t('error.network'))
  return { busy, error, run, setError: (key: MessageKey) => setShown({ key }), setFailure: (e: unknown) => setShown({ e }) }
}

/**
 * Typing a new password once (invite, team link, setup) or twice (password change): the eye button shows what was
 * typed and Caps Lock is named, which catches a typo better than typing blind twice. `caps` goes on the password
 * inputs' onKeyDown and onKeyUp; the row goes under the last password field.
 */
export function usePasswordReveal() {
  const [show, setShow] = useState(false)
  const [capsOn, setCapsOn] = useState(false)
  const caps = (e: React.KeyboardEvent) => setCapsOn(e.getModifierState?.('CapsLock') ?? false)
  return { show, capsOn, caps, toggle: () => setShow((v) => !v) }
}

/** A password field with its eye button inside, at the field's right edge (before, the button had a row of its own
 * under the field, which pushed a phone's button under the keyboard: QA TC-272). `reveal` is shared by the fields of
 * one form, so one tap shows both of a password change; `eye` is false on the second of them (one button is enough). */
export function PasswordField({ label, hint, error, reveal, eyeTestId, eye = true, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> & { label: string; hint?: string; error?: string | null; reveal: ReturnType<typeof usePasswordReveal>; eyeTestId?: string; eye?: boolean; 'data-testid': string }) {
  const t = useT()
  const { show, caps, toggle } = reveal
  const name = show ? t('auth.hidePassword') : t('auth.showPassword')
  const button = eye ? (
    <IconButton label={name} aria-pressed={show} onClick={toggle} className="mr-0.5 max-md:mr-0" data-testid={eyeTestId}>
      {show ? <EyeOff size={16} /> : <Eye size={16} />}
    </IconButton>
  ) : undefined
  return (
    <Field label={label} hint={hint} error={error} aside={button}>
      <input {...props} className={clsx(inputCls, eye && 'pr-11')} type={show ? 'text' : 'password'} onKeyDown={caps} onKeyUp={caps} autoCapitalize="none" />
    </Field>
  )
}

/** The Caps Lock note under the last password field (empty while it is off); with `hint`, on the field's hint line
 * instead: the input names `hint.id` in aria-describedby, and the text is left empty while the field shows an error
 * (an error takes the hint's place, as in Field). */
function CapsLockNote({ reveal, hint }: { reveal: ReturnType<typeof usePasswordReveal>; hint?: { id: string; text: string } }) {
  const t = useT()
  const { capsOn } = reveal
  return (
    <p className={clsx('text-xs', (capsOn || hint) && 'mt-1')}>
      <span role="status" className="text-warn" data-testid="caps-lock">
        {capsOn ? t('auth.capsLock') : ''}
      </span>
      {hint && !capsOn && <span id={hint.id} className="text-faint">{hint.text}</span>}
    </p>
  )
}

/** A form's button with the error above it. On a phone it stays on the bottom edge of the page's box (AuthFrame) while
 * the form runs on below it, so it is above the keyboard while a field is being typed in. `plain`: just the children (the
 * password change inside Settings, not a sign-in style page). */
function SubmitBar({ children, plain }: { children: ReactNode; plain?: boolean }) {
  if (plain) return <>{children}</>
  return <div className="space-y-3 bg-canvas max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:px-4 max-sm:py-2" data-testid="auth-submit-bar">{children}</div>
}

/** The details of an invite or a team link did not load (no connection, a server error): why, and a way to try again;
 * never "the link is wrong" (QA TC-171 for the team link, 11-11 for the personal invite). */
function LoadFailed({ e, onRetry }: { e: unknown; onRetry: () => void }) {
  const t = useT()
  const locale = useLocale()
  return (
    <>
      <p role="alert" className="text-sm text-danger" data-testid="join-load-error">{errorText(e, locale, t('error.network'))}</p>
      <Button variant="primary" className="mt-4 w-full" onClick={onRetry} data-testid="join-retry">
        {t('common.retry')}
      </Button>
    </>
  )
}

/** A group of fields under a quiet heading and a hairline (the setup form: the team, then the owner's own account). */
function FormSection({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return (
    <fieldset className="min-w-0" data-testid={testId}>
      <legend className="mb-3 w-full">
        <span className="flex items-center gap-3 text-xs font-medium text-muted">
          {title}
          <span className="h-px flex-1 bg-line" aria-hidden />
        </span>
      </legend>
      <div className="space-y-3">{children}</div>
    </fieldset>
  )
}

/** The team name (and language) the hosted service set at sign-up, as plain text: nothing to type or change here.
 * The owner renames the team later in Settings > Team, and anyone can pick their own language there. */
function FixedTeam({ name, lang }: { name: string; lang: Locale | null }) {
  const t = useT()
  const label = lang ? LOCALES.find((l) => l.id === lang)?.label ?? lang : null
  return (
    <div data-testid="setup-team-fixed">
      <dl className="divide-y divide-line rounded-lg border border-line text-sm">
        <div className="flex items-baseline justify-between gap-4 px-3 py-2.5">
          <dt className="shrink-0 text-muted">{t('setup.teamName')}</dt>
          <dd className="min-w-0 truncate text-right font-medium text-ink" data-testid="setup-team-name" title={name}>{name}</dd>
        </div>
        {label && (
          <div className="flex items-baseline justify-between gap-4 px-3 py-2.5">
            <dt className="shrink-0 text-muted">{t('setup.teamLocale')}</dt>
            <dd className="min-w-0 truncate text-right font-medium text-ink" data-testid="setup-team-lang" lang={lang ?? undefined}>{label}</dd>
          </div>
        )}
      </dl>
      <p className="mt-1.5 text-xs text-muted">{t('setup.fixedHint')}</p>
    </div>
  )
}

/** The forgot-password line under Sign in. A hosted team (GET /api/setup ownerRecoveryUrl): its owner also gets a link to
 * the hosting console's recovery page, which matches `?team=` (this page's own host, added here: the server never sends
 * it) against the signed-in account's own teams. A plain new-tab link: the desktop shell sends it to the system browser
 * (setWindowOpenHandler), the phone app to its in-app browser (onOpenWindow); never lib/mobile openExternal, which
 * opens only Google sign-in. */
function ForgotLine({ url }: { url?: string }) {
  const t = useT()
  // https only (the API schema says so too): never a javascript: or plain-http href, whatever the answer held
  if (!url || !url.startsWith('https://')) return <p className="text-center text-xs text-faint">{t('auth.forgot')}</p>
  return (
    <div className="text-center text-xs text-faint" data-testid="login-forgot-hosted">
      <p>{t('auth.forgotHosted')}</p>
      <a href={`${url}?team=${encodeURIComponent(location.host)}`} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-accent-text underline max-md:inline-flex max-md:min-h-11 max-md:items-center" data-testid="login-owner-recovery">
        {t('auth.ownerRecovery')}
      </a>
    </div>
  )
}

/** Why a Google return came back to the sign-in page (?google=<reason>, server/src/auth/google-login.ts) */
const GOOGLE_RESULT: Record<string, MessageKey> = {
  not_connected: 'auth.google.not_connected', no_owner: 'auth.google.no_owner', account_off: 'auth.google.account_off', password_first: 'auth.google.password_first',
  cancelled: 'auth.google.cancelled', expired: 'auth.google.expired', failed: 'auth.google.failed',
  // a sign-up's return (server/src/auth/google-signup.ts): the setup, invite and team link pages
  username_taken: 'auth.google.username_taken', gone: 'auth.google.gone', full: 'auth.google.full',
  // the team's Google Workspace domains only (Admin › Sign-in methods; Google's `hd`)
  wrong_domain: 'auth.google.wrong_domain',
}

/** "or" between the Google button (on top) and the password form under it */
function OrLine() {
  const t = useT()
  return (
    <div className="flex items-center gap-3 text-xs text-faint" aria-hidden data-testid="auth-or">
      <span className="h-px flex-1 bg-line" />
      {t('auth.or')}
      <span className="h-px flex-1 bg-line" />
    </div>
  )
}

/** "Sign up with Google" / "Continue with Google" above a sign-up form (server/src/auth/google-signup.ts), then "or": a
 * plain browser only, where the server's info says so (googleSignUp). Google opens in this window; its return comes back
 * signed in, or to this page with ?google=<result> (lib/googleSignUp.ts keeps what the page needs to try again). */
function GoogleSignUpButton({ label, hint, busy, onClick, testId }: { label: string; hint: string; busy: boolean; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; testId: string }) {
  return (
    <div className="space-y-3">
      <GoogleButton busy={busy} onClick={onClick} data-testid={testId}>
        {label}
      </GoogleButton>
      <p className="text-center text-xs text-muted">{hint}</p>
      <OrLine />
    </div>
  )
}

/** The line a sign-up page shows when Google's return came back to it (?google=<result>), in words; null otherwise. */
function GoogleBackLine({ text, testId }: { text: string | null; testId: string }) {
  if (!text) return null
  return (
    <p role="alert" className="text-sm text-danger" data-testid={testId}>
      {text}
    </p>
  )
}

/** "Sign in with Google" above the form, then "or", in the way this client can (lib/googleSignIn.ts googleSignInWay).
 * - A browser (GET /api/setup googleSignIn: this server has a Google client and Google comes back to this address):
 *   Google's page opens in this window; the server signs in on the way back and opens `next`.
 * - The desktop app (googleAppSignIn and its bridge flag): Google opens in the system browser (Google refuses the app's
 *   own window); its return hands the app a one-time code, which the app opens here as /login/google (GoogleReturn).
 * - The phone app (googleAppSignIn and google-signin-v1): Google in the phone's auth session, whose return address
 *   carries the code; this page redeems it at once, so the session lands in the app.
 * The apps' flow is bound to a secret this page keeps (sessionStorage); the server gets only its hash. */
function GoogleSignIn({ next, way, onResult }: { next: string | null; way: GoogleSignInWay; onResult: (key: MessageKey | null) => void }) {
  const t = useT()
  const locale = useLocale()
  const signedIn = useSession((s) => s.signedIn)
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const go = async () => {
    setBusy(true)
    onResult(null)
    try {
      if (way === 'web') {
        const r = await api.call(API.startGoogleSignIn, { body: next ? { next } : {} })
        window.location.assign(r.url)
        return
      }
      const secret = newAppSecret()
      // the desktop app reloads this window with the code (GoogleReturn): the secret waits in this tab; the phone app
      // answers this very page, which keeps it here
      if (way === 'desktop') keepGoogleSignIn({ secret, client: way, next, at: Date.now() })
      const r = await api.call(API.startGoogleSignIn, { body: { client: way, appSecretHash: await appSecretHash(secret), ...(next ? { next } : {}) } })
      const url = googleAuthorization(r.url)
      if (way === 'desktop') {
        // the desktop's window handler sends it to the system browser (desktop/src/main/security.ts); the code comes
        // back as a link the app opens here (/login/google)
        window.open(url, '_blank')
        setWaiting(true)
        setBusy(false)
        return
      }
      const answer = await googleSignInInApp(url)
      if (!answer) { setBusy(false); return }
      if ('error' in answer) {
        setBusy(false)
        onResult(answer.error === 'not_connected' ? 'auth.google.not_connected_app' : GOOGLE_RESULT[answer.error] ?? 'auth.google.failed')
        return
      }
      const done = await api.call(API.redeemGoogleSignIn, { body: { code: answer.code, appSecret: secret, client: 'mobile', tokenMode: 'cookie' } })
      navigate(afterGoogleSignIn(next), { replace: true })
      signedIn(done.me, { adoptPick: true })
    } catch (e) {
      setBusy(false)
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    }
  }
  return (
    <div className="space-y-4">
      <GoogleButton busy={busy} onClick={() => void go()} data-testid="login-google" data-way={way}>
        {t('auth.googleSignIn')}
      </GoogleButton>
      {waiting && (
        <p role="status" className="text-sm text-muted" data-testid="login-google-browser">
          {t('auth.google.inBrowser')}
        </p>
      )}
      <OrLine />
    </div>
  )
}

/** /login/google#code=<code>: the desktop app opens this in the team's window with the code from Google's return
 * (desktop/src/common/address.ts googleSignInCode). The code leaves the address at once; the secret this tab kept at the
 * start (GoogleSignIn) redeems it, so the session cookie lands in this window. Opened anywhere else (a browser, another
 * window, after a restart) there is no secret: nothing is sent, and it says to start again in the app. */
let takenGoogle: { code: string | null } | null = null
function takeGoogleCodeOnce(): string | null {
  if (!takenGoogle) {
    takenGoogle = { code: readGoogleCode(window.location.hash) }
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  }
  return takenGoogle.code
}
/** One redeem per code, whatever re-renders or remounts (the session switch remounts the page). */
let redeemingGoogle: { code: string; result: Promise<{ me: Me; next: string | null } | null> } | null = null
function redeemGoogleOnce(code: string) {
  if (redeemingGoogle?.code !== code) {
    const kept = takeGoogleSignIn('desktop')
    redeemingGoogle = { code, result: kept ? api.call(API.redeemGoogleSignIn, { body: { code, appSecret: kept.secret, client: 'desktop', tokenMode: 'cookie' } }).then((r) => ({ me: r.me, next: kept.next })) : Promise.resolve(null) }
  }
  return redeemingGoogle.result
}

export function GoogleReturn() {
  const t = useT()
  const locale = useLocale()
  const signedIn = useSession((s) => s.signedIn)
  const navigate = useNavigate()
  const [code] = useState(takeGoogleCodeOnce)
  const inApp = clientKind() === 'desktop'
  const [state, setState] = useState<{ s: 'working' } | { s: 'lost' } | { s: 'gone'; text: string } | { s: 'other'; text: string } | { s: 'error'; text: string }>(() => (code && inApp ? { s: 'working' } : { s: 'lost' }))
  useEffect(() => {
    // a newer link while this page is open (the app loads the same page with a new fragment, which is no new page
    // load): start again from it
    const onHash = () => { if (readGoogleCode(window.location.hash)) window.location.reload() }
    window.addEventListener('hashchange', onHash)
    if (!code || !inApp) return () => window.removeEventListener('hashchange', onHash)
    let live = true
    redeemGoogleOnce(code).then(
      (r) => {
        if (!live) return
        if (!r) return setState({ s: 'lost' })
        // the sign-in page with ?next=: the router lands where a password sign-in does
        navigate(afterGoogleSignIn(r.next), { replace: true })
        signedIn(r.me, { adoptPick: true })
      },
      (e) => {
        if (!live) return
        const text = errorText(e, locale, t('error.network'))
        // 409: this app is signed in as someone else on this team; the code never replaces that
        setState(isApiError(e) && e.status === 410 ? { s: 'gone', text } : isApiError(e) && e.status === 409 ? { s: 'other', text } : { s: 'error', text })
      },
    )
    return () => { live = false; window.removeEventListener('hashchange', onHash) }
    // once per page load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (state.s === 'working')
    return (
      <AuthFrame title={t('auth.google.working')} switcher={false}>
        <Loader2 size={20} className="animate-spin text-muted" aria-hidden />
      </AuthFrame>
    )
  const title = state.s === 'lost' ? t('auth.google.lostTitle') : state.s === 'gone' ? t('auth.google.goneTitle') : state.s === 'other' ? t('appSignIn.otherTitle') : t('auth.google.failed')
  return (
    <AuthFrame title={title} sub={state.s === 'lost' ? t('auth.google.lost') : state.text} switcher={false}>
      <Button variant="primary" className="w-full" onClick={() => navigate(state.s === 'other' ? '/' : '/login', { replace: true })} data-testid="google-return-back">
        {state.s === 'other' ? t('appSignIn.continue') : t('auth.google.signIn')}
      </Button>
    </AuthFrame>
  )
}

export function Login() {
  const t = useT()
  const signedIn = useSession((s) => s.signedIn)
  const status = useSession((s) => s.status)
  const navigate = useNavigate()
  const location = useLocation()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const reveal = usePasswordReveal()
  const phoneHost = mobileApp() && typeof window !== 'undefined' ? window.location.host || null : null
  const { busy, error, run } = useSubmit()
  const { errorOf, check } = useFieldChecks({ username: requiredCheck(username), password: password ? null : 'auth.required' })
  const reason = status.kind === 'signed-out' ? status.reason : undefined
  // a removed guest (store/session.ts): now, or on a later visit from this browser. (A removed member's 'removed' has no
  // team: the browser's guest memory is cleared at every sign-in, so it is never an earlier guest's; their line is below)
  const removedTeam = reason === 'removed' || reason === 'left' ? (status.kind === 'signed-out' && status.team) || removedFrom() : !reason ? removedFrom() : null
  // a guest who left their place themselves is told they left, not that they are "no longer in" it (guest walkthrough S5)
  const left = !!removedTeam && (reason === 'left' || (!reason && removedHow() === 'left'))
  // otherwise the line for why this page opened; a removed member gets "no longer a member" (TC-1974)
  const line = signedOutLine(reason)
  // a demo server (`bun run demo:company`): one action, start as the new hire; the usual form is one link away
  const { info: demo } = useDemoInfo()
  const [form, setForm] = useState(false)
  // a Google sign-in that came back here: why, in words, until the next try; or one the phone app's auth session ended
  const [appGoogleResult, setAppGoogleResult] = useState<MessageKey | null>(null)
  const googleResult = appGoogleResult ?? GOOGLE_RESULT[new URLSearchParams(location.search).get('google') ?? '']
  const googleWay = status.kind === 'signed-out' ? googleSignInWay({ client: clientKind(), googleSignIn: !!status.googleSignIn, googleAppSignIn: !!status.googleAppSignIn, desktopBridge: desktop()?.googleSignIn, phone: phoneGoogleSignIn() }) : null
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!check(e.currentTarget)) return
    void run(async () => {
      const r = await api.call(API.login, { body: { username: username.trim(), password, client: clientKind(), tokenMode: 'cookie' } })
      signedIn(r.me, { adoptPick: true })
      // the router sends a signed-in person on /login to ?next= (App.tsx AfterSignIn), or to /password, which keeps
      // ?next= for after the new password (a Slack or connector link opened with a temporary password)
      const next = safeNext(location.search)
      if (r.me.user.mustChangePassword) navigate(`/password${next ? `?next=${encodeURIComponent(next)}` : ''}`, { replace: true })
    })
  }
  // a free-roam demo: only "Continue as Mina" (demo-gate signs in; the form is refused on such a server)
  if (demo?.kind === 'freeRoam') {
    return (
      <AuthFrame title={t('demo.signIn.title', { company: demo.company })}>
        <FreeRoamStart info={demo} />
      </AuthFrame>
    )
  }
  if (demo && !form) {
    return (
      <AuthFrame title={t('demo.signIn.title', { company: demo.company })}>
        <DemoStart info={demo} onOtherAccount={() => setForm(true)} />
      </AuthFrame>
    )
  }
  return (
    <AuthFrame title={removedTeam ? t(left ? 'auth.guestLeftTitle' : 'auth.guestRemovedTitle', { team: removedTeam }) : t('auth.signIn')} sub={removedTeam ? <span data-testid="login-removed" data-left={left || undefined}>{t(left ? 'auth.guestLeft' : 'auth.guestRemoved')}</span> : line ? t(line) : phoneHost ? <PhoneTeamLine host={phoneHost} /> : undefined}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {googleResult && !error && (
          <p role="alert" className="text-sm text-danger" data-testid="login-google-result">
            {t(googleResult)}
          </p>
        )}
        {/* a team with no owner account yet (a desktop-made team whose setup page expired): inside an app that can, the
            app gets a new setup link with its own sign-in (docs/decisions/20261128-owner-claim-recovery.md) */}
        {googleResult === 'auth.google.no_owner' && !error && typeof desktop()?.finishTeamSetup === 'function' && (
          <Button type="button" variant="primary" className="w-full" onClick={() => desktop()!.finishTeamSetup!()} data-testid="login-new-setup-link">
            {t('appSetup.newLink')}
          </Button>
        )}
        {googleWay && <GoogleSignIn next={safeNext(location.search)} way={googleWay} onResult={setAppGoogleResult} />}
        <Field label={t('auth.usernameOrEmail')} error={errorOf('username')}>

          <input className={inputCls} name="username" autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required data-testid="login-username" />
        </Field>
        {/* the eye shows what was typed (audit 12-02 #44: a phone keyboard hides typos) */}
        <PasswordField label={t('auth.password')} error={errorOf('password')} reveal={reveal} eyeTestId="login-password-eye" name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required data-testid="login-password" />
        <SubmitBar>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" className="w-full" busy={busy} data-testid="login-submit">
            {t('auth.signIn')}
          </Button>
        </SubmitBar>
        {!removedTeam && <ForgotLine url={status.kind === 'signed-out' ? status.ownerRecoveryUrl : undefined} />}
      </form>
    </AuthFrame>
  )
}

export function Setup() {
  const t = useT()
  const locale = useLocale()
  const setLocale = useLocaleStore((s) => s.setLocale)
  const signedIn = useSession((s) => s.signedIn)
  const navigate = useNavigate()
  // the link from the account console (#token=…&team=…&lang=…&site=…) or the installer (?token=…), read once
  const [link] = useState(() => readSetupLink(window.location))
  // after a reload the token is no longer in the address: the one this tab's link carried (lib/setupLink.ts)
  const [linkToken] = useState(() => link.token ?? keptSetupToken())
  // the hosted service named the team (and its language) at sign-up: shown as set, never asked or changed again here
  // (owner 2026-11-20). An installer link, or no link, asks for them as before.
  const [fixed] = useState(() => (linkToken ? setupTeamOf(link) : null))
  const fixedLang = fixed?.lang ?? null
  const [form, setForm] = useState({ setupToken: linkToken ?? '', teamName: fixed?.team ?? '', name: '', username: '', password: '' })
  const reveal = usePasswordReveal()
  const passwordHintId = useId()
  const { busy, error, run, setError } = useSubmit()
  useEffect(() => {
    // the token leaves the address bar (history, screenshots) as soon as it is in the form
    if (link.cleanUrl) window.history.replaceState(window.history.state, '', link.cleanUrl)
    // the language the team signed up with; else, with none picked in this browser yet, the browser's own
    const startLang = link.lang ?? fixedLang
    if (startLang && !storedLocale()) { if (startLang !== locale) setLocale(startLang); return }
    if (storedLocale()) return
    const l = browserLocale(typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language])
    if (l && l !== locale) setLocale(l)
  }, []) // once, on arrival
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const { errorOf: formErrorOf, check } = useFieldChecks({
    setupToken: linkToken ? null : requiredCheck(form.setupToken),
    teamName: fixed ? null : requiredCheck(form.teamName),
    name: requiredCheck(form.name),
    username: usernameCheck(form.username),
    password: form.password ? null : 'auth.required',
  })
  // Sign up with Google (server/src/auth/google-signup.ts): only the team's part of the form; the owner's name and username
  // come from Google, and there is no password
  const google = useFieldChecks({ setupToken: linkToken ? null : requiredCheck(form.setupToken), teamName: fixed ? null : requiredCheck(form.teamName) })
  const errorOf = (k: 'setupToken' | 'teamName' | 'name' | 'username' | 'password') => formErrorOf(k) ?? (k === 'setupToken' || k === 'teamName' ? google.errorOf(k) : null)
  const googleOffered = useSession((s) => s.status.kind === 'setup' && !!s.status.googleSignUp) && clientKind() === 'web'
  const [toGoogle, setToGoogle] = useState(false)
  // back from Google without a team (?google=<result>): why, until the next try
  const [googleBack] = useState(() => googleResultOf(window.location.search))
  const googleLine = googleBack ? t(googleBack === 'gone' ? 'setup.google.gone' : GOOGLE_RESULT[googleBack] ?? 'auth.google.failed') : null
  const startGoogle = (e: React.MouseEvent<HTMLButtonElement>) => {
    const formEl = e.currentTarget.form
    if (formEl && !google.check(formEl)) return
    void run(async () => {
      const timeZone = browserTimeZone()
      const token = form.setupToken.trim()
      // the link's website, or (back from Google to try again) the one this tab kept from it
      const site = link.site ?? setupSite()
      const r = await api.call(API.startGoogleSetup, { body: { setupToken: token, teamName: (fixed?.team ?? form.teamName).trim(), locale: fixedLang ?? locale, ...(timeZone ? { timeZone } : {}), ...(site ? { site } : {}), next: afterSetupPath({ platform: platform(), client: clientKind(), origin: pageOrigin() }) } })
      // the way back without a team keeps the token and the team for this tab (a link's are kept already)
      rememberSetupToken(token, fixed)
      rememberSetupSite(site)
      keepGoogleSignUp({ page: 'setup' })
      setToGoogle(true)
      window.location.assign(r.url)
    })
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!check(e.currentTarget)) return
    if ([...form.password].length < PASSWORD_MIN) return setError('auth.passwordRule')
    void run(async () => {
      // the team's time zone starts as this browser's (Admin > Settings changes it)
      const timeZone = browserTimeZone()
      const r = await api.call(API.setup, { body: { setupToken: form.setupToken.trim(), teamName: (fixed?.team ?? form.teamName).trim(), locale: fixedLang ?? locale, ...(timeZone ? { timeZone } : {}), owner: { username: form.username.trim(), name: form.name.trim(), password: form.password }, ...(link.site ? { site: link.site } : {}), client: clientKind() } })
      // the company website from the link: the server keeps it with the welcome steps (the desktop app reads it there);
      // this tab keeps a copy for an older server that does not
      rememberSetupSite(link.site)
      forgetSetupToken()
      // then the welcome steps (pages/Welcome.tsx), or first, in a Mac or Windows browser, the offer to continue in the
      // desktop app (pages/OpenApp.tsx; lib/open-app.ts): set before the session switch re-renders /setup (App.tsx AfterSetup)
      const next = afterSetupPath({ platform: platform(), client: clientKind(), origin: pageOrigin() })
      setAfterSetup(next)
      // with the team language set at sign-up, a language picked under the card is this owner's own (not the team's)
      signedIn(r.me, fixedLang ? { adoptPick: true } : undefined)
      navigate(next, { replace: true })
    })
  }
  return (
    // the "Team language" field below is this screen's language switcher too (one picker, not two); with the language
    // set at sign-up, the usual switcher under the card changes only this screen. Two groups under quiet headings, so it
    // is plain where the team ends and the owner's own account begins.
    <AuthFrame title={t(fixed ? 'setup.titleHosted' : 'setup.title')} sub={t(fixed ? 'setup.subHosted' : 'setup.sub')} switcher={!!fixedLang}>
      <form onSubmit={submit} noValidate className="space-y-6">
        {!error && <GoogleBackLine text={googleLine} testId="setup-google-result" />}
        <FormSection title={t('setup.section.team')} testId="setup-section-team">
          {!linkToken && (
            <Field label={t('setup.token')} hint={t('setup.tokenHint')} error={errorOf('setupToken')}>
              <input className={inputCls} name="setupToken" value={form.setupToken} onChange={set('setupToken')} required autoComplete="off" />
            </Field>
          )}
          {fixed ? (
            <FixedTeam name={fixed.team} lang={fixedLang} />
          ) : (
            <Field label={t('setup.teamName')} error={errorOf('teamName')}>
              <input className={inputCls} name="teamName" value={form.teamName} onChange={set('teamName')} required maxLength={100} data-testid="setup-team" />
            </Field>
          )}
          {!fixedLang && (
            <Field label={t('setup.teamLocale')} hint={t('setup.teamLocaleHint')}>
              {/* the team language is the language on screen: picking one here switches this page too */}
              <LanguageSelect value={locale} testId="setup-locale" onChange={(l) => { storeLocale(l); setLocale(l) }} />
            </Field>
          )}
        </FormSection>
        {/* Google first, then "or" and the owner's password account: Google needs only the team part above */}
        {googleOffered && <GoogleSignUpButton label={t('setup.google')} hint={t('setup.googleHint')} busy={busy || toGoogle} onClick={startGoogle} testId="setup-google" />}
        <FormSection title={t('setup.section.owner')} testId="setup-section-owner">
          <Field label={t('setup.name')} error={errorOf('name')}>
            <input className={inputCls} name="name" value={form.name} onChange={set('name')} required autoComplete="name" maxLength={100} data-testid="setup-name" />
          </Field>
          <Field label={t('auth.username')} hint={t('auth.usernameHint')} error={errorOf('username') ?? (usernameProblem(form.username) ? t('auth.usernameHint') : null)}>
            <input className={inputCls} name="username" value={form.username} onChange={set('username')} required autoComplete="username" autoCapitalize="none" pattern="[A-Za-z0-9._@\-]{2,64}" data-testid="setup-username" />
          </Field>
          {/* one password field, as when joining: the eye button shows what was typed (no second field to type blind) */}
          <div data-field-group>
            <PasswordField label={t('auth.password')} error={errorOf('password')} reveal={reveal} eyeTestId="setup-password-show" name="password" value={form.password} onChange={set('password')} required autoComplete="new-password" aria-describedby={passwordHintId} data-testid="setup-password" />
            <CapsLockNote reveal={reveal} hint={{ id: passwordHintId, text: errorOf('password') ? '' : t('setup.passwordHint') }} />
          </div>
        </FormSection>
        <SubmitBar>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" className="w-full" busy={busy} data-testid="setup-submit">
            {t(fixed ? 'setup.createHosted' : 'setup.create')}
          </Button>
        </SubmitBar>
      </form>
    </AuthFrame>
  )
}

export interface JoinValues { name: string; username: string; password: string }

/**
 * The new-account form of an invite and of the team invite link: name, username, password. No second password field:
 * the eye button inside the field shows what was typed (PasswordField; the setup form has the same).
 * The same rules as before: the username rule while typing, the length before sending, the server's words after.
 */
export function JoinForm({ submitLabel, busy, error, onSubmit, onTooShort, initialName, initialUsername, google, notice }: { submitLabel: string; busy: boolean; error: string | null; onSubmit: (v: JoinValues) => void; onTooShort: () => void
  /** the Name field's start (a guest invite: the name the inviter typed, InviteInfo.guestName; back from Google: what
   * the person typed before) */
  initialName?: string
  /** the Username field's start (back from Google: what the person typed before, to change when it was taken) */
  initialUsername?: string
  /** "Continue with Google" above the form (server/src/auth/google-signup.ts): nothing to type first; the name comes from
   * Google and the server picks the username from the Google address (the person can change both in Profile) */
  google?: { busy: boolean; onStart: () => void }
  /** why Google's return came back to this page (?google=<result>), in words */
  notice?: string | null }) {
  const t = useT()
  const [form, setForm] = useState({ name: initialName?.slice(0, 100) ?? '', username: initialUsername?.slice(0, 64) ?? '', password: '' })
  const reveal = usePasswordReveal()
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))
  // the form checks its own fields (noValidate): errors under the field in the screen language, never a browser popup
  const { errorOf, check } = useFieldChecks({ name: requiredCheck(form.name), username: usernameCheck(form.username), password: form.password ? null : 'auth.required' })
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!check(e.currentTarget)) return
    if ([...form.password].length < PASSWORD_MIN) return onTooShort()
    onSubmit({ name: form.name.trim(), username: form.username.trim(), password: form.password })
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-3" data-testid="join-form">
      {!error && <GoogleBackLine text={notice ?? null} testId="join-google-result" />}
      {google && <GoogleSignUpButton label={t('invite.google')} hint={t('invite.googleHint')} busy={google.busy} onClick={() => google.onStart()} testId="join-google" />}
      <Field label={t('auth.name')} error={errorOf('name')}>
        <input className={inputCls} name="name" value={form.name} onChange={set('name')} required autoComplete="name" maxLength={100} data-testid="invite-name" />
      </Field>
      <Field label={t('auth.username')} hint={t('auth.usernameHint')} error={errorOf('username') ?? (usernameProblem(form.username) ? t('auth.usernameHint') : null)}>
        <input className={inputCls} name="username" value={form.username} onChange={set('username')} required autoComplete="username" autoCapitalize="none" pattern="[A-Za-z0-9._@\-]{2,64}" data-testid="invite-username" />
      </Field>
      <PasswordField label={t('auth.password')} hint={t('auth.passwordRule')} error={errorOf('password')} reveal={reveal} eyeTestId="invite-password-show" name="password" value={form.password} onChange={set('password')} required autoComplete="new-password" data-testid="invite-password" />
      <CapsLockNote reveal={reveal} />
      <SubmitBar>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" className="w-full" busy={busy} data-testid="invite-submit">
          {submitLabel}
        </Button>
      </SubmitBar>
    </form>
  )
}

/**
 * A used, expired or unknown invite or team link: the person may well have joined with it already (the link worked
 * once, then they opened it again from the chat), so the page leads to signing in, with a real button.
 */
function SignInInstead() {
  const t = useT()
  const navigate = useNavigate()
  return (
    <>
      <p className="mt-3 text-sm text-ink">{t('auth.alreadyJoined')}</p>
      <Button variant="primary" className="mt-4 w-full" onClick={() => navigate('/login')} data-testid="invalid-signin">
        {t('auth.signIn')}
      </Button>
    </>
  )
}

/** "앱에서 열기": the same join page in the desktop or phone app (its screen ④ asks first). Web browsers on the apps'
 * systems only. On Android, without the app, Chrome opens the "Get the app" address instead. */
function OpenInApp({ path }: { path: string }) {
  const t = useT()
  const href = openInAppHref({ scheme: PRODUCT.linkScheme, origin: pageOrigin(), path, platform: platform(), androidPackage: APP_LINKS.androidPackage, androidFallback: getAppHref('android', clientKind(), APP_DOWNLOADS) })
  if (!openInAppShown(clientKind(), href)) return null
  return (
    <p className="mt-2 text-center text-sm">
      <a href={href} className="text-accent-text underline max-md:inline-flex max-md:min-h-11 max-md:items-center" data-testid="open-in-app">
        {t('auth.openInApp')}
      </a>
    </p>
  )
}

/**
 * Both join pages (docs/DECISIONS.md "Get the app"). In a phone's web browser the link landed here because the app is
 * not installed (with it, the link opens the app), so the page leads with one button that copies this invite or team
 * link and goes to the App Store (or Android's download page), and says to paste the link on the app's first screen
 * (its one box takes an invite link, a team link or an address). The copy happens only on that tap, never on load, and
 * nothing else carries the token into the new app (no fingerprint; the app never reads the clipboard by itself). The
 * form stays behind "Continue in the browser". A computer's web browser leads with the desktop app for a member
 * (AppFirst; docs/decisions/20261125-invite-open-app-first.md); a guest there, and our own apps, get the form as before.
 */
function JoinChoices({ path, children, lean = false, browser = false }: { path: string; children: ReactNode
  /** a guest invite: no "Already joined? Sign in" and no "Open in the app" under the form (someone from outside the team
   * has neither an account here nor the app; a used link leads to signing in anyway) */
  lean?: boolean
  /** the form at once (back from Google, ?google=<result>: the person chose the browser already) */
  browser?: boolean }) {
  const t = useT()
  const [web, setWeb] = useState(browser)
  // a computer's web browser leads with the desktop app (docs/decisions/20261125-invite-open-app-first.md), the same
  // link as "앱에서 열기"; decided once per page, so the page never flips while it is open
  const [app] = useState(() => {
    const href = openInAppHref({ scheme: PRODUCT.linkScheme, origin: pageOrigin(), path, platform: platform(), androidPackage: APP_LINKS.androidPackage })
    const on = appFirst({ platform: platform(), client: clientKind(), origin: pageOrigin(), guest: lean, browserChosen: browserChosen(localStore()), googleBack: browser, href })
    return on ? href : null
  })
  // after a tap whose copy was not certain at once: the page stays ('checking'), then says it copied, or shows the
  // link to copy by hand ('failed'); both offer the store as a plain link
  const [manual, setManual] = useState<null | 'checking' | 'copied' | 'failed'>(null)
  const store = getAppHref(platform(), clientKind(), APP_DOWNLOADS)
  if (app && !web) return <AppFirst href={app} onBrowser={() => { rememberBrowser(localStore()); setWeb(true) }} />
  if (!store || web)
    return (
      <>
        {children}
        {!lean && <HaveAccount />}
        {!lean && <OpenInApp path={path} />}
      </>
    )
  // this page's own link (the team link's token from memory: the address bar no longer has it), for the person's own
  // paste in the app; the store address stays the fixed one, with nothing of it
  const link = window.location.origin + path
  const onAndroid = platform() === 'android'
  const copied = () => {
    setManual('copied')
    toast({ level: 'success', text: t('rooms.menu.linkCopied') })
  }
  // the copy runs inside the tap; when it worked, the tap's own navigation to the store goes ahead (no scripted
  // navigation after an await: Safari and iOS web views treat those differently). When it did not, the page stays,
  // so nobody installs with nothing to paste
  const tap = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const r = copyInTap(link, { doc: document, clipboard: navigator.clipboard })
    if (r.now) {
      toast({ level: 'success', text: t('rooms.menu.linkCopied') })
      return
    }
    e.preventDefault()
    setManual('checking')
    void (r.later ?? Promise.resolve(false)).then((ok) => (ok ? copied() : setManual('failed')))
  }
  const copyAgain = () => {
    const r = copyInTap(link, { doc: document, clipboard: navigator.clipboard })
    if (r.now) return copied()
    void r.later?.then((ok) => ok && copied())
  }
  // the store this button opens: the App Store, Google Play, or (a build without a Play listing) the download page
  const goLabel = t(!onAndroid ? 'auth.goAppStore' : APP_DOWNLOADS.android && store === APP_DOWNLOADS.android ? 'auth.goGooglePlay' : 'auth.goDownloadPage')
  // a guest (`lean`) is from outside the team and usually joins once, for one room or project: the browser is the main
  // way, the app a plain link under it (guest walkthrough S9)
  const browserButton = (
    <button type="button" className={lean ? PRIMARY_LINK_CLS : 'text-accent-text underline max-md:inline-flex max-md:min-h-11 max-md:items-center'} onClick={() => setWeb(true)} data-testid="get-app-web">
      {t('auth.continueInBrowser')}
    </button>
  )
  return (
    <div data-testid="get-app" data-guest={lean || undefined}>
      {lean && browserButton}
      <a
        href={store}
        rel="noreferrer noopener"
        onClick={tap}
        className={lean ? 'mt-4 flex justify-center text-center text-sm text-accent-text underline max-md:min-h-11 max-md:items-center' : PRIMARY_LINK_CLS}
        data-testid="get-app-store"
      >
        {t('auth.getApp')}
      </a>
      {manual === 'failed' && (
        <div className="mt-3 flex flex-col gap-2" data-testid="get-app-manual">
          <p role="alert" className="text-sm text-ink">{t('auth.linkNotCopied')}</p>
          <div className="flex gap-2">
            <input
              readOnly
              value={link}
              aria-label={t('auth.inviteLinkLabel')}
              onFocus={(e) => e.currentTarget.select()}
              className={clsx(inputCls, 'min-w-0 flex-1')}
              data-testid="get-app-link"
            />
            <Button onClick={copyAgain} data-testid="get-app-copy">{t('common.copy')}</Button>
          </div>
        </div>
      )}
      {(manual === 'failed' || manual === 'copied') && (
        <p className="mt-2 text-center text-sm">
          <a href={store} rel="noreferrer noopener" className="text-accent-text underline max-md:inline-flex max-md:min-h-11 max-md:items-center" data-testid="get-app-go">{goLabel}</a>
        </p>
      )}
      <p className="mt-2 text-center text-sm text-muted" data-testid="get-app-hint">{t('auth.getAppHint')}</p>
      <OpenInApp path={path} />
      {!lean && <p className="mt-4 text-center text-sm">{browserButton}</p>}
      {!lean && <HaveAccount />}
    </div>
  )
}

/** this browser's localStorage, or null where it is blocked */
const localStore = (): Storage | null => {
  try { return window.localStorage } catch { return null }
}

/**
 * The join page on a computer, app first (lib/join-open-app.ts): Open the app leads, Download the app is the second
 * choice, Continue in the browser and Sign in are quiet links. Where the browser allows, one try by itself once the tab
 * is seen (once per page load); Open the app tries again in the press itself (browsers let a pressed link open an app).
 * The page never says the app opened: after a try it says only that this tab can be closed if it did.
 */
function AppFirst({ href, onBrowser }: { href: string; onBrowser: () => void }) {
  const t = useT()
  const [way] = useState(() => launchWay(navigator.userAgent))
  const [tried, setTried] = useState(false)
  const download = desktopDownloadHref(platform(), APP_DOWNLOADS)
  const tryNow = () => {
    setTried(true)
    if (way !== 'frame') {
      window.location.href = href
      return
    }
    const f = document.createElement('iframe')
    f.style.display = 'none'
    f.setAttribute('aria-hidden', 'true')
    f.src = href
    document.body.appendChild(f)
    const gone = () => { f.remove(); window.removeEventListener('pagehide', gone) }
    window.addEventListener('pagehide', gone)
    setTimeout(gone, LAUNCH_FRAME_MS)
  }
  useEffect(() => {
    // once per page load, and only once the tab is seen (a link opened in a background tab tries when first shown)
    const auto = () => { if (autoTries(way) && canAutoTry(document.visibilityState) && takeAutoTry()) tryNow() }
    document.addEventListener('visibilitychange', auto)
    auto()
    return () => document.removeEventListener('visibilitychange', auto)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div data-testid="app-first" data-tried={tried || undefined}>
      <p role="status" className="mb-4 text-sm leading-6 text-ink break-keep" data-testid="app-first-status">{t(appFirstLine(tried))}</p>
      <Button variant="primary" className="w-full" onClick={tryNow} data-testid="app-first-open">{t('auth.openApp')}</Button>
      {download && (
        <a href={download} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: 'secondary', className: 'mt-2 w-full' })} data-testid="app-first-download">
          {t('openApp.download')}
        </a>
      )}
      <p className="mt-4 text-center text-sm">
        <button type="button" className="text-muted underline decoration-line-strong underline-offset-4 hover:text-ink max-md:inline-flex max-md:min-h-11 max-md:items-center" onClick={onBrowser} data-testid="app-first-browser">{t('auth.continueInBrowser')}</button>
      </p>
      {/* already a member (the link opened again): sign in, without remembering the browser for invites */}
      <HaveAccount />
    </div>
  )
}

/** The join page's one main action on a phone (the app's store link, or for a guest Continue in the browser). */
const PRIMARY_LINK_CLS = 'flex min-h-10 w-full items-center justify-center rounded-lg bg-accent max-md:min-h-11 px-3.5 py-2 text-center text-sm font-medium text-accent-ink hover:bg-accent-hover'

/** Both join pages' title: "{inviter} invited you to {team}" when the link's or invite's maker is known (docs/DECISIONS.md
 * "A welcome for invited people"), else "Join {team}". */
export const joinTitle = (t: ReturnType<typeof useT>, team: string, inviter: string | null | undefined) =>
  inviter ? t('invite.invitedBy', { inviter, team }) : t('invite.joinTeam', { team })

/** Under both join forms: someone who already has an account here signs in instead of making a second one. */
function HaveAccount() {
  const t = useT()
  return (
    <p className="mt-4 text-center text-sm text-muted" data-testid="join-have-account">
      {t('auth.haveAccount')}{' '}
      <Link to="/login" className="text-accent-text underline max-md:inline-flex max-md:min-h-11 max-md:items-center" data-testid="join-signin">
        {t('auth.signIn')}
      </Link>
    </p>
  )
}

/**
 * An invite link opened while someone is signed in (a shared phone or computer, an admin trying the link they made, the
 * phone app already on this team): the link is read first. One that no longer works (used, expired, turned off, no such
 * link) says why at once, with a way Home and no sign-out (signing out only to read "expired" was the trap, audit
 * 2026-12-02 #48). A good one says who is signed in and offers to sign out to accept it, or to keep the account. Before,
 * the link opened Home without a word and the invite was lost (QA TC-134, TC-174). Signing out shows the invite page at
 * the same address (the signed-out routes in App.tsx). A link that could not be read (no connection) keeps the choice.
 */
export function InviteWhileSignedIn() {
  const t = useT()
  const me = useMe()
  const { token } = useParams()
  const signedOut = useSession((s) => s.signedOut)
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  // the link as the server reads it: null while it loads, 'missing' for no such link, 'unread' when it could not be read
  const [info, setInfo] = useState<InviteInfo | 'missing' | 'unread' | null>(null)
  useEffect(() => {
    let live = true
    api.call(API.inviteInfo, { params: { token: token ?? '' } }).then(
      (i) => { if (live) setInfo(i) },
      (e) => {
        if (!live) return
        // the server's own "no such invite" / "used or expired" (a 404 without its answer is a failed read, as AcceptInvite)
        setInfo((isApiError(e, 'not_found') && e.body.params?.httpStatus === undefined) || isApiError(e, 'gone') ? 'missing' : 'unread')
      },
    )
    return () => { live = false }
  }, [token])
  const leave = async () => {
    setBusy(true)
    await api.call(API.logout).catch(() => {})
    clearLocalData()
    signedOut()
    navigate(`/invite/${encodeURIComponent(token ?? '')}`, { replace: true })
  }
  if (info === null)
    return (
      <AuthFrame title={t('invite.title')} switcher={false}>
        <Loader2 className="mx-auto animate-spin text-faint" aria-label={t('common.loading')} />
      </AuthFrame>
    )
  if (info === 'missing' || (info !== 'unread' && !info.valid)) {
    const why = info === 'missing' ? null : inviteDeadReason(info)
    return (
      <AuthFrame title={t('invite.title')} switcher={false}>
        <div className="flex flex-col gap-4" data-testid="invite-signed-in-dead">
          <p className="text-sm text-muted" data-testid="invite-invalid" data-reason={why ?? undefined}>{t(why ? `invite.reason.${why}` : 'invite.invalid')}</p>
          <Button onClick={() => navigate('/', { replace: true })} data-testid="invite-home">{t('notFound.home')}</Button>
        </div>
      </AuthFrame>
    )
  }
  // a guest link is for someone from outside the team, so a member is not told it is for "someone who joins the team"
  const forGuest = info !== 'unread' && info.role === 'guest'
  return (
    <AuthFrame title={t('invite.signedInTitle')} sub={t(forGuest ? 'invite.signedInBodyGuest' : 'invite.signedInBody', { name: me?.user.name ?? me?.user.username ?? '' })} switcher={false}>
      <div className="flex flex-col gap-2" data-testid="invite-signed-in">
        <Button variant="primary" disabled={busy} onClick={() => void leave()} data-testid="invite-sign-out">{t('invite.signOutAccept')}</Button>
        <Button disabled={busy} onClick={() => navigate('/', { replace: true })} data-testid="invite-keep">{t('invite.keepAccount')}</Button>
      </div>
    </AuthFrame>
  )
}

type DeadReason = NonNullable<InviteInfo['reason']>
const DEAD_REASONS: readonly DeadReason[] = ['expired', 'used', 'revoked', 'inviter_gone', 'place_gone']

export function AcceptInvite() {
  const t = useT()
  const locale = useLocale()
  const setLocale = useLocaleStore((s) => s.setLocale)
  const { token } = useParams()
  const signedIn = useSession((s) => s.signedIn)
  const navigate = useNavigate()
  const [info, setInfo] = useState<InviteInfo | null | 'missing'>(null)
  // the details did not load (no connection, a server error): why, and a way to try again (LoadFailed), as the team link
  const [loadFailed, setLoadFailed] = useState<{ e: unknown } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const { busy, error, run, setError } = useSubmit()
  // back from Google without an account (?google=<result>, through /invite: InviteGoogleBack): why, and what was typed
  const [googleBack] = useState(() => {
    const kept = pendingGoogleSignUp('invite')
    return { result: googleResultOf(window.location.search), kept: kept?.path === `/invite/${token}` ? kept : null }
  })
  const [toGoogle, setToGoogle] = useState(false)
  useEffect(() => {
    let live = true
    setLoadFailed(null)
    api.call(API.inviteInfo, { params: { token: token! } }).then(
      (i) => {
        if (!live) return
        // a guest is from outside the team: the page speaks their browser's language (one of ours) unless they picked one
        // here, not the team's (guest walkthrough S10); the switcher under the card still changes it
        if (i.role === 'guest' && !storedLocale()) {
          const l = browserLocale(typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language])
          // its words first, so the page does not show in the team's language for a moment
          if (l && l !== useLocaleStore.getState().locale) {
            void loadLocale(l).catch(() => {}).finally(() => { if (live) { setLocale(l); setInfo(i) } })
            return
          }
        }
        setInfo(i)
      },
      (e) => {
        if (!live) return
        // the server's own "no such invite" / "used or expired"; a 404 page without its answer (a relay or proxy in
        // between) is a failed load, as on the team link
        if ((isApiError(e, 'not_found') && e.body.params?.httpStatus === undefined) || isApiError(e, 'gone')) setInfo('missing')
        else setLoadFailed({ e })
      },
    )
    return () => {
      live = false
    }
  }, [token, attempt])
  /** a refusal the page shows as its own state (the link stopped working, the guests or seats filled up), else rethrown */
  const pageRefusal = (e: unknown) => {
    // the link stopped working while the form was filled in (its maker lost the room, the project went to the
    // trash; QA TC-2226): the page says why, as when it is opened, instead of an error under the form
    const reason = isApiError(e, 'gone') ? e.body.params?.reason : undefined
    if (typeof reason === 'string' && info && info !== 'missing' && (DEAD_REASONS as readonly string[]).includes(reason)) { setInfo({ ...info, valid: false, reason: reason as DeadReason }); return }
    // the team's guests filled up while the form was filled in: the page says so, as when it is opened (M3)
    if (isApiError(e, 'plan_limit') && e.body.params?.reason === GUEST_LIMIT && info && info !== 'missing') { setInfo({ ...info, full: true }); return }
    throw e
  }
  const submit = (v: JoinValues) =>
    void run(async () => {
      try {
        // a guest's account keeps the language the page was read in (their browser's, or the one picked here)
        const guestPage = info && info !== 'missing' && info.role === 'guest'
        const r = await api.call(API.acceptInvite, { params: { token: token! }, body: { ...v, locale: storedLocale() ?? (guestPage ? locale : undefined), client: clientKind(), tokenMode: 'cookie' } })
        signedIn(r.me)
        // a guest opens straight into their one place (components/GuestView.tsx)
        navigate(guestPlacePath(r.me) ?? '/', { replace: true })
      } catch (e) { pageRefusal(e) }
    })
  // Continue with Google (never for a guest invite): the token only in the body, no username (the server picks one from
  // the Google address); Google's return signs in on Home, or comes back here through /invite, so this tab keeps this
  // page's address
  const startGoogle = () =>
    void run(async () => {
      try {
        const r = await api.call(API.startGoogleInvite, { body: { token: token!, locale: storedLocale() ?? undefined } })
        keepGoogleSignUp({ page: 'invite', path: `/invite/${token}` })
        setToGoogle(true)
        window.location.assign(r.url)
      } catch (e) { pageRefusal(e) }
    })
  if (info === null)
    return (
      <AuthFrame title={t('invite.title')}>
        {loadFailed ? <LoadFailed e={loadFailed.e} onRetry={() => setAttempt((n) => n + 1)} /> : <Loader2 className="mx-auto animate-spin text-faint" aria-label={t('common.loading')} />}
      </AuthFrame>
    )
  if (info === 'missing' || !info.valid) {
    // the true reason when the server says it (InviteInfo.reason: expired, used, turned off, its maker can no longer
    // invite, the room or project is gone; QA TC-2219, TC-2297, TC-2298); only the reason, nothing about the place
    const why = info === 'missing' ? null : inviteDeadReason(info)
    return (
      <AuthFrame title={t('invite.title')}>
        <p className="text-sm text-muted" data-testid="invite-invalid" data-reason={why ?? undefined}>{t(why ? `invite.reason.${why}` : 'invite.invalid')}</p>
        <SignInInstead />
      </AuthFrame>
    )
  }
  // a guest invite (docs/DECISIONS.md "Guests: only what they were invited to"): where exactly they will be, in place of
  // the role and the date; the form is the members' one. Guests take no seat: `full` never stops one
  const guest = inviteGuest(info)
  // the team's guests are all there (guest walkthrough M3): who invited them, and only that it can't take more guests
  // now, with what to do; no form that would only be refused after it was filled in
  if (info.full && guest)
    return (
      <AuthFrame title={joinTitle(t, info.teamName, info.inviterName)}>
        <p role="status" className="text-sm leading-6 break-keep text-ink" data-testid="invite-guest-full">{t('invite.guestFull')}</p>
      </AuthFrame>
    )
  // every seat of the plan is taken: no form that would only be refused after it was filled in (as the team link)
  if (info.full && !guest)
    return (
      <AuthFrame title={t('invite.title')}>
        <p className="text-sm text-muted" data-testid="invite-full">{t('invite.full')}</p>
        <SignInInstead />
      </AuthFrame>
    )
  return (
    <AuthFrame title={joinTitle(t, info.teamName, info.inviterName)} sub={guest ? <GuestJoinLine place={guest.place} ai={guest.ai} /> : t(info.lead ? 'invite.subLead' : 'invite.sub', { role: t(`role.${info.role}`), date: formatDateTime(info.expiresAt, locale) })}>
      {/* a guest: one language control (the switcher under the card), the name the inviter typed already in */}
      {!guest && <BrowserLanguageOffer />}
      <JoinChoices path={`/invite/${token}`} lean={!!guest} browser={!!googleBack.result}>
        <JoinForm submitLabel={t('invite.accept')} busy={busy} error={error} onSubmit={submit} onTooShort={() => setError('auth.passwordRule')}
          initialName={guest ? info.guestName : googleBack.kept?.name} initialUsername={guest ? undefined : googleBack.kept?.username}
          google={!guest && info.googleSignUp && clientKind() === 'web' ? { busy: busy || toGoogle, onStart: startGoogle } : undefined}
          notice={!guest && googleBack.result ? t(GOOGLE_RESULT[googleBack.result] ?? 'auth.google.failed') : null} />
      </JoinChoices>
    </AuthFrame>
  )
}

/**
 * /invite?google=<result>: Google's return of "Join with Google" that made no account. The server never puts the invite's
 * token in that address, so the invite page this tab started from (lib/googleSignUp.ts) opens again with the result.
 * Opened anywhere else (another tab, after a while): the result and a way to sign in.
 */
export function InviteGoogleBack() {
  const t = useT()
  const navigate = useNavigate()
  const [back] = useState(() => ({ kept: pendingGoogleSignUp('invite'), result: googleResultOf(window.location.search) }))
  useEffect(() => {
    if (back.kept?.path) navigate(`${back.kept.path}${back.result ? `?google=${encodeURIComponent(back.result)}` : ''}`, { replace: true })
  }, [back, navigate])
  if (back.kept?.path) return null
  return (
    <AuthFrame title={t('invite.title')}>
      <p className="text-sm text-muted" data-testid="invite-google-back">{t((back.result && GOOGLE_RESULT[back.result]) || 'invite.invalid')}</p>
      <SignInInstead />
    </AuthFrame>
  )
}

/** A guest invite's line: "You'll join only the 'Quote prep' project. You won't see the rest of the team." A room with no
 * name is a group chat, a named one a private channel (lib/rooms.ts isPrivateChannel); the general words only while the
 * server sends no place. */
function GuestJoinLine({ place, ai }: { place: GuestPlaceView | null; ai: 'none' | 'team' | 'own' | null }) {
  const t = useT()
  return (
    <>
      <p className="text-ink" data-testid="invite-guest-place">
        {t(joinLineKey(place), { place: place?.name ?? '' })}
      </p>
      {/* their own sign-in: said before they join, so "connect your own" inside is no surprise */}
      {ai === 'own' && <p className="mt-2 text-muted" data-testid="invite-guest-own-ai">{t('guest.join.ownAi')}</p>}
    </>
  )
}

/**
 * /join#t=<token>: the team invite link (one link for many people; it makes members only). The token is read from the
 * fragment and leaves the address bar at once; it goes to the server only in a POST body. This tab keeps it until the
 * person joined or the server said the link does not work (lib/team-link.ts tabJoinToken), and details that did not
 * load (a weak connection) can be loaded again. After joining: Home with the welcome card, whatever skill the link
 * names (docs/DECISIONS.md "A new member lands on Home").
 */
export function TeamJoin() {
  const t = useT()
  const locale = useLocale()
  const signedIn = useSession((s) => s.signedIn)
  const navigate = useNavigate()
  const [link] = useState(() => tabJoinToken(window.location))
  const [info, setInfo] = useState<TeamLinkInfo | null | 'missing'>(link.token ? null : 'missing')
  // the details did not load (no connection, a server error): why, and a way to try again; never "the link is wrong"
  const [loadFailed, setLoadFailed] = useState<{ e: unknown } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const { busy, error, run, setError } = useSubmit()
  // back from Google without an account (?google=<result>): why, and what was typed (the link's token is this tab's)
  const [googleBack] = useState(() => ({ result: googleResultOf(window.location.search), kept: pendingGoogleSignUp('join') }))
  const [toGoogle, setToGoogle] = useState(false)
  useEffect(() => {
    if (link.cleanUrl) window.history.replaceState(window.history.state, '', link.cleanUrl)
  }, [link])
  useEffect(() => {
    if (!link.token) return
    let live = true
    setLoadFailed(null)
    api.call(API.teamLinkInfo, { body: { token: link.token } }).then(
      (i) => {
        if (!live) return
        if (!i.valid) forgetJoinToken()
        setInfo(i)
      },
      (e) => {
        if (!live) return
        // the server's own "no such link"; a 404 page without its answer (a relay or proxy in between) is a failed load
        if (isApiError(e, 'not_found') && e.body.params?.httpStatus === undefined) {
          forgetJoinToken()
          setInfo('missing')
        } else setLoadFailed({ e })
      },
    )
    return () => {
      live = false
    }
  }, [link, attempt])
  const submit = (v: JoinValues) =>
    void run(async () => {
      const r = await api.call(API.joinTeamLink, { body: { token: link.token!, ...v, locale: storedLocale() ?? undefined, client: clientKind(), tokenMode: 'cookie' } })
      // Home and its welcome card, also when the link names a skill (an older server's `next` is not followed):
      // nothing opens by itself (docs/DECISIONS.md "A new member lands on Home")
      forgetJoinToken()
      setAfterJoin('/')
      signedIn(r.me)
      navigate('/', { replace: true })
    })
  // Continue with Google: the token only in the body, no username (the server picks one from the Google address);
  // Google's return signs in on Home, or comes back here (/join), where this tab still has the link's token
  const startGoogle = () =>
    void run(async () => {
      const r = await api.call(API.startGoogleJoin, { body: { token: link.token!, locale: storedLocale() ?? undefined } })
      keepGoogleSignUp({ page: 'join' })
      setToGoogle(true)
      window.location.assign(r.url)
    })
  if (info === null)
    return (
      <AuthFrame title={t('invite.title')}>
        {loadFailed ? <LoadFailed e={loadFailed.e} onRetry={() => setAttempt((n) => n + 1)} /> : <Loader2 className="mx-auto animate-spin text-faint" aria-label={t('common.loading')} />}
      </AuthFrame>
    )
  if (info === 'missing' || !info.valid)
    return (
      <AuthFrame title={t('invite.title')}>
        <p className="text-sm text-muted" data-testid="join-problem">{t(info === 'missing' ? 'teamLink.problem.missing' : `teamLink.problem.${info.problem === 'stopped' || !info.problem ? 'revoked' : info.problem}`)}</p>
        <SignInInstead />
      </AuthFrame>
    )
  return (
    <AuthFrame title={joinTitle(t, info.teamName, info.inviterName)} sub={t('teamLink.joinSub', { date: formatDateTime(info.expiresAt, locale) })}>
      <BrowserLanguageOffer />
      <JoinChoices path={`/join#t=${link.token}`} browser={!!googleBack.result}>
        <JoinForm submitLabel={t('invite.accept')} busy={busy} error={error} onSubmit={submit} onTooShort={() => setError('auth.passwordRule')}
          initialName={googleBack.kept?.name} initialUsername={googleBack.kept?.username}
          google={info.googleSignUp && clientKind() === 'web' ? { busy: busy || toGoogle, onStart: startGoogle } : undefined}
          notice={googleBack.result ? t(GOOGLE_RESULT[googleBack.result] ?? 'auth.google.failed') : null} />
      </JoinChoices>
    </AuthFrame>
  )
}

/** /reset-password/<token>: a one-time link an admin made (or the owner's recovery from the server Mac). */
export function ResetPassword() {
  const t = useT()
  const locale = useLocale()
  const { token } = useParams()
  const signedIn = useSession((s) => s.signedIn)
  const navigate = useNavigate()
  const [info, setInfo] = useState<PasswordResetInfo | null | 'missing'>(null)
  const [form, setForm] = useState({ password: '', password2: '' })
  const { busy, error, run, setError, setFailure } = useSubmit()
  useEffect(() => {
    let live = true
    api.call(API.passwordResetInfo, { params: { token: token! } }).then(
      (i) => live && setInfo(i),
      (e) => live && (isApiError(e, 'not_found') || isApiError(e, 'gone') ? setInfo('missing') : setFailure(e)),
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const { errorOf, check } = useFieldChecks({ password: form.password ? null : 'auth.required', password2: form.password2 ? null : 'auth.required' })
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!check(e.currentTarget)) return
    if (form.password !== form.password2) return setError('auth.passwordMismatch')
    if ([...form.password].length < PASSWORD_MIN) return setError('auth.passwordRule')
    void run(async () => {
      const r = await api.call(API.completePasswordReset, { params: { token: token! }, body: { newPassword: form.password, client: clientKind(), tokenMode: 'cookie' } })
      signedIn(r.me, { adoptPick: true })
      navigate('/', { replace: true })
    })
  }
  if (info === null)
    return (
      <AuthFrame title={t('reset.title')}>
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : <Loader2 className="mx-auto animate-spin text-faint" aria-label={t('common.loading')} />}
      </AuthFrame>
    )
  if (info === 'missing' || !info.valid)
    return (
      <AuthFrame title={t('reset.title')}>
        <p className="text-sm text-muted">{t('reset.invalid')}</p>
        <Link to="/login" className="mt-4 inline-block text-sm text-accent-text underline">
          {t('auth.signIn')}
        </Link>
      </AuthFrame>
    )
  return (
    <AuthFrame title={t('reset.title')} sub={t('reset.sub', { name: info.name ?? '', username: info.username ?? '', date: info.expiresAt ? formatDateTime(info.expiresAt, locale) : '' })}>
      <form onSubmit={submit} noValidate className="space-y-3">
        <input type="text" name="username" value={info.username ?? ''} autoComplete="username" readOnly hidden />
        <Field label={t('auth.password')} hint={t('auth.passwordRule')} error={errorOf('password')}>
          <input className={inputCls} name="password" type="password" value={form.password} onChange={set('password')} required autoComplete="new-password" data-testid="reset-password" />
        </Field>
        <Field label={t('auth.passwordAgain')} error={errorOf('password2')}>
          <input className={inputCls} name="password2" type="password" value={form.password2} onChange={set('password2')} required autoComplete="new-password" data-testid="reset-password2" />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" className="w-full" busy={busy} data-testid="reset-submit">
          {t('reset.submit')}
        </Button>
      </form>
    </AuthFrame>
  )
}

/**
 * Change own password. Settings: current + new + again. Forced change right after signing in with a temporary
 * password (`Me.session.tempLogin`): only new + again, the sign-in just proved the temporary one (the server allows
 * that only for such a session). A forced change in an older session still asks for the temporary password. An account
 * made with Google has none yet: "Set a password", new + again, then a Google check (POST /api/me/password;
 * docs/decisions/20261122-google-reauth.md).
 */
export function ChangePasswordForm({ onDone, forced }: { onDone: () => void; forced?: boolean }) {
  const t = useT()
  const me = useMe()
  const withoutCurrent = !!forced && !!me?.session.tempLogin
  // no password yet (made with Google): nothing current to type, a Google check instead
  const firstPassword = !forced && needsGoogleCheck(me)
  const google = useReauth()
  const [form, setForm] = useState({ current: '', next: '', next2: '' })
  // typing blind twice: let the person see what they typed, and say when Caps Lock is on
  const reveal = usePasswordReveal()
  const { busy, error, run, setError } = useSubmit()
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const { errorOf, check } = useFieldChecks({
    current: withoutCurrent || firstPassword || form.current ? null : 'auth.required',
    next: form.next ? null : 'auth.required',
    next2: form.next2 ? null : 'auth.required',
  })
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!check(e.currentTarget)) return
    if (form.next !== form.next2) return setError('auth.passwordMismatch')
    if ([...form.next].length < PASSWORD_MIN) return setError('auth.passwordRule')
    if (firstPassword) {
      // in the press: the Google window opens here
      const proof = google.proof()
      void run(async () => {
        const p = await proof
        // no check: the Google line says why
        if (!p || !('reauthFlow' in p)) return
        await api.call(API.setPassword, { body: { newPassword: form.next, reauthFlow: p.reauthFlow } })
        setForm({ current: '', next: '', next2: '' })
        await useSession.getState().refreshMe()
        onDone()
      })
      return
    }
    void run(async () => {
      await api.call(API.changePassword, { body: withoutCurrent ? { newPassword: form.next } : { currentPassword: form.current, newPassword: form.next } })
      setForm({ current: '', next: '', next2: '' })
      onDone()
    })
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      {/* lets a password manager file the new password under the right account */}
      {me && <input type="text" name="username" value={me.user.username} autoComplete="username" readOnly hidden />}
      {!withoutCurrent && !firstPassword && (
        <Field label={forced ? t('auth.temporaryPassword') : t('auth.currentPassword')} error={errorOf('current')}>
          <input className={inputCls} name="current" type="password" value={form.current} onChange={set('current')} required autoComplete="current-password" data-testid="password-current" />
        </Field>
      )}
      <PasswordField label={t('auth.newPassword')} hint={t('auth.passwordRule')} error={errorOf('next')} reveal={reveal} eyeTestId="password-show" name="next" value={form.next} onChange={set('next')} required autoComplete="new-password" autoFocus={withoutCurrent} data-testid="password-new" />
      {/* the one eye button above shows both fields */}
      <PasswordField label={t('auth.passwordAgain')} error={errorOf('next2')} reveal={reveal} eye={false} name="next2" value={form.next2} onChange={set('next2')} required autoComplete="new-password" data-testid="password-new2" />
      <CapsLockNote reveal={reveal} />
      {firstPassword && <ReauthInput r={google} autoFocus={false} />}
      {/* the forced change is a sign-in style page: its button stays above a phone's keyboard; in Settings it is a plain row,
          and on a phone (Settings › Security & devices › Change password, QA TC-382) one button the form's width */}
      <SubmitBar plain={!forced}>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" busy={busy || google.waiting} disabled={firstPassword && !google.ready} className={forced ? 'w-full' : 'max-md:mt-2 max-md:w-full'} data-testid="password-submit">
          {t(firstPassword ? 'settings.password.setTitle' : 'auth.changePassword')}
        </Button>
      </SubmitBar>
    </form>
  )
}

/** Where a signed-in person lands (after the sign-in page, and after the forced password change): Home, or on a phone
 * (where the tab bar is) the list of the tab the app opens on (lib/tabs.ts START_TAB: 트리나, which is Home). */
export function signedInHome(): string {
  const phone = typeof window !== 'undefined' && !!window.matchMedia && !window.matchMedia('(min-width: 768px)').matches
  return landingPath(phone)
}

export function ForcedPassword() {
  const t = useT()
  const load = useSession((s) => s.load)
  const signedOut = useSession((s) => s.signedOut)
  const me = useMe()
  const tempLogin = !!me?.session.tempLogin
  const navigate = useNavigate()
  // where the person was heading (a Slack or connector link that asked them to sign in first): there after the change
  const next = safeNext(useLocation().search)
  // a shared desk: someone who signed in with the wrong account can leave without changing that password
  const otherAccount = async () => {
    await api.call(API.logout).catch(() => {})
    clearLocalData()
    signedOut()
    navigate('/login', { replace: true })
  }
  return (
    <AuthFrame title={t('auth.changePassword')} sub={t(tempLogin ? 'auth.mustChangeNew' : 'auth.mustChange')}>
      {me && <p className="mb-3 text-sm text-ink" data-testid="forced-username">{t('auth.username')}: <span className="font-mono">{me.user.username}</span></p>}
      <ChangePasswordForm
        forced
        onDone={async () => {
          await load()
          navigate(next ?? signedInHome(), { replace: true })
        }}
      />
      <button type="button" onClick={() => void otherAccount()} className="mt-4 block text-sm text-accent-text underline" data-testid="forced-other-account">
        {t('auth.otherAccount')}
      </button>
    </AuthFrame>
  )
}

/**
 * An owner's or admin's sign-in before its second factor (server/src/auth/mfa.ts, CASA 3.3.1): the first time, add an
 * authenticator app (a QR code and the key to type, then a code from it, then the ten recovery codes shown once);
 * after that, the code from the app (or one recovery code) at every sign-in, except on a device trusted for 30 days
 * ("Trust this device", server/src/auth/mfa.ts). Until then the server answers no admin or
 * owner endpoint, so the app shows nothing else.
 */
export function MfaGate() {
  const t = useT()
  const locale = useLocale()
  const me = useMe()
  const load = useSession((s) => s.load)
  const signedOut = useSession((s) => s.signedOut)
  const navigate = useNavigate()
  const next = safeNext(useLocation().search)
  const enrolled = !!me?.session.mfa?.enrolled
  const [enrolment, setEnrolment] = useState<{ secret: string; otpauthUrl: string } | null>(null)
  const [recovery, setRecovery] = useState<string[] | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // "Trust this device for 30 days" (server/src/auth/mfa.ts): ticked in the phone and desktop apps (one person's own
  // device), not in a browser (maybe a shared computer). Only an authenticator code trusts it, never a recovery code.
  const [trust, setTrust] = useState(() => clientKind() !== 'web')

  const broken = !!me?.session.mfa?.broken
  // a sign-in at its code step older than a few minutes cannot add an authenticator without proving it is the person
  // again (server/src/routes/auth.ts startMfaEnrolment): a new sign-in is that proof, for accounts with or without a
  // password
  const [signInAgain, setSignInAgain] = useState(false)
  useEffect(() => {
    if (enrolled || enrolment || broken || signInAgain) return
    api.call(API.startMfaEnrolment, { body: {} }).then(setEnrolment).catch((e: unknown) => {
      if (isApiError(e, 'forbidden') && e.body.params?.reason === 'reauth_required') setSignInAgain(true)
      else setError(errorText(e, locale, t('error.network')))
    })
  }, [enrolled, enrolment, broken, signInAgain, locale, t])

  const finish = async () => {
    await load()
    navigate(next ?? signedInHome(), { replace: true })
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (enrolled) {
        await api.call(API.verifyMfa, { body: { code, trustDevice: trust } })
        await finish()
      } else {
        const r = await api.call(API.confirmMfaEnrolment, { body: { code, trustDevice: trust } })
        setRecovery(r.recoveryCodes)
      }
    } catch (err) {
      setError(errorText(err, locale, t('error.network')))
    } finally {
      setBusy(false)
    }
  }
  const otherAccount = async () => {
    await api.call(API.logout).catch(() => {})
    clearLocalData()
    signedOut()
    navigate('/login', { replace: true })
  }

  // the authenticator can no longer be checked on this server (a restore without its key): only a reset helps
  if (broken) {
    return (
      <AuthFrame title={t('mfa.brokenTitle')} sub={t('mfa.brokenSub')}>
        <button type="button" onClick={() => void otherAccount()} className="mt-2 block text-sm text-accent-text underline" data-testid="mfa-other-account">
          {t('auth.otherAccount')}
        </button>
      </AuthFrame>
    )
  }
  if (signInAgain) {
    return (
      <AuthFrame title={t('mfa.enrolTitle')} sub={t('mfa.signInAgain')}>
        <Button variant="primary" className="w-full" onClick={() => void otherAccount()} data-testid="mfa-sign-in-again">
          {t('mfa.signInAgainButton')}
        </Button>
      </AuthFrame>
    )
  }
  if (recovery) {
    return (
      <AuthFrame title={t('mfa.recoveryTitle')} sub={t('mfa.recoverySub')}>
        <RecoveryCodes codes={recovery} onDone={() => void finish()} />
      </AuthFrame>
    )
  }
  return (
    <AuthFrame title={t(enrolled ? 'mfa.verifyTitle' : 'mfa.enrolTitle')} sub={enrolled ? t('mfa.verifySub', { app: PRODUCT.displayName }) : t('mfa.enrolSub')}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4" data-testid="mfa-gate">
        {!enrolled && enrolment && (
          <div className="flex flex-col items-center gap-2">
            <QrCode text={enrolment.otpauthUrl} label={t('mfa.qrLabel')} />
            <p className="text-xs text-muted">{t('mfa.keyLine')}</p>
            <code className="select-all break-all rounded bg-canvas px-2 py-1 text-center font-mono text-xs" data-testid="mfa-secret">{enrolment.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
          </div>
        )}
        <Field label={t(enrolled ? 'mfa.codeOrRecovery' : 'mfa.code')}>
          <input className={inputCls} name="code" inputMode={enrolled ? 'text' : 'numeric'} autoComplete="one-time-code" autoCapitalize="none" value={code} onChange={(e) => setCode(e.target.value)} required maxLength={20} data-testid="mfa-code" />
        </Field>
        <label className="flex items-start gap-2 text-sm" data-testid="mfa-trust">
          <input type="checkbox" className="mt-0.5" checked={trust} onChange={(e) => setTrust(e.target.checked)} data-testid="mfa-trust-check" />
          <span className="min-w-0"><span className="block text-ink">{t('mfa.trustDevice')}</span><span className="block text-xs text-muted">{t('mfa.trustDeviceHint')}</span></span>
        </label>
        <SubmitBar>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <Button type="submit" variant="primary" className="w-full" busy={busy} data-testid="mfa-submit">
            {t('mfa.continue')}
          </Button>
        </SubmitBar>
      </form>
      <button type="button" onClick={() => void otherAccount()} className="mt-4 block text-sm text-accent-text underline" data-testid="mfa-other-account">
        {t('auth.otherAccount')}
      </button>
    </AuthFrame>
  )
}
