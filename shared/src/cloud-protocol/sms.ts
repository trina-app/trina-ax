// Text-message (SMS) codes for the admin step-up (control plane `src/sms/`, docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md):
// a HOSTED team server asks the control plane to text a one-time code to an owner's or admin's own mobile number. The
// team server makes the code; the control plane renders one fixed text around it (smsText) and sends it through AWS End
// User Messaging SMS, Plivo as the fallback. Provider keys live only on the control plane. MIT (see LICENSE in this
// folder).
//
// Erasable TypeScript, NO imports at all (self-contained: the control plane copies this file byte for byte): the team
// server and the control plane (Bun) load it as it is. The caller computes sha256 and the signature itself
// (node:crypto).
//
// Channel: the Drive broker's signed API, reused as it is (drive-broker.ts), as problem-report.ts does: POST, JSON body,
//   Authorization: TrinaDriveBroker key=<base64 SPKI Ed25519 public key>, ts=<unix ms>, nonce=<22-64 base64url>, sig=<base64>
//   sig = Ed25519 over smsSigningString(path, ts, nonce, sha256 hex of the exact body bytes) = driveBrokerSigningString
//   with the SMS path. The path is part of the signed string, so no Drive, Slack, team name or problem report signature
//   verifies here, and a `send` signature never verifies for `available`. Skew DRIVE_BROKER_MAX_SKEW_MS; a (key, nonce)
//   is refused the second time.
//
// Who: ONLY the relay team key the control plane recorded at enroll for the PRIMARY tenant of a served hosted team. A
// registered self-installed server's key or an unknown key gets 403 not_hosted. Nothing in a body names the team.
//
// Calls:
//   POST SMS_PATHS.send       SmsSendRequest        → 200 SmsSendAnswer       { ok: true, id }
//   POST SMS_PATHS.available  SmsAvailableRequest   → 200 SmsAvailableAnswer  { on, countries }  (team server caches 1 hour)
// Errors: JSON { error: { code, message?, retryAfterSec? } } with the status in SMS_ERRORS. `retryAfterSec` only with
//   rate_limited. A 404 means an older control plane: SMS is unavailable (the team server shows it as paused). Two codes
//   share 503 (no 502/504: Cloudflare replaces those with its own page): the team server reads the code, and treats
//   any 5xx without a JSON error code (a proxy's page) as a failed send, never as "off".
// Timing: the control plane answers a send within about 12 s; the team server gives up after 15 s (a failed send). A
//   repeated `id` returns the control plane's stored result for it (the same success or the same error), never a
//   second text.
//
// The send:
//   - `id`: a UUID the team server made (its mfa_sms_codes row id), the idempotency key: a repeat of an id the control
//     plane already took answers its stored result (`{ ok: true, id }` or the same error) and sends nothing.
//   - `to`: E.164 (`+` and 8-15 digits). The control plane takes only numbers of its allowed countries (at launch Korea
//     mobile only: SMS_KR_MOBILE); others are `refused_number`.
//   - `code`: 6 digits. `purpose`: 'enrol' (confirming a new number) or 'step_up'. `locale`: the person's app language.
//   - A team server cannot send any other text: the control plane renders smsText(locale, code, its product name).
//   - No status call: the team server never learns the delivery result. Delivery tracking, the Plivo resend and alerts
//     are the control plane's.
// The control plane keeps the number and the rendered text sealed only until the send is final or the code expires
// (10 minutes, swept every 2 minutes); for its limits it keeps a keyed hash of the number. Never logged: the number, the
// code, a provider's raw event or error body.

export const SMS_API_PREFIX = '/api/sms/v1'
export const SMS_PATHS = {
  send: `${SMS_API_PREFIX}/send`,
  available: `${SMS_API_PREFIX}/available`,
} as const
export type SmsPath = (typeof SMS_PATHS)[keyof typeof SMS_PATHS]
export const SMS_MAX_BODY_BYTES = 4096

/** a code lives this long (the team server's expiry; the control plane's TimeToLive and its sealed copy) */
export const SMS_CODE_TTL_MS = 10 * 60_000
export const SMS_CODE_DIGITS = 6
/** how long the team server caches an `available` answer */
export const SMS_AVAILABLE_CACHE_MS = 3_600_000

export const SMS_PURPOSES = ['enrol', 'step_up'] as const
export type SmsPurpose = (typeof SMS_PURPOSES)[number]
/** the app languages (the Drive broker's list); the text exists in English and Korean, the others get English */
export const SMS_LOCALES = ['en', 'ko', 'ja', 'zh', 'es', 'id'] as const
export type SmsLocale = (typeof SMS_LOCALES)[number]

/** E.164: `+`, a first digit 1-9, 8-15 digits in all */
export const SMS_E164 = /^\+[1-9]\d{7,14}$/
/** Korea mobile (+82 10 and 8 digits): the only numbers taken at launch */
export const SMS_KR_MOBILE = /^\+8210\d{8}$/

export interface SmsSendRequest { v: 1; id: string; to: string; code: string; locale: SmsLocale; purpose: SmsPurpose }
export interface SmsSendAnswer { ok: true; id: string }
export interface SmsAvailableRequest { v: 1 }
/** `countries`: ISO 3166-1 alpha-2 codes the control plane sends to now (e.g. ["KR"]); `on` false: SMS is off (kill
 * switch, global cap, not configured) */
