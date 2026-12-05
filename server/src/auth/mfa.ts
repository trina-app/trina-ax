// A second factor (TOTP) at sign-in (CASA 3.3.1, docs/decisions/20261202-casa-admin-mfa-uploads.md, made opt-in by
// docs/decisions/20261202-admin-mfa-opt-in.md, required with Google data by docs/decisions/20261203-admin-mfa-google.md,
// narrowed to Google connected for the whole team by docs/decisions/20261204-admin-mfa-team-google-only.md and to a team
// connection made with a Google Workspace account by docs/decisions/20261205-admin-mfa-team-workspace-only.md).
// Who must enter a code is one policy (mfaPolicy, mfaRequired), read by every place that decides "pending"
// (auth/service.ts session.mfaPending and Me.session.mfa, which http/route.ts enforceAuth, realtime/hub.ts,
// routes/downloads.ts, connectors/remote-mcp/oauth.ts and the Chrome side panel follow). Levels, weakest first:
// - 'off': nobody (a demo server, a developer's own, unit-test harnesses);
// - 'personal', the default: nobody is asked, except a person who set up an authenticator (their own choice);
// - 'team': the owner turned on "Require two-step sign-in for owners and admins" (Admin › Sign-in methods, setting
//   auth.adminMfa, the owner re-enters the password): every owner and admin is asked, and enrols at the next sign-in;
// - 'google': the team connected a Google Workspace account for the whole team (teamWorkspaceGoogleConnected: a Drive
//   shared with the team, or a Gmail, Calendar, Docs or Sheets connection at team scope, with stored tokens whether it
//   works now or not, signed in with a Workspace account, not a consumer @gmail.com or @googlemail.com one; a person's
//   own Drive or Google app, "Sign in with Google" and generic team MCP connections do not count): every owner
//   and admin is asked, whatever the setting, in every sign-in that has not entered a code, also one made before it
//   was connected (it is held at its code step on its next request; no grace period, so no admin function of a server
//   whose team uses Google Workspace answers without the factor). One that entered a code stays verified. When the last
//   such team connection goes, the team setting decides again. A person's own Google tokens are dropped when an owner or
//   admin resets their password, makes them a reset link or that link is used (integrations/account-cleanup.ts
//   takePersonalGoogle), so an admin cannot reach them by signing in as the person;
// - 'server': MYCEL_ADMIN_MFA=required in the server's environment forces it on (an operator may set it),
//   whatever the setting says.
// A person who set up an authenticator is always asked for it (except where the policy is 'off'). There is no way to
// remove one's own authenticator (an owner's reset or the server CLI only), so 'google' needs no refusal of its own.
// A session of a person the policy asks is "pending" until a code is entered in it (sessions.mfa_at, migration 136_a)
// or it was made on a trusted device (below). Pending is worked out on every request, so a sign-in that was pending
// under a stricter rule is usable at once when the rule is relaxed.
//
// - Trusted device (migration 138_a, plan/admin-mfa-lighter part A 2): "Trust this device for 30 days" at the code
//   step, only with an authenticator code (never a recovery code), makes 32 random bytes kept in the device's
//   __Host-mfa_device cookie (HttpOnly, Secure, SameSite=Lax, Path=/, Max-Age 30 days; mycel-dev-mfa_device on a
//   plain-http dev server); only its SHA-256 is stored, with the person and an absolute expiry 30 days after the code,
//   never extended by use. A new sign-in of the same person (AuthService.signIn: every way in) that carries a live
//   token is verified at once, audited auth.mfa_trusted_device_used. The row is bound to the person's password hash and
//   authenticator (migration 139_a, deviceBound): a change of either by any build ends it. A token of someone else is ignored. All of a
//   person's devices end with their sessions (AuthService.endUserSessions: password changed or reset, authenticator
//   reset, disabled, deleted), when they become a member, and in Settings › Security ("Forget trusted devices").
//
// - TOTP: HMAC-SHA1, 30-second steps, 6 digits, the step before and after accepted for clock drift, and a step once
//   accepted never again for that person (user_mfa.last_step, an atomic UPDATE), so a code seen over a shoulder or in
//   a log cannot be replayed.
// - The secret: 20 random bytes (crypto.randomBytes), shown once as base32 and an otpauth:// QR code at enrolment,
//   stored only AES-256-GCM sealed with the server's credentials key (<secrets>/credentials.key, credentials/vault.ts:
//   0600, never in the database or a backup of it; escrowed and restored with the hosted server's credentials, and
//   encrypted again by credentials-rekey), bound to the person's id and the kind "totp" (AAD) so a row copied onto
//   another does not open. A secret the key no longer opens (a restore without the key) is "broken": the person is told
//   the authenticator must be reset (an owner, or `mfa-reset` on the server), never "wrong code".
// - Recovery codes: ten, 10 characters of an unambiguous alphabet each (~50 bits), stored only as salted scrypt of
//   their SHA-256 (auth/recovery-hash.ts), each spent once. Shown once, when the authenticator is confirmed, or when the person makes new ones in Settings ›
//   Security (renewRecoveryCodes: a verified sign-in and the password again; the old ones stop working).
// - Wrong codes: per sign-in 5 in 15 minutes and 10 in all (then it ends); a held sign-in ends after 30 minutes and a
//   person has at most 5; authenticator codes also count per network and address, with day ceilings (known networks,
//   mfa_code_nets: 200 a network; others 10 a network and 100 in all; 50 an address), recovery codes 20 a day per
//   unknown network. A per-person count only tells the owners, so someone else's failures never take the real person's
//   recovery codes, known networks or trusted devices (routes/auth.ts withCodeLimit,
//   docs/decisions/20261203-mfa-code-limits-per-network.md). Audit rows auth.mfa_* carry who and which way, never the
//   code.
// - Adding an authenticator needs the password again or a Google check, except in a sign-in at its code step whose
//   secret was proved in the last 10 minutes (sessions.proved_at; routes/auth.ts startMfaEnrolment).
// - A person who lost the authenticator and the recovery codes: the server CLI `mfa-reset --username U` (auth/cli.ts),
//   run by whoever runs the server, removes it; the next sign-in enrols again. Ends the person's sessions.
// - A demo server (MYCEL_DEMO: fictional people with a public password, no real data) asks for none.
import crypto from 'node:crypto'
import type { Database } from 'bun:sqlite'
import { DEV_MFA_DEVICE_COOKIE, MFA_DEVICE_COOKIE, type Role } from '@mycel/shared/api'
import { PRODUCT } from '@mycel/shared'
import type { AppContext } from '../context'
import { Vault } from '../credentials/vault'
import { getSetting } from '../admin/settings'
import { resolveLayout } from '../system/layout'
import { hashToken, safeEqual } from './passwords'
import { clearMfaCounters, limitIp } from './rate-limit'
import { HttpError } from '../http/errors'
import { findRecoveryAsync, newRecoverySalt, recoveryLineFull, normalRecoveryCode, recoveryDigest, sealDigest } from './recovery-hash'

