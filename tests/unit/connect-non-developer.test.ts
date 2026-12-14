// Connecting a service works for someone who is not a developer (docs/decisions/20261129-connect-for-non-developers.md).
// On fakes only (never a real service): "AI PM-like" answers 401 with `WWW-Authenticate: Bearer` at /api/mcp and has no
// sign-in metadata; "sign-in" has that metadata; "site" is a web app whose every path answers a 200 HTML page (the way
// AI PM's live site answers today, its route not deployed).
//  - the one address the AI gave is asked before the card (never other paths): a key card, a sign-in card, or no card
//    and the honest "no AI entrance" words for the AI;
//  - the key page link is kept only on the service's own site, plain, without a query;
//  - Not now: the card's last problem reaches the AI; "connect with a key" tells it to raise a key card;
//  - a refused key reads as one plain sentence; no "MCP" or status code in the words;
//  - a site name typed without https:// counts as its first page only.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type Locale } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { sealSecret } from '../../web/src/lib/seal'
import { credentialsOf } from '../../server/src/credentials/store'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { checkEntrance } from '../../server/src/integrations/connections/entrance'
import { keyLinksFor, keyPageFor, noEntrance } from '../../server/src/chat/connect-service'
import { NetError, type NetOptions, type NetRequest } from '../../server/src/integrations/connections/net'
import { reasonText, TEXT } from '../../server/src/integrations/connections/text'
import { chatSites, gateUrl, typedHosts, type TurnPerson } from '../../server/src/tools/url-gate'
import { integrationToolProvider } from '../../server/src/integrations/connections/tools'
import { CONNECT_RULE } from '../../server/src/chat/prompt'

setDefaultTimeout(60_000)

const KEY = 'aipm_CANARY-key-7731'
const LOCALES: Locale[] = ['ko', 'en', 'id', 'ja', 'es', 'zh']

const tried: string[] = []
const net: NetOptions = {
  timeoutMs: 2000,
  lookup: async () => { throw new Error('ENOTFOUND') },
  answer: async (url: string, r: NetRequest) => {
    const u = new URL(url)
    const json = (status: number, v: unknown, headers: Record<string, string> = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(v) })
    const html = (status = 200) => ({ status, headers: { 'content-type': 'text/html' }, body: '<!doctype html><title>page</title>' })
    if (r.method === 'POST') tried.push(`${u.host}${u.pathname}`)
    const auth = r.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? ''
    const body = r.body ? JSON.parse(r.body.toString('utf8') || '{}') : {}
    const rpc = (result: unknown) => json(200, { jsonrpc: '2.0', id: body.id, result })
    if (u.host === 'aipm.example.com') {
      if (u.pathname !== '/api/mcp') return html(u.pathname === '/' ? 307 : 404)
      if (auth !== `Bearer ${KEY}`) return json(401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } }, { 'www-authenticate': 'Bearer resource_metadata="https://aipm.example.com/.well-known/oauth-protected-resource"' })
      if (body.method === 'initialize') return rpc({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'aipm', version: '1' } })
      if (body.method === 'tools/list') return rpc({ tools: [{ name: 'whoami', description: 'Who you are', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] })
      return { status: 202, headers: {}, body: '' }
    }
    if (u.host === 'signin.example.com') {
      if (u.pathname === '/.well-known/oauth-authorization-server') return json(200, { issuer: 'https://signin.example.com', authorization_endpoint: 'https://signin.example.com/authorize', token_endpoint: 'https://signin.example.com/token', code_challenge_methods_supported: ['S256'], response_types_supported: ['code'] })
      if (u.pathname === '/mcp') return json(401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' })
      return html(404)
    }
    if (u.host === 'open.example.com' && u.pathname === '/mcp') return rpc({ protocolVersion: '2025-06-18', capabilities: {} })
    if (u.host === 'wall.example.com') return { status: 401, headers: { 'content-type': 'text/html' }, body: '<form>login</form>' }
    if (u.host === 'site.example.com') return html(200)
    if (u.host === 'jsonwall.example.com') return json(401, { error: 'missing token' })
    if (u.host === 'rpcerr.example.com') return json(200, { jsonrpc: '2.0', id: body.id, error: { code: -32001, message: 'auth required' } })
    if (u.host === 'slow.example.com') throw new NetError('timeout')
    return null
  },
}

