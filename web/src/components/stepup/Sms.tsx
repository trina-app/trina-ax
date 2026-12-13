// Text-message (SMS) codes for the admin step-up (server/src/auth/sms.ts, docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md),
// hosted servers only (Me.session.stepUp.smsAvailable / .sms):
// - SmsSetup: add or change the number: "+82" and the number, the consent line (a required tick, its words fixed by the
//   plan's privacy review), "Send code", then the 6 digits (the first method also brings the recovery codes). A person
//   with no method yet gives the password again (ReauthDialog); one with a method needs a stepped-up sign-in first.
// - SmsStepUp: "We'll text a code to •••• 1234" and "Send code" (never sent on its own, so opening Admin costs nothing
//   until asked), then the code. "Didn't get it?" after SMS_DIDNT_GET_IT_SEC: Resend (greyed with a countdown until the
//   limit allows) and the other ways. Paused (the hosting service is off): says so, nobody is locked out.
// The number is never shown back beyond its last 4 digits.
import { useEffect, useState, type ReactNode } from 'react'
import { APP_PRIVACY_PATH } from '@mycel/shared/cloud-protocol/owner-claim'
import { SERVICE_HOSTS } from '@mycel/shared/service-hosts'
import type { SmsSent } from '@mycel/shared/api'
import { api, API, errorText, isApiError } from '../../lib/api'
import { formatResetTime } from '../../lib/format'
import { useLocale, useT } from '../../i18n'
import { readMeForStepUp } from '../../store/session'
import { passwordRefusal, ReauthDialog, type ReauthProof } from '../../pages/admin/common'
import { MfaCodeForm } from '../MfaCodeForm'
import { Button, Field, inputCls } from '../ui'
import { SharedComputer } from './SharedComputer'
import { StepFlow } from './StepFlow'
import { FlowLink } from './FlowLink'
import { CheckRow } from './SharedComputer'
import { ChevronLeft } from 'lucide-react'

/** "Didn't get it?" shows this long after a send (server/src/auth/sms.ts SMS_DIDNT_GET_IT_SEC) */
export const DIDNT_GET_IT_SEC = 30
/** the hosting service's privacy policy (the console's page: its SMS section names the processors) */
export const SMS_PRIVACY_URL = SERVICE_HOSTS.accountHost ? `https://${SERVICE_HOSTS.accountHost}${APP_PRIVACY_PATH}` : ''

/** "•••• 1234" */
export const masked = (last4: string) => `•••• ${last4}`

/** A Korean mobile number as typed after the "+82" box (010 1234 5678, 10 1234 5678, dashes or spaces): looks like one. */
export function phoneLooksRight(raw: string): boolean {
  const d = raw.replace(/[\s().-]/g, '')
  return /^0?10\d{8}$/.test(d)
}

/** A send refused, in plain words: the limit with the time it lifts, a refused number, paused, or the server's words. */
function sendError(e: unknown, locale: ReturnType<typeof useLocale>, t: ReturnType<typeof useT>): string {
  const reason = isApiError(e) ? e.body.params?.reason : undefined
  if (isApiError(e, 'rate_limited') && reason === 'sms_limit' && typeof e.body.params?.until === 'string') return t('sms.tooMany', { time: formatResetTime(e.body.params.until, locale) })
  if (reason === 'refused_number') return t('sms.refused')
  if (reason === 'sms_paused' || reason === 'sms_unavailable') return t('sms.paused')
  if (reason === 'sms_broken') return t('sms.broken')
  return errorText(e, locale, t('error.network'))
}

/** seconds since `at` (ms), ticking every second while mounted */
function useSince(at: number | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (at === null) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [at])
  return at === null ? 0 : Math.max(0, Math.floor((now - at) / 1000))
}

interface Sent { at: number; last4: string; resendAfterSec: number }

/** "Didn't get it?" after DIDNT_GET_IT_SEC: Resend (with a countdown until the limit allows) and, for a step-up, the
 * other ways. */
function DidntGetIt({ sent, resend, busy, children }: { sent: Sent; resend: () => void; busy: boolean; children?: ReactNode }) {
  const t = useT()
  const since = useSince(sent.at)
  if (since < DIDNT_GET_IT_SEC) return null
  const left = Math.max(0, sent.resendAfterSec - since)
  return (
    <div className="space-y-1 border-t border-line pt-3" data-testid="sms-didnt-get-it">
      <p className="text-xs text-faint">{t('sms.didntGetIt')}</p>
      <Button size="sm" busy={busy} disabled={left > 0} onClick={resend} data-testid="sms-resend">
        {left > 0 ? t('sms.resendIn', { sec: left }) : t('sms.resend')}
      </Button>
      {children}
    </div>
  )
}

