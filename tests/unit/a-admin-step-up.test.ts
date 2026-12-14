// The admin step-up (docs/decisions/20261205-admin-step-up-mfa.md, plan docs/AGENTS/plan/20261205-0035-admin-step-up-mfa.md
// "Tests (review 12)" and "Review 2"; server/src/auth/mfa.ts, auth/step-up.ts, auth/step-up-off.ts, auth/manage-context.ts,
// http/route.ts enforceAuth). Signing in never asks; an owner's or admin's sign-in passes a step-up before the
// administrative interface answers it (403 params.reason step_up_required); members are never asked.
//   - the contract table: every admin and owner endpoint refuses without a step-up, except the member-view reads and
//     the Welcome's setup endpoints while the Welcome is open (a pinned list);
//   - end to end: enrolment, recovery codes, trusted devices (a fixed 30 days from the check), new devices asked, revokes;
//   - wrong codes lock the step-up (one sign-in, one person), never the sign-in; the owners are told;
//   - Google's own 2-Step Verification (amr "mfa" with auth_time) at sign-in;
//   - the setup window, the member view, the self-hosted off switch, in-process management.
// The mechanisms underneath (TOTP, recovery hashing, code limits per network, device binding, CLI reset) are in
// a-admin-mfa*.test.ts, a-r2-auth*.test.ts and a-reaudit-1203-mfa.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { listEndpoints } from '@mycel/shared/api'
import { enforceAuth } from '../../server/src/http/route'
import { HttpError } from '../../server/src/http/errors'
import { base32Decode, expireCarriedStepUps, mfaOff, mfaOnForTests, revokeStepUp, sessionCanManage, stepOf, STEP_UP_PERSON_TRIES, totpAt, TRUSTED_DEVICE_MS, TRUSTED_DEVICE_RENEW_MS } from '../../server/src/auth/mfa'
import { isManager } from '../../server/src/policy/access'
import { ADMIN_STEP_UP_DEFAULTS_LIVE, setStepUpDefaultsLiveForTests, stepUpOffHonoured, stepUpOffNotice, stepUpOffNotice as offNotice, stepUpOnAsked, stepUpServerState, trinaBrokerReason } from '../../server/src/auth/step-up-off'
import { selfInstalledDefault } from '../../server/src/integrations/google-drive/broker'
import { GOOGLE_ID_TOKEN_CLAIMS, googleClaims, googleMfa, REAUTH_SIGN_IN_MAX_MS } from '../../server/src/auth/google-login'
import { GOOGLE_MFA_SIGN_IN_MAX_MS } from '../../server/src/auth/mfa'
import { WELCOME_KEY } from '../../server/src/onboarding/welcome-open'
import { googleDriveOf } from '../../server/src/integrations/google-drive/oauth'
import { RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { challenge } from '../../server/src/connectors/remote-mcp/policy'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { addMember, harness, OWNER_PW, withOwner, type Client, type Harness } from './a-lib'

setDefaultTimeout(60_000)
const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))
const wrongCode = (secret: string, ms: number, n = 0) => {
  const ok = new Set([-1, 0, 1].map((d) => totpAt(base32Decode(secret), stepOf(ms) + d)))
  for (let i = n; ; i++) { const c = String(i % 1_000_000).padStart(6, '0'); if (!ok.has(c)) return c }
}
const DAY = 24 * 3600_000
/** admin endpoints that are neither setup nor member-view: they always need the step-up */
const ADMIN = '/api/admin/audit'
const ADMIN2 = '/api/admin/invites'
const userIdOf = (h: Harness, username: string) => (h.ctx.db.query('SELECT id FROM users WHERE username = ?').get(username) as { id: string }).id
const welcome = (h: Harness, v: Record<string, unknown> | null) => {
  if (v === null) h.ctx.db.query('DELETE FROM settings WHERE key = ?').run(WELCOME_KEY)
  else h.ctx.db.query('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(WELCOME_KEY, JSON.stringify(v))
}
/** the owner's enrolment from their sign-in (the first method: the password): the secret, their codes */
async function enrol(h: Harness, c: Client, password: string, o: { trustDevice?: boolean } = {}): Promise<{ secret: string; recovery: string[] }> {
  const e = await c.call('POST', '/api/me/mfa/enrol', { password })
  const r = await c.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()), ...(o.trustDevice === false ? { trustDevice: false } : {}) })
  return { secret: e.secret, recovery: r.recoveryCodes }
}

// ---------------- the contract table ----------------
type Role = 'owner' | 'admin' | 'member'
const fakeAuth = (role: Role, stepUpNeeded: boolean) => ({ user: { id: 'x', username: 'x', name: 'X', role, locale: 'en', mustChangePassword: false }, session: { id: 's', client: 'web', expiresAt: '', ...(stepUpNeeded ? { stepUpNeeded: true } : {}) }, via: 'cookie' }) as any
const verdict = (ep: Parameters<typeof enforceAuth>[0], role: Role, stepUpNeeded: boolean, setupOpen: boolean, doneOpen = false): string => {
  try { enforceAuth(ep, fakeAuth(role, stepUpNeeded), { setupOpen: () => setupOpen, doneOpen: () => doneOpen }); return 'ok' } catch (e) {
    return e instanceof HttpError ? `${e.code}${e.extra.params?.reason ? ` ${e.extra.params.reason}` : ''}` : String(e)
  }
}
/** The Welcome's setup endpoints: an unverified owner or admin reaches them only while the Welcome is open. A new one is
 * a reviewed choice (plan "Review 2" finding 1): add it here with the reason in its contract entry. */
const SETUP_PINNED = ['applyOrganize', 'createSkillShare', 'createTeamIntegration', 'createTeamLink', 'deleteTeamIcon', 'driveAdminStatus', 'getProfileDraft', 'getSkillDraft', 'getTeamGoal', 'getTeamLink', 'googleAppsAdminStatus', 'listFolders', 'listTeamIntegrations', 'listUsers', 'organizeStatus', 'rankTeamFiles', 'saveCompanyProfile', 'saveSkillDraft', 'setSkillShareTarget', 'settings', 'setupWelcomeTeam', 'startFormSkillDraft', 'startOrganize', 'startProfileDraft', 'startSkillDraft', 'startSkillMerge', 'teamFilesLanded', 'teamIconSiteRun', 'updateSettings', 'welcomeBrand',
  // the QA of phase 1 (2026-12-05), from a grep of every call the onboarding screens make:
  // the tools step and the end screen read the Slack connector's state
  'slackAdmin',
  // the company card's brand preview (CompanyCard.tsx, added after 0.39.0 while the step-up was off)
  'welcomeBrandPreview', 'welcomeBrandPicture',
  // the skills step installs from our own catalog (SkillsStep.tsx → PackRows.tsx); it never overwrites a skill the team
  // has (status 'taken'), and the owner's 12-13 rule (nothing asked in the Welcome) replaces "installs are never setup"
  'installSkillPack',
  // the invite step's team link (TeamLinkPanel.tsx): its groups and skill, turning it off
  'updateTeamLink', 'revokeTeamLink',
  // the team files step adds the people who should see the files to the team's group (TeamFilesStep.tsx)
  'updateGroup']
const MEMBER_VIEW_PINNED = ['listGroups', 'listSkillChanges', 'listSkillPacks', 'officeUpdateStatus']
/** The owner's own Welcome state: never asks (its handler refuses only `landing` without a step-up outside the window) */
const OWN_PINNED = ['getWelcome', 'updateWelcome']
/** Connecting the team's AI (docs/decisions/20261213-admin-mfa-passkey-sms.md): never asks; the handlers allow only the
 * first connection or a same-account sign-in again (routes/credentials.ts), and the AI step's shared-subscription switch */
const EXEMPT_AI_PINNED = ['createCredential', 'checkCredential', 'startCredentialLogin', 'getCredentialLogin', 'submitCredentialLoginCode', 'cancelCredentialLogin', 'updateCredentialSettings']

