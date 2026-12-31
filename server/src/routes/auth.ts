// Route module "auth" — owner: component A (docs/WORKPLAN.md).
// Implements: AUTH (setup, login, logout, password, me, sessions, invite info/accept, password reset links, the desktop
// app's one-time sign-in codes) and
// ACCOUNT_DELETION (a person's request to have their account deleted: routes/account-deletion.ts)
// Contract: shared/src/api/auth.ts, shared/src/api/account-deletion.ts
import { API } from '@mycel/shared/api'
import { LOCALE_CHANGED, WEB_ACCESS_CHANGED } from '../admin/settings'
import { WEB_ALLOW_ALL_WARNING_VERSION } from '@mycel/shared'
import { setWebAllowAll, teamAllowsWebAll, webAllowAll } from '../tools/web-allow-all'
import { audit } from '../admin/audit'
import { profileChangedFor } from '../auth/profiles'
import { forgetUserName } from '../chat/runtime'
import { fail } from '../http/errors'
import { routeMsg } from '../http/route-messages'
import { acceptInvite, changePassword, completeReset, inviteInfo, login, resetInfo, setPassword, setup, setupStatusFor } from '../auth/accounts'
import { authOf, installAuth, MFA_SESSION_TRIES } from '../auth/service'
import { mintAppSignIn, redeemAppSignIn, voidAppSignInCodes } from '../auth/app-signin'
import { consoleSetup, previewConsoleSetup } from '../auth/setup-console'
import { disconnectGoogle, finishGoogleBroker, googleAppLoginAvailable, googleReauthStatus, googleSignInPageAvailable, myGoogle, startGoogleConnect, startGoogleReauth, startGoogleSignIn, startGoogleStepUp } from '../auth/google-login'
import { redeemGoogleApp } from '../auth/google-login-apps'
import { startGoogleInvite, startGoogleSetup, withInviteGoogle, withSetupGoogle } from '../auth/google-signup'
import { googleSigninBrokerOf } from '../auth/google-login-broker'
import { GOOGLE_SIGNIN_TEAM_RETURN_PATH } from '@mycel/shared/cloud-protocol'
import type { Context } from 'hono'
import type { AppEnv } from '../http/env'
import { startSweeper } from '../auth/sweeper'
import { registerAccountsCleanup } from '../auth/account-removal'
import { getUser, setUserLocale } from '../auth/users'
import { emailUsedByOther, isGuest } from '../auth/guests'
import { emailTakenByOther } from '../auth/users'
import { minutesText, msg } from '../auth/messages'
import { proofOf, requireReauth } from '../auth/reauth'
import type { RouteModule } from './module'
import { reachedAt } from '../system/connection'
import { canChooseEngine, filterEnginePrefs } from '../admin/engine-choice'
import { myUsage } from '../admin/my-usage'
import { registerAccountDeletionRoutes } from './account-deletion'
import { checkCode, recentStepUpOrEnd, ensureRecoveryCodes, forgetDevicesOf, hasStepUpMethod, isRecoveryShaped, methodIdOf, methodsOf, recoveryWouldWaitFull, confirmEnrolment, forgetTrustedDevices, listTrustedDevices, markSessionVerified, mfaBroken, mfaDeviceCookie, mfaDeviceTokenOf, mfaEligible, mfaEnrolled, renewRecoveryCodes, revokeStepUp, startEnrolment, STEP_UP_LOCK_MS, STEP_UP_PERSON_TRIES, stepUpLockedUntil, TRUSTED_DEVICE_MS, trustDevice, trustedDeviceLive, type TrustMethod } from '../auth/mfa'
import { isFreeRoam } from '../app-config'
import { finishPasskeyCheck, finishPasskeyRegistration, PasskeyLibraryError, passkeyInfo, passkeyPage, passkeysOf, removePasskey, startPasskeyCheck, startPasskeyRegistration, type PasskeyPage, type PasskeyRow } from '../auth/passkeys'
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server'
import { originAllowed, originsFor } from '../http/middleware'
import { getTeamSettings } from '../admin/settings'
import { publicHostOf } from '../system/deployment'
import { confirmSmsNumber, deleteSms, finishSmsCheck, normalPhone, pendingSms, refreshSmsAvailability, smsAvailabilityNow, smsOffered, smsWaitSec, startSmsCheck, startSmsEnrolment, verifiedSms, type SmsAvailability, type SmsCheckDone, type SmsRow } from '../auth/sms'
import { codeNet, limitIp, mfaDayKey, mfaIpKey, mfaKey, mfaRecoveryKey, mfaNetKey, mfaRecoveryIpKey, mfaRecoveryNetKey, mfaRecoveryUnknownDayKey, mfaUnknownDayKey, reauthKey } from '../auth/rate-limit'
import { notifySignInChange } from '../notifications/service'
import type { AuthInfo } from '../services'
import type { Locale, Role } from '@mycel/shared/api'

/** a guest's e-mail changes (an address, not clearing it) per hour, in this process: enough for typos, too few to probe */
export const GUEST_EMAIL_TRIES = 10
const guestEmailTries = new Map<string, number[]>()
function guestEmailTry(userId: string, now: number): boolean {
  const recent = (guestEmailTries.get(userId) ?? []).filter((t) => t > now - 3600_000)
  if (recent.length >= GUEST_EMAIL_TRIES) { guestEmailTries.set(userId, recent); return false }
  recent.push(now)
  guestEmailTries.set(userId, recent)
  return true
}

