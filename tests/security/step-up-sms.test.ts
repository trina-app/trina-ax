// Text messages for the admin step-up (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 6, "Tests";
// first built in docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md "tests/security"):
//   - a self-installed server has no SMS route that does anything: enrol and send answer 404, the hosting service is
//     never called;
//   - a finished phone check never steps up another sign-in (not another of the same person, not with an enrol check),
//     and a result the hosting service holds for a check is useless to anyone but the sign-in that started it;
//   - the number comes back only as its last 4 digits, except in the ticket the person's own browser hands the page.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { parsePhoneCheckResult, parsePhoneCheckTicket, SMS_PATHS, splitPhoneCheckTicket } from '../../shared/src/cloud-protocol/sms'
import { refreshSmsAvailability, setSmsGateway } from '../../server/src/auth/sms'
import { harness, OWNER_PW, withOwner } from '../unit/a-lib'

setDefaultTimeout(60_000)
const ORIGIN = 'https://account.cp.test'

function fakeCp() {
  const key = crypto.generateKeyPairSync('ed25519').privateKey
  const publicKey = crypto.createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64')
  const results = new Map<string, unknown>()
  let calls = 0
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls++
    if (String(url).endsWith(SMS_PATHS.available)) return Response.json({ on: true, countries: ['KR'], phoneCheck: { url: 'https://account.trina.app/phone-check' } })
    const { nonce } = parsePhoneCheckResult(JSON.parse(String(init!.body)))!
    const r = results.get(nonce)
    results.delete(nonce)
    return r ? Response.json(r) : Response.json({ error: { code: 'no_result' } }, { status: 409 })
  }) as typeof globalThis.fetch
  /** Google confirmed the ticket's number (the page's part) */
  const confirm = (ticket: string) => {
    const t = parsePhoneCheckTicket(JSON.parse(Buffer.from(splitPhoneCheckTicket(ticket)!.payload, 'base64url').toString('utf8')))!
    results.set(t.nonce, { ok: true, nonce: t.nonce, sid: t.sid, at: Date.now(), numberHash: crypto.createHmac('sha256', Buffer.from(t.nonce)).update(t.to).digest('hex') })
  }
  return { gateway: { origin: ORIGIN, identity: () => ({ key, publicKey }), fetch }, confirm, calls: () => calls }
}

describe('SMS step-up security', () => {
  test('self-installed: 404 and no call to the hosting service', async () => {
    const h = await harness('sec-sms-self', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const cp = fakeCp()
      setSmsGateway(h.ctx, cp.gateway)
      await refreshSmsAvailability(h.ctx)
      const enrol = await owner.try('POST', '/api/me/mfa/sms/enrol', { phone: '01012345678', country: 'KR', consent: true, password: OWNER_PW })
      expect(enrol.status).toBe(404)
      const send = await owner.try('POST', '/api/me/mfa/sms/send', { purpose: 'enrol' })
      expect(send.status).toBe(404)
      expect(cp.calls()).toBe(0)
    } finally { await h.close() }
  })

  test('a check never steps up another sign-in; the number is never in an answer beyond its last 4 digits (and the ticket)', async () => {
    const h = await harness('sec-sms-hosted', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      ;(h.ctx.config as any).deployment = 'hosted'
      ;(h.ctx.config as any).publicOrigins = ['https://acme.trina.app']
      const cp = fakeCp()
      setSmsGateway(h.ctx, cp.gateway)
      await refreshSmsAvailability(h.ctx)
      const bodies: string[] = []
      // the ticket carries the number on purpose (the page shows it, Google needs it): left out of the leak check
      const keep = <R extends { body: unknown }>(r: R): R => { bodies.push(JSON.stringify(r.body, (k, v) => (k === 'ticket' ? '…' : v))); return r }
      const enrol = keep(await owner.try('POST', '/api/me/mfa/sms/enrol', { phone: '010 1234 5678', country: 'KR', consent: true, password: OWNER_PW })).body
      cp.confirm(enrol.ticket)
      // the enrol check is no step-up check, in this sign-in or another, and confirms nothing in another sign-in
      const thief = h.client({ ip: '10.0.66.1' })
      await thief.login('olga', OWNER_PW)
      expect(keep(await thief.try('POST', '/api/me/mfa/sms/verify', { nonce: enrol.nonce })).status).not.toBe(200)
      expect(keep(await thief.try('POST', '/api/me/mfa/sms/enrol/confirm', { nonce: enrol.nonce })).status).not.toBe(200)
      expect(keep(await owner.try('POST', '/api/me/mfa/sms/enrol/confirm', { nonce: enrol.nonce })).status).toBe(200)
      h.advance(61_000)
      // the real person starts a step-up check; the thief's sign-in cannot spend its result
      const real = h.client({ ip: '10.0.0.8' })
      await real.login('olga', OWNER_PW)
      const check = keep(await real.try('POST', '/api/me/mfa/sms/send', {})).body
      cp.confirm(check.ticket)
      expect(keep(await thief.try('POST', '/api/me/mfa/sms/verify', { nonce: check.nonce })).status).toBe(400)
      expect((await thief.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
      expect(keep(await real.try('POST', '/api/me/mfa/sms/verify', { nonce: check.nonce })).status).toBe(200)
      // the old way (a typed code with method sms) does nothing
      expect(keep(await thief.try('POST', '/api/me/mfa/verify', { code: '123456', method: 'sms' })).status).toBe(400)
      bodies.push(JSON.stringify(await real.call('GET', '/api/me')), JSON.stringify(await thief.call('GET', '/api/me')))
      for (const b of bodies) {
        expect(b).not.toContain('1012345678')
        expect(b).not.toContain('12345678')
      }
      expect(bodies.some((b) => b.includes('"last4":"5678"'))).toBe(true)
    } finally { await h.close() }
  })
})
