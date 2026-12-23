import { afterEach, expect, test } from 'bun:test'
import { OAUTH_LIMITS, RemoteOAuth, connectorOrigin, ipKey, networkKey, remoteOAuthOf, wideNetworkKey } from '../../server/src/connectors/remote-mcp/oauth'
import { challenge, hash } from '../../server/src/connectors/remote-mcp/policy'
import { harness, withOwner, type Harness } from './a-lib'

const running: Harness[] = []
const limits = structuredClone(OAUTH_LIMITS)
afterEach(async () => { Object.assign(OAUTH_LIMITS, structuredClone(limits)); for (const h of running.splice(0)) await h.close() })
const origin = 'https://team.example', redirect = 'https://claude.ai/api/mcp/auth_callback', verifier = 'a'.repeat(43)
async function fixture(name: string) {
  const h = await harness('remote-' + name); running.push(h)
  const owner = await withOwner(h)
  const auth = (await h.auth.resolve(new Request('http://team.localhost', { headers: { cookie: owner.cookie! } }), { ip: '10.0.0.7', via: 'test' }))!
  const svc = new RemoteOAuth(h.ctx.db, { origin })
  const client = svc.register({ client_name: 'Test connector', redirect_uris: [redirect] })
  const request = (scope = 'mcp:read offline_access') => new URL(svc.authorize({ client_id: client.client_id, redirect_uri: redirect, response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), resource: origin + '/mcp', scope, state: 'safe-state' })).searchParams.get('id')!
  const code = (scope?: string) => new URL(svc.decide(request(scope), auth, true).redirectUrl).searchParams.get('code')!
  const exchange = (value: string, extra = {}) => svc.token({ client_id: client.client_id, grant_type: 'authorization_code', code: value, code_verifier: verifier, redirect_uri: redirect, resource: origin + '/mcp', ...extra })
  return { h, owner, auth, svc, client, request, code, exchange }
}

test('consent is explicit, one-use, session-bound and credentials are stored only hashed', async () => {
  const f = await fixture('consent'), id = f.request()
  expect(f.svc.consent(id, f.auth).scopes).toEqual(['mcp:read', 'offline_access'])
  const otherSession = { ...f.auth, session: { ...f.auth.session, id: 'other' } }
  expect(() => f.svc.decide(id, otherSession, true)).toThrow()
  const result = new URL(f.svc.decide(id, f.auth, true).redirectUrl)
  expect(result.searchParams.get('state')).toBe('safe-state')
  expect(result.searchParams.get('iss')).toBe(origin)
  expect(() => f.svc.decide(id, f.auth, true)).toThrow()
  const token = f.exchange(result.searchParams.get('code')!)
  expect(f.svc.authenticate(token.access_token).user_id).toBe(f.auth.user.id)
  expect(JSON.stringify(f.h.ctx.db.query('SELECT * FROM remote_mcp_tokens').all())).not.toContain(token.access_token)
  expect(f.h.ctx.db.query('SELECT hash FROM remote_mcp_tokens WHERE hash=?').get(hash(token.access_token))).not.toBeNull()
  expect(JSON.stringify(f.h.ctx.db.query('SELECT * FROM audit_log').all())).not.toContain(token.access_token)
})

test('registration stores only the return addresses it takes and drops the rest (RFC 7591 3.2.1); none taken is refused', async () => {
  const f = await fixture('drop-redirects')
  const vscode = f.svc.register({ client_name: 'Visual Studio Code', redirect_uris: ['https://insiders.vscode.dev/redirect', 'https://vscode.dev/redirect', 'http://127.0.0.1/', 'http://127.0.0.1:33418/'] })
  expect(vscode.redirect_uris).toEqual(['http://127.0.0.1/', 'http://127.0.0.1:33418/'])
  expect(JSON.parse(f.svc.client(vscode.client_id).redirects)).toEqual(['http://127.0.0.1/', 'http://127.0.0.1:33418/'])
  const count = () => (f.h.ctx.db.query('SELECT count(*) AS n FROM remote_mcp_clients').get() as { n: number }).n, before = count()
  for (const redirect_uris of [['https://vscode.dev/redirect'], ['http://127.0.0.1/', 7], ['http://127.0.0.1/', 'x'.repeat(2049)], Array(11).fill(redirect)])
    expect(() => f.svc.register({ redirect_uris })).toThrow('invalid_redirect_uri')
  expect(count()).toBe(before)
})

