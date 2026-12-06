// Adding an authenticator app, in plain words (server/src/routes/auth.ts startMfaEnrolment, confirmMfaEnrolment): get
// an app (Google Authenticator or Microsoft Authenticator, as words and store links, no logos), add this account to it
// (the QR code; on a phone "Add to authenticator app" opens the app with the otpauth:// address; "Copy the setup key"
// as the fallback), then type the 6 numbers it shows: three screens under one step indicator (StepFlow.tsx), never a
// lone numbered heading. The first method of a person without Google asks for the password
// again, or a fresh Google check without one (403 reauth_required: ReauthDialog), Google-linked or not; a person who has a
// method already needs a stepped-up sign-in (403 step_up_required). Used by the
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
import { StepFlow } from './StepFlow'
import { FlowLink } from './FlowLink'
import { ChevronLeft } from 'lucide-react'
import { AUTHENTICATOR_STORE_LINKS } from '@mycel/shared'

/** Google Authenticator in each store (plain links, no store badges or logos: shared/src/authenticator-apps.ts) */
export const STORE_LINKS = AUTHENTICATOR_STORE_LINKS

/** Which store links to show: a phone's own store, both on a computer. */
export function storesFor(p: ReturnType<typeof platform>): ('appStore' | 'googlePlay')[] {
  if (p === 'ios') return ['appStore']
  if (p === 'android') return ['googlePlay']
  return ['appStore', 'googlePlay']
}

/** The setup key in blocks of 4 characters (an app's "enter a setup key" accepts it with or without spaces). */
export const keyBlocks = (secret: string): string[] => secret.replace(/\s+/g, '').match(/.{1,4}/g) ?? []

/** The setup key, monospace, wrapping only between its blocks: never one character alone on a line at a phone's width
 * (QA 2026-12-05). A copy of the selection gives the key with single spaces. */
function SetupKey({ secret }: { secret: string }) {
  return (
    <code className="flex max-w-full select-all flex-wrap justify-center gap-x-2 gap-y-1 rounded bg-canvas px-2 py-1 font-mono text-sm tracking-wider" data-testid="mfa-secret">
      {keyBlocks(secret).map((b, i) => <span key={i} className="whitespace-nowrap">{b}{' '}</span>)}
    </code>
  )
}

/** A phone: the authenticator app is on this device, so "Add to authenticator app" opens it directly. */
const onPhone = () => clientKind() === 'mobile' || platform() === 'ios' || platform() === 'android'

export function AuthenticatorSetup({ onCodes, onStepUpNeeded, testId = 'authenticator-setup' }: {
  /** confirmed: its new recovery codes (an empty list: the person keeps the codes they have) */
  onCodes: (codes: string[]) => void | Promise<void>
  /** the person has a method already and this sign-in is not stepped up: the caller shows the step-up */
  onStepUpNeeded?: () => void
  testId?: string
}) {
  const t = useT()
  const locale = useLocale()
  const [step, setStep] = useState<'app' | 'scan' | 'code'>('app')
  const [enrolment, setEnrolment] = useState<MfaEnrolment | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [askPassword, setAskPassword] = useState(false)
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
      else if (isApiError(e, 'forbidden') && reason === 'step_up_required') { void readMeForStepUp(); onStepUpNeeded?.() }
      else setError(errorText(e, locale, t('error.network')))
      return null
    } finally {
      setBusy(false)
    }
  }

  const steps = [t('stepUp.setup.step1'), t('stepUp.setup.step2'), t('stepUp.setup.step3')]
  const at = step === 'app' || !enrolment ? 0 : step === 'scan' ? 1 : 2
  const flow = <StepFlow steps={steps} at={at} testId={`${testId}-steps`} />

  // back on the first step after the key was made: "I have the app" shows the same key again (a new one would end the
  // one already added to the app, and ask for the password again)
  if (step === 'app' || !enrolment) {
    return (
      <div className="space-y-5" data-testid={testId} data-step="app">
        {flow}
        <div className="space-y-3">
          <p className="text-sm text-muted">{t('stepUp.setup.getApp')}</p>
          <div className="flex flex-wrap gap-2">
            {storesFor(platform()).map((s) => (
              <LinkButton key={s} size="sm" href={STORE_LINKS[s]} data-testid={`${testId}-${s}`}>{t(s === 'appStore' ? 'stepUp.setup.appStore' : 'stepUp.setup.googlePlay')}</LinkButton>
            ))}
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-danger" data-testid={`${testId}-error`}>{error}</p>}
        <Button variant="primary" className="w-full" busy={busy} onClick={() => { if (enrolment) setStep('scan'); else void start() }} data-testid={`${testId}-have-app`}>{t('stepUp.setup.haveApp')}</Button>
        {askPassword && (
          <ReauthDialog title={t('mfa.enrolTitle')} body={t('settings.twoStep.setUpBody')} confirm={t('mfa.continue')} onClose={() => setAskPassword(false)} onConfirm={(proof) => start(proof)} />
        )}
      </div>
    )
  }

  if (step === 'scan') {
    return (
      <div className="space-y-5" data-testid={testId} data-step="scan">
        {flow}
        <p className="text-sm text-muted">{t(onPhone() ? 'stepUp.setup.tapAdd' : 'stepUp.setup.scan')}</p>
        {onPhone() && (
          <a href={enrolment.otpauthUrl} className={buttonClass({ variant: 'secondary', className: 'w-full' })} data-testid={`${testId}-open-app`}>{t('stepUp.setup.addToApp')}</a>
        )}
        <div className="flex flex-col items-center gap-2">
          <QrCode text={enrolment.otpauthUrl} label={t('mfa.qrLabel')} />
          <Button size="sm" variant="ghost" onClick={() => void copy(enrolment.secret)} data-testid={`${testId}-copy-key`}>
            {t(copied ? 'stepUp.setup.keyCopied' : 'stepUp.setup.copyKey')}
          </Button>
          <SetupKey secret={enrolment.secret} />
        </div>
        <Button variant="primary" className="w-full" onClick={() => setStep('code')} data-testid={`${testId}-next`}>{t('stepUp.setup.next')}</Button>
        <FlowLink icon={<ChevronLeft size={15} aria-hidden />} label={t('stepUp.setup.prev')} onClick={() => setStep('app')} testId={`${testId}-prev`} />
      </div>
    )
  }

  return (
    <div className="space-y-5" data-testid={testId} data-step="code">
      {flow}
      <div className="space-y-3">
        <p className="text-sm text-muted">{t('stepUp.setup.codeHint')}</p>
        <MfaCodeForm mode="enrol" shared={shared} testId={`${testId}-code`} onDone={(codes) => onCodes(codes ?? [])} />
        <SharedComputer checked={shared} onChange={setShared} />
      </div>
      <FlowLink icon={<ChevronLeft size={15} aria-hidden />} label={t('stepUp.setup.prev')} onClick={() => setStep('scan')} testId={`${testId}-prev`} />
    </div>
  )
}
