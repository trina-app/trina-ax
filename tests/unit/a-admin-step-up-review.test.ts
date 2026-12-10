// The admin step-up, second review's findings (docs/decisions/20261205-admin-step-up-mfa.md; server/src/auth/mfa.ts,
// auth/manage-context.ts, policy/access.ts loadPrincipal, routes/auth.ts):
//   - every principal carries `manage` from ONE place (loadPrincipal): an owner who stepped up, or a server where the
//     step-up is off, is a project manager of every team project; one who has not is not;
//   - an owner's or admin's password change needs a stepped-up sign-in (a leaked password alone cannot sign the real
//     owner out); the forced change of a temporary password and members are unchanged;
//   - the per-person lock counts only wrong codes from untrusted devices; a recovery code still works while locked.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { base32Decode, resetMfa, sessionCanManage, stepOf, STEP_UP_PERSON_TRIES, totpAt } from '../../server/src/auth/mfa'
import { managingNow, runManaging, runUnmanaged } from '../../server/src/auth/manage-context'
import { googleDriveOf } from '../../server/src/integrations/google-drive/oauth'
import { loadPrincipal } from '../../server/src/policy/access'
import { mayManageProject } from '../../server/src/chat/projects'
import { addMember, harness, OWNER_PW, withOwner, type Client, type Harness } from './a-lib'

setDefaultTimeout(60_000)
const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))
const wrongCode = (secret: string, ms: number, n = 0) => {
  const ok = new Set([-1, 0, 1].map((d) => totpAt(base32Decode(secret), stepOf(ms) + d)))
  for (let i = n; ; i++) { const c = String(i % 1_000_000).padStart(6, '0'); if (!ok.has(c)) return c }
}
const idOf = (h: Harness, username: string) => (h.ctx.db.query('SELECT id FROM users WHERE username = ?').get(username) as { id: string }).id
const sessionOf = async (c: Client) => (await c.call('GET', '/api/me')).session.id as string
/** a team project someone else made (only its row matters to mayManageProject) */
const othersProject = { folder_path: 'projects/heron', trashed_with: null, created_by: 'someone-else' }

describe('principals carry manage from one place', () => {
  test('an owner manages every team project, stepped up or not, in a request and outside one (only Google data asks)', async () => {
    const h = await harness('step-up-review-principal', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const id = idOf(h, 'olga')
      const sid = await sessionOf(owner)
      const asSession = () => runManaging({ userId: id, manage: sessionCanManage(h.ctx, id, sid) }, () => mayManageProject(h.ctx.files, loadPrincipal(h.ctx.db, id)!, othersProject))
      expect(await asSession()).toBe(true)
      // outside any request or turn (a scheduled run): by the role
      expect(loadPrincipal(h.ctx.db, id)!.manage).toBe(true)
      // members carry no manage at all
      const m = await addMember(h, owner, { username: 'mia' })
      expect(loadPrincipal(h.ctx.db, m.id)!.manage).toBeUndefined()
    } finally { await h.close() }
  })

  test('where the step-up is off (a harness without it, as a self-hosted server with it off), an owner manages', async () => {
    const h = await harness('step-up-review-principal-off')
    try {
      await withOwner(h)
      const id = idOf(h, 'olga')
      expect(loadPrincipal(h.ctx.db, id)!.manage).toBe(true)
      expect(mayManageProject(h.ctx.files, loadPrincipal(h.ctx.db, id)!, othersProject)).toBe(true)
    } finally { await h.close() }
  })
})

