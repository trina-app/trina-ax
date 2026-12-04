// Regressions of round 2 of the re-audit of 2026-12-03 (docs/AGENTS/plan/20261203-1638-r2-auth-chat.md):
//   P2-3 an attacker who knows only the password fills per-person code counters from many sign-ins and networks: the
//        real person's correct authenticator code and correct recovery code, from a fresh sign-in on another network,
//        must still pass; a trusted device passes; the attacker's own sign-in and network are slowed, and guessing
//        stays bounded from one network and from many;
//   P2-4 setting up an authenticator from an existing sign-in needs the password again (or a Google check), except a
//        sign-in at its code step made minutes ago; every way into an enrolment is tried;
//   P3   a sign-in that becomes pending by any write (Google connected) loses its open socket at the hub's sweep;
//        a trusted device is bound to the password and authenticator it was trusted under (a change by a build that
//        did not delete the device ends it); the upload block list has the Windows types still missing.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { base32Decode, stepOf, totpAt } from '../../server/src/auth/mfa'
import { hashPassword, hashToken } from '../../server/src/auth/passwords'
import { codeNet } from '../../server/src/auth/rate-limit'
import { Hub } from '../../server/src/realtime/hub'
import { WsClose } from '@mycel/shared/api'
import type { RealtimeConn } from '../../server/src/services'
import { uploadTypeProblem } from '../../server/src/uploads/file-type'
import { addMember, harness, OWNER_PW, withOwner, type Client, type Harness } from './a-lib'

// hundreds of sign-ins and slow recovery-code hashes: well past the default 5 s
setDefaultTimeout(90_000)

const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))
/** a 6-digit code none of the accepted steps (now and one either side) gives; `n` picks another one each time */
const wrongCode = (secret: string, ms: number, n = 0) => {
  const ok = new Set([-1, 0, 1].map((d) => totpAt(base32Decode(secret), stepOf(ms) + d)))
  for (let i = n; ; i++) { const c = String(i % 1_000_000).padStart(6, '0'); if (!ok.has(c)) return c }
}
/** a well-formed recovery code that is not one of the person's (the alphabet has no 0, 1, i, l, o) */
const wrongRecovery = (n: number) => {
  const A = 'abcdefghjkmnpqrstuvwxyz23456789'
  let s = '', x = n
  for (let i = 0; i < 10; i++) { s += A[x % 31]; x = Math.floor(x / 31) }
  return `${s.slice(0, 5)}-${s.slice(5)}`
}