describe('the contract table (enforceAuth)', () => {
  const all = listEndpoints()
  const managing = all.filter(({ ep }) => ep.auth === 'admin' || ep.auth === 'admin-reauth' || ep.auth === 'owner' || ep.auth === 'owner-reauth')

  test('every admin and owner endpoint refuses an owner\'s sign-in without a step-up (403 step_up_required), except member-view and, while the Welcome is open, setup', () => {
    expect(managing.length).toBeGreaterThan(100)
    for (const { name, ep } of managing) {
      const always = ep.stepUp === 'member-view' || ep.stepUp === 'own' || ep.stepUp === 'exempt-ai'
      const shut = always ? 'ok' : 'forbidden step_up_required'
      const open = always || ep.stepUp === 'setup' ? 'ok' : 'forbidden step_up_required'
      // the end screen right after the Welcome: the setup READS only, never a write
      const done = always || (ep.stepUp === 'setup' && ep.method === 'GET') ? 'ok' : 'forbidden step_up_required'
      expect(`${name} ${verdict(ep, 'owner', true, false)}`).toBe(`${name} ${shut}`)
      expect(`${name} ${verdict(ep, 'owner', true, true)}`).toBe(`${name} ${open}`)
      expect(`${name} done ${verdict(ep, 'owner', true, false, true)}`).toBe(`${name} done ${done}`)
      // a stepped-up owner passes every one, Welcome or not
      expect(`${name} ${verdict(ep, 'owner', false, false)}`).toBe(`${name} ok`)
      // an admin: the same for the admin ones; the owner ones are refused for the role first
      const adminShut = ep.auth.startsWith('owner') ? 'forbidden' : shut
      expect(`${name} ${verdict(ep, 'admin', true, false)}`).toBe(`${name} ${adminShut}`)
      expect(`${name} ${verdict(ep, 'admin', false, false)}`).toBe(`${name} ${ep.auth.startsWith('owner') ? 'forbidden' : 'ok'}`)
      // a member: refused for the role, as always (never a step-up reason)
      expect(`${name} ${verdict(ep, 'member', false, false)}`).toBe(`${name} forbidden`)
    }
  })

  test('user-level and public endpoints are untouched by the step-up', () => {
    for (const { name, ep } of all.filter(({ ep }) => ep.auth === 'user' || ep.auth === 'public')) {
      expect(`${name} ${verdict(ep, 'owner', true, false)}`).toBe(`${name} ok`)
      expect(`${name} ${verdict(ep, 'member', false, false)}`).toBe(`${name} ok`)
      // the stepUp mark means nothing on them: none carries one
      expect(`${name} ${ep.stepUp ?? '-'}`).toBe(`${name} -`)
    }
  })

  test('the setup, member-view, own and exempt-ai lists are pinned', () => {
    expect(managing.filter(({ ep }) => ep.stepUp === 'setup').map(({ name }) => name as string).sort()).toEqual([...SETUP_PINNED].sort())
    expect(managing.filter(({ ep }) => ep.stepUp === 'member-view').map(({ name }) => name as string).sort()).toEqual([...MEMBER_VIEW_PINNED].sort())
    expect(managing.filter(({ ep }) => ep.stepUp === 'own').map(({ name }) => name as string).sort()).toEqual([...OWN_PINNED].sort())
    expect(managing.filter(({ ep }) => ep.stepUp === 'exempt-ai').map(({ name }) => name as string).sort()).toEqual([...EXEMPT_AI_PINNED].sort())
  })
})

// ---------------- end to end ----------------
describe('end to end: sign-in, enrolment, trusted devices', () => {
  let h: Harness
  let owner: Client
  let secret = ''
  let recovery: string[] = []
  const now = () => h.auth.now()
  beforeAll(async () => {
    h = await harness('step-up-e2e', {}, { mfa: 'default' })
    owner = await withOwner(h)
    welcome(h, { finishedAt: new Date().toISOString(), doneShownAt: new Date().toISOString() })
  })
  afterAll(() => h.close())

  test('the owner signs in with no code; the app works; the administrative interface asks', async () => {
    const c = h.client({ ip: '10.0.0.7' })
    const login = await c.login('olga', OWNER_PW)
    // nothing about a code in the sign-in itself
    expect(login.me.session.stepUp).toMatchObject({ verified: false })
    expect((await c.call('GET', '/api/me')).session.stepUp).toEqual({ verified: false, methods: { totp: false, google: false, sms: false, passkey: false }, googleLinked: false, recoveryLeft: 0, sms: null, smsAvailable: false })
    for (const p of ['/api/chats', '/api/projects', '/api/me/mfa/trusted-devices']) expect(`${p} ${(await c.try('GET', p)).status}`).toBe(`${p} 200`)
    for (const p of [ADMIN, ADMIN2, '/api/admin/users']) {
      const r = await c.try('GET', p)
      expect(`${p} ${r.status} ${r.body?.error?.params?.reason}`).toBe(`${p} 403 step_up_required`)
    }
  })

  test('enrolment (the password the first time) steps the sign-in up, makes recovery codes and trusts the device', async () => {
    const r = await owner.try('POST', '/api/me/mfa/enrol')
    expect(r.body.error.params).toEqual({ reason: 'reauth_required' })
    const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
    secret = e.secret
    const confirm = await owner.raw('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(secret, now()) })
    expect(confirm.status).toBe(200)
    recovery = ((await confirm.json()) as { recoveryCodes: string[] }).recoveryCodes
    expect(recovery).toHaveLength(10)
    expect(confirm.headers.getSetCookie().some((x) => /^mycel-dev-mfa_device=[A-Za-z0-9_-]{43}; .*Max-Age=2592000/.test(x))).toBe(true)
    expect(owner.device).toBeTruthy()
    expect((await owner.call('GET', '/api/me')).session.stepUp).toEqual({ verified: true, methods: { totp: true, google: false, sms: false, passkey: false }, googleLinked: false, recoveryLeft: 10, sms: null, smsAvailable: false })
    expect((await owner.try('GET', ADMIN)).status).toBe(200)
    // a second authenticator: refused
    expect((await owner.try('POST', '/api/me/mfa/enrol', { password: OWNER_PW })).status).toBe(409)
  })

  test('a new sign-in carrying the device cookie is stepped up at its first request; a new device is asked', async () => {
    const same = h.client({ ip: '10.0.0.7' })
    same.device = owner.device
    await same.login('olga', OWNER_PW)
    expect((await same.try('GET', ADMIN)).status).toBe(200)
    expect((await same.call('GET', '/api/me')).session.stepUp.verified).toBe(true)
    const fresh = h.client({ ip: '10.0.0.8' })
    await fresh.login('olga', OWNER_PW)
    expect((await fresh.try('GET', ADMIN)).body.error.params).toEqual({ reason: 'step_up_required' })
    h.advance(30_000)
    await fresh.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, now()) })
    expect((await fresh.try('GET', ADMIN)).status).toBe(200)
  })

  test('a recovery code steps up but sets no device cookie', async () => {
    const c = h.client({ ip: '10.0.0.9' })
    await c.login('olga', OWNER_PW)
    const res = await c.raw('POST', '/api/me/mfa/verify', { code: recovery[0] })
    expect(res.status).toBe(200)
    expect(res.headers.getSetCookie().some((x) => x.includes('mfa_device='))).toBe(false)
    expect(c.device).toBeNull()
    expect((await c.try('GET', ADMIN)).status).toBe(200)
  })

  test('changing methods with one already: from a sign-in without a step-up, 403 step_up_required (also with the password)', async () => {
    // a Google-only person has a method too (Google vouched with amr): an admin with Google linked and seen
    const adam = await addMember(h, owner, { username: 'adam', role: 'admin', ip: '10.0.0.20' })
    h.ctx.db.query("INSERT INTO login_identities (user_id, provider, subject, email, linked_at) VALUES (?, 'google', 'g-adam', 'adam@acme.test', ?)").run(adam.id, new Date(now()).toISOString())
    // linked, no method yet (Google never vouched): the authenticator path is open behind the password (trust on first
    // use, never a dead end); only asked here, not finished
    expect((await adam.client.try('POST', '/api/me/mfa/enrol')).body.error.params).toEqual({ reason: 'reauth_required' })
    h.ctx.db.query('UPDATE users SET google_mfa_seen_at = ? WHERE id = ?').run(new Date(now()).toISOString(), adam.id)
    expect((await adam.client.call('GET', '/api/me')).session.stepUp).toMatchObject({ verified: false, methods: { totp: false, google: true }, googleLinked: true })
    const r = await adam.client.try('POST', '/api/me/mfa/enrol', { password: adam.password })
    expect(r.status).toBe(403)
    expect(r.body.error.params).toEqual({ reason: 'step_up_required' })
    // new recovery codes and removing the authenticator are admin endpoints: the same refusal
    expect((await adam.client.try('POST', '/api/me/mfa/recovery-codes')).body.error.params).toEqual({ reason: 'step_up_required' })
    expect((await adam.client.try('DELETE', '/api/me/mfa/totp')).body.error.params).toEqual({ reason: 'step_up_required' })
    // stepped up by a check (as Google's sign-in would): starts without the password
    const sid = h.ctx.db.query('SELECT id FROM sessions WHERE user_id = ? AND connector = 0 ORDER BY created_at DESC LIMIT 1').get(adam.id) as { id: string }
    h.ctx.db.query('UPDATE sessions SET mfa_at = ?, mfa_checked_at = ? WHERE id = ?').run(new Date(now()).toISOString(), new Date(now()).toISOString(), sid.id)
    expect((await adam.client.try('POST', '/api/me/mfa/enrol', {})).status).toBe(200)
  })
})

