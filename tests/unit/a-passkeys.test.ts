// Passkeys for the admin step-up (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 4 and "Tests";
// server/src/auth/passkeys.ts, routes/auth.ts, migration 145_a), with a software authenticator (a-passkey-soft.ts):
//   - adding the first passkey needs the password again (trust on first use), a later one (or the authenticator) a step-up
//     of the last 10 minutes; a credential another person registered is refused; the
//     options name the team's own host as relying party, require user verification and carry a random user handle;
//   - keeping it steps the sign-in up, trusts the device (recording the passkey), makes ten recovery codes, and tells
//     the person and the owners; a step-up with it in a new sign-in;
//   - refused: a replayed challenge, another sign-in's challenge, an expired one, another origin (in clientDataJSON or
//     the request), another rp id, no user verification, another person's credential or user handle;
//   - a counter that goes back marks it suspect: refused from then on, its devices and every sign-in's step-up end, it
//     still counts as a method;
//   - removing it ends only the devices it trusted, never the last method; adding a second one ends no device;
//   - mfa-reset and becoming a member remove the passkeys; a page at an address cannot have one.
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PASSKEY_CHALLENGE_MS, passkeyName, passkeyPage } from '../../server/src/auth/passkeys'
import { androidAppOrigins } from '../../shared/src/app-links'
import { recentStepUpOrEnd, resetMfa } from '../../server/src/auth/mfa'
import { googleSteppedUp } from '../../server/src/auth/google-login'
import { addMember, harness, OWNER_PW, withOwner, type Client, type Harness } from './a-lib'
import { SoftAuthenticator } from './a-passkey-soft'

setDefaultTimeout(60_000)
const PAGE = 'http://team.localhost'
const ORIGIN = { origin: PAGE }
let h: Harness, owner: Client, n = 0
afterEach(async () => { await h?.close() })
const uid = (username: string) => (h.ctx.db.query('SELECT id FROM users WHERE username = ?').get(username) as { id: string }).id
async function setup(name: string) {
  h = await harness(`passkey-${name}-${++n}`, {}, { mfa: 'default' })
  owner = await withOwner(h)
}
/** the owner adds a passkey (the first one with the password) and keeps it */
async function addPasskey(c: Client = owner, auth = new SoftAuthenticator(), body: Record<string, unknown> = { password: OWNER_PW }) {
  const { options } = await c.call('POST', '/api/me/mfa/passkeys/register/start', body, ORIGIN)
  const made = auth.create(options, PAGE)
  const r = await c.call('POST', '/api/me/mfa/passkeys/register', { credential: made.json, device: 'Chrome on macOS' }, ORIGIN)
  return { auth, options, made, recovery: r.recoveryCodes as string[] }
}
const signIn = async (ip: string) => { const c = h.client({ ip }); await c.login('olga', OWNER_PW); return c }
const verified = async (c: Client) => (await c.call('GET', '/api/me')).session.stepUp.verified as boolean
const startCheck = async (c: Client) => (await c.call('POST', '/api/me/mfa/passkeys/check/start', undefined, ORIGIN)).options