test('PKCE, resource and client binding cannot exchange or revoke another client grant', async () => {
  const f = await fixture('binding'), code = f.code()
  expect(() => f.exchange(code, { code_verifier: 'b'.repeat(43) })).toThrow('invalid_grant')
  expect(() => f.exchange(code, { resource: origin })).toThrow('invalid_target')
  const other = f.svc.register({ redirect_uris: [redirect] })
  expect(() => f.exchange(code, { client_id: other.client_id })).toThrow('invalid_grant')
  const token = f.exchange(code)
  f.svc.revoke({ client_id: other.client_id, token: token.refresh_token })
  expect(f.svc.authenticate(token.access_token)).toBeDefined()
  expect(() => f.svc.authenticate(f.owner.cookie!)).toThrow('invalid_token')
})

test('refresh rotation: a new pair each time; a retry before the new pair was used replaces it; any other reuse revokes the whole family durably', async () => {
  const f = await fixture('refresh'), first = f.exchange(f.code('mcp:read mcp:write offline_access'))
  const refresh = { client_id: f.client.client_id, grant_type: 'refresh_token', resource: origin + '/mcp', refresh_token: first.refresh_token }
  const t0 = Date.now(); f.svc.now = () => t0
  const next = f.svc.token({ ...refresh, scope: 'mcp:read offline_access' })
  expect(next.scope).toBe('mcp:read offline_access')
  expect(next.refresh_token).not.toBe(first.refresh_token)
  expect(() => f.svc.token({ ...refresh, refresh_token: next.refresh_token, scope: 'mcp:read mcp:write offline_access' })).toThrow('invalid_scope')
  // the answer was lost: the spent token once more, before anything of `next` was used, replaces `next`
  const retry = f.svc.token(refresh)
  expect(retry.scope).toBe('mcp:read offline_access')
  expect(() => f.svc.authenticate(next.access_token)).toThrow('invalid_token')
  expect(() => f.svc.token({ ...refresh, refresh_token: next.refresh_token })).toThrow('invalid_grant')
  expect(f.svc.authenticate(retry.access_token)).toBeDefined()
  // `retry` is in use now: the spent token again, inside the window, is a replay and ends everything, also for a new instance
  expect(() => f.svc.token(refresh)).toThrow('invalid_grant')
  expect(() => f.svc.authenticate(retry.access_token)).toThrow('invalid_token')
  expect(() => f.svc.token({ ...refresh, refresh_token: retry.refresh_token })).toThrow('invalid_grant')
  expect(() => new RemoteOAuth(f.h.ctx.db, { origin, now: f.svc.now }).authenticate(retry.access_token)).toThrow('invalid_token')
})

test('write is the person\'s choice and group management the owner\'s role, whatever the app asked; the token says what was granted; refresh only narrows', async () => {
  const f = await fixture('choose')
  // `admin` stands for what an older page or a forged body sent: decide() does not read it
  const decided = (id: string, o: { write?: boolean; admin?: boolean }) => f.exchange(new URL(f.svc.decide(id, f.auth, true, o as { write?: boolean }).redirectUrl).searchParams.get('code')!)
  // an app that follows the 401 header asks for mcp:read only; the owner gets the write box, and group management
  const id = f.request('mcp:read offline_access')
  expect(f.svc.consent(id, f.auth)).toMatchObject({ scopes: ['mcp:read', 'offline_access'], optional: ['mcp:write', 'mcp:rooms', 'mcp:rooms.write', 'mcp:browser'], admin: true })
  const first = decided(id, { write: true })
  expect(first.scope).toBe('mcp:read mcp:write mcp:admin offline_access')
  expect(JSON.parse(f.svc.authenticate(first.access_token).scopes)).toEqual(['mcp:read', 'mcp:write', 'mcp:admin', 'offline_access'])
  // a refresh keeps what was granted, narrowing sticks, and nothing widens again
  const refresh = { client_id: f.client.client_id, grant_type: 'refresh_token', resource: origin + '/mcp' }
  const same = f.svc.token({ ...refresh, refresh_token: first.refresh_token })
  expect(same.scope).toBe(first.scope)
  const narrow = f.svc.token({ ...refresh, refresh_token: same.refresh_token, scope: 'mcp:read offline_access' })
  expect(narrow.scope).toBe('mcp:read offline_access')
  for (const scope of ['mcp:read mcp:write offline_access', 'mcp:read mcp:admin offline_access']) expect(() => f.svc.token({ ...refresh, refresh_token: narrow.refresh_token, scope })).toThrow('invalid_scope')
  expect(f.svc.token({ ...refresh, refresh_token: narrow.refresh_token }).scope).toBe('mcp:read offline_access')
  // write unticked: no write, even when the app asked for it; admin: false changes nothing for an owner
  expect(decided(f.request('mcp:read mcp:write mcp:admin offline_access'), { write: false, admin: false }).scope).toBe('mcp:read mcp:admin offline_access')
  // offline_access whether asked or not (docs/decisions/20261121-mcp-refresh-without-offline-access.md): a refresh token
  const bare = decided(f.request('mcp:read'), { write: true })
  expect(bare.scope).toBe('mcp:read mcp:write mcp:admin offline_access'); expect(bare.refresh_token).toMatch(/^tax_mcp_r_/)
  // a body without the box (the page before this change): write follows the app's ask
  expect(decided(f.request('mcp:read mcp:write mcp:admin'), {}).scope).toBe('mcp:read mcp:write mcp:admin offline_access')
  expect(decided(f.request('mcp:read'), {}).scope).toBe('mcp:read mcp:admin offline_access')
  const connected = f.h.ctx.db.query("SELECT detail FROM audit_log WHERE action='remote_mcp.connected' ORDER BY id").all() as { detail: string }[]
  // the app's name, so the activity log names the app, not the grant's id (QA TC-204)
  expect(JSON.parse(connected[0]!.detail)).toEqual({ scopes: ['mcp:read', 'mcp:write', 'mcp:admin', 'offline_access'], asked: ['mcp:read', 'offline_access'], app: 'Test connector' })
})