export const TOTP_STEP_SEC = 30
export const TOTP_DIGITS = 6
/** steps before and after the current one that are still accepted (clock drift between the phone and the server) */
export const TOTP_WINDOW = 1
export const RECOVERY_CODE_COUNT = 10
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** Unit-test harnesses that sign people in for other features (tests/unit/a-lib.ts) leave the second factor out for
 * their context; only code can add one (no setting, variable or request does), and the MFA tests keep it on. */
export const mfaOffForTests = new WeakSet<AppContext>()

/** A developer's own local server (`bun run demo`, `bun run ai:scenarios`, scripts/dev.ts): MYCEL_DEV_NO_MFA=1 in the
 * environment of a dev-mode server that listens on this computer only, outside office mode, with no TLS listener. Never
 * a setting, never on a server other people reach. */
export function devNoMfa(cfg: AppContext['config'], env: Record<string, string | undefined> = process.env): boolean {
  return env.MYCEL_DEV_NO_MFA === '1' && cfg.mode === 'dev' && !cfg.office && !cfg.tls && /^(127\.0\.0\.1|::1|localhost)$/.test(cfg.listen.host)
}

/** The team setting (admin/settings.ts): the owner requires two-step sign-in of every owner and admin. */
export const ADMIN_MFA_SETTING = 'auth.adminMfa'

/** MYCEL_ADMIN_MFA=required: the server requires it of every owner and admin whatever the team setting says (an
 * operator may set it). Read from the environment so it can be flipped without a code change; spaces and
 * case do not matter. */
const adminMfaEnv = (env: Record<string, string | undefined>): string => (env.MYCEL_ADMIN_MFA ?? '').trim().toLowerCase()
export const adminMfaForced = (env: Record<string, string | undefined> = process.env): boolean => adminMfaEnv(env) === 'required'

/** The start-up warning for a MYCEL_ADMIN_MFA value other than "required" (it is ignored: the team setting decides);
 * null when it is empty or "required". The server starts either way. */