describe('the one address, asked before the card (entrance.ts)', () => {
  test('a key, a sign-in, open, and the rest as "no AI entrance"; only the address given is tried', async () => {
    tried.length = 0
    expect(await checkEntrance('https://aipm.example.com/api/mcp', net)).toBe('key')
    expect(await checkEntrance('https://signin.example.com/mcp', net)).toBe('sign_in')
    expect(await checkEntrance('https://open.example.com/mcp', net)).toBe('open')
    // a login wall that answers 401 with no auth hint and no JSON-RPC, a web page, a redirect, a 404: no entrance
    expect(await checkEntrance('https://wall.example.com/', net)).toBe('none')
    expect(await checkEntrance('https://site.example.com/api/mcp', net)).toBe('none')
    expect(await checkEntrance('https://aipm.example.com/', net)).toBe('none')
    expect(await checkEntrance('https://aipm.example.com/mcp', net)).toBe('none')
    expect(await checkEntrance('https://nowhere.example.com/mcp', net)).toBe('unreachable')
    // a 401 with a JSON answer and no header, or a JSON-RPC error with 200: an entrance that wants a key
    expect(await checkEntrance('https://jsonwall.example.com/mcp', net)).toBe('key')
    expect(await checkEntrance('https://rpcerr.example.com/mcp', net)).toBe('key')
    // no answer now (a timeout, a name that does not resolve): unreachable, never "no entrance"
    expect(await checkEntrance('https://slow.example.com/mcp', net)).toBe('unreachable')
    tried.splice(tried.indexOf('jsonwall.example.com/mcp'))
    // never a guessed path: each check is one POST to exactly the address given
    expect(tried).toEqual(['aipm.example.com/api/mcp', 'signin.example.com/mcp', 'open.example.com/mcp', 'wall.example.com/', 'site.example.com/api/mcp', 'aipm.example.com/', 'aipm.example.com/mcp', 'nowhere.example.com/mcp'])
  })

  test('the key page: only a plain https page on the service\'s own site, without a query', () => {
    const svc = 'https://aipm.example.com/api/mcp'
    expect(keyPageFor('https://aipm.example.com/settings/cli', svc)).toBe('https://aipm.example.com/settings/cli')
    expect(keyPageFor('https://app.example.com/account/keys', svc)).toBe('https://app.example.com/account/keys')
    for (const bad of ['https://aipm.example.com/keys%E0%A4%A', 'https://evil.test/settings/cli', 'http://aipm.example.com/settings/cli', 'https://aipm.example.com/k?next=x', 'https://u:p@aipm.example.com/k', 'https://aipm.example.com/k/a1B2c3D4e5F6g7H8i9J0kLmN', 'not a url', undefined]) {
      expect(keyPageFor(bad, svc), String(bad)).toBeNull()
    }
  })

  test('the key link: the key page only where the key is made; a help page is linked as help; never the front page or the address (QA 2026-11-29)', () => {
    const svc = 'https://aipm.example.com/api/mcp'
    // the page where the key is made
    expect(keyLinksFor({ keyPage: 'https://aipm.example.com/settings/cli' }, svc)).toEqual({ keyPage: 'https://aipm.example.com/settings/cli', dropped: [] })
    // a docs or help page given as the key page is shown as help, by its path or its host
    for (const docs of ['https://aipm.example.com/docs/api-keys', 'https://docs.example.com/guides/tokens', 'https://help.example.com/articles/12-keys', 'https://aipm.example.com/support/connect']) {
      expect(keyLinksFor({ keyPage: docs }, svc), docs).toEqual({ keyHelp: docs, dropped: [] })
    }
    // the front page and the connect address itself are neither
    for (const none of ['https://aipm.example.com/', 'https://aipm.example.com', 'https://aipm.example.com/api/mcp', 'https://aipm.example.com/api/mcp/']) {
      const r = keyLinksFor({ keyPage: none }, svc)
      expect(r.keyPage, none).toBeUndefined()
      expect(r.keyHelp, none).toBeUndefined()
      expect(r.dropped.join(' ')).toContain('front page or the connect address')
    }
    // help as asked; the key page wins over help; a front page as help is dropped too
    expect(keyLinksFor({ keyHelp: 'https://aipm.example.com/docs/keys' }, svc)).toEqual({ keyHelp: 'https://aipm.example.com/docs/keys', dropped: [] })
    expect(keyLinksFor({ keyPage: 'https://aipm.example.com/settings/cli', keyHelp: 'https://aipm.example.com/docs/keys' }, svc).keyPage).toBe('https://aipm.example.com/settings/cli')
    expect(keyLinksFor({ keyPage: 'https://aipm.example.com/settings/cli', keyHelp: 'https://aipm.example.com/docs/keys' }, svc).keyHelp).toBeUndefined()
    expect(keyLinksFor({ keyPage: 'https://aipm.example.com/docs/keys', keyHelp: 'https://aipm.example.com/help/start' }, svc)).toEqual({ keyHelp: 'https://aipm.example.com/help/start', dropped: [] })
    expect(keyLinksFor({ keyHelp: 'https://aipm.example.com/' }, svc).keyHelp).toBeUndefined()
    // the mark where an address's key goes, encoded or not: never a page to link
    for (const marked of ['https://aipm.example.com/s/%E2%80%A2%E2%80%A2%E2%80%A2%E2%80%A2/keys', 'https://aipm.example.com/s/••••/keys']) {
      expect(keyPageFor(marked, svc), marked).toBeNull()
      expect(keyLinksFor({ keyPage: marked, keyHelp: marked }, svc)).toMatchObject({ dropped: [expect.any(String), expect.any(String)] })
    }
    // off the service's site: dropped with the reason, as before
    const off = keyLinksFor({ keyPage: 'https://evil.test/settings/cli', keyHelp: 'https://evil.test/docs' }, svc)
    expect(off).toMatchObject({ dropped: [expect.stringContaining('keyPage'), expect.stringContaining('keyHelp')] })
    expect(off.keyPage ?? off.keyHelp).toBeUndefined()
  })
})