describe('an owner\'s or admin\'s password change needs a stepped-up sign-in once they have a method', () => {
  test('no method: no step-up; with one: refused from a sign-in without a step-up, done after one; members unchanged', async () => {
    const h = await harness('step-up-review-password', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      // no method yet: nothing to get round, nothing asked
      expect((await owner.try('POST', '/api/auth/password', { currentPassword: OWNER_PW, newPassword: 'new owner horse 42' })).status).toBe(200)
      const pw = 'new owner horse 42'
      const c = h.client({ ip: '10.0.9.1' })
      await c.login('olga', pw)
      const e = await c.call('POST', '/api/me/mfa/enrol', { password: pw })
      await c.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()), trustDevice: false })
      // a method now: a sign-in without a step-up is refused
      const plain = h.client({ ip: '10.0.9.3' })
      await plain.login('olga', pw)
      const r = await plain.try('POST', '/api/auth/password', { currentPassword: pw, newPassword: 'new owner horse 43' })
      expect(r.status).toBe(403)
      expect(r.body.error.params).toEqual({ reason: 'step_up_required' })
      // the password is unchanged: it still signs in
      await h.client({ ip: '10.0.9.2' }).login('olga', pw)
      const m = await addMember(h, c, { username: 'mia', password: 'mia river stone 7' })
      expect((await c.try('POST', '/api/auth/password', { currentPassword: pw, newPassword: 'new owner horse 43' })).status).toBe(200)
      expect((await m.client.try('POST', '/api/auth/password', { currentPassword: 'mia river stone 7', newPassword: 'mia river stone 8' })).status).toBe(200)
    } finally { await h.close() }
  })
})

describe('locks cannot keep the real person out', () => {
  test('wrong codes from a trusted device never lock the person; a recovery code works while locked', async () => {
    const h = await harness('step-up-review-locks', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      const r = await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const recovery = r.recoveryCodes as string[]
      expect(owner.device).toBeTruthy()
      const personLock = () => (h.ctx.db.query("SELECT step_up_locked_until FROM users WHERE username = 'olga'").get() as { step_up_locked_until: string | null }).step_up_locked_until
      // the person's own trusted device: a run of typos there never locks the person
      for (let i = 0; i < STEP_UP_PERSON_TRIES; i++) {
        h.advance(31_000)
        await owner.try('POST', '/api/me/mfa/verify', { code: wrongCode(e.secret, h.auth.now(), i) })
      }
      expect(personLock()).toBeNull()
      // from devices the person never trusted: the person is locked
      for (let i = 0; i < STEP_UP_PERSON_TRIES; i++) {
        const c = h.client({ ip: `10.0.8.${i + 1}` })
        await c.login('olga', OWNER_PW)
        h.advance(31_000)
        await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(e.secret, h.auth.now(), 100 + i) })
      }
      expect(personLock()).toBeTruthy()
      const late = h.client({ ip: '10.0.8.200' })
      await late.login('olga', OWNER_PW)
      h.advance(31_000)
      const locked = await late.try('POST', '/api/me/mfa/verify', { code: codeFor(e.secret, h.auth.now()) })
      expect(locked.status).toBe(429)
      expect(locked.body.error.params.reason).toBe('step_up_locked')
      // another factor: a recovery code still works
      expect((await late.try('POST', '/api/me/mfa/verify', { code: recovery[0] })).status).toBe(200)
      expect((await late.try('GET', '/api/admin/google-drive/shares')).status).toBe(200)
    } finally { await h.close() }
  })
})

