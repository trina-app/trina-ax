import { expect, test } from 'bun:test'
import { validOrigin, redirectAllowed, redirectMatches, resourceMatches, scopes } from '../../server/src/connectors/remote-mcp/policy'
test('issuer is an explicit HTTPS origin, never credentials, path, opaque URL or forwarded host', () => {
  expect(validOrigin('https://TEAM.example:443')).toBe('https://team.example')
  for (const value of ['http://team.example', 'https://u@team.example', 'https://team.example/path', 'https://team.example?x=1', 'https://team.example#x', null]) expect(validOrigin(value)).toBeNull()
})
test('Claude\'s and ChatGPT\'s hosted redirects are exact; native loopback varies only in its port', () => {
  expect(redirectAllowed('https://claude.ai/api/mcp/auth_callback')).toBe(true)
  expect(redirectAllowed('https://chatgpt.com/connector_platform_oauth_redirect')).toBe(true)
  for (const uri of ['https://chatgpt.com.evil.test/connector_platform_oauth_redirect', 'https://chatgpt.com/connector_platform_oauth_redirect?x=1', 'https://chatgpt.com/connector_platform_oauth_redirect/', 'http://chatgpt.com/connector_platform_oauth_redirect', 'https://chat.openai.com/connector_platform_oauth_redirect']) expect(redirectAllowed(uri)).toBe(false)
  expect(redirectMatches(['http://localhost/callback'], 'http://localhost:51732/callback')).toBe(true)
  expect(redirectMatches(['http://127.0.0.1/callback'], 'http://127.0.0.1:51732/callback')).toBe(true)
  for (const uri of ['https://claude.ai.evil.test/api/mcp/auth_callback', 'https://u@claude.ai/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback?extra=1', 'javascript:x', 'http://127.0.0.2/callback', 'http://localhost/callback?x=1']) expect(redirectAllowed(uri)).toBe(false)
  expect(redirectMatches(['http://localhost/callback'], 'http://127.0.0.1/callback')).toBe(false)
})
test('a loopback redirect takes any plain path; at authorize only its port may differ (RFC 8252 7.3, 8.3)', () => {
  // what real apps register: Claude Code, Codex, mcp-remote, Gemini CLI / Antigravity, MCP Inspector (web, TUI), VS Code
  for (const uri of ['http://localhost:3118/callback', 'http://127.0.0.1/callback', 'http://localhost:51732/oauth/callback', 'http://127.0.0.1:51732/oauth/callback',
    'http://[::1]:51732/oauth/callback', 'http://localhost:7777/oauth/callback', 'http://localhost:6274/oauth/callback/debug', 'http://127.0.0.1:6276/oauth/callback',
    'http://127.0.0.1/', 'http://127.0.0.1:33418/', 'http://localhost:8787/callback', 'http://127.0.0.1/callback/AbC-12_x', 'http://localhost/a/b/c/']) expect(redirectAllowed(uri)).toBe(true)
  expect(redirectMatches(['http://localhost/oauth/callback'], 'http://localhost:51732/oauth/callback')).toBe(true)
  expect(redirectMatches(['http://localhost:4000/oauth/callback'], 'http://localhost:51732/oauth/callback')).toBe(true)
  expect(redirectMatches(['http://[::1]/oauth/callback'], 'http://[::1]:9000/oauth/callback')).toBe(true)
  expect(redirectMatches(['http://127.0.0.1/'], 'http://127.0.0.1:33418/')).toBe(true)
  // the path is the registered one exactly; the host too (localhost, 127.0.0.1 and [::1] are three names)
  for (const [registered, given] of [
    ['http://localhost/oauth/callback', 'http://localhost:1/callback'], ['http://localhost/callback', 'http://localhost:1/oauth/callback'],
    ['http://localhost/oauth/callback', 'http://localhost:1/oauth/callback/'], ['http://localhost/oauth/callback', 'http://localhost:1/oauth/callback/x'],
    ['http://localhost/oauth/callback', 'http://localhost:1/OAuth/callback'], ['http://127.0.0.1/', 'http://127.0.0.1:1/callback'],
    ['http://localhost/oauth/callback', 'http://127.0.0.1:1/oauth/callback'], ['http://127.0.0.1/cb', 'http://[::1]:1/cb'],
    ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:1/api/mcp/auth_callback'],
  ]) expect(redirectMatches([registered], given)).toBe(false)
  // still refused: other hosts and look-alikes, https or other schemes to loopback, other spellings of a loopback host,
  // userinfo, query, fragment, percent-encoding, backslashes, empty and dot segments
  for (const uri of ['http://localhost.evil.test/callback', 'http://127.0.0.1.evil.test/callback', 'http://evil.test/oauth/callback', 'http://example.com/callback',
    'http://127.0.0.2/callback', 'http://0.0.0.0/callback', 'http://[::]/callback', 'http://*.localhost/callback', 'http://sub.localhost/callback', 'http://localhost./callback',
    'https://localhost/callback', 'https://127.0.0.1/oauth/callback', 'ftp://127.0.0.1/callback', 'file:///callback', 'javascript://localhost/%0aalert(1)', 'cursor://anysphere.cursor-mcp/oauth/callback',
    'http://127.1/callback', 'http://2130706433/callback', 'http://0x7f.0.0.1/callback', 'http://[0:0:0:0:0:0:0:1]/callback', 'http://[::ffff:127.0.0.1]/callback', 'http://LOCALHOST/callback', 'HTTP://localhost/callback',
    'http://u@localhost/callback', 'http://u:p@127.0.0.1/callback', 'http://evil.test@localhost/callback', 'http://localhost@evil.test/callback',
    'http://localhost/callback?x=1', 'http://localhost/callback?', 'http://localhost/callback#x', 'http://localhost/callback#',
    'http://localhost/%2e%2e/callback', 'http://localhost/oauth/%2e%2e/callback', 'http://localhost/oauth%2fcallback', 'http://localhost/call%62ack',
    'http://localhost/oauth\\callback', 'http://localhost\\@evil.test/callback', 'http://localhost//evil.test/callback', 'http://localhost/oauth//callback',
    'http://localhost/oauth/../callback', 'http://localhost/./callback', 'http://localhost/oauth/..', 'http://localhost:3000', 'http://localhost/call back', 'http://localhost/callback\n',
    'http://localhost:99999/callback', 'http://localhost:0/callback', 'http://localhost/' + 'a'.repeat(500) + '|', 'http://localhost/a[b]', 'http://localhost/' + 'a'.repeat(600)]) expect(redirectAllowed(uri)).toBe(false)
})
test('resource binding is exact including path; query and credential aliases never weaken the audience', () => {
  expect(resourceMatches('https://team.example','HTTPS://TEAM.EXAMPLE/mcp')).toBe(true)
  for (const r of [undefined,'https://team.example','https://team.example/mcp/','https://team.example/mcp?x=1','https://u@team.example/mcp','https://evil.example/mcp']) expect(resourceMatches('https://team.example',r)).toBe(false)
})
test('unknown scopes are refused, read is the default and write never implies extra tool families', () => {
  expect(scopes(undefined)).toEqual(['mcp:read'])
  expect(scopes('offline_access mcp:read mcp:write mcp:read')).toEqual(['mcp:read','mcp:write','offline_access'])
  for (const s of ['admin', 'mcp:read admin', 'offline_access', 'mcp:write', 'mcp:rooms', 'mcp:read mcp:rooms.read']) expect(() => scopes(s)).toThrow()
  // an app may ask for the conversation scopes; the consent page decides (oauth.ts decide)
  expect(scopes('mcp:read mcp:rooms.write mcp:rooms')).toEqual(['mcp:read', 'mcp:rooms', 'mcp:rooms.write'])
})
