// Microsoft Graph requests for the Microsoft 365 connection's tools (mcp-server.ts). Every request goes through
// connections/net.ts (public https only, no redirects followed, size and time limits) to https://graph.microsoft.com
// with the person's access token; a file's bytes come from the pre-signed download address Graph names, without the
// token. Errors: Graph's 401 is GraphUnauthorized (the MCP answer becomes a 401, so the connection code refreshes the
// token once and otherwise asks to sign in again); any other refusal is GraphError with Microsoft's own words, cleaned
// (connections/refusal.ts cleanSaid: no token, at most 200 characters).
import { cleanSaid } from '../connections/refusal'
import { NetError, serviceRequest, type NetOptions, type NetResponse } from '../connections/net'

export const GRAPH = 'https://graph.microsoft.com/v1.0'
/** the most one Graph answer may be (a page of mail with bodies) */
const JSON_MAX = 4 * 1024 * 1024

/** Graph refused the token itself: sign in again (after one refresh) */
export class GraphUnauthorized extends Error {
  name = 'GraphUnauthorized'
  constructor(readonly body: Buffer, readonly wwwAuthenticate: string) { super('unauthorized') }
}
/** any other refusal or failure, with words the AI may read */
export class GraphError extends Error {
  name = 'GraphError'
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}

/** Graph's own error words: `{ error: { code, message } }`, cleaned */
export function graphErrorOf(res: Pick<NetResponse, 'status' | 'body'>): GraphError {
  let code = '', message = ''
  try {
    const j = JSON.parse(res.body.subarray(0, 16 * 1024).toString('utf8')) as { error?: { code?: unknown; message?: unknown } }
    if (typeof j?.error?.code === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(j.error.code)) code = j.error.code
    if (typeof j?.error?.message === 'string') message = cleanSaid(j.error.message)
  } catch {}
  return new GraphError(res.status, code, message)
}

/** What the AI is told about a Graph error: the status, Microsoft's code and words, and what usually helps. */
export function graphErrorText(e: GraphError): string {
  const said = [e.code, e.message].filter(Boolean).join(': ')
  const hint = e.status === 403 ? ' The signed-in account may not do this (its organization or the item\'s owner decides); tell the user.'
    : e.status === 404 ? (/MailboxNotEnabled|ResourceNotFound/i.test(e.code) && /mailbox/i.test(e.message) ? ' This account has no Exchange Online mailbox (no licence for mail).' : ' Check the id: use an id from a search or list result.')
      : e.status === 429 || e.status === 503 ? ' Microsoft is busy: try again in a minute.' : ''
  return `Microsoft 365 answered ${e.status}${said ? ` (${said})` : ''}.${hint}`
}

/** OData system query options, written in a call's query without their `$` (it is added here) */
const ODATA = new Set(['select', 'top', 'orderby', 'expand', 'search', 'filter', 'skip', 'count'])

export interface GraphCall {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** a path under /v1.0 ("/me/messages") or a full https address Graph gave (a next page) */
  path: string
  /** query parameters; OData's system options are written without their `$` (`select`, `top`: ODATA) */
  query?: Record<string, string | number | undefined>
  json?: unknown
  /** raw bytes (an upload) with their type */
  bytes?: { data: Buffer; type: string }
  headers?: [string, string][]
  maxBytes?: number
  /** instead of the turn's signal: a cleanup that must still run after the turn stopped */
  signal?: AbortSignal
}

export class Graph {
  constructor(private token: string, readonly net: NetOptions, readonly signal?: AbortSignal) {}

