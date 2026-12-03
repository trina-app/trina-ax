// Regressions of the re-audit of 2026-12-03, two-step sign-in (docs/AGENTS/plan/20261203-0343-reaudit-1203-server.md):
//   P2 an MCP connector approved without a code keeps mcp:admin (the group tools) after two-step sign-in applies to its
//      person: the owner turns the requirement on, the person sets up an authenticator, a grant an older build left;
//   P2 wrong codes: 5 per sign-in (not per person, so a password holder cannot lock the real person's code step and
//      password re-checks), 20 authenticator codes a person a day (then only a recovery code), the person and the owner
//      are told;
//   P3 recovery codes are salted scrypt (old SHA-256 rows converted at start); sessions that become pending lose their
//      sockets; the upload block list has the missing Windows program and disk-image types.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { base32Decode, checkCode, stepOf, totpAt } from '../../server/src/auth/mfa'
import { hashToken } from '../../server/src/auth/passwords'
import { runPostMigrationSteps } from '../../server/src/db-steps'
import { RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { RemoteTools } from '../../server/src/connectors/remote-mcp/tools'
import { challenge } from '../../server/src/connectors/remote-mcp/policy'
import { uploadTypeProblem } from '../../server/src/uploads/file-type'
import { addMember, harness, OWNER_PW, withOwner, type Client, type Harness, type RecordingHub } from './a-lib'

const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))
/** a 6-digit code none of the accepted steps (now and one either side) gives */
const wrongCode = (secret: string, ms: number) => {
  const ok = new Set([-1, 0, 1].map((d) => totpAt(base32Decode(secret), stepOf(ms) + d)))
  for (let n = 0; ; n++) { const c = String(n).padStart(6, '0'); if (!ok.has(c)) return c }
}
const sessionOf = (h: Harness, c: Client) => (h.ctx.db.query('SELECT id FROM sessions WHERE token_hash = ?').get(hashToken(c.cookie!.split('=')[1]!)) as { id: string }).id

// ---------------- MCP ----------------
const redirect = 'https://claude.ai/api/mcp/auth_callback', verifier = 'v'.repeat(43)
type Res = { content: { text: string }[]; isError?: boolean }
function mcp(h: Harness) {
  const oauth = new RemoteOAuth(h.ctx.db, { origin: 'https://team.example' }), tools = new RemoteTools(h.ctx, () => oauth)
  const client = oauth.register({ redirect_uris: [redirect] })
  const connect = async (cookie: string) => {
    const auth = (await h.auth.resolve(new Request('http://team.localhost', { headers: { cookie } }), { ip: '10.0.0.7', via: 'test' }))!
    const id = new URL(oauth.authorize({ client_id: client.client_id, redirect_uri: redirect, resource: oauth.resource(), response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), scope: 'mcp:read mcp:admin' })).searchParams.get('id')!
    oauth.consent(id, auth)
    const code = new URL(oauth.decide(id, auth, true).redirectUrl).searchParams.get('code')!
    const issued = oauth.token({ client_id: client.client_id, code, grant_type: 'authorization_code', code_verifier: verifier, redirect_uri: redirect, resource: oauth.resource() })
    return { token: issued.access_token, grantId: oauth.authenticate(issued.access_token).id }
  }
  const names = (token: string) => tools.list(oauth.authenticate(token)).map((t) => t.name)
  const call = (token: string, name: string) => tools.call(token, name, {}) as Promise<Res>
  const scopes = (grantId: string) => JSON.parse((h.ctx.db.query('SELECT scopes FROM remote_mcp_grants WHERE id = ?').get(grantId) as { scopes: string }).scopes) as string[]
  return { connect, names, call, scopes }
}

