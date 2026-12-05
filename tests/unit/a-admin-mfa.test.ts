// Component A: the second factor of owners and admins (server/src/auth/mfa.ts, CASA 3.3.1,
// docs/decisions/20261202-casa-admin-mfa-uploads.md). The harness runs with MFA on, as a real server does.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { Database } from 'bun:sqlite'
import path from 'node:path'
import { ADMIN_MFA_SETTING, base32Decode, base32Encode, devNoMfa, teamWorkspaceGoogleConnected, matchTotp, mfaPolicy, mfaRequired, stepOf, totpAt, TRUSTED_DEVICE_MS } from '../../server/src/auth/mfa'
import { getSetting, setSetting } from '../../server/src/admin/settings'
import { googleDriveOf } from '../../server/src/integrations/google-drive/oauth'
import { runCli } from '../../server/src/auth/cli'
import { resolveLayout } from '../../server/src/system/layout'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { TENANT_COMMANDS, tenantCommandArgv } from '@mycel/shared/cloud-protocol/tenant-commands'
import { addMember, harness, OWNER_PW, withOwner, type Client, type Harness } from './a-lib'
import { RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { RemoteTools } from '../../server/src/connectors/remote-mcp/tools'
import { challenge } from '../../server/src/connectors/remote-mcp/policy'

const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))

describe('TOTP (RFC 6238)', () => {
  test('the RFC 6238 SHA-1 test vectors (last 6 digits)', () => {
    const secret = Buffer.from('12345678901234567890')
    for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037']] as const) {
      expect(totpAt(secret, Math.floor(t / 30))).toBe(code)
    }
  })
  test('base32 round trip; one step of drift each way; a used step never again', () => {
    const raw = crypto.randomBytes(20)
    expect(base32Decode(base32Encode(raw)).equals(raw)).toBe(true)
    const now = Date.now()
    const s = stepOf(now)
    expect(matchTotp(raw, totpAt(raw, s - 1), now)).toBe(s - 1)
    expect(matchTotp(raw, totpAt(raw, s + 1), now)).toBe(s + 1)
    expect(matchTotp(raw, totpAt(raw, s - 2), now)).toBeNull()
    expect(matchTotp(raw, totpAt(raw, s), now, s)).toBeNull()
    expect(matchTotp(raw, 'abcdef', now)).toBeNull()
  })
})

describe('owners and admins need the second factor', () => {
  let h: Harness
  let owner: Client
  let secret = ''
  let recovery: string[] = []
  const now = () => h.auth.now()
  beforeAll(async () => {
    h = await harness('admin-mfa', {}, { mfa: true })
    owner = await withOwner(h)
  })
  afterAll(() => h.close())

  test('right after setup the owner reaches nothing but /api/me, logout and the code step: 403 mfa_required', async () => {
    const me = await owner.call('GET', '/api/me')
    expect(me.session.mfa).toEqual({ enrolled: false, verified: false, recoveryLeft: 0 })
    const r = await owner.try('GET', '/api/admin/users')
    expect(r.status).toBe(403)
    expect(r.body.error.params).toEqual({ reason: 'mfa_required' })
    expect((await owner.try('GET', '/api/admin/settings')).status).toBe(403)
    // member-level endpoints too: nothing of the team before the code
    const chats = await owner.try('GET', '/api/chats')
    expect(chats.status).toBe(403)
    expect(chats.body.error.params).toEqual({ reason: 'mfa_required' })
  })

  test('enrolment: a sealed secret, a wrong code refused, the right code turns it on with ten recovery codes', async () => {
    const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
    expect(e.secret).toMatch(/^[A-Z2-7]{32}$/)
    expect(e.otpauthUrl).toContain(`secret=${e.secret}`)
    secret = e.secret
    // never in plaintext in the database; its key is a 0600 file under the secrets folder
    const row = h.ctx.db.query('SELECT secret_enc, enabled_at FROM user_mfa').get() as { secret_enc: string; enabled_at: string | null }
    expect(row.secret_enc).not.toContain(secret)
    expect(row.enabled_at).toBeNull()
    const keyFile = path.join(resolveLayout(h.ctx.config).secretsDir, 'credentials.key')
    expect(fs.statSync(keyFile).mode & 0o077).toBe(0)
    const bad = await owner.try('POST', '/api/me/mfa/enrol/confirm', { code: '000000' === codeFor(secret, now()) ? '111111' : '000000' })
    expect(bad.status).toBe(400)
    const ok = await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(secret, now()) })
    expect(ok.recoveryCodes).toHaveLength(10)
    recovery = ok.recoveryCodes
    // only hashes are stored
    const hashes = h.ctx.db.query('SELECT code_hash FROM user_mfa_recovery').all() as { code_hash: string }[]
    expect(hashes).toHaveLength(10)
    expect(hashes.some((x) => recovery.includes(x.code_hash))).toBe(false)
    // this sign-in is verified now: admin endpoints answer
    expect((await owner.try('GET', '/api/admin/users')).status).toBe(200)
    expect((await owner.call('GET', '/api/me')).session.mfa).toEqual({ enrolled: true, verified: true, recoveryLeft: 10 })
    // a second enrolment is refused while one is set up
    expect((await owner.try('POST', '/api/me/mfa/enrol')).status).toBe(409)
    const audit = h.ctx.db.query("SELECT action FROM audit_log WHERE action LIKE 'auth.mfa_%' ORDER BY id").all() as { action: string }[]
    expect(audit.map((a) => a.action)).toEqual(['auth.mfa_enrol_started', 'auth.mfa_failed', 'auth.mfa_enrolled'])
  })

  test('every new sign-in asks again; a code is accepted once; a recovery code once', async () => {
    const c = h.client()
    await c.login('olga', OWNER_PW)
    expect((await c.try('GET', '/api/admin/users')).status).toBe(403)
    // the code just used at the enrolment is spent (same step): refused
    const replay = await c.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()) })
    expect(replay.status).toBe(400)
    // the next step's code is accepted (one step of drift)
    h.advance(30_000)
    expect((await c.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()) })).ok).toBe(true)
    expect((await c.try('GET', '/api/admin/users')).status).toBe(200)

    const d = h.client({ ip: '10.0.0.8' })
    await d.login('olga', OWNER_PW, 'bearer')
    expect((await d.try('GET', '/api/admin/users')).status).toBe(403)
    expect((await d.call('POST', '/api/me/mfa/verify', { code: recovery[0]!.toUpperCase() })).ok).toBe(true)
    expect((await d.try('GET', '/api/admin/users')).status).toBe(200)
    const e = h.client({ ip: '10.0.0.9' })
    await e.login('olga', OWNER_PW)
    expect((await e.try('POST', '/api/me/mfa/verify', { code: recovery[0]! })).status).toBe(400)
    expect((await e.call('GET', '/api/me')).session.mfa.recoveryLeft).toBe(9)
  })

  test('an admin needs it too; a member never sees it; a member made admin later is asked at once', async () => {
    h.advance(60_000)
    const verified = h.client()
    await verified.login('olga', OWNER_PW)
    await verified.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()) })
    const admin = await addMember(h, verified, { username: 'adam', role: 'admin' })
    expect((await admin.client.try('GET', '/api/admin/users')).status).toBe(403)
    const member = await addMember(h, verified, { username: 'mia' })
    expect((await member.client.call('GET', '/api/me')).session.mfa).toBeUndefined()
    expect((await member.client.try('POST', '/api/me/mfa/enrol')).status).toBe(403)
    await verified.call('PATCH', `/api/admin/users/${member.id}`, { role: 'admin' })
    const again = h.client()
    await again.login('mia', 'river stone lamp 7')
    expect((await again.try('GET', '/api/admin/users')).status).toBe(403)
  })

  test('wrong codes count on the sign-in\'s code limit', async () => {
    const c = h.client({ ip: '10.0.0.20' })
    await c.login('olga', OWNER_PW)
    let limited = false
    for (let i = 0; i < 30 && !limited; i++) {
      const r = await c.try('POST', '/api/me/mfa/verify', { code: 'zzzzz-zzzzz' })
      if (r.status === 429) limited = true
    }
    expect(limited).toBe(true)
    h.advance(3600_000)
  })

  test('the server CLI removes a lost authenticator and ends the sign-ins', async () => {
    const out = await runCli(['mfa-reset', '--username', 'olga'], { config: h.ctx.config })
    expect(out).toContain('authenticator removed')
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM user_mfa").get()).toEqual({ n: 0 })
    expect((await owner.try('GET', '/api/me')).status).toBe(401)
  })
})

