// The review of the admin step-up's QA fixes (fix/admin-step-up-qa; docs/decisions/20261205-admin-step-up-mfa.md "The
// Welcome's window"): what an owner's sign-in that has not confirmed it's them may do through the Welcome.
//   B1/B2: the end screen's hour of setup reads needs every condition of the setup window (owner, no method, a team
//          under 7 days old); the owner's own Welcome writes never finish it, reopen it after a ✕, or make a row;
//   S1: in the window a group change is only adding people to the Welcome's own team group;
//   S2: the team link: add only the Welcome's group, a skill the Welcome shared, turn off only a link made since it started;
//   S3: the team's first AI connection only, default assignment and priority; a check only of one made in the window; a
//       sign-in stopped only if the caller's own; the AI step's ways come with GET /api/me/ai-access;
//   nit: getWelcome under 'own' is the owner's; an admin who has not confirmed gets no progress.
// The Welcome's own flow (steps put off, the last one finishes it, the end screen reads) still passes.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { WELCOME_KEY } from '../../server/src/onboarding/welcome-open'
import { harness, OWNER_PW, withOwner, type Client, type Harness } from './a-lib'

setDefaultTimeout(60_000)
const DAY = 24 * 3600_000
const forbidden = (r: { status: number; body?: any }) => `${r.status} ${r.body?.error?.params?.reason ?? ''}`
const welcome = (h: Harness, v: Record<string, unknown> | null) => {
  if (v === null) h.ctx.db.query('DELETE FROM settings WHERE key = ?').run(WELCOME_KEY)
  else h.ctx.db.query('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(WELCOME_KEY, JSON.stringify(v))
}
const row = (h: Harness) => { const r = h.ctx.db.query('SELECT value FROM settings WHERE key = ?').get(WELCOME_KEY) as { value: string } | null; return r ? JSON.parse(r.value) : null }
const at = (h: Harness, ms: number) => new Date(h.auth.now() + ms).toISOString()
const sid = async (c: Client) => (await c.call('GET', '/api/me')).session.id as string
/** run `fn` with the owner's sign-in confirmed (mfa_at), then take it back */
async function confirmed<T>(h: Harness, c: Client, fn: () => Promise<T>): Promise<T> {
  const id = await sid(c)
  h.ctx.db.query('UPDATE sessions SET mfa_at = ? WHERE id = ?').run(new Date(h.auth.now()).toISOString(), id)
  try { return await fn() } finally { h.ctx.db.query('UPDATE sessions SET mfa_at = NULL WHERE id = ?').run(id) }
}
const open = (h: Harness, o: Record<string, unknown> = {}) => ({ startedAt: at(h, -60_000), steps: { profile: 'skipped', result: null, skills: 'skipped', files: 'skipped', tools: 'skipped', invite: null }, ...o })

describe('B1/B2: the end screen\'s hour and the owner\'s own writes', () => {
  test('an old team (over 7 days): finishing, a finishing step, reopening after a ✕ and a new row are refused; the hour never opens', async () => {
    const h = await harness('step-up-scope-b1-old', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      welcome(h, open(h))
      h.advance(8 * DAY)
      // the attack: finish it with the password alone, then read the setup status
      expect(forbidden(await owner.try('PATCH', '/api/onboarding/welcome', { finish: true }))).toBe('403 step_up_required')
      expect(forbidden(await owner.try('PATCH', '/api/onboarding/welcome', { step: { id: 'invite', state: 'skipped' } }))).toBe('403 step_up_required')
      expect(row(h).finishedAt).toBeUndefined()
      // a finished row of an old team (finished by itself just now): the hour does not open
      welcome(h, open(h, { finishedAt: at(h, -60_000) }))
      expect(forbidden(await owner.try('GET', '/api/admin/team-link'))).toBe('403 step_up_required')
      expect(forbidden(await owner.try('GET', '/api/admin/users'))).toBe('403 step_up_required')
      // B2: a ✕ is the owner's own; taking it back reopens nothing
      welcome(h, open(h))
      expect((await owner.try('PATCH', '/api/onboarding/welcome', { dismissed: true })).status).toBe(200)
      expect(forbidden(await owner.try('PATCH', '/api/onboarding/welcome', { dismissed: false }))).toBe('403 step_up_required')
      expect(row(h).dismissedAt).toBeTruthy()
      // the own progress still writes (a step that does not finish it, the website, the end screen seen)
      welcome(h, open(h, { steps: { profile: null, result: null, skills: null, files: null, tools: null, invite: null } }))
      expect((await owner.try('PATCH', '/api/onboarding/welcome', { step: { id: 'profile', state: 'skipped' } })).status).toBe(200)
      expect((await owner.try('PATCH', '/api/onboarding/welcome', { site: 'https://acme.example' })).status).toBe(200)
      // no row: an own write never makes one
      welcome(h, null)
      expect(forbidden(await owner.try('PATCH', '/api/onboarding/welcome', {}))).toBe('403 step_up_required')
      expect(row(h)).toBeNull()
      // a confirmed sign-in may do all of it
      await confirmed(h, owner, async () => {
        expect((await owner.try('PATCH', '/api/onboarding/welcome', {})).status).toBe(200)
        expect((await owner.try('PATCH', '/api/onboarding/welcome', { finish: true })).status).toBe(200)
      })
    } finally { await h.close() }
  })

  test('an owner who has a method (not confirmed on this sign-in): no window, so no finishing and no hour', async () => {
    const h = await harness('step-up-scope-b1-method', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      welcome(h, open(h))
      h.ctx.db.query("UPDATE users SET google_mfa_seen_at = ? WHERE username = 'olga'").run(new Date().toISOString())
      expect(forbidden(await owner.try('PATCH', '/api/onboarding/welcome', { finish: true }))).toBe('403 step_up_required')
      welcome(h, open(h, { finishedAt: at(h, -60_000) }))
      expect(forbidden(await owner.try('GET', '/api/admin/team-link'))).toBe('403 step_up_required')
    } finally { await h.close() }
  })

  test('the Welcome\'s own flow: in the window the last step finishes it, the end screen reads for the hour, then the mark closes it', async () => {
    const h = await harness('step-up-scope-b1-flow', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      welcome(h, open(h))
      const done = await owner.call('PATCH', '/api/onboarding/welcome', { step: { id: 'invite', state: 'skipped' } })
      expect(done.progress.finishedAt).toBeTruthy()
      for (const p of ['/api/admin/team-link', '/api/admin/integrations', '/api/admin/slack', '/api/admin/settings']) expect(`${p} ${(await owner.try('GET', p)).status}`).toBe(`${p} 200`)
      expect((await owner.try('PATCH', '/api/onboarding/welcome', { doneShown: true })).status).toBe(200)
      expect(forbidden(await owner.try('GET', '/api/admin/team-link'))).toBe('403 step_up_required')
    } finally { await h.close() }
  })

  test('getWelcome: the owner\'s; an admin who has not confirmed gets no progress', async () => {
    const h = await harness('step-up-scope-get-welcome', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      welcome(h, open(h))
      expect((await owner.call('GET', '/api/onboarding/welcome')).progress).toBeTruthy()
      h.ctx.db.query("UPDATE users SET role = 'admin' WHERE username = 'olga'").run()
      expect((await owner.call('GET', '/api/onboarding/welcome')).progress).toBeNull()
      await confirmed(h, owner, async () => expect((await owner.call('GET', '/api/onboarding/welcome')).progress).toBeTruthy())
    } finally { await h.close() }
  })
})

describe('S1/S2: groups and the team link in the window', () => {
  async function team(name: string) {
    const h = await harness(name, {}, { mfa: 'default' })
    const owner = await withOwner(h)
    const ids = await confirmed(h, owner, async () => {
      const g = await owner.call('POST', '/api/admin/groups', { name: 'Acme', memberIds: [] })
      const other = await owner.call('POST', '/api/admin/groups', { name: 'Finance', memberIds: [] })
      const m1 = await owner.call('POST', '/api/admin/users', { username: 'mia', name: 'Mia', role: 'member', groupIds: [g.id] })
      const m2 = await owner.call('POST', '/api/admin/users', { username: 'ben', name: 'Ben', role: 'member', groupIds: [] })
      return { team: g.id, other: other.id, mia: m1.user.id, ben: m2.user.id }
    })
    welcome(h, open(h, { teamGroup: { id: ids.team, name: 'Acme', folder: 'groups/Acme', notesFolder: 'groups/Acme/notes' }, shared: { skills: [{ path: 'skills/hello/SKILL.md', title: 'Hello' }] } }))
    return { h, owner, ...ids }
  }

  test('S1: only adding people to the Welcome\'s own group; removing, renaming or another group asks', async () => {
    const { h, owner, team: g, other, mia, ben } = await team('step-up-scope-s1')
    try {
      expect((await owner.try('PATCH', `/api/admin/groups/${g}`, { memberIds: [mia, ben] })).status).toBe(200)
      expect(forbidden(await owner.try('PATCH', `/api/admin/groups/${g}`, { memberIds: [ben] }))).toBe('403 step_up_required')
      expect(forbidden(await owner.try('PATCH', `/api/admin/groups/${g}`, { name: 'Other' }))).toBe('403 step_up_required')
      expect(forbidden(await owner.try('PATCH', `/api/admin/groups/${g}`, { memberIds: [mia, ben], description: 'x' }))).toBe('403 step_up_required')
      expect(forbidden(await owner.try('PATCH', `/api/admin/groups/${other}`, { memberIds: [mia] }))).toBe('403 step_up_required')
      await confirmed(h, owner, async () => expect((await owner.try('PATCH', `/api/admin/groups/${other}`, { memberIds: [mia] })).status).toBe(200))
    } finally { await h.close() }
  })

  test('S2: the team link: the Welcome\'s group and shared skills only, no replacing; turning off only a link made since it started', async () => {
    const { h, owner, team: g, other } = await team('step-up-scope-s2')
    try {
      expect((await owner.try('POST', '/api/admin/team-link', {})).status).toBe(201)
      expect((await owner.try('PATCH', '/api/admin/team-link', { addGroupIds: [g] })).status).toBe(200)
      expect(forbidden(await owner.try('PATCH', '/api/admin/team-link', { addGroupIds: [other] }))).toBe('403 step_up_required')
      expect(forbidden(await owner.try('PATCH', '/api/admin/team-link', { groupIds: [g] }))).toBe('403 step_up_required')
      expect(forbidden(await owner.try('PATCH', '/api/admin/team-link', { skillPath: 'skills/payroll/SKILL.md' }))).toBe('403 step_up_required')
      // a link made since the Welcome started: turned off
      expect([200, 204]).toContain((await owner.try('DELETE', '/api/admin/team-link')).status)
      // a link older than the Welcome: asks
      expect((await owner.try('POST', '/api/admin/team-link', {})).status).toBe(201)
      h.ctx.db.query('UPDATE team_links SET created_at = ? WHERE revoked_at IS NULL').run(at(h, -3600_000))
      expect(forbidden(await owner.try('DELETE', '/api/admin/team-link'))).toBe('403 step_up_required')
    } finally { await h.close() }
  })
})

describe('S3: the team AI connection in the window', () => {
  const login = { kind: 'chatgpt', label: 'ChatGPT', acknowledgedPlanNotice: true }
  const insertTeamConnection = (h: Harness, o: { by?: string | null; at?: string } = {}) => {
    const id = crypto.randomUUID()
    h.ctx.db.query("INSERT INTO engine_credentials (id, kind, label, owner_user_id, secret_enc, fingerprint, created_by, created_at) VALUES (?, 'anthropic-api-key', 'Key', NULL, 'x', ?, ?, ?)").run(id, id.slice(0, 16), o.by ?? null, o.at ?? new Date(h.auth.now()).toISOString())
    return id
  }

  test('not the first connection, other assignments or priority, a reconnect: asks; the AI step\'s ways come without an admin read', async () => {
    const h = await harness('step-up-scope-s3', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      welcome(h, open(h))
      const uid = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
      expect(forbidden(await owner.try('POST', '/api/admin/credential-logins', { ...login, priority: 5 }))).toBe('403 step_up_required')
      expect(forbidden(await owner.try('POST', '/api/admin/credential-logins', { ...login, assignments: [{ subjectType: 'user', subjectId: uid }] }))).toBe('403 step_up_required')
      expect(forbidden(await owner.try('POST', '/api/admin/credential-logins', { ...login, reconnectId: '01900000-0000-7000-8000-000000000001' }))).toBe('403 step_up_required')
      // listCredentials is no setup endpoint any more; the ways come with the person's AI access
      expect(forbidden(await owner.try('GET', '/api/admin/credentials'))).toBe('403 step_up_required')
      const access = await owner.call('GET', '/api/me/ai-access')
      expect(Array.isArray(access.teamWays.allowedKinds)).toBe(true)
      expect(typeof access.teamWays.sharedSubscriptions).toBe('boolean')
      // a check: only the team's only connection, made by this owner (exempt-ai, docs/decisions/20261213-admin-mfa-passkey-sms.md)
      const old = insertTeamConnection(h, { by: uid, at: at(h, -3600_000) })
      expect(forbidden(await owner.try('POST', `/api/admin/credentials/${old}/check`))).not.toBe('403 step_up_required')
      const others = insertTeamConnection(h, { by: null })
      expect(forbidden(await owner.try('POST', `/api/admin/credentials/${old}/check`))).toBe('403 step_up_required')
      expect(forbidden(await owner.try('POST', `/api/admin/credentials/${others}/check`))).toBe('403 step_up_required')
      // the team has a connection now: no second one through the window
      expect(forbidden(await owner.try('POST', '/api/admin/credential-logins', login))).toBe('403 step_up_required')
      expect(forbidden(await owner.try('POST', '/api/admin/credential-logins/00000000000000000000000000000000/code', { sealed: { v: 1 } }))).toMatch(/^4/)
    } finally { await h.close() }
  })

  test('exempt-ai for every owner and admin, outside the Welcome too: the first connection and a same-account ChatGPT sign-in again; no Claude reconnect, no second connection, no other settings', async () => {
    const h = await harness('step-up-scope-exempt-ai', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      welcome(h, null) // no Welcome window at all
      const asked = (r: { status: number; body?: any }) => r.status === 403 && r.body?.error?.params?.reason === 'step_up_required'
      // the first connection: never asked (a fake provider may refuse it later for other reasons)
      expect(asked(await owner.try('PATCH', '/api/admin/credential-settings', { sharedSubscriptions: true, acknowledgedSharedSubscriptionRisk: true }))).toBe(false)
      expect(asked(await owner.try('PATCH', '/api/admin/credential-settings', { memberOwn: true }))).toBe(true)
      expect(asked(await owner.try('POST', '/api/admin/credential-logins', login))).toBe(false)
      // the team has a ChatGPT connection now
      const gpt = Bun.randomUUIDv7()
      h.ctx.db.query("INSERT INTO engine_credentials (id, kind, label, owner_user_id, secret_enc, fingerprint, created_by, created_at) VALUES (?, 'chatgpt', 'GPT', NULL, 'x', ?, NULL, ?)").run(gpt, gpt.slice(0, 16), new Date(h.auth.now()).toISOString())
      const claude = Bun.randomUUIDv7()
      h.ctx.db.query("INSERT INTO engine_credentials (id, kind, label, owner_user_id, secret_enc, fingerprint, created_by, created_at) VALUES (?, 'anthropic-oauth', 'Claude', NULL, 'x', ?, NULL, ?)").run(claude, claude.slice(0, 16), new Date(h.auth.now()).toISOString())
      const again = await owner.try('POST', '/api/admin/credential-logins', { ...login, reconnectId: gpt })
      expect(again.status === 400 ? again.body : 'not a validation error').toBe('not a validation error')
      expect(asked(again)).toBe(false)
      // a Claude sign-in again could swap the account (its token names none): asks
      expect(asked(await owner.try('POST', '/api/admin/credential-logins', { ...login, kind: 'anthropic-oauth', reconnectId: claude }))).toBe(true)
      expect(asked(await owner.try('POST', '/api/admin/credential-logins', login))).toBe(true)
      expect(asked(await owner.try('PATCH', '/api/admin/credential-settings', { sharedSubscriptions: true, acknowledgedSharedSubscriptionRisk: true }))).toBe(true)
      // the rest of AI connections asks as any admin work does
      expect(asked(await owner.try('GET', '/api/admin/credentials'))).toBe(true)
      expect(asked(await owner.try('DELETE', `/api/admin/credentials/${gpt}`))).toBe(true)
    } finally { await h.close() }
  })

  test('a member\'s AI access carries no team ways', async () => {
    const h = await harness('step-up-scope-s3-member', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const m = await confirmed(h, owner, async () => owner.call('POST', '/api/admin/users', { username: 'mia', name: 'Mia', role: 'member', groupIds: [] }))
      const c = h.client({ ip: '10.0.0.9' })
      await c.login('mia', m.temporaryPassword)
      await c.call('POST', '/api/auth/password', { currentPassword: m.temporaryPassword, newPassword: 'mia river stone 7' })
      expect((await c.call('GET', '/api/me/ai-access')).teamWays).toBeUndefined()
      void OWNER_PW
    } finally { await h.close() }
  })
})
