// The admin step-up asks only before the team's Google data connections (docs/decisions/20261207-step-up-google-data-only.md;
// server/src/auth/mfa.ts, http/route.ts enforceAuth, the contract's stepUp 'google-data'):
//   - a new team's owner signs up, walks the Welcome's calls and opens every Admin read with no step_up_required;
//   - the first team Google connection asks, and the owner sets up the factor right there (the password the first time);
//   - a member's own Google and Google sign-in change nothing for anyone;
//   - the ownership handover ending a Drive shared with the team asks.
// The contract walk (every google-data endpoint asks, every other admin endpoint never) is in a-admin-step-up.test.ts.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { listEndpoints } from '@mycel/shared/api'
import type { SealingKey } from '@mycel/shared/api'
import { base32Decode, stepOf, totpAt } from '../../server/src/auth/mfa'
import { sealSecret } from '../../web/src/lib/seal'
import { addMember, harness, OWNER_PW, withOwner, type Client, type Harness } from './a-lib'

setDefaultTimeout(120_000)
const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))
const reason = (r: { status: number; body?: any }) => `${r.status} ${r.body?.error?.params?.reason ?? ''}`.trim()
const asked = (r: { status: number; body?: any }) => r.status === 403 && r.body?.error?.params?.reason === 'step_up_required'
const SHARES = '/api/admin/google-drive/shares'

/** every admin or owner GET without a path parameter that is not the team's Google data: none may ask */
async function walkAdminReads(c: Client): Promise<string[]> {
  const out: string[] = []
  for (const { name, ep } of listEndpoints()) {
    if (ep.method !== 'GET' || ep.auth === 'user' || ep.auth === 'public' || ep.path.includes(':') || ep.stepUp) continue
    const r = await c.try('GET', ep.path)
    if (asked(r)) out.push(String(name))
  }
  return out
}

describe('a new team\'s owner is never asked during signup, the Welcome or Admin', () => {
  test('signup, the Welcome\'s calls, finishing it, every Admin read and common Admin writes: zero step_up_required', async () => {
    const h = await harness('step-up-google-fresh', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const me = await owner.call('GET', '/api/me')
      // the step-up state is there (Settings › Security can add a method), not confirmed, and nothing needs it
      expect(me.session.stepUp).toMatchObject({ verified: false })
      const refused: string[] = []
      const note = async (what: string, r: Promise<{ status: number; body?: any }>) => { const x = await r; if (asked(x)) refused.push(`${what} ${reason(x)}`); return x }
      // the Welcome: its state, the team start, the skills step, the team link and its group, the AI step's reads, the end
      await note('getWelcome', owner.try('GET', '/api/onboarding/welcome'))
      await note('setupWelcomeTeam', owner.try('POST', '/api/onboarding/welcome/team'))
      await note('installSkillPack', owner.try('POST', '/api/onboarding/packs/work/install', {}))
      await note('createTeamLink', owner.try('POST', '/api/admin/team-link', {}))
      const groups = (await note('listGroups', owner.try('GET', '/api/admin/groups'))).body?.items ?? []
      if (groups[0]) await note('updateTeamLink', owner.try('PATCH', '/api/admin/team-link', { groupIds: [groups[0].id] }))
      await note('listCredentials', owner.try('GET', '/api/admin/credentials'))
      await note('updateSettings', owner.try('PATCH', '/api/admin/settings', { teamName: 'Acme Two' }))
      await note('finish', owner.try('PATCH', '/api/onboarding/welcome', { finish: true }))
      await note('revokeTeamLink', owner.try('DELETE', '/api/admin/team-link'))
      // Admin after the Welcome: every read, and the writes people make first (an invite, a member, a group)
      refused.push(...await walkAdminReads(owner))
      await note('createInvite', owner.try('POST', '/api/admin/invites', { role: 'member' }))
      const mia = await addMember(h, owner, { username: 'mia' })
      await note('updateUser', owner.try('PATCH', `/api/admin/users/${mia.id}`, { role: 'admin' }))
      // seven days later, a new sign-in on another device: still nothing outside Google data
      h.advance(8 * 24 * 3600_000)
      const later = h.client({ ip: '10.0.7.2' })
      await later.login('olga', OWNER_PW)
      refused.push(...await walkAdminReads(later))
      expect(refused).toEqual([])
      // an invited admin is not asked either
      const adam = await addMember(h, owner, { username: 'adam', role: 'admin', ip: '10.0.7.3' })
      expect(await walkAdminReads(adam.client)).toEqual([])
    } finally { await h.close() }
  })
})

