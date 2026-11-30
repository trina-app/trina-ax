// The company's own Google app for the whole Google family (server/src/integrations/google-drive/own-app.ts,
// docs/AGENTS/plan/20261113-0917-google-own-app.md): the one way a team connects Google Drive, Gmail, Calendar, Docs and
// Sheets (docs/decisions/20261130-google-broker-removed.md). Covered: without a client Google is off on hosted and
// self-installed servers alike, the cards can be set up and the company's app can be set, and the hosting service is
// never called (also with MYCEL_GOOGLE_DRIVE_BROKER_URL set); set → Google Drive and the four apps sign in directly with
// it; removed → Google off for all five, also after a restart while it was set; refused where the operator set a
// client, where a card has a client of its own, without a public address, and for a file missing a return address;
// members get 403; no client ID or secret in answers, the audit log or the log; old sign-ins (also ones made through
// the hosting service's retired data broker) and the team's shared account ask to reconnect and never crash; a
// non-Google connection is unchanged. Removal: an app's earlier setting comes back, a card changed since is left alone,
// a client someone wrote over it is left alone with the cards on it; restore from a backup (row without file). A team
// address change marks it stale; while set, no card has a setup of its own; the operator's file on disk counts even
// before a reload. Fake Google and library only.
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import { makeCApp, PEOPLE, type CApp, type Person } from '../lib/c-app'
import { APP_CLIENT, FakeGoogle, FakeLibrary, sessionRow } from '../lib/fake-google-apps'
import { FakeGoogleDrive } from '../lib/fake-google-drive'
import { googleAppsOf, type GoogleApps } from '../../server/src/integrations/google-apps/service'
import { clientSettingKey, setupOf } from '../../server/src/integrations/google-apps/config'
import { setSetting } from '../../server/src/admin/settings'
import { googleDriveOf, type GoogleDrive } from '../../server/src/integrations/google-drive/oauth'
import { OWN_APP_SETTING } from '../../server/src/integrations/google-drive/config'
import { ownAppStatus, probeGoogleClient, setOwnAppClientProbe } from '../../server/src/integrations/google-drive/own-app'
import { getSetting } from '../../server/src/admin/settings'
import { publicHostOf } from '../../server/src/system/deployment'
import { newId } from '../../server/src/db'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { connectionAad } from '../../server/src/integrations/connections/store'
import { refreshGoogleApp } from '../../server/src/integrations/google-apps/tokens'

setDefaultTimeout(60_000)

const HOST = 'acme.trina.test'
const DRIVE_BACK = `https://${HOST}/api/integrations/google-drive/callback`
const APPS_BACK = `https://${HOST}/api/integrations/google-apps/callback`
const APPS = ['gmail', 'calendar', 'docs', 'sheets'] as const
const webFile = (uris: string[]) => JSON.stringify({ web: { client_id: APP_CLIENT.clientId, client_secret: APP_CLIENT.clientSecret, project_id: 'acme', redirect_uris: uris } })

/** a console origin an operator may still have set: Google data apps never call it */
const CONSOLE = 'https://account.console.test'
let A: CApp, lib: FakeLibrary, google: FakeGoogle, gd: FakeGoogleDrive, drive: GoogleDrive, apps: GoogleApps, i = 0
/** every address the Google services asked */
const asked: string[] = []
const logs: string[] = []
const answers: string[] = []

beforeAll(() => { lib = new FakeLibrary().start(); process.env.MYCEL_GOOGLE_APPS_LIBRARY_URL = lib.url })
afterAll(() => { lib.stop(); delete process.env.MYCEL_GOOGLE_APPS_LIBRARY_URL })
beforeEach(async () => {
  A = await makeCApp('google-own-app-' + ++i)
  const cfg = A.ctx.config as any
  cfg.deployment = 'hosted'; cfg.publicOrigins = [`https://${HOST}`]; cfg.tunnel = null
  const log = A.ctx.log as any
  for (const level of ['debug', 'info', 'warn', 'error']) { const orig = log[level]?.bind(log); log[level] = (m: string, d?: unknown) => { logs.push(`${m} ${JSON.stringify(d ?? null)}`); orig?.(m, d) } }
  google = new FakeGoogle(lib); gd = new FakeGoogleDrive(); asked.length = 0
  for (const p of PEOPLE) sessionRow(A.ctx.db, p)
  start()
})
afterEach(async () => { setOwnAppClientProbe(null); await A?.close() })

