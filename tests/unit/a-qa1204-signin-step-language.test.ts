// QA 12-04 (docs/AGENTS/plan/20261203-2002-final-qa-a-1204.md):
//   NEW-C-5 on the English screen of a forced password change, a wrong current password answered in the account's
//           Korean: on that sign-in step messages follow the screen's language header. The step-up of owners and
//           admins (docs/decisions/20261205-admin-step-up-mfa.md) is no sign-in step any more: it happens in the open
//           app, so its messages are in the account's language, like the rest of the app.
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

describe('the step-up speaks the account\'s language', () => {
  let h: Harness
  let secret = ''
  beforeAll(async () => {
    // the team (and so the owner's account) is Korean
    h = await harness('qa1204-signin-lang', {}, { mfa: true })
    const owner = await withOwner(h)
    const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
    secret = e.secret
    await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(secret, h.auth.now()) })
  })
  afterAll(() => h.close())

  test('a wrong authenticator code: the account\'s Korean, whatever the header says', async () => {
    h.advance(60_000)
    const c = h.client({ ip: '10.0.9.1' })
    await c.login('olga', OWNER_PW)
    for (const header of ['en', 'ko']) {
      const r = await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now()) }, { [LOCALE_HEADER]: header })
      expect(r.status).toBe(400)
      expect(r.body.error.message).toMatch(hangul)
    }
  })

  test('a wrong recovery code is named as a recovery code', async () => {
    h.advance(3600_000)
    const c = h.client({ ip: '10.0.9.2' })
    await c.login('olga', OWNER_PW)
    const k = await c.try('POST', '/api/me/mfa/verify', { code: 'zzzzzzzzzz' }, { [LOCALE_HEADER]: 'en' })
    expect(k.status).toBe(400)
    expect(k.body.error.message).toMatch(/^복구 코드가 맞지 않아요/)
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
