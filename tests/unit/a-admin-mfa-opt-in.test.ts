// Two-step sign-in is opt-in (server/src/auth/mfa.ts mfaPolicy, docs/decisions/20261202-admin-mfa-opt-in.md): off by
// default, asked of a person who set up an authenticator, of every owner and admin when the owner turns the team
// setting on, or when the server forces it (MYCEL_ADMIN_MFA=required).
import { afterEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Database } from 'bun:sqlite'
import { WsClose } from '@mycel/shared/api'
import { ADMIN_MFA_SETTING, adminMfaEnvWarning, adminMfaForced, base32Decode, mfaPolicy, stepOf, totpAt } from '../../server/src/auth/mfa'
import { keepServerSettings, SERVER_OWN_SETTINGS } from '../../server/src/system/backup'
import { Hub } from '../../server/src/realtime/hub'
import type { RealtimeConn } from '../../server/src/services'
import { addMember, harness, OWNER_PW, withOwner } from './a-lib'

const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))
const envBefore = process.env.MYCEL_ADMIN_MFA
afterEach(() => { if (envBefore === undefined) delete process.env.MYCEL_ADMIN_MFA; else process.env.MYCEL_ADMIN_MFA = envBefore })

describe('two-step sign-in is opt-in', () => {
  test('default: the owner signs in without a code and reaches admin; an admin too; no "missing" banner', async () => {
    delete process.env.MYCEL_ADMIN_MFA
    const h = await harness('mfa-optin-default', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      expect(mfaPolicy(h.ctx)).toBe('personal')
      expect((await owner.call('GET', '/api/me')).session.mfa).toBeUndefined()
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(200)
      expect((await owner.try('GET', '/api/chats')).status).toBe(200)
      const admin = await addMember(h, owner, { username: 'adam', role: 'admin' })
      expect((await admin.client.try('GET', '/api/admin/users')).status).toBe(200)
      expect((await owner.call('GET', '/api/admin/users')).mfaMissing).toBeUndefined()
      expect(await owner.call('GET', '/api/admin/admin-mfa')).toEqual({ on: false, forced: false, google: false })
      // an admin cannot read or change the team setting
      expect((await admin.client.try('GET', '/api/admin/admin-mfa')).status).toBe(403)
    } finally { await h.close() }
  })

  test('a person who set up an authenticator themselves is still asked at every sign-in', async () => {
    delete process.env.MYCEL_ADMIN_MFA
    const h = await harness('mfa-optin-enrolled', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const c = h.client({ ip: '10.0.0.30' })
      await c.login('olga', OWNER_PW)
      expect((await c.call('GET', '/api/me')).session.mfa).toMatchObject({ enrolled: true, verified: false })
      const r = await c.try('GET', '/api/admin/users')
      expect(r.status).toBe(403)
      expect(r.body.error.params).toEqual({ reason: 'mfa_required' })
      h.advance(30_000)
      await c.call('POST', '/api/me/mfa/verify', { code: codeFor(e.secret, h.auth.now()) })
      expect((await c.try('GET', '/api/admin/users')).status).toBe(200)
      // a member still cannot start one
      const member = await addMember(h, c, { username: 'mia' })
      expect((await member.client.try('POST', '/api/me/mfa/enrol')).status).toBe(403)
    } finally { await h.close() }
  })

  test('team setting: on with the password asks every owner and admin; off needs a verified sign-in; audited; kept over a restore', async () => {
    delete process.env.MYCEL_ADMIN_MFA
    const h = await harness('mfa-optin-team', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const admin = await addMember(h, owner, { username: 'adam', role: 'admin' })
      expect((await owner.try('PUT', '/api/admin/admin-mfa', { password: 'Not-the-password-0000', on: true })).status).toBe(403)
      expect(await owner.call('PUT', '/api/admin/admin-mfa', { password: OWNER_PW, on: true })).toEqual({ on: true, forced: false, google: false })
      expect(mfaPolicy(h.ctx)).toBe('team')
      // both are pending now, the owner's own open sign-in included
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(403)
      expect((await admin.client.try('GET', '/api/admin/users')).status).toBe(403)
      expect((await owner.call('GET', '/api/me')).session.mfa).toEqual({ enrolled: false, verified: false, recoveryLeft: 0 })
      // turning it off from a sign-in that has not entered its code: refused even with the password
      expect((await owner.try('PUT', '/api/admin/admin-mfa', { password: OWNER_PW, on: false })).status).toBe(403)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      expect((await owner.call('GET', '/api/admin/users')).mfaMissing).toEqual([admin.id])
      expect(await owner.call('PUT', '/api/admin/admin-mfa', { password: OWNER_PW, on: false })).toEqual({ on: false, forced: false, google: false })
      // the admin's sign-in that was pending is usable at once
      expect((await admin.client.try('GET', '/api/admin/users')).status).toBe(200)
      const audit = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'auth.admin_mfa_set' ORDER BY id").all() as { detail: string }[]
      expect(audit.map((a) => JSON.parse(a.detail).on)).toEqual([true, false])
      expect(SERVER_OWN_SETTINGS).toContain(ADMIN_MFA_SETTING)
    } finally { await h.close() }
  })

  test('MYCEL_ADMIN_MFA=required forces it on whatever the setting; the setting cannot lower it', async () => {
    process.env.MYCEL_ADMIN_MFA = 'required'
    const h = await harness('mfa-optin-env', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      expect(mfaPolicy(h.ctx)).toBe('server')
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(403)
      expect((await owner.call('GET', '/api/me')).session.mfa).toEqual({ enrolled: false, verified: false, recoveryLeft: 0 })
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      expect(await owner.call('PUT', '/api/admin/admin-mfa', { password: OWNER_PW, on: false })).toEqual({ on: false, forced: true, google: false })
      expect(mfaPolicy(h.ctx)).toBe('server')
      const c = h.client({ ip: '10.0.0.31' })
      await c.login('olga', OWNER_PW)
      expect((await c.try('GET', '/api/admin/users')).status).toBe(403)
    } finally { await h.close() }
  })

  test('a sign-in left pending by the old every-admin rule is usable on update, no new sign-in', async () => {
    // the old rule: the setting on (as 0.34.0 behaved); the owner signs in and does not enter a code
    delete process.env.MYCEL_ADMIN_MFA
    const h = await harness('mfa-optin-upgrade', {}, { mfa: true })
    try {
      const owner = await withOwner(h)
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(403)
      // the update: no setting row at all, as on a server that ran 0.34.0
      h.ctx.db.query('DELETE FROM settings WHERE key = ?').run(ADMIN_MFA_SETTING)
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(200)
      expect((await owner.call('GET', '/api/me')).session.mfa).toBeUndefined()
    } finally { await h.close() }
  })
})

