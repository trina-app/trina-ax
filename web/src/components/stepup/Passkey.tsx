// Passkeys for the admin step-up (server/src/auth/passkeys.ts, lib/passkey.ts, docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md
// section 4): Touch ID, Face ID, Windows Hello, a phone by QR code, or a security key. The OS sheet asks; this app never
// sees a fingerprint or a face.
// - usePasskeyAdd: adding one, from the first-time card's "Use a passkey" (StepUp.tsx: the press itself starts it, so
//   the OS sheet opens in that tap) and from Settings › Two-step verification. A person with no method yet gives the
//   password again first (ReauthDialog, trust on first use); one with a method needs a stepped-up sign-in.
// - PasskeyStepUp: "Use a passkey" to confirm it's you, with "This is a shared computer".
// Closing the OS sheet is no wrong try: the screen says "Didn't finish" and the button stays.
// Where none of the person's passkeys can be (lib/passkey.ts passkeyHereFor: a Touch ID passkey the desktop app made,
// asked for in Chrome), the system sheet is never opened: one line says so, with "Use a passkey anyway"
// (docs/AGENTS/plan/20261215-1303-desktop-passkey-stepup.md).
import clsx from 'clsx'
import { useEffect, useState } from 'react'
import { Fingerprint } from 'lucide-react'
import { api, API, errorText, isApiError } from '../../lib/api'
import { createPasskey, getPasskey, PasskeyError, passkeyHereFor, passkeySupported, rememberPasskeyHere, type PasskeyProblem } from '../../lib/passkey'
import { deviceLabel } from '../../lib/userAgent'
import { clientKind } from '../../lib/desktop'
import { useLocale, useT } from '../../i18n'
import { readMeForStepUp, useMe } from '../../store/session'
import { passwordRefusal, ReauthDialog, type ReauthProof } from '../../pages/admin/common'
import { Button } from '../ui'
import { SharedComputer } from './SharedComputer'
import { FlowActions } from './FlowActions'

/** Whether this browser can use a passkey here (null while it is asked: a moment). */
export function usePasskeySupport(): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    void passkeySupported().then((v) => { if (live) setOk(v) })
    return () => { live = false }
  }, [])
  return ok
}

type T = ReturnType<typeof useT>
/** the OS sheet's problem in plain words */
const problemText = (p: PasskeyProblem, t: T): string =>
  t(p === 'cancelled' ? 'stepUp.passkey.cancelled' : p === 'exists' ? 'stepUp.passkey.exists' : p === 'unsupported' ? 'stepUp.passkey.unsupported' : 'stepUp.passkey.failed')

/** What a passkey try came to: `calm` when nothing went wrong (the person closed the OS sheet; this device has one
 * already), else an error. */
export interface PasskeyNote { text: string; calm: boolean; problem?: PasskeyProblem }
const problemNote = (p: PasskeyProblem, t: T): PasskeyNote => ({ text: problemText(p, t), calm: p === 'cancelled' || p === 'exists', problem: p })
/** Its line. Always rendered: the live region is there before a calm line comes, so a screen reader says it (as the
 * recovery codes' "Copied"); empty, it takes no room in a `gap` column. */
export function PasskeyNoteLine({ note, className, testId }: { note: PasskeyNote | null; className?: string; testId: string }) {
  return (
    <>
      <div role="status" className="empty:sr-only">{note?.calm && <p className={clsx('text-ink', className)} data-testid={testId}>{note.text}</p>}</div>
      {note && !note.calm && <p role="alert" className={clsx('text-danger', className)} data-testid={testId}>{note.text}</p>}
    </>
  )
}

/** A server refusal of a passkey answer in plain words (a failed check, a blocked passkey, none for this address). */
function refusalText(e: unknown, t: T, locale: ReturnType<typeof useLocale>): string {
  const reason = isApiError(e) ? e.body.params?.reason : undefined
  if (reason === 'passkey_failed') return t('stepUp.passkey.failed')
  if (reason === 'passkey_unavailable') return t('stepUp.passkey.unsupported')
  if (reason === 'no_passkey_here') return t('stepUp.passkey.notHere')
  return errorText(e, locale, t('error.network'))
}

/** Adding a passkey: `run` (call it in the press) starts it, asks for the password first when the server wants it, opens
 * the OS sheet and keeps the passkey; `onCodes` gets the new recovery codes (an empty list: the person keeps theirs). */
