// Text-message (SMS) codes for the admin step-up (docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md "Tests"; server/src/auth/sms.ts,
// routes/auth.ts, migration 141_a). A fake hosting service checks every signed call and records the codes it would text.
//   - offered only on a hosted server whose hosting service says on; a self-installed one answers 404 and calls nobody;
//   - the code: 6 digits from randomInt, 10 minutes, single use, newest only, bound to its purpose and its sign-in;
//   - per-person limits; wrong SMS codes share the authenticator's locks;
//   - a confirmed number counts as a method even when texts are off, the hosting service is older, or the server is not
//     hosted any more (no trust-on-first-use path opens);
//   - enrol needs a step-up when a method exists; remove refused when no other method remains;
//   - add, change and remove tell the person and the owners;
//   - deviceBound unchanged for people without a number; a changed number ends its devices;
//   - mfa-reset and demotion delete the number and its sends; the number is never in a log, audit row or answer.
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { parseDriveBrokerAuthorization } from '@mycel/shared/cloud-protocol/drive-broker'
import { parseSmsSend, SMS_PATHS, smsSigningString, type SmsPath, type SmsSendRequest } from '@mycel/shared/cloud-protocol/sms'
import { base32Decode, hasStepUpMethod, resetMfa, stepOf, totpAt, trustDevice, useTrustedDevice } from '../../server/src/auth/mfa'
import { normalPhone, refreshSmsAvailability, setSmsGateway, smsWaitSec, sweepSms, SMS_PENDING_MS } from '../../server/src/auth/sms'
import { harness, OWNER_PW, withOwner, addMember, type Client, type Harness } from './a-lib'

setDefaultTimeout(60_000)
const ORIGIN = 'https://account.cp.test'
const PHONE = '+821098765432'
const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))

/** a fake hosting service: verifies the signature with the key it knows, records sends (and their codes), answers
 * `answers` in turn (200 by default), `available` as set */
class FakeCp {
  readonly key = crypto.generateKeyPairSync('ed25519').privateKey
  readonly publicKey = crypto.createPublicKey(this.key).export({ format: 'der', type: 'spki' }).toString('base64')
  sends: SmsSendRequest[] = []
  calls: { path: string; method: string }[] = []
  answers: Array<{ status: number; body?: unknown }> = []
  available: { status: number; body?: unknown } = { status: 200, body: { on: true, countries: ['KR'] } }
  readonly fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).slice(ORIGIN.length) as SmsPath
    this.calls.push({ path, method: init!.method ?? 'GET' })
    const body = String(init!.body)
    const auth = parseDriveBrokerAuthorization(new Headers(init!.headers).get('authorization'))!
    expect(auth.key).toBe(this.publicKey)
    const signed = smsSigningString(path, auth.ts, auth.nonce, crypto.createHash('sha256').update(body).digest('hex'))
    expect(crypto.verify(null, Buffer.from(signed, 'utf8'), crypto.createPublicKey({ key: Buffer.from(auth.key, 'base64'), format: 'der', type: 'spki' }), Buffer.from(auth.sig, 'base64'))).toBe(true)
    if (path === SMS_PATHS.available) return Response.json(this.available.body ?? {}, { status: this.available.status })
    expect(path).toBe(SMS_PATHS.send)
    const send = parseSmsSend(JSON.parse(body))
    expect(send).not.toBeNull()
    this.sends.push(send!)
    const next = this.answers.shift() ?? { status: 200 }
    return Response.json(next.status === 200 ? { ok: true, id: send!.id } : next.body ?? {}, { status: next.status })
  }) as typeof fetch
  gateway() { return { origin: ORIGIN, identity: () => ({ key: this.key, publicKey: this.publicKey }), fetch: this.fetch } }
  get last(): SmsSendRequest { return this.sends.at(-1)! }
}

