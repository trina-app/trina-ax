// The one answer an AI tool gives when management is refused only because the person's sign-in has not stepped up
// (docs/decisions/20261205-admin-step-up-mfa.md; auth/manage-context.ts). An owner or admin whose turn's sign-in has not
// confirmed with two-step verification is not a manager in that turn (policy/access.ts isManager), and a tool that
// answered them as it answers a member ("no project the user can see", "only an admin can", "not a group of this
// team") sent the AI to the wrong fix: QA saw it tell an admin to create the project they had asked to change. Every
// management-gated tool asks stepUpWouldAllow (or needsStepUp) before such an answer and says STEP_UP_TOOL_TEXT
// instead, with the machine reason STEP_UP_REASON. A member keeps every answer they had: neither helper is ever true
// for them.
import { isManager, type Principal } from '../policy/access'

/** the machine reason, as the HTTP answers carry it (`params.reason`) */
export const STEP_UP_REASON = 'step_up_required'

/** For the AI to relay, in English like every tool result. */
export const STEP_UP_TOOL_TEXT = 'Not done, and nothing was changed: this is a management action, and the user has to confirm it is them first. ' +
  'They are an owner or admin of this team, but the sign-in they are using has not confirmed with two-step verification yet. ' +
  'Tell them in plain words to open Admin in the app (or Settings › Security), confirm it is them with two-step verification, then ask again. ' +
  'Do not suggest creating anything, another project or folder, or any other way around it.'

type Who = Pick<Principal, 'role' | 'manage' | 'system'>

/** An owner or admin who is not a manager in the work being done now: what they asked is refused only for the step-up.
 * (isManager of the same person with `manage` set is true exactly for the server's principal, an owner and an admin.) */
export function needsStepUp(p: Who): boolean {
  return !isManager(p) && isManager({ role: p.role, manage: true })
}

/** Would `check` pass for `p` had their sign-in stepped up? Never for a member, the server, or a stepped-up person (the
 * check already answered them). `check` must change nothing: it is run a second time. */
export function stepUpWouldAllow<P extends Who>(p: P, check: (stepped: P) => boolean): boolean {
  if (!needsStepUp(p)) return false
  try { return check({ ...p, manage: true }) } catch { return false }
}
