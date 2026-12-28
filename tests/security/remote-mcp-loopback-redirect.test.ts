// Apps that sign in on the computer (mcp-remote, Gemini CLI / Antigravity, MCP Inspector, VS Code, Claude Code, Codex)
// return to a loopback address with their own path (docs/decisions/20261223-mcp-loopback-redirect-paths.md). Any path
// is taken, but a code goes only to the host and path the app registered (only the port may differ, RFC 8252 7.3), the
// token exchange needs the exact address the sign-in used, and nothing but a loopback literal is ever a plain-http
// return address.
import { afterEach, expect, test } from 'bun:test'
import { RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { challenge, redirectAllowed, redirectMatches } from '../../server/src/connectors/remote-mcp/policy'
import { harness, withOwner, type Harness } from '../unit/a-lib'

const running: Harness[] = []
afterEach(async () => { for (const h of running.splice(0)) await h.close() })
const origin = 'https://team.example', verifier = 'l'.repeat(43)

async function setup(name: string) {
  const h = await harness('mcp-loopback-' + name); running.push(h)
  const owner = await withOwner(h)
  const auth = (await h.auth.resolve(new Request('http://team.localhost', { headers: { cookie: owner.cookie! } }), { ip: '10.0.0.7', via: 'test' }))!
  const svc = new RemoteOAuth(h.ctx.db, { origin })
  const authorize = (clientId: string, redirect: string) => svc.authorize({ client_id: clientId, redirect_uri: redirect, response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), resource: origin + '/mcp', state: 's' })
  const code = (clientId: string, redirect: string) => {
    const back = new URL(svc.decide(new URL(authorize(clientId, redirect)).searchParams.get('id')!, auth, true).redirectUrl)
    return { back, code: back.searchParams.get('code')! }
  }
  const exchange = (clientId: string, value: string, redirect: string) => svc.token({ client_id: clientId, grant_type: 'authorization_code', code: value, code_verifier: verifier, redirect_uri: redirect, resource: origin + '/mcp' })
  return { svc, auth, authorize, code, exchange }
}

test('mcp-remote, Gemini CLI, MCP Inspector and VS Code register and finish a sign-in at their own loopback path', async () => {
  const f = await setup('accept')
  for (const [registered, used] of [
    ['http://localhost:4123/oauth/callback', 'http://localhost:4123/oauth/callback'], // mcp-remote, Gemini CLI, Antigravity
    ['http://127.0.0.1:6276/oauth/callback', 'http://127.0.0.1:6276/oauth/callback'], // MCP Inspector TUI
    ['http://[::1]:5000/oauth/callback', 'http://[::1]:5011/oauth/callback'], // mcp-remote --host [::1], another port
    ['http://127.0.0.1/', 'http://127.0.0.1:33418/'], // VS Code (with its vscode.dev entry left out)
    ['http://localhost/callback', 'http://localhost:3118/callback'], // Claude Code
  ]) {
    const client = f.svc.register({ client_name: 'App', redirect_uris: [registered] })
    expect(client.redirect_uris).toEqual([registered])
    const { back, code } = f.code(client.client_id, used)
    expect(back.origin + back.pathname).toBe(used)
    expect(back.searchParams.get('iss')).toBe(origin)
    expect(f.exchange(client.client_id, code, used).access_token).toBeString()
  }
})

test('a code goes only to the registered host and path, and the token exchange needs the exact address used', async () => {
  const f = await setup('reject')
  const client = f.svc.register({ client_name: 'mcp-remote', redirect_uris: ['http://localhost:4123/oauth/callback'] })
  for (const other of ['http://localhost:4123/callback', 'http://localhost:4123/oauth/callback/', 'http://localhost:4123/oauth/callback/x', 'http://localhost:4123/oauth/../callback',
    'http://localhost:4123/oauth/%2e%2e/callback', 'http://127.0.0.1:4123/oauth/callback', 'http://[::1]:4123/oauth/callback', 'http://localhost.evil.test:4123/oauth/callback',
    'https://localhost:4123/oauth/callback', 'http://localhost:4123/oauth/callback?x=1', 'http://u@localhost:4123/oauth/callback', 'https://claude.ai/api/mcp/auth_callback'])
    expect(() => f.authorize(client.client_id, other)).toThrow('invalid_redirect_uri')
  // signed in at port 5000: the code is refused for another port, another path or the registered address itself
  const used = 'http://localhost:5000/oauth/callback'
  for (const wrong of ['http://localhost:5001/oauth/callback', 'http://localhost:5000/callback', 'http://localhost:4123/oauth/callback']) {
    const { code } = f.code(client.client_id, used)
    expect(() => f.exchange(client.client_id, code, wrong)).toThrow()
  }
  expect(f.exchange(client.client_id, f.code(client.client_id, used).code, used).access_token).toBeString()
})

