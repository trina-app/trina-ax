// A text message (SMS) as a step-up method for owners and admins on HOSTED servers
// (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 6, docs/decisions/20261213-admin-mfa-passkey-sms.md;
// first built in docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md, migration 141_a).
//
// - Offered only where this server is hosted (system/deployment.ts isHosted) and the hosting service says phone checks
//   are on (`available` answers `on` and a `phoneCheck` page at PHONE_CHECK_ORIGIN, cached SMS_AVAILABLE_CACHE_MS), for
//   a number from one of its countries. A self-installed server never offers it and never calls the hosting service:
//   enrol and send answer 404 sms_unavailable.
// - Google sends and checks the code, on the hosting service's phone-check page (Firebase phone verification); this
//   server never makes, sends or sees a code. It signs a TICKET (startSmsCheck) with the relay team key, the key of
//   every call to the hosting service (shared/src/cloud-protocol/sms.ts "The phone check"): the team origin, a random
//   single-use nonce, a hash of this sign-in, the number, the purpose, the language and a 5-minute expiry. The team page
//   frames the page and hands it the ticket by postMessage; when the frame says done, the page tells this server, which
//   asks the hosting service for the result of that nonce (once: finishSmsCheck), checks it was issued to this sign-in,
//   for this purpose and number, and compares the number's keyed hash.
// - A check counts only for its purpose and the sign-in that started it, and only the person's newest live one: a new
//   check ends the earlier ones. A step-up check steps up that sign-in; an enrol check only confirms the number it was
//   for. The rows of mfa_sms_codes are the checks now (code_hash holds the nonce's hash; no code is kept anywhere here).
// - Checks per person: SMS_PER_MINUTE, SMS_PER_HOUR, SMS_PER_DAY (every started check counts). Google's and the hosting
//   service's limits (region allow list, reCAPTCHA, the daily cap and the budget switch) are the real guards on cost.
// - The number: E.164, sealed with the server's credentials key (credentials/vault.ts, kind "sms", bound to the person),
//   shown only as its last 4 digits, never logged or audited (the audit has the country). It goes in the ticket, which
//   the person's own browser reads (Google needs the number there anyway). A paused SMS (the hosting service off, an
//   older one, or the server not hosted any more) still counts as the person's method (auth/mfa.ts methodsOf), so
//   nobody falls back to trust on first use; they use a recovery code or another way.
// - Removing it, mfa-reset, becoming a member and deleting the account remove the person's rows of both tables.
import crypto, { type KeyObject } from 'node:crypto'
import type { Database } from 'bun:sqlite'
import {
  parsePhoneCheckResultAnswer, parseSmsAvailableAnswer, parseSmsError, PHONE_CHECK_RESULT_TTL_MS, PHONE_CHECK_TICKET_MAX_CHARS,
  PHONE_CHECK_TICKET_TTL_MS, phoneCheckFrameUrl, phoneCheckTicketSigningString, SMS_AVAILABLE_CACHE_MS, SMS_LOCALES,
  SMS_MAX_BODY_BYTES, SMS_PATHS, smsSigningString, type PhoneCheckTicket, type SmsLocale, type SmsPath, type SmsPurpose,
} from '@mycel/shared/cloud-protocol/sms'
import { onlyCountryOf, phoneE164 } from '@mycel/shared/phone-countries'
import { PHONE_CHECK_ORIGIN } from '@mycel/shared/service-hosts'
import { driveBrokerAuthorization } from '@mycel/shared/cloud-protocol/drive-broker'
import type { AppContext } from '../context'
import { Vault } from '../credentials/vault'
import { resolveLayout } from '../system/layout'
import { isHosted } from '../system/deployment'
import { brokerOrigin } from '../integrations/google-drive/broker'
import { loadOrCreateKey } from '../relay-client/registration'
import { safeEqual } from './passwords'

