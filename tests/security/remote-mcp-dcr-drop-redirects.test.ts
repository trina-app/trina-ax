// Registration keeps the return addresses the policy takes and drops the others (RFC 7591 3.2.1,
// docs/decisions/20261223-mcp-dcr-drop-unsupported-redirects.md). VS Code lists its vscode.dev callbacks beside its
// loopback ones; it must be able to sign in through the loopback ones, while a dropped address is never registered,
// never reflected in the answer and never taken at authorize, and a list with nothing allowed is still refused.
import { afterEach, expect, test } from 'bun:test'
import { buildApp } from '../../server/src/app'
import { remoteMcpRoutes } from '../../server/src/routes/remote-mcp'
import { remoteOAuthOf } from '../../server/src/connectors/remote-mcp/oauth'
import { challenge } from '../../server/src/connectors/remote-mcp/policy'
import { harness, withOwner, type Harness } from '../unit/a-lib'

const running: Harness[] = []
afterEach(async () => { for (const h of running.splice(0)) await h.close() })
const base = 'https://team.example', verifier = 'v'.repeat(43)

/** What VS Code's fetchDynamicRegistration sends (microsoft/vscode src/vs/base/common/oauth.ts, main 2026-12-23):
 * grant_types is its own list filtered by our metadata's grant_types_supported, scope what the server asked for. */
const VSCODE_REDIRECTS = ['https://insiders.vscode.dev/redirect', 'https://vscode.dev/redirect', 'http://127.0.0.1/', 'http://127.0.0.1:33418/']
const VSCODE_BODY = {
  client_name: 'Visual Studio Code', client_uri: 'https://code.visualstudio.com', grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'], redirect_uris: VSCODE_REDIRECTS, scope: 'mcp:read', token_endpoint_auth_method: 'none', application_type: 'native',
}

async function fixture(name: string) {
  const h = await harness('mcp-dcr-drop-' + name); running.push(h)
  const owner = await withOwner(h)
  for (const [key, module] of h.ctx.implemented) if (module === 'remote-mcp') h.ctx.implemented.delete(key)
  const app = await buildApp(h.ctx, [remoteMcpRoutes])
  remoteOAuthOf(h.ctx, { origin: base }) // the public address the routes answer for
  const fetch = (path: string, init: RequestInit = {}) => app.fetch(new Request('http://team.localhost' + path, init), { ip: '10.0.0.7', via: 'test' })
  const post = (path: string, data: unknown) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
  const api = (method: string, path: string, data?: unknown) => fetch(path, { method, headers: { cookie: owner.cookie!, 'content-type': 'application/json', 'x-mycel-csrf': '1' }, body: data === undefined ? undefined : JSON.stringify(data) })
  const authorize = (clientId: string, redirect: string) => fetch('/oauth/authorize?' + new URLSearchParams({ client_id: clientId, redirect_uri: redirect, resource: base + '/mcp', response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), scope: 'mcp:read offline_access', state: 'st' }))
  const token = (clientId: string, code: string, redirect: string) => post('/oauth/token', { client_id: clientId, code, grant_type: 'authorization_code', code_verifier: verifier, redirect_uri: redirect, resource: base + '/mcp' })
  const rpc = (accessToken: string, body: unknown) => fetch('/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + accessToken, accept: 'application/json, text/event-stream', 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { fetch, post, api, authorize, token, rpc }
}