describe('P2: mcp:admin needs a code once two-step sign-in applies', () => {
  test('approved before the owner set up an authenticator: no group tools after the enrolment; a verified sign-in gets them back', async () => {
    const h = await harness('reaudit-mcp-enrol', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const m = mcp(h)
      const before = await m.connect(owner.cookie!)
      expect(m.names(before.token)).toContain('groups_list')
      const e = await owner.call('POST', '/api/me/mfa/enrol')
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      expect(m.scopes(before.grantId)).not.toContain('mcp:admin')
      expect(m.names(before.token)).not.toContain('groups_list')
      const refused = await m.call(before.token, 'groups_list')
      expect(refused.isError).toBe(true)
      // a sign-in that entered its code approves again: the group tools are back
      h.advance(30_000)
      const v = h.client({ ip: '10.0.3.1' })
      await v.login('olga', OWNER_PW)
      await v.call('POST', '/api/me/mfa/verify', { code: codeFor(e.secret, h.auth.now()) })
      const after = await m.connect(v.cookie!)
      expect(m.names(after.token)).toContain('groups_list')
      expect((await m.call(after.token, 'groups_list')).isError).toBeFalsy()
    } finally { await h.close() }
  })

  test('the owner turns the requirement on: an admin\'s connector approved without a code loses it, and that admin\'s open sockets close', async () => {
    const h = await harness('reaudit-mcp-policy', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const adam = await addMember(h, owner, { username: 'adam', role: 'admin', ip: '10.0.3.2' })
      const m = mcp(h)
      const g = await m.connect(adam.client.cookie!)
      expect(m.names(g.token)).toContain('groups_list')
      ;(h.hub as RecordingHub).events.length = 0
      await owner.call('PUT', '/api/admin/admin-mfa', { password: OWNER_PW, on: true })
      expect(m.scopes(g.grantId)).not.toContain('mcp:admin')
      expect(m.names(g.token)).not.toContain('groups_list')
      // (P3) the hub checks pending only when a socket opens: the admin's sign-in without a code is closed now
      const closed = (h.hub as RecordingHub).events.filter((e) => e.kind === 'closeForSignInStep').map((e) => e.target)
      expect(closed).toContain(sessionOf(h, adam.client))
      // a grant an older build left with mcp:admin (a rollback): refused at list and call time, and the scope goes
      h.ctx.db.query('UPDATE remote_mcp_grants SET scopes = ? WHERE id = ?').run(JSON.stringify(['mcp:read', 'mcp:admin', 'offline_access']), g.grantId)
      expect(m.names(g.token)).not.toContain('groups_list')
      const r = await m.call(g.token, 'groups_list')
      expect(r.isError).toBe(true)
      expect(m.scopes(g.grantId)).not.toContain('mcp:admin')
    } finally { await h.close() }
  })
})

