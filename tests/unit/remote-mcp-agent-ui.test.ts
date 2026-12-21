import { afterEach, expect, test } from 'bun:test'
import { buildApp } from '../../server/src/app'
import { remoteMcpRoutes } from '../../server/src/routes/remote-mcp'
import { remoteOAuthOf } from '../../server/src/connectors/remote-mcp/oauth'
import { AGENT_SCOPE, challenge } from '../../server/src/connectors/remote-mcp/policy'
import { askResultTool, askTool } from '../../server/src/connectors/remote-mcp/agent/ask'
import { ASK_UI_HTML, ASK_UI_URI, UI_EXTENSION, UI_MIME, askUiHtml, askUiMeta, renderAsk } from '../../server/src/connectors/remote-mcp/agent/ui'
import { AGENT_SETTING } from '../../server/src/connectors/remote-mcp/agent/settings'
import { setSetting } from '../../server/src/admin/settings'
import { harness, withOwner, type Harness } from './a-lib'

const live: Harness[] = []
afterEach(async () => { for (const h of live.splice(0)) await h.close() })
const base = 'https://team.example', redirect = 'https://claude.ai/api/mcp/auth_callback', verifier = 'z'.repeat(43)

async function fixture(name: string) {
  const h = await harness('remote-agent-ui-' + name); live.push(h)
  const owner = await withOwner(h)
  for (const [key, module] of h.ctx.implemented) if (module === 'remote-mcp') h.ctx.implemented.delete(key)
  const app = await buildApp(h.ctx, [remoteMcpRoutes]), oauth = remoteOAuthOf(h.ctx, { origin: base })
  const fetch = (path: string, init: RequestInit = {}) => app.fetch(new Request('http://team.localhost' + path, init), { ip: '10.0.0.7', via: 'test' })
  const post = (path: string, data: unknown, cookie?: string) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie, 'x-mycel-csrf': '1' } : {}) }, body: JSON.stringify(data) })
  const client = await (await post('/oauth/register', { redirect_uris: [redirect], client_name: 'Synthetic Claude' })).json() as any
  const a = await fetch('/oauth/authorize?' + new URLSearchParams({ client_id: client.client_id, redirect_uri: redirect, resource: base + '/mcp', response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), scope: 'mcp:read offline_access' }))
  const id = new URL(a.headers.get('location')!).searchParams.get('id')!
  const approved = await (await post('/api/connectors/remote/requests/' + id, { allow: true }, owner.cookie!)).json() as any
  const code = new URL(approved.redirectUrl).searchParams.get('code')!
  const tokens = await (await post('/oauth/token', { client_id: client.client_id, code, grant_type: 'authorization_code', code_verifier: verifier, redirect_uri: redirect, resource: base + '/mcp' })).json() as any
  const token = tokens.access_token as string, grant = oauth.authenticate(token)
  const setScopes = (scopes: string[]) => h.ctx.db.query('UPDATE remote_mcp_grants SET scopes=? WHERE id=?').run(JSON.stringify(scopes), grant.id)
  const setSwitch = (enabled: boolean) => setSetting(h.ctx.db, AGENT_SETTING, { enabled })
  const rpc = async (method: string, params?: unknown) => {
    const res = await fetch('/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + token, accept: 'application/json, text/event-stream', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }) })
    return await res.json() as any
  }
  return { h, grant, setScopes, setSwitch, rpc }
}

// the page's own render function, as the iframe gets it (the source embedded in the HTML), not only the import
const embedded = (() => {
  const m = /var render = \((function[\s\S]*?)\);\n\s*var root/.exec(ASK_UI_HTML)
  if (!m) throw new Error('render function not embedded')
  return new Function('return (' + m[1] + ')')() as (o: unknown) => string
})()

test('the answer is escaped before its markdown: no tag, handler or script link gets through', () => {
  for (const render of [renderAsk, embedded]) {
    const html = render({ status: 'done', ask_id: 'a1', answer: '<img src=x onerror=alert(1)>\n<script>alert(2)</script>\n[click](javascript:alert(3)) [ok](https://example.com/a?b=1&c="x") **bold** `<b>code</b>`\n\n- one\n- two\n\n1. first\n2. second' })
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(html).not.toMatch(/href="javascript|data-url="javascript/i)
    expect(html).not.toMatch(/<[^>]*\son[a-z]+=/i)
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('[click](javascript:alert(3))')
    expect(html).toContain('<a href="#" data-url="https://example.com/a?b=1&amp;c=&quot;x&quot;">ok</a>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<code>&lt;b&gt;code&lt;/b&gt;</code>')
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>')
    expect(html).toContain('<ol><li>first</li><li>second</li></ol>')
  }
})

