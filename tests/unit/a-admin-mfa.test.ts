// Component A: the second factor of owners and admins, its mechanisms (server/src/auth/mfa.ts, CASA 3.3.1,
// docs/decisions/20261205-admin-step-up-mfa.md): TOTP, enrolment, recovery codes, trusted devices, the Chrome panel,
// recovery after a lost phone, where it is off. Signing in never asks; an owner's or admin's sign-in steps up before the
// administrative interface answers. The step-up model itself (contract table, sliding devices, revokes, locks, Google amr,
// setup window, member view, off switch, in-process management) is tests/unit/a-admin-step-up.test.ts.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import { Database } from 'bun:sqlite'
import path from 'node:path'
import { ADMIN_MFA_SETTING, adminMfaEnvWarning, base32Decode, base32Encode, devNoMfa, matchTotp, stepOf, totpAt, TRUSTED_DEVICE_MS } from '../../server/src/auth/mfa'
import { keepServerSettings } from '../../server/src/system/backup'
import { runCli } from '../../server/src/auth/cli'
import { resolveLayout } from '../../server/src/system/layout'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { TENANT_COMMANDS, tenantCommandArgv } from '@mycel/shared/cloud-protocol/tenant-commands'
import { addMember, harness, OWNER_PW, withOwner, type Client, type Harness } from './a-lib'

const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))
const ADAM_PW = 'river stone lamp 7'
/** an admin endpoint that is not a Welcome setup one: it always needs the step-up */
/** a team Google data endpoint (stepUp 'google-data'): the step-up guards it; any other admin endpoint never asks */
const ADMIN = '/api/admin/google-drive/shares'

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