describe('adding a passkey', () => {
  test('the first needs the password; the options: this host, user verification, a random handle, attestation none', async () => {
    await setup('first')
    const no = await owner.try('POST', '/api/me/mfa/passkeys/register/start', {}, ORIGIN)
    expect(no.status).toBe(403)
    expect(no.body.error.params.reason).toBe('reauth_required')
    const { options, made, recovery } = await addPasskey()
    expect(options.rp).toEqual({ id: 'team.localhost', name: expect.any(String) })
    expect(options.authenticatorSelection).toMatchObject({ residentKey: 'preferred', userVerification: 'required' })
    expect(options.attestation).toBe('none')
    expect(options.pubKeyCredParams.map((p: { alg: number }) => p.alg)).toEqual([-7, -257])
    expect(Buffer.from(options.user.id, 'base64url')).toHaveLength(32)
    expect(options.user.id).not.toContain(uid('olga'))
    expect(recovery).toHaveLength(10)
    const me = await owner.call('GET', '/api/me')
    expect(me.session.stepUp).toMatchObject({ verified: true, methods: { passkey: true }, recoveryLeft: 10 })
    expect(owner.device).toBeTruthy()
    const row = h.ctx.db.query('SELECT credential_id, rp_id, name FROM user_webauthn').get() as { credential_id: string; rp_id: string; name: string }
    expect(row).toEqual({ credential_id: made.json.id, rp_id: 'team.localhost', name: 'Chrome on macOS' })
    expect((h.ctx.db.query('SELECT method_id FROM mfa_trusted_devices').get() as { method_id: string }).method_id).toMatch(/^passkey:/)
    const audit = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'auth.mfa_passkey_added'").get() as { detail: string }
    expect(JSON.parse(audit.detail).name).toBe('Chrome on macOS')
    // the credential id is never in the audit
    expect(audit.detail).not.toContain(made.json.id)
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM credential_change_notices WHERE action = 'signin_passkey_added'").get()).toEqual({ n: 1 })
    const list = await owner.call('GET', '/api/me/mfa/passkeys', undefined, ORIGIN)
    expect(list.items).toEqual([expect.objectContaining({ name: 'Chrome on macOS', synced: false, suspect: false, here: true })])
    expect(JSON.stringify(list)).not.toContain(made.json.id)
  })

  // docs/AGENTS/plan/20261215-1303-desktop-passkey-stepup.md: the page asks the system's sheet only where one can be
  test('Me says whether a passkey can be elsewhere: synced, roaming; a Touch ID one bound to its device says neither', async () => {
    await setup('reach')
    await addPasskey()
    const methods = async () => (await owner.call('GET', '/api/me')).session.stepUp.methods
    // the soft authenticator says internal + hybrid: hybrid alone is no sign it travels (a Touch ID or Windows Hello
    // passkey may list it)
    expect(await methods()).toEqual({ totp: false, google: false, sms: false, passkey: true })
    // a security key
    h.ctx.db.query(`UPDATE user_webauthn SET transports = '["usb","nfc"]'`).run()
    expect(await methods()).toMatchObject({ passkey: true, passkeyRoaming: true })
    expect((await methods()).passkeySynced).toBeUndefined()
    // the owner's case (qa.trina.app, 2026-12-15): Touch ID in the desktop app, transports internal, not backed up
    h.ctx.db.query(`UPDATE user_webauthn SET transports = '["internal"]', backed_up = 0`).run()
    expect(await methods()).toEqual({ totp: false, google: false, sms: false, passkey: true })
    h.ctx.db.query('UPDATE user_webauthn SET backed_up = 1').run()
    expect(await methods()).toMatchObject({ passkey: true, passkeySynced: true })
    // unknown transports: it may travel
    h.ctx.db.query('UPDATE user_webauthn SET transports = NULL, backed_up = 0').run()
    expect(await methods()).toMatchObject({ passkeyRoaming: true })
    // a suspect one is refused at the check: it says nothing of where one can be
    h.ctx.db.query("UPDATE user_webauthn SET suspect_at = '2026-12-15T00:00:00.000Z'").run()
    expect(await methods()).toEqual({ totp: false, google: false, sms: false, passkey: true })
  })

  test('a second one needs a stepped-up sign-in, keeps the codes and ends no device', async () => {
    await setup('second')
    const first = await addPasskey()
    const other = await signIn('10.0.0.40')
    const r = await other.try('POST', '/api/me/mfa/passkeys/register/start', { password: OWNER_PW }, ORIGIN)
    expect(r.status).toBe(403)
    expect(r.body.error.params.reason).toBe('step_up_required')
    const again = await owner.call('POST', '/api/me/mfa/passkeys/register/start', {}, ORIGIN)
    // the person's passkeys for this host are excluded
    expect(again.options.excludeCredentials.map((c: { id: string }) => c.id)).toEqual([first.made.json.id])
    const second = new SoftAuthenticator().create(again.options, PAGE)
    expect((await owner.call('POST', '/api/me/mfa/passkeys/register', { credential: second.json }, ORIGIN)).recoveryCodes).toEqual([])
    // the first device still trusted
    const back = await signIn('10.0.0.41')
    back.device = owner.device
    expect(await verified(back)).toBe(true)
  })

  test('another way to confirm needs a recent step-up (10 minutes): an older one ends and is asked again, then it goes on', async () => {
    await setup('recent')
    const first = await addPasskey()
    h.advance(11 * 60_000)
    // a passkey: refused, and the sign-in's step-up ends so the app asks
    const r = await owner.try('POST', '/api/me/mfa/passkeys/register/start', {}, ORIGIN)
    expect(r.status).toBe(403)
    expect(r.body.error.params.reason).toBe('step_up_required')
    expect(await verified(owner)).toBe(false)
    // this device is trusted, yet it does not step the sign-in up again until a check is made
    expect(owner.device).toBeTruthy()
    expect(await verified(owner)).toBe(false)
    // the authenticator app the same
    const e = await owner.try('POST', '/api/me/mfa/enrol', {}, ORIGIN)
    expect(e.status).toBe(403)
    expect(e.body.error.params.reason).toBe('step_up_required')
    // a step-up now, and both go on
    await owner.call('POST', '/api/me/mfa/passkeys/check', { credential: first.auth.get(await startCheck(owner), PAGE, {}) }, ORIGIN)
    expect(await verified(owner)).toBe(true)
    expect((await owner.try('POST', '/api/me/mfa/passkeys/register/start', {}, ORIGIN)).status).toBe(200)
    expect((await owner.try('POST', '/api/me/mfa/enrol', {}, ORIGIN)).status).toBe(200)
  })

  test('Google\'s 2-Step Verification at sign-in counts as a fresh check only when Google\'s sign-in is recent', async () => {
    await setup('google-fresh')
    const sid = (h.ctx.db.query('SELECT id FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(uid('olga')) as { id: string }).id
    const c = { req: { url: 'http://team.localhost/api/auth/google/callback', header: () => undefined, raw: new Request('http://team.localhost/') }, header: () => {} } as any
    const row = () => h.ctx.db.query('SELECT mfa_at, mfa_checked_at FROM sessions WHERE id = ?').get(sid) as { mfa_at: string | null; mfa_checked_at: string | null }
    const sec = (ms: number) => Math.floor(ms / 1000)
    // an open Google session whose 2-Step Verification was two days ago (a stolen browser): stepped up, not a check
    googleSteppedUp(c, h.ctx, uid('olga'), sid, 'sign-in', sec(h.auth.now() - 2 * 86400_000))
    expect(row().mfa_at).not.toBeNull()
    expect(row().mfa_checked_at).toBeNull()
    expect(recentStepUpOrEnd(h.ctx.db, sid, h.auth.now())).toBe(false)
    // Google's sign-in of a minute ago, or a re-check of just now: a check
    googleSteppedUp(c, h.ctx, uid('olga'), sid, 'sign-in', sec(h.auth.now() - 60_000))
    expect(row().mfa_checked_at).not.toBeNull()
    expect(recentStepUpOrEnd(h.ctx.db, sid, h.auth.now())).toBe(true)
    h.ctx.db.query('UPDATE sessions SET mfa_checked_at = NULL WHERE id = ?').run(sid)
    googleSteppedUp(c, h.ctx, uid('olga'), sid, 'confirm')
    expect(row().mfa_checked_at).not.toBeNull()
    // and revokeStepUp clears both (a revoked sign-in is no recent check)
    const { revokeStepUp } = await import('../../server/src/auth/mfa')
    revokeStepUp(h.ctx.db, [uid('olga')])
    expect(row()).toEqual({ mfa_at: null, mfa_checked_at: null })
  })

  test('a credential another person already registered is refused, and stays theirs', async () => {
    await setup('taken')
    const mine = await addPasskey()
    const bob = await addMember(h, owner, { username: 'bob', role: 'admin', password: 'Bob-password-0000-x' })
    const { options } = await bob.client.call('POST', '/api/me/mfa/passkeys/register/start', { password: 'Bob-password-0000-x' }, ORIGIN)
    // the same key pair and credential id answering bob's challenge
    const again = new SoftAuthenticator().create(options, PAGE, {}, mine.made.credential)
    const r = await bob.client.try('POST', '/api/me/mfa/passkeys/register', { credential: again.json }, ORIGIN)
    expect(r.status).toBe(400)
    expect(r.body.error.params.reason).toBe('passkey_failed')
    const rows = h.ctx.db.query('SELECT user_id FROM user_webauthn WHERE credential_id = ?').all(mine.made.json.id) as { user_id: string }[]
    expect(rows).toEqual([{ user_id: uid('olga') }])
    expect((await bob.client.call('GET', '/api/me')).session.stepUp.methods.passkey).toBe(false)
  })

  test('a page that cannot have a passkey (an address) answers 404 passkey_unavailable', async () => {
    await setup('ip')
    expect(passkeyPage('http://127.0.0.1:8080')).toBeNull()
    expect(passkeyPage('https://10.0.0.5')).toBeNull()
    expect(passkeyPage('http://acme.example')).toBeNull()
    expect(passkeyPage('https://acme.trina.app')).toEqual({ origin: 'https://acme.trina.app', rpId: 'acme.trina.app' })
    expect(passkeyPage('http://localhost:5173')).toEqual({ origin: 'http://localhost:5173', rpId: 'localhost' })
    const r = await owner.try('POST', '/api/me/mfa/passkeys/register/start', { password: OWNER_PW })
    expect(r.status).toBe(404)
    expect(r.body.error.params.reason).toBe('passkey_unavailable')
  })

  test('a passkey\'s name: the device the page named and the provider its AAGUID names', () => {
    expect(passkeyName('fbfc3007-154e-4ecc-8c0b-6e020557d7bd', 'Safari on macOS')).toBe('Safari on macOS · iCloud Keychain')
    expect(passkeyName(null, 'Chrome on Windows')).toBe('Chrome on Windows')
    expect(passkeyName('00000000-0000-0000-0000-000000000000', '')).toBe('Passkey')
  })
})

describe('a step-up with a passkey', () => {
  test('a new sign-in steps up with it; the device is trusted; the audit says passkey', async () => {
    await setup('check')
    const { auth } = await addPasskey()
    const c = await signIn('10.0.0.50')
    expect(await verified(c)).toBe(false)
    const options = await startCheck(c)
    expect(options.rpId).toBe('team.localhost')
    expect(options.userVerification).toBe('required')
    expect((await c.call('POST', '/api/me/mfa/passkeys/check', { credential: auth.get(options, PAGE) }, ORIGIN)).ok).toBe(true)
    expect(await verified(c)).toBe(true)
    expect(c.device).toBeTruthy()
    const rows = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'auth.mfa_verified'").all() as { detail: string }[]
    expect(rows.some((r) => JSON.parse(r.detail).method === 'passkey')).toBe(true)
  })

  test('the challenge is spent once, bound to the sign-in and expires after 5 minutes', async () => {
    await setup('challenge')
    const { auth } = await addPasskey()
    const c = await signIn('10.0.0.51')
    const options = await startCheck(c)
    const answer = auth.get(options, PAGE)
    // another sign-in of the same person cannot spend this sign-in's challenge
    const thief = await signIn('10.0.66.1')
    const stolen = await thief.try('POST', '/api/me/mfa/passkeys/check', { credential: answer }, ORIGIN)
    expect(stolen.status).toBe(400)
    expect(stolen.body.error.params.reason).toBe('passkey_failed')
    expect(await verified(thief)).toBe(false)
    expect((await c.try('POST', '/api/me/mfa/passkeys/check', { credential: answer }, ORIGIN)).status).toBe(200)
    // replayed: the challenge is gone
    const c2 = await signIn('10.0.0.52')
    expect((await c2.try('POST', '/api/me/mfa/passkeys/check', { credential: answer }, ORIGIN)).status).toBe(400)
    // a fresh one, answered after 5 minutes
    const late = await startCheck(c2)
    h.advance(PASSKEY_CHALLENGE_MS + 1000)
    expect((await c2.try('POST', '/api/me/mfa/passkeys/check', { credential: auth.get(late, PAGE) }, ORIGIN)).status).toBe(400)
    expect(await verified(c2)).toBe(false)
  })

  test('origin and rp id are bound: another origin in the answer or the request, another rp id, no user verification', async () => {
    await setup('bind')
    const { auth } = await addPasskey()
    const c = await signIn('10.0.0.53')
    const tryWith = async (bend: Parameters<SoftAuthenticator['get']>[2], headers = ORIGIN) => {
      const options = await startCheck(c)
      return (await c.try('POST', '/api/me/mfa/passkeys/check', { credential: auth.get(options, PAGE, bend) }, headers)).status
    }
    expect(await tryWith({ origin: 'http://evil.localhost' })).toBe(400)
    expect(await tryWith({ rpId: 'localhost' })).toBe(400)
    expect(await tryWith({ rpId: 'evil.localhost' })).toBe(400)
    expect(await tryWith({ uv: false })).toBe(400)
    expect(await tryWith({ type: 'webauthn.create' })).toBe(400)
    // the challenge was made for this page; the answer sent from another origin of the server is refused
    ;(h.ctx.config as any).publicOrigins = ['https://acme.trina.app']
    expect(await tryWith({}, { origin: 'https://acme.trina.app' })).toBe(400)
    expect(await verified(c)).toBe(false)
    expect(await tryWith({})).toBe(200)
  })

  test('the Android phone app: its own origin (android:apk-key-hash of our certificates) is accepted for this host; another app\'s is not', async () => {
    await setup('app-origin')
    const app = androidAppOrigins()
    expect(app.length).toBeGreaterThan(0)
    // made in the app: the WebView answers with the app's origin; the request still comes from the team page
    const auth = new SoftAuthenticator()
    const { options } = await owner.call('POST', '/api/me/mfa/passkeys/register/start', { password: OWNER_PW }, ORIGIN)
    const made = auth.create(options, PAGE, { origin: app[0] })
    expect((await owner.try('POST', '/api/me/mfa/passkeys/register', { credential: made.json }, ORIGIN)).status).toBe(200)
    const c = await signIn('10.0.0.57')
    const tryWith = async (bend: Parameters<SoftAuthenticator['get']>[2]) => {
      const o = await startCheck(c)
      return (await c.try('POST', '/api/me/mfa/passkeys/check', { credential: auth.get(o, PAGE, bend) }, ORIGIN)).status
    }
    // another app (another certificate), or the app's origin with another host's rp id: refused
    expect(await tryWith({ origin: `android:apk-key-hash:${Buffer.alloc(32, 7).toString('base64url')}` })).toBe(400)
    expect(await tryWith({ origin: app[0], rpId: 'evil.localhost' })).toBe(400)
    expect(await verified(c)).toBe(false)
    expect(await tryWith({ origin: app[app.length - 1] })).toBe(200)
    expect(await verified(c)).toBe(true)
  })

  test('registration is bound the same way: another origin, rp id, no user verification, a replayed challenge', async () => {
    await setup('reg-bind')
    const auth = new SoftAuthenticator()
    const tryWith = async (bend: Parameters<SoftAuthenticator['create']>[2]) => {
      const { options } = await owner.call('POST', '/api/me/mfa/passkeys/register/start', { password: OWNER_PW }, ORIGIN)
      return (await owner.try('POST', '/api/me/mfa/passkeys/register', { credential: auth.create(options, PAGE, bend).json }, ORIGIN)).status
    }
    expect(await tryWith({ origin: 'http://evil.localhost' })).toBe(400)
    expect(await tryWith({ rpId: 'evil.localhost' })).toBe(400)
    expect(await tryWith({ uv: false })).toBe(400)
    expect(await tryWith({ challenge: 'A'.repeat(43) })).toBe(400)
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM user_webauthn').get()).toEqual({ n: 0 })
    expect((await owner.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
  })

  test('the user is bound: another admin\'s passkey or user handle never steps up this sign-in', async () => {
    await setup('user')
    const mine = await addPasskey()
    const bob = await addMember(h, owner, { username: 'bob', role: 'admin', password: 'Bob-password-0000-x' })
    const bobs = await addPasskey(bob.client, new SoftAuthenticator(), { password: 'Bob-password-0000-x' })
    const c = await signIn('10.0.0.54')
    // bob's credential answering olga's challenge (allowCredentials named only hers)
    const options = await startCheck(c)
    expect((await c.try('POST', '/api/me/mfa/passkeys/check', { credential: bobs.auth.get(options, PAGE, {}, bobs.made.credential) }, ORIGIN)).status).toBe(400)
    // her credential with bob's user handle
    const o2 = await startCheck(c)
    expect((await c.try('POST', '/api/me/mfa/passkeys/check', { credential: mine.auth.get(o2, PAGE, { userHandle: bobs.options.user.id }) }, ORIGIN)).status).toBe(400)
    expect(await verified(c)).toBe(false)
  })

  test('a counter that goes back: suspect, refused from then on, its devices end, owners told, still a method', async () => {
    await setup('counter')
    const { auth, made } = await addPasskey()
    const c = await signIn('10.0.0.55')
    expect((await c.try('POST', '/api/me/mfa/passkeys/check', { credential: auth.get(await startCheck(c), PAGE, { counter: 5 }) }, ORIGIN)).status).toBe(200)
    const d = await signIn('10.0.0.56')
    const r = await d.try('POST', '/api/me/mfa/passkeys/check', { credential: auth.get(await startCheck(d), PAGE, { counter: 3 }) }, ORIGIN)
    expect(r.status).toBe(409)
    expect(r.body.error.params.reason).toBe('passkey_suspect')
    expect(await verified(d)).toBe(false)
    // every sign-in of the person loses its step-up (c was confirmed with it, the owner's at the set-up)
    expect(await verified(c)).toBe(false)
    expect(await verified(owner)).toBe(false)
    expect(h.ctx.db.query('SELECT suspect_at IS NOT NULL AS s FROM user_webauthn WHERE credential_id = ?').get(made.json.id)).toEqual({ s: 1 })
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'auth.mfa_passkey_suspect'").get()).toEqual({ n: 1 })
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM credential_change_notices WHERE action = 'signin_passkey_suspect'").get()).not.toEqual({ n: 0 })
    // the devices it trusted end (the owner's from the set-up, c's from its check)
    const back = await signIn('10.0.0.57')
    back.device = c.device
    expect(await verified(back)).toBe(false)
    // no check is started with it any more; it still counts as a method (no trust on first use)
    expect((await d.try('POST', '/api/me/mfa/passkeys/check/start', undefined, ORIGIN)).status).toBe(404)
    expect((await d.call('GET', '/api/me')).session.stepUp.methods.passkey).toBe(true)
    expect((await d.try('POST', '/api/me/mfa/passkeys/register/start', { password: OWNER_PW }, ORIGIN)).body.error.params.reason).toBe('step_up_required')
    // a counter that stays at zero (authenticators without one) is fine
    expect(passkeyPage(PAGE)).not.toBeNull()
  })

  test('a passkey without a counter (always 0) keeps working', async () => {
    await setup('zero')
    const { auth } = await addPasskey()
    for (const ip of ['10.0.0.60', '10.0.0.61']) {
      const c = await signIn(ip)
      expect((await c.try('POST', '/api/me/mfa/passkeys/check', { credential: auth.get(await startCheck(c), PAGE, { counter: 0 }) }, ORIGIN)).status).toBe(200)
    }
  })
})

describe('removing and resetting', () => {
  test('removing a passkey ends only its devices; the last method cannot be removed', async () => {
    await setup('remove')
    const first = await addPasskey()
    const firstDevice = owner.device
    const secondAuth = new SoftAuthenticator()
    const { options } = await owner.call('POST', '/api/me/mfa/passkeys/register/start', {}, ORIGIN)
    await owner.call('POST', '/api/me/mfa/passkeys/register', { credential: secondAuth.create(options, PAGE).json, trustDevice: false }, ORIGIN)
    // a device trusted by the second passkey
    const c = await signIn('10.0.0.70')
    await c.call('POST', '/api/me/mfa/passkeys/check', { credential: secondAuth.get(await startCheck(c), PAGE) }, ORIGIN)
    const list = (await owner.call('GET', '/api/me/mfa/passkeys', undefined, ORIGIN)).items as { id: string }[]
    const firstId = (h.ctx.db.query('SELECT id FROM user_webauthn WHERE credential_id = ?').get(first.made.json.id) as { id: string }).id
    expect(list.map((x) => x.id)).toContain(firstId)
    await owner.call('DELETE', `/api/me/mfa/passkeys/${firstId}`)
    // the owner's device (trusted by the first) ends; c's (trusted by the second) stays
    const a = await signIn('10.0.0.71'); a.device = firstDevice
    expect(await verified(a)).toBe(false)
    const b = await signIn('10.0.0.72'); b.device = c.device
    expect(await verified(b)).toBe(true)
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM credential_change_notices WHERE action = 'signin_passkey_removed'").get()).not.toEqual({ n: 0 })
    const last = (h.ctx.db.query('SELECT id FROM user_webauthn').get() as { id: string }).id
    const r = await b.try('DELETE', `/api/me/mfa/passkeys/${last}`)
    expect(r.status).toBe(409)
    expect(r.body.error.params.reason).toBe('last_method')
    // someone else's passkey id: not found
    expect((await b.try('DELETE', '/api/me/mfa/passkeys/nope')).status).toBe(404)
  })

  test('mfa-reset and becoming a member remove the passkeys', async () => {
    await setup('reset')
    await addPasskey()
    expect(resetMfa(h.ctx.db, uid('olga'))).toBe(true)
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM user_webauthn').get()).toEqual({ n: 0 })
    await addPasskey()
    const bob = await addMember(h, owner, { username: 'bob', role: 'admin', password: 'Bob-password-0000-x' })
    await addPasskey(bob.client, new SoftAuthenticator(), { password: 'Bob-password-0000-x' })
    await owner.call('PATCH', `/api/admin/users/${bob.id}`, { role: 'member' })
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM user_webauthn WHERE user_id = ?').get(bob.id)).toEqual({ n: 0 })
  })
})
