import crypto from 'node:crypto'
export const MCP_PATH = '/mcp'
export const SCOPES = ['mcp:read', 'mcp:write', 'mcp:rooms', 'mcp:rooms.write', 'mcp:browser', 'mcp:agent', 'mcp:admin', 'offline_access'] as const
/** The team-admin tools (groups). A new connection of an active owner or admin gets it at consent, whatever the app
 * asked for (the owner's decision, 2026-11-06); a member never does, and every call checks the role again (oauth.ts
 * isTeamAdmin, tools.ts). An existing grant never gains it: a refresh only narrows. */
export const ADMIN_SCOPE = 'mcp:admin'
/** The person's team chat rooms (docs/DECISIONS.md "AI 앱에서 대화 읽고 쓰기"): reading them (rooms, room_read,
 * room_file), a box ticked at first; sending a message as the person (room_send), its own box, unticked at first and
 * only with reading. A grant made before them never gains them: a refresh only narrows, so a person reconnects. */
export const ROOMS_SCOPE = 'mcp:rooms', ROOMS_WRITE_SCOPE = 'mcp:rooms.write'
/** The person's linked browser profiles (docs/decisions/20261128-mcp-browser-tools.md): the browser tools act there,
 * signed in as the person. Its own box, unticked at first; never for a guest; a grant made before it never gains it. */
export const BROWSER_SCOPE = 'mcp:browser'
/** Ask the team's own AI (ask, ask_result: agent/, docs/decisions/20261221-mcp-agent-ask.md). Its own box, unticked at
 * first, offered only while the team's switch is on (agent/settings.ts); a grant made before it never gains it. */
export const AGENT_SCOPE = 'mcp:agent'
/**
 * What the person chooses on the consent page, whatever the app asked for: MCP clients ask for what the 401 header
 * names (mcp:read), so an asked-for list would never offer more. mcp:read and offline_access are always granted
 * (a connection stays until disconnected, docs/decisions/20261121-mcp-refresh-without-offline-access.md); mcp:admin
 * by role, not by a box.
 */
export const OPTIONAL_SCOPES = ['mcp:write', ROOMS_SCOPE, ROOMS_WRITE_SCOPE, BROWSER_SCOPE, AGENT_SCOPE] as const
/**
 * Lifetimes (docs/decisions/20261120-mcp-connector-session.md). ACCESS_MS: an access token. GRANT_MS: a
 * connection that is not used: every refresh moves its end (and its refresh token's) to now + GRANT_MS, so a
 * connection in use stays, like Claude's own connectors, until the person disconnects it or loses access.
 * REFRESH_REUSE_MS: a spent refresh token may be retried within this time, and only while nothing it issued has been
 * used (an answer lost on the network, two processes of one app refreshing at once): what it issued is replaced, so a
 * connection keeps one live chain (oauth.ts token()). Any other reuse ends the connection.
 */
export const ACCESS_MS = 60 * 60_000, GRANT_MS = 90 * 86400_000, REQUEST_MS = 10 * 60_000, CODE_MS = 5 * 60_000
export const REFRESH_REUSE_MS = 5 * 60_000
export const hash = (value: string) => crypto.createHash('sha256').update(value).digest('hex')
export const secret = (prefix = '') => prefix + crypto.randomBytes(32).toString('base64url')
export const challenge = (value: string) => crypto.createHash('sha256').update(value).digest('base64url')
export class OAuthError extends Error {
  constructor(readonly code: string, readonly status = 400) { super(code) }
}
export function validOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 1024) return null
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash ? u.origin : null } catch { return null }
}
/** The hosted apps' own callbacks: Claude (web, desktop and phone), and ChatGPT's connectors (its stable callback,
 * used because metadata says every authorization response carries `iss`, RFC 9207). */
const HOSTED = ['https://claude.ai/api/mcp/auth_callback', 'https://chatgpt.com/connector_platform_oauth_redirect']
/** Where those apps call the connector from, when they send an Origin at all */
export const HOSTED_ORIGINS: readonly string[] = ['https://claude.ai', 'https://chatgpt.com']
/**
 * A loopback redirect of an app that signs in on the computer (RFC 8252 7.3, 8.3; docs/decisions/
 * 20261223-mcp-loopback-redirect-paths.md): plain http to `localhost`, `127.0.0.1` or `[::1]`, any port but 0, any plain path
 * (Claude Code and Codex `/callback`, mcp-remote, Gemini CLI and MCP Inspector `/oauth/callback`, VS Code `/`). Only in
 * canonical form: the parsed href must be the string itself, so no other spelling of a host (`127.1`, `0x7f.0.0.1`,
 * `[0:0::1]`, upper case), no `.`/`..` or empty segment, no percent-encoding, no backslash, no query, fragment or
 * userinfo. Host names that only start with a loopback name (`localhost.evil.test`) are not loopback.
 */
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]']
/** One path segment. Checked segment by segment (no nested quantifier: an untrusted path never backtracks). */
const LOOPBACK_SEGMENT = /^[A-Za-z0-9._~!$&'()*+,;=:-]+$/
function loopbackPath(path: string): boolean {
  if (path.length > 512 || !path.startsWith('/')) return false
  const parts = path.slice(1).split('/')
  // '' only as the last part: the root `/` or a trailing slash; never an empty segment (`//`) or a dot segment
  return parts.every((s, i) => s === '' ? i === parts.length - 1 : LOOPBACK_SEGMENT.test(s) && s !== '.' && s !== '..')
}
function loopback(value: string): URL | null {
  if (value.length > 2048 || /[?#%\\@\s]/.test(value)) return null
  try {
    const u = new URL(value)
    if (u.protocol !== 'http:' || !LOOPBACK_HOSTS.includes(u.hostname) || u.href !== value || u.username || u.password || u.port === '0') return null
    return loopbackPath(u.pathname) ? u : null
  } catch { return null }
}
/** A loopback return address (the consent page shows it whole: its path is part of what was registered). */
export const isLoopbackRedirect = (value: string) => !!loopback(value)
export function redirectAllowed(value: string): boolean { return HOSTED.includes(value) || !!loopback(value) }
/** At authorize: the registered URI exactly, or a loopback one whose host and path are a registered one's and only the
 * port differs (RFC 8252 7.3: the app takes a free port when it signs in). The token exchange then needs the exact URI
 * used here (oauth.ts token()). */
export function redirectMatches(registered: string[], value: string): boolean {
  if (!redirectAllowed(value)) return false
  if (registered.includes(value)) return true
  const given = loopback(value)
  return !!given && registered.some(r => { const u = loopback(r); return !!u && u.hostname === given.hostname && u.pathname === given.pathname })
}
export function resourceMatches(origin: string, value: unknown): boolean {
  if (typeof value !== 'string' || value.length > 2048) return false
  try { const u = new URL(value); return !u.username && !u.password && !u.search && !u.hash && u.href === origin + MCP_PATH } catch { return false }
}
export function scopes(value: unknown): string[] {
  if (value === undefined || value === '') return ['mcp:read']
  if (typeof value !== 'string' || value.length > 200) throw new OAuthError('invalid_scope')
  const asked = value.split(/\s+/).filter(Boolean)
  if (!asked.includes('mcp:read') || asked.some(s => !SCOPES.includes(s as typeof SCOPES[number]))) throw new OAuthError('invalid_scope')
  return SCOPES.filter(s => asked.includes(s))
}
