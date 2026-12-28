// Adding an authenticator app, in plain words (server/src/routes/auth.ts startMfaEnrolment, confirmMfaEnrolment): get
// an app (Google Authenticator or Microsoft Authenticator, as words and store links, no logos), add this account to it
// (the QR code; on a phone "Add to authenticator app" opens the app with the otpauth:// address; "Copy the setup key"
// as the fallback, which also shows it) and, on the same screen, type the 6 numbers it shows: two short screens, no step
// bar (docs/decisions/20261216-step-up-dialogs.md). The first method of a person without Google asks for the password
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
import { FlowActions, type FlowBack } from './FlowActions'
import { AUTHENTICATOR_STORE_LINKS } from '@mycel/shared'

/** Google Authenticator in each store (plain links, no store badges or logos: shared/src/authenticator-apps.ts) */
export const STORE_LINKS = AUTHENTICATOR_STORE_LINKS

/** Which store links to show: a phone's own store; none on a computer (the app goes on the phone, and the link would open
 * the store on the computer). */
export function storesFor(p: ReturnType<typeof platform>): ('appStore' | 'googlePlay')[] {
  if (p === 'ios') return ['appStore']
  if (p === 'android') return ['googlePlay']
  return []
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

export function AuthenticatorSetup({ onCodes, onStepUpNeeded, back, testId = 'authenticator-setup' }: {
  /** confirmed: its new recovery codes (an empty list: the person keeps the codes they have) */
  onCodes: (codes: string[]) => void | Promise<void>
  /** the person has a method already and this sign-in is not stepped up: the caller shows the step-up */
  onStepUpNeeded?: () => void
  /** the way back from the first step (the step-up's "Choose another way") */
  back?: FlowBack
  testId?: string
}) {
  const t = useT()
  const locale = useLocale()
  const [step, setStep] = useState<'app' | 'add'>('app')
  const [showKey, setShowKey] = useState(false)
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
      setStep('add')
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

  // back on the first step after the key was made: Next shows the same key again (a new one would end the one already
  // added to the app, and ask for the password again)
  if (step === 'app' || !enrolment) {
    return (
      <div className="space-y-4" data-testid={testId} data-step="app">
        <p className="text-sm text-muted">{t('stepUp.setup.getApp')}</p>
        {storesFor(platform()).map((s) => (
          <LinkButton key={s} size="sm" href={STORE_LINKS[s]} data-testid={`${testId}-${s}`}>{t(s === 'appStore' ? 'stepUp.setup.appStore' : 'stepUp.setup.googlePlay')}</LinkButton>
        ))}
        {error && <p role="alert" className="text-sm text-danger" data-testid={`${testId}-error`}>{error}</p>}
        <FlowActions back={back}>
          <Button variant="primary" busy={busy} onClick={() => { if (enrolment) setStep('add'); else void start() }} data-testid={`${testId}-next`}>{t('stepUp.setup.next')}</Button>
        </FlowActions>
        {askPassword && (
          <ReauthDialog title={t('mfa.enrolTitle')} body={t('settings.twoStep.setUpBody')} confirm={t('mfa.continue')} onClose={() => setAskPassword(false)} onConfirm={(proof) => start(proof)} />
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4" data-testid={testId} data-step="add">
      <p className="text-sm text-muted">{t(onPhone() ? 'stepUp.setup.tapAdd' : 'stepUp.setup.scan')}</p>
      {onPhone() && (
        <a href={enrolment.otpauthUrl} className={buttonClass({ variant: 'secondary', className: 'w-full' })} data-testid={`${testId}-open-app`}>{t('stepUp.setup.addToApp')}</a>
      )}
      <div className="flex flex-col items-center gap-1">
        <QrCode text={enrolment.otpauthUrl} label={t('mfa.qrLabel')} />
        <Button size="sm" variant="ghost" onClick={() => { setShowKey(true); void copy(enrolment.secret) }} data-testid={`${testId}-copy-key`}>
          {t(copied ? 'stepUp.setup.keyCopied' : 'stepUp.setup.copyKey')}
        </Button>
        {showKey && <SetupKey secret={enrolment.secret} />}
      </div>
      <MfaCodeForm mode="enrol" shared={shared} label={t('stepUp.setup.codeHint')} submitLabel={t('settings.twoStep.add')} testId={`${testId}-code`}
        back={{ label: t('stepUp.setup.prev'), onClick: () => setStep('app'), testId: `${testId}-prev` }} onDone={(codes) => onCodes(codes ?? [])}>
        <SharedComputer checked={shared} onChange={setShared} />
      </MfaCodeForm>
    </div>
  )
}
