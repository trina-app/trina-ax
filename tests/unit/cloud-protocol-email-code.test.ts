// The desktop app's e-mail sign-in (shared/src/cloud-protocol/owner-claim.ts, byte-identical to trina-cloud's mirror at
// PR #235): the mail code is 6 letters and digits (CASA 1.1.2; the older 6 digits still match), and the console's
// second factor (CASA 3.3.1) rides in an optional `mfaCode`, 6 digits.
import { describe, expect, test } from 'bun:test'
import { APP_EMAIL_CODE_RE, APP_ERRORS, APP_MFA_CODE_RE, parseAppEmailVerify } from '../../shared/src/cloud-protocol/owner-claim'

const verifier = Buffer.alloc(32, 3).toString('base64url')
const email = 'owner@example.com'
describe('e-mail sign-in code and second factor', () => {
  test('the mail code: 6 letters and digits, any case, and the older 6 digits', () => {
    for (const c of ['K7M4P2', 'k7m4p2', '042917']) expect(APP_EMAIL_CODE_RE.test(c)).toBe(true)
    for (const c of ['K7M4P', 'K7M4P22', 'K7M-4P', '']) expect(APP_EMAIL_CODE_RE.test(c)).toBe(false)
    expect(APP_MFA_CODE_RE.test('123456')).toBe(true)
    expect(APP_MFA_CODE_RE.test('12345a')).toBe(false)
  })
  test('verify: mfaCode optional, 6 digits; no other new key', () => {
    expect(parseAppEmailVerify({ email, code: 'K7M4P2', verifier })).toEqual({ email, code: 'K7M4P2', verifier })
    expect(parseAppEmailVerify({ email, code: 'K7M4P2', verifier, mfaCode: '123456' })).toEqual({ email, code: 'K7M4P2', verifier, mfaCode: '123456' })
    expect(parseAppEmailVerify({ email, code: 'K7M4P2', verifier, mfaCode: '12345' })).toBeNull()
    expect(parseAppEmailVerify({ email, code: 'K7M4P2', verifier, mfaCode: 123456 })).toBeNull()
    expect(parseAppEmailVerify({ email, code: 'K7M4P2', verifier, totp: '123456' })).toBeNull()
  })
  test('the console\'s second-factor answers', () => {
    expect(APP_ERRORS).toMatchObject({ mfa_required: 403, mfa_setup_required: 403, mfa_invalid: 400 })
  })
})
