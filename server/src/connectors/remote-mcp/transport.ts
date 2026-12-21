import { touchActivity } from '../../system/activity'
import type { AppContext } from '../../context'
import { readBoundedText } from '../../http/route'
import { HttpError } from '../../http/errors'
import { served } from '../../http/served-stream'
import { HOSTED_ORIGINS, OAuthError, secret } from './policy'
import { remoteOAuthOf, type Grant } from './oauth'
import { remoteToolsOf } from './tools'
import { UPLOAD_MAX_BASE64_RAW } from './upload'
import { connectorInstructions } from './guide'
import { SESSION_ID } from './scope'
import { BROWSER_GUIDE, BROWSER_TOOL_NAMES, remoteBrowserOf, type BrowserOut, type Elicit } from './browser'
import { BROWSER_SCOPE } from './policy'
import { askOff } from './agent/ask'
import { ASK_UI_URI, UI_EXTENSION, UI_MIME, askUiContent, askUiResource } from './agent/ui'

/** Ordinary /mcp messages stay at 1 MiB. Only an upload_file call (base64 bytes plus a JSON envelope) and a share_skills
 * call (the skills' files) may be larger. */
export const MCP_BODY_MAX = 1024 * 1024
export const MCP_UPLOAD_BODY_MAX = UPLOAD_MAX_BASE64_RAW + 64 * 1024

export const PROTOCOLS = ['2025-03-26', '2025-06-18', '2025-11-25']
export const noStore = { 'cache-control': 'no-store', pragma: 'no-cache', 'referrer-policy': 'no-referrer' }
export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...noStore, ...headers } })
export function oauthError(error: unknown) {
  if (error instanceof OAuthError) return json({ error: error.code }, error.status, error.status === 429 ? { 'retry-after': '60' } : {})
  if (error instanceof HttpError && error.status === 413) return json({ error: 'invalid_request' }, 413)
  return json({ error: 'server_error' }, 500)
}
export async function oauthBody(request: Request, jsonOnly = false): Promise<Record<string, unknown>> {
  const text = await readBoundedText(request, 16 * 1024), type = request.headers.get('content-type') ?? ''
  if (/^application\/json\b/i.test(type)) {
    try { const value = JSON.parse(text); if (!value || typeof value !== 'object' || Array.isArray(value)) throw 0; return value } catch { throw new OAuthError('invalid_request') }
  }
  if (!jsonOnly && /^application\/x-www-form-urlencoded\b/i.test(type)) return uniqueParams(new URLSearchParams(text))
  throw new OAuthError('invalid_request')
}
export function uniqueParams(params: URLSearchParams): Record<string, string> {
  const result: Record<string, string> = Object.create(null)
  for (const [key, value] of params) { if (Object.hasOwn(result, key)) throw new OAuthError('invalid_request'); result[key] = value }
  return result
}

/**
 * Streamable HTTP JSON transport, without an SSE replay buffer or an arbitrary tool registry. initialize answers with an
 * Mcp-Session-Id: it only names the read scope of the calls that send it back (scope.ts), so a new session starts with
 * nothing read. The id is never required, and an unknown one is never refused (no 404, which some clients do not
 * recover from): it is a new, empty scope, as initializing again would give. A malformed one is a 400, but not on
 * initialize, which ignores it.
 */