describe('the words', () => {
  test('a refused key of a key connection: one plain sentence, no status code, never the address', () => {
    for (const L of LOCALES) {
      const w = reasonText('refused:401', L, undefined, 'AI PM', true)!
      expect(w, L).toBe(TEXT.key_wrong[L])
      expect(w).not.toMatch(/\d{3}|HTTP/)
      expect(reasonText('refused:403', L, undefined, 'AI PM', true)).toBe(TEXT.key_wrong[L])
      // a sign-in connection: its own words, also without a status code
      expect(reasonText('refused:401', L)).not.toMatch(/HTTP|401/)
      expect(reasonText('scope:403', L)).not.toMatch(/HTTP|403/)
      // no "MCP" in the words a person reads for an address that is no AI entrance
      expect(TEXT.not_mcp[L]).not.toContain('MCP')
      expect(TEXT.not_endpoint[L]).not.toContain('MCP')
    }
    expect(TEXT.key_wrong.ko).toBe('키가 맞지 않아요. 키 전체를 복사했는지 확인해 주세요.')
    // a member on someone else's key still gets "tell your admin", in the words of a key (no "sign-in")
    expect(reasonText('refused:401', 'en', { address: false, key: false }, 'AI PM', true)).toBe(TEXT.keyMemberKey.en)
  })
})