/** 3, not 1: each opened frame is a check, and a fresh one after an expired ticket (or a reload) must not hit the limit */
export const SMS_PER_MINUTE = 3
export const SMS_PER_HOUR = 5
export const SMS_PER_DAY = 10
/** a number not confirmed within this long is dropped */
export const SMS_PENDING_MS = 15 * 60_000
/** check rows (no number, no code) are kept this long */
export const SMS_KEEP_MS = 30 * 24 * 3600_000

export interface SmsGateway {
  origin: string
  identity: () => { key: KeyObject; publicKey: string }
  fetch?: typeof fetch
  now?: () => number
}

/** `on`: the hosting service checks numbers now AND names a phone-check page at PHONE_CHECK_ORIGIN (an older one without
 * the phone check, or a page anywhere else: paused) */
interface Avail { on: boolean; countries: string[]; phoneCheck: string | null; at: number }
interface State { gateway?: SmsGateway | null; avail: Avail | null; refreshing: Promise<Avail> | null }
const states = new WeakMap<AppContext, State>()
const stateOf = (ctx: AppContext): State => {
  let s = states.get(ctx)
  if (!s) states.set(ctx, s = { avail: null, refreshing: null })
  return s
}

/** tests: talk to this gateway (a fake hosting service) instead of the environment's; null = none. Still hosted only. */
export function setSmsGateway(ctx: AppContext, gateway: SmsGateway | null): void {
  const s = stateOf(ctx)
  s.gateway = gateway
  s.avail = null
  s.refreshing = null
}

/** Where this server asks for texts, or null: not hosted, or no control plane origin. */
export function smsGatewayOf(ctx: AppContext, env: Record<string, string | undefined> = process.env): SmsGateway | null {
  if (!isHosted(ctx.config)) return null
  const s = stateOf(ctx)
  if (s.gateway !== undefined) return s.gateway
  const origin = brokerOrigin(env, true)
  if (!origin) return null
  return { origin, identity: () => { const { key, publicKey } = loadOrCreateKey(ctx.config.dataDir); return { key, publicKey } } }
}

/** One signed call: the HTTP status and the parsed JSON (null when none). Status 0: no answer. Never logs a body. */
async function call(g: SmsGateway, path: SmsPath, body: unknown): Promise<{ status: number; json: unknown }> {
  const text = JSON.stringify(body)
  if (Buffer.byteLength(text) > SMS_MAX_BODY_BYTES) return { status: 0, json: null }
  let id: ReturnType<SmsGateway['identity']>
  try { id = g.identity() } catch { return { status: 0, json: null } }
  const bodyHash = crypto.createHash('sha256').update(text).digest('hex')
  for (let attempt = 0; ; attempt++) {
    const ts = (g.now ?? Date.now)(), nonce = crypto.randomBytes(18).toString('base64url')
    const sig = crypto.sign(null, Buffer.from(smsSigningString(path, ts, nonce, bodyHash), 'utf8'), id.key).toString('base64')
    let r: Response
    try {
      r = await (g.fetch ?? fetch)(g.origin + path, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
        headers: { 'content-type': 'application/json', authorization: driveBrokerAuthorization(id.publicKey, ts, nonce, sig) }, body: text,
      })
    } catch { return { status: 0, json: null } }
    let json: unknown = null
    try { const raw = await r.text(); json = raw.length <= 65_536 ? JSON.parse(raw) : null } catch { json = null }
    // a clock step or a nonce seen: once more at once, with a new time and nonce (the send's id keeps it idempotent)
    if (r.status === 401 && attempt === 0) continue
    return { status: r.status, json }
  }
}

const OFF: Omit<Avail, 'at'> = { on: false, countries: [], phoneCheck: null }

/** the phone-check page an `available` answer names, when it is at PHONE_CHECK_ORIGIN (the only origin the app's frame
 * rules let in), else null */
function phoneCheckPage(a: { phoneCheck?: { url: string } }): string | null {
  const url = a.phoneCheck?.url
  if (!url || !PHONE_CHECK_ORIGIN) return null
  try { return new URL(url).origin === PHONE_CHECK_ORIGIN ? url : null } catch { return null }
}

