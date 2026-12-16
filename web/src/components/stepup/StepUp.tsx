// The admin step-up screen (server/src/auth/mfa.ts, docs/AGENTS/plan/20261205-0035-admin-step-up-mfa.md): an owner or
// admin confirms it's them before the administrative interface answers. Signing in never asks; this shows inside the app
// when Admin is opened (pages/admin/AdminLayout.tsx), with "Back to the app", and never blocks anything else. Settings ›
// Two-step verification shows it in a dialog before a method is added, removed or new codes are made (`embedded`).
//
// - It opens on the method used last on this device (lib/stepUp.ts), else a passkey where this browser can use one and
//   one of the person's passkeys can be here (Passkey.tsx; lib/passkey.ts passkeyHereFor), else Google when linked: "Confirm with Google" (useGoogleStepUp.ts), a code from the authenticator
//   app, or one recovery code ("Use a recovery code").
// - Wrong codes lock the step-up for 15 minutes (Me.session.stepUp.lockedUntil): the screen says until when, and that
//   the rest of the app works as usual.
// - No method yet: the first-time card (Setup below; docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 3):
//   "Confirm it's you before changing team settings", one or two buttons of equal weight (a passkey, "Text me a code" on
//   a hosted server while texts are on, else the authenticator app: lib/stepUp.ts firstWays), and "Other ways": the
//   authenticator app (AuthenticatorSetup.tsx), Google's own 2-Step Verification (with a Google login linked; greyed in
//   the desktop and phone apps, which can't open Google's check), and text messages greyed with the reason where they
//   can't be used ("not on this team yet" on a hosted server whose hosting service doesn't send texts yet, "only on
//   hosted teams" on a self-installed one). A number that can't be texted brings the card back with the app first. A
//   picked way shows its steps and "Choose another way"; the lead line shows only over the card. "Use a
//   passkey" makes one in that press (Passkey.tsx usePasskeyAdd: the password first when it is the first method).
// - A text-message code (Sms.tsx SmsStepUp): sent only when asked; "Didn't get it?" after 30 s.
// - The recovery codes: shown once at the setup (kept in RecoveryCodes.tsx useShownRecoveryCodes, so the next read of
//   the account cannot take them off screen), and made right after any step-up that left the person with none (the
//   first one through Google): "I saved them" before Continue.
import { ArrowLeft, ChevronRight, Fingerprint, KeyRound, LifeBuoy, MessageSquare, Smartphone } from 'lucide-react'
import clsx from 'clsx'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PRODUCT } from '@mycel/shared'
import { api, API, errorText } from '../../lib/api'
import { canGoogleCheck } from '../../lib/googleCheck'
import { formatTime } from '../../lib/format'
import { firstStepUpView, firstWays, lastStepUpMethod, needsRecoveryCodes, passkeyOnlyWay, rememberStepUpMethod, stepUpMethods, type FirstWay, type StepUpMethod, type StepUpState } from '../../lib/stepUp'
import { useLocale, useT } from '../../i18n'
import { readMeForStepUp, useMe, useSession } from '../../store/session'
import { RecoveryCodes, useShownRecoveryCodes } from '../RecoveryCodes'
import { MfaCodeForm } from '../MfaCodeForm'
import { Button, Spinner } from '../ui'
import { GoogleButton, GoogleMark } from '../GoogleButton'
import { ListIcon, pageRowBox } from '../list/List'
import { settingDesc, settingName } from '../settings/SettingRow'
import { AuthenticatorSetup } from './AuthenticatorSetup'
import { masked, SmsSetup, SmsStepUp } from './Sms'
import { SharedComputer } from './SharedComputer'
import { FlowLink } from './FlowLink'
import { useGoogleStepUp } from './useGoogleStepUp'
import { FlowActions } from './FlowActions'
import { PasskeyNoteLine, PasskeyStepUp, usePasskeyAdd, usePasskeySupport } from './Passkey'
import { passkeyHereFor } from '../../lib/passkey'

type View = StepUpMethod | 'setup'
/** the way picked in the first-time setup */
type SetupPick = 'google' | 'app' | 'sms'

/** The step-up is locked now (too many wrong codes): until when, else null. */
export function lockedUntil(s: StepUpState | undefined, now = Date.now()): string | null {
  return s?.lockedUntil && Date.parse(s.lockedUntil) > now ? s.lockedUntil : null
}