describe('owners and admins step up before the team\'s Google data', () => {
  let h: Harness
  let owner: Client
  let secret = ''
  let recovery: string[] = []
  /** the code that confirmed the enrolment and its time step: replayed below as the very same string */
  let spentCode = ''
  let spentStep = 0
  const now = () => h.auth.now()
  beforeAll(async () => {
    h = await harness('admin-mfa', {}, { mfa: true })
    owner = await withOwner(h)
  })
  afterAll(() => h.close())

  test('right after setup the owner uses the app and Admin; the team\'s Google data answers 403 step_up_required', async () => {
    const me = await owner.call('GET', '/api/me')
    expect(me.session.stepUp).toEqual({ verified: false, methods: { totp: false, google: false, sms: false }, googleLinked: false, recoveryLeft: 0, sms: null, smsAvailable: false })
    const r = await owner.try('GET', ADMIN)
    expect(r.status).toBe(403)
    expect(r.body.error.params).toEqual({ reason: 'step_up_required' })
    // member-level endpoints answer as for anyone, and so does the rest of Admin
    expect((await owner.try('GET', '/api/chats')).status).toBe(200)
    for (const p of ['/api/admin/audit', '/api/admin/users', '/api/admin/settings']) expect(`${p} ${(await owner.try('GET', p)).status}`).toBe(`${p} 200`)
  })

  test('enrolment: the password first time, a sealed secret, a wrong code refused, the right code turns it on with ten recovery codes', async () => {
    // no method yet and no Google: the password again (trust on first use)
    const noPw = await owner.try('POST', '/api/me/mfa/enrol', {})
    expect(noPw.status).toBe(403)
    expect(noPw.body.error.params).toEqual({ reason: 'reauth_required' })
    expect((await owner.try('POST', '/api/me/mfa/enrol', { password: 'not the password 1' })).status).toBe(403)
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
    spentStep = stepOf(now())
    spentCode = totpAt(base32Decode(secret), spentStep)
    const ok = await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: spentCode })
    expect(ok.recoveryCodes).toHaveLength(10)
    recovery = ok.recoveryCodes
    // only hashes are stored
    const hashes = h.ctx.db.query('SELECT code_hash FROM user_mfa_recovery').all() as { code_hash: string }[]
    expect(hashes).toHaveLength(10)
    expect(hashes.some((x) => recovery.includes(x.code_hash))).toBe(false)
    // this sign-in is stepped up now: admin endpoints answer
    expect((await owner.try('GET', ADMIN)).status).toBe(200)
    expect((await owner.call('GET', '/api/me')).session.stepUp).toEqual({ verified: true, methods: { totp: true, google: false, sms: false }, googleLinked: false, recoveryLeft: 10, sms: null, smsAvailable: false })
    // a second enrolment is refused while one is set up
    expect((await owner.try('POST', '/api/me/mfa/enrol', { password: OWNER_PW })).status).toBe(409)
    const audit = h.ctx.db.query("SELECT action FROM audit_log WHERE action LIKE 'auth.mfa_%' ORDER BY id").all() as { action: string }[]
    expect(audit.map((a) => a.action)).toEqual(['auth.mfa_enrol_started', 'auth.mfa_failed', 'auth.mfa_enrolled', 'auth.mfa_trusted_device_added'])
  })

  test('every new sign-in (on another device) steps up again; a code is accepted once; a recovery code once', async () => {
    const c = h.client()
    await c.login('olga', OWNER_PW)
    expect((await c.try('GET', ADMIN)).status).toBe(403)
    // the code just used at the enrolment is spent: the very same code is refused, whatever the clock says now (a code
    // made again from the clock here would belong to the next step once the 30 s window rolls, and be a new code)
    expect((await c.try('POST', '/api/me/mfa/verify', { code: spentCode })).status).toBe(400)
    // and still refused in the next window, while the one step of drift still reaches back to it
    h.advance(Math.max(0, (spentStep + 1) * 30_000 - now()) + 1_000)
    expect(stepOf(now())).toBe(spentStep + 1)
    expect((await c.try('POST', '/api/me/mfa/verify', { code: spentCode })).status).toBe(400)
    // a newer step's code is accepted
    h.advance(30_000)
    expect((await c.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()) })).ok).toBe(true)
    expect((await c.try('GET', ADMIN)).status).toBe(200)

    const d = h.client({ ip: '10.0.0.8' })
    await d.login('olga', OWNER_PW, 'bearer')
    expect((await d.try('GET', ADMIN)).status).toBe(403)
    expect((await d.call('POST', '/api/me/mfa/verify', { code: recovery[0]!.toUpperCase() })).ok).toBe(true)
    expect((await d.try('GET', ADMIN)).status).toBe(200)
    const e = h.client({ ip: '10.0.0.9' })
    await e.login('olga', OWNER_PW)
    expect((await e.try('POST', '/api/me/mfa/verify', { code: recovery[0]! })).status).toBe(400)
    expect((await e.call('GET', '/api/me')).session.stepUp.recoveryLeft).toBe(9)
  })

  test('an admin steps up too; a member is never asked; a member made admin steps up for the team\'s Google data only', async () => {
    h.advance(60_000)
    const verified = h.client()
    await verified.login('olga', OWNER_PW)
    await verified.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()) })
    const admin = await addMember(h, verified, { username: 'adam', role: 'admin' })
    expect((await admin.client.try('GET', ADMIN)).status).toBe(403)
    expect((await admin.client.try('GET', '/api/chats')).status).toBe(200)
    const member = await addMember(h, verified, { username: 'mia' })
    expect((await member.client.call('GET', '/api/me')).session.stepUp).toBeUndefined()
    expect((await member.client.try('POST', '/api/me/mfa/enrol', { password: member.password })).status).toBe(403)
    expect((await member.client.try('POST', '/api/me/mfa/verify', { code: '123456' })).status).toBe(403)
    await verified.call('PATCH', `/api/admin/users/${member.id}`, { role: 'admin' })
    // the open sign-in goes on; only the team's Google data asks
    expect((await member.client.try('GET', '/api/chats')).status).toBe(200)
    const r = await member.client.try('GET', ADMIN)
    expect(r.status).toBe(403)
    expect(r.body.error.params).toEqual({ reason: 'step_up_required' })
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
    // the sign-in itself goes on
    expect((await c.try('GET', '/api/chats')).status).toBe(200)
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
  test('a panel carries the step-up of the sign-in that paired it: none from an unverified one, one from a stepped-up one', async () => {
    const h = await harness('admin-mfa-panel', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      const pair = async () => {
        const verifier = crypto.randomBytes(32).toString('base64url')
        const { code } = await owner.call('POST', '/api/chrome/pair', { challenge: challengeOf(verifier) })
        const r = await h.fetch('/api/chrome/redeem', { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier, label: 'Chrome', version: '0.6.0' }) })
        expect(r.status).toBe(200)
        const { token } = await r.json() as { token: string }
        const p = await h.fetch('/api/chrome/panel-session', { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: EXT } })
        expect(p.status).toBe(200)
        const panel = await p.json() as { token: string }
        const auth = await h.auth.resolve(new Request('http://team.localhost/api/chats', { headers: { authorization: `Bearer ${panel.token}` } }), { ip: '10.0.0.7' } as never, { panel: true })
        expect(auth?.session.panel).toBeTruthy()
        return { token, auth }
      }
      // a sign-in that has not stepped up pairs (pairing is not management): its panel has no step-up either
      expect((await pair()).auth?.session.stepUpNeeded).toBe(true)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const { token, auth } = await pair()
      expect(auth?.session.stepUpNeeded).toBeUndefined()
      // a link made before the second factor existed, or one whose step-up was revoked (no mfa_at): its panels have none
      h.ctx.db.query('UPDATE chrome_links SET mfa_at = NULL').run()
      const old = await h.fetch('/api/chrome/panel-session', { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: EXT } })
      const oldTok = (await old.json() as { token: string }).token
      const a2 = await h.auth.resolve(new Request('http://team.localhost/api/chats', { headers: { authorization: `Bearer ${oldTok}` } }), { ip: '10.0.0.7' } as never, { panel: true })
      expect(a2?.session.stepUpNeeded).toBe(true)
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
      const ae = await admin.client.call('POST', '/api/me/mfa/enrol', { password: admin.password })
      await admin.client.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(ae.secret, h.auth.now()) })
      // a restore without the key: the sealed secret no longer opens
      h.ctx.db.query("UPDATE user_mfa SET secret_enc = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' WHERE user_id = ?").run(admin.id)
      const c = h.client({ ip: '10.0.0.30' })
      await c.login('adam', ADAM_PW)
      expect((await c.call('GET', '/api/me')).session.stepUp).toMatchObject({ verified: false, methods: { totp: true }, broken: true })
      const v = await c.try('POST', '/api/me/mfa/verify', { code: '123456' })
      expect(v.status).toBe(409)
      expect(v.body.error.params).toEqual({ reason: 'mfa_broken' })
      // the owner (stepped up) resets it with the password again; the admin enrols afresh
      expect((await owner.try('POST', `/api/admin/users/${admin.id}/mfa-reset`, { password: 'wrong-password-000' })).status).toBe(403)
      expect((await owner.call('POST', `/api/admin/users/${admin.id}/mfa-reset`, { password: OWNER_PW })).ok).toBe(true)
      const again = h.client({ ip: '10.0.0.31' })
      await again.login('adam', ADAM_PW)
      expect((await again.call('GET', '/api/me')).session.stepUp).toEqual({ verified: false, methods: { totp: false, google: false, sms: false }, googleLinked: false, recoveryLeft: 0, sms: null, smsAvailable: false })
      expect((await again.try('POST', '/api/me/mfa/enrol', { password: ADAM_PW })).status).toBe(200)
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
  test('MYCEL_DEMO: no step-up state, admin endpoints answer', async () => {
    const h = await harness('admin-mfa-demo', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      h.ctx.config.demo = true as never
      expect((await owner.call('GET', '/api/me')).session.stepUp).toBeUndefined()
      expect((await owner.try('GET', ADMIN)).status).toBe(200)
    } finally { await h.close() }
  })
})

