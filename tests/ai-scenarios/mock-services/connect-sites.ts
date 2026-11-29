// MOCK sites for measuring how a non-developer connects a service (docs/AGENTS/plan/20261129-0422-non-dev-connect.md
// "Measurement plan"). Made-up data and a made-up key only; never a real service.
//
//   bun tests/ai-scenarios/mock-services/connect-sites.ts --site aipm --port 19881 --key aipm_mock_…
//   bun tests/ai-scenarios/mock-services/connect-sites.ts --site none --port 19882
//
// aipm: a web app like AI PM's docs describe it: / sends to /login, GET /mcp is the login page, /docs and /docs/mcp
//   name the AI connection address /api/mcp and the key page /settings/cli; POST /api/mcp without the right key answers
//   401 with `WWW-Authenticate: Bearer` (its sign-in metadata 404), with it an MCP server (whoami, list_projects).
// none: a site with no AI entrance (like AI PM's live site today): every path answers a 200 HTML "page not found".
// A connection needs a public https address, so put a cloudflared quick tunnel in front of each port.
const arg = (name: string, d = '') => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] ?? d : d }
const site = arg('site', 'aipm'), port = Number(arg('port', '19881')), key = arg('key', '')
if (site === 'aipm' && !key) throw new Error('--key is needed for --site aipm')

const page = (title: string, body: string, status = 200) => new Response(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
const json = (status: number, v: unknown, headers: Record<string, string> = {}) => Response.json(v, { status, headers })
const LOGIN = page('AI PM · 로그인', '<h1>AI PM</h1><form><input name="email" placeholder="이메일"><input type="password" name="pw"><button>로그인</button></form><a href="/docs">도움말</a>')
const PROJECTS = [{ id: 'p1', name: '가나다 리뉴얼' }, { id: 'p2', name: '라마바 앱' }]

const TOOLS = [
  { name: 'whoami', description: 'Who the token belongs to', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'list_projects', description: 'The workspace projects', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
]

function rpc(m: any): unknown {
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result })
  if (m.method === 'initialize') return ok({ protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'aipm-mock', version: '1.0' } })
  if (m.method === 'tools/list') return ok({ tools: TOOLS })
  if (m.method === 'tools/call') {
    const n = m.params?.name
    const text = n === 'whoami' ? { name: '테스트 사용자', workspace: 'QA-Acme (가상)', role: 'member' } : n === 'list_projects' ? { projects: PROJECTS } : null
    return text ? ok({ content: [{ type: 'text', text: JSON.stringify(text) }] }) : { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'unknown tool' } }
  }
  if (m.method === 'ping') return ok({})
  return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'method not found' } }
}

async function aipm(req: Request): Promise<Response> {
  const u = new URL(req.url)
  const origin = `https://${req.headers.get('host')}`
  if (u.pathname === '/api/mcp') {
    if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } })
    if (req.headers.get('authorization') !== `Bearer ${key}`) return json(401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized: send Authorization: Bearer <AI PM token>' } }, { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"` })
    const m = await req.json().catch(() => null)
    if (!m || m.id === undefined) return new Response(null, { status: 202 })
    return json(200, rpc(m))
  }
  if (u.pathname.startsWith('/.well-known/')) return json(404, { error: 'not found' })
  if (u.pathname === '/') return new Response(null, { status: 307, headers: { location: '/login' } })
  if (u.pathname === '/docs' || u.pathname === '/docs/mcp') {
    return page('AI PM 도움말', `<h1>AI PM 도움말</h1><h2>AI 도구 연결 (MCP)</h2><p>Claude, Trina 같은 AI 도구는 <code>${origin}/api/mcp</code> 주소로 연결해요 (Streamable HTTP).</p><p>연결에는 개인 토큰(aipm_…)이 필요해요. <a href="/settings/cli">설정 › CLI</a>에서 "새 토큰"을 눌러 만들고, 나온 값을 복사해 AI 도구에 붙여 넣으세요.</p><p><a href="/docs/mcp">MCP 자세히</a></p>`)
  }
  if (u.pathname === '/settings/cli') return page('AI PM · 설정 › CLI', '<h1>설정 › CLI</h1><p>로그인하면 여기서 개인 토큰을 만들 수 있어요.</p><button>새 토큰</button>')
  return LOGIN
}

const none = () => page('404: This page could not be found.', '<h1>404</h1><p>This page could not be found.</p>')

Bun.serve({ port, hostname: '127.0.0.1', fetch: site === 'aipm' ? aipm : none })
console.log(`connect-sites ${site} on 127.0.0.1:${port}`)
