// Follow-ups of the sixth review of #1040 (two-step sign-in, round 2 of the re-audit of 2026-12-03):
//   - the shared recovery-check line bounds only checks from unknown addresses: a full line (many accounts guessing)
//     never refuses a person's check from their own known address;
//   - a recovery check that would only be refused for a full line (or the person's two unknown-address checks in flight)
//     is refused before any limit is held or any row written.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { base32Decode, stepOf, totpAt } from '../../server/src/auth/mfa'
import { findRecoveryAsync, recoveryDigest, sealDigest } from '../../server/src/auth/recovery-hash'
import { harness, OWNER_PW, withOwner } from './a-lib'

setDefaultTimeout(90_000)
const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))
const wrongRecovery = (n: number) => {
  const A = 'abcdefghjkmnpqrstuvwxyz23456789'
  let s = '', x = n
  for (let i = 0; i < 10; i++) { s += A[x % 31]; x = Math.floor(x / 31) }
  return `${s.slice(0, 5)}-${s.slice(5)}`
}

describe('the recovery-check line', () => {
  test('a full line of checks from unknown addresses never refuses a check from a known address', async () => {
    const stored = [sealDigest(recoveryDigest('abcde-fghjk'))]
    const refused: string[] = []
    const full = (who: string) => (): never => { refused.push(who); throw new Error('full') }
    // two slow checks hold both slots; 512 checks from unknown addresses (many accounts) fill the line behind them
    const running = [0, 1].map((i) => findRecoveryAsync(stored, recoveryDigest('zzzzz-zzzzz'), { user: `busy${i}`, known: false, full: full('busy') }))
    const waiting = Array.from({ length: 512 }, (_, i) => findRecoveryAsync([], 'x', { user: `acct${i % 24}`, known: false, full: full('other') }).catch(() => null))
    // one more from an unknown address is refused at once; the owner's check from her own address is not
    await expect(findRecoveryAsync([], 'x', { user: 'acct0', known: false, full: full('other') })).rejects.toThrow('full')
    const mine = findRecoveryAsync(stored, recoveryDigest('abcde-fghjk'), { user: 'olga', known: true, full: full('olga') })
    expect(await mine).toBe(stored[0]!)
    expect(refused).not.toContain('olga')
    await Promise.all([...running, ...waiting])
  })
})

describe('refusals for a full line cost nothing', () => {
  test('a third recovery check from unknown addresses at once: 429 before any limit is held or the sign-in\'s tries are counted', async () => {
    const h = await harness('r2-followup-free-429', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const uid = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
      const signIn = (ip: string) => {
        const c = h.client({ ip })
        const s = h.auth.createSession(uid, 'web', null)
        c.cookie = `mycel-dev-sid=${s.token}`
        return { c, id: (h.ctx.db.query('SELECT id FROM sessions ORDER BY rowid DESC LIMIT 1').get() as { id: string }).id }
      }
      // two checks from unknown addresses in flight (each a slow hash)
      const a = signIn('198.51.1.7'), b = signIn('198.51.2.7')
      const inFlight = [a.c.try('POST', '/api/me/mfa/verify', { code: wrongRecovery(1) }), b.c.try('POST', '/api/me/mfa/verify', { code: wrongRecovery(2) })]
      await new Promise((r) => setTimeout(r, 1))
      // every row written on this connection, also ones deleted again (a hold given back)
      const writes = () => (h.ctx.db.query('SELECT total_changes() AS n').get() as { n: number }).n
      const third = signIn('198.51.3.7')
      const before = writes()
      const r = await third.c.try('POST', '/api/me/mfa/verify', { code: wrongRecovery(3) })
      expect(r.status).toBe(429)
      // nothing written for it: no limit rows held and given back, no try counted and given back on its sign-in
      expect(writes() - before).toBeLessThanOrEqual(1)
      expect((h.ctx.db.query('SELECT mfa_failures FROM sessions WHERE id = ?').get(third.id) as { mfa_failures: number }).mfa_failures).toBe(0)
      expect((await Promise.all(inFlight)).map((x) => x.status)).toEqual([400, 400])
      // a second check at once from the SAME sign-in while the person's two slots are full is still refused by the
      // check itself, and stays counted (no free retries): the early refusal is only for other sign-ins and addresses
      const A = signIn('203.0.113.1'), B = signIn('203.0.113.2')
      const both = [A.c.try('POST', '/api/me/mfa/verify', { code: wrongRecovery(201) }), B.c.try('POST', '/api/me/mfa/verify', { code: wrongRecovery(202) })]
      await new Promise((r) => setTimeout(r, 1))
      expect((await A.c.try('POST', '/api/me/mfa/verify', { code: wrongRecovery(203) })).status).toBe(429)
      expect((await Promise.all(both)).map((x) => x.status)).toEqual([400, 400])
      // counted on the sign-in's recovery limit (since the QA of 2026-12-05 recovery codes have their own, apart from the
      // authenticator's mfa_failures, which they never fill)
      expect((h.ctx.db.query('SELECT COUNT(*) AS n FROM login_attempts WHERE key = ?').get(`mfa-recovery:${A.id}`) as { n: number }).n).toBe(2)
      expect((h.ctx.db.query('SELECT mfa_failures FROM sessions WHERE id = ?').get(A.id) as { mfa_failures: number }).mfa_failures).toBe(0)
      // and a real sign-in's check afterwards goes through as usual
      const real = h.client({ ip: '10.0.0.7' })
      await real.login('olga', OWNER_PW)
      expect((await real.try('POST', '/api/me/mfa/verify', { code: wrongRecovery(4) })).status).toBe(400)
    } finally { await h.close() }
  })
})
