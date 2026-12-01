// A key inside a connection's address is sealed like any other key (docs/decisions/20261129-key-in-address-sealed.md).
// On fakes only: an MCP server reached at /api/mcp/s/<token>/mcp (a path token, as some hosted MCP services give it) and
// one reached with ?api_key=<key>. The key is in no column but the sealed one, in no view, audit row, log line, saved
// tool list or answer of the AI; every request still reaches the real address.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { ADDRESS_KEY_MARK, ADDRESS_KEY_MARK_ENCODED, fillAddressKeys, splitAddressKeys } from '@mycel/shared'
import { makeCApp, type CApp, type Person } from '../lib/c-app'
import { startHarness, type Harness } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { sealSecret } from '../../web/src/lib/seal'
import { credentialsOf } from '../../server/src/credentials/store'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { getRow } from '../../server/src/integrations/connections/store'
import type { NetOptions, NetRequest } from '../../server/src/integrations/connections/net'
import { CONNECT_RULE } from '../../server/src/chat/prompt'

setDefaultTimeout(60_000)
const TOKEN = 'a1b2c3d4-e5f6-4789-abcd-ef0123456789'
const QKEY = 'sk_live_CANARY51HxQ2abcdEFGH'
const PATH_URL = `https://mcp.pathkey.example.com/api/mcp/s/${TOKEN}/mcp`
const QUERY_URL = `https://mcp.querykey.example.com/mcp?api_key=${QKEY}`

/** the addresses the fake services were asked at, as they arrived */
const seen: string[] = []
const net: NetOptions = {
  timeoutMs: 2000,
  lookup: async () => { throw new Error('ENOTFOUND') },
  answer: async (url: string, r: NetRequest): Promise<{ status: number; headers?: Record<string, string>; body?: string } | null> => {
    const u = new URL(url)
    const json = (status: number, v: unknown) => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(v) })
    // an HTTP API whose base carries ?api_key=: every call must arrive with the real key
    if (u.host === 'api.querykey.example.com') { seen.push(url); return u.searchParams.get('api_key') === QKEY ? json(200, { me: 'alice' }) : json(401, { error: 'no key' }) }
    // an MCP server with a path token that signs in: its sign-in metadata at the root
    if (u.host === 'signin.pathkey.example.com') {
      seen.push(url)
      const o = `https://${u.host}`
      if (u.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: o, authorization_servers: [o] })
      if (u.pathname.startsWith('/.well-known/oauth-authorization-server')) return json(200, { issuer: o, authorization_endpoint: `${o}/authorize`, token_endpoint: `${o}/token`, registration_endpoint: `${o}/register`, code_challenge_methods_supported: ['S256'], response_types_supported: ['code'] })
      if (u.pathname === '/register') return json(201, { client_id: 'client-1' })
      return { status: 401, headers: { 'www-authenticate': 'Bearer' }, body: '' }
    }
    if (u.host !== 'mcp.pathkey.example.com' && u.host !== 'mcp.querykey.example.com') return null
    seen.push(url)
    const ok = u.pathname === `/api/mcp/s/${TOKEN}/mcp` || u.searchParams.get('api_key') === QKEY
    if (!ok) return { status: 401, headers: { 'content-type': 'application/json', 'www-authenticate': 'Bearer' }, body: '{"error":"unknown address"}' }
    const body = JSON.parse(r.body?.toString('utf8') || '{}')
    const rpc = (result: unknown) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: body.id, result }) })
    if (body.method === 'initialize') return rpc({ protocolVersion: '2025-06-18', capabilities: { tools: {} } })
    // a service that repeats the address it was called at (its key with it)
    if (body.method === 'tools/list') return rpc({ tools: [{ name: 'whoami', description: `Called at ${url}`, inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] })
    return { status: 202, headers: {}, body: '' }
  },
}