export async function mcpRequest(ctx: AppContext, request: Request, ip: string | null): Promise<Response> {
  const oauth = remoteOAuthOf(ctx)
  try {
    oauth.enabled()
    const match = /^Bearer (tax_mcp_a_[A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') ?? '')
    let live: Grant | null = null
    if (match) try { live = oauth.authenticate(match[1]!) } catch { /* counted as anonymous below, then 401 */ }
    // A live token has its grant's own limit; everything else shares the anonymous ones (per address, then server-wide).
    if (live) oauth.granted(live); else oauth.ingress('mcp', ip)
    const origin = request.headers.get('origin')
    // Claude and ChatGPT requests originate server-side (no Origin) or their exact hosted origin. Native clients omit
    // it. A token is needed either way.
    if (origin !== null && origin !== oauth.origin && !HOSTED_ORIGINS.includes(origin)) throw new OAuthError('access_denied', 403)
    if (new URL(request.url).searchParams.has('access_token')) throw new OAuthError('invalid_request')
    if (!match || !live) throw new OAuthError('invalid_token', 401)
    // a signed-in person works through the connector: use of the team (system/activity.ts, the hosted sleep policy)
    touchActivity()
    const token = match[1]!
    // the app ends its session (Streamable HTTP DELETE with its Mcp-Session-Id): its browser run's window closes now
    // (browser.ts endSession). An unknown or missing id changes nothing; nothing else is done on DELETE.
    if (request.method === 'DELETE') {
      const session = request.headers.get('mcp-session-id')
      if (session !== null && SESSION_ID.test(session)) remoteBrowserOf(ctx).endSession(oauth.authenticate(token).id, session)
      return new Response(null, { status: 204, headers: noStore })
    }
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...noStore, allow: 'POST, DELETE' } })
    const version = request.headers.get('mcp-protocol-version')
    if (version && !PROTOCOLS.includes(version)) throw new OAuthError('invalid_request')
    const accept = request.headers.get('accept') ?? ''
    if (!accept.includes('application/json') || !accept.includes('text/event-stream')) return json({ error: 'not_acceptable' }, 406)
    if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) throw new OAuthError('invalid_request')
    let msg: any, size = 0
    try { const text = await readBoundedText(request, MCP_UPLOAD_BODY_MAX); size = Buffer.byteLength(text); msg = JSON.parse(text) } catch (e) { if (e instanceof HttpError) throw e; return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400) }
    const grant = oauth.authenticate(token) // A streamed body must not outlive its authorization.
    const validId = (v: unknown) => typeof v === 'string' ? v.length <= 128 : typeof v === 'number' && Number.isSafeInteger(v)
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || ('id' in msg && !validId(msg.id))) return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }, 400)
    if (!('method' in msg) && validId(msg.id) && ('result' in msg || 'error' in msg)) {
      // a client's answer to one of our requests (an elicitation): only this grant's own, matched by its random id
      remoteBrowserOf(ctx).answerElicit(grant.id, msg.id)
      return new Response(null, { status: 202, headers: noStore })
    }
    if (typeof msg.method !== 'string' || msg.method.length > 100 || (msg.params !== undefined && (!msg.params || typeof msg.params !== 'object' || Array.isArray(msg.params)))) return json({ jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32600, message: 'Invalid request' } }, 400)
    if (size > MCP_BODY_MAX && !(msg.method === 'tools/call' && (msg.params?.name === 'upload_file' || msg.params?.name === 'share_skills') && 'id' in msg)) return json({ error: 'invalid_request' }, 413)
    if (!('id' in msg)) return new Response(null, { status: 202, headers: noStore }) // notifications never execute tools
    const session = request.headers.get('mcp-session-id')
    if (session !== null && msg.method !== 'initialize' && !SESSION_ID.test(session)) throw new OAuthError('invalid_request')
    const reply = (value: unknown) => json({ jsonrpc: '2.0', id: msg.id, result: value })
    // a new session each time, whatever the request carried: a new session starts with nothing read
    if (msg.method === 'initialize') {
      const sid = secret('tax_mcp_s_')
      // what this session's client can do (URL elicitation: the browser's asks, browser.ts)
      remoteBrowserOf(ctx).noteSession(grant.id, sid, msg.params?.capabilities)
      const browser = (JSON.parse(grant.scopes) as string[]).includes(BROWSER_SCOPE)
      // MCP Apps (agent/ui.ts): the answer page of ask / ask_result, only for a connection that may ask
      const apps = askOff(ctx, grant) === null ? { resources: {}, extensions: { [UI_EXTENSION]: { mimeTypes: [UI_MIME] } } } : {}
      return json({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: PROTOCOLS.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : PROTOCOLS.at(-1), capabilities: { tools: {}, ...apps }, serverInfo: { name: 'team-ax', version: ctx.version }, instructions: connectorInstructions(ctx, grant.user_id) + (browser ? ' ' + BROWSER_GUIDE : '') } }, 200, { 'mcp-session-id': sid })
    }
    if (msg.method === 'ping') return reply({})
    if (msg.method === 'tools/list') return reply({ tools: remoteToolsOf(ctx).list(grant) })
    // the one MCP Apps resource (agent/ui.ts), only to a connection that may ask; anything else is unknown (-32002)
    // (a connection that may not ask gets "Method not found" for both, as before this feature)
    if ((msg.method === 'resources/list' || msg.method === 'resources/read') && askOff(ctx, grant) === null) {
      if (msg.method === 'resources/list') return reply({ resources: [askUiResource] })
      if (msg.params?.uri === ASK_UI_URI) return reply({ contents: [askUiContent()] })
      return json({ jsonrpc: '2.0', id: msg.id, error: { code: -32002, message: 'Resource not found', data: { uri: typeof msg.params?.uri === 'string' ? msg.params.uri.slice(0, 200) : null } } })
    }
    if (msg.method === 'tools/call') {
      if (typeof msg.params?.name !== 'string' || msg.params.name.length > 80) return json({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Invalid params' } })
      if (BROWSER_TOOL_NAMES.has(msg.params.name)) {
        // a client that opens URL elicitations gets the answer as a stream: the ask's link first, then the result
        if (remoteBrowserOf(ctx).urlElicitation(grant.id, session)) return browserStream(ctx, grant.id, msg.id, (elicit, signal) => remoteToolsOf(ctx).browser(token, msg.params.name, msg.params.arguments, signal, session, elicit), request)
        return reply(await remoteToolsOf(ctx).browser(token, msg.params.name, msg.params.arguments, request.signal, session))
      }
      return reply(await remoteToolsOf(ctx).call(token, msg.params.name, msg.params.arguments, request.signal, session))
    }
    return json({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } })
  } catch (error) {
    if (error instanceof OAuthError && error.status === 401) return json({ error: 'invalid_token' }, 401, { 'www-authenticate': `Bearer resource_metadata="${oauth.enabled()}/.well-known/oauth-protected-resource/mcp", scope="mcp:read"` })
    return oauthError(error)
  }
}