const fetcher = async (raw: string, init: RequestInit = {}) => {
  asked.push(raw)
  if (raw.startsWith(CONSOLE)) return new Response(JSON.stringify({ ok: true }), { status: 200 })
  if (raw.startsWith('https://oauth2.googleapis.com/') || raw.startsWith('https://openidconnect.googleapis.com/') || raw.includes('/userinfo')) return google.fetch(raw, init)
  return gd.fetch(raw, init)
}
/** (Re)start the Google services as the server does: the client from disk. MYCEL_GOOGLE_DRIVE_BROKER_URL names a
 * console, as an operator may still have it: Drive and the apps never use it */
function start() {
  const saved = process.env.MYCEL_GOOGLE_DRIVE_BROKER_URL
  process.env.MYCEL_GOOGLE_DRIVE_BROKER_URL = CONSOLE
  try { drive = googleDriveOf(A.ctx, { fetch: fetcher }) } finally { if (saved === undefined) delete process.env.MYCEL_GOOGLE_DRIVE_BROKER_URL; else process.env.MYCEL_GOOGLE_DRIVE_BROKER_URL = saved }
  apps = googleAppsOf(A.ctx, { fetch: fetcher })
}
const call = async (as: Person, method: string, body?: unknown) => {
  const r = await A.json('/api/admin/google/own-app', { method, as, ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  answers.push(JSON.stringify(r.body))
  return r
}
const browser = (who: string) => ({ userId: who, sessionId: `${who}-session` })
/** nothing went to the hosting service's console */
const noConsole = () => expect(asked.filter((u) => u.startsWith(CONSOLE))).toEqual([])
/** a refresh token the hosting service's retired data broker sealed (opaque here) */
const SEALED = 'ev1.k1.' + 'A'.repeat(16) + '.' + 'B'.repeat(40)
/** Google connections an earlier client made, as rows: alice's own Drive (config_key `key`), bob's own Gmail and the
 * team's shared Gmail account (key `key:gmail`, or `drive:key` for one that followed Drive's). Returns bob's secret. */
function seed(key: string, refreshToken: string, mode: 'direct' | 'broker' = 'direct') {
  const now = new Date().toISOString(), later = new Date(Date.now() + 3600_000).toISOString()
  const dId = newId(), d = drive.store.seal('alice', dId, { accessToken: 'old-access', refreshToken, expiresAt: Date.now() - 1000 })
  A.ctx.db.query("INSERT INTO drive_connections(id,user_id,config_key,account,scopes,secret_enc,key_version,status,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'connected',?,?,?)")
    .run(dId, 'alice', key, JSON.stringify({ subject: 's', name: 'Alice', email: 'alice@acme.test' }), JSON.stringify(['https://www.googleapis.com/auth/drive.readonly']), d.enc, d.keyVersion, later, now, now)
  const secretOf = () => ({
    type: 'oauth', server: { issuer: null, authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth', tokenEndpoint: 'https://oauth2.googleapis.com/token', registrationEndpoint: null, revocationEndpoint: null },
    client: { clientId: mode === 'broker' ? 'hosting-service' : 'earlier.apps.googleusercontent.com', clientSecret: null, authMethod: 'none', redirectUri: APPS_BACK }, resource: null, scope: null,
    tokens: { accessToken: 'old-access', refreshToken, expiresAt: Date.now() - 1000 },
    google: { app: 'gmail', key: mode === 'broker' ? `${key}:gmail` : `drive:${key}`, mode },
  })
  for (const [scope, owner, slug] of [['personal', 'bob', 'gmail'], ['team', null, 'gmail']] as const) {
    const id = newId(), sealed = integrationsOf(A.ctx).box.seal(connectionAad({ id, scope, owner_user_id: owner }), secretOf())
    A.ctx.db.query(`INSERT INTO integrations (id, scope, owner_user_id, created_by, kind, name, slug, url, auth, auth_header, secret_enc, key_version, account, notes,
      write_policy, status, last_error, tools_json, tools_updated_at, last_used_at, version, created_at, updated_at, google_app)
      VALUES (?, ?, ?, 'carol', 'mcp', 'Gmail', ?, 'https://gmail.invalid/mcp', 'oauth', NULL, ?, ?, ?, NULL, 'ask', 'connected', NULL, '[]', NULL, NULL, 1, ?, ?, 'gmail')`)
      .run(id, scope, owner, slug, sealed.enc, sealed.keyVersion, JSON.stringify({ name: owner ?? 'Team', email: `${owner ?? 'team'}@acme.test` }), now, now)
  }
  return secretOf()
}
const noClient = () => {
  const text = answers.join('\n') + logs.join('\n') + JSON.stringify(A.ctx.db.query('SELECT * FROM audit_log').all())
  expect(text).not.toContain(APP_CLIENT.clientSecret)
  expect(text).not.toContain(APP_CLIENT.clientId)
  expect(JSON.stringify(A.ctx.db.query('SELECT * FROM settings').all())).not.toContain(APP_CLIENT.clientSecret)
}

test('the team public host: tunnel.host, else a hosted server\'s first https team address', () => {
  expect(publicHostOf({ publicOrigins: [], tunnel: { host: 'team.example.test', allowFrom: [], countries: [] } })).toBe('team.example.test')
  expect(publicHostOf({ publicOrigins: ['https://acme.trina.test'], deployment: 'hosted' })).toBe('acme.trina.test')
  expect(publicHostOf({ publicOrigins: ['http://acme.localhost:19100', 'https://acme.trina.test'], deployment: 'hosted' })).toBe('acme.trina.test')
  expect(publicHostOf({ publicOrigins: ['https://acme.trina.test'], deployment: 'self' })).toBeNull() // self-installed: tunnel.host only
  expect(publicHostOf({ publicOrigins: ['https://acme.trina.test/x'], deployment: 'hosted' })).toBeNull()
  expect(publicHostOf({ publicOrigins: [], deployment: 'hosted' })).toBeNull()
})

test('no client, hosted and self-installed alike: Google is off, the cards and the company\'s app can be set up, nothing goes to the hosting service', async () => {
  for (const kind of ['hosted', 'self'] as const) {
    if (kind === 'self') { const cfg = A.ctx.config as any; cfg.deployment = 'self'; cfg.publicOrigins = []; cfg.tunnel = { host: HOST, allowFrom: [], countries: [] }; start() }
    expect(drive.enabled).toBe(false)
    expect(drive.mode).toBe('off')
    expect((await A.json('/api/admin/google-drive', { as: 'carol' })).body).toMatchObject({ configured: false, source: 'none', canSetUp: true, blocked: null, redirectUri: DRIVE_BACK })
    for (const card of (await A.json('/api/admin/google-apps', { as: 'carol' })).body.apps) expect(card).toMatchObject({ configured: false, source: 'none', canSetUp: true, blocked: null, redirectUri: APPS_BACK })
    expect((await call('carol', 'GET')).body).toEqual({ available: true, blocked: null, active: false, stale: false, setBy: null, setAt: null, people: 0, shared: 0, returnAddresses: { drive: DRIVE_BACK, apps: APPS_BACK } })
    // a member's view: not set up, and no sign-in starts
    expect(drive.status('alice')).toMatchObject({ configured: false })
    expect(drive.status('alice')).not.toHaveProperty('hostedApp')
    for (const app of APPS) expect(apps.view('bob', app)).toMatchObject({ available: false, reason: 'not_set_up' })
    expect(apps.view('bob', 'gmail')).not.toHaveProperty('hostedApp')
    await expect(drive.begin('alice', 'alice-session')).rejects.toThrow('drive_not_configured')
    await expect(apps.authorize('bob', 'bob-session', 'gmail')).rejects.toThrow('google_app_not_set_up')
    // the old callback with a hosting service handoff is just an invalid return
    expect((await apps.callbackOutcome({ state: 'A'.repeat(43), handoff: 'B'.repeat(43) } as never, browser('bob'))).ok).toBe(false)
  }
  noConsole()
})

test('hosted: set once → Drive and the four apps sign in directly with it; members 403; no client anywhere', async () => {
  for (const m of ['GET', 'PUT', 'DELETE']) expect((await call('alice', m, m === 'PUT' ? { clientId: 'x', clientSecret: 'y' } : undefined)).status).toBe(403)
  const before = await call('carol', 'GET')
  expect(before.body).toEqual({ available: true, blocked: null, active: false, stale: false, setBy: null, setAt: null, people: 0, shared: 0, returnAddresses: { drive: DRIVE_BACK, apps: APPS_BACK } })
  // the downloaded file must list both return addresses
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK]) })).body.error.params.reason).toBe('client_redirect_apps')
  expect((await call('carol', 'PUT', { file: webFile([APPS_BACK]) })).body.error.params.reason).toBe('client_redirect_drive')
  expect((await call('carol', 'PUT', { file: JSON.stringify({ installed: {} }) })).body.error.params.reason).toBe('client_invalid')
  expect((await call('carol', 'PUT', { file: webFile([APPS_BACK]) })).status).toBe(400)
  expect(fs.existsSync(drive.clientFile)).toBe(false)

  const set = await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })
  expect(set.status).toBe(200)
  expect(set.body).toMatchObject({ available: true, active: true, setBy: { id: 'carol', name: 'Carol Park' }, people: 0, shared: 0 })
  expect(set.body).not.toHaveProperty('canGoBack')
  expect(set.body.setAt).toBeString()
  expect(fs.statSync(drive.clientFile).mode & 0o777).toBe(0o600)
  for (const app of APPS) expect(getSetting<{ by: string }>(A.ctx.db, clientSettingKey(app))).toEqual({ by: 'drive' })
  expect(A.ctx.db.query("SELECT detail FROM audit_log WHERE action='google.own_app_set'").all()).toEqual([{ detail: JSON.stringify({ replaced: false }) }])

  // all five sign in directly with the company's app
  expect(drive.mode).toBe('direct')
  const d = new URL((await drive.begin('alice', 'alice-session')).authorizationUrl)
  expect(d.hostname).toBe('accounts.google.com')
  expect(d.searchParams.get('client_id')).toBe(APP_CLIENT.clientId)
  expect(d.searchParams.get('redirect_uri')).toBe(DRIVE_BACK)
  for (const app of APPS) {
    expect(setupOf(A.ctx, app)).toMatchObject({ source: 'drive', mode: 'direct' })
    const u = new URL((await apps.authorize('bob', 'bob-session', app)).authorizationUrl)
    expect(u.hostname).toBe('accounts.google.com')
    expect(u.searchParams.get('client_id')).toBe(APP_CLIENT.clientId)
    expect(u.searchParams.get('redirect_uri')).toBe(APPS_BACK)
  }
  const f = await apps.authorize('erin', 'erin-session', 'gmail')
  expect(await apps.callback(google.authorize(f.authorizationUrl, 'erin'), browser('erin'))).toBe(true)
  expect(await apps.complete('erin', 'erin-session', 'gmail', f.flowId)).toMatchObject({ status: 'connected' })
  expect(google.tokenCalls.at(-1)!.get('redirect_uri')).toBe(APPS_BACK)
  // the cards keep no setup of their own while it is set, no address shown
  expect((await A.json('/api/admin/google-drive', { as: 'carol' })).body).toMatchObject({ configured: true, canSetUp: false, blocked: 'own_app', redirectUri: null })
  for (const card of (await A.json('/api/admin/google-apps', { as: 'carol' })).body.apps) expect(card).toMatchObject({ configured: true, canSetUp: false, blocked: 'own_app', redirectUri: null })

  // replaced with the ID and secret: still the company's app, audited as a replacement
  const again = await call('dana', 'PUT', { clientId: APP_CLIENT.clientId, clientSecret: APP_CLIENT.clientSecret })
  expect(again.body).toMatchObject({ active: true, setBy: { id: 'dana', name: 'Dana Choi' }, people: 1 })
  expect((A.ctx.db.query("SELECT detail FROM audit_log WHERE action='google.own_app_set' ORDER BY id").all() as { detail: string }[]).map((r) => r.detail)).toEqual([JSON.stringify({ replaced: false }), JSON.stringify({ replaced: true })])
  noClient()
  noConsole()
})

