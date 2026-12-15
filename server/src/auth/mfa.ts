// A second factor (CASA 3.3.1) before the ADMINISTRATIVE INTERFACE ("step-up", docs/decisions/20261205-admin-step-up-mfa.md,
// which replaces the sign-in gate of docs/decisions/20261202-casa-admin-mfa-uploads.md, 20261202-admin-mfa-opt-in.md,
// 20261203-admin-mfa-google.md and 20261204-admin-mfa-team-google-only.md).
// - Signing in never asks for a second factor: owners and admins use the app as members do. Members are never asked.
// - The administrative interface is MANAGEMENT: every contract endpoint with auth admin, admin-reauth, owner or
//   owner-reauth (http/route.ts enforceAuth), and every in-process management action (canManage). It answers an owner's
//   or admin's sign-in only once that sign-in passed a step-up (sessions.mfa_at); before, 403 with params.reason
//   step_up_required. Data reach (an admin's team files, what the AI sees for them: policy/access.ts isStaff) is not
//   management and needs no step. The Welcome's setup endpoints (contract area 'setup') skip the step only until the
//   Welcome is finished.
// - A step-up: an authenticator code (TOTP), a recovery code, a trusted device (below), or Google's own 2-Step
//   Verification (an id_token whose `amr` has "mfa" with a recent `auth_time`, auth/google-login.ts).
//   On hosted servers also a text-message (SMS) code (auth/sms.ts, migration 141_a): a restricted authenticator (NIST
//   SP 800-63B), never the default, offered after the authenticator and Google. The person's
//   methods are in Settings › Two-step verification; adding, changing or removing one needs a step-up with one they
//   have (users.google_mfa_seen_at makes a Google-only person "have a method"). The first one, with none yet: the
//   person's own re-authentication, their password or a Google check (auth/reauth.ts; trust on first use; the owners
//   and the person are told).
// - Wrong codes never end a sign-in: MFA_SESSION_TRIES wrong authenticator codes in one sign-in lock its authenticator
//   step-up for STEP_UP_LOCK_MS, and STEP_UP_PERSON_TRIES wrong in STEP_UP_LOCK_MS from devices the person has not
//   trusted lock the person's (routes/auth.ts withCodeLimit), with a notice to the owners. A recovery code and Confirm
//   with Google still work while locked. An owner's or admin's password change needs a stepped-up sign-in.
// - On or off (auth/step-up-off.ts stepUpServerState, docs/decisions/20261213-admin-mfa-passkey-sms.md): always on a hosted
//   server, on by default on a self-install that uses a Trina broker, off by default on other self-installs
//   (MYCEL_ADMIN_STEP_UP=on / off). Until those defaults are live (ADMIN_STEP_UP_DEFAULTS_LIVE) only
//   MYCEL_ADMIN_STEP_UP=on turns it on. Always off on a demo server, a developer's own (MYCEL_DEV_NO_MFA) and unit-test
//   harnesses. While off, enrolled methods stay stored and are never asked for.
//
// - Passkeys (WebAuthn, auth/passkeys.ts, migration 145_a): the first method offered; the team's own host is the relying
//   party; a check needs user verification (Touch ID, Windows Hello, a phone's screen lock).
// - Trusted device (migrations 138_a, 139_a, 140_a, 145_a): a step-up with an authenticator code, a passkey, a
//   text-message check or Google 2-Step Verification (never a recovery code) trusts the device: 32 random bytes in its __Host-mfa_device cookie (HttpOnly, Secure,
//   SameSite=Lax, Path=/; mycel-dev-mfa_device on a plain-http dev server), only the SHA-256 stored, with the person. It
//   lasts a FIXED TRUSTED_DEVICE_MS from that check (docs/decisions/20261213-admin-mfa-passkey-sms.md: no longer
//   sliding). A sign-in of the same person carrying a live one is stepped up at once (audited
//   auth.mfa_trusted_device_used). A row records the method that trusted it (145_a method_id: removing that method ends
//   it) and is bound to the person's password hash and linked Google account (deviceHolds; rows of older builds keep
//   their 139_a binding, which includes the authenticator). All of a person's devices end with their
//   sessions (AuthService.endUserSessions: password changed or reset, authenticator reset, disabled, deleted, the
//   owner's "End sign-ins"), with any role change, and in Settings (forget). Every such revoke also clears the
//   step-up of the person's open sign-ins, Chrome panels and MCP anchors (revokeStepUp). A shared browser keeps one
//   device cookie: a second person's step-up there replaces the first's.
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
//   their SHA-256 (auth/recovery-hash.ts), each spent once. Made with the first method on every path (an authenticator,
//   or a first Google step-up), shown once; new ones in Settings (renewRecoveryCodes; the old ones stop working).
// - Code limits per network and address (routes/auth.ts withCodeLimit, docs/decisions/20261203-mfa-code-limits-per-network.md).
//   Audit rows auth.mfa_* carry who and which way, never the code.
// - A person who lost every method: the server CLI `mfa-reset --username U` (auth/cli.ts), or the hosting service's
//   tenant command mfa-reset after its identity check (docs/MFA-RESET.md). Ends the person's sessions.
import crypto from 'node:crypto'
import type { Database } from 'bun:sqlite'
import { DEV_MFA_DEVICE_COOKIE, MFA_DEVICE_COOKIE, type Role } from '@mycel/shared/api'
import { PRODUCT } from '@mycel/shared'
import type { AppContext } from '../context'
import { Vault } from '../credentials/vault'
import { resolveLayout } from '../system/layout'
import { hashToken, safeEqual } from './passwords'
import { clearMfaCounters, limitIp } from './rate-limit'
import { HttpError } from '../http/errors'
import { findRecoveryAsync, newRecoverySalt, recoveryLineFull, normalRecoveryCode, recoveryDigest, sealDigest } from './recovery-hash'
import { stepUpServerState } from './step-up-off'
import { selfInstalledDefault } from '../integrations/google-drive/broker'
import { deleteSms, rekeySms, smsAvailability, smsMethodOf, smsOffered } from './sms'
import { deletePasskeys, passkeyReachOf } from './passkeys'

