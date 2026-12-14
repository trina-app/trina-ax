// Managing the step-up methods of owners and admins (server/src/auth/mfa.ts, docs/decisions/20261205-admin-step-up-mfa.md):
// - the forced change of a temporary password needs no step-up (signing in never asks for one);
// - new recovery codes (Settings › Two-step verification) need a stepped-up sign-in (an admin endpoint, no body); the
//   old ones stop working;
// - every change of a method is told to the person and the owners; the owner sees who has a method (mfaOn).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { base32Decode, stepOf, totpAt, trustDevice } from '../../server/src/auth/mfa'
import { addMember, harness, OWNER_PW, withOwner, type Client, type Harness } from './a-lib'

const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))

describe('two-step sign-in: password change and recovery codes', () => {
  let h: Harness
  let owner: Client
  let secret = ''
  let recovery: string[] = []
  const now = () => h.auth.now()
  const verifiedOwner = async (ip: string) => {
    h.advance(30_000)
    const c = h.client({ ip })
    await c.login('olga', OWNER_PW)
    await c.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()) })
    return c
  }
  beforeAll(async () => {
    h = await harness('admin-mfa-manage', {}, { mfa: true })
    owner = await withOwner(h)
    const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
    secret = e.secret
    recovery = (await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(secret, now()) })).recoveryCodes
  })
  afterAll(() => h.close())

  test('the forced change of a temporary password needs no step-up', async () => {
    // addMember signs the new admin in with the temporary password and changes it (a sign-in not stepped up)
    const admin = await addMember(h, owner, { username: 'adam', role: 'admin' })
    expect((await admin.client.call('GET', '/api/me')).session.stepUp).toMatchObject({ verified: false })
    // a reset by the owner: a temporary password again, changed without the current one
    const reset = await owner.call('POST', `/api/admin/users/${admin.id}/reset-password`, {})
    const c = h.client({ ip: '10.0.1.3' })
    await c.login('adam', reset.temporaryPassword)
    expect((await c.call('POST', '/api/auth/password', { newPassword: 'fresh meadow lamp 42' })).ok).toBe(true)
    // that sign-in is no longer a temporary one: a change without the current password is refused
    const second = await c.try('POST', '/api/auth/password', { newPassword: 'other meadow lamp 43' })
    expect(second.status).toBeGreaterThanOrEqual(400)
  })

  test('new recovery codes: refused without a step-up and for members', async () => {
    const pending = h.client({ ip: '10.0.1.4' })
    await pending.login('olga', OWNER_PW)
    const p = await pending.try('POST', '/api/me/mfa/recovery-codes')
    expect(p.status).toBe(403)
    expect(p.body.error.params).toEqual({ reason: 'step_up_required' })
    const v = await verifiedOwner('10.0.1.5')
    const member = await addMember(h, v, { username: 'mia', ip: '10.0.1.6' })
    expect((await member.client.try('POST', '/api/me/mfa/recovery-codes')).status).toBe(403)
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM user_mfa_recovery WHERE used_at IS NULL AND user_id = (SELECT id FROM users WHERE username = 'olga')").get()).toEqual({ n: 10 })
  })

  test('new recovery codes: ten new ones, the old ones stop working, the count is back to ten, audited without codes', async () => {
    // spend one so the count shows it (a recovery code steps the sign-in up)
    const s = h.client({ ip: '10.0.1.7' })
    await s.login('olga', OWNER_PW)
    await s.call('POST', '/api/me/mfa/verify', { code: recovery[0]! })
    expect((await s.call('GET', '/api/me')).session.stepUp.recoveryLeft).toBe(9)
    const r = await s.call('POST', '/api/me/mfa/recovery-codes')
    expect(r.recoveryCodes).toHaveLength(10)
    expect(new Set(r.recoveryCodes).size).toBe(10)
    expect(r.recoveryCodes.some((c: string) => recovery.includes(c))).toBe(false)
    expect((await s.call('GET', '/api/me')).session.stepUp.recoveryLeft).toBe(10)
    const old = h.client({ ip: '10.0.1.8' })
    await old.login('olga', OWNER_PW)
    expect((await old.try('POST', '/api/me/mfa/verify', { code: recovery[1]! })).status).toBe(400)
    expect((await old.call('POST', '/api/me/mfa/verify', { code: r.recoveryCodes[0] })).ok).toBe(true)
    const rows = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'auth.mfa_recovery_renewed'").all() as { detail: string | null }[]
    expect(rows).toHaveLength(1)
    const all = JSON.stringify(h.ctx.db.query('SELECT * FROM audit_log').all())
    for (const c of r.recoveryCodes) expect(all).not.toContain(c)
  })
})