export function adminMfaEnvWarning(env: Record<string, string | undefined> = process.env): string | null {
  const v = adminMfaEnv(env)
  return v && v !== 'required' ? `MYCEL_ADMIN_MFA="${env.MYCEL_ADMIN_MFA}" is not "required" and is ignored: two-step sign-in for owners and admins follows the team setting` : null
}

/**
 * Who must enter a second factor here, weakest first: 'off' nobody (a demo server, a developer's own, unit-test
 * harnesses); 'personal' only people who set up an authenticator themselves (the default); 'team' the owner turned the
 * setting on; 'google' the team connected a Google Workspace account for the whole team; 'server' the server's environment forces it. 'team', 'google' and
 * 'server' ask every owner and admin.
 */
export type MfaPolicy = 'off' | 'personal' | 'team' | 'google' | 'server'
export const mfaOff = (ctx: AppContext): boolean => !!ctx.config.demo || mfaOffForTests.has(ctx) || devNoMfa(ctx.config)
export function mfaPolicy(ctx: AppContext): MfaPolicy {
  if (mfaOff(ctx)) return 'off'
  if (adminMfaForced()) return 'server'
  if (teamWorkspaceGoogleConnected(ctx.db)) return 'google'
  return getSetting<unknown>(ctx.db, ADMIN_MFA_SETTING) === true ? 'team' : 'personal'
}
/** every owner and admin is asked at this level */
export const asksAllAdmins = (p: MfaPolicy): boolean => p === 'team' || p === 'google' || p === 'server'

/** Consumer Google addresses: an account with one of these is never a Google Workspace account. */
export const CONSUMER_GOOGLE_DOMAINS = ['gmail.com', 'googlemail.com'] as const

/** The team connected a Google Workspace account for the whole team (docs/decisions/20261205-admin-mfa-team-workspace-only.md):
 * a Drive shared with the team (drive_team_shares) or a Gmail, Calendar, Docs or Sheets connection at team scope
 * (integrations, scope 'team', google_app set), with its tokens stored, whatever its status (a dead one could be signed
 * in again by an admin's password alone), whose Google account is a Workspace one:
 * - Google's hosted domain `hd` from userinfo, kept in `account` when the app was connected (Google apps only; Drive
 *   asks for no identity scope, so a Drive share never has it): set = Workspace, null = a consumer account;
 * - no `hd` kept (a Drive share, or an app connected before it was kept): the stored address's domain is not
 *   gmail.com or googlemail.com. No stored address: not counted (it cannot be told).
 * A person's own Drive (drive_connections) or Google app (scope 'personal'), "Sign in with Google" (login_identities),
 * generic team MCP connections to Google and a team connection with a consumer account do not count. Two EXISTS on
 * tiny tables, read only for owners and admins. */
export function teamWorkspaceGoogleConnected(db: Database): boolean {
  const consumer = CONSUMER_GOOGLE_DOMAINS.map((d) => `'${d}'`).join(', ')
  const workspace = `(CASE json_type(account, '$.hd')
      WHEN 'text' THEN json_extract(account, '$.hd') != ''
      WHEN 'null' THEN 0
      ELSE instr(coalesce(json_extract(account, '$.email'), ''), '@') > 0
        AND lower(substr(json_extract(account, '$.email'), instr(json_extract(account, '$.email'), '@') + 1)) NOT IN (${consumer}) END)`
  return !!(db.query(`SELECT EXISTS (SELECT 1 FROM drive_team_shares WHERE secret_enc IS NOT NULL AND json_valid(account) AND ${workspace})
    OR EXISTS (SELECT 1 FROM integrations WHERE scope = 'team' AND google_app IS NOT NULL AND secret_enc IS NOT NULL AND json_valid(account) AND ${workspace}) AS on_`).get() as { on_: number }).on_
}

const isAdminRole = (role: Role) => role === 'owner' || role === 'admin'

/** This person must enter a code in each sign-in: an owner or admin where the policy asks them all, or anyone who set
 * up an authenticator (never where the policy is 'off'). Every sign-in without a code is asked, whenever it was made (no
 * grace period: a time-based one let a held sign-in through after Google was removed and added again). The team
 * Workspace check (teamWorkspaceGoogleConnected) runs only for owners and admins. */
export function mfaRequired(ctx: AppContext, role: Role, userId: string): boolean {
  if (mfaOff(ctx)) return false
  if (isAdminRole(role)) {
    if (adminMfaForced() || getSetting<unknown>(ctx.db, ADMIN_MFA_SETTING) === true) return true
    if (teamWorkspaceGoogleConnected(ctx.db)) return true
  }
  return mfaEnrolled(ctx.db, userId)
}