describe('the Chrome side panel of an owner', () => {
  const EXT = `chrome-extension://${CHROME_EXTENSION_IDS.dev}`
  const challengeOf = (v: string) => crypto.createHash('sha256').update(v).digest('base64url')
  test('a pending sign-in cannot pair a profile; a verified one can, and its panel needs no code', async () => {
    const h = await harness('admin-mfa-panel', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      const verifier = crypto.randomBytes(32).toString('base64url')
      // pending: no pairing code
      expect((await owner.try('POST', '/api/chrome/pair', { challenge: challengeOf(verifier) })).status).toBe(403)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const { code } = await owner.call('POST', '/api/chrome/pair', { challenge: challengeOf(verifier) })
      const r = await h.fetch('/api/chrome/redeem', { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier, label: 'Chrome', version: '0.6.0' }) })
      expect(r.status).toBe(200)
      const { token } = await r.json() as { token: string }
      const p = await h.fetch('/api/chrome/panel-session', { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: EXT } })
      expect(p.status).toBe(200)
      const panel = await p.json() as { token: string }
      const req = new Request('http://team.localhost/api/chats', { headers: { authorization: `Bearer ${panel.token}` } })
      const auth = await h.auth.resolve(req, { ip: '10.0.0.7' } as never, { panel: true })
      expect(auth?.session.panel).toBeTruthy()
      expect(auth?.session.mfaPending).toBeUndefined()
      // a link made before the second factor existed (no mfa_at): its panel sessions are pending
      h.ctx.db.query('UPDATE chrome_links SET mfa_at = NULL').run()
      const old = await h.fetch('/api/chrome/panel-session', { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: EXT } })
      const oldTok = (await old.json() as { token: string }).token
      const a2 = await h.auth.resolve(new Request('http://team.localhost/api/chats', { headers: { authorization: `Bearer ${oldTok}` } }), { ip: '10.0.0.7' } as never, { panel: true })
      expect(a2?.session.mfaPending).toBe(true)
    } finally { await h.close() }
  })
})

describe('MCP connectors approved before the second factor', () => {
  test('migration 136 takes mcp:admin off every existing grant and leaves the rest', () => {
    const sql = fs.readFileSync(path.join(import.meta.dir, '..', '..', 'server', 'migrations', '136_a_admin_mfa.sql'), 'utf8')
    const stmt = sql.slice(sql.indexOf('UPDATE remote_mcp_grants'))
    const db = new Database(':memory:')
    db.run('CREATE TABLE remote_mcp_grants (id TEXT PRIMARY KEY, scopes TEXT NOT NULL)')
    db.run(`INSERT INTO remote_mcp_grants VALUES ('a', '["mcp:read","mcp:write","mcp:admin","offline_access"]'), ('b', '["mcp:read"]')`)
    db.run(stmt)
    const rows = db.query('SELECT id, scopes FROM remote_mcp_grants ORDER BY id').all() as { id: string; scopes: string }[]
    expect(rows.map((r) => [r.id, JSON.parse(r.scopes)])).toEqual([['a', ['mcp:read', 'mcp:write', 'offline_access']], ['b', ['mcp:read']]])
  })
})

describe('recovery', () => {
  test('an authenticator the key no longer opens: the person is told to have it reset, an owner resets it', async () => {
    const h = await harness('admin-mfa-broken', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const admin = await addMember(h, owner, { username: 'adam', role: 'admin' })
      const ae = await admin.client.call('POST', '/api/me/mfa/enrol')
      await admin.client.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(ae.secret, h.auth.now()) })
      // a restore without the key: the sealed secret no longer opens
      h.ctx.db.query("UPDATE user_mfa SET secret_enc = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' WHERE user_id = ?").run(admin.id)
      const c = h.client({ ip: '10.0.0.30' })
      await c.login('adam', 'river stone lamp 7')
      expect((await c.call('GET', '/api/me')).session.mfa).toMatchObject({ enrolled: true, verified: false, broken: true })
      const v = await c.try('POST', '/api/me/mfa/verify', { code: '123456' })
      expect(v.status).toBe(409)
      expect(v.body.error.params).toEqual({ reason: 'mfa_broken' })
      // the owner (verified) resets it with the password again; the admin enrols afresh
      expect((await owner.try('POST', `/api/admin/users/${admin.id}/mfa-reset`, { password: 'wrong-password-000' })).status).toBe(403)
      expect((await owner.call('POST', `/api/admin/users/${admin.id}/mfa-reset`, { password: OWNER_PW })).ok).toBe(true)
      const again = h.client({ ip: '10.0.0.31' })
      await again.login('adam', 'river stone lamp 7')
      expect((await again.call('GET', '/api/me')).session.mfa).toEqual({ enrolled: false, verified: false, recoveryLeft: 0 })
      expect((await again.try('POST', '/api/me/mfa/enrol')).status).toBe(200)
    } finally { await h.close() }
  })
  test('mycel-ctl mfa-reset (the control plane\'s tenant command) removes it and ends the sign-ins', async () => {
    const h = await harness('admin-mfa-ctl', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const cfgFile = path.join(h.ctx.config.dataDir, '..', 'server.json')
      fs.writeFileSync(cfgFile, JSON.stringify({ mode: 'dev', dataDir: h.ctx.config.dataDir, teamRoot: h.ctx.config.teamRoot }))
      const argv = tenantCommandArgv('mfa-reset', { username: 'olga' })
      const p = Bun.spawnSync([process.execPath, path.resolve(import.meta.dir, '../../server/src/system/cli.ts'), ...argv], { env: { ...process.env, MYCEL_CONFIG: cfgFile, MYCEL_MODE: 'dev' } })
      expect(p.exitCode).toBe(0)
      expect(TENANT_COMMANDS['mfa-reset'].output.parse(JSON.parse(p.stdout.toString()))).toEqual({ ok: true, removed: true })
      expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM user_mfa').get()).toEqual({ n: 0 })
      expect((await owner.try('GET', '/api/me')).status).toBe(401)
    } finally { await h.close() }
  }, 60_000)
})