/** One making of new recovery codes per sign-in at a time (two screens, or React mounting twice, never make two sets:
 * the second would end the first that is on screen). */
let renewing: { session: string; p: Promise<string[]> } | null = null
function renewOnce(session: string): Promise<string[]> {
  if (renewing?.session === session) return renewing.p
  const p = api.call(API.renewMfaRecoveryCodes).then((r) => r.recoveryCodes)
  renewing = { session, p }
  p.catch(() => { if (renewing?.p === p) renewing = null })
  return p
}

export function StepUp({ embedded = false, onDone, lead }: {
  /** in a dialog (Settings, StepUpDialog.tsx): no "Back to the app", and `onDone` once the sign-in is stepped up */
  embedded?: boolean
  /** `confirmedHere`: this screen saw the sign-in go from not confirmed to confirmed (else it was confirmed already) */
  onDone?: (confirmedHere: boolean) => void
  /** in a dialog: the line on why it is asked here (the password change, a change just refused), in place of the
   * general one */
  lead?: string
}) {
  const t = useT()
  const me = useMe()
  const s = me?.session.stepUp
  const codes = useShownRecoveryCodes((x) => x.codes)
  const finished = useRef(false)
  const verified = !!s?.verified
  const owe = needsRecoveryCodes(s)
  // a dialog decides only on a fresh read of the account (a cached "confirmed" that the server just refused must not
  // finish it at once and retry the refused change in a loop: review of fix/admin-step-up-qa S4), and tells whether it
  // saw this sign-in go from not confirmed to confirmed itself
  const [fresh, setFresh] = useState(!embedded)
  const [pick, setPick] = useState<SetupPick | null>(null)
  const sawPending = useRef(false)
  useEffect(() => {
    if (!embedded) return
    let live = true
    void readMeForStepUp().finally(() => { if (live) setFresh(true) })
    return () => { live = false }
  }, [embedded])
  if (fresh && s && !verified) sawPending.current = true
  useEffect(() => {
    if (!embedded || !fresh || finished.current || !me) return
    if ((!s || verified) && !codes && !owe) {
      finished.current = true
      onDone?.(sawPending.current)
    }
  }, [embedded, fresh, me, s, verified, codes, owe, onDone])
  if (!me) return null

  let body: ReactNode
  if (codes) body = <SaveCodes codes={codes} />
  else if (!s || (verified && !owe)) body = <Spinner />
  else if (owe) body = <MakeCodes session={me.session.id} userId={me.user.id} />
  else if (hasNoMethod(s)) body = <Setup s={s} userId={me.user.id} hosted={me.server.deployment === 'hosted'} pick={pick} onPick={setPick} />
  else body = <Confirm s={s} userId={me.user.id} bare={embedded && !lead} />
  // in a dialog the person just pressed what needs it: the title and the method's own line say enough; a page says why

  const setup = !codes && !owe && (!s || hasNoMethod(s))
  return (
    <Frame embedded={embedded} title={codes || owe ? t('mfa.recoveryTitle') : setup ? t('stepUp.card.title') : t('stepUp.title')}
      sub={codes || owe ? t(codes ? 'mfa.recoverySub' : 'stepUp.newCodesSub') : setup ? lead ?? (pick ? undefined : t('stepUp.card.lead')) : lead ?? (embedded ? undefined : t('stepUp.why'))}>
      {body}
    </Frame>
  )
}

const hasNoMethod = (s: StepUpState) => firstStepUpView(s, null) === 'setup'

/** How many entries back "Back to the app" goes: to where the person came from outside Admin (the Welcome, a chat), or
 * 0 (the link's own "/", in place). A phone's history holds the screen's parents (lib/screenHistory.ts: 나 › 설정 ›
 * 관리자 › 멤버), so one step back stayed in Admin and showed this page again (QA 2026-12-06): it skips every Admin
 * entry. A computer's entry before this one is where the person came from. */
export function stepsOutOfAdmin(state: unknown = typeof window === 'undefined' ? null : window.history?.state): number {
  const st = state as { idx?: unknown; scr?: { trail?: { p?: unknown }[] } } | null | undefined
  const trail = Array.isArray(st?.scr?.trail) ? st.scr.trail : null
  if (trail?.length) {
    let n = 0
    while (n < trail.length && String(trail[trail.length - 1 - n]?.p ?? '').startsWith('/admin')) n++
    return n < trail.length ? n : 0
  }
  return typeof st?.idx === 'number' && st.idx > 0 ? 1 : 0
}

