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
import { disconnectGoogle, finishGoogleBroker, googleAppLoginAvailable, googleReauthStatus, googleSignInPageAvailable, myGoogle, startGoogleConnect, startGoogleReauth, startGoogleSignIn } from '../auth/google-login'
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
import { msg } from '../auth/messages'
import { proofOf, requireReauth } from '../auth/reauth'
import type { RouteModule } from './module'
import { reachedAt } from '../system/connection'
import { canChooseEngine, filterEnginePrefs } from '../admin/engine-choice'
import { myUsage } from '../admin/my-usage'
import { registerAccountDeletionRoutes } from './account-deletion'
import { checkCode, closePendingSockets, isRecoveryShaped, recoveryWouldWaitFull, confirmEnrolment, forgetTrustedDevices, listTrustedDevices, markSessionVerified, mfaBroken, mfaDeviceCookie, mfaDeviceTokenOf, mfaEligible, mfaEnrolled, mfaRequired, renewRecoveryCodes, startEnrolment, TRUSTED_DEVICE_MS, trustDevice } from '../auth/mfa'
import { dropUnverifiedAdminScope } from '../connectors/remote-mcp/oauth'
import { isFreeRoam } from '../app-config'
import { codeNet, limitIp, mfaDayKey, mfaIpKey, mfaKey, mfaNetKey, mfaRecoveryIpKey, mfaRecoveryNetKey, mfaRecoveryUnknownDayKey, mfaUnknownDayKey, reauthKey } from '../auth/rate-limit'
import { notifySignInChange } from '../notifications/service'
import type { AuthInfo } from '../services'
import type { Locale, Role } from '@mycel/shared/api'

/** a sign-in at its code step this young may start adding an authenticator without the password again (it proved a
 * secret just now); any other needs a re-check (startMfaEnrolment) */