/** The consent line and its required tick: what the number is for, how long it is kept and that it is optional, with the
 * privacy policy link; the processors (where each text goes) behind "Learn more", in the page, one tap away. The
 * meaning is the plan's privacy-reviewed text (docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md "Privacy"), in the
 * app's plain tone. */
function Consent({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const t = useT()
  const [more, setMore] = useState(false)
  return (
    <div className="space-y-1">
      <CheckRow checked={checked} onChange={onChange} testId="sms-consent">
        <span className="text-muted">
          {t('sms.consent')}{' '}
          {SMS_PRIVACY_URL && <a href={SMS_PRIVACY_URL} target="_blank" rel="noopener noreferrer" className="text-accent-text underline" data-testid="sms-privacy">{t('sms.privacy')}</a>}
        </span>
      </CheckRow>
      <div className="pl-6.5">
        <button type="button" aria-expanded={more} aria-controls="sms-processors" onClick={() => setMore(!more)} className="touch-hit text-xs font-medium text-muted underline-offset-2 hover:text-ink hover:underline" data-testid="sms-consent-more">
          {t(more ? 'common.less' : 'teamSettings.learnMore')}
        </button>
        <p id="sms-processors" hidden={!more} className="mt-1 text-xs text-muted" data-testid="sms-processors">{t('sms.consentProcessors')}</p>
      </div>
    </div>
  )
}

export function SmsSetup({ onCodes, onStepUpNeeded, onRefused, testId = 'sms-setup' }: {
  /** confirmed: its new recovery codes (an empty list: the person keeps the codes they have) */
  onCodes: (codes: string[]) => void | Promise<void>
  /** the hosting service will not text this number (422 refused_number): the caller offers other ways instead of the
   * error here (the step-up's first-time card: the authenticator app first) */
  onRefused?: () => void
  /** the person has a method already and this sign-in is not stepped up: the caller shows the step-up */
  onStepUpNeeded?: () => void
  testId?: string
}) {
  const t = useT()
  const locale = useLocale()
  const [phone, setPhone] = useState('')
  const [consent, setConsent] = useState(false)
  const [sent, setSent] = useState<Sent | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [askPassword, setAskPassword] = useState(false)
  const [shared, setShared] = useState(false)

  const took = (r: SmsSent) => setSent({ at: Date.now(), last4: r.last4, resendAfterSec: r.resendAfterSec })

  /** null: sent; else the refusal's words for the password dialog (a wrong password) */
  const send = async (proof?: ReauthProof): Promise<string | null> => {
    if (!phoneLooksRight(phone)) { setError(t('sms.numberProblem')); return null }
    if (!consent) { setError(t('sms.consentNeeded')); return null }
    setBusy(true)
    setError(null)
    try {
      took(await api.call(API.startSmsEnrolment, { body: { phone: `+82${phone.replace(/[\s().-]/g, '').replace(/^0/, '')}`, consent: true, ...(proof ?? {}) } }))
      setAskPassword(false)
      return null
    } catch (e) {
      if (proof) {
        const refused = passwordRefusal(e, locale)
        if (refused) return refused
      }
      setAskPassword(false)
      const reason = isApiError(e) ? e.body.params?.reason : undefined
      if (isApiError(e, 'forbidden') && reason === 'reauth_required' && !proof) setAskPassword(true)
      else if (isApiError(e, 'forbidden') && reason === 'step_up_required') { void readMeForStepUp(); onStepUpNeeded?.() }
      else if (reason === 'refused_number' && onRefused) onRefused()
      else setError(sendError(e, locale, t))
      return null
    } finally {
      setBusy(false)
    }
  }
  const resend = async () => {
    setBusy(true)
    setError(null)
    try { took(await api.call(API.sendSmsCode, { body: { purpose: 'enrol' } })) } catch (e) { setError(sendError(e, locale, t)) } finally { setBusy(false) }
  }

  const flow = <StepFlow steps={[t('sms.stepNumber'), t('sms.stepCode')]} at={sent ? 1 : 0} testId={`${testId}-steps`} />
  if (!sent) {
    return (
      <form className="space-y-3" data-testid={testId} data-step="number" noValidate onSubmit={(e) => { e.preventDefault(); void send() }}>
        <div className="pb-2">{flow}</div>
        <p className="text-xs text-muted" data-testid="sms-warning">{t('settings.twoStep.smsWarning')}</p>
        <Field label={t('sms.number')} hint={t('sms.numberHint')}>
          <div className="flex items-stretch gap-2">
            <span className="flex items-center rounded-lg border border-line bg-canvas px-3 text-sm text-muted" aria-hidden>+82</span>
            <input className={inputCls} name="phone" type="tel" inputMode="tel" autoComplete="tel-national" value={phone} onChange={(e) => setPhone(e.target.value)}
              placeholder="010 1234 5678" maxLength={20} aria-label={`${t('sms.number')} (+82)`} data-testid="sms-phone" />
          </div>
        </Field>
        <Consent checked={consent} onChange={setConsent} />
        {error && <p role="alert" className="text-sm text-danger" data-testid={`${testId}-error`}>{error}</p>}
        <Button type="submit" variant="primary" className="w-full" busy={busy} data-testid="sms-send">{t('sms.sendCode')}</Button>
        {askPassword && (
          <ReauthDialog title={t('sms.enrolTitle')} body={t('sms.setUpBody')} confirm={t('mfa.continue')} onClose={() => setAskPassword(false)} onConfirm={(proof) => send(proof)} />
        )}
      </form>
    )
  }
  return (
    <div className="space-y-3" data-testid={testId} data-step="code">
      <div className="pb-2">{flow}</div>
      <p className="text-sm text-muted" data-testid="sms-sent">{t('sms.sentTo', { number: masked(sent.last4) })} {t('sms.codeHint')}</p>
      <MfaCodeForm mode="sms-enrol" shared={shared} testId={`${testId}-code`} onDone={(codes) => onCodes(codes ?? [])} />
      <SharedComputer checked={shared} onChange={setShared} />
      {error && <p role="alert" className="text-sm text-danger" data-testid={`${testId}-error`}>{error}</p>}
      <DidntGetIt sent={sent} resend={() => void resend()} busy={busy} />
      <FlowLink icon={<ChevronLeft size={15} aria-hidden />} label={t('stepUp.setup.prev')} onClick={() => { setSent(null); setError(null) }} testId={`${testId}-prev`} />
    </div>
  )
}

/** The step-up with a texted code. `others`: the other ways, shown under "Didn't get it?" once it shows (and by the
 * caller under "Try another way" until then: `onDidntGetIt`). */
export function SmsStepUp({ sms, onDone, others, onDidntGetIt }: {
  sms: { last4: string; paused: boolean; broken?: true }
  onDone: () => void | Promise<void>
  others?: ReactNode
  onDidntGetIt?: (shown: boolean) => void
}) {
  const t = useT()
  const locale = useLocale()
  const [sent, setSent] = useState<Sent | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [shared, setShared] = useState(false)
  const since = useSince(sent?.at ?? null)
  const shown = !!sent && since >= DIDNT_GET_IT_SEC
  useEffect(() => { onDidntGetIt?.(shown) }, [shown, onDidntGetIt])

  if (sms.broken) return <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="note" data-testid="sms-broken">{t('sms.broken')}</p>
  if (sms.paused) return <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="note" data-testid="sms-paused">{t('sms.paused')}</p>
  const send = async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await api.call(API.sendSmsCode, { body: {} })
      setSent({ at: Date.now(), last4: r.last4, resendAfterSec: r.resendAfterSec })
    } catch (e) {
      // paused or locked meanwhile: the account says so (the screen follows it)
      if (isApiError(e) && (e.body.params?.reason === 'sms_paused' || e.body.params?.reason === 'sms_broken' || e.body.params?.reason === 'step_up_locked')) void readMeForStepUp()
      setError(sendError(e, locale, t))
    } finally {
      setBusy(false)
    }
  }
  if (!sent) {
    return (
      <div className="space-y-3" data-testid="sms-step-up" data-step="ask">
        <p className="text-sm text-muted">{t('sms.willText', { number: masked(sms.last4) })}</p>
        {error && <p role="alert" className="text-sm text-danger" data-testid="sms-error">{error}</p>}
        <Button variant="primary" className="w-full" busy={busy} onClick={() => void send()} data-testid="sms-send">{t('sms.sendCode')}</Button>
      </div>
    )
  }
  return (
    <div className="space-y-3" data-testid="sms-step-up" data-step="code">
      <p className="text-sm text-muted" data-testid="sms-sent">{t('sms.sentTo', { number: masked(sent.last4) })} {t('sms.codeHint')}</p>
      <MfaCodeForm mode="sms" shared={shared} testId="step-up-sms-code" onDone={onDone} />
      <SharedComputer checked={shared} onChange={setShared} />
      {error && <p role="alert" className="text-sm text-danger" data-testid="sms-error">{error}</p>}
      <DidntGetIt sent={sent} resend={() => void send()} busy={busy}>{others}</DidntGetIt>
    </div>
  )
}