export const TOTP_STEP_SEC = 30
export const TOTP_DIGITS = 6
/** steps before and after the current one that are still accepted (clock drift between the phone and the server) */
export const TOTP_WINDOW = 1
export const RECOVERY_CODE_COUNT = 10
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
/** a sign-in's or a person's step-up stays locked this long after too many wrong codes */
export const STEP_UP_LOCK_MS = 15 * 60_000
/** wrong step-up codes of one person, across sign-ins, within STEP_UP_LOCK_MS that lock the person's step-up */
export const STEP_UP_PERSON_TRIES = 10
/** Google's `auth_time` counts for a step-up at sign-in only this recent (auth/google-login.ts googleMfa) */
export const GOOGLE_MFA_SIGN_IN_MAX_MS = 30 * 24 * 3600_000

/** Unit-test harnesses that sign people in for other features (tests/unit/a-lib.ts) leave the second factor out for
 * their context; only code can add one (no setting, variable or request does), and the MFA tests keep it on. */
export const mfaOffForTests = new WeakSet<AppContext>()

/** Unit-test harnesses that test the step-up itself turn it on for their context, as MYCEL_ADMIN_STEP_UP=on does for a
 * real server (auth/step-up-off.ts). Only code can add one. */
export const mfaOnForTests = new WeakSet<AppContext>()

/** The step-up is on for this server (auth/step-up-off.ts stepUpServerState), or a test harness that tests it turned it on. */
export const stepUpOn = (ctx: AppContext, env: Record<string, string | undefined> = process.env): boolean =>
  mfaOnForTests.has(ctx) || stepUpServerState(ctx.config, env, { brokerDefault: () => selfInstalledDefault(ctx, env) !== null }).on

/** A developer's own local server (`bun run demo`, `bun run ai:scenarios`, scripts/dev.ts): MYCEL_DEV_NO_MFA=1 in the
 * environment of a dev-mode server that listens on this computer only, outside office mode, with no TLS listener. Never
 * a setting, never on a server other people reach. */
export function devNoMfa(cfg: AppContext['config'], env: Record<string, string | undefined> = process.env): boolean {
  return env.MYCEL_DEV_NO_MFA === '1' && cfg.mode === 'dev' && !cfg.office && !cfg.tls && /^(127\.0\.0\.1|::1|localhost)$/.test(cfg.listen.host)
}

/** The old team setting "Require two-step sign-in for owners and admins" (0.35 to 0.38). Ignored since the step-up; kept
 * in the database (and out of a restore: system/backup.ts SERVER_OWN_SETTINGS) so a rollback reads it again. */
export const ADMIN_MFA_SETTING = 'auth.adminMfa'

/** MYCEL_ADMIN_MFA (0.35 to 0.38: "required" asked every owner and admin at sign-in) is no longer needed: the start-up
 * notice when it is set, else null. */
