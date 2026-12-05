// A trusted device on every signed-in request (http/middleware.ts session; auth/mfa.ts "Trusted device"): the request's
// __Host-mfa_device cookie names a live device of this person, so
//  - the device slides: renewed to TRUSTED_DEVICE_MS from now at most once per TRUSTED_DEVICE_RENEW_MS, with the cookie's
//    Max-Age re-issued on the same response (owner, 2026-12-05: any use of the app on the device renews it, not only
//    Admin), so it ends only after 30 days without use;
//  - an owner's or admin's sign-in that has not passed a step-up passes it now (sessions.mfa_at), audited
//    auth.mfa_trusted_device_used once per sign-in.
// Someone else's token, an expired or unbound one: nothing happens (and the cookie is left alone: on a shared browser it
// may be the other person's).
import type { Context } from 'hono'
import type { AppContext } from '../context'
import type { AppEnv } from '../http/env'
import type { AuthInfo } from '../services'
import { audit } from '../admin/audit'
import { isFreeRoam } from '../app-config'
import { markSessionVerified, mfaDeviceCookie, mfaDeviceTokenOf, mfaOff, renewTrustedDevice, TRUSTED_DEVICE_MS } from './mfa'

export function applyTrustedDevice(ctx: AppContext, c: Context<AppEnv>, auth: AuthInfo, now: number): void {
  if (auth.session.panel || mfaOff(ctx)) return
  const freeRoam = isFreeRoam(ctx.config)
  const token = mfaDeviceTokenOf(c.req.raw, freeRoam)
  if (!token) return
  const d = renewTrustedDevice(ctx.db, auth.user.id, token, now)
  if (!d) return
  if (d.renewed) c.header('Set-Cookie', mfaDeviceCookie(c.req.url, token, Math.floor(TRUSTED_DEVICE_MS / 1000), freeRoam), { append: true })
  if (auth.session.stepUpNeeded) {
    markSessionVerified(ctx.db, auth.session.id, now)
    auth.session.stepUpNeeded = false
    audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_trusted_device_used', target: auth.user.id, detail: { device: d.id } })
  }
}
