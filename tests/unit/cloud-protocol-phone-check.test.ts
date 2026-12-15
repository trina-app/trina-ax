// The phone-check additions to the SMS contract (shared/src/cloud-protocol/sms.ts "The phone check"; the same test as
// trina-cloud tests/phone-check-contract.test.ts, whose vendored copy is these bytes): the ticket, the frame messages,
// the result call and the `available.phoneCheck` field. The team server's side is tests/unit/a-admin-step-up-sms.test.ts.
import { describe, expect, test } from 'bun:test'
import { createHmac, generateKeyPairSync, sign, verify } from 'node:crypto'
import {
  parsePhoneCheckMessage, parsePhoneCheckResult, parsePhoneCheckResultAnswer, parsePhoneCheckTicket, parseSmsAvailableAnswer,
  phoneCheckFrameUrl, phoneCheckForHost, phoneCheckTicketSigningString, smsSigningString, splitPhoneCheckTicket, PHONE_CHECK_MESSAGE, PHONE_CHECK_TICKET_MAX_CHARS,
  SMS_AVAILABLE_CACHE_MS, SMS_ERRORS, SMS_PATHS,
} from '../../shared/src/cloud-protocol/sms'

const nonce = 'n'.repeat(22)
const ticket = { v: 1, origin: 'https://acme.trina.app', nonce, sid: 's'.repeat(43), to: '+821012345678', purpose: 'step_up', locale: 'ko', exp: 1_800_000_000_000 }

describe('the ticket', () => {
  test('a well-formed payload parses; every key is required and no other is taken', () => {
    expect(parsePhoneCheckTicket(ticket)).toEqual(ticket as never)
    for (const k of Object.keys(ticket)) {
      const t: Record<string, unknown> = { ...ticket }; delete t[k]
      expect(parsePhoneCheckTicket(t)).toBeNull()
    }
    expect(parsePhoneCheckTicket({ ...ticket, extra: 1 })).toBeNull()
    expect(parsePhoneCheckTicket({ ...ticket, v: 2 })).toBeNull()
  })
  test('origin is https + a lower-case host only', () => {
    for (const origin of ['http://acme.trina.app', 'https://acme.trina.app/', 'https://acme.trina.app:443', 'https://ACME.trina.app', 'https://localhost', 'https://a.b/c', 'https://user@acme.trina.app', 'https://acme.trina.app.'])
      expect(parsePhoneCheckTicket({ ...ticket, origin })).toBeNull()
  })
  test('fields have their shapes', () => {
    expect(parsePhoneCheckTicket({ ...ticket, nonce: 'short' })).toBeNull()
    expect(parsePhoneCheckTicket({ ...ticket, sid: 'x'.repeat(15) })).toBeNull()
    expect(parsePhoneCheckTicket({ ...ticket, to: '01012345678' })).toBeNull()
    expect(parsePhoneCheckTicket({ ...ticket, purpose: 'login' })).toBeNull()
    expect(parsePhoneCheckTicket({ ...ticket, locale: 'fr' })).toBeNull()
    expect(parsePhoneCheckTicket({ ...ticket, exp: 1.5 })).toBeNull()
    expect(parsePhoneCheckTicket({ ...ticket, exp: '1' })).toBeNull()
    expect(parsePhoneCheckTicket({ ...ticket, purpose: 'enrol', to: '+14155550100', locale: 'en' })).not.toBeNull()
  })
  test('the wire form is <base64url>.<base64url>, signed over its own domain string', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const payload = Buffer.from(JSON.stringify(ticket)).toString('base64url')
    const sig = sign(null, Buffer.from(phoneCheckTicketSigningString(payload)), privateKey).toString('base64url')
    const parts = splitPhoneCheckTicket(`${payload}.${sig}`)!
    expect(parts).toEqual({ payload, sig })
    expect(verify(null, Buffer.from(phoneCheckTicketSigningString(parts.payload)), publicKey, Buffer.from(parts.sig, 'base64url'))).toBe(true)
    expect(parsePhoneCheckTicket(JSON.parse(Buffer.from(parts.payload, 'base64url').toString()))).toEqual(ticket as never)
    // no SMS-channel signature can stand in for a ticket's
    expect(phoneCheckTicketSigningString(payload)).not.toBe(smsSigningString(SMS_PATHS.send, 1, nonce, payload))
    for (const bad of [`${payload}`, `${payload}.${sig}.x`, `${payload}=.${sig}`, `.${sig}`, `${payload}.`, 'a+b.c', 1, null, 'a.' + 'b'.repeat(PHONE_CHECK_TICKET_MAX_CHARS)])
      expect(splitPhoneCheckTicket(bad)).toBeNull()
  })
})