test('removed → Google off for all five at once, also after a restart while it was set', async () => {
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).status).toBe(200)
  // a restart while the company's app is set: its client is read again
  start()
  expect(drive.mode).toBe('direct')
  expect((await call('carol', 'GET')).body).toMatchObject({ available: true, active: true })

  const removed = await call('carol', 'DELETE')
  expect(removed.status).toBe(200)
  expect(removed.body).toMatchObject({ available: true, active: false, setBy: null, setAt: null })
  expect(fs.existsSync(drive.clientFile)).toBe(false)
  expect(getSetting(A.ctx.db, OWN_APP_SETTING)).toBeUndefined()
  for (const app of APPS) expect(getSetting<unknown>(A.ctx.db, clientSettingKey(app))).toBeUndefined()
  // there is nothing to go back to: Google is off until a company app is added again
  expect(drive.mode).toBe('off')
  expect(drive.enabled).toBe(false)
  for (const app of APPS) expect(setupOf(A.ctx, app)).toMatchObject({ source: 'none', mode: 'off' })
  await expect(drive.begin('alice', 'alice-session')).rejects.toThrow('drive_not_configured')
  await expect(apps.authorize('bob', 'bob-session', 'calendar')).rejects.toThrow('google_app_not_set_up')
  expect(A.ctx.db.query("SELECT detail FROM audit_log WHERE action='google.own_app_removed'").all()).toEqual([{ detail: '{}' }])
  // removing again changes nothing
  expect((await call('carol', 'DELETE')).body).toMatchObject({ active: false })
  expect(A.ctx.db.query("SELECT count(*) n FROM audit_log WHERE action='google.own_app_removed'").get()).toEqual({ n: 1 })
  noClient()
  noConsole()
})