describe('two-step sign-in: edges', () => {
  test('MYCEL_ADMIN_MFA: spaces and case ignored; any other non-empty value only warns', () => {
    expect(adminMfaForced({ MYCEL_ADMIN_MFA: ' Required\n' })).toBe(true)
    expect(adminMfaForced({ MYCEL_ADMIN_MFA: 'REQUIRED' })).toBe(true)
    expect(adminMfaForced({ MYCEL_ADMIN_MFA: 'on' })).toBe(false)
    expect(adminMfaForced({})).toBe(false)
    expect(adminMfaEnvWarning({ MYCEL_ADMIN_MFA: ' required ' })).toBeNull()
    expect(adminMfaEnvWarning({ MYCEL_ADMIN_MFA: '' })).toBeNull()
    expect(adminMfaEnvWarning({})).toBeNull()
    expect(adminMfaEnvWarning({ MYCEL_ADMIN_MFA: 'true' })).toContain('ignored')
  })

  test('half-enrolled (started, never confirmed): a fresh sign-in is not pending', async () => {
    delete process.env.MYCEL_ADMIN_MFA
    const h = await harness('mfa-optin-half', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      const c = h.client({ ip: '10.0.0.40' })
      await c.login('olga', OWNER_PW)
      expect((await c.call('GET', '/api/me')).session.mfa).toBeUndefined()
      expect((await c.try('GET', '/api/admin/users')).status).toBe(200)
    } finally { await h.close() }
  })

  test('personal: an enrolled person\'s pending sign-in gets no realtime socket and no app download', async () => {
    delete process.env.MYCEL_ADMIN_MFA
    const h = await harness('mfa-optin-ws', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      expect(mfaPolicy(h.ctx)).toBe('personal')
      const c = h.client({ ip: '10.0.0.41' })
      await c.login('olga', OWNER_PW)
      const hub = new Hub(h.ctx)
      try {
        let closed = null as number | null
        const conn: RealtimeConn = { send() {}, close(code) { closed = code }, bufferedAmount: () => 0, ping() {}, onMessage() {}, onClose() {} }
        await hub.attach(conn, new Request('http://team.localhost/api/ws?windowId=win-olga-0001', { headers: { cookie: c.cookie!, origin: 'http://team.localhost' } }), { ip: null, via: 'test' })
        expect(closed).toBe(WsClose.signInStep) // #986: a pending sign-in closes with its own code, never 4401
        const dl = await h.fetch('/downloads/index.json', { headers: { cookie: c.cookie! } })
        expect(dl.status).toBe(403)
        expect(await dl.text()).toContain('sign-in code')
        // after the code the same sign-in connects
        h.advance(30_000)
        await c.call('POST', '/api/me/mfa/verify', { code: codeFor(e.secret, h.auth.now()) })
        closed = null
        await hub.attach(conn, new Request('http://team.localhost/api/ws?windowId=win-olga-0002', { headers: { cookie: c.cookie!, origin: 'http://team.localhost' } }), { ip: null, via: 'test' })
        expect(closed).toBeNull()
      } finally { hub.close() }
    } finally { await h.close() }
  })

  test('a restore keeps the live setting: live on, backup off stays on; no live database resets it to off', () => {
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