describe('trusted devices: a fixed 30 days', () => {
  let h: Harness
  let secret = ''
  const expiresOf = (h: Harness) => (h.ctx.db.query('SELECT expires_at, last_used_at FROM mfa_trusted_devices ORDER BY created_at DESC LIMIT 1').get() as { expires_at: string; last_used_at: string | null })
  beforeAll(async () => {
    h = await harness('step-up-sliding', {}, { mfa: 'default' })
    const owner = await withOwner(h)
    secret = (await enrol(h, owner, OWNER_PW, { trustDevice: false })).secret
  })
  afterAll(() => h.close())
  const trusted = async (ip: string) => {
    h.advance(30_000)
    const c = h.client({ ip })
    await c.login('olga', OWNER_PW)
    await c.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })
    expect(c.device).toBeTruthy()
    return c
  }
  const onDevice = async (device: string | null, ip = '10.0.1.9') => {
    const c = h.client({ ip })
    c.device = device
    await c.login('olga', OWNER_PW)
    return { c, verified: (await c.call('GET', '/api/me')).session.stepUp.verified as boolean }
  }
  const deviceCookie = (r: { headers: Headers }) => r.headers.getSetCookie().find((x) => x.startsWith('mycel-dev-mfa_device='))

  test('use writes its last use at most hourly; its end and its cookie never move (a fixed 30 days)', async () => {
    const c = await trusted('10.0.1.1')
    const first = expiresOf(h)
    const near = (iso: string) => Math.abs(Date.parse(iso) - (h.auth.now() + TRUSTED_DEVICE_MS)) < 5_000
    expect(near(first.expires_at)).toBe(true)
    const r1 = await c.try('GET', '/api/chats')
    expect(deviceCookie(r1)).toBeUndefined()
    const used = expiresOf(h).last_used_at
    expect(used).toBeTruthy()
    // ten minutes later: nothing written
    h.advance(10 * 60_000)
    await c.try('GET', '/api/chats')
    expect(expiresOf(h).last_used_at).toBe(used)
    // past the hour: the last use moves, the end does not, no cookie
    h.advance(TRUSTED_DEVICE_RENEW_MS)
    const r3 = await c.try('GET', '/api/projects')
    expect(deviceCookie(r3)).toBeUndefined()
    expect(expiresOf(h).last_used_at).not.toBe(used)
    expect(expiresOf(h).expires_at).toBe(first.expires_at)
  })

  test('it ends 30 days after the check, used or not', async () => {
    const c = await trusted('10.0.1.2')
    await c.try('GET', '/api/chats')
    h.advance(TRUSTED_DEVICE_MS - 60_000)
    expect((await onDevice(c.device, '10.0.1.2')).verified).toBe(true)
    const d = await trusted('10.0.1.3')
    await d.try('GET', '/api/chats')
    h.advance(TRUSTED_DEVICE_MS + 60_000)
    expect((await onDevice(d.device, '10.0.1.3')).verified).toBe(false)
  })

  test('steady use does not keep it past 30 days (docs/decisions/20261213-admin-mfa-passkey-sms.md)', async () => {
    const c = await trusted('10.0.1.4')
    const device = c.device
    for (let day = 5; day <= 25; day += 5) {
      h.advance(5 * DAY)
      const s = await onDevice(device, '10.0.1.4')
      expect(`day ${day} ${s.verified}`).toBe(`day ${day} true`)
    }
    h.advance(6 * DAY)
    expect((await onDevice(device, '10.0.1.4')).verified).toBe(false)
  })
})

describe('wrong codes lock the step-up, never the sign-in', () => {
  test('MFA_SESSION_TRIES in one sign-in lock its step-up; the sign-in works; a trusted device still steps up', async () => {
    const h = await harness('step-up-lock-session', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const { secret } = await enrol(h, owner, OWNER_PW)
      const c = h.client()
      await c.login('olga', OWNER_PW)
      let wrong = 0
      for (let round = 0; round < 2; round++) {
        for (let i = 0; i < 5; i++) if ((await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now(), 100 + round * 5 + i) })).status === 400) wrong++
        if (round === 0) h.advance(16 * 60_000)
      }
      expect(wrong).toBe(10)
      h.advance(31_000)
      const r = await c.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })
      expect(r.status).toBe(429)
      expect(r.body.error.params.reason).toBe('step_up_locked')
      expect((await c.try('GET', '/api/chats')).status).toBe(200)
      expect((await c.try('GET', ADMIN)).status).toBe(403)
      // another sign-in of the person is not locked by it
      h.advance(31_000)
      const other = h.client()
      await other.login('olga', OWNER_PW)
      expect((await other.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })).status).toBe(200)
    } finally { await h.close() }
  })

  test('STEP_UP_PERSON_TRIES across sign-ins in 15 minutes lock the person: every sign-in, also a new one; told to the owners once', async () => {
    const h = await harness('step-up-lock-person', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const { secret } = await enrol(h, owner, OWNER_PW)
      const failNotices = () => (h.ctx.db.query("SELECT COUNT(*) AS n FROM credential_change_notices WHERE action = 'signin_mfa_failures'").get() as { n: number }).n
      const before = failNotices()
      let wrong = 0
      for (let s = 0; wrong < STEP_UP_PERSON_TRIES; s++) {
        const c = h.client()
        await c.login('olga', OWNER_PW)
        for (let i = 0; i < 4 && wrong < STEP_UP_PERSON_TRIES; i++) {
          expect((await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(secret, h.auth.now(), s * 10 + i) })).status).toBe(400)
          wrong++
        }
      }
      expect(h.ctx.db.query("SELECT step_up_locked_until FROM users WHERE username = 'olga'").get()).not.toEqual({ step_up_locked_until: null })
      h.advance(31_000)
      const fresh = h.client()
      await fresh.login('olga', OWNER_PW)
      const r = await fresh.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })
      expect(r.status).toBe(429)
      expect(r.body.error.params.reason).toBe('step_up_locked')
      expect((await fresh.call('GET', '/api/me')).session.stepUp.lockedUntil).toBeTruthy()
      // the sign-in works, and a trusted device still steps up (it is no code)
      expect((await fresh.try('GET', '/api/chats')).status).toBe(200)
      const dev = h.client()
      dev.device = owner.device
      await dev.login('olga', OWNER_PW)
      expect((await dev.try('GET', ADMIN)).status).toBe(200)
      // the owners were told (once: at most one notice an hour)
      expect(failNotices() - before).toBe(1)
      expect((h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'auth.mfa_locked'").get() as { n: number }).n).toBe(1)
      // 15 minutes later the person steps up again
      h.advance(15 * 60_000)
      expect((await fresh.try('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })).status).toBe(200)
    } finally { await h.close() }
  })
})

