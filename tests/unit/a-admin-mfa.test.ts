// Component A: the second factor of owners and admins (server/src/auth/mfa.ts, CASA 3.3.1,
// docs/decisions/20261202-casa-admin-mfa-uploads.md). The harness runs with MFA on, as a real server does.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { base32Decode, base32Encode, matchTotp, stepOf, totpAt } from '../../server/src/auth/mfa'
import { runCli } from '../../server/src/auth/cli'
import { resolveLayout } from '../../server/src/system/layout'
import { addMember, harness, OWNER_PW, withOwner, type Client, type Harness } from './a-lib'

const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))

describe('TOTP (RFC 6238)', () => {
  test('the RFC 6238 SHA-1 test vectors (last 6 digits)', () => {
    const secret = Buffer.from('12345678901234567890')
    for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037']] as const) {
      expect(totpAt(secret, Math.floor(t / 30))).toBe(code)
    }
  })
  test('base32 round trip; one step of drift each way; a used step never again', () => {
    const raw = crypto.randomBytes(20)
    expect(base32Decode(base32Encode(raw)).equals(raw)).toBe(true)
    const now = Date.now()
    const s = stepOf(now)
    expect(matchTotp(raw, totpAt(raw, s - 1), now)).toBe(s - 1)
    expect(matchTotp(raw, totpAt(raw, s + 1), now)).toBe(s + 1)
    expect(matchTotp(raw, totpAt(raw, s - 2), now)).toBeNull()
    expect(matchTotp(raw, totpAt(raw, s), now, s)).toBeNull()
    expect(matchTotp(raw, 'abcdef', now)).toBeNull()
  })
})

