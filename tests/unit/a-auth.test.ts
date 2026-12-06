// Component A: first-run setup, sign-in (cookie / bearer), CSRF, sessions, password change, rate limits.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_LIMITS } from '../../server/src/auth/rate-limit'
import { passwordProblem, temporaryPassword } from '../../server/src/auth/passwords'
import { weakPasswordMessage } from '../../server/src/auth/messages'
import { OWNER_PW, SETUP_TOKEN, addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { resolveLayout } from '../../server/src/system/layout'
import { installId, updateTeamSettings } from '../../server/src/admin/settings'
import { ownerRecoveryUrl } from '../../server/src/auth/accounts'
import { HOSTED_BROKER_ORIGIN } from '../../server/src/integrations/google-drive/broker'
import { SERVICE_HOSTS } from '@mycel/shared/service-hosts'
import type { AppConfig } from '../../server/src/app-config'
import { FIELD_MESSAGES, type Locale } from '@mycel/shared/api'
import { NAME_FORBIDDEN_FIELD } from '@mycel/shared'
const SEALED = { kid: '0123456789abcdef', epk: 'A'.repeat(87), iv: 'A'.repeat(16), ct: 'A'.repeat(40) } // well-formed, never opened

// argon2id with 64 MiB per hash, 4 at a time (auth/passwords.ts): the rate-limit cases hash dozens of passwords and take
// about 2 s alone, more on a busy machine; the 5 s default cut them off there
setDefaultTimeout(30_000)

describe('first-run setup', () => {
  let h: Harness
  beforeAll(async () => {
    h = await harness('setup')
    fs.mkdirSync(h.ctx.config.dataDir, { recursive: true })
    fs.writeFileSync(path.join(h.ctx.config.dataDir, 'setup-token'), SETUP_TOKEN + '\n')
    // the installer's copy for the administrator (sudo cat <base>/setup/code), next to another setup file it keeps
    const setupDir = resolveLayout(h.ctx.config).setupDir
    fs.mkdirSync(setupDir, { recursive: true })
    fs.writeFileSync(path.join(setupDir, 'code'), SETUP_TOKEN + '\n')
    fs.writeFileSync(path.join(setupDir, 'lan-cert.sha256'), 'x\n')
  })
  afterAll(() => h.close())

  test('status says setup is needed while no user exists', async () => {
    expect(await h.client().call('GET', '/api/setup')).toEqual({ needed: true, teamName: null, defaultLocale: 'en', ownerRecoveryUrl: null })
  })
  test('wrong token and weak passwords are refused', async () => {
    const c = h.client()
    const owner = { username: 'olga', name: 'Olga', password: OWNER_PW }
    const bad = await c.try('POST', '/api/setup', { setupToken: 'x'.repeat(32), teamName: 'Acme', owner })
    expect(bad.status).toBe(403)
    // before setup there is no team default yet: English (a Korean page sends its language and gets Korean)
    expect(bad.body.error.message).toContain('setup code')
    const badKo = await c.try('POST', '/api/setup', { setupToken: 'x'.repeat(32), teamName: 'Acme', owner }, { 'x-mycel-locale': 'ko' })
    expect(badKo.body.error.message).toContain('설정 코드')
    const weak = await c.try('POST', '/api/setup', { setupToken: SETUP_TOKEN, teamName: 'Acme', owner: { ...owner, password: 'password123' } })
    expect(weak.status).toBe(400)
    expect(weak.body.error.fields['body.owner.password']).toContain('common')
    const noCsrf = await c.try('POST', '/api/setup', { setupToken: SETUP_TOKEN, teamName: 'Acme', owner }, { 'x-mycel-csrf': '' })
    expect(noCsrf.status).toBe(403)
  })
  test('creates the owner, team settings, default folders and rules, and signs in with an HttpOnly cookie', async () => {
    const c = h.client()
    const res = await c.raw('POST', '/api/setup', { setupToken: SETUP_TOKEN, teamName: 'Acme', locale: 'en', owner: { username: 'Olga', name: 'Olga Owner', password: OWNER_PW } })
    expect(res.status).toBe(201)
    const cookie = res.headers.getSetCookie()[0]!
    expect(cookie).toMatch(/^mycel-dev-sid=[A-Za-z0-9_-]{40,}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/)
    const body = (await res.json()) as any
    expect(body.token).toBeUndefined()
    expect(body.me.user).toMatchObject({ id: 'olga', username: 'Olga', role: 'owner', mustChangePassword: false })
    expect(body.me.team).toEqual({ name: 'Acme', defaultLocale: 'en', browserAllowAll: true, webAllowAll: true, iconVersion: null, voiceInput: false, chatTrashRetentionDays: 7, trashRetentionDays: 30, projectCreators: 'members', autoMode: 'allowed' })
    const me = await c.call('GET', '/api/me')
    expect(me.user.id).toBe('olga')
    // the team's switch for Always allow off: the session says so, and the connector pages say it asks again after
    // something from outside (QA TC-2944); on (the default): absent
    expect(me.team.alwaysAllowOff).toBeUndefined()
    updateTeamSettings(h.ctx.db, { roomAlwaysAllow: false })
    try { expect((await c.call('GET', '/api/me')).team.alwaysAllowOff).toBe(true) }
    finally { updateTeamSettings(h.ctx.db, { roomAlwaysAllow: true }) }
    for (const d of ['shared', 'skills', 'groups', 'projects', 'users/olga']) expect(fs.statSync(path.join(h.ctx.files.fx.root, d)).isDirectory()).toBe(true)
    const folders = await c.call('GET', '/api/admin/folders')
    const rules = Object.fromEntries(folders.items.map((f: any) => [f.path, f.rules.map((r: any) => `${r.subjectType}:${r.subjectId}:${r.access}`).sort()]))
    // (skills/ also carries the managed marker role admin: write, which the API does not show)
    expect(rules).toEqual({ shared: ['everyone:null:write'], skills: ['everyone:null:read'] })
    expect(h.ctx.db.query("SELECT 1 FROM folder_rules r JOIN folders f ON f.id = r.folder_id WHERE f.path = 'skills' AND r.subject_type = 'role' AND r.subject_id = 'admin' AND r.access = 'write'").get()).not.toBeNull()
    expect(fs.existsSync(path.join(h.ctx.config.dataDir, 'setup-token'))).toBe(false)
    // QA TC-211: the administrator's copy of the spent code goes too; the folder's other files stay
    const setupDir = resolveLayout(h.ctx.config).setupDir
    expect(fs.existsSync(path.join(setupDir, 'code'))).toBe(false)
    expect(fs.existsSync(path.join(setupDir, 'lan-cert.sha256'))).toBe(true)
    expect(h.ctx.config.setupToken).toBeNull()
  })
  test('cannot run twice; status now shows the team', async () => {
    const r = await h.client().try('POST', '/api/setup', { setupToken: SETUP_TOKEN, teamName: 'Evil', owner: { username: 'mallory', name: 'M', password: OWNER_PW } })
    expect(r.status).toBe(409)
    expect(await h.client().call('GET', '/api/setup')).toEqual({ needed: false, teamName: null, defaultLocale: 'en', ownerRecoveryUrl: null }) // round 4: no team name to anonymous visitors
  })
})

// GET /api/setup from the internet does not say whether the team is set up yet (owner, 2026-11-11, TC-194): through the
// relay only a visitor with the setup token (the setup link) learns that setup is needed; this server and the office
// network see the real answer (installers, demo scripts). The office internet address: office-tunnel.test.ts.
describe('setup status through the relay', () => {
  let h: Harness
  const relay = (ip = '203.0.113.7') => h.client({ via: 'relay', ip })
  const TOKEN = 'x-mycel-setup-token'
  beforeAll(async () => { h = await harness('setup-relay') })
  afterAll(() => h.close())

  test('signed out without the token: needed is false, as for a team that is set up', async () => {
    expect(await relay().call('GET', '/api/setup')).toEqual({ needed: false, teamName: null, defaultLocale: 'en', ownerRecoveryUrl: null })
    // a relay that reports a loopback client (a relay on this machine) is still the relay
    expect((await relay('127.0.0.1').call('GET', '/api/setup')).needed).toBe(false)
    // a wrong token: false too
    expect((await relay().call('GET', '/api/setup', undefined, { [TOKEN]: 'x'.repeat(32) })).needed).toBe(false)
  })
  test('this server and the office network see that setup is needed, without a token', async () => {
    expect((await h.client({ via: 'direct', ip: '127.0.0.1' }).call('GET', '/api/setup')).needed).toBe(true)
    expect((await h.client({ via: 'direct', ip: '192.168.1.50' }).call('GET', '/api/setup')).needed).toBe(true)
    expect((await h.client({ via: 'test', ip: '127.0.0.1' }).call('GET', '/api/setup')).needed).toBe(true)
  })
  test('POST with a made-up token: the same 403 before and after setup through the relay (not a 409)', async () => {
    const owner = { username: 'olga', name: 'Olga', password: OWNER_PW }
    before = await relay('198.51.100.40').try('POST', '/api/setup', { setupToken: 'y'.repeat(32), teamName: 'Acme', owner })
    expect(before.status).toBe(403)
    expect(before.body.error.code).toBe('forbidden')
  })
  let before: { status: number; body: any }
  test('with the setup token the setup page still opens through the relay, and setup works there', async () => {
    const c = relay('198.51.100.9')
    expect(await c.call('GET', '/api/setup', undefined, { [TOKEN]: SETUP_TOKEN })).toEqual({ needed: true, teamName: null, defaultLocale: 'en', ownerRecoveryUrl: null })
    const r = await c.raw('POST', '/api/setup', { setupToken: SETUP_TOKEN, teamName: 'Acme', locale: 'en', owner: { username: 'olga', name: 'Olga', password: OWNER_PW } })
    expect(r.status).toBe(201)
    // set up: the spent token says false like any other, and so does every other way in
    expect((await relay('198.51.100.9').call('GET', '/api/setup', undefined, { [TOKEN]: SETUP_TOKEN })).needed).toBe(false)
    expect((await relay().call('GET', '/api/setup')).needed).toBe(false)
    expect((await h.client({ via: 'direct', ip: '127.0.0.1' }).call('GET', '/api/setup')).needed).toBe(false)
  })
  test('after setup: the relay still answers a made-up token with the same counted 403; this server keeps the 409', async () => {
    const owner = { username: 'mallory', name: 'M', password: OWNER_PW }
    const after = await relay('198.51.100.40').try('POST', '/api/setup', { setupToken: 'y'.repeat(32), teamName: 'Acme', owner })
    // the same answer but for the request id
    const same = (r: { status: number; body: any }) => [r.status, { ...r.body.error, requestId: undefined }]
    expect(same(after)).toEqual(same(before))
    // the spent token is no different
    expect(same(await relay('198.51.100.41').try('POST', '/api/setup', { setupToken: SETUP_TOKEN, teamName: 'Acme', owner }))).toEqual(same(before))
    expect((await h.client({ via: 'direct', ip: '127.0.0.1' }).try('POST', '/api/setup', { setupToken: 'y'.repeat(32), teamName: 'Acme', owner })).status).toBe(409)
  })
})

describe('setup status through the relay: wrong tokens are limited like on POST /api/setup', () => {
  let h: Harness
  beforeAll(async () => { h = await harness('setup-relay-limit') })
  afterAll(() => h.close())

  test('after the limit even the right token gets a 429 from that address; another address is not affected', async () => {
    const c = h.client({ via: 'relay', ip: '203.0.113.20' })
    for (let i = 0; i < DEFAULT_LIMITS.perTokenIp; i++) expect((await c.call('GET', '/api/setup', undefined, { 'x-mycel-setup-token': `guess-${i}`.padEnd(32, 'x') })).needed).toBe(false)
    const r = await c.try('GET', '/api/setup', undefined, { 'x-mycel-setup-token': SETUP_TOKEN })
    expect(r.status).toBe(429)
    // no token, no count and no refusal: a plain visit still gets the sign-in page's answer
    expect((await c.call('GET', '/api/setup')).needed).toBe(false)
    expect((await h.client({ via: 'relay', ip: '198.51.100.30' }).call('GET', '/api/setup', undefined, { 'x-mycel-setup-token': SETUP_TOKEN })).needed).toBe(true)
  })
  test('POST /api/setup through the relay shares the limit: over it, a 429 before any setup state is looked at', async () => {
    const r = await h.client({ via: 'relay', ip: '203.0.113.20' }).try('POST', '/api/setup', { setupToken: SETUP_TOKEN, teamName: 'Acme', owner: { username: 'olga', name: 'Olga', password: OWNER_PW } })
    expect(r.status).toBe(429)
  })
})

// A hosted team's owner who forgot the password resets it on the hosting console (QA TC-6062): GET /api/setup names the
// console's fixed /recover page, the same for every team, never this team's host, slug, install id or a token.
describe('setup status: owner recovery page', () => {
  const HOST = 'acme-recovery.trina.test'
  let hosted: Harness
  let self: Harness
  beforeAll(async () => {
    hosted = await harness('setup-recovery-hosted', { deployment: 'hosted', publicOrigins: [`https://${HOST}`] } as Partial<AppConfig>)
    self = await harness('setup-recovery-self', { tunnel: { host: HOST, allowFrom: [], countries: [] } } as Partial<AppConfig>)
    await withOwner(hosted)
    await withOwner(self)
  })
  afterAll(() => { hosted.close(); self.close() })

  test('hosted: the console origin + /recover only, on every way in', async () => {
    const want = `https://${SERVICE_HOSTS.accountHost}/recover`
    for (const via of ['relay', 'direct', 'test'] as const) {
      const s = await hosted.client({ via, ip: '203.0.113.70' }).call('GET', '/api/setup')
      expect(s.ownerRecoveryUrl).toBe(want)
      const u = new URL(s.ownerRecoveryUrl)
      expect(u.pathname).toBe('/recover')
      expect(u.search).toBe('')
      expect(u.hash).toBe('')
    }
    // nothing team-specific in the whole answer: no host, slug, install id or setup token
    const raw = JSON.stringify(await hosted.client({ via: 'relay', ip: '203.0.113.71' }).call('GET', '/api/setup'))
    for (const secret of [HOST, 'acme-recovery', installId(hosted.ctx.db), SETUP_TOKEN]) expect(raw).not.toContain(secret)
  })
  test('the Drive broker setting does not decide it', () => {
    expect(ownerRecoveryUrl({ deployment: 'hosted' } as AppConfig)).toBe(`${HOSTED_BROKER_ORIGIN}/recover`)
    expect(ownerRecoveryUrl({ deployment: 'hosted' } as AppConfig, null)).toBeNull()
  })
  test('self-installed (with a public address of its own): null', async () => {
    expect((await self.client({ via: 'relay', ip: '203.0.113.72' }).call('GET', '/api/setup')).ownerRecoveryUrl).toBeNull()
    expect(ownerRecoveryUrl({} as AppConfig)).toBeNull()
  })
})

describe('sign-in and sessions', () => {
  let h: Harness
  let owner: Client
  beforeAll(async () => { h = await harness('login'); owner = await withOwner(h) })
  afterAll(() => h.close())

  test('cookie sign-in: username is case-insensitive; wrong password gives one message for both cases', async () => {
    const c = h.client()
    const me = await c.login('OLGA', OWNER_PW)
    expect(me.me.user.id).toBe('olga')
    const wrong = await h.client().try('POST', '/api/auth/login', { username: 'olga', password: 'nope nope nope' })
    const unknown = await h.client().try('POST', '/api/auth/login', { username: 'nobody', password: 'nope nope nope' })
    expect(wrong.status).toBe(401)
    expect(unknown.status).toBe(401)
    expect(wrong.body.error.message).toBe(unknown.body.error.message)
  })
  test('https uses the __Host- cookie with Secure', async () => {
    const res = await h.fetch('/api/auth/login', { method: 'POST', base: 'https://acme.treesoop.com', headers: { 'content-type': 'application/json', 'x-mycel-csrf': '1' }, body: JSON.stringify({ username: 'olga', password: OWNER_PW }) })
    expect(res.status).toBe(200)
    expect(res.headers.getSetCookie()[0]).toMatch(/^__Host-sid=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/)
    const sid = res.headers.getSetCookie()[0]!.split(';')[0]!
    const me = await h.fetch('/api/me', { base: 'https://acme.treesoop.com', headers: { cookie: sid } })
    expect(me.status).toBe(200)
  })
  test('bearer sign-in returns the token once, works without CSRF header; cookie requests need it', async () => {
    const app = h.client()
    const r = await app.call('POST', '/api/auth/login', { username: 'olga', password: OWNER_PW, tokenMode: 'bearer', client: 'mobile' })
    expect(r.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(app.lastHeaders!.getSetCookie()).toEqual([])
    expect((await app.call('GET', '/api/me')).session.client).toBe('mobile')
    expect((await app.try('PATCH', '/api/me', { name: 'Olga O' }, { 'x-mycel-csrf': '' })).status).toBe(200)
    const web = h.client()
    await web.login('olga', OWNER_PW)
    expect((await web.try('PATCH', '/api/me', { name: 'Olga O' }, { 'x-mycel-csrf': '' })).status).toBe(403)
    // tokens are stored hashed only
    const rows = h.ctx.db.query('SELECT token_hash FROM sessions').all() as { token_hash: string }[]
    expect(rows.some((x) => x.token_hash === r.token)).toBe(false)
    expect(rows.every((x) => /^[0-9a-f]{64}$/.test(x.token_hash))).toBe(true)
  })
  test('WebSocket bearer subprotocol resolves the session (mobile shells)', async () => {
    const app = h.client()
    const { token } = await app.call('POST', '/api/auth/login', { username: 'olga', password: OWNER_PW, tokenMode: 'bearer' })
    const auth = await h.auth.resolve(new Request('http://team.localhost/api/ws', { headers: { 'sec-websocket-protocol': `mycel.v1, mycel.bearer.${token}` } }), { ip: null, via: 'test' })
    expect(auth?.user.id).toBe('olga')
    expect(auth?.via).toBe('bearer')
  })
  test('logout ends only this session and clears the cookie', async () => {
    const a = h.client(), b = h.client()
    await a.login('olga', OWNER_PW)
    await b.login('olga', OWNER_PW)
    const sid = (await a.call('GET', '/api/me')).session.id
    const res = await a.raw('POST', '/api/auth/logout')
    expect(res.status).toBe(204)
    expect(res.headers.getSetCookie()[0]).toContain('Max-Age=0')
    expect(h.hub.events.some((e) => e.kind === 'disconnectSession' && e.target === sid)).toBe(true)
    expect((await a.try('GET', '/api/me')).status).toBe(401)
    expect((await b.try('GET', '/api/me')).status).toBe(200)
  })
  test('my sessions: list with current flag, revoke own device, never someone else\'s', async () => {
    const a = h.client(), b = h.client()
    await a.login('olga', OWNER_PW)
    await b.login('olga', OWNER_PW)
    const list = await a.call('GET', '/api/me/sessions')
    const mine = list.items.find((s: any) => s.current)
    const other = list.items.find((s: any) => !s.current)
    expect(mine && other).toBeTruthy()
    const bid = (await b.call('GET', '/api/me')).session.id
    await a.call('DELETE', `/api/me/sessions/${bid}`)
    expect((await b.try('GET', '/api/me')).status).toBe(401)
    const m = await addMember(h, owner, { username: 'mike' })
    const mikeSid = (await m.client.call('GET', '/api/me')).session.id
    expect((await a.try('DELETE', `/api/me/sessions/${mikeSid}`)).status).toBe(404)
    expect((await m.client.try('GET', '/api/me')).status).toBe(200)
  })
  test('expired sessions are refused and removed', async () => {
    const c = h.client()
    await c.login('olga', OWNER_PW)
    const sid = (await c.call('GET', '/api/me')).session.id
    h.ctx.db.query('UPDATE sessions SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), sid)
    expect((await c.try('GET', '/api/me')).status).toBe(401)
    expect(h.ctx.db.query('SELECT 1 FROM sessions WHERE id = ?').get(sid)).toBeNull()
  })
  test('a name with a line break or an invisible character is refused in plain words; one saved before the rule still loads', async () => {
    const c = h.client()
    await c.login('olga', OWNER_PW)
    const before = (await c.call('GET', '/api/me')).user
    for (const name of ['Olga\nhttps://evil.example/x', 'Olga\u2028x', 'Ol\u200bga', 'Olga\u202ex', 'Ol\u0007ga']) {
      for (const [method, p] of [['PATCH', '/api/me'], ['PATCH', '/api/me/profile']] as const) {
        const r = await c.try(method, p, { name })
        expect(r.status).toBe(400)
        expect(r.body.error.code).toBe('validation')
        expect(r.body.error.message).toBe(FIELD_MESSAGES[NAME_FORBIDDEN_FIELD][before.locale as Locale])
      }
    }
    // the person's language
    await c.call('PATCH', '/api/me', { locale: 'ko' })
    expect((await c.try('PATCH', '/api/me', { name: 'Olga\nx' })).body.error.message).toBe(FIELD_MESSAGES[NAME_FORBIDDEN_FIELD].ko)
    await c.call('PATCH', '/api/me', { locale: before.localeChoice })
    // names people write keep working: letters of any script, an emoji sequence with its joiner, spaces at the ends trimmed
    for (const name of ['김 올가', 'Olga \u{1F469}\u200d\u{1F4BB}', '  Olga O  ']) expect((await c.call('PATCH', '/api/me', { name })).user.name).toBe(name.trim())
    // a name saved before the rule is read as it is
    h.ctx.db.query('UPDATE users SET name = ? WHERE id = ?').run('Olga\nOld', before.id)
    expect((await c.call('GET', '/api/me')).user.name).toBe('Olga\nOld')
    await c.call('PATCH', '/api/me', { name: before.name })
  })
  test('PATCH /api/me merges preferences', async () => {
    const c = h.client()
    await c.login('olga', OWNER_PW)
    await c.call('PATCH', '/api/me', { prefs: { theme: 'dark', engine: 'codex' } })
    const me = await c.call('PATCH', '/api/me', { prefs: { theme: 'light' }, locale: 'id' })
    expect(me.user.prefs).toEqual({ theme: 'light', engine: 'codex' })
    expect(me.user.locale).toBe('id')
  })
  test('the text size is one of the five steps, kept with the other preferences (no migration: prefs is JSON)', async () => {
    const c = h.client()
    await c.login('olga', OWNER_PW)
    const before = (await c.call('GET', '/api/me')).user.prefs
    let me = await c.call('PATCH', '/api/me', { prefs: { textSize: 'largest' } })
    expect(me.user.prefs).toEqual({ ...before, textSize: 'largest' })
    expect((await c.try('PATCH', '/api/me', { prefs: { textSize: 'huge' } })).status).toBe(400)
    me = await c.call('PATCH', '/api/me', { prefs: { theme: 'dark' } })
    expect(me.user.prefs.textSize).toBe('largest')
    expect((await c.call('GET', '/api/me')).user.prefs.textSize).toBe('largest')
    // a step this version does not know (stored by a later one) reads as none and hides nothing else
    const id = (await c.call('GET', '/api/me')).user.id
    h.ctx.db.query('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify({ theme: 'dark', textSize: 'huge' }), id)
    expect((await c.call('GET', '/api/me')).user.prefs).toEqual({ theme: 'dark' })
  })

  test('my lists\' folds are kept on the account, beside the other preferences (docs/decisions/20261116-collapsible-chat-sections.md)', async () => {
    const c = h.client()
    await c.login('olga', OWNER_PW)
    const id = (await c.call('GET', '/api/me')).user.id
    h.ctx.db.query('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify({ theme: 'dark' }), id)
    const folds = { 'section:chats:team': 'folded', 'room-folder:0193b6a2-7c1d-7000-8000-000000000001': 'folded', 'section:projects:other': 'open' }
    let me = await c.call('PATCH', '/api/me', { prefs: { listFolds: folds } })
    expect(me.user.prefs).toEqual({ theme: 'dark', listFolds: folds })
    // another device (a second sign-in) reads them
    const other = h.client()
    await other.login('olga', OWNER_PW)
    expect((await other.call('GET', '/api/me')).user.prefs.listFolds).toEqual(folds)
    // a later save of another preference keeps them; a new map replaces the old one whole
    me = await c.call('PATCH', '/api/me', { prefs: { theme: 'light' } })
    expect(me.user.prefs.listFolds).toEqual(folds)
    me = await c.call('PATCH', '/api/me', { prefs: { listFolds: { 'section:chats:team': 'open' } } })
    expect(me.user.prefs.listFolds).toEqual({ 'section:chats:team': 'open' })
    // refused: a value that is not open/folded, a key that is not a fold key, more than 200 folds
    expect((await c.try('PATCH', '/api/me', { prefs: { listFolds: { 'section:chats:team': 'hidden' } } })).status).toBe(400)
    expect((await c.try('PATCH', '/api/me', { prefs: { listFolds: { '<b>': 'open' } } })).status).toBe(400)
    const many = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`room-folder:f${i}`, 'folded']))
    expect((await c.try('PATCH', '/api/me', { prefs: { listFolds: many } })).status).toBe(400)
    // null: forgotten
    me = await c.call('PATCH', '/api/me', { prefs: { listFolds: null } })
    expect(me.user.prefs.listFolds).toBeUndefined()
    // a stored value that does not read reads as none and hides nothing else
    h.ctx.db.query('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify({ theme: 'dark', listFolds: { x: 1 } }), id)
    expect((await c.call('GET', '/api/me')).user.prefs).toEqual({ theme: 'dark' })
  })

  test('"Don\'t ask again" on the @everyone question is my own preference, on every device; null asks again (QA TC-4864)', async () => {
    const c = h.client()
    await c.login('olga', OWNER_PW)
    const id = (await c.call('GET', '/api/me')).user.id
    h.ctx.db.query('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify({ theme: 'dark' }), id)
    let me = await c.call('PATCH', '/api/me', { prefs: { mentionAllAsk: 'off' } })
    expect(me.user.prefs).toEqual({ theme: 'dark', mentionAllAsk: 'off' })
    const other = h.client()
    await other.login('olga', OWNER_PW)
    expect((await other.call('GET', '/api/me')).user.prefs.mentionAllAsk).toBe('off')
    // another preference saved later keeps it
    me = await c.call('PATCH', '/api/me', { prefs: { theme: 'light' } })
    expect(me.user.prefs.mentionAllAsk).toBe('off')
    // only 'off' or null
    expect((await c.try('PATCH', '/api/me', { prefs: { mentionAllAsk: 'on' } })).status).toBe(400)
    expect((await c.try('PATCH', '/api/me', { prefs: { mentionAllAsk: true } })).status).toBe(400)
    // null (Settings › "Ask before notifying everyone" on): asked again
    me = await c.call('PATCH', '/api/me', { prefs: { mentionAllAsk: null } })
    expect(me.user.prefs.mentionAllAsk).toBeUndefined()
    expect((await other.call('GET', '/api/me')).user.prefs).toEqual({ theme: 'light' })
    // a stored value that does not read reads as absent (asks) and hides nothing else
    h.ctx.db.query('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify({ theme: 'dark', mentionAllAsk: 'never' }), id)
    expect((await c.call('GET', '/api/me')).user.prefs).toEqual({ theme: 'dark' })
  })
})

describe('password change and forced change', () => {
  let h: Harness
  let owner: Client
  beforeAll(async () => { h = await harness('password'); owner = await withOwner(h) })
  afterAll(() => h.close())

  test('a new member must change the temporary password before anything else', async () => {
    const r = await owner.call('POST', '/api/admin/users', { username: 'nina', name: 'Nina', role: 'member' })
    expect(r.temporaryPassword).toMatch(/^[a-z]{4,7}[0-9]{4}$/)
    expect(r.user.mustChangePassword).toBe(true)
    const c = h.client()
    const login = await c.login('nina', r.temporaryPassword)
    expect(login.me.user.mustChangePassword).toBe(true)
    const blocked = await c.try('PATCH', '/api/me', { name: 'N' })
    expect(blocked.status).toBe(403)
    expect(blocked.body.error.code).toBe('password_change_required')
    expect((await c.try('GET', '/api/me')).status).toBe(200)
    const same = await c.try('POST', '/api/auth/password', { newPassword: r.temporaryPassword })
    expect(same.status).toBe(400)
    expect(same.body.error.fields['body.newPassword']).toBe('same as current')
    // right after signing in with the temporary password only the new one is needed
    await c.call('POST', '/api/auth/password', { newPassword: 'north star picks 9' })
    expect((await c.call('PATCH', '/api/me', { name: 'Nina K' })).user.name).toBe('Nina K')
  })
  test('changing the password ends every other session, keeps this one; the old password stops working', async () => {
    const m = await addMember(h, owner, { username: 'paul' })
    const other = h.client()
    await other.login('paul', m.password)
    const otherSid = (await other.call('GET', '/api/me')).session.id
    const wrong = await m.client.try('POST', '/api/auth/password', { currentPassword: 'not it at all', newPassword: 'purple new garden 99' })
    expect(wrong.status).toBe(403)
    const weak = await m.client.try('POST', '/api/auth/password', { currentPassword: m.password, newPassword: 'paul' })
    expect(weak.status).toBe(400)
    expect(weak.body.error.fields['body.newPassword']).toContain('8')
    // a normal session (not right after a temporary sign-in) must give the current password
    const noCurrent = await m.client.try('POST', '/api/auth/password', { newPassword: 'purple new garden 99' })
    expect(noCurrent.status).toBe(400)
    expect(noCurrent.body.error.fields['body.currentPassword']).toBe('required')
    h.hub.events = []
    await m.client.call('POST', '/api/auth/password', { currentPassword: m.password, newPassword: 'purple new garden 99' })
    expect((await m.client.try('GET', '/api/me')).status).toBe(200)
    expect((await other.try('GET', '/api/me')).status).toBe(401)
    expect(h.hub.events).toEqual([{ kind: 'disconnectSession', target: otherSid, data: 'password_changed' }])
    expect((await h.client().try('POST', '/api/auth/login', { username: 'paul', password: m.password })).status).toBe(401)
    await h.client().login('paul', 'purple new garden 99')
  })
  test('disabling an account ends its sessions now; its right password then hears the truth, a wrong one the usual words (QA TC-2582)', async () => {
    const m = await addMember(h, owner, { username: 'dora' })
    h.hub.events = []
    await owner.call('PATCH', `/api/admin/users/${m.id}`, { status: 'disabled' })
    expect(h.hub.events).toContainEqual({ kind: 'disconnectUser', target: m.id, data: 'disabled' })
    expect((await m.client.try('GET', '/api/me')).status).toBe(401)
    // the right password: who can switch it back on (it still opens nothing: no session)
    const r = await h.client().try('POST', '/api/auth/login', { username: 'dora', password: m.password })
    expect(r.status).toBe(401)
    expect(r.body.error.message).toBe('이 계정은 꺼져 있어요. 팀장이나 관리자에게 물어봐 주세요.')
    expect(r.body.error.params).toEqual({ reason: 'account_off' })
    expect(r.headers.get('set-cookie')).toBeNull()
    expect(r.body.me).toBeUndefined()
    // a wrong password for it, and a username nobody has: the same generic words, no reason (nothing says who exists)
    const wrong = await h.client().try('POST', '/api/auth/login', { username: 'dora', password: 'not her password 1' })
    const nobody = await h.client().try('POST', '/api/auth/login', { username: 'nobody-here', password: m.password })
    for (const x of [wrong, nobody]) {
      expect(x.status).toBe(401)
      expect(x.body.error.message).toContain('아이디 또는 비밀번호')
      expect(x.body.error.params).toBeUndefined()
    }
  })
  test('password rule: 8-128 characters, not the username, not a common one; nothing else', () => {
    expect(passwordProblem('short12')).toBe('at least 8 characters')
    expect(passwordProblem('비밀번호하나둘')).toBe('at least 8 characters')
    expect(passwordProblem('x'.repeat(129))).toBe('at most 128 characters')
    expect(passwordProblem('x'.repeat(127) + 'y')).toBeNull()
    for (const pw of ['12345678', '123456789', '1234567890', '87654321', '23456789', '11111111', '00000000', 'aaaaaaaa', 'password', 'Password1', 'qwerty123', 'QWERTYUIOP', '1q2w3e4r', 'iloveyou', 'qwer1234'])
      expect(passwordProblem(pw), pw).toBe('this password is too common')
    expect(passwordProblem('kim2026k', { username: 'KIM2026K' })).toBe('must not be the username')
    // easy is fine now: no character classes, no "different characters" or repeat rules
    for (const pw of ['tiger427', 'maple2026', 'abcabcab', 'kim20260', 'sunflower', '한국어비밀번호입니다']) expect(passwordProblem(pw, { username: 'kim' }), pw).toBeNull()
    expect(new Set(Array.from({ length: 50 }, temporaryPassword)).size).toBeGreaterThanOrEqual(49)
    for (let i = 0; i < 200; i++) {
      const t = temporaryPassword()
      expect(t).toMatch(/^[a-z]{4,7}[0-9]{4}$/)
      expect(passwordProblem(t)).toBeNull()
    }
  })
  test('weak password messages say why, in the person\'s language', () => {
    expect(weakPasswordMessage('must not be the username', 'ko')).toBe('더 안전한 비밀번호를 정해 주세요. 아이디와 같은 비밀번호는 쓸 수 없어요.')
    expect(weakPasswordMessage('at least 8 characters', 'en')).toBe('Please choose a stronger password. Use at least 8 characters.')
    expect(weakPasswordMessage('at least 8 characters', 'ko')).toBe('더 안전한 비밀번호를 정해 주세요. 8자 이상이어야 해요.')
    expect(weakPasswordMessage('something new', 'id')).toBe('Pilih kata sandi yang lebih kuat.')
    for (const pw of ['short', 'qwertyuiop', 'x'.repeat(200)]) expect(weakPasswordMessage(passwordProblem(pw)!, 'ko')).not.toBe('더 안전한 비밀번호를 정해 주세요.')
  })
})

describe('rate limits (per account and per real client IP)', () => {
  let h: Harness
  let owner: Client
  beforeAll(async () => {
    h = await harness('ratelimit')
    owner = await withOwner(h)
    await addMember(h, owner, { username: 'amy', password: 'apple orange tree 11' })
    await addMember(h, owner, { username: 'ben', password: 'blue ocean wave 22' })
  })
  afterAll(() => h.close())
  const attempt = (username: string, password: string, ip: string | null, via: 'direct' | 'relay' = 'direct', headers: Record<string, string> = {}) =>
    h.fetch('/api/auth/login', { method: 'POST', ip, via, headers: { 'content-type': 'application/json', 'x-mycel-csrf': '1', ...headers }, body: JSON.stringify({ username, password }) })

  test('the account locks after 10 failures from any IPs, even for the right password; the window reopens it', async () => {
    for (let i = 0; i < DEFAULT_LIMITS.perAccount; i++) expect((await attempt('amy', 'wrong password!', `198.51.100.${i}`)).status).toBe(401)
    const locked = await attempt('amy', 'apple orange tree 11', '198.51.100.200')
    expect(locked.status).toBe(429)
    const body = (await locked.json()) as any
    expect(body.error.code).toBe('rate_limited')
    expect(body.error.retryAfter).toBeGreaterThan(0)
    expect(Number(locked.headers.get('retry-after'))).toBe(body.error.retryAfter)
    // other accounts are not affected
    expect((await attempt('ben', 'blue ocean wave 22', '198.51.100.200')).status).toBe(200)
    h.advance(DEFAULT_LIMITS.windowMs + 1000)
    expect((await attempt('amy', 'apple orange tree 11', '198.51.100.200')).status).toBe(200)
    // success cleared the account's failures
    expect((await attempt('amy', 'wrong password!', '198.51.100.9')).status).toBe(401)
    expect((await attempt('amy', 'apple orange tree 11', '198.51.100.9')).status).toBe(200)
  })
  test('a switched-off account: its right password still counts toward the account limit (QA TC-2582)', async () => {
    h.advance(DEFAULT_LIMITS.windowMs + 1000)
    const m = await addMember(h, owner, { username: 'cleo', password: 'calm river stone 33' })
    await owner.call('PATCH', `/api/admin/users/${m.id}`, { status: 'disabled' })
    for (let i = 0; i < DEFAULT_LIMITS.perAccount; i++) {
      const r = await attempt('cleo', 'calm river stone 33', `198.51.100.${50 + i}`)
      expect(r.status).toBe(401)
      expect(((await r.json()) as any).error.params).toEqual({ reason: 'account_off' })
    }
    // locked like any account: the same 429 for the right and a wrong password, nothing more said
    expect((await attempt('cleo', 'calm river stone 33', '198.51.100.99')).status).toBe(429)
    expect((await attempt('cleo', 'wrong password!', '198.51.100.98')).status).toBe(429)
  })
  test('one IP is limited across accounts; X-Forwarded-For / CF-Connecting-IP are ignored; other IPs still work', async () => {
    h.advance(DEFAULT_LIMITS.windowMs + 1000)
    for (let i = 0; i < DEFAULT_LIMITS.perIp; i++) {
      const r = await attempt(`ghost${i % 25}`, 'whatever pw 123', '203.0.113.5', 'direct', { 'x-forwarded-for': `192.0.2.${i}`, 'cf-connecting-ip': `192.0.2.${i}` })
      expect(r.status).toBe(401)
    }
    expect((await attempt('ben', 'blue ocean wave 22', '203.0.113.5', 'direct', { 'x-forwarded-for': '192.0.2.250' })).status).toBe(429)
    expect((await attempt('ben', 'blue ocean wave 22', '203.0.113.6')).status).toBe(200)
  })
  test('through the relay the IP comes from the OPEN metadata (ctx.appFetch env), not from headers', async () => {
    h.advance(DEFAULT_LIMITS.windowMs + 1000)
    const viaRelay = (ip: string, password: string) => h.ctx.appFetch(new Request('https://acme.treesoop.com/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-mycel-csrf': '1', 'cf-connecting-ip': '192.0.2.1' }, body: JSON.stringify({ username: `relay-${Math.random()}`, password }),
    }), { ip, via: 'relay' })
    for (let i = 0; i < DEFAULT_LIMITS.perIp; i++) expect((await viaRelay('2001:db8::1', 'bad pw bad pw')).status).toBe(401)
    expect((await viaRelay('2001:db8::1', 'bad pw bad pw')).status).toBe(429)
    // an IPv6 client counts by its /64 (it can take any address in it): another address there is still limited,
    // another /64 is not
    expect((await viaRelay('2001:db8::2', 'bad pw bad pw')).status).toBe(429)
    expect((await viaRelay('2001:db8:0:1::2', 'bad pw bad pw')).status).toBe(401)
    const rows = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'auth.login_failed' ORDER BY id DESC LIMIT 1").get() as { detail: string }
    expect(JSON.parse(rows.detail)).toEqual({ ip: '2001:db8:0:1::2', via: 'relay' })
  })
  test('the shared address of the Mac itself: failed sign-ins with any usernames do not lock the team out', async () => {
    h.advance(DEFAULT_LIMITS.windowMs + 1000)
    // everyone at the server Mac or on an SSH tunnel signs in from 127.0.0.1
    for (let i = 0; i < DEFAULT_LIMITS.perIp + 5; i++) expect((await attempt(`ghost-loop${i}`, 'whatever pw 123', '127.0.0.1')).status).toBe(401)
    expect((await attempt('ben', 'blue ocean wave 22', '127.0.0.1')).status).toBe(200)
    expect((await attempt('amy', 'apple orange tree 11', '127.0.0.1')).status).toBe(200)
    // that address still has a (higher) limit across accounts
    h.advance(DEFAULT_LIMITS.windowMs + 1000)
    for (let i = 0; i < DEFAULT_LIMITS.perNetIp; i++) h.auth.limiter.fail([{ kind: 'net-ip', id: '127.0.0.1' }])
    expect((await attempt('ben', 'blue ocean wave 22', '127.0.0.1')).status).toBe(429)
    // and an address that is not the person's own network keeps the normal limit
    h.advance(DEFAULT_LIMITS.windowMs + 1000)
    for (let i = 0; i < DEFAULT_LIMITS.perIp; i++) expect((await attempt(`ghost-net${i}`, 'whatever pw 123', '203.0.113.77')).status).toBe(401)
    expect((await attempt('ben', 'blue ocean wave 22', '203.0.113.77')).status).toBe(429)
  })
  test('unknown client IP: only the account limit applies', async () => {
    h.advance(DEFAULT_LIMITS.windowMs + 1000)
    for (let i = 0; i < DEFAULT_LIMITS.perIp + 5; i++) expect((await attempt(`nobody${i}`, 'whatever pw 123', null)).status).toBe(401)
    expect((await attempt('ben', 'blue ocean wave 22', null)).status).toBe(200)
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM login_attempts WHERE key LIKE 'ip:%' AND at > ?").get(h.auth.now() - 1000)).toEqual({ n: 0 })
  })
  test('password re-entry (owner-reauth) and current-password checks are limited per person', async () => {
    h.advance(DEFAULT_LIMITS.windowMs + 1000)
    const m = await addMember(h, owner, { username: 'cara', password: 'cloud forest path 33' })
    for (let i = 0; i < DEFAULT_LIMITS.perReauth; i++) {
      expect((await m.client.try('POST', '/api/auth/password', { currentPassword: 'wrong wrong', newPassword: 'cloud desert road 44' })).status).toBe(403)
    }
    const r = await m.client.try('POST', '/api/auth/password', { currentPassword: 'cloud forest path 33', newPassword: 'cloud desert road 44' })
    expect(r.status).toBe(429)
    expect(await h.auth.verifyPassword('olga', OWNER_PW, { ip: null, via: 'test' })).toBe(true)
  })
  test('admin-reauth (the API engine) is limited per person like owner-reauth: wrong passwords count, then even the right one waits', async () => {
    h.advance(DEFAULT_LIMITS.windowMs + 1000)
    const adm = await addMember(h, owner, { username: 'adriana', role: 'admin', password: 'harbor lamp stone 55' })
    const body = (password: string) => ({ baseUrl: 'https://93.184.216.34/v1', model: 'm', password })
    for (let i = 0; i < DEFAULT_LIMITS.perReauth; i++) expect((await adm.client.try('PUT', '/api/admin/engines/api-config', body('wrong wrong'))).status).toBe(403)
    // the right password is now refused too (429)
    expect((await adm.client.try('PUT', '/api/admin/engines/api-config', body('harbor lamp stone 55'))).status).toBe(429)
    // other people are not affected
    expect(await h.auth.verifyPassword('olga', OWNER_PW, { ip: null, via: 'test' })).toBe(true)
  })
  test('failed sign-ins are audited with the real IP, never with the tried password', async () => {
    const rows = h.ctx.db.query("SELECT detail FROM audit_log WHERE action IN ('auth.login_failed','auth.rate_limited')").all() as { detail: string }[]
    expect(rows.length).toBeGreaterThan(10)
    for (const r of rows) expect(r.detail).not.toContain('password')
  })
  test('old attempts are swept', () => {
    h.advance(DEFAULT_LIMITS.windowMs + 1000)
    h.auth.limiter.sweep()
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM login_attempts').get()).toEqual({ n: 0 })
  })
})
