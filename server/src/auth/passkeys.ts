// Passkeys (WebAuthn) as the first step-up method of owners and admins (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md
// section 4, docs/decisions/20261213-admin-mfa-passkey-sms.md; migration 145_a). Touch ID, Face ID, Windows Hello, a
// phone (hybrid, a QR code) or a security key. Verified with @simplewebauthn/server; the web app calls the browser's
// own navigator.credentials (no client library).
//
// - Relying party: the host of the team page that asked (its Origin, which the CSRF check already holds to this server
//   or one of its public origins: http/middleware.ts originAllowed), e.g. acme.trina.app, never a parent domain, so one
//   team's passkey is never asked for by another team's server. An address (IP) cannot be a relying party, and a page
//   that is no secure context cannot use WebAuthn: there passkeys are not offered (passkeyPage null). Plain http only
//   for localhost names (a developer's own server).
// - Registration: user verification required, resident key preferred, attestation none, ES256 and RS256, the person's
//   passkeys for this host excluded. user.id: a random 32-byte handle of the person (users.webauthn_handle), never
//   their user id.
// - Assertion: allowCredentials = the person's passkeys for this host (we know who is signed in: no discoverable
//   sign-in), user verification required. The challenge: 32 random bytes, one per sign-in and purpose (a new start
//   replaces it), 5 minutes, deleted when it is used (replay refused), checked against the sign-in, the person and the
//   page's origin. Origin, rpIdHash, UP, UV and the signature are checked by the library; the credential must be the
//   signed-in person's (and its user handle theirs); the SIGN COUNTER is checked here: one that does not go up while
//   either is non-zero marks the passkey suspect (a cloned key), refuses it and the caller tells the person and owners.
// - A suspect passkey still counts as the person's method (auth/mfa.ts methodsOf), so they never fall back to trust on
//   first use; it is refused at every check until removed, and the devices it trusted end (mfa.ts methodLive).
// - The phone app (plan PR 6): Android's WebView asks for the passkey on the app's behalf, so its answers carry the app's
//   origin (`android:apk-key-hash:<signing certificate>`), not the page's. Exactly our app's origins
//   (shared/src/app-links.ts androidAppOrigins, the certificates the team's assetlinks.json names) are accepted next to
//   the page's; the rp id, the challenge (this sign-in, this page) and the rest are checked as for the page. The
//   iPhone's WKWebView answers with the page's origin.
//   That origin names no page, so the rp id must be the asking page's host: the WebView enforces that itself (a page
//   asking for another host's rp id gets SecurityError before any system sheet; walked on the Android test phone,
//   2026-12-14, team A's page asking get and create for team B's host, both serving our assetlinks). Chromium would
//   still accept another host listed in the rp's /.well-known/webauthn (Related Origin Requests), so the team server
//   answers 404 there (routes/app-links.ts): no other team's page can ever borrow this team's rp id.
// - Removing a passkey, mfa-reset, becoming a member and deleting the account remove the person's rows.
// A leaf of auth/mfa.ts (it imports nothing from there).
import crypto from 'node:crypto'
import net from 'node:net'
import type { Database } from 'bun:sqlite'
import { androidAppOrigins } from '@mycel/shared/app-links'
import type {
  AuthenticationResponseJSON, AuthenticatorTransport, PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON,
} from '@simplewebauthn/server'

/** The WebAuthn library, loaded on first use. Its certificate code (@peculiar/x509, tsyringe) needs the Reflect
 * metadata polyfill before it is evaluated, which a bundle (scripts/build-bundle.ts) does not guarantee for a static
 * import: the polyfill goes first here, and nothing else (the account CLI, a server that never sees a passkey) loads
 * either. */
let lib: Promise<typeof import('@simplewebauthn/server')> | null = null
/** The WebAuthn library could not be loaded (a broken install): passkeys are unavailable here, the next call tries again. */
export class PasskeyLibraryError extends Error {}
const webauthn = () => (lib ??= import('reflect-metadata').then(() => import('@simplewebauthn/server')).catch((e: unknown) => {
  lib = null
  throw new PasskeyLibraryError(e instanceof Error ? e.message : String(e))
}))

