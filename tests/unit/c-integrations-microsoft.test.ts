// Microsoft 365 through the server's Microsoft (Entra) app (docs/decisions/20261125-m365-connector.md;
// server/src/integrations/microsoft/: app.ts, graph.ts, mcp-server.ts; connections/service.ts serverApp, authorize,
// client). Checked here: without the app the list says not ready and Connect refuses before anything is sent; the web
// signs in at Microsoft's fixed v2.0 addresses with PKCE, the fixed scopes (offline_access included) and no resource
// indicator, coming back to the team's address; the desktop app (Windows, Mac) comes back to its one-time 127.0.0.1
// address whatever the team's address is; the tenant of the app file names the authority; tokens go only to Graph and
// the secret only to the token address; a refresh uses the app's current secret and keeps Microsoft's rotated refresh
// token; a Graph 401 refreshes once; each tool calls the Graph request it should; Graph's other errors are the tool's
// error and leave the connection connected. Microsoft is faked in this process (connections/net.ts `answer`).
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { harness, OWNER_PW, withOwner, type Client, type Harness } from './a-lib'
import { integrationsOf, type Integrations } from '../../server/src/integrations/connections/service'
import { getRow } from '../../server/src/integrations/connections/store'
import { keepToolAllow, toolAllowed } from '../../server/src/integrations/connections/tool-allow'
import { idSubject } from '../../server/src/integrations/connections/oauth'
import type { NetOptions, NetRequest } from '../../server/src/integrations/connections/net'
import { uploadPart, GraphError } from '../../server/src/integrations/microsoft/graph'
import { MICROSOFT_SCOPE, microsoftAppFile, microsoftAppOf, readMicrosoftApp } from '../../server/src/integrations/microsoft/app'
import { ATTACH_INLINE_MAX, CLEANUP_MS, MICROSOFT_TOOLS, plainText, UPLOAD_PART_BYTES, zonedToUtc } from '../../server/src/integrations/microsoft/mcp-server'
import { TEAM_FILE_PREFIX } from '../../server/src/integrations/connections/team-attach'
import { say } from '../../server/src/integrations/connections/text'
import { officialService, serverAppAt, SERVICE_CATALOG } from '../../shared/src/service-catalog'
import { createLogger } from '../../server/src/log'

setDefaultTimeout(30_000)

const MCP = 'https://microsoft-365.invalid/mcp'
const LOGIN = 'https://login.microsoftonline.com'
const CLIENT_ID = '11111111-2222-4333-8444-555555555555'
const TENANT = '99999999-8888-4777-8666-555555555555'
const SECRET = 'CANARY-ms-client-secret-Q7w2'
const OLGA_ID = 'aaaaaaaa-0000-4000-8000-000000000001'
const BEN_ID = 'bbbbbbbb-0000-4000-8000-000000000002'
const SECRET2 = 'CANARY-ms-client-secret-rotated-9Kp'
const TEAM = 'https://team.example.com'
const PUBLIC = { origin: TEAM }
const WEB_REDIRECT = `${TEAM}/api/integrations/oauth/callback`
const PORT = 51234
const DOWNLOAD = 'https://contoso-my.sharepoint.com/personal/download.aspx?tempauth=CANARY-dl'
const UPLOAD = "https://outlook.office.com/api/v2.0/Users('olga')/Messages('d1')/AttachmentSessions('s1')?authtoken=CANARY-up"

interface Seen { url: string; method: string; body: string; auth: string | null; headers: [string, string][]; signal?: AbortSignal }

/** A small Microsoft: the token address of any tenant (codes, refresh tokens that work once), Graph (only the access
 * token handed out last), and a pre-signed download address. */
class FakeMicrosoft {
  now = Date.now()
  seen: Seen[] = []
  codes = new Map<string, { challenge: string; redirect: string; scope: string }>()
  access = ''; refresh = ''; n = 0
  secrets = new Set([SECRET])
  /** answer the next token request with this OAuth error */
  failNext: string | null = null
  /** Graph answers 401 to the next call (an access token Microsoft ended early) */
  reject401 = false
  /** Graph answers this to every call whose path starts with the key */
  errors = new Map<string, { status: number; code: string; message: string }>()
  /** the token answer carries an id_token naming the account (`oid`) */
  idToken = true
  /** called with every request (a test stops the turn there) */
  onRequest: ((url: string, method: string) => void) | null = null
  /** a request whose address holds this gets no answer (a timeout) */
  throwOn: string | null = null
  /** the parts sent to an attachment's upload session */
  uploaded: { range: string; bytes: Buffer }[] = []
  /** who Graph says is signed in (/me); the id_token names the same account */
  me: Record<string, unknown> = { id: OLGA_ID, displayName: 'Olga Ivanova', mail: 'olga@contoso.example', userPrincipalName: 'olga@contoso.onmicrosoft.com' }

  code(challenge: string, redirect: string, scope: string) { const c = `code-${++this.n}`; this.codes.set(c, { challenge, redirect, scope }); return c }
  graph(path: string) { return this.seen.filter((s) => s.url.startsWith('https://graph.microsoft.com/v1.0' + path)) }

