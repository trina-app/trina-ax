// What one address answers to an AI connection, before a chat card is shown (connect_service, docs/decisions/
// 20261129-connect-for-non-developers.md): one POST of a fixed MCP `initialize` with no key, through net.ts (https, 443,
// public addresses only, one pinned DNS answer, no redirects). Only the address given: no other paths are tried
// (docs/decisions/20261129-connector-honest-status.md, "no path guessing"). The caller asks the url-gate first.
import { discover } from './oauth'
import { MCP_PROTOCOL, sseEvents } from './mcp'
import { NetError, serviceRequest, type NetOptions } from './net'

/** open: an MCP server that needs nothing; key / sign_in: one that needs a key or a sign-in (its sign-in metadata
 * found); none: no AI entrance answered there (a web page, a redirect, 404, a timeout) */
export type Entrance = 'open' | 'key' | 'sign_in' | 'none'

const CHECK_MS = 8000
const BODY = JSON.stringify({ jsonrpc: '2.0', id: 'trina-check', method: 'initialize', params: { protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: { name: 'team-integrations', version: '1.0' } } })

/** a JSON-RPC message in a body (JSON or an event stream), or null */
function rpcOf(text: string, type: string): Record<string, any> | null {
  const parts = /text\/event-stream/i.test(type) ? sseEvents(text, true) : [text]
  for (const p of parts) {
    try { const v = JSON.parse(p); const m = Array.isArray(v) ? v[0] : v; if (m && typeof m === 'object' && m.jsonrpc === '2.0') return m } catch { /* not JSON */ }
  }
  return null
}

export async function checkEntrance(url: string, net: NetOptions): Promise<Entrance> {
  let res
  try {
    res = await serviceRequest(url, { method: 'POST', headers: [['Content-Type', 'application/json'], ['Accept', 'application/json, text/event-stream']], body: Buffer.from(BODY), maxBytes: 64 * 1024 }, { ...net, timeoutMs: Math.min(net.timeoutMs ?? CHECK_MS, CHECK_MS) })
  } catch (e) { if (e instanceof NetError) return 'none'; throw e }
  const type = res.headers['content-type'] ?? ''
  const rpc = rpcOf(res.body.toString('utf8'), type)
  if (res.status >= 200 && res.status < 300) return typeof rpc?.result?.protocolVersion === 'string' ? 'open' : 'none'
  if (res.status !== 401 && res.status !== 403) return 'none'
  const hint = res.headers['www-authenticate'] ?? ''
  if (!hint && !rpc) return 'none'
  try { await discover(url, net, hint); return 'sign_in' } catch { return 'key' }
}