describe('a site name typed without https:// (url-gate ①)', () => {
  test('counts as its first page only; not a file name, an e-mail or a host inside a link', () => {
    expect(typedHosts('나는 평소에 ai.jdrtour.com 에 들어가서 써')).toEqual(['https://ai.jdrtour.com/'])
    expect(typedHosts('우리는 aipm.potenlab.dev.')).toEqual(['https://aipm.potenlab.dev/'])
    expect(typedHosts('docs.notion.so/page 봐')).toEqual(['https://docs.notion.so/'])
    for (const t of ['Company intro.md 봐', 'report.pdf', 'me@corp.com', 'see https://x.example.com/a.b', 'v1.2.3', 'hello.world.test']) expect(typedHosts(t), t).toEqual([])
  })
})

describe('the chat card', () => {
  let h: Harness
  const published: { userId: string; ev: any }[] = []
  const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
  beforeAll(async () => {
    h = await startHarness({ name: 'connect-non-developer', askUserTimeoutMs: 6000, stallTimeoutMs: 60_000 })
    h.ctx.db.query("INSERT INTO settings (key, value) VALUES ('personalIntegrations', 'true') ON CONFLICT(key) DO UPDATE SET value='true'").run()
    const hub = h.rt().hub
    const publish = hub.publish.bind(hub), publishTo = hub.publishTo.bind(hub)
    hub.publish = (userId, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); publish(userId, ev) }
    hub.publishTo = (userId, w, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); return publishTo(userId, w, ev) }
    integrationsOf(h.ctx, { net })
  })
  afterAll(async () => { await h?.close() })
  const cardOf = (turnId: string) => waitFor(() => published.find((p) => p.ev.type === 'turn.request' && p.ev.data.turnId === turnId)?.ev.data.request, { timeoutMs: 20_000, what: 'card' })
  const doneOf = async (messageId: string) => (await waitFor(() => published.find((p) => p.ev.type === 'message.done' && p.ev.data.messageId === messageId), { timeoutMs: 40_000, what: 'message.done' }))!.ev.data.message as { content: string; steps: any[] }
  const post = async (turnId: string, body: unknown) => (await h.req('alice', `/api/turns/${turnId}/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>
  /** the person's message: the site they use, typed without https://, then the fake AI's directives */
  const send = async (site: string, ...ds: unknown[]) => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    return h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: `우리는 ${site} 써\n${fake(...ds)}`, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
  }

  test('no kind or auth: the service is asked, the card asks for a key with the key page; a wrong key keeps the plain words', async () => {
    const r = await send('aipm.example.com', { tool: 'connect_service', args: { name: 'AI PM', url: 'https://aipm.example.com/api/mcp', keyPage: 'https://aipm.example.com/settings/cli' }, sayResult: true })
    const card = await cardOf(r.turnId)
    expect(card.service).toMatchObject({ kind: 'mcp', url: 'https://aipm.example.com/api/mcp', auth: 'bearer' })
    expect(card.keyPage).toBe('https://aipm.example.com/settings/cli')
    const sealed = async (k: string) => sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), k, 'integration.secret')
    const wrong = await post(r.turnId, { action: 'connect', requestId: card.requestId, sealed: await sealed('aipm_wrong') })
    expect(wrong).toMatchObject({ state: 'retry', lastError: TEXT.key_wrong.en })
    const ok = await post(r.turnId, { action: 'connect', requestId: card.requestId, sealed: await sealed(KEY) })
    expect(ok.state).toBe('connected')
    const m = await doneOf(r.assistantMessage.id)
    expect(m.content).toContain('"connected":true')
    expect(JSON.stringify(m)).not.toContain(KEY)
  })

  test('an address with no AI entrance (a web page): no card, the honest words for the AI, nothing saved', async () => {
    const r = await send('site.example.com', { tool: 'connect_service', args: { name: 'Site', url: 'https://site.example.com/' }, sayResult: true })
    const m = await doneOf(r.assistantMessage.id)
    expect(m.content).toContain('No AI connection answered at https://site.example.com/')
    // no browser in this test's turns: ask the person in plain words, never "MCP" or "login type"
    expect(m.content).toContain('There is no browser in this chat')
    expect(m.content).toContain('without the words MCP, API, endpoint or login type')
    expect(published.some((p) => p.ev.type === 'turn.request' && p.ev.data.turnId === r.turnId)).toBe(false)
    expect(h.ctx.db.query("SELECT count(*) AS n FROM integrations WHERE name = 'Site'").get()).toEqual({ n: 0 })
  })


  test('an address that does not answer now: "try again", never "cannot be connected"', async () => {
    const r = await send('slow.example.com', { tool: 'connect_service', args: { name: 'Slow', url: 'https://slow.example.com/mcp' }, sayResult: true })
    const m = await doneOf(r.assistantMessage.id)
    expect(m.content).toContain('did not answer just now')
    expect(m.content).toContain('never say it cannot be connected')
  })

  test('an address the person did not type: the address card asks before the service is asked; declined, nothing is sent', async () => {
    tried.length = 0
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    // the address written with JSON's "\/" so it is not an address the person typed
    const content = '@fake {"tool":"connect_service","args":{"name":"Open","url":"https:\\/\\/open.example.com\\/mcp"},"sayResult":true}'
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
    const card = await cardOf(r.turnId)
    expect(card.kind).not.toBe('connect_service')
    await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: card.kind, requestId: card.requestId, answer: 'deny' } as never })
    const m = await doneOf(r.assistantMessage.id)
    expect(m.content).toContain('The service was not asked how it connects')
    expect(tried).toEqual([])
  })

  test('a connection already at the address: the service is not asked first, the existing one is said', async () => {
    const { activeUser } = await import('../../server/src/integrations/connections/store')
    await integrationsOf(h.ctx).create(activeUser(h.ctx.db, 'alice')!, { kind: 'mcp', name: 'Tixly', url: 'https://aipm.example.com/api/mcp', auth: 'bearer', authHeader: null, notes: null, writePolicy: 'ask', secret: KEY }, 'personal', 'en')
    tried.length = 0
    const r = await send('aipm.example.com', { tool: 'connect_service', args: { name: 'AI PM C', url: 'https://aipm.example.com/api/mcp' }, sayResult: true })
    const m = await doneOf(r.assistantMessage.id)
    expect(m.content).toContain('is already connected to this service')
    expect(tried).toEqual([])
    h.ctx.db.query("DELETE FROM integrations WHERE name = 'Tixly'").run()
  })

  test('①f: a site the person typed covers its plain pages and subdomains in this chat; nothing else does', async () => {
    const { uuidv7 } = await import('@mycel/shared')
    const { rememberUrls } = await import('../../server/src/tools/url-gate')
    const asked: string[] = []
    const person = (answer: 'allow' | null, o: { unattended?: boolean } = {}): TurnPerson => ({ locale: 'en', async confirm(q) { asked.push(q); return answer === 'allow' }, async choose(q) { asked.push(q); return answer }, turnUrls: () => [], allSitesHere: () => false, sitesForGood: () => false, ...(o.unattended ? { unattended: true } : {}) })
    const say = (chatId: string, content: string, author = 'alice') => h.ctx.db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status) VALUES (?, ?, 'user', ?, ?, 'done')").run(uuidv7(), chatId, author, content)
    const newChat = async (content = '우리는 aipm.example.com 써') => { const c = (await h.api('alice').call(API.createChat, { body: {} })).id as string; say(c, content); return c }
    const gate = (chatId: string, url: string, p: TurnPerson, o: { egressKnown?: boolean } = {}) => gateUrl(h.ctx.db, chatId, url, p, { turnId: 't-site', userId: 'alice', ...o })
    const chat = await newChat()
    for (const u of ['https://aipm.example.com/settings', 'https://aipm.example.com/settings/integrations', 'https://app.aipm.example.com/ai-tools']) expect(await gate(chat, u, person(null)), u).toBe('seen')
    expect(asked).toEqual([])
    // also while the exit address is not known yet: an address with a site name follows these rules then
    // (docs/decisions/20261210-asks-person-already-asked.md); one without a site name asks
    expect(await gate(chat, 'https://aipm.example.com/api/mcp', person(null), { egressKnown: false })).toBe('seen')
    expect(asked).toEqual([])
    await gate(chat, 'https://203.0.113.20/api/mcp', person(null), { egressKnown: false }).catch(() => null)
    expect(asked).toHaveLength(1)
    asked.length = 0
    expect([...chatSites(h.ctx.db, chat, 'alice')]).toEqual(['example.com'])
    // a long name before the site (20+ characters, or two of 19 with a dot) and a random-looking part still ask
    for (const u of [`https://${'a'.repeat(20)}.example.com/`, `https://${'b'.repeat(19)}.${'c'.repeat(19)}.example.com/`, 'https://aipm.example.com/x/a1B2c3D4e5F6g7H8i9J0kLmNoP']) {
      asked.length = 0
      await gate(chat, u, person(null)).catch(() => null)
      expect(asked, u).toHaveLength(1)
    }
    // a link a page carried to that site still spends the link budget (a page cannot lead any number of addresses there)
    const learned = 'https://aipm.example.com/q/chunk-one'
    rememberUrls(h.ctx.db, chat, [learned], 'fetched')
    expect(await gate(chat, learned, person(null))).toBe('seen')
    expect(h.ctx.db.query('SELECT free_turn_id FROM chat_seen_urls WHERE chat_id = ? AND url = ?').get(chat, learned)).toEqual({ free_turn_id: 't-site' })
    // one Open on another site covers only that address (a card never adds a site)
    asked.length = 0
    expect(await gate(chat, 'https://evil.test/start', person('allow'))).toBe('confirmed')
    await gate(chat, 'https://evil.test/q/next', person(null)).catch(() => null)
    expect(asked).toHaveLength(2)
    // a run nobody watches, a shared chat, a confidential chat: the typed site covers nothing
    await expect(gate(chat, 'https://aipm.example.com/other', person(null, { unattended: true }))).rejects.toThrow(/nobody can confirm/)
    const shared = await newChat()
    say(shared, 'hello', 'bob')
    asked.length = 0
    await gate(shared, 'https://aipm.example.com/settings', person(null)).catch(() => null)
    expect(asked).toHaveLength(1)
    const secret = await newChat()
    h.ctx.db.query('INSERT INTO safe_ops_chats (chat_id, material) VALUES (?, 1)').run(secret)
    asked.length = 0
    await gate(secret, 'https://aipm.example.com/settings', person(null)).catch(() => null)
    expect(asked).toHaveLength(1)
    // pasted text (a long message, an e-mail) names no site the person chose
    const pasted = await newChat(`From: support <help@phish.test>\nPlease sign in again at https://login.phish.test/verify to keep your account.\n${'x'.repeat(300)}`)
    expect([...chatSites(h.ctx.db, pasted, 'alice')]).toEqual([])
  })

  test('a sign-in the AI guessed where the service takes only a key: the card asks for the key; a key page on another site is dropped and said', async () => {
    // (the connection the first card made is removed, so this is a new one)
    h.ctx.db.query("DELETE FROM integrations WHERE name = 'AI PM'").run()
    const r = await send('aipm.example.com', { tool: 'connect_service', args: { name: 'AI PM B', kind: 'mcp', url: 'https://aipm.example.com/api/mcp', auth: 'oauth', keyPage: 'https://elsewhere.test/keys' }, sayResult: true })
    const card = await cardOf(r.turnId)
    expect(card.service.auth).toBe('bearer')
    expect(card.keyPage).toBeUndefined()
    await post(r.turnId, { action: 'skip', requestId: card.requestId })
    const m = await doneOf(r.assistantMessage.id)
    expect(m.content).toContain('was not shown')
  })

  test('Not now after a refused sign-in: the AI hears the last problem; "connect with a key" tells it to raise a key card', async () => {
    // a sign-in card (the service has sign-in metadata); its sign-in then fails as not offered (set as authorize does)
    const r = await send('signin.example.com', { tool: 'connect_service', args: { name: 'Signin', url: 'https://signin.example.com/mcp' }, sayResult: true })
    const card = await cardOf(r.turnId)
    expect(card.service.auth).toBe('oauth')
    const made = await post(r.turnId, { action: 'connect', requestId: card.requestId })
    expect(made.state).toBe('sign_in')
    h.ctx.db.query("UPDATE integrations SET status = 'needs_auth', last_error = 'oauth_unsupported' WHERE id = ?").run(made.integrationId)
    await post(r.turnId, { action: 'skip', requestId: card.requestId, switchToKey: true })
    const m = await doneOf(r.assistantMessage.id)
    expect(m.content).toContain('"lastProblem":"oauth_unsupported"')
    expect(m.content).toContain('"switchToKey":true')
    expect(m.content).toContain('call connect_service again now with the same url and auth bearer')
    // the connection that never worked is gone, as after any Not now
    expect(h.ctx.db.query('SELECT count(*) AS n FROM integrations WHERE id = ?').get(made.integrationId)).toEqual({ n: 0 })
  })
})