describe('a developer\'s own local server (bun run demo, ai:scenarios)', () => {
  test('MYCEL_DEV_NO_MFA counts only in dev mode, on this computer only, outside office mode and without TLS', () => {
    const on = { MYCEL_DEV_NO_MFA: '1' }
    const dev = { mode: 'dev', office: false, tls: null, listen: { host: '127.0.0.1', port: 1 } } as never
    expect(devNoMfa(dev, on)).toBe(true)
    expect(devNoMfa(dev, {})).toBe(false)
    expect(devNoMfa({ ...(dev as object), mode: 'prod' } as never, on)).toBe(false)
    expect(devNoMfa({ ...(dev as object), listen: { host: '0.0.0.0', port: 1 } } as never, on)).toBe(false)
    expect(devNoMfa({ ...(dev as object), office: true } as never, on)).toBe(false)
    expect(devNoMfa({ ...(dev as object), tls: { port: 8443 } } as never, on)).toBe(false)
  })
})

describe('a demo server asks for none', () => {
  test('MYCEL_DEMO: no mfa state, admin endpoints answer', async () => {
    const h = await harness('admin-mfa-demo', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      h.ctx.config.demo = true as never
      expect((await owner.call('GET', '/api/me')).session.mfa).toBeUndefined()
    } finally { await h.close() }
  })
})

// ---------------- required with a Google Workspace account connected for the whole team (docs/decisions/20261205-admin-mfa-team-workspace-only.md) ----------------
const isoAt = (h: Harness) => new Date(h.auth.now()).toISOString()
/** a member's own Google Drive (google-drive/oauth.ts complete); only the row matters to the policy */
function addDrive(h: Harness, userId: string): string {
  const id = crypto.randomUUID(), at = isoAt(h)
  h.ctx.db.query(`INSERT INTO drive_connections(id,user_id,config_key,account,scopes,secret_enc,key_version,status,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'connected',?,?,?)`)
    .run(id, userId, 'direct', '{}', '[]', 'sealed', 1, at, at, at)
  return id
}
/** a Google Workspace account as a Drive share keeps it (Drive asks no identity scope: the address only) and as a Google
 * app keeps it (userinfo's `hd`); consumer ones (docs/decisions/20261205-admin-mfa-team-workspace-only.md) */
const WORKSPACE = { subject: 'p1', name: 'IT', email: 'it@acme.test' }
const WORKSPACE_APP = { name: 'IT', email: 'it@acme.test', hd: 'acme.test' }
const CONSUMER = { subject: 'p2', name: 'Olga', email: 'olga.home@gmail.com' }
/** a Drive an admin shared with the team (google-drive/shares.ts); `secret` null = signed out (no tokens); `status`
 * needs_reconnect with tokens = a dead share Google refused */