  net(): NetOptions {
    return {
      answer: async (url: string, r: NetRequest) => {
        const body = r.body?.toString('utf8') ?? ''
        const auth = r.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? null
        this.seen.push({ url, method: r.method, body, auth, headers: r.headers, signal: r.signal })
        this.onRequest?.(url, r.method)
        if (this.throwOn && url.includes(this.throwOn)) throw new Error('did not answer in time')
        const json = (status: number, j: unknown) => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(j) })
        const u = new URL(url)
        if (u.origin === LOGIN && /\/oauth2\/v2\.0\/token$/.test(u.pathname) && r.method === 'POST') {
          const t = this.token(new URLSearchParams(body))
          return json('error' in t ? 400 : 200, t)
        }
        if (url === DOWNLOAD) return { status: 200, body: 'Quarterly plan\nShip the connector.' }
        // an attachment's upload session: pre-signed, never the token
        if (url === UPLOAD && r.method === 'PUT') { this.uploaded.push({ range: r.headers.find(([k]) => k === 'Content-Range')?.[1] ?? '', bytes: Buffer.from(r.body ?? []) }); return { status: 200, headers: { 'content-type': 'application/json' }, body: '{}' } }
        if (u.origin === 'https://graph.microsoft.com') {
          if (this.reject401 || auth !== `Bearer ${this.access}` || !this.access) {
            this.reject401 = false
            return json(401, { error: { code: 'InvalidAuthenticationToken', message: 'Access token has expired or is not yet valid.' } })
          }
          const p = u.pathname.replace('/v1.0', '')
          for (const [k, e] of this.errors) if (p.startsWith(k)) return json(e.status, { error: { code: e.code, message: e.message } })
          return this.graphAnswer(r.method, p, u, body)
        }
        return { status: 404, body: 'not here' }
      },
    }
  }

  private graphAnswer(method: string, p: string, u: URL, body: string) {
    const json = (status: number, j: unknown) => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(j) })
    if (p === '/me') return u.searchParams.get('$select') === 'id' ? json(200, { id: this.me.id ?? 'me-1' }) : json(200, this.me)
    if (p === '/me/messages' && method === 'GET') return json(200, { value: [{ id: 'm1', subject: 'Plan', from: { emailAddress: { name: 'Ann', address: 'ann@contoso.example' } }, toRecipients: [], receivedDateTime: '2026-11-24T09:00:00Z', bodyPreview: 'hi', isRead: false, hasAttachments: false, webLink: 'https://outlook.office.com/m1' }] })
    if (p === '/me/messages/m1' && method === 'GET') return json(200, { id: 'm1', subject: 'Plan', from: { emailAddress: { address: 'ann@contoso.example' } }, body: { contentType: 'text', content: 'The whole mail' }, hasAttachments: true, ccRecipients: [] })
    if (p === '/me/messages/m1/attachments') return json(200, { value: [{ name: 'plan.pdf', size: 1234, contentType: 'application/pdf' }] })
    if (/^\/me\/messages\/m1\/(reply|replyAll)$/.test(p) && method === 'POST') return { status: 202, body: '' }
    if (/^\/me\/messages\/m1\/createReply(All)?$/.test(p) && method === 'POST') return json(201, { id: 'd2', subject: 'RE: Plan', toRecipients: [{ emailAddress: { address: 'ann@contoso.example' } }], ccRecipients: [], bccRecipients: [] })
    if (p === '/me/messages/d2' && method === 'PATCH') return json(200, { id: 'd2', subject: JSON.parse(body).subject ?? 'RE: Plan', ...JSON.parse(body) })
    if (p === '/me/messages' && method === 'POST') return json(201, { id: 'd1', subject: JSON.parse(body).subject, toRecipients: JSON.parse(body).toRecipients, webLink: 'https://outlook.office.com/d1' })
    if (p === '/me/sendMail' && method === 'POST') return { status: 202, body: '' }
    if (/^\/me\/messages\/d[12]\/attachments$/.test(p) && method === 'POST') return json(201, { id: 'at1', name: JSON.parse(body).name })
    if (/^\/me\/messages\/d[12]\/attachments\/createUploadSession$/.test(p) && method === 'POST') return json(201, { uploadUrl: UPLOAD })
    if (/^\/me\/messages\/d[12]\/send$/.test(p) && method === 'POST') return { status: 202, body: '' }
    if (/^\/me\/messages\/d[12]$/.test(p) && method === 'DELETE') return { status: 204, body: '' }
    if (p === '/me/calendarView') return json(200, { value: [{ id: 'e1', subject: 'Standup', start: { dateTime: '2026-11-26T09:00:00', timeZone: 'Asia/Seoul' }, end: { dateTime: '2026-11-26T09:15:00', timeZone: 'Asia/Seoul' } }] })
    if (p === '/me/events' && method === 'POST') return json(201, { id: 'e2', ...JSON.parse(body) })
    if (p === '/search/query' && method === 'POST') return json(200, { value: [{ hitsContainers: [{ hits: [{ summary: '<c0>plan</c0>', resource: { id: 'f1', name: 'plan.txt', size: 30, parentReference: { driveId: 'drv1' }, webUrl: 'https://contoso-my.sharepoint.com/plan.txt' } }] }] }] })
    if (p === '/drives/drv1/items/f1') return json(200, { id: 'f1', name: 'plan.txt', size: 30, file: {}, parentReference: { driveId: 'drv1' }, '@microsoft.graph.downloadUrl': DOWNLOAD })
    if (p.startsWith('/me/drive/root:/') && method === 'PUT') return json(201, { id: 'f2', name: decodeURIComponent(/\/([^/]+):\/content$/.exec(p)![1]!), size: Buffer.byteLength(body), parentReference: { driveId: 'drv1' } })
    if (p.startsWith('/me/drive/root/search(')) return json(200, { value: [{ id: 'f1', name: 'plan.txt', parentReference: { driveId: 'drv1' } }] })
    if (p === '/me/chats') return json(200, { value: [{ id: '19:chat1@thread.v2', chatType: 'group', topic: 'Launch', members: [{ displayName: 'Ann' }], lastMessagePreview: { createdDateTime: '2026-11-24T10:00:00Z', from: { user: { displayName: 'Ann' } }, body: { content: '<p>See you</p>' } } }] })
    if (p.startsWith('/me/chats/') && p.endsWith('/messages')) return json(200, { value: [{ messageType: 'message', from: { user: { displayName: 'Ann' } }, createdDateTime: '2026-11-24T10:00:00Z', body: { content: 'Hello <b>team</b>&amp;co' } }] })
    if (p.startsWith('/chats/') && p.endsWith('/messages') && method === 'POST') return json(201, { id: 'msg9', createdDateTime: '2026-11-25T01:00:00Z' })
    return json(404, { error: { code: 'itemNotFound', message: `nothing at ${p}` } })
  }

  private token(q: URLSearchParams): Record<string, unknown> {
    if (this.failNext) { const error = this.failNext; this.failNext = null; return { error, error_description: 'AADSTS70000: refused' } }
    if (q.get('client_id') !== CLIENT_ID || !this.secrets.has(q.get('client_secret') ?? '')) return { error: 'invalid_client' }
    if (q.has('resource')) return { error: 'invalid_request', error_description: "AADSTS901002: The 'resource' request parameter is not supported." }
    if (q.get('grant_type') === 'authorization_code') {
      const c = this.codes.get(q.get('code') ?? '')
      this.codes.delete(q.get('code') ?? '')
      if (!c || c.redirect !== q.get('redirect_uri')) return { error: 'invalid_grant' }
      const challenge = new Bun.CryptoHasher('sha256').update(q.get('code_verifier') ?? '').digest('base64url')
      if (challenge !== c.challenge) return { error: 'invalid_grant' }
    } else if (q.get('grant_type') === 'refresh_token') {
      if (!this.refresh || q.get('refresh_token') !== this.refresh) return { error: 'invalid_grant' }
    } else return { error: 'unsupported_grant_type' }
    this.access = `eyJ0CANARY-access-${++this.n}`
    this.refresh = `0.AXCANARY-refresh-${this.n}`
    return { token_type: 'Bearer', scope: 'Mail.ReadWrite Mail.Send Calendars.ReadWrite Files.ReadWrite.All Sites.Read.All Chat.ReadWrite User.Read profile openid email', expires_in: 3599, ext_expires_in: 3599, access_token: this.access, refresh_token: this.refresh, ...(this.idToken ? { id_token: `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({ oid: String(this.me.id ?? '').toUpperCase(), tid: TENANT, sub: 'pairwise-sub' })).toString('base64url')}.` } : {}) }
  }
}

let h: Harness, olga: Client, desk: Client, ms: FakeMicrosoft, svc: Integrations
let logs: string[] = []
let seq = 0
beforeEach(async () => {
  logs = []
  h = await harness('int-microsoft-' + ++seq, { publicOrigins: [TEAM] }, { log: createLogger({ level: 'debug', sink: (l) => logs.push(l) }) })
  olga = await withOwner(h)
  // the same person in the desktop app (Windows or Mac): its session says so at sign-in
  desk = h.client()
  await desk.call('POST', '/api/auth/login', { username: 'olga', password: OWNER_PW, client: 'desktop' })
  ms = new FakeMicrosoft()
  svc = integrationsOf(h.ctx, { net: ms.net(), now: () => ms.now })
})
afterEach(async () => { await h?.close() })

function putApp(app: Record<string, unknown> = { clientId: CLIENT_ID, clientSecret: SECRET }, mode = 0o600) {
  const file = microsoftAppFile(h.ctx)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  fs.writeFileSync(file, JSON.stringify(app), { mode })
  fs.chmodSync(file, mode)
  return file
}
const m365 = (over: Record<string, unknown> = {}) => ({ kind: 'mcp', name: 'Microsoft 365', url: MCP, auth: 'oauth', ...over })
const callback = (q: Record<string, string>) => '/api/integrations/oauth/callback?' + new URLSearchParams(q)
const tokenCalls = () => ms.seen.filter((s) => s.url.startsWith(LOGIN)).map((s) => Object.fromEntries(new URLSearchParams(s.body)))
const everything = () => ['integrations', 'integration_oauth_flows', 'audit_log', 'tool_events']
  .map((t) => JSON.stringify(h.ctx.db.query(`SELECT * FROM ${t}`).all())).join('\n') + logs.join('\n')