describe('revokes end device trust and the step-up of the person\'s other sign-ins', () => {
  let h: Harness
  let owner: Client
  let ownerSecret = ''
  const devicesOf = (id: string) => (h.ctx.db.query('SELECT COUNT(*) AS n FROM mfa_trusted_devices WHERE user_id = ?').get(id) as { n: number }).n
  /** a new sign-in of `username`, stepped up with `secret` (trusting its device) */
  const steppedUp = async (username: string, password: string, secret: string, ip: string) => {
    h.advance(30_000)
    const c = h.client({ ip })
    await c.login(username, password)
    await c.call('POST', '/api/me/mfa/verify', { code: codeFor(secret, h.auth.now()) })
    expect((await c.try('GET', ADMIN)).status).toBe(200)
    return c
  }
  beforeAll(async () => {
    h = await harness('step-up-revokes', {}, { mfa: 'default' })
    owner = await withOwner(h)
    ownerSecret = (await enrol(h, owner, OWNER_PW)).secret
  })
  afterAll(() => h.close())

  test('forget trusted devices', async () => {
    const a = await steppedUp('olga', OWNER_PW, ownerSecret, '10.0.2.1')
    const b = await steppedUp('olga', OWNER_PW, ownerSecret, '10.0.2.2')
    expect(devicesOf('olga')).toBeGreaterThan(1)
    const f = await a.call('DELETE', '/api/me/mfa/trusted-devices')
    expect(f.forgotten).toBeGreaterThan(1)
    expect(devicesOf('olga')).toBe(0)
    expect((await b.try('GET', ADMIN)).body.error.params).toEqual({ reason: 'step_up_required' })
    // the device cookie no longer steps a new sign-in up
    const again = h.client({ ip: '10.0.2.2' })
    again.device = b.device
    await again.login('olga', OWNER_PW)
    expect((await again.try('GET', ADMIN)).status).toBe(403)
  })

  test('removing the authenticator (a stepped-up sign-in): its devices end, the other sign-ins lose their step-up', async () => {
    const adam = await addMember(h, await steppedUp('olga', OWNER_PW, ownerSecret, '10.0.2.3'), { username: 'adam', role: 'admin', ip: '10.0.2.4' })
    const { secret } = await enrol(h, adam.client, adam.password)
    const other = await steppedUp('adam', adam.password, secret, '10.0.2.5')
    expect(devicesOf(adam.id)).toBe(2)
    expect((await adam.client.call('DELETE', '/api/me/mfa/totp')).ok).toBe(true)
    expect(devicesOf(adam.id)).toBe(0)
    expect((await other.try('GET', ADMIN)).status).toBe(403)
    // the sign-in that removed it keeps its own step-up for now; a second removal: nothing to remove
    expect((await adam.client.try('GET', ADMIN)).status).toBe(200)
    expect((await adam.client.try('DELETE', '/api/me/mfa/totp')).status).toBe(409)
    expect((await adam.client.call('GET', '/api/me')).session.stepUp).toMatchObject({ methods: { totp: false }, recoveryLeft: 0 })
  })

  test('a role change, admin to member and back', async () => {
    const o = await steppedUp('olga', OWNER_PW, ownerSecret, '10.0.2.6')
    const amy = await addMember(h, o, { username: 'amy', role: 'admin', ip: '10.0.2.7' })
    const { secret } = await enrol(h, amy.client, amy.password)
    expect(devicesOf(amy.id)).toBe(1)
    await o.call('PATCH', `/api/admin/users/${amy.id}`, { role: 'member' })
    expect(devicesOf(amy.id)).toBe(0)
    expect((await amy.client.call('GET', '/api/me')).session.stepUp).toBeUndefined()
    await o.call('PATCH', `/api/admin/users/${amy.id}`, { role: 'admin' })
    expect((await amy.client.try('GET', ADMIN)).body.error.params).toEqual({ reason: 'step_up_required' })
    // and from member to admin the same: steps up again, then the change ends it
    const s = await steppedUp('amy', amy.password, secret, '10.0.2.8')
    expect(devicesOf(amy.id)).toBe(1)
    await o.call('PATCH', `/api/admin/users/${amy.id}`, { role: 'member' })
    await o.call('PATCH', `/api/admin/users/${amy.id}`, { role: 'admin' })
    expect(devicesOf(amy.id)).toBe(0)
    expect((await s.try('GET', ADMIN)).status).toBe(403)
  })

  test('the person\'s own password change: devices end, the sign-in that changed it steps up again', async () => {
    const o = await steppedUp('olga', OWNER_PW, ownerSecret, '10.0.2.9')
    const ann = await addMember(h, o, { username: 'ann', role: 'admin', ip: '10.0.2.10' })
    await enrol(h, ann.client, ann.password)
    expect(devicesOf(ann.id)).toBe(1)
    await ann.client.call('POST', '/api/auth/password', { currentPassword: ann.password, newPassword: 'another fresh phrase 55' })
    expect(devicesOf(ann.id)).toBe(0)
    expect((await ann.client.try('GET', ADMIN)).status).toBe(403)
  })

  test('the owner\'s password reset and authenticator reset, a disabled account, the owner\'s "End sign-ins": devices and sign-ins end', async () => {
    const o = await steppedUp('olga', OWNER_PW, ownerSecret, '10.0.2.11')
    const ben = await addMember(h, o, { username: 'ben', role: 'admin', ip: '10.0.2.12' })
    let { secret } = await enrol(h, ben.client, ben.password)
    expect(devicesOf(ben.id)).toBe(1)
    await o.call('POST', `/api/admin/users/${ben.id}/mfa-reset`, { password: OWNER_PW })
    expect(devicesOf(ben.id)).toBe(0)
    // never the owner's own (the screen hides it; the server refuses it too): their devices and sign-in stay
    const olgaDevices = devicesOf('olga')
    const self = await o.try('POST', '/api/admin/users/olga/mfa-reset', { password: OWNER_PW })
    expect(self.status).toBe(403)
    expect(devicesOf('olga')).toBe(olgaDevices)
    expect((await o.try('GET', ADMIN)).status).toBe(200)
    expect((await ben.client.try('GET', '/api/me')).status).toBe(401)
    // enrols again, the owner resets the password
    const b2 = h.client({ ip: '10.0.2.13' })
    await b2.login('ben', ben.password)
    secret = (await enrol(h, b2, ben.password)).secret
    expect(devicesOf(ben.id)).toBe(1)
    const reset = await o.call('POST', `/api/admin/users/${ben.id}/reset-password`, {})
    expect(devicesOf(ben.id)).toBe(0)
    expect((await b2.try('GET', '/api/me')).status).toBe(401)
    // a new password; a trusted device again; disabled
    const b3 = h.client({ ip: '10.0.2.14' })
    await b3.login('ben', reset.temporaryPassword)
    await b3.call('POST', '/api/auth/password', { newPassword: 'ben long phrase 77' })
    await steppedUp('ben', 'ben long phrase 77', secret, '10.0.2.15')
    expect(devicesOf(ben.id)).toBe(1)
    await o.call('PATCH', `/api/admin/users/${ben.id}`, { status: 'disabled' })
    expect(devicesOf(ben.id)).toBe(0)
  })

  test('an MCP connector anchor and a Chrome link lose the step-up they carried with a revoke; they expire after 30 days', async () => {
    const o = await steppedUp('olga', OWNER_PW, ownerSecret, '10.0.2.16')
    const uid = userIdOf(h, 'olga')
    // an MCP connector approved from the stepped-up sign-in: its anchor row carries mfa_at
    const oauth = new RemoteOAuth(h.ctx.db, { origin: 'https://team.example' })
    const redirect = 'https://claude.ai/api/mcp/auth_callback', verifier = 'v'.repeat(43)
    const client = oauth.register({ redirect_uris: [redirect] })
    const connect = async () => {
      const auth = (await h.auth.resolve(new Request('http://team.localhost', { headers: { cookie: o.cookie! } }), { ip: '10.0.0.7', via: 'test' } as never))!
      const id = new URL(oauth.authorize({ client_id: client.client_id, redirect_uri: redirect, resource: oauth.resource(), response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), scope: 'mcp:read mcp:admin' })).searchParams.get('id')!
      oauth.consent(id, auth)
      oauth.decide(id, auth, true)
    }
    // a Chrome link paired from it
    const EXT = `chrome-extension://${CHROME_EXTENSION_IDS.dev}`
    const pair = async () => {
      const v = crypto.randomBytes(32).toString('base64url')
      const { code } = await o.call('POST', '/api/chrome/pair', { challenge: crypto.createHash('sha256').update(v).digest('base64url') })
      expect((await h.fetch('/api/chrome/redeem', { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: JSON.stringify({ code, verifier: v, label: 'Chrome', version: '0.6.0' }) })).status).toBe(200)
    }
    const carried = () => ({
      anchors: (h.ctx.db.query('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND connector = 1 AND mfa_at IS NOT NULL').get(uid) as { n: number }).n,
      links: (h.ctx.db.query('SELECT COUNT(*) AS n FROM chrome_links WHERE user_id = ? AND mfa_at IS NOT NULL').get(uid) as { n: number }).n,
    })
    await connect()
    await pair()
    expect(carried()).toEqual({ anchors: 1, links: 1 })
    revokeStepUp(h.ctx.db, [uid])
    expect(carried()).toEqual({ anchors: 0, links: 0 })
    // again from a stepped-up sign-in, then 30 days: the sweeper's expireCarriedStepUps clears them, not the sign-ins
    const o2 = await steppedUp('olga', OWNER_PW, ownerSecret, '10.0.2.17')
    o.cookie = o2.cookie
    await connect()
    await pair()
    expect(carried()).toEqual({ anchors: 1, links: 1 })
    expireCarriedStepUps(h.ctx.db, h.auth.now() + 10 * DAY)
    expect(carried()).toEqual({ anchors: 1, links: 1 })
    expireCarriedStepUps(h.ctx.db, h.auth.now() + TRUSTED_DEVICE_MS + 60_000)
    expect(carried()).toEqual({ anchors: 0, links: 0 })
    const sid = h.ctx.db.query('SELECT mfa_at FROM sessions WHERE user_id = ? AND connector = 0 AND chrome_link_id IS NULL AND mfa_at IS NOT NULL').all(uid)
    expect(sid.length).toBeGreaterThan(0)
  })
})

