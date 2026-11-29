// A custom connector's service icon (docs/decisions/20261129-connector-icons.md; server/src/integrations/connections/
// icon.ts): where it is looked for per connection address (its own host, then its registrable domain; never its path,
// query, user name or the connection's key), the network rules (web_fetch's: private and metadata addresses, the exit
// address, redirects into them), the look on save and the lazy look on a list, who may see and change it, an upload's
// checks, a person's choice never replaced by a look, and the hook for the AI's own find. Fictional *.example sites on a
// local web server; no outside address is ever asked.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { checkTeamIcon, imageInfo } from '@mycel/shared'
import { makeCApp, type CApp, type Person } from '../lib/c-app'
import { makePng, pngOf, SVG } from '../lib/images'
import { noteEgressIp } from '../../server/src/tools/egress'
import { integrationsOf, INTEGRATIONS_CHANGED } from '../../server/src/integrations/connections/service'
import { connectorIconsOf, iconFromUpload, iconSites, lookForIcon, needsLook, saveChoice, saveLook, setConnectorIconFinder, setConnectorIconNetForTests, wantsIcon, type ConnectorIconAsk } from '../../server/src/integrations/connections/icon'

setDefaultTimeout(60_000)

describe('where a connection\'s icon is looked for (pure)', () => {
  test('its own host, then its registrable domain; never the path, query, user name or password', () => {
    expect(iconSites('https://mcp.brightdata.com/mcp?token=sk-live-123')).toEqual(['https://mcp.brightdata.com/', 'https://brightdata.com/'])
    expect(iconSites('https://api.aipm.example.co.kr/v1/tasks')).toEqual(['https://api.aipm.example.co.kr/', 'https://example.co.kr/'])
    expect(iconSites('https://brightdata.com/mcp/sse')).toEqual(['https://brightdata.com/'])
    expect(iconSites('https://user:pass@mcp.acme.example:8443/a?b=c#d')).toEqual(['https://mcp.acme.example:8443/', 'https://acme.example/'])
    expect(iconSites('http://tools.acme.example/api')).toEqual(['http://tools.acme.example/', 'https://acme.example/'])
    // a platform's customer's own subdomain is its own site (the Public Suffix List's private section)
    expect(iconSites('https://my-tools.vercel.app/mcp')).toEqual(['https://my-tools.vercel.app/'])
    for (const u of iconSites('https://user:pass@mcp.acme.example/mcp?key=SECRET')) {
      expect(u).not.toMatch(/user|pass|SECRET/)
      expect(new URL(u).pathname).toBe('/')
      expect(new URL(u).search).toBe('')
    }
  })

  test('no site for an IP address, a single-label name, a non-web address or a shared platform\'s customer pages', () => {
    for (const u of ['http://10.0.0.5/mcp', 'https://[::1]/mcp', 'http://localhost:3000/mcp', 'https://169.254.169.254/latest', 'ftp://files.acme.example/', 'not a url', 'https://blog.naver.com/acme/mcp']) expect(iconSites(u)).toEqual([])
  })

  test('a listed service, an app on the computer and a Google app keep their own logos (no look)', () => {
    expect(wantsIcon({ url: 'https://mcp.notion.com/mcp', local_app: null, google_app: null })).toBe(false)
    expect(wantsIcon({ url: 'https://api.githubcopilot.com/mcp/', local_app: null, google_app: null })).toBe(false)
    expect(wantsIcon({ url: 'http://local.invalid/x', local_app: '{}', google_app: null })).toBe(false)
    expect(wantsIcon({ url: 'https://gmail.invalid/', local_app: null, google_app: 'gmail' })).toBe(false)
    expect(wantsIcon({ url: 'https://mcp.brightdata.com/mcp', local_app: null, google_app: null })).toBe(true)
  })

  test('an upload: the team logo\'s checks, then a square PNG of at most 256 px (no SVG, nothing too big or too small)', async () => {
    const ok = await iconFromUpload(makePng(300, 200), 'image/png')
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(checkTeamIcon(ok.icon.bytes, ok.icon.type).ok).toBe(true)
      expect(ok.icon.version).toMatch(/^[0-9a-f]{16}$/)
      const info = imageInfo(ok.icon.bytes)!
      expect(Math.max(info.width, info.height)).toBeLessThanOrEqual(300)
    }
    expect(await iconFromUpload(new Uint8Array(SVG), 'image/svg+xml')).toEqual({ ok: false, problem: 'type' })
    expect(await iconFromUpload(new Uint8Array(SVG), 'image/png')).toMatchObject({ ok: false })
    expect(await iconFromUpload(makePng(16, 16), 'image/png')).toEqual({ ok: false, problem: 'too_small' })
    expect(await iconFromUpload(new Uint8Array(1024 * 1024 + 1), 'image/png')).toEqual({ ok: false, problem: 'too_big' })
  })
})