test('authorization code replay revokes its issued family; disconnect stops access; a browser sign-out does not', async () => {
  const f = await fixture('revoke'), code = f.code(), first = f.exchange(code)
  expect(() => f.exchange(code)).toThrow('invalid_grant')
  expect(() => f.svc.authenticate(first.access_token)).toThrow()
  const second = f.exchange(f.code()), grant = f.svc.authenticate(second.access_token)
  f.svc.disconnect(grant.id, f.auth)
  expect(() => f.svc.authenticate(second.access_token)).toThrow()
  // the app's name is kept with the disconnection, read before the grant goes
  const gone = f.h.ctx.db.query("SELECT target, detail FROM audit_log WHERE action='remote_mcp.disconnected'").all() as { target: string; detail: string }[]
  expect(gone.map((r) => ({ target: r.target, ...JSON.parse(r.detail) }))).toEqual([{ target: grant.id, app: 'Test connector' }])
  const third = f.exchange(f.code())
  await f.owner.call('POST', '/api/auth/logout', {})
  expect(f.svc.authenticate(third.access_token).user_id).toBe(f.auth.user.id)
  expect(f.svc.token({ client_id: f.client.client_id, grant_type: 'refresh_token', resource: origin + '/mcp', refresh_token: third.refresh_token }).refresh_token).toBeDefined()
})

test('read-only default still gets a refresh token; denial issues no code; active user and expiry checked per call', async () => {
  const f = await fixture('expiry')
  const denied = new URL(f.svc.decide(f.request(), f.auth, false).redirectUrl)
  expect(denied.searchParams.get('error')).toBe('access_denied')
  expect(denied.searchParams.has('code')).toBe(false)
  const first = f.exchange(f.code('mcp:read'))
  expect(first.refresh_token).toMatch(/^tax_mcp_r_/)
  f.h.ctx.db.query('UPDATE users SET must_change_password=1 WHERE id=?').run(f.auth.user.id)
  expect(() => f.svc.authenticate(first.access_token)).toThrow()
  f.h.ctx.db.query('UPDATE users SET must_change_password=0 WHERE id=?').run(f.auth.user.id)
  f.svc.now = () => Date.now() + 3600_001
  expect(() => f.svc.authenticate(first.access_token)).toThrow()
})

test('invalid configuration disables OAuth and durable rate limits reject excess without identity disclosure', async () => {
  const f = await fixture('limits')
  expect(() => new RemoteOAuth(f.h.ctx.db, { origin: 'http://unsafe' }).metadata()).toThrow('temporarily_unavailable')
  f.svc.rate('test', 'synthetic-address', 1)
  expect(() => f.svc.rate('test', 'synthetic-address', 1)).toThrow('slow_down')
  expect(JSON.stringify(f.h.ctx.db.query('SELECT * FROM remote_mcp_limits').all())).not.toContain('synthetic-address')
})

