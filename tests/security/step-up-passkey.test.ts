// Passkeys for the admin step-up (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 4, "Tests":
// "tests/security/step-up-*.test.ts gains passkey cases; challenge reuse; another team's credential";
// server/src/auth/passkeys.ts), with the software authenticator of tests/unit/a-passkey-soft.ts:
//   - another team's server never accepts a passkey made for this team (its host is the relying party, and the
//     credential is not one of its people's), not even with a challenge of its own;
//   - a challenge is spent once: a captured answer, replayed in the same sign-in or another, steps nothing up;
//   - a passkey made on one address of the team is never offered on another (its rp id is that host);
//   - the step-up endpoints of a member answer nothing about passkeys.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { harness, OWNER_PW, withOwner, addMember } from '../unit/a-lib'
import { SoftAuthenticator } from '../unit/a-passkey-soft'

setDefaultTimeout(60_000)
const PAGE_A = 'http://acme.localhost'
const PAGE_B = 'http://other.localhost'

describe('passkey step-up security', () => {
  test('another team\'s server refuses this team\'s passkey; a replayed answer steps nothing up', async () => {
    const a = await harness('sec-passkey-a', {}, { mfa: 'default' })
    const b = await harness('sec-passkey-b', {}, { mfa: 'default' })
    try {
      // the same person's name and password on both teams
      await withOwner(a)
      await withOwner(b)
      const atA = { base: PAGE_A }
      const auth = new SoftAuthenticator()
      const ca = a.client(atA)
      await ca.login('olga', OWNER_PW)
      const { options } = await ca.call('POST', '/api/me/mfa/passkeys/register/start', { password: OWNER_PW }, { origin: PAGE_A })
      expect(options.rp.id).toBe('acme.localhost')
      await ca.call('POST', '/api/me/mfa/passkeys/register', { credential: auth.create(options, PAGE_A).json }, { origin: PAGE_A })
      // team B: olga there sets up her own passkey, then a sign-in of hers is answered with team A's credential
      const cb = b.client({ base: PAGE_B })
      await cb.login('olga', OWNER_PW)
      const own = new SoftAuthenticator()
      const reg = await cb.call('POST', '/api/me/mfa/passkeys/register/start', { password: OWNER_PW }, { origin: PAGE_B })
      await cb.call('POST', '/api/me/mfa/passkeys/register', { credential: own.create(reg.options, PAGE_B).json }, { origin: PAGE_B })
      const fresh = b.client({ base: PAGE_B, ip: '10.0.9.9' })
      await fresh.login('olga', OWNER_PW)
      // A's credential signing B's challenge for B's host, and for A's host: both refused
      const foreign = auth.credentials[0]!
      for (const bend of [{ rpId: 'other.localhost', origin: PAGE_B }, {}]) {
        const again = await fresh.call('POST', '/api/me/mfa/passkeys/check/start', undefined, { origin: PAGE_B })
        const r = await fresh.try('POST', '/api/me/mfa/passkeys/check', { credential: auth.get(again.options, PAGE_A, bend, foreign) }, { origin: PAGE_B })
        expect(r.status).toBe(400)
      }
      expect((await fresh.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
      // replay: a right answer spent once; the same answer again (this sign-in, another) is refused
      const c1 = a.client({ base: PAGE_A, ip: '10.0.0.21' })
      await c1.login('olga', OWNER_PW)
      const o1 = await c1.call('POST', '/api/me/mfa/passkeys/check/start', undefined, { origin: PAGE_A })
      const answer = auth.get(o1.options, PAGE_A)
      expect((await c1.try('POST', '/api/me/mfa/passkeys/check', { credential: answer }, { origin: PAGE_A })).status).toBe(200)
      expect((await c1.try('POST', '/api/me/mfa/passkeys/check', { credential: answer }, { origin: PAGE_A })).status).toBe(400)
      const c2 = a.client({ base: PAGE_A, ip: '10.0.0.22' })
      await c2.login('olga', OWNER_PW)
      await c2.call('POST', '/api/me/mfa/passkeys/check/start', undefined, { origin: PAGE_A })
      expect((await c2.try('POST', '/api/me/mfa/passkeys/check', { credential: answer }, { origin: PAGE_A })).status).toBe(400)
      expect((await c2.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
    } finally { await a.close(); await b.close() }
  })

  test('a passkey made on one address of the team is not offered on another; a member gets nothing', async () => {
    const h = await harness('sec-passkey-hosts', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      ;(h.ctx.config as any).publicOrigins = ['https://acme.trina.app']
      const auth = new SoftAuthenticator()
      const { options } = await owner.call('POST', '/api/me/mfa/passkeys/register/start', { password: OWNER_PW }, { origin: 'https://acme.trina.app' })
      expect(options.rp.id).toBe('acme.trina.app')
      await owner.call('POST', '/api/me/mfa/passkeys/register', { credential: auth.create(options, 'https://acme.trina.app').json }, { origin: 'https://acme.trina.app' })
      const local = h.client({ ip: '10.0.0.30' })
      await local.login('olga', OWNER_PW)
      const r = await local.try('POST', '/api/me/mfa/passkeys/check/start', undefined, { origin: 'http://team.localhost' })
      expect(r.status).toBe(404)
      expect(r.body.error.params.reason).toBe('no_passkey_here')
      // an origin that is not this server's is refused before anything (the CSRF check)
      expect((await local.try('POST', '/api/me/mfa/passkeys/check/start', undefined, { origin: 'https://evil.example' })).status).toBe(403)
      const member = await addMember(h, owner, { username: 'mia', role: 'member' })
      const m = await member.client.try('POST', '/api/me/mfa/passkeys/check/start', undefined, { origin: 'https://acme.trina.app' })
      expect(m.status).toBe(403)
      expect((await member.client.call('GET', '/api/me/mfa/passkeys')).items).toEqual([])
    } finally { await h.close() }
  })
})