describe('the team\'s Google data asks, and the factor is set up right there', () => {
  test('the first team Google connection: asked; the password sets up the authenticator; the same call then passes the step-up', async () => {
    const h = await harness('step-up-google-first', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      for (const [m, p] of [['POST', `${SHARES}/authorize`], ['GET', SHARES], ['POST', '/api/admin/google-apps/gmail/team/authorize'], ['DELETE', '/api/admin/google-apps/gmail/team']] as const) {
        expect(`${m} ${p} ${reason(await owner.try(m, p, m === 'POST' ? {} : undefined))}`).toBe(`${m} ${p} 403 step_up_required`)
      }
      // the first-time setup in the dialog: the password (trust on first use), then the code
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      const ok = await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      expect(ok.recoveryCodes).toHaveLength(10)
      expect((await owner.call('GET', '/api/me')).session.stepUp.verified).toBe(true)
      // the same calls now pass the gate (what they answer next is the Google code's own: not set up here)
      expect((await owner.try('GET', SHARES)).status).toBe(200)
      expect(asked(await owner.try('POST', `${SHARES}/authorize`, {}))).toBe(false)
      expect(asked(await owner.try('POST', '/api/admin/google-apps/gmail/team/authorize', {}))).toBe(false)
      // an admin is asked the same; a member gets the role refusal, never a step-up
      const adam = await addMember(h, owner, { username: 'adam', role: 'admin', ip: '10.0.8.2' })
      expect(reason(await adam.client.try('GET', SHARES))).toBe('403 step_up_required')
      const mia = await addMember(h, owner, { username: 'mia', ip: '10.0.8.3' })
      expect(reason(await mia.client.try('GET', SHARES))).toBe('403')
    } finally { await h.close() }
  })

  test('the handover ending a Drive shared with the team or the team\'s shared Gmail asks; one ending nothing of Google does not', async () => {
    const h = await harness('step-up-google-handover', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const mia = await addMember(h, owner, { username: 'mia', ip: '10.0.8.4' })
      const share = crypto.randomUUID()
      const r = await owner.try('POST', '/api/admin/transfer-ownership', { userId: mia.id, password: OWNER_PW, end: [{ kind: 'drive_share', id: share }] })
      expect(reason(r)).toBe('403 step_up_required')
      // the team's shared Gmail (a team connection with google_app): asks too; another team connection does not
      const at = new Date().toISOString()
      const gmail = crypto.randomUUID(), other = crypto.randomUUID()
      const row = h.ctx.db.query(`INSERT INTO integrations (id, scope, owner_user_id, created_by, kind, name, slug, url, auth, secret_enc, key_version, status, google_app, created_at, updated_at)
        VALUES (?, 'team', NULL, NULL, 'mcp', ?, ?, ?, 'oauth', 'x', 1, 'connected', ?, ?, ?)`)
      row.run(gmail, 'Gmail', 'gmail', 'https://gmail.invalid/mcp', 'gmail', at, at)
      row.run(other, 'Board', 'board', 'https://mcp.board.example/mcp', null, at, at)
      expect(reason(await owner.try('POST', '/api/admin/transfer-ownership', { userId: mia.id, password: OWNER_PW, end: [{ kind: 'team_connection', id: gmail }] }))).toBe('403 step_up_required')
      expect(h.ctx.db.query('SELECT secret_enc FROM integrations WHERE id = ?').get(gmail)).toEqual({ secret_enc: 'x' })
      expect(asked(await owner.try('POST', '/api/admin/transfer-ownership', { userId: mia.id, password: 'wrong password 1', end: [{ kind: 'team_connection', id: other }] }))).toBe(false)
      expect(asked(await owner.try('POST', '/api/admin/transfer-ownership', { userId: mia.id, password: 'wrong password 1', end: [] }))).toBe(false)
    } finally { await h.close() }
  })
})