/** Connect from `who`: the sign-in address the browser opens, and Microsoft sending the browser back with a code */
async function signIn(who: Client, id: string, body: Record<string, unknown> = {}, o: { expect?: number } = {}) {
  const f = await who.call('POST', `/api/integrations/${id}/authorize`, body, PUBLIC)
  const u = new URL(f.authorizationUrl)
  const code = ms.code(u.searchParams.get('code_challenge')!, u.searchParams.get('redirect_uri')!, u.searchParams.get('scope') ?? '')
  // the browser comes back to the team's return page (from the desktop app's 127.0.0.1 address, which forwards it)
  const res = await olga.raw('GET', callback({ state: u.searchParams.get('state')!, code }), undefined, PUBLIC)
  expect(res.status).toBe(o.expect ?? 200)
  return { u, answer: f }
}
const call = async (id: string, tool: string, args: Record<string, unknown>) => {
  const r = await svc.callTool(getRow(h.ctx.db, id)!, tool, args)
  return { r, text: (r.content?.[0]?.text ?? '') as string, json: (() => { try { return JSON.parse(r.content?.[0]?.text ?? '') } catch { return null } })() }
}

describe('the catalog and the app file', () => {
  test('one listed service at a reserved address that never resolves, signing in through the server\'s Microsoft app', () => {
    const c = SERVICE_CATALOG.find((x) => x.id === 'microsoft365')!
    expect(c).toMatchObject({ name: 'Microsoft 365', url: MCP, serverApp: 'microsoft' })
    expect(new URL(c.url).hostname.endsWith('.invalid')).toBe(true)
    expect(serverAppAt(MCP)).toBe('microsoft')
    expect(officialService(MCP)?.id).toBe('microsoft365')
    for (const u of ['https://microsoft-365.invalid/mcp/x', 'http://microsoft-365.invalid/mcp', 'https://graph.microsoft.com/mcp']) expect(serverAppAt(u), u).toBeNull()
    expect(MICROSOFT_SCOPE.split(' ')).toContain('offline_access')
    expect(MICROSOFT_TOOLS.filter((t) => t.readOnly).map((t) => t.name)).toEqual(['mail_search', 'mail_read', 'calendar_events', 'files_search', 'files_read', 'teams_chats', 'teams_read_chat'])
  })

  test('the app file: private, the right fields, a GUID client; the environment names another file', () => {
    const file = putApp({ clientId: CLIENT_ID, clientSecret: SECRET, tenant: TENANT })
    expect(microsoftAppOf(h.ctx)).toEqual({ clientId: CLIENT_ID, clientSecret: SECRET, tenant: TENANT })
    putApp(undefined, 0o644)
    expect(readMicrosoftApp(file, h.ctx.config.teamRoot)).toBeNull()
    putApp({ clientId: 'not-a-guid', clientSecret: SECRET })
    expect(microsoftAppOf(h.ctx)).toBeNull()
    putApp({ clientId: CLIENT_ID, clientSecret: SECRET, redirectUris: [] })
    expect(microsoftAppOf(h.ctx)).toBeNull()
    putApp()
    expect(microsoftAppOf(h.ctx, { MYCEL_MICROSOFT_APP_FILE: path.join(h.ctx.config.teamRoot, 'nope.json') })).toBeNull()
    expect(microsoftAppOf(h.ctx, { MYCEL_MICROSOFT_APP_FILE: file })?.clientId).toBe(CLIENT_ID)
  })

  test('without the app: the lists say not ready and Connect refuses in plain words, before anything is sent', async () => {
    expect((await olga.call('GET', '/api/integrations')).microsoft).toEqual({ ready: false })
    expect((await olga.call('GET', '/api/admin/integrations')).microsoft).toEqual({ ready: false })
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    const no = await olga.try('POST', `/api/integrations/${c.id}/authorize`, {}, PUBLIC)
    expect(no.status).toBe(400)
    expect(no.body.error.message).toBe(say('microsoftNotSetUp', 'ko'))
    expect(ms.seen).toEqual([])
    putApp()
    expect((await olga.call('GET', '/api/integrations')).microsoft).toEqual({ ready: true })
  })
})

describe('signing in on each kind of install', () => {
  test('the web (hosted team, Linux server or office Mac on its https address): Microsoft\'s v2.0 address, PKCE, the scopes, no resource; the team\'s return address', async () => {
    putApp()
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    const { u, answer } = await signIn(olga, c.id)
    expect(u.origin + u.pathname).toBe(`${LOGIN}/common/oauth2/v2.0/authorize`)
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ client_id: CLIENT_ID, redirect_uri: WEB_REDIRECT, response_type: 'code', code_challenge_method: 'S256', scope: MICROSOFT_SCOPE })
    expect(u.searchParams.has('resource')).toBe(false)
    expect(answer.loopback).toBeUndefined()
    expect(u.toString()).not.toContain(SECRET)
    expect(tokenCalls()).toHaveLength(1)
    expect(tokenCalls()[0]).toMatchObject({ grant_type: 'authorization_code', client_id: CLIENT_ID, client_secret: SECRET, redirect_uri: WEB_REDIRECT })
    expect(tokenCalls()[0]!.resource).toBeUndefined()
    // checked after the sign-in: Graph asked who it is, the tools saved with reads and changes marked
    const after = (await olga.call('GET', '/api/integrations')).items.find((i: any) => i.id === c.id)
    expect(after).toMatchObject({ status: 'connected', hasSecret: true })
    expect(after.tools.map((t: any) => [t.name, t.readOnly])).toEqual(MICROSOFT_TOOLS.map((t) => [t.name, t.readOnly]))
    // the token reached Graph only, the secret the token address only; nothing secret stored or logged in clear
    expect(ms.seen.filter((s) => s.auth?.startsWith('Bearer ')).every((s) => s.url.startsWith('https://graph.microsoft.com/v1.0/'))).toBe(true)
    expect(ms.seen.filter((s) => !s.url.startsWith(LOGIN)).some((s) => JSON.stringify(s).includes(SECRET))).toBe(false)
    expect(everything()).not.toContain(SECRET)
    expect(everything()).not.toContain('CANARY-access-')
    expect(everything()).not.toContain('CANARY-refresh-')
  })

  test('the desktop app (Windows, Mac): its one-time 127.0.0.1 return address, whatever the team\'s address is', async () => {
    putApp()
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    const { u, answer } = await signIn(desk, c.id, { loopbackPort: PORT })
    expect(u.searchParams.get('redirect_uri')).toBe(`http://127.0.0.1:${PORT}/callback`)
    expect(answer.loopback).toBe(true)
    expect(tokenCalls()[0]).toMatchObject({ redirect_uri: `http://127.0.0.1:${PORT}/callback`, client_secret: SECRET })
    expect(getRow(h.ctx.db, c.id)).toMatchObject({ status: 'connected' })
    // a desktop app from before the return address (no port): the team's address, as on the web
    const again = await desk.call('POST', `/api/integrations/${c.id}/authorize`, {}, PUBLIC)
    expect(new URL(again.authorizationUrl).searchParams.get('redirect_uri')).toBe(WEB_REDIRECT)
    // a port from a web session is not used
    const web = await olga.call('POST', `/api/integrations/${c.id}/authorize`, { loopbackPort: PORT }, PUBLIC)
    expect(new URL(web.authorizationUrl).searchParams.get('redirect_uri')).toBe(WEB_REDIRECT)
  })

  test('a server opened on this computer (office Mac, a dev server at http://127.0.0.1:<port>): that address, which Entra matches as a loopback one', async () => {
    const LOCAL = 'http://127.0.0.1:8787'
    const l = await harness('int-microsoft-local-' + ++seq, { publicOrigins: [LOCAL] })
    try {
      integrationsOf(l.ctx, { net: ms.net(), now: () => ms.now })
      const file = microsoftAppFile(l.ctx)
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
      fs.writeFileSync(file, JSON.stringify({ clientId: CLIENT_ID, clientSecret: SECRET }), { mode: 0o600 })
      const owner = await withOwner(l)
      const c = await owner.call('POST', '/api/integrations', m365(), { origin: LOCAL })
      const f = await owner.call('POST', `/api/integrations/${c.id}/authorize`, {}, { origin: LOCAL })
      expect(new URL(f.authorizationUrl).searchParams.get('redirect_uri')).toBe(`${LOCAL}/api/integrations/oauth/callback`)
    } finally { await l.close() }
  })

  test('a company\'s own tenant in the app file names the authority; a team connection signs in the same way', async () => {
    putApp({ clientId: CLIENT_ID, clientSecret: SECRET, tenant: TENANT })
    const team = await olga.call('POST', '/api/admin/integrations', { ...m365(), access: { everyone: true, groups: [], users: [] } }, PUBLIC)
    const { u } = await signIn(olga, team.id)
    expect(u.origin + u.pathname).toBe(`${LOGIN}/${TENANT}/oauth2/v2.0/authorize`)
    expect(ms.seen.find((s) => s.url.startsWith(LOGIN))!.url).toBe(`${LOGIN}/${TENANT}/oauth2/v2.0/token`)
    expect(getRow(h.ctx.db, team.id)).toMatchObject({ status: 'connected' })
  })
})

