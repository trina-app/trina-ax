// Text-message checks for the admin step-up (server/src/auth/sms.ts, docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md
// section 6), hosted servers only (Me.session.stepUp.smsAvailable / .smsCountries / .sms). Google sends and checks the
// code on the hosting service's phone-check page, framed here (PhoneCheck); this app never sees a code.
// - SmsSetup: add or change the number: the country (the hosting service's list, plus "Other country", which says at
//   once that we can't text there yet), the number, the consent line (a required tick), Continue, then the check in the
//   frame (the first method also brings the recovery codes). A person with no method yet gives the password again
//   (ReauthDialog); one with a method needs a stepped-up sign-in first.
// - SmsStepUp: "We'll text a code to •••• 1234" and "Send code" (never sent on its own, so opening Admin costs nothing
//   until asked), then the check in the frame. Paused (the hosting service is off): says so, nobody is locked out.
// The number is never shown back beyond its last 4 digits.
import { useEffect, useMemo, useRef, useState } from 'react'
import { APP_PRIVACY_PATH } from '@mycel/shared/cloud-protocol/owner-claim'
import { parsePhoneCheckMessage, PHONE_CHECK_MESSAGE, type PhoneCheckCloseReason } from '@mycel/shared/cloud-protocol/sms'
import { callingCodeOf, phoneE164 } from '@mycel/shared/phone-countries'
import { SERVICE_HOSTS } from '@mycel/shared/service-hosts'
import type { SmsCheck } from '@mycel/shared/api'
import { api, API, errorText, isApiError } from '../../lib/api'
import { formatResetTime } from '../../lib/format'
import { useLocale, useT } from '../../i18n'
import { readMeForStepUp, useSession } from '../../store/session'
import { passwordRefusal, ReauthDialog, type ReauthProof } from '../../pages/admin/common'
import { Button, Field, inputCls } from '../ui'
import { SharedComputer } from './SharedComputer'
import { StepFlow } from './StepFlow'
import { FlowLink } from './FlowLink'
import { CheckRow } from './SharedComputer'
import { ChevronLeft } from 'lucide-react'

/** the hosting service's privacy policy (the console's page: its SMS section names the processors) */
export const SMS_PRIVACY_URL = SERVICE_HOSTS.accountHost ? `https://${SERVICE_HOSTS.accountHost}${APP_PRIVACY_PATH}` : ''
/** the picker's value for a country texts do not go to yet */
const OTHER = 'other'

/** "•••• 1234" */
export const masked = (last4: string) => `•••• ${last4}`

/** The country the picker starts on: the browser's region, else the app language's usual one, when texts go there. */
export function defaultCountry(countries: readonly string[], locale: string, languages: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages ?? []): string {
  const regions = languages.map((l) => l.split('-')[1]?.toUpperCase()).filter((r): r is string => !!r && /^[A-Z]{2}$/.test(r))
  const byLocale: Record<string, string> = { ko: 'KR', ja: 'JP', id: 'ID', es: 'ES', zh: 'TW', en: 'US' }
  return [...regions, byLocale[locale] ?? ''].find((c) => countries.includes(c)) ?? ''
}

/** The countries texts go to, by name in the app's language, each with its calling code. */
function countryOptions(countries: readonly string[], locale: string): { code: string; label: string }[] {
  let names: Intl.DisplayNames | null = null
  try { names = new Intl.DisplayNames([locale], { type: 'region' }) } catch { /* an old browser: the codes */ }
  return countries.filter((c) => callingCodeOf(c)).map((c) => ({ code: c, name: names?.of(c) ?? c }))
    .sort((x, y) => x.name.localeCompare(y.name, locale))
    .map((o) => ({ code: o.code, label: `${o.name} (+${callingCodeOf(o.code)})` }))
}

/** A start or a finish refused, in plain words: the limit with the time it lifts, a refused number, paused, or the
 * server's words. */
function sendError(e: unknown, locale: ReturnType<typeof useLocale>, t: ReturnType<typeof useT>): string {
  const reason = isApiError(e) ? e.body.params?.reason : undefined
  if (isApiError(e, 'rate_limited') && reason === 'sms_limit' && typeof e.body.params?.until === 'string') return t('sms.tooMany', { time: formatResetTime(e.body.params.until, locale) })
  if (reason === 'refused_number') return t('sms.refused')
  if (reason === 'bad_number') return t('sms.numberProblem')
  if (reason === 'sms_paused' || reason === 'sms_unavailable') return t('sms.paused')
  if (reason === 'sms_broken') return t('sms.broken')
  if (reason === 'sms_check_failed' || reason === 'sms_failed') return t('sms.checkFailed')
  return errorText(e, locale, t('error.network'))
}

