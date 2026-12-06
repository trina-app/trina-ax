// The admin step-up screen (server/src/auth/mfa.ts, docs/AGENTS/plan/20261205-0035-admin-step-up-mfa.md): an owner or
// admin confirms it's them before the administrative interface answers. Signing in never asks; this shows inside the app
// when Admin is opened (pages/admin/AdminLayout.tsx), with "Back to the app", and never blocks anything else. Settings ›
// Two-step verification shows it in a dialog before a method is added, removed or new codes are made (`embedded`).
//
// - It opens on the method used last on this device (lib/stepUp.ts), or Google when linked: "Confirm with Google"
//   (useGoogleStepUp.ts), a code from the authenticator app, or one recovery code ("Use a recovery code").
// - Wrong codes lock the step-up for 15 minutes (Me.session.stepUp.lockedUntil): the screen says until when, and that
//   the rest of the app works as usual.
// - No method yet: the first-time setup. With a Google login linked, Google's own 2-Step Verification (Confirm with
//   Google), or an authenticator app instead; without one, the authenticator app (AuthenticatorSetup.tsx). On a hosted
//   server where texts are on, text messages are the third choice (Sms.tsx), never the first.
// - A text-message code (Sms.tsx SmsStepUp): sent only when asked; "Didn't get it?" after 30 s.
// - The recovery codes: shown once at the setup (kept in RecoveryCodes.tsx useShownRecoveryCodes, so the next read of
//   the account cannot take them off screen), and made right after any step-up that left the person with none (the
//   first one through Google): "I saved them" before Continue.
import { ArrowLeft, KeyRound, LifeBuoy, MessageSquare, ShieldCheck, Smartphone } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PRODUCT } from '@mycel/shared'
import { api, API, errorText } from '../../lib/api'
import { canGoogleCheck } from '../../lib/googleCheck'
import { formatTime } from '../../lib/format'
import { firstStepUpView, lastStepUpMethod, needsRecoveryCodes, rememberStepUpMethod, stepUpMethods, type StepUpMethod, type StepUpState } from '../../lib/stepUp'
import { useLocale, useT } from '../../i18n'
import { readMeForStepUp, useMe, useSession } from '../../store/session'
import { RecoveryCodes, useShownRecoveryCodes } from '../RecoveryCodes'
import { MfaCodeForm } from '../MfaCodeForm'
import { Button, Spinner } from '../ui'
import { AuthenticatorSetup } from './AuthenticatorSetup'
import { masked, SmsSetup, SmsStepUp } from './Sms'
import { SharedComputer } from './SharedComputer'
import { useGoogleStepUp } from './useGoogleStepUp'

type View = StepUpMethod | 'setup' | 'setup-app' | 'setup-sms'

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
  else body = <Confirm s={s} userId={me.user.id} />

  return (
    <Frame embedded={embedded} title={codes || owe ? t('mfa.recoveryTitle') : !s || hasNoMethod(s) ? t('stepUp.setup.title') : t('stepUp.title')}
      sub={codes || owe ? t(codes ? 'mfa.recoverySub' : 'stepUp.newCodesSub') : !s || hasNoMethod(s) ? lead ?? t('stepUp.setup.why') : lead ?? t('stepUp.why')}>
      {body}
    </Frame>
  )
}

const hasNoMethod = (s: StepUpState) => firstStepUpView(s, null) === 'setup'

function Frame({ embedded, title, sub, children }: { embedded: boolean; title: string; sub: string; children: ReactNode }) {
  const t = useT()
  const navigate = useNavigate()
  // the way back: where the person came from (the Welcome, a chat), else the app's start
  const cameFrom = () => ((window.history?.state as { idx?: number } | null)?.idx ?? 0) > 0
  if (embedded) {
    return (
      <div className="space-y-4" data-testid="step-up">
        <p className="text-sm text-muted">{sub}</p>
        {children}
      </div>
    )
  }
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto" data-testid="step-up">
      <div className="mx-auto w-full max-w-md px-4 py-8 sm:py-12">
        <Link to="/" onClick={(e) => { if (cameFrom()) { e.preventDefault(); navigate(-1) } }} className="mb-6 inline-flex min-h-10 items-center gap-1.5 text-sm text-muted hover:text-ink" data-testid="step-up-back">
          <ArrowLeft size={15} aria-hidden /> {t('stepUp.back')}
        </Link>
        <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <ShieldCheck size={22} className="mb-3 text-accent-text" aria-hidden />
          <h1 className="text-title font-semibold text-balance text-ink" data-testid="step-up-title">{title}</h1>
          <p className="mt-1 mb-5 text-sm text-balance text-muted">{sub}</p>
          {children}
        </div>
      </div>
    </div>
  )
}