export interface SmsAvailableAnswer { on: boolean; countries: string[] }

export const SMS_ERRORS = {
  /** body is not JSON, too large, or not exactly the call's body */
  invalid_request: 400,
  /** Authorization header missing or malformed, the signature does not verify, ts too far off, or a replay */
  unauthorized: 401,
  /** the key is not a served hosted team's primary tenant key */
  not_hosted: 403,
  /** not a number the control plane sends to (country not allowed, not a mobile number) */
  refused_number: 422,
  /** a limit of the team, the number or the key was reached; `retryAfterSec` says when to try again */
  rate_limited: 429,
  /** a provider failed (503, not 502: Cloudflare replaces 502/504 with its own page) */
  provider_error: 503,
  /** SMS is off (kill switch, or the global cap for the day was reached) */
  sms_off: 503,
} as const
export type SmsErrorCode = keyof typeof SMS_ERRORS
export interface SmsError { error: { code: SmsErrorCode; message?: string; retryAfterSec?: number } }

/** The one text per language, around the code. `brand`: the hosting service's product name in square brackets at the
 * start (the hosting service passes its own; the plan's text reads "[<brand>] Your code is 123456. ..."). Carriers in
 * Korea put "[국제발신]" in front (the international route). */
const SMS_TEXTS: Record<'en' | 'ko', (code: string, brand: string) => string> = {
  en: (code, brand) => `[${brand}] Your code is ${code}. It expires in 10 minutes. Don't share it.`,
  ko: (code, brand) => `[${brand}] 인증번호 ${code} (10분간 유효). 타인에게 알려주지 마세요.`,
}
export function smsText(locale: string, code: string, brand: string): string {
  return (locale === 'ko' ? SMS_TEXTS.ko : SMS_TEXTS.en)(code, brand)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const CODE = /^\d{6}$/
const COUNTRY = /^[A-Z]{2}$/
const plain = (raw: unknown): Record<string, unknown> | null => typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw as Record<string, unknown> : null
const exactly = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).length === keys.length && keys.every((k) => k in o)
const str = (re: RegExp) => (x: unknown): x is string => typeof x === 'string' && re.test(x)
const oneOf = <T extends string>(list: readonly T[]) => (x: unknown): x is T => typeof x === 'string' && (list as readonly string[]).includes(x)

/** The strict check of a send body (every key present, unknown keys refused): the request, or null. */
export function parseSmsSend(raw: unknown): SmsSendRequest | null {
  const o = plain(raw)
  if (!o || !exactly(o, ['v', 'id', 'to', 'code', 'locale', 'purpose']) || o.v !== 1) return null
  if (!str(UUID)(o.id) || !str(SMS_E164)(o.to) || !str(CODE)(o.code) || !oneOf(SMS_LOCALES)(o.locale) || !oneOf(SMS_PURPOSES)(o.purpose)) return null
  return { v: 1, id: o.id, to: o.to, code: o.code, locale: o.locale, purpose: o.purpose }
}

/** The strict check of an `available` body: exactly { v: 1 }. */
export function parseSmsAvailable(raw: unknown): SmsAvailableRequest | null {
  const o = plain(raw)
  return o && exactly(o, ['v']) && o.v === 1 ? { v: 1 } : null
}

/** A send answer as the team server reads it: { ok: true, id } with the id it sent, else null. */
export function parseSmsSendAnswer(raw: unknown, id: string): SmsSendAnswer | null {
  const o = plain(raw)
  return o && o.ok === true && o.id === id ? { ok: true, id } : null
}

/** An `available` answer as the team server reads it (extra keys ignored, so a newer control plane can add some). */
export function parseSmsAvailableAnswer(raw: unknown): SmsAvailableAnswer | null {
  const o = plain(raw)
  if (!o || typeof o.on !== 'boolean' || !Array.isArray(o.countries) || o.countries.length > 250 || !o.countries.every(str(COUNTRY))) return null
  return { on: o.on, countries: [...new Set(o.countries as string[])] }
}

/** An error answer's code (a known one), and retryAfterSec when it is a whole number of seconds; else null. */
export function parseSmsError(raw: unknown): { code: SmsErrorCode; retryAfterSec?: number } | null {
  const e = plain(plain(raw)?.error)
  if (!e || typeof e.code !== 'string' || !(e.code in SMS_ERRORS)) return null
  const r = e.retryAfterSec
  return { code: e.code as SmsErrorCode, ...(typeof r === 'number' && Number.isSafeInteger(r) && r > 0 && r <= 86_400 ? { retryAfterSec: r } : {}) }
}

/** The country of a number the team server takes (ISO alpha-2), or null. Korea mobile only at launch; more come with
 * their own rule (and the control plane's allowlist). */
export function smsCountryOf(e164: string): string | null {
  return SMS_KR_MOBILE.test(e164) ? 'KR' : null
}

/** The UTF-8 string the team key signs: exactly the Drive broker's (drive-broker.ts driveBrokerSigningString: method,
 * path, ts, nonce, body sha256), with an SMS path. Written out here so this file needs no import. */
export function smsSigningString(path: SmsPath, ts: number, nonce: string, bodySha256Hex: string): string {
  return `trina-drive-broker-v1\nPOST\n${path}\n${ts}\n${nonce}\n${bodySha256Hex}`
}
