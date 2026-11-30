// Component A: one's own e-mail is a sign-in name (users.ts signInUser), so Settings › Profile (PATCH /api/me) changes
// it only with the current password again (auth/reauth.ts requireReauth; the Google check for an account without one is
// in a-google-reauth.test.ts). Missing: 400 on body.password; wrong: 403, counted on the person's re-check limit; and
// neither says whether the address is taken (the 409) or uses up the hourly tries (the 429). Everything else in the
// profile still saves with the session alone.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { OWNER_PW, addMember, harness, withOwner, type Client, type Harness } from './a-lib'

setDefaultTimeout(60_000)
let h: Harness
let owner: Client
let mia: { client: Client; id: string; password: string }
const emailOf = (id: string) => (h.ctx.db.query('SELECT email FROM users WHERE id = ?').get(id) as { email: string | null }).email
const failures = (id: string) => (h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'auth.reauth_failed' AND target = ?").get(id) as { n: number }).n

beforeAll(async () => {
  h = await harness('a-email-change-reauth')
  owner = await withOwner(h)
  mia = await addMember(h, owner, { username: 'mia' })
  await owner.call('PATCH', '/api/me', { email: 'olga@acme.example', password: OWNER_PW })
})
afterAll(async () => { await h?.close() })

test('the name, the language and the preferences save without the password; the same e-mail again too', async () => {
  const r = await mia.client.try('PATCH', '/api/me', { name: 'Mia K', locale: 'en', prefs: { theme: 'dark' } })
  expect(r.status).toBe(200)
  expect(r.body.user.name).toBe('Mia K')
  expect((await mia.client.try('PATCH', '/api/me', { email: null })).status).toBe(200)
  await mia.client.call('PATCH', '/api/me', { email: 'mia@acme.example', password: mia.password })
  expect((await mia.client.try('PATCH', '/api/me', { email: 'mia@acme.example' })).status).toBe(200)
})

test('a new e-mail without the password: 400 on the password, nothing saved, nothing else in the request either', async () => {
  const r = await mia.client.try('PATCH', '/api/me', { name: 'Not Saved', email: 'mia.other@acme.example' })
  expect(r.status).toBe(400)
  expect(r.body.error.fields['body.password']).toBe('required')
  expect(emailOf(mia.id)).toBe('mia@acme.example')
  expect((h.ctx.db.query('SELECT name FROM users WHERE id = ?').get(mia.id) as { name: string }).name).toBe('Mia K')
})

test('taking the e-mail away needs it too', async () => {
  const r = await mia.client.try('PATCH', '/api/me', { email: null })
  expect(r.status).toBe(400)
  expect(emailOf(mia.id)).toBe('mia@acme.example')
})

test('a wrong password: 403 on the password, counted on the re-check limit, and no word about the address', async () => {
  const before = failures(mia.id)
  // an address another account has: still the password's refusal, not the 409 that would say it is taken
  const r = await mia.client.try('PATCH', '/api/me', { email: 'olga@acme.example', password: 'not my password 1' })
  expect(r.status).toBe(403)
  expect(r.body.error.fields['body.password']).toBe('wrong password')
  expect(r.body.error.params?.reason).not.toBe('email_in_use')
  expect(failures(mia.id)).toBe(before + 1)
  expect(emailOf(mia.id)).toBe('mia@acme.example')
})

test('the password and a Google check at once is refused', async () => {
  const r = await mia.client.try('PATCH', '/api/me', { email: 'mia.x@acme.example', password: mia.password, reauthFlow: '019a0000-0000-7000-8000-000000000000' })
  expect(r.status).toBe(400)
  expect(emailOf(mia.id)).toBe('mia@acme.example')
})

test('with the current password: the new e-mail is saved, and it signs the account in', async () => {
  const r = await mia.client.try('PATCH', '/api/me', { email: 'mia.new@acme.example', password: mia.password })
  expect(r.status).toBe(200)
  expect(r.body.user.email).toBe('mia.new@acme.example')
  const signedIn = await h.client({ ip: '10.0.0.9' }).login('mia.new@acme.example', mia.password)
  expect(signedIn.me.user.id).toBe(mia.id)
  // the taken address still answers 409 to the person who proved it is them
  const taken = await mia.client.try('PATCH', '/api/me', { email: 'olga@acme.example', password: mia.password })
  expect(taken.status).toBe(409)
})
