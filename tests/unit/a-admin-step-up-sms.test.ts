// Text messages for the admin step-up (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 6 and "Tests",
// first built in docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md; server/src/auth/sms.ts, routes/auth.ts, migration
// 141_a). Google sends and checks the code on the hosting service's page; this server signs a ticket and later asks for
// the result. A fake hosting service checks every signed call, plays Google's part (`confirm`: the number on the
// ticket, or another one) and answers phone-check-result once per nonce, only to the key that signed its ticket.
//   - offered only on a hosted server whose hosting service says on AND names a phone-check page at the console's
//     origin; a self-installed one answers 404 and calls nobody;
//   - the ticket: signed with the tenant key in its own domain, the team origin, a random nonce, the sign-in's hash, the
//     number, the purpose, the language, 5 minutes; nothing is sent when it is made;
//   - the result: the nonce issued to this sign-in, for this purpose and number, the newest only, once; a result for
//     another number, another sign-in's or a finished one is refused;
//   - per-person limits; no check while the step-up is locked;
//   - a confirmed number counts as a method even when texts are off, the hosting service is older, or the server is not
//     hosted any more (no trust-on-first-use path opens);
//   - enrol needs a step-up when a method exists; remove refused when no other method remains; a country texts do not
//     go to yet is refused before anything is kept;
//   - add, change and remove tell the person and the owners;
//   - deviceBound unchanged for people without a number; a changed number ends its devices;
//   - mfa-reset and demotion delete the number and its checks; the number is never in a log, audit row or check row.
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { parseDriveBrokerAuthorization } from '@mycel/shared/cloud-protocol/drive-broker'
import {
  parsePhoneCheckResult, parsePhoneCheckTicket, phoneCheckTicketSigningString, PHONE_CHECK_RESULT_TTL_MS, PHONE_CHECK_TICKET_TTL_MS, SMS_PATHS,
  smsSigningString, splitPhoneCheckTicket, PHONE_CHECK_MESSAGE, type PhoneCheckCloseReason, type PhoneCheckTicket, type SmsPath,
} from '@mycel/shared/cloud-protocol/sms'
import { phoneCheckListener } from '../../web/src/components/stepup/phone-check-frame'
import { base32Decode, hasStepUpMethod, resetMfa, stepOf, totpAt, trustDevice, useTrustedDevice } from '../../server/src/auth/mfa'
import { normalPhone, phoneCheckSid, refreshSmsAvailability, setSmsGateway, smsWaitSec, sweepSms, SMS_PENDING_MS } from '../../server/src/auth/sms'
import { harness, OWNER_PW, withOwner, addMember, type Client, type Harness } from './a-lib'

setDefaultTimeout(60_000)
const ORIGIN = 'https://account.cp.test'
const PAGE = 'https://account.trina.app/phone-check'
const TEAM_HOST = 'acme.trina.app'
const PHONE = '+821098765432'
const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))
const hmac = (nonce: string, e164: string) => crypto.createHmac('sha256', Buffer.from(nonce, 'utf8')).update(e164, 'utf8').digest('hex')

/** a fake hosting service: verifies every call's signature with the key it knows; `confirm` checks a ticket as the
 * phone-check page would and keeps Google's result under its nonce; phone-check-result answers it once */
class FakeCp {
  readonly key = crypto.generateKeyPairSync('ed25519').privateKey
  readonly publicKey = crypto.createPublicKey(this.key).export({ format: 'der', type: 'spki' }).toString('base64')
  calls: { path: string; method: string }[] = []
  results = new Map<string, { numberHash: string; sid: string; at: number }>()
  /** the next phone-check-result answers, in turn (else the result) */
  answers: Array<{ status: number; body?: unknown }> = []
  available: { status: number; body?: unknown } = { status: 200, body: { on: true, countries: ['KR', 'US'], phoneCheck: { url: PAGE } } }
  readonly fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).slice(ORIGIN.length) as SmsPath
    this.calls.push({ path, method: init!.method ?? 'GET' })
    const body = String(init!.body)
    const auth = parseDriveBrokerAuthorization(new Headers(init!.headers).get('authorization'))!
    expect(auth.key).toBe(this.publicKey)
    const signed = smsSigningString(path, auth.ts, auth.nonce, crypto.createHash('sha256').update(body).digest('hex'))
    expect(crypto.verify(null, Buffer.from(signed, 'utf8'), crypto.createPublicKey({ key: Buffer.from(auth.key, 'base64'), format: 'der', type: 'spki' }), Buffer.from(auth.sig, 'base64'))).toBe(true)
    if (path === SMS_PATHS.available) return Response.json(this.available.body ?? {}, { status: this.available.status })
    // the team server never asks for a text itself any more
    expect(path).toBe(SMS_PATHS.phoneCheckResult)
    const req = parsePhoneCheckResult(JSON.parse(body))
    expect(req).not.toBeNull()
    const next = this.answers.shift()
    if (next) return Response.json(next.body ?? {}, { status: next.status })
    const r = this.results.get(req!.nonce)
    if (!r) return Response.json({ error: { code: 'no_result' } }, { status: 409 })
    this.results.delete(req!.nonce)
    return Response.json({ ok: true, nonce: req!.nonce, ...r })
  }) as typeof fetch
  gateway() { return { origin: ORIGIN, identity: () => ({ key: this.key, publicKey: this.publicKey }), fetch: this.fetch } }
  /** The page's checks of a ticket (signature by the tenant key in its own domain, shape, expiry) and Google's answer
   * for `number` (the ticket's own by default). The decoded ticket. */
  confirm(ticket: string, o: { number?: string; now?: number } = {}): PhoneCheckTicket {
    const parts = splitPhoneCheckTicket(ticket)!
    expect(parts).not.toBeNull()
    expect(crypto.verify(null, Buffer.from(phoneCheckTicketSigningString(parts.payload), 'utf8'), crypto.createPublicKey(this.key), Buffer.from(parts.sig, 'base64url'))).toBe(true)
    const t = parsePhoneCheckTicket(JSON.parse(Buffer.from(parts.payload, 'base64url').toString('utf8')))!
    expect(t).not.toBeNull()
    if (o.now !== undefined) expect(t.exp).toBeGreaterThan(o.now)
    this.results.set(t.nonce, { numberHash: hmac(t.nonce, o.number ?? t.to), sid: t.sid, at: o.now ?? Date.now() })
    return t
  }
}