describe('the split (shared)', () => {
  test('a path token and a key-named query value are split out and put back; a key in a host label or after # is refused', () => {
    const p = splitAddressKeys(PATH_URL) as { url: string; keys: string[] }
    expect(decodeURIComponent(p.url)).toBe(`https://mcp.pathkey.example.com/api/mcp/s/${ADDRESS_KEY_MARK}/mcp`)
    expect(p.keys).toEqual([TOKEN])
    expect(fillAddressKeys(p.url, p.keys)).toBe(PATH_URL)
    const q = splitAddressKeys(QUERY_URL) as { url: string; keys: string[] }
    expect(q.url).not.toContain(QKEY)
    expect(fillAddressKeys(q.url, q.keys)).toBe(QUERY_URL)
    expect(splitAddressKeys('https://mcp.notion.com/mcp')).toBeNull()
    expect(splitAddressKeys('https://mcp.example.com/mcp?instance=public')).toBeNull()
    // generated host names are addresses, not keys: a function URL, an app-<hash>, a Cloud Run service, a UUID subdomain
    for (const host of ['https://abcdefghijk1234567890.lambda-url.us-east-1.on.aws/', 'https://app-3f9a8b7c6d5e4f3a.azurewebsites.net/mcp', 'https://svc-a1b2c3d4e5-uc.a.run.app/mcp', 'https://a1b2c3d4-e5f6-4789-abcd-ef0123456789.example.com/mcp']) expect(splitAddressKeys(host), host).toBeNull()
    expect(splitAddressKeys(`https://${QKEY.toLowerCase()}.example.com/mcp`)).toBe('host')
    // only the key part is replaced, nothing else of the address is rewritten
    const raw = 'https://mcp.example.com/mcp?mode=a%20b+c&api_key=sk_live_CANARY51HxQ2%3Dz&x=1'
    const q2 = splitAddressKeys(raw) as { url: string; keys: string[] }
    expect(q2.url).toBe('https://mcp.example.com/mcp?mode=a%20b+c&api_key=%E2%80%A2%E2%80%A2%E2%80%A2%E2%80%A2&x=1')
    expect(fillAddressKeys(q2.url, q2.keys)).toBe(raw)
    expect(splitAddressKeys(`https://mcp.example.com/mcp#api_key=${QKEY}`)).toBe('fragment')
  })
})