/** a challenge is good this long */
export const PASSKEY_CHALLENGE_MS = 5 * 60_000
/** at most this many passkeys per person (each is a row and an allowCredentials entry) */
export const PASSKEYS_MAX = 20
/** ES256 and RS256 */
export const PASSKEY_ALGORITHMS = [-7, -257]
const TRANSPORTS = new Set(['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb'])

/** The page a passkey is made or checked on: its origin and the relying party id (its host name). */
export interface PasskeyPage { origin: string; rpId: string }

/**
 * The page this request came from, when it can use a passkey: `origin` is the request's Origin header, which the caller
 * has checked is this server's own or one of its public origins (the CSRF middleware refuses any other on a POST).
 * null: no Origin, or a page that cannot have a relying party (an IP address, plain http other than a localhost name).
 */
export function passkeyPage(origin: string | null | undefined): PasskeyPage | null {
  if (!origin || origin === 'null') return null
  let u: URL
  try { u = new URL(origin) } catch { return null }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host || net.isIP(host)) return null
  const localName = host === 'localhost' || host.endsWith('.localhost')
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && localName)) return null
  return { origin: u.origin, rpId: host }
}

/** The origins an answer may carry for a challenge made on `page`: the page's own, and our phone app's on Android. */
export const passkeyOrigins = (page: string): string[] => [page, ...androidAppOrigins()]

const b64u = (buf: Uint8Array): string => Buffer.from(buf).toString('base64url')
const iso = (ms: number) => new Date(ms).toISOString()

/** The person's passkey user handle (users.webauthn_handle), made on first use: 32 random bytes. */
export function userHandleOf(db: Database, userId: string): string {
  const r = db.query('SELECT webauthn_handle FROM users WHERE id = ?').get(userId) as { webauthn_handle: string | null } | null
  if (r?.webauthn_handle) return r.webauthn_handle
  const h = b64u(crypto.randomBytes(32))
  db.query('UPDATE users SET webauthn_handle = ? WHERE id = ? AND webauthn_handle IS NULL').run(h, userId)
  return (db.query('SELECT webauthn_handle FROM users WHERE id = ?').get(userId) as { webauthn_handle: string }).webauthn_handle
}

export interface PasskeyRow {
  id: string; user_id: string; credential_id: string; public_key: string; rp_id: string; sign_count: number
  transports: string | null; aaguid: string | null; backed_up: number; name: string; created_at: string
  last_used_at: string | null; suspect_at: string | null
}
const COLS = 'id, user_id, credential_id, public_key, rp_id, sign_count, transports, aaguid, backed_up, name, created_at, last_used_at, suspect_at'

/** The person's passkeys, oldest first. */
export const passkeysOf = (db: Database, userId: string): PasskeyRow[] =>
  db.query(`SELECT ${COLS} FROM user_webauthn WHERE user_id = ? ORDER BY created_at, id`).all(userId) as PasskeyRow[]

/** What Settings shows of a passkey: never its credential id or key. */
export interface PasskeyInfo { id: string; name: string; createdAt: string; lastUsedAt: string | null; synced: boolean; suspect: boolean; here: boolean }
export const passkeyInfo = (r: PasskeyRow, rpId: string | null): PasskeyInfo =>
  ({ id: r.id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at, synced: !!r.backed_up, suspect: !!r.suspect_at, here: r.rp_id === rpId })

const transportsOf = (r: PasskeyRow): AuthenticatorTransport[] | undefined => {
  try {
    const t = JSON.parse(r.transports ?? 'null')
    return Array.isArray(t) ? t.filter((x): x is AuthenticatorTransport => typeof x === 'string' && TRANSPORTS.has(x)) : undefined
  } catch { return undefined }
}

/**
 * Where the person's live passkeys (suspect ones left out) can answer, for Me.session.stepUp.methods: `synced`, one is
 * kept by a password manager (iCloud Keychain, Google Password Manager: other devices of the person have it too);
 * `roaming`, one can come to any computer (a security key: usb, nfc or ble, or no transports known; `hybrid` alone is
 * no sign, a device-bound Touch ID or Windows Hello passkey may list it).
 * Neither: every passkey is bound to the one authenticator that made it (Touch ID in the desktop app or in a browser
 * profile, Windows Hello), so a browser or app that did not make it holds none, and the step-up screen opens on the next
 * way instead of a system sheet that can only say "no passkey here" (docs/AGENTS/plan/20261215-1303-desktop-passkey-stepup.md).
 */