let h: Harness, owner: Client, cp: FakeCp, n = 0
const logs: string[] = []
const log = { debug: (m: string, f?: unknown) => { logs.push(m + JSON.stringify(f ?? {})) }, info: (m: string, f?: unknown) => { logs.push(m + JSON.stringify(f ?? {})) }, warn: (m: string, f?: unknown) => { logs.push(m + JSON.stringify(f ?? {})) }, error: (m: string, f?: unknown) => { logs.push(m + JSON.stringify(f ?? {})) }, child: () => log } as any
const uid = (username: string) => (h.ctx.db.query('SELECT id FROM users WHERE username = ?').get(username) as { id: string }).id
async function hosted(name: string) {
  h = await harness(`sms-${name}-${++n}`, {}, { mfa: 'default', log })
  owner = await withOwner(h)
  ;(h.ctx.config as any).deployment = 'hosted'
  ;(h.ctx.config as any).publicOrigins = [`https://${TEAM_HOST}`]
  cp = new FakeCp()
  setSmsGateway(h.ctx, cp.gateway())
  await refreshSmsAvailability(h.ctx)
}
const ENROL = { phone: '010 9876 5432', country: 'KR', consent: true }
/** the owner adds their number as the first method (the password) and confirms it through the check */
async function enrolSms(c: Client = owner, body: Record<string, unknown> = { ...ENROL, password: OWNER_PW }) {
  const started = await c.call('POST', '/api/me/mfa/sms/enrol', body)
  cp.confirm(started.ticket)
  const r = await c.call('POST', '/api/me/mfa/sms/enrol/confirm', { nonce: started.nonce })
  // past the per-person minute, so the next check of a test is not refused for it
  h.advance(61_000)
  return { started, recovery: r.recoveryCodes as string[] }
}
/** a step-up check of the confirmed number, confirmed by Google (for `number`, the ticket's by default) */
async function stepUpCheck(c: Client, number?: string) {
  const started = await c.call('POST', '/api/me/mfa/sms/send', {})
  cp.confirm(started.ticket, { number })
  return started as { nonce: string; ticket: string; last4: string; frameUrl: string }
}
/** the owner's sign-ins count as stepped up (to add people in a test without a method of their own) */
const ownerSteppedUp = () => h.ctx.db.query("UPDATE sessions SET mfa_at = ? WHERE user_id = (SELECT id FROM users WHERE username = 'olga')").run(new Date(h.auth.now()).toISOString())
const signInAgain = async (ip = '10.0.0.8') => { const c = h.client({ ip }); await c.login('olga', OWNER_PW); return c }
const sessionIdOf = (c: Client) => (h.ctx.db.query('SELECT id FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(uid('olga')) as { id: string }).id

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
    expect(me.session.stepUp.smsCountries).toBeUndefined()
    expect(me.session.stepUp.sms).toBeNull()
    const r = await owner.try('POST', '/api/me/mfa/sms/enrol', { ...ENROL, password: OWNER_PW })
    expect(r.status).toBe(404)
    expect(r.body.error.params.reason).toBe('sms_unavailable')
    expect(cp.calls).toEqual([])
  })

  test('hosted: `available` is a signed POST, cached; off, a 404, no phone-check page or one elsewhere hides Add', async () => {
    await hosted('avail')
    expect(cp.calls).toEqual([{ path: SMS_PATHS.available, method: 'POST' }])
    const me = await owner.call('GET', '/api/me')
    expect(me.session.stepUp.smsAvailable).toBe(true)
    expect(me.session.stepUp.smsCountries).toEqual(['KR', 'US'])
    // cached: the next reads ask nobody
    await owner.call('GET', '/api/me')
    expect(cp.calls.length).toBe(1)
    for (const a of [
      { status: 200, body: { on: false, countries: [] } },
      { status: 404, body: {} },
      // an older hosting service: on, but no phone check (texts would need the old send path): paused
      { status: 200, body: { on: true, countries: ['KR'] } },
      // a page anywhere but the console's origin: the app's frame rules would not let it in
      { status: 200, body: { on: true, countries: ['KR'], phoneCheck: { url: 'https://evil.example/phone-check' } } },
      { status: 200, body: { on: true, countries: [], phoneCheck: { url: PAGE } } },
    ]) {
      cp.available = a
      setSmsGateway(h.ctx, cp.gateway())
      await refreshSmsAvailability(h.ctx)
      const m = await owner.call('GET', '/api/me')
      expect(m.session.stepUp.smsAvailable).toBe(false)
      expect(m.session.stepUp.smsCountries).toBeUndefined()
      const r = await owner.try('POST', '/api/me/mfa/sms/enrol', { ...ENROL, password: OWNER_PW })
      expect(r.body.error.params.reason).toBe('sms_unavailable')
    }
  })

  test('numbers: as typed for the picked country; without a pick, only an international number of one country', () => {
    for (const raw of ['010 9876 5432', '010-9876-5432', '+82 10-9876-5432', '+82 010 9876 5432', '1098765432']) expect(normalPhone(raw, 'KR')).toEqual({ e164: PHONE, country: 'KR' })
    expect(normalPhone('(415) 555-0100', 'US')).toEqual({ e164: '+14155550100', country: 'US' })
    expect(normalPhone('+1 415 555 0100', 'KR')).toBeNull()
    expect(normalPhone('+82 10 9876 5432')).toEqual({ e164: PHONE, country: 'KR' })
    // +1 is shared (the United States, Canada, the Caribbean): the pick decides
    expect(normalPhone('+1 415 555 0100')).toBeNull()
    expect(normalPhone('010 9876 5432')).toBeNull()
    expect(normalPhone('12', 'KR')).toBeNull()
  })
})

