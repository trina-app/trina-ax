// The admin step-up (server/src/auth/mfa.ts, docs/AGENTS/plan/20261205-0035-admin-step-up-mfa.md): signing in never asks
// for a second factor, but an owner's or admin's sign-in confirms it's them (two-step verification) before the
// administrative interface answers. Me.session.stepUp says where that stands; absent means nothing is asked (a member, a
// demo, a server where it is off), so the person may manage as their role allows.
import type { Me } from '@mycel/shared/api'

export type StepUpState = NonNullable<Me['session']['stepUp']>

/** The ways to confirm: a passkey (lib/passkey.ts), Google's own 2-Step Verification, a code from the authenticator
 * app, a code texted to the person's phone (hosted servers), one recovery code. */
export type StepUpMethod = 'passkey' | 'google' | 'totp' | 'sms' | 'recovery'

const managerRole = (me: Me | null | undefined): boolean => me?.user.role === 'owner' || me?.user.role === 'admin'

/** An owner or admin whose sign-in may use the administrative interface now: stepped up, or nothing is asked here. */
export function canManage(me: Me | null | undefined): boolean {
  if (!me || !managerRole(me)) return false
  const s = me.session.stepUp
  return !s || s.verified
}

/** An owner or admin who must confirm it's them before Admin answers. */
export function stepUpPending(me: Me | null | undefined): boolean {
  return managerRole(me) && !!me?.session.stepUp && !me.session.stepUp.verified
}

/** The person has a method already (a passkey, an authenticator app, Google's 2-Step Verification that Google vouched
 * for, or a text-message number, paused or not). */
export const hasStepUpMethod = (s: StepUpState): boolean => !!s.methods.passkey || s.methods.totp || s.methods.google || !!s.sms

/** The person's text-message number can be texted now (not paused, and it still opens on this server). */
export const smsUsable = (s: StepUpState): boolean => !!s.sms && !s.sms.paused && !s.sms.broken

/** The methods this person can confirm with now, in the order they are offered: the stronger ones first (NIST: text
 * messages are a restricted authenticator). A passkey first (one made; the screen says so where this device can't use
 * it); Google needs a linked Google login; the authenticator the app set up; text messages a number (shown paused when
 * texts are paused); recovery codes a method or codes left. */
export function stepUpMethods(s: StepUpState): StepUpMethod[] {
  const out: StepUpMethod[] = []
  if (s.methods.passkey) out.push('passkey')
  if (s.googleLinked) out.push('google')
  if (s.methods.totp) out.push('totp')
  if (s.sms) out.push('sms')
  if (s.methods.passkey || s.methods.totp || s.sms || s.recoveryLeft > 0) out.push('recovery')
  return out
}

/** What the step-up screen opens on: the first-time setup when the person has no method yet; else the method used last
 * on this device (never a recovery code: those are a fallback), else a passkey (where this device can use one and one
 * of the person's passkeys may be here), else Google when linked, else the authenticator. `passkeyUsable`: this browser
 * or app can use a passkey at all (lib/passkey.ts passkeySupported); `passkeyHere`: one of the person's passkeys may be
 * here (lib/passkey.ts passkeyHereFor). A passkey that is the only way besides recovery codes still opens where the
 * browser can use passkeys, even if none is known here (its "anyway" form): a recovery code is never where a person
 * with a passkey is pushed (review of #1516). */
export function firstStepUpView(s: StepUpState, last: string | null, passkeyUsable = true, passkeyHere = true): StepUpMethod | 'setup' {
  const methods = stepUpMethods(s)
  // none, or none usable here (Google vouched once but is no longer linked, no app, no codes): the setup
  if (!hasStepUpMethod(s) || !methods.length) return 'setup'
  // a paused text message is never where the screen opens (it would only say "paused")
  const usable = (m: StepUpMethod) => m !== 'recovery' && (m !== 'sms' || smsUsable(s)) && (m !== 'passkey' || (passkeyUsable && passkeyHere))
  if (last && methods.includes(last as StepUpMethod) && usable(last as StepUpMethod)) return last as StepUpMethod
  return methods.find(usable) ?? (passkeyUsable && methods.includes('passkey') ? 'passkey' : 'recovery')
}

/** The passkey is the person's only way to confirm besides recovery codes (no Google, no authenticator, no text number
 * that can be texted now). */
export const passkeyOnlyWay = (s: StepUpState): boolean =>
  !!s.methods.passkey && !stepUpMethods(s).some((m) => m !== 'passkey' && m !== 'recovery' && (m !== 'sms' || smsUsable(s)))

/** After a step-up that left no recovery codes (the first one through Google, say): the person makes them now. */
export const needsRecoveryCodes = (s: StepUpState | undefined): boolean => !!s && s.verified && s.recoveryLeft === 0

const lastKey = (userId: string) => `mycel.stepUp.last.${userId}`

/** The method this person used last on this device (kept in this browser only). */
export function lastStepUpMethod(userId: string): string | null {
  try { return localStorage.getItem(lastKey(userId)) } catch { return null }
}

export function rememberStepUpMethod(userId: string, m: StepUpMethod) {
  if (m === 'recovery') return
  try { localStorage.setItem(lastKey(userId), m) } catch { /* private window: Google or the app first next time */ }
}

/** A way on the first-time card (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 3): a passkey, a texted
 * code, or the authenticator app. Google is always under "Other ways". */
export type FirstWay = 'passkey' | 'sms' | 'app'

/** The first-time card's buttons, at most two, with equal weight, and what goes under "Other ways":
 * - a passkey first (where this device can make one), then "Text me a code" (hosted servers while texts are on);
 * - no passkey here: the text button is the first; neither: the authenticator app is the one button;
 * - a number the hosting service cannot text (a +86 number, a refused one): the authenticator app first, then the
 *   passkey (owner, 2026-12-13: many phones there lack Google's services).
 * `other` holds the rest, the app first (texts too after a refused number, to try another one); Google is added by the
 * caller when a Google login is linked. */
export function firstWays(o: { passkey: boolean; sms: boolean; smsRefused?: boolean }): { buttons: FirstWay[]; other: FirstWay[] } {
  const buttons: FirstWay[] = o.smsRefused
    ? ['app', ...(o.passkey ? ['passkey' as const] : [])]
    : [...(o.passkey ? ['passkey' as const] : []), ...(o.sms ? ['sms' as const] : [])]
  if (!buttons.length) buttons.push('app')
  // after a refused number, texts stay under "Other ways" so another number can be tried
  const other = (['app', 'sms'] as const).filter((w) => !buttons.includes(w))
  return { buttons, other }
}
