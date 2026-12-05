// Adding an authenticator app, in plain words (server/src/routes/auth.ts startMfaEnrolment, confirmMfaEnrolment): get
// an app (Google Authenticator or Microsoft Authenticator, as words and store links, no logos), add this account to it
// (the QR code; on a phone "Add to authenticator app" opens the app with the otpauth:// address; "Copy the setup key"
// as the fallback), then type the 6 numbers it shows. The first method of a person without Google asks for the password
// again (403 reauth_required: ReauthDialog); a person with no method but a linked Google login confirms with Google first
// (409 google_first); a person who has a method already needs a stepped-up sign-in (403 step_up_required). Used by the
// step-up's first-time setup (StepUp.tsx) and by Settings › Two-step verification (settings/TwoStepSignIn.tsx).
import { useState } from 'react'
import type { MfaEnrolment } from '@mycel/shared/api'
import { api, API, errorText, isApiError } from '../../lib/api'
import { clientKind } from '../../lib/desktop'
import { platform } from '../../lib/pwa'
import { useLocale, useT } from '../../i18n'
import { readMeForStepUp } from '../../store/session'
import { passwordRefusal, ReauthDialog, type ReauthProof } from '../../pages/admin/common'
import { MfaCodeForm } from '../MfaCodeForm'
import QrCode from '../QrCode'
import { Button, buttonClass, LinkButton, useCopy } from '../ui'
import { SharedComputer } from './SharedComputer'
import { AUTHENTICATOR_STORE_LINKS } from '@mycel/shared'

/** Google Authenticator in each store (plain links, no store badges or logos: shared/src/authenticator-apps.ts) */
export const STORE_LINKS = AUTHENTICATOR_STORE_LINKS

/** Which store links to show: a phone's own store, both on a computer. */
export function storesFor(p: ReturnType<typeof platform>): ('appStore' | 'googlePlay')[] {
  if (p === 'ios') return ['appStore']
  if (p === 'android') return ['googlePlay']
  return ['appStore', 'googlePlay']
}

/** A phone: the authenticator app is on this device, so "Add to authenticator app" opens it directly. */
const onPhone = () => clientKind() === 'mobile' || platform() === 'ios' || platform() === 'android'

export function AuthenticatorSetup({ onCodes, onGoogleFirst, onStepUpNeeded, testId = 'authenticator-setup' }: {
  /** confirmed: its new recovery codes (an empty list: the person keeps the codes they have) */
  onCodes: (codes: string[]) => void | Promise<void>
  /** the server wants Confirm with Google first (no method yet, Google linked): the caller offers it */
  onGoogleFirst?: () => void
  /** the person has a method already and this sign-in is not stepped up: the caller shows the step-up */
  onStepUpNeeded?: () => void
  testId?: string
}) {
  const t = useT()
  const locale = useLocale()
  const [step, setStep] = useState<'app' | 'scan'>('app')
  const [enrolment, setEnrolment] = useState<MfaEnrolment | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [askPassword, setAskPassword] = useState(false)
  const [googleFirst, setGoogleFirst] = useState(false)
  const [shared, setShared] = useState(false)
  const { copied, copy } = useCopy(2500)

  /** null: started; else the refusal's words for the password dialog (a wrong password) */
  const start = async (proof?: ReauthProof): Promise<string | null> => {
    setBusy(true)
    setError(null)
    try {
      const e = await api.call(API.startMfaEnrolment, { body: { ...(proof ?? {}) } })
      setEnrolment(e)
      setAskPassword(false)
      setStep('scan')
      return null
    } catch (e) {
      if (proof) {
        const refused = passwordRefusal(e, locale)
        if (refused) return refused
      }
      setAskPassword(false)
      const reason = isApiError(e) ? e.body.params?.reason : undefined
      if (isApiError(e, 'forbidden') && reason === 'reauth_required' && !proof) setAskPassword(true)
      else if (isApiError(e, 'conflict') && reason === 'google_first') { setGoogleFirst(true); onGoogleFirst?.() }
      else if (isApiError(e, 'forbidden') && reason === 'step_up_required') { void readMeForStepUp(); onStepUpNeeded?.() }
      else setError(errorText(e, locale, t('error.network')))
      return null
    } finally {
      setBusy(false)
    }
  }

  if (googleFirst) {
    return <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="alert" data-testid={`${testId}-google-first`}>{t('stepUp.setup.googleFirst')}</p>
  }

  if (step === 'app' || !enrolment) {
    return (
      <div className="space-y-3" data-testid={testId} data-step="app">
        <h3 className="text-sm font-semibold text-ink">{t('stepUp.setup.step1')}</h3>
        <p className="text-sm text-muted">{t('stepUp.setup.getApp')}</p>
        <div className="flex flex-wrap gap-2">
          {storesFor(platform()).map((s) => (
            <LinkButton key={s} size="sm" href={STORE_LINKS[s]} data-testid={`${testId}-${s}`}>{t(s === 'appStore' ? 'stepUp.setup.appStore' : 'stepUp.setup.googlePlay')}</LinkButton>
          ))}
        </div>
        {error && <p role="alert" className="text-sm text-danger" data-testid={`${testId}-error`}>{error}</p>}
        <Button variant="primary" className="w-full" busy={busy} onClick={() => void start()} data-testid={`${testId}-have-app`}>{t('stepUp.setup.haveApp')}</Button>
        {askPassword && (
          <ReauthDialog title={t('mfa.enrolTitle')} body={t('settings.twoStep.setUpBody')} confirm={t('mfa.continue')} onClose={() => setAskPassword(false)} onConfirm={(proof) => start(proof)} />
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4" data-testid={testId} data-step="scan">
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-ink">{t('stepUp.setup.step2')}</h3>
        <p className="text-sm text-muted">{t(onPhone() ? 'stepUp.setup.tapAdd' : 'stepUp.setup.scan')}</p>
        {onPhone() && (
          <a href={enrolment.otpauthUrl} className={buttonClass({ variant: 'secondary', className: 'w-full' })} data-testid={`${testId}-open-app`}>{t('stepUp.setup.addToApp')}</a>
        )}
        <div className="flex flex-col items-center gap-2">
          <QrCode text={enrolment.otpauthUrl} label={t('mfa.qrLabel')} />
          <Button size="sm" variant="ghost" onClick={() => void copy(enrolment.secret)} data-testid={`${testId}-copy-key`}>
            {t(copied ? 'stepUp.setup.keyCopied' : 'stepUp.setup.copyKey')}
          </Button>
          <code className="select-all break-all rounded bg-canvas px-2 py-1 text-center font-mono text-xs" data-testid="mfa-secret">{enrolment.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
        </div>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-ink">{t('stepUp.setup.step3')}</h3>
        <MfaCodeForm mode="enrol" shared={shared} testId={`${testId}-code`} onDone={(codes) => onCodes(codes ?? [])} />
        <SharedComputer checked={shared} onChange={setShared} />
      </div>
    </div>
  )
}