describe('enrol and confirm', () => {
  test('the first method needs the password; the signed ticket names the number; the check confirms it, makes recovery codes, steps up, trusts the device, tells the owners', async () => {
    await hosted('enrol')
    const noPw = await owner.try('POST', '/api/me/mfa/sms/enrol', ENROL)
    expect(noPw.status).toBe(403)
    expect(noPw.body.error.params.reason).toBe('reauth_required')
    const noConsent = await owner.try('POST', '/api/me/mfa/sms/enrol', { phone: ENROL.phone, country: 'KR', password: OWNER_PW })
    expect(noConsent.status).toBe(400)
    const calls = cp.calls.length
    const started = await owner.call('POST', '/api/me/mfa/sms/enrol', { ...ENROL, phone: '010-9876-5432', password: OWNER_PW })
    expect(started.last4).toBe('5432')
    expect(started.frameUrl).toBe(`${PAGE}?for=${TEAM_HOST}`)
    expect(started.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // nothing is sent when the check is made: the person asks on the page
    expect(cp.calls.length).toBe(calls)
    const t = cp.confirm(started.ticket, { now: h.auth.now() })
    expect(t).toMatchObject({ v: 1, origin: `https://${TEAM_HOST}`, nonce: started.nonce, to: PHONE, purpose: 'enrol', locale: 'ko', sid: phoneCheckSid(sessionIdOf(owner)) })
    // 5 minutes from when it was signed
    expect(t.exp - h.auth.now()).toBeLessThanOrEqual(PHONE_CHECK_TICKET_TTL_MS)
    expect(t.exp - h.auth.now()).toBeGreaterThan(PHONE_CHECK_TICKET_TTL_MS - 10_000)
    // the ticket's signature is in its own domain: it verifies for no SMS call
    const parts = splitPhoneCheckTicket(started.ticket)!
    expect(crypto.verify(null, Buffer.from(smsSigningString(SMS_PATHS.phoneCheckResult, 0, 'x', parts.payload), 'utf8'), crypto.createPublicKey(cp.key), Buffer.from(parts.sig, 'base64url'))).toBe(false)
    const r = await owner.call('POST', '/api/me/mfa/sms/enrol/confirm', { nonce: started.nonce })
    expect(cp.calls.at(-1)).toEqual({ path: SMS_PATHS.phoneCheckResult, method: 'POST' })
    expect(r.recoveryCodes).toHaveLength(10)
    expect(owner.device).toBeTruthy()
    const me = await owner.call('GET', '/api/me')
    expect(me.session.stepUp).toMatchObject({ verified: true, methods: { totp: false, google: false, sms: true }, sms: { last4: '5432', paused: false }, smsAvailable: true, recoveryLeft: 10 })
    // single use: the same nonce again is refused (no number is being added any more)
    expect((await owner.try('POST', '/api/me/mfa/sms/enrol/confirm', { nonce: started.nonce })).status).toBe(409)
    const audit = h.ctx.db.query("SELECT action, detail FROM audit_log WHERE action LIKE 'auth.mfa_sms%' ORDER BY rowid").all() as { action: string; detail: string }[]
    expect(audit.map((a) => a.action)).toEqual(['auth.mfa_sms_enrol_started', 'auth.mfa_sms_added'])
    expect(JSON.parse(audit[1]!.detail)).toEqual({ country: 'KR' })
    const told = h.ctx.db.query("SELECT user_id FROM credential_change_notices WHERE action = 'signin_sms_added'").all()
    expect(told.length).toBeGreaterThan(0)
  })

  test('a check for another number, an unfinished one, or another sign-in\'s confirms nothing', async () => {
    await hosted('enrol-wrong')
    const started = await owner.call('POST', '/api/me/mfa/sms/enrol', { ...ENROL, password: OWNER_PW })
    // not finished at Google yet: the hosting service has no result
    const early = await owner.try('POST', '/api/me/mfa/sms/enrol/confirm', { nonce: started.nonce })
    expect(early.status).toBe(400)
    expect(early.body.error.params.reason).toBe('sms_check_failed')
    // Google confirmed another number than the one on the ticket
    cp.confirm(started.ticket, { number: '+821011112222' })
    expect((await owner.try('POST', '/api/me/mfa/sms/enrol/confirm', { nonce: started.nonce })).body.error.params.reason).toBe('sms_check_failed')
    // another sign-in with the right result: not its check
    h.advance(61_000)
    const again = await owner.call('POST', '/api/me/mfa/sms/send', { purpose: 'enrol' })
    cp.confirm(again.ticket)
    const other = await signInAgain()
    expect((await other.try('POST', '/api/me/mfa/sms/enrol/confirm', { nonce: again.nonce })).status).toBe(400)
    // a made-up nonce
    expect((await owner.try('POST', '/api/me/mfa/sms/enrol/confirm', { nonce: 'x'.repeat(43) })).body.error.params.reason).toBe('sms_check_failed')
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM mfa_sms WHERE verified_at IS NOT NULL").get()).toEqual({ n: 0 })
    const failed = h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'auth.mfa_failed'").get() as { n: number }
    expect(failed.n).toBeGreaterThanOrEqual(3)
  })

  test('a person with a method needs a step-up to add or change', async () => {
    await hosted('enrol-session')
    await enrolSms()
    const fresh = await signInAgain('10.0.0.9')
    const change = await fresh.try('POST', '/api/me/mfa/sms/enrol', { ...ENROL, phone: '010 1111 2222', password: OWNER_PW })
    expect(change.status).toBe(403)
    expect(change.body.error.params.reason).toBe('step_up_required')
    const totp = await fresh.try('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
    expect(totp.body.error.params.reason).toBe('step_up_required')
  })

  test('changing the number needs a check of the last 10 minutes, at the start and at the confirm', async () => {
    await hosted('enrol-recent')
    await enrolSms()
    // the enrolment's own check is recent: a change starts; its confirm 11 minutes later is refused
    const started = await owner.call('POST', '/api/me/mfa/sms/enrol', { ...ENROL, phone: '010 1111 2222' })
    cp.confirm(started.ticket)
    h.advance(11 * 60_000)
    const late = await owner.try('POST', '/api/me/mfa/sms/enrol/confirm', { nonce: started.nonce })
    expect(late.status).toBe(403)
    expect(late.body.error.params.reason).toBe('step_up_required')
    // the sign-in's step-up ended, so the app asks; a new start is refused the same way
    expect((await owner.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
    expect((await owner.try('POST', '/api/me/mfa/sms/enrol', { ...ENROL, phone: '010 3333 4444' })).body.error.params.reason).toBe('step_up_required')
    expect((h.ctx.db.query('SELECT last4 FROM mfa_sms WHERE verified_at IS NOT NULL').get() as { last4: string } | null)?.last4).toBe('5432')
  })

  test('a country texts do not go to yet, or a number that is not one, is said in plain words and nothing is kept', async () => {
    await hosted('refused')
    const cn = await owner.try('POST', '/api/me/mfa/sms/enrol', { phone: '138 0013 8000', country: 'CN', consent: true, password: OWNER_PW })
    expect(cn.status).toBe(400)
    expect(cn.body.error.params.reason).toBe('refused_number')
    const bad = await owner.try('POST', '/api/me/mfa/sms/enrol', { phone: '+1 415 555 0100', country: 'KR', consent: true, password: OWNER_PW })
    expect(bad.body.error.params.reason).toBe('bad_number')
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms').get()).toEqual({ n: 0 })
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms_codes').get()).toEqual({ n: 0 })
  })
})

describe('the step-up by text message', () => {
  test('a step-up check steps up its own sign-in only, once, and only the newest counts; an enrol check never steps up', async () => {
    await hosted('stepup')
    await enrolSms()
    const a = await signInAgain('10.0.0.21')
    const b = await signInAgain('10.0.0.22')
    expect((await a.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
    const checkA = await stepUpCheck(a)
    expect(checkA.last4).toBe('5432')
    // another sign-in cannot use it
    expect((await b.try('POST', '/api/me/mfa/sms/verify', { nonce: checkA.nonce })).status).toBe(400)
    await a.call('POST', '/api/me/mfa/sms/verify', { nonce: checkA.nonce })
    expect((await a.call('GET', '/api/me')).session.stepUp.verified).toBe(true)
    expect(a.device).toBeTruthy()
    // spent
    h.advance(61_000)
    expect((await b.try('POST', '/api/me/mfa/sms/verify', { nonce: checkA.nonce })).status).toBe(400)
    // newest only: two checks, the first no longer counts even when Google finished it
    const first = await stepUpCheck(b)
    h.advance(61_000)
    const second = await stepUpCheck(b)
    expect((await b.try('POST', '/api/me/mfa/sms/verify', { nonce: first.nonce })).status).toBe(400)
    await b.call('POST', '/api/me/mfa/sms/verify', { nonce: second.nonce })
    const audit = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'auth.mfa_verified'").all() as { detail: string }[]
    expect(audit.map((x) => JSON.parse(x.detail).method)).toEqual(['sms', 'sms'])
    // a recovery-code shaped or authenticator body never reaches the text path
    expect((await b.try('POST', '/api/me/mfa/verify', { code: '123456', method: 'sms' })).status).toBe(400)
  })

  test('an enrol check of the same sign-in does not step it up; a check for another number fails; checks end with their ticket', async () => {
    await hosted('expiry')
    const enrol = await owner.call('POST', '/api/me/mfa/sms/enrol', { ...ENROL, password: OWNER_PW })
    cp.confirm(enrol.ticket)
    // a pending number is no method yet, so a step-up check asks for none
    expect((await owner.try('POST', '/api/me/mfa/sms/verify', { nonce: enrol.nonce })).status).toBe(409)
    await owner.call('POST', '/api/me/mfa/sms/enrol/confirm', { nonce: enrol.nonce })
    h.advance(61_000)
    const c = await signInAgain()
    const wrongNumber = await stepUpCheck(c, '+821011112222')
    expect((await c.try('POST', '/api/me/mfa/sms/verify', { nonce: wrongNumber.nonce })).body.error.params.reason).toBe('sms_check_failed')
    h.advance(61_000)
    const late = await stepUpCheck(c)
    h.advance(PHONE_CHECK_TICKET_TTL_MS + PHONE_CHECK_RESULT_TTL_MS + 1000)
    expect((await c.try('POST', '/api/me/mfa/sms/verify', { nonce: late.nonce })).status).toBe(400)
    expect((await c.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
  })

  test('per-person limits: 3 a minute, 5 an hour', async () => {
    await hosted('limits')
    await enrolSms()
    const c = await signInAgain()
    // 3 within a minute (a reopened frame is not refused), the 4th is
    for (let i = 0; i < 3; i++) await c.call('POST', '/api/me/mfa/sms/send', {})
    const again = await c.try('POST', '/api/me/mfa/sms/send', {})
    expect(again.status).toBe(429)
    expect(again.body.error.params.reason).toBe('sms_limit')
    expect(again.body.error.retryAfter).toBeGreaterThan(0)
    // the enrol check counted too: 4 so far; 1 more within the hour, then the hour is full
    h.advance(61_000)
    await c.call('POST', '/api/me/mfa/sms/send', {})
    h.advance(61_000)
    const full = await c.try('POST', '/api/me/mfa/sms/send', {})
    expect(full.status).toBe(429)
    expect(smsWaitSec(h.ctx.db, uid('olga'), h.auth.now())).toBeGreaterThan(60)
  })

  test('while the step-up is locked (wrong authenticator codes) no check is started', async () => {
    await hosted('locks')
    await enrolSms()
    const c = await signInAgain()
    h.ctx.db.query('UPDATE sessions SET step_up_locked_until = ? WHERE id = ?').run(new Date(h.auth.now() + 15 * 60_000).toISOString(), sessionIdOf(c))
    const send = await c.try('POST', '/api/me/mfa/sms/send', {})
    expect(send.status).toBe(429)
    expect(send.body.error.params.reason).toBe('step_up_locked')
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM mfa_sms_codes WHERE purpose = 'step_up'").get()).toEqual({ n: 0 })
  })

  test('a check finished while the step-up got locked does not step the sign-in up', async () => {
    await hosted('verify-locked')
    await enrolSms()
    const c = await signInAgain()
    const { nonce } = await stepUpCheck(c)
    h.ctx.db.query('UPDATE sessions SET step_up_locked_until = ? WHERE id = ?').run(new Date(h.auth.now() + 15 * 60_000).toISOString(), sessionIdOf(c))
    const v = await c.try('POST', '/api/me/mfa/sms/verify', { nonce })
    expect(v.status).toBe(429)
    expect(v.body.error.params.reason).toBe('step_up_locked')
    expect(h.ctx.db.query('SELECT mfa_at FROM sessions WHERE id = ?').get(sessionIdOf(c))).toEqual({ mfa_at: null })
  })
})

describe('the hosting service\'s answers to phone-check-result', () => {
  test('409 no_result is a failed check; a 404 is paused; a 5xx page or no answer fails without spending the check', async () => {
    await hosted('refusals')
    await enrolSms()
    const c = await signInAgain()
    const check = await stepUpCheck(c)
    for (const [answer, status, reason] of [
      [{ status: 503, body: '<html>busy</html>' }, 503, 'sms_failed'],
      [{ status: 404, body: {} }, 503, 'sms_paused'],
      [{ status: 409, body: { error: { code: 'no_result' } } }, 400, 'sms_check_failed'],
    ] as const) {
      cp.answers.push(answer)
      const r = await c.try('POST', '/api/me/mfa/sms/verify', { nonce: check.nonce })
      expect(r.status).toBe(status)
      expect(r.body.error.params.reason).toBe(reason)
    }
    // none of those spent it: the real answer still steps up
    await c.call('POST', '/api/me/mfa/sms/verify', { nonce: check.nonce })
    expect((await c.call('GET', '/api/me')).session.stepUp.verified).toBe(true)
  })

  test('an answer naming another sign-in or nonce is refused', async () => {
    await hosted('answers')
    await enrolSms()
    const c = await signInAgain()
    const check = await stepUpCheck(c)
    const good = cp.results.get(check.nonce)!
    for (const body of [{ ok: true, nonce: check.nonce, ...good, sid: 'z'.repeat(43) }, { ok: true, ...good, nonce: 'y'.repeat(43) }]) {
      cp.answers.push({ status: 200, body })
      expect((await c.try('POST', '/api/me/mfa/sms/verify', { nonce: check.nonce })).body.error.params.reason).toBe('sms_check_failed')
    }
  })
})

describe('rollbacks and restores', () => {
  test('the sweeper removes numbers and checks of people who are no longer an owner or admin, or deleted (an older build\'s demotion)', async () => {
    await hosted('sweep-roles')
    await enrolSms()
    ownerSteppedUp()
    const bob = await addMember(h, owner, { username: 'bob', role: 'admin' })
    const carl = await addMember(h, owner, { username: 'carl', role: 'admin' })
    for (const [u, id] of [[bob.id, 'b'], [carl.id, 'c']] as const) {
      h.ctx.db.query("INSERT INTO mfa_sms (id, user_id, phone_enc, last4, country, consent_at, verified_at, created_at) VALUES (?, ?, 'e', '0000', 'KR', 't', 't', 't')").run(id, u)
      h.ctx.db.query("INSERT INTO mfa_sms_codes (id, user_id, sms_id, session_id, purpose, code_hash, expires_at, used_at, result, created_at) VALUES (?, ?, ?, 's', 'step_up', NULL, 't', NULL, 'accepted', ?)").run(`code-${id}`, u, id, new Date(h.auth.now()).toISOString())
    }
    h.ctx.db.query("UPDATE users SET role = 'member' WHERE id = ?").run(bob.id)
    h.ctx.db.query('UPDATE users SET deleted_at = ? WHERE id = ?').run(new Date(h.auth.now()).toISOString(), carl.id)
    sweepSms(h.ctx.db, h.auth.now())
    for (const id of [bob.id, carl.id]) {
      expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms WHERE user_id = ?').get(id)).toEqual({ n: 0 })
      expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms_codes WHERE user_id = ?').get(id)).toEqual({ n: 0 })
    }
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms WHERE user_id = ?').get(uid('olga'))).toEqual({ n: 1 })
  })

  test('a number that no longer opens (a restore without the key) shows broken; a check says so instead of failing forever', async () => {
    await hosted('broken')
    await enrolSms()
    h.ctx.db.query("UPDATE mfa_sms SET phone_enc = 'not-sealed-with-this-key'").run()
    const c = await signInAgain()
    expect((await c.call('GET', '/api/me')).session.stepUp.sms).toEqual({ last4: '5432', paused: false, broken: true })
    const r = await c.try('POST', '/api/me/mfa/sms/send', {})
    expect(r.status).toBe(409)
    expect(r.body.error.params.reason).toBe('sms_broken')
  })
})

describe('a paused number still counts', () => {
  test('texts off, an older hosting service, or no longer hosted: the method stays, no trust-on-first-use path opens', async () => {
    await hosted('paused')
    await enrolSms()
    const userId = uid('olga')
    for (const flip of ['off', '404', 'old', 'self'] as const) {
      if (flip === 'off') { cp.available = { status: 200, body: { on: false, countries: [] } }; setSmsGateway(h.ctx, cp.gateway()); await refreshSmsAvailability(h.ctx) }
      if (flip === '404') { cp.available = { status: 404, body: {} }; setSmsGateway(h.ctx, cp.gateway()); await refreshSmsAvailability(h.ctx) }
      if (flip === 'old') { cp.available = { status: 200, body: { on: true, countries: ['KR'] } }; setSmsGateway(h.ctx, cp.gateway()); await refreshSmsAvailability(h.ctx) }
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
    // a device's step-up is no check: changing the number asks for one (here a text to the old number)
    expect((await c.try('POST', '/api/me/mfa/sms/enrol', { ...ENROL, phone: '010 1111 2222' })).body.error.params.reason).toBe('step_up_required')
    const check = await stepUpCheck(c)
    await c.call('POST', '/api/me/mfa/sms/verify', { nonce: check.nonce })
    h.advance(61_000)
    const started = await c.call('POST', '/api/me/mfa/sms/enrol', { ...ENROL, phone: '010 1111 2222' })
    expect(cp.confirm(started.ticket).to).toBe('+821011112222')
    // not confirmed yet: the old number is still the method
    expect((await c.call('GET', '/api/me')).session.stepUp.sms.last4).toBe('5432')
    await c.call('POST', '/api/me/mfa/sms/enrol/confirm', { nonce: started.nonce, trustDevice: false })
    expect((await c.call('GET', '/api/me')).session.stepUp.sms.last4).toBe('2222')
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms').get()).toEqual({ n: 1 })
    const d = await signInAgain('10.0.0.30')
    d.device = device
    expect((await d.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
    expect(h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'auth.mfa_sms_changed'").get()).toEqual({ detail: JSON.stringify({ country: 'KR' }) })
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM credential_change_notices WHERE action = 'signin_sms_changed'").get()).not.toEqual({ n: 0 })
  })

  test('a device of an older build keeps its binding (an upgrade keeps it); a new one records its method, and adding a number ends neither', async () => {
    await hosted('bound')
    const userId = uid('olga')
    const now = h.auth.now()
    // an older build's row: no method recorded, the 139_a binding (no number, no authenticator)
    const r = h.ctx.db.query("SELECT u.password_hash AS pw FROM users u WHERE u.id = ?").get(userId) as { pw: string }
    const legacy = crypto.createHash('sha256').update(`trusted-device-v2\0${userId}\0${r.pw}\0\0`).digest('hex')
    const oldToken = crypto.randomBytes(32).toString('base64url')
    h.ctx.db.query("INSERT INTO mfa_trusted_devices (id, user_id, token_hash, client, user_agent, created_at, expires_at, bound) VALUES ('old', ?, ?, 'web', NULL, ?, ?, ?)")
      .run(userId, crypto.createHash('sha256').update(oldToken).digest('hex'), new Date(now).toISOString(), new Date(now + 86_400_000).toISOString(), legacy)
    expect(useTrustedDevice(h.ctx.db, userId, oldToken, now)).toBe('old')
    const d = trustDevice(h.ctx.db, userId, { client: 'web', userAgent: null }, now, 'google')
    expect((h.ctx.db.query('SELECT method_id FROM mfa_trusted_devices WHERE id = ?').get(d.id) as { method_id: string }).method_id).toBe('google')
    ownerSteppedUp()
    const bob = await addMember(h, owner, { username: 'bob', role: 'admin' })
    h.ctx.db.query("INSERT INTO mfa_sms (id, user_id, phone_enc, last4, country, consent_at, verified_at, created_at) VALUES ('x', ?, 'e', '0000', 'KR', 't', 't', 't')").run(bob.id)
    expect(useTrustedDevice(h.ctx.db, userId, oldToken, now)).toBe('old')
    h.ctx.db.query("INSERT INTO mfa_sms (id, user_id, phone_enc, last4, country, consent_at, verified_at, created_at) VALUES ('y', ?, 'e', '0000', 'KR', 't', NULL, 't')").run(userId)
    expect(useTrustedDevice(h.ctx.db, userId, oldToken, now)).toBe('old')
    // a confirmed number of hers: the old binding (it named the number) ends the older device; the new device's method
    // (Google, linked or not) is not the number, so adding it ends nothing more than before
    h.ctx.db.query("UPDATE mfa_sms SET verified_at = 't' WHERE id = 'y'").run()
    expect(useTrustedDevice(h.ctx.db, userId, oldToken, now)).toBeNull()
  })

  test('mfa-reset and becoming a member delete the number and its checks', async () => {
    await hosted('reset')
    await enrolSms()
    const userId = uid('olga')
    expect(resetMfa(h.ctx.db, userId)).toBe(true)
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms WHERE user_id = ?').get(userId)).toEqual({ n: 0 })
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms_codes WHERE user_id = ?').get(userId)).toEqual({ n: 0 })
    ownerSteppedUp()
    const bob = await addMember(h, owner, { username: 'bob', role: 'admin', password: 'Bob-password-0000-x' })
    h.ctx.db.query("INSERT INTO mfa_sms (id, user_id, phone_enc, last4, country, consent_at, verified_at, created_at) VALUES ('b', ?, 'e', '0000', 'KR', 't', 't', 't')").run(bob.id)
    h.ctx.db.query("INSERT INTO mfa_sms_codes (id, user_id, sms_id, session_id, purpose, code_hash, expires_at, used_at, result, created_at) VALUES ('c', ?, 'b', 's', 'step_up', NULL, 't', NULL, 'accepted', 't')").run(bob.id)
    await owner.call('PATCH', `/api/admin/users/${bob.id}`, { role: 'member' })
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms WHERE user_id = ?').get(bob.id)).toEqual({ n: 0 })
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms_codes WHERE user_id = ?').get(bob.id)).toEqual({ n: 0 })
  })

  test('the sweeper drops numbers not confirmed in 15 minutes and the nonce hashes of expired checks', async () => {
    await hosted('sweep')
    await owner.call('POST', '/api/me/mfa/sms/enrol', { ...ENROL, password: OWNER_PW })
    sweepSms(h.ctx.db, h.auth.now() + SMS_PENDING_MS + 1000)
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms').get()).toEqual({ n: 0 })
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_sms_codes WHERE code_hash IS NOT NULL').get()).toEqual({ n: 0 })
  })
})

describe('the number never leaks', () => {
  test('no log line, audit row, notice or check row holds the number or a nonce', async () => {
    await hosted('planted')
    const { started } = await enrolSms()
    const c = await signInAgain()
    const check = await stepUpCheck(c)
    await c.call('POST', '/api/me/mfa/sms/verify', { nonce: check.nonce })
    const digits = PHONE.slice(1)
    const dump = JSON.stringify([
      logs,
      h.ctx.db.query('SELECT * FROM audit_log').all(),
      h.ctx.db.query('SELECT * FROM credential_change_notices').all(),
      h.ctx.db.query('SELECT * FROM mfa_sms_codes').all(),
      h.ctx.db.query('SELECT id, user_id, last4, country FROM mfa_sms').all(),
    ])
    expect(dump).not.toContain(digits)
    expect(dump).not.toContain('1098765432')
    for (const nonce of [started.nonce, check.nonce]) expect(dump).not.toContain(nonce)
    // sealed at rest
    const row = h.ctx.db.query('SELECT phone_enc FROM mfa_sms').get() as { phone_enc: string }
    expect(row.phone_enc).not.toContain(digits)
  })
})

describe('the frame listener: the first closed counts', () => {
  const origin = 'https://account.trina.app'
  const nonce = 'n'.repeat(22)
  const win = { postMessage: () => {} }
  const closedMsg = (reason: string) => ({ source: win, origin, data: { type: PHONE_CHECK_MESSAGE, v: 1, event: 'closed', nonce, reason } })
  const listener = () => {
    const closed: PhoneCheckCloseReason[] = []
    let done = 0
    const listen = phoneCheckListener({ frame: () => win, origin, nonce, ticket: () => {}, height: () => {}, done: () => { done++ }, closed: (r) => { closed.push(r) } })
    return { listen, closed, done: () => done }
  }
  test('closed bot_check then closed failed (what the page sends) calls onClosed once, with bot_check', () => {
    const l = listener()
    l.listen(closedMsg('bot_check'))
    l.listen(closedMsg('failed'))
    expect(l.closed).toEqual(['bot_check'])
  })
  test('a reason this contract does not know (as bot_check is to an older team server) is dropped: only failed acts', () => {
    const l = listener()
    l.listen(closedMsg('some_newer_reason'))
    l.listen(closedMsg('failed'))
    expect(l.closed).toEqual(['failed'])
  })
  test('after done, a closed is ignored; after closed, a done is ignored', () => {
    const a = listener()
    a.listen({ source: win, origin, data: { type: PHONE_CHECK_MESSAGE, v: 1, event: 'done', nonce } })
    a.listen(closedMsg('failed'))
    expect(a.done()).toBe(1)
    expect(a.closed).toEqual([])
    const b = listener()
    b.listen(closedMsg('cancel'))
    b.listen({ source: win, origin, data: { type: PHONE_CHECK_MESSAGE, v: 1, event: 'done', nonce } })
    expect(b.closed).toEqual(['cancel'])
    expect(b.done()).toBe(0)
  })
})