export function adminMfaEnvWarning(env: Record<string, string | undefined> = process.env): string | null {
  return (env.MYCEL_ADMIN_MFA ?? '').trim() ? 'MYCEL_ADMIN_MFA is no longer used: the second factor before admin work is the step-up (MYCEL_ADMIN_STEP_UP, auth/step-up-off.ts)' : null
}

/** No step-up on this server: not on here (stepUpOn), a demo, a developer's own or a unit-test harness. */
export const mfaOff = (ctx: AppContext): boolean => !stepUpOn(ctx) || !!ctx.config.demo || mfaOffForTests.has(ctx) || devNoMfa(ctx.config)

const isAdminRole = (role: Role) => role === 'owner' || role === 'admin'

/** This sign-in (an owner's or admin's) must pass a step-up before the administrative interface answers it. */
export function stepUpNeeded(ctx: AppContext, role: Role, sessionMfaAt: string | null): boolean {
  return isAdminRole(role) && !mfaOff(ctx) && !sessionMfaAt
}

/** Management (the administrative interface) by this caller: an owner or admin whose sign-in passed its step-up (or a
 * server where it is off). Data reach is policy/access.ts isStaff, never this. */
export function canManage(auth: { user: { role: Role }; session: { stepUpNeeded?: boolean } } | null | undefined): boolean {
  return !!auth && isAdminRole(auth.user.role) && !auth.session.stepUpNeeded
}

/** canManage for work done on behalf of a person outside an HTTP request (an AI turn, a connector): the person is an
 * active owner or admin now, and `sessionId` (the sign-in that asked) still exists and passed its step-up. No sign-in
 * (a scheduled run, a turn nobody asked from a sign-in): never. */
export function sessionCanManage(ctx: AppContext, userId: string, sessionId: string | null | undefined): boolean {
  if (!sessionId) return false
  const r = ctx.db.query("SELECT u.role, u.guest, u.status, u.deleted_at, s.mfa_at, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.user_id = ?")
    .get(sessionId, userId) as { role: Role; guest: number; status: string; deleted_at: string | null; mfa_at: string | null; expires_at: string } | null
  if (!r || r.guest || r.status !== 'active' || r.deleted_at || !isAdminRole(r.role) || Date.parse(r.expires_at) <= Date.now()) return false
  return mfaOff(ctx) || !!r.mfa_at
}

/** This person may set up and use step-up methods (an owner or admin, where the step-up is not off). */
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
  // the owners' and admins' text-message numbers (auth/sms.ts) too
  const sms = rekeySms(db, from, next)
  return { versions: [...versions, ...sms.versions], write: () => { for (const w of writes) db.query('UPDATE user_mfa SET secret_enc = ?, key_version = ? WHERE user_id = ?').run(w.enc, w.v, w.id); sms.write() } }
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

/** The person has a step-up method: a confirmed authenticator, Google that vouched for its own 2-Step Verification
 * (users.google_mfa_seen_at) while their Google login is still linked, or a confirmed text-message number (auth/sms.ts)
 * WHETHER OR NOT texts can be sent now: a paused SMS (the hosting service off, an older one, the server no longer
 * hosted) still counts, so its owner never falls back to trust on first use (they step up with a recovery code or
 * Google). Recovery codes alone are no method. */
export function methodsOf(db: Database, userId: string): { totp: boolean; google: boolean; sms: boolean; passkey: boolean } {
  const r = db.query(`SELECT (SELECT enabled_at FROM user_mfa WHERE user_id = u.id) AS totp, u.google_mfa_seen_at AS seen,
      EXISTS (SELECT 1 FROM login_identities l WHERE l.user_id = u.id AND l.provider = 'google') AS linked,
      EXISTS (SELECT 1 FROM mfa_sms s WHERE s.user_id = u.id AND s.verified_at IS NOT NULL) AS sms,
      EXISTS (SELECT 1 FROM user_webauthn w WHERE w.user_id = u.id) AS passkey FROM users u WHERE u.id = ?`)
    .get(userId) as { totp: string | null; seen: string | null; linked: number; sms: number; passkey: number } | null
  return { totp: !!r?.totp, google: !!r?.seen && !!r?.linked, sms: !!r?.sms, passkey: !!r?.passkey }
}
/** A passkey found suspect (its counter went back) still counts, as a paused number does (refused at every check until
 * removed), so its owner never falls back to trust on first use: a recovery code, another method or a reset. */
export const hasStepUpMethod = (db: Database, userId: string): boolean => { const m = methodsOf(db, userId); return m.totp || m.google || m.sms || m.passkey }
/** recovery codes not spent yet */
export const recoveryLeft = (db: Database, userId: string): number =>
  (db.query('SELECT COUNT(*) AS n FROM user_mfa_recovery WHERE user_id = ? AND used_at IS NULL').get(userId) as { n: number }).n

