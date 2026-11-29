// What one address answers to an AI connection, before a chat card is shown (connect_service, docs/decisions/
// 20261129-connect-for-non-developers.md): one POST of a fixed MCP `initialize` with no key, through net.ts (https, 443,
// public addresses only, one pinned DNS answer, no redirects). Only the address given: no other paths are tried
// (docs/decisions/20261129-connector-honest-status.md, "no path guessing"). The caller asks the url-gate first.
import { discover } from './oauth'
import { MCP_PROTOCOL, sseEvents } from './mcp'
import { NetError, serviceRequest, type NetOptions } from './net'

/** open: an MCP server that needs nothing; key / sign_in: one that needs a key or a sign-in (its sign-in metadata
 * found); none: no AI entrance answered there (a web page, a redirect, 404); unreachable: no answer now (the name does not
 * resolve, a timeout, a refused or broken connection), which says nothing about whether it can be connected */
export type Entrance = 'open' | 'key' | 'sign_in' | 'none' | 'unreachable'

const CHECK_MS = 8000
const BODY = JSON.stringify({ jsonrpc: '2.0', id: 'trina-check', method: 'initialize', params: { protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: { name: 'team-integrations', version: '1.0' } } })

/** the first JSON object in a body (JSON or an event stream), or null */
function jsonOf(text: string, type: string): Record<string, any> | null {
  const parts = /text\/event-stream/i.test(type) ? sseEvents(text, true) : [text]
  for (const p of parts) {
    try { const v = JSON.parse(p); const m = Array.isArray(v) ? v[0] : v; if (m && typeof m === 'object') return m } catch { /* not JSON */ }
  }
  return null
}

export async function checkEntrance(url: string, net: NetOptions): Promise<Entrance> {
  let res
  try {
    res = await serviceRequest(url, { method: 'POST', headers: [['Content-Type', 'application/json'], ['Accept', 'application/json, text/event-stream']], body: Buffer.from(BODY), maxBytes: 64 * 1024 }, { ...net, timeoutMs: Math.min(net.timeoutMs ?? CHECK_MS, CHECK_MS) })
  } catch (e) {
    if (!(e instanceof NetError)) throw e
    // an address that is not allowed (private, another port) or a redirect: not an entrance; no answer now: unreachable
    return e.reason === 'private_address' || e.reason === 'blocked_port' || e.reason === 'redirect' ? 'none' : 'unreachable'
  }
  const type = res.headers['content-type'] ?? ''
  const msg = jsonOf(res.body.toString('utf8'), type)
  const rpc = msg?.jsonrpc === '2.0' ? msg : null
  if (res.status >= 200 && res.status < 300) {
    if (typeof rpc?.result?.protocolVersion === 'string') return 'open'
    // a JSON-RPC error to initialize (an MCP server that refuses without a key in its answer): an entrance that needs one
    return rpc?.error ? 'key' : 'none'
  }
  if (res.status !== 401 && res.status !== 403) return 'none'
  const hint = res.headers['www-authenticate'] ?? ''
  // a 401/403 with an auth hint or a JSON answer is an entrance that refused no key; an HTML login wall is not
  if (!hint && !msg) return 'none'
  try { await discover(url, net, hint); return 'sign_in' } catch { return 'key' }
}
