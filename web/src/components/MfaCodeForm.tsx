// The form of two-step sign-in's code (server/src/auth/mfa.ts): adding an authenticator app (its QR code and key, then
// a code from it; the ten recovery codes come back) at the sign-in code step (pages/Auth.tsx MfaGate) and in Settings ›
// Security (settings/TwoStepSignIn.tsx), and the code at each sign-in. A code too short to be one is said here, in the
// person's language, without asking the server (re-QA 12-03 NEW-C-1: the server's request check said it in English).
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { MfaEnrolment } from '@mycel/shared/api'
import { api, API, errorText, isApiError } from '../lib/api'
import { useLocale, useT } from '../i18n'
import QrCode from './QrCode'
import { Button, Field, inputCls } from './ui'

/** the code as sent: spaces left out (a code read off the app in two groups); a recovery code keeps its dash */
export const typedCode = (raw: string): string => raw.replace(/\s+/g, '')

/** Why this cannot be a code yet, or null: the app's code is 6 digits; a recovery code (signing in only) is 10 letters
 * and digits with or without its dash. */
export function codeProblem(raw: string, recoveryToo: boolean): 'mfa.codeSix' | 'mfa.codeSixOrRecovery' | null {
  const c = typedCode(raw)
  if (/^\d{6}$/.test(c)) return null
  if (recoveryToo && c.replace(/-/g, '').length === 10) return null
  return recoveryToo ? 'mfa.codeSixOrRecovery' : 'mfa.codeSix'
}

export function MfaCodeForm({ enrol, started, onReauthNeeded, onDone, submitBar = (c) => c, testId = 'mfa-gate', trustDefault }: {
  /** adding the authenticator (QR code first); else the code of this sign-in */
  enrol: boolean
  /** an enrolment already started by the caller with the password again or a Google check (Settings: the server asks
   * for one unless this sign-in is at its code step and minutes old; server/src/routes/auth.ts startMfaEnrolment) */
  started?: MfaEnrolment
  /** the server wants that re-check (403 reauth_required) and none was sent: the caller says what to do */
  onReauthNeeded?: () => void
  /** the sign-in code step: "Trust this device for 30 days", ticked or not at first (server/src/auth/mfa.ts); left out
   * in Settings, where this sign-in is already past its code */
  trustDefault?: boolean
  /** enrol: the recovery codes; a sign-in: nothing */
  onDone: (recoveryCodes: string[] | null) => void | Promise<void>
  /** the error line and the button, wrapped (the sign-in pages keep them above a phone's keyboard) */
  submitBar?: (children: ReactNode) => ReactNode
  testId?: string
}) {
  const t = useT()
  const locale = useLocale()
  const [enrolment, setEnrolment] = useState<MfaEnrolment | null>(started ?? null)
  // the latest callback, without starting the enrolment again when the caller draws a new one
  const reauthNeeded = useRef(onReauthNeeded)
  reauthNeeded.current = onReauthNeeded
  const [code, setCode] = useState('')
  const [trust, setTrust] = useState(!!trustDefault)
  const trustBody = trustDefault === undefined ? {} : { trustDevice: trust }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!enrol || enrolment) return
    let live = true
    api.call(API.startMfaEnrolment, { body: {} }).then((e) => { if (live) setEnrolment(e) }, (e: unknown) => {
      if (!live) return
      if (reauthNeeded.current && isApiError(e, 'forbidden') && e.body.params?.reason === 'reauth_required') reauthNeeded.current()
      else setError(errorText(e, locale, t('error.network')))
    })
    return () => { live = false }
  }, [enrol, enrolment, locale, t])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const problem = codeProblem(code, !enrol)
    if (problem) {
      setError(t(problem))
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (enrol) {
        const r = await api.call(API.confirmMfaEnrolment, { body: { code: typedCode(code), ...trustBody } })
        await onDone(r.recoveryCodes)
      } else {
        await api.call(API.verifyMfa, { body: { code: typedCode(code), ...trustBody } })
        await onDone(null)
      }
    } catch (err) {
      setError(errorText(err, locale, t('error.network')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4" data-testid={testId}>
      {enrol && enrolment && (
        <div className="flex flex-col items-center gap-2">
          <QrCode text={enrolment.otpauthUrl} label={t('mfa.qrLabel')} />
          <p className="text-xs text-muted">{t('mfa.keyLine')}</p>
          <code className="select-all break-all rounded bg-canvas px-2 py-1 text-center font-mono text-xs" data-testid="mfa-secret">{enrolment.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
        </div>
      )}
      <Field label={t(enrol ? 'mfa.code' : 'mfa.codeOrRecovery')}>
        <input className={inputCls} name="code" inputMode={enrol ? 'numeric' : 'text'} autoComplete="one-time-code" autoCapitalize="none" value={code} onChange={(e) => setCode(e.target.value)} required maxLength={20} data-testid="mfa-code" />
      </Field>
      {trustDefault !== undefined && (
        <label className="flex items-start gap-2 text-sm" data-testid="mfa-trust">
          <input type="checkbox" className="mt-0.5" checked={trust} onChange={(e) => setTrust(e.target.checked)} data-testid="mfa-trust-check" />
          <span className="min-w-0"><span className="block text-ink">{t('mfa.trustDevice')}</span><span className="block text-xs text-muted">{t('mfa.trustDeviceHint')}</span></span>
        </label>
      )}
      {submitBar(
        <>
          {error && <p role="alert" className="text-sm text-danger" data-testid="mfa-error">{error}</p>}
          <Button type="submit" variant="primary" className="w-full" busy={busy} data-testid="mfa-submit">
            {t('mfa.continue')}
          </Button>
        </>,
      )}
    </form>
  )
}