/** Me.session.stepUp of an owner or admin where the step-up is on: whether this sign-in passed it, the person's methods,
 * recovery codes left, a broken authenticator, and until when a lock holds (this sign-in's or the person's). */
export interface StepUpState {
  verified: boolean; totp: boolean; google: boolean; googleLinked: boolean; recoveryLeft: number; broken: boolean; lockedUntil: string | null
  /** the person has a passkey (auth/passkeys.ts; a suspect one included: it is refused at the check) */
  passkey: boolean
  /** one live passkey is synced by a password manager / can travel (a security key, a phone): auth/passkeys.ts passkeyReachOf */
  passkeySynced: boolean
  passkeyRoaming: boolean
  /** the confirmed text-message number's last 4 digits and whether texts are paused (auth/sms.ts), or null */
  sms: { last4: string; paused: boolean; broken?: true } | null
  /** a number may be added here now (a hosted server whose hosting service checks numbers by text), and from which
   * countries */
  smsAvailable: boolean
  smsCountries: string[]
}
export function stepUpState(ctx: AppContext, userId: string, sessionId: string, now: number): StepUpState {
  const m = methodsOf(ctx.db, userId)
  const s = ctx.db.query('SELECT mfa_at, step_up_locked_until FROM sessions WHERE id = ?').get(sessionId) as { mfa_at: string | null; step_up_locked_until: string | null } | null
  const linked = !!ctx.db.query("SELECT 1 FROM login_identities WHERE user_id = ? AND provider = 'google'").get(userId)
  const a = smsAvailability(ctx, now)
  const reach = m.passkey ? passkeyReachOf(ctx.db, userId) : { synced: false, roaming: false }
  return {
    verified: !!s?.mfa_at, totp: m.totp, google: m.google, passkey: m.passkey, passkeySynced: reach.synced, passkeyRoaming: reach.roaming, googleLinked: linked, recoveryLeft: recoveryLeft(ctx.db, userId), broken: mfaBroken(ctx, userId), lockedUntil: stepUpLockedUntil(ctx.db, userId, sessionId, now),
    sms: smsMethodOf(ctx, userId, now), smsAvailable: smsOffered(a), smsCountries: smsOffered(a) ? a.countries : [],
  }
}