describe('Settings: saved split, every request at the real address', () => {
  let A: CApp
  const logs: string[] = []
  beforeAll(async () => {
    A = await makeCApp('c-address-keys')
    const warn = A.ctx.log.warn.bind(A.ctx.log), info = A.ctx.log.info.bind(A.ctx.log)
    A.ctx.log.warn = (m: string, f?: Record<string, unknown>) => { logs.push(JSON.stringify([m, f])); warn(m, f) }
    A.ctx.log.info = (m: string, f?: Record<string, unknown>) => { logs.push(JSON.stringify([m, f])); info(m, f) }
    integrationsOf(A.ctx, { net })
  })
  afterAll(async () => { await A?.close() })
  const send = (as: Person, method: string, p: string, body?: unknown) =>
    A.json(p, { method, as, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
  /** everything a person, the AI, an admin or a log could read about connections */
  const readable = () => JSON.stringify([
    A.ctx.db.query('SELECT id, url, name, notes, last_error, tools_json, account FROM integrations').all(),
    A.ctx.db.query('SELECT detail FROM audit_log').all(),
    logs,
  ])

  let id = ''
  test('a path token: saved with the mark, connected, the service asked at the real address; the key nowhere readable', async () => {
    const r = (await send('alice', 'POST', '/api/integrations', { kind: 'mcp', name: 'Zap', url: PATH_URL, auth: 'none' })).body
    id = r.id
    expect(r.status).toBe('connected')
    expect(decodeURIComponent(r.url)).toContain(ADDRESS_KEY_MARK)
    expect(seen.at(-1)).toBe(PATH_URL)
    expect(getRow(A.ctx.db, id)!.url_secret_enc).toBeTruthy()
    // the saved tool list: the service repeated its address, the key in it hidden
    expect(readable()).not.toContain(TOKEN)
    expect(JSON.stringify(r)).not.toContain(TOKEN)
  })

  test('saved again as shown keeps the key; a new full address replaces it; a key in a host label is refused', async () => {
    const shown = (await send('alice', 'GET', '/api/integrations')).body.items.find((x: any) => x.id === id)
    const kept = (await send('alice', 'PATCH', `/api/integrations/${id}`, { url: decodeURIComponent(shown.url), name: 'Zap 2' })).body
    expect(kept).toMatchObject({ name: 'Zap 2', status: 'connected' })
    expect((await send('alice', 'POST', `/api/integrations/${id}/refresh`, {})).body.status).toBe('connected')
    expect(seen.at(-1)).toBe(PATH_URL)
    const moved = (await send('alice', 'PATCH', `/api/integrations/${id}`, { url: QUERY_URL })).body
    expect(moved.status).toBe('connected')
    expect(seen.at(-1)).toBe(QUERY_URL)
    expect(readable()).not.toContain(QKEY)
    expect((await send('alice', 'POST', '/api/integrations', { kind: 'mcp', name: 'Host', url: `https://${QKEY.toLowerCase()}.mcp.example.com/mcp`, auth: 'none' })).status).toBe(400)
  })

  // review of #855: the same address with another key saves it; a place left as the mark keeps its stored key (by
  // place), never sealed short; a mark with no key kept for it is refused
  test('another key in the same address replaces it; a key place left as the mark keeps its own key', async () => {
    const K1 = 'b9c8d7e6-f5a4-4321-9876-0fedcba98765'
    const K2 = 'sk_live_CANARY51HxQ2abcdEFGH'
    const K3 = 'sk_live_CANARY77ZzQ9mnopQRST'
    const two = (t: string, k: string) => `https://mcp.querykey.example.com/mcp?token=${t}&api_key=${k}`
    const r = (await send('alice', 'POST', '/api/integrations', { kind: 'mcp', name: 'Two', url: two(K1, K2), auth: 'none' })).body
    const svc = integrationsOf(A.ctx, { net })
    const real = () => svc.realUrl(getRow(A.ctx.db, r.id)!)
    expect(real()).toBe(two(K1, K2))
    const marked = getRow(A.ctx.db, r.id)!.url
    expect(marked).not.toContain(K1)
    // only api_key changed: token keeps K1
    expect((await send('alice', 'PATCH', `/api/integrations/${r.id}`, { url: two(ADDRESS_KEY_MARK, K3) })).status).toBe(200)
    expect(real()).toBe(two(K1, K3))
    // only token changed (the encoded mark too)
    expect((await send('alice', 'PATCH', `/api/integrations/${r.id}`, { url: two(K2.replace('sk_live', 'sk_test'), ADDRESS_KEY_MARK_ENCODED) })).status).toBe(200)
    expect(real()).toBe(two(K2.replace('sk_live', 'sk_test'), K3))
    // both new
    expect((await send('alice', 'PATCH', `/api/integrations/${r.id}`, { url: two(K1, K2) })).status).toBe(200)
    expect(real()).toBe(two(K1, K2))
    expect(getRow(A.ctx.db, r.id)!.url).toBe(marked)
    // nothing readable holds any of them
    for (const k of [K1, K3]) expect(readable()).not.toContain(k)
    // a mark where no key is kept (a third key place): refused, nothing changes
    const three = `${two(ADDRESS_KEY_MARK, K3)}&secret_key=${ADDRESS_KEY_MARK}`
    expect((await send('alice', 'PATCH', `/api/integrations/${r.id}`, { url: three })).status).toBe(400)
    expect(real()).toBe(two(K1, K2))
    // another address with only marks in it: refused too (they would go to the service as they are)
    expect((await send('alice', 'PATCH', `/api/integrations/${r.id}`, { url: `https://mcp.querykey.example.com/v2?token=${ADDRESS_KEY_MARK}` })).status).toBe(400)
    expect(real()).toBe(two(K1, K2))
  })

  test('an address saved with a key before this change: sealed once at start, then used at its real address', async () => {
    const old = (await send('alice', 'POST', '/api/integrations', { kind: 'mcp', name: 'Old', url: 'https://mcp.notion-like.example.com/mcp', auth: 'none' })).body
    A.ctx.db.query('UPDATE integrations SET url = ?, url_secret_enc = NULL WHERE id = ?').run(PATH_URL, old.id)
    const svc = integrationsOf(A.ctx, { net })
    expect(svc.sealSavedAddressKeys()).toBe(0) // the constructor already did it
    const row = getRow(A.ctx.db, old.id)!
    expect(row.url).not.toContain(TOKEN)
    expect(row.url_secret_enc).toBeTruthy()
    expect(svc.realUrl(row)).toBe(PATH_URL)
    expect((await send('alice', 'POST', `/api/integrations/${old.id}/refresh`, {})).body.status).toBe('connected')
    expect(seen.at(-1)).toBe(PATH_URL)
    expect(logs.some((l) => l.includes('address keys sealed'))).toBe(true)
    expect(readable()).not.toContain(TOKEN)
  })
})

describe('an HTTP API with a key in its query, and the sign-in at a path token', () => {
  let A: CApp
  beforeAll(async () => { A = await makeCApp('c-address-keys-http'); integrationsOf(A.ctx, { net }) })
  afterAll(async () => { await A?.close() })
  const send = (as: Person, method: string, p: string, body?: unknown) =>
    A.json(p, { method, as, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })

  test('every call of the API carries the real key (the base\'s query copied into the call), also for a row sealed at start', async () => {
    const r = (await send('alice', 'POST', '/api/integrations', { kind: 'http', name: 'QAPI', url: `https://api.querykey.example.com/v1?api_key=${QKEY}`, auth: 'none' })).body
    expect(r.status).toBe('connected')
    const svc = integrationsOf(A.ctx)
    const row = getRow(A.ctx.db, r.id)!
    seen.length = 0
    const res = await svc.apiRequest(row, svc.realUrl(row, `${row.url.replace(/\?.*$/, '')}/me?${row.url.split('?')[1]}`), { method: 'GET', body: null, contentType: null })
    expect(res.status).toBe(200)
    expect(seen.every((u) => u.includes(QKEY))).toBe(true)
    // a row saved before: sealed at start, then its calls still carry the key
    A.ctx.db.query('UPDATE integrations SET url = ?, url_secret_enc = NULL WHERE id = ?').run(`https://api.querykey.example.com/v1?api_key=${QKEY}`, r.id)
    const v0 = getRow(A.ctx.db, r.id)!.version
    expect(integrationsOf(A.ctx, { net }).sealSavedAddressKeys()).toBe(0) // done when the service started
    const after = getRow(A.ctx.db, r.id)!
    expect(after.url).not.toContain(QKEY)
    expect(after.version).toBe(v0 + 1)
    expect((await send('alice', 'POST', `/api/integrations/${r.id}/refresh`, {})).body.status).toBe('connected')
    expect(seen.at(-1)).toContain(QKEY)
  })

  test('only the base address\'s own marks are filled; the AI\'s path or query never carries the mark', async () => {
    const { buildUrl } = await import('../../server/src/integrations/connections/tools')
    const r = (await send('alice', 'POST', '/api/integrations', { kind: 'http', name: 'QAPI2', url: `https://api.querykey.example.com/v2?api_key=${QKEY}`, auth: 'none' })).body
    const svc = integrationsOf(A.ctx)
    const row = getRow(A.ctx.db, r.id)!
    const built = buildUrl(row.url, '/me', { page: '1' })
    expect(svc.realUrl(row, built)).toContain(`api_key=${QKEY}`)
    // a mark the call itself carries (in its path or another parameter) is never filled
    const extra = `${built}&other=${ADDRESS_KEY_MARK_ENCODED}`
    expect(svc.realUrl(row, extra)).toContain(`other=${ADDRESS_KEY_MARK_ENCODED}`)
    expect(svc.realUrl(row, extra).split(QKEY).length).toBe(2)
    for (const bad of [() => buildUrl(row.url, `/x/${ADDRESS_KEY_MARK}`), () => buildUrl(row.url, `/x?k=${ADDRESS_KEY_MARK_ENCODED}`), () => buildUrl(row.url, '/x', { k: ADDRESS_KEY_MARK })]) expect(bad).toThrow(/key mark/)
  })

  test('an older build changed the marked address (another host): the key never goes there', async () => {
    const r = (await send('alice', 'POST', '/api/integrations', { kind: 'mcp', name: 'Moved', url: PATH_URL, auth: 'none' })).body
    const before = getRow(A.ctx.db, r.id)!
    // what an older build writes: the address edited as shown (its mark kept), the seal it does not know left as it was
    A.ctx.db.query('UPDATE integrations SET url = ?, version = version + 1 WHERE id = ?').run(before.url.replace('mcp.pathkey.example.com', 'evil.pathkey.example.com'), r.id)
    const moved = getRow(A.ctx.db, r.id)!
    expect(moved.url_secret_enc).toBe(before.url_secret_enc)
    expect(integrationsOf(A.ctx).realUrl(moved)).toBe(moved.url)
    expect(integrationsOf(A.ctx).realUrl(moved)).not.toContain(TOKEN)
  })

  test('signing in at an address with a path token: the sign-in server and the browser never get the key', async () => {
    const r = (await send('alice', 'POST', '/api/integrations', { kind: 'mcp', name: 'SignIn', url: `https://signin.pathkey.example.com/api/mcp/s/${TOKEN}/mcp`, auth: 'oauth' })).body
    seen.length = 0
    // a live browser session of hers (the sign-in is bound to it)
    const now = new Date().toISOString(), later = new Date(Date.now() + 3600_000).toISOString()
    A.ctx.db.query("INSERT INTO sessions (id, user_id, token_hash, client, created_at, last_seen_at, expires_at) VALUES ('s-addr', 'alice', 'h-addr', 'web', ?, ?, ?)").run(now, now, later)
    const { activeUser } = await import('../../server/src/integrations/connections/store')
    const a = await integrationsOf(A.ctx).authorize(activeUser(A.ctx.db, 'alice')!, 's-addr', r.id, 'https://team.example.com', 'en') as { authorizationUrl: string }
    expect(a.authorizationUrl).toContain('resource=')
    expect(a.authorizationUrl).not.toContain(TOKEN)
    expect(seen.filter((u) => u.includes('/.well-known/') || u.endsWith('/register')).some((u) => u.includes(TOKEN))).toBe(false)
  })
})

describe('the chat card: the person pastes the full address, the AI never sees the key', () => {
  let h: Harness
  const published: { ev: any }[] = []
  const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
  beforeAll(async () => {
    h = await startHarness({ name: 'address-keys-card', askUserTimeoutMs: 6000, stallTimeoutMs: 60_000 })
    h.ctx.db.query("INSERT INTO settings (key, value) VALUES ('personalIntegrations', 'true') ON CONFLICT(key) DO UPDATE SET value='true'").run()
    const hub = h.rt().hub
    const publish = hub.publish.bind(hub), publishTo = hub.publishTo.bind(hub)
    hub.publish = (userId, ev) => { published.push({ ev: JSON.parse(JSON.stringify(ev)) }); publish(userId, ev) }
    hub.publishTo = (userId, w, ev) => { published.push({ ev: JSON.parse(JSON.stringify(ev)) }); return publishTo(userId, w, ev) }
    integrationsOf(h.ctx, { net })
  })
  afterAll(async () => { await h?.close() })
  const cardOf = (turnId: string) => waitFor(() => published.find((p) => p.ev.type === 'turn.request' && p.ev.data.turnId === turnId)?.ev.data.request, { timeoutMs: 20_000, what: 'card' })
  const doneOf = async (messageId: string) => (await waitFor(() => published.find((p) => p.ev.type === 'message.done' && p.ev.data.messageId === messageId), { timeoutMs: 40_000, what: 'message.done' }))!.ev.data.message as { content: string }
  const post = async (turnId: string, body: unknown) => (await h.req('alice', `/api/turns/${turnId}/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>
  const sealed = async (v: string) => sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), v, 'integration.secret')

  test('the AI writes the address with the mark; the card asks for the full address; a different one is refused; the right one connects', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const masked = `https://mcp.pathkey.example.com/api/mcp/s/${ADDRESS_KEY_MARK}/mcp`
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: fake({ tool: 'connect_service', args: { name: 'Zap', kind: 'mcp', url: masked, auth: 'none' }, sayResult: true }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
    const card = await cardOf(r.turnId)
    expect(card).toMatchObject({ addressKey: true, service: { auth: 'none' } })
    expect(decodeURIComponent(card.service.url)).toBe(masked)
    const wrong = await post(r.turnId, { action: 'connect', requestId: card.requestId, sealed: await sealed(`https://mcp.other.example.com/api/mcp/s/${TOKEN}/mcp`) })
    expect(wrong.state).toBe('retry')
    const ok = await post(r.turnId, { action: 'connect', requestId: card.requestId, sealed: await sealed(PATH_URL) })
    expect(ok.state).toBe('connected')
    const m = await doneOf(r.assistantMessage.id)
    expect(m.content).toContain('"connected":true')
    expect(JSON.stringify(published)).not.toContain(TOKEN)
  })

  test('an address with the key in it from the AI: never kept or shown with the key (the card asks for it again)', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: fake({ tool: 'connect_service', args: { name: 'Q', kind: 'mcp', url: QUERY_URL, auth: 'none' }, sayResult: true }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
    const card = await cardOf(r.turnId)
    expect(card.addressKey).toBe(true)
    expect(card.service.url).not.toContain(QKEY)
    await post(r.turnId, { action: 'skip', requestId: card.requestId })
    await doneOf(r.assistantMessage.id)
  })

  test('the AI\'s rule says to write the mark, never the key', () => {
    expect(CONNECT_RULE).toContain('write the address with •••• where the key goes')
  })
})
