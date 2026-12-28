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
//   POST SMS_PATHS.available  SmsAvailableRequest   → 200 SmsAvailableAnswer  { on, countries, phoneCheck? }  (team server caches 10 minutes)
//   POST SMS_PATHS.phoneCheckResult  PhoneCheckResultRequest → 200 PhoneCheckResultAnswer { ok: true, nonce, numberHash, sid, at }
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
//
// The phone check (2026-12-13, replaces `send` once team servers move; trina-cloud plan
// docs/AGENTS/plan/20261213-0542-admin-mfa-passkey-sms.md §4): Google sends and checks the code, on ONE hosting-service page.
//   1. `available` answers `phoneCheck: { url }` (e.g. https://account.trina.app/phone-check) when checks are on. No
//      `phoneCheck` (an older control plane, or checks off): texts are paused on the team server.
//   2. The team page frames `<url>?for=<team host>`. The page posts PhoneCheckMessage `ready` to the parent (target
//      origin `https://<team host>`); the team page answers `ticket` (target origin = the url's origin, and only to that
//      frame's window). The ticket never goes in a URL.
//   3. The ticket is made and signed by the team SERVER with the same tenant key as these calls:
//      `<payload>.<sig>`, both base64url without padding; payload = UTF-8 JSON PhoneCheckTicket; sig = Ed25519 over
//      phoneCheckTicketSigningString(payload). The control plane takes it only when `origin` is `https://` + the `for`
//      host, that host is a served hosted team whose primary tenant key verifies the signature, `exp` is in the future
//      and at most PHONE_CHECK_TICKET_TTL_MS (+ DRIVE_BROKER_MAX_SKEW_MS) ahead, and the nonce was never seen before.
//      `to` is the number to check: the stored one (step_up) or the one being added (enrol). `sid` is an opaque hash of
//      the team server's sign-in; the control plane keeps it with the result, never interprets it, and returns it in
//      the result, where the team server requires it to equal its own sign-in's hash.
//      The payload is signed, NOT encrypted: the page (and so the browser) reads it, number included (Google needs the
//      number in the browser anyway). Never put anything in it the person may not see.
//   4. When Google confirms the code for exactly `to`, the control plane keeps the result under the nonce and the page
//      posts `done` (or `closed` with a reason) to the parent. The team page tells its server, which calls
//      `phone-check-result { nonce }`, checks the nonce is one it issued to this sign-in, and compares `numberHash` with
//      the hash of the number it expects. The control plane answers a nonce only to the key that signed its
//      ticket, once (the result is deleted when answered), within PHONE_CHECK_RESULT_TTL_MS of the check.
//   phone-check-result answers a finished check even while texts are off; its only error codes are invalid_request,
//   unauthorized, not_hosted, rate_limited and no_result.
//   v1 covers the FRAMED flow only. A flow without a parent window (e.g. a phone app opening the page in the system
//   browser) needs a contract addition; the ticket never goes in a URL.
//   numberHash = lowercase hex HMAC-SHA256(key = the nonce's UTF-8 bytes, message = the E.164 number's UTF-8 bytes): it
//   proves the same number without sending it back, and is useless for any other nonce.

export const SMS_API_PREFIX = '/api/sms/v1'
export const SMS_PATHS = {
  send: `${SMS_API_PREFIX}/send`,
  available: `${SMS_API_PREFIX}/available`,
  phoneCheckResult: `${SMS_API_PREFIX}/phone-check-result`,
} as const
export type SmsPath = (typeof SMS_PATHS)[keyof typeof SMS_PATHS]
export const SMS_MAX_BODY_BYTES = 4096

/** a code lives this long (the team server's expiry; the control plane's TimeToLive and its sealed copy) */
export const SMS_CODE_TTL_MS = 10 * 60_000
export const SMS_CODE_DIGITS = 6
/** how long the team server caches an `available` answer (was one hour before the phone check) */
export const SMS_AVAILABLE_CACHE_MS = 10 * 60_000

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
export interface SmsAvailableAnswer { on: boolean; countries: string[]; phoneCheck?: PhoneCheckInfo }
/** where the phone-check page is; present only while phone checks are on */
export interface PhoneCheckInfo { url: string }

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
  /** phone-check-result: no finished check for this nonce from this key (unknown, not finished yet, already answered,
   * expired, or another team's) */
  no_result: 409,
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

