// A trusted device on every signed-in request (http/middleware.ts session; auth/mfa.ts "Trusted device"): the request's
// __Host-mfa_device cookie names a live device of this person, so
//  - its last use is written (at most once per TRUSTED_DEVICE_RENEW_MS); its end never moves: a fixed TRUSTED_DEVICE_MS
//    from the check that trusted it (docs/decisions/20261213-admin-mfa-passkey-sms.md; the 12-05 sliding device is
//    superseded);
//  - an owner's or admin's sign-in that has not passed a step-up passes it now (sessions.mfa_at, but not mfa_checked_at:
//    adding a way to confirm still needs a recent check), audited auth.mfa_trusted_device_used once per sign-in; not
//    a sign-in that adding a way found with too old a check (sessions.mfa_recheck).
// Someone else's token, an expired or unbound one: nothing happens (and the cookie is left alone: on a shared browser it
// may be the other person's).
import type { Context } from 'hono'
import type { AppContext } from '../context'
import type { AppEnv } from '../http/env'
import type { AuthInfo } from '../services'
import { audit } from '../admin/audit'
import { isFreeRoam } from '../app-config'
import { deviceMayStepUp, markSessionVerified, mfaDeviceTokenOf, mfaOff, renewTrustedDevice } from './mfa'

export function applyTrustedDevice(ctx: AppContext, c: Context<AppEnv>, auth: AuthInfo, now: number): void {
  if (auth.session.panel || mfaOff(ctx)) return
  const freeRoam = isFreeRoam(ctx.config)
  const token = mfaDeviceTokenOf(c.req.raw, freeRoam)
  if (!token) return
  const d = renewTrustedDevice(ctx.db, auth.user.id, token, now)
  if (!d) return
  // not after adding a way to confirm asked this sign-in for a fresh check (auth/mfa.ts recentStepUpOrEnd)
  if (auth.session.stepUpNeeded && deviceMayStepUp(ctx.db, auth.session.id)) {
    markSessionVerified(ctx.db, auth.session.id, now, { device: true })
    auth.session.stepUpNeeded = false
    audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_trusted_device_used', target: auth.user.id, detail: { device: d.id } })
  }
}