describe('what does not count as the team\'s Google data', () => {
  test('a member\'s own Google (Drive, Gmail) and Google sign-in: nobody is asked for anything outside the team\'s Google data', async () => {
    const h = await harness('step-up-google-personal', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const mia = await addMember(h, owner, { username: 'mia', ip: '10.0.9.4' })
      // the member's own Google: their own endpoints never ask
      for (const [m, p] of [['GET', '/api/integrations/google-drive'], ['POST', '/api/integrations/google-drive/authorize'], ['GET', '/api/integrations/google-apps'], ['POST', '/api/integrations/google-apps/gmail/authorize']] as const) {
        expect(`${p} ${asked(await mia.client.try(m, p, m === 'POST' ? {} : undefined))}`).toBe(`${p} false`)
      }
      // a member's own connected Drive and Gmail (as their sign-ins leave them), and the owner's Google sign-in link
      const at = new Date().toISOString()
      h.ctx.db.query(`INSERT INTO drive_connections (id, user_id, config_key, account, scopes, secret_enc, key_version, status, version, expires_at, created_at, updated_at)
        VALUES (?, ?, 'k', '{}', 'https://www.googleapis.com/auth/drive.readonly', 'x', 1, 'connected', 1, ?, ?, ?)`).run(crypto.randomUUID(), mia.id, at, at, at)
      h.ctx.db.query(`INSERT INTO integrations (id, scope, owner_user_id, created_by, kind, name, slug, url, auth, secret_enc, key_version, status, google_app, created_at, updated_at)
        VALUES (?, 'personal', ?, ?, 'mcp', 'Gmail', 'gmail', 'https://gmail.invalid/mcp', 'oauth', 'x', 1, 'connected', 'gmail', ?, ?)`).run(crypto.randomUUID(), mia.id, mia.id, at, at)
      const olga = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
      const cols = (h.ctx.db.query('PRAGMA table_info(login_identities)').all() as { name: string; notnull: number; dflt_value: unknown }[])
      const vals: Record<string, unknown> = { user_id: olga, provider: 'google', subject: 'g-123', email: 'olga@example.com', created_at: at }
      const need = cols.filter((c) => c.notnull && c.dflt_value === null && !(c.name in vals))
      for (const c of need) vals[c.name] = c.name === 'id' ? crypto.randomUUID() : at
      const keys = Object.keys(vals).filter((k) => cols.some((c) => c.name === k))
      h.ctx.db.query(`INSERT INTO login_identities (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => vals[k] as string))
      const me = await owner.call('GET', '/api/me')
      expect(me.session.stepUp).toMatchObject({ verified: false, googleLinked: true })
      expect(await walkAdminReads(owner)).toEqual([])
      // the team's Google data still asks (the rule is the endpoint's, whatever is connected)
      expect(reason(await owner.try('GET', SHARES))).toBe('403 step_up_required')
    } finally { await h.close() }
  })
})

describe('AI providers are not Google data', () => {
  test('an owner with no factor connects, checks, renames and removes the team\'s Claude API key and subscription: never asked', async () => {
    const fake = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ ok: true }) })
    const up = `http://127.0.0.1:${fake.port}`
    const h = await harness('step-up-google-ai', { engine: { authMode: 'managed', modelUpstreams: { anthropic: up, openai: up + '/v1' } } as never }, { mfa: 'default' })
    try {
      h.ctx.engineConfig.claudeBin = process.execPath
      const owner = await withOwner(h)
      expect((await owner.call('GET', '/api/me')).session.stepUp).toMatchObject({ verified: false, methods: { totp: false, google: false } })
      const key: SealingKey = await owner.call('GET', '/api/credentials/sealing-key')
      const results: string[] = []
      const step = async (what: string, r: Promise<{ status: number; body?: any }>) => { const x = await r; results.push(`${what} ${reason(x)}`); return x }
      // the team's API key (the Welcome's AI step and Admin › AI providers make the same call)
      const api = await step('createCredential api key', owner.try('POST', '/api/admin/credentials', { kind: 'anthropic-api-key', label: 'Team key', sealed: await sealSecret(key, 'sk-ant-api03-' + 'w'.repeat(30) + 'stepup', 'credential.create') }))
      expect(api.status).toBe(201)
      await step('checkCredential', owner.try('POST', `/api/admin/credentials/${api.body.id}/check`))
      await step('updateCredential', owner.try('PATCH', `/api/admin/credentials/${api.body.id}`, { label: 'Team key two' }))
      // a shared subscription, after the owner turns sharing on
      await step('updateCredentialSettings', owner.try('PATCH', '/api/admin/credential-settings', { sharedSubscriptions: true, acknowledgedSharedSubscriptionRisk: true }))
      const sub = await step('createCredential subscription', owner.try('POST', '/api/admin/credentials', { kind: 'anthropic-oauth', label: 'Team Max', sealed: await sealSecret(key, 'sk-ant-oat01-' + 'q'.repeat(30) + 'stepup', 'credential.create'), acknowledgedPlanNotice: true }))
      // a ChatGPT or Claude sign-in for the team (its start: the device code or setup-token flow)
      await step('startCredentialLogin', owner.try('POST', '/api/admin/credential-logins', { kind: 'chatgpt', label: 'Team ChatGPT', assignments: [], priority: 0 }))
      if (sub.body?.id) await step('deleteCredential subscription', owner.try('DELETE', `/api/admin/credentials/${sub.body.id}`))
      await step('deleteCredential api key', owner.try('DELETE', `/api/admin/credentials/${api.body.id}`))
      expect(results.filter((r) => r.endsWith('step_up_required'))).toEqual([])
      expect(results.filter((r) => / 403/.test(r))).toEqual([])
    } finally { await h.close(); fake.stop(true) }
  })
})