let h: Harness, owner: Client, cp: FakeCp, n = 0
const logs: string[] = []
const log = { debug: (m: string, f?: unknown) => { logs.push(m + JSON.stringify(f ?? {})) }, info: (m: string, f?: unknown) => { logs.push(m + JSON.stringify(f ?? {})) }, warn: (m: string, f?: unknown) => { logs.push(m + JSON.stringify(f ?? {})) }, error: (m: string, f?: unknown) => { logs.push(m + JSON.stringify(f ?? {})) }, child: () => log } as any
const uid = (username: string) => (h.ctx.db.query('SELECT id FROM users WHERE username = ?').get(username) as { id: string }).id
async function hosted(name: string) {
  h = await harness(`sms-${name}-${++n}`, {}, { mfa: 'default', log })
  owner = await withOwner(h)
  ;(h.ctx.config as any).deployment = 'hosted'
  cp = new FakeCp()
  setSmsGateway(h.ctx, cp.gateway())
  await refreshSmsAvailability(h.ctx)
}
/** the owner adds their number as the first method (the password) and confirms it */
async function enrolSms(c: Client = owner, phone = '010 9876 5432') {
  const sent = await c.call('POST', '/api/me/mfa/sms/enrol', { phone, consent: true, password: OWNER_PW })
  const r = await c.call('POST', '/api/me/mfa/sms/enrol/confirm', { code: cp.last.code })
  // past the per-person minute, so the next send of a test is not refused for it
  h.advance(61_000)
  return { sent, recovery: r.recoveryCodes as string[] }
}
/** the owner's sign-ins count as stepped up (to add people in a test without a method of their own) */
const ownerSteppedUp = () => h.ctx.db.query("UPDATE sessions SET mfa_at = ? WHERE user_id = (SELECT id FROM users WHERE username = 'olga')").run(new Date(h.auth.now()).toISOString())
const signInAgain = async (ip = '10.0.0.8') => { const c = h.client({ ip }); await c.login('olga', OWNER_PW); return c }

beforeEach(() => { logs.length = 0 })
afterEach(async () => { await h?.close() })

describe('where it is offered', () => {
  test('a self-installed server: no SMS, 404 sms_unavailable, nobody is called', async () => {
    h = await harness(`sms-self-${++n}`, {}, { mfa: 'default' })
    owner = await withOwner(h)
    cp = new FakeCp()
    setSmsGateway(h.ctx, cp.gateway())
    const me = await owner.call('GET', '/api/me')
    expect(me.session.stepUp.smsAvailable).toBe(false)
    expect(me.session.stepUp.sms).toBeNull()
    const r = await owner.try('POST', '/api/me/mfa/sms/enrol', { phone: '01098765432', consent: true, password: OWNER_PW })
    expect(r.status).toBe(404)
    expect(r.body.error.params.reason).toBe('sms_unavailable')
    expect(cp.calls).toEqual([])
  })

  test('hosted: `available` is a signed POST, cached; off or a 404 hides Add', async () => {
    await hosted('avail')
    expect(cp.calls).toEqual([{ path: SMS_PATHS.available, method: 'POST' }])
    expect((await owner.call('GET', '/api/me')).session.stepUp.smsAvailable).toBe(true)
    // cached: the next reads ask nobody
    await owner.call('GET', '/api/me')
    expect(cp.calls.length).toBe(1)
    for (const a of [{ status: 200, body: { on: false, countries: [] } }, { status: 404, body: {} }]) {
      cp.available = a
      setSmsGateway(h.ctx, cp.gateway())
      await refreshSmsAvailability(h.ctx)
      expect((await owner.call('GET', '/api/me')).session.stepUp.smsAvailable).toBe(false)
      const r = await owner.try('POST', '/api/me/mfa/sms/enrol', { phone: '01098765432', consent: true, password: OWNER_PW })
      expect(r.body.error.params.reason).toBe('sms_unavailable')
    }
  })

  test('numbers: Korea mobile only at launch, as typed', () => {
    expect(normalPhone('010 9876 5432')).toEqual({ e164: PHONE, country: 'KR' })
    expect(normalPhone('+82 10-9876-5432')).toEqual({ e164: PHONE, country: 'KR' })
    expect(normalPhone('+82 010 9876 5432')).toEqual({ e164: PHONE, country: 'KR' })
    expect(normalPhone('1098765432')).toEqual({ e164: PHONE, country: 'KR' })
    expect(normalPhone('02 123 4567')).toBeNull()
    expect(normalPhone('+1 415 555 0100')).toBeNull()
    expect(normalPhone('+82 31 123 4567')).toBeNull()
  })
})