/** Until when this sign-in's or this person's step-up is locked after wrong codes (the later one), or null. */
export function stepUpLockedUntil(db: Database, userId: string, sessionId: string, now: number): string | null {
  const r = db.query('SELECT (SELECT step_up_locked_until FROM sessions WHERE id = ?) AS s, (SELECT step_up_locked_until FROM users WHERE id = ?) AS u').get(sessionId, userId) as { s: string | null; u: string | null }
  const live = [r.s, r.u].filter((x): x is string => !!x && Date.parse(x) > now).sort()
  return live.at(-1) ?? null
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

/** Confirm a started enrolment with a code from the app: in force from now on. Ten new recovery codes (shown once) when
 * the person has none left yet (their first method); [] when they keep the ones they have (a first Google step-up made
 * them). */
export function confirmEnrolment(ctx: AppContext, userId: string, code: string, now: number): string[] | null {
  const r = rowOf(ctx.db, userId)
  if (!r || r.enabled_at) return null
  if (!spendTotp(ctx, r, code.trim(), now)) return null
  const codes = recoveryLeft(ctx.db, userId) > 0 ? [] : newRecoveryCodes()
  const at = new Date(now).toISOString()
  // only the secret the code was checked against: a new enrolment started meanwhile (another sign-in replaced the
  // unconfirmed secret) is not switched on by this code
  const done = ctx.db.transaction(() => {
    if (ctx.db.query('UPDATE user_mfa SET enabled_at = ? WHERE user_id = ? AND enabled_at IS NULL AND secret_enc = ?').run(at, userId, r.secret_enc).changes !== 1) return false
    if (codes.length) {
      ctx.db.query('DELETE FROM user_mfa_recovery WHERE user_id = ?').run(userId)
      for (const h of recoveryHashes(codes)) ctx.db.query('INSERT INTO user_mfa_recovery (user_id, code_hash) VALUES (?, ?)').run(userId, h)
    }
    return true
  }).immediate()
  return done ? codes : null
}

/** New recovery codes (Settings › Two-step verification) for a person with a method: the old ones are gone in the same
 * transaction, so a lost sheet stops working at once. null when the person has no method. */
export function renewRecoveryCodes(ctx: AppContext, userId: string): string[] | null {
  const codes = newRecoveryCodes()
  const done = ctx.db.transaction(() => {
    if (!hasStepUpMethod(ctx.db, userId)) return false
    ctx.db.query('DELETE FROM user_mfa_recovery WHERE user_id = ?').run(userId)
    for (const h of recoveryHashes(codes)) ctx.db.query('INSERT INTO user_mfa_recovery (user_id, code_hash) VALUES (?, ?)').run(userId, h)
    return true
  }).immediate()
  return done ? codes : null
}

/** A person's first method that is not an authenticator (a first Google step-up): ten recovery codes when they have
 * none left (shown once by the caller), else null (they keep theirs). */
export function ensureRecoveryCodes(ctx: AppContext, userId: string): string[] | null {
  const codes = newRecoveryCodes()
  const made = ctx.db.transaction(() => {
    if (recoveryLeft(ctx.db, userId) > 0) return false
    ctx.db.query('DELETE FROM user_mfa_recovery WHERE user_id = ?').run(userId)
    for (const h of recoveryHashes(codes)) ctx.db.query('INSERT INTO user_mfa_recovery (user_id, code_hash) VALUES (?, ?)').run(userId, h)
    return true
  }).immediate()
  return made ? codes : null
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
  const c = code.trim()
  const at = new Date(now).toISOString()
  /** in one transaction: the sign-in is still there, then `spend`, then the sign-in is verified */
  const finish = <K extends 'totp' | 'recovery'>(kind: K, spend: () => boolean): K | 'gone' | null => ctx.db.transaction(() => {
    if (sessionId && !ctx.db.query('SELECT 1 FROM sessions WHERE id = ? AND user_id = ?').get(sessionId, userId)) return 'gone' as const
    if (!spend()) return null
    if (sessionId) ctx.db.query('UPDATE sessions SET mfa_at = COALESCE(mfa_at, ?), mfa_checked_at = ?, mfa_recheck = 0 WHERE id = ?').run(at, at, sessionId)
    return kind
  }).immediate()
  if (/^\d{6}$/.test(c)) return r?.enabled_at ? finish('totp', () => spendTotp(ctx, r, c, now)) : null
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
 * The step-up of these people's sign-ins ends: every sign-in, Chrome panel and MCP connector anchor of theirs loses its
 * mfa_at, so the administrative interface asks again at once and the panels and connectors lose what they carried
 * (MCP mcp:admin: connectors/remote-mcp/oauth.ts adminScopeVerified). Called with every revoke of a trusted device
 * (forget, the owner's "End sign-ins", a role change, an authenticator reset) and by the sweeper for panel and anchor
 * rows whose step-up is older than TRUSTED_DEVICE_MS (expireCarriedStepUps).
 */
export function revokeStepUp(db: Database, userIds: readonly string[], keepSessionId?: string): number {
  let n = 0
  for (const id of userIds) {
    n += db.query('UPDATE sessions SET mfa_at = NULL, mfa_checked_at = NULL WHERE user_id = ? AND (mfa_at IS NOT NULL OR mfa_checked_at IS NOT NULL) AND id IS NOT ?').run(id, keepSessionId ?? null).changes
    // the Chrome links keep the step-up their pairing sign-in had, for the panel sessions they make (chrome/panel.ts)
    db.query('UPDATE chrome_links SET mfa_at = NULL WHERE user_id = ? AND mfa_at IS NOT NULL').run(id)
  }
  return n
}

/** A Chrome panel's and an MCP connector anchor's step-up (copied from the sign-in that linked or approved it) lasts at
 * most TRUSTED_DEVICE_MS: after that they carry none (auth/sweeper.ts). */
export function expireCarriedStepUps(db: Database, now: number): number {
  const before = new Date(now - TRUSTED_DEVICE_MS).toISOString()
  db.query('UPDATE chrome_links SET mfa_at = NULL WHERE mfa_at IS NOT NULL AND mfa_at <= ?').run(before)
  return db.query('UPDATE sessions SET mfa_at = NULL WHERE mfa_at IS NOT NULL AND mfa_at <= ? AND (connector = 1 OR chrome_link_id IS NOT NULL)').run(before).changes
}

/** Adding a way to confirm (a passkey, the authenticator) needs a step-up this recent, not just any stepped-up sign-in:
 * a sign-in left open for hours (or kept by a trusted device) can't quietly gain a new factor. */
export const STEP_UP_RECENT_MS = 10 * 60_000

/** This sign-in passed a step-up with a method (sessions.mfa_checked_at: a code, a passkey, a text, Google; never a
 * trusted device) within STEP_UP_RECENT_MS. Otherwise its step-up ends here and a trusted device can't renew it
 * (mfa_recheck), so the app asks for a check (Me.session.stepUp.verified false) and the add can go on after. */
export function recentStepUpOrEnd(db: Database, sessionId: string, now: number): boolean {
  const r = db.query('SELECT mfa_checked_at FROM sessions WHERE id = ?').get(sessionId) as { mfa_checked_at: string | null } | null
  if (r?.mfa_checked_at && now - Date.parse(r.mfa_checked_at) <= STEP_UP_RECENT_MS) return true
  db.query('UPDATE sessions SET mfa_at = NULL, mfa_recheck = 1 WHERE id = ?').run(sessionId)
  return false
}

/** A trusted device may step this sign-in up (not after recentStepUpOrEnd asked for a check). */
export const deviceMayStepUp = (db: Database, sessionId: string): boolean =>
  !(db.query('SELECT mfa_recheck FROM sessions WHERE id = ?').get(sessionId) as { mfa_recheck: number } | null)?.mfa_recheck

/** This sign-in passed a step-up: with a method (a check: also mfa_checked_at), or by a trusted device (`device`). */
export function markSessionVerified(db: Database, sessionId: string, now: number, o: { device?: boolean } = {}): void {
  const at = new Date(now).toISOString()
  if (o.device) db.query('UPDATE sessions SET mfa_at = ?, step_up_locked_until = NULL, mfa_failures = 0 WHERE id = ?').run(at, sessionId)
  else db.query('UPDATE sessions SET mfa_at = ?, mfa_checked_at = ?, mfa_recheck = 0, step_up_locked_until = NULL, mfa_failures = 0 WHERE id = ?').run(at, at, sessionId)
}

/** Who has a step-up method the owner can reset (Admin › Members "Reset two-step verification", resetMfa below): Google's
 * vouching, an authenticator app, any passkey (145_a, blocked ones too) or a verified text number (141_a). */
export function usersWithStepUpMethod(db: Database): string[] {
  return (db.query(`SELECT id FROM users WHERE google_mfa_seen_at IS NOT NULL
    OR id IN (SELECT user_id FROM user_mfa WHERE enabled_at IS NOT NULL)
    OR id IN (SELECT user_id FROM user_webauthn)
    OR id IN (SELECT user_id FROM mfa_sms WHERE verified_at IS NOT NULL) ORDER BY id`).all() as { id: string }[]).map((r) => r.id)
}

/** Remove every step-up method of the person (their authenticator, passkeys, text-message number, recovery codes, Google's vouching), their trusted
 * devices and the step-up of their sign-ins (an owner's reset, the server CLI after a lost phone). */
export function resetMfa(db: Database, userId: string): boolean {
  const n = db.query('DELETE FROM user_mfa WHERE user_id = ?').run(userId).changes
  // the text-message number too (a reset after a SIM swap removes the attacker's number) and its send rows
  const sms = deleteSms(db, userId) ? 1 : 0
  // the passkeys and their open challenges (auth/passkeys.ts)
  const passkeys = deletePasskeys(db, userId)
  const g = db.query('SELECT 1 FROM users WHERE id = ? AND google_mfa_seen_at IS NOT NULL').get(userId) ? 1 : 0
  db.query('UPDATE users SET google_mfa_seen_at = NULL, step_up_locked_until = NULL WHERE id = ?').run(userId)
  db.query('DELETE FROM user_mfa_recovery WHERE user_id = ?').run(userId)
  forgetTrustedDevices(db, userId)
  revokeStepUp(db, [userId])
  // the daily code counters too (every network): whoever filled them must not keep the person from enrolling again;
  // and the networks known from the old authenticator
  clearMfaCounters(db, userId)
  db.query('DELETE FROM mfa_code_nets WHERE user_id = ?').run(userId)
  return n + g + sms + passkeys > 0
}

// ---------------- trusted devices (migration 138_a) ----------------
/** how long a trusted device lasts: a fixed 30 days from the check that trusted it */
export const TRUSTED_DEVICE_MS = 30 * 24 * 3600_000
/** a trusted device's last use is written at most this often */
export const TRUSTED_DEVICE_RENEW_MS = 3600_000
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

/** Trust this device for TRUSTED_DEVICE_MS from the check (a fixed lifetime, never extended:
 * docs/decisions/20261213-admin-mfa-passkey-sms.md), recording `methodId`, the method that trusted it (methodIdOf:
 * removing that method ends the device): a new token (only its hash stored). The caller sets the cookie; only a step-up
 * with an authenticator code, a passkey, a text-message check or Google's 2-Step Verification calls it (never a
 * recovery code). */
export function trustDevice(db: Database, userId: string, device: { client: string; userAgent: string | null }, now: number, methodId: string): { id: string; token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('base64url')
  const id = crypto.randomUUID()
  const expiresAt = new Date(now + TRUSTED_DEVICE_MS).toISOString()
  db.query('INSERT INTO mfa_trusted_devices (id, user_id, token_hash, client, user_agent, created_at, expires_at, bound, method_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, userId, hashToken(token), device.client, device.userAgent ? device.userAgent.slice(0, 300) : null, new Date(now).toISOString(), expiresAt, deviceBoundV3(db, userId), storedMethodId(db, userId, methodId))
  // the person's expired rows go now (nothing else reads them)
  db.query('DELETE FROM mfa_trusted_devices WHERE user_id = ? AND expires_at <= ?').run(userId, new Date(now).toISOString())
  return { id, token, expiresAt }
}

/** The method a trusted device records (mfa_trusted_devices.method_id, 145_a). */
export type TrustMethod = { kind: 'totp' } | { kind: 'google' } | { kind: 'sms'; id: string } | { kind: 'passkey'; id: string }
/** 'totp', 'google', 'sms:<mfa_sms id>' or 'passkey:<user_webauthn id>' (a device row keeps 'totp:<enabled_at>':
 * storedMethodId) */
export const methodIdOf = (m: TrustMethod): string => m.kind === 'sms' || m.kind === 'passkey' ? `${m.kind}:${m.id}` : m.kind

/** The method id a device row keeps: the authenticator's is tied to its enrolment ('totp:<enabled_at>'), so an
 * authenticator reset and a new enrolment, by this build or any other, end the devices the old one trusted. */
function storedMethodId(db: Database, userId: string, methodId: string): string {
  if (methodId !== 'totp') return methodId
  const m = db.query('SELECT enabled_at FROM user_mfa WHERE user_id = ? AND enabled_at IS NOT NULL').get(userId) as { enabled_at: string } | null
  return `totp:${m?.enabled_at ?? ''}`
}

/** The devices one method trusted end (it was removed, changed or found suspect); the count. 'totp' means every
 * enrolment of the authenticator. */
export function forgetDevicesOf(db: Database, userId: string, methodId: string): number {
  if (methodId === 'totp') return db.query("DELETE FROM mfa_trusted_devices WHERE user_id = ? AND (method_id = 'totp' OR method_id LIKE 'totp:%')").run(userId).changes
  return db.query('DELETE FROM mfa_trusted_devices WHERE user_id = ? AND method_id = ?').run(userId, methodId).changes
}

/** The method a device recorded is still the person's (a passkey neither removed nor suspect, that confirmed number,
 * the authenticator, a linked Google login): a method removed by any path, this build's or another's, ends the devices
 * it trusted. */
function methodLive(db: Database, userId: string, methodId: string): boolean {
  const i = methodId.indexOf(':')
  const kind = i < 0 ? methodId : methodId.slice(0, i)
  const id = i < 0 ? '' : methodId.slice(i + 1)
  if (kind === 'passkey') return !!id && !!db.query('SELECT 1 FROM user_webauthn WHERE id = ? AND user_id = ? AND suspect_at IS NULL').get(id, userId)
  if (kind === 'sms') return !!id && !!db.query('SELECT 1 FROM mfa_sms WHERE id = ? AND user_id = ? AND verified_at IS NOT NULL').get(id, userId)
  // the authenticator enrolment that trusted the device (storedMethodId), not a later one
  if (kind === 'totp') return !!id && !!db.query('SELECT 1 FROM user_mfa WHERE user_id = ? AND enabled_at = ?').get(userId, id)
  if (kind === 'google') return !!db.query("SELECT 1 FROM login_identities WHERE user_id = ? AND provider = 'google'").get(userId)
  return false
}

/** What a device that records its method (145_a) is bound to: the person, their password hash and the linked Google
 * account. The method itself is checked by methodLive, so adding a method (a second passkey, a number) ends no device,
 * and removing one ends only the devices it trusted (plan section 7). */
function deviceBoundV3(db: Database, userId: string): string {
  const r = db.query("SELECT u.password_hash AS pw, (SELECT subject FROM login_identities l WHERE l.user_id = u.id AND l.provider = 'google') AS g FROM users u WHERE u.id = ?").get(userId) as { pw: string | null; g: string | null } | null
  return crypto.createHash('sha256').update(`trusted-device-v3\0${userId}\0${r?.pw ?? ''}\0${r?.g ?? ''}`).digest('hex')
}

/** A device row is still trusted: its binding holds and (a row that records its method) that method is still the
 * person's. A row without a binding never is. */
function deviceHolds(db: Database, userId: string, r: { bound: string | null; method_id: string | null }): boolean {
  if (!r.bound) return false
  if (!r.method_id) return safeEqual(r.bound, deviceBoundV2(db, userId))
  return safeEqual(r.bound, deviceBoundV3(db, userId)) && methodLive(db, userId, r.method_id)
}

/**
 * What a device trusted by an older build (method_id NULL) is bound to (migration 139_a): the person, their password
 * hash, when their authenticator was confirmed, the linked Google account and (141_a) the confirmed text-message
 * number's method id. A password change or reset, an authenticator reset or a new enrolment changes it, made by this
 * build or by any other, so the device stops being trusted. Kept so an upgrade keeps those devices until they expire.
 */
function deviceBoundV2(db: Database, userId: string): string {
  const r = db.query("SELECT u.password_hash AS pw, m.enabled_at AS en, (SELECT subject FROM login_identities l WHERE l.user_id = u.id AND l.provider = 'google') AS g FROM users u LEFT JOIN user_mfa m ON m.user_id = u.id WHERE u.id = ?").get(userId) as { pw: string | null; en: string | null; g: string | null } | null
  // the confirmed text-message number's method id, appended ONLY while one exists: a person without one keeps the
  // hash (and the devices) they had before SMS existed; adding, changing or removing the number ends the devices
  const sms = db.query('SELECT id FROM mfa_sms WHERE user_id = ? AND verified_at IS NOT NULL').get(userId) as { id: string } | null
  // the linked Google account too (review of #1094): linking another one ends every device trusted before
  return crypto.createHash('sha256').update(`trusted-device-v2\0${userId}\0${r?.pw ?? ''}\0${r?.en ?? ''}\0${r?.g ?? ''}${sms ? `\0sms:${sms.id}` : ''}`).digest('hex')
}

/** The live trusted device of this person the token names (its id), marked used; null for none, an expired one, one of
 * someone else, or one whose binding or method no longer holds (deviceHolds). */
export function useTrustedDevice(db: Database, userId: string, token: string, now: number): string | null {
  const at = new Date(now).toISOString()
  const r = db.query('SELECT id, bound, method_id FROM mfa_trusted_devices WHERE token_hash = ? AND user_id = ? AND expires_at > ?').get(hashToken(token), userId, at) as { id: string; bound: string | null; method_id: string | null } | null
  if (!r || !deviceHolds(db, userId, r)) return null
  db.query('UPDATE mfa_trusted_devices SET last_used_at = ? WHERE id = ?').run(at, r.id)
  return r.id
}

/** The live trusted device of this person the token names, its last use written at most once per
 * TRUSTED_DEVICE_RENEW_MS. Its end never moves: a device is trusted TRUSTED_DEVICE_MS from the check that trusted it
 * (fixed: docs/decisions/20261213-admin-mfa-passkey-sms.md supersedes the 12-05 sliding device). null: no such device
 * (expired, someone else's, its binding or method gone). */
export function renewTrustedDevice(db: Database, userId: string, token: string, now: number): { id: string } | null {
  const at = new Date(now).toISOString()
  const r = db.query('SELECT id, bound, method_id, last_used_at FROM mfa_trusted_devices WHERE token_hash = ? AND user_id = ? AND expires_at > ?').get(hashToken(token), userId, at) as { id: string; bound: string | null; method_id: string | null; last_used_at: string | null } | null
  if (!r || !deviceHolds(db, userId, r)) return null
  if (!r.last_used_at || now - Date.parse(r.last_used_at) >= TRUSTED_DEVICE_RENEW_MS) db.query('UPDATE mfa_trusted_devices SET last_used_at = ? WHERE id = ?').run(at, r.id)
  return { id: r.id }
}

/** A live trusted device of this person (read only: no last use written). */
export function trustedDeviceLive(db: Database, userId: string, token: string, now: number): boolean {
  const r = db.query('SELECT bound, method_id FROM mfa_trusted_devices WHERE token_hash = ? AND user_id = ? AND expires_at > ?').get(hashToken(token), userId, new Date(now).toISOString()) as { bound: string | null; method_id: string | null } | null
  return !!r && deviceHolds(db, userId, r)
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
