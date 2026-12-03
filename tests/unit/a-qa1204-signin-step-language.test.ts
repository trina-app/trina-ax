// QA 12-04 (docs/AGENTS/plan/20261203-2002-final-qa-a-1204.md):
//   NEW-C-5 on the English code screen a wrong code answered in Korean: a signed-in request took the account's language
//           even on the sign-in steps the screen still shows in the sign-in page's language. On those steps (the code,
//           adding an authenticator, a forced password change) messages follow the screen's language header; once the
//           app is open, the account's language as before.
//   NEW-C-6 a wrong recovery code answered "enter the 6-digit code your app shows": a wrong recovery code is named as one.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { base32Decode, stepOf, totpAt } from '../../server/src/auth/mfa'
import { LOCALE_HEADER } from '../../shared/src/api'
import { harness, OWNER_PW, withOwner, type Harness } from './a-lib'

const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))
const wrongCode = (secret: string, ms: number) => {
  const ok = new Set([-1, 0, 1].map((d) => totpAt(base32Decode(secret), stepOf(ms) + d)))
  for (let n = 0; ; n++) { const c = String(n).padStart(6, '0'); if (!ok.has(c)) return c }
}
const hangul = /[가-힣]/

describe('the code step speaks the screen\'s language', () => {
  let h: Harness
  let secret = ''
  beforeAll(async () => {
    // the team (and so the owner's account) is Korean
    h = await harness('qa1204-signin-lang', {}, { mfa: true })
    const owner = await withOwner(h)
    const e = await owner.call('POST', '/api/me/mfa/enrol')
    secret = e.secret
    await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(secret, h.auth.now()) })
  })
  afterAll(() => h.close())

  test('a wrong authenticator code on an English screen: English, naming the app\'s 6 digits', async () => {
    h.advance(60_000)
    const c = h.client({ ip: '10.0.9.1' })
    await c.login('olga', OWNER_PW)
    const r = await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now()) }, { [LOCALE_HEADER]: 'en' })
    expect(r.status).toBe(400)
    expect(r.body.error.message).toMatch(/6-digit code your authenticator app/)
    expect(r.body.error.message).not.toMatch(hangul)
    // the Korean screen still gets Korean
    const k = await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now()) }, { [LOCALE_HEADER]: 'ko' })
    expect(k.body.error.message).toMatch(hangul)
  })

  test('a wrong recovery code is named as a recovery code (en and ko)', async () => {
    h.advance(3600_000)
    const c = h.client({ ip: '10.0.9.2' })
    await c.login('olga', OWNER_PW)
    const r = await c.try('POST', '/api/me/mfa/verify', { code: 'ZZZZZ-ZZZZZ' }, { [LOCALE_HEADER]: 'en' })
    expect(r.status).toBe(400)
    expect(r.body.error.message).toMatch(/^The recovery code is wrong/)
    const k = await c.try('POST', '/api/me/mfa/verify', { code: 'zzzzzzzzzz' }, { [LOCALE_HEADER]: 'ko' })
    expect(k.body.error.message).toMatch(/^복구 코드가 맞지 않아요/)
  })

  test('once the code is in, the account\'s language answers again (the header no longer decides)', async () => {
    h.advance(3600_000)
    const c = h.client({ ip: '10.0.9.3' })
    await c.login('olga', OWNER_PW)
    await c.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) }, { [LOCALE_HEADER]: 'en' })
    // a wrong password re-check in the open app: the account's Korean, whatever the header says
    const r = await c.try('POST', '/api/me/mfa/recovery-codes', { password: 'not-the-password' }, { [LOCALE_HEADER]: 'en' })
    expect(r.status).toBeGreaterThanOrEqual(400)
    expect(r.body.error.message).toMatch(hangul)
  })
})

describe('the forced password change speaks the screen\'s language', () => {
  test('a wrong current password on an English screen of a Korean account: English', async () => {
    const h = await harness('qa1204-pwchange-lang')
    try {
      const owner = await withOwner(h)
      // a new member's first sign-in with the temporary password must change it first
      const made = await owner.call('POST', '/api/admin/users', { username: 'mina', name: 'Mina', role: 'member', groupIds: [] })
      const c = h.client({ ip: '10.0.9.5' })
      await c.login('mina', made.temporaryPassword)
      const r = await c.try('POST', '/api/auth/password', { currentPassword: 'wrong-current-password', newPassword: 'A-much-longer-pass-1234' }, { [LOCALE_HEADER]: 'en' })
      expect(r.status).toBeGreaterThanOrEqual(400)
      expect(r.body.error.message).not.toMatch(hangul)
    } finally { await h.close() }
  })
})