// ---------------- P2-3: the code step cannot be locked by someone else's failures ----------------
describe('P2-3: an attacker with the password cannot lock the real person out of the code step', () => {
  let h: Harness
  let secret = ''
  let recovery: string[] = []
  let trusted: string | null = null
  let netNo = 0
  /** a new network (its own /24) each call: the attacker's botnet */
  const freshIp = () => `10.${100 + Math.floor(netNo / 250)}.${netNo++ % 250}.7`
  const signIn = async (ip: string) => { const c = h.client({ ip }); await c.login('olga', OWNER_PW); return c }
  /** the attacker's sign-ins: each a new session made by a right password (made directly: hundreds of password hashes
   * would only slow the test down) */
  const attackerSignIn = (ip: string) => {
    const c = h.client({ ip })
    const userId = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
    c.cookie = `mycel-dev-sid=${h.auth.createSession(userId, 'web', null).token}`
    return c
  }
  const notices = () => (h.ctx.db.query("SELECT COUNT(*) AS n FROM credential_change_notices WHERE action = 'signin_mfa_failures'").get() as { n: number }).n
  /** the attacker: wrong authenticator codes, `perSession` per sign-in, a sign-in per network; how many were checked */
  const attackTotp = async (total: number, perSession = 5, perNet = 1) => {
    let checked = 0, n = 0
    while (n < total) {
      const ip = freshIp()
      for (let s = 0; s < perNet && n < total; s++) {
        const c = attackerSignIn(ip)
        for (let i = 0; i < perSession && n < total; i++, n++) {
          const r = await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now(), n) })
          if (r.status === 400) checked++
          else expect(r.status).toBe(429)
        }
      }
    }
    return checked
  }
  const attackRecovery = async (total: number) => {
    let n = 0
    while (n < total) {
      const ip = freshIp()
      for (let s = 0; s < 2 && n < total; s++) {
        const c = attackerSignIn(ip)
        for (let i = 0; i < 5 && n < total; i++, n++) expect([400, 429]).toContain((await c.try('POST', '/api/me/mfa/verify', { code: wrongRecovery(n + 1) })).status)
      }
    }
  }
  /** the real person: a new sign-in on a network the attacker never used, the right code passes and reaches admin work */
  const realPasses = async (code: () => string) => {
    h.advance(31_000)
    const c = await signIn(`192.168.${netNo++ % 250}.20`)
    const r = await c.try('POST', '/api/me/mfa/verify', { code: code() })
    expect(r.status).toBe(200)
    expect((await c.try('GET', '/api/admin/users')).status).toBe(200)
  }

  beforeAll(async () => {
    h = await harness('r2-lockout', {}, { mfa: true })
    const owner = await withOwner(h)
    const e = await owner.call('POST', '/api/me/mfa/enrol')
    secret = e.secret
    recovery = (await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(secret, h.auth.now()), trustDevice: true })).recoveryCodes
    trusted = owner.device
  })
  afterAll(() => h.close())

  test('20 wrong authenticator codes and 50 wrong recovery codes from other sign-ins and networks: the real code and a recovery code still pass', async () => {
    await attackTotp(20, 5, 1)
    await attackRecovery(50)
    expect(notices()).toBeGreaterThan(0)
    await realPasses(() => codeFor(secret, h.auth.now()))
    await realPasses(() => recovery[0]!)
  })

  test('the attacker\'s own sign-in and network are slowed: 5 a sign-in, and under attack 1 wrong code a network a day', async () => {
    const ip = freshIp()
    const c = await signIn(ip)
    expect((await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now(), 7) })).status).toBe(400)
    // the person is under attack: a second guess from this network, even in a new sign-in, waits a day
    const c2 = await signIn(ip)
    expect((await c2.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now(), 8) })).status).toBe(429)
    // ...and the right code from that network does not go through either (the attacker's network is refused before the
    // check), while the real person elsewhere is unaffected (above)
    h.advance(31_000)
    expect((await c2.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })).status).toBe(429)
  })

  test('ten times that (200 + 500): the real code and a recovery code on a network they passed on, and a trusted device, still pass', async () => {
    // 200 guesses, one a sign-in and a network each: past 100 wrong a day the unknown networks are closed (the
    // ceiling); the tests above used 21 of them
    expect(await attackTotp(200, 1, 1)).toBe(79)
    await attackRecovery(500)
    // the real person's own address (they passed the code step there when they enrolled: 10.0.0.7), a new sign-in
    h.advance(31_000)
    const home = await signIn('10.0.0.7')
    expect((await home.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })).status).toBe(200)
    expect((await home.try('GET', '/api/admin/users')).status).toBe(200)
    // a recovery code on the person's own network (and in the first test above, from a network nobody used)
    h.advance(31_000)
    const home2 = await signIn('10.0.0.7')
    expect((await home2.try('POST', '/api/me/mfa/verify', { code: recovery[1]! })).status).toBe(200)
    // a network nobody passed on: the attacker's 500 recovery guesses elsewhere never refuse a right recovery code (a
    // per-person ceiling anyone with the password could fill would lock the person out; batch 12-04b review)
    const away = await signIn('192.0.2.77')
    expect((await away.try('POST', '/api/me/mfa/verify', { code: recovery[5]! })).status).toBe(200)
    const device = h.client({ ip: '172.16.9.9' })
    device.device = trusted
    await device.login('olga', OWNER_PW)
    expect((await device.call('GET', '/api/me')).session.mfa).toMatchObject({ verified: true })
    expect((await device.try('GET', '/api/admin/users')).status).toBe(200)
  })

  test('the attacker next to the person on their /24 (carrier NAT, office): the person\'s right code and a recovery code still pass on their own address, a typo does not lock it', async () => {
    // 10.0.0.7 is where the person passed the code step; the attacker is on other addresses of the same /24 (unknown
    // there, so bounded by the unknown budgets, which never apply to the person's own address)
    for (let s = 0; s < 6; s++) {
      const c = attackerSignIn(`10.0.0.${150 + s}`)
      for (let i = 0; i < 5; i++) expect([400, 429]).toContain((await c.try('POST', '/api/me/mfa/verify', { code: i % 2 ? wrongRecovery(9000 + s * 5 + i) : wrongCode(secret, h.auth.now(), 500 + s * 5 + i) })).status)
    }
    const real = await signIn('10.0.0.7')
    expect((await real.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now(), 999) })).status).toBe(400)
    h.advance(31_000)
    expect((await real.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })).status).toBe(200)
    const real2 = await signIn('10.0.0.7')
    expect((await real2.try('POST', '/api/me/mfa/verify', { code: recovery[2]! })).status).toBe(200)
  })

  test('brute force is bounded: one network 10 authenticator guesses a day, N networks about 20 + N, any number at most 100', async () => {
    const g = await harness('r2-lockout-bound', {}, { mfa: true })
    try {
      const owner = await withOwner(g)
      const e = await owner.call('POST', '/api/me/mfa/enrol')
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, g.auth.now()) })
      let checked = 0
      // one network, many sign-ins: 10 checked, the rest refused
      for (let s = 0; s < 6; s++) {
        const c = g.client({ ip: '203.0.113.5' })
        await c.login('olga', OWNER_PW)
        for (let i = 0; i < 5; i++) if ((await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(e.secret, g.auth.now(), s * 5 + i) })).status === 400) checked++
      }
      expect(checked).toBe(10)
      // the neighbouring addresses of that /24 are the same network
      const n2 = g.client({ ip: '203.0.113.77' })
      await n2.login('olga', OWNER_PW)
      expect((await n2.try('POST', '/api/me/mfa/verify', { code: wrongCode(e.secret, g.auth.now(), 99) })).status).toBe(429)
      // 40 more networks: one more network reaches 20, then 1 a network
      for (let n = 0; n < 40; n++) {
        const c = g.client({ ip: `198.51.${n}.9` })
        await c.login('olga', OWNER_PW)
        for (let i = 0; i < 5; i++) if ((await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(e.secret, g.auth.now(), 100 + n * 5 + i) })).status === 400) checked++
      }
      // 10 (the first network) + 5 + 5 (two more until 20 a day) + 38 (one each) = 58 of the 230 tried
      expect(checked).toBe(58)
      // unlimited networks: at most 100 wrong a day from networks the person never passed on (58 so far + 42)
      for (let n = 40; n < 160; n++) {
        const c = g.client({ ip: `2001:db8:${n.toString(16)}::9` })
        await c.login('olga', OWNER_PW)
        if ((await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(e.secret, g.auth.now(), 400 + n) })).status === 400) checked++
      }
      expect(checked).toBe(100)
      // IPv6: a /48 is one network
      expect(codeNet('2001:db8:1:2::1')).toBe(codeNet('2001:db8:1:ffff::9'))
      expect(codeNet('2001:db8:1:2::1')).not.toBe(codeNet('2001:db8:2:2::1'))
      expect(codeNet(null)).toBe('unknown')
    } finally { await g.close() }
  })
})