test('refused where the operator set a client, where a card has a client of its own, and without a public address', async () => {
  // a Google client the operator set for one app (environment): not the page's to change
  process.env.MYCEL_GOOGLE_GMAIL_CLIENT_FILE = '/nonexistent/gmail.json'
  try {
    expect((await call('carol', 'GET')).body).toMatchObject({ available: false, blocked: 'server' })
    expect((await call('carol', 'PUT', { clientId: 'x', clientSecret: 'y' })).body.error.params.reason).toBe('server')
  } finally { delete process.env.MYCEL_GOOGLE_GMAIL_CLIENT_FILE }
  // a client.json the operator wrote (not this setting): left alone, removal does not delete it either
  drive.store.safeDirectory(true)
  fs.writeFileSync(drive.clientFile, JSON.stringify({ clientId: 'operator-client', clientSecret: 'operator-secret', redirectUri: DRIVE_BACK }), { mode: 0o600 })
  start()
  expect(ownAppStatus(A.ctx, {})).toMatchObject({ available: false, blocked: 'server', active: false })
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).status).toBe(409)
  await call('carol', 'DELETE')
  expect(fs.existsSync(drive.clientFile)).toBe(true)
  fs.rmSync(drive.clientFile)
  start()
  // no public address on the hosted server
  ;(A.ctx.config as any).publicOrigins = []
  expect(ownAppStatus(A.ctx, {})).toMatchObject({ available: false, blocked: 'public_host', returnAddresses: null })
  // a self-installed server with a public address: offered, as on a hosted one (no hosting service needed)
  const cfg = A.ctx.config as any
  cfg.deployment = 'self'; cfg.tunnel = { host: HOST, allowFrom: [], countries: [] }
  start()
  expect((await call('carol', 'GET')).body).toMatchObject({ available: true, blocked: null })
  // a card with a client of its own (set on its page): the company's app would not reach it, so it is not offered
  const own = JSON.stringify({ web: { client_id: 'card.apps.googleusercontent.com', client_secret: 'card-secret', redirect_uris: [APPS_BACK] } })
  expect((await A.json('/api/admin/google-apps/gmail/client', { method: 'PUT', as: 'carol', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file: own }) })).status).toBe(200)
  expect((await call('carol', 'GET')).body).toMatchObject({ available: false, blocked: 'server' })
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).body.error.params.reason).toBe('server')
  noClient()
  noConsole()
})