/** This person may set up an authenticator (an owner or admin, where second factors are not 'off'). */
export const mfaEligible = (ctx: AppContext, role: Role): boolean => isAdminRole(role) && !mfaOff(ctx)

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = ''
  for (const b of buf) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(s: string): Buffer {
  const clean = s.replace(/[\s=-]/g, '').toUpperCase()
  let bits = 0, value = 0
  const out: number[] = []
  for (const ch of clean) {
    const i = B32.indexOf(ch)
    if (i < 0) throw new Error('not base32')
    value = (value << 5) | i
    bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  return Buffer.from(out)
}

/** The TOTP code of one 30-second step (RFC 6238 / RFC 4226 dynamic truncation). */
export function totpAt(secret: Buffer, step: number): string {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(step))
  const h = crypto.createHmac('sha1', secret).update(msg).digest()
  const off = h[h.length - 1]! & 0x0f
  const bin = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!
  return String(bin % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0')
}

export const stepOf = (ms: number): number => Math.floor(ms / 1000 / TOTP_STEP_SEC)

/** The step a code matches, newer than `after`, within the window around `now`; null = no match. */
export function matchTotp(secret: Buffer, code: string, now: number, after = 0): number | null {
  if (!/^\d{6}$/.test(code)) return null
  const cur = stepOf(now)
  let found: number | null = null
  // every step of the window is compared (no early return), so the time taken does not tell which one matched
  for (let s = cur - TOTP_WINDOW; s <= cur + TOTP_WINDOW; s++) {
    if (safeEqual(totpAt(secret, s), code) && s > after && found === null) found = s
  }
  return found
}

const vaults = new WeakMap<AppContext, Vault>()
/** The credentials key of the server (the AI connections' vault, credentials/store.ts): escrowed and rekeyed with them. */
function vaultOf(ctx: AppContext): Vault {
  let v = vaults.get(ctx)
  if (!v) { v = new Vault(resolveLayout(ctx.config).secretsDir); vaults.set(ctx, v) }
  return v
}

/** credentials-rekey (credentials/rekey.ts): every TOTP secret encrypted again under the new key; `versions`: the key
 * versions still needed (secrets that did not open keep theirs). */
export function rekeyMfa(db: Database, from: Vault, next: Vault): { versions: number[]; write: () => void } {
  const versions: number[] = []
  const writes: { id: string; enc: string; v: number }[] = []
  for (const r of db.query('SELECT user_id, secret_enc, key_version, enabled_at, last_step FROM user_mfa').all() as MfaRow[]) {
    let value: unknown
    try { value = from.decrypt(r.user_id, 'totp', r.secret_enc, r.key_version) } catch { versions.push(r.key_version); continue }
    const { enc, keyVersion } = next.encrypt(r.user_id, 'totp', value)
    versions.push(keyVersion)
    writes.push({ id: r.user_id, enc, v: keyVersion })
  }
  return { versions, write: () => { for (const w of writes) db.query('UPDATE user_mfa SET secret_enc = ?, key_version = ? WHERE user_id = ?').run(w.enc, w.v, w.id) } }
}

/** The person's confirmed authenticator can no longer be checked: its secret does not open with this server's key. */
export function mfaBroken(ctx: AppContext, userId: string): boolean {
  const r = rowOf(ctx.db, userId)
  if (!r?.enabled_at) return false
  try { secretOf(ctx, r); return false } catch { return true }
}

interface MfaRow { user_id: string; secret_enc: string; key_version: number; enabled_at: string | null; last_step: number }
const rowOf = (db: Database, userId: string) =>
  db.query('SELECT user_id, secret_enc, key_version, enabled_at, last_step FROM user_mfa WHERE user_id = ?').get(userId) as MfaRow | null

function secretOf(ctx: AppContext, r: MfaRow): Buffer {
  return base32Decode(vaultOf(ctx).decrypt(r.user_id, 'totp', r.secret_enc, r.key_version) as string)
}

export interface MfaState { required: boolean; enrolled: boolean; verified: boolean; recoveryLeft: number; broken: boolean }

/** This person's authenticator and whether this sign-in entered a code. */
export function mfaState(ctx: AppContext, userId: string, role: Role, sessionId: string): MfaState {
  const r = rowOf(ctx.db, userId)
  const s = ctx.db.query('SELECT mfa_at FROM sessions WHERE id = ?').get(sessionId) as { mfa_at: string | null } | null
  const left = (ctx.db.query('SELECT COUNT(*) AS n FROM user_mfa_recovery WHERE user_id = ? AND used_at IS NULL').get(userId) as { n: number }).n
  return { required: mfaRequired(ctx, role, userId), enrolled: !!r?.enabled_at, verified: !!s?.mfa_at, recoveryLeft: left, broken: mfaBroken(ctx, userId) }
}

/** The active owners and admins without a confirmed authenticator (Admin › Members: asked at their next sign-in);
 * null where owners and admins are not all asked (the default, a demo server, a developer's own). */
export function mfaMissing(ctx: AppContext): string[] | null {
  if (!asksAllAdmins(mfaPolicy(ctx))) return null
  return (ctx.db.query(`SELECT u.id FROM users u WHERE u.role IN ('owner','admin') AND u.status = 'active' AND u.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM user_mfa m WHERE m.user_id = u.id AND m.enabled_at IS NOT NULL) ORDER BY u.created_at, u.id`).all() as { id: string }[]).map((r) => r.id)
}

/** An authenticator is set up and confirmed for this person. */
export const mfaEnrolled = (db: Database, userId: string): boolean => !!rowOf(db, userId)?.enabled_at

/**
 * Start (or start again) adding an authenticator: a new secret, sealed, not yet in force. Refused (null) when one is
 * confirmed already: replacing it needs the old one first (a reset at the server).
 */
export function startEnrolment(ctx: AppContext, userId: string, username: string, now: number): { secret: string; otpauthUrl: string } | null {
  const r = rowOf(ctx.db, userId)
  if (r?.enabled_at) return null
  const secret = base32Encode(crypto.randomBytes(20))
  const { enc, keyVersion } = vaultOf(ctx).encrypt(userId, 'totp', secret)
  ctx.db.query(`INSERT INTO user_mfa (user_id, secret_enc, key_version, created_at, enabled_at, last_step) VALUES (?, ?, ?, ?, NULL, 0)
    ON CONFLICT(user_id) DO UPDATE SET secret_enc = excluded.secret_enc, key_version = excluded.key_version, created_at = excluded.created_at, last_step = 0 WHERE user_mfa.enabled_at IS NULL`)
    .run(userId, enc, keyVersion, new Date(now).toISOString())
  const issuer = PRODUCT.displayName
  const label = encodeURIComponent(`${issuer}:${username}`)
  const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SEC}`
  return { secret, otpauthUrl }
}

function newRecoveryCodes(): string[] {
  const out: string[] = []
  for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
    let c = ''
    for (let j = 0; j < 10; j++) c += RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)]
    out.push(`${c.slice(0, 5)}-${c.slice(5)}`)
  }
  return out
}

/** a new set of codes' stored forms: scrypt of each SHA-256 with one new salt for the person (auth/recovery-hash.ts) */
const recoveryHashes = (codes: string[]) => { const salt = newRecoverySalt(); return codes.map((c) => sealDigest(recoveryDigest(c), salt)) }

/** Accept a TOTP code for the person's secret (pending or confirmed): the step is used up atomically. */
function spendTotp(ctx: AppContext, r: MfaRow, code: string, now: number): boolean {
  let secret: Buffer
  try { secret = secretOf(ctx, r) } catch { return false }
  const step = matchTotp(secret, code, now, r.last_step)
  if (step === null) return false
  // atomic: two requests with the same code cannot both pass
  return ctx.db.query('UPDATE user_mfa SET last_step = ? WHERE user_id = ? AND last_step < ?').run(step, r.user_id, step).changes === 1
}

/** Confirm a started enrolment with a code from the app: in force from now on, with ten new recovery codes (shown once). */
export function confirmEnrolment(ctx: AppContext, userId: string, code: string, now: number): string[] | null {
  const r = rowOf(ctx.db, userId)
  if (!r || r.enabled_at) return null
  if (!spendTotp(ctx, r, code.trim(), now)) return null
  const codes = newRecoveryCodes()
  const at = new Date(now).toISOString()
  // only the secret the code was checked against: a new enrolment started meanwhile (another sign-in replaced the
  // unconfirmed secret) is not switched on by this code
  const done = ctx.db.transaction(() => {
    if (ctx.db.query('UPDATE user_mfa SET enabled_at = ? WHERE user_id = ? AND enabled_at IS NULL AND secret_enc = ?').run(at, userId, r.secret_enc).changes !== 1) return false
    ctx.db.query('DELETE FROM user_mfa_recovery WHERE user_id = ?').run(userId)
    for (const h of recoveryHashes(codes)) ctx.db.query('INSERT INTO user_mfa_recovery (user_id, code_hash) VALUES (?, ?)').run(userId, h)
    return true
  }).immediate()
  return done ? codes : null
}

/** New recovery codes for a confirmed authenticator (Settings › Security): the old ones are gone in the same
 * transaction, so a lost sheet stops working at once. null when no authenticator is confirmed or it is broken. */
export function renewRecoveryCodes(ctx: AppContext, userId: string): string[] | null {
  if (mfaBroken(ctx, userId)) return null
  const codes = newRecoveryCodes()
  const done = ctx.db.transaction(() => {
    if (!mfaEnrolled(ctx.db, userId)) return false
    ctx.db.query('DELETE FROM user_mfa_recovery WHERE user_id = ?').run(userId)
    for (const h of recoveryHashes(codes)) ctx.db.query('INSERT INTO user_mfa_recovery (user_id, code_hash) VALUES (?, ?)').run(userId, h)
    return true
  }).immediate()
  return done ? codes : null
}

/** the shape of a recovery code (10 characters of RECOVERY_ALPHABET); anything else is no code and costs no scrypt */
export function isRecoveryShaped(code: string): boolean {
  const n = normalRecoveryCode(code.trim())
  return n.length === 10 && [...n].every((ch) => RECOVERY_ALPHABET.includes(ch))
}

/** recovery-code checks in flight: one per sign-in and one per person and address (limitIp: an IPv4 address, an IPv6
 * /64), and at most RECOVERY_UNKNOWN_PER_PERSON per person from addresses where they never passed the code step.
 * Known addresses (at most 20 a person) are not under that per-person cap, so guesses from elsewhere never take the
 * person's place; recovery-hash.ts serves them first and people in turn (fifth review of #1040). */
const RECOVERY_UNKNOWN_PER_PERSON = 2
const recoveryBySession = new Set<string>()
const recoveryByAddress = new Set<string>()
const recoveryUnknownByUser = new Map<string, number>()

/** A recovery check from this request would be refused at once without telling anything about the code (this person
 * already has RECOVERY_UNKNOWN_PER_PERSON checks from unknown addresses in flight, or the line is full): routes/auth.ts
 * asks first, before any limit is held or written, so these refusals cost nothing to make (sixth review of #1040). */
export function recoveryWouldWaitFull(userId: string, known: boolean, o: { sessionId: string; ip: string | null }): boolean {
  // a second check at once from the same sign-in or address is not this case: checkCode refuses it and it stays counted
  if (recoveryBySession.has(o.sessionId) || recoveryByAddress.has(`${userId}|${o.ip ? limitIp(o.ip) : 'unknown'}`)) return false
  return !known && ((recoveryUnknownByUser.get(userId) ?? 0) >= RECOVERY_UNKNOWN_PER_PERSON || recoveryLineFull())
}

/**
 * A code at sign-in: the authenticator's, or one recovery code (spent). Which way, for the audit; null = wrong. A
 * recovery code's slow hash runs off the event loop, a few at a time (recovery-hash.ts findRecoveryAsync), one per
 * sign-in and per person and address at once; another at once is refused with 429 marked `counted` (routes/auth.ts
 * keeps it on the limits: no free retries). `known`: the request comes from an address the person passed the code step
 * on (its check goes first and is not under the per-person cap for other addresses).
 * `sessionId`: the sign-in the code is for. The code is spent and that sign-in marked verified in ONE transaction, and
 * only while the sign-in still exists: one ended meanwhile (during the slow hash) gets 'gone', and its code (or TOTP
 * step) is not used up.
 */
export async function checkCode(ctx: AppContext, userId: string, code: string, now: number, o: { sessionId?: string; ip?: string | null; known?: boolean } = {}): Promise<'totp' | 'recovery' | 'gone' | null> {
  const sessionId = o.sessionId
  const r = rowOf(ctx.db, userId)
  if (!r?.enabled_at) return null
  const c = code.trim()
  const at = new Date(now).toISOString()
  /** in one transaction: the sign-in is still there, then `spend`, then the sign-in is verified */
  const finish = <K extends 'totp' | 'recovery'>(kind: K, spend: () => boolean): K | 'gone' | null => ctx.db.transaction(() => {
    if (sessionId && !ctx.db.query('SELECT 1 FROM sessions WHERE id = ? AND user_id = ?').get(sessionId, userId)) return 'gone' as const
    if (!spend()) return null
    if (sessionId) ctx.db.query('UPDATE sessions SET mfa_at = COALESCE(mfa_at, ?) WHERE id = ?').run(at, sessionId)
    return kind
  }).immediate()
  if (/^\d{6}$/.test(c)) return finish('totp', () => spendTotp(ctx, r, c, now))
  // a recovery code has 10 characters of RECOVERY_ALPHABET: anything else is no code (and costs no scrypt)
  const n = normalRecoveryCode(c)
  if (n.length !== 10 || [...n].some((ch) => !RECOVERY_ALPHABET.includes(ch))) return null
  // a second check at once from the same sign-in or address: refused and counted (no free retries); a full line: refused,
  // not counted (it says nothing about this person's guesses)
  const busy = (): never => { throw Object.assign(new HttpError('rate_limited', undefined, { retryAfter: 2 }), { counted: true }) }
  const full = (): never => { throw new HttpError('rate_limited', undefined, { retryAfter: 2 }) }
  const address = `${userId}|${o.ip ? limitIp(o.ip) : 'unknown'}`
  if ((sessionId && recoveryBySession.has(sessionId)) || recoveryByAddress.has(address)) busy()
  if (!o.known && (recoveryUnknownByUser.get(userId) ?? 0) >= RECOVERY_UNKNOWN_PER_PERSON) full()
  if (sessionId) recoveryBySession.add(sessionId)
  recoveryByAddress.add(address)
  if (!o.known) recoveryUnknownByUser.set(userId, (recoveryUnknownByUser.get(userId) ?? 0) + 1)
  let hit: string | null
  try {
    const digest = recoveryDigest(c)
    const rows = ctx.db.query('SELECT code_hash FROM user_mfa_recovery WHERE user_id = ? AND used_at IS NULL').all(userId) as { code_hash: string }[]
    hit = await findRecoveryAsync(rows.map((x) => x.code_hash), digest, { user: userId, known: !!o.known, full })
  } finally {
    if (sessionId) recoveryBySession.delete(sessionId)
    recoveryByAddress.delete(address)
    if (!o.known) {
      const left = (recoveryUnknownByUser.get(userId) ?? 1) - 1
      if (left > 0) recoveryUnknownByUser.set(userId, left); else recoveryUnknownByUser.delete(userId)
    }
  }
  if (hit === null) return null
  return finish('recovery', () => ctx.db.query('UPDATE user_mfa_recovery SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL').run(at, userId, hit).changes === 1)
}

/**
 * Sessions of these people (`userIds`) that need a code now and have not entered one lose their open sockets (closed
 * with the code step's close): the hub checks pending only when a socket opens (re-audit 2026-12-03 P3). Called when
 * the requirement is turned on (every owner and admin) and after an enrolment (the person's other sign-ins).
 */
export function closePendingSockets(ctx: AppContext, userIds: readonly string[]): void {
  const close = ctx.services.realtime.closeForSignInStep
  if (!close) return
  for (const userId of userIds) {
    const u = ctx.db.query('SELECT role FROM users WHERE id = ?').get(userId) as { role: Role } | null
    if (!u || !mfaRequired(ctx, u.role, userId)) continue
    const rows = ctx.db.query('SELECT id FROM sessions WHERE user_id = ? AND mfa_at IS NULL AND connector = 0').all(userId) as { id: string }[]
    for (const r of rows) try { close.call(ctx.services.realtime, r.id) } catch (err) { ctx.log.warn('closing a pending session\'s socket failed', { err }) }
  }
}

/** This sign-in entered a code. */
export function markSessionVerified(db: Database, sessionId: string, now: number): void {
  db.query('UPDATE sessions SET mfa_at = ? WHERE id = ?').run(new Date(now).toISOString(), sessionId)
}

/** Remove the person's authenticator, recovery codes and trusted devices (server CLI after a lost phone). */
export function resetMfa(db: Database, userId: string): boolean {
  const n = db.query('DELETE FROM user_mfa WHERE user_id = ?').run(userId).changes
  db.query('DELETE FROM user_mfa_recovery WHERE user_id = ?').run(userId)
  forgetTrustedDevices(db, userId)
  // the daily code counters too (every network): whoever filled them must not keep the person from enrolling again;
  // and the networks known from the old authenticator
  clearMfaCounters(db, userId)
  db.query('DELETE FROM mfa_code_nets WHERE user_id = ?').run(userId)
  return n > 0
}

// ---------------- trusted devices (migration 138_a) ----------------
/** how long a device that entered a code is trusted: absolute, from the code, never extended by use */
export const TRUSTED_DEVICE_MS = 30 * 24 * 3600_000
/** the cookie that carries a trusted device's token: __Host- on https; a plain-http dev server has no Secure cookies */

export function mfaDeviceCookieName(reqUrl: string, freeRoam = false): { name: string; secure: boolean } {
  const https = new URL(reqUrl).protocol === 'https:'
  return https || freeRoam ? { name: MFA_DEVICE_COOKIE, secure: true } : { name: DEV_MFA_DEVICE_COOKIE, secure: false }
}
/** The Set-Cookie of a trusted device's token (an empty token and 0 clear it). */
export function mfaDeviceCookie(reqUrl: string, token: string, maxAgeSec: number, freeRoam = false): string {
  const { name, secure } = mfaDeviceCookieName(reqUrl, freeRoam)
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`
}
/** The trusted device token the request carries (only the cookie name of its scheme), or null. */
export function mfaDeviceTokenOf(req: Request, freeRoam = false): string | null {
  const name = mfaDeviceCookieName(req.url, freeRoam).name
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) {
      const v = part.slice(i + 1).trim()
      return /^[A-Za-z0-9_-]{40,60}$/.test(v) ? v : null
    }
  }
  return null
}