/** The page: no frame around it, as the welcome steps (pages/Welcome.tsx Page): the way back, the title and its line,
 * then the content, in one column. In a dialog: only the line and the content (the dialog has the title). */
function Frame({ embedded, title, sub, children }: { embedded: boolean; title: string; sub?: string; children: ReactNode }) {
  const t = useT()
  const navigate = useNavigate()
  if (embedded) {
    return (
      <div className="space-y-4" data-testid="step-up">
        {sub && <p className="text-sm text-muted">{sub}</p>}
        {children}
      </div>
    )
  }
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto" data-testid="step-up">
      <div className="mx-auto w-full max-w-[560px] px-4 pt-4 pb-10 sm:px-6 sm:pt-8 max-md:pb-[calc(2.5rem+var(--safe-bottom))]">
        <Link to="/" onClick={(e) => { const n = stepsOutOfAdmin(); if (n > 0) { e.preventDefault(); navigate(-n) } }} className="-ml-2 mb-4 inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm text-muted transition hover:bg-hover hover:text-ink max-md:min-h-11 sm:mb-6" data-testid="step-up-back">
          <ArrowLeft size={16} aria-hidden /> {t('stepUp.back')}
        </Link>
        <h1 className="text-display font-semibold text-ink" data-testid="step-up-title">{title}</h1>
        {sub && <p className="mt-1 text-sm text-muted" data-testid="step-up-sub">{sub}</p>}
        <div className="mt-6">{children}</div>
      </div>
    </div>
  )
}

/** Confirm with Google: Google's own button (GoogleButton.tsx, as on the sign-in page) with one of Google's own texts
 * ("Continue with Google"; the words under it say what it confirms), what happens, or, in the desktop and phone apps, that it needs the browser. */
function GoogleCheck({ google, testId }: { google: ReturnType<typeof useGoogleStepUp>; testId: string }) {
  const t = useT()
  return (
    <div className="space-y-2" data-testid={testId}>
      {canGoogleCheck() ? (
        <>
          <GoogleButton busy={google.state === 'waiting'} onClick={google.start} data-testid="step-up-google">{t('stepUp.google')}</GoogleButton>
          <p className="text-xs text-muted">{t(google.state === 'waiting' ? 'stepUp.googleWaiting' : 'stepUp.googleHint')}</p>
          {google.state === 'not-counted' && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="alert" data-testid="step-up-google-not-counted">{t('stepUp.googleNotCounted')}</p>}
          {google.error && <p className="text-sm text-danger" role="alert" data-testid="step-up-google-error">{google.error}</p>}
          <p className="text-xs text-muted" data-testid="step-up-remembered">{t('stepUp.remembered')}</p>
        </>
      ) : (
        <p className="text-sm text-muted" data-testid="step-up-google-in-browser">{t('stepUp.googleInBrowser')}</p>
      )}
    </div>
  )
}

/** One way in the setup's list: its icon, name and one line; greyed with the reason in that line when it can't be used
 * here (aria-disabled, so it stays in the tab order and a screen reader reads the reason). */
function MethodRow({ icon, name, desc, disabled, onClick, testId }: { icon: ReactNode; name: string; desc: string; disabled?: boolean; onClick: () => void; testId: string }) {
  return (
    <li>
      <button type="button" aria-disabled={disabled || undefined} aria-describedby={`${testId}-desc`} onClick={disabled ? undefined : onClick}
        className={clsx(pageRowBox, 'flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-disabled:cursor-not-allowed aria-disabled:hover:bg-transparent')}
        data-testid={testId} data-disabled={disabled ? 'true' : undefined}>
        <ListIcon className={disabled ? 'opacity-60' : undefined}>{icon}</ListIcon>
        <span className="min-w-0 flex-1">
          <span className={clsx('block', settingName, disabled && 'text-muted')}>{name}</span>
          <span id={`${testId}-desc`} className={clsx('mt-0.5 block', settingDesc)} data-testid={`${testId}-desc`}>{desc}</span>
        </span>
        {!disabled && <ChevronRight size={16} className="shrink-0 text-faint" aria-hidden />}
      </button>
    </li>
  )
}

/** No method yet: the first-time card (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 3): one or two
 * buttons with equal weight (lib/stepUp.ts firstWays: a passkey, "Text me a code", or the authenticator app), "Other
 * ways" for the rest (the app, Confirm with Google, text messages greyed with the reason where they can't be used), then
 * the picked one's steps with "Choose another way". A number the hosting service can't text brings the card back with
 * the authenticator app first. */