test('old sign-ins and the shared team account ask to reconnect; a non-Google connection is unchanged', async () => {
  // made with an earlier client (its key): alice's own Drive, bob's Gmail, and the team's shared Gmail account
  seed('earlier', 'CANARY-refresh:alice')
  expect(drive.status('alice').status).toBe('disabled')
  // a connection that is not Google's
  A.ctx.db.query("INSERT INTO integrations (id, scope, owner_user_id, kind, name, slug, url, auth, write_policy, status, tools_json, version, created_at, updated_at) VALUES ('notion1','personal','alice','mcp','Notion','notion','https://mcp.notion.test/mcp','oauth','ask','connected','[]',1,'t','t')").run()
  const other = () => JSON.stringify(A.ctx.db.query("SELECT * FROM integrations WHERE id='notion1'").get())
  const snapshot = other()

  expect((await call('carol', 'GET')).body).toMatchObject({ available: true, people: 2, shared: 1 })
  const revoked = google.revoked.length
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).status).toBe(200)
  expect(google.revoked.length).toBe(revoked)
  expect(drive.status('alice').status).toBe('needs_reconnect')
  expect(apps.view('bob', 'gmail').status).toBe('needs_reconnect')
  expect(apps.teamView('gmail')!.status).toBe('needs_reconnect')
  expect(other()).toBe(snapshot)
  await call('carol', 'DELETE')
  expect(other()).toBe(snapshot)
  expect(google.revoked.length).toBe(revoked)
  noClient()
  noConsole()
})

