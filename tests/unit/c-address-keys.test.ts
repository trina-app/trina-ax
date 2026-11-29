// A key inside a connection's address is sealed like any other key (docs/decisions/20261129-key-in-address-sealed.md).
// On fakes only: an MCP server reached at /api/mcp/s/<token>/mcp (a path token, as some hosted MCP services give it) and
// one reached with ?api_key=<key>. The key is in no column but the sealed one, in no view, audit row, log line, saved
// tool list or answer of the AI; every request still reaches the real address.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { ADDRESS_KEY_MARK, fillAddressKeys, splitAddressKeys } from '@mycel/shared'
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
    expect(splitAddressKeys('https://a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6.mcp.example.com/mcp')).toBe('host')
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
    expect((await send('alice', 'POST', '/api/integrations', { kind: 'mcp', name: 'Host', url: 'https://a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6.mcp.example.com/mcp', auth: 'none' })).status).toBe(400)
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