function Setup({ s, userId, hosted, pick, onPick }: { s: StepUpState; userId: string; hosted: boolean; pick: SetupPick | null; onPick: (p: SetupPick | null) => void }) {
  const t = useT()
  const refreshMe = useSession((x) => x.refreshMe)
  const google = useGoogleStepUp(() => rememberStepUpMethod(userId, 'google'))
  const inBrowser = canGoogleCheck()
  const [more, setMore] = useState(false)
  const [refused, setRefused] = useState(false)
  const [shared, setShared] = useState(false)
  const passkey = usePasskeySupport()
  // the passkey is made in the press of "Use a passkey" itself (the OS sheet opens in that tap)
  const add = usePasskeyAdd({ shared, onCodes: (c) => savedOrDone(c, userId, refreshMe, 'passkey') })
  // a refused number brings the card back: focus moves to its first way (the alert says why)
  // (by its ref: in a dialog a single way is in the footer, outside the card)
  const firstWay = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (refused && !pick) firstWay.current?.focus() }, [refused, pick])
  const back = { label: t('stepUp.setup.otherWay'), onClick: () => { google.cancel(); onPick(null) }, testId: 'step-up-setup-back' }
  if (pick === 'google' && s.googleLinked) {
    return (
      <div className="space-y-5" data-testid="step-up-setup" data-pick="google">
        <p className="text-sm text-muted">{t('stepUp.setup.googleDesc')}</p>
        <GoogleCheck google={google} testId="step-up-setup-google" />
        <FlowActions back={back} />
      </div>
    )
  }
  if (pick === 'app') {
    return (
      <div data-pick="app">
        <AuthenticatorSetup testId="step-up-setup-app" back={back} onCodes={(c) => savedOrDone(c, userId, refreshMe)} />
      </div>
    )
  }
  if (pick === 'sms' && s.smsAvailable) {
    return (
      <div data-pick="sms">
        <SmsSetup testId="step-up-setup-sms" back={back} onCodes={(c) => savedOrDone(c, userId, refreshMe, 'sms')} onRefused={() => { setRefused(true); setMore(false); onPick(null) }} />
      </div>
    )
  }
  // a moment while the browser says whether it can make a passkey here
  if (passkey === null) return <Spinner />
  const { buttons, other } = firstWays({ passkey, sms: !!s.smsAvailable, smsRefused: refused })
  const label: Record<FirstWay, string> = { passkey: t('stepUp.card.passkey'), sms: t('stepUp.card.sms'), app: t('stepUp.card.app') }
  const icon: Record<FirstWay, ReactNode> = { passkey: <Fingerprint size={18} aria-hidden />, sms: <MessageSquare size={18} aria-hidden />, app: <Smartphone size={18} aria-hidden /> }
  const go = (w: FirstWay) => { if (w === 'passkey') void add.run(); else onPick(w) }
  const wayButton = (w: FirstWay, variant: 'primary' | 'secondary', className: string) => (
    <Button key={w} ref={w === buttons[0] ? firstWay : undefined} variant={variant} className={className} busy={w === 'passkey' && add.busy} onClick={() => go(w)} data-testid={`step-up-card-${w}`}>
      {icon[w]}{label[w]}
    </Button>
  )
  const rows = other.includes('app') || s.googleLinked || other.includes('sms')
  return (
    <div className="flex flex-col gap-4" data-testid="step-up-card" data-buttons={buttons.join(' ')}>
      {refused && <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" data-testid="step-up-card-cant-text">{t('stepUp.card.cantText')}</p>}
      {/* two ways to pick from stand side by side; a single one is the screen's main button (FlowActions.tsx) */}
      {buttons.length > 1 && <div className="grid gap-2 sm:grid-cols-2">{buttons.map((w) => wayButton(w, 'secondary', 'min-h-12 w-full gap-2'))}</div>}
      <PasskeyNoteLine note={add.note} className="text-sm" testId="step-up-card-passkey-error" />
      {buttons.includes('passkey') && <SharedComputer checked={shared} onChange={setShared} />}
      {buttons.length === 1 && <FlowActions>{wayButton(buttons[0]!, 'primary', 'gap-2')}</FlowActions>}
      {add.dialog}
      {rows && <div>
        <button type="button" aria-expanded={more} aria-controls="step-up-other-ways" onClick={() => setMore((x) => !x)} className="inline-flex min-h-10 items-center gap-1 rounded-lg px-1 text-sm text-muted underline-offset-2 transition hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-accent max-md:min-h-11" data-testid="step-up-card-other-ways">
          {t('stepUp.card.otherWays')} <ChevronRight size={14} aria-hidden className={clsx('transition', more && 'rotate-90')} />
        </button>
        {more && (
          <ul id="step-up-other-ways" className="mt-2 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface" data-testid="step-up-setup-methods">
            {other.includes('app') && <MethodRow icon={<Smartphone aria-hidden />} name={t('settings.twoStep.app')} desc={t('stepUp.setup.appDesc')} onClick={() => onPick('app')} testId="step-up-setup-use-app" />}
            {s.googleLinked && (
              <MethodRow icon={<GoogleMark />} name={t('settings.twoStep.google')} disabled={!inBrowser}
                desc={inBrowser ? t('stepUp.setup.googleDesc') : t('stepUp.setup.googleInApp')} onClick={() => onPick('google')} testId="step-up-setup-use-google" />
            )}
            {other.includes('sms') && (
              <MethodRow icon={<MessageSquare aria-hidden />} name={t('settings.twoStep.sms')} disabled={!s.smsAvailable}
                desc={s.smsAvailable ? t('settings.twoStep.smsDesc') : hosted ? t('stepUp.setup.smsNotYet') : t('stepUp.setup.smsHostedOnly', { product: PRODUCT.displayName })}
                onClick={() => onPick('sms')} testId="step-up-setup-use-sms" />
            )}
          </ul>
        )}
      </div>}
    </div>
  )
}

