// "Confirm it's you" in a dialog, anywhere outside Admin (the admin step-up, server/src/auth/mfa.ts; QA 2026-12-05): a
// change refused because this owner's or admin's sign-in has not confirmed it's them is never a dead end.
// - lib/api.ts onStepUpActionRefused: a write the person just asked for (a click, a key press) came back 403
//   step_up_required: the dialog opens by itself. Reads in the background never open it.
// - openStepUp(): a screen that knows it needs the step-up first (the Welcome's "Do it now", the password change's
//   "Confirm it's you") opens it itself, with its own line on why and what runs after.
// Inside it is the step-up screen itself (StepUp.tsx `embedded`): the way used last on this device, "Try another way", or
// the first-time setup when the person has no method yet. Cancel (×, Esc, Back) is the way back; Admin shows its own
// screen, so the dialog never opens over it.
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { create } from 'zustand'
import { onStepUpActionRefused } from '../../lib/api'
import { stepUpPending } from '../../lib/stepUp'
import { useT, type MessageKey } from '../../i18n'
import { toast } from '../../store/ui'
import { useMe } from '../../store/session'
import { Button, Modal } from '../ui'
import { codesLostOnReload, unmarkCodesOnScreen, useShownRecoveryCodes } from '../RecoveryCodes'
import { StepUp } from './StepUp'

/** Why the dialog is open: its first line. */
export type StepUpWhy = 'action' | 'password' | 'welcome'

const WHY: Record<StepUpWhy, MessageKey> = {
  action: 'stepUp.dialog.action',
  password: 'stepUp.dialog.password',
  welcome: 'stepUp.dialog.welcome',
}

interface DialogState {
  why: StepUpWhy | null
  /** runs once the sign-in is confirmed (else a toast says to try again) */
  then: (() => void) | null
  open: (why: StepUpWhy, then?: () => void) => void
  close: () => void
}

export const useStepUpDialog = create<DialogState>((set, get) => ({
  why: null,
  then: null,
  // a screen's own ask (with what runs after) wins over the automatic one that may arrive for the same refusal
  open: (why, then) => {
    const cur = get()
    if (cur.why && why === 'action') return
    set({ why, then: then ?? (cur.why ? cur.then : null) })
  },
  close: () => set({ why: null, then: null }),
}))

/** Open "Confirm it's you" here; `then` runs once the sign-in is confirmed. */
export function openStepUp(why: StepUpWhy, then?: () => void) {
  useStepUpDialog.getState().open(why, then)
}

const inAdmin = (path: string) => /^\/admin(\/|$)/.test(path)

export function StepUpDialogHost() {
  const t = useT()
  const me = useMe()
  const { pathname } = useLocation()
  const why = useStepUpDialog((s) => s.why)
  const codes = useShownRecoveryCodes((s) => s.codes)
  // a refused change the person asked for: open here (Admin has its own screen)
  const here = useRef(pathname)
  here.current = pathname
  useEffect(() => onStepUpActionRefused(() => {
    if (!inAdmin(here.current)) openStepUp('action')
  }), [])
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
    <Modal open onClose={close} title={t('mfa.recoveryLostTitle')}>
      <div className="space-y-4" data-testid="recovery-lost">
        <p className="text-sm text-ink">{t('mfa.recoveryLostBody')}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={close} data-testid="recovery-lost-saved">{t('mfa.recoveryLostSaved')}</Button>
          <Button variant="primary" onClick={() => { close(); navigate('/settings/security') }} data-testid="recovery-lost-renew">{t('settings.twoStep.renew')}</Button>
        </div>
      </div>
    </Modal>
  )
}