/** A local web server for fictional sites: what each host's pages are, and every request it got (host, path, headers). */
function sites(pages: Record<string, Record<string, () => Response>>) {
  const seen: { host: string; path: string; auth: string | null; cookie: string | null }[] = []
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
    const u = new URL(req.url)
    const host = (req.headers.get('host') ?? '').replace(/:\d+$/, '')
    seen.push({ host, path: u.pathname + u.search, auth: req.headers.get('authorization'), cookie: req.headers.get('cookie') })
    const page = pages[host]?.[u.pathname]
    return page ? page() : new Response('nothing here', { status: 404 })
  } })
  const at = (site: string) => { const u = new URL(site); return `http://${u.hostname}:${server.port}/` }
  return { server, seen, at }
}
const html = (head: string) => () => new Response(`<!doctype html><html><head><title>x</title>${head}</head><body></body></html>`, { headers: { 'content-type': 'text/html' } })
const png = (b: Uint8Array<ArrayBuffer>) => () => new Response(b, { headers: { 'content-type': 'image/png' } })
const ICON = pngOf(192, 192, (x, y) => (Math.hypot(x - 96, y - 96) < 60 ? [255, 255, 255] : [24, 92, 220]))
const local = { testAllow: (ip: string) => ip === '127.0.0.1', lookup: async () => [{ address: '127.0.0.1', family: 4 }] }

describe('the look (fetches)', () => {
  const web = sites({
    'mcp.acme.example': {},
    'acme.example': { '/': html('<link rel="apple-touch-icon" sizes="192x192" href="/touch.png"><meta property="og:image" content="/banner.png">'), '/touch.png': png(ICON) },
    'tools.own.example': { '/': html('<link rel="icon" sizes="192x192" href="/i.png">'), '/i.png': png(ICON) },
    'own.example': { '/': html('<link rel="apple-touch-icon" href="/never.png">') },
  })
  afterAll(() => web.server.stop(true))

  test('the connection\'s own host first, then the registrable domain; only home pages and icon files, no key, no cookie', async () => {
    web.seen.length = 0
    const got = await lookForIcon('https://mcp.acme.example/mcp/sse?api_key=SECRET-KEY', { net: local, site: web.at })
    expect(got?.source).toBe('apple')
    expect(new URL(got!.url).pathname).toBe('/touch.png')
    expect(web.seen[0]).toMatchObject({ host: 'mcp.acme.example', path: '/' })
    expect(web.seen.some((r) => r.host === 'acme.example' && r.path === '/touch.png')).toBe(true)
    for (const r of web.seen) {
      expect(r.path).not.toContain('SECRET')
      expect(r.path).not.toContain('/mcp')
      expect(r.auth).toBeNull()
      expect(r.cookie).toBeNull()
    }
    // its own host's icon wins when it has one (the registrable domain is not asked)
    web.seen.length = 0
    expect((await lookForIcon('https://tools.own.example/api', { net: local, site: web.at }))?.source).toBe('icon')
    expect(web.seen.every((r) => r.host === 'tools.own.example')).toBe(true)
  })

  test('the SSRF guard: a private or metadata address, the exit address and a redirect into one are never fetched', async () => {
    web.seen.length = 0
    // the name answers with a private, a link-local (cloud metadata) or a loopback address that the test does not allow
    for (const address of ['10.0.0.7', '169.254.169.254', '127.0.0.1']) {
      const net = { lookup: async () => [{ address, family: 4 }] }
      expect(await lookForIcon('https://mcp.acme.example/mcp', { net, site: web.at })).toBeNull()
    }
    // this server's own public exit address (tools/egress.ts) is refused like a private one
    expect(await lookForIcon('https://mcp.acme.example/mcp', { net: { ...local, blockedIps: () => ['127.0.0.1'] }, site: web.at })).toBeNull()
    expect(web.seen).toEqual([])
    // a home page that redirects into a private address: the hop is checked again
    const hop = sites({ 'mcp.hop.example': { '/': () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } }) } })
    const net = { testAllow: (ip: string) => ip === '127.0.0.1', lookup: async (h: string) => [{ address: h === '169.254.169.254' ? h : '127.0.0.1', family: 4 }] }
    expect(await lookForIcon('https://mcp.hop.example/mcp', { net, site: hop.at })).toBeNull()
    expect(hop.seen.map((r) => r.path)).not.toContain('/latest/meta-data/')
    hop.server.stop(true)
  })
})

