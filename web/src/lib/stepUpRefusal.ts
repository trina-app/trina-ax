// A read or a change refused because this owner's or admin's sign-in has not confirmed it's them yet (403 forbidden,
// params.reason "step_up_required": the admin step-up, server/src/auth/mfa.ts), shown on screen outside Admin. One
// handler for every place that shows it (owner, 2026-12-23: "팀원 초대" showed the refusal with only "다시 시도", which
// is refused again): the way out is "Confirm it's you" (the step-up dialog, components/stepup/StepUpDialog.tsx), then
// the same read or change again by itself.
// - ErrorNote (`error`) and LoadError put "본인 확인하기" in place of "다시 시도";
// - a toast of a refused action (pages/admin/common.tsx useAction) gets it as its action: stepUpToastAction.
// A change the person just asked for already waits for the dialog and goes on by itself (lib/api.ts); this is for what
// is on screen afterwards: a read, a change sent without a click, or a dialog closed without confirming.
// Admin is left out: its pages show their own step-up screen.
import { isApiError } from './api'
import { stepUpPending } from './stepUp'
import { openStepUp, useStepUpDialog } from './stepUpDialog'
import { t } from '../i18n'
import { useSession } from '../store/session'

const inAdmin = () => typeof location !== 'undefined' && /^\/admin(\/|$)/.test(location.pathname)

/** Refused for the admin step-up, outside Admin (whose own screen asks it): the way out is confirming, not trying again. */
export function isStepUpRefusal(error: unknown): boolean {
  return isApiError(error, 'forbidden') && error.body.params?.reason === 'step_up_required' && !inAdmin()
}

const signedInMe = () => {
  const { status } = useSession.getState()
  return status.kind === 'signed-in' ? status.me : null
}

/** "Confirm it's you", then `retry` once the dialog closes with this sign-in confirmed: also when it was confirmed
 * elsewhere meanwhile (another tab), where the dialog closes at once. Closed (×, Esc) still unconfirmed: nothing runs.
 * Refused again, the place shows its refusal again and nothing opens by itself, so it cannot loop. No `retry`: the
 * dialog's own "Confirmed. Try that again now." */
export function confirmThenRetry(retry?: () => void) {
  openStepUp('action')
  if (!retry) return
  const off = useStepUpDialog.subscribe((s) => {
    if (s.why) return
    off()
    if (!stepUpPending(signedInMe())) retry()
  })
}

/** A toast's "Confirm it's you" for a refused action (spread into toast()), which runs `retry` after; nothing for any
 * other error. */
export function stepUpToastAction(error: unknown, retry?: () => void): { action: { label: string; run: () => void; primary: true } } | Record<string, never> {
  if (!isStepUpRefusal(error)) return {}
  return { action: { label: t('stepUp.confirm'), run: () => confirmThenRetry(retry), primary: true } }
}