// ---------------- code step limits, recovery codes ----------------
describe('P2/P3: the code step', () => {
  let h: Harness
  let secret = ''
  let recovery: string[] = []
  const notices = (action: string) => (h.ctx.db.query('SELECT u.username AS who FROM credential_change_notices n JOIN users u ON u.id = n.user_id WHERE n.action = ? ORDER BY u.username').all(action) as { who: string }[]).map((r) => r.who)
  const signIn = async (ip: string) => { const c = h.client({ ip }); await c.login('olga', OWNER_PW); return c }
  beforeAll(async () => {
    h = await harness('reaudit-mfa-limits', {}, { mfa: true })
    const owner = await withOwner(h)
    const e = await owner.call('POST', '/api/me/mfa/enrol')
    secret = e.secret
    recovery = (await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(secret, h.auth.now()) })).recoveryCodes
  })
  afterAll(() => h.close())

  test('recovery codes are stored as salted scrypt, never their bare SHA-256', () => {
    const rows = h.ctx.db.query('SELECT code_hash FROM user_mfa_recovery').all() as { code_hash: string }[]
    expect(rows).toHaveLength(10)
    for (const r of rows) expect(r.code_hash.startsWith('s1$')).toBe(true)
    expect(rows.map((r) => r.code_hash)).not.toContain(hashToken(recovery[0]!.replace('-', '')))
  })

  test('codes stored the old way are converted at start and still work', () => {
    const userId = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
    const old = 'abcde-fghjk'
    h.ctx.db.query('INSERT INTO user_mfa_recovery (user_id, code_hash) VALUES (?, ?)').run(userId, hashToken('abcdefghjk'))
    runPostMigrationSteps(h.ctx.db)
    const rows = h.ctx.db.query("SELECT code_hash FROM user_mfa_recovery WHERE code_hash NOT LIKE 's1$%'").all()
    expect(rows).toEqual([])
    expect(checkCode(h.ctx, userId, old, h.auth.now())).toBe('recovery')
    expect(checkCode(h.ctx, userId, old, h.auth.now())).toBeNull()
  })

  test('wrong codes lock only the sign-in that made them: the real person\'s sign-in and password re-check still work', async () => {
    h.advance(3600_000)
    const thief = await signIn('10.0.4.1')
    for (let i = 0; i < 5; i++) expect((await thief.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now()) })).status).toBe(400)
    expect((await thief.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now()) })).status).toBe(429)
    h.advance(30_000)
    const real = await signIn('10.0.4.2')
    expect((await real.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })).status).toBe(200)
    // the password re-check is not the code counter
    const renewed = await real.try('POST', '/api/me/mfa/recovery-codes', { password: OWNER_PW })
    expect(renewed.status).toBe(200)
    recovery = renewed.body.recoveryCodes
    expect(notices('signin_mfa_failures')).toContain('olga')
  })

  test('20 wrong authenticator codes a day across sign-ins: then only a recovery code; told again past the hour', async () => {
    h.advance(3 * 3600_000)
    h.ctx.db.query('DELETE FROM credential_change_notices').run()
    // the earlier test's five count too (same day): 15 more from three more sign-ins
    for (let s = 0; s < 3; s++) {
      const c = await signIn(`10.0.5.${s}`)
      for (let i = 0; i < 5; i++) expect((await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now()) })).status).toBe(400)
    }
    h.advance(30_000)
    const real = await signIn('10.0.5.9')
    const r = await real.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })
    expect(r.status).toBe(429)
    expect(r.body.error.params).toEqual({ reason: 'mfa_daily' })
    expect(notices('signin_mfa_failures')).toContain('olga')
    // a recovery code still signs in
    expect((await real.try('POST', '/api/me/mfa/verify', { code: recovery[0]! })).status).toBe(200)
    expect((await real.try('GET', '/api/admin/users')).status).toBe(200)
    // a new password (or an authenticator reset) clears the day's counter: whoever filled it cannot keep TOTP off
    h.auth.limiter.clearAccount('olga')
    h.advance(30_000)
    const after = await signIn('10.0.5.10')
    expect((await after.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })).status).toBe(200)
  })

  test('one salt per person: a wrong recovery code costs one slow hash, not one per code', () => {
    const rows = h.ctx.db.query("SELECT code_hash FROM user_mfa_recovery WHERE user_id = (SELECT id FROM users WHERE username = 'olga') AND used_at IS NULL").all() as { code_hash: string }[]
    expect(new Set(rows.map((r) => r.code_hash.split('$')[1])).size).toBe(1)
  })

  test('a member made admin where two-step sign-in applies: their open sign-ins are closed to the code step', async () => {
    h.advance(30_000)
    const v = await signIn('10.0.6.1')
    await v.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })
    const mia = await addMember(h, v, { username: 'mia2', ip: '10.0.6.2' })
    ;(h.hub as RecordingHub).events.length = 0
    await v.call('PATCH', `/api/admin/users/${mia.id}`, { role: 'admin' })
    expect((h.hub as RecordingHub).events.filter((e) => e.kind === 'closeForSignInStep').map((e) => e.target)).toContain(sessionOf(h, mia.client))
  })
})

describe('P3: upload block list', () => {
  test('compiled help, script hosts, ClickOnce and settings shortcuts, add-ins, Terminal scripts and disk images are refused', () => {
    const text = (s: string) => new TextEncoder().encode(s)
    for (const n of ['help.chm', 'a.vb', 'b.ws', 'c.msh', 'run.appref-ms', 'x.settingcontent-ms', 'y.library-ms', 'z.xll', 'go.command', 'disk.iso', 'disk.img', 'disk.vhd', 'disk.vhdx'])
      expect(uploadTypeProblem(n, text('x'))).toBe('blocked_extension')
    // ordinary files stay
    for (const n of ['notes.txt', 'report.pdf', 'script.js', 'build.sh']) expect(uploadTypeProblem(n, text('x'))).toBeNull()
  })
})