/** Confirm it's you: the method this person opens on, "Try another way", the lock, and the setup when there is none. */
function Confirm({ s, userId }: { s: StepUpState; userId: string }) {
  const t = useT()
  const locale = useLocale()
  const [view, setView] = useState<View>(() => firstStepUpView(s, lastStepUpMethod(userId)))
  const [shared, setShared] = useState(false)
  const refreshMe = useSession((x) => x.refreshMe)
  const google = useGoogleStepUp(() => rememberStepUpMethod(userId, 'google'))
  // "Didn't get it?" shows the other ways itself
  const [smsHelp, setSmsHelp] = useState(false)
  // the person gained a method meanwhile (another window): from the setup to the code
  useEffect(() => {
    if ((view === 'setup' || view === 'setup-app' || view === 'setup-sms') && firstStepUpView(s, null) !== 'setup') setView(firstStepUpView(s, lastStepUpMethod(userId)))
  }, [s, view, userId])
  // wrong codes locked the authenticator (never a recovery code or Google): its view says until when; the other ways
  // that still work stay right under it (QA 2026-12-05: the lock offered only "Check again")
  const locked = lockedUntil(s)
  const methods = stepUpMethods(s)
  const inBrowser = canGoogleCheck()
  const done = (m: StepUpMethod) => async () => {
    rememberStepUpMethod(userId, m)
    await refreshMe()
  }

  const googleBlock = (testId: string) => (
    <div className="space-y-2" data-testid={testId}>
      {inBrowser ? (
        <>
          <Button variant="primary" className="w-full" busy={google.state === 'waiting'} onClick={google.start} data-testid="step-up-google">{t('stepUp.google')}</Button>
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

  // text messages as the last choice of the first-time setup (hosted servers where texts are on)
  const smsChoice = s.smsAvailable ? <OtherWay icon={<MessageSquare size={15} aria-hidden />} label={t('stepUp.setup.sms')} onClick={() => setView('setup-sms')} testId="step-up-setup-use-sms" /> : null
  if (view === 'setup-sms') {
    return (
      <div className="space-y-4">
        <SmsSetup testId="step-up-setup-sms" onCodes={(c) => savedOrDone(c, userId, refreshMe, 'sms')} />
        <OtherWay icon={<ArrowLeft size={15} aria-hidden />} label={t(s.googleLinked ? 'stepUp.google' : 'stepUp.setup.app')} onClick={() => setView(s.googleLinked ? 'setup' : 'setup-app')} testId="step-up-setup-back" />
      </div>
    )
  }
  if (view === 'setup') {
    // no method yet: Google's own 2-Step Verification when a Google login is linked, else the authenticator app
    if (!s.googleLinked) {
      return (
        <div className="space-y-4">
          <AuthenticatorSetup testId="step-up-setup-app" onCodes={(c) => savedOrDone(c, userId, refreshMe)} />
          {smsChoice}
        </div>
      )
    }
    return (
      <div className="space-y-4" data-testid="step-up-setup">
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-ink">{t('stepUp.setup.google')}</h2>
          <p className="text-sm text-muted">{t('stepUp.setup.googleDesc')}</p>
          {googleBlock('step-up-setup-google')}
          <p className="text-xs text-muted" data-testid="step-up-setup-app-hint">{t('stepUp.setup.googleFirst')}</p>
        </div>
        <OtherWay icon={<Smartphone size={15} aria-hidden />} label={t('stepUp.setup.app')} onClick={() => setView('setup-app')} testId="step-up-setup-use-app" />
        {smsChoice}
      </div>
    )
  }
  if (view === 'setup-app') {
    return (
      <div className="space-y-4">
        <AuthenticatorSetup testId="step-up-setup-app" onCodes={(c) => savedOrDone(c, userId, refreshMe)} />
        {s.googleLinked && <OtherWay icon={<ArrowLeft size={15} aria-hidden />} label={t('stepUp.google')} onClick={() => setView('setup')} testId="step-up-setup-back-google" />}
        {smsChoice}
      </div>
    )
  }

  const others = methods.filter((m) => m !== view)
  const otherLabel = (m: StepUpMethod) => m === 'sms' ? t('stepUp.useSms', { number: masked(s.sms?.last4 ?? '') }) : t(m === 'google' ? 'stepUp.google' : m === 'totp' ? 'stepUp.useApp' : 'stepUp.useRecovery')
  const otherIcon = (m: StepUpMethod) => m === 'google' ? <ShieldCheck size={15} aria-hidden /> : m === 'totp' ? <KeyRound size={15} aria-hidden /> : m === 'sms' ? <MessageSquare size={15} aria-hidden /> : <LifeBuoy size={15} aria-hidden />
  const otherButtons = others.map((m) => <OtherWay key={m} icon={otherIcon(m)} label={otherLabel(m)} onClick={() => { google.cancel(); setSmsHelp(false); setView(m) }} testId={`step-up-use-${m}`} />)
  return (
    <div className="space-y-4" data-testid="step-up-confirm" data-method={view}>
      {s.broken && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="note" data-testid="step-up-broken">{t('stepUp.broken')}</p>}
      {view === 'google' && googleBlock('step-up-method-google')}
      {view === 'totp' && locked && (
        <div className="space-y-3" data-testid="step-up-locked">
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="alert">{t(others.length ? 'stepUp.lockedOther' : 'stepUp.locked', { time: formatTime(locked, locale) })}</p>
          <Button className="w-full" onClick={() => void refreshMe()} data-testid="step-up-locked-retry">{t('stepUp.checkAgain')}</Button>
        </div>
      )}
      {view === 'totp' && !locked && (
        <div className="space-y-3" data-testid="step-up-method-totp">
          <p className="text-sm text-muted">{t('stepUp.codeHint', { app: PRODUCT.displayName })}</p>
          <MfaCodeForm mode="verify" shared={shared} testId="step-up-code" onDone={done('totp')} />
          <SharedComputer checked={shared} onChange={setShared} />
        </div>
      )}
      {view === 'sms' && s.sms && <SmsStepUp sms={s.sms} onDone={done('sms')} others={otherButtons} onDidntGetIt={setSmsHelp} />}
      {view === 'recovery' && (
        <div className="space-y-3" data-testid="step-up-method-recovery">
          <p className="text-sm text-muted">{t('stepUp.recoveryHint')}</p>
          <MfaCodeForm mode="recovery" testId="step-up-recovery" onDone={done('recovery')} />
        </div>
      )}
      {!(view === 'sms' && smsHelp) && (
        <div className="border-t border-line pt-3" data-testid="step-up-other-ways">
          {others.length > 0 && <p className="mb-1 text-xs text-faint">{t('stepUp.otherWays')}</p>}
          {otherButtons}
          {/* every way lost: the reset paths docs/MFA-RESET.md has (the owner, the server's operator, hosting support) */}
          <p className={`text-xs text-muted ${others.length > 0 ? 'mt-2' : ''}`} data-testid="step-up-lost-all">{t('stepUp.lostAll')}</p>
        </div>
      )}
    </div>
  )
}

function OtherWay({ icon, label, onClick, testId }: { icon: ReactNode; label: string; onClick: () => void; testId: string }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 text-left text-sm text-accent-text hover:bg-hover max-md:min-h-11" data-testid={testId}>
      {icon}<span className="min-w-0 flex-1">{label}</span>
    </button>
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
      <Button className="w-full" onClick={() => setAttempt((n) => n + 1)} data-testid="step-up-codes-retry">{t('common.retry')}</Button>
    </div>
  )
}