/** Ask the hosting service whether it sends texts now (and to which countries); cached SMS_AVAILABLE_CACHE_MS. A 404 (an
 * older hosting service), any error or no answer: off, cached for a shorter while so it is asked again soon. */
export function refreshSmsAvailability(ctx: AppContext, now = Date.now()): Promise<Avail> {
  const s = stateOf(ctx)
  if (s.refreshing) return s.refreshing
  const g = smsGatewayOf(ctx)
  if (!g) return Promise.resolve(s.avail = { ...OFF, at: now })
  const p = (async (): Promise<Avail> => {
    const r = await call(g, SMS_PATHS.available, { v: 1 })
    const a = r.status === 200 ? parseSmsAvailableAnswer(r.json) : null
    const page = a ? phoneCheckPage(a) : null
    // an error is asked again sooner (half the cache time)
    return s.avail = a ? { on: a.on && !!page, countries: a.countries, phoneCheck: page, at: now } : { ...OFF, at: now - SMS_AVAILABLE_CACHE_MS / 2 }
  })().finally(() => { if (s.refreshing === p) s.refreshing = null })
  s.refreshing = p
  return p
}

export type SmsAvailability = Omit<Avail, 'at'>
const view = (a: Avail): SmsAvailability => ({ on: a.on, countries: a.countries, phoneCheck: a.phoneCheck })

/** The cached answer now (a stale or missing one is asked for again in the background; until it comes: off). */
export function smsAvailability(ctx: AppContext, now = Date.now()): SmsAvailability {
  if (!isHosted(ctx.config)) return OFF
  const s = stateOf(ctx)
  if (!s.avail || now - s.avail.at >= SMS_AVAILABLE_CACHE_MS) void refreshSmsAvailability(ctx, now).catch(() => {})
  return s.avail ? view(s.avail) : OFF
}

/** The cached answer, asked for first when there is none or it is stale (enrol and send wait for it). */
export async function smsAvailabilityNow(ctx: AppContext, now = Date.now()): Promise<SmsAvailability> {
  if (!isHosted(ctx.config)) return OFF
  const s = stateOf(ctx)
  if (!s.avail || now - s.avail.at >= SMS_AVAILABLE_CACHE_MS) await refreshSmsAvailability(ctx, now)
  return s.avail ? view(s.avail) : OFF
}

/** New numbers may be added here now: hosted, phone checks on, and at least one country. Which numbers is
 * `countries` (every region the hosting service's Firebase project allows, owner 2026-12-13). */
export const smsOffered = (a: { on: boolean; countries: string[] }): boolean => a.on && a.countries.length > 0

// ---------------- the number ----------------
const vaults = new WeakMap<AppContext, Vault>()
function vaultOf(ctx: AppContext): Vault {
  let v = vaults.get(ctx)
  if (!v) { v = new Vault(resolveLayout(ctx.config).secretsDir); vaults.set(ctx, v) }
  return v
}
export const SMS_VAULT_KIND = 'sms'

/** A number as typed for the picked country (ISO 3166-1 alpha-2) as E.164 with that country; without a pick, a number
 * in international form (+…) whose calling code names one country only. null: not a number we can read. Whether texts
 * go to that country is `available.countries` (the route's check), and whether the number exists is Google's. */
export function normalPhone(raw: string, country?: string): { e164: string; country: string } | null {
  if (country) {
    const e164 = phoneE164(raw, country)
    return e164 ? { e164, country } : null
  }
  const s = raw.replace(/[\s().\-\u00a0]/g, '').replace(/^00/, '+')
  if (!s.startsWith('+')) return null
  const only = onlyCountryOf(s)
  const e164 = only ? phoneE164(s, only) : null
  return e164 && only ? { e164, country: only } : null
}

export interface SmsRow { id: string; user_id: string; phone_enc: string; key_version: number; last4: string; country: string; consent_at: string; verified_at: string | null; created_at: string }
/** the person's confirmed number, or null */
export const verifiedSms = (db: Database, userId: string): SmsRow | null =>
  db.query('SELECT * FROM mfa_sms WHERE user_id = ? AND verified_at IS NOT NULL').get(userId) as SmsRow | null