function addTeamShare(h: Harness, ownerId: string, secret: string | null = 'sealed', status?: 'connected' | 'needs_reconnect', account: Record<string, unknown> = WORKSPACE): string {
  const id = crypto.randomUUID(), at = isoAt(h)
  h.ctx.db.query(`INSERT INTO drive_team_shares(id,name,owner_user_id,config_key,account,scopes,secret_enc,key_version,status,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, `share ${id.slice(0, 6)}`, ownerId, 'direct', JSON.stringify(account), '[]', secret, 1, status ?? (secret ? 'connected' : 'needs_reconnect'), at, at, at)
  return id
}
/** a Gmail / Calendar / Docs / Sheets connection (google-apps/service.ts), personal or team; `status` needs_auth with
 * tokens = a dead one Google refused */
function addGoogleApp(h: Harness, o: { owner: string | null; app?: string; secret?: string | null; status?: 'connected' | 'needs_auth'; account?: Record<string, unknown> | null }): string {
  const id = crypto.randomUUID(), at = isoAt(h), app = o.app ?? 'gmail'
  const account = o.account === undefined ? { ...WORKSPACE_APP, email: `${app}@acme.test` } : o.account
  h.ctx.db.query(`INSERT INTO integrations (id, scope, owner_user_id, created_by, kind, name, slug, url, auth, secret_enc, key_version, status, google_app, account, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'mcp', ?, ?, 'https://google.invalid/mcp', 'oauth', ?, 1, ?, ?, ?, ?, ?)`)
    .run(id, o.owner ? 'personal' : 'team', o.owner, o.owner ?? 'olga', app, `${app}-${id.slice(0, 6)}`, o.secret === undefined ? 'sealed' : o.secret, o.status ?? (o.secret === null ? 'needs_auth' : 'connected'), app, account === null ? null : JSON.stringify(account), at, at)
  return id
}
const allGoogleGone = (h: Harness) => {
  h.ctx.db.query('DELETE FROM drive_connections').run()
  h.ctx.db.query('DELETE FROM drive_team_shares').run()
  h.ctx.db.query('DELETE FROM integrations WHERE google_app IS NOT NULL').run()
}
const ADAM_PW = 'river stone lamp 7'

describe('two-step sign-in is required while a Google Workspace account is connected for the whole team', () => {
  const envBefore = process.env.MYCEL_ADMIN_MFA
  afterAll(() => { if (envBefore === undefined) delete process.env.MYCEL_ADMIN_MFA; else process.env.MYCEL_ADMIN_MFA = envBefore })

  test('policy per case: none, personal Google only (not counted), a team Drive, a team Google app (dead ones too), Sign in with Google only, removed, env, demo', async () => {
    delete process.env.MYCEL_ADMIN_MFA
    const h = await harness('admin-mfa-google-policy', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const member = await addMember(h, owner, { username: 'mia' })
      const admin = await addMember(h, owner, { username: 'adam', role: 'admin', password: ADAM_PW })
      // no Google: the default (opt-in)
      expect(mfaPolicy(h.ctx)).toBe('personal')
      expect(teamWorkspaceGoogleConnected(h.ctx.db)).toBe(false)
      expect((await owner.call('GET', '/api/me')).session.mfaPolicy).toBe('personal')
      // a member never sees the policy
      expect((await member.client.call('GET', '/api/me')).session.mfaPolicy).toBeUndefined()
      // Sign in with Google is a way in, not Google data
      h.ctx.db.query("INSERT INTO login_identities (user_id, provider, subject, email, linked_at) VALUES (?, 'google', '1001', 'mia@acme.test', ?)").run(member.id, isoAt(h))
      expect(mfaPolicy(h.ctx)).toBe('personal')
      // personal Google only: a member's and an admin's own Drive, Gmail, Calendar, Docs and Sheets, all connected: not required
      addDrive(h, member.id)
      addDrive(h, admin.id)
      addGoogleApp(h, { owner: member.id, app: 'gmail' })
      for (const app of ['calendar', 'docs', 'sheets']) addGoogleApp(h, { owner: admin.id, app })
      expect(mfaPolicy(h.ctx)).toBe('personal')
      expect(teamWorkspaceGoogleConnected(h.ctx.db)).toBe(false)
      expect(mfaRequired(h.ctx, 'owner', 'olga')).toBe(false)
      expect(mfaRequired(h.ctx, 'admin', admin.id)).toBe(false)
      expect((await owner.call('GET', '/api/me')).session.mfaPolicy).toBe('personal')
      expect(await owner.call('GET', '/api/admin/admin-mfa')).toEqual({ on: false, forced: false, google: false })
      expect((await owner.call('GET', '/api/admin/users')).mfaMissing).toBeUndefined()
      // a Drive shared with the team: required; one signed out (no tokens) is not; a dead one with tokens still is
      const signedOut = addTeamShare(h, 'olga', null)
      expect(mfaPolicy(h.ctx)).toBe('personal')
      const share = addTeamShare(h, 'olga')
      expect(mfaPolicy(h.ctx)).toBe('google')
      expect(mfaRequired(h.ctx, 'owner', 'olga')).toBe(true)
      expect(mfaRequired(h.ctx, 'member', member.id)).toBe(false)
      h.ctx.db.query('DELETE FROM drive_team_shares WHERE id = ?').run(share)
      expect(mfaPolicy(h.ctx)).toBe('personal')
      const deadShare = addTeamShare(h, 'olga', 'sealed', 'needs_reconnect')
      expect(mfaPolicy(h.ctx)).toBe('google')
      h.ctx.db.query('DELETE FROM drive_team_shares WHERE id IN (?, ?)').run(deadShare, signedOut)
      expect(mfaPolicy(h.ctx)).toBe('personal')
      // a Google app connected for the team, each app: required; one without tokens does not count
      for (const app of ['gmail', 'calendar', 'docs', 'sheets']) {
        const id = addGoogleApp(h, { owner: null, app })
        expect(mfaPolicy(h.ctx)).toBe('google')
        h.ctx.db.query('DELETE FROM integrations WHERE id = ?').run(id)
        expect(mfaPolicy(h.ctx)).toBe('personal')
      }
      // a consumer account connected for the team does not count: a share with an @gmail.com or @googlemail.com address,
      // an app whose userinfo said no hosted domain (hd null, whatever the address), one with no address kept
      const consumerShare = addTeamShare(h, 'olga', 'sealed', 'connected', CONSUMER)
      const googlemail = addTeamShare(h, 'olga', 'sealed', 'connected', { ...CONSUMER, email: 'Olga@GoogleMail.com' })
      const consumerApp = addGoogleApp(h, { owner: null, app: 'gmail', account: { name: 'Olga', email: 'olga@gmail.com', hd: null } })
      expect(mfaPolicy(h.ctx)).toBe('personal')
      expect(teamWorkspaceGoogleConnected(h.ctx.db)).toBe(false)
      h.ctx.db.query('DELETE FROM integrations WHERE id = ?').run(consumerApp)
      const ownDomainConsumer = addGoogleApp(h, { owner: null, app: 'docs', account: { name: 'Olga', email: 'olga@acme.test', hd: null } })
      const noAddress = addGoogleApp(h, { owner: null, app: 'sheets', account: null })
      expect(mfaPolicy(h.ctx)).toBe('personal')
      h.ctx.db.query('DELETE FROM integrations WHERE id IN (?, ?)').run(ownDomainConsumer, noAddress)
      // a Workspace app known by its hd, and an older one known only by its company address (no hd kept)
      const byHd = addGoogleApp(h, { owner: null, app: 'gmail', account: { name: 'IT', email: 'it@gmail.com', hd: 'acme.test' } })
      expect(mfaPolicy(h.ctx)).toBe('google')
      h.ctx.db.query('DELETE FROM integrations WHERE id = ?').run(byHd)
      const byAddress = addGoogleApp(h, { owner: null, app: 'gmail', account: { name: 'IT', email: 'it@acme.test' } })
      expect(mfaPolicy(h.ctx)).toBe('google')
      h.ctx.db.query('DELETE FROM integrations WHERE id = ?').run(byAddress)
      h.ctx.db.query('DELETE FROM drive_team_shares WHERE id IN (?, ?)').run(consumerShare, googlemail)
      // a personal Workspace connection never counts
      addGoogleApp(h, { owner: member.id, app: 'sheets', account: WORKSPACE_APP })
      expect(mfaPolicy(h.ctx)).toBe('personal')
      const empty = addGoogleApp(h, { owner: null, app: 'calendar', secret: null })
      expect(mfaPolicy(h.ctx)).toBe('personal')
      h.ctx.db.query('DELETE FROM integrations WHERE id = ?').run(empty)
      // a member's connected Gmail and a dead team Gmail (tokens kept, needs_auth): the team row decides
      const deadTeam = addGoogleApp(h, { owner: null, app: 'gmail', status: 'needs_auth' })
      expect(mfaPolicy(h.ctx)).toBe('google')
      expect((await owner.call('GET', '/api/me')).session.mfaPolicy).toBe('google')
      expect((await owner.try('GET', '/api/admin/admin-mfa')).status).toBe(403)
      // removing the team connection drops back, personal ones still there
      h.ctx.db.query('DELETE FROM integrations WHERE id = ?').run(deadTeam)
      expect(mfaPolicy(h.ctx)).toBe('personal')
      expect((await owner.call('GET', '/api/admin/admin-mfa')).google).toBe(false)
      addGoogleApp(h, { owner: null, app: 'calendar' })
      // the server's own requirement is stronger
      process.env.MYCEL_ADMIN_MFA = 'required'
      expect(mfaPolicy(h.ctx)).toBe('server')
      delete process.env.MYCEL_ADMIN_MFA
      // the team's Google removed: back to the team setting (on here), then to the default
      setSetting(h.ctx.db, ADMIN_MFA_SETTING, true)
      expect(mfaPolicy(h.ctx)).toBe('google')
      allGoogleGone(h)
      expect(mfaPolicy(h.ctx)).toBe('team')
      setSetting(h.ctx.db, ADMIN_MFA_SETTING, false)
      expect(mfaPolicy(h.ctx)).toBe('personal')
      // a demo server asks nobody, Google or not
      addTeamShare(h, 'olga')
      h.ctx.config.demo = true as never
      expect(mfaPolicy(h.ctx)).toBe('off')
      expect(mfaRequired(h.ctx, 'owner', 'olga')).toBe(false)
    } finally { await h.close() }
  })

  test('an owner\'s or admin\'s password reset and reset link drop the person\'s own Google, never the team\'s; audited', async () => {
    delete process.env.MYCEL_ADMIN_MFA
    const h = await harness('admin-mfa-google-reset-drops', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      // the owner enrols first, so the team's Google below does not hold their sign-in
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const mia = await addMember(h, owner, { username: 'mia' })
      const max = await addMember(h, owner, { username: 'max', ip: '10.0.0.8' })
      const personal = (u: string) => h.ctx.db.query("SELECT google_app, secret_enc IS NOT NULL AS tokens, status FROM integrations WHERE scope = 'personal' AND owner_user_id = ? ORDER BY google_app").all(u)
      const drive = (u: string) => !!h.ctx.db.query('SELECT 1 FROM drive_connections WHERE user_id = ?').get(u)
      const dropped = () => (h.ctx.db.query("SELECT actor_id, target, detail FROM audit_log WHERE action = 'user.google_data_dropped' ORDER BY rowid").all() as { actor_id: string; target: string; detail: string }[])
        .map((r) => ({ ...r, detail: JSON.parse(r.detail) }))
      const ownerId = (await owner.call('GET', '/api/me')).user.id
      // Mia's own Drive and Gmail and Calendar; the team's shared Drive and Docs; Max's own Gmail
      addDrive(h, mia.id)
      addGoogleApp(h, { owner: mia.id, app: 'gmail' })
      addGoogleApp(h, { owner: mia.id, app: 'calendar' })
      const share = addTeamShare(h, ownerId)
      const teamDocs = addGoogleApp(h, { owner: null, app: 'docs' })
      addGoogleApp(h, { owner: max.id, app: 'gmail' })
      // a temporary password for Mia: her own Drive goes, her apps keep their rows without tokens ("Reconnect")
      await owner.call('POST', `/api/admin/users/${mia.id}/reset-password`, {})
      expect(drive(mia.id)).toBe(false)
      expect(personal(mia.id)).toEqual([
        { google_app: 'calendar', tokens: 0, status: 'needs_auth' },
        { google_app: 'gmail', tokens: 0, status: 'needs_auth' },
      ])
      // the team's connections and someone else's are untouched
      expect(h.ctx.db.query('SELECT secret_enc FROM drive_team_shares WHERE id = ?').get(share)).toEqual({ secret_enc: 'sealed' })
      expect(h.ctx.db.query('SELECT secret_enc, status FROM integrations WHERE id = ?').get(teamDocs)).toEqual({ secret_enc: 'sealed', status: 'connected' })
      expect(personal(max.id)).toEqual([{ google_app: 'gmail', tokens: 1, status: 'connected' }])
      expect(dropped()).toEqual([{ actor_id: ownerId, target: mia.id, detail: { via: 'reset_password', drive: true, apps: ['calendar', 'gmail'] } }])
      // a reset link for Max: his own Gmail loses its tokens; audited with the link
      await owner.call('POST', `/api/admin/users/${max.id}/reset-link`)
      expect(personal(max.id)).toEqual([{ google_app: 'gmail', tokens: 0, status: 'needs_auth' }])
      expect(dropped()[1]).toEqual({ actor_id: ownerId, target: max.id, detail: { via: 'reset_link', drive: false, apps: ['gmail'] } })
      // Max connects his own Gmail again (and starts a Drive sign-in) before the admin uses the link: using it drops them again
      h.ctx.db.query("UPDATE integrations SET secret_enc = 'sealed', status = 'connected' WHERE scope = 'personal' AND owner_user_id = ?").run(max.id)
      addDrive(h, max.id)
      const link = (await owner.call('POST', `/api/admin/users/${max.id}/reset-link`)) as { token: string }
      h.ctx.db.query("UPDATE integrations SET secret_enc = 'sealed', status = 'connected' WHERE scope = 'personal' AND owner_user_id = ?").run(max.id)
      addDrive(h, max.id)
      h.ctx.db.query(`INSERT INTO drive_oauth_flows (id, user_id, session_id, state_hash, config_key, state, secret_enc, key_version, expires_at, created_at)
        SELECT 'flow-max', ?, id, 'state-max', 'direct', 'pending', NULL, 1, ?, ? FROM sessions WHERE user_id = ? LIMIT 1`).run(max.id, isoAt(h), isoAt(h), max.id)
      expect(h.ctx.db.query('SELECT 1 FROM drive_oauth_flows WHERE user_id = ?').get(max.id)).not.toBeNull()
      expect(personal(max.id)).toEqual([{ google_app: 'gmail', tokens: 1, status: 'connected' }])
      const holder = h.client({ ip: '10.0.0.50' })
      await holder.call('POST', `/api/password-resets/${link.token}`, { newPassword: 'fresh meadow lamp 9' })
      expect(personal(max.id)).toEqual([{ google_app: 'gmail', tokens: 0, status: 'needs_auth' }])
      expect(drive(max.id)).toBe(false)
      expect(h.ctx.db.query('SELECT 1 FROM drive_oauth_flows WHERE user_id = ?').get(max.id)).toBeNull()
      expect(dropped().at(-1)).toEqual({ actor_id: ownerId, target: max.id, detail: { via: 'reset_link_used', drive: true, apps: ['gmail'] } })
      const n = dropped().length
      // nothing left of their own: a second reset audits nothing more
      await owner.call('POST', `/api/admin/users/${mia.id}/reset-password`, {})
      expect(dropped()).toHaveLength(n)
      expect(JSON.stringify(dropped())).not.toContain('sealed')
    } finally { await h.close() }
  })

  test('Admin › Sign-in methods says why; Admin › Members lists who has no authenticator; the setting still saves', async () => {
    delete process.env.MYCEL_ADMIN_MFA
    const h = await harness('admin-mfa-google-admin', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      // the owner enrols first (their own choice), so their sign-in stays usable when Google comes
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const admin = await addMember(h, owner, { username: 'adam', role: 'admin' })
      expect(await owner.call('GET', '/api/admin/admin-mfa')).toEqual({ on: false, forced: false, google: false })
      expect((await owner.call('GET', '/api/admin/users')).mfaMissing).toBeUndefined()
      h.advance(1000)
      // an admin's own Drive does not count; a Drive shared with the team does
      addDrive(h, admin.id)
      expect(await owner.call('GET', '/api/admin/admin-mfa')).toEqual({ on: false, forced: false, google: false })
      addTeamShare(h, admin.id)
      expect(await owner.call('GET', '/api/admin/admin-mfa')).toEqual({ on: false, forced: false, google: true })
      expect((await owner.call('GET', '/api/admin/users')).mfaMissing).toEqual([admin.id])
      // the owner can still set the team's own rule for when Google goes
      expect(await owner.call('PUT', '/api/admin/admin-mfa', { password: OWNER_PW, on: true })).toEqual({ on: true, forced: false, google: true })
    } finally { await h.close() }
  })

  test('with Google connected every sign-in without a code is held at once, also one made before; remove + re-add lets none through', async () => {
    delete process.env.MYCEL_ADMIN_MFA
    const h = await harness('admin-mfa-google-existing', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const member = await addMember(h, owner, { username: 'mia' })
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(200)
      h.advance(1000)
      addTeamShare(h, 'olga')
      // the open sign-in (made before Google) is held at its code step on its next request (no grace period)
      expect((await owner.call('GET', '/api/me')).session.mfa).toEqual({ enrolled: false, verified: false, recoveryLeft: 0 })
      expect((await owner.try('GET', '/api/admin/users')).body.error.params).toEqual({ reason: 'mfa_required' })
      // a sign-in with only the password (held), then Google goes, a request is made, Google comes back: still held
      const attacker = h.client({ ip: '10.0.0.40' })
      await attacker.login('olga', OWNER_PW)
      expect((await attacker.try('GET', '/api/admin/users')).status).toBe(403)
      allGoogleGone(h)
      expect((await attacker.try('GET', '/api/admin/users')).status).toBe(200)
      h.advance(60_000)
      addTeamShare(h, 'olga')
      expect((await attacker.try('GET', '/api/admin/users')).body.error.params).toEqual({ reason: 'mfa_required' })
      // the owner enrols in the held sign-in and reaches admin work
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(200)
      expect((await attacker.try('GET', '/api/admin/users')).status).toBe(403)
    } finally { await h.close() }
  })
})

describe('an MCP connector approved without the second factor', () => {
  const envBefore = process.env.MYCEL_ADMIN_MFA
  afterAll(() => { if (envBefore === undefined) delete process.env.MYCEL_ADMIN_MFA; else process.env.MYCEL_ADMIN_MFA = envBefore })
  test('keeps its group tools without Google; loses them once Google makes the code required; one approved with the code keeps them (oauth.ts adminScopeVerified)', async () => {
    delete process.env.MYCEL_ADMIN_MFA
    const h = await harness('admin-mfa-google-mcp', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const member = await addMember(h, owner, { username: 'mia' })
      const oauth = new RemoteOAuth(h.ctx.db, { origin: 'https://team.example' }), tools = new RemoteTools(h.ctx, () => oauth)
      const redirect = 'https://claude.ai/api/mcp/auth_callback', verifier = 'v'.repeat(43)
      const client = oauth.register({ redirect_uris: [redirect] })
      const connect = async (c: Client) => {
        const auth = (await h.auth.resolve(new Request('http://team.localhost', { headers: { cookie: c.cookie! } }), { ip: '10.0.0.7', via: 'test' }))!
        const id = new URL(oauth.authorize({ client_id: client.client_id, redirect_uri: redirect, resource: oauth.resource(), response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), scope: 'mcp:read mcp:admin offline_access' })).searchParams.get('id')!
        const code = new URL(oauth.decide(id, auth, true, {}).redirectUrl).searchParams.get('code')!
        return oauth.token({ client_id: client.client_id, code, grant_type: 'authorization_code', code_verifier: verifier, redirect_uri: redirect, resource: oauth.resource() }).access_token
      }
      const groupTools = (token: string) => tools.list(oauth.authenticate(token)).map(t => t.name).filter(n => n.startsWith('group'))
      // no Google, no team rule: the owner's password-only sign-in may approve mcp:admin, and the group tools work
      const plain = await connect(owner)
      expect(oauth.authenticate(plain).scopes).toContain('mcp:admin')
      expect(groupTools(plain).length).toBeGreaterThan(0)
      expect((await tools.call(plain, 'groups_list', {}) as { isError?: boolean }).isError).toBeFalsy()
      // Google connected for the team: that grant had no second factor, so the group tools go and mcp:admin is taken off
      addTeamShare(h, 'olga')
      expect(groupTools(plain)).toEqual([])
      const r = await tools.call(plain, 'group_create', { name: 'Sneaky' }) as { isError?: boolean; content: { text: string }[] }
      expect(r.isError).toBe(true)
      expect(JSON.parse(oauth.authenticate(plain).scopes)).not.toContain('mcp:admin')
      // the owner enrols (the code step of their sign-in) and approves again: that grant keeps mcp:admin
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const verified = await connect(owner)
      expect(groupTools(verified).length).toBeGreaterThan(0)
      expect((await tools.call(verified, 'groups_list', {}) as { isError?: boolean }).isError).toBeFalsy()
    } finally { await h.close() }
  })
})

describe('lockout safety: an owner whose team connects Google for the whole team reaches the app on every way in', () => {
  const envBefore = process.env.MYCEL_ADMIN_MFA
  beforeAll(() => { delete process.env.MYCEL_ADMIN_MFA })
  afterAll(() => { if (envBefore === undefined) delete process.env.MYCEL_ADMIN_MFA; else process.env.MYCEL_ADMIN_MFA = envBefore })

  /** a pending sign-in: told so, sent to the code step (403 mfa_required, never 401), enrols, then reaches the app */
  const enrolAndReach = async (h: Harness, c: Client) => {
    const me = await c.call('GET', '/api/me')
    expect(me.session.mfa).toEqual({ enrolled: false, verified: false, recoveryLeft: 0 })
    expect(me.session.mfaPolicy).toBe('google')
    const blocked = await c.try('GET', '/api/chats')
    expect(blocked.status).toBe(403)
    expect(blocked.body.error.params).toEqual({ reason: 'mfa_required' })
    const e = await c.call('POST', '/api/me/mfa/enrol')
    const codes = await c.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
    expect(codes.recoveryCodes).toHaveLength(10)
    expect((await c.call('GET', '/api/me')).session.mfa).toMatchObject({ enrolled: true, verified: true })
    expect((await c.try('GET', '/api/chats')).status).toBe(200)
    expect((await c.try('GET', '/api/admin/users')).status).toBe(200)
    return e.secret as string
  }

  test('password, then a trusted device skips the code; the desktop app\'s one-time code; an invite', async () => {
    const h = await harness('admin-mfa-google-lockout', {}, { mfa: 'default' })
    try {
      const setupSession = await withOwner(h)
      await addMember(h, setupSession, { username: 'mia' })
      h.advance(1000)
      addTeamShare(h, 'olga')
      // password
      const pw = h.client({ ip: '10.0.0.41' })
      await pw.login('olga', OWNER_PW)
      const secret = await enrolAndReach(h, pw)
      // the code step again on a new sign-in, this time trusting the device
      h.advance(30_000)
      const again = h.client({ ip: '10.0.0.42' })
      await again.login('olga', OWNER_PW)
      expect((await again.try('GET', '/api/chats')).status).toBe(403)
      await again.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()), trustDevice: true })
      expect(again.device).toMatch(/^mycel-dev-mfa_device=[A-Za-z0-9_-]{43}$/)
      // a new sign-in on that device needs no code
      const sameDevice = h.client({ ip: '10.0.0.42' })
      sameDevice.device = again.device
      await sameDevice.login('olga', OWNER_PW)
      expect((await sameDevice.call('GET', '/api/me')).session.mfa).toMatchObject({ enrolled: true, verified: true })
      expect((await sameDevice.try('GET', '/api/admin/users')).status).toBe(200)
      // the desktop app's one-time code from that browser: a new sign-in on another device, asked for the code
      const { code } = await sameDevice.call('POST', '/api/auth/app-signin')
      const desktop = h.client({ ip: '10.0.0.43' })
      const r = await desktop.call('POST', '/api/auth/app-signin/redeem', { code })
      expect(r.me.session.client).toBe('desktop')
      expect(r.me.session.mfa).toMatchObject({ enrolled: true, verified: false })
      expect((await desktop.try('GET', '/api/chats')).body.error.params).toEqual({ reason: 'mfa_required' })
      h.advance(30_000)
      await desktop.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })
      expect((await desktop.try('GET', '/api/chats')).status).toBe(200)
      // an invite to a new admin: the account is made, asked to enrol, enrols, works
      const inv = await sameDevice.call('POST', '/api/admin/invites', { role: 'admin' })
      const joiner = h.client({ ip: '10.0.0.44' })
      const joined = await joiner.call('POST', `/api/invites/${inv.token}/accept`, { username: 'ines', name: 'Ines', password: 'quiet harbor lamp 9' })
      expect(joined.me.user.role).toBe('admin')
      await enrolAndReach(h, joiner)
    } finally { await h.close() }
  })

  test('Sign in with Google: the owner signs in with Google after the team connects Drive, enrols and reaches the app', async () => {
    const CLIENT_ID = 'test-client.apps.googleusercontent.com'
    const CALLBACK = '/api/integrations/google-drive/callback'
    const GSI = 'mycel-dev-gsi'
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const nonces = new Map<string, string>()
    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body ?? ''))
      const claims = { iss: 'https://accounts.google.com', aud: CLIENT_ID, azp: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, nonce: nonces.get(body.get('code') ?? '') ?? '', sub: '100', email: 'olga@acme.test', email_verified: true }
      return new Response(JSON.stringify({ access_token: 'at', expires_in: 3600, token_type: 'Bearer', id_token: `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64(claims)}.c2ln` }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    const h = await harness('admin-mfa-google-gsi', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      googleDriveOf(h.ctx, { config: { clientId: CLIENT_ID, clientSecret: 'secret', redirectUri: `http://team.localhost${CALLBACK}` }, fetch: fakeFetch, broker: null })
      const started = (res: Response, url: string) => {
        const u = new URL(url)
        const state = u.searchParams.get('state')!
        nonces.set(`code-${state.slice(0, 8)}`, u.searchParams.get('nonce')!)
        return { state, gsi: res.headers.getSetCookie().find((x) => x.startsWith(`${GSI}=`))!.split(';')[0]! }
      }
      const back = (state: string, cookie: string) => h.fetch(`${CALLBACK}?${new URLSearchParams({ state, code: `code-${state.slice(0, 8)}` })}`, { headers: { cookie } })
      // the owner connects their Google account to sign in with (no Google data yet)
      const cres = await owner.raw('POST', '/api/me/google/connect', { password: OWNER_PW })
      const con = started(cres, ((await cres.json()) as { url: string }).url)
      expect((await back(con.state, `${owner.cookie}; ${con.gsi}`)).headers.get('location')).toBe('/settings/security?google=connected')
      // an admin shares a Drive with the team: the team now uses Google
      await addMember(h, owner, { username: 'mia' })
      h.advance(1000)
      addTeamShare(h, 'olga')
      // a fresh browser signs in with Google
      const browser = h.client({ ip: '10.0.0.45' })
      const sres = await browser.raw('POST', '/api/auth/google/start', {})
      const s = started(sres, ((await sres.json()) as { url: string }).url)
      const done = await back(s.state, s.gsi)
      expect(done.status).toBe(302)
      const sid = done.headers.getSetCookie().find((x) => x.startsWith('mycel-dev-sid=') && !x.startsWith('mycel-dev-sid=;'))!.split(';')[0]!
      browser.cookie = sid
      await enrolAndReach(h, browser)
    } finally { await h.close() }
  })
})