export const authRoutes: RouteModule = {
  name: 'auth',
  owner: 'A',
  init(ctx) {
    installAuth(ctx)
    registerAccountsCleanup(ctx)
    startSweeper(ctx)
    // a hosted server asks once at start whether the hosting service sends texts (auth/sms.ts), so Settings and the
    // step-up show the right state at once; a self-installed server asks nobody
    void refreshSmsAvailability(ctx).catch(() => {})
  },
  register(kit, ctx) {
    const a = () => authOf(ctx)

    // the internet is not told whether the team is set up yet (attack review finding 2; round 4: no team name either):
    // the office internet address never offers the first-run setup (it is refused there anyway, accounts.ts setup),
    // the relay only to a visitor with the setup token (accounts.ts setupStatusFor). The default language still
    // changes when the owner picks another one at setup: accepted, it is the sign-in page's language
    // (docs/DECISIONS.md "보안 4차").
    kit.handle(API.setupStatus, ({ c }) => {
      const s = setupStatusFor(c, ctx)
      // Sign in with Google (auth/google-login.ts): only on a team that is set up, in a browser at the address Google
      // returns to; in the desktop and phone apps at any address (auth/google-login-apps.ts). Before setup, Start with
      // Google (auth/google-signup.ts) only to a visitor told that setup is needed, in a browser at that address
      if (s.needed) return withSetupGoogle(c, ctx, s)
      if (!googleAppLoginAvailable(ctx)) return s
      return { ...s, googleAppSignIn: true as const, ...(googleSignInPageAvailable(ctx, c.req.url) ? { googleSignIn: true as const } : {}) }
    })
    kit.handle(API.setup, ({ c, body }) => setup(c, ctx, body))
    // a hosted team made from the desktop app: the owner from the hosting console's one-time claim (auth/setup-console.ts)
    kit.handle(API.setupConsolePreview, ({ c, body }) => previewConsoleSetup(c, ctx, body))
    kit.handle(API.setupConsole, ({ c, body }) => consoleSetup(c, ctx, body))
    // Sign up with Google (auth/google-signup.ts): the setup token checked as POST /api/setup does, then Google
    kit.handle(API.startGoogleSetup, ({ c, body }) => startGoogleSetup(c, ctx, body))
    kit.handle(API.login, ({ c, body }) => login(c, ctx, body))

    kit.handle(API.logout, ({ c, auth }) => {
      a().revokeSession(auth.session.id, 'logout')
      // a desktop sign-in code made in this browser goes with the sign-out (auth/app-signin.ts)
      voidAppSignInCodes(ctx.db, auth.user.id)
      if (auth.via === 'cookie') a().clearCookie(c)
      // a shared computer: the browser forgets what it kept of this person (room pictures of this sign-in, the bodies
      // of private answers it stored to check again), so nothing of it is left for the next person (auth/media-key.ts)
      c.header('Clear-Site-Data', '"cache"')
    })

    // "Continue in the Mac app" (web /open-app): a one-time code for the desktop app, and its redeem there
    kit.handle(API.appSignIn, ({ c, body }) => mintAppSignIn(c, ctx, body))
    kit.handle(API.redeemAppSignIn, ({ c, body }) => redeemAppSignIn(c, ctx, body))

    // Sign in with Google (auth/google-login.ts): connect in Settings › Security with the current password, then sign in
    // with it. Google's return comes to the Drive callback address (routes/drive.ts)
    kit.handle(API.startGoogleSignIn, ({ c, body }) => startGoogleSignIn(c, ctx, body))
    // the desktop and phone apps: Google's return gave the app a one-time code, spent here with the app's secret
    kit.handle(API.redeemGoogleSignIn, ({ c, body }) => redeemGoogleApp(c, ctx, body))
    kit.handle(API.myGoogle, ({ c, auth }) => myGoogle(c, ctx, auth.user.id))
    kit.handle(API.connectGoogle, ({ c, body }) => startGoogleConnect(c, ctx, body))
    kit.handle(API.disconnectGoogle, ({ c, auth }) => disconnectGoogle(c, ctx, auth.user.id))
    // a re-check without a password (auth/reauth.ts): Google in a new window, the tab asks how it went, then sends its
    // request with the check's id; and a first password for an account made with Google, after such a check
    kit.handle(API.startGoogleReauth, ({ c }) => startGoogleReauth(c, ctx))
    kit.handle(API.googleReauthState, ({ c, params }) => googleReauthStatus(c, ctx, params.id))
    /** An owner's or admin's password change (or first password) ends their other sign-ins: from a stepped-up sign-in
     * only (a code, a trusted device, or Confirm with Google with its 2-Step Verification), so a leaked password alone
     * cannot sign the real owner out. The forced change of a temporary password is the way in after an admin's reset
     * and stays as it was. Members are unchanged. */
    const passwordStepUp = (auth: AuthInfo) => {
      if (auth.session.stepUpNeeded && !auth.session.tempLogin && !auth.user.mustChangePassword) fail('forbidden', undefined, { params: { reason: 'step_up_required' } })
    }
    kit.handle(API.setPassword, async ({ c, auth, body }) => {
      passwordStepUp(auth)
      await setPassword(c, ctx, body)
      return { ok: true as const }
    })
    // Sign in with Google through the hosting service (hosted teams, and self-installed servers with a public address,
    // without a Google client of their own; auth/google-login-broker.ts): the console sends the browser back here with
    // a one-time handoff. Asked once at start whether the console serves this server, so the sign-in page knows soon (a
    // self-installed server with its own Google client asks nothing and registers nothing)
    kit.raw('GET', GOOGLE_SIGNIN_TEAM_RETURN_PATH, (c) => finishGoogleBroker(c as unknown as Context<AppEnv>, ctx))
    googleSigninBrokerOf(ctx)

    kit.handle(API.changePassword, async ({ c, auth, body }) => {
      passwordStepUp(auth)
      await changePassword(c, ctx, body)
      return { ok: true as const }
    })

    kit.handle(API.me, ({ c, auth }) => a().me(auth.user.id, auth.session.id, reachedAt(c)))

    // the step-up of the administrative interface (auth/mfa.ts, CASA 3.3.1): owners and admins where it is on
    const mfaFor = (auth: { user: { id: string; role: Role } }, locale: Locale) => {
      if (!mfaEligible(ctx, auth.user.role)) fail('forbidden', msg('mfaNotNeeded', locale))
    }
    /** wrong step-up codes of each person across sign-ins (in this process): at STEP_UP_PERSON_TRIES within
     * STEP_UP_LOCK_MS their step-up locks (users.step_up_locked_until) and the owners are told */
    const personMisses = new Map<string, number[]>()
    /** A 429 of the step-up's code limits says why and how long, so the screen can say "Try again in 15 minutes" and
     * point to the ways that still work (QA 2026-12-05): `step_up_locked` (the lock after MFA_SESSION_TRIES or
     * STEP_UP_PERSON_TRIES wrong codes) or `step_up_wait` (the rolling per-sign-in limit), the wait in whole minutes. */
    const waitFail = (reason: 'step_up_locked' | 'step_up_wait', seconds: number, locale: Locale, until?: string): never => {
      const retryAfter = Math.max(1, Math.ceil(seconds))
      const minutes = Math.max(1, Math.ceil(retryAfter / 60))
      return fail('rate_limited', msg('stepUpLocked', locale).replace('{wait}', minutesText(minutes, locale)), { retryAfter, params: { reason, minutes, ...(until ? { until } : {}) } })
    }
    const lockedFail = (until: string, locale: Locale): never => waitFail('step_up_locked', (Date.parse(until) - a().now()) / 1000, locale, until)
    /**
     * One code check, held before the check so parallel guesses cannot slip past. What bounds guessing is the supply of
     * tries, not only windows (docs/decisions/20261203-mfa-code-limits-per-network.md, kept):
     * - authenticator codes: 5 wrong per sign-in in 15 minutes (mfaKey); recovery codes (and anything that is no 6-digit
     *   code) their own 5 (mfaRecoveryKey), so wrong authenticator codes never refuse a recovery code and wrong recovery
     *   codes never lock the authenticator (QA 2026-12-05); MFA_SESSION_TRIES wrong authenticator codes in one sign-in lock ITS step-up
     *   for STEP_UP_LOCK_MS (sessions.step_up_locked_until; the count starts again), and STEP_UP_PERSON_TRIES wrong of one
     *   person across sign-ins within STEP_UP_LOCK_MS lock the person's (users.step_up_locked_until). The owners are
     *   told. A wrong code never ends a sign-in: the step-up guards only the administrative interface, the rest of the
     *   app goes on (review 2 finding 5);
     * - on an address where the person passed the step-up (mfa_code_nets): 50 wrong authenticator codes and 50 wrong
     *   recovery codes a day from it (mfaIpKey, mfaRecoveryIpKey); from any other address also 50 and 50 a day per
     *   address; authenticator codes 10 a day per network (1 while the person is under attack) and 100 a day across
     *   all unknown addresses; recovery codes 20 a day per network; a recovery code's slow hash off the event loop;
     * - per person, a count of every wrong code (mfaDayKey) that never refuses: at 20 a day the person and the owners
     *   are told (at most once an hour);
     * - all counters are cleared by a new password and an authenticator reset (rate-limit.ts clearMfaCounters).
     */
    const withCodeLimit = async <T>(c: Context<AppEnv>, auth: AuthInfo, code: string, check: (k: { known: boolean }) => T | null | Promise<T | null>, o: { daily?: boolean } = {}): Promise<T | null> => {
      const userId = auth.user.id
      const limiter = a().limiter
      const locale = c.get('locale')
      const now = a().now()
      const totp = /^\d{6}$/.test(code.trim())
      // a lock after wrong codes stops authenticator codes only: a recovery code (and Confirm with Google) is another
      // factor and still works, so someone who has only the password cannot keep the real person out (review 2)
      const locked = totp ? stepUpLockedUntil(ctx.db, userId, auth.session.id, now) : null
      if (locked) lockedFail(locked, locale)
      const session = totp ? mfaKey(auth.session.id) : mfaRecoveryKey(auth.session.id)
      const info = c.get('info')
      const net = codeNet(info.ip)
      // ONE unit for "known" (fifth review of #1040): the exact address (limitIp: an IPv4 address, an IPv6 /64) where
      // the person passed the step-up; an address next to it is just unknown
      const address = info.ip ? limitIp(info.ip) : 'unknown'
      const daily = o.daily !== false
      const day = mfaDayKey(userId)
      // the office tunnel's client address comes from a header a program on this server could also send: never known
      const known = daily && !info.tunnel && limiter.knownCodeNet(userId, address)
      const underAttack = daily && totp && !known && limiter.count(day) >= limiter.limits.perMfaDay
      const keys = [session]
      if (daily && totp) keys.push(mfaIpKey(userId, info.ip), ...(known ? [] : [mfaNetKey(userId, net, underAttack ? limiter.limits.perMfaNetDayUnderAttack : undefined), mfaUnknownDayKey(userId)]))
      // a recovery code is ~50 bits: no per-person ceiling may refuse it (anyone with the password could fill one); a
      // string that is no recovery code at all costs nothing and counts on this sign-in only
      const recoveryShaped = !totp && isRecoveryShaped(code)
      if (daily && recoveryShaped) keys.push(mfaRecoveryIpKey(userId, info.ip), ...(known ? [] : [mfaRecoveryNetKey(userId, net)]))
      // a recovery code that would only be refused for a full line: refused before anything is held or written
      if (daily && recoveryShaped && recoveryWouldWaitFull(userId, known, { sessionId: auth.session.id, ip: info.ip })) waitFail('step_up_wait', 2, locale)
      // this sign-in's authenticator tries since its last lock: counted before the check, given back when the code is
      // right; a recovery code is not counted here (it never locks the authenticator)
      const tried = totp
        ? ctx.db.query('UPDATE sessions SET mfa_failures = mfa_failures + 1 WHERE id = ? RETURNING mfa_failures').get(auth.session.id) as { mfa_failures: number } | null
        : ctx.db.query('SELECT mfa_failures FROM sessions WHERE id = ?').get(auth.session.id) as { mfa_failures: number } | null
      if (!tried) return fail('unauthorized')
      const giveBack = () => { if (totp) ctx.db.query('UPDATE sessions SET mfa_failures = mfa_failures - 1 WHERE id = ? AND mfa_failures > 0').run(auth.session.id) }
      const hold = limiter.hold(keys, daily ? [day, ...(recoveryShaped && !known ? [mfaRecoveryUnknownDayKey(userId)] : [])] : [])
      if (hold.wait > 0) {
        giveBack()
        codeFailuresNotice(userId)
        waitFail('step_up_wait', hold.wait, locale)
      }
      let out: T | null
      try { out = await check({ known }) } catch (e) {
        // a refusal marked `counted` (a second recovery check at once from the same sign-in or address) stays on the
        // limits: no free retries (fourth review of #1040); anything else gives the try back
        if (!(e as { counted?: boolean }).counted) { hold.release(); giveBack() }
        throw e
      }
      if (out !== null) {
        hold.release()
        if (totp) ctx.db.query('UPDATE sessions SET mfa_failures = 0 WHERE id = ?').run(auth.session.id)
        // a right code: this address is the person's from now on (90 days); never the tunnel's or an unknown address
        if (!info.tunnel) limiter.rememberCodeNet(userId, address)
        return out
      }
      // a wrong recovery code: its own per-sign-in limit only (a lock stops authenticator codes, never recovery codes)
      if (!totp) {
        if (limiter.retryAfter(keys) > 0 || (daily && limiter.count(day) >= limiter.limits.perMfaDay)) codeFailuresNotice(userId)
        return out
      }
      // a wrong authenticator code: this sign-in's step-up locks at MFA_SESSION_TRIES, the person's at STEP_UP_PERSON_TRIES
      // in the window, counting only wrong codes from devices the person has not trusted (a trusted device's own typo never
      // locks them)
      const until = new Date(now + STEP_UP_LOCK_MS).toISOString()
      const fromTrusted = (() => { const t = mfaDeviceTokenOf(c.req.raw, isFreeRoam(ctx.config)); return !!t && trustedDeviceLive(ctx.db, userId, t, now) })()
      const misses = (personMisses.get(userId) ?? []).filter((t) => now - t < STEP_UP_LOCK_MS)
      if (!fromTrusted) misses.push(now)
      personMisses.set(userId, misses)
      if (misses.length >= STEP_UP_PERSON_TRIES) {
        ctx.db.query('UPDATE users SET step_up_locked_until = ? WHERE id = ?').run(until, userId)
        personMisses.delete(userId)
        audit(ctx.db, { actor: userId, action: 'auth.mfa_locked', target: userId, detail: { scope: 'person', until } })
        codeFailuresNotice(userId)
      } else if (tried.mfa_failures >= MFA_SESSION_TRIES) {
        ctx.db.query('UPDATE sessions SET step_up_locked_until = ?, mfa_failures = 0 WHERE id = ?').run(until, auth.session.id)
        audit(ctx.db, { actor: userId, action: 'auth.mfa_locked', target: userId, detail: { scope: 'sign-in', until } })
        codeFailuresNotice(userId)
      } else if (limiter.retryAfter(keys) > 0 || (daily && limiter.count(day) >= limiter.limits.perMfaDay)) codeFailuresNotice(userId)
      return out
    }
    /** Trust this device for the step-up (auth/mfa.ts): after an authenticator code or Google's 2-Step Verification,
     * never a recovery code. The token goes only into this device's HttpOnly cookie; the audit row names the device
     * row, never the token. */
    const trustThisDevice = (c: Context<AppEnv>, auth: { user: { id: string }; session: { client: 'web' | 'desktop' | 'mobile' } }, method: TrustMethod) => {
      const d = trustDevice(ctx.db, auth.user.id, { client: auth.session.client, userAgent: c.req.header('user-agent') ?? null }, a().now(), methodIdOf(method))
      c.header('Set-Cookie', mfaDeviceCookie(c.req.url, d.token, Math.floor(TRUSTED_DEVICE_MS / 1000), isFreeRoam(ctx.config)), { append: true })
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_trusted_device_added', target: auth.user.id, detail: { device: d.id, client: auth.session.client } })
    }
    const noticedAt = new Map<string, number>()
    const codeFailuresNotice = (userId: string) => {
      const now = a().now(), last = noticedAt.get(userId) ?? 0
      if (now - last < 3600_000) return
      noticedAt.set(userId, now)
      notifySignInChange(ctx, userId, null, 'signin_mfa_failures', { alsoTarget: true, owners: true })
    }
    /**
     * Adding a step-up method (review 2 finding 3): a person who has one already must use it (this sign-in stepped up),
     * so a stolen session cookie or password alone cannot add the thief's. A person with none at all (their first,
     * Google-linked or not: Google that never vouched for its 2-Step Verification is no method) gives the password again
     * or, without one, a fresh Google check (auth/reauth.ts), so nobody is left without a way in. That is trust on first
     * use, written in docs/decisions/20261205-admin-step-up-mfa.md: the owners and the person are told when the
     * authenticator is confirmed.
     */
    kit.handle(API.startMfaEnrolment, async ({ c, auth, body }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      if (mfaEnrolled(ctx.db, auth.user.id)) fail('conflict', msg('mfaAlreadyEnrolled', locale))
      const has = hasStepUpMethod(ctx.db, auth.user.id)
      let firstBy: 'step-up' | 'password' = 'step-up'
      if (has) {
        // a second factor next to another: a recent step-up, as for a passkey (recentStepUpOrEnd)
        if (auth.session.stepUpNeeded || !recentStepUpOrEnd(ctx.db, auth.session.id, a().now())) fail('forbidden', undefined, { params: { reason: 'step_up_required' } })
      } else {
        // no working method at all (also a Google-linked person whose Google never vouched for its 2-Step Verification):
        // the password again, or a fresh Google check for an account without one (auth/reauth.ts); trust on first use
        if (proofOf(body) === 'none') fail('forbidden', msg('mfaEnrolReauth', locale), { params: { reason: 'reauth_required' }, fields: { 'body.password': 'required' } })
        await requireReauth(c, ctx, body)
        firstBy = 'password'
      }
      const e = startEnrolment(ctx, auth.user.id, auth.user.username, a().now())
      if (!e) fail('conflict', msg('mfaAlreadyEnrolled', c.get('locale')))
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_enrol_started', target: auth.user.id, detail: { by: firstBy } })
      return e!
    })
    kit.handle(API.confirmMfaEnrolment, async ({ c, auth, body }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      if (mfaEnrolled(ctx.db, auth.user.id)) fail('conflict', msg('mfaAlreadyEnrolled', locale))
      if (!ctx.db.query('SELECT 1 FROM user_mfa WHERE user_id = ?').get(auth.user.id)) fail('conflict', msg('mfaNotStarted', locale))
      const codes = await withCodeLimit(c, auth, body.code, () => confirmEnrolment(ctx, auth.user.id, body.code, a().now()), { daily: false })
      if (!codes) {
        audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_failed', target: auth.user.id, detail: { at: 'enrol' } })
        fail('validation', msg('mfaWrongCode', locale), { fields: { 'body.code': 'wrong code' } })
      }
      markSessionVerified(ctx.db, auth.session.id, a().now())
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_enrolled', target: auth.user.id })
      // the confirming code is the authenticator's own: it trusts this device (unless "This is a shared computer")
      if (body.trustDevice !== false) trustThisDevice(c, auth, { kind: 'totp' })
      // the person and the owners see it in Activity: an authenticator someone else added is noticed
      notifySignInChange(ctx, auth.user.id, auth.user.id, 'signin_mfa_enrolled', { alsoTarget: true, owners: true })
      return { recoveryCodes: codes! }
    })
    // new recovery codes (Settings › Two-step verification): the route already checked the role and the step-up (an
    // admin endpoint); the codes are only in this answer. Also how a person whose first method was Google gets theirs.
    kit.handle(API.renewMfaRecoveryCodes, ({ c, auth }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      const codes = renewRecoveryCodes(ctx, auth.user.id)
      if (!codes) fail('conflict', msg('mfaNotStarted', locale))
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_recovery_renewed', target: auth.user.id })
      notifySignInChange(ctx, auth.user.id, auth.user.id, 'signin_mfa_codes_renewed', { alsoTarget: true, owners: true })
      return { recoveryCodes: codes! }
    })
    // removing my authenticator (Settings › Two-step verification): a stepped-up sign-in (an admin endpoint); the devices
    // it trusted end and so does the step-up of my other sign-ins
    kit.handle(API.removeMfaAuthenticator, ({ c, auth }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      if (!ctx.db.query('DELETE FROM user_mfa WHERE user_id = ?').run(auth.user.id).changes) fail('conflict', msg('mfaNotStarted', locale))
      // the devices it trusted end (plan section 7; older rows were bound to it and end by their binding)
      forgetDevicesOf(ctx.db, auth.user.id, methodIdOf({ kind: 'totp' }))
      revokeStepUp(ctx.db, [auth.user.id], auth.session.id)
      // no method left: the recovery codes go too (they were a way back to a method that is gone)
      if (!hasStepUpMethod(ctx.db, auth.user.id)) ctx.db.query('DELETE FROM user_mfa_recovery WHERE user_id = ?').run(auth.user.id)
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_removed', target: auth.user.id, detail: { method: 'totp' } })
      notifySignInChange(ctx, auth.user.id, auth.user.id, 'signin_mfa_app_removed', { alsoTarget: true, owners: true })
      return { ok: true as const }
    })
    // Confirm with Google (auth/google-login.ts, intent reauth with the step-up mark): Google's own 2-Step Verification
    kit.handle(API.startGoogleStepUp, async ({ c, auth }) => {
      mfaFor(auth, c.get('locale'))
      return startGoogleStepUp(c, ctx)
    })
    kit.handle(API.verifyMfa, async ({ c, auth, body }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      const methods = methodsOf(ctx.db, auth.user.id)
      const recovery = !/^\d{6}$/.test(body.code.trim())
      if (!methods.totp && !recovery) fail('conflict', msg('mfaNotStarted', locale))
      // the key no longer opens the secret: no authenticator code can be right; it must be reset (auth/mfa.ts)
      if (!recovery && mfaBroken(ctx, auth.user.id)) fail('conflict', msg('mfaBroken', locale), { params: { reason: 'mfa_broken' } })
      // the code is spent and this sign-in stepped up together, only while the sign-in still exists (auth/mfa.ts checkCode)
      const how = await withCodeLimit(c, auth, body.code, async ({ known }) => {
        const r = await checkCode(ctx, auth.user.id, body.code, a().now(), { sessionId: auth.session.id, ip: c.get('info').ip, known })
        if (r === 'gone') return fail('unauthorized')
        return r
      })
      if (!how) {
        audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_failed', target: auth.user.id, detail: { at: 'step-up' } })
        fail('validation', msg(recovery ? 'mfaWrongRecovery' : 'mfaWrongCode', locale), { fields: { 'body.code': 'wrong code' } })
      }
      ctx.db.query('UPDATE sessions SET step_up_locked_until = NULL WHERE id = ?').run(auth.session.id)
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_verified', target: auth.user.id, detail: { method: how! } })
      // a recovery code never makes a trusted device: it is the way in after a lost phone, not a device to keep
      if (body.trustDevice !== false && how === 'totp') trustThisDevice(c, auth, { kind: 'totp' })
      return { ok: true as const }
    })
    // ---------------- text-message checks (auth/sms.ts): hosted servers only; Google sends and checks the code ----------------
    /** the hosting service checks numbers here now; else 404 sms_unavailable (a self-installed server asks nobody) */
    const smsOn = async (locale: Locale) => {
      const avail = await smsAvailabilityNow(ctx, a().now())
      if (!smsOffered(avail)) fail('not_found', msg('smsUnavailable', locale), { params: { reason: 'sms_unavailable' } })
      return avail
    }
    /** The host of the team page that asked, for the ticket's origin and the frame's `for`: the request's host when it
     * is one of this server's public https hosts (a team on its own domain keeps its own), else the hosted address. */
    const pageHost = (c: Context<AppEnv>): string | null => {
      const pub = publicHostOf(ctx.config)
      const ours = new Set<string>(pub ? [pub.toLowerCase()] : [])
      for (const o of ctx.config.publicOrigins ?? []) {
        try { const u = new URL(o); if (u.protocol === 'https:') ours.add(u.host.toLowerCase()) } catch { /* not an address */ }
      }
      const asked = (c.req.header('host') ?? '').toLowerCase()
      return ours.has(asked) ? asked : pub?.toLowerCase() ?? null
    }
    /** one check started, its refusals in plain words; the answer for the screen */
    const startCheck = (c: Context<AppEnv>, auth: AuthInfo, row: SmsRow, purpose: 'enrol' | 'step_up', avail: SmsAvailability) => {
      const locale = c.get('locale')
      const host = pageHost(c)
      const r = host
        ? startSmsCheck(ctx, { userId: auth.user.id, row, sessionId: auth.session.id, purpose, locale, host, avail, now: a().now() })
        : { result: 'no_host' as const }
      if (r.result === 'started') return r.check
      if (r.result === 'limited') {
        const until = new Date(a().now() + r.retryAfterSec * 1000).toISOString()
        return fail('rate_limited', msg('smsTooMany', locale), { retryAfter: r.retryAfterSec, params: { reason: 'sms_limit', until } })
      }
      if (r.result === 'broken') return fail('conflict', msg('smsBroken', locale), { params: { reason: 'sms_broken' } })
      // off, or a page this server cannot name as a host (no public address): paused, nobody locked out
      return fail('unavailable', msg('smsPaused', locale), { params: { reason: 'sms_paused' } })
    }
    /** the refusal of a check that did not end well: 'failed' (not this sign-in's, not finished, another number) is
     * 422 sms_check_failed; no hosting service is paused; no answer is 503 sms_failed */
    const checkRefused = (r: Exclude<SmsCheckDone, { result: 'ok' }>, locale: Locale): never => {
      if (r.result === 'gone') return fail('unauthorized')
      if (r.result === 'off') return fail('unavailable', msg('smsPaused', locale), { params: { reason: 'sms_paused' } })
      if (r.result === 'error') return fail('unavailable', msg('smsCheckFailed', locale), { params: { reason: 'sms_failed' } })
      return fail('validation', msg('smsCheckFailed', locale), { params: { reason: 'sms_check_failed' }, fields: { 'body.nonce': 'check failed' } })
    }
    /** Adding or changing my number: the step-up rules of the authenticator (a person with a method uses it; with none,
     * the password again: trust on first use, the owners and the person told when it is confirmed). */
    kit.handle(API.startSmsEnrolment, async ({ c, auth, body }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      const avail = await smsOn(locale)
      const phone = normalPhone(body.phone, body.country)
      if (!phone) fail('validation', msg('smsNumberProblem', locale), { params: { reason: 'bad_number' }, fields: { 'body.phone': 'bad_number' } })
      // a country texts do not go to yet: refused before anything is kept (the screen offers the other ways)
      if (!avail.countries.includes(phone!.country)) fail('validation', msg('smsRefusedNumber', locale), { params: { reason: 'refused_number' }, fields: { 'body.phone': 'refused_number' } })
      let firstBy: 'step-up' | 'password' = 'step-up'
      if (hasStepUpMethod(ctx.db, auth.user.id)) {
        // a number next to another way: a check of the last STEP_UP_RECENT_MS, as for a passkey (recentStepUpOrEnd)
        if (auth.session.stepUpNeeded || !recentStepUpOrEnd(ctx.db, auth.session.id, a().now())) fail('forbidden', undefined, { params: { reason: 'step_up_required' } })
      } else {
        if (proofOf(body) === 'none') fail('forbidden', msg('smsEnrolReauth', locale), { params: { reason: 'reauth_required' }, fields: { 'body.password': 'required' } })
        await requireReauth(c, ctx, body)
        firstBy = 'password'
      }
      // limited before a number is kept (a refused start keeps nothing)
      const wait = smsWaitSec(ctx.db, auth.user.id, a().now())
      if (wait > 0) fail('rate_limited', msg('smsTooMany', locale), { retryAfter: wait, params: { reason: 'sms_limit', until: new Date(a().now() + wait * 1000).toISOString() } })
      const row = startSmsEnrolment(ctx, auth.user.id, phone!, a().now())
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_sms_enrol_started', target: auth.user.id, detail: { by: firstBy, country: row.country } })
      return startCheck(c, auth, row, 'enrol', avail)
    })
    kit.handle(API.confirmSmsEnrolment, async ({ c, auth, body }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      const p = pendingSms(ctx.db, auth.user.id, a().now())
      if (!p) fail('conflict', msg('smsNotStarted', locale))
      // a person with a method confirms a change only from a recently checked sign-in (the enrolment asked for it)
      if (hasStepUpMethod(ctx.db, auth.user.id) && (auth.session.stepUpNeeded || !recentStepUpOrEnd(ctx.db, auth.session.id, a().now()))) fail('forbidden', undefined, { params: { reason: 'step_up_required' } })
      const r = await finishSmsCheck(ctx, { userId: auth.user.id, sessionId: auth.session.id, purpose: 'enrol', nonce: body.nonce, now: a().now(), smsId: p!.id })
      if (r.result !== 'ok') {
        audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_failed', target: auth.user.id, detail: { at: 'enrol', method: 'sms' } })
        checkRefused(r, locale)
      }
      const done = confirmSmsNumber(ctx.db, auth.user.id, p!.id, a().now())
      if (!done) fail('conflict', msg('smsNotStarted', locale))
      // a new number: the devices the old one trusted end (the binding changed with it) and my other sign-ins step up again
      if (done!.result === 'changed') { forgetTrustedDevices(ctx.db, auth.user.id); revokeStepUp(ctx.db, [auth.user.id], auth.session.id) }
      markSessionVerified(ctx.db, auth.session.id, a().now())
      const codes = ensureRecoveryCodes(ctx, auth.user.id) ?? []
      audit(ctx.db, { actor: auth.user.id, action: done!.result === 'changed' ? 'auth.mfa_sms_changed' : 'auth.mfa_sms_added', target: auth.user.id, detail: { country: done!.row.country } })
      if (body.trustDevice !== false) trustThisDevice(c, auth, { kind: 'sms', id: done!.row.id })
      // the person and the owners are told (Activity): a number someone else put there is seen
      notifySignInChange(ctx, auth.user.id, auth.user.id, done!.result === 'changed' ? 'signin_sms_changed' : 'signin_sms_added', { alsoTarget: true, owners: true })
      return { recoveryCodes: codes }
    })
    kit.handle(API.sendSmsCode, async ({ c, auth, body }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      if (body.purpose === 'enrol') {
        const avail = await smsOn(locale)
        const p = pendingSms(ctx.db, auth.user.id, a().now())
        // again only for the number this sign-in started adding (its first check was this sign-in's)
        const mine = p && ctx.db.query("SELECT 1 FROM mfa_sms_codes WHERE sms_id = ? AND session_id = ? AND purpose = 'enrol' LIMIT 1").get(p.id, auth.session.id)
        if (!p || !mine) fail('conflict', msg('smsNotStarted', locale))
        return startCheck(c, auth, p!, 'enrol', avail)
      }
      const v = verifiedSms(ctx.db, auth.user.id)
      if (!v) fail('conflict', msg('smsNotStarted', locale))
      // locked after wrong codes: no check is started (it could not be used)
      const locked = stepUpLockedUntil(ctx.db, auth.user.id, auth.session.id, a().now())
      if (locked) lockedFail(locked, locale)
      // paused: the hosting service is off, older, or this server is not hosted any more; the number stays the person's
      const avail = await smsAvailabilityNow(ctx, a().now())
      if (!avail.on || !avail.countries.includes(v!.country)) fail('unavailable', msg('smsPaused', locale), { params: { reason: 'sms_paused' } })
      return startCheck(c, auth, v!, 'step_up', avail)
    })
    /** a step-up with a finished phone check of my confirmed number: this sign-in is stepped up and the device trusted */
    kit.handle(API.verifySms, async ({ c, auth, body }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      const number = verifiedSms(ctx.db, auth.user.id)
      if (!number) fail('conflict', msg('smsNotStarted', locale))
      // locked after wrong codes: a check finished meanwhile does not step this sign-in up either (and stays unspent)
      const locked = stepUpLockedUntil(ctx.db, auth.user.id, auth.session.id, a().now())
      if (locked) lockedFail(locked, locale)
      const r = await finishSmsCheck(ctx, { userId: auth.user.id, sessionId: auth.session.id, purpose: 'step_up', nonce: body.nonce, now: a().now() })
      if (r.result !== 'ok') {
        audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_failed', target: auth.user.id, detail: { at: 'step-up', method: 'sms' } })
        checkRefused(r, locale)
      }
      ctx.db.query('UPDATE sessions SET step_up_locked_until = NULL WHERE id = ?').run(auth.session.id)
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_verified', target: auth.user.id, detail: { method: 'sms' } })
      if (body.trustDevice !== false) trustThisDevice(c, auth, { kind: 'sms', id: number!.id })
      return { ok: true as const }
    })
    // removing my number: a stepped-up sign-in (an admin endpoint), and only while another method remains
    kit.handle(API.removeSms, ({ c, auth }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      if (!verifiedSms(ctx.db, auth.user.id)) fail('conflict', msg('smsNotStarted', locale))
      const m = methodsOf(ctx.db, auth.user.id)
      if (!m.totp && !m.google && !m.passkey) fail('conflict', msg('smsLastMethod', locale), { params: { reason: 'last_method' } })
      const smsId = verifiedSms(ctx.db, auth.user.id)!.id
      const country = deleteSms(ctx.db, auth.user.id)
      // the devices it trusted end (plan section 7); a device another method trusted stays
      forgetDevicesOf(ctx.db, auth.user.id, methodIdOf({ kind: 'sms', id: smsId }))
      revokeStepUp(ctx.db, [auth.user.id], auth.session.id)
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_sms_removed', target: auth.user.id, detail: { country } })
      notifySignInChange(ctx, auth.user.id, auth.user.id, 'signin_sms_removed', { alsoTarget: true, owners: true })
      return { ok: true as const }
    })

    // ---------------- passkeys (auth/passkeys.ts): the team's own host is the relying party ----------------
    /** The page this request came from, when it can have passkeys: its Origin (this server's own or a public origin, as
     * the CSRF check holds it) on a host that can be a relying party; else 404 passkey_unavailable. */
    /** the library failed to load: the same answer as a page without passkeys (404 passkey_unavailable), never a 500 */
    const libraryOr = async <T>(locale: Locale, run: () => Promise<T>): Promise<T> => {
      try { return await run() } catch (e) {
        if (e instanceof PasskeyLibraryError) fail('not_found', msg('passkeyUnavailable', locale), { params: { reason: 'passkey_unavailable' } })
        throw e
      }
    }
    const pageOf = (c: Context<AppEnv>, locale: Locale): PasskeyPage => {
      const origin = c.req.header('origin') ?? null
      const page = origin && originAllowed(origin, c.req.url, originsFor(ctx.config, c.get('info'))) ? passkeyPage(origin) : null
      if (!page) fail('not_found', msg('passkeyUnavailable', locale), { params: { reason: 'passkey_unavailable' } })
      return page!
    }
    /** a passkey answer that did not verify: 400 passkey_failed (the screen says "This device didn't confirm") */
    const passkeyFailed = (locale: Locale): never => fail('validation', msg('passkeyFailed', locale), { params: { reason: 'passkey_failed' }, fields: { 'body.credential': 'failed' } })
    /** Adding a passkey: the step-up rules of the authenticator (a person with a method uses it; with none, the password
     * again: trust on first use, the owners and the person told when it is kept). */
    kit.handle(API.startPasskeyRegistration, async ({ c, auth, body }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      const page = pageOf(c, locale)
      let firstBy: 'step-up' | 'password' = 'step-up'
      if (hasStepUpMethod(ctx.db, auth.user.id)) {
        // another way to confirm: a step-up of the last STEP_UP_RECENT_MS (an older one ends here, so the app asks)
        if (auth.session.stepUpNeeded || !recentStepUpOrEnd(ctx.db, auth.session.id, a().now())) fail('forbidden', undefined, { params: { reason: 'step_up_required' } })
      } else {
        if (proofOf(body) === 'none') fail('forbidden', msg('passkeyEnrolReauth', locale), { params: { reason: 'reauth_required' }, fields: { 'body.password': 'required' } })
        await requireReauth(c, ctx, body)
        firstBy = 'password'
      }
      const u = getUser(ctx.db, auth.user.id)
      const options = await libraryOr(locale, () => startPasskeyRegistration(ctx.db, {
        userId: auth.user.id, sessionId: auth.session.id, page, now: a().now(),
        rpName: getTeamSettings(ctx.db).teamName, userName: u?.email || auth.user.username, displayName: u?.name || auth.user.username,
      }))
      if (!options) fail('conflict', msg('passkeyTooMany', locale), { params: { reason: 'passkey_limit' } })
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_passkey_started', target: auth.user.id, detail: { by: firstBy } })
      return { options: options as unknown as Record<string, unknown> }
    })
    kit.handle(API.finishPasskeyRegistration, async ({ c, auth, body }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      // a person with a method adds another only from a stepped-up sign-in (the start asked for it)
      if (hasStepUpMethod(ctx.db, auth.user.id) && auth.session.stepUpNeeded) fail('forbidden', undefined, { params: { reason: 'step_up_required' } })
      const r = await finishPasskeyRegistration(ctx.db, { userId: auth.user.id, sessionId: auth.session.id, origin: c.req.header('origin') ?? null, response: body.credential as unknown as RegistrationResponseJSON, device: body.device, now: a().now() })
      if (r.result === 'gone') fail('unauthorized')
      if (r.result !== 'ok') {
        audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_failed', target: auth.user.id, detail: { at: 'enrol', method: 'passkey' } })
        passkeyFailed(locale)
      }
      const row = (r as { row: PasskeyRow }).row
      // making it needed the person's own verification (Touch ID, a PIN): this sign-in is stepped up
      markSessionVerified(ctx.db, auth.session.id, a().now())
      const codes = ensureRecoveryCodes(ctx, auth.user.id) ?? []
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_passkey_added', target: auth.user.id, detail: { name: row.name, passkey: row.id } })
      if (body.trustDevice !== false) trustThisDevice(c, auth, { kind: 'passkey', id: row.id })
      // the person and the owners are told (Activity): a passkey someone else added is seen
      notifySignInChange(ctx, auth.user.id, auth.user.id, 'signin_passkey_added', { alsoTarget: true, owners: true })
      return { recoveryCodes: codes }
    })
    kit.handle(API.startPasskeyCheck, async ({ c, auth }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      const page = pageOf(c, locale)
      const options = await libraryOr(locale, () => startPasskeyCheck(ctx.db, { userId: auth.user.id, sessionId: auth.session.id, page, now: a().now() }))
      if (!options) fail('not_found', msg('passkeyNoneHere', locale), { params: { reason: 'no_passkey_here' } })
      return { options: options as unknown as Record<string, unknown> }
    })
    /** A step-up with a passkey: works while wrong codes lock the authenticator (another factor, as a recovery code). */
    kit.handle(API.verifyPasskey, async ({ c, auth, body }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      const r = await finishPasskeyCheck(ctx.db, { userId: auth.user.id, sessionId: auth.session.id, origin: c.req.header('origin') ?? null, response: body.credential as unknown as AuthenticationResponseJSON, now: a().now() })
      if (r.result === 'gone') fail('unauthorized')
      if (r.result === 'suspect') {
        // a counter that went back: a copied key? Refused from now on, the devices it trusted end, everyone told
        forgetDevicesOf(ctx.db, auth.user.id, methodIdOf({ kind: 'passkey', id: r.row.id }))
        // and every sign-in of the person loses its step-up: one may have been confirmed with the copy
        revokeStepUp(ctx.db, [auth.user.id])
        audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_passkey_suspect', target: auth.user.id, detail: { name: r.row.name, passkey: r.row.id } })
        notifySignInChange(ctx, auth.user.id, null, 'signin_passkey_suspect', { alsoTarget: true, owners: true })
        fail('conflict', msg('passkeySuspect', locale), { params: { reason: 'passkey_suspect' } })
      }
      if (r.result !== 'ok') {
        audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_failed', target: auth.user.id, detail: { at: 'step-up', method: 'passkey' } })
        passkeyFailed(locale)
      }
      const row = (r as { row: PasskeyRow }).row
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_verified', target: auth.user.id, detail: { method: 'passkey', passkey: row.id } })
      if (body.trustDevice !== false) trustThisDevice(c, auth, { kind: 'passkey', id: row.id })
      return { ok: true as const }
    })
    kit.handle(API.myPasskeys, ({ c, auth }) => {
      const page = passkeyPage(c.req.header('origin') ?? new URL(c.req.url).origin)
      return { items: passkeysOf(ctx.db, auth.user.id).map((r) => passkeyInfo(r, page?.rpId ?? new URL(c.req.url).hostname)) }
    })
    // removing one of my passkeys: a stepped-up sign-in (an admin endpoint), and only while another method remains
    kit.handle(API.removePasskey, ({ c, auth, params }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      const mine = passkeysOf(ctx.db, auth.user.id)
      if (!mine.some((r) => r.id === params.id)) fail('not_found')
      const m = methodsOf(ctx.db, auth.user.id)
      if (mine.length === 1 && !m.totp && !m.google && !m.sms) fail('conflict', msg('passkeyLastMethod', locale), { params: { reason: 'last_method' } })
      const row = removePasskey(ctx.db, auth.user.id, params.id)
      if (!row) fail('not_found')
      forgetDevicesOf(ctx.db, auth.user.id, methodIdOf({ kind: 'passkey', id: row!.id }))
      revokeStepUp(ctx.db, [auth.user.id], auth.session.id)
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_passkey_removed', target: auth.user.id, detail: { name: row!.name, passkey: row!.id } })
      notifySignInChange(ctx, auth.user.id, auth.user.id, 'signin_passkey_removed', { alsoTarget: true, owners: true })
      return { ok: true as const }
    })

    // Settings › Two-step verification: my trusted devices, and "Forget trusted devices" (all of them; this device's
    // cookie goes too, and my sign-ins lose their step-up)
    kit.handle(API.myTrustedDevices, ({ c, auth }) => ({ items: listTrustedDevices(ctx.db, auth.user.id, a().now(), mfaDeviceTokenOf(c.req.raw, isFreeRoam(ctx.config))) }))
    kit.handle(API.forgetTrustedDevices, ({ c, auth }) => {
      const forgotten = forgetTrustedDevices(ctx.db, auth.user.id)
      revokeStepUp(ctx.db, [auth.user.id])
      c.header('Set-Cookie', mfaDeviceCookie(c.req.url, '', 0, isFreeRoam(ctx.config)), { append: true })
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_trusted_devices_forgotten', target: auth.user.id, detail: { count: forgotten } })
      return { forgotten }
    })

    // my "Allow all websites" for the AI's web reads (tools/web-allow-all.ts, docs/DECISIONS.md "Allow all websites
    // covers the AI's web reads"): on only with the risk sentence the person was shown and while the team allows it;
    // off always. Not while a password change is pending (the contract leaves allowWhilePasswordChange out).
    kit.handle(API.setMyWebAccess, ({ c, auth, body }) => {
      const before = webAllowAll(ctx.db, auth.user.id)
      if (body.on) {
        if (!teamAllowsWebAll(ctx.db)) fail('conflict', routeMsg('webAllowAllOff', c.get('locale')), { params: { reason: 'web_allow_all_off' } })
        if (body.acceptWarning !== WEB_ALLOW_ALL_WARNING_VERSION) fail('conflict', routeMsg('webAllowAllWarning', c.get('locale')), { params: { reason: 'web_allow_all_warning', warningVersion: WEB_ALLOW_ALL_WARNING_VERSION } })
      }
      const allowAll = setWebAllowAll(ctx.db, auth.user.id, body.on, { via: 'settings' })
      if (body.on && !allowAll) fail('conflict', routeMsg('webAllowAllOff', c.get('locale')), { params: { reason: 'web_allow_all_off' } })
      if (allowAll !== before) ctx.services.realtime.publish(auth.user.id, WEB_ACCESS_CHANGED)
      return { allowAll }
    })

    kit.handle(API.updateMe, async ({ c, auth, body }) => {
      const u = getUser(ctx.db, auth.user.id)
      if (!u) fail('unauthorized')
      const sets: string[] = []
      const args: (string | null)[] = []
      if (body.name !== undefined) { sets.push('name = ?'); args.push(body.name) }
      // The e-mail signs the account in (users.ts signInUser): a change (a new one, a first one, or taking it away)
      // needs the current password again, or for an account without one a Google check (auth/reauth.ts), as the other
      // sign-in changes do, so a session alone (an unlocked browser, a stolen cookie) cannot take the account's sign-in
      // name. First, before the address is looked at: the 409 and the hourly tries below answer only after it.
      if (body.email !== undefined && body.email !== u!.email) await requireReauth(c, ctx, body)
      if (body.email !== undefined) {
        // At most GUEST_EMAIL_TRIES new addresses an hour for everyone (the 409 below says an address is taken, so it
        // cannot be used to find who is in the team); a guest also may not take an address another account gives
        if (body.email !== null && body.email !== u!.email && !guestEmailTry(auth.user.id, Date.now())) fail('rate_limited', undefined, { params: { reason: 'email_tries' } })
        if (body.email !== null && isGuest(ctx.db, auth.user.id)) {
          if (emailUsedByOther(ctx.db, auth.user.id, body.email)) fail('conflict', msg('emailInUse', c.get('locale')), { params: { reason: 'email_in_use' }, fields: { 'body.email': 'email_in_use' } })
        }
        // one e-mail signs in one account (users.ts signInUser): nobody takes an address another account has
        if (body.email !== null && body.email !== u!.email && emailTakenByOther(ctx.db, body.email, auth.user.id)) fail('conflict', msg('emailTakenByOther', c.get('locale')), { params: { reason: 'email_in_use' }, fields: { 'body.email': 'email_in_use' } })
        sets.push('email = ?'); args.push(body.email)
      }
      if (body.prefs !== undefined) {
        // merge: a PATCH carrying only { theme } keeps the other preferences
        let cur: Record<string, unknown> = {}
        try { cur = JSON.parse(u!.prefs || '{}') } catch {}
        // own default engine / model: only for people who may pick (others' requests keep their theme etc.); null = back
        // to the team default
        const next: Record<string, unknown> = { ...cur, ...filterEnginePrefs(ctx, auth.user, body.prefs) }
        if (!canChooseEngine(ctx, auth.user)) { delete next.engine; delete next.model; delete next.effort }
        for (const [k, v] of Object.entries(next)) if (v === undefined || v === null) delete next[k]
        sets.push('prefs = ?'); args.push(JSON.stringify(next))
      }
      const renamed = body.name !== undefined && body.name !== u!.name
      ctx.db.transaction(() => {
        if (sets.length) ctx.db.query(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...args, auth.user.id)
        // null = follow the team default again
        if (body.locale !== undefined) setUserLocale(ctx.db, auth.user.id, body.locale, { actor: auth.user.id, source: 'self' })
      })()
      if (renamed) {
        forgetUserName(ctx, auth.user.id)
        audit(ctx.db, { actor: auth.user.id, action: 'profile.update', target: auth.user.id, detail: { fields: ['name'], name: { from: u!.name, to: body.name } } })
        ctx.services.realtime.publishEach(profileChangedFor(ctx.db, auth.user.id))
      }
      // the person's other windows and devices switch too
      if (body.locale !== undefined) ctx.services.realtime.publish(auth.user.id, LOCALE_CHANGED)
      return a().me(auth.user.id, auth.session.id, reachedAt(c))
    })

    // only the caller's own turns: the person comes from the session, never from the request
    kit.handle(API.myUsage, ({ auth, query }) => myUsage(ctx.db, auth.user.id, query.period))
    kit.handle(API.mySessions, ({ auth }) => ({
      items: a().listSessions(auth.user.id).map((s) => ({
        id: s.id, client: s.client, userAgent: s.user_agent, createdAt: s.created_at, lastSeenAt: s.last_seen_at, expiresAt: s.expires_at,
        current: s.id === auth.session.id,
      })),
    }))

    kit.handle(API.revokeMySession, ({ c, params, auth }) => {
      const row = ctx.db.query('SELECT id FROM sessions WHERE id = ? AND user_id = ? AND connector = 0').get(params.id, auth.user.id)
      if (!row) fail('not_found')
      a().revokeSession(params.id, 'revoked')
      if (params.id === auth.session.id && auth.via === 'cookie') a().clearCookie(c)
    })

    kit.handle(API.inviteInfo, ({ c, params }) => withInviteGoogle(c, ctx, inviteInfo(c, ctx, params.token)))
    kit.handle(API.acceptInvite, ({ c, params, body }) => acceptInvite(c, ctx, params.token, body))
    // Join with Google (auth/google-signup.ts): the token in the body, checked as an accept checks it, then Google
    kit.handle(API.startGoogleInvite, ({ c, body }) => startGoogleInvite(c, ctx, body))
    kit.handle(API.passwordResetInfo, ({ c, params }) => resetInfo(c, ctx, params.token))
    kit.handle(API.completePasswordReset, ({ c, params, body }) => completeReset(c, ctx, params.token, body))
    registerAccountDeletionRoutes(kit, ctx)
  },
}