/** An `available` answer as the team server reads it (extra keys ignored, so a newer control plane can add some). A
 * `phoneCheck` that is not an https URL ending in /phone-check, with no query, fragment or credentials, is dropped. */
export function parseSmsAvailableAnswer(raw: unknown): SmsAvailableAnswer | null {
  const o = plain(raw)
  if (!o || typeof o.on !== 'boolean' || !Array.isArray(o.countries) || o.countries.length > 250 || !o.countries.every(str(COUNTRY))) return null
  const pc = phoneCheckInfo(o.phoneCheck)
  return { on: o.on, countries: [...new Set(o.countries as string[])], ...(pc ? { phoneCheck: pc } : {}) }
}

function phoneCheckInfo(raw: unknown): PhoneCheckInfo | null {
  const o = plain(raw)
  if (!o || typeof o.url !== 'string' || o.url.length > 200) return null
  let u: URL
  try { u = new URL(o.url) } catch { return null }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash || u.pathname !== PHONE_CHECK_PAGE_PATH) return null
  return { url: u.origin + PHONE_CHECK_PAGE_PATH }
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

// ---- The phone check (see the header) ----

/** the page's path on the hosting service; `available.phoneCheck.url` names the full address */
export const PHONE_CHECK_PAGE_PATH = '/phone-check'
/** the query key naming the framing team's host: `<url>?for=<team host>` */
export const PHONE_CHECK_FOR_PARAM = 'for'
/** a ticket lives at most this long (from when the team server signs it to `exp`) */
export const PHONE_CHECK_TICKET_TTL_MS = 5 * 60_000
/** the control plane keeps a finished check this long for phone-check-result, never past the ticket's `exp` + this */
export const PHONE_CHECK_RESULT_TTL_MS = 5 * 60_000
/** the longest ticket string the page and the control plane take */
export const PHONE_CHECK_TICKET_MAX_CHARS = 2048
/** the `type` of every frame message between the page and the team page */
export const PHONE_CHECK_MESSAGE = 'trina-phone-check'

/** the ticket's payload (JSON, exactly these keys) */
export interface PhoneCheckTicket {
  v: 1
  /** `https://<team host>`: the framing team page's origin, the same host as `for` */
  origin: string
  /** 22-64 base64url characters, random, single use: the key of the result */
  nonce: string
  /** an opaque hash of the team server's sign-in (16-128 base64url or hex characters) */
  sid: string
  /** E.164: the number to check (stored for step_up, being added for enrol) */
  to: string
  purpose: SmsPurpose
  /** the language of the page and of Google's text */
  locale: SmsLocale
  /** unix ms; the ticket is refused at or after this */
  exp: number
}

export interface PhoneCheckResultRequest { v: 1; nonce: string }
export interface PhoneCheckResultAnswer {
  ok: true
  nonce: string
  /** lowercase hex HMAC-SHA256(key = nonce UTF-8, message = the confirmed E.164 number UTF-8) */
  numberHash: string
  /** the ticket's `sid`, returned as it came: the team server requires it to equal its sign-in's hash */
  sid: string
  /** unix ms when Google's token was verified */
  at: number
}

/** why the page closed without `done` */
export const PHONE_CHECK_CLOSE_REASONS = [
  /** the person closed it */
  'cancel',
  /** texts are off now (kill switch, budget, caps for the day) */
  'texts_off',
  /** this number's country is not on the allow list, or Google refused the number */
  'cant_text',
  /** a limit was reached (ours or Google's): try later. The control plane's own limit says when
   * (PHONE_CHECK_RETRY_MAX_SEC): a page that knows sends `closed` `rate_limited` with `retryAfterSec` first, then the
   * plain `closed` `rate_limited` for a team page whose contract has no such field (it rejects the first, `exactly`). */
  'rate_limited',
  /** the ticket expired, was used already, or failed its checks: the team page starts again with a new ticket */
  'bad_ticket',
  /** Google's reCAPTCHA bot check refused to send the text (a robot verdict, or reCAPTCHA set up wrong). A page that
   * says it follows it with `closed` `failed`, for a team page whose contract does not know it yet: a team page acts on
   * the first `closed` and ignores the rest. */
  'bot_check',
  /** anything else (network, Google error) */
  'failed',
] as const
export type PhoneCheckCloseReason = (typeof PHONE_CHECK_CLOSE_REASONS)[number]