test('connector origin: MYCEL_REMOTE_MCP_ORIGIN first, then server.json appConnectors with tunnel.host, else off', () => {
  const tunnel = { host: 'team.example.com', allowFrom: [], countries: [] }
  expect(connectorOrigin({ appConnectors: true, tunnel }, {})).toBe('https://team.example.com')
  expect(connectorOrigin({ appConnectors: false, tunnel }, {})).toBeNull()
  expect(connectorOrigin({ appConnectors: true, tunnel: null }, {})).toBeNull()
  expect(connectorOrigin({ tunnel }, {})).toBeNull()
  expect(connectorOrigin({ appConnectors: false, tunnel: null }, { MYCEL_REMOTE_MCP_ORIGIN: 'https://env.example.com' })).toBe('https://env.example.com')
  expect(connectorOrigin({ appConnectors: true, tunnel }, { MYCEL_REMOTE_MCP_ORIGIN: 'https://env.example.com' })).toBe('https://env.example.com')
  // a set but invalid variable turns connectors off; it does not fall back to the config
  expect(connectorOrigin({ appConnectors: true, tunnel }, { MYCEL_REMOTE_MCP_ORIGIN: 'http://env.example.com' })).toBeNull()
  expect(connectorOrigin({ appConnectors: true, tunnel }, { MYCEL_REMOTE_MCP_ORIGIN: '' })).toBe('https://team.example.com')
})

test('remoteOAuthOf takes the origin from server.json appConnectors + tunnel.host when the variable is not set', async () => {
  const saved = process.env.MYCEL_REMOTE_MCP_ORIGIN; delete process.env.MYCEL_REMOTE_MCP_ORIGIN
  const h = await harness('remote-origin-config'); running.push(h)
  try {
    h.ctx.config.tunnel = { host: 'team.example.com', allowFrom: [], countries: [] }
    expect(remoteOAuthOf(h.ctx, {}).origin).toBeNull()
    h.ctx.config.appConnectors = true
    expect(remoteOAuthOf(h.ctx, {}).origin).toBe('https://team.example.com')
    expect(remoteOAuthOf(h.ctx, { origin: 'https://explicit.example.com' }).origin).toBe('https://explicit.example.com')
  } finally { if (saved !== undefined) process.env.MYCEL_REMOTE_MCP_ORIGIN = saved }
})

test('registered apps without a connection or a sign-in in progress are removed after a week; connected ones stay', async () => {
  const f = await fixture('idle-clients'), start = Date.now()
  const connected = f.client.client_id
  f.exchange(f.code())
  const idle = f.svc.register({ redirect_uris: [redirect] }).client_id
  const signingIn = f.svc.register({ redirect_uris: [redirect] }).client_id
  f.svc.now = () => start + 7 * 24 * 3600_000 - 5 * 60_000
  f.svc.authorize({ client_id: signingIn, redirect_uri: redirect, response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), resource: origin + '/mcp' })
  f.svc.now = () => start + 7 * 24 * 3600_000 + 60_000
  f.svc.ingress('metadata', '192.0.2.1')
  const ids = () => (f.h.ctx.db.query('SELECT id FROM remote_mcp_clients').all() as { id: string }[]).map(r => r.id)
  expect(ids()).toContain(connected)
  expect(ids()).toContain(signingIn)
  expect(ids()).not.toContain(idle)
  // the sign-in expired unused (10 minutes): a week after its last use the app goes too
  f.svc.now = () => start + 7 * 24 * 3600_000 + 2 * 3600_000
  f.svc.ingress('metadata', '192.0.2.1')
  expect(ids()).not.toContain(signingIn)
  expect(ids()).toContain(connected)
})

test('a full client table makes room from the longest-idle unused apps instead of refusing every new app', async () => {
  const f = await fixture('client-cap'), start = Date.now()
  OAUTH_LIMITS.clients = 5
  f.exchange(f.code()) // the fixture's app is connected: never evicted
  const junk: string[] = []
  for (let i = 0; i < 4; i++) { f.svc.now = () => start + i * 1000; junk.push(f.svc.register({ redirect_uris: [redirect] }).client_id) }
  // a sign-in nobody opened does not keep an app (anyone can start one); one a person opened does
  const ask = (client: string) => new URL(f.svc.authorize({ client_id: client, redirect_uri: redirect, response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), resource: origin + '/mcp' })).searchParams.get('id')!
  ask(junk[0]!)
  f.svc.consent(ask(junk[1]!), f.auth)
  f.svc.now = () => start + 10_000
  const fresh = f.svc.register({ redirect_uris: [redirect] }).client_id
  const ids = (f.h.ctx.db.query('SELECT id FROM remote_mcp_clients').all() as { id: string }[]).map(r => r.id)
  expect(ids).toHaveLength(5)
  expect(ids).toContain(f.client.client_id)
  expect(ids).toContain(fresh)
  expect(ids).not.toContain(junk[0])
  expect(ids).toContain(junk[1])
  f.svc.now = () => start + 11_000
  f.svc.register({ redirect_uris: [redirect] })
  const after = (f.h.ctx.db.query('SELECT id FROM remote_mcp_clients').all() as { id: string }[]).map(r => r.id)
  expect(after).toContain(junk[1])
  expect(after).not.toContain(junk[2])
  // nothing left to evict: then, and only then, 503
  f.h.ctx.db.query('DELETE FROM remote_mcp_clients WHERE id<>?').run(f.client.client_id)
  OAUTH_LIMITS.clients = 1
  expect(() => f.svc.register({ redirect_uris: [redirect] })).toThrow('temporarily_unavailable')
})