test('connections made through the hosting service\'s retired data broker: never a crash; reconnect once the company\'s app is set; never sent to Google', async () => {
  // alice's Drive, bob's Gmail and the team's Gmail, as an older server left them (the broker's key, a sealed token)
  const secret = seed('broker:' + 'c'.repeat(64), SEALED, 'broker')
  start()
  // no client yet: Google is off; the old rows are read without a crash and are not usable
  expect(drive.status('alice')).toMatchObject({ configured: false })
  expect(apps.view('bob', 'gmail')).toMatchObject({ available: false, reason: 'not_set_up', status: 'needs_reconnect' })
  await expect(refreshGoogleApp(A.ctx, secret as never, Date.now())).rejects.toThrow()
  expect((await call('carol', 'GET')).body).toMatchObject({ available: true, people: 2, shared: 1 })
  // the company's app is set: they ask for a new sign-in (another client: "a new app ends old sign-ins")
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).status).toBe(200)
  expect(drive.status('alice').status).toBe('needs_reconnect')
  await expect(drive.api('alice', 'about', {}, 1000)).rejects.toThrow('drive_needs_reconnect')
  expect(apps.view('bob', 'gmail')).toMatchObject({ available: true, status: 'needs_reconnect' })
  expect(apps.teamView('gmail')!.status).toBe('needs_reconnect')
  await expect(refreshGoogleApp(A.ctx, secret as never, Date.now())).rejects.toThrow()
  // disconnect: removed here; the sealed token is never sent to Google ('kept': the grant stays until removed there)
  const revoked = google.revoked.length
  expect(await drive.disconnect('alice')).toEqual({ disconnected: true, revocation: 'kept' })
  expect(await apps.disconnect('bob', 'gmail')).toEqual({ disconnected: true, revocation: 'kept' })
  expect(google.revoked.length).toBe(revoked)
  expect(asked.filter((u) => u.includes('revoke'))).toEqual([])
  expect(drive.status('alice').status).toBe('disconnected')
  expect(apps.view('bob', 'gmail').status).toBe('disconnected')
  noConsole()
})

test('removal: an app\'s earlier setting comes back; a card changed since is left alone', async () => {
  // Gmail had a setting before (a page's own client whose file is gone: off until set again)
  setSetting(A.ctx.db, clientSettingKey('gmail'), { by: 'app', key: 'earlier' })
  expect((await call('carol', 'GET')).body).toMatchObject({ available: true })
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).status).toBe(200)
  for (const app of APPS) expect(getSetting<unknown>(A.ctx.db, clientSettingKey(app))).toEqual({ by: 'drive' })
  // an admin changes Calendar's card after the set
  setSetting(A.ctx.db, clientSettingKey('calendar'), { by: 'app', key: 'changed-since' })
  expect((await call('carol', 'DELETE')).status).toBe(200)
  expect(getSetting<unknown>(A.ctx.db, clientSettingKey('gmail'))).toEqual({ by: 'app', key: 'earlier' })
  expect(getSetting<unknown>(A.ctx.db, clientSettingKey('calendar'))).toEqual({ by: 'app', key: 'changed-since' })
  for (const app of ['docs', 'sheets'] as const) expect(getSetting<unknown>(A.ctx.db, clientSettingKey(app))).toBeUndefined()
  noClient()
})

test('restore from a backup: the settings row without its file shows as not set; set again; remove puts the cards back', async () => {
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).status).toBe(200)
  // a restore brings back the database (the row, the cards on "same as Drive") but not the private client file
  fs.rmSync(drive.clientFile)
  start()
  expect(getSetting(A.ctx.db, OWN_APP_SETTING)).toBeDefined()
  expect((await call('carol', 'GET')).body).toMatchObject({ available: true, blocked: null, active: false, stale: false, setBy: null, setAt: null })
  // Drive has no client, so Google is off (the cards on "same as Drive" have nothing to follow)
  expect(drive.mode).toBe('off')
  for (const app of APPS) expect(setupOf(A.ctx, app)).toMatchObject({ source: 'none', mode: 'off' })
  // set again
  expect((await call('dana', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).body).toMatchObject({ active: true, setBy: { id: 'dana' } })
  for (const app of APPS) expect(setupOf(A.ctx, app)).toMatchObject({ source: 'drive', mode: 'direct' })
  // remove: the cards go back to how they were before the first set (no setting), Google off
  expect((await call('carol', 'DELETE')).body).toMatchObject({ active: false })
  expect(fs.existsSync(drive.clientFile)).toBe(false)
  expect(getSetting(A.ctx.db, OWN_APP_SETTING)).toBeUndefined()
  for (const app of APPS) expect(getSetting<unknown>(A.ctx.db, clientSettingKey(app))).toBeUndefined()
  expect(drive.mode).toBe('off')
  noClient()
})