/** Frame messages. page → team page: ready, done, closed, height (target origin `https://<for>`). team page → page:
 * ticket (target origin = the page's origin). Each side also checks `event.origin` and `event.source`. */
export type PhoneCheckMessage =
  | { type: typeof PHONE_CHECK_MESSAGE; v: 1; event: 'ready' }
  | { type: typeof PHONE_CHECK_MESSAGE; v: 1; event: 'ticket'; ticket: string }
  | { type: typeof PHONE_CHECK_MESSAGE; v: 1; event: 'done'; nonce: string }
  | { type: typeof PHONE_CHECK_MESSAGE; v: 1; event: 'closed'; nonce: string | null; reason: PhoneCheckCloseReason; retryAfterSec?: number }
  | { type: typeof PHONE_CHECK_MESSAGE; v: 1; event: 'height'; px: number }

/** the most `retryAfterSec` a `closed` `rate_limited` may carry: a day (the control plane's caps reset each UTC day) */
export const PHONE_CHECK_RETRY_MAX_SEC = 86_400

const NONCE = /^[A-Za-z0-9_-]{22,64}$/
const SID = /^[A-Za-z0-9_-]{16,128}$/
const B64URL = /^[A-Za-z0-9_-]+$/
/** `https://` + a lower-case host name (no port, path or trailing dot) */
const TEAM_ORIGIN = /^https:\/\/(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const HEX64 = /^[0-9a-f]{64}$/

/** The UTF-8 string the tenant key signs for a ticket (its own domain: no SMS, Drive or other signature verifies here). */
export function phoneCheckTicketSigningString(payloadB64url: string): string {
  return `trina-phone-check-ticket-v1\n${payloadB64url}`
}

/** A ticket string's two parts, or null when it is not `<base64url>.<base64url>` within PHONE_CHECK_TICKET_MAX_CHARS. */
export function splitPhoneCheckTicket(ticket: unknown): { payload: string; sig: string } | null {
  if (typeof ticket !== 'string' || ticket.length > PHONE_CHECK_TICKET_MAX_CHARS) return null
  const parts = ticket.split('.')
  if (parts.length !== 2 || !B64URL.test(parts[0]!) || !B64URL.test(parts[1]!)) return null
  return { payload: parts[0]!, sig: parts[1]! }
}

/** The strict check of a ticket's decoded JSON payload (every key present, unknown keys refused): the ticket, or null.
 * Expiry, the `for` host, the signature and the nonce's first use are the control plane's checks. */
export function parsePhoneCheckTicket(raw: unknown): PhoneCheckTicket | null {
  const o = plain(raw)
  if (!o || !exactly(o, ['v', 'origin', 'nonce', 'sid', 'to', 'purpose', 'locale', 'exp']) || o.v !== 1) return null
  if (!str(TEAM_ORIGIN)(o.origin) || !str(NONCE)(o.nonce) || !str(SID)(o.sid) || !str(SMS_E164)(o.to)) return null
  if (!oneOf(SMS_PURPOSES)(o.purpose) || !oneOf(SMS_LOCALES)(o.locale) || typeof o.exp !== 'number' || !Number.isSafeInteger(o.exp) || o.exp <= 0) return null
  return { v: 1, origin: o.origin, nonce: o.nonce, sid: o.sid, to: o.to, purpose: o.purpose, locale: o.locale, exp: o.exp }
}

/** The strict check of a phone-check-result body: exactly { v: 1, nonce }. */
export function parsePhoneCheckResult(raw: unknown): PhoneCheckResultRequest | null {
  const o = plain(raw)
  return o && exactly(o, ['v', 'nonce']) && o.v === 1 && str(NONCE)(o.nonce) ? { v: 1, nonce: o.nonce } : null
}

/** A phone-check-result answer as the team server reads it: the nonce it asked for, the `sid` of the sign-in that asked
 * (the team server's own hash), a 64-hex hash, a time; else null. */
export function parsePhoneCheckResultAnswer(raw: unknown, nonce: string, sid: string): PhoneCheckResultAnswer | null {
  const o = plain(raw)
  if (!o || o.ok !== true || o.nonce !== nonce || o.sid !== sid || !str(HEX64)(o.numberHash) || typeof o.at !== 'number' || !Number.isSafeInteger(o.at) || o.at <= 0) return null
  return { ok: true, nonce, numberHash: o.numberHash, sid, at: o.at }
}

/** The frame address for a team host: `<url>?for=<host>`. null when `url` is not a phone-check address or the host is
 * not a lower-case host name (no port). */
export function phoneCheckFrameUrl(url: string, host: string): string | null {
  const info = phoneCheckInfo({ url })
  if (!info || !TEAM_ORIGIN.test(`https://${host}`)) return null
  return `${info.url}?${PHONE_CHECK_FOR_PARAM}=${encodeURIComponent(host)}`
}

/** The team host a frame address names (the page and the control plane read it the same way): exactly one `for`, a
 * lower-case host name with no port, and nothing else in the query; else null. */
export function phoneCheckForHost(search: URLSearchParams): string | null {
  const all = [...search.keys()]
  if (all.length !== 1 || all[0] !== PHONE_CHECK_FOR_PARAM) return null
  const host = search.get(PHONE_CHECK_FOR_PARAM)!
  return TEAM_ORIGIN.test(`https://${host}`) ? host : null
}

/** A frame message from the other side, or null (not ours, unknown event, bad fields). Both sides use it before
 * acting; the origin and source checks are theirs. */
export function parsePhoneCheckMessage(raw: unknown): PhoneCheckMessage | null {
  const o = plain(raw)
  if (!o || o.type !== PHONE_CHECK_MESSAGE || o.v !== 1) return null
  const m = { type: PHONE_CHECK_MESSAGE, v: 1 } as const
  switch (o.event) {
    case 'ready': return exactly(o, ['type', 'v', 'event']) ? { ...m, event: 'ready' } : null
    case 'ticket': return exactly(o, ['type', 'v', 'event', 'ticket']) && splitPhoneCheckTicket(o.ticket) ? { ...m, event: 'ticket', ticket: o.ticket as string } : null
    case 'done': return exactly(o, ['type', 'v', 'event', 'nonce']) && str(NONCE)(o.nonce) ? { ...m, event: 'done', nonce: o.nonce } : null
    case 'closed': {
      // `retryAfterSec`: optional, only with `rate_limited`, whole seconds from 1 to a day
      const retry = 'retryAfterSec' in o
      if (!exactly(o, retry ? ['type', 'v', 'event', 'nonce', 'reason', 'retryAfterSec'] : ['type', 'v', 'event', 'nonce', 'reason'])) return null
      if (!(o.nonce === null || str(NONCE)(o.nonce)) || !oneOf(PHONE_CHECK_CLOSE_REASONS)(o.reason)) return null
      if (!retry) return { ...m, event: 'closed', nonce: o.nonce as string | null, reason: o.reason }
      const sec = o.retryAfterSec
      if (o.reason !== 'rate_limited' || typeof sec !== 'number' || !Number.isInteger(sec) || sec < 1 || sec > PHONE_CHECK_RETRY_MAX_SEC) return null
      return { ...m, event: 'closed', nonce: o.nonce as string | null, reason: o.reason, retryAfterSec: sec }
    }
    case 'height': return exactly(o, ['type', 'v', 'event', 'px']) && typeof o.px === 'number' && Number.isInteger(o.px) && o.px > 0 && o.px <= 4000 ? { ...m, event: 'height', px: o.px } : null
    default: return null
  }
}

