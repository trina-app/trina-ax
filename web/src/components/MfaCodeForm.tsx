// The code box of two-step verification (server/src/auth/mfa.ts): a code from the authenticator app or one recovery code
// to confirm it's you before Admin (components/stepup/StepUp.tsx), and the first code from a newly added app
// (components/stepup/AuthenticatorSetup.tsx). A code too short to be one is said here, in the person's language, without
// asking the server (re-QA 12-03 NEW-C-1: the server's request check said it in English). Too many wrong codes pause
// them (429 step_up_wait, or step_up_locked for 15 minutes): the line says the real wait in minutes, and /api/me is read
// again after a lock so the screen says until when and offers the other ways.
import { useState, type FormEvent } from 'react'
import { api, API, ApiError, errorText, isApiError, waitMinutes } from '../lib/api'
import { useLocale, useT } from '../i18n'
import { readMeForStepUp } from '../store/session'
import { Button, Field, inputCls } from './ui'

/** the code as sent: spaces left out (a code read off the app in two groups); a recovery code keeps its dash */
export const typedCode = (raw: string): string => raw.replace(/\s+/g, '')

/** Why this cannot be a code yet, or null: the app's code is 6 digits; a recovery code is 10 letters and digits with or
 * without its dash. */
export function codeProblem(raw: string, recoveryToo: boolean): 'mfa.codeSix' | 'mfa.codeSixOrRecovery' | null {
  const c = typedCode(raw)
  if (/^\d{6}$/.test(c)) return null
  if (recoveryToo && c.replace(/-/g, '').length === 10) return null
  return recoveryToo ? 'mfa.codeSixOrRecovery' : 'mfa.codeSix'
}

export function MfaCodeForm({ mode, shared, onDone, label, testId = 'mfa-code-form' }: {
  /** verify: a code from the app (or a recovery code) steps this sign-in up; recovery: a recovery code; enrol: the first
   * code from an app just added confirms it (its recovery codes come back); sms: a texted code steps this sign-in up;
   * sms-enrol: the code texted to a number being added confirms it (its recovery codes come back) */
  mode: 'verify' | 'recovery' | 'enrol' | 'sms' | 'sms-enrol'
  /** "This is a shared computer" is ticked: this device is not remembered (trustDevice false) */
  shared?: boolean
  /** enrol: the new recovery codes (empty: the person keeps theirs); verify and recovery: null */
  onDone: (recoveryCodes: string[] | null) => void | Promise<void>
  label?: string
  testId?: string
}) {
  const t = useT()
  const locale = useLocale()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const recoveryToo = mode === 'recovery'
  const trustBody = shared ? { trustDevice: false } : {}

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const problem = codeProblem(code, recoveryToo)
    if (problem) {
      setError(t(problem))
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (mode === 'enrol') {
        const r = await api.call(API.confirmMfaEnrolment, { body: { code: typedCode(code), ...trustBody } })
        await onDone(r.recoveryCodes)
      } else if (mode === 'sms-enrol') {
        const r = await api.call(API.confirmSmsEnrolment, { body: { code: typedCode(code), ...trustBody } })
        await onDone(r.recoveryCodes)
      } else if (mode === 'sms') {
        await api.call(API.verifyMfa, { body: { code: typedCode(code), method: 'sms', ...trustBody } })
        await onDone(null)
      } else {
        await api.call(API.verifyMfa, { body: { code: typedCode(code), ...trustBody } })
        await onDone(null)
      }
    } catch (err) {
      // locked: the screen shows until when (Me.session.stepUp.lockedUntil) and the other ways
      const reason = isApiError(err, 'rate_limited') ? err.body.params?.reason : undefined
      if (reason === 'step_up_locked') void readMeForStepUp()
      // too many wrong codes: the real wait in minutes, and (for the app's codes) that the other ways still work
      if (reason === 'step_up_wait' || reason === 'step_up_locked') setError(`${t('stepUp.wait', { minutes: waitMinutes(err as ApiError) })}${mode === 'verify' ? ` ${t('stepUp.waitOther')}` : ''}`)
      else setError(errorText(err, locale, t('error.network')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-3" data-testid={testId}>
      <Field label={label ?? t(recoveryToo ? 'stepUp.recoveryLabel' : mode === 'sms' || mode === 'sms-enrol' ? 'sms.code' : 'mfa.code')}>
        <input className={inputCls} name="code" inputMode={recoveryToo ? 'text' : 'numeric'} autoComplete="one-time-code" autoCapitalize="none" spellCheck={false}
          value={code} onChange={(e) => setCode(e.target.value)} required maxLength={20} data-testid="mfa-code" />
      </Field>
      {error && <p role="alert" className="text-sm text-danger" data-testid="mfa-error">{error}</p>}
      <Button type="submit" variant="primary" className="w-full" busy={busy} data-testid="mfa-submit">
        {t('mfa.continue')}
      </Button>
    </form>
  )
}