// ---------------- second review: the supply of tries is bounded, not only the windows ----------------
describe('P2-3, second review: held sign-ins are a bounded supply of guesses', () => {
  let h: Harness
  let secret = ''
  let recovery: string[] = []
  const userId = () => (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
  const signIn = async (ip: string) => { const c = h.client({ ip }); await c.login('olga', OWNER_PW); return c }
  beforeAll(async () => {
    h = await harness('r2-supply', {}, { mfa: true })
    const owner = await withOwner(h)
    const e = await owner.call('POST', '/api/me/mfa/enrol')
    secret = e.secret
    recovery = (await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(secret, h.auth.now()) })).recoveryCodes
  })
  afterAll(() => h.close())

  test('one sign-in gets 10 wrong codes in all, never refilled: then it ends', async () => {
    const c = await signIn('10.0.0.60')
    let wrong = 0
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 5; i++) {
        const r = await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now(), 3000 + round * 5 + i) })
        if (r.status === 400) wrong++
      }
      h.advance(16 * 60_000)
    }
    expect(wrong).toBe(10)
    const after = await c.try('GET', '/api/me')
    expect(after.status).toBe(401)
  })

  test('sign-ins from other networks never end the real person\'s held sign-in (third review)', async () => {
    h.advance(31_000)
    const victim = await signIn('10.0.0.7')
    for (let i = 0; i < 8; i++) await signIn(`203.0.113.${i + 1}`)
    expect((await victim.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })).status).toBe(200)
    const victim2 = await signIn('10.0.0.7')
    for (let i = 0; i < 8; i++) await signIn(`198.51.100.${i + 1}`)
    expect((await victim2.try('POST', '/api/me/mfa/verify', { code: recovery[3]! })).status).toBe(200)
  })

  test('neighbours on the same /24 or /48 (carrier NAT, campus, mobile) never end the person\'s held sign-in (fourth review)', async () => {
    for (const [vic, att] of [['100.64.10.20', '100.64.10.99'], ['2001:db8:77:1::5', '2001:db8:77:ffff::9']] as const) {
      h.advance(31_000)
      const v = await signIn(vic)
      for (let i = 0; i < 7; i++) await signIn(att)
      expect((await v.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })).status).toBe(200)
    }
  })

  test('concurrency: one recovery code on two sign-ins at once, one TOTP twice, two codes at once, one sign-in twice at once', async () => {
    const unused = () => (h.ctx.db.query('SELECT COUNT(*) AS n FROM user_mfa_recovery WHERE used_at IS NULL').get() as { n: number }).n
    const a = await signIn('10.1.1.1'), b = await signIn('10.1.2.1')
    const same = (await Promise.all([a.try('POST', '/api/me/mfa/verify', { code: recovery[6]! }), b.try('POST', '/api/me/mfa/verify', { code: recovery[6]! })])).map((x) => x.status).sort()
    expect(same).toEqual([200, 400])
    h.advance(31_000)
    const c = await signIn('10.1.3.1'), d = await signIn('10.1.4.1')
    const code = codeFor(secret, h.auth.now())
    expect((await Promise.all([c.try('POST', '/api/me/mfa/verify', { code }), d.try('POST', '/api/me/mfa/verify', { code })])).map((x) => x.status).sort()).toEqual([200, 400])
    const e = await signIn('10.1.5.1'), f = await signIn('10.1.6.1')
    expect((await Promise.all([e.try('POST', '/api/me/mfa/verify', { code: recovery[7]! }), f.try('POST', '/api/me/mfa/verify', { code: recovery[8]! })])).map((x) => x.status)).toEqual([200, 200])
    // one sign-in sends the same code twice at once: one passes, the other is refused (and counted), one code spent
    const before = unused()
    const g = await signIn('10.1.7.1')
    const twice = (await Promise.all([g.try('POST', '/api/me/mfa/verify', { code: recovery[9]! }), g.try('POST', '/api/me/mfa/verify', { code: recovery[9]! })])).map((x) => x.status).sort()
    expect(twice).toEqual([200, 429])
    expect(unused()).toBe(before - 1)
  })

  test('a sign-in ended while its recovery code is hashed: 401, and the code is not spent', async () => {
    const unused = () => (h.ctx.db.query('SELECT COUNT(*) AS n FROM user_mfa_recovery WHERE used_at IS NULL').get() as { n: number }).n
    const before = unused()
    const victim = await signIn('10.0.0.63')
    const sid = (h.ctx.db.query('SELECT id FROM sessions ORDER BY created_at DESC, rowid DESC LIMIT 1').get() as { id: string }).id
    const p = victim.try('POST', '/api/me/mfa/verify', { code: recovery[4]! })
    // the sign-in ends while the slow hash runs (another of its network replaced it, it timed out, it was signed out)
    await new Promise((r) => setTimeout(r, 1))
    h.auth.revokeSession(sid, 'logout')
    const r = await p
    expect(r.status).toBe(401)
    expect(unused()).toBe(before)
    // the same code still signs in
    const again = await signIn('10.0.0.64')
    expect((await again.try('POST', '/api/me/mfa/verify', { code: recovery[4]! })).status).toBe(200)
  })

  test('at most 5 held sign-ins a person per address: a new one ends that address\'s oldest; a held one ends after 30 minutes', async () => {
    const held: Client[] = []
    for (let i = 0; i < 6; i++) held.push(await signIn('10.0.0.70'))
    expect((await held[0]!.try('GET', '/api/me')).status).toBe(401)
    for (const c of held.slice(1)) expect((await c.try('GET', '/api/me')).status).toBe(200)
    h.advance(31 * 60_000)
    expect((await held[5]!.try('GET', '/api/me')).status).toBe(401)
    // a sign-in that entered its code is not held, and stays
    const ok = await signIn('10.0.0.7')
    h.advance(31_000)
    await ok.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })
    h.advance(31 * 60_000)
    expect((await ok.try('GET', '/api/admin/users')).status).toBe(200)
  })

  test('a known address shared with the attacker (one NAT): 50 wrong authenticator codes a day there, and recovery codes still work there', async () => {
    let checked = 0
    // many fresh sign-ins (free with the password) from the person's own exact address
    for (let s = 0; s < 14; s++) {
      const c = await signIn('10.0.0.7')
      for (let i = 0; i < 5; i++) if ((await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now(), 4000 + s * 5 + i) })).status === 400) checked++
    }
    // the tests above spent some of the address's 50 (their sign-ins on 10.0.0.7)
    expect(checked).toBeLessThanOrEqual(50)
    expect(checked).toBeGreaterThan(30)
    const real = await signIn('10.0.0.7')
    expect((await real.try('POST', '/api/me/mfa/verify', { code: recovery[0]! })).status).toBe(200)
  })

  test('one address: at most 50 wrong authenticator codes a day', async () => {
    const g = await harness('r2-supply-ip', {}, { mfa: true })
    try {
      const owner = await withOwner(g)
      const e = await owner.call('POST', '/api/me/mfa/enrol')
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, g.auth.now()) })
      let checked = 0
      for (let s = 0; s < 14; s++) {
        const c = g.client({ ip: '10.0.0.7' })
        await c.login('olga', OWNER_PW)
        for (let i = 0; i < 5; i++) if ((await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(e.secret, g.auth.now(), s * 5 + i) })).status === 400) checked++
        g.advance(60_000)
      }
      expect(checked).toBe(50)
    } finally { await g.close() }
  })

  test('recovery codes from a network the person never passed on: 20 wrong a day there; the check does not block the server', async () => {
    let checked = 0
    for (let s = 0; s < 6; s++) {
      const c = await signIn('172.20.5.9')
      for (let i = 0; i < 5; i++) if ((await c.try('POST', '/api/me/mfa/verify', { code: wrongRecovery(7000 + s * 5 + i) })).status === 400) checked++
    }
    expect(checked).toBe(20)
    // the slow hash runs off the event loop: a timer set before the check fires before it ends
    let ticked = false
    setTimeout(() => { ticked = true }, 0)
    const { checkCode } = await import('../../server/src/auth/mfa')
    await checkCode(h.ctx, userId(), wrongRecovery(9999), h.auth.now())
    expect(ticked).toBe(true)
  })

  test('a flood of recovery guesses from unknown addresses never delays the person on their known address; no per-person ceiling refuses them', async () => {
    const g = await harness('r2-recovery-flood', {}, { mfa: true })
    try {
      const owner = await withOwner(g)
      const e = await owner.call('POST', '/api/me/mfa/enrol')
      const codes = (await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, g.auth.now()) })).recoveryCodes as string[]
      const uid = (g.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
      const attacker = (k: number) => { const c = g.client({ ip: `198.${18 + (k >> 8)}.${k & 255}.7` }); c.cookie = `mycel-dev-sid=${g.auth.createSession(uid, 'web', null).token}`; return c }
      // 100 networks guess at once, then the person (on the address they enrolled from) sends a right code
      const flood = Array.from({ length: 100 }, (_, k) => attacker(k).try('POST', '/api/me/mfa/verify', { code: wrongRecovery(20000 + k) }))
      const real = g.client({ ip: '10.0.0.7' })
      await real.login('olga', OWNER_PW)
      const t0 = Date.now()
      const r = await real.try('POST', '/api/me/mfa/verify', { code: codes[0]! })
      const waited = Date.now() - t0
      const statuses = (await Promise.all(flood)).map((x) => x.status)
      expect(r.status).toBe(200)
      // the guesses from unknown addresses run two at a time for this person (the rest are refused at once, not
      // counted); the person's own address is not under that cap and goes first
      expect(statuses.filter((x) => x === 400).length).toBeGreaterThan(0)
      expect(statuses.filter((x) => x === 429).length).toBeGreaterThan(90)
      expect(waited).toBeLessThan(700)
      // one at a time, unknown networks together: each is checked (a recovery code is ~50 bits; the per-person count
      // past 100 a day only notifies the owners, it never refuses, so it cannot lock the real person out)
      let checked = statuses.filter((x) => x === 400).length
      for (let k = 100; k < 260; k++) if ((await attacker(k).try('POST', '/api/me/mfa/verify', { code: wrongRecovery(30000 + k) })).status === 400) checked++
      expect(checked).toBeGreaterThan(160)
    } finally { await g.close() }
  })

  test('another ACCOUNT\'s check is never held up by one person\'s flood; the flooded person\'s own right code passes', async () => {
    const g = await harness('r2-recovery-fair', {}, { mfa: true })
    try {
      const owner = await withOwner(g)
      const e = await owner.call('POST', '/api/me/mfa/enrol')
      const codes = (await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, g.auth.now()) })).recoveryCodes as string[]
      g.advance(31_000)
      const adam = await addMember(g, owner, { username: 'adam', role: 'admin', ip: '10.0.0.8' })
      const ae = await adam.client.call('POST', '/api/me/mfa/enrol', { password: adam.password })
      const adamCodes = (await adam.client.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(ae.secret, g.auth.now()) })).recoveryCodes as string[]
      const uid = (g.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
      // olga's password holder guesses from 40 addresses at once
      const flood = Array.from({ length: 40 }, (_, k) => {
        const c = g.client({ ip: `198.51.${k}.7` })
        c.cookie = `mycel-dev-sid=${g.auth.createSession(uid, 'web', null).token}`
        return c.try('POST', '/api/me/mfa/verify', { code: wrongRecovery(40000 + k) })
      })
      // adam, from an address he never passed on (no priority for him), at the same time
      const a2 = g.client({ ip: '192.0.2.50' })
      await a2.login('adam', adam.password)
      const t0 = Date.now()
      const r = await a2.try('POST', '/api/me/mfa/verify', { code: adamCodes[0]! })
      const waited = Date.now() - t0
      const statuses = (await Promise.all(flood)).map((x) => x.status)
      expect(r.status).toBe(200)
      expect(waited).toBeLessThan(700)
      // olga's checks from unknown addresses: two at a time; the rest refused at once (not counted: a full line)
      expect(statuses.filter((x) => x === 429).length).toBeGreaterThanOrEqual(30)
      // and olga's own right code on her known address passes
      const real = g.client({ ip: '10.0.0.7' })
      await real.login('olga', OWNER_PW)
      expect((await real.try('POST', '/api/me/mfa/verify', { code: codes[1]! })).status).toBe(200)
    } finally { await g.close() }
  })

  test('the unknown-address bucket and rows from before the current authenticator are never known networks', () => {
    const lim = h.auth.limiter
    lim.rememberCodeNet(userId(), 'unknown')
    expect(lim.knownCodeNet(userId(), 'unknown')).toBe(false)
    expect(lim.knownCodeNet(userId(), '10.0.0.7')).toBe(true)
    // the next address of the same /24 is not known (one unit: the exact address)
    expect(lim.knownCodeNet(userId(), '10.0.0.8')).toBe(false)
    // the authenticator enrolled again (an older build kept the rows): the old networks no longer count
    h.ctx.db.query('UPDATE user_mfa SET enabled_at = ? WHERE user_id = ?').run(new Date(h.auth.now() + 1000).toISOString(), userId())
    expect(lim.knownCodeNet(userId(), '10.0.0.7')).toBe(false)
  })
})

