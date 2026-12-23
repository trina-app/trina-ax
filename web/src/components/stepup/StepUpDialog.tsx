// "Confirm it's you" in a dialog, anywhere outside Admin (the admin step-up, server/src/auth/mfa.ts; QA 2026-12-05): a
// change refused because this owner's or admin's sign-in has not confirmed it's them is never a dead end.
// - lib/api.ts onStepUpActionRefused: a write the person just asked for (a click, a key press) came back 403
//   step_up_required: the dialog opens by itself, and the write is sent again once the sign-in is confirmed here.
//   Reads in the background never open it.
// - lib/stepUpRefusal.ts confirmThenRetry: a refusal on screen (ErrorNote, LoadError, a toast) offers "Confirm it's
//   you", then tries the read or the change again.
// - openStepUp(): a screen that knows it needs the step-up first (the Welcome's "Do it now", the password change's
//   "Confirm it's you") opens it itself, with its own line on why and what runs after.
// Inside it is the step-up screen itself (StepUp.tsx `embedded`): the way used last on this device, "Try another way", or
// the first-time setup when the person has no method yet. Cancel (×, Esc, Back) is the way back; Admin shows its own
// screen, so the dialog never opens over it.
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { dropHeldStepUp, onStepUpActionRefused } from '../../lib/api'
import { openStepUp, useStepUpDialog, type StepUpWhy } from '../../lib/stepUpDialog'
import { stepUpPending } from '../../lib/stepUp'
import { useT, type MessageKey } from '../../i18n'
import { toast } from '../../store/ui'
import { useMe, useSession } from '../../store/session'
import { Button, Modal } from '../ui'
import { codesLostOnReload, unmarkCodesOnScreen, useShownRecoveryCodes } from '../RecoveryCodes'
import { StepUp } from './StepUp'

export { openStepUp, useStepUpDialog, type StepUpWhy }

const WHY: Record<StepUpWhy, MessageKey> = {
  action: 'stepUp.dialog.action',
  password: 'stepUp.dialog.password',
  welcome: 'stepUp.dialog.welcome',
}

const inAdmin = (path: string) => /^\/admin(\/|$)/.test(path)

/** who is signed in in this tab: the person and the sign-in (null: nobody) */
const signInKey = (): string | null => {
  const st = useSession.getState().status
  return st.kind === 'signed-in' ? `${st.me.user.id}\n${st.me.session.id}` : null
}

/** Open the dialog for a refused change: true once the sign-in is confirmed in it, false when it closes without that,
 * or when the sign-in it was refused under is no longer this tab's (signed out, another person signed in): a held
 * change is never sent under another sign-in (security review of #1566). */
function confirmed(): Promise<boolean> {
  const who = signInKey()
  return new Promise((resolve) => {
    let settled = false
    let offs: (() => void)[] = []
    const finish = (v: boolean) => { if (settled) return; settled = true; for (const off of offs) off(); resolve(v && signInKey() === who) }
    openStepUp('action', () => finish(true))
    offs = [
      // closed: what waited runs right after the close when it was confirmed, so "not confirmed" waits one tick for it
      useStepUpDialog.subscribe((st) => { if (!st.why) setTimeout(() => finish(false), 0) }),
      useSession.subscribe(() => { if (signInKey() !== who) { finish(false); dropHeldStepUp() } }),
    ]
  })
}

export function StepUpDialogHost() {
  const t = useT()
  const me = useMe()
  const { pathname } = useLocation()
  const why = useStepUpDialog((s) => s.why)
  const codes = useShownRecoveryCodes((s) => s.codes)
  // a refused change the person asked for: open here (Admin has its own screen); the change waits and goes on once
  // the sign-in is confirmed here (lib/api.ts), and comes back refused when the dialog closes without it
  const here = useRef(pathname)
  here.current = pathname
  const signedIn = useRef(!!me)
  signedIn.current = !!me
  useEffect(() => onStepUpActionRefused(() => {
    if (inAdmin(here.current) || !signedIn.current) return
    return confirmed()
  }), [])
  // another sign-in in this tab (signed out, someone else signed in, a 401): the dialog and every step waiting on it
  // end, so nothing asked under the last sign-in runs under the next one
  const key = me ? `${me.user.id}\n${me.session.id}` : null
  const lastKey = useRef(key)
  useEffect(() => {
    if (lastKey.current === key) return
    lastKey.current = key
    dropHeldStepUp()
  }, [key])
  // Admin opened meanwhile: its own screen takes over
  useEffect(() => {
    if (why && inAdmin(pathname) && !codes) useStepUpDialog.getState().close()
  }, [why, pathname, codes])
  if (!me) return null
  if (!why) return <LostRecoveryCodes userId={me.user.id} />
  // what waited runs only when this dialog saw the sign-in confirm (never on a cached "confirmed" the server refused:
  // that would retry the refused change in a loop); otherwise the person tries again themselves
  const done = (confirmedHere: boolean) => {
    const { then } = useStepUpDialog.getState()
    useStepUpDialog.getState().close()
    if (then && confirmedHere) then()
    else toast({ level: 'success', text: t('stepUp.dialog.done') })
  }
  // recovery codes on screen are shown once: the dialog stays until they are saved
  const close = () => { if (!useShownRecoveryCodes.getState().codes) useStepUpDialog.getState().close() }
  return (
    <Modal open onClose={close} title={t('stepUp.title')}>
      <div data-testid="step-up-dialog" data-why={why}>
        <StepUp embedded onDone={done} lead={stepUpPending(me) && !codes ? t(WHY[why]) : undefined} />
      </div>
    </Modal>
  )
}

/** The page was reloaded while new recovery codes were on screen, before "I saved them" (RecoveryCodes.tsx marks it):
 * they cannot be shown again (only their hashes are kept), so this says so once, with "Make new codes" (Settings ›
 * Security) for someone who did not save them. */
function LostRecoveryCodes({ userId }: { userId: string }) {
  const t = useT()
  const navigate = useNavigate()
  const codes = useShownRecoveryCodes((s) => s.codes)
  const [lost, setLost] = useState(() => !useShownRecoveryCodes.getState().codes && codesLostOnReload() === userId)
  // someone else's mark (another person signed in in this tab): not theirs to see
  useEffect(() => { if (codesLostOnReload() && codesLostOnReload() !== userId && !codes) unmarkCodesOnScreen() }, [userId, codes])
  if (!lost || codes) return null
  const close = () => { unmarkCodesOnScreen(); setLost(false) }
  return (
    <Modal open onClose={close} title={t('mfa.recoveryLostTitle')} footer={<>
      <Button variant="ghost" onClick={close} data-testid="recovery-lost-saved">{t('mfa.recoveryLostSaved')}</Button>
      <Button variant="primary" onClick={() => { close(); navigate('/settings/security') }} data-testid="recovery-lost-renew">{t('settings.twoStep.renew')}</Button>
    </>}>
      <p className="text-sm text-muted" data-testid="recovery-lost">{t('mfa.recoveryLostBody')}</p>
    </Modal>
  )
}