test('statuses: needs_you says the person decides in the app; only an http(s) url gets the button; reason is escaped', () => {
  const needs = embedded({ status: 'needs_you', ask_id: 'a2', url: 'https://team.example/c/123', reason: '<b>wait</b>' })
  expect(needs).toContain('You decide in the Trina app')
  expect(needs).toContain('<button type="button" data-url="https://team.example/c/123">Open in Trina</button>')
  expect(needs).toContain('&lt;b&gt;wait&lt;/b&gt;')
  expect(embedded({ status: 'running', ask_id: 'a3' })).toContain('ask_result')
  expect(embedded({ status: 'waiting_approval', ask_id: 'a4' })).toContain('admin')
  for (const url of ['javascript:alert(1)', '/c/123', 'https://x.example/"><script>', 'data:text/html,x']) expect(embedded({ status: 'done', ask_id: 'a5', answer: 'x', url })).not.toContain('<button')
  expect(embedded(null)).toContain('Asking')
})

test('the page is self-contained and never calls a tool', () => {
  expect(ASK_UI_HTML.startsWith('<!DOCTYPE html>')).toBe(true)
  expect(ASK_UI_HTML.match(/<\/script/gi)?.length).toBe(1)
  expect(ASK_UI_HTML).not.toMatch(/<script[^>]+src=|<link |@import|fetch\(|XMLHttpRequest|WebSocket|https?:\/\/(?!\/)[a-z]/i)
  expect(ASK_UI_HTML).not.toContain('tools/call')
  expect(ASK_UI_HTML).not.toMatch(/location\s*=|window\.open|\.href\s*=/)
  expect(ASK_UI_HTML).toContain("'ui/initialize'")
  expect(ASK_UI_HTML).toContain("'ui/open-link'")
  expect(ASK_UI_HTML).toContain("'ui/notifications/tool-result'")
})

test('ask and ask_result link the page in _meta (both the current and the flat form)', () => {
  expect(askTool._meta).toEqual(askUiMeta)
  expect(askResultTool._meta).toEqual(askUiMeta)
  expect(askTool._meta.ui.resourceUri).toBe(ASK_UI_URI)
})

test('a connection that may ask: initialize advertises MCP Apps, resources/list and read serve the page, tools carry the link', async () => {
  const f = await fixture('allowed')
  f.setSwitch(true); f.setScopes(['mcp:read', AGENT_SCOPE])
  const init = await f.rpc('initialize', { protocolVersion: '2025-11-25', capabilities: { extensions: { [UI_EXTENSION]: { mimeTypes: [UI_MIME] } } }, clientInfo: { name: 't', version: '1' } })
  expect(init.result.capabilities.tools).toEqual({})
  expect(init.result.capabilities.resources).toEqual({})
  expect(init.result.capabilities.extensions[UI_EXTENSION]).toEqual({ mimeTypes: [UI_MIME] })
  const list = await f.rpc('resources/list')
  expect(list.result.resources).toHaveLength(1)
  expect(list.result.resources[0]).toMatchObject({ uri: ASK_UI_URI, mimeType: UI_MIME })
  const read = await f.rpc('resources/read', { uri: ASK_UI_URI })
  expect(read.result.contents).toHaveLength(1)
  expect(read.result.contents[0]).toMatchObject({ uri: ASK_UI_URI, mimeType: 'text/html;profile=mcp-app', text: askUiHtml() })
  const other = await f.rpc('resources/read', { uri: 'ui://trina/other' })
  expect(other.error.code).toBe(-32002)
  const tools = (await f.rpc('tools/list')).result.tools as any[]
  expect(tools.find(t => t.name === 'ask')._meta.ui.resourceUri).toBe(ASK_UI_URI)
  expect(tools.find(t => t.name === 'ask_result')._meta['ui/resourceUri']).toBe(ASK_UI_URI)
})

test('without the scope, or with the switch off: no extension, and resources/* answer "Method not found" as before', async () => {
  const f = await fixture('refused')
  for (const [on, scopes] of [[true, ['mcp:read']], [false, ['mcp:read', AGENT_SCOPE]]] as const) {
    f.setSwitch(on); f.setScopes([...scopes])
    const init = await f.rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } })
    expect(init.result.capabilities).toEqual({ tools: {} })
    expect((await f.rpc('resources/list')).error.code).toBe(-32601)
    const read = await f.rpc('resources/read', { uri: ASK_UI_URI })
    expect(read.result).toBeUndefined()
    expect(read.error.code).toBe(-32601)
  }
})