describe('enrol and confirm', () => {
  test('the first method needs the password; the code goes to the number; confirming makes recovery codes, steps up, trusts the device, tells the owners', async () => {
    await hosted('enrol')
    const noPw = await owner.try('POST', '/api/me/mfa/sms/enrol', { phone: '01098765432', consent: true })
    expect(noPw.status).toBe(403)
    expect(noPw.body.error.params.reason).toBe('reauth_required')
    const noConsent = await owner.try('POST', '/api/me/mfa/sms/enrol', { phone: '01098765432', password: OWNER_PW })
    expect(noConsent.status).toBe(400)
    const sent = await owner.call('POST', '/api/me/mfa/sms/enrol', { phone: '010-9876-5432', consent: true, password: OWNER_PW })
    expect(sent).toEqual({ last4: '5432', resendAfterSec: 60 })
    expect(cp.last).toMatchObject({ v: 1, to: PHONE, purpose: 'enrol', locale: 'ko' })
    expect(cp.last.code).toMatch(/^\d{6}$/)
    // a wrong code
    const wrong = await owner.try('POST', '/api/me/mfa/sms/enrol/confirm', { code: cp.last.code === '000000' ? '111111' : '000000' })
    expect(wrong.status).toBe(400)
    const r = await owner.call('POST', '/api/me/mfa/sms/enrol/confirm', { code: cp.last.code })
    expect(r.recoveryCodes).toHaveLength(10)
    expect(owner.device).toBeTruthy()
    const me = await owner.call('GET', '/api/me')
    expect(me.session.stepUp).toMatchObject({ verified: true, methods: { totp: false, google: false, sms: true }, sms: { last4: '5432', paused: false }, smsAvailable: true, recoveryLeft: 10 })
    // single use: the same code again is refused
    expect((await owner.try('POST', '/api/me/mfa/sms/enrol/confirm', { code: cp.last.code })).status).toBe(409)
    const audit = h.ctx.db.query("SELECT action, detail FROM audit_log WHERE action LIKE 'auth.mfa_sms%' ORDER BY rowid").all() as { action: string; detail: string }[]
    expect(audit.map((a) => a.action)).toEqual(['auth.mfa_sms_enrol_started', 'auth.mfa_sms_added'])
    expect(JSON.parse(audit[1]!.detail)).toEqual({ country: 'KR' })
    const told = h.ctx.db.query("SELECT user_id FROM credential_change_notices WHERE action = 'signin_sms_added'").all()
    expect(told.length).toBeGreaterThan(0)
  })

  test('an enrol code only confirms in the sign-in that asked; a person with a method needs a step-up to add or change', async () => {
    await hosted('enrol-session')
    await owner.call('POST', '/api/me/mfa/sms/enrol', { phone: '01098765432', consent: true, password: OWNER_PW })
    const other = await signInAgain()
    const r = await other.try('POST', '/api/me/mfa/sms/enrol/confirm', { code: cp.last.code })
    expect(r.status).toBe(400)
    await owner.call('POST', '/api/me/mfa/sms/enrol/confirm', { code: cp.last.code })
    // now with a method: a fresh sign-in must step up first, even with the password
    const fresh = await signInAgain('10.0.0.9')
    const change = await fresh.try('POST', '/api/me/mfa/sms/enrol', { phone: '01011112222', consent: true, password: OWNER_PW })
    expect(change.status).toBe(403)
    expect(change.body.error.params.reason).toBe('step_up_required')
    // and an authenticator too
    const totp = await fresh.try('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
    expect(totp.body.error.params.reason).toBe('step_up_required')
  })

  test('a refused number is said in plain words and not kept', async () => {
    await hosted('refused')
    cp.answers.push({ status: 422, body: { error: { code: 'refused_number' } } })
    const r = await owner.try('POST', '/api/me/mfa/sms/enrol', { phone: '01098765432', consent: true, password: OWNER_PW })
    expect(r.status).toBe(400)
    expect(r.body.error.params.reason).toBe('refused_number')
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms').get()).toEqual({ n: 0 })
  })
})

describe('the step-up by text message', () => {
  test('a step-up code steps up its own sign-in only, once, and only the newest counts; an enrol code never steps up', async () => {
    await hosted('stepup')
    await enrolSms()
    const a = await signInAgain('10.0.0.21')
    const b = await signInAgain('10.0.0.22')
    expect((await a.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
    const sent = await a.call('POST', '/api/me/mfa/sms/send', {})
    expect(sent.last4).toBe('5432')
    expect(cp.last.purpose).toBe('step_up')
    const codeA = cp.last.code
    // another sign-in cannot use it
    expect((await b.try('POST', '/api/me/mfa/verify', { code: codeA, method: 'sms' })).status).toBe(400)
    // without method sms it is an authenticator code (the person has none): refused
    expect((await a.try('POST', '/api/me/mfa/verify', { code: codeA })).status).toBe(409)
    await a.call('POST', '/api/me/mfa/verify', { code: codeA, method: 'sms' })
    expect((await a.call('GET', '/api/me')).session.stepUp.verified).toBe(true)
    expect(a.device).toBeTruthy()
    // spent
    h.advance(61_000)
    expect((await b.try('POST', '/api/me/mfa/verify', { code: codeA, method: 'sms' })).status).toBe(400)
    // newest only: two sends, the first code no longer works
    await b.call('POST', '/api/me/mfa/sms/send', {})
    const first = cp.last.code
    h.advance(61_000)
    await b.call('POST', '/api/me/mfa/sms/send', {})
    const second = cp.last.code
    if (first !== second) expect((await b.try('POST', '/api/me/mfa/verify', { code: first, method: 'sms' })).status).toBe(400)
    await b.call('POST', '/api/me/mfa/verify', { code: second, method: 'sms' })
    const audit = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'auth.mfa_verified'").all() as { detail: string }[]
    expect(audit.map((x) => JSON.parse(x.detail).method)).toEqual(['sms', 'sms'])
  })

  test('an enrol code of the same sign-in does not step it up; codes expire after 10 minutes', async () => {
    await hosted('expiry')
    await owner.call('POST', '/api/me/mfa/sms/enrol', { phone: '01098765432', consent: true, password: OWNER_PW })
    const enrolCode = cp.last.code
    expect((await owner.try('POST', '/api/me/mfa/verify', { code: enrolCode, method: 'sms' })).status).toBe(409)
    await owner.call('POST', '/api/me/mfa/sms/enrol/confirm', { code: enrolCode })
    h.advance(61_000)
    const c = await signInAgain()
    await c.call('POST', '/api/me/mfa/sms/send', {})
    h.advance(10 * 60_000 + 1000)
    expect((await c.try('POST', '/api/me/mfa/verify', { code: cp.last.code, method: 'sms' })).status).toBe(400)
  })

  test('per-person limits: 1 a minute, 5 an hour', async () => {
    await hosted('limits')
    await enrolSms()
    const c = await signInAgain()
    await c.call('POST', '/api/me/mfa/sms/send', {})
    const again = await c.try('POST', '/api/me/mfa/sms/send', {})
    expect(again.status).toBe(429)
    expect(again.body.error.params.reason).toBe('sms_limit')
    expect(again.body.error.retryAfter).toBeGreaterThan(0)
    // the enrol send counted too: 2 so far; 3 more within the hour, then the hour is full
    for (let i = 0; i < 3; i++) { h.advance(61_000); await c.call('POST', '/api/me/mfa/sms/send', {}) }
    h.advance(61_000)
    const full = await c.try('POST', '/api/me/mfa/sms/send', {})
    expect(full.status).toBe(429)
    expect(smsWaitSec(h.ctx.db, uid('olga'), h.auth.now())).toBeGreaterThan(60)
  })

  test('wrong SMS codes share the locks: 10 in a sign-in lock its step-up', async () => {
    await hosted('locks')
    await enrolSms()
    const c = await signInAgain()
    let wrong = 0, right = ''
    for (let round = 0; round < 2; round++) {
      await c.call('POST', '/api/me/mfa/sms/send', {})
      right = cp.last.code
      for (let i = 0; i < 5; i++) {
        const code = String((Number(right) + 1 + i) % 1_000_000).padStart(6, '0')
        if ((await c.try('POST', '/api/me/mfa/verify', { code, method: 'sms' })).status === 400) wrong++
      }
      if (round === 0) h.advance(16 * 60_000)
    }
    expect(wrong).toBe(10)
    h.advance(31_000)
    const locked = await c.try('POST', '/api/me/mfa/verify', { code: right, method: 'sms' })
    expect(locked.status).toBe(429)
    expect(locked.body.error.params.reason).toBe('step_up_locked')
    expect((await c.call('GET', '/api/me')).session.stepUp.lockedUntil).toBeTruthy()
    // no text is sent while locked
    const before = cp.sends.length
    h.advance(61_000)
    const send = await c.try('POST', '/api/me/mfa/sms/send', {})
    expect(send.status).toBe(429)
    expect(send.body.error.params.reason).toBe('step_up_locked')
    expect(cp.sends.length).toBe(before)
  })
})

describe('the hosting service\'s refusals', () => {
  test('503 provider_error or a 5xx page without a JSON code is a failed send (not paused); 503 sms_off is paused', async () => {
    await hosted('refusals')
    await enrolSms()
    const c = await signInAgain()
    const realFetch = cp.fetch
    // a proxy's HTML page on a 503: a failed send
    setSmsGateway(h.ctx, { ...cp.gateway(), fetch: (async (url: string | URL | Request, init?: RequestInit) => String(url).endsWith(SMS_PATHS.send) ? new Response('<html>busy</html>', { status: 503, headers: { 'content-type': 'text/html' } }) : realFetch(url, init)) as typeof fetch })
    await refreshSmsAvailability(h.ctx)
    const page = await c.try('POST', '/api/me/mfa/sms/send', {})
    expect(page.status).toBe(503)
    expect(page.body.error.params.reason).toBe('sms_failed')
    expect((await c.call('GET', '/api/me')).session.stepUp.sms.paused).toBe(false)
    setSmsGateway(h.ctx, cp.gateway())
    await refreshSmsAvailability(h.ctx)
    for (const [answer, reason] of [[{ status: 503, body: { error: { code: 'provider_error' } } }, 'sms_failed'], [{ status: 503, body: { error: { code: 'sms_off' } } }, 'sms_paused']] as const) {
      h.advance(61_000)
      cp.answers.push(answer)
      const r = await c.try('POST', '/api/me/mfa/sms/send', {})
      expect(r.status).toBe(503)
      expect(r.body.error.params.reason).toBe(reason)
    }
    // after sms_off the next read asks the hosting service again soon; until then the number shows paused
    expect((await c.call('GET', '/api/me')).session.stepUp.sms.paused).toBe(true)
  })
})

describe('rollbacks, proxies and restores', () => {
  test('the sweeper removes numbers and sends of people who are no longer an owner or admin, or deleted (an older build\'s demotion)', async () => {
    await hosted('sweep-roles')
    await enrolSms()
    ownerSteppedUp()
    const bob = await addMember(h, owner, { username: 'bob', role: 'admin' })
    const carl = await addMember(h, owner, { username: 'carl', role: 'admin' })
    for (const [u, id] of [[bob.id, 'b'], [carl.id, 'c']] as const) {
      h.ctx.db.query("INSERT INTO mfa_sms (id, user_id, phone_enc, last4, country, consent_at, verified_at, created_at) VALUES (?, ?, 'e', '0000', 'KR', 't', 't', 't')").run(id, u)
      h.ctx.db.query("INSERT INTO mfa_sms_codes (id, user_id, sms_id, session_id, purpose, code_hash, expires_at, used_at, result, created_at) VALUES (?, ?, ?, 's', 'step_up', NULL, 't', NULL, 'accepted', ?)").run(`code-${id}`, u, id, new Date(h.auth.now()).toISOString())
    }
    // as an older build would: a role changed and an account deleted without touching the SMS tables
    h.ctx.db.query("UPDATE users SET role = 'member' WHERE id = ?").run(bob.id)
    h.ctx.db.query('UPDATE users SET deleted_at = ? WHERE id = ?').run(new Date(h.auth.now()).toISOString(), carl.id)
    sweepSms(h.ctx.db, h.auth.now())
    for (const id of [bob.id, carl.id]) {
      expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms WHERE user_id = ?').get(id)).toEqual({ n: 0 })
      expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms_codes WHERE user_id = ?').get(id)).toEqual({ n: 0 })
    }
    // the owner's own number stays
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms WHERE user_id = ?').get(uid('olga'))).toEqual({ n: 1 })
  })

  test('a 422 or 429 without a JSON error code is a failed send, never refused or limited', async () => {
    await hosted('no-code')
    await enrolSms()
    const c = await signInAgain()
    for (const status of [422, 429]) {
      const realFetch = cp.fetch
      setSmsGateway(h.ctx, { ...cp.gateway(), fetch: (async (url: string | URL | Request, init?: RequestInit) => String(url).endsWith(SMS_PATHS.send) ? new Response('<html>no</html>', { status }) : realFetch(url, init)) as typeof fetch })
      await refreshSmsAvailability(h.ctx)
      h.advance(61_000)
      const r = await c.try('POST', '/api/me/mfa/sms/send', {})
      expect(r.status).toBe(503)
      expect(r.body.error.params.reason).toBe('sms_failed')
    }
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM mfa_sms WHERE verified_at IS NOT NULL").get()).toEqual({ n: 1 })
  })

  test('a number that no longer opens (a restore without the key) shows broken; sending says so instead of failing forever', async () => {
    await hosted('broken')
    await enrolSms()
    h.ctx.db.query("UPDATE mfa_sms SET phone_enc = 'not-sealed-with-this-key'").run()
    const c = await signInAgain()
    expect((await c.call('GET', '/api/me')).session.stepUp.sms).toEqual({ last4: '5432', paused: false, broken: true })
    const before = cp.sends.length
    const r = await c.try('POST', '/api/me/mfa/sms/send', {})
    expect(r.status).toBe(409)
    expect(r.body.error.params.reason).toBe('sms_broken')
    expect(cp.sends.length).toBe(before)
  })
})

describe('a paused number still counts', () => {
  test('texts off, an older hosting service, or no longer hosted: the method stays, no trust-on-first-use path opens', async () => {
    await hosted('paused')
    await enrolSms()
    const userId = uid('olga')
    for (const flip of ['off', '404', 'self'] as const) {
      if (flip === 'off') { cp.available = { status: 200, body: { on: false, countries: [] } }; setSmsGateway(h.ctx, cp.gateway()); await refreshSmsAvailability(h.ctx) }
      if (flip === '404') { cp.available = { status: 404, body: {} }; setSmsGateway(h.ctx, cp.gateway()); await refreshSmsAvailability(h.ctx) }
      if (flip === 'self') (h.ctx.config as any).deployment = 'self'
      expect(hasStepUpMethod(h.ctx.db, userId)).toBe(true)
      const c = await signInAgain(`10.0.1.${flip.length}`)
      const me = await c.call('GET', '/api/me')
      expect(me.session.stepUp.sms).toEqual({ last4: '5432', paused: true })
      expect(me.session.stepUp.methods.sms).toBe(true)
      // the password alone adds nothing
      expect((await c.try('POST', '/api/me/mfa/enrol', { password: OWNER_PW })).body.error.params.reason).toBe('step_up_required')
      const send = await c.try('POST', '/api/me/mfa/sms/send', {})
      expect(send.status).toBe(503)
      expect(send.body.error.params.reason).toBe('sms_paused')
    }
  })
})

describe('remove, change, reset, demotion', () => {
  test('remove is refused when it is the only method; with an authenticator too it goes, and the owners are told', async () => {
    await hosted('remove')
    await enrolSms()
    const only = await owner.try('DELETE', '/api/me/mfa/sms')
    expect(only.status).toBe(409)
    expect(only.body.error.params.reason).toBe('last_method')
    const e = await owner.call('POST', '/api/me/mfa/enrol', {})
    await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
    await owner.call('DELETE', '/api/me/mfa/sms')
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms').get()).toEqual({ n: 0 })
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms_codes').get()).toEqual({ n: 0 })
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM credential_change_notices WHERE action = 'signin_sms_removed'").get()).not.toEqual({ n: 0 })
    expect((await owner.call('GET', '/api/me')).session.stepUp.sms).toBeNull()
  })

  test('changing the number: the old one stays until the new one is confirmed, then its devices end; the owners are told', async () => {
    await hosted('change')
    await enrolSms()
    const device = owner.device
    const c = await signInAgain()
    c.device = device
    // the trusted device steps the new sign-in up
    expect((await c.call('GET', '/api/me')).session.stepUp.verified).toBe(true)
    h.advance(61_000)
    await c.call('POST', '/api/me/mfa/sms/enrol', { phone: '010 1111 2222', consent: true })
    expect(cp.last.to).toBe('+821011112222')
    // not confirmed yet: the old number is still the method
    expect((await c.call('GET', '/api/me')).session.stepUp.sms.last4).toBe('5432')
    await c.call('POST', '/api/me/mfa/sms/enrol/confirm', { code: cp.last.code, trustDevice: false })
    expect((await c.call('GET', '/api/me')).session.stepUp.sms.last4).toBe('2222')
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms').get()).toEqual({ n: 1 })
    // the device the old number trusted no longer steps up a new sign-in
    const d = await signInAgain('10.0.0.30')
    d.device = device
    expect((await d.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
    expect(h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'auth.mfa_sms_changed'").get()).toEqual({ detail: JSON.stringify({ country: 'KR' }) })
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM credential_change_notices WHERE action = 'signin_sms_changed'").get()).not.toEqual({ n: 0 })
  })

  test('deviceBound is unchanged for people without a number (an upgrade keeps their devices)', async () => {
    await hosted('bound')
    const userId = uid('olga')
    const now = h.auth.now()
    const d = trustDevice(h.ctx.db, userId, { client: 'web', userAgent: null }, now)
    // the stored binding equals the formula of 139_a/140_a (no SMS part)
    const r = h.ctx.db.query("SELECT u.password_hash AS pw FROM users u WHERE u.id = ?").get(userId) as { pw: string }
    const legacy = crypto.createHash('sha256').update(`trusted-device-v2\0${userId}\0${r.pw}\0\0`).digest('hex')
    expect((h.ctx.db.query('SELECT bound FROM mfa_trusted_devices WHERE id = ?').get(d.id) as { bound: string }).bound).toBe(legacy)
    // someone else's number changes nothing for this person
    ownerSteppedUp()
    const bob = await addMember(h, owner, { username: 'bob', role: 'admin' })
    h.ctx.db.query("INSERT INTO mfa_sms (id, user_id, phone_enc, last4, country, consent_at, verified_at, created_at) VALUES ('x', ?, 'e', '0000', 'KR', 't', 't', 't')").run(bob.id)
    expect(useTrustedDevice(h.ctx.db, userId, d.token, now)).toBe(d.id)
    // a number being confirmed (not yet the method) changes nothing either
    h.ctx.db.query("INSERT INTO mfa_sms (id, user_id, phone_enc, last4, country, consent_at, verified_at, created_at) VALUES ('y', ?, 'e', '0000', 'KR', 't', NULL, 't')").run(userId)
    expect(useTrustedDevice(h.ctx.db, userId, d.token, now)).toBe(d.id)
  })

  test('mfa-reset and becoming a member delete the number and its sends', async () => {
    await hosted('reset')
    await enrolSms()
    const userId = uid('olga')
    expect(resetMfa(h.ctx.db, userId)).toBe(true)
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms WHERE user_id = ?').get(userId)).toEqual({ n: 0 })
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms_codes WHERE user_id = ?').get(userId)).toEqual({ n: 0 })
    // an admin with a number, made a member by the owner (the owner steps up with a recovery code first: trust on first use again)
    ownerSteppedUp()
    const bob = await addMember(h, owner, { username: 'bob', role: 'admin', password: 'Bob-password-0000-x' })
    h.ctx.db.query("INSERT INTO mfa_sms (id, user_id, phone_enc, last4, country, consent_at, verified_at, created_at) VALUES ('b', ?, 'e', '0000', 'KR', 't', 't', 't')").run(bob.id)
    h.ctx.db.query("INSERT INTO mfa_sms_codes (id, user_id, sms_id, session_id, purpose, code_hash, expires_at, used_at, result, created_at) VALUES ('c', ?, 'b', 's', 'step_up', NULL, 't', NULL, 'accepted', 't')").run(bob.id)
    await owner.call('PATCH', `/api/admin/users/${bob.id}`, { role: 'member' })
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms WHERE user_id = ?').get(bob.id)).toEqual({ n: 0 })
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms_codes WHERE user_id = ?').get(bob.id)).toEqual({ n: 0 })
  })

  test('the sweeper drops numbers not confirmed in 15 minutes and the hashes of expired codes', async () => {
    await hosted('sweep')
    await owner.call('POST', '/api/me/mfa/sms/enrol', { phone: '01098765432', consent: true, password: OWNER_PW })
    sweepSms(h.ctx.db, h.auth.now() + SMS_PENDING_MS + 1000)
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms').get()).toEqual({ n: 0 })
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms_codes WHERE code_hash IS NOT NULL').get()).toEqual({ n: 0 })
  })
})

describe('the number never leaks', () => {
  test('no log line, audit row, notice or send row holds the number or a code', async () => {
    await hosted('planted')
    const { sent } = await enrolSms()
    const c = await signInAgain()
    await c.call('POST', '/api/me/mfa/sms/send', {})
    await c.call('POST', '/api/me/mfa/verify', { code: cp.last.code, method: 'sms' })
    const codes = cp.sends.map((s) => s.code)
    const digits = PHONE.slice(1)
    const dump = JSON.stringify([
      logs,
      h.ctx.db.query('SELECT * FROM audit_log').all(),
      h.ctx.db.query('SELECT * FROM credential_change_notices').all(),
      h.ctx.db.query('SELECT * FROM mfa_sms_codes').all(),
      h.ctx.db.query('SELECT id, user_id, last4, country FROM mfa_sms').all(),
      sent,
    ])
    expect(dump).not.toContain(digits)
    expect(dump).not.toContain('1098765432')
    for (const code of codes) expect(h.ctx.db.query('SELECT 1 FROM mfa_sms_codes WHERE code_hash = ? OR result = ?').get(code, code)).toBeNull()
    // sealed at rest
    const row = h.ctx.db.query('SELECT phone_enc FROM mfa_sms').get() as { phone_enc: string }
    expect(row.phone_enc).not.toContain(digits)
  })
})
