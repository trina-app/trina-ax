// Regressions of the re-audit of 2026-12-03, two-step sign-in (docs/AGENTS/plan/20261203-0343-reaudit-1203-server.md),
// carried into the step-up (docs/decisions/20261205-admin-step-up-mfa.md):
//   P2 an MCP connector's mcp:admin (the group tools) holds only while the sign-in that approved it carries a step-up:
//      one approved before the person stepped up has none, a revoke (a forgotten device, a role change) takes it, and a
//      grant an older build left with the scope is refused;
//   P2 wrong codes: 5 per sign-in, counted on that sign-in (another sign-in of the real person still steps up); the
//      person and the owner are told (the per-network limits of round 2: a-r2-auth.test.ts);
//   P3 recovery codes are salted scrypt (old SHA-256 rows converted at start); a member made admin asks for the step-up
//      at the admin pages only; the upload block list has the missing Windows program and disk-image types.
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

describe('P2: mcp:admin needs a stepped-up approving sign-in', () => {
  test('approved before the owner stepped up: no group tools; one approved from a stepped-up sign-in has them', async () => {
    const h = await harness('reaudit-mcp-enrol', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const m = mcp(h)
      const before = await m.connect(owner.cookie!)
      expect(m.scopes(before.grantId)).not.toContain('mcp:admin')
      expect(m.names(before.token)).not.toContain('groups_list')
      expect((await m.call(before.token, 'groups_list')).isError).toBe(true)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      // the old grant stays without them; a stepped-up sign-in approves again: the group tools are there
      expect(m.names(before.token)).not.toContain('groups_list')
      h.advance(30_000)
      const v = h.client({ ip: '10.0.3.1' })
      await v.login('olga', OWNER_PW)
      await v.call('POST', '/api/me/mfa/verify', { code: codeFor(e.secret, h.auth.now()) })
      const after = await m.connect(v.cookie!)
      expect(m.names(after.token)).toContain('groups_list')
      expect((await m.call(after.token, 'groups_list')).isError).toBeFalsy()
      // forgetting the trusted devices ends the step-up the connector carried (revokeStepUp): the group tools go
      await v.call('DELETE', '/api/me/mfa/trusted-devices')
      expect(m.names(after.token)).not.toContain('groups_list')
      expect((await m.call(after.token, 'groups_list')).isError).toBe(true)
    } finally { await h.close() }
  })

  test('an admin\'s connector loses mcp:admin with a role change; a grant an older build left with the scope is refused', async () => {
    const h = await harness('reaudit-mcp-role', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const oe = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(oe.secret, h.auth.now()) })
      const adam = await addMember(h, owner, { username: 'adam', role: 'admin', ip: '10.0.3.2' })
      const ae = await adam.client.call('POST', '/api/me/mfa/enrol', { password: adam.password })
      await adam.client.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(ae.secret, h.auth.now()) })
      const m = mcp(h)
      const g = await m.connect(adam.client.cookie!)
      expect(m.names(g.token)).toContain('groups_list')
      // member and admin again: the step-up the connector carried is gone
      await owner.call('PATCH', `/api/admin/users/${adam.id}`, { role: 'member' })
      await owner.call('PATCH', `/api/admin/users/${adam.id}`, { role: 'admin' })
      expect(m.names(g.token)).not.toContain('groups_list')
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
    const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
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

  test('codes stored the old way are converted at start and still work', async () => {
    const userId = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
    const old = 'abcde-fghjk'
    h.ctx.db.query('INSERT INTO user_mfa_recovery (user_id, code_hash) VALUES (?, ?)').run(userId, hashToken('abcdefghjk'))
    runPostMigrationSteps(h.ctx.db)
    const rows = h.ctx.db.query("SELECT code_hash FROM user_mfa_recovery WHERE code_hash NOT LIKE 's1$%'").all()
    expect(rows).toEqual([])
    expect(await checkCode(h.ctx, userId, old, h.auth.now())).toBe('recovery')
    expect(await checkCode(h.ctx, userId, old, h.auth.now())).toBeNull()
  })

  test('wrong codes count on the sign-in that made them: the real person\'s other sign-in steps up', async () => {
    h.advance(3600_000)
    const thief = await signIn('10.0.4.1')
    for (let i = 0; i < 5; i++) expect((await thief.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now()) })).status).toBe(400)
    expect((await thief.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now()) })).status).toBe(429)
    h.advance(30_000)
    const real = await signIn('10.0.4.2')
    expect((await real.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })).status).toBe(200)
    // the stepped-up sign-in makes new recovery codes
    const renewed = await real.try('POST', '/api/me/mfa/recovery-codes')
    expect(renewed.status).toBe(200)
    recovery = renewed.body.recoveryCodes
    expect(notices('signin_mfa_failures')).toContain('olga')
  })

  // the per-person daily lock this file had here was itself a lockout (round 2 of the re-audit): its replacement, the
  // per-network limits, are tested in a-r2-auth.test.ts

  test('one salt per person: a wrong recovery code costs one slow hash, not one per code', () => {
    const rows = h.ctx.db.query("SELECT code_hash FROM user_mfa_recovery WHERE user_id = (SELECT id FROM users WHERE username = 'olga') AND used_at IS NULL").all() as { code_hash: string }[]
    expect(new Set(rows.map((r) => r.code_hash.split('$')[1])).size).toBe(1)
  })

  test('a member made admin: their open sign-in goes on, and the admin pages ask for the step-up', async () => {
    h.advance(30_000)
    const v = await signIn('10.0.6.1')
    await v.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })
    const mia = await addMember(h, v, { username: 'mia2', ip: '10.0.6.2' })
    ;(h.hub as RecordingHub).events.length = 0
    await v.call('PATCH', `/api/admin/users/${mia.id}`, { role: 'admin' })
    // no socket of hers closes (nothing of the app is held back)
    expect((h.hub as RecordingHub).events.filter((e) => e.kind !== 'publish').map((e) => e.target)).not.toContain(sessionOf(h, mia.client))
    expect((await mia.client.try('GET', '/api/chats')).status).toBe(200)
    expect((await mia.client.try('GET', '/api/admin/audit')).body.error.params).toEqual({ reason: 'step_up_required' })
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