test('a client someone wrote over it: shown as the server\'s (on disk, before any reload); removal leaves that client and the cards on it working', async () => {
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).status).toBe(200)
  // the operator writes their own client.json; the server has not read it yet (memory still has the company's app)
  fs.writeFileSync(drive.clientFile + '.op', JSON.stringify({ clientId: 'operator-client', clientSecret: 'operator-secret', redirectUri: DRIVE_BACK }), { mode: 0o600 })
  fs.renameSync(drive.clientFile + '.op', drive.clientFile)
  expect(drive.config!.clientId).toBe(APP_CLIENT.clientId)
  // decided from the file on disk: not active, the operator's client blocks setting it again
  expect((await call('carol', 'GET')).body).toMatchObject({ active: false, available: false, blocked: 'server' })
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).status).toBe(409)
  expect(JSON.parse(fs.readFileSync(drive.clientFile, 'utf8')).clientId).toBe('operator-client')
  // removal: only this setting goes; the operator's file stays and the cards keep following it
  expect((await call('carol', 'DELETE')).status).toBe(200)
  expect(getSetting(A.ctx.db, OWN_APP_SETTING)).toBeUndefined()
  expect(JSON.parse(fs.readFileSync(drive.clientFile, 'utf8')).clientId).toBe('operator-client')
  for (const app of APPS) {
    expect(getSetting<unknown>(A.ctx.db, clientSettingKey(app))).toEqual({ by: 'drive' })
    expect(setupOf(A.ctx, app)).toMatchObject({ source: 'drive', mode: 'direct', client: { clientId: 'operator-client' } })
  }
  expect(new URL((await apps.authorize('bob', 'bob-session', 'gmail')).authorizationUrl).searchParams.get('client_id')).toBe('operator-client')
  noClient()
})

test('the team\'s address changes after it was set: stale, never rewritten; Replace with the new addresses clears it', async () => {
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).body).toMatchObject({ active: true, stale: false })
  const NEW = 'acme-co.trina.test'
  ;(A.ctx.config as any).publicOrigins = [`https://${NEW}`]
  const st = (await call('carol', 'GET')).body
  expect(st).toMatchObject({ active: true, stale: true, available: true, returnAddresses: { drive: `https://${NEW}/api/integrations/google-drive/callback`, apps: `https://${NEW}/api/integrations/google-apps/callback` } })
  // the client still sends people to the old address (Google accepts only what is listed in Google Cloud)
  expect(new URL((await drive.begin('alice', 'alice-session')).authorizationUrl).searchParams.get('redirect_uri')).toBe(DRIVE_BACK)
  expect(new URL((await apps.authorize('bob', 'bob-session', 'gmail')).authorizationUrl).searchParams.get('redirect_uri')).toBe(APPS_BACK)
  // the old file is refused now; one listing the new addresses is taken
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).body.error.params.reason).toBe('client_redirect_drive')
  const NEW_BACK = [st.returnAddresses.drive, st.returnAddresses.apps]
  expect((await call('carol', 'PUT', { file: webFile(NEW_BACK) })).body).toMatchObject({ active: true, stale: false })
  expect(new URL((await apps.authorize('bob', 'bob-session', 'gmail')).authorizationUrl).searchParams.get('redirect_uri')).toBe(NEW_BACK[1])
  noClient()
})

