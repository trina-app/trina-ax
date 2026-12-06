// A text message (SMS) code as a step-up method for owners and admins on HOSTED servers
// (docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md, docs/decisions/20261205-admin-step-up-sms.md; migration 141_a).
//
// - Offered only where this server is hosted (system/deployment.ts isHosted) and the hosting service says SMS is on for
//   the number's country (`available`, cached SMS_AVAILABLE_CACHE_MS). A self-installed server never offers it and never
//   calls the hosting service: enrol and send answer 404 sms_unavailable.
// - THIS server makes the code: crypto.randomInt, 6 digits, SMS_CODE_TTL_MS, single use, only its hash kept
//   (mfa_sms_codes). The hosting service renders one fixed text around it (shared/src/cloud-protocol/sms.ts smsText) and
//   sends it; provider keys live only there. The call is signed with the relay team key like the team name report
//   (system/cloud-team-name.ts), to the same control plane origin (google-drive/broker.ts brokerOrigin).
// - A code counts only for its purpose and the sign-in that asked for it, and only the person's newest live code:
//   a new send ends the earlier ones. A step-up code steps up that sign-in (routes/auth.ts verifyMfa, method 'sms');
//   an enrol code only confirms the number it was sent to (enrol/confirm). Wrong codes share the authenticator's
//   counters and locks (routes/auth.ts withCodeLimit).
// - Sends per person: SMS_PER_MINUTE, SMS_PER_HOUR, SMS_PER_DAY (every send counts, whatever the answer). The hosting
//   service has its own per-team, per-number and global caps.
// - The number: E.164, sealed with the server's credentials key (credentials/vault.ts, kind "sms", bound to the person),
//   shown only as its last 4 digits, never logged or audited (the audit has the country). A paused SMS (the hosting
//   service off, an older one, or the server not hosted any more) still counts as the person's method
//   (auth/mfa.ts methodsOf), so nobody falls back to trust on first use; they use a recovery code or another way.
// - Removing it, mfa-reset, becoming a member and deleting the account remove the person's rows of both tables.
import crypto, { type KeyObject } from 'node:crypto'
import type { Database } from 'bun:sqlite'
import {
  parseSmsAvailableAnswer, parseSmsError, parseSmsSendAnswer, SMS_AVAILABLE_CACHE_MS, SMS_CODE_TTL_MS, SMS_LOCALES, SMS_MAX_BODY_BYTES,
  SMS_PATHS, smsCountryOf, smsSigningString, type SmsLocale, type SmsPath, type SmsPurpose,
} from '@mycel/shared/cloud-protocol/sms'
import { driveBrokerAuthorization } from '@mycel/shared/cloud-protocol/drive-broker'
import type { AppContext } from '../context'
import { Vault } from '../credentials/vault'
import { resolveLayout } from '../system/layout'
import { isHosted } from '../system/deployment'
import { brokerOrigin } from '../integrations/google-drive/broker'
import { loadOrCreateKey } from '../relay-client/registration'
import { safeEqual } from './passwords'

export const SMS_PER_MINUTE = 1
export const SMS_PER_HOUR = 5
export const SMS_PER_DAY = 10
/** a number not confirmed within this long is dropped */
export const SMS_PENDING_MS = 15 * 60_000
/** send rows (no number, no code) are kept this long */
export const SMS_KEEP_MS = 30 * 24 * 3600_000
/** the screen offers "Didn't get it?" after this long */
export const SMS_DIDNT_GET_IT_SEC = 30

export interface SmsGateway {
  origin: string
  identity: () => { key: KeyObject; publicKey: string }
  fetch?: typeof fetch
  now?: () => number
}

interface Avail { on: boolean; countries: string[]; at: number }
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

const OFF: Omit<Avail, 'at'> = { on: false, countries: [] }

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
    // an error is retried after 5 minutes, not an hour
    return s.avail = a ? { ...a, at: now } : { ...OFF, at: now - SMS_AVAILABLE_CACHE_MS + 5 * 60_000 }
  })().finally(() => { if (s.refreshing === p) s.refreshing = null })
  s.refreshing = p
  return p
}

/** The cached answer now (a stale or missing one is asked for again in the background; until it comes: off). */
export function smsAvailability(ctx: AppContext, now = Date.now()): { on: boolean; countries: string[] } {
  if (!isHosted(ctx.config)) return OFF
  const s = stateOf(ctx)
  if (!s.avail || now - s.avail.at >= SMS_AVAILABLE_CACHE_MS) void refreshSmsAvailability(ctx, now).catch(() => {})
  return s.avail ? { on: s.avail.on, countries: s.avail.countries } : OFF
}