describe('the result call', () => {
  test('the path is a signed SMS path and no_result is a JSON 409', () => {
    expect(SMS_PATHS.phoneCheckResult).toBe('/api/sms/v1/phone-check-result')
    expect(SMS_ERRORS.no_result).toBe(409)
    expect(smsSigningString(SMS_PATHS.phoneCheckResult, 1, nonce, 'h')).not.toBe(smsSigningString(SMS_PATHS.available, 1, nonce, 'h'))
  })
  test('the request is exactly { v: 1, nonce }', () => {
    expect(parsePhoneCheckResult({ v: 1, nonce })).toEqual({ v: 1, nonce })
    expect(parsePhoneCheckResult({ v: 1, nonce, to: '+821012345678' })).toBeNull()
    expect(parsePhoneCheckResult({ v: 1, nonce: 'x' })).toBeNull()
    expect(parsePhoneCheckResult({ nonce })).toBeNull()
  })
  test('the answer: the nonce asked for, a hex HMAC keyed by the nonce, a time', () => {
    const numberHash = createHmac('sha256', nonce).update('+821012345678').digest('hex')
    const sid = ticket.sid
    expect(parsePhoneCheckResultAnswer({ ok: true, nonce, numberHash, sid, at: 1 }, nonce, sid)).toEqual({ ok: true, nonce, numberHash, sid, at: 1 })
    expect(parsePhoneCheckResultAnswer({ ok: true, nonce, numberHash, sid, at: 1 }, 'm'.repeat(22), sid)).toBeNull()
    // another sign-in's result is refused
    expect(parsePhoneCheckResultAnswer({ ok: true, nonce, numberHash, sid, at: 1 }, nonce, 't'.repeat(43))).toBeNull()
    expect(parsePhoneCheckResultAnswer({ ok: true, nonce, numberHash, at: 1 }, nonce, sid)).toBeNull()
    expect(parsePhoneCheckResultAnswer({ ok: true, nonce, numberHash: numberHash.toUpperCase(), sid, at: 1 }, nonce, sid)).toBeNull()
    expect(parsePhoneCheckResultAnswer({ ok: true, nonce, numberHash, sid, at: 0 }, nonce, sid)).toBeNull()
    expect(parsePhoneCheckResultAnswer({ ok: false, nonce, numberHash, sid, at: 1 }, nonce, sid)).toBeNull()
    // the hash proves the number for this nonce only
    expect(createHmac('sha256', 'm'.repeat(22)).update('+821012345678').digest('hex')).not.toBe(numberHash)
  })
})

describe('available', () => {
  test('phoneCheck is kept only as an https /phone-check address; older answers still parse', () => {
    expect(parseSmsAvailableAnswer({ on: true, countries: ['KR'] })).toEqual({ on: true, countries: ['KR'] })
    expect(parseSmsAvailableAnswer({ on: true, countries: ['KR'], phoneCheck: { url: 'https://account.trina.app/phone-check' } }))
      .toEqual({ on: true, countries: ['KR'], phoneCheck: { url: 'https://account.trina.app/phone-check' } })
    for (const url of ['http://account.trina.app/phone-check', 'https://account.trina.app/phone-check?x=1', 'https://account.trina.app/phone-check#a', 'https://u:p@account.trina.app/phone-check', 'https://account.trina.app:8443/phone-check', 'https://account.trina.app/other', 'javascript:alert(1)', 'not a url', 'https://x/' + 'a'.repeat(200)])
      expect(parseSmsAvailableAnswer({ on: true, countries: [], phoneCheck: { url } })).toEqual({ on: true, countries: [] })
    expect(parseSmsAvailableAnswer({ on: true, countries: [], phoneCheck: 'https://account.trina.app/phone-check' })).toEqual({ on: true, countries: [] })
    // an empty query or fragment mark is normalised away, so `?for=` always lands in the query
    for (const url of ['https://account.trina.app/phone-check?', 'https://account.trina.app/phone-check#', 'https://ACCOUNT.trina.app/phone-check'])
      expect(parseSmsAvailableAnswer({ on: true, countries: [], phoneCheck: { url } })?.phoneCheck).toEqual({ url: 'https://account.trina.app/phone-check' })
  })
  test('team servers cache it for 10 minutes', () => { expect(SMS_AVAILABLE_CACHE_MS).toBe(600_000) })
})