test('a company\'s own Entra app on the connection (ID and secret only) signs in at Microsoft\'s addresses with the scopes, without the server\'s app', async () => {
  const c = await olga.call('POST', '/api/integrations', m365({ oauthClient: { clientId: CLIENT_ID, clientSecret: SECRET } }), PUBLIC)
  const { u } = await signIn(olga, c.id)
  expect(u.origin + u.pathname).toBe(`${LOGIN}/common/oauth2/v2.0/authorize`)
  expect(u.searchParams.get('scope')).toBe(MICROSOFT_SCOPE)
  expect(u.searchParams.has('resource')).toBe(false)
  expect(tokenCalls()[0]).toMatchObject({ client_id: CLIENT_ID, client_secret: SECRET, redirect_uri: WEB_REDIRECT })
  expect(getRow(h.ctx.db, c.id)).toMatchObject({ status: 'connected' })
})

test('a single-tenant own app with its tenant\'s addresses and no scope gets the connector\'s scopes; one address alone is refused in words, before anything is sent', async () => {
  const auth = `${LOGIN}/${TENANT}/oauth2/v2.0/authorize`, token = `${LOGIN}/${TENANT}/oauth2/v2.0/token`
  const c = await olga.call('POST', '/api/integrations', m365({ oauthClient: { clientId: CLIENT_ID, clientSecret: SECRET, authorizationUrl: auth, tokenUrl: token } }), PUBLIC)
  const { u } = await signIn(olga, c.id)
  expect(u.origin + u.pathname).toBe(auth)
  expect(u.searchParams.get('scope')).toBe(MICROSOFT_SCOPE)
  expect(ms.seen.find((x) => x.url.startsWith(LOGIN))!.url).toBe(token)
  // the API takes both addresses or neither; a stored app with only one (an older row) is refused at Connect
  expect((await olga.try('POST', '/api/integrations', m365({ oauthClient: { clientId: CLIENT_ID, clientSecret: SECRET, authorizationUrl: auth } }), PUBLIC)).status).toBe(400)
  const row = getRow(h.ctx.db, c.id)!
  const info = JSON.parse(row.oauth_client!)
  h.ctx.db.query('UPDATE integrations SET oauth_client = ? WHERE id = ?').run(JSON.stringify({ ...info, tokenUrl: null }), c.id)
  const before = ms.seen.length
  const no = await olga.try('POST', `/api/integrations/${c.id}/authorize`, {}, PUBLIC)
  expect(no.status).toBe(400)
  expect(no.body.error.message).toBe(say('microsoftOwnAppAddresses', 'ko'))
  expect(ms.seen.length).toBe(before)
})

