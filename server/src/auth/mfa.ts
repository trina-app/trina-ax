// A second factor (TOTP) at sign-in (CASA 3.3.1, docs/decisions/20261202-casa-admin-mfa-uploads.md, made opt-in by
// docs/decisions/20261202-admin-mfa-opt-in.md). Who must enter a code is one policy (mfaPolicy, mfaRequired), read by
// every place that decides "pending" (auth/service.ts session.mfaPending and Me.session.mfa, which http/route.ts
// enforceAuth, realtime/hub.ts, routes/downloads.ts, connectors/remote-mcp/oauth.ts and the Chrome side panel follow):
// - 'personal', the default: nobody is asked, except a person who set up an authenticator (their own choice);
// - 'team': the owner turned on "Require two-step sign-in for owners and admins" (Admin › Sign-in methods, setting
//   auth.adminMfa, the owner re-enters the password): every owner and admin is asked, and enrols at the next sign-in;
// - 'server': MYCEL_ADMIN_MFA=required in the server's environment forces 'team' on (the CASA-assessed hosted servers),
//   whatever the setting says.
// A session of a person the policy asks is "pending" until a code is entered in it (sessions.mfa_at, migration 136_a).
// Pending is worked out on every request, so a sign-in that was pending under a stricter rule is usable at once when
// the rule is relaxed.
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
// - Wrong codes count per sign-in session (rate-limit.ts mfaKey, 5 in 15 minutes) and, for authenticator codes, per
//   person a day (mfaDayKey, 20; then only a recovery code), held before the check so parallel guesses cannot slip
//   past; the person and the owners are told (routes/auth.ts withCodeLimit). Audit rows auth.mfa_* carry who and which
//   way, never the code.
// - A person who lost the authenticator and the recovery codes: the server CLI `mfa-reset --username U` (auth/cli.ts),
//   run by whoever runs the server, removes it; the next sign-in enrols again. Ends the person's sessions.
// - A demo server (MYCEL_DEMO: fictional people with a public password, no real data) asks for none.
import crypto from 'node:crypto'
import type { Database } from 'bun:sqlite'
import type { Role } from '@mycel/shared/api'
import { PRODUCT } from '@mycel/shared'
import type { AppContext } from '../context'
import { Vault } from '../credentials/vault'
import { getSetting } from '../admin/settings'
import { resolveLayout } from '../system/layout'
import { hashToken, safeEqual } from './passwords'
import { findRecovery, newRecoverySalt, normalRecoveryCode, recoveryDigest, sealDigest } from './recovery-hash'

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

/** MYCEL_ADMIN_MFA=required: the server requires it of every owner and admin whatever the team setting says (the
 * CASA-assessed hosted servers). Read from the environment so it can be flipped without a code change; spaces and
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
 * Who must enter a second factor here: 'off' nobody (a demo server, a developer's own, unit-test harnesses);
 * 'personal' only people who set up an authenticator themselves (the default); 'team' the owner turned the setting on;
 * 'server' the server's environment forces it. 'team' and 'server' ask every owner and admin.
 */
export type MfaPolicy = 'off' | 'personal' | 'team' | 'server'
export function mfaPolicy(ctx: AppContext): MfaPolicy {
  if (ctx.config.demo || mfaOffForTests.has(ctx) || devNoMfa(ctx.config)) return 'off'
  if (adminMfaForced()) return 'server'
  return getSetting<unknown>(ctx.db, ADMIN_MFA_SETTING) === true ? 'team' : 'personal'
}

const isAdminRole = (role: Role) => role === 'owner' || role === 'admin'

/** This person must enter a code in each sign-in: an owner or admin where the policy asks them all, or anyone who set
 * up an authenticator (never where the policy is 'off'). */
export function mfaRequired(ctx: AppContext, role: Role, userId: string): boolean {
  const p = mfaPolicy(ctx)
  if (p === 'off') return false
  if (isAdminRole(role) && (p === 'team' || p === 'server')) return true
  return mfaEnrolled(ctx.db, userId)
}

/** This person may set up an authenticator (an owner or admin, where second factors are not 'off'). */
export const mfaEligible = (ctx: AppContext, role: Role): boolean => isAdminRole(role) && mfaPolicy(ctx) !== 'off'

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
  const p = mfaPolicy(ctx)
  if (p !== 'team' && p !== 'server') return null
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

/** A code at sign-in: the authenticator's, or one recovery code (spent). Which way, for the audit; null = wrong. */
export function checkCode(ctx: AppContext, userId: string, code: string, now: number): 'totp' | 'recovery' | null {
  const r = rowOf(ctx.db, userId)
  if (!r?.enabled_at) return null
  const c = code.trim()
  if (/^\d{6}$/.test(c)) return spendTotp(ctx, r, c, now) ? 'totp' : null
  // a recovery code has 10 characters of RECOVERY_ALPHABET: anything else is no code (and costs no scrypt)
  const n = normalRecoveryCode(c)
  if (n.length !== 10 || [...n].some((ch) => !RECOVERY_ALPHABET.includes(ch))) return null
  const digest = recoveryDigest(c)
  const rows = ctx.db.query('SELECT code_hash FROM user_mfa_recovery WHERE user_id = ? AND used_at IS NULL').all(userId) as { code_hash: string }[]
  const hit = findRecovery(rows.map((r) => r.code_hash), digest)
  const hitRow = hit === null ? null : { code_hash: hit }
  if (!hitRow) return null
  const spent = ctx.db.query('UPDATE user_mfa_recovery SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL').run(new Date(now).toISOString(), userId, hitRow.code_hash).changes
  return spent === 1 ? 'recovery' : null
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

/** Remove the person's authenticator and recovery codes (server CLI after a lost phone). */
export function resetMfa(db: Database, userId: string): boolean {
  const n = db.query('DELETE FROM user_mfa WHERE user_id = ?').run(userId).changes
  db.query('DELETE FROM user_mfa_recovery WHERE user_id = ?').run(userId)
  // the daily code counters too: whoever filled them must not keep the person from enrolling again
  db.query("DELETE FROM login_attempts WHERE key IN (?, ?)").run(`mfa-day:${userId}`, `mfa-recovery-day:${userId}`)
  return n > 0
}