/** how long the page may take to say `ready` before the screen says it did not open */
export const PHONE_CHECK_READY_MS = 20_000

/** What one window message means for the check in the frame `frame` (at `origin`): only a message from that very
 * window, at that origin, about this check counts; anything else (another window or frame, another origin, another
 * check's nonce, not a phone-check message) is null. */
export type PhoneCheckAction = { do: 'ticket' } | { do: 'height'; px: number } | { do: 'done' } | { do: 'closed'; reason: PhoneCheckCloseReason }
export function phoneCheckAction(e: { source: unknown; origin: string; data: unknown }, frame: unknown, origin: string, nonce: string): PhoneCheckAction | null {
  if (!frame || e.source !== frame || e.origin !== origin) return null
  const m = parsePhoneCheckMessage(e.data)
  if (!m) return null
  if (m.event === 'ready') return { do: 'ticket' }
  if (m.event === 'height') return { do: 'height', px: Math.min(900, Math.max(160, m.px)) }
  if (m.event === 'done') return m.nonce === nonce ? { do: 'done' } : null
  if (m.event === 'closed') return m.nonce === null || m.nonce === nonce ? { do: 'closed', reason: m.reason } : null
  return null
}

/** The ticket, to the frame's window only and only at the page's origin (a frame that navigated elsewhere gets nothing). */
export function sendTicket(win: Pick<Window, 'postMessage'>, origin: string, ticket: string): void {
  win.postMessage({ type: PHONE_CHECK_MESSAGE, v: 1, event: 'ticket', ticket }, origin)
}

/**
 * The phone check in a frame: the hosting service's page (check.frameUrl) says `ready`, gets the ticket (only from and
 * to that frame, at its origin: never in an address), Google texts and checks the code there, and the page says
 * `done` (or `closed` with a reason). On `done` this server is told (`finish`); its refusal comes back through
 * `onFailed`. Messages from any other window or origin, or for another check, are ignored.
 */
export function PhoneCheck({ check, finish, onClosed, onFailed, onTimeout, testId = 'sms-check' }: {
  check: SmsCheck
  finish: (nonce: string) => Promise<void>
  onClosed: (reason: PhoneCheckCloseReason) => void
  onFailed: (e: unknown) => void
  /** the page did not say ready within PHONE_CHECK_READY_MS */
  onTimeout: () => void
  testId?: string
}) {
  const t = useT()
  const frame = useRef<HTMLIFrameElement>(null)
  const origin = useMemo(() => new URL(check.frameUrl).origin, [check.frameUrl])
  const [ready, setReady] = useState(false)
  const [height, setHeight] = useState(360)
  const [busy, setBusy] = useState(false)
  // the latest handlers, without listening again (a new listener could miss a message)
  const on = useRef({ finish, onClosed, onFailed, onTimeout })
  on.current = { finish, onClosed, onFailed, onTimeout }
  useEffect(() => {
    let finished = false
    const listen = (e: MessageEvent) => {
      const win = frame.current?.contentWindow
      const act = phoneCheckAction(e, win, origin, check.nonce)
      if (!act || !win) return
      if (act.do === 'ticket') {
        setReady(true)
        sendTicket(win, origin, check.ticket)
      } else if (act.do === 'height') setHeight(act.px)
      else if (act.do === 'done' && !finished) {
        finished = true
        setBusy(true)
        on.current.finish(check.nonce).catch((err: unknown) => on.current.onFailed(err)).finally(() => setBusy(false))
      } else if (act.do === 'closed' && !finished) {
        // the first `closed` counts: a newer page follows a reason an older team page does not know with `failed`
        finished = true
        on.current.onClosed(act.reason)
      }
    }
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  }, [origin, check.ticket, check.nonce])
  // the page never said ready (blocked, offline, a frame rule): said plainly, back to the start and the other ways
  useEffect(() => {
    if (ready) return
    const id = setTimeout(() => on.current.onTimeout(), PHONE_CHECK_READY_MS)
    return () => clearTimeout(id)
  }, [ready, check.nonce])
  return (
    <div className="space-y-2" data-testid={testId} data-ready={ready ? 'true' : 'false'}>
      {!ready && <p className="text-sm text-muted" role="status" data-testid={`${testId}-loading`}>{t('sms.frameLoading')}</p>}
      {busy && <p className="text-sm text-muted" role="status" data-testid={`${testId}-finishing`}>{t('sms.checking')}</p>}
      <iframe ref={frame} src={check.frameUrl} title={t('sms.frameTitle')} referrerPolicy="origin" style={{ height }}
        // no top navigation: the page (and reCAPTCHA in it) may run, keep its own origin, send forms and open popups
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
        className={`block w-full rounded-lg border border-line bg-surface ${ready && !busy ? '' : 'invisible absolute h-0'}`} data-testid={`${testId}-frame`} />
    </div>
  )
}