/** the number the person is confirming now (not older than SMS_PENDING_MS), or null */
export const pendingSms = (db: Database, userId: string, now: number): SmsRow | null =>
  db.query('SELECT * FROM mfa_sms WHERE user_id = ? AND verified_at IS NULL AND created_at > ?').get(userId, new Date(now - SMS_PENDING_MS).toISOString()) as SmsRow | null

function phoneOf(ctx: AppContext, r: SmsRow): string {
  return vaultOf(ctx).decrypt(r.user_id, SMS_VAULT_KIND, r.phone_enc, r.key_version) as string
}

/** Start confirming a number: it replaces a number being confirmed (never the confirmed one, which stays in force until
 * the new one is confirmed). */
export function startSmsEnrolment(ctx: AppContext, userId: string, phone: { e164: string; country: string }, now: number): SmsRow {
  const { enc, keyVersion } = vaultOf(ctx).encrypt(userId, SMS_VAULT_KIND, phone.e164)
  const at = new Date(now).toISOString()
  const id = crypto.randomUUID()
  ctx.db.transaction(() => {
    const old = ctx.db.query('SELECT id FROM mfa_sms WHERE user_id = ? AND verified_at IS NULL').all(userId) as { id: string }[]
    for (const o of old) ctx.db.query('UPDATE mfa_sms_codes SET code_hash = NULL WHERE sms_id = ?').run(o.id)
    ctx.db.query('DELETE FROM mfa_sms WHERE user_id = ? AND verified_at IS NULL').run(userId)
    ctx.db.query('INSERT INTO mfa_sms (id, user_id, phone_enc, key_version, last4, country, consent_at, verified_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)')
      .run(id, userId, enc, keyVersion, phone.e164.slice(-4), phone.country, at, at)
  }).immediate()
  return pendingSms(ctx.db, userId, now)!
}

/** The number being confirmed becomes the person's (the earlier one, if any, goes): 'added', 'changed', or null when it
 * is gone meanwhile. */
export function confirmSmsNumber(db: Database, userId: string, smsId: string, now: number): { result: 'added' | 'changed'; row: SmsRow } | null {
  return db.transaction(() => {
    const p = db.query('SELECT * FROM mfa_sms WHERE id = ? AND user_id = ? AND verified_at IS NULL').get(smsId, userId) as SmsRow | null
    if (!p) return null
    const old = db.query('SELECT id FROM mfa_sms WHERE user_id = ? AND verified_at IS NOT NULL').get(userId) as { id: string } | null
    if (old) {
      db.query('DELETE FROM mfa_sms WHERE id = ?').run(old.id)
      db.query('UPDATE mfa_sms_codes SET code_hash = NULL WHERE sms_id = ?').run(old.id)
    }
    db.query('UPDATE mfa_sms SET verified_at = ? WHERE id = ?').run(new Date(now).toISOString(), smsId)
    return { result: old ? 'changed' as const : 'added' as const, row: { ...p, verified_at: new Date(now).toISOString() } }
  }).immediate()
}

/** Every number and check row of the person (removed, mfa-reset, demoted to member). The country of the confirmed number
 * that went, or null when there was none. */
export function deleteSms(db: Database, userId: string): string | null {
  const v = db.query('SELECT country FROM mfa_sms WHERE user_id = ? AND verified_at IS NOT NULL').get(userId) as { country: string } | null
  db.query('DELETE FROM mfa_sms WHERE user_id = ?').run(userId)
  db.query('DELETE FROM mfa_sms_codes WHERE user_id = ?').run(userId)
  return v?.country ?? null
}

// ---------------- phone checks ----------------
/** a check's row keeps only this hash of its nonce (the nonce itself is in the person's browser and on the hosting
 * service, never stored here) */