test('pending sign-ins: at most 50 per app from one address, and a full table makes room from the oldest unopened ones', async () => {
  const f = await fixture('pending'), start = Date.now()
  const ask = (client = f.client.client_id) => new URL(f.svc.authorize({ client_id: client, redirect_uri: redirect, response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), resource: origin + '/mcp' })).searchParams.get('id')!
  const from = (ip: string) => f.svc.authorize({ client_id: f.client.client_id, redirect_uri: redirect, response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), resource: origin + '/mcp' }, ip)
  f.svc.now = () => Math.floor(start / 600_000) * 600_000 + 600_000 // one fixed 10-minute window
  for (let i = 0; i < 50; i++) from('192.0.2.7')
  expect(() => from('192.0.2.7')).toThrow('slow_down')
  // the app's id is public: another address still signs in with it
  expect(from('198.51.100.7')).toStartWith(origin + '/connectors/authorize?id=')
  f.h.ctx.db.query('DELETE FROM remote_mcp_requests').run()
  OAUTH_LIMITS.pending = 3
  const other = f.svc.register({ redirect_uris: [redirect] }).client_id
  f.svc.now = () => start; const opened = ask(); f.svc.consent(opened, f.auth)
  f.svc.now = () => start + 1000; const oldest = ask(other)
  f.svc.now = () => start + 2000; ask(other)
  f.svc.now = () => start + 3000; const real = ask()
  const ids = (f.h.ctx.db.query('SELECT id FROM remote_mcp_requests').all() as { id: string }[]).map(r => r.id)
  expect(ids).toHaveLength(3)
  expect(ids).toContain(opened) // a person has it open: kept
  expect(ids).toContain(real)
  expect(ids).not.toContain(oldest)
})