export const MFA_FRESH_SIGNIN_MS = 10 * 60_000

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
    kit.handle(API.appSignIn, ({ c }) => mintAppSignIn(c, ctx))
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
    kit.handle(API.setPassword, async ({ c, body }) => {
      await setPassword(c, ctx, body)
      return { ok: true as const }
    })
    // Sign in with Google through the hosting service (hosted teams, and self-installed servers with a public address,
    // without a Google client of their own; auth/google-login-broker.ts): the console sends the browser back here with
    // a one-time handoff. Asked once at start whether the console serves this server, so the sign-in page knows soon (a
    // self-installed server with its own Google client asks nothing and registers nothing)
    kit.raw('GET', GOOGLE_SIGNIN_TEAM_RETURN_PATH, (c) => finishGoogleBroker(c as unknown as Context<AppEnv>, ctx))
    googleSigninBrokerOf(ctx)

    kit.handle(API.changePassword, async ({ c, body }) => {
      await changePassword(c, ctx, body)
      return { ok: true as const }
    })

    kit.handle(API.me, ({ c, auth }) => a().me(auth.user.id, auth.session.id, reachedAt(c)))

    // the second factor (auth/mfa.ts, CASA 3.3.1): whoever the policy asks, and owners and admins who choose to set it up
    const mfaFor = (auth: { user: { id: string; role: Role } }, locale: Locale) => {
      if (!mfaRequired(ctx, auth.user.role, auth.user.id) && !mfaEligible(ctx, auth.user.role)) fail('forbidden', msg('mfaNotNeeded', locale))
    }
    /**
     * One code check, held before the check so parallel guesses cannot slip past. What bounds guessing is the supply of
     * tries, not only windows: sign-ins with the right password are free, so every per-window key alone refills
     * (round 2 of the re-audit of 2026-12-03, two reviews; docs/decisions/20261203-mfa-code-limits-per-network.md):
     * - every code: 5 wrong per sign-in in 15 minutes (mfaKey), and MFA_SESSION_TRIES wrong per sign-in in all, then
     *   that sign-in ends (sessions.mfa_failures). A held sign-in also ends after MFA_CODE_DUE_MS, and a person keeps at
     *   most MFA_HELD_MAX of them per network (auth/service.ts limitHeldSignIns: never one network's for another's);
     * - on an address where the person passed the code step (limitIp: an IPv4 address or an IPv6 /64; mfa_code_nets,
     *   at most 20 a person, recorded only after a right code; never the unknown-address bucket, never through the
     *   office tunnel, whose client address a program on the server could make up): 50 wrong authenticator codes and
     *   50 wrong recovery codes a day from it (mfaIpKey, mfaRecoveryIpKey). An address next to it is just unknown;
     * - from any other address: also 50 and 50 a day per address; authenticator codes 10 a day per network (codeNet
     *   /24 or /48; 1 while the person is under attack, a network's first code is always checked) and 100 a day across
     *   all unknown addresses (mfaUnknownDayKey); recovery codes 20 a day per network. Wrong recovery codes from
     *   unknown addresses are also counted per person a day (mfaRecoveryUnknownDayKey), for the owners' notice only:
     *   that count never refuses a code. A recovery code's slow hash runs off the event loop, fairly between people, a known
     *   address's check first (auth/mfa.ts checkCode, recovery-hash.ts); a second check at once from the same sign-in
     *   or address is refused and still counted;
     * - per person, a count of every wrong code (mfaDayKey) that never refuses: at 20 a day the person and the owners
     *   are told (at most once an hour);
     * - a trusted device skips the code step at sign-in. What the attacker can fill (unknown networks, the day's
     *   ceilings) leaves the real person their recovery codes, their known networks and their trusted devices;
     * - all counters are cleared by a new password and an authenticator reset (rate-limit.ts clearMfaCounters).
     */
    const withCodeLimit = async <T>(c: Context<AppEnv>, auth: AuthInfo, code: string, check: (k: { known: boolean }) => T | null | Promise<T | null>, o: { daily?: boolean } = {}): Promise<T | null> => {
      const userId = auth.user.id
      const limiter = a().limiter
      const totp = /^\d{6}$/.test(code.trim())
      const session = mfaKey(auth.session.id)
      const info = c.get('info')
      const net = codeNet(info.ip)
      // ONE unit for "known" (fifth review of #1040): the exact address (limitIp: an IPv4 address, an IPv6 /64) where
      // the person passed the code step; an address next to it is just unknown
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
      if (daily && recoveryShaped && recoveryWouldWaitFull(userId, known, { sessionId: auth.session.id, ip: info.ip })) fail('rate_limited', undefined, { retryAfter: 2 })
      // this sign-in's tries in all (no window): counted before the check, given back when the code is right
      const tried = ctx.db.query('UPDATE sessions SET mfa_failures = mfa_failures + 1 WHERE id = ? AND mfa_failures < ? RETURNING mfa_failures').get(auth.session.id, MFA_SESSION_TRIES) as { mfa_failures: number } | null
      if (!tried) {
        a().revokeSession(auth.session.id, 'logout')
        codeFailuresNotice(userId)
        return fail('unauthorized', msg('mfaTriesUsed', c.get('locale')), { params: { reason: 'mfa_tries_used' } })
      }
      const hold = limiter.hold(keys, daily ? [day, ...(recoveryShaped && !known ? [mfaRecoveryUnknownDayKey(userId)] : [])] : [])
      if (hold.wait > 0) {
        ctx.db.query('UPDATE sessions SET mfa_failures = mfa_failures - 1 WHERE id = ? AND mfa_failures > 0').run(auth.session.id)
        codeFailuresNotice(userId)
        fail('rate_limited', undefined, { retryAfter: hold.wait })
      }
      let out: T | null
      try { out = await check({ known }) } catch (e) {
        // a refusal marked `counted` (a second recovery check at once from the same sign-in or address) stays on the
        // limits: no free retries (fourth review of #1040); anything else gives the try back
        if (!(e as { counted?: boolean }).counted) { hold.release(); ctx.db.query('UPDATE sessions SET mfa_failures = mfa_failures - 1 WHERE id = ? AND mfa_failures > 0').run(auth.session.id) }
        throw e
      }
      if (out !== null) {
        hold.release()
        ctx.db.query('UPDATE sessions SET mfa_failures = mfa_failures - 1 WHERE id = ? AND mfa_failures > 0').run(auth.session.id)
        // a right code: this address is the person's from now on (90 days); never the tunnel's or an unknown address
        if (!info.tunnel) limiter.rememberCodeNet(userId, address)
        return out
      }
      if (tried.mfa_failures >= MFA_SESSION_TRIES) {
        // the last wrong code this sign-in had: it ends now (a new sign-in is a new supply only up to MFA_HELD_MAX)
        a().revokeSession(auth.session.id, 'logout')
        codeFailuresNotice(userId)
      } else if (limiter.retryAfter(keys) > 0 || (daily && limiter.count(day) >= limiter.limits.perMfaDay)) codeFailuresNotice(userId)
      return out
    }
    /** "Trust this device for 30 days" (auth/mfa.ts): only after an authenticator code, never a recovery code. The
     * token goes only into this device's HttpOnly cookie; the audit row names the device row, never the token. */
    const trustThisDevice = (c: Context<AppEnv>, auth: { user: { id: string }; session: { client: 'web' | 'desktop' | 'mobile' } }) => {
      const d = trustDevice(ctx.db, auth.user.id, { client: auth.session.client, userAgent: c.req.header('user-agent') ?? null }, a().now())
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
     * Setting or replacing a second factor needs a fresh proof that it is the person (round 2 of the re-audit
     * 2026-12-03, P2: a stolen session cookie of an owner or admin without an authenticator put the thief's on the
     * account, and the real person's other sign-ins were then held at a code step they could not pass). Every path:
     * - starting an enrolment (here; starting again replaces an unconfirmed secret): the password again or a Google
     *   check (auth/reauth.ts), except a sign-in still at its code step whose secret was proved in the last
     *   MFA_FRESH_SIGNIN_MS (sessions.proved_at, set by AuthService.signIn for password, Google, invite, reset link,
     *   team link and setup sign-ins; a sign-in made with the desktop app's one-time code inherits the minting
     *   sign-in's time, a Chrome panel or MCP connector row has none). An older pending sign-in (one made before Google
     *   was connected, say) signs in again: an account without a password cannot run a Google check from its code step;
     * - confirming it: needs a code of the secret only the started request saw (no second proof);
     * - new recovery codes (renewMfaRecoveryCodes): admin-reauth; an owner's reset of someone's authenticator
     *   (routes/admin.ts resetUserMfa): owner-reauth; the server CLI `mfa-reset`: the server's own operator.
     */
    const freshCodeStep = (auth: AuthInfo): boolean => {
      if (!auth.session.mfaPending || auth.session.panel) return false
      // when a secret was proved for this sign-in (sessions.proved_at), never when the row was made: a sign-in derived
      // from another (the desktop app's one-time code) carries that one's time, a panel or connector row none
      const s = ctx.db.query('SELECT proved_at FROM sessions WHERE id = ?').get(auth.session.id) as { proved_at: string | null } | null
      return !!s?.proved_at && a().now() - Date.parse(s.proved_at) <= MFA_FRESH_SIGNIN_MS
    }
    kit.handle(API.startMfaEnrolment, async ({ c, auth, body }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      if (mfaEnrolled(ctx.db, auth.user.id)) fail('conflict', msg('mfaAlreadyEnrolled', locale))
      const fresh = freshCodeStep(auth)
      if (!fresh) {
        if (proofOf(body) === 'none') fail('forbidden', msg('mfaEnrolReauth', locale), { params: { reason: 'reauth_required' }, fields: { 'body.password': 'required' } })
        await requireReauth(c, ctx, body)
      }
      const e = startEnrolment(ctx, auth.user.id, auth.user.username, a().now())
      if (!e) fail('conflict', msg('mfaAlreadyEnrolled', c.get('locale')))
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_enrol_started', target: auth.user.id, detail: { recheck: !fresh } })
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
      // the confirming code is the authenticator's own: it may trust this device
      if (body.trustDevice) trustThisDevice(c, auth)
      // the person's other sign-ins and connectors made without a code are no longer enough (re-audit 2026-12-03 P2, P3)
      dropUnverifiedAdminScope(ctx.db, { userIds: [auth.user.id] }, auth.user.id)
      closePendingSockets(ctx, [auth.user.id])
      // the person and the owner see it in Activity: an authenticator someone else added with a leaked password is
      // noticed (a fresh sign-in at its code step enrols without the password again)
      notifySignInChange(ctx, auth.user.id, auth.user.id, 'signin_mfa_enrolled', { alsoTarget: true, owners: true })
      return { recoveryCodes: codes! }
    })
    // new recovery codes (Settings › Security): the route already checked the role, the verified second factor and the
    // password (admin-reauth); the codes are only in this answer
    kit.handle(API.renewMfaRecoveryCodes, ({ c, auth }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      if (!mfaEnrolled(ctx.db, auth.user.id)) fail('conflict', msg('mfaNotStarted', locale))
      if (mfaBroken(ctx, auth.user.id)) fail('conflict', msg('mfaBroken', locale), { params: { reason: 'mfa_broken' } })
      const codes = renewRecoveryCodes(ctx, auth.user.id)
      if (!codes) fail('conflict', msg('mfaNotStarted', locale))
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_recovery_renewed', target: auth.user.id })
      notifySignInChange(ctx, auth.user.id, auth.user.id, 'signin_mfa_codes_renewed', { alsoTarget: true, owners: true })
      return { recoveryCodes: codes! }
    })
    kit.handle(API.verifyMfa, async ({ c, auth, body }) => {
      const locale = c.get('locale')
      mfaFor(auth, locale)
      if (!mfaEnrolled(ctx.db, auth.user.id)) fail('conflict', msg('mfaNotStarted', locale))
      // the key no longer opens the secret: no code can be right; it must be reset (auth/mfa.ts)
      if (mfaBroken(ctx, auth.user.id)) fail('conflict', msg('mfaBroken', locale), { params: { reason: 'mfa_broken' } })
      // the code is spent and this sign-in verified together, only while the sign-in still exists (auth/mfa.ts checkCode)
      const how = await withCodeLimit(c, auth, body.code, async ({ known }) => {
        const r = await checkCode(ctx, auth.user.id, body.code, a().now(), { sessionId: auth.session.id, ip: c.get('info').ip, known })
        if (r === 'gone') return fail('unauthorized')
        return r
      })
      if (!how) {
        audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_failed', target: auth.user.id, detail: { at: 'sign-in' } })
        fail('validation', msg(/^\d{6}$/.test(body.code.trim()) ? 'mfaWrongCode' : 'mfaWrongRecovery', locale), { fields: { 'body.code': 'wrong code' } })
      }
      audit(ctx.db, { actor: auth.user.id, action: 'auth.mfa_verified', target: auth.user.id, detail: { method: how! } })
      // a recovery code never makes a trusted device: it is the way in after a lost phone, not a device to keep
      if (body.trustDevice && how === 'totp') trustThisDevice(c, auth)
      return { ok: true as const }
    })
    // Settings › Security: my trusted devices, and "Forget trusted devices" (all of them; this device's cookie goes too)
    kit.handle(API.myTrustedDevices, ({ c, auth }) => ({ items: listTrustedDevices(ctx.db, auth.user.id, a().now(), mfaDeviceTokenOf(c.req.raw, isFreeRoam(ctx.config))) }))
    kit.handle(API.forgetTrustedDevices, ({ c, auth }) => {
      const forgotten = forgetTrustedDevices(ctx.db, auth.user.id)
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