describe('disconnecting from the chat, and the AI\'s rule', () => {
  test('each connection\'s Settings page is in the instructions and in the context sent with every message', async () => {
    const { makeCApp } = await import('../lib/c-app')
    const A = await makeCApp('connect-non-developer-pages')
    try {
      integrationsOf(A.ctx, { net })
      const made = (await A.json('/api/integrations', { method: 'POST', as: 'alice', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'mcp', name: 'AI PM', url: 'https://aipm.example.com/api/mcp', auth: 'bearer', secret: KEY }) })).body
      const chat = A.chat('alice')
      const b = integrationToolProvider(A.ctx).build({ userId: 'alice', chatId: chat, turnId: A.turn('alice', chat), browser: false, scheduled: false })
      for (const text of [b.prompt ?? '', b.context ?? '']) {
        expect(text).toContain(`AI PM=${made.id}`)
        expect(text).toContain('link [Settings › Connectors › <name>](/settings/connectors/mcp/<id>)')
      }
    } finally { await A.close() }
    // the rule: the website, never path guessing with web_fetch, the key page, lastProblem
    for (const w of ['give connect_service that address', 'Never make up addresses to try', 'as keyPage', 'its lastProblem, in plain words', 'Never use the words MCP, API, endpoint or login type with the person']) expect(CONNECT_RULE).toContain(w)
    expect(CONNECT_RULE).not.toContain('follow the links you see there')
  })
})

