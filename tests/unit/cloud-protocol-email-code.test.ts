// The e-mail sign-in code of the desktop app (shared/src/cloud-protocol/owner-claim.ts, CASA 1.1.2, trina-cloud #235):
// 6 characters of letters and digits without 0, O, 1, I, L, or 6 digits; any case, spaces and dashes ignored.
import { describe, expect, test } from 'bun:test'
import { APP_EMAIL_CODE_RE, normalizeAppEmailCode, parseAppEmailVerify } from '../../shared/src/cloud-protocol/owner-claim'

const verifier = Buffer.alloc(32, 3).toString('base64url')
describe('e-mail sign-in code', () => {
  test('the new letters-and-digits code and the old 6 digits both pass, whatever the order of the deploys', () => {
    for (const c of ['K7M4P2', 'k7m4p2', 'k7m-4p2', ' K7M 4P2 ', '042917', '042-917']) expect(APP_EMAIL_CODE_RE.test(normalizeAppEmailCode(c))).toBe(true)
  })
  test('refused: the ambiguous letters, a wrong length, other characters', () => {
    for (const c of ['K7M4PO', 'K7M4PI', 'K7M4PL', 'K7M4P1', 'K7M4P0', 'K7M4P', 'K7M4P22', 'K7M4P!', '04291', '']) expect(APP_EMAIL_CODE_RE.test(normalizeAppEmailCode(c))).toBe(false)
  })
  test('the verify body is normalised', () => {
    expect(parseAppEmailVerify({ email: 'owner@example.com', code: 'k7m-4p2', verifier })).toEqual({ email: 'owner@example.com', code: 'K7M4P2', verifier })
    expect(parseAppEmailVerify({ email: 'owner@example.com', code: 'x'.repeat(30), verifier })).toBeNull()
  })
})