test('registration refuses any non-loopback http, look-alike host, encoded or traversing path, and keeps only the good entries of a mixed list', async () => {
  const f = await setup('register')
  for (const uri of ['http://evil.test/oauth/callback', 'http://localhost.evil.test/callback', 'http://127.0.0.1.evil.test/callback', 'http://127.1/callback',
    'http://[0:0:0:0:0:0:0:1]/callback', 'https://localhost/callback', 'https://evil.test/callback', 'cursor://anysphere.cursor-mcp/oauth/callback', 'http://localhost/%2e%2e/x',
    'http://localhost/a/../b', 'http://localhost//evil.test', 'http://localhost/a\\b', 'http://localhost/cb#f', 'http://localhost@evil.test/cb', 'http://*.localhost/cb'])
    expect(() => f.svc.register({ redirect_uris: [uri] })).toThrow('invalid_redirect_uri')
  // a bad entry beside a good one is dropped, not a refusal (docs/decisions/20261223-mcp-dcr-drop-unsupported-redirects.md)
  expect(f.svc.register({ redirect_uris: ['http://127.0.0.1/', 'https://vscode.dev/redirect'] }).redirect_uris).toEqual(['http://127.0.0.1/'])
})

test('a long path never backtracks: one registration of crafted addresses answers at once (no ReDoS)', async () => {
  // characters that pass the first filter and stay as they are in the href (| [ ] ^ { }), after a long run of allowed ones
  const crafted = ['|', '[', ']', '^', '{', '}', '"', '<', '`'].map(c => 'http://localhost/' + 'a'.repeat(500) + c)
  for (const uri of crafted) {
    const start = performance.now()
    expect(redirectAllowed(uri)).toBe(false)
    expect(redirectMatches(['http://localhost/' + 'a'.repeat(500)], uri)).toBe(false)
    expect(performance.now() - start).toBeLessThan(50)
  }
  const slashes = 'http://localhost/' + 'a/'.repeat(250) + '|'
  let start = performance.now()
  expect(redirectAllowed(slashes)).toBe(false)
  expect(performance.now() - start).toBeLessThan(50)
  const f = await setup('redos')
  start = performance.now()
  expect(() => f.svc.register({ redirect_uris: crafted.slice(0, 9).concat(slashes) })).toThrow('invalid_redirect_uri')
  expect(performance.now() - start).toBeLessThan(200)
})

test('port 0 is no return address', async () => {
  const f = await setup('port0')
  for (const uri of ['http://localhost:0/oauth/callback', 'http://127.0.0.1:0/callback', 'http://[::1]:0/', 'http://localhost:00/callback']) {
    expect(redirectAllowed(uri)).toBe(false)
    expect(() => f.svc.register({ redirect_uris: [uri] })).toThrow('invalid_redirect_uri')
  }
  const client = f.svc.register({ redirect_uris: ['http://localhost:4000/oauth/callback'] })
  expect(() => f.authorize(client.client_id, 'http://localhost:0/oauth/callback')).toThrow('invalid_redirect_uri')
})

test('the consent page gets a loopback return address whole (its path was registered), a hosted one as its origin', async () => {
  const f = await setup('consent')
  const app = f.svc.register({ client_name: 'mcp-remote', redirect_uris: ['http://localhost:4123/oauth/callback'] })
  const id = new URL(f.authorize(app.client_id, 'http://localhost:5000/oauth/callback')).searchParams.get('id')!
  expect(f.svc.consent(id, f.auth)).toMatchObject({ redirectOrigin: 'http://localhost:5000', redirectUri: 'http://localhost:5000/oauth/callback' })
  const claude = f.svc.register({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] })
  const hosted = f.svc.consent(new URL(f.authorize(claude.client_id, 'https://claude.ai/api/mcp/auth_callback')).searchParams.get('id')!, f.auth)
  expect(hosted.redirectOrigin).toBe('https://claude.ai')
  expect(hosted).not.toHaveProperty('redirectUri')
})