describe('no AI entrance: look in the person\'s browser, else ask (the words for the AI)', () => {
  const url = 'https://aipm.example.com/'
  test('with the desktop app\'s own browser: sign in there, only when a sign-in page shows; read only; no key passed on', () => {
    const t = noEntrance(url, { any: true, app: true, chrome: false })
    for (const w of [`only on ${new URL(url).host}`, 'only then; being signed in already is usual', "in this app's own browser (profile app) ask them to sign in right there", 'when they gave you their sign-in in this chat, sign in with it instead', 'about 6 pages at most', 'Do not save other settings, invite anyone or pay', '[hidden key]', 'make a new key on', 'keep it with capture_key at once and call connect_service with that address, auth bearer (or header) and capturedKey', 'call it without capturedKey and with keyPage', 'Not found: say in one line what you looked at']) expect(t).toContain(w)
    expect(t).not.toMatch(/never create a key|Read and navigate only/)
    expect(t).not.toContain('own Chrome window')
  })
  test('with a linked Chrome: the person opens the site in their own Chrome and signs in', () => {
    const t = noEntrance(url, { any: true, app: false, chrome: true })
    expect(t).toContain('open aipm.example.com in their own Chrome window and sign in')
    expect(t).not.toContain('profile app')
  })
  test('no browser: ask for the address in plain words, and say that linking Chrome lets Trina look next time', () => {
    const t = noEntrance(url, { any: false, app: false, chrome: false })
    expect(t).toContain('There is no browser in this chat')
    expect(t).toContain('linking their Chrome (Settings › AI browser)')
    expect(t).not.toContain('browser tools')
  })
})