// ---------------- Google's own 2-Step Verification ----------------
describe('Google amr', () => {
  const now = Date.parse('2026-12-05T10:00:00Z')
  const sec = (ms: number) => Math.floor(ms / 1000)
  test('googleMfa: "mfa" with a recent auth_time only', () => {
    expect(googleMfa({ amr: ['mfa'], authTime: sec(now - 60_000) }, now, GOOGLE_MFA_SIGN_IN_MAX_MS)).toBe(true)
    expect(googleMfa({ amr: ['pwd', 'mfa'], authTime: sec(now - 29 * DAY) }, now, GOOGLE_MFA_SIGN_IN_MAX_MS)).toBe(true)
    // no auth_time is no MFA
    expect(googleMfa({ amr: ['mfa'] }, now, GOOGLE_MFA_SIGN_IN_MAX_MS)).toBe(false)
    expect(googleMfa({ amr: ['pwd'], authTime: sec(now) }, now, GOOGLE_MFA_SIGN_IN_MAX_MS)).toBe(false)
    expect(googleMfa({ amr: ['hwk'], authTime: sec(now) }, now, GOOGLE_MFA_SIGN_IN_MAX_MS)).toBe(false)
    expect(googleMfa({ amr: ['swk'], authTime: sec(now) }, now, GOOGLE_MFA_SIGN_IN_MAX_MS)).toBe(false)
    expect(googleMfa({ authTime: sec(now) }, now, GOOGLE_MFA_SIGN_IN_MAX_MS)).toBe(false)
    // too old for the window asked
    expect(googleMfa({ amr: ['mfa'], authTime: sec(now - 31 * DAY) }, now, GOOGLE_MFA_SIGN_IN_MAX_MS)).toBe(false)
    expect(googleMfa({ amr: ['mfa'], authTime: sec(now - REAUTH_SIGN_IN_MAX_MS - 60_000) }, now, REAUTH_SIGN_IN_MAX_MS)).toBe(false)
    expect(googleMfa({ amr: ['mfa'], authTime: sec(now - 60_000) }, now, REAUTH_SIGN_IN_MAX_MS)).toBe(true)
    // far in the future: no
    expect(googleMfa({ amr: ['mfa'], authTime: sec(now + DAY) }, now, GOOGLE_MFA_SIGN_IN_MAX_MS)).toBe(false)
  })

  test('googleClaims reads amr and auth_time; anything odd in amr is none', () => {
    const CLIENT = 'c.apps.googleusercontent.com'
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const tok = (extra: Record<string, unknown>) => `${b64({ alg: 'RS256' })}.${b64({ iss: 'https://accounts.google.com', aud: CLIENT, exp: sec(now) + 600, nonce: 'n', sub: '1', email: 'a@b.test', email_verified: true, ...extra })}.c2ln`
    expect(googleClaims(tok({ amr: ['pwd', 'mfa'], auth_time: sec(now) }), CLIENT, 'n', now)).toMatchObject({ sub: '1', amr: ['pwd', 'mfa'], authTime: sec(now) })
    const none = googleClaims(tok({}), CLIENT, 'n', now)!
    expect(none.amr).toBeUndefined()
    expect(none.authTime).toBeUndefined()
    expect(googleClaims(tok({ amr: 'mfa' }), CLIENT, 'n', now)!.amr).toBeUndefined()
    expect(googleClaims(tok({ amr: ['mfa', 'x y'] }), CLIENT, 'n', now)!.amr).toBeUndefined()
    expect(googleClaims(tok({ amr: Array(17).fill('mfa') }), CLIENT, 'n', now)!.amr).toBeUndefined()
  })

  test('the claims request asks for amr and auth_time in the id_token', () => {
    expect(JSON.parse(GOOGLE_ID_TOKEN_CLAIMS)).toEqual({ id_token: { auth_time: { essential: true }, amr: { essential: true } } })
  })

  test('Sign in with Google: an id_token with amr "mfa" and a fresh auth_time steps the new sign-in up; without amr it does not', async () => {
    const CLIENT_ID = 'test-client.apps.googleusercontent.com'
    const CALLBACK = '/api/integrations/google-drive/callback'
    const GSI = 'mycel-dev-gsi'
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const nonces = new Map<string, string>()
    let extra: Record<string, unknown> = {}
    const h = await harness('step-up-google-amr', {}, { mfa: 'default' })
    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body ?? ''))
      const claims = { iss: 'https://accounts.google.com', aud: CLIENT_ID, azp: CLIENT_ID, exp: sec(h.auth.now()) + 600, iat: sec(h.auth.now()), nonce: nonces.get(body.get('code') ?? '') ?? '', sub: '100', email: 'olga@acme.test', email_verified: true, ...extra }
      return new Response(JSON.stringify({ access_token: 'at', expires_in: 3600, token_type: 'Bearer', id_token: `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64(claims)}.c2ln` }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    try {
      const owner = await withOwner(h)
      googleDriveOf(h.ctx, { config: { clientId: CLIENT_ID, clientSecret: 'secret', redirectUri: `http://team.localhost${CALLBACK}` }, fetch: fakeFetch, broker: null })
      const started = (res: Response, url: string) => {
        const u = new URL(url)
        const state = u.searchParams.get('state')!
        nonces.set(`code-${state.slice(0, 8)}`, u.searchParams.get('nonce')!)
        return { state, url: u, gsi: res.headers.getSetCookie().find((x) => x.startsWith(`${GSI}=`))?.split(';')[0] ?? '' }
      }
      const back = (state: string, cookie: string) => h.fetch(`${CALLBACK}?${new URLSearchParams({ state, code: `code-${state.slice(0, 8)}` })}`, { headers: { cookie } })
      // the owner links their Google account to sign in with
      const cres = await owner.raw('POST', '/api/me/google/connect', { password: OWNER_PW })
      const con = started(cres, ((await cres.json()) as { url: string }).url)
      expect((await back(con.state, `${owner.cookie}; ${con.gsi}`)).headers.get('location')).toBe('/settings/security?google=connected')
      // linked with no method yet (it linked without a step-up: trust on first use): Google never vouched, so it is no
      // method, and the authenticator path stays open behind the password (never a dead end)
      expect((await owner.try('POST', '/api/me/mfa/enrol')).body.error.params).toEqual({ reason: 'reauth_required' })
      const signInWithGoogle = async (ip: string) => {
        const browser = h.client({ ip })
        const sres = await browser.raw('POST', '/api/auth/google/start', {})
        const s = started(sres, ((await sres.json()) as { url: string }).url)
        // the sign-in asks Google for amr and auth_time
        expect(JSON.parse(s.url.searchParams.get('claims')!)).toEqual(JSON.parse(GOOGLE_ID_TOKEN_CLAIMS))
        const done = await back(s.state, s.gsi)
        expect(done.status).toBe(302)
        const set = done.headers.getSetCookie()
        browser.cookie = set.find((x) => x.startsWith('mycel-dev-sid=') && !x.startsWith('mycel-dev-sid=;'))!.split(';')[0]!
        browser.device = set.find((x) => x.startsWith('mycel-dev-mfa_device='))?.split(';')[0] ?? null
        return browser
      }
      const seen = () => (h.ctx.db.query("SELECT google_mfa_seen_at FROM users WHERE username = 'olga'").get() as { google_mfa_seen_at: string | null }).google_mfa_seen_at
      // without amr: an ordinary sign-in, not stepped up
      extra = { auth_time: sec(h.auth.now()) }
      const plain = await signInWithGoogle('10.0.3.1')
      expect((await plain.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
      expect(plain.device).toBeNull()
      expect(seen()).toBeNull()
      // amr "mfa" without auth_time: not either
      extra = { amr: ['pwd', 'mfa'] }
      expect((await (await signInWithGoogle('10.0.3.2')).call('GET', '/api/me')).session.stepUp.verified).toBe(false)
      // amr "mfa" and auth_time now: stepped up at once, the device trusted, Google is one of the person's methods
      extra = { amr: ['pwd', 'mfa'], auth_time: sec(h.auth.now()) }
      const mfa = await signInWithGoogle('10.0.3.3')
      const me = (await mfa.call('GET', '/api/me')).session.stepUp
      expect(me).toMatchObject({ verified: true, methods: { totp: false, google: true }, googleLinked: true })
      expect(mfa.device).toBeTruthy()
      expect(seen()).toBeTruthy()
      expect((await mfa.try('GET', ADMIN)).status).toBe(200)
      // a person with a method now: enrolling an authenticator from a sign-in without a step-up is refused
      expect((await plain.try('POST', '/api/me/mfa/enrol', { password: OWNER_PW })).body.error.params).toEqual({ reason: 'step_up_required' })
      // Confirm with Google from that sign-in: Google's page with max_age=0 and the claims; an answer without "mfa" steps
      // nothing up, one with "mfa" and a fresh auth_time does
      const confirm = async (claims: Record<string, unknown>) => {
        const res = await plain.raw('POST', '/api/me/mfa/google')
        expect(res.status).toBe(200)
        const s = started(res, ((await res.json()) as { url: string }).url)
        expect(s.url.searchParams.get('max_age')).toBe('0')
        expect(JSON.parse(s.url.searchParams.get('claims')!)).toEqual(JSON.parse(GOOGLE_ID_TOKEN_CLAIMS))
        extra = claims
        return back(s.state, [plain.cookie, s.gsi].filter(Boolean).join('; '))
      }
      h.advance(60_000)
      const no = await confirm({ amr: ['pwd'], auth_time: sec(h.auth.now()) })
      expect(no.status).toBe(400)
      expect((await plain.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
      const yes = await confirm({ amr: ['pwd', 'mfa'], auth_time: sec(h.auth.now()) })
      expect(yes.status).toBe(200)
      expect(yes.headers.getSetCookie().some((x) => x.startsWith('mycel-dev-mfa_device='))).toBe(true)
      expect((await plain.call('GET', '/api/me')).session.stepUp.verified).toBe(true)
      expect((await plain.try('GET', ADMIN)).status).toBe(200)
      // from a bearer sign-in (an app): refused; a member: refused
      const app = h.client({ ip: '10.0.3.4' })
      await app.login('olga', OWNER_PW, 'bearer')
      expect((await app.try('POST', '/api/me/mfa/google')).status).toBe(403)
      const mia = await addMember(h, mfa, { username: 'mia', ip: '10.0.3.5' })
      expect((await mia.client.try('POST', '/api/me/mfa/google')).status).toBe(403)
      // the step-up's state again for what follows
      h.ctx.db.query("UPDATE sessions SET mfa_at = NULL WHERE token_hash = ?").run(crypto.createHash('sha256').update(plain.cookie!.split('=')[1]!).digest('hex'))
      expect((await mfa.try('POST', '/api/me/mfa/enrol', {})).status).toBe(200)
      // the first Google step-up makes recovery codes through the web app's call (renew needs a method: it has one)
      expect((await mfa.call('POST', '/api/me/mfa/recovery-codes')).recoveryCodes).toHaveLength(10)
    } finally { await h.close() }
  })
})

// ---------------- the Welcome's setup window ----------------
describe('the setup window', () => {
  test('the end screen right after finishing: the setup reads answer for an hour until it is marked seen; never a write; the owner\'s own Welcome state always', async () => {
    const h = await harness('step-up-done-window', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const at = (ms: number) => new Date(h.auth.now() + ms).toISOString()
      welcome(h, { startedAt: at(-3600_000), finishedAt: at(-60_000) })
      const reads = ['/api/admin/users', '/api/admin/settings', '/api/admin/team-link', '/api/admin/integrations', '/api/admin/google-drive', '/api/admin/slack']
      for (const p of reads) expect(`${p} ${(await owner.try('GET', p)).status}`).toBe(`${p} 200`)
      // writes are not part of it
      const write = await owner.try('PATCH', '/api/admin/settings', { recommendedTools: [] })
      expect(`${write.status} ${write.body?.error?.params?.reason}`).toBe('403 step_up_required')
      expect((await owner.try('POST', '/api/admin/team-link', {})).status).toBe(403)
      // a non-setup admin read never
      expect((await owner.try('GET', ADMIN)).status).toBe(403)
      // the owner's own Welcome state: read and marked without a step-up
      expect((await owner.try('GET', '/api/onboarding/welcome')).status).toBe(200)
      expect((await owner.try('PATCH', '/api/onboarding/welcome', { doneShown: true })).status).toBe(200)
      // marked seen: the window is closed
      for (const p of reads) expect(`${p} ${(await owner.try('GET', p)).status}`).toBe(`${p} 403`)
      // the own state still answers after it (a ✕, the progress), but `landing` (it reaches people who join) asks
      expect((await owner.try('GET', '/api/onboarding/welcome')).status).toBe(200)
      expect((await owner.try('PATCH', '/api/onboarding/welcome', { dismissed: true })).status).toBe(200)
      const landing = await owner.try('PATCH', '/api/onboarding/welcome', { landing: 'skills/x' })
      expect(`${landing.status} ${landing.body?.error?.params?.reason}`).toBe('403 step_up_required')
      // an hour after finishing, unmarked: closed too
      welcome(h, { startedAt: at(-3 * 3600_000), finishedAt: at(-3600_000 - 1000) })
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(403)
      // never for an admin
      welcome(h, { startedAt: at(-3600_000), finishedAt: at(-60_000) })
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(200)
      h.ctx.db.query("UPDATE users SET role = 'admin' WHERE username = 'olga'").run()
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(403)
    } finally { await h.close() }
  })

  test('while the Welcome is open an unverified owner reaches the setup endpoints; after it is finished none of them', async () => {
    const h = await harness('step-up-setup', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      welcome(h, { startedAt: new Date().toISOString() })
      const setupGets = ['/api/admin/users', '/api/admin/settings', '/api/admin/team-link', '/api/admin/slack']
      for (const p of setupGets) expect(`${p} ${(await owner.try('GET', p)).status}`).toBe(`${p} 200`)
      // a non-setup admin endpoint asks even now
      expect((await owner.try('GET', ADMIN)).status).toBe(403)
      // updateSettings without a step-up: the tools step only
      expect((await owner.try('PATCH', '/api/admin/settings', { recommendedTools: [] })).status).toBe(200)
      const name = await owner.try('PATCH', '/api/admin/settings', { teamName: 'Other' })
      expect(name.status).toBe(403)
      expect(name.body.error.params).toEqual({ reason: 'step_up_required' })
      const both = await owner.try('PATCH', '/api/admin/settings', { recommendedTools: [], webAllowAll: false })
      expect(both.status).toBe(403)
      // dismissed, finished more than an hour ago, or finished with its end screen seen: closed
      const at = (ms: number) => new Date(h.auth.now() + ms).toISOString()
      for (const done of [{ dismissedAt: at(0) }, { finishedAt: at(-2 * 3600_000) }, { finishedAt: at(-60_000), doneShownAt: at(-30_000) }, { finishedAt: at(-60_000), dismissedAt: at(-30_000) }]) {
        welcome(h, done)
        for (const p of setupGets) {
          const r = await owner.try('GET', p)
          expect(`${p} ${r.status} ${r.body?.error?.params?.reason}`).toBe(`${p} 403 step_up_required`)
        }
        expect((await owner.try('PATCH', '/api/admin/settings', { recommendedTools: [] })).status).toBe(403)
      }
      // no row (a team made before the Welcome) or one that does not read: closed
      welcome(h, null)
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(403)
      h.ctx.db.query('INSERT INTO settings (key, value) VALUES (?, ?)').run(WELCOME_KEY, 'not json')
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(403)
      // open again: never for an admin; closed 7 days after the team was made; closed once the owner has a method
      welcome(h, { startedAt: new Date().toISOString() })
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(200)
      h.ctx.db.query("UPDATE users SET role = 'admin' WHERE username = 'olga'").run()
      expect((await owner.try('GET', '/api/admin/users')).body.error.params).toEqual({ reason: 'step_up_required' })
      h.ctx.db.query("UPDATE users SET role = 'owner' WHERE username = 'olga'").run()
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(200)
      h.ctx.db.query("UPDATE users SET google_mfa_seen_at = ? WHERE username = 'olga'").run(new Date().toISOString())
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(403)
      h.ctx.db.query("UPDATE users SET google_mfa_seen_at = NULL WHERE username = 'olga'").run()
      expect((await owner.try('GET', '/api/admin/users')).status).toBe(200)
      h.advance(7 * 24 * 3600_000 + 60_000)
      expect((await owner.try('GET', '/api/admin/users')).body.error.params).toEqual({ reason: 'step_up_required' })
    } finally { await h.close() }
  })
})

// ---------------- member-view reads ----------------
describe('member view', () => {
  test('without a step-up: own groups only and limited, no skill changes, no office update status; with one: everything', async () => {
    const h = await harness('step-up-member-view', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const ownerId = userIdOf(h, 'olga')
      await enrol(h, owner, OWNER_PW)
      welcome(h, { finishedAt: new Date().toISOString(), doneShownAt: new Date().toISOString() })
      const mine = await owner.call('POST', '/api/admin/groups', { name: 'Mine', memberIds: [ownerId] })
      const theirs = await owner.call('POST', '/api/admin/groups', { name: 'Theirs', memberIds: [] })
      const plain = h.client({ ip: '10.0.4.1' })
      await plain.login('olga', OWNER_PW)
      const limited = await plain.call('GET', '/api/admin/groups')
      expect(limited.limited).toBe(true)
      expect(limited.items.map((g: { id: string }) => g.id)).toEqual([mine.id])
      expect(limited.items[0].folder).toBeNull()
      expect(await plain.call('GET', '/api/admin/skill-changes')).toEqual({ items: [], nextCursor: null })
      expect(await plain.call('GET', '/api/admin/office-update')).toBeNull()
      expect((await plain.try('GET', '/api/onboarding/packs')).status).toBe(200)
      const full = await owner.call('GET', '/api/admin/groups')
      expect(full.limited).toBeUndefined()
      expect(full.items.map((g: { id: string }) => g.id).sort()).toEqual([mine.id, theirs.id].sort())
    } finally { await h.close() }
  })
})

// ---------------- the self-hosted off switch ----------------
describe('MYCEL_ADMIN_STEP_UP=off', () => {
  const OFF = { MYCEL_ADMIN_STEP_UP: 'off' }
  const self = { mode: 'prod' } as Record<string, unknown>
  const hosted = { mode: 'prod', deployment: 'hosted' } as Record<string, unknown>
  test('honoured only without any Trina broker; the start-up notice says which (the 12-07 rule: defaults not live)', () => {
    const stepUpOffNotice = (cfg: Record<string, unknown>, env: Record<string, string>) => offNotice(cfg, env, { live: false })
    expect(trinaBrokerReason(self, {})).toBeNull()
    expect(trinaBrokerReason(hosted, {})).toBe('hosted')
    expect(trinaBrokerReason(self, { MYCEL_GOOGLE_DRIVE_BROKER_URL: 'https://cp.example' })).toBe('google_broker')
    expect(trinaBrokerReason(self, { MYCEL_GOOGLE_DRIVE_BROKER_URL: 'off' })).toBeNull()
    expect(trinaBrokerReason(self, { MYCEL_SLACK_BROKER_URL: 'https://cp.example' })).toBe('slack_broker')
    expect(stepUpOffHonoured(self, OFF)).toBe(true)
    expect(stepUpOffHonoured(self, { MYCEL_ADMIN_STEP_UP: ' OFF \n' })).toBe(true)
    expect(stepUpOffHonoured(self, {})).toBe(false)
    expect(stepUpOffHonoured(self, { MYCEL_ADMIN_STEP_UP: 'false' })).toBe(false)
    expect(stepUpOffHonoured(hosted, OFF)).toBe(false)
    expect(stepUpOffHonoured(self, { ...OFF, MYCEL_GOOGLE_DRIVE_BROKER_URL: 'https://cp.example' })).toBe(false)
    expect(stepUpOffHonoured(self, { ...OFF, MYCEL_SLACK_BROKER_URL: 'https://cp.example' })).toBe(false)
    expect(stepUpOffNotice(self, {})).toContain('MYCEL_ADMIN_STEP_UP=on turns the step-up on')
    expect(stepUpOffNotice(self, { MYCEL_ADMIN_STEP_UP: 'on' })).toBeNull()
    expect(stepUpOffNotice(self, OFF)).toContain('without a second factor')
    expect(stepUpOffNotice(hosted, OFF)).toContain('this server is hosted')
    expect(stepUpOffNotice(self, { ...OFF, MYCEL_GOOGLE_DRIVE_BROKER_URL: 'https://cp.example' })).toContain('MYCEL_GOOGLE_DRIVE_BROKER_URL')
    expect(stepUpOffNotice(self, { ...OFF, MYCEL_SLACK_BROKER_URL: 'https://cp.example' })).toContain('MYCEL_SLACK_BROKER_URL')
    expect(stepUpOffNotice(self, { MYCEL_ADMIN_STEP_UP: 'maybe' })).toContain('is ignored')
    expect(stepUpOnAsked({})).toBe(false)
    expect(stepUpOnAsked({ MYCEL_ADMIN_STEP_UP: ' On \n' })).toBe(true)
    expect(stepUpOnAsked(OFF)).toBe(false)
  })

  test('honoured, it also stops the implicit self-install broker default', () => {
    const cfg = { mode: 'prod', tunnel: { host: 'team.example.com', allowFrom: [], countries: [] }, listen: { host: '0.0.0.0', port: 443 }, publicOrigins: [] } as never
    const ctx = { config: cfg }
    const before = selfInstalledDefault(ctx, {})
    // an edition without a hosting service has no default at all; with one, off takes it away
    if (before) expect(before.selfOrigin).toContain('team.example.com')
    expect(selfInstalledDefault(ctx, OFF)).toBeNull()
  })

  test('a self-hosted server with it: owners manage without a step-up; no step-up state', async () => {
    await withEnv('off', async () => {
      setStepUpDefaultsLiveForTests(true)
      const h = await harness('step-up-off', {}, { mfa: 'default' })
      mfaOnForTests.delete(h.ctx) // the server as it ships
      try {
        expect(mfaOff(h.ctx)).toBe(true)
        const owner = await withOwner(h)
        expect((await owner.call('GET', '/api/me')).session.stepUp).toBeUndefined()
        expect((await owner.try('GET', ADMIN)).status).toBe(200)
        // and a request cannot turn it on or off: only the server's environment
        process.env.MYCEL_ADMIN_STEP_UP = 'on'
        expect(mfaOff(h.ctx)).toBe(false)
        expect((await owner.try('GET', ADMIN)).status).toBe(403)
      } finally { setStepUpDefaultsLiveForTests(null); await h.close() }
    })
  })
})

const withEnv = async (v: string | undefined, fn: () => Promise<void>, key = 'MYCEL_ADMIN_STEP_UP') => {
  const prev = process.env[key]
  if (v === undefined) delete process.env[key]; else process.env[key] = v
  try { await fn() } finally { if (prev === undefined) delete process.env[key]; else process.env[key] = prev }
}

// ---------------- where it is on ----------------
// docs/decisions/20261213-admin-mfa-passkey-sms.md: always on a hosted server (MYCEL_ADMIN_STEP_UP ignored), on by default
// on a self-install that uses a Trina broker (off honoured), off by default elsewhere (on honoured). Live
// (ADMIN_STEP_UP_DEFAULTS_LIVE) since the passkeys shipped; set false, the 12-07 rule holds: on only with =on.
describe('where the step-up is on', () => {
  const self = { mode: 'prod' } as Record<string, unknown>
  const hosted = { mode: 'prod', deployment: 'hosted' } as Record<string, unknown>
  const G = { MYCEL_GOOGLE_DRIVE_BROKER_URL: 'https://cp.example' }
  const S = { MYCEL_SLACK_BROKER_URL: 'https://cp.example' }
  const on = (cfg: Record<string, unknown>, env: Record<string, string>, o: { brokerDefault?: () => boolean } = {}) => stepUpServerState(cfg, env, { ...o, live: true })

  test('the new defaults: hosted always, broker self-installs unless off, others only with on', () => {
    expect(ADMIN_STEP_UP_DEFAULTS_LIVE).toBe(true) // live since the passkeys shipped with the new card (plan, PR 4)
    for (const v of [{} as Record<string, string>, { MYCEL_ADMIN_STEP_UP: 'off' }, { MYCEL_ADMIN_STEP_UP: ' OFF ' }, { MYCEL_ADMIN_STEP_UP: 'maybe' }, { MYCEL_ADMIN_STEP_UP: 'on' }]) {
      expect(on(hosted, v)).toEqual({ on: true, why: 'hosted' })
    }
    expect(on(self, G)).toEqual({ on: true, why: 'broker' })
    expect(on(self, S)).toEqual({ on: true, why: 'broker' })
    expect(on(self, {}, { brokerDefault: () => true })).toEqual({ on: true, why: 'broker' })
    expect(on(self, { ...G, MYCEL_ADMIN_STEP_UP: 'off' })).toEqual({ on: false, why: 'asked_off' })
    expect(on(self, { MYCEL_ADMIN_STEP_UP: 'off' }, { brokerDefault: () => true })).toEqual({ on: false, why: 'asked_off' })
    expect(on(self, {})).toEqual({ on: false, why: 'default_off' })
    expect(on(self, { MYCEL_GOOGLE_DRIVE_BROKER_URL: 'off' })).toEqual({ on: false, why: 'default_off' })
    expect(on(self, { MYCEL_ADMIN_STEP_UP: 'on' })).toEqual({ on: true, why: 'asked_on' })
    // the start-up line
    const notice = (cfg: Record<string, unknown>, env: Record<string, string>, o: { brokerDefault?: () => boolean } = {}) => stepUpOffNotice(cfg, env, { ...o, live: true })
    expect(notice(hosted, {})).toBeNull()
    expect(notice(hosted, { MYCEL_ADMIN_STEP_UP: 'off' })).toContain('is ignored: this server is hosted')
    expect(notice(self, G)).toContain('MYCEL_ADMIN_STEP_UP=off turns it off')
    expect(notice(self, { ...G, MYCEL_ADMIN_STEP_UP: 'off' })).toContain('MYCEL_GOOGLE_DRIVE_BROKER_URL')
    expect(notice(self, { MYCEL_ADMIN_STEP_UP: 'off' })).toContain('without a second factor')
    expect(notice(self, {})).toBeNull()
    expect(notice(self, { MYCEL_ADMIN_STEP_UP: 'on' })).toBeNull()
    expect(notice(self, { MYCEL_ADMIN_STEP_UP: 'maybe' })).toContain('is ignored')
  })

  test('as built now (not live): on only with MYCEL_ADMIN_STEP_UP=on, hosted included', () => {
    const now = (cfg: Record<string, unknown>, env: Record<string, string>) => stepUpServerState(cfg, env, { live: false }).on
    expect(now(hosted, {})).toBe(false)
    expect(now(self, G)).toBe(false)
    expect(now(hosted, { MYCEL_ADMIN_STEP_UP: 'on' })).toBe(true)
    expect(now(self, { MYCEL_ADMIN_STEP_UP: 'on' })).toBe(true)
    expect(stepUpOffNotice(self, {}, { live: false })).toContain('MYCEL_ADMIN_STEP_UP=on turns the step-up on')
    expect(stepUpOnAsked({ MYCEL_ADMIN_STEP_UP: ' On \n' })).toBe(true)
  })

  test('a hosted server with MYCEL_ADMIN_STEP_UP=off: the owner is still asked before admin work (live)', async () => {
    await withEnv('off', async () => {
      setStepUpDefaultsLiveForTests(true)
      const h = await harness('step-up-hosted-ignores-off', { deployment: 'hosted' } as never, { mfa: 'default' })
      mfaOnForTests.delete(h.ctx)
      try {
        expect(mfaOff(h.ctx)).toBe(false)
        const owner = await withOwner(h)
        expect((await owner.call('GET', '/api/me')).session.stepUp).toMatchObject({ verified: false })
        expect((await owner.try('GET', ADMIN)).status).toBe(403)
        // as built today (not live): nothing asks, as with the 12-07 rule
        setStepUpDefaultsLiveForTests(false)
        expect(mfaOff(h.ctx)).toBe(true)
        expect((await owner.try('GET', ADMIN)).status).toBe(200)
      } finally { setStepUpDefaultsLiveForTests(null); await h.close() }
    })
  })

  test('a plain self-install is off by default; a broker self-install is on (live)', async () => {
    setStepUpDefaultsLiveForTests(true)
    try {
      await withEnv(undefined, async () => {
        const h = await harness('step-up-self-default', {}, { mfa: 'default' })
        mfaOnForTests.delete(h.ctx)
        try {
          expect(mfaOff(h.ctx)).toBe(true)
          await withEnv('https://cp.example', async () => { expect(mfaOff(h.ctx)).toBe(false) }, 'MYCEL_SLACK_BROKER_URL')
        } finally { await h.close() }
      })
    } finally { setStepUpDefaultsLiveForTests(null) }
  })

  test('an owner who enrolled an authenticator while it was on is not asked once it is off', async () => {
    await withEnv(undefined, async () => {
      const h = await harness('step-up-default-off-enrolled', {}, { mfa: 'default' })
      try {
        const owner = await withOwner(h)
        await enrol(h, owner, OWNER_PW)
        mfaOnForTests.delete(h.ctx)
        const c = h.client({ ip: '10.0.0.9' })
        await c.login('olga', OWNER_PW)
        expect((await c.call('GET', '/api/me')).session.stepUp).toBeUndefined()
        expect((await c.try('GET', ADMIN)).status).toBe(200)
      } finally { await h.close() }
    })
  })
})

// ---------------- in-process management ----------------
describe('management inside the server', () => {
  let h: Harness | null = null
  afterEach(async () => { await h?.close(); h = null })

  test('a team connection changed through the user-level endpoint: refused without a step-up, done with one', async () => {
    h = await harness('step-up-manage', {}, { mfa: 'default' })
    const owner = await withOwner(h)
    await enrol(h, owner, OWNER_PW)
    const at = new Date(h.auth.now()).toISOString()
    const team = (name: string) => {
      const id = crypto.randomUUID()
      h!.ctx.db.query(`INSERT INTO integrations (id, scope, owner_user_id, created_by, kind, name, slug, url, auth, secret_enc, key_version, status, google_app, created_at, updated_at)
        VALUES (?, 'team', NULL, ?, 'mcp', ?, ?, 'https://mcp.invalid/mcp', 'none', NULL, 1, 'connected', NULL, ?, ?)`).run(id, userIdOf(h!, 'olga'), name, name.toLowerCase(), at, at)
      return id
    }
    const a = team('Board')
    const plain = h.client({ ip: '10.0.5.1' })
    await plain.login('olga', OWNER_PW)
    const r = await plain.try('DELETE', `/api/integrations/${a}`)
    expect(r.status).toBe(403)
    expect(r.body.error.params).toEqual({ reason: 'step_up_required' })
    expect(h.ctx.db.query('SELECT 1 FROM integrations WHERE id = ?').get(a)).not.toBeNull()
    // the stepped-up sign-in: done
    expect((await owner.try('DELETE', `/api/integrations/${a}`)).status).toBe(204)
    expect(h.ctx.db.query('SELECT 1 FROM integrations WHERE id = ?').get(a)).toBeNull()
    // a member: not found (as before)
    const mia = await addMember(h, owner, { username: 'mia', ip: '10.0.5.2' })
    const b = team('Wiki')
    expect([403, 404]).toContain((await mia.client.try('DELETE', `/api/integrations/${b}`)).status)
    expect(h.ctx.db.query('SELECT 1 FROM integrations WHERE id = ?').get(b)).not.toBeNull()
  })

  test('sessionCanManage: a live stepped-up sign-in of an active owner or admin; isManager reads the principal\'s manage', async () => {
    h = await harness('step-up-session-manage', {}, { mfa: 'default' })
    const owner = await withOwner(h)
    await enrol(h, owner, OWNER_PW)
    const mia = await addMember(h, owner, { username: 'mia', ip: '10.0.5.3' })
    const uid = userIdOf(h, 'olga')
    const sid = () => (h!.ctx.db.query('SELECT id FROM sessions WHERE user_id = ? ORDER BY rowid DESC LIMIT 1').get(uid) as { id: string }).id
    h.auth.createSession(uid, 'web', null)
    const s = sid()
    expect(sessionCanManage(h.ctx, uid, null)).toBe(false)
    expect(sessionCanManage(h.ctx, uid, undefined)).toBe(false)
    expect(sessionCanManage(h.ctx, uid, 'no-such-session')).toBe(false)
    expect(sessionCanManage(h.ctx, uid, s)).toBe(false)
    h.ctx.db.query('UPDATE sessions SET mfa_at = ? WHERE id = ?').run(new Date().toISOString(), s)
    expect(sessionCanManage(h.ctx, uid, s)).toBe(true)
    // someone else's sign-in id never counts
    expect(sessionCanManage(h.ctx, mia.id, s)).toBe(false)
    revokeStepUp(h.ctx.db, [uid])
    expect(sessionCanManage(h.ctx, uid, s)).toBe(false)
    // a member's stepped-up row (made by hand) never manages
    const ms = h.auth.createSession(mia.id, 'web', null)
    void ms
    const msid = (h.ctx.db.query('SELECT id FROM sessions WHERE user_id = ? ORDER BY rowid DESC LIMIT 1').get(mia.id) as { id: string }).id
    h.ctx.db.query('UPDATE sessions SET mfa_at = ? WHERE id = ?').run(new Date().toISOString(), msid)
    expect(sessionCanManage(h.ctx, mia.id, msid)).toBe(false)
    // an expired sign-in never manages
    h.ctx.db.query('UPDATE sessions SET mfa_at = ?, expires_at = ? WHERE id = ?').run(new Date().toISOString(), new Date(Date.now() - 1000).toISOString(), s)
    expect(sessionCanManage(h.ctx, uid, s)).toBe(false)

    expect(isManager({ role: 'owner', manage: true })).toBe(true)
    expect(isManager({ role: 'admin', manage: true })).toBe(true)
    expect(isManager({ role: 'owner' })).toBe(false)
    expect(isManager({ role: 'admin', manage: false })).toBe(false)
    expect(isManager({ role: 'member', manage: true })).toBe(false)
    expect(isManager({ role: 'member', system: true })).toBe(true)
  })
})