const nonceHash = (nonce: string) => crypto.createHash('sha256').update(`mfa-sms-check-v1\0${nonce}`).digest('hex')
/** The ticket's `sid`: an opaque hash of this server's sign-in (the hosting service only echoes it back). */
export const phoneCheckSid = (sessionId: string): string => crypto.createHash('sha256').update(`mycel-phone-check-sid-v1\0${sessionId}`).digest('base64url')
/** The number's keyed hash the hosting service answers (shared/src/cloud-protocol/sms.ts numberHash). */
export const phoneCheckNumberHash = (nonce: string, e164: string): string => crypto.createHmac('sha256', Buffer.from(nonce, 'utf8')).update(e164, 'utf8').digest('hex')

/** Seconds until this person may start another check (0: now), from their checks in the last day. */
export function smsWaitSec(db: Database, userId: string, now: number): number {
  const rows = (db.query('SELECT created_at FROM mfa_sms_codes WHERE user_id = ? AND created_at > ? ORDER BY created_at DESC')
    .all(userId, new Date(now - 24 * 3600_000).toISOString()) as { created_at: string }[]).map((r) => Date.parse(r.created_at))
  const waits: number[] = []
  const within = (ms: number) => rows.filter((t) => now - t < ms)
  const check = (ms: number, max: number) => { const w = within(ms); if (w.length >= max) waits.push(w[max - 1]! + ms - now) }
  check(60_000, SMS_PER_MINUTE)
  check(3600_000, SMS_PER_HOUR)
  check(24 * 3600_000, SMS_PER_DAY)
  return waits.length ? Math.max(1, Math.ceil(Math.max(...waits) / 1000)) : 0
}

export interface SmsCheckStarted { last4: string; frameUrl: string; ticket: string; nonce: string }
export type SmsCheckStart = { result: 'started'; check: SmsCheckStarted } | { result: 'off' | 'broken' | 'no_host' } | { result: 'limited'; retryAfterSec: number }

const asLocale = (l: string): SmsLocale => ((SMS_LOCALES as readonly string[]).includes(l) ? l : 'en') as SmsLocale

/**
 * Start a phone check of the number `row` for `purpose`, for the sign-in `sessionId` on the team page at `host` (its
 * host name: the ticket's origin and the frame's `for`). Signs the ticket with the relay team key and keeps a row of
 * the check (it counts on the person's limits from now); the person's earlier live checks end. Nothing is sent: Google
 * texts the code only when the person asks on the page. 'off': texts are paused (or no key); 'no_host': this page's host
 * cannot frame the check (not a plain host name); 'broken': the number does not open with this server's key.
 */
export function startSmsCheck(ctx: AppContext, o: { userId: string; row: SmsRow; sessionId: string; purpose: SmsPurpose; locale: string; host: string; avail: SmsAvailability; now: number }): SmsCheckStart {
  const wait = smsWaitSec(ctx.db, o.userId, o.now)
  if (wait > 0) return { result: 'limited', retryAfterSec: wait }
  const g = smsGatewayOf(ctx)
  if (!g || !o.avail.on || !o.avail.phoneCheck) return { result: 'off' }
  const frameUrl = phoneCheckFrameUrl(o.avail.phoneCheck, o.host)
  if (!frameUrl) return { result: 'no_host' }
  let to: string
  // the number no longer opens with this server's key (a restore without it): it must be set up again
  try { to = phoneOf(ctx, o.row) } catch { return { result: 'broken' } }
  let key: KeyObject
  try { key = g.identity().key } catch { return { result: 'off' } }
  const nonce = crypto.randomBytes(32).toString('base64url')
  const exp = o.now + PHONE_CHECK_TICKET_TTL_MS
  const ticket: PhoneCheckTicket = { v: 1, origin: `https://${o.host}`, nonce, sid: phoneCheckSid(o.sessionId), to, purpose: o.purpose, locale: asLocale(o.locale), exp }
  const payload = Buffer.from(JSON.stringify(ticket), 'utf8').toString('base64url')
  const sig = crypto.sign(null, Buffer.from(phoneCheckTicketSigningString(payload), 'utf8'), key).toString('base64url')
  const wire = `${payload}.${sig}`
  if (wire.length > PHONE_CHECK_TICKET_MAX_CHARS) return { result: 'off' }
  ctx.db.transaction(() => {
    // only the newest check counts
    ctx.db.query('UPDATE mfa_sms_codes SET code_hash = NULL WHERE user_id = ? AND code_hash IS NOT NULL').run(o.userId)
    ctx.db.query("INSERT INTO mfa_sms_codes (id, user_id, sms_id, session_id, purpose, code_hash, expires_at, used_at, result, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'accepted', ?)")
      .run(crypto.randomUUID(), o.userId, o.row.id, o.sessionId, o.purpose, nonceHash(nonce), new Date(exp + PHONE_CHECK_RESULT_TTL_MS).toISOString(), new Date(o.now).toISOString())
  }).immediate()
  return { result: 'started', check: { last4: o.row.last4, frameUrl, ticket: wire, nonce } }
}