describe('the QA of phase 1: wrong authenticator codes never refuse a recovery code; the wait is said in minutes', () => {
  test('5 wrong authenticator codes in a sign-in: the 6th waits (429 step_up_wait with minutes); a recovery code still works in that sign-in', async () => {
    const h = await harness('step-up-qa-recovery-after-five', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      const recovery = (await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })).recoveryCodes as string[]
      const c = h.client({ ip: '10.0.9.1' })
      await c.login('olga', OWNER_PW)
      for (let i = 0; i < 5; i++) expect((await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(e.secret, h.auth.now(), 300 + i) })).status).toBe(400)
      const wait = await c.try('POST', '/api/me/mfa/verify', { code: codeFor(e.secret, h.auth.now()) })
      expect(wait.status).toBe(429)
      expect(wait.body.error.params.reason).toBe('step_up_wait')
      expect(wait.body.error.params.minutes).toBeGreaterThanOrEqual(14)
      expect(wait.body.error.params.minutes).toBeLessThanOrEqual(15)
      expect(wait.body.error.retryAfter).toBeGreaterThan(13 * 60)
      // the team's language here is Korean: "15분 뒤에", never "잠시"
      expect(wait.body.error.message).toContain(`${wait.body.error.params.minutes}분 뒤에`)
      expect(wait.body.error.message).not.toContain('잠시')
      // another factor: the recovery code is not refused by the authenticator's limit
      expect((await c.try('POST', '/api/me/mfa/verify', { code: recovery[0] })).status).toBe(200)
      expect((await c.try('GET', '/api/admin/google-drive/shares')).status).toBe(200)
    } finally { await h.close() }
  })

  test('a sign-in whose step-up is locked (MFA_SESSION_TRIES) still takes a recovery code; the lock\'s 429 says the minutes left', async () => {
    const h = await harness('step-up-qa-recovery-locked', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      const recovery = (await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })).recoveryCodes as string[]
      const c = h.client({ ip: '10.0.9.2' })
      await c.login('olga', OWNER_PW)
      for (let round = 0; round < 2; round++) {
        for (let i = 0; i < 5; i++) expect((await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(e.secret, h.auth.now(), 400 + round * 5 + i) })).status).toBe(400)
        if (round === 0) h.advance(16 * 60_000)
      }
      h.advance(5 * 60_000)
      const locked = await c.try('POST', '/api/me/mfa/verify', { code: codeFor(e.secret, h.auth.now()) })
      expect(locked.status).toBe(429)
      expect(locked.body.error.params.reason).toBe('step_up_locked')
      expect(locked.body.error.params.minutes).toBe(10)
      expect(locked.body.error.params.until).toBeTruthy()
      expect((await c.try('POST', '/api/me/mfa/verify', { code: recovery[1] })).status).toBe(200)
    } finally { await h.close() }
  })

  test('wrong recovery codes have their own limit and never lock the authenticator', async () => {
    const h = await harness('step-up-qa-recovery-own-limit', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const c = h.client({ ip: '10.0.9.3' })
      await c.login('olga', OWNER_PW)
      let limited: { status: number; body: any } | null = null
      for (let i = 0; i < 12 && !limited; i++) {
        const r = await c.try('POST', '/api/me/mfa/verify', { code: `zzzz${i % 10}-zzzzz` })
        if (r.status === 429) limited = r
      }
      expect(limited?.body.error.params.reason).toBe('step_up_wait')
      expect(limited?.body.error.params.minutes).toBeGreaterThanOrEqual(1)
      // the authenticator is neither locked nor limited by them
      expect((h.ctx.db.query("SELECT s.step_up_locked_until AS l, s.mfa_failures AS f FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.username = 'olga' ORDER BY s.created_at DESC LIMIT 1").get() as { l: string | null; f: number })).toEqual({ l: null, f: 0 })
      h.advance(31_000)
      expect((await c.try('POST', '/api/me/mfa/verify', { code: codeFor(e.secret, h.auth.now()) })).status).toBe(200)
    } finally { await h.close() }
  })
})