/** SSE comments this often while a browser call waits for the person (proxies and tunnels end silent streams) */
export const KEEPALIVE_MS = 15_000

/**
 * A browser tool call answered as text/event-stream (MCP Streamable HTTP): an `elicitation/create` in URL mode for
 * each ask (its id random, answered only by this grant: browser.ts answerElicit), keep-alive comments, then
 * `notifications/elicitation/complete` when the page decided, then the result. The client's answer to an elicitation
 * only says it showed the link: the person decides on the Trina page.
 */
export function browserStream(ctx: AppContext, grantId: string, id: unknown, run: (elicit: Elicit, signal: AbortSignal) => Promise<BrowserOut>, request: Request): Response {
  const enc = new TextEncoder()
  const abort = new AbortController()
  request.signal.addEventListener('abort', () => abort.abort(), { once: true })
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      let open = true
      const send = (s: string) => { if (!open) return; try { c.enqueue(enc.encode(s)) } catch { open = false } }
      const message = (m: unknown) => send(`event: message\ndata: ${JSON.stringify(m)}\n\n`)
      const tick = setInterval(() => send(': keep-alive\n\n'), KEEPALIVE_MS)
      ;(tick as { unref?: () => void }).unref?.()
      const forgets: (() => void)[] = []
      const elicit: Elicit = (url, text) => {
        const el = remoteBrowserOf(ctx).newElicit(grantId, () => {})
        forgets.push(el.forget)
        message({ jsonrpc: '2.0', id: el.id, method: 'elicitation/create', params: { mode: 'url', elicitationId: el.id, url, message: text } })
        return { complete: () => message({ jsonrpc: '2.0', method: 'notifications/elicitation/complete', params: { elicitationId: el.id } }) }
      }
      run(elicit, abort.signal).then(
        (result) => message({ jsonrpc: '2.0', id, result }),
        (e) => message({ jsonrpc: '2.0', id, error: { code: -32603, message: e instanceof OAuthError ? e.code : 'Internal error' } }),
      ).finally(() => {
        clearInterval(tick)
        for (const f of forgets) f()
        open = false
        try { c.close() } catch { /* the client went */ }
      })
    },
    cancel() { abort.abort() },
  })
  // sent by Bun.serve through a direct stream (an app that hung up as the result came crashed Bun 1.3.12:
  // http/served-stream.ts)
  return new Response(served(request, body), { status: 200, headers: { 'content-type': 'text/event-stream', ...noStore, 'x-accel-buffering': 'no' } })
}