test('while it is set, no card has a setup of its own: hosted and self-installed alike', async () => {
  for (const kind of ['hosted', 'self'] as const) {
    if (kind === 'self') {
      await call('carol', 'DELETE')
      const cfg = A.ctx.config as any; cfg.deployment = 'self'; cfg.publicOrigins = []; cfg.tunnel = { host: HOST, allowFrom: [], countries: [] }
      start()
    }
    expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).body).toMatchObject({ active: true })
    expect(drive.mode).toBe('direct')
    expect((await A.json('/api/admin/google-drive', { as: 'carol' })).body).toMatchObject({ canSetUp: false, blocked: 'own_app', redirectUri: null })
    for (const card of (await A.json('/api/admin/google-apps', { as: 'carol' })).body.apps) expect(card).toMatchObject({ source: 'drive', canSetUp: false, blocked: 'own_app', redirectUri: null })
    const r = await A.json('/api/admin/google-apps/gmail/client', { method: 'PUT', as: 'carol', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file: JSON.stringify({ web: { client_id: 'other.apps.googleusercontent.com', client_secret: 'other', redirect_uris: [APPS_BACK] } }) }) })
    expect(r.status).toBe(409)
    const d = await A.json('/api/admin/google-drive/client', { method: 'PUT', as: 'carol', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clientId: 'other.apps.googleusercontent.com', clientSecret: 'other' }) })
    expect(d.status).toBe(409)
    expect(JSON.parse(fs.readFileSync(drive.clientFile, 'utf8')).clientId).toBe(APP_CLIENT.clientId)
  }
  // removed: the cards can be set up again on their own pages
  await call('carol', 'DELETE')
  for (const card of (await A.json('/api/admin/google-apps', { as: 'carol' })).body.apps) expect(card).toMatchObject({ source: 'none', canSetUp: true, blocked: null })
  noClient()
  noConsole()
})

test('a client ID Google does not know is refused at save and nothing is written; a probe that cannot tell never blocks', async () => {
  const asked: string[] = []
  setOwnAppClientProbe(async (id, uri) => { asked.push(`${id} ${uri}`); return id === 'unknown-client' })
  const bad = await call('carol', 'PUT', { clientId: 'unknown-client', clientSecret: 'secret' })
  expect(bad.status).toBe(400)
  expect(bad.body.error.params.reason).toBe('client_unknown')
  expect(asked).toEqual([`unknown-client ${APPS_BACK}`])
  expect(fs.existsSync(drive.clientFile)).toBe(false)
  expect(getSetting(A.ctx.db, OWN_APP_SETTING)).toBeFalsy()
  setOwnAppClientProbe(async () => false) // known, or Google could not be asked
  expect((await call('carol', 'PUT', { clientId: 'known-client', clientSecret: 'secret' })).status).toBe(200)
})

test('the Google probe: only a redirect to the error page saying invalid_client is "unknown"', async () => {
  const b64 = (t: string) => Buffer.from(t, 'latin1').toString('base64url')
  const redirect = (loc: string) => async () => new Response(null, { status: 302, headers: { location: loc } })
  const err = (t: string) => `https://accounts.google.com/signin/oauth/error?authError=${b64(t)}&flowName=GeneralOAuthFlow`
  expect(await probeGoogleClient('x', 'https://a/b', redirect(err('\x0a\x0einvalid_client\x12\x1fThe OAuth client was not found.')))).toBe(true)
  expect(await probeGoogleClient('x', 'https://a/b', redirect(err('\x0a\x15redirect_uri_mismatch\x12\x10Some text')))).toBe(false)
  expect(await probeGoogleClient('x', 'https://a/b', redirect('https://accounts.google.com/v3/signin/identifier?flowName=GeneralOAuthFlow'))).toBe(false)
  expect(await probeGoogleClient('x', 'https://a/b', async () => new Response('invalid_client', { status: 400 }))).toBe(false)
  expect(await probeGoogleClient('x', 'https://a/b', async () => { throw new Error('offline') })).toBe(false)
})

test('members\' asks for a Google app close once the save is written, after Google was asked; a refused save leaves them open', async () => {
  // no client yet: Gmail is not available before the save
  A.ctx.db.query("INSERT INTO service_requests (id, user_id, service, created_at) VALUES ('ask-1', 'alice', 'gmail', ?)").run(new Date().toISOString())
  const open = () => (A.ctx.db.query("SELECT closed_reason FROM service_requests WHERE id = 'ask-1'").get() as { closed_reason: string | null }).closed_reason
  setOwnAppClientProbe(async (id) => { await new Promise((r) => setTimeout(r, 20)); return id === 'unknown-client' })
  expect((await call('carol', 'PUT', { clientId: 'unknown-client', clientSecret: 'secret' })).status).toBe(400)
  expect(open()).toBeNull()
  expect((await call('carol', 'PUT', { file: webFile([DRIVE_BACK, APPS_BACK]) })).status).toBe(200)
  expect(open()).toBe('added')
})