describe('the account it is signed in to', () => {
  const account = async (id: string) => (await olga.call('GET', '/api/integrations')).items.find((i: any) => i.id === id).account
  const meCalls = () => ms.graph('/me?').filter((s) => new URL(s.url).searchParams.get('$select') !== 'id').length
  const olgaId = () => (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id

  test('named after the sign-in (its sign-in name), replaced by another account on a reconnect', async () => {
    putApp()
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    expect(await account(c.id)).toBeNull()
    await signIn(olga, c.id)
    expect(await account(c.id)).toBe('olga@contoso.onmicrosoft.com')
    expect(ms.graph('/me?').some((s) => new URL(s.url).searchParams.get('$select') === 'id,displayName,mail,userPrincipalName')).toBe(true)
    ms.me = { id: BEN_ID, displayName: 'Ben', mail: 'ben@contoso.example', userPrincipalName: 'ben@contoso.onmicrosoft.com' }
    await signIn(olga, c.id)
    expect(await account(c.id)).toBe('ben@contoso.onmicrosoft.com')
  })

  test('no sign-in name: the mail address, else the display name; invisible and bidi characters removed, control characters refused', async () => {
    putApp()
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    ms.me = { id: OLGA_ID, displayName: 'Olga', mail: 'ol\u200bga@contoso.\u202eexample', userPrincipalName: null }
    await signIn(olga, c.id)
    expect(await account(c.id)).toBe('olga@contoso.example')
    ms.me = { id: OLGA_ID, displayName: 'Olga\u2066', mail: 'bad\nline@contoso.example', userPrincipalName: '' }
    await signIn(olga, c.id)
    expect(await account(c.id)).toBe('Olga')
  })

  const allowed = (id: string) => toolAllowed(h.ctx.db, getRow(h.ctx.db, id)!, olgaId(), 'mail_search')
  const kept = (id: string) => !!h.ctx.db.query('SELECT 1 FROM connector_tool_allow WHERE integration_id = ?').get(id)

  test('an Always allow given before the account was named still applies after; a rename or a busy Graph on the same account keeps it', async () => {
    putApp()
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    await signIn(olga, c.id)
    // as a connection signed in before this fix: no account stored, and the person's Always given then
    h.ctx.db.query('UPDATE integrations SET account = NULL WHERE id = ?').run(c.id)
    keepToolAllow(h.ctx.db, getRow(h.ctx.db, c.id)!, olgaId(), 'mail_search', null)
    expect(allowed(c.id)).toBe(true)
    await svc.check(getRow(h.ctx.db, c.id)!)
    expect(await account(c.id)).toBe('olga@contoso.onmicrosoft.com')
    expect(allowed(c.id)).toBe(true)
    // renamed at Microsoft, same account: still allowed
    ms.me = { ...ms.me, userPrincipalName: 'olga.i@contoso.onmicrosoft.com' }
    await signIn(olga, c.id)
    expect(await account(c.id)).toBe('olga.i@contoso.onmicrosoft.com')
    expect(allowed(c.id)).toBe(true)
    // Graph does not answer on a reconnect of the same account (its id_token names it): the label and the Always stay
    ms.errors.set('/me', { status: 503, code: 'serviceUnavailable', message: 'busy' })
    await signIn(olga, c.id)
    ms.errors.clear()
    expect(await account(c.id)).toBe('olga.i@contoso.onmicrosoft.com')
    expect(allowed(c.id)).toBe(true)
  })

  test('a reconnect to another account while Graph does not answer: the id_token names it, the earlier account\'s Always does not apply', async () => {
    putApp()
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    await signIn(olga, c.id)
    keepToolAllow(h.ctx.db, getRow(h.ctx.db, c.id)!, olgaId(), 'mail_search', null)
    expect(allowed(c.id)).toBe(true)
    ms.me = { id: BEN_ID, userPrincipalName: 'ben@contoso.onmicrosoft.com' }
    ms.errors.set('/me', { status: 503, code: 'serviceUnavailable', message: 'busy' })
    await signIn(olga, c.id)
    expect(await account(c.id)).toBeNull()
    expect(allowed(c.id)).toBe(false)
    // later Graph answers: Ben's name, and still not Olga's Always
    ms.errors.clear()
    ms.now += 11 * 60_000
    await svc.check(getRow(h.ctx.db, c.id)!)
    expect(await account(c.id)).toBe('ben@contoso.onmicrosoft.com')
    expect(allowed(c.id)).toBe(false)
  })

  test('a connection signed in before its account was named, reconnected to another account: nothing moves onto it', async () => {
    putApp()
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    await signIn(olga, c.id)
    h.ctx.db.query('UPDATE integrations SET account = NULL WHERE id = ?').run(c.id)
    keepToolAllow(h.ctx.db, getRow(h.ctx.db, c.id)!, olgaId(), 'mail_search', null)
    ms.me = { id: BEN_ID, userPrincipalName: 'ben@contoso.onmicrosoft.com' }
    await signIn(olga, c.id)
    expect(await account(c.id)).toBe('ben@contoso.onmicrosoft.com')
    expect(allowed(c.id)).toBe(false)
  })

  test('a sign-in that names no account (no id_token, Graph busy): it asks, keeps the Always, and the same account found later has it again', async () => {
    putApp()
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    await signIn(olga, c.id)
    keepToolAllow(h.ctx.db, getRow(h.ctx.db, c.id)!, olgaId(), 'mail_search', null)
    ms.idToken = false
    ms.errors.set('/me', { status: 503, code: 'serviceUnavailable', message: 'busy' })
    await signIn(olga, c.id)
    expect(allowed(c.id)).toBe(false)
    expect(kept(c.id)).toBe(true)
    // Settings › Allowed for Trina read meanwhile does not remove it either
    await olga.call('GET', '/api/ai-allowances')
    expect(kept(c.id)).toBe(true)
    ms.errors.clear()
    ms.now += 11 * 60_000
    await svc.check(getRow(h.ctx.db, c.id)!)
    expect(await account(c.id)).toBe('olga@contoso.onmicrosoft.com')
    expect(allowed(c.id)).toBe(true)
  })

  test('Graph names no one: the sign-in still works with no account, and /me is not asked again on every check', async () => {
    putApp()
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    ms.me = { id: OLGA_ID }
    await signIn(olga, c.id)
    const after = (await olga.call('GET', '/api/integrations')).items.find((i: any) => i.id === c.id)
    expect(after).toMatchObject({ status: 'connected', hasSecret: true, account: null })
    const n = meCalls()
    await svc.check(getRow(h.ctx.db, c.id)!)
    await svc.check(getRow(h.ctx.db, c.id)!)
    expect(meCalls()).toBe(n)
  })

  test('Graph does not answer at the first sign-in: tried once, again only after the wait; then named', async () => {
    putApp()
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    ms.errors.set('/me', { status: 503, code: 'serviceUnavailable', message: 'busy' })
    await signIn(olga, c.id)
    ms.errors.clear()
    expect(await account(c.id)).toBeNull()
    const n = meCalls()
    await svc.check(getRow(h.ctx.db, c.id)!)
    expect(meCalls()).toBe(n)
    ms.now += 11 * 60_000
    await svc.check(getRow(h.ctx.db, c.id)!)
    expect(await account(c.id)).toBe('olga@contoso.onmicrosoft.com')
    expect(everything()).not.toContain('CANARY-access-')
  })
})

describe('tokens', () => {
  test('an hour\'s token is refreshed with the app\'s current secret, the rotated refresh token is kept; a refused one asks to sign in again', async () => {
    putApp()
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    await signIn(olga, c.id)
    const firstRefresh = ms.refresh
    ms.secrets.add(SECRET2)
    putApp({ clientId: CLIENT_ID, clientSecret: SECRET2 })
    ms.secrets.delete(SECRET)
    ms.now += 3_600_000
    expect((await call(c.id, 'teams_chats', {})).json.chats[0].topic).toBe('Launch')
    expect(tokenCalls().at(-1)).toMatchObject({ grant_type: 'refresh_token', client_id: CLIENT_ID, client_secret: SECRET2, refresh_token: firstRefresh })
    expect(tokenCalls().at(-1)!.resource).toBeUndefined()
    // the same scopes again with the refresh
    expect(tokenCalls().at(-1)!.scope).toBe(MICROSOFT_SCOPE)
    ms.now += 3_600_000
    await call(c.id, 'teams_chats', {})
    expect(tokenCalls().at(-1)!.refresh_token).not.toBe(firstRefresh)
    // Graph ends an access token early: one refresh, the call goes through
    const before = tokenCalls().length
    ms.reject401 = true
    expect((await call(c.id, 'calendar_events', { start: '2026-11-26', end: '2026-11-27' })).json.events[0].subject).toBe('Standup')
    expect(tokenCalls().length).toBe(before + 1)
    // the refresh token is refused (revoked, password changed): sign in again
    ms.now += 3_600_000
    ms.failNext = 'invalid_grant'
    await expect(svc.callTool(getRow(h.ctx.db, c.id)!, 'teams_chats', {})).rejects.toBeTruthy()
    expect(getRow(h.ctx.db, c.id)).toMatchObject({ status: 'needs_auth', last_error: 'sign_in' })
    expect(everything()).not.toContain(SECRET2)
  })

  test('Entra asks the person again (interaction_required, consent_required): sign in again', async () => {
    putApp()
    for (const error of ['interaction_required', 'consent_required']) {
      const c = await olga.call('POST', '/api/integrations', m365({ name: `Microsoft 365 ${error}` }), PUBLIC)
      await signIn(olga, c.id)
      ms.now += 3_600_000
      ms.failNext = error
      await expect(svc.callTool(getRow(h.ctx.db, c.id)!, 'teams_chats', {})).rejects.toBeTruthy()
      expect(getRow(h.ctx.db, c.id), error).toMatchObject({ status: 'needs_auth', last_error: 'sign_in' })
      await olga.raw('DELETE', `/api/integrations/${c.id}`, undefined, PUBLIC)
    }
  })

  test('the app replaced by another client ID: the new secret never goes with the old sign-in; once Microsoft refuses the old one, sign in again', async () => {
    putApp()
    const c = await olga.call('POST', '/api/integrations', m365(), PUBLIC)
    await signIn(olga, c.id)
    putApp({ clientId: '22222222-2222-4333-8444-555555555555', clientSecret: SECRET2 })
    ms.secrets.clear()
    ms.now += 3_600_000
    await expect(svc.callTool(getRow(h.ctx.db, c.id)!, 'teams_chats', {})).rejects.toBeTruthy()
    expect(tokenCalls().at(-1)).toMatchObject({ client_id: CLIENT_ID, client_secret: SECRET })
    expect(tokenCalls().some((t) => t.client_secret === SECRET2)).toBe(false)
    expect(getRow(h.ctx.db, c.id)).toMatchObject({ status: 'needs_auth' })
  })
})

describe('the tools call Graph', () => {
  let id = ''
  beforeEach(async () => {
    putApp()
    id = (await olga.call('POST', '/api/integrations', m365(), PUBLIC)).id
    await signIn(olga, id)
    ms.seen.length = 0
  })

  test('mail: search, read (body as text, attachments listed), draft, send', async () => {
    const s = await call(id, 'mail_search', { query: 'from:ann "plan"' })
    expect(s.json.messages[0]).toMatchObject({ id: 'm1', from: 'Ann <ann@contoso.example>', unread: true })
    const q = new URL(ms.graph('/me/messages')[0]!.url).searchParams
    expect(q.get('$search')).toBe('"from:ann  plan "')
    await call(id, 'mail_search', {})
    expect(ms.graph('/me/mailFolders/inbox/messages')).toHaveLength(1)
    const r = await call(id, 'mail_read', { id: 'm1' })
    expect(r.json).toMatchObject({ body: 'The whole mail', attachments: [{ name: 'plan.pdf', size: 1234 }] })
    expect(ms.graph('/me/messages/m1')[0]!.headers).toContainEqual(['Prefer', 'outlook.body-content-type="text"'])
    const d = await call(id, 'mail_draft', { to: ['bob@contoso.example'], subject: 'Hi', body: 'Draft text' })
    expect(d.json.draft).toMatchObject({ id: 'd1', to: ['bob@contoso.example'] })
    expect(JSON.parse(ms.graph('/me/messages').at(-1)!.body)).toMatchObject({ subject: 'Hi', body: { contentType: 'Text', content: 'Draft text' }, toRecipients: [{ emailAddress: { address: 'bob@contoso.example' } }] })
    const sent = await call(id, 'mail_send', { to: 'Bob <bob@contoso.example>, cy@contoso.example', subject: 'Hi', body: 'Sent text' })
    expect(sent.json).toMatchObject({ sent: true, to: ['bob@contoso.example', 'cy@contoso.example'] })
    expect(JSON.parse(ms.graph('/me/sendMail')[0]!.body)).toMatchObject({ saveToSentItems: true, message: { subject: 'Hi' } })
    // a reply sends everything the card showed: its recipients, cc, bcc and subject
    await call(id, 'mail_send', { reply_to: 'm1', reply_all: true, to: ['bob@contoso.example'], cc: ['cy@contoso.example'], bcc: ['dee@contoso.example'], subject: 'Re: plan v2', body: 'Yes' })
    expect(JSON.parse(ms.graph('/me/messages/m1/replyAll')[0]!.body)).toEqual({ comment: 'Yes', message: { toRecipients: [{ emailAddress: { address: 'bob@contoso.example' } }], ccRecipients: [{ emailAddress: { address: 'cy@contoso.example' } }], bccRecipients: [{ emailAddress: { address: 'dee@contoso.example' } }], subject: 'Re: plan v2' } })
    await call(id, 'mail_send', { reply_to: 'm1', body: 'Plain' })
    expect(JSON.parse(ms.seen.filter((x) => new URL(x.url).pathname === '/v1.0/me/messages/m1/reply')[0]!.body)).toEqual({ comment: 'Plain' })
    // a reply draft keeps the sender and adds the others, bcc too
    const rd = await call(id, 'mail_draft', { reply_to: 'm1', cc: ['cy@contoso.example'], bcc: ['dee@contoso.example'], body: 'Draft' })
    expect(rd.json.draft.id).toBe('d2')
    expect(JSON.parse(ms.graph('/me/messages/d2')[0]!.body)).toEqual({ ccRecipients: [{ emailAddress: { address: 'cy@contoso.example' } }], bccRecipients: [{ emailAddress: { address: 'dee@contoso.example' } }] })
    // an id that would move the request to another Graph path, and a search with path characters, stay where they are
    for (const bad of ['..', '.', 'a/../b']) expect((await call(id, 'mail_send_draft', { id: bad })).r.isError).toBe(true)
    expect(ms.seen.some((x) => /\/v1\.0\/me\/send$/.test(new URL(x.url).pathname))).toBe(false)
    // a bad address is refused before anything is sent
    const bad = await call(id, 'mail_send', { to: ['not an address'], subject: 'x' })
    expect(bad.r.isError).toBe(true)
    expect(bad.text).toContain('not an e-mail address')
    expect(ms.graph('/me/sendMail')).toHaveLength(1)
  })

  // the same attachment shape as Gmail's (connections/team-attach.ts swaps "team-file:<path>" for the file's base64
  // after the card): a small file in one request, a larger one through an upload session, then the draft is sent
  test('mail: attachments on a send, a reply and a draft', async () => {
    const small = Buffer.from('%PDF-1.4 quote')
    const big = Buffer.alloc(ATTACH_INLINE_MAX + UPLOAD_PART_BYTES + 10, 0x41)
    const s = await call(id, 'mail_send', { to: ['bob@contoso.example'], subject: 'Quote', body: 'Attached', attachments: [{ filename: 'quote.pdf', content: small.toString('base64') }, { filename: 'big.bin', content: big.toString('base64') }] })
    expect(s.r.isError).toBeFalsy()
    expect(s.json).toMatchObject({ sent: true, to: ['bob@contoso.example'], attached: ['quote.pdf', 'big.bin'] })
    // made as a draft (not sendMail), the files added, then sent
    expect(ms.graph('/me/sendMail')).toHaveLength(0)
    expect(JSON.parse(ms.graph('/me/messages').find((x) => x.method === 'POST')!.body)).toMatchObject({ subject: 'Quote', toRecipients: [{ emailAddress: { address: 'bob@contoso.example' } }] })
    const inline = ms.graph('/me/messages/d1/attachments').filter((x) => !x.url.endsWith('createUploadSession'))
    expect(inline).toHaveLength(1)
    expect(JSON.parse(inline[0]!.body)).toEqual({ '@odata.type': '#microsoft.graph.fileAttachment', name: 'quote.pdf', contentType: 'application/pdf', contentBytes: small.toString('base64') })
    expect(JSON.parse(ms.graph('/me/messages/d1/attachments/createUploadSession')[0]!.body)).toEqual({ AttachmentItem: { attachmentType: 'file', name: 'big.bin', size: big.length, contentType: 'application/octet-stream' } })
    expect(ms.uploaded.map((u) => u.range)).toEqual([`bytes 0-${UPLOAD_PART_BYTES - 1}/${big.length}`, `bytes ${UPLOAD_PART_BYTES}-${big.length - 1}/${big.length}`])
    expect(Buffer.concat(ms.uploaded.map((u) => u.bytes)).equals(big)).toBe(true)
    // the upload address is pre-signed: the token never goes there
    expect(ms.seen.filter((x) => x.url === UPLOAD).every((x) => x.auth === null)).toBe(true)
    expect(ms.graph('/me/messages/d1/send')).toHaveLength(1)
    // a reply with a file: a reply draft, the file, then sent
    const r = await call(id, 'mail_send', { reply_to: 'm1', body: 'See attached', attachments: [{ filename: 'quote.pdf', content: small.toString('base64') }] })
    expect(r.json).toMatchObject({ sent: true, replyTo: 'm1', attached: ['quote.pdf'] })
    expect(JSON.parse(ms.graph('/me/messages/m1/createReply')[0]!.body)).toEqual({ comment: 'See attached' })
    expect(ms.graph('/me/messages/d2/attachments')).toHaveLength(1)
    expect(ms.graph('/me/messages/d2/send')).toHaveLength(1)
    expect(ms.seen.some((x) => new URL(x.url).pathname === '/v1.0/me/messages/m1/reply')).toBe(false)
    // a draft with a file is saved, never sent
    const d = await call(id, 'mail_draft', { to: ['bob@contoso.example'], subject: 'Quote', attachments: [{ filename: 'quote.pdf', content: small.toString('base64') }] })
    expect(d.json).toMatchObject({ draft: { id: 'd1' }, attached: ['quote.pdf'] })
    expect(ms.graph('/me/messages/d1/send')).toHaveLength(1)
    // the tool says how a team file is attached (the handle Gmail's tools take too)
    const tools = (await olga.call('GET', '/api/integrations')).items.find((i: any) => i.id === id).tools
    for (const n of ['mail_send', 'mail_draft']) expect(tools.find((t: any) => t.name === n).description).toContain(`"content": "${TEAM_FILE_PREFIX}<the file's path in the team folder>"`)
  })

  test('mail: a bad attachment is refused before anything is made; a failed upload deletes the half-made draft', async () => {
    for (const bad of [{ filename: 'a.pdf', url: 'https://evil.example/a.pdf', content: 'QQ==' }, { filename: 'a.pdf', path: '/etc/passwd', content: 'QQ==' }, { filename: 'a.pdf', content: 'team-file:shared/a.pdf' }, { filename: '../a', content: 'QQ==' }, { content: 'QQ==' }]) {
      const x = await call(id, 'mail_send', { to: ['bob@contoso.example'], subject: 's', attachments: [bad] })
      expect(x.r.isError, JSON.stringify(bad)).toBe(true)
    }
    expect(ms.seen.filter((x) => x.method === 'POST')).toHaveLength(0)
    ms.errors.set('/me/messages/d1/attachments', { status: 413, code: 'ErrorMessageSizeExceeded', message: 'too large' })
    const f = await call(id, 'mail_send', { to: ['bob@contoso.example'], subject: 's', attachments: [{ filename: 'a.pdf', content: 'QQ==' }] })
    expect(f.r.isError).toBe(true)
    expect(f.text).toContain('413')
    expect(ms.graph('/me/messages/d1').filter((x) => x.method === 'DELETE')).toHaveLength(1)
    expect(ms.graph('/me/messages/d1/send')).toHaveLength(0)
  })

  test('mail: a turn stopped mid-upload still deletes the half-made draft, with its own signal', async () => {
    const turn = new AbortController()
    ms.onRequest = (url, method) => { if (method === 'POST' && url.endsWith('/me/messages/d1/attachments')) turn.abort() }
    ms.errors.set('/me/messages/d1/attachments', { status: 500, code: 'Busy', message: 'stopped' })
    const r = await svc.callTool(getRow(h.ctx.db, id)!, 'mail_send', { to: ['bob@contoso.example'], subject: 's', attachments: [{ filename: 'a.pdf', content: 'QQ==' }] }, turn.signal)
    expect(r.isError).toBe(true)
    expect(turn.signal.aborted).toBe(true)
    const del = ms.graph('/me/messages/d1').filter((x) => x.method === 'DELETE')
    expect(del).toHaveLength(1)
    expect(del[0]!.signal).toBeDefined()
    expect(del[0]!.signal!.aborted).toBe(false)
    expect(del[0]!.signal).not.toBe(turn.signal)
    expect(CLEANUP_MS).toBe(10_000)
    expect(ms.graph('/me/messages/d1/send')).toHaveLength(0)
  })

  test('mail: a send Microsoft refuses deletes the complete draft; a send with no answer keeps it and says not to send again', async () => {
    const args = { to: ['bob@contoso.example'], subject: 's', attachments: [{ filename: 'a.pdf', content: 'QQ==' }] }
    ms.errors.set('/me/messages/d1/send', { status: 400, code: 'ErrorInvalidRecipients', message: 'bad recipient' })
    const no = await call(id, 'mail_send', args)
    expect(no.r.isError).toBe(true)
    expect(no.text).toContain('ErrorInvalidRecipients')
    expect(ms.graph('/me/messages/d1').filter((x) => x.method === 'DELETE')).toHaveLength(1)
    ms.errors.clear()
    // no answer at all (a timeout): the mail may be on its way, so the draft stays and the AI is told to check first
    for (const how of ['throw', '504'] as const) {
      ms.seen.length = 0
      if (how === 'throw') ms.throwOn = '/me/messages/d1/send'
      else ms.errors.set('/me/messages/d1/send', { status: 504, code: 'GatewayTimeout', message: 'timeout' })
      const maybe = await call(id, 'mail_send', args)
      expect(maybe.r.isError, how).toBe(true)
      expect(maybe.text, how).toContain('may have been sent')
      expect(maybe.text, how).toContain('Do not send it again')
      expect(ms.graph('/me/messages/d1').filter((x) => x.method === 'DELETE'), how).toHaveLength(0)
      ms.throwOn = null; ms.errors.clear()
    }
  })

  test('the upload address: only https at Outlook\'s own hosts, no user part, no redirect followed, never the token', async () => {
    const net = ms.net()
    const part = (url: string) => uploadPart({ net }, url, Buffer.from('x'), 0, 1)
    for (const bad of ['http://outlook.office.com/up?authtoken=a', 'https://outlook.office.com.evil.example/up', 'https://user@outlook.office.com/up', 'https://user:pw@outlook.office.com/up', 'https://evil.example/up', 'https://outlook.office365.us/up', 'https://partner.outlook.cn/up', 'not a url']) {
      ms.seen.length = 0
      await expect(part(bad), bad).rejects.toBeInstanceOf(GraphError)
      expect(ms.seen, bad).toHaveLength(0)
    }
    // a redirect is an error, not followed
    const moved = { ...net, answer: async (url: string, r: NetRequest) => (url.startsWith('https://outlook.office.com/') ? { status: 302, headers: { location: 'https://evil.example/' }, body: '' } : net.answer!(url, r)) }
    ms.seen.length = 0
    await expect(uploadPart({ net: moved }, 'https://outlook.office.com/up', Buffer.from('x'), 0, 1)).rejects.toMatchObject({ status: 302 })
    expect(ms.seen.some((x) => x.url.startsWith('https://evil.example'))).toBe(false)
    // the good address takes the part, with no Authorization header
    await part(UPLOAD)
    expect(ms.uploaded).toHaveLength(1)
    expect(ms.seen.at(-1)!.auth).toBeNull()
  })

  test('calendar: events in a time zone; a new event with attendees and a Teams meeting', async () => {
    const e = await call(id, 'calendar_events', { start: '2026-11-26T00:00:00', end: '2026-11-27T00:00:00', time_zone: 'Asia/Seoul' })
    expect(e.json.events[0].subject).toBe('Standup')
    const req = ms.graph('/me/calendarView')[0]!
    expect(req.headers).toContainEqual(['Prefer', 'outlook.timezone="Asia/Seoul"'])
    // local times in the time zone: Seoul's midnight is 15:00 UTC the day before
    expect(new URL(req.url).searchParams.get('startDateTime')).toBe('2026-11-25T15:00:00.000Z')
    expect(new URL(req.url).searchParams.get('endDateTime')).toBe('2026-11-26T15:00:00.000Z')
    // an all-day event from dates alone (one day when end is left out); a date with a time is refused
    await call(id, 'calendar_create_event', { subject: 'Holiday', start: '2026-12-25', time_zone: 'Asia/Seoul' })
    expect(JSON.parse(ms.graph('/me/events')[0]!.body)).toMatchObject({ isAllDay: true, start: { dateTime: '2026-12-25T00:00:00', timeZone: 'Asia/Seoul' }, end: { dateTime: '2026-12-26T00:00:00' } })
    expect((await call(id, 'calendar_create_event', { subject: 'x', start: '2026-12-25', end: '2026-12-25T10:00:00' })).r.isError).toBe(true)
    expect((await call(id, 'calendar_create_event', { subject: 'x', start: '2026-12-25T09:00:00' })).r.isError).toBe(true)
    ms.seen.length = 0
    const n = await call(id, 'calendar_create_event', { subject: 'Review', start: '2026-11-26T14:00:00', end: '2026-11-26T15:00:00', time_zone: 'Asia/Seoul', attendees: ['ann@contoso.example'], teams_meeting: true })
    expect(n.json.event.id).toBe('e2')
    expect(JSON.parse(ms.graph('/me/events')[0]!.body)).toMatchObject({ start: { dateTime: '2026-11-26T14:00:00', timeZone: 'Asia/Seoul' }, attendees: [{ emailAddress: { address: 'ann@contoso.example' }, type: 'required' }], isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' })
    expect((await call(id, 'calendar_create_event', { subject: 'x', start: 'tomorrow', end: 'later' })).r.isError).toBe(true)
  })

  test('files: search OneDrive and SharePoint, read a file\'s text from its download address (without the token), upload text', async () => {
    const s = await call(id, 'files_search', { query: 'plan' })
    expect(s.json.files[0]).toMatchObject({ id: 'f1', driveId: 'drv1', name: 'plan.txt', match: 'plan' })
    const r = await call(id, 'files_read', { id: 'f1', drive_id: 'drv1' })
    expect(r.json.text).toBe('Quarterly plan\nShip the connector.')
    const dl = ms.seen.find((x) => x.url === DOWNLOAD)!
    expect(dl.auth).toBeNull()
    const u = await call(id, 'files_upload', { folder: 'Documents/Reports', name: 'summary 1.md', content: '# Summary' })
    expect(u.json.file.name).toBe('summary 1.md')
    const put = ms.seen.find((x) => x.method === 'PUT')!
    expect(new URL(put.url).pathname).toBe('/v1.0/me/drive/root:/Documents/Reports/summary%201.md:/content')
    expect(new URL(put.url).searchParams.get('@microsoft.graph.conflictBehavior')).toBe('rename')
    expect(put.body).toBe('# Summary')
    // no Microsoft Search for the account: the own OneDrive, path characters taken out of the words
    ms.errors.set('/search/query', { status: 400, code: 'BadRequest', message: 'not available' })
    const fb = await call(id, 'files_search', { query: "q3/../plan's #1?" })
    expect(fb.r.isError).toBeFalsy()
    const fbu = ms.seen.filter((x) => x.url.includes('/me/drive/root/search')).at(-1)!.url
    expect(new URL(fbu).pathname).toBe("/v1.0/me/drive/root/search(q='q3%20..%20plan''s%201')")
    ms.errors.delete('/search/query')
    for (const bad of [{ name: '../x', content: 'a' }, { name: 'x.md', folder: 'a/../b', content: 'a' }]) expect((await call(id, 'files_upload', bad)).r.isError).toBe(true)
  })

  test('Teams: chats, a chat\'s messages as plain text, a message sent', async () => {
    const c = await call(id, 'teams_chats', {})
    expect(c.json.chats[0]).toMatchObject({ id: '19:chat1@thread.v2', members: ['Ann'], last: { text: 'See you' } })
    const m = await call(id, 'teams_read_chat', { chat_id: '19:chat1@thread.v2' })
    expect(m.json.messages[0].text).toBe('Hello team&co')
    const s = await call(id, 'teams_send', { chat_id: '19:chat1@thread.v2', text: 'On it' })
    expect(s.json).toMatchObject({ sent: true, id: 'msg9' })
    const post = ms.seen.find((x) => x.method === 'POST' && x.url.includes('/chats/'))!
    expect(new URL(post.url).pathname).toBe('/v1.0/chats/19%3Achat1%40thread.v2/messages')
    expect(JSON.parse(post.body)).toEqual({ body: { contentType: 'text', content: 'On it' } })
  })

  test('Graph refuses one thing (403, no mailbox): the tool\'s error in Microsoft\'s words; the connection stays connected', async () => {
    ms.errors.set('/me/chats', { status: 403, code: 'Forbidden', message: 'Missing scope permissions on the request.' })
    const r = await call(id, 'teams_chats', {})
    expect(r.r.isError).toBe(true)
    expect(r.text).toContain('Microsoft 365 answered 403 (Forbidden: Missing scope permissions on the request.)')
    ms.errors.set('/me/messages', { status: 404, code: 'MailboxNotEnabledForRESTAPI', message: 'The mailbox is either inactive, soft-deleted, or is hosted on-premise.' })
    expect((await call(id, 'mail_search', { query: 'x' })).text).toContain('MailboxNotEnabledForRESTAPI')
    expect(getRow(h.ctx.db, id)).toMatchObject({ status: 'connected' })
    expect((await call(id, 'no_such_tool', {})).r.isError).toBe(true)
  })
})

test('a local time in a time zone, as UTC (summer and winter time too)', () => {
  expect(zonedToUtc('2026-11-26T09:00:00', 'Asia/Seoul')).toBe('2026-11-26T00:00:00.000Z')
  expect(zonedToUtc('2026-07-01T09:00:00', 'America/New_York')).toBe('2026-07-01T13:00:00.000Z')
  expect(zonedToUtc('2026-01-15', 'America/New_York')).toBe('2026-01-15T05:00:00.000Z')
  expect(zonedToUtc('2026-11-26T09:00:00+09:00', 'America/New_York')).toBe('2026-11-26T00:00:00.000Z')
  expect(zonedToUtc('2026-11-26T09:00:00', 'UTC')).toBe('2026-11-26T09:00:00.000Z')
})

test('Teams\' HTML bodies read as plain text', () => {
  expect(plainText('<p>a<br>b</p><div>c &amp; d &lt;e&gt;</div>')).toBe('a\nb\nc & d <e>')
})

test('the id_token\'s account: Entra\'s object id lowercased, else its sub; anything else none', () => {
  const tok = (c: unknown) => `h.${Buffer.from(JSON.stringify(c)).toString('base64url')}.s`
  expect(idSubject(tok({ oid: 'AAAAAAAA-0000-4000-8000-000000000001', sub: 'x' }))).toBe('aaaaaaaa-0000-4000-8000-000000000001')
  expect(idSubject(tok({ oid: 'not-a-guid', sub: 'abc_DEF-1' }))).toBe('sub:abc_DEF-1')
  expect(idSubject(tok({ sub: 'bad sub' }))).toBeNull()
  expect(idSubject('eyJhbGciOiJub25lIn0.e30.')).toBeNull()
  expect(idSubject('garbage')).toBeNull()
  expect(idSubject(42)).toBeNull()
})