/** Confirm it's you: the method this person opens on, "Try another way", the lock, and the setup when there is none. */
function Confirm({ s, userId, bare }: {
  s: StepUpState; userId: string
  /** no line above says why it is asked: a text message, which has no line of its own, says it */
  bare: boolean
}) {
  const t = useT()
  const locale = useLocale()
  const passkey = usePasskeySupport()
  // whether one of the person's passkeys can be in this browser or app at all (lib/passkey.ts passkeyHereFor): a Touch ID
  // passkey the desktop app made is not in Chrome on the same Mac, so the screen opens on the next way there, the passkey
  // staying under "Other ways" with one line on why (docs/AGENTS/plan/20261215-1303-desktop-passkey-stepup.md)
  const [reach] = useState(() => ({ synced: !!s.methods.passkeySynced, roaming: !!s.methods.passkeyRoaming, lastWasPasskey: lastStepUpMethod(userId) === 'passkey' }))
  const [view, setView] = useState<View>(() => firstStepUpView(s, lastStepUpMethod(userId), true, passkeyHereFor({ userId, ...reach })))
  // this browser can't use a passkey after all: open on the next way the person has (the passkey stays in the list,
  // saying why)
  useEffect(() => {
    if (passkey === false && view === 'passkey') setView(firstStepUpView(s, lastStepUpMethod(userId), false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passkey])
  const [shared, setShared] = useState(false)
  const refreshMe = useSession((x) => x.refreshMe)
  const google = useGoogleStepUp(() => rememberStepUpMethod(userId, 'google'))
  // wrong codes locked the authenticator (never a recovery code or Google): its view says until when; the other ways
  // that still work stay right under it (QA 2026-12-05: the lock offered only "Check again")
  const locked = lockedUntil(s)
  const methods = stepUpMethods(s)
  const done = (m: StepUpMethod) => async () => {
    rememberStepUpMethod(userId, m)
    await refreshMe()
  }

  const others = methods.filter((m) => m !== view)
  const otherLabel = (m: StepUpMethod) => m === 'sms' ? t('stepUp.useSms', { number: masked(s.sms?.last4 ?? '') }) : t(m === 'passkey' ? 'stepUp.card.passkey' : m === 'google' ? 'stepUp.google' : m === 'totp' ? 'stepUp.useApp' : 'stepUp.useRecovery')
  const otherIcon = (m: StepUpMethod) => m === 'passkey' ? <Fingerprint size={15} aria-hidden /> : m === 'google' ? <GoogleMark size={15} /> : m === 'totp' ? <KeyRound size={15} aria-hidden /> : m === 'sms' ? <MessageSquare size={15} aria-hidden /> : <LifeBuoy size={15} aria-hidden />
  const otherButtons = others.map((m) => <FlowLink key={m} icon={otherIcon(m)} label={otherLabel(m)} onClick={() => { google.cancel(); setView(m) }} testId={`step-up-use-${m}`} />)
  return (
    <div className="space-y-4" data-testid="step-up-confirm" data-method={view}>
      {s.broken && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="note" data-testid="step-up-broken">{t('stepUp.broken')}</p>}
      {view === 'passkey' && <PasskeyStepUp supported={passkey} userId={userId} reach={reach} only={passkeyOnlyWay(s)} onDone={done('passkey')} />}
      {view === 'google' && <GoogleCheck google={google} testId="step-up-method-google" />}
      {view === 'totp' && locked && (
        <div className="space-y-3" data-testid="step-up-locked">
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="alert">{t(others.length ? 'stepUp.lockedOther' : 'stepUp.locked', { time: formatTime(locked, locale) })}</p>
          <FlowActions><Button onClick={() => void refreshMe()} data-testid="step-up-locked-retry">{t('stepUp.checkAgain')}</Button></FlowActions>
        </div>
      )}
      {view === 'totp' && !locked && (
        <div className="space-y-3" data-testid="step-up-method-totp">
          <p className="text-sm text-muted">{t('stepUp.codeHint', { app: PRODUCT.displayName })}</p>
          <MfaCodeForm mode="verify" shared={shared} testId="step-up-code" onDone={done('totp')}>
            <SharedComputer checked={shared} onChange={setShared} />
          </MfaCodeForm>
        </div>
      )}
      {view === 'sms' && bare && <p className="text-sm text-muted">{t('stepUp.why')}</p>}
      {view === 'sms' && s.sms && <SmsStepUp sms={s.sms} onDone={done('sms')} />}
      {view === 'recovery' && (
        <div className="space-y-3" data-testid="step-up-method-recovery">
          <p className="text-sm text-muted">{t('stepUp.recoveryHint')}</p>
          <MfaCodeForm mode="recovery" testId="step-up-recovery" onDone={done('recovery')} />
        </div>
      )}
      <div className="border-t border-line pt-3" data-testid="step-up-other-ways">
        {others.length > 0 && <p className="mb-1 text-xs text-faint">{t('stepUp.otherWays')}</p>}
        {otherButtons}
        {/* every way lost: the reset paths docs/MFA-RESET.md has (the owner, the server's operator, hosting support) */}
        <p className={`text-xs text-muted ${others.length > 0 ? 'mt-2' : ''}`} data-testid="step-up-lost-all">{t('stepUp.lostAll')}</p>
      </div>
    </div>
  )
}

/** The authenticator was added: its recovery codes stay on screen (above the next read of the account) until saved;
 * none (the person keeps theirs): the account is read again and the page asked for opens. */
function savedOrDone(codes: string[], userId: string, refreshMe: () => Promise<void>, method: StepUpMethod = 'totp') {
  rememberStepUpMethod(userId, method)
  if (codes.length) useShownRecoveryCodes.getState().show(codes, null, userId)
  void refreshMe()
}

/** The codes on screen, once: "I saved them", then Continue. */
function SaveCodes({ codes }: { codes: string[] }) {
  const refreshMe = useSession((x) => x.refreshMe)
  return (
    <RecoveryCodes codes={codes} savedCheck onDone={() => {
      // the account first (its recoveryLeft), then off screen: never a second set made in between
      void refreshMe().finally(() => {
        renewing = null
        useShownRecoveryCodes.getState().clear()
      })
    }} />
  )
}

/** A step-up left the person without recovery codes (the first one through Google): new ones are made now. */
function MakeCodes({ session, userId }: { session: string; userId: string }) {
  const t = useT()
  const locale = useLocale()
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setError(null)
    renewOnce(session).then((c) => {
      if (live) useShownRecoveryCodes.getState().show(c, null, userId)
    }, (e: unknown) => { if (live) setError(errorText(e, locale, t('error.network'))) })
    return () => { live = false }
  }, [session, userId, attempt, locale, t])
  if (!error) return <Spinner />
  return (
    <div className="space-y-3">
      <p className="text-sm text-danger" role="alert" data-testid="step-up-codes-error">{error}</p>
      <FlowActions><Button onClick={() => setAttempt((n) => n + 1)} data-testid="step-up-codes-retry">{t('common.retry')}</Button></FlowActions>
    </div>
  )
}
