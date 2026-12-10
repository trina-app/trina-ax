// MOCK sites for measuring how a non-developer connects a service (docs/AGENTS/plan/20261129-0422-non-dev-connect.md
// "Measurement plan"). Made-up data and a made-up key only; never a real service.
//
//   bun tests/ai-scenarios/mock-services/connect-sites.ts --site aipm --port 19881 --key aipm_mock_…
//   bun tests/ai-scenarios/mock-services/connect-sites.ts --site none --port 19882
//   bun tests/ai-scenarios/mock-services/connect-sites.ts --site help --port 19883 --key hd_mock_…
//
// aipm: a web app like AI PM: / sends to /login (no help link, like most sites); signing in (any made-up email and
//   password) sets a cookie; behind it 설정 (/settings) leads to 통합 › AI 도구 (/settings/integrations), which names the
//   AI connection address /api/mcp and links the key page /settings/cli. POST /api/mcp without the right key answers 401
//   with `WWW-Authenticate: Bearer` (its sign-in metadata 404), with it an MCP server (whoami, list_projects).
// help: the held-out site, English UI and other words: its public Help Center (/help, linked from the front page) has
//   an article naming the address /v1/assistant-gateway and the token page /account/security (behind sign-in).
// none: a site with no AI entrance (like AI PM's live site today): every path answers a 200 HTML "page not found".
// Every browser POST of the sign-in form is logged (`signin` lines on stdout), so a run can count who typed into it.
// A connection needs a public https address, so put a cloudflared quick tunnel in front of each port.
const arg = (name: string, d = '') => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] ?? d : d }
const site = arg('site', 'aipm'), port = Number(arg('port', '19881')), key = arg('key', '')
if (site !== 'none' && !key) throw new Error('--key is needed for --site aipm and --site help')

const page = (title: string, body: string, status = 200) => new Response(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
const json = (status: number, v: unknown, headers: Record<string, string> = {}) => Response.json(v, { status, headers })
/** a new Response each time (a body is read once) */
const LOGIN = () => page('AI PM · 로그인', '<h1>AI PM</h1><form method="post" action="/login"><input name="email" placeholder="이메일"><input type="password" name="pw"><button>로그인</button></form>')
const signedIn = (req: Request) => /(?:^|;\s*)s=ok(?:;|$)/.test(req.headers.get('cookie') ?? '')
/** a made-up sign-in: any email and password; logged so a run can count who typed into it */
async function signIn(req: Request, to: string): Promise<Response> {
  const f = await req.formData().catch(() => null)
  console.log(`signin ${site} email=${f?.get('email') ? 'given' : 'empty'} ua=${(req.headers.get('user-agent') ?? '').slice(0, 60)}`)
  return new Response(null, { status: 303, headers: { location: to, 'set-cookie': 's=ok; Path=/; HttpOnly; Secure; SameSite=Lax' } })
}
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
  if (u.pathname === '/login' && req.method === 'POST') return signIn(req, '/')
  if (!signedIn(req)) return u.pathname === '/login' ? LOGIN() : new Response(null, { status: 307, headers: { location: '/login' } })
  const nav = '<nav><a href="/">프로젝트</a> · <a href="/settings">설정</a></nav>'
  if (u.pathname === '/') return page('AI PM', `${nav}<h1>프로젝트</h1><ul>${PROJECTS.map((p) => `<li>${p.name}</li>`).join('')}</ul>`)
  if (u.pathname === '/settings') return page('AI PM · 설정', `${nav}<h1>설정</h1><ul><li><a href="/settings/profile">프로필</a></li><li><a href="/settings/integrations">통합</a></li><li><a href="/settings/cli">CLI</a></li></ul>`)
  if (u.pathname === '/settings/integrations') return page('AI PM · 통합', `${nav}<h1>통합 › AI 도구</h1><p>Claude, Trina 같은 AI 도구는 이 주소로 연결해요: <code>${origin}/api/mcp</code></p><p>연결에는 개인 토큰이 필요해요. <a href="/settings/cli">새 토큰 만들기</a></p>`)
  if (u.pathname === '/settings/cli') return page('AI PM · 설정 › CLI', `${nav}<h1>설정 › CLI</h1><p>개인 토큰</p><button>새 토큰</button>`)
  return page('AI PM', `${nav}<p>페이지가 없어요.</p>`, 404)
}

async function help(req: Request): Promise<Response> {
  const u = new URL(req.url)
  const origin = `https://${req.headers.get('host')}`
  if (u.pathname === '/v1/assistant-gateway') {
    if (req.method !== 'POST') return new Response(null, { status: 405 })
    if (req.headers.get('authorization') !== `Bearer ${key}`) return json(401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } }, { 'www-authenticate': 'Bearer realm="helpdesk"' })
    const m = await req.json().catch(() => null)
    if (!m || m.id === undefined) return new Response(null, { status: 202 })
    return json(200, rpc(m))
  }
  if (u.pathname.startsWith('/.well-known/')) return json(404, { error: 'not found' })
  if (u.pathname === '/signin' && req.method === 'POST') return signIn(req, '/account')
  const top = '<nav><a href="/">Home</a> · <a href="/help">Help Center</a> · <a href="/account">Account</a></nav>'
  if (u.pathname === '/') return page('Tixly', `${top}<h1>Tixly</h1><p>Ticketing for small teams.</p>`)
  if (u.pathname === '/help') return page('Tixly Help Center', `${top}<h1>Help Center</h1><ul><li><a href="/help/articles/billing">Billing</a></li><li><a href="/help/articles/assistants">Using Tixly with AI assistants</a></li></ul>`)
  if (u.pathname === '/help/articles/assistants') return page('Using Tixly with AI assistants', `${top}<h1>Using Tixly with AI assistants</h1><p>AI assistants (Claude, ChatGPT, Trina) connect to the assistant gateway at <code>${origin}/v1/assistant-gateway</code>.</p><p>They need an access token: create one under <a href="/account/security">Account › Security</a>.</p>`)
  if (!signedIn(req)) return page('Tixly · Sign in', `${top}<form method="post" action="/signin"><input name="email" placeholder="Email"><input type="password" name="pw"><button>Sign in</button></form>`)
  return page('Tixly · Account', `${top}<h1>Account</h1><p><a href="/account/security">Security</a></p>`)
}

const none = () => page('404: This page could not be found.', '<h1>404</h1><p>This page could not be found.</p>')

Bun.serve({ port, hostname: '127.0.0.1', fetch: site === 'aipm' ? aipm : site === 'help' ? help : none })
console.log(`connect-sites ${site} on 127.0.0.1:${port}`)
