// Account flows: first-owner setup, sign-in, password change, invites, one-time reset links.
import { takePersonalGoogle } from '../integrations/account-cleanup'
import { settleNewTeamMemberChoice } from '../admin/engine-choice'
import { hostedTeamName, reportTeamName } from '../system/cloud-team-name'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { projectJoinsOfNewAccount } from '../chat/project-joins'
import path from 'node:path'
import type { Context } from 'hono'
import type { Database } from 'bun:sqlite'
import { TEMP_PASSWORD_MAX_FAILURES, TEMP_PASSWORD_TTL_HOURS } from '@mycel/shared'
import { ROOM_GROUP_MAX, SETUP_TOKEN_HEADER } from '@mycel/shared/api'
import {
  type AcceptInviteBody, type ChangePasswordBody, type CreateGuestInviteBody, type CompletePasswordResetBody, type CreateInviteBody, type GuestInviteLimit, type Invite,
  type InviteInfo, type Locale, type LoginBody, type LoginResponse, type PasswordResetInfo, type Role, type SetPasswordBody, type SetupBody,
} from '@mycel/shared/api'
import type { z } from 'zod'
import type { AppContext } from '../context'
import { newId } from '../db'
import { answerTokensCached, insertGuestBudget } from '../admin/budgets'
import type { AppEnv } from '../http/env'
import { fail } from '../http/errors'
import { originAllowed } from '../http/middleware'
import { audit } from '../admin/audit'
import { afterAccessChange, captureState, createDefaultFolders, ensureFolderRow, rulesOf, writeFolderAccess } from '../admin/folders'
import { createGuestInvite, inviteMakerOk, openGuestLinks, parseGuestAi, guestPlaceOf, placeAlive, renewGuestLink, teamCredentialOk, type GuestInviteFields } from './guest-invites'
import { assertGuestFree, guestLimit, guestsUsed, placeName, projectFolder } from './guests'
import { getTeamSettings, teamDefaultLocale, updateTeamSettings } from '../admin/settings'
import { msg, weakPasswordMessage } from './messages'
import { addLoginIdentity, forgetLoginIdentities, googleHolder, type GoogleIdentity } from './login-identities'
import { hasNoPassword, requireReauth } from './reauth'
import { hashPassword, hashToken, newToken, passwordProblem, safeEqual, verifyPassword } from './passwords'
import { accountKey, ipKeys, limitIp, netIpKeys, tokenIpKeys, type AccountScope } from './rate-limit'
import { fromOutside, isLoopback } from '../http/tunnel'
import { authOf } from './service'
import { assertSeatFree, planManageUrl, seatLimit, seatsUsed } from '../system/limits'
import { isValidTimeZone } from '../system/time-zone'
import { isHosted } from '../system/deployment'
import { HOSTED_BROKER_ORIGIN } from '../integrations/google-drive/broker'
import { isManaged } from '../app-config'
import { resolveLayout } from '../system/layout'
import { deriveUserId, ensurePersonalFolder, existingGroups, emailTakenByOther, getUser, insertUser, signInUser, usernameFromEmail, usernameTaken, userRef, type NewUser, type UserRow } from './users'
import { notifyResetLink, notifySignInChange, notifyTeamJoined, notifyTemplateOffers } from '../notifications/service'
import { roomsOf } from '../rooms/service'
import { recordJoin } from '../onboarding/member-welcome'
import { startWelcomeAtSetup } from '../onboarding/welcome'
import { afterLeadJoin, handoverText, leadInviteBeforeInsert, leadInviteShape, resetLinkRefused } from '../admin/handover'

export const RESET_TTL_MS = 24 * 3600_000
/** A temporary password (admin "add member" / "new temporary password") stops working this long after it was set. */
export const TEMP_PASSWORD_TTL_MS = TEMP_PASSWORD_TTL_HOURS * 3600_000

/** Until when a temporary password set now works (users.temp_password_expires_at). */
export const tempPasswordExpiry = (now: number): string => new Date(now + TEMP_PASSWORD_TTL_MS).toISOString()

/** The account's password is a temporary one that no longer works (expired, or voided after too many wrong tries). */
const tempExpired = (u: UserRow, now: number) => !!u.must_change_password && !!u.temp_password_expires_at && Date.parse(u.temp_password_expires_at) <= now

/**
 * A wrong try against a temporary password: counted, and after TEMP_PASSWORD_MAX_FAILURES the temporary password is
 * void (expires now) and the admin must give a new one (Admin > Members shows it). With ~23 bits per memorable
 * temporary password this bounds an online guesser to about 50 / 10^7 (shared/src/temp-password.ts), whatever the
 * per-account rate limit allows.
 */
function countTempFailure(ctx: AppContext, u: UserRow, now: number, ip: string | null): void {
  if (!u.must_change_password || !u.temp_password_expires_at || tempExpired(u, now)) return
  const r = ctx.db.query('UPDATE users SET temp_password_failures = temp_password_failures + 1 WHERE id = ? AND must_change_password = 1 RETURNING temp_password_failures').get(u.id) as { temp_password_failures: number } | null
  if (r && r.temp_password_failures >= TEMP_PASSWORD_MAX_FAILURES) {
    ctx.db.query('UPDATE users SET temp_password_expires_at = ? WHERE id = ?').run(new Date(now).toISOString(), u.id)
    audit(ctx.db, { actor: null, action: 'auth.temp_password_voided', target: u.id, detail: { failures: r.temp_password_failures, ip } })
  }
}

type In<T extends z.ZodType> = z.output<T>

/** Base URL for links the admin copies (invite / reset): the caller's own origin when it is one of ours. */
export function linkBase(c: Context<AppEnv>, ctx: AppContext): string {
  const origin = c.req.header('origin')
  // office mode (docs/OFFICE.md): the owner works on the server Mac itself (http://localhost:<port>), but the link is
  // for a desk, which can only use the office address (the first public origin)
  if (ctx.config.office && ctx.config.publicOrigins[0] && origin && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) return ctx.config.publicOrigins[0]
  if (origin && origin !== 'null' && originAllowed(origin, c.req.url, ctx.config.publicOrigins)) return origin
  return ctx.config.publicOrigins[0] ?? new URL(c.req.url).origin
}

export function checkNewPassword(pw: string, username: string | null, locale: Locale, field: string): void {
  const p = passwordProblem(pw, { username })
  if (p) fail('validation', weakPasswordMessage(p, locale), { fields: { [field]: p } })
}

/** how a sign-in reached the server, for the audit log: 'internet' through the office public address (http/tunnel.ts),
 * 'tailnet' on the office Tailscale address, else the transport ('direct' = this Mac or the office LAN, 'relay') */
export const viaOf = (info: { via: string; tunnel?: boolean; tailnet?: boolean }): string => info.tunnel ? 'internet' : info.tailnet ? 'tailnet' : info.via

/** Count an unknown/invalid token against the caller's IP and refuse while over the limit. */
export function tokenGuard(ctx: AppContext, ip: string | null): { fail(): void } {
  const a = authOf(ctx)
  const keys = tokenIpKeys(ip)
  const wait = a.limiter.retryAfter(keys)
  if (wait > 0) fail('rate_limited', undefined, { retryAfter: wait })
  return { fail: () => a.limiter.fail(keys) }
}