/** 'ok' with the number's row id; 'failed': not this sign-in's live check of this purpose (and number), no finished
 * result for it, or another number; 'gone': the sign-in ended meanwhile (a step-up); 'off': no hosting service to ask
 * (not hosted any more, or an older one); 'error': no answer. */
export type SmsCheckDone = { result: 'ok'; smsId: string } | { result: 'failed' | 'gone' | 'off' | 'error' }

/**
 * The frame said `done` for `nonce`: ask the hosting service for the result (it answers a nonce once, only to the key
 * that signed its ticket) and accept it only when the nonce is the person's newest live check, started by this
 * sign-in for `purpose` (and, for an enrol check, for the number `smsId`), the result names this sign-in, and the
 * confirmed number's keyed hash is the one of the number this check was for. The check is spent atomically (two
 * requests cannot both pass); a step-up check steps the sign-in up in the same transaction, only while the sign-in
 * still exists and the number is still the person's confirmed one.
 */
export async function finishSmsCheck(ctx: AppContext, o: { userId: string; sessionId: string; purpose: SmsPurpose; nonce: string; now: number; smsId?: string }): Promise<SmsCheckDone> {
  const db = ctx.db
  const r = db.query('SELECT id, sms_id, session_id, purpose FROM mfa_sms_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL AND expires_at > ?')
    .get(o.userId, nonceHash(o.nonce), new Date(o.now).toISOString()) as { id: string; sms_id: string; session_id: string; purpose: string } | null
  if (!r || r.purpose !== o.purpose || r.session_id !== o.sessionId || (o.smsId !== undefined && r.sms_id !== o.smsId)) return { result: 'failed' }
  const row = db.query('SELECT * FROM mfa_sms WHERE id = ? AND user_id = ?').get(r.sms_id, o.userId) as SmsRow | null
  if (!row) return { result: 'failed' }
  let to: string
  try { to = phoneOf(ctx, row) } catch { return { result: 'failed' } }
  const g = smsGatewayOf(ctx)
  if (!g) return { result: 'off' }
  const res = await call(g, SMS_PATHS.phoneCheckResult, { v: 1, nonce: o.nonce })
  if (res.status === 404) return { result: 'off' }
  if (res.status !== 200) {
    // only the JSON code counts: no_result (409) is a check that did not finish for this key; the rest is no answer
    const e = parseSmsError(res.json)
    return (res.status === 409 && e?.code === 'no_result') || res.status === 400 ? { result: 'failed' } : { result: 'error' }
  }
  const answer = parsePhoneCheckResultAnswer(res.json, o.nonce, phoneCheckSid(o.sessionId))
  // compared in full whatever matched before
  const same = !!answer && safeEqual(answer.numberHash, phoneCheckNumberHash(o.nonce, to))
  if (!answer || !same) return { result: 'failed' }
  const at = new Date(o.now).toISOString()
  return db.transaction((): SmsCheckDone => {
    if (o.purpose === 'step_up') {
      if (!db.query('SELECT 1 FROM sessions WHERE id = ? AND user_id = ?').get(o.sessionId, o.userId)) return { result: 'gone' }
      if (verifiedSms(db, o.userId)?.id !== r.sms_id) return { result: 'failed' }
    }
    const spent = db.query('UPDATE mfa_sms_codes SET used_at = ?, code_hash = NULL WHERE id = ? AND used_at IS NULL AND code_hash IS NOT NULL').run(at, r.id).changes === 1
    if (!spent) return { result: 'failed' }
    if (o.purpose === 'step_up') db.query('UPDATE sessions SET mfa_at = COALESCE(mfa_at, ?), mfa_checked_at = ?, mfa_recheck = 0 WHERE id = ?').run(at, at, o.sessionId)
    return { result: 'ok', smsId: r.sms_id }
  }).immediate()
}