export function passkeyReachOf(db: Database, userId: string): { synced: boolean; roaming: boolean } {
  const live = passkeysOf(db, userId).filter((r) => !r.suspect_at)
  return {
    synced: live.some((r) => !!r.backed_up),
    roaming: live.some((r) => { const t = transportsOf(r); return !t?.length || t.some((x) => x === 'usb' || x === 'nfc' || x === 'ble') }),
  }
}

type Purpose = 'register' | 'assert'
/** A new challenge for this sign-in and purpose (the one before it ends). */
function newChallenge(db: Database, o: { userId: string; sessionId: string; purpose: Purpose; page: PasskeyPage; now: number }): string {
  const challenge = b64u(crypto.randomBytes(32))
  db.transaction(() => {
    db.query('DELETE FROM webauthn_challenges WHERE (session_id = ? AND purpose = ?) OR expires_at <= ?').run(o.sessionId, o.purpose, iso(o.now))
    db.query('INSERT INTO webauthn_challenges (id, user_id, session_id, purpose, challenge, origin, rp_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), o.userId, o.sessionId, o.purpose, challenge, o.page.origin, o.page.rpId, iso(o.now + PASSKEY_CHALLENGE_MS), iso(o.now))
  })()
  return challenge
}

/** This sign-in's live challenge for the purpose, spent now (deleted whether or not the answer is right: one try per
 * challenge), only for this person and the page it was made for; null: none, expired, someone else's, another page. */
function takeChallenge(db: Database, o: { userId: string; sessionId: string; purpose: Purpose; origin: string | null; now: number }): { challenge: string; origin: string; rp_id: string } | null {
  const r = db.query('DELETE FROM webauthn_challenges WHERE session_id = ? AND purpose = ? RETURNING user_id, challenge, origin, rp_id, expires_at')
    .get(o.sessionId, o.purpose) as { user_id: string; challenge: string; origin: string; rp_id: string; expires_at: string } | null
  if (!r || r.user_id !== o.userId || Date.parse(r.expires_at) <= o.now || !o.origin || r.origin !== o.origin) return null
  return r
}

/** The options for navigator.credentials.create: a new passkey of this person for this page. null: they have
 * PASSKEYS_MAX already. */
export async function startPasskeyRegistration(db: Database, o: { userId: string; sessionId: string; page: PasskeyPage; rpName: string; userName: string; displayName: string; now: number }): Promise<PublicKeyCredentialCreationOptionsJSON | null> {
  const mine = passkeysOf(db, o.userId)
  if (mine.length >= PASSKEYS_MAX) return null
  const challenge = newChallenge(db, { ...o, purpose: 'register' })
  return (await webauthn()).generateRegistrationOptions({
    rpName: o.rpName.slice(0, 64) || o.page.rpId, rpID: o.page.rpId,
    userName: o.userName.slice(0, 64), userDisplayName: o.displayName.slice(0, 64), userID: Buffer.from(userHandleOf(db, o.userId), 'base64url'),
    challenge: Buffer.from(challenge, 'base64url'), timeout: PASSKEY_CHALLENGE_MS, attestationType: 'none',
    excludeCredentials: mine.filter((r) => r.rp_id === o.page.rpId).map((r) => ({ id: r.credential_id, transports: transportsOf(r) })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    supportedAlgorithmIDs: PASSKEY_ALGORITHMS,
  })
}

/** Known passkey providers by AAGUID (what Settings names when the page gave no device name). */
const PROVIDERS: Record<string, string> = {
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'iCloud Keychain',
  'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': 'iCloud Keychain',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google Password Manager',
  'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome on Mac',
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
  '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello',
  '53414d53-554e-4700-0000-000000000000': 'Samsung Pass',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
}
/** The name a new passkey gets: the provider (from its AAGUID) and the device the page named ("Chrome on macOS"), or
 * either, or "Passkey". */
export function passkeyName(aaguid: string | null | undefined, device: string | null | undefined): string {
  const provider = aaguid ? PROVIDERS[aaguid.toLowerCase()] : undefined
  const d = (device ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60)
  return (provider && d ? `${d} · ${provider}` : provider || d || 'Passkey').slice(0, 80)
}

export type RegisterResult = { result: 'ok'; row: PasskeyRow } | { result: 'failed' } | { result: 'gone' }

/** Check the browser's answer to startPasskeyRegistration and keep the passkey. 'failed': the challenge is not this
 * sign-in's live one for this page, the answer does not verify (origin, host, user verification, algorithm), or the
 * credential is kept already; 'gone': the sign-in ended meanwhile. */
export async function finishPasskeyRegistration(db: Database, o: { userId: string; sessionId: string; origin: string | null; response: RegistrationResponseJSON; device?: string | null; now: number }): Promise<RegisterResult> {
  const ch = takeChallenge(db, { ...o, purpose: 'register' })
  if (!ch) return { result: 'failed' }
  let info
  try {
    const v = await (await webauthn()).verifyRegistrationResponse({
      response: o.response, expectedChallenge: ch.challenge, expectedOrigin: passkeyOrigins(ch.origin), expectedRPID: ch.rp_id,
      requireUserPresence: true, requireUserVerification: true, supportedAlgorithmIDs: PASSKEY_ALGORITHMS,
    })
    if (!v.verified) return { result: 'failed' }
    info = v.registrationInfo
  } catch { return { result: 'failed' } }
  const transports = (o.response.response.transports ?? []).filter((t) => TRANSPORTS.has(t))
  const row: PasskeyRow = {
    id: crypto.randomUUID(), user_id: o.userId, credential_id: info.credential.id, public_key: b64u(info.credential.publicKey), rp_id: ch.rp_id,
    sign_count: info.credential.counter, transports: transports.length ? JSON.stringify(transports) : null, aaguid: info.aaguid || null,
    backed_up: info.credentialBackedUp ? 1 : 0, name: passkeyName(info.aaguid, o.device), created_at: iso(o.now), last_used_at: iso(o.now), suspect_at: null,
  }
  return db.transaction((): RegisterResult => {
    if (!db.query('SELECT 1 FROM sessions WHERE id = ? AND user_id = ?').get(o.sessionId, o.userId)) return { result: 'gone' }
    if (db.query('SELECT 1 FROM user_webauthn WHERE credential_id = ?').get(row.credential_id)) return { result: 'failed' }
    if ((db.query('SELECT COUNT(*) AS n FROM user_webauthn WHERE user_id = ?').get(o.userId) as { n: number }).n >= PASSKEYS_MAX) return { result: 'failed' }
    db.query(`INSERT INTO user_webauthn (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(row.id, row.user_id, row.credential_id, row.public_key, row.rp_id, row.sign_count, row.transports, row.aaguid, row.backed_up, row.name, row.created_at, row.last_used_at, row.suspect_at)
    return { result: 'ok', row }
  }).immediate()
}

/** The options for navigator.credentials.get: the person's passkeys made for this page's host. null: none here (their
 * passkeys were made on another address of the team, or every one is suspect). */
export async function startPasskeyCheck(db: Database, o: { userId: string; sessionId: string; page: PasskeyPage; now: number }): Promise<PublicKeyCredentialRequestOptionsJSON | null> {
  const here = passkeysOf(db, o.userId).filter((r) => r.rp_id === o.page.rpId && !r.suspect_at)
  if (!here.length) return null
  const challenge = newChallenge(db, { ...o, purpose: 'assert' })
  return (await webauthn()).generateAuthenticationOptions({
    rpID: o.page.rpId, challenge: Buffer.from(challenge, 'base64url'), timeout: PASSKEY_CHALLENGE_MS, userVerification: 'required',
    allowCredentials: here.map((r) => ({ id: r.credential_id, transports: transportsOf(r) })),
  })
}

export type CheckResult = { result: 'ok'; row: PasskeyRow } | { result: 'failed' } | { result: 'suspect'; row: PasskeyRow } | { result: 'gone' }

/**
 * Check the browser's answer to startPasskeyCheck. 'ok': the sign-in is stepped up (sessions.mfa_at, in the same
 * transaction as the counter, only while the sign-in still exists), the counter and last use written. 'failed': no live
 * challenge of this sign-in for this page, a credential that is not this person's (or not for this host), a user handle
 * of someone else, or an answer that does not verify (origin, host, UP, UV, signature). 'suspect': the counter did not go
 * up (both non-zero): the passkey is marked and refused from now on.
 */
export async function finishPasskeyCheck(db: Database, o: { userId: string; sessionId: string; origin: string | null; response: AuthenticationResponseJSON; now: number }): Promise<CheckResult> {
  const ch = takeChallenge(db, { ...o, purpose: 'assert' })
  if (!ch) return { result: 'failed' }
  const row = db.query(`SELECT ${COLS} FROM user_webauthn WHERE credential_id = ? AND user_id = ?`).get(o.response.id, o.userId) as PasskeyRow | null
  if (!row || row.suspect_at || row.rp_id !== ch.rp_id) return { result: 'failed' }
  if (o.response.response.userHandle && o.response.response.userHandle !== userHandleOf(db, o.userId)) return { result: 'failed' }
  let info
  try {
    // counter 0 to the library: the counter is checked below, so a cloned key is told apart from a wrong answer
    const v = await (await webauthn()).verifyAuthenticationResponse({
      response: o.response, expectedChallenge: ch.challenge, expectedOrigin: passkeyOrigins(ch.origin), expectedRPID: ch.rp_id, requireUserVerification: true,
      credential: { id: row.credential_id, publicKey: Buffer.from(row.public_key, 'base64url'), counter: 0, transports: transportsOf(row) },
    })
    if (!v.verified || !v.authenticationInfo.userVerified) return { result: 'failed' }
    info = v.authenticationInfo
  } catch { return { result: 'failed' } }
  const at = iso(o.now)
  if ((info.newCounter > 0 || row.sign_count > 0) && info.newCounter <= row.sign_count) {
    db.query('UPDATE user_webauthn SET suspect_at = ? WHERE id = ? AND suspect_at IS NULL').run(at, row.id)
    return { result: 'suspect', row }
  }
  return db.transaction((): CheckResult => {
    if (!db.query('SELECT 1 FROM sessions WHERE id = ? AND user_id = ?').get(o.sessionId, o.userId)) return { result: 'gone' }
    // the counter only goes up (two answers at once with the same counter: one wins, the other is refused)
    const ok = db.query('UPDATE user_webauthn SET sign_count = ?, last_used_at = ?, backed_up = ? WHERE id = ? AND suspect_at IS NULL AND (sign_count < ? OR (sign_count = 0 AND ? = 0))')
      .run(info.newCounter, at, info.credentialBackedUp ? 1 : 0, row.id, info.newCounter, info.newCounter).changes === 1
    if (!ok) return { result: 'failed' }
    db.query('UPDATE sessions SET mfa_at = ?, mfa_checked_at = ?, mfa_recheck = 0, step_up_locked_until = NULL, mfa_failures = 0 WHERE id = ?').run(at, at, o.sessionId)
    return { result: 'ok', row }
  }).immediate()
}

/** Remove one of the person's passkeys; its row (for the audit's name), or null when it is not theirs. */
export function removePasskey(db: Database, userId: string, id: string): PasskeyRow | null {
  return db.query(`DELETE FROM user_webauthn WHERE id = ? AND user_id = ? RETURNING ${COLS}`).get(id, userId) as PasskeyRow | null
}

/** Every passkey of the person and their open challenges go (mfa-reset, becoming a member); the count of passkeys. */
export function deletePasskeys(db: Database, userId: string): number {
  db.query('DELETE FROM webauthn_challenges WHERE user_id = ?').run(userId)
  return db.query('DELETE FROM user_webauthn WHERE user_id = ?').run(userId).changes
}

/** Challenges past their 5 minutes (auth/sweeper.ts). */
export function sweepPasskeyChallenges(db: Database, now: number): number {
  return db.query('DELETE FROM webauthn_challenges WHERE expires_at <= ?').run(iso(now)).changes
}