/** The cached answer, asked for first when there is none or it is stale (enrol and send wait for it). */
export async function smsAvailabilityNow(ctx: AppContext, now = Date.now()): Promise<{ on: boolean; countries: string[] }> {
  if (!isHosted(ctx.config)) return OFF
  const s = stateOf(ctx)
  if (!s.avail || now - s.avail.at >= SMS_AVAILABLE_CACHE_MS) await refreshSmsAvailability(ctx, now)
  return s.avail ? { on: s.avail.on, countries: s.avail.countries } : OFF
}

/** New numbers may be added here now: hosted, and the hosting service sends to Korea (the only country at launch). */
export const smsOffered = (a: { on: boolean; countries: string[] }): boolean => a.on && a.countries.includes('KR')

// ---------------- the number ----------------
const vaults = new WeakMap<AppContext, Vault>()
function vaultOf(ctx: AppContext): Vault {
  let v = vaults.get(ctx)
  if (!v) { v = new Vault(resolveLayout(ctx.config).secretsDir); vaults.set(ctx, v) }
  return v
}
export const SMS_VAULT_KIND = 'sms'

/** A number as typed (with or without +82, spaces and dashes) as E.164 with its country, or null when this server does
 * not take it (Korea mobile only at launch). */
export function normalPhone(raw: string): { e164: string; country: string } | null {
  const s = raw.replace(/[\s().-]/g, '')
  let e164: string
  if (/^\+\d{8,15}$/.test(s)) e164 = s
  else if (/^0082\d+$/.test(s)) e164 = '+' + s.slice(2)
  // a Korean national number: 010 1234 5678
  else if (/^0\d{9,10}$/.test(s)) e164 = '+82' + s.slice(1)
  // the screen's "+82" box with the number after it, without the 0
  else if (/^1\d{9}$/.test(s)) e164 = '+82' + s
  else return null
  // +82 010...: the 0 after the country code is dropped
  if (e164.startsWith('+820')) e164 = '+82' + e164.slice(4)
  const country = smsCountryOf(e164)
  return country ? { e164, country } : null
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

/** Every number and send row of the person (removed, mfa-reset, demoted to member). The country of the confirmed number
 * that went, or null when there was none. */
export function deleteSms(db: Database, userId: string): string | null {
  const v = db.query('SELECT country FROM mfa_sms WHERE user_id = ? AND verified_at IS NOT NULL').get(userId) as { country: string } | null
  db.query('DELETE FROM mfa_sms WHERE user_id = ?').run(userId)
  db.query('DELETE FROM mfa_sms_codes WHERE user_id = ?').run(userId)
  return v?.country ?? null
}

// ---------------- codes ----------------
const codeHash = (id: string, code: string) => crypto.createHash('sha256').update(`mfa-sms-v1\0${id}\0${code}`).digest('hex')

/** Seconds until this person may be sent another code (0: now), from their sends in the last day. */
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

export type SmsSendResult = { result: 'accepted'; resendAfterSec: number } | { result: 'refused' | 'off' | 'error' | 'broken' } | { result: 'rate_limited' | 'limited'; retryAfterSec: number }

const asLocale = (l: string): SmsLocale => ((SMS_LOCALES as readonly string[]).includes(l) ? l : 'en') as SmsLocale

/**
 * Send a new code for `purpose` to the number `row`, for the sign-in `sessionId`. The row of the send is written first
 * (it counts on the person's limits whatever happens); the code counts only once the hosting service took it, and then
 * the person's earlier live codes end. 'limited': this server's per-person limit; 'rate_limited': the hosting service's.
 */
export async function sendSmsCode(ctx: AppContext, o: { userId: string; row: SmsRow; sessionId: string; purpose: SmsPurpose; locale: string; now: number }): Promise<SmsSendResult> {
  const wait = smsWaitSec(ctx.db, o.userId, o.now)
  if (wait > 0) return { result: 'limited', retryAfterSec: wait }
  const g = smsGatewayOf(ctx)
  if (!g) return { result: 'off' }
  let to: string
  // the number no longer opens with this server's key (a restore without it): it must be set up again
  try { to = phoneOf(ctx, o.row) } catch { return { result: 'broken' } }
  const id = crypto.randomUUID()
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  const at = new Date(o.now).toISOString()
  ctx.db.query("INSERT INTO mfa_sms_codes (id, user_id, sms_id, session_id, purpose, code_hash, expires_at, used_at, result, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, 'error', ?)")
    .run(id, o.userId, o.row.id, o.sessionId, o.purpose, new Date(o.now + SMS_CODE_TTL_MS).toISOString(), at)
  const r = await call(g, SMS_PATHS.send, { v: 1, id, to, code, locale: asLocale(o.locale), purpose: o.purpose })
  const setResult = (result: string) => ctx.db.query('UPDATE mfa_sms_codes SET result = ? WHERE id = ?').run(result, id)
  if (r.status === 200 && parseSmsSendAnswer(r.json, id)) {
    ctx.db.transaction(() => {
      // only the newest code counts
      ctx.db.query('UPDATE mfa_sms_codes SET code_hash = NULL WHERE user_id = ? AND code_hash IS NOT NULL').run(o.userId)
      ctx.db.query("UPDATE mfa_sms_codes SET code_hash = ?, result = 'accepted' WHERE id = ?").run(codeHash(id, code), id)
    }).immediate()
    return { result: 'accepted', resendAfterSec: smsWaitSec(ctx.db, o.userId, o.now) }
  }
  const e = parseSmsError(r.json)
  // only the JSON code counts: a 422 or 429 without one (a proxy's page) is a failed send
  if (r.status === 422 && e?.code === 'refused_number') { setResult('refused'); return { result: 'refused' } }
  if (r.status === 429 && e?.code === 'rate_limited') { setResult('rate_limited'); return { result: 'rate_limited', retryAfterSec: e?.retryAfterSec ?? 3600 } }
  // off: the kill switch or the global cap (503 sms_off), an older hosting service (404), or not served as a hosted team
  // (403). A provider failure is also 503 (provider_error), and a 5xx without a JSON code (a proxy's page) or no answer
  // within 15 s is a failed send, never "off"
  if ((r.status === 503 && e?.code === 'sms_off') || r.status === 404 || (r.status === 403 && e?.code === 'not_hosted')) {
    setResult('off')
    const s = stateOf(ctx)
    s.avail = { ...OFF, at: o.now - SMS_AVAILABLE_CACHE_MS + 5 * 60_000 }
    return { result: 'off' }
  }
  return { result: 'error' }
}

/**
 * Spend an SMS code: the person's newest live code, of `purpose`, sent for this sign-in (and for an enrol code, to the
 * number `smsId`). Spent atomically (two requests with the same code cannot both pass). The number it went to, or null.
 */
export function spendSmsCode(db: Database, o: { userId: string; sessionId: string; purpose: SmsPurpose; code: string; now: number; smsId?: string }): string | null {
  const c = o.code.trim()
  if (!/^\d{6}$/.test(c)) return null
  const r = db.query('SELECT id, sms_id, session_id, purpose, code_hash FROM mfa_sms_codes WHERE user_id = ? AND code_hash IS NOT NULL AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
    .get(o.userId, new Date(o.now).toISOString()) as { id: string; sms_id: string; session_id: string; purpose: string; code_hash: string } | null
  // compared in full whatever matched before, so the time taken tells nothing
  const ok = !!r && safeEqual(r.code_hash, codeHash(r.id, c))
  if (!r || !ok || r.purpose !== o.purpose || r.session_id !== o.sessionId || (o.smsId !== undefined && r.sms_id !== o.smsId)) return null
  const done = db.query('UPDATE mfa_sms_codes SET used_at = ?, code_hash = NULL WHERE id = ? AND used_at IS NULL AND code_hash IS NOT NULL').run(new Date(o.now).toISOString(), r.id).changes === 1
  return done ? r.sms_id : null
}

/** A step-up with an SMS code: the code is spent and the sign-in stepped up in ONE transaction, only while the sign-in
 * still exists and the number is still the person's confirmed one. 'sms', 'gone' (the sign-in ended), or null (wrong). */
export function checkSmsCode(db: Database, userId: string, code: string, now: number, sessionId: string): 'sms' | 'gone' | null {
  return db.transaction(() => {
    if (!db.query('SELECT 1 FROM sessions WHERE id = ? AND user_id = ?').get(sessionId, userId)) return 'gone' as const
    const v = verifiedSms(db, userId)
    if (!v) return null
    const smsId = spendSmsCode(db, { userId, sessionId, purpose: 'step_up', code, now, smsId: v.id })
    if (!smsId) return null
    db.query('UPDATE sessions SET mfa_at = COALESCE(mfa_at, ?) WHERE id = ?').run(new Date(now).toISOString(), sessionId)
    return 'sms' as const
  }).immediate()
}

/** The sweeper (auth/sweeper.ts): numbers and sends of people who are not an owner or admin any more (or deleted),
 * numbers not confirmed in time, codes past their expiry (hash gone), send rows older than SMS_KEEP_MS. */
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
