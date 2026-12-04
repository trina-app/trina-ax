// Where an owner or admin sets up two-step sign-in when nobody asks them to (the default "personal" policy,
// docs/decisions/20261202-admin-mfa-opt-in.md; re-QA 12-03 NEW-C-3): Me.session.mfaPolicy 'personal' with no Me.session.mfa
// offers it in Settings › Security, and the owner sees who has it set up (GET /api/admin/users mfaOn) to reset it in Admin › Members.
import { afterEach, describe, expect, test } from 'bun:test'
import { base32Decode, stepOf, totpAt } from '../../server/src/auth/mfa'
import { addMember, harness, OWNER_PW, withOwner } from './a-lib'

const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))
const envBefore = process.env.MYCEL_ADMIN_MFA
afterEach(() => { if (envBefore === undefined) delete process.env.MYCEL_ADMIN_MFA; else process.env.MYCEL_ADMIN_MFA = envBefore })

describe('two-step sign-in: the way in when it is optional', () => {
  test('default: an owner and an admin are offered it, a member is not; after setting it up the offer is gone', async () => {
    delete process.env.MYCEL_ADMIN_MFA
    const h = await harness('mfa-setup-entry', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const me = await owner.call('GET', '/api/me')
      expect(me.session.mfaPolicy).toBe('personal')
      expect(me.session.mfa).toBeUndefined()
      const admin = await addMember(h, owner, { username: 'adam', role: 'admin' })
      expect((await admin.client.call('GET', '/api/me')).session.mfaPolicy).toBe('personal')
      const member = await addMember(h, owner, { username: 'mia' })
      expect((await member.client.call('GET', '/api/me')).session.mfaPolicy).toBeUndefined()
      // the owner's list says nobody has it yet; an admin's list does not carry it
      expect((await owner.call('GET', '/api/admin/users')).mfaOn).toEqual([])
      expect((await admin.client.call('GET', '/api/admin/users')).mfaOn).toBeUndefined()

      // set up from Settings: the sign-in that did it counts as verified, the offer is gone
      // the password again (round 2 of the re-audit: a stolen cookie alone cannot add an authenticator)
      expect((await admin.client.try('POST', '/api/me/mfa/enrol')).body.error.params).toEqual({ reason: 'reauth_required' })
      const e = await admin.client.call('POST', '/api/me/mfa/enrol', { password: admin.password })
      // a started but unconfirmed one still offers it (no code asked yet)
      expect((await admin.client.call('GET', '/api/me')).session.mfa).toBeUndefined()
      const r = await admin.client.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      expect(r.recoveryCodes).toHaveLength(10)
      const after = await admin.client.call('GET', '/api/me')
            expect(after.session.mfa).toEqual({ enrolled: true, verified: true, recoveryLeft: 10 })
      expect((await owner.call('GET', '/api/admin/users')).mfaOn).toEqual([admin.id])

      // the owner resets it (a lost phone): offered again, nobody listed
      await owner.call('POST', `/api/admin/users/${admin.id}/mfa-reset`, { password: OWNER_PW })
      expect((await owner.call('GET', '/api/admin/users')).mfaOn).toEqual([])
    } finally { await h.close() }
  })

  test('where every owner and admin is asked, the code step comes instead of the offer', async () => {
    process.env.MYCEL_ADMIN_MFA = 'required'
    const h = await harness('mfa-setup-entry-forced', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const me = await owner.call('GET', '/api/me')
      expect(me.session.mfaPolicy).toBe('server')
      expect(me.session.mfa).toEqual({ enrolled: false, verified: false, recoveryLeft: 0 })
    } finally { await h.close() }
  })
})