export function usePasskeyAdd(o: { onCodes: (codes: string[]) => void | Promise<void>; onStepUpNeeded?: () => void; shared?: boolean }) {
  const t = useT()
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<PasskeyNote | null>(null)
  const [askPassword, setAskPassword] = useState(false)
  const userId = useMe()?.user.id
  /** null: done or handled; else the refusal's words for the password dialog (a wrong password) */
  const run = async (proof?: ReauthProof): Promise<string | null> => {
    setBusy(true)
    setNote(null)
    try {
      const { options } = await api.call(API.startPasskeyRegistration, { body: { ...(proof ?? {}) } })
      setAskPassword(false)
      const credential = await createPasskey(options)
      const r = await api.call(API.finishPasskeyRegistration, { body: { credential: credential as never, device: deviceLabel(clientKind(), navigator.userAgent, t).slice(0, 60), ...(o.shared ? { trustDevice: false } : {}) } })
      // kept by the server and made here: the step-up asks for it here (and only where one of the person's passkeys can be)
      if (userId && typeof credential.id === 'string') rememberPasskeyHere(userId, credential.id)
      await o.onCodes(r.recoveryCodes)
      return null
    } catch (e) {
      if (proof) {
        const refused = passwordRefusal(e, locale)
        if (refused) return refused
      }
      setAskPassword(false)
      const reason = isApiError(e) ? e.body.params?.reason : undefined
      if (e instanceof PasskeyError) setNote(problemNote(e.problem, t))
      else if (isApiError(e, 'forbidden') && reason === 'reauth_required' && !proof) setAskPassword(true)
      else if (isApiError(e, 'forbidden') && reason === 'step_up_required') { void readMeForStepUp(); o.onStepUpNeeded?.() }
      else setNote({ text: refusalText(e, t, locale), calm: false })
      return null
    } finally {
      setBusy(false)
    }
  }
  const dialog = askPassword
    ? <ReauthDialog title={t('stepUp.passkey.addTitle')} body={t('stepUp.passkey.reauthBody')} confirm={t('mfa.continue')} onClose={() => setAskPassword(false)} onConfirm={(proof) => run(proof)} />
    : null
  return { run: () => run(), busy, note, clear: () => setNote(null), dialog }
}

/** Confirm it's you with a passkey. `reach`: what the server says of the person's passkeys (Me.session.stepUp.methods:
 * a synced one, a roaming one), for whether one can be here (lib/passkey.ts passkeyHereFor). */
export function PasskeyStepUp({ supported, userId, reach, only = false, onDone }: {
  supported: boolean | null; userId: string; reach: { synced?: boolean; roaming?: boolean; lastWasPasskey?: boolean }
  /** the passkey is the person's only way besides recovery codes: "Use a passkey anyway" is the main button (a recovery
   * code is the fallback, never where the screen pushes) */
  only?: boolean
  onDone: () => void | Promise<void>
}) {
  const t = useT()
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<PasskeyNote | null>(null)
  const [shared, setShared] = useState(false)
  // none of the person's passkeys can be in this browser or app: no system sheet, one line and "anyway"
  const [notHere, setNotHere] = useState(() => !passkeyHereFor({ userId, ...reach }))
  const go = async (anyway = false) => {
    setBusy(true)
    setNote(null)
    try {
      const { options } = await api.call(API.startPasskeyCheck)
      const allowIds = ((options as { allowCredentials?: { id?: unknown }[] }).allowCredentials ?? []).map((c) => c.id).filter((x): x is string => typeof x === 'string')
      // at the press, against the passkeys the person still has (one made here may have been removed since)
      if (!anyway && !passkeyHereFor({ userId, ...reach, allowIds })) {
        setNotHere(true)
        return
      }
      const credential = await getPasskey(options)
      if (typeof credential.id === 'string') rememberPasskeyHere(userId, credential.id)
      await api.call(API.verifyPasskey, { body: { credential: credential as never, ...(shared ? { trustDevice: false } : {}) } })
      await onDone()
    } catch (e) {
      // a sheet closed after "anyway": most likely none here after all; the line above says so already
      if (anyway && e instanceof PasskeyError && e.problem === 'cancelled') setNote(null)
      else setNote(e instanceof PasskeyError ? problemNote(e.problem, t) : { text: refusalText(e, t, locale), calm: false })
    } finally {
      setBusy(false)
    }
  }
  if (supported === false) return <p className="text-sm text-muted" data-testid="step-up-passkey-unsupported">{t('stepUp.passkey.unsupportedHere')}</p>
  if (notHere) {
    return (
      <div className="flex flex-col gap-2" data-testid="step-up-method-passkey" data-here="false">
        <p className="text-sm text-muted" data-testid="step-up-passkey-not-here">{t('stepUp.passkey.notOnDevice')}</p>
        <PasskeyNoteLine note={note} className="text-sm" testId="step-up-passkey-error" />
        <FlowActions>
          <Button variant={only ? 'primary' : 'secondary'} className="gap-2" busy={busy} disabled={supported === null} onClick={() => void go(true)} data-testid="step-up-passkey-anyway">
            <Fingerprint size={16} aria-hidden />{t('stepUp.passkey.anyway')}
          </Button>
        </FlowActions>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3" data-testid="step-up-method-passkey" data-here="true">
      <p className="text-sm text-muted">{t('stepUp.passkey.hint')}</p>
      <SharedComputer checked={shared} onChange={setShared} />
      <PasskeyNoteLine note={note} className="text-sm" testId="step-up-passkey-error" />
      <FlowActions>
        <Button variant="primary" className="gap-2" busy={busy} disabled={supported === null} onClick={() => void go()} data-testid="step-up-passkey">
          <Fingerprint size={16} aria-hidden />{t('stepUp.card.passkey')}
        </Button>
      </FlowActions>
    </div>
  )
}
