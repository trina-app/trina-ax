// Text-message codes for the admin step-up (docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md "tests/security"):
//   - a self-installed server has no SMS route that does anything: enrol and send answer 404, the hosting service is
//     never called;
//   - an SMS code never steps up another sign-in (not another of the same person, not with the enrol code);
//   - the number never comes back in an answer: only its last 4 digits.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { parseSmsSend, SMS_PATHS, type SmsSendRequest } from '../../shared/src/cloud-protocol/sms'
import { refreshSmsAvailability, setSmsGateway } from '../../server/src/auth/sms'
import { harness, OWNER_PW, withOwner } from '../unit/a-lib'

setDefaultTimeout(60_000)
const ORIGIN = 'https://account.cp.test'

function fakeCp() {
  const key = crypto.generateKeyPairSync('ed25519').privateKey
  const publicKey = crypto.createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64')
  const sends: SmsSendRequest[] = []
  let calls = 0
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls++
    if (String(url).endsWith(SMS_PATHS.available)) return Response.json({ on: true, countries: ['KR'] })
    const s = parseSmsSend(JSON.parse(String(init!.body)))!
    sends.push(s)
    return Response.json({ ok: true, id: s.id })
  }) as typeof globalThis.fetch
  return { gateway: { origin: ORIGIN, identity: () => ({ key, publicKey }), fetch }, sends, calls: () => calls }
}

describe('SMS step-up security', () => {
  test('self-installed: 404 and no call to the hosting service', async () => {
    const h = await harness('sec-sms-self', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const cp = fakeCp()
      setSmsGateway(h.ctx, cp.gateway)
      await refreshSmsAvailability(h.ctx)
      const enrol = await owner.try('POST', '/api/me/mfa/sms/enrol', { phone: '01012345678', consent: true, password: OWNER_PW })
      expect(enrol.status).toBe(404)
      const send = await owner.try('POST', '/api/me/mfa/sms/send', { purpose: 'enrol' })
      expect(send.status).toBe(404)
      expect(cp.calls()).toBe(0)
    } finally { await h.close() }
  })

  test('a code never steps up another sign-in; the number is never in an answer beyond its last 4 digits', async () => {
    const h = await harness('sec-sms-hosted', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      ;(h.ctx.config as any).deployment = 'hosted'
      const cp = fakeCp()
      setSmsGateway(h.ctx, cp.gateway)
      await refreshSmsAvailability(h.ctx)
      const bodies: string[] = []
      const keep = <R extends { body: unknown }>(r: R): R => { bodies.push(JSON.stringify(r.body)); return r }
      keep(await owner.try('POST', '/api/me/mfa/sms/enrol', { phone: '010 1234 5678', consent: true, password: OWNER_PW }))
      const enrolCode = cp.sends.at(-1)!.code
      // the enrol code is no step-up code, in this sign-in or another
      const thief = h.client({ ip: '10.0.66.1' })
      await thief.login('olga', OWNER_PW)
      expect(keep(await thief.try('POST', '/api/me/mfa/verify', { code: enrolCode, method: 'sms' })).status).not.toBe(200)
      expect(keep(await thief.try('POST', '/api/me/mfa/sms/enrol/confirm', { code: enrolCode })).status).not.toBe(200)
      keep(await owner.try('POST', '/api/me/mfa/sms/enrol/confirm', { code: enrolCode }))
      h.advance(61_000)
      // the real person asks for a step-up code; the thief's sign-in cannot spend it
      const real = h.client({ ip: '10.0.0.8' })
      await real.login('olga', OWNER_PW)
      keep(await real.try('POST', '/api/me/mfa/sms/send', {}))
      const code = cp.sends.at(-1)!.code
      expect(keep(await thief.try('POST', '/api/me/mfa/verify', { code, method: 'sms' })).status).toBe(400)
      expect((await thief.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
      expect(keep(await real.try('POST', '/api/me/mfa/verify', { code, method: 'sms' })).status).toBe(200)
      bodies.push(JSON.stringify(await real.call('GET', '/api/me')), JSON.stringify(await thief.call('GET', '/api/me')))
      for (const b of bodies) {
        expect(b).not.toContain('1012345678')
        expect(b).not.toContain('12345678')
      }
      expect(bodies.some((b) => b.includes('"last4":"5678"'))).toBe(true)
    } finally { await h.close() }
  })
})