describe('the old sign-in gate\'s setting and variable (0.35 to 0.38)', () => {
  test('MYCEL_ADMIN_MFA only warns now, whatever its value', () => {
    expect(adminMfaEnvWarning({})).toBeNull()
    expect(adminMfaEnvWarning({ MYCEL_ADMIN_MFA: ' ' })).toBeNull()
    for (const v of ['required', ' Required\n', 'true']) expect(adminMfaEnvWarning({ MYCEL_ADMIN_MFA: v })).toContain('no longer used')
  })

  test('the old team setting is ignored; a restore still keeps the live one (a rollback reads it again)', async () => {
    const h = await harness('admin-mfa-old-setting', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      h.ctx.db.query('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(ADMIN_MFA_SETTING, 'true')
      // nothing asks at sign-in for it; the administrative interface asks as always
      const c = h.client({ ip: '10.0.0.33' })
      await c.login('olga', OWNER_PW)
      expect((await c.try('GET', '/api/chats')).status).toBe(200)
      expect((await c.try('GET', ADMIN)).status).toBe(403)
      void owner
    } finally { await h.close() }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mfa-keep-'))
    try {
      const mk = (f: string, on: boolean | null) => {
        const d = new Database(path.join(dir, f))
        d.run('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
        if (on !== null) d.query('INSERT INTO settings (key, value) VALUES (?, ?)').run(ADMIN_MFA_SETTING, JSON.stringify(on))
        d.close()
      }
      const read = (f: string) => {
        const d = new Database(path.join(dir, f), { readonly: true })
        try { return (d.query('SELECT value FROM settings WHERE key = ?').get(ADMIN_MFA_SETTING) as { value: string } | null)?.value ?? null } finally { d.close() }
      }
      mk('live.db', true)
      mk('staged.db', false)
      keepServerSettings(path.join(dir, 'live.db'), path.join(dir, 'staged.db'))
      expect(read('staged.db')).toBe('true')
      mk('staged2.db', true)
      keepServerSettings(path.join(dir, 'missing.db'), path.join(dir, 'staged2.db'))
      expect(read('staged2.db')).toBeNull()
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })
})

// ---------------- #1068: an admin's reset drops the person's own Google ----------------
const isoAt = (h: Harness) => new Date(h.auth.now()).toISOString()
/** a member's own Google Drive (google-drive/oauth.ts complete); only the row matters to the policy */
function addDrive(h: Harness, userId: string): string {
  const id = crypto.randomUUID(), at = isoAt(h)
  h.ctx.db.query(`INSERT INTO drive_connections(id,user_id,config_key,account,scopes,secret_enc,key_version,status,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'connected',?,?,?)`)
    .run(id, userId, 'direct', '{}', '[]', 'sealed', 1, at, at, at)
  return id
}
/** a Drive an admin shared with the team (google-drive/shares.ts); `secret` null = signed out (no tokens); `status`
 * needs_reconnect with tokens = a dead share Google refused */
function addTeamShare(h: Harness, ownerId: string, secret: string | null = 'sealed', status?: 'connected' | 'needs_reconnect'): string {
  const id = crypto.randomUUID(), at = isoAt(h)
  h.ctx.db.query(`INSERT INTO drive_team_shares(id,name,owner_user_id,config_key,account,scopes,secret_enc,key_version,status,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, `share ${id.slice(0, 6)}`, ownerId, 'direct', '{}', '[]', secret, 1, status ?? (secret ? 'connected' : 'needs_reconnect'), at, at, at)
  return id
}
/** a Gmail / Calendar / Docs / Sheets connection (google-apps/service.ts), personal or team; `status` needs_auth with
 * tokens = a dead one Google refused */
function addGoogleApp(h: Harness, o: { owner: string | null; app?: string; secret?: string | null; status?: 'connected' | 'needs_auth' }): string {
  const id = crypto.randomUUID(), at = isoAt(h), app = o.app ?? 'gmail'
  h.ctx.db.query(`INSERT INTO integrations (id, scope, owner_user_id, created_by, kind, name, slug, url, auth, secret_enc, key_version, status, google_app, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'mcp', ?, ?, 'https://google.invalid/mcp', 'oauth', ?, 1, ?, ?, ?, ?)`)
    .run(id, o.owner ? 'personal' : 'team', o.owner, o.owner ?? 'olga', app, `${app}-${id.slice(0, 6)}`, o.secret === undefined ? 'sealed' : o.secret, o.status ?? (o.secret === null ? 'needs_auth' : 'connected'), app, at, at)
  return id
}
describe('an owner\'s or admin\'s reset drops the person\'s own Google (#1068)', () => {
  test('an owner\'s or admin\'s password reset and reset link drop the person\'s own Google, never the team\'s; audited', async () => {
    const h = await harness('admin-mfa-google-reset-drops', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      // the owner steps up (enrols), so the admin endpoints below answer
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

})

describe('trusted devices', () => {
  let h: Harness
  let owner: Client
  let secret = ''
  let recovery: string[] = []
  const now = () => h.auth.now()
  const devicesOf = (userId: string) => (h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_trusted_devices WHERE user_id = ?').get(userId) as { n: number }).n
  const trustedActions = () => (h.ctx.db.query("SELECT action FROM audit_log WHERE action LIKE 'auth.mfa_trusted%' ORDER BY id").all() as { action: string }[]).map((x) => x.action)
  /** a fresh sign-in of `username` carrying `device`, and whether it is stepped up at its first request */
  const signInWith = async (username: string, password: string, device: string | null, ip = '10.0.0.50') => {
    const c = h.client({ ip })
    c.device = device
    await c.login(username, password)
    return { c, verified: !!(await c.call('GET', '/api/me')).session.stepUp?.verified }
  }
  /** a step-up with the authenticator on a new device: its cookie */
  const trustNew = async (username: string, password: string, s: string, ip = '10.0.0.51') => {
    h.advance(30_000)
    const c = h.client({ ip })
    await c.login(username, password)
    await c.call('POST', '/api/me/mfa/verify', { code: codeFor(s, now()) })
    expect(c.device).toBeTruthy()
    return c.device!
  }
  beforeAll(async () => {
    h = await harness('admin-mfa-trusted', {}, { mfa: true })
    owner = await withOwner(h)
    const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
    secret = e.secret
    recovery = (await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(secret, now()), trustDevice: false })).recoveryCodes
  })
  afterAll(() => h.close())

  test('made only with an authenticator code (not "shared computer"); the cookie\'s flags; only the hash stored; audited', async () => {
    expect(devicesOf('olga')).toBe(0)
    // a recovery code steps the sign-in up but never trusts the device
    const r = h.client({ ip: '10.0.0.52' })
    await r.login('olga', OWNER_PW)
    const res = await r.raw('POST', '/api/me/mfa/verify', { code: recovery[0], trustDevice: true }, {})
    expect(res.status).toBe(200)
    expect(res.headers.getSetCookie().some((x) => x.includes('mfa_device='))).toBe(false)
    expect(devicesOf('olga')).toBe(0)
    // "This is a shared computer": no device
    h.advance(30_000)
    const plain = h.client({ ip: '10.0.0.53' })
    await plain.login('olga', OWNER_PW)
    await plain.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()), trustDevice: false })
    expect(plain.device).toBeNull()
    // https: __Host-mfa_device, HttpOnly, Secure, SameSite=Lax, Path=/, 30 days
    h.advance(30_000)
    const tls = h.client({ ip: '10.0.0.54', base: 'https://team.localhost' })
    await tls.login('olga', OWNER_PW)
    const vres = await tls.raw('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()) })
    expect(vres.status).toBe(200)
    const set = vres.headers.getSetCookie().find((x) => x.startsWith('__Host-mfa_device='))!
    expect(set).toMatch(/^__Host-mfa_device=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/)
    const token = set.split(';')[0]!.split('=')[1]!
    const row = h.ctx.db.query('SELECT token_hash, created_at, expires_at FROM mfa_trusted_devices WHERE user_id = ?').get('olga') as { token_hash: string; created_at: string; expires_at: string }
    expect(row.token_hash).toBe(crypto.createHash('sha256').update(token).digest('hex'))
    expect(Date.parse(row.expires_at) - Date.parse(row.created_at)).toBe(TRUSTED_DEVICE_MS)
    // a new https sign-in with it: stepped up at its first request, audited
    const tls2 = h.client({ ip: '10.0.0.54', base: 'https://team.localhost' })
    tls2.device = `__Host-mfa_device=${token}`
    await tls2.login('olga', OWNER_PW)
    expect((await tls2.call('GET', '/api/me')).session.stepUp.verified).toBe(true)
    expect(trustedActions()).toEqual(['auth.mfa_trusted_device_added', 'auth.mfa_trusted_device_used'])
    // the plain-http name is not read on https (and the other way round)
    const mixed = h.client({ ip: '10.0.0.54' })
    mixed.device = `__Host-mfa_device=${token}`
    await mixed.login('olga', OWNER_PW)
    expect((await mixed.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
    // Settings lists it; this device is marked
    const list = await tls2.call('GET', '/api/me/mfa/trusted-devices')
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ client: 'web', current: true })
  })

  test('another person\'s token is ignored', async () => {
    const admin = await addMember(h, owner, { username: 'adam', role: 'admin' })
    const ae = await admin.client.call('POST', '/api/me/mfa/enrol', { password: admin.password })
    await admin.client.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(ae.secret, now()) })
    const olgaDevice = await trustNew('olga', OWNER_PW, secret)
    expect((await signInWith('adam', ADAM_PW, olgaDevice)).verified).toBe(false)
    expect((await signInWith('olga', OWNER_PW, olgaDevice)).verified).toBe(true)
  })
})