/** What a closed check means for the screen: back to the start (with words, or a fresh check once for an expired
 * ticket), or the caller's "can't text this number" (enrolment). */
function useCheckFlow(o: { restart: () => Promise<void>; onRefused?: () => void }) {
  const t = useT()
  const locale = useLocale()
  const [check, setCheck] = useState<SmsCheck | null>(null)
  const [error, setError] = useState<string | null>(null)
  const restarts = useRef(0)
  const closed = (reason: PhoneCheckCloseReason) => {
    setCheck(null)
    if (reason === 'cancel') return
    if (reason === 'bad_ticket' && restarts.current < 1) { restarts.current++; void o.restart(); return }
    if (reason === 'cant_text' && o.onRefused) { o.onRefused(); return }
    if (reason === 'texts_off') void readMeForStepUp()
    setError(t(reason === 'texts_off' ? 'sms.paused' : reason === 'cant_text' ? 'sms.refused' : reason === 'rate_limited' ? 'sms.tooManyLater' : reason === 'bot_check' ? 'sms.botCheck' : 'sms.checkFailed'))
  }
  const failed = (e: unknown) => {
    setCheck(null)
    if (isApiError(e) && (e.body.params?.reason === 'sms_paused' || e.body.params?.reason === 'step_up_locked')) void readMeForStepUp()
    setError(sendError(e, locale, t))
  }
  const timedOut = () => { setCheck(null); setError(t('sms.frameTimeout')) }
  /** a check the person started (not the one fresh restart after an expired ticket) */
  const started = (c: SmsCheck) => { restarts.current = 0; setCheck(c) }
  return { check, setCheck, started, error, setError, closed, failed, timedOut }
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
  /** texts do not go to this number's country yet ("Other country", 422 refused_number, or the page's cant_text): the
   * caller offers other ways instead of the error here (the step-up's first-time card: the authenticator app first) */
  onRefused?: () => void
  /** the person has a method already and this sign-in is not stepped up: the caller shows the step-up */
  onStepUpNeeded?: () => void
  testId?: string
}) {
  const t = useT()
  const locale = useLocale()
  const countries = useSession((x) => (x.status.kind === 'signed-in' ? x.status.me.session.stepUp?.smsCountries : undefined)) ?? []
  const options = useMemo(() => countryOptions(countries, locale), [countries, locale])
  const [country, setCountry] = useState(() => defaultCountry(countries, locale))
  const [phone, setPhone] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [askPassword, setAskPassword] = useState(false)
  const [shared, setShared] = useState(false)
  const flow = useCheckFlow({ onRefused, restart: async () => {
    try { flow.setCheck(await api.call(API.sendSmsCode, { body: { purpose: 'enrol' } })) } catch (e) { flow.failed(e) }
  } })
  const { error, setError } = flow

  /** null: started; else the refusal's words for the password dialog (a wrong password) */
  const start = async (proof?: ReauthProof): Promise<string | null> => {
    if (country === OTHER) { if (onRefused) onRefused(); else setError(t('sms.refused')); return null }
    if (!country) { setError(t('sms.countryNeeded')); return null }
    if (!phoneE164(phone, country)) { setError(t('sms.numberProblem')); return null }
    if (!consent) { setError(t('sms.consentNeeded')); return null }
    setBusy(true)
    setError(null)
    try {
      flow.started(await api.call(API.startSmsEnrolment, { body: { phone: phone.trim(), country, consent: true, ...(proof ?? {}) } }))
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
  const finish = async (nonce: string) => {
    const r = await api.call(API.confirmSmsEnrolment, { body: { nonce, ...(shared ? { trustDevice: false } : {}) } })
    await onCodes(r.recoveryCodes)
  }

  const steps = <StepFlow steps={[t('sms.stepNumber'), t('sms.stepCode')]} at={flow.check ? 1 : 0} testId={`${testId}-steps`} />
  if (!flow.check) {
    return (
      <form className="space-y-3" data-testid={testId} data-step="number" noValidate onSubmit={(e) => { e.preventDefault(); void start() }}>
        <div className="pb-2">{steps}</div>
        <p className="text-xs text-muted" data-testid="sms-warning">{t('settings.twoStep.smsWarning')}</p>
        <Field label={t('sms.country')}>
          <select className={inputCls} name="country" value={country} data-testid="sms-country" onChange={(e) => {
            setCountry(e.target.value)
            setError(null)
            // texts do not go there yet: said at once, before a number is typed
            if (e.target.value === OTHER) { if (onRefused) onRefused(); else setError(t('sms.refused')) }
          }}>
            {!country && <option value="" disabled>{t('sms.countryPick')}</option>}
            {options.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
            <option value={OTHER}>{t('sms.otherCountry')}</option>
          </select>
        </Field>
        <Field label={t('sms.number')} hint={t('sms.numberHint')}>
          <input className={inputCls} name="phone" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)}
            placeholder={country === 'KR' ? '010 1234 5678' : country && country !== OTHER ? `+${callingCodeOf(country) ?? ''}` : ''} maxLength={24} data-testid="sms-phone" />
        </Field>
        <Consent checked={consent} onChange={setConsent} />
        {error && <p role="alert" className="text-sm text-danger" data-testid={`${testId}-error`}>{error}</p>}
        <Button type="submit" variant="primary" className="w-full" busy={busy} data-testid="sms-send">{t('mfa.continue')}</Button>
        {askPassword && (
          <ReauthDialog title={t('sms.enrolTitle')} body={t('sms.setUpBody')} confirm={t('mfa.continue')} onClose={() => setAskPassword(false)} onConfirm={(proof) => start(proof)} />
        )}
      </form>
    )
  }
  return (
    <div className="space-y-3" data-testid={testId} data-step="code">
      <div className="pb-2">{steps}</div>
      <p className="text-sm text-muted" data-testid="sms-sent">{t('sms.checkFor', { number: masked(flow.check.last4) })}</p>
      <PhoneCheck check={flow.check} finish={finish} onClosed={flow.closed} onFailed={flow.failed} onTimeout={flow.timedOut} testId={`${testId}-check`} />
      <SharedComputer checked={shared} onChange={setShared} />
      <FlowLink icon={<ChevronLeft size={15} aria-hidden />} label={t('stepUp.setup.prev')} onClick={() => { flow.setCheck(null); setError(null) }} testId={`${testId}-prev`} />
    </div>
  )
}

/** The step-up with a text message: "Send code" opens the phone check of the confirmed number (the caller's other
 * ways stay under it). */
export function SmsStepUp({ sms, onDone }: {
  sms: { last4: string; paused: boolean; broken?: true }
  onDone: () => void | Promise<void>
}) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [shared, setShared] = useState(false)
  const open = async (fresh: boolean) => {
    setBusy(true)
    flow.setError(null)
    try {
      const c = await api.call(API.sendSmsCode, { body: {} })
      if (fresh) flow.started(c)
      else flow.setCheck(c)
    } catch (e) {
      flow.failed(e)
    } finally {
      setBusy(false)
    }
  }
  const flow = useCheckFlow({ restart: () => open(false) })
  const finish = async (nonce: string) => {
    await api.call(API.verifySms, { body: { nonce, ...(shared ? { trustDevice: false } : {}) } })
    await onDone()
  }

  if (sms.broken) return <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="note" data-testid="sms-broken">{t('sms.broken')}</p>
  if (sms.paused) return <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="note" data-testid="sms-paused">{t('sms.paused')}</p>
  if (!flow.check) {
    return (
      <div className="space-y-3" data-testid="sms-step-up" data-step="ask">
        <p className="text-sm text-muted">{t('sms.willText', { number: masked(sms.last4) })}</p>
        {flow.error && <p role="alert" className="text-sm text-danger" data-testid="sms-error">{flow.error}</p>}
        <Button variant="primary" className="w-full" busy={busy} onClick={() => void open(true)} data-testid="sms-send">{t('sms.sendCode')}</Button>
      </div>
    )
  }
  return (
    <div className="space-y-3" data-testid="sms-step-up" data-step="code">
      <p className="text-sm text-muted" data-testid="sms-sent">{t('sms.checkFor', { number: masked(flow.check.last4) })}</p>
      <PhoneCheck check={flow.check} finish={finish} onClosed={flow.closed} onFailed={flow.failed} onTimeout={flow.timedOut} testId="step-up-sms-check" />
      <SharedComputer checked={shared} onChange={setShared} />
    </div>
  )
}