test("VS Code's exact registration keeps its loopback addresses, and register → authorize → consent → token → MCP call works", async () => {
  const f = await fixture('vscode')
  const reg = await f.post('/oauth/register', VSCODE_BODY)
  expect(reg.status).toBe(201)
  const client = await reg.json() as any
  // only what was registered comes back: VS Code reads client_id only, but the answer must not claim the vscode.dev ones
  expect(client.redirect_uris).toEqual(['http://127.0.0.1/', 'http://127.0.0.1:33418/'])
  expect(JSON.stringify(client)).not.toContain('vscode.dev')
  // VS Code's loopback server listens on 33418, or on a free port when that one is taken (loopbackServer.ts)
  for (const used of ['http://127.0.0.1:33418/', 'http://127.0.0.1:51234/']) {
    const a = await f.authorize(client.client_id, used)
    expect(a.status).toBe(302)
    const id = new URL(a.headers.get('location')!).searchParams.get('id')!
    const consent = await (await f.api('GET', '/api/connectors/remote/requests/' + id)).json() as any
    expect(consent).toMatchObject({ clientName: 'Visual Studio Code', redirectUri: used })
    const approved = await (await f.api('POST', '/api/connectors/remote/requests/' + id, { allow: true })).json() as any
    const back = new URL(approved.redirectUrl)
    expect(back.origin + back.pathname).toBe(used)
    expect(back.searchParams.get('state')).toBe('st')
    expect(back.searchParams.get('iss')).toBe(base)
    const tokens = await (await f.token(client.client_id, back.searchParams.get('code')!, used)).json() as any
    expect(tokens.access_token).toBeString()
    expect(tokens.refresh_token).toBeString()
    const list = await (await f.rpc(tokens.access_token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).json() as any
    expect(list.result.tools.map((t: any) => t.name)).toContain('read')
  }
})

test('a dropped address is never taken at authorize, and no other loopback path or host slips in', async () => {
  const f = await fixture('dropped')
  const client = await (await f.post('/oauth/register', VSCODE_BODY)).json() as any
  for (const dropped of ['https://vscode.dev/redirect', 'https://insiders.vscode.dev/redirect', 'http://127.0.0.1:33418/callback', 'http://localhost:33418/', 'http://[::1]:33418/']) {
    const a = await f.authorize(client.client_id, dropped)
    expect(a.status).toBe(400)
    expect(a.headers.get('location')).toBeNull()
    expect((await a.json() as any).error).toBe('invalid_redirect_uri')
  }
})

test('a mixed list registers only the allowed entries, in order, without duplicates, and reflects none of the rest', async () => {
  const f = await fixture('mixed')
  const reg = await f.post('/oauth/register', { client_name: 'Mixed', redirect_uris: [
    'https://evil.test/cb?secret=do-not-reflect', 'http://localhost:4123/oauth/callback', 'http://localhost.evil.test/cb', 'https://claude.ai/api/mcp/auth_callback',
    'http://localhost:4123/oauth/callback', 'cursor://anysphere.cursor-mcp/oauth/callback', 'http://127.1/cb', 'http://localhost/a/../b'] })
  expect(reg.status).toBe(201)
  const body = await reg.text(), client = JSON.parse(body)
  expect(client.redirect_uris).toEqual(['http://localhost:4123/oauth/callback', 'https://claude.ai/api/mcp/auth_callback'])
  for (const leaked of ['do-not-reflect', 'evil.test', 'cursor://', '127.1', '/a/../b']) expect(body).not.toContain(leaked)
  expect((await f.authorize(client.client_id, 'https://evil.test/cb?secret=do-not-reflect')).status).toBe(400)
  expect((await f.authorize(client.client_id, 'http://localhost:5000/oauth/callback')).status).toBe(302)
})

test('a list with nothing allowed, or a malformed list, is still refused whole', async () => {
  const f = await fixture('refused')
  for (const redirect_uris of [
    ['https://vscode.dev/redirect', 'https://insiders.vscode.dev/redirect'], ['https://evil.test/cb?secret=do-not-reflect'], ['http://localhost:0/cb', 'http://127.1/cb'],
    [], 'http://127.0.0.1/', ['http://127.0.0.1/', 42], ['http://127.0.0.1/', 'http://localhost/' + 'a'.repeat(2048)], Array(11).fill('http://127.0.0.1/'),
  ]) {
    const res = await f.post('/oauth/register', { redirect_uris })
    expect(res.status).toBe(400)
    const text = await res.text()
    expect(JSON.parse(text).error).toBe('invalid_redirect_uri')
    expect(text).not.toContain('do-not-reflect')
  }
})