describe('P2-3, second review: the office tunnel\'s client address never makes a known network', () => {
  test('a right code through the tunnel is not remembered, and the tunnel\'s address is never known', async () => {
    const HOST = 'r2-tunnel.trina.test'
    const h = await harness('r2-tunnel', { tunnel: { host: HOST, allowFrom: [], countries: [] } } as never, { mfa: true })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol')
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      // as http/tunnel.ts hands a tunnel request over: its client address from CF-Connecting-IP, marked tunnel
      const send = async (path: string, body: unknown, cookie?: string) => {
        const req = new Request(`https://${HOST}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mycel-csrf': '1', host: HOST, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) })
        return h.app.fetch(req, { ip: '198.18.7.7', via: 'direct', port: h.ctx.config.listen.port, tunnel: true } as never)
      }
      const login = await send('/api/auth/login', { username: 'olga', password: OWNER_PW, tokenMode: 'cookie' })
      expect(login.status).toBe(200)
      const cookie = login.headers.getSetCookie().map((x) => x.split(';')[0]!).find((x) => /sid=/.test(x))!
      h.advance(31_000)
      expect((await send('/api/me/mfa/verify', { code: codeFor(e.secret, h.auth.now()) }, cookie)).status).toBe(200)
      const me = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
      // only the enrolment's own network (10.0.0.x), nothing from the tunnel sign-in
      expect((h.ctx.db.query('SELECT net FROM mfa_code_nets WHERE user_id = ?').all(me) as { net: string }[]).map((r) => r.net)).toEqual(['10.0.0.7'])
      // the request did come in as the tunnel's (its client address is the header's): the audit row says so
      expect(JSON.stringify(h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'auth.login' ORDER BY id DESC LIMIT 1").get())).toContain('198.18.7.7')
    } finally { await h.close() }
  })
})

// ---------------- P2-4: enrolment needs a fresh proof ----------------
describe('P2-4: adding an authenticator needs the password again, except a fresh sign-in at its code step', () => {
  test('personal (default): a stolen session cookie cannot enrol; the password or a wrong one is checked; the desktop one-time code is no way around', async () => {
    const h = await harness('r2-enrol-personal', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      // the thief holds only the cookie
      const thief = h.client({ ip: '10.9.9.9' })
      thief.cookie = owner.cookie
      const r = await thief.try('POST', '/api/me/mfa/enrol')
      expect(r.status).toBe(403)
      expect(r.body.error.params).toEqual({ reason: 'reauth_required' })
      expect(h.ctx.db.query('SELECT 1 FROM user_mfa').get()).toBeNull()
      expect((await thief.try('POST', '/api/me/mfa/enrol', { password: 'not the password' })).status).toBe(403)
      // a fresh sign-in made from the cookie with the desktop app's one-time code is no way around it
      const { code } = await thief.call('POST', '/api/auth/app-signin')
      const desktop = h.client({ ip: '10.9.9.10' })
      await desktop.call('POST', '/api/auth/app-signin/redeem', { code, client: 'desktop' })
      expect((await desktop.try('POST', '/api/me/mfa/enrol')).status).toBe(403)
      expect(h.ctx.db.query('SELECT 1 FROM user_mfa').get()).toBeNull()
      // the same code redeemed after Google gets connected for the team: the new desktop sign-in is pending and young, but it
      // proved no secret (it inherits the browser sign-in's proof, an hour old): still refused (review of #1040, P1)
      h.advance(60 * 60_000)
      const late = await thief.call('POST', '/api/auth/app-signin')
      const me = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
      const at = new Date(h.auth.now()).toISOString()
      h.ctx.db.query(`INSERT INTO drive_team_shares(id,name,owner_user_id,config_key,account,scopes,secret_enc,key_version,status,expires_at,created_at,updated_at) VALUES(?,'Company Drive',?,?,?,?,?,?,'connected',?,?,?)`)
        .run(crypto.randomUUID(), me, 'direct', '{}', '[]', 'sealed', 1, at, at, at)
      const desktop2 = h.client({ ip: '10.9.9.11' })
      await desktop2.call('POST', '/api/auth/app-signin/redeem', { code: late.code, client: 'desktop' })
      expect((await desktop2.call('GET', '/api/me')).session.mfa).toMatchObject({ verified: false })
      const r2 = await desktop2.try('POST', '/api/me/mfa/enrol')
      expect(r2.status).toBe(403)
      expect(r2.body.error.params).toEqual({ reason: 'reauth_required' })
      expect(h.ctx.db.query('SELECT 1 FROM user_mfa').get()).toBeNull()
      h.ctx.db.query('DELETE FROM drive_team_shares').run()
      // the real person, with the password: enrols
      h.advance(31_000)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      expect(e.secret).toMatch(/^[A-Z2-7]{32}$/)
      // starting again replaces the unconfirmed secret: also needs the password
      const before = (h.ctx.db.query('SELECT secret_enc FROM user_mfa').get() as { secret_enc: string }).secret_enc
      expect((await thief.try('POST', '/api/me/mfa/enrol')).status).toBe(403)
      expect((h.ctx.db.query('SELECT secret_enc FROM user_mfa').get() as { secret_enc: string }).secret_enc).toBe(before)
      // the thief cannot confirm it either: the code needs the secret only the real person saw
      expect((await thief.try('POST', '/api/me/mfa/enrol/confirm', { code: '123456' })).status).toBe(400)
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      // new recovery codes: the password too (unchanged)
      expect((await owner.try('POST', '/api/me/mfa/recovery-codes')).status).toBe(400)
    } finally { await h.close() }
  })

  test('team policy: a fresh sign-in at its code step enrols without the password; one older than 10 minutes needs it', async () => {
    const h = await harness('r2-enrol-team', {}, { mfa: true })
    try {
      await withOwner(h)
      const fresh = h.client({ ip: '10.0.1.1' })
      await fresh.login('olga', OWNER_PW)
      const old = h.client({ ip: '10.0.1.2' })
      await old.login('olga', OWNER_PW)
      expect((await fresh.try('POST', '/api/me/mfa/enrol')).status).toBe(200)
      h.advance(11 * 60_000)
      const r = await old.try('POST', '/api/me/mfa/enrol')
      expect(r.status).toBe(403)
      expect(r.body.error.params).toEqual({ reason: 'reauth_required' })
      expect((await old.try('POST', '/api/me/mfa/enrol', { password: OWNER_PW })).status).toBe(200)
    } finally { await h.close() }
  })

  test('google: a sign-in made before Google was connected, held at its code step now, needs the password to enrol', async () => {
    const h = await harness('r2-enrol-google', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const at = new Date(h.auth.now()).toISOString()
      const me = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
      h.advance(20 * 60_000)
      h.ctx.db.query(`INSERT INTO drive_team_shares(id,name,owner_user_id,config_key,account,scopes,secret_enc,key_version,status,expires_at,created_at,updated_at) VALUES(?,'Company Drive',?,?,?,?,?,?,'connected',?,?,?)`)
        .run(crypto.randomUUID(), me, 'direct', '{}', '[]', 'sealed', 1, at, at, at)
      expect((await owner.call('GET', '/api/me')).session.mfa).toMatchObject({ enrolled: false, verified: false })
      expect((await owner.try('POST', '/api/me/mfa/enrol')).status).toBe(403)
      expect((await owner.try('POST', '/api/me/mfa/enrol', { password: OWNER_PW })).status).toBe(200)
    } finally { await h.close() }
  })
})

// ---------------- P3: pending sign-ins lose their sockets at the hub's sweep ----------------
describe('P3: a sign-in that becomes pending by any write loses its open socket', () => {
  test('Google connected for the team (any writer): the unverified admin socket closes at the next sweep; a verified one stays', async () => {
    const h = await harness('r2-hub-google', {}, { mfa: 'default' })
    const hub = new Hub(h.ctx)
    try {
      const owner = await withOwner(h)
      const member = await addMember(h, owner, { username: 'mina', ip: '10.0.2.2' })
      let closed = null as number | null
      const conn: RealtimeConn = { send() {}, close(code) { closed = code }, bufferedAmount: () => 0, ping() {}, onMessage() {}, onClose() {} }
      await hub.attach(conn, new Request('http://team.localhost/api/ws?windowId=win-olga-0001', { headers: { cookie: owner.cookie!, origin: 'http://team.localhost' } }), { ip: null, via: 'test' })
      let memberClosed = null as number | null
      const mconn: RealtimeConn = { send() {}, close(code) { memberClosed = code }, bufferedAmount: () => 0, ping() {}, onMessage() {}, onClose() {} }
      await hub.attach(mconn, new Request('http://team.localhost/api/ws?windowId=win-mina-0001', { headers: { cookie: member.client.cookie!, origin: 'http://team.localhost' } }), { ip: null, via: 'test' })
      expect(closed).toBeNull()
      hub.sweep()
      expect(closed).toBeNull()
      // a Drive shared with the team (by any writer): a write no closePendingSockets call knows about
      const at = new Date(h.auth.now()).toISOString()
      h.ctx.db.query(`INSERT INTO drive_team_shares(id,name,owner_user_id,config_key,account,scopes,secret_enc,key_version,status,expires_at,created_at,updated_at) VALUES(?,'Company Drive',?,?,?,?,?,?,'connected',?,?,?)`)
        .run(crypto.randomUUID(), member.id, 'direct', '{}', '[]', 'sealed', 1, at, at, at)
      hub.sweep()
      expect(closed).toBe(WsClose.signInStep)
      // the member is never asked: their socket stays
      expect(memberClosed).toBeNull()
    } finally { hub.close(); await h.close() }
  })
})

// ---------------- P3: trusted devices are bound to the password and the authenticator ----------------
describe('P3: a trusted device ends with the password or the authenticator it was trusted under', () => {
  let h: Harness
  let owner: Client
  let secret = ''
  const userId = () => (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
  const onDevice = async (device: string | null, password = OWNER_PW) => {
    const c = h.client({ ip: '10.0.7.7' })
    c.device = device
    await c.login('olga', password)
    return (await c.call('GET', '/api/me')).session.mfa as { verified: boolean }
  }
  beforeAll(async () => {
    h = await harness('r2-trusted-bound', {}, { mfa: true })
    owner = await withOwner(h)
    const e = await owner.call('POST', '/api/me/mfa/enrol')
    secret = e.secret
    await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(secret, h.auth.now()), trustDevice: true })
  })
  afterAll(() => h.close())

  test('the device skips the code while nothing changed', async () => {
    expect((await onDevice(owner.device)).verified).toBe(true)
  })

  test('a password changed by a build that left the devices (a rollback): the device is no longer trusted', async () => {
    const next = 'another long password 77'
    // what an older build's password change does: a new hash, the device rows left as they are
    h.ctx.db.query('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(next), userId())
    try {
      expect((h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_trusted_devices').get() as { n: number }).n).toBeGreaterThan(0)
      expect((await onDevice(owner.device, next)).verified).toBe(false)
    } finally { h.ctx.db.query('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(OWNER_PW), userId()) }
  })

  test('an authenticator reset and a new enrolment by such a build: the old device is not trusted', async () => {
    // a fresh trusted device under the current password
    h.advance(31_000)
    const c = h.client({ ip: '10.0.7.8' })
    await c.login('olga', OWNER_PW)
    await c.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()), trustDevice: true })
    expect((await onDevice(c.device)).verified).toBe(true)
    // the reset an older build makes: the authenticator rows go, the device rows stay; then a new enrolment
    h.ctx.db.query('DELETE FROM user_mfa WHERE user_id = ?').run(userId())
    h.ctx.db.query('DELETE FROM user_mfa_recovery WHERE user_id = ?').run(userId())
    h.advance(31_000)
    const again = h.client({ ip: '10.0.7.9' })
    await again.login('olga', OWNER_PW)
    const e = await again.call('POST', '/api/me/mfa/enrol')
    h.advance(31_000)
    await again.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
    expect((await onDevice(c.device)).verified).toBe(false)
    // a row an older build made (no binding) is not trusted either
    const token = crypto.randomBytes(32).toString('base64url')
    const exp = new Date(h.auth.now() + 86400_000).toISOString()
    h.ctx.db.query('INSERT INTO mfa_trusted_devices (id, user_id, token_hash, client, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), userId(), hashToken(token), 'web', new Date(h.auth.now()).toISOString(), exp)
    expect((await onDevice(`mycel-dev-mfa_device=${token}`)).verified).toBe(false)
  })
})

// ---------------- P3: upload block list ----------------
describe('P3: upload block list, round 2', () => {
  test('Remote Desktop, troubleshooting packs, saved searches, App Installer, shell scraps and Access programs are refused; code files are not', () => {
    const text = (s: string) => new TextEncoder().encode(s)
    for (const n of ['host.rdp', 'fix.diagcab', 'q.search-ms', 'share.searchConnector-ms', 'app.appinstaller', 'pin.website', 'c.sct', 'x.shs', 'y.shb', 'old.hlp', 'n.ins', 'n.isp', 'm.xnk', 'db.mde', 'db.accde', 'db.ade', 'db.adp', 'db.accda', 'db.accdr', 'db.mda', 'go.mam', 'GO.MAW', 'trail.rdp.', 'two.pdf.rdp', 'add.vsto', 'add.vstox', 'citrix.ica', 'notes.one', 'notes.onepkg', 'dark.theme', 'x.themepack', 'x.deskthemepack', 'box.wsb', 'kb.msu', 'a.ps2', 'a.ps2xml', 'c.psc1', 'c.psc2', 'o.prf', 'p.printerexport', 'h.its', 'h.hpj', 'h.cnt',
      'x.appcontent-ms', 'm.bas', 'f.fxp', 'c.htc', 'a.mad', 'a.maf', 'a.mag', 'o.ops', 'o.osd', 'p.pcd', 'p.plg', 'p.prg', 'v.vsmacros', 'v.vsw', 'w.webpnp',
      'run.ksh', 'run.csh', 'g.grp', 'q.iqy', 's.slk', 'add.xla', 'add.xlam', 'add.ppam', 'db.udl', 'open.terminal', 'go.tool', 'app.desktop'])
      expect(uploadTypeProblem(n, text('x'))).toBe('blocked_extension')
    for (const n of ['script.js', 'build.sh', 'notes.txt', 'data.accdb', 'report.pdf', 'model.mat', 'root.cer', 'ca.crt', 'k.der', 'app.dmg', 'setup.pkg', 'files.cab']) expect(uploadTypeProblem(n, text('x'))).toBeNull()
  })
})

describe('P2 (batch 12-04b review): junk strings and recovery guesses never refuse a right recovery code', () => {
  test('120 non-code strings and 100 wrong recovery codes from many networks: the real recovery code from a new address passes', async () => {
    const h = await harness('r2-recovery-junk', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol')
      const recovery = (await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })).recoveryCodes as string[]
      const uid = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
      const attacker = (ip: string) => { const c = h.client({ ip }); c.cookie = `mycel-dev-sid=${h.auth.createSession(uid, 'web', null).token}`; return c }
      for (let net = 0; net < 6; net++) for (let s = 0; s < 4; s++) {
        const c = attacker(`203.0.${net}.${s + 1}`)
        for (let i = 0; i < 5; i++) expect([400, 429]).toContain((await c.try('POST', '/api/me/mfa/verify', { code: 'zzzzzzz' })).status)
      }
      for (let k = 0; k < 20; k++) {
        const c = attacker(`198.51.${k}.9`)
        for (let i = 0; i < 5; i++) expect([400, 429]).toContain((await c.try('POST', '/api/me/mfa/verify', { code: wrongRecovery(40000 + k * 5 + i) })).status)
      }
      h.advance(31_000)
      const real = h.client({ ip: '198.18.5.5' })
      await real.login('olga', OWNER_PW)
      expect((await real.try('POST', '/api/me/mfa/verify', { code: recovery[0]! })).status).toBe(200)
    } finally { await h.close() }
  })
})