/** The sweeper (auth/sweeper.ts): numbers and checks of people who are not an owner or admin any more (or deleted),
 * numbers not confirmed in time, checks past their expiry (nonce hash gone), check rows older than SMS_KEEP_MS. */
export function sweepSms(db: Database, now: number): void {
  // numbers of people who are no longer an active owner or admin (a demotion or deletion made by an older build after
  // a rollback never removed them): their purpose ended
  const gone = "SELECT id FROM users WHERE role NOT IN ('owner', 'admin') OR deleted_at IS NOT NULL OR guest = 1"
  db.query(`DELETE FROM mfa_sms WHERE user_id IN (${gone})`).run()
  db.query(`DELETE FROM mfa_sms_codes WHERE user_id IN (${gone})`).run()
  db.query('DELETE FROM mfa_sms WHERE verified_at IS NULL AND created_at <= ?').run(new Date(now - SMS_PENDING_MS).toISOString())
  db.query('UPDATE mfa_sms_codes SET code_hash = NULL WHERE code_hash IS NOT NULL AND expires_at <= ?').run(new Date(now).toISOString())
  db.query('DELETE FROM mfa_sms_codes WHERE created_at <= ?').run(new Date(now - SMS_KEEP_MS).toISOString())
}

/** credentials-rekey (auth/mfa.ts rekeyMfa): every number sealed again under the new key. */
export function rekeySms(db: Database, from: Vault, next: Vault): { versions: number[]; write: () => void } {
  const versions: number[] = []
  const writes: { id: string; enc: string; v: number }[] = []
  for (const r of db.query('SELECT id, user_id, phone_enc, key_version FROM mfa_sms').all() as { id: string; user_id: string; phone_enc: string; key_version: number }[]) {
    let value: unknown
    try { value = from.decrypt(r.user_id, SMS_VAULT_KIND, r.phone_enc, r.key_version) } catch { versions.push(r.key_version); continue }
    const { enc, keyVersion } = next.encrypt(r.user_id, SMS_VAULT_KIND, value)
    versions.push(keyVersion)
    writes.push({ id: r.id, enc, v: keyVersion })
  }
  return { versions, write: () => { for (const w of writes) db.query('UPDATE mfa_sms SET phone_enc = ?, key_version = ? WHERE id = ?').run(w.enc, w.v, w.id) } }
}

/** Me.session.stepUp.sms: the confirmed number's last 4 digits, and whether texts are paused now (the hosting service
 * off, an older one, not hosted any more, or its country not served); null without a number. */
export function smsMethodOf(ctx: AppContext, userId: string, now = Date.now()): { last4: string; paused: boolean; broken?: true } | null {
  const v = verifiedSms(ctx.db, userId)
  if (!v) return null
  const a = smsAvailability(ctx, now)
  return { last4: v.last4, paused: !a.on || !a.countries.includes(v.country), ...(smsBroken(ctx, v) ? { broken: true as const } : {}) }
}

/** The number no longer opens with this server's key (a restore without it): like a broken authenticator, it must be
 * removed and added again (or reset by an owner); never "couldn't be sent" forever. */
export function smsBroken(ctx: AppContext, r: SmsRow): boolean {
  try { phoneOf(ctx, r); return false } catch { return true }
}