describe('connections (a team server)', () => {
  let A: CApp
  let web: ReturnType<typeof sites>
  const asked: ConnectorIconAsk[] = []
  const post = (as: Person, p: string, body: unknown) => A.json(p, { method: 'POST', as, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const list = async (as: Person) => (await A.json('/api/integrations', { as })).body.items as { id: string; name: string; iconVersion?: string | null }[]
  const versionOf = async (as: Person, id: string) => (await list(as)).find((i) => i.id === id)?.iconVersion ?? null
  const idle = () => connectorIconsOf(A.ctx).idle()
  const icon = (as: Person, id: string, v?: string) => A.req(`/api/integrations/${id}/icon${v ? `?v=${v}` : ''}`, { as })
  const put = (as: Person, id: string, body: Uint8Array<ArrayBuffer>, type = 'image/png') => A.json(`/api/integrations/${id}/icon?type=${encodeURIComponent(type)}`, { method: 'PUT', as, headers: { 'content-type': 'application/octet-stream' }, body })
  const add = (as: Person, name: string, url: string, extra: Record<string, unknown> = {}) => post(as, '/api/integrations', { kind: 'mcp', name, url, auth: 'bearer', secret: 'sk-live-never-sent', writePolicy: 'ask', ...extra })

  beforeAll(async () => {
    A = await makeCApp('c-connector-icons')
    // the connections' own checks never reach a site here (their address does not resolve): only the icon look does
    integrationsOf(A.ctx, { net: { lookup: async () => { throw new Error('no such name') } } })
    web = sites({
      'mcp.brightdata.example': {},
      'brightdata.example': { '/': html('<link rel="apple-touch-icon" sizes="192x192" href="/touch.png">'), '/touch.png': png(ICON) },
      'api.aipm.example': { '/': html('<link rel="manifest" href="/m.json">'), '/m.json': () => Response.json({ icons: [{ src: '/i-512.png', sizes: '512x512', type: 'image/png' }] }), '/i-512.png': png(pngOf(512, 512, () => [200, 40, 40])) },
      'mcp.nothing.example': {},
      'nothing.example': { '/': html('') },
    })
    setConnectorIconNetForTests(A.ctx, { net: local, site: web.at })
  })
  afterAll(async () => { setConnectorIconFinder(null); setConnectorIconNetForTests(A?.ctx, null); web?.server.stop(true); await A?.close() })

  test('nothing is fetched while the server does not know its own exit address; the first list after that looks (lazily)', async () => {
    const r = await add('alice', 'Bright Data', 'https://mcp.brightdata.example/mcp?token=SECRET')
    expect(r.status).toBe(201)
    await idle()
    expect(web.seen).toEqual([])
    expect(r.body.iconVersion).toBeNull()
    noteEgressIp(A.ctx, '203.0.113.9')
    expect(await versionOf('alice', r.body.id)).toBeNull()
    await idle()
    const v = await versionOf('alice', r.body.id)
    expect(v).toMatch(/^[0-9a-f]{16}$/)
    // only home pages and icon files, never the connection's path, query or key
    for (const s of web.seen) { expect(s.path).not.toMatch(/mcp|SECRET/); expect(s.auth).toBeNull() }
    // the owner's open windows read their lists again (a quiet notice)
    expect(A.hub.events.some((e) => e.userId === 'alice' && (e.ev as typeof INTEGRATIONS_CHANGED).data?.code === 'integrations_changed')).toBe(true)
    // served from our own store, as an image only, cached for good at its version
    const got = await icon('alice', r.body.id, v!)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/png')
    expect(got.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(got.headers.get('x-content-type-options')).toBe('nosniff')
    expect(got.headers.get('cache-control')).toContain('immutable')
    expect(checkTeamIcon(new Uint8Array(await got.arrayBuffer()), 'image/png').ok).toBe(true)
    // a list again: no second look
    const before = web.seen.length
    await list('alice'); await idle()
    expect(web.seen.length).toBe(before)
  })

  test('saved by a form: looked for at once in the background; a new address looks again', async () => {
    web.seen.length = 0
    const r = await add('alice', 'AI PM', 'https://api.aipm.example/v1')
    await idle()
    expect(web.seen[0]).toMatchObject({ host: 'api.aipm.example', path: '/' })
    const v1 = await versionOf('alice', r.body.id)
    expect(v1).toMatch(/^[0-9a-f]{16}$/)
    const p = await A.json(`/api/integrations/${r.body.id}`, { method: 'PATCH', as: 'alice', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://mcp.brightdata.example/mcp' }) })
    expect(p.status).toBe(200)
    await idle()
    const v2 = await versionOf('alice', r.body.id)
    expect(v2).toMatch(/^[0-9a-f]{16}$/)
    expect(v2).not.toBe(v1)
  })

  test('only people who see the connection get its icon (404 for anyone else, admins included for a personal one)', async () => {
    const mine = (await list('alice')).find((i) => i.name === 'Bright Data')!
    expect((await icon('bob', mine.id)).status).toBe(404)
    expect((await icon('carol', mine.id)).status).toBe(404)
    expect((await icon('alice', '00000000-0000-7000-8000-000000000000')).status).toBe(404)
    // a team connection: whoever may use it, and every admin
    const team = await post('carol', '/api/admin/integrations', { kind: 'mcp', name: 'Team data', url: 'https://mcp.brightdata.example/team', auth: 'none', writePolicy: 'ask', access: { everyone: false, groups: [], users: ['bob'] } })
    expect(team.status).toBe(201)
    await idle()
    expect((await icon('carol', team.body.id)).status).toBe(200)
    expect((await icon('dana', team.body.id)).status).toBe(200)
    expect((await icon('bob', team.body.id)).status).toBe(200)
    expect((await icon('alice', team.body.id)).status).toBe(404)
    // the admin list shows it too
    const admin = (await A.json('/api/admin/integrations', { as: 'carol' })).body.items as { id: string; iconVersion: string | null }[]
    expect(admin.find((i) => i.id === team.body.id)?.iconVersion).toMatch(/^[0-9a-f]{16}$/)
  })

  test('upload and remove: whoever manages it; checked like the team logo; a look never replaces the person\'s choice', async () => {
    const r = await add('alice', 'Nothing', 'https://mcp.nothing.example/mcp')
    await idle()
    expect(await versionOf('alice', r.body.id)).toBeNull()
    // a look that found nothing is not tried again on every list
    const seen = web.seen.length
    await list('alice'); await idle()
    expect(web.seen.length).toBe(seen)
    expect((await put('bob', r.body.id, makePng(100, 100))).status).toBe(404)
    expect((await put('alice', r.body.id, new Uint8Array(SVG), 'image/svg+xml')).status).toBe(400)
    expect((await put('alice', r.body.id, new Uint8Array(SVG))).status).toBe(400)
    expect((await put('alice', r.body.id, makePng(16, 16))).status).toBe(400)
    expect((await put('alice', r.body.id, new Uint8Array(1024 * 1024 + 10))).status).toBe(413)
    const up = await put('alice', r.body.id, makePng(120, 80, [9, 120, 60]))
    expect(up.status).toBe(200)
    expect(up.body.iconVersion).toMatch(/^[0-9a-f]{16}$/)
    const audit = A.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'integration.update' AND target = ? ORDER BY rowid DESC LIMIT 1").get(r.body.id) as { detail: string }
    expect(JSON.parse(audit.detail)).toMatchObject({ changed: ['icon'], icon: 'upload' })
    // a new address keeps the upload (no look)
    web.seen.length = 0
    await A.json(`/api/integrations/${r.body.id}`, { method: 'PATCH', as: 'alice', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://mcp.brightdata.example/other' }) })
    await idle()
    expect(web.seen).toEqual([])
    expect(await versionOf('alice', r.body.id)).toBe(up.body.iconVersion)
    // a look that was already under way when the person chose does not write over it
    expect(saveLook(A.ctx.db, r.body.id, 'https://mcp.brightdata.example/other', { bytes: ICON, type: 'image/png', source: 'site' })).toBe(false)
    expect(await versionOf('alice', r.body.id)).toBe(up.body.iconVersion)
    // Remove: the letter tile, and no look again
    const del = await A.json(`/api/integrations/${r.body.id}/icon`, { method: 'DELETE', as: 'alice' })
    expect(del.status).toBe(200)
    expect(del.body.iconVersion).toBeNull()
    await list('alice'); await idle()
    expect(web.seen).toEqual([])
    expect((await icon('alice', r.body.id)).status).toBe(404)
    // the icon goes with its connection
    expect((await A.json(`/api/integrations/${r.body.id}`, { method: 'DELETE', as: 'alice' })).status).toBe(204)
    expect(A.ctx.db.query('SELECT count(*) AS n FROM integration_icons WHERE integration_id = ?').get(r.body.id)).toEqual({ n: 0 })
  })

  test('a listed service keeps its own logo: no look, no upload', async () => {
    web.seen.length = 0
    const r = await post('alice', '/api/integrations', { kind: 'mcp', name: 'Notion', url: 'https://mcp.notion.com/mcp', auth: 'oauth', writePolicy: 'ask' })
    expect(r.status).toBe(201)
    await idle()
    expect(web.seen).toEqual([])
    expect(r.body.iconVersion).toBeNull()
    expect((await put('alice', r.body.id, makePng(100, 100))).status).toBe(409)
  })

  test('the AI\'s own find (the hook): only when the rules found nothing and the AI made the connection; its answer is checked again', async () => {
    setConnectorIconFinder(async (a) => { asked.push(a); return { bytes: makePng(128, 128, [250, 200, 0]), type: 'image/png' } })
    const svc = integrationsOf(A.ctx)
    const viewer = { id: 'alice', role: 'member' as const }
    // made by a person: the hook is not asked
    const byPerson = await svc.create(viewer, { kind: 'mcp', name: 'Plain', url: 'https://mcp.nothing.example/a', auth: 'none', writePolicy: 'ask' }, 'personal', 'en')
    await idle()
    expect(asked).toEqual([])
    expect(await versionOf('alice', byPerson.id)).toBeNull()
    // made by the AI's connect card: the rules found nothing, so the hook is asked with the sites and the network rules
    const byAi = await svc.create(viewer, { kind: 'mcp', name: 'Found by AI', url: 'https://mcp.nothing.example/b?k=SECRET', auth: 'none', writePolicy: 'ask' }, 'personal', 'en', undefined, 'ai')
    await idle()
    expect(asked.length).toBe(1)
    expect(asked[0]).toMatchObject({ userId: 'alice', name: 'Found by AI', sites: ['https://mcp.nothing.example/', 'https://nothing.example/'] })
    expect(typeof asked[0]!.net.blockedIps).toBe('function')
    expect(await versionOf('alice', byAi.id)).toMatch(/^[0-9a-f]{16}$/)
    expect((A.ctx.db.query('SELECT source FROM integration_icons WHERE integration_id = ?').get(byAi.id) as { source: string }).source).toBe('ai')
    // the rules found one: the hook is not asked
    const ruled = await svc.create(viewer, { kind: 'mcp', name: 'Ruled', url: 'https://mcp.brightdata.example/c', auth: 'none', writePolicy: 'ask' }, 'personal', 'en', undefined, 'ai')
    await idle()
    expect(asked.length).toBe(1)
    expect(await versionOf('alice', ruled.id)).toMatch(/^[0-9a-f]{16}$/)
    // an answer that is no icon is not kept
    setConnectorIconFinder(async () => ({ bytes: new Uint8Array(SVG), type: 'image/png' }))
    const bad = await svc.create(viewer, { kind: 'mcp', name: 'Bad answer', url: 'https://mcp.nothing.example/d', auth: 'none', writePolicy: 'ask' }, 'personal', 'en', undefined, 'ai')
    await idle()
    expect(await versionOf('alice', bad.id)).toBeNull()
  })

  test('needsLook: a new address looks again; a person\'s choice never; nothing found looks again after a week', () => {
    const id = (A.ctx.db.query("SELECT id FROM integrations WHERE name = 'Plain'").get() as { id: string }).id
    const row = { id, url: 'https://mcp.nothing.example/a', local_app: null, google_app: null }
    expect(needsLook(A.ctx.db, row)).toBe(false)
    expect(needsLook(A.ctx.db, row, Date.now() + 8 * 24 * 3600e3)).toBe(true)
    expect(needsLook(A.ctx.db, { ...row, url: 'https://mcp.brightdata.example/z' })).toBe(true)
    saveChoice(A.ctx.db, id, row.url, null)
    expect(needsLook(A.ctx.db, { ...row, url: 'https://mcp.brightdata.example/z' }, Date.now() + 30 * 24 * 3600e3)).toBe(false)
  })
})
