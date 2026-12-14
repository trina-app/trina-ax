// Text-message codes for the admin step-up: the contract (shared/src/cloud-protocol/sms.ts) and its vectors
// (docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md "Protocol vectors"). The signing string is the Drive broker's with
// the SMS path, so a signature for one path never verifies for another or for a Drive broker call; `available` is a
// POST like every signed call; the parsers are strict (no other text can be sent); the vectors' signatures verify with
// the fixed test key.
import { describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  parseSmsAvailable, parseSmsAvailableAnswer, parseSmsError, parseSmsSend, parseSmsSendAnswer, SMS_ERRORS, SMS_KR_MOBILE, SMS_PATHS,
  smsCountryOf, smsSigningString, smsText,
} from '../../shared/src/cloud-protocol/sms'
import { DRIVE_BROKER_PATHS, driveBrokerSigningString, parseDriveBrokerAuthorization } from '../../shared/src/cloud-protocol/drive-broker'
import { PROBLEM_REPORT_PATH } from '../../shared/src/cloud-protocol/problem-report'
import { buildVectors } from '../../shared/src/cloud-protocol/vectors'

const V = buildVectors()
const S = V.sms
const pub = crypto.createPublicKey({ key: Buffer.from(V.key.publicKeySpkiB64, 'base64'), format: 'der', type: 'spki' })
const verifies = (s: string, sig: string) => crypto.verify(null, Buffer.from(s, 'utf8'), pub, Buffer.from(sig, 'base64'))
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')

describe('sms contract', () => {
  test('paths and the signing string: the Drive broker\'s, with the path in it', () => {
    expect(SMS_PATHS).toEqual({ send: '/api/sms/v1/send', available: '/api/sms/v1/available', phoneCheckResult: '/api/sms/v1/phone-check-result' })
    for (const v of [S.signedSend, S.signedAvailable]) {
      expect(v.bodySha256).toBe(sha(v.body))
      expect(v.string).toBe(smsSigningString(v.path, v.ts, v.nonce, v.bodySha256))
      expect(v.string).toBe(driveBrokerSigningString(v.path, v.ts, v.nonce, v.bodySha256))
      expect(v.string.split('\n')[1]).toBe('POST')
      expect(verifies(v.string, v.sig)).toBe(true)
      expect(parseDriveBrokerAuthorization(v.authorization)).toEqual({ key: V.key.publicKeySpkiB64, ts: v.ts, nonce: v.nonce, sig: v.sig })
    }
    // a send signature never verifies for available, a Drive broker call or a problem report
    const s = S.signedSend
    expect(verifies(smsSigningString(SMS_PATHS.available, s.ts, s.nonce, s.bodySha256), s.sig)).toBe(false)
    expect(verifies(driveBrokerSigningString(DRIVE_BROKER_PATHS.status, s.ts, s.nonce, s.bodySha256), s.sig)).toBe(false)
    expect(verifies(driveBrokerSigningString(PROBLEM_REPORT_PATH, s.ts, s.nonce, s.bodySha256), s.sig)).toBe(false)
  })

  test('the send body is strict: every key, no other key (no other text), 6 digits, E.164, a UUID, the six languages, two purposes', () => {
    for (const ok of S.request.valid) expect(parseSmsSend(ok)).toEqual(ok as never)
    for (const bad of S.request.invalid) expect(`${bad.why}: ${JSON.stringify(parseSmsSend(bad.raw))}`).toBe(`${bad.why}: null`)
    expect(parseSmsSend(JSON.parse(S.signedSend.body))).not.toBeNull()
    for (const ok of S.availableRequest.valid) expect(parseSmsAvailable(ok)).toEqual({ v: 1 })
    for (const bad of S.availableRequest.invalid) expect(parseSmsAvailable(bad.raw)).toBeNull()
  })

  test('answers and errors as the team server reads them', () => {
    const id = (JSON.parse(S.signedSend.body) as { id: string }).id
    expect(parseSmsSendAnswer({ ok: true, id }, id)).toEqual({ ok: true, id })
    expect(parseSmsSendAnswer({ ok: true, id: 'other' }, id)).toBeNull()
    expect(parseSmsAvailableAnswer({ on: true, countries: ['KR', 'KR'] })).toEqual({ on: true, countries: ['KR'] })
    expect(parseSmsAvailableAnswer({ on: true, countries: ['kr'] })).toBeNull()
    expect(parseSmsAvailableAnswer({ on: 'yes', countries: [] })).toBeNull()
    expect(parseSmsError({ error: { code: 'rate_limited', retryAfterSec: 60 } })).toEqual({ code: 'rate_limited', retryAfterSec: 60 })
    expect(parseSmsError({ error: { code: 'nope' } })).toBeNull()
    expect(SMS_ERRORS).toEqual({ invalid_request: 400, unauthorized: 401, not_hosted: 403, refused_number: 422, rate_limited: 429, provider_error: 503, sms_off: 503, no_result: 409 })
    // no 502 or 504 (Cloudflare replaces those with its own page)
    expect(Object.values(SMS_ERRORS)).not.toContain(502)
  })

  test('the file is self-contained: no import at all (the control plane copies it byte for byte)', () => {
    const src = fs.readFileSync(path.join(import.meta.dir, '../../shared/src/cloud-protocol/sms.ts'), 'utf8')
    expect(src).not.toMatch(/^\s*import\b/m)
    expect(src).not.toMatch(/\brequire\(|\bimport\(/)
  })

  test('Korea mobile only at launch; the fixed texts', () => {
    expect(SMS_KR_MOBILE.test('+821012345678')).toBe(true)
    expect(SMS_KR_MOBILE.test('+82212345678')).toBe(false)
    expect(smsCountryOf('+821012345678')).toBe('KR')
    expect(smsCountryOf('+14155550100')).toBeNull()
    expect(smsText('en', '123456', 'Acme')).toBe('[Acme] Your code is 123456. It expires in 10 minutes. Don\'t share it.')
    expect(smsText('ko', '123456', 'Acme')).toBe('[Acme] 인증번호 123456 (10분간 유효). 타인에게 알려주지 마세요.')
    expect(S.texts.ja).toBe(smsText('en', '042917', 'Acme'))
  })
})