// ---------------- the review of #1094: Google link changes, the no-method path, resets, spent contexts ----------------
describe('linking, replacing or removing an owner\'s Google login', () => {
  const CLIENT_ID = 'test-client.apps.googleusercontent.com'
  const CALLBACK = '/api/integrations/google-drive/callback'
  const GSI = 'mycel-dev-gsi'
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const sec = (ms: number) => Math.floor(ms / 1000)
  /** a team whose server has its own Google client; `who` is the Google account that answers next */
  async function googleTeam(name: string) {
    const h = await harness(name, {}, { mfa: 'default' })
    const nonces = new Map<string, string>()
    const who = { sub: '100', email: 'olga@acme.test', extra: {} as Record<string, unknown> }
    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body ?? ''))
      const claims = { iss: 'https://accounts.google.com', aud: CLIENT_ID, azp: CLIENT_ID, exp: sec(h.auth.now()) + 600, iat: sec(h.auth.now()), nonce: nonces.get(body.get('code') ?? '') ?? '', sub: who.sub, email: who.email, email_verified: true, ...who.extra }
      return new Response(JSON.stringify({ access_token: 'at', expires_in: 3600, token_type: 'Bearer', id_token: `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64(claims)}.c2ln` }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    const owner = await withOwner(h)
    googleDriveOf(h.ctx, { config: { clientId: CLIENT_ID, clientSecret: 'secret', redirectUri: `http://team.localhost${CALLBACK}` }, fetch: fakeFetch, broker: null })
    /** connect from `c`: the start's status, and on 200 the return's location */
    const connect = async (c: Client): Promise<{ status: number; reason?: string; location?: string | null }> => {
      const res = await c.raw('POST', '/api/me/google/connect', { password: OWNER_PW })
      if (res.status !== 200) return { status: res.status, reason: ((await res.json()) as { error: { params?: { reason?: string } } }).error.params?.reason }
      const u = new URL(((await res.json()) as { url: string }).url)
      const state = u.searchParams.get('state')!
      nonces.set(`code-${state.slice(0, 8)}`, u.searchParams.get('nonce')!)
      const gsi = res.headers.getSetCookie().find((x) => x.startsWith(`${GSI}=`))!.split(';')[0]!
      const back = await h.fetch(`${CALLBACK}?${new URLSearchParams({ state, code: `code-${state.slice(0, 8)}` })}`, { headers: { cookie: `${c.cookie}; ${gsi}` } })
      return { status: 200, location: back.headers.get('location') }
    }
    const linked = () => (h.ctx.db.query("SELECT subject FROM login_identities WHERE user_id = 'olga' AND provider = 'google'").get() as { subject: string } | null)?.subject ?? null
    return { h, owner, who, connect, linked }
  }

  test('with a method: connect and disconnect need a stepped-up sign-in; a change ends Google\'s vouching, the devices and every step-up', async () => {
    const { h, owner, who, connect, linked } = await googleTeam('step-up-review-google-link')
    try {
      // the owner links their own Google first (no method yet: trust on first use, allowed)
      expect((await connect(owner)).location).toBe('/settings/security?google=connected')
      expect(linked()).toBe('100')
      // then an authenticator, from this sign-in (stepped up by it), and Google vouching too
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      h.ctx.db.query("UPDATE users SET google_mfa_seen_at = ? WHERE username = 'olga'").run(new Date(h.auth.now()).toISOString())
      // someone with only the password: a new sign-in, not stepped up, cannot link their own Google, nor remove the owner's
      const thief = h.client({ ip: '10.0.7.1' })
      await thief.login('olga', OWNER_PW)
      who.sub = '666'; who.email = 'thief@evil.test'
      expect(await connect(thief)).toEqual({ status: 403, reason: 'step_up_required' })
      expect(linked()).toBe('100')
      const del = await thief.try('DELETE', '/api/me/google')
      expect(del.status).toBe(403)
      expect(del.body.error.params).toEqual({ reason: 'step_up_required' })
      expect(linked()).toBe('100')
      // the owner, stepped up: replacing works, and it ends Google's vouching, the trusted devices and every step-up
      expect(owner.device).toBeTruthy()
      const other = h.client({ ip: '10.0.7.2' })
      other.device = owner.device
      await other.login('olga', OWNER_PW)
      expect((await other.try('GET', '/api/admin/google-drive/shares')).status).toBe(200)
      who.sub = '101'; who.email = 'olga.work@acme.test'
      expect((await connect(owner)).location).toBe('/settings/security?google=connected')
      expect(linked()).toBe('101')
      expect((h.ctx.db.query("SELECT google_mfa_seen_at FROM users WHERE username = 'olga'").get() as { google_mfa_seen_at: string | null }).google_mfa_seen_at).toBeNull()
      expect((h.ctx.db.query("SELECT COUNT(*) AS n FROM mfa_trusted_devices WHERE user_id = 'olga'").get() as { n: number }).n).toBe(0)
      expect((await other.try('GET', '/api/admin/google-drive/shares')).body.error.params).toEqual({ reason: 'step_up_required' })
      expect((await owner.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
      // disconnecting from a stepped-up sign-in works and ends the step-up again
      h.advance(31_000)
      await owner.call('POST', '/api/me/mfa/verify', { code: codeFor(e.secret, h.auth.now()) })
      expect((await owner.try('DELETE', '/api/me/google')).status).toBe(204)
      expect(linked()).toBeNull()
      expect((await owner.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
    } finally { await h.close() }
  })

  test('linking from a stepped-up sign-in: a link that itself proves Google 2-Step keeps the step-up; one that does not ends it', async () => {
    const { h, owner, who, connect } = await googleTeam('step-up-review-google-link-mfa')
    try {
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      // the connect asks Google for amr and auth_time too; this answer says 2-Step just now
      who.extra = { amr: ['pwd', 'mfa'], auth_time: sec(h.auth.now()) }
      expect((await connect(owner)).location).toBe('/settings/security?google=connected')
      expect((await owner.call('GET', '/api/me')).session.stepUp).toMatchObject({ verified: true, methods: { totp: true, google: true } })
      // another account, no 2-Step: the change ends the step-up as any link change does
      who.sub = '102'; who.email = 'olga.other@acme.test'; who.extra = { auth_time: sec(h.auth.now()) }
      expect((await connect(owner)).location).toBe('/settings/security?google=connected')
      expect((await owner.call('GET', '/api/me')).session.stepUp).toMatchObject({ verified: false, methods: { totp: true, google: false } })
    } finally { await h.close() }
  })

  test('a trusted device is bound to the linked Google account: another link (by any build) ends it', async () => {
    const { h, owner } = await googleTeam('step-up-review-google-bound')
    try {
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const same = h.client({ ip: '10.0.7.3' })
      same.device = owner.device
      await same.login('olga', OWNER_PW)
      expect((await same.try('GET', '/api/admin/google-drive/shares')).status).toBe(200)
      // a link written by a build that did not end the devices: the device no longer steps a sign-in up
      h.ctx.db.query("INSERT INTO login_identities (user_id, provider, subject, email, linked_at) VALUES ('olga', 'google', 'g-other', 'x@acme.test', ?)").run(new Date(h.auth.now()).toISOString())
      const later = h.client({ ip: '10.0.7.3' })
      later.device = owner.device
      await later.login('olga', OWNER_PW)
      expect((await later.try('GET', '/api/admin/google-drive/shares')).body.error.params).toEqual({ reason: 'step_up_required' })
    } finally { await h.close() }
  })

  test('Google linked but it never vouches (no 2-Step, or the client\'s claims off): the authenticator path behind the password', async () => {
    const { h, owner, connect } = await googleTeam('step-up-review-google-tofu')
    try {
      expect((await connect(owner)).status).toBe(200)
      // Confirm with Google answers not_mfa here; enrolling the authenticator is still possible with the password
      const r = await owner.try('POST', '/api/me/mfa/enrol')
      expect(r.body.error.params).toEqual({ reason: 'reauth_required' })
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      expect((await owner.call('GET', '/api/me')).session.stepUp).toMatchObject({ verified: true, methods: { totp: true } })
      // trust on first use is audited (the owners' notice is the existing signin_mfa_enrolled one)
      expect(h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'auth.mfa_enrol_started' ORDER BY rowid DESC LIMIT 1").get()).toEqual({ detail: JSON.stringify({ by: 'password' }) })
    } finally { await h.close() }
  })
})

describe('resets and spent contexts', () => {
  test('an owner\'s reset clears the person\'s lock, whatever their methods', async () => {
    const h = await harness('step-up-review-reset-lock', {}, { mfa: 'default' })
    try {
      await withOwner(h)
      h.ctx.db.query("UPDATE users SET step_up_locked_until = ? WHERE username = 'olga'").run(new Date(h.auth.now() + 600_000).toISOString())
      resetMfa(h.ctx.db, 'olga')
      expect((h.ctx.db.query("SELECT step_up_locked_until FROM users WHERE username = 'olga'").get() as { step_up_locked_until: string | null }).step_up_locked_until).toBeNull()
    } finally { await h.close() }
  })

  test('a timer started inside a managing context never manages after it settled', async () => {
    let later: boolean | undefined = true
    let inside: boolean | undefined
    let fire!: () => void
    const fired = new Promise<void>((r) => { fire = r })
    await runManaging({ userId: 'olga', manage: true }, async () => {
      inside = managingNow('olga')
      setTimeout(() => { later = managingNow('olga'); fire() }, 10)
    })
    await fired
    expect(inside).toBe(true)
    expect(later).toBeUndefined()
    // and a start made outside the store on purpose sees none even while the request runs
    await runManaging({ userId: 'olga', manage: true }, async () => { expect(runUnmanaged(() => managingNow('olga'))).toBeUndefined() })
  })
})
