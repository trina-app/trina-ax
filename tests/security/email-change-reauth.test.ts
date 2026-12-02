// Security regression, area auth (CASA 2.4.1 / ASVS V2: re-authenticate before changing a sign-in identifier): the
// e-mail signs an account in (users.ts signInUser), and PATCH /api/me changed it with the session alone. Someone with
// the session (an unlocked browser, a stolen cookie or bearer token) could put their own address on the account and
// then use it as the account's sign-in name. Now the change needs the current password (or, for an account without
// one, a Google check: tests/unit/a-google-reauth.test.ts).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { addMember, harness, withOwner, type Client, type Harness } from '../unit/a-lib'

describe('a session alone cannot change the account\'s e-mail', () => {
  let h: Harness
  let owner: Client
  let victim: { client: Client; id: string; password: string }
  const emailOf = () => (h.ctx.db.query('SELECT email FROM users WHERE id = ?').get(victim.id) as { email: string | null }).email
  beforeAll(async () => {
    h = await harness('sec-email-change-reauth')
    owner = await withOwner(h, 'olga')
    victim = await addMember(h, owner, { username: 'vera', ip: '10.0.3.1' })
    await victim.client.call('PATCH', '/api/me', { email: 'vera@acme.example', password: victim.password })
  })
  afterAll(() => h.close())

  test('the stolen cookie session: no password, a guessed one, or a blank one: refused, the address stays', async () => {
    for (const body of [{ email: 'attacker@evil.example' }, { email: 'attacker@evil.example', password: 'guess guess 1' }, { email: null }]) {
      const r = await victim.client.try('PATCH', '/api/me', body)
      expect([400, 403]).toContain(r.status)
      expect(emailOf()).toBe('vera@acme.example')
    }
    // the attacker's address does not sign the account in
    expect((await h.client({ ip: '10.0.9.9' }).try('POST', '/api/auth/login', { username: 'attacker@evil.example', password: victim.password })).status).toBe(401)
  })

  test('a bearer token (an app session) is held to the same check', async () => {
    const app = h.client({ ip: '10.0.3.2' })
    await app.login('vera', victim.password, 'bearer')
    const r = await app.try('PATCH', '/api/me', { email: 'attacker@evil.example' })
    expect(r.status).toBe(400)
    expect(emailOf()).toBe('vera@acme.example')
  })

  test('control: the person with their password still changes it (the feature keeps working)', async () => {
    const r = await victim.client.try('PATCH', '/api/me', { email: 'vera.k@acme.example', password: victim.password })
    expect(r.status).toBe(200)
    expect(emailOf()).toBe('vera.k@acme.example')
  })
})