describe('trusted devices', () => {
  let h: Harness
  let owner: Client
  let secret = ''
  let recovery: string[] = []
  const now = () => h.auth.now()
  const devicesOf = (userId: string) => (h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_trusted_devices WHERE user_id = ?').get(userId) as { n: number }).n
  /** a fresh sign-in of `username` carrying `device`, and whether it is verified */
  const signInWith = async (username: string, password: string, device: string | null, ip = '10.0.0.50') => {
    const c = h.client({ ip })
    c.device = device
    await c.login(username, password)
    return { c, verified: !!(await c.call('GET', '/api/me')).session.mfa?.verified }
  }
  /** a code step that trusts the device: its cookie */
  const trustNew = async (username: string, password: string, s: string, ip = '10.0.0.51') => {
    h.advance(30_000)
    const c = h.client({ ip })
    await c.login(username, password)
    await c.call('POST', '/api/me/mfa/verify', { code: codeFor(s, now()), trustDevice: true })
    expect(c.device).toBeTruthy()
    return c.device!
  }
  beforeAll(async () => {
    h = await harness('admin-mfa-trusted', {}, { mfa: true })
    owner = await withOwner(h)
    const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
    secret = e.secret
    recovery = (await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(secret, now()) })).recoveryCodes
  })
  afterAll(() => h.close())

  test('made only with an authenticator code; the cookie\'s flags; only the hash stored; audited', async () => {
    // a recovery code verifies the sign-in but never trusts the device
    const r = h.client({ ip: '10.0.0.52' })
    await r.login('olga', OWNER_PW)
    const res = await r.raw('POST', '/api/me/mfa/verify', { code: recovery[0], trustDevice: true }, {})
    expect(res.status).toBe(200)
    expect(res.headers.getSetCookie().some((x) => x.includes('mfa_device='))).toBe(false)
    expect(devicesOf('olga')).toBe(0)
    // no tick, no device
    h.advance(30_000)
    const plain = h.client({ ip: '10.0.0.53' })
    await plain.login('olga', OWNER_PW)
    await plain.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()) })
    expect(plain.device).toBeNull()
    // https: __Host-mfa_device, HttpOnly, Secure, SameSite=Lax, Path=/, 30 days
    h.advance(30_000)
    const tls = h.client({ ip: '10.0.0.54', base: 'https://team.localhost' })
    await tls.login('olga', OWNER_PW)
    const vres = await tls.raw('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()), trustDevice: true })
    expect(vres.status).toBe(200)
    const set = vres.headers.getSetCookie().find((x) => x.startsWith('__Host-mfa_device='))!
    expect(set).toMatch(/^__Host-mfa_device=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/)
    const token = set.split(';')[0]!.split('=')[1]!
    const row = h.ctx.db.query('SELECT token_hash, created_at, expires_at FROM mfa_trusted_devices WHERE user_id = ?').get('olga') as { token_hash: string; created_at: string; expires_at: string }
    expect(row.token_hash).toBe(crypto.createHash('sha256').update(token).digest('hex'))
    expect(Date.parse(row.expires_at) - Date.parse(row.created_at)).toBe(TRUSTED_DEVICE_MS)
    // a new https sign-in with it: verified at once, audited
    const tls2 = h.client({ ip: '10.0.0.54', base: 'https://team.localhost' })
    tls2.device = `__Host-mfa_device=${token}`
    await tls2.login('olga', OWNER_PW)
    expect((await tls2.call('GET', '/api/me')).session.mfa.verified).toBe(true)
    const actions = (h.ctx.db.query("SELECT action FROM audit_log WHERE action LIKE 'auth.mfa_trusted%' ORDER BY id").all() as { action: string }[]).map((x) => x.action)
    expect(actions).toEqual(['auth.mfa_trusted_device_added', 'auth.mfa_trusted_device_used'])
    // the plain-http name is not read on https (and the other way round)
    const mixed = h.client({ ip: '10.0.0.54' })
    mixed.device = `__Host-mfa_device=${token}`
    await mixed.login('olga', OWNER_PW)
    expect((await mixed.call('GET', '/api/me')).session.mfa.verified).toBe(false)
    // Settings › Security lists it; this device is marked
    const list = await tls2.call('GET', '/api/me/mfa/trusted-devices')
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ client: 'web', current: true })
  })

  test('another person\'s token is ignored', async () => {
    const admin = await addMember(h, owner, { username: 'adam', role: 'admin' })
    const ae = await admin.client.call('POST', '/api/me/mfa/enrol')
    await admin.client.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(ae.secret, now()) })
    const olgaDevice = await trustNew('olga', OWNER_PW, secret)
    expect((await signInWith('adam', ADAM_PW, olgaDevice)).verified).toBe(false)
    expect((await signInWith('olga', OWNER_PW, olgaDevice)).verified).toBe(true)
  })

  test('30 days from the code, absolute: using it does not extend it', async () => {
    const dev = await trustNew('olga', OWNER_PW, secret, '10.0.0.56')
    h.advance(20 * 24 * 3600_000)
    expect((await signInWith('olga', OWNER_PW, dev, '10.0.0.56')).verified).toBe(true)
    h.advance(10 * 24 * 3600_000 + 60_000)
    expect((await signInWith('olga', OWNER_PW, dev, '10.0.0.56')).verified).toBe(false)
  })

  test('each revoke event ends all of the person\'s trusted devices', async () => {
    // Forget trusted devices (Settings › Security): all of them; this device's cookie is cleared
    let dev = await trustNew('olga', OWNER_PW, secret)
    await trustNew('olga', OWNER_PW, secret, '10.0.0.57')
    expect(devicesOf('olga')).toBe(2)
    const s = await signInWith('olga', OWNER_PW, dev)
    const f = await s.c.raw('DELETE', '/api/me/mfa/trusted-devices')
    expect(await f.json()).toEqual({ forgotten: 2 })
    expect(f.headers.getSetCookie().some((x) => /^mycel-dev-mfa_device=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0/.test(x))).toBe(true)
    expect(devicesOf('olga')).toBe(0)
    expect((await signInWith('olga', OWNER_PW, dev)).verified).toBe(false)

    // the admin's password change
    const adamSecret = (h.ctx.db.query('SELECT 1 FROM user_mfa WHERE user_id = ?').get('adam') ? null : null)
    void adamSecret
    const adam = (h.ctx.db.query("SELECT id FROM users WHERE username = 'adam'").get() as { id: string }).id
    h.ctx.db.query('DELETE FROM user_mfa WHERE user_id = ?').run(adam)
    const a = h.client({ ip: '10.0.0.58' })
    await a.login('adam', ADAM_PW)
    const ae = await a.call('POST', '/api/me/mfa/enrol')
    await a.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(ae.secret, now()), trustDevice: true })
    expect(devicesOf(adam)).toBe(1)
    await a.call('POST', '/api/auth/password', { currentPassword: ADAM_PW, newPassword: 'new river stone 8' })
    expect(devicesOf(adam)).toBe(0)

    // the owner's reset of the admin's authenticator
    dev = await trustNew('adam', 'new river stone 8', ae.secret)
    expect(devicesOf(adam)).toBe(1)
    const verifiedOwner = await signInWith('olga', OWNER_PW, await trustNew('olga', OWNER_PW, secret))
    await verifiedOwner.c.call('POST', `/api/admin/users/${adam}/mfa-reset`, { password: OWNER_PW })
    expect(devicesOf(adam)).toBe(0)

    // a role change to member
    const a2 = h.client({ ip: '10.0.0.59' })
    await a2.login('adam', 'new river stone 8')
    const ae2 = await a2.call('POST', '/api/me/mfa/enrol')
    await a2.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(ae2.secret, now()), trustDevice: true })
    expect(devicesOf(adam)).toBe(1)
    await verifiedOwner.c.call('PATCH', `/api/admin/users/${adam}`, { role: 'member' })
    expect(devicesOf(adam)).toBe(0)

    // disabled (made admin again first, trusted again)
    await verifiedOwner.c.call('PATCH', `/api/admin/users/${adam}`, { role: 'admin' })
    await trustNew('adam', 'new river stone 8', ae2.secret, '10.0.0.60')
    expect(devicesOf(adam)).toBe(1)
    await verifiedOwner.c.call('PATCH', `/api/admin/users/${adam}`, { status: 'disabled' })
    expect(devicesOf(adam)).toBe(0)

    // the server CLI's reset of the owner's own authenticator
    await trustNew('olga', OWNER_PW, secret, '10.0.0.61')
    expect(devicesOf('olga')).toBeGreaterThan(0)
    await runCli(['mfa-reset', '--username', 'olga'], { config: h.ctx.config })
    expect(devicesOf('olga')).toBe(0)
  })
})