test('rate keys: IPv4 as is, IPv4-mapped as IPv4, IPv6 by its /64', () => {
  expect(ipKey(null)).toBe('unknown')
  expect(ipKey('203.0.113.9')).toBe('203.0.113.9')
  expect(ipKey('::ffff:203.0.113.9')).toBe('203.0.113.9')
  expect(ipKey('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64')
  expect(ipKey('2001:DB8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64')
  expect(ipKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
  expect(ipKey('fe80::1%en0')).toBe('fe80:0:0:0::/64')
  expect(ipKey('::1')).toBe('0:0:0:0::/64')
})

test('network keys of the busy-minute share: IPv4 by its /24, IPv6 by its /48', () => {
  expect(networkKey(null)).toBe('unknown')
  expect(networkKey('203.0.113.9')).toBe('203.0.113.0/24')
  expect(networkKey('::ffff:203.0.113.200')).toBe('203.0.113.0/24')
  expect(networkKey('2001:db8:1:2::1')).toBe('2001:db8:1::/48')
  expect(networkKey('2001:db8:1:ffff:1::9')).toBe('2001:db8:1::/48')
  expect(networkKey('2001:db8::1')).toBe('2001:db8:0::/48')
  expect(networkKey('::1')).toBe('0:0:0::/48')
  expect(networkKey('not an address')).toBe('not an address')
})

test('wide network keys of the busy-minute share: an IPv6 /32; none for IPv4 or an unknown address', () => {
  expect(wideNetworkKey(null)).toBeNull()
  expect(wideNetworkKey('203.0.113.9')).toBeNull()
  expect(wideNetworkKey('::ffff:203.0.113.200')).toBeNull()
  expect(wideNetworkKey('not an address')).toBeNull()
  expect(wideNetworkKey('2001:db8:1:2::1')).toBe('2001:db8::/32')
  expect(wideNetworkKey('2001:DB8:ffff:1::9')).toBe('2001:db8::/32')
  expect(wideNetworkKey('2001:db9::1')).toBe('2001:db9::/32')
  expect(wideNetworkKey('::1')).toBe('0:0::/32')
})

// Owner 2026-11-12 (review of #482): about 1,000 /48s of one large IPv6 block filled the 30,000 last-resort cap in a
// minute and then a new person got 429; and 30,000 accepted requests a minute was too much main-thread work.
const fresh = () => { const start = Math.floor(Date.now() / 60_000) * 60_000 + 60_000; return () => start + 1000 }
const admitted = (f: () => void) => { try { f(); return true } catch { return false } }
const rowCount = (h: Harness) => (h.ctx.db.query('SELECT count(*) AS n FROM remote_mcp_limits').get() as { n: number }).n

test('busy minute, real limits: 1,010 IPv6 /48s spread over 4 /32s do not fill the cap; a new person still registers', async () => {
  const h = await harness('remote-wide-v6'); running.push(h)
  const svc = new RemoteOAuth(h.ctx.db, { origin }); svc.now = fresh()
  // QA TC-168's IPv4 flood makes the minute busy first: 15 addresses x 170
  let v4 = 0
  for (let a = 1; a <= 15; a++) for (let i = 0; i < 170; i++) if (admitted(() => svc.ingress('metadata', `198.51.${a}.1`))) v4++
  expect(v4).toBe(OAUTH_LIMITS.busyPerMinute + 10)
  // then 1,010 /48s x 30 from fresh /64s, the /48s spread over 4 /32s: each /32 gets its 120, nothing more
  const before = rowCount(h)
  let v6 = 0
  for (let net = 0; net < 1010; net++) for (let i = 0; i < 30; i++) {
    if (admitted(() => svc.ingress('metadata', `2001:${(0xdb8 + net % 4).toString(16)}:${net.toString(16)}:${i.toString(16)}::1`))) v6++
  }
  expect(v6).toBe(4 * OAUTH_LIMITS.widePerMinute)
  // a fresh /48 of a flooding /32 is refused before anything is written, also a registration (hour-long rows)
  const rows = rowCount(h)
  expect(admitted(() => svc.ingress('register', '2001:db8:ffff:1::1'))).toBe(false)
  expect(admitted(() => svc.ingress('metadata', '2001:dbb:fffe::1'))).toBe(false)
  expect(rowCount(h)).toBe(rows)
  expect(rows - before).toBeLessThan(4 * OAUTH_LIMITS.widePerMinute * 4) // about 3 rows per request let in
  // a new person: Claude's server (IPv4 or IPv6 in another /32) discovers and registers, the browser authorizes
  for (const claude of ['160.79.104.20', '2600:1f18:1234:5678::20']) {
    for (const area of ['mcp', 'metadata', 'metadata', 'register']) expect(admitted(() => svc.ingress(area, claude))).toBe(true)
  }
  expect(admitted(() => svc.ingress('authorize', '2a02:1234:5678:9::50'))).toBe(true)
}, 300_000)

test('busy minute, real limits: one /32 sending from ever new /48s gets 2,400 + 120 at most; IPv4 /24s keep 30 each', async () => {
  const h = await harness('remote-wide-one'); running.push(h)
  const svc = new RemoteOAuth(h.ctx.db, { origin }); svc.now = fresh()
  let n = 0
  for (let net = 0; net < 1010; net++) for (let i = 0; i < 30; i++) if (admitted(() => svc.ingress('metadata', `2001:db8:${net.toString(16)}:${i.toString(16)}::1`))) n++
  expect(n).toBe(OAUTH_LIMITS.busyPerMinute)
  // IPv4 is unchanged: each /24 still gets its 30 in the busy minute, a fresh address in it no more
  const v4: boolean[] = []
  for (let i = 0; i < 40; i++) v4.push(admitted(() => svc.ingress('metadata', `203.0.113.${i + 1}`)))
  expect(v4.filter(Boolean).length).toBe(OAUTH_LIMITS.networkPerMinute)
  expect(admitted(() => svc.ingress('register', '160.79.104.20'))).toBe(true)
}, 300_000)

test('the last-resort cap bounds accepted anonymous work per minute at 6,000; refusals at the cap write nothing', async () => {
  const h = await harness('remote-cap'); running.push(h)
  const svc = new RemoteOAuth(h.ctx.db, { origin }); svc.now = fresh()
  expect(OAUTH_LIMITS.anonymousPerMinute).toBe(6000)
  // 300 ever new IPv4 /24s x 30 (each within its share), then ever new IPv6 /32s x 120
  let n = 0
  for (let net = 0; net < 300; net++) for (let i = 0; i < 30; i++) if (admitted(() => svc.ingress('metadata', `10.${net >> 8}.${net & 255}.${i + 1}`))) n++
  for (let wide = 0; wide < 10; wide++) for (let i = 0; i < 120; i++) if (admitted(() => svc.ingress('metadata', `2001:${(0x100 + wide).toString(16)}:${i.toString(16)}::1`))) n++
  expect(n).toBe(OAUTH_LIMITS.anonymousPerMinute)
  const rows = rowCount(h)
  for (let i = 0; i < 50; i++) expect(admitted(() => svc.ingress('register', `192.0.${i}.1`))).toBe(false)
  expect(rowCount(h)).toBe(rows)
  // the next minute starts empty
  const next = svc.now() + 60_000; svc.now = () => next
  expect(admitted(() => svc.ingress('register', '192.0.2.1'))).toBe(true)
}, 300_000)

test('busy minute, real limits: one host cannot use up its /32\'s share before the minute is busy (each /48 adds at most 30)', async () => {
  const h = await harness('remote-wide-host'); running.push(h)
  const svc = new RemoteOAuth(h.ctx.db, { origin }); svc.now = fresh()
  // one /64 sends 170 (under its own 180) in a quiet minute: all let in, but its /48 adds only 30 to the /32
  for (let i = 0; i < 170; i++) expect(admitted(() => svc.ingress('metadata', '2600:1f18:1:1::1'))).toBe(true)
  // 14 IPv4 addresses x 180 elsewhere make the minute busy
  for (let a = 1; a <= 14; a++) for (let i = 0; i < 180; i++) admitted(() => svc.ingress('metadata', `198.51.${a}.1`))
  // the host's own /48 is over its share; another /48 of the same /32 is not shut out
  expect(admitted(() => svc.ingress('metadata', '2600:1f18:1:2::1'))).toBe(false)
  for (const area of ['mcp', 'metadata', 'metadata', 'register']) expect(admitted(() => svc.ingress(area, '2600:1f18:9999:1::20'))).toBe(true)
  // 3 more /48s of that /32 (30 each) use up the /32's 120 together; then a fifth /48 is refused, writing nothing
  for (let net = 2; net <= 4; net++) for (let i = 0; i < 30; i++) admitted(() => svc.ingress('metadata', `2600:1f18:${net}::${i + 1}`))
  const rows = rowCount(h)
  expect(admitted(() => svc.ingress('register', '2600:1f18:abcd::5'))).toBe(false)
  expect(rowCount(h)).toBe(rows)
  expect(admitted(() => svc.ingress('register', '2a02:1234:5678:9::50'))).toBe(true)
}, 300_000)

test('an app that does not ask for offline_access (ChatGPT, apps that ask for the 401 scope): refresh token, rotation, retry window, replay revocation, disconnect', async () => {
  const f = await fixture('no-offline-access')
  // what the consent page shows: the app asked for mcp:read alone
  expect(f.svc.consent(f.request('mcp:read'), f.auth).scopes).toEqual(['mcp:read'])
  const first = f.exchange(f.code('mcp:read'))
  expect(first.scope).toBe('mcp:read mcp:admin offline_access')
  expect(first.refresh_token).toMatch(/^tax_mcp_r_[A-Za-z0-9_-]{43}$/)
  const grant = f.svc.authenticate(first.access_token)
  expect(JSON.parse(grant.scopes)).toEqual(['mcp:read', 'mcp:admin', 'offline_access'])
  // stored hashed only
  expect(f.h.ctx.db.query('SELECT count(*) AS n FROM remote_mcp_tokens WHERE hash=?').get(first.refresh_token!) as { n: number }).toEqual({ n: 0 })
  expect(f.h.ctx.db.query('SELECT kind FROM remote_mcp_tokens WHERE hash=?').get(hash(first.refresh_token!))).toEqual({ kind: 'refresh' })
  const refresh = { client_id: f.client.client_id, grant_type: 'refresh_token', resource: origin + '/mcp' }
  // after the hour, the app refreshes instead of sending the person to the browser
  const start = Date.now(); f.svc.now = () => start + 3600_001
  expect(() => f.svc.authenticate(first.access_token)).toThrow()
  const second = f.svc.token({ ...refresh, refresh_token: first.refresh_token })
  expect(second.refresh_token).not.toBe(first.refresh_token)
  expect(f.svc.authenticate(second.access_token).id).toBe(grant.id)
  // a narrowing refresh that leaves offline_access out still keeps the connection renewable
  const narrow = f.svc.token({ ...refresh, refresh_token: second.refresh_token, scope: 'mcp:read' })
  expect(narrow.scope).toBe('mcp:read offline_access'); expect(narrow.refresh_token).toMatch(/^tax_mcp_r_/)
  expect(() => f.svc.token({ ...refresh, refresh_token: narrow.refresh_token, scope: 'mcp:read mcp:admin' })).toThrow('invalid_scope')
  // the 90-day end slides with each refresh
  expect(f.svc.authenticate(narrow.access_token).expires_at).toBe(start + 3600_001 + 90 * 86400_000)
  // a retry before the new pair was used (an answer lost on the network) replaces it, one chain stays
  const lost = f.svc.token({ ...refresh, refresh_token: narrow.refresh_token })
  const retry = f.svc.token({ ...refresh, refresh_token: narrow.refresh_token })
  expect(() => f.svc.authenticate(lost.access_token)).toThrow()
  expect(() => f.svc.token({ ...refresh, refresh_token: lost.refresh_token })).toThrow('invalid_grant')
  f.svc.authenticate(retry.access_token)
  // once that pair is used, the same token again is a replay inside the window too: the connection ends
  const reuse = f.exchange(f.code('mcp:read')), r1 = f.svc.token({ ...refresh, refresh_token: reuse.refresh_token })
  f.svc.authenticate(r1.access_token)
  expect(() => f.svc.token({ ...refresh, refresh_token: reuse.refresh_token })).toThrow('invalid_grant')
  expect(() => f.svc.authenticate(r1.access_token)).toThrow()
  // another app cannot use this app's refresh token
  const other = f.svc.register({ client_name: 'Other', redirect_uris: [redirect] })
  expect(() => f.svc.token({ ...refresh, client_id: other.client_id, refresh_token: retry.refresh_token })).toThrow('invalid_grant')
  // a replay of a spent token after its pair was used ends the whole connection
  expect(() => f.svc.token({ ...refresh, refresh_token: first.refresh_token })).toThrow('invalid_grant')
  expect(() => f.svc.authenticate(retry.access_token)).toThrow()
  expect(() => f.svc.token({ ...refresh, refresh_token: retry.refresh_token })).toThrow('invalid_grant')
  // disconnect in Settings ends every token of a connection that never asked for offline_access
  const again = f.exchange(f.code('mcp:read')), g2 = f.svc.authenticate(again.access_token)
  const next = f.svc.token({ ...refresh, refresh_token: again.refresh_token })
  f.svc.disconnect(g2.id, f.auth)
  expect(() => f.svc.authenticate(next.access_token)).toThrow()
  expect(() => f.svc.token({ ...refresh, refresh_token: next.refresh_token })).toThrow('invalid_grant')
  expect(() => f.svc.token({ ...refresh, refresh_token: again.refresh_token })).toThrow('invalid_grant')
  // the client's own /oauth/revoke with its refresh token ends it too
  const third = f.exchange(f.code('mcp:read'))
  f.svc.revoke({ client_id: f.client.client_id, token: third.refresh_token })
  expect(() => f.svc.authenticate(third.access_token)).toThrow()
  expect(() => f.svc.token({ ...refresh, refresh_token: third.refresh_token })).toThrow('invalid_grant')
})

test('a grant stored by an older build without offline_access stays access-only: no refresh token', async () => {
  const f = await fixture('old-grant'), code = f.code('mcp:read')
  // as an older build stored it: the app did not ask, so the grant has no offline_access
  f.h.ctx.db.query("UPDATE remote_mcp_grants SET scopes=? WHERE id=(SELECT grant_id FROM remote_mcp_codes WHERE hash=?)").run(JSON.stringify(['mcp:read', 'mcp:admin']), hash(code))
  const tokens = f.exchange(code)
  expect(tokens.scope).toBe('mcp:read mcp:admin')
  expect(tokens.refresh_token).toBeUndefined()
  const grant = f.svc.authenticate(tokens.access_token)
  expect(f.h.ctx.db.query("SELECT count(*) AS n FROM remote_mcp_tokens WHERE grant_id=? AND kind='refresh'").get(grant.id)).toEqual({ n: 0 })
})

test('a connection made, first used or ended tells its person (Settings › MCP reads again: QA 2026-11-28 H)', async () => {
  const f = await fixture('changed')
  const told: string[] = []
  f.svc.changed = (userId) => told.push(userId)
  const settle = () => new Promise((r) => setTimeout(r, 5))
  const code = f.code()
  await settle()
  expect(told).toEqual([f.auth.user.id])
  const t = f.exchange(code)
  await settle()
  expect(told.length).toBe(2)
  f.svc.disconnect(f.svc.authenticate(t.access_token).id, f.auth)
  await settle()
  expect(told.length).toBe(3)
  expect(new Set(told)).toEqual(new Set([f.auth.user.id]))
  // remoteOAuthOf wires it to the person's windows: the quiet integrations_changed notice
  const published: { to: string; ev: unknown }[] = []
  f.h.ctx.services.realtime = { ...f.h.ctx.services.realtime, publish: (to: string, ev: unknown) => { published.push({ to, ev }); return 1 } } as typeof f.h.ctx.services.realtime
  remoteOAuthOf(f.h.ctx, { origin }).changed('u1')
  expect(published).toEqual([{ to: 'u1', ev: { type: 'notice', data: { level: 'info', code: 'integrations_changed', message: '' } } }])
})