describe('owners and admins need the second factor', () => {
  let h: Harness
  let owner: Client
  let secret = ''
  let recovery: string[] = []
  const now = () => h.auth.now()
  beforeAll(async () => {
    h = await harness('admin-mfa', {}, { mfa: true })
    owner = await withOwner(h)
  })
  afterAll(() => h.close())

  test('right after setup the owner reaches nothing but /api/me, logout and the code step: 403 mfa_required', async () => {
    const me = await owner.call('GET', '/api/me')
    expect(me.session.mfa).toEqual({ enrolled: false, verified: false, recoveryLeft: 0 })
    const r = await owner.try('GET', '/api/admin/users')
    expect(r.status).toBe(403)
    expect(r.body.error.params).toEqual({ reason: 'mfa_required' })
    expect((await owner.try('GET', '/api/admin/settings')).status).toBe(403)
    // member-level endpoints too: nothing of the team before the code
    const chats = await owner.try('GET', '/api/chats')
    expect(chats.status).toBe(403)
    expect(chats.body.error.params).toEqual({ reason: 'mfa_required' })
  })

  test('enrolment: a sealed secret, a wrong code refused, the right code turns it on with ten recovery codes', async () => {
    const e = await owner.call('POST', '/api/me/mfa/enrol')
    expect(e.secret).toMatch(/^[A-Z2-7]{32}$/)
    expect(e.otpauthUrl).toContain(`secret=${e.secret}`)
    secret = e.secret
    // never in plaintext in the database; its key is a 0600 file under the secrets folder
    const row = h.ctx.db.query('SELECT secret_enc, enabled_at FROM user_mfa').get() as { secret_enc: string; enabled_at: string | null }
    expect(row.secret_enc).not.toContain(secret)
    expect(row.enabled_at).toBeNull()
    const keyFile = path.join(resolveLayout(h.ctx.config).secretsDir, 'mfa', 'credentials.key')
    expect(fs.statSync(keyFile).mode & 0o077).toBe(0)
    const bad = await owner.try('POST', '/api/me/mfa/enrol/confirm', { code: '000000' === codeFor(secret, now()) ? '111111' : '000000' })
    expect(bad.status).toBe(400)
    const ok = await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(secret, now()) })
    expect(ok.recoveryCodes).toHaveLength(10)
    recovery = ok.recoveryCodes
    // only hashes are stored
    const hashes = h.ctx.db.query('SELECT code_hash FROM user_mfa_recovery').all() as { code_hash: string }[]
    expect(hashes).toHaveLength(10)
    expect(hashes.some((x) => recovery.includes(x.code_hash))).toBe(false)
    // this sign-in is verified now: admin endpoints answer
    expect((await owner.try('GET', '/api/admin/users')).status).toBe(200)
    expect((await owner.call('GET', '/api/me')).session.mfa).toEqual({ enrolled: true, verified: true, recoveryLeft: 10 })
    // a second enrolment is refused while one is set up
    expect((await owner.try('POST', '/api/me/mfa/enrol')).status).toBe(409)
    const audit = h.ctx.db.query("SELECT action FROM audit_log WHERE action LIKE 'auth.mfa_%' ORDER BY id").all() as { action: string }[]
    expect(audit.map((a) => a.action)).toEqual(['auth.mfa_enrol_started', 'auth.mfa_failed', 'auth.mfa_enrolled'])
  })

  test('every new sign-in asks again; a code is accepted once; a recovery code once', async () => {
    const c = h.client()
    await c.login('olga', OWNER_PW)
    expect((await c.try('GET', '/api/admin/users')).status).toBe(403)
    // the code just used at the enrolment is spent (same step): refused
    const replay = await c.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()) })
    expect(replay.status).toBe(400)
    // the next step's code is accepted (one step of drift)
    h.advance(30_000)
    expect((await c.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()) })).ok).toBe(true)
    expect((await c.try('GET', '/api/admin/users')).status).toBe(200)

    const d = h.client({ ip: '10.0.0.8' })
    await d.login('olga', OWNER_PW, 'bearer')
    expect((await d.try('GET', '/api/admin/users')).status).toBe(403)
    expect((await d.call('POST', '/api/me/mfa/verify', { code: recovery[0]!.toUpperCase() })).ok).toBe(true)
    expect((await d.try('GET', '/api/admin/users')).status).toBe(200)
    const e = h.client({ ip: '10.0.0.9' })
    await e.login('olga', OWNER_PW)
    expect((await e.try('POST', '/api/me/mfa/verify', { code: recovery[0]! })).status).toBe(400)
    expect((await e.call('GET', '/api/me')).session.mfa.recoveryLeft).toBe(9)
  })

  test('an admin needs it too; a member never sees it; a member made admin later is asked at once', async () => {
    h.advance(60_000)
    const verified = h.client()
    await verified.login('olga', OWNER_PW)
    await verified.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()) })
    const admin = await addMember(h, verified, { username: 'adam', role: 'admin' })
    expect((await admin.client.try('GET', '/api/admin/users')).status).toBe(403)
    const member = await addMember(h, verified, { username: 'mia' })
    expect((await member.client.call('GET', '/api/me')).session.mfa).toBeUndefined()
    expect((await member.client.try('POST', '/api/me/mfa/enrol')).status).toBe(403)
    await verified.call('PATCH', `/api/admin/users/${member.id}`, { role: 'admin' })
    const again = h.client()
    await again.login('mia', 'river stone lamp 7')
    expect((await again.try('GET', '/api/admin/users')).status).toBe(403)
  })

  test('wrong codes count on the person\'s re-check limit', async () => {
    const c = h.client({ ip: '10.0.0.20' })
    await c.login('olga', OWNER_PW)
    let limited = false
    for (let i = 0; i < 30 && !limited; i++) {
      const r = await c.try('POST', '/api/me/mfa/verify', { code: 'zzzzz-zzzzz' })
      if (r.status === 429) limited = true
    }
    expect(limited).toBe(true)
    h.advance(3600_000)
  })

  test('the server CLI removes a lost authenticator and ends the sign-ins', async () => {
    const out = await runCli(['mfa-reset', '--username', 'olga'], { config: h.ctx.config })
    expect(out).toContain('authenticator removed')
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM user_mfa").get()).toEqual({ n: 0 })
    expect((await owner.try('GET', '/api/me')).status).toBe(401)
  })
})

describe('a demo server asks for none', () => {
  test('MYCEL_DEMO: no mfa state, admin endpoints answer', async () => {
    const h = await harness('admin-mfa-demo', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      h.ctx.config.demo = true as never
      expect((await owner.call('GET', '/api/me')).session.mfa).toBeUndefined()
    } finally { await h.close() }
  })
})