describe('the frame address', () => {
  const url = 'https://account.trina.app/phone-check'
  test('built and read the same way', () => {
    const f = phoneCheckFrameUrl(url, 'acme.trina.app')!
    expect(f).toBe('https://account.trina.app/phone-check?for=acme.trina.app')
    expect(phoneCheckForHost(new URL(f).searchParams)).toBe('acme.trina.app')
    expect(phoneCheckFrameUrl(url + '?', 'acme.trina.app')).toBe(f)
  })
  test('bad hosts and extra keys are refused', () => {
    for (const h of ['ACME.trina.app', 'acme.trina.app:443', 'acme.trina.app/x', 'localhost', '', 'a b.c']) expect(phoneCheckFrameUrl(url, h)).toBeNull()
    expect(phoneCheckFrameUrl('https://evil.example/other', 'acme.trina.app')).toBeNull()
    for (const q of ['', 'for=ACME.trina.app', 'for=acme.trina.app&for=b.trina.app', 'for=acme.trina.app&x=1', 'for=acme.trina.app:8443', 'x=acme.trina.app'])
      expect(phoneCheckForHost(new URLSearchParams(q))).toBeNull()
  })
})

describe('frame messages', () => {
  const m = { type: PHONE_CHECK_MESSAGE, v: 1 }
  test('each event with exactly its fields', () => {
    expect(parsePhoneCheckMessage({ ...m, event: 'ready' })).toEqual({ ...m, event: 'ready' } as never)
    expect(parsePhoneCheckMessage({ ...m, event: 'ticket', ticket: 'a.b' })).toEqual({ ...m, event: 'ticket', ticket: 'a.b' } as never)
    expect(parsePhoneCheckMessage({ ...m, event: 'done', nonce })).toEqual({ ...m, event: 'done', nonce } as never)
    expect(parsePhoneCheckMessage({ ...m, event: 'closed', nonce: null, reason: 'texts_off' })).toEqual({ ...m, event: 'closed', nonce: null, reason: 'texts_off' } as never)
    expect(parsePhoneCheckMessage({ ...m, event: 'closed', nonce, reason: 'cancel' })).not.toBeNull()
    // Google's reCAPTCHA bot check refused the text (a page follows it with `failed` for older team pages)
    expect(parsePhoneCheckMessage({ ...m, event: 'closed', nonce, reason: 'bot_check' })).toEqual({ ...m, event: 'closed', nonce, reason: 'bot_check' } as never)
    expect(parsePhoneCheckMessage({ ...m, event: 'height', px: 420 })).toEqual({ ...m, event: 'height', px: 420 } as never)
  })
  test('anything else is null', () => {
    for (const x of [null, 'ready', { ...m, type: 'other', event: 'ready' }, { ...m, v: 2, event: 'ready' }, { ...m, event: 'ready', extra: 1 },
      { ...m, event: 'ticket', ticket: 'nodot' }, { ...m, event: 'done', nonce: 'x' }, { ...m, event: 'done', nonce, numberHash: 'a' },
      { ...m, event: 'closed', nonce, reason: 'other' }, { ...m, event: 'closed', reason: 'cancel' }, { ...m, event: 'height', px: 0 },
      { ...m, event: 'height', px: 1.5 }, { ...m, event: 'height', px: 99999 }, { ...m, event: 'token', token: 'x' }])
      expect(parsePhoneCheckMessage(x)).toBeNull()
  })
})