  private url(c: GraphCall): string {
    // a path this code built: no "." or ".." segment (an id like ".." would move the request to another Graph path) and
    // no query or fragment of its own
    if (!c.path.startsWith('https://') && (/[?#]/.test(c.path) || c.path.split('/').some((x) => x === '.' || x === '..' || /^%2e(%2e)?$/i.test(x)))) throw new GraphError(400, 'invalidAddress', 'not a Microsoft Graph address')
    const u = new URL(c.path.startsWith('https://') ? c.path : GRAPH + c.path)
    if (u.origin !== 'https://graph.microsoft.com') throw new GraphError(400, 'invalidAddress', 'not a Microsoft Graph address')
    for (const [k, v] of Object.entries(c.query ?? {})) if (v !== undefined && v !== '') u.searchParams.set(ODATA.has(k) ? `$${k}` : k, String(v))
    return u.href
  }

  /** one request; the JSON answer (null for an empty one, such as a send's 202) */
  async call<T = Record<string, any>>(c: GraphCall): Promise<T | null> {
    const headers: [string, string][] = [['Authorization', `Bearer ${this.token}`], ['Accept', 'application/json'], ...(c.headers ?? [])]
    let body: Buffer | null = null
    if (c.json !== undefined) { headers.push(['Content-Type', 'application/json']); body = Buffer.from(JSON.stringify(c.json)) }
    else if (c.bytes) { headers.push(['Content-Type', c.bytes.type]); body = c.bytes.data }
    const res = await serviceRequest(this.url(c), { method: c.method ?? 'GET', headers, body, maxBytes: c.maxBytes ?? JSON_MAX, signal: c.signal ?? this.signal }, this.net)
    if (res.status === 401) throw new GraphUnauthorized(res.body.subarray(0, 4096), res.headers['www-authenticate'] ?? '')
    if (res.status < 200 || res.status >= 300) throw graphErrorOf(res)
    if (res.truncated) throw new GraphError(413, 'tooLarge', 'the answer was too large; ask for fewer items')
    if (!res.body.length) return null
    try { return JSON.parse(res.body.toString('utf8')) as T } catch { throw new GraphError(502, 'notJson', 'Microsoft sent an answer that could not be read') }
  }

  /** a file's bytes from the pre-signed address Graph named (no token is sent there), at most `max` */
  async download(url: string, max: number): Promise<Buffer> {
    const res = await serviceRequest(url, { method: 'GET', headers: [], maxBytes: max + 1, signal: this.signal }, this.net)
    if (res.status < 200 || res.status >= 300) throw new GraphError(res.status, 'downloadFailed', 'the file could not be downloaded')
    if (res.truncated || res.body.length > max) throw new GraphError(413, 'tooLarge', 'the file is too large to read here')
    return res.body
  }
}

/** the hosts of the upload addresses Graph names for a mail's attachment (createUploadSession: Outlook's own API) */
const UPLOAD_HOST = /^(outlook\.office\.com|outlook\.office365\.com|[a-z0-9-]+\.outlook\.office\.com|[a-z0-9-]+\.outlook\.office365\.com)$/i

/** One part of a file sent to the pre-signed upload address Graph named (no token goes there: the address carries its
 * own), as bytes `from` to `from + data.length - 1` of `total`. Only https at Outlook's own hosts. */
export async function uploadPart(g: { net: NetOptions; signal?: AbortSignal }, url: string, data: Buffer, from: number, total: number): Promise<void> {
  let u: URL
  try { u = new URL(url) } catch { throw new GraphError(502, 'badUploadUrl', 'Microsoft named an upload address that could not be used') }
  if (u.protocol !== 'https:' || !UPLOAD_HOST.test(u.hostname) || u.username || u.password) throw new GraphError(502, 'badUploadUrl', 'Microsoft named an upload address that could not be used')
  const headers: [string, string][] = [['Content-Type', 'application/octet-stream'], ['Content-Range', `bytes ${from}-${from + data.length - 1}/${total}`]]
  const res = await serviceRequest(u.href, { method: 'PUT', headers, body: data, maxBytes: 64 * 1024, signal: g.signal }, g.net)
  if (res.status < 200 || res.status >= 300) throw graphErrorOf(res)
}

export const isNetError = (e: unknown): e is NetError => e instanceof NetError

/** bidi controls and zero-width characters: removed from a name Microsoft gives before it is shown */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g
/** a short name people can read: no control characters, no invisible ones, at most 320 characters */
export function accountName(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.replace(INVISIBLE, '').trim()
  return t && t.length <= 320 && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(t) ? t : null
}

/** The signed-in Microsoft account (one Graph call, `User.Read`, asked for at sign-in): its id (used when a sign-in's
 * id_token did not name it, store.ts MicrosoftAccount), and what people read as the connection's account: its sign-in name (userPrincipalName), else
 * its mail address, else its display name. */
export async function microsoftMe(g: Graph): Promise<{ id: string | null; label: string | null }> {
  const me = await g.call<{ id?: unknown; displayName?: unknown; mail?: unknown; userPrincipalName?: unknown }>({ path: '/me', query: { select: 'id,displayName,mail,userPrincipalName' } })
  // a work or school account's id is its Entra object id, a GUID: lowercased, as the id_token's oid (oauth.ts idSubject)
  const id = typeof me?.id === 'string' && /^[A-Za-z0-9._@:-]{1,128}$/.test(me.id) ? (/^[0-9a-f-]{36}$/i.test(me.id) ? me.id.toLowerCase() : me.id) : null
  return { id, label: accountName(me?.userPrincipalName) ?? accountName(me?.mail) ?? accountName(me?.displayName) }
}