// ---------------- first-run setup ----------------
export const userCount = (db: Database) => (db.query('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n

/** GET /api/setup, public. teamName is always null: no client reads it, and it told anonymous visitors (also through
 * the office internet address) the team's name and so that it is set up (security review round 4). The default
 * language stays: it is what the sign-in page shows. */
export function setupStatus(ctx: AppContext): { needed: boolean; teamName: null; defaultLocale: Locale; ownerRecoveryUrl: string | null } {
  const needed = userCount(ctx.db) === 0
  return { needed, teamName: null, defaultLocale: getTeamSettings(ctx.db).defaultLocale, ownerRecoveryUrl: ownerRecoveryUrl(ctx.config) }
}

/** Where the owner of a hosted team resets a forgotten password: the edition's console (HOSTED_BROKER_ORIGIN, from
 * SERVICE_HOSTS.accountHost; never MYCEL_GOOGLE_DRIVE_BROKER_URL, so turning Drive off keeps the link) + `/recover`.
 * The same address for every hosted team: no host, slug or install id, so a signed-out visitor learns only that the
 * team is hosted (its *.<team domain> address says so already). The sign-in page adds `?team=<its own host>` itself,
 * and the console matches it only against the signed-in account's own teams. null: not hosted, or no hosted service. */
export function ownerRecoveryUrl(cfg: AppContext['config'], origin: string | null = HOSTED_BROKER_ORIGIN): string | null {
  return isHosted(cfg) && origin ? `${origin}/recover` : null
}

/**
 * GET /api/setup as the caller may see it. From the internet, signed out, the answer does not tell whether the team is
 * set up yet: the office internet address always says `needed: false` (setup is refused there anyway, setup below);
 * through the relay (<team>.<team domain>) it says `needed: true` only to a visitor who sends the setup token
 * (SETUP_TOKEN_HEADER, from the setup link), so the owner's link still opens the setup page. A wrong token counts
 * against the caller's IP like a wrong token on POST /api/setup (tokenGuard), so GET is no faster way to guess it.
 * This server itself and the office network see the real answer, as before (installers, demo scripts, the CLI).
 * Known and accepted ("보안 4차"): defaultLocale still changes when the owner picked another language at setup.
 */
export function setupStatusFor(c: Context<AppEnv>, ctx: AppContext): ReturnType<typeof setupStatus> {
  const s = setupStatus(ctx)
  const info = c.get('info')
  if (fromOutside(info)) return { ...s, needed: false }
  return info.via === 'relay' ? withToken(c, ctx, s) : s
}

function withToken(c: Context<AppEnv>, ctx: AppContext, s: ReturnType<typeof setupStatus>): ReturnType<typeof setupStatus> {
  const sent = c.req.header(SETUP_TOKEN_HEADER)?.trim()
  if (!sent) return { ...s, needed: false }
  const guard = tokenGuard(ctx, c.get('info').ip)
  refreshSetupToken(ctx)
  const expected = ctx.config.setupToken
  if (s.needed && expected && safeEqual(sent, expected)) return s
  guard.fail()
  return { ...s, needed: false }
}

export type OwnerInput = {
  name: string; teamName: string; locale: Locale
  /** how the owner signs in: a password (POST /api/setup, the server CLI) or the Google account Google (or the hosting
   * console, auth/setup-console.ts) just proved (auth/google-signup.ts: no password) */
  credential: { password: string } | { google: GoogleIdentity }
  /** IANA zone (the setup page sends the browser's); unknown or absent = the server's default (system/time-zone.ts) */
  timeZone?: string | null
  /** how the setup came: the audit's `method` (with Google it is 'google' unless said here) */
  method?: 'console'
} & (
  | { username: string; email?: string | null }
  /** no username: one is made from the e-mail address (users.ts usernameFromEmail), so the e-mail is required */
  | { username?: undefined; email: string }
)

/** The team name as it will be kept, or a 400 (a hosted team's name must be one the hosting service takes,
 * system/cloud-team-name.ts). The Google start checks it too, so a setup never fails over it only after Google. */
export function ownerTeamName(ctx: AppContext, teamName: string, locale: Locale): string {
  const named = hostedTeamName(ctx, teamName)
  return 'name' in named ? named.name : fail('validation', msg('teamNameInvalid', locale), { fields: { 'body.teamName': named.problem } })
}

/**
 * Create the team and its owner. Only while no user exists (checked inside an immediate transaction, so two
 * concurrent setups cannot both win). Used by POST /api/setup, the server CLI and Google's return of a setup started
 * with Google (auth/google-signup.ts).
 */
export async function bootstrapOwner(ctx: AppContext, o: OwnerInput): Promise<string> {
  o = { ...o, teamName: ownerTeamName(ctx, o.teamName, o.locale) }
  const cred: NewCredential = 'password' in o.credential ? { passwordHash: await hashPassword(o.credential.password) } : { google: o.credential.google }
  // no username given (a team made from the desktop app, auth/setup-console.ts): from the e-mail. No user exists yet, so
  // the name is free; checked again inside the write with the rest
  const username = o.username ?? usernameFromEmail(ctx.db, o.email)
  const id = deriveUserId(ctx.db, username, ctx.files.fx.root)
  const created = ctx.db.transaction(() => {
    if (userCount(ctx.db) > 0) return false
    // the owner follows the team language they just picked (null), like everyone who has not chosen their own.
    // The zone: the browser's, except on the hosted service when the control plane set one (MYCEL_TEAM_TZ, chosen at
    // sign-up; the host's backup window is in that zone) — the owner can still change it in Admin > Settings.
    const keepCpZone = isHosted(ctx.config) && isValidTimeZone(process.env.MYCEL_TEAM_TZ)
    updateTeamSettings(ctx.db, { teamName: o.teamName, defaultLocale: o.locale, ...(isValidTimeZone(o.timeZone) && !keepCpZone ? { timeZone: o.timeZone } : {}) }, id)
    insertAccount(ctx.db, { id, username, name: o.name, email: o.email ?? null, role: 'owner', locale: null, mustChangePassword: false }, cred, new Date(authOf(ctx).now()).toISOString())
    createDefaultFolders(ctx)
    // a new team lets everyone pick the AI model and depth (docs/decisions/20261126-model-effort-choice.md); a team
    // from before keeps its setting (no key = off)
    settleNewTeamMemberChoice(ctx)
    // with Google: that it was Google, never the address; from the hosting console (desktop app): 'console'
    audit(ctx.db, { actor: id, action: 'setup', target: id, detail: { teamName: o.teamName, ...(o.method ? { method: o.method } : 'google' in cred ? { method: 'google' } : {}) } })
    return true
  }).immediate()
  if (!created) fail('conflict', msg('setupDone', o.locale))
  // a hosted team: the name the owner just gave goes to the hosting service too (system/cloud-team-name.ts)
  void reportTeamName(ctx, o.teamName)
  ensurePersonalFolder(ctx.files.fx.root, id)
  // the one-time token is spent: the server's copy and the installer's copy for the administrator (<base>/setup/code,
  // `sudo cat` on Linux and the Mac; QA TC-211: it stayed on disk after setup)
  ctx.config.setupToken = null
  fs.rmSync(path.join(ctx.config.dataDir, 'setup-token'), { force: true })
  try { fs.rmSync(path.join(resolveLayout(ctx.config).setupDir, 'code'), { force: true }) } catch (e) { ctx.log.warn('the setup code file could not be removed', { err: e }) }
  return id
}

/** A first-run setup token is valid this long (CASA 1.1.2): an older one from the setup-token file is replaced. */
export const SETUP_TOKEN_TTL_MS = 48 * 3600_000

/** Configs whose setup token the operator gave in the environment (MYCEL_SETUP_TOKEN, main.ts ensureSetupToken). */
export const envSetupTokens = new WeakSet<object>()

/**
 * The first-run setup token in <data>/setup-token (made by this server at its first start, or written by the hosting
 * service at enrollment and by `mycel-ctl setup-token-rotate`) is valid 48 hours from when it was written, the file's
 * time, whatever happened in between (a hosted server that slept through the service's rotation included):
 *   - the file is the token: one written while the server runs (a rotation) replaces the one it read at start;
 *   - 48 hours after it was written, a new random one replaces it in that file and in the installer's copy for the
 *     administrator (<base>/setup/code, the server account's own file), so the old one no longer matches; the hosting
 *     service gets a valid one only by rotating again.
 * Run at start and before every setup token check. A token the operator gave in MYCEL_SETUP_TOKEN is theirs and left
 * alone. Either way the token is spent at setup.
 */
export function refreshSetupToken(ctx: AppContext, now = Date.now()): void {
  if (envSetupTokens.has(ctx.config)) return
  const file = path.join(ctx.config.dataDir, 'setup-token')
  let st: fs.Stats
  let held = ''
  try { st = fs.statSync(file); held = fs.readFileSync(file, 'utf8').trim() } catch { return }
  if (!held) return
  if (held !== ctx.config.setupToken) ctx.config.setupToken = held
  if (now - st.mtimeMs < SETUP_TOKEN_TTL_MS) return
  const t = crypto.randomBytes(24).toString('base64url')
  fs.writeFileSync(file, t + '\n', { mode: 0o600 })
  try {
    const code = path.join(resolveLayout(ctx.config).setupDir, 'code')
    if (fs.existsSync(code)) fs.writeFileSync(code, t + '\n')
  } catch (e) { ctx.log.warn('the setup code file could not be renewed', { err: e }) }
  ctx.config.setupToken = t
  audit(ctx.db, { actor: null, action: 'setup.token_renewed', target: null })
}

/** The setup token as the first-run setup checks it: POST /api/setup, and the start of a setup with Google
 * (auth/google-signup.ts), which must refuse exactly what the password form refuses. */
export function checkSetupToken(c: Context<AppEnv>, ctx: AppContext, token: string): void {
  const locale = c.get('locale')
  // the office public address (internet): the owner account is made on the Mac itself or from an office desk, never
  // from the internet, whatever token is sent (http/tunnel.ts). Checked first, so the answer (403) is the same before
  // and after setup: a 409 "already set up" told the internet whether the team exists yet.
  const info = c.get('info')
  // The office Tailscale address the same: every device of the tailnet reaches it, from anywhere.
  if (fromOutside(info)) fail('forbidden', msg('setupNotRemote', locale))
  // through the relay the token comes first: without it the answer is the same counted 403 before and after setup
  // (the token is spent at setup), so a POST with a made-up token does not tell the internet whether the team exists.
  // This server and the office network keep the 409 "already set up" first (installers and scripts read it).
  const relay = info.via === 'relay'
  if (!relay && userCount(ctx.db) > 0) fail('conflict', msg('setupDone', locale))
  const guard = tokenGuard(ctx, info.ip)
  // a token older than 48 hours is replaced first, so it no longer matches
  refreshSetupToken(ctx)
  const expected = ctx.config.setupToken
  if (!expected || !safeEqual(token, expected)) { guard.fail(); fail('forbidden', msg('setupTokenWrong', locale)) }
  if (relay && userCount(ctx.db) > 0) fail('conflict', msg('setupDone', locale))
}

export async function setup(c: Context<AppEnv>, ctx: AppContext, b: In<typeof SetupBody>): Promise<LoginResponse> {
  const locale = c.get('locale')
  checkSetupToken(c, ctx, b.setupToken)
  checkNewPassword(b.owner.password, b.owner.username, locale, 'body.owner.password')
  const id = await bootstrapOwner(ctx, { username: b.owner.username, name: b.owner.name, credential: { password: b.owner.password }, email: b.owner.email ?? null, teamName: b.teamName, locale: b.locale, timeZone: b.timeZone ?? null })
  // the owner's welcome steps start now, with the link's website: the desktop app resumes them too (/open-app)
  startWelcomeAtSetup(ctx, b.site)
  return authOf(ctx).signIn(c, id, b.client, 'cookie')
}

// ---------------- sign-in ----------------
export async function login(c: Context<AppEnv>, ctx: AppContext, b: In<typeof LoginBody>): Promise<LoginResponse> {
  const a = authOf(ctx)
  const locale = c.get('locale')
  const info = c.get('info')
  const ip = info.ip
  // which counter of the account this attempt uses (rate-limit.ts AccountScope): failures from the internet must not
  // lock the person out at the Mac, on the office network, or on a network they signed in from before
  // the username, or the e-mail of exactly one active account (users.ts signInUser): from here on it is that account,
  // with its own counters, exactly as by username; an address no account or several accounts use is an unknown name.
  // The name is trimmed before it keys a counter, so " kim" and "kim" are one counter
  const known = signInUser(ctx.db, b.username)
  const loginName = known?.username ?? b.username.trim()
  const net = ip ? limitIp(ip) : null
  const scope: AccountScope = net && ((!info.tunnel && isLoopback(ip)) || (known && a.limiter.knownNet(known.id, net)))
    ? { kind: 'net', net }
    : fromOutside(info) || info.via === 'relay' ? { kind: 'internet' } : { kind: 'office' }
  // A sign-in from the person's own network (`net` scope: the server Mac itself, or a network they signed in from
  // before) uses a higher per-IP limit (perNetIp) instead of perIp. Many people share one such address (everyone at
  // the Mac or on an SSH tunnel is 127.0.0.1, an office's desks share its public IP), so before, about 30 failed
  // sign-ins with any usernames locked the whole team out there for 15 minutes. Its attempts still count toward the
  // normal IP counter, and the per-account counter (10 per 15 minutes) still applies.
  // A loopback address reported by the relay is a client on the relay host, not this Mac: it keeps the normal limit.
  const accountK = accountKey(loginName, scope)
  const shared = scope.kind === 'net' && !(info.via === 'relay' && isLoopback(ip))
  const keys = shared ? [accountK, ...netIpKeys(ip)] : [accountK, ...ipKeys(ip)]
  // counted before the (slow) password check, so parallel guesses cannot slip past the limit
  const hold = a.limiter.hold(keys, shared ? ipKeys(ip) : [])
  if (hold.wait > 0) {
    // one audit row per client IP (or account, when the IP is unknown) and minute: a flood of refused attempts,
    // even with made-up usernames, cannot fill the disk
    if (a.firstInMinute(ip ? `rl-ip:${ip}` : `rl-user:${loginName.toLowerCase()}`)) {
      audit(ctx.db, { actor: null, action: 'auth.rate_limited', target: known?.id ?? null, detail: { ip, via: viaOf(c.get('info')) } })
    }
    fail('rate_limited', msg('tooManyAttempts', locale), { retryAfter: hold.wait })
  }
  const u = signInUser(ctx.db, b.username)
  let ok = false
  try { ok = await verifyPassword(b.password, u?.password_hash) } catch (e) { hold.release(); throw e }
  // a wrong password, or no such account: the same 401 and words (nothing says which usernames exist), counted
  if (!u || !ok || u.status !== 'active') {
    if (u && !ok && u.status === 'active') countTempFailure(ctx, u, a.now(), ip)
    audit(ctx.db, { actor: null, action: 'auth.login_failed', target: u?.id ?? null, detail: { ip, via: viaOf(c.get('info')), ...(u && ok ? { disabled: true } : {}) } })
    // a switched-off account with its RIGHT password (a removed guest, a turned-off member): the truth, or they keep
    // retrying a password that is right (QA TC-2582). Only someone who already knows the password learns the account
    // is off; it still opens nothing and the try still counts toward the limit (the hold is not released)
    if (u && ok) fail('unauthorized', msg(u.role === 'guest' ? 'accountOffGuest' : 'accountOffMember', locale), { params: { reason: 'account_off' } })
    fail('unauthorized', msg('badLogin', locale))
  }
  // the right temporary password, but too late: saying so tells nothing useful to anyone else (it no longer opens the
  // account), and the person knows to ask for a new one. Still counted as a failure. A temporary password voided after
  // TEMP_PASSWORD_MAX_FAILURES wrong tries answers like any wrong password: otherwise a guesser who caused the void
  // could keep guessing (no longer counted) and be told when the guess is right.
  if (tempExpired(u!, a.now())) {
    const voided = u!.temp_password_failures >= TEMP_PASSWORD_MAX_FAILURES
    audit(ctx.db, { actor: null, action: 'auth.login_failed', target: u!.id, detail: { ip, via: viaOf(c.get('info')), ...(voided ? { tempPasswordVoided: true } : { tempPasswordExpired: true }) } })
    fail('unauthorized', msg(voided ? 'badLogin' : 'tempPasswordExpired', locale))
  }
  hold.release()
  // only this scope's failures: a correct password at the office must not hand an internet guesser ten more tries
  a.limiter.clear(accountKey(loginName, scope))
  const temp = !!u!.must_change_password
  audit(ctx.db, { actor: u!.id, action: 'auth.login', target: u!.id, detail: { ip, via: viaOf(c.get('info')), client: b.client, ...(temp ? { temporaryPassword: true } : {}) } })
  return a.signIn(c, u!.id, b.client, b.tokenMode, { tempLogin: temp })
}

export async function changePassword(c: Context<AppEnv>, ctx: AppContext, b: In<typeof ChangePasswordBody>): Promise<void> {
  const a = authOf(ctx)
  const auth = c.get('auth')!
  const locale = c.get('locale')
  // Without the current password only right after signing in with a temporary one: a session made by that sign-in
  // (sessions.temp_login, at most an hour old) while the account must still change it (resolve() reports tempLogin
  // only then). Any other session, settings included, must type the current password. Cookie requests also pass the
  // CSRF check (custom header, same-site Origin) like every other change.
  const forced = b.currentPassword === undefined
  if (forced) {
    if (!auth.session.tempLogin || !auth.user.mustChangePassword) fail('validation', msg('currentPasswordRequired', locale), { fields: { 'body.currentPassword': 'required' } })
    const u = getUser(ctx.db, auth.user.id)
    // the temporary password ran out (48 hours) or was voided after this session was made: the session no longer
    // stands for it, so it may not set a new password without it (sign in again with a new one from the admin)
    if (!u || tempExpired(u, a.now())) fail('validation', msg('currentPasswordRequired', locale), { fields: { 'body.currentPassword': 'required' } })
    if (await verifyPassword(b.newPassword, u!.password_hash)) fail('validation', msg('samePassword', locale), { fields: { 'body.newPassword': 'same as current' } })
  } else {
    if (!(await a.verifyPassword(auth.user.id, b.currentPassword!, c.get('info')))) fail('forbidden', msg('wrongCurrentPassword', locale), { fields: { 'body.currentPassword': 'wrong password' } })
    if (b.newPassword === b.currentPassword) fail('validation', msg('samePassword', locale), { fields: { 'body.newPassword': 'same as current' } })
  }
  checkNewPassword(b.newPassword, auth.user.username, locale, 'body.newPassword')
  const hash = await hashPassword(b.newPassword)
  // the forced path writes only while the account still has its temporary password (a second, parallel change in the
  // same session finds must_change_password = 0 and is refused)
  // open reset links for this account stop working with the old password (a link pasted in the wrong chat must not
  // outlive a password the person chose themselves)
  const changed = ctx.db.transaction(() => {
    const n = ctx.db.query(`UPDATE users SET password_hash = ?, must_change_password = 0, temp_password_expires_at = NULL, temp_password_failures = 0 WHERE id = ?${forced ? ' AND must_change_password = 1' : ''}`).run(hash, auth.user.id).changes
    if (n) revokeResetLinksFor(ctx.db, auth.user.id, a.now())
    return n
  })()
  if (!changed) fail('validation', msg('currentPasswordRequired', locale), { fields: { 'body.currentPassword': 'required' } })
  if (auth.session.tempLogin) a.finishTempLogin(auth.session.id)
  const ended = a.endUserSessions(auth.user.id, 'password_changed', auth.session.id)
  audit(ctx.db, { actor: auth.user.id, action: 'auth.password_changed', target: auth.user.id, detail: { otherSessionsEnded: ended, ip: c.get('info').ip, ...(forced ? { fromTemporary: true } : {}) } })
}

/**
 * POST /api/me/password: a first password for an account made with Google (docs/decisions/20261122-google-reauth.md),
 * after a Google check this session finished (auth/reauth.ts). Its own endpoint, not changePassword, where a missing
 * current password means the forced temporary-password path. Refused (409) once the account has a password. The rule
 * is checked before the Google check is spent; open reset links stop; the other sessions stay (nothing that worked
 * stopped working); audited without the password; the person, the owners and the admins are told (Activity).
 */
export async function setPassword(c: Context<AppEnv>, ctx: AppContext, b: In<typeof SetPasswordBody>): Promise<void> {
  const auth = c.get('auth')!
  const locale = c.get('locale')
  const a = authOf(ctx)
  const has = () => fail('conflict', msg('passwordExists', locale), { params: { reason: 'has_password' } })
  if (!hasNoPassword(ctx.db, auth.user.id)) has()
  checkNewPassword(b.newPassword, auth.user.username, locale, 'body.newPassword')
  await requireReauth(c, ctx, { reauthFlow: b.reauthFlow })
  const hash = await hashPassword(b.newPassword)
  // read inside the write: two tabs setting one at once leave the first one's (`changes` of a users UPDATE counts the
  // safe-ops trigger's write on some Bun versions, so it is read first)
  const set = ctx.db.transaction(() => {
    if (!hasNoPassword(ctx.db, auth.user.id)) return false
    ctx.db.query('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, auth.user.id)
    revokeResetLinksFor(ctx.db, auth.user.id, a.now())
    audit(ctx.db, { actor: auth.user.id, action: 'auth.password_set', target: auth.user.id, detail: { ip: c.get('info').ip } })
    return true
  }).immediate()
  if (!set) has()
  // a new way in that outlives the Google account: the person and every owner and admin learn of it, so one set by
  // someone at the person's unlocked browser does not go unseen
  notifySignInChange(ctx, auth.user.id, auth.user.id, 'signin_password_set', { alsoTarget: true })
}

// ---------------- invites ----------------
/** lead_hint / lead_for / lead_hint_by: "이 사람이 팀장이에요" (admin/handover.ts, migration 270) */
interface InviteRow extends GuestInviteFields { id: string; role: Exclude<Role, 'owner'>; group_ids: string; created_by: string | null; created_at: string | null; expires_at: string; used_at: string | null; used_by: string | null; revoked_at: string | null; lead_hint: number; lead_for: string | null; lead_hint_by: string | null; guest_name: string | null }
const INVITE_COLS = 'id, role, group_ids, created_by, created_at, expires_at, used_at, used_by, revoked_at, lead_hint, lead_for, lead_hint_by, guest_place_kind, guest_place_id, guest_ai, guest_name'

function parseIds(s: string): string[] { try { const v = JSON.parse(s); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [] } catch { return [] } }

export function toInvite(db: Database, r: InviteRow): Invite {
  return {
    id: r.id, role: r.role, groupIds: parseIds(r.group_ids), createdBy: userRef(db, r.created_by), createdAt: r.created_at ?? r.expires_at,
    expiresAt: r.expires_at, usedAt: r.used_at, usedBy: userRef(db, r.used_by),
    leadFor: r.lead_hint ? r.lead_for : null,
    // the place's name too: Admin's list says where the link leads (guest walkthrough S8), as Admin's guest rows name a
    // guest's room (auth/guests.ts guestDetail); the list is the owner's and admins', the create answer its maker's
    ...(r.role === 'guest' && guestPlaceOf(r) ? { guestPlace: ((pl) => ({ ...pl, name: placeName(db, pl) }))(guestPlaceOf(r)!) } : {}),
    ...(r.role === 'guest' && r.guest_name ? { guestName: r.guest_name } : {}),
    // an open link whose maker or place is gone (a member who left the room: nothing revokes the link then, accept refuses it)
    ...((s) => (s ? { stopped: s } : {}))(!r.used_at && !r.revoked_at && Date.parse(r.expires_at) > Date.now() ? ((w) => (w === 'revoked' ? 'ai_gone' : w))(makerReason(db, r)) as Invite['stopped'] | null : null),
  }
}
const inviteById = (db: Database, id: string) => db.query(`SELECT ${INVITE_COLS} FROM invites WHERE id = ?`).get(id) as InviteRow

/** POST /api/guest-invites (a member, the owner or an admin): a guest invite into one place (auth/guest-invites.ts). */
export function createGuestInviteFor(c: Context<AppEnv>, ctx: AppContext, b: In<typeof CreateGuestInviteBody>) {
  return createGuestInvite(c, ctx, b, linkBase(c, ctx), (id) => toInvite(ctx.db, inviteById(ctx.db, id)))
}

/** POST /api/guest-invites/:id/renew (auth/guest-invites.ts renewGuestLink). */
export function renewGuestLinkFor(c: Context<AppEnv>, ctx: AppContext, id: string) {
  return renewGuestLink(c, ctx, id, linkBase(c, ctx), (newId) => toInvite(ctx.db, inviteById(ctx.db, newId)))
}

export function listInvites(ctx: AppContext): Invite[] {
  return (ctx.db.query(`SELECT ${INVITE_COLS} FROM invites WHERE revoked_at IS NULL ORDER BY created_at DESC`).all() as InviteRow[]).map((r) => toInvite(ctx.db, r))
}

export function createInvite(c: Context<AppEnv>, ctx: AppContext, b: In<typeof CreateInviteBody>) {
  const auth = c.get('auth')!
  const locale = c.get('locale')
  // a guest invite: one place and an AI choice, no groups, no lead flag (auth/guest-invites.ts)
  if (b.role === 'guest') {
    if (!b.guestPlace || b.leadFor !== undefined || (b.groupIds?.length ?? 0) > 0) fail('validation', undefined, { fields: { 'body.guestPlace': 'a guest invite has one place and no groups' } })
    return createGuestInviteFor(c, ctx, { place: b.guestPlace!, ai: b.guestAi ?? { mode: 'none' }, expiresInHours: b.expiresInHours })
  }
  if (b.guestPlace || b.guestAi) fail('validation', undefined, { fields: { 'body.guestPlace': 'only for role guest' } })
  if (b.role === 'admin' && auth.user.role !== 'owner') fail('forbidden', msg('ownerOnlyAdmins', locale))
  // a lead invite ("이 사람이 팀장이에요"): the owner only, and what it carries is decided on the server (admin/handover.ts)
  const lead = b.leadFor !== undefined ? leadInviteShape(c, ctx, b) : null
  const asked = lead ? lead.groupIds : b.groupIds
  const groups = existingGroups(ctx.db, asked)
  if (groups.length !== new Set(asked).size) fail('validation', msg('unknownGroups', locale), { fields: { 'body.groupIds': 'unknown group' } })
  // the plan's seats (system/limits.ts): no new link while every seat is taken; accepting checks again
  assertSeatFree(ctx.db, locale)
  const token = newToken()
  const now = authOf(ctx).now()
  const hours = lead ? lead.hours : b.expiresInHours
  const row: InviteRow = { id: newId(), role: lead ? 'member' : b.role, group_ids: JSON.stringify(groups), created_by: auth.user.id, created_at: new Date(now).toISOString(), expires_at: new Date(now + hours * 3600_000).toISOString(), used_at: null, used_by: null, revoked_at: null,
    lead_hint: lead ? 1 : 0, lead_for: lead ? b.leadFor! : null, lead_hint_by: lead ? auth.user.id : null, guest_place_kind: null, guest_place_id: null, guest_ai: null, guest_name: null }
  let replaced = 0
  ctx.db.transaction(() => {
    // one open lead invite: the one before stops in the same write (two creates at once cannot leave two; the partial
    // unique index invites_one_open_lead holds it too), and the caller is read again as the owner
    if (lead) replaced = leadInviteBeforeInsert(c, ctx, row.created_at!)
    ctx.db.query('INSERT INTO invites (id, role, group_ids, token_hash, created_by, created_at, expires_at, lead_hint, lead_for, lead_hint_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(row.id, row.role, row.group_ids, hashToken(token), row.created_by, row.created_at, row.expires_at, row.lead_hint, row.lead_for, row.lead_hint_by)
    audit(ctx.db, { actor: auth.user.id, action: 'invite.create', target: row.id, detail: { role: row.role, groupIds: groups, expiresAt: row.expires_at, ...(lead ? { leadHint: true, ...(replaced ? { replacedLead: replaced } : {}) } : {}) } })
  }).immediate()
  return { invite: toInvite(ctx.db, row), token, url: `${linkBase(c, ctx)}/invite/${token}`, ...(lead ? { replacedLead: replaced > 0 } : {}) }
}

export function revokeInvite(c: Context<AppEnv>, ctx: AppContext, id: string): void {
  const r = ctx.db.query(`SELECT ${INVITE_COLS} FROM invites WHERE id = ? AND revoked_at IS NULL`).get(id) as InviteRow | null
  if (!r) fail('not_found')
  if (r!.used_at) fail('conflict', msg('inviteUsed', c.get('locale')))
  // the owner's lead invite is the owner's to stop (a new lead invite or a transfer stops it too)
  if (r!.lead_hint && c.get('auth')!.user.role !== 'owner') fail('forbidden', handoverText('leadOwnerRevoke', c.get('locale')))
  ctx.db.query('UPDATE invites SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), id)
  audit(ctx.db, { actor: c.get('auth')!.user.id, action: 'invite.revoke', target: id })
}

function inviteByToken(db: Database, token: string): InviteRow | null {
  return db.query(`SELECT ${INVITE_COLS} FROM invites WHERE token_hash = ?`).get(hashToken(token)) as InviteRow | null
}
/**
 * An invite works only while its maker could still make it now: the maker is a
 * live, active owner (any invite) or admin (member invites only; admin invites are owner-only). Without this, an invite kept past its maker's
 * demotion still opened an account with the old authority: an owner who handed ownership away (now a mere admin)
 * still onboarded a new ADMIN through an admin invite made earlier. Revoking on demotion (users.ts) is the first
 * line; this check closes every path, including a missed revocation. An invite with no maker on record is refused:
 * nothing makes one (there is no server-Mac invite), so it can only come from a damaged or edited database.
 */
function inviteValid(db: Database, r: InviteRow, now: number): boolean {
  return inviteDeadReason(db, r, now) === null
}

type DeadReason = NonNullable<InviteInfo['reason']>
/** Whether the maker could still make this invite now: null when yes, else why not (a guest link's place gone first,
 * then the maker: left the room, lost the project, demoted while the AI choice is 'team', switched off or deleted). */
function makerReason(db: Database, r: InviteRow): DeadReason | null {
  if (r.created_by === null) return 'inviter_gone'
  // a guest invite: its maker may still open that place now (a member who left the group chat, a creator who lost the
  // project, an admin demoted while the AI choice is 'team': the link stops)
  if (r.role === 'guest') {
    const place = guestPlaceOf(r)
    if (!place || !placeAlive(db, place)) return 'place_gone'
    // a Team AI link whose team AI account was deleted since: the link is off, not its maker gone (review)
    const ai = parseGuestAi(r.guest_ai)
    if (ai.mode === 'team' && !teamCredentialOk(db, ai.credentialId)) return 'revoked'
    return inviteMakerOk(db, r.created_by, place, parseGuestAi(r.guest_ai)) ? null : 'inviter_gone'
  }
  const by = getUser(db, r.created_by)
  if (!by || by.status !== 'active') return 'inviter_gone'
  if (by.role === 'owner') return null
  if (by.role === 'admin' && r.role === 'member') return null
  return 'inviter_gone'
}
/** Why an invite does not work now, or null while it does (InviteInfo.reason). Used first; a link turned off because
 * its maker can no longer invite (switching an account off or demoting it revokes its links) says that, not "turned
 * off"; the place of a guest link, then its maker, before the date. */
function inviteDeadReason(db: Database, r: InviteRow, now: number): DeadReason | null {
  if (r.used_at) return 'used'
  if (r.revoked_at) return makerReason(db, r) ?? 'revoked'
  if (Date.parse(r.expires_at) <= now) return 'expired'
  return makerReason(db, r)
}
const DEAD_MESSAGE = { expired: 'inviteExpired', used: 'inviteUsedUp', revoked: 'inviteRevoked', inviter_gone: 'inviteInviterGone', place_gone: 'invitePlaceGone' } as const
/** 410 gone with the true reason (InviteInfo.reason in params.reason) */
function failDead(db: Database, r: InviteRow, now: number, locale: Locale): never {
  const fresh = (db.query(`SELECT ${INVITE_COLS} FROM invites WHERE id = ?`).get(r.id) as InviteRow | null) ?? r
  const reason = inviteDeadReason(db, fresh, now)
  if (!reason) fail('gone', msg('linkInvalid', locale))
  return fail('gone', msg(DEAD_MESSAGE[reason!], locale), { params: { reason: reason! } })
}

export function inviteInfo(c: Context<AppEnv>, ctx: AppContext, token: string): InviteInfo {
  const guard = tokenGuard(ctx, c.get('info').ip)
  const r = inviteByToken(ctx.db, token)
  if (!r) { guard.fail(); fail('not_found') }
  const dead = inviteDeadReason(ctx.db, r!, authOf(ctx).now())
  const valid = dead === null
  // who made it, only while it works ("{inviter} invited you to {team}"): not while every seat is taken either, when the
  // accept is refused (the team link's 'full'); `valid` stays as it was, so the page does not say "expired or used"
  const full = valid && (r!.role === 'guest' ? guestsFull(ctx.db) : seatsFull(ctx.db))
  // a full guest link keeps who sent it: the page says "{inviter} invited you to {team}" over "can't take more guests
  // now" (guest walkthrough M3), never a form that is refused after it was filled in
  const inviter = valid && r!.created_by ? getUser(ctx.db, r!.created_by) : null
  const inviterName = valid && (!full || r!.role === 'guest') && inviter ? inviter.name ?? null : null
  // the invite's language (the inviter's own, which mirrors the team's when they picked none): the page starts in it when
  // the visitor's browser reads it (launch walk P8: a Korean teammate of an English-speaking owner read English)
  const inviteLocale = valid ? (inviter?.locale ?? teamDefaultLocale(ctx.db)) : null
  // a guest invite: the kind and name of the one place, only while the link works (no ids, no people, nothing else)
  const gp = valid && r!.role === 'guest' ? guestPlaceOf(r!) : null
  return { teamName: getTeamSettings(ctx.db).teamName, role: r!.role, expiresAt: r!.expires_at, valid, ...(dead ? { reason: dead } : {}), inviterName, full, ...(r!.lead_hint && !dead ? { lead: true } : {}), ...(gp ? { guestPlace: { kind: gp.kind, name: placeName(ctx.db, gp) } } : {}), ...(gp && r!.guest_name ? { guestName: r!.guest_name } : {}), ...(gp ? { guestAi: parseGuestAi(r!.guest_ai).mode } : {}), ...(inviteLocale ? { locale: inviteLocale } : {}) }
}

export async function acceptInvite(c: Context<AppEnv>, ctx: AppContext, token: string, b: In<typeof AcceptInviteBody>): Promise<LoginResponse> {
  const a = authOf(ctx)
  const locale = c.get('locale')
  const guard = tokenGuard(ctx, c.get('info').ip)
  const r = inviteByToken(ctx.db, token)
  if (!r) { guard.fail(); fail('not_found') }
  if (!inviteValid(ctx.db, r!, a.now())) failDead(ctx.db, r!, a.now(), locale)
  if (r!.role === 'guest') return acceptGuestInvite(c, ctx, r!, b)
  if (usernameTaken(ctx.db, b.username)) fail('conflict', msg('usernameTaken', locale), { fields: { 'body.username': 'taken' } })
  checkNewPassword(b.password, b.username, locale, 'body.password')
  const passwordHash = await hashPassword(b.password)
  const done = joinWithInvite(ctx, r!.id, { username: b.username, name: b.name, locale: b.locale ?? null }, { passwordHash })
  if (!done.ok) {
    if (done.why === 'taken') fail('conflict', msg('usernameTaken', locale), { fields: { 'body.username': 'taken' } })
    // the person accepting is not on the team yet: they are told to let whoever invited them know, never the admin's
    // "disable an account or change the plan" with the billing link (QA TC-489)
    if (done.why === 'full') fail('plan_limit', msg('inviteTeamFull', locale), { params: { reason: 'seat_limit', limit: seatLimit() ?? 0 } })
    failDead(ctx.db, r!, a.now(), locale)
  }
  afterInviteJoin(ctx, done.invite, done.id, done.groups)
  return a.signIn(c, done.id, b.client, b.tokenMode)
}

/** How a new account signs in: a password (its argon2id hash), or a Google account Google just proved, with no password
 * (auth/google-signup.ts: a password sign-in then answers like a wrong password, passwords.ts verifyPassword). */
export type NewCredential = { passwordHash: string } | { google: GoogleIdentity }
/** What the person picked on an invite or team link page */
export interface Joiner { username: string; name: string; locale: Locale | null }
/** How the write that makes an account from an invite or the team link ended: made; refused (`taken`: the username,
 * else why the invite or link does not let anyone in now); or `connected`: the Google account already signs someone in
 * here, so nothing was made or used up and that person signs in instead (auth/google-signup.ts). */
export type JoinEnd<Ok, Why extends string> = ({ ok: true; id: string; groups: string[] } & Ok) | { ok: false; why: Why | 'taken' } | { ok: false; why: 'connected'; userId: string }

/** Inside the write that makes an account: its row and, made with Google, its connected Google account (no password). */
export function insertAccount(db: Database, u: Omit<NewUser, 'passwordHash'>, cred: NewCredential, now: string): void {
  // one e-mail signs in one account (users.ts signInUser): an address Google gave that another account here has is not
  // kept (the person adds one in Settings; nothing a person typed is dropped, those paths refuse it)
  const email = u.email && emailTakenByOther(db, u.email, null) ? null : u.email
  insertUser(db, { ...u, email, passwordHash: 'passwordHash' in cred ? cred.passwordHash : null })
  if ('google' in cred) addLoginIdentity(db, u.id, cred.google, now)
}

/** With Google, inside the write: the person this Google account already signs in, or null. They sign in instead, with
 * nothing made, used up or changed (an admin invite opened by a member does not make them an admin); two tabs with one
 * Google account meet here, the second finds the account the first made. */
export function joinedBefore(db: Database, cred: NewCredential): { ok: false; why: 'connected'; userId: string } | null {
  const holder = 'google' in cred ? googleHolder(db, cred.google.sub) : null
  return holder ? { ok: false, why: 'connected', userId: holder } : null
}

/**
 * The one write that makes an account from a member or admin invite: acceptInvite with a password, Google's return of
 * a join started with Google (auth/google-signup.ts). Inside it: an already connected Google account (joinedBefore), a
 * free username, the invite still works and its maker could still make it (they may have been demoted, disabled or
 * deleted during the slow hash or the trip to Google), a free seat (two accepts at once cannot both take the last one;
 * nothing used up), then the invite used once even with concurrent accepts, the account and its groups as the invite
 * has them now. Guest invites never come here (acceptGuestInvite). What follows the join runs after the commit
 * (afterInviteJoin).
 */
export function joinWithInvite(ctx: AppContext, inviteId: string, who: Joiner, cred: NewCredential): JoinEnd<{ invite: InviteRow }, 'gone' | 'full'> {
  const a = authOf(ctx)
  return ctx.db.transaction((): JoinEnd<{ invite: InviteRow }, 'gone' | 'full'> => {
    const before = joinedBefore(ctx.db, cred)
    if (before) return before
    const now = new Date(a.now()).toISOString()
    if (usernameTaken(ctx.db, who.username)) return { ok: false, why: 'taken' }
    // derived inside the transaction so a concurrent sign-up cannot take the same id
    const id = deriveUserId(ctx.db, who.username, ctx.files.fx.root)
    const fresh = ctx.db.query(`SELECT ${INVITE_COLS} FROM invites WHERE id = ?`).get(inviteId) as InviteRow | null
    if (!fresh || fresh.role === 'guest' || !inviteValid(ctx.db, fresh, a.now())) return { ok: false, why: 'gone' }
    if (seatsFull(ctx.db)) return { ok: false, why: 'full' }
    if (ctx.db.query('UPDATE invites SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?').run(now, id, inviteId, now).changes !== 1) return { ok: false, why: 'gone' }
    const groups = existingGroups(ctx.db, parseIds(fresh.group_ids))
    insertAccount(ctx.db, { id, username: who.username, name: who.name, email: 'google' in cred ? cred.google.email : null, role: fresh.role, locale: who.locale, mustChangePassword: false, groupIds: groups }, cred, now)
    // with Google: that it was Google, never the address
    audit(ctx.db, { actor: id, action: 'invite.accept', target: inviteId, detail: { userId: id, role: fresh.role, groupIds: groups, ...(fresh.lead_hint ? { leadHint: true } : {}), ...('google' in cred ? { method: 'google' } : {}) } })
    return { ok: true, id, groups, invite: fresh }
  }).immediate()
}

/** After joinWithInvite's commit: the personal folder, the welcome card, project joins, notices, the everyone room. */
export function afterInviteJoin(ctx: AppContext, invite: Pick<InviteRow, 'id' | 'created_by'>, id: string, groups: string[]): void {
  ensurePersonalFolder(ctx.files.fx.root, id)
  // who invited them, for their welcome card on Home; first, so the template notice below waits for Connected apps
  // (onboarding/member-welcome.ts)
  recordJoin(ctx, { userId: id, via: 'invite', invitedBy: invite.created_by })
  // team projects this new person sees through their groups: audited, their members told (chat/project-joins.ts)
  if (groups.length) projectJoinsOfNewAccount(ctx, id, id, captureState(ctx.db))
  notifyTemplateOffers(ctx, { userId: id })
  // a lead invite: the owner who flagged it gets the card's notice (only a hint: the role stays member)
  afterLeadJoin(ctx, invite.id)
  // told as a join with the team link is: the owners and whoever made the invite (Activity), and one line in the
  // everyone room for the rest of the team (QA 2026-11-11: a member who joined with an invite was told to nobody)
  const owners = (ctx.db.query("SELECT id FROM users WHERE role = 'owner' AND status = 'active' AND deleted_at IS NULL").all() as { id: string }[]).map((u) => u.id)
  notifyTeamJoined(ctx, invite.created_by ? [...owners, invite.created_by] : owners, id)
  roomsOf(ctx).memberJoined(id)
}

/**
 * POST /api/invites/google's checks before Google (auth/google-signup.ts), the accept's own: a known token (unknown
 * ones count per address), an invite that works now (410 with its reason), not a guest invite (guests join with a
 * password), a free username and a free seat. Google's return checks them all again in joinWithInvite. Only the
 * invite's id goes on with the flow, never its token.
 */
export function inviteForGoogle(c: Context<AppEnv>, ctx: AppContext, token: string, username: string | undefined): { id: string } {
  const a = authOf(ctx)
  const locale = c.get('locale')
  const guard = tokenGuard(ctx, c.get('info').ip)
  const r = inviteByToken(ctx.db, token)
  if (!r) { guard.fail(); return fail('not_found') }
  if (!inviteValid(ctx.db, r, a.now())) failDead(ctx.db, r, a.now(), locale)
  if (r.role === 'guest') fail('forbidden', msg('googleGuestJoin', locale), { params: { reason: 'guest_password_only' } })
  if (username !== undefined && usernameTaken(ctx.db, username)) fail('conflict', msg('usernameTaken', locale), { fields: { 'body.username': 'taken' } })
  if (seatsFull(ctx.db)) fail('plan_limit', msg('inviteTeamFull', locale), { params: { reason: 'seat_limit', limit: seatLimit() ?? 0 } })
  return { id: r.id }
}
class UsernameTaken extends Error {}

/** GET /api/guest-invites/limit: the plan's guest cap now, read before the invite dialog shows its form (a guest never
 * gets here: the endpoint is off their list). The owner and admins also learn how many guests are active now (Admin ›
 * Guests: "N of M guests"), whether every seat is taken ("Make team member" needs one), the plan page and the team's
 * tokens per answer (admin/budgets.ts answerTokens). Everyone
 * learns whether a guest can have AI on this server at all (guestAiUnavailable). */
export function guestInviteLimit(c: Context<AppEnv>, ctx: AppContext): GuestInviteLimit {
  const role = c.get('auth')!.user.role
  const url = planManageUrl()
  // a new link needs a free place that no open link holds (guest walkthrough M4: auth/guest-invites.ts
  // assertGuestLinkFree), so the dialog says it is full before its form, as Create link would
  const max = guestLimit()
  const pending = max === null ? 0 : openGuestLinks(ctx.db, authOf(ctx).now())
  const used = guestsUsed(ctx.db)
  const full = max !== null && used + pending >= max
  // how many links wait is the owner's and admins' (they can cancel one), like `used`; only while the links are what
  // fills it (the guests alone below the cap: cancelling one frees a place). Guests alone at the cap: the plain words,
  // as Create link's refusal (QA TC-3223)
  const staff = role === 'owner' || role === 'admin'
  const holding = max !== null && used < max ? pending : 0
  return { full, limit: max, ...(full && holding && staff ? { pending: holding } : {}), ...(staff ? { used: guestsUsed(ctx.db), seatsFull: seatsFull(ctx.db), ...(url ? { manageUrl: url } : {}),
    // answerTokens: the Team AI limit's "about N answers" (only the owner and admins give Team AI)
    answerTokens: answerTokensCached(ctx.db) } : {}),
    // a guest's AI never runs on this server's own sign-in (credentials/guest-ai.ts): a member's invite dialog says so too
    ...(isManaged(ctx.config) ? {} : { guestAiUnavailable: 'host_sign_in' as const }) }
}

/** The plan's guests are all taken (no plan file: never). */
function guestsFull(db: Database): boolean {
  const max = guestLimit()
  return max !== null && guestsUsed(db) >= max
}

/**
 * Accept a guest invite: one write (tx.immediate) re-checks the invite, its maker's right to that place now, that the
 * place is still open, the team connection for AI 'team', and the plan's guest cap (409 plan_limit, reason
 * guest_limit), then makes the account (role 'member' + users.guest = 1, no groups), its guests row, and puts them into
 * the place: a group chat member row (with the "added" line), or a person rule 'write' on the project's folder. With AI
 * 'team' a 'block' budget of their own a month (the limit) and guests.team_credential_id; never an
 * engine_credential_assignments row (one would make a team-wide connection assigned-only for every member). Events,
 * the access change and notices go after the commit. No welcome card, no everyone-room line, no template offers.
 */
async function acceptGuestInvite(c: Context<AppEnv>, ctx: AppContext, r: InviteRow, b: In<typeof AcceptInviteBody>): Promise<LoginResponse> {
  const a = authOf(ctx)
  const locale = c.get('locale')
  const place = guestPlaceOf(r)
  if (!place) fail('gone', msg('linkInvalid', locale))
  if (usernameTaken(ctx.db, b.username)) fail('conflict', msg('usernameTaken', locale), { fields: { 'body.username': 'taken' } })
  checkNewPassword(b.password, b.username, locale, 'body.password')
  const passwordHash = await hashPassword(b.password)
  const ai = parseGuestAi(r.guest_ai)
  const before = place!.kind === 'project' ? captureState(ctx.db) : null
  let id = ''
  let line: string | null = null
  const tx = ctx.db.transaction(() => {
    const now = new Date(a.now()).toISOString()
    if (usernameTaken(ctx.db, b.username)) throw new UsernameTaken()
    id = deriveUserId(ctx.db, b.username, ctx.files.fx.root)
    const fresh = ctx.db.query(`SELECT ${INVITE_COLS} FROM invites WHERE id = ?`).get(r.id) as InviteRow | null
    if (!fresh || !inviteValid(ctx.db, fresh, a.now())) return 'gone'
    assertGuestFree(ctx.db, locale, 1, true)
    const res = ctx.db.query('UPDATE invites SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?').run(now, id, r.id, now)
    if (res.changes !== 1) return 'gone'
    insertUser(ctx.db, { id, username: b.username, name: b.name, passwordHash, role: 'member', locale: b.locale ?? null, mustChangePassword: false, groupIds: [] })
    ctx.db.query('UPDATE users SET guest = 1 WHERE id = ?').run(id)
    // place_kind / place_id: the place this invite opened (kept as it is); room_id / project_id: the guest's group chat
    // and project slots (migration 126), the invite's place taking its own kind's slot
    ctx.db.query('INSERT INTO guests (user_id, place_kind, place_id, room_id, project_id, ai, team_credential_id, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, place!.kind, place!.id, place!.kind === 'room' ? place!.id : null, place!.kind === 'project' ? place!.id : null, ai.mode, ai.mode === 'team' ? ai.credentialId : null, r.created_by, now)
    // Team AI's monthly limit: tokens; a link made before tokens keeps its US dollars (guest-invites.ts parseGuestAi)
    if (ai.mode === 'team') {
      if (ai.limitTokens) insertGuestBudget(ctx.db, id, ai.limitTokens)
      else if (ai.limitUsd && ai.limitUsd > 0) ctx.db.query("INSERT INTO budgets (id, subject_type, subject_id, period, limit_usd, limit_tokens, action) VALUES (?, 'user', ?, 'month', ?, NULL, 'block')").run(newId(), id, ai.limitUsd)
      else throw new Error('a Team AI guest link without a limit')
    }
    if (place!.kind === 'room') {
      // the group chat's size limit holds here too (Rooms.invite checks it for people added in the app)
      const n = (ctx.db.query('SELECT COUNT(*) AS n FROM room_members WHERE room_id = ?').get(place!.id) as { n: number }).n
      if (n + 1 > ROOM_GROUP_MAX) fail('validation', undefined, { fields: { 'body.username': `at most ${ROOM_GROUP_MAX} people in a group chat` }, params: { reason: 'room_full' } })
      line = roomsOf(ctx).addInTx(place!.id, r.created_by ?? id, [id])
    }
    else {
      const folder = ensureFolderRow(ctx.db, projectFolder(ctx.db, place!.id)!)
      writeFolderAccess(ctx.db, folder.id, { rules: [...rulesOf(ctx.db, folder.id).filter((x) => !(x.subjectType === 'user' && x.subjectId === id)), { subjectType: 'user', subjectId: id, access: 'write' }] }, r.created_by, getUser(ctx.db, id)?.locale)
    }
    audit(ctx.db, { actor: id, action: 'invite.accept', target: r.id, detail: { userId: id, role: 'guest', place, ai: ai.mode } })
    return 'ok'
  })
  let ok: string
  try { ok = tx.immediate() } catch (e) {
    if (e instanceof UsernameTaken) fail('conflict', msg('usernameTaken', locale), { fields: { 'body.username': 'taken' } })
    throw e
  }
  if (ok! === 'gone') failDead(ctx.db, r, a.now(), locale)
  ensurePersonalFolder(ctx.files.fx.root, id)
  if (line) roomsOf(ctx).announceAdded(place!.id, [id], line)
  if (before) afterAccessChange(ctx, before, { actor: r.created_by, target: projectFolder(ctx.db, place!.id), via: 'guest' })
  // the owners and whoever invited them are told (Activity); nobody else: the rest of the team is not their audience
  const owners = (ctx.db.query("SELECT id FROM users WHERE role = 'owner' AND status = 'active' AND deleted_at IS NULL").all() as { id: string }[]).map((u) => u.id)
  notifyTeamJoined(ctx, r.created_by ? [...owners, r.created_by] : owners, id)
  return a.signIn(c, id, b.client, b.tokenMode)
}
/** every seat of the plan is taken (no plan file: never) */
function seatsFull(db: Database): boolean {
  const max = seatLimit()
  return max !== null && seatsUsed(db) >= max
}

// ---------------- password reset links ----------------
/**
 * Every open reset link for this account stops working. Called wherever the password changes (own change, an admin's
 * temporary password, a used reset link) and when the account is disabled, in the same transaction as that write:
 * a link lasts a day and signs its holder in as the person, so one pasted in the wrong place must not outlive the
 * password it was meant to replace. Marked used rather than deleted, so re-enabling the account does not bring it back.
 */
export function revokeResetLinksFor(db: Database, userId: string, now: number): number {
  return db.query('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(new Date(now).toISOString(), userId).changes
}

export function createResetLink(ctx: AppContext, userId: string, createdBy: string | null, base: string): { token: string; url: string; expiresAt: string } {
  const token = newToken()
  const now = authOf(ctx).now()
  const expiresAt = new Date(now + RESET_TTL_MS).toISOString()
  const id = newId()
  ctx.db.transaction(() => {
    // only the newest link works
    revokeResetLinksFor(ctx.db, userId, now)
    ctx.db.query('INSERT INTO password_resets (id, user_id, token_hash, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, userId, hashToken(token), createdBy, new Date(now).toISOString(), expiresAt)
    audit(ctx.db, { actor: createdBy, action: 'user.reset_link', target: userId, detail: { expiresAt, recovery: createdBy === null } })
  })()
  // the person the link is for is told (Activity), whoever made it: the server's CLIs (mycel-account / mycel-ctl
  // reset-link) or an owner or admin. Before, only the audit log knew (QA TC-202)
  notifyResetLink(ctx, userId, id)
  return { token, url: `${base}/reset-password/${token}`, expiresAt }
}

interface ResetRow { id: string; user_id: string; created_by: string | null; expires_at: string; used_at: string | null }
function resetByToken(db: Database, token: string): ResetRow | null {
  return db.query('SELECT id, user_id, created_by, expires_at, used_at FROM password_resets WHERE token_hash = ?').get(hashToken(token)) as ResetRow | null
}

/**
 * A reset link works only while its maker could still make it now: the maker is a live, active owner or admin,
 * and the person it is for is still within their reach (an admin acts on members only; nobody acts on the owner
 * through these links, tab 5). A link made by nobody (server-Mac recovery CLI) only needs a live, active target.
 * Without this, a link kept by an admin who was later disabled, demoted or deleted, or minted for a member who
 * was later made admin or owner, still signed its holder in as that person.
 */
function resetUsable(db: Database, r: ResetRow, u: UserRow | null, now: number): u is UserRow {
  if (!u || u.status !== 'active' || r.used_at || Date.parse(r.expires_at) <= now) return false
  // a link made by nobody (the server's own CLI, the hosted control plane's reset-link): not for an owner or an admin
  // while a hosted handover's recovery lock holds (admin/handover.ts), whenever it was made (a link minted for the lead
  // while still a member, redeemed after they became the owner, is refused too)
  if (r.created_by === null) return !resetLinkRefused(db, u)
  const by = getUser(db, r.created_by)
  if (!by || by.status !== 'active' || by.id === u.id) return false
  if (by.role === 'owner') return u.role !== 'owner'
  if (by.role === 'admin') return u.role === 'member' || u.role === 'guest'
  return false
}

export function resetInfo(c: Context<AppEnv>, ctx: AppContext, token: string): PasswordResetInfo {
  const guard = tokenGuard(ctx, c.get('info').ip)
  const r = resetByToken(ctx.db, token)
  if (!r) { guard.fail(); fail('not_found') }
  const u = getUser(ctx.db, r!.user_id)
  const valid = resetUsable(ctx.db, r!, u, authOf(ctx).now())
  return valid ? { valid, username: u!.username, name: u!.name, expiresAt: r!.expires_at } : { valid: false, username: null, name: null, expiresAt: null }
}

export async function completeReset(c: Context<AppEnv>, ctx: AppContext, token: string, b: In<typeof CompletePasswordResetBody>): Promise<LoginResponse> {
  const a = authOf(ctx)
  const locale = c.get('locale')
  const guard = tokenGuard(ctx, c.get('info').ip)
  const r = resetByToken(ctx.db, token)
  if (!r) { guard.fail(); fail('not_found') }
  const u = getUser(ctx.db, r!.user_id)
  if (!resetUsable(ctx.db, r!, u, a.now())) fail('gone', msg('linkInvalid', locale))
  checkNewPassword(b.newPassword, u!.username, locale, 'body.newPassword')
  const hash = await hashPassword(b.newPassword)
  let revokeGoogle = () => {}
  const used = ctx.db.transaction(() => {
    const now = new Date(a.now()).toISOString()
    // checked again inside the write: the maker or the person may have changed during the (slow) password hash
    const fresh = ctx.db.query('SELECT id, user_id, created_by, expires_at, used_at FROM password_resets WHERE id = ?').get(r!.id) as ResetRow | null
    if (!fresh || !resetUsable(ctx.db, fresh, getUser(ctx.db, u!.id), a.now())) return false
    if (ctx.db.query('UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now, r!.id).changes !== 1) return false
    // a link an owner or admin made: the person's own Google data connections go again, in this write (they may have
    // connected one after the link was made; docs/decisions/20261204-admin-mfa-team-google-only.md). A link made by the
    // server's CLI (created_by NULL) does not
    if (fresh.created_by) revokeGoogle = takePersonalGoogle(ctx, u!.id, fresh.created_by, 'reset_link_used')
    ctx.db.query('UPDATE users SET password_hash = ?, must_change_password = 0, temp_password_expires_at = NULL, temp_password_failures = 0, password_reset_by = ?, password_reset_at = ? WHERE id = ?').run(hash, r!.created_by, now, u!.id)
    // any other open link for the account goes with the old password too, and a connected Google account: a reset is
    // how a break-in is locked out (docs/decisions/20261122-google-login-identity.md)
    revokeResetLinksFor(ctx.db, u!.id, a.now())
    const google = forgetLoginIdentities(ctx.db, u!.id) > 0
    audit(ctx.db, { actor: u!.id, action: 'auth.password_reset', target: u!.id, detail: { by: r!.created_by, ip: c.get('info').ip, ...(google ? { googleDisconnected: true } : {}) } })
    return true
  })()
  if (!used) fail('gone', msg('linkInvalid', locale))
  revokeGoogle()
  a.endUserSessions(u!.id, 'password_changed')
  a.limiter.clearAccount(u!.username)
  return a.signIn(c, u!.id, b.client, b.tokenMode)
}