describe('enrolment confirms only the secret its code was checked against', () => {
  test('a new enrolment started between the check and the switch is not turned on', async () => {
    const { confirmEnrolment, startEnrolment } = await import('../../server/src/auth/mfa')
    const h = await harness('admin-mfa-race', {}, { mfa: true })
    try {
      await withOwner(h)
      const id = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
      const first = startEnrolment(h.ctx, id, 'olga', h.auth.now())!
      // the row the confirm read is replaced before its UPDATE: simulated by a second start after reading the code
      const code = codeFor(first.secret, h.auth.now())
      startEnrolment(h.ctx, id, 'olga', h.auth.now())
      expect(confirmEnrolment(h.ctx, id, code, h.auth.now())).toBeNull()
      expect((h.ctx.db.query('SELECT enabled_at FROM user_mfa WHERE user_id = ?').get(id) as { enabled_at: string | null }).enabled_at).toBeNull()
    } finally { await h.close() }
  })
})

describe('step-up method changes are told; the owner sees who has a method', () => {
  test('enrolment, new codes, a removal and a reset notify the person and the owner (every admin for the owner\'s own); mfaOn lists who has one', async () => {
    const h = await harness('admin-mfa-notify', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      const notices = (action: string) => (h.ctx.db.query(`SELECT u.username AS who FROM credential_change_notices n JOIN users u ON u.id = n.user_id WHERE n.action = ? ORDER BY u.username`).all(action) as { who: string }[]).map((r) => r.who)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      // the owner's own: the owner (and every admin, none yet)
      expect(notices('signin_mfa_enrolled')).toEqual(['olga'])
      const ownerId = (await owner.call('GET', '/api/me')).user.id
      const adam = await addMember(h, owner, { username: 'adam', role: 'admin', ip: '10.0.2.1' })
      await addMember(h, owner, { username: 'amy', role: 'admin', ip: '10.0.2.2' })
      // the owner sees who has a method; an admin's list does not carry it
      expect((await owner.call('GET', '/api/admin/users')).mfaOn).toEqual([ownerId])
      h.ctx.db.query('DELETE FROM credential_change_notices').run()
      const ae = await adam.client.call('POST', '/api/me/mfa/enrol', { password: adam.password })
      await adam.client.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(ae.secret, h.auth.now()) })
      expect((await adam.client.call('GET', '/api/admin/users')).mfaOn).toBeUndefined()
      // an admin's: the admin and the owner, not the other admin
      expect(notices('signin_mfa_enrolled')).toEqual(['adam', 'olga'])
      expect(new Set((await owner.call('GET', '/api/admin/users')).mfaOn)).toEqual(new Set([ownerId, adam.id]))
      await adam.client.call('POST', '/api/me/mfa/recovery-codes')
      expect(notices('signin_mfa_codes_renewed')).toEqual(['adam', 'olga'])
      // the admin removes their own authenticator (a stepped-up sign-in): told as that removal; no method, no codes left
      await adam.client.call('DELETE', '/api/me/mfa/totp')
      expect(notices('signin_mfa_app_removed')).toEqual(['adam', 'olga'])
      expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM user_mfa_recovery WHERE user_id = ?').get(adam.id)).toEqual({ n: 0 })
      expect((await owner.call('GET', '/api/admin/users')).mfaOn).toEqual([ownerId])
      h.ctx.db.query('DELETE FROM credential_change_notices').run()
      // enrols again (no method now: the password) and the owner resets it
      const c2 = h.client({ ip: '10.0.2.3' })
      await c2.login('adam', adam.password)
      const ae2 = await c2.call('POST', '/api/me/mfa/enrol', { password: adam.password })
      await c2.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(ae2.secret, h.auth.now() + 30_000) })
      await owner.call('POST', `/api/admin/users/${adam.id}/mfa-reset`, { password: OWNER_PW })
      expect(notices('signin_mfa_reset')).toEqual(['adam', 'olga'])
      expect((await owner.call('GET', '/api/admin/users')).mfaOn).toEqual([ownerId])
      // the owner's Activity reads it as a sign-in change
      const inbox = await owner.call('GET', '/api/notifications')
      expect(JSON.stringify(inbox)).toContain('signin_mfa_reset')
    } finally { await h.close() }
  })
})