/** Trust this device for TRUSTED_DEVICE_MS: a new token (only its hash stored). The caller sets the cookie; only a
 * sign-in that has just entered an authenticator code (never a recovery code) calls it. */
export function trustDevice(db: Database, userId: string, device: { client: string; userAgent: string | null }, now: number): { id: string; token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('base64url')
  const id = crypto.randomUUID()
  const expiresAt = new Date(now + TRUSTED_DEVICE_MS).toISOString()
  db.query('INSERT INTO mfa_trusted_devices (id, user_id, token_hash, client, user_agent, created_at, expires_at, bound) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, userId, hashToken(token), device.client, device.userAgent ? device.userAgent.slice(0, 300) : null, new Date(now).toISOString(), expiresAt, deviceBound(db, userId))
  // the person's expired rows go now (nothing else reads them)
  db.query('DELETE FROM mfa_trusted_devices WHERE user_id = ? AND expires_at <= ?').run(userId, new Date(now).toISOString())
  return { id, token, expiresAt }
}

/**
 * What a trusted device is bound to (migration 139_a): the person, their password hash and when their authenticator was
 * confirmed. A password change or reset, an authenticator reset or a new enrolment changes it, made by this build or by
 * any other (an older build that did not delete the person's devices), so the device stops being trusted.
 */
function deviceBound(db: Database, userId: string): string {
  const r = db.query('SELECT u.password_hash AS pw, m.enabled_at AS en FROM users u LEFT JOIN user_mfa m ON m.user_id = u.id WHERE u.id = ?').get(userId) as { pw: string | null; en: string | null } | null
  return crypto.createHash('sha256').update(`trusted-device-v1\0${userId}\0${r?.pw ?? ''}\0${r?.en ?? ''}`).digest('hex')
}

/** The live trusted device of this person the token names (its id), marked used; null for none, an expired one, one of
 * someone else, or one trusted under another password or authenticator (deviceBound; a row without it is not
 * trusted). */
export function useTrustedDevice(db: Database, userId: string, token: string, now: number): string | null {
  const at = new Date(now).toISOString()
  const r = db.query('SELECT id, bound FROM mfa_trusted_devices WHERE token_hash = ? AND user_id = ? AND expires_at > ?').get(hashToken(token), userId, at) as { id: string; bound: string | null } | null
  if (!r || !r.bound || !safeEqual(r.bound, deviceBound(db, userId))) return null
  db.query('UPDATE mfa_trusted_devices SET last_used_at = ? WHERE id = ?').run(at, r.id)
  return r.id
}

export interface TrustedDevice { id: string; client: 'web' | 'desktop' | 'mobile'; userAgent: string | null; createdAt: string; expiresAt: string; lastUsedAt: string | null; current: boolean }
/** The person's live trusted devices, newest first; `current`: the one this request's cookie names. */
export function listTrustedDevices(db: Database, userId: string, now: number, token: string | null): TrustedDevice[] {
  const mine = token ? hashToken(token) : null
  return (db.query('SELECT id, client, user_agent, created_at, expires_at, last_used_at, token_hash FROM mfa_trusted_devices WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC, id')
    .all(userId, new Date(now).toISOString()) as { id: string; client: string; user_agent: string | null; created_at: string; expires_at: string; last_used_at: string | null; token_hash: string }[])
    .map((r) => ({ id: r.id, client: (r.client === 'desktop' || r.client === 'mobile' ? r.client : 'web') as TrustedDevice['client'], userAgent: r.user_agent, createdAt: r.created_at, expiresAt: r.expires_at, lastUsedAt: r.last_used_at, current: r.token_hash === mine }))
}

/** Every trusted device of the person ends (their sessions all ended, they became a member, or they asked): the count. */
export function forgetTrustedDevices(db: Database, userId: string): number {
  return db.query('DELETE FROM mfa_trusted_devices WHERE user_id = ?').run(userId).changes
}