describe('the owner resets a person whose only way is a passkey or a text number', () => {
  test('a passkey-only and a phone-only admin are in mfaOn, can be reset, and nothing of their two-step check is left', async () => {
    const h = await harness('admin-mfa-reset-any', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const ownerId = (await owner.call('GET', '/api/me')).user.id
      const pia = await addMember(h, owner, { username: 'pia', role: 'admin', ip: '10.0.3.1' })
      const sam = await addMember(h, owner, { username: 'sam', role: 'admin', ip: '10.0.3.2' })
      const pat = await addMember(h, owner, { username: 'pat', role: 'admin', ip: '10.0.3.3' })
      const db = h.ctx.db
      const at = new Date(h.auth.now()).toISOString()
      // pia: one passkey (and an open challenge), nothing else
      db.query("INSERT INTO user_webauthn (id, user_id, credential_id, public_key, rp_id, name, created_at) VALUES ('pk1', ?, 'cred-1', 'key', 'localhost', 'MacBook', ?)").run(pia.id, at)
      db.query("INSERT INTO webauthn_challenges (id, user_id, session_id, purpose, challenge, origin, rp_id, expires_at, created_at) VALUES ('ch1', ?, 's', 'step_up', 'c', 'http://localhost', 'localhost', ?, ?)").run(pia.id, at, at)
      // sam: a verified text number (and a sent code), nothing else; a pending number alone would not count
      db.query("INSERT INTO mfa_sms (id, user_id, phone_enc, last4, country, consent_at, verified_at, created_at) VALUES ('sm1', ?, 'e', '1234', 'KR', ?, ?, ?)").run(sam.id, at, at, at)
      db.query("INSERT INTO mfa_sms_codes (id, user_id, sms_id, session_id, purpose, code_hash, expires_at, used_at, result, created_at) VALUES ('sc1', ?, 'sm1', 's', 'step_up', NULL, ?, NULL, 'accepted', ?)").run(sam.id, at, at)
      // pat: a number still being confirmed only: no way yet, so not in mfaOn
      db.query("INSERT INTO mfa_sms (id, user_id, phone_enc, last4, country, consent_at, verified_at, created_at) VALUES ('sm2', ?, 'e', '5678', 'KR', ?, NULL, ?)").run(pat.id, at, at)
      // both: recovery codes, a trusted device, a stepped-up sign-in, a known network and a step-up lock
      for (const [u, method] of [[pia.id, 'passkey:pk1'], [sam.id, 'sms:sm1']] as const) {
        db.query("INSERT INTO user_mfa_recovery (user_id, code_hash) VALUES (?, 'h')").run(u)
        trustDevice(db, u, { client: 'web', userAgent: null }, h.auth.now(), method)
        db.query('UPDATE sessions SET mfa_at = ?, mfa_checked_at = ? WHERE user_id = ?').run(at, at, u)
        db.query("INSERT INTO mfa_code_nets (user_id, net, last_at) VALUES (?, '10.0.3.0', ?)").run(u, at)
        db.query('UPDATE users SET step_up_locked_until = ? WHERE id = ?').run(at, u)
      }
      expect(new Set((await owner.call('GET', '/api/admin/users')).mfaOn)).toEqual(new Set([ownerId, pia.id, sam.id]))
      // the same rows for both, after a reset: none
      const left = (u: string) => Object.fromEntries(([
        ['user_mfa', 'SELECT COUNT(*) AS n FROM user_mfa WHERE user_id = ?'],
        ['user_mfa_recovery', 'SELECT COUNT(*) AS n FROM user_mfa_recovery WHERE user_id = ?'],
        ['user_webauthn', 'SELECT COUNT(*) AS n FROM user_webauthn WHERE user_id = ?'],
        ['webauthn_challenges', 'SELECT COUNT(*) AS n FROM webauthn_challenges WHERE user_id = ?'],
        ['mfa_sms', 'SELECT COUNT(*) AS n FROM mfa_sms WHERE user_id = ?'],
        ['mfa_sms_codes', 'SELECT COUNT(*) AS n FROM mfa_sms_codes WHERE user_id = ?'],
        ['mfa_trusted_devices', 'SELECT COUNT(*) AS n FROM mfa_trusted_devices WHERE user_id = ?'],
        ['stepped_up_sessions', 'SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND (mfa_at IS NOT NULL OR mfa_checked_at IS NOT NULL)'],
        ['google', 'SELECT COUNT(*) AS n FROM users WHERE id = ? AND google_mfa_seen_at IS NOT NULL'],
        ['mfa_code_nets', 'SELECT COUNT(*) AS n FROM mfa_code_nets WHERE user_id = ?'],
        ['locked', 'SELECT COUNT(*) AS n FROM users WHERE id = ? AND step_up_locked_until IS NOT NULL'],
      ] as const).map(([k, q]) => [k, (db.query(q).get(u) as { n: number }).n]))
      const none = { user_mfa: 0, user_mfa_recovery: 0, user_webauthn: 0, webauthn_challenges: 0, mfa_sms: 0, mfa_sms_codes: 0, mfa_trusted_devices: 0, stepped_up_sessions: 0, google: 0, mfa_code_nets: 0, locked: 0 }
      expect(left(pia.id)).not.toEqual(none)
      expect(left(sam.id)).not.toEqual(none)
      await owner.call('POST', `/api/admin/users/${pia.id}/mfa-reset`, { password: OWNER_PW })
      expect(left(pia.id)).toEqual(none)
      expect(new Set((await owner.call('GET', '/api/admin/users')).mfaOn)).toEqual(new Set([ownerId, sam.id]))
      await owner.call('POST', `/api/admin/users/${sam.id}/mfa-reset`, { password: OWNER_PW })
      expect(left(sam.id)).toEqual(none)
      expect((await owner.call('GET', '/api/admin/users')).mfaOn).toEqual([ownerId])
      // their sign-ins ended too; the reset is audited as one that removed something
      expect(db.query('SELECT COUNT(*) AS n FROM sessions WHERE user_id IN (?, ?)').get(pia.id, sam.id)).toEqual({ n: 0 })
      const audits = db.query("SELECT detail FROM audit_log WHERE action = 'auth.mfa_reset' ORDER BY rowid").all() as { detail: string }[]
      expect(audits.map((a) => JSON.parse(a.detail).had)).toEqual([true, true])
    } finally { await h.close() }
  })
})
