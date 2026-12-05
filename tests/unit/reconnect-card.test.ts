// A connection whose sign-in stopped working gets its card in the chat, raised by the server, and connect_service tells
// the AI which card the person saw (audit 2026-12-02 #5 and #6). On fakes only (never a real service or key):
//  - a call that fails because the service now refuses the key or sign-in (an MCP server's 401, an HTTP API's 401, a 403
//    that names the token invalid, a sign-in that is gone) raises that connection's own connect card with reconnect
//    words at once; the call's result says the card was shown and what came of it, never "go to Settings"; a second
//    failed call in the same answer does not raise it again; a scheduled run and a call that fails for another reason
//    (a 403 that is about permission, a 404) raise none;
//  - Gmail, Calendar, Docs or Sheets whose own sign-in needs renewing gets a reconnect card from connect_service (by
//    name, or by its connection id from the list of connections), and the turn's list tells the AI to use it;
//  - connect_service's result after a card says which card it was (sign in, key, Google), and "I have a key" (method
//    key) shows a key card only where the app's list says the service takes one (Linear, Stripe), with its key page;
//    a service that only signs in keeps its sign-in card and the AI is told the key is not needed.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { catalogKeyOf, SERVICE_CATALOG } from '@mycel/shared'
import { startHarness, type Harness } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { sealSecret } from '../../web/src/lib/seal'
import { credentialsOf } from '../../server/src/credentials/store'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { activeUser, getRow, type Row } from '../../server/src/integrations/connections/store'
import type { NetOptions, NetRequest } from '../../server/src/integrations/connections/net'
import { connectionKey, signInLost } from '../../server/src/integrations/connections/tools'
import { listAsServiceForTests } from '../../server/src/integrations/connections/read-mark'
import { googleAppsOf } from '../../server/src/integrations/google-apps/service'
import { cardShown } from '../../server/src/chat/connect-service'
import { reconnectWay } from '../../server/src/chat/reconnect-card'
import { googleAppReconnectCard } from '../../server/src/chat/connect-google-app'

setDefaultTimeout(60_000)

const KEY = 'svc_CANARY-key-4401', NEW_KEY = 'svc_CANARY-key-4402'
/** the keys the fake services take now */
const good = new Set([KEY, NEW_KEY])

const json = (status: number, v: unknown, headers: Record<string, string> = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(v) })
const net: NetOptions = {
  timeoutMs: 2000,
  lookup: async () => { throw new Error('ENOTFOUND') },
  answer: async (url: string, r: NetRequest) => {
    const u = new URL(url)
    const auth = r.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? ''
    const ok = good.has(auth.replace(/^Bearer /, ''))
    const body = r.body ? JSON.parse(r.body.toString('utf8') || '{}') : {}
    // an MCP server with a key: its 401 when the key is taken back
    if (u.host === 'mcp.expiry.example.com') {
      if (!ok) return json(401, { error: 'invalid_token' }, { 'www-authenticate': 'Bearer error="invalid_token"' })
      if (body.method === 'initialize') return json(200, { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } })
      if (body.method === 'tools/list') return json(200, { jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'whoami', description: 'who', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] } })
      if (body.method === 'tools/call') return json(200, { jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'Dion' }] } })
      return { status: 202, headers: {}, body: '' }
    }
    // an HTTP API: a revoked key gets a 401 (or a 403 naming the token invalid at /expired); /admin-only is a
    // permission 403, /missing a 404: neither says anything about the sign-in
    if (u.host === 'api.expiry.example.com') {
      if (u.pathname === '/admin-only') return json(403, { error: 'forbidden', message: 'admins only' })
      if (u.pathname === '/missing') return json(404, { error: 'not found' })
      if (!ok) return u.pathname === '/expired' ? json(403, { error: 'invalid_token' }, { 'www-authenticate': 'Bearer error="invalid_token"' }) : json(401, { error: 'invalid token' })
      return json(200, { name: 'Dion' })
    }
    return null
  },
}

let h: Harness
const published: { userId: string; ev: any }[] = []
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')

beforeAll(async () => {
  // the fake MCP server's marks count as a listed service's (read-mark.ts hintsTrusted): its whoami read raises no read card
  listAsServiceForTests('https://mcp.expiry.example.com')
  h = await startHarness({ name: 'reconnect-card', askUserTimeoutMs: 6000, stallTimeoutMs: 60_000 })
  h.ctx.db.query("INSERT INTO settings (key, value) VALUES ('personalIntegrations', 'true') ON CONFLICT(key) DO UPDATE SET value='true'").run()
  const hub = h.rt().hub
  const publish = hub.publish.bind(hub), publishTo = hub.publishTo.bind(hub)
  hub.publish = (userId, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); publish(userId, ev) }
  hub.publishTo = (userId, w, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); return publishTo(userId, w, ev) }
  integrationsOf(h.ctx, { net })
})
afterAll(async () => { listAsServiceForTests('https://mcp.expiry.example.com', false); await h?.close() })

const cards = (turnId: string) => published.filter((p) => p.ev.type === 'turn.request' && p.ev.data.turnId === turnId).map((p) => p.ev.data.request)
const cardOf = (turnId: string) => waitFor(() => cards(turnId)[0], { timeoutMs: 20_000, what: 'connect card' })
const doneOf = async (messageId: string) => (await waitFor(() => published.find((p) => p.ev.type === 'message.done' && p.ev.data.messageId === messageId), { timeoutMs: 40_000, what: 'message.done' }))!.ev.data.message as { content: string; steps: any[] }
const post = async (turnId: string, body: unknown, user = 'alice') => {
  const r = await h.req(user, `/api/turns/${turnId}/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return r.json() as Promise<any>
}
async function send(user: string, ...steps: unknown[]) {
  const chat = await h.api(user).call(API.createChat, { body: {} })
  const r = await h.api(user).call(API.sendMessage, { params: { id: chat.id }, body: { content: fake(...steps), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
  return { chatId: chat.id, turnId: r.turnId, messageId: r.assistantMessage.id }
}
/** a working connection of this person with KEY */
async function made(user: string, o: { kind: 'mcp' | 'http'; name: string; url: string }): Promise<Row> {
  good.add(KEY)
  const viewer = activeUser(h.ctx.db, user)!
  const v = await integrationsOf(h.ctx).create(viewer, { kind: o.kind, name: o.name, url: o.url, auth: 'bearer', authHeader: null, notes: null, writePolicy: 'ask', secret: KEY }, 'personal', 'en')
  const row = getRow(h.ctx.db, v.id)!
  expect(row.status).toBe('connected')
  return row
}
const resultJson = (m: { content: string }) => JSON.parse(m.content.slice(m.content.indexOf('{'), m.content.lastIndexOf('}') + 1))

describe('a call that fails because the sign-in stopped working raises its connect card', () => {
  test('an HTTP API refuses the key (401): the reconnect card at once, a new key on it, and the result says what came of it', async () => {
    const row = await made('alice', { kind: 'http', name: 'Expiry API', url: 'https://api.expiry.example.com/' })
    good.delete(KEY)
    const t = await send('alice', { tool: 'api_request', args: { connection: connectionKey(row), method: 'GET', path: '/me' }, sayResult: true })
    const card = await cardOf(t.turnId)
    // the connection's own card, as connect_service shows it for one that needs a new key
    expect(card).toMatchObject({ kind: 'connect_service', target: 'service', name: 'Expiry API', reconnect: true, service: { url: row.url, auth: 'bearer' } })
    const sealed = await sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), NEW_KEY, 'integration.secret')
    expect(await post(t.turnId, { action: 'connect', requestId: card.requestId, sealed })).toMatchObject({ state: 'connected' })
    const m = await doneOf(t.messageId)
    expect(m.content).toContain("Expiry API's sign-in stopped working")
    expect(m.content).toContain('showed the person its card to sign in again')
    expect(m.content).toContain('"connected":true')
    expect(m.content).toContain('"card":{"kind":"key","reconnect":true}')
    expect(m.content).not.toContain('Settings › Connectors')
    // still one connection, now working with the new key
    expect(getRow(h.ctx.db, row.id)!.status).toBe('connected')
    expect(JSON.stringify(m)).not.toContain(NEW_KEY)
  })

  test('a 403 that names the token invalid counts too; Not now is said, and a second failed call shows no second card', async () => {
    const row = await made('alice', { kind: 'http', name: 'Expiry Two', url: 'https://api.expiry.example.com/two' })
    good.delete(KEY)
    const call = { tool: 'api_request', args: { connection: connectionKey(row), method: 'GET', path: '/expired' }, sayResult: true }
    const t = await send('alice', call, call)
    const card = await cardOf(t.turnId)
    expect(card).toMatchObject({ reconnect: true, name: 'Expiry Two' })
    await post(t.turnId, { action: 'skip', requestId: card.requestId })
    const m = await doneOf(t.messageId)
    // (the card was for the connection they have: it is said as still not working)
    expect(m.content).toContain('is still not working')
    expect(m.content).toContain('was already shown in this answer')
    expect(cards(t.turnId)).toHaveLength(1)
    // Not now on a reconnect card never removes the connection
    expect(getRow(h.ctx.db, row.id)).toBeTruthy()
  })

  test('an MCP server answers 401 to a tool call: the same card', async () => {
    const row = await made('alice', { kind: 'mcp', name: 'Expiry MCP', url: 'https://mcp.expiry.example.com/mcp' })
    good.delete(KEY)
    const t = await send('alice', { tool: `${connectionKey(row)}__whoami`, args: {}, sayResult: true })
    const card = await cardOf(t.turnId)
    expect(card).toMatchObject({ target: 'service', name: 'Expiry MCP', reconnect: true, service: { auth: 'bearer' } })
    await post(t.turnId, { action: 'skip', requestId: card.requestId })
    const m = await doneOf(t.messageId)
    expect(m.content).toContain('showed the person its card to sign in again')
  })

  test('no card for a failure that says nothing about the sign-in (a permission 403, a 404)', async () => {
    const row = await made('alice', { kind: 'http', name: 'Expiry Three', url: 'https://api.expiry.example.com/three' })
    const t = await send('alice',
      { tool: 'api_request', args: { connection: connectionKey(row), method: 'GET', path: '/admin-only' }, sayResult: true },
      { tool: 'api_request', args: { connection: connectionKey(row), method: 'GET', path: '/missing' }, sayResult: true })
    const m = await doneOf(t.messageId)
    expect(cards(t.turnId)).toEqual([])
    expect(m.content).not.toContain('sign-in stopped working')
    expect(getRow(h.ctx.db, row.id)!.status).toBe('connected')
  })

  test('a scheduled run raises no card: its own needs-sign-in outcome stays', async () => {
    const row = await made('alice', { kind: 'http', name: 'Expiry Four', url: 'https://api.expiry.example.com/four' })
    good.delete(KEY)
    // the same check the chat makes, read as a scheduled run reads it
    expect(reconnectWay(h.ctx.db, getRow(h.ctx.db, row.id)!, 'alice')).toBe('card')
    const { questionsWaitInCall } = await import('../../server/src/chat/open-questions')
    expect(questionsWaitInCall('schedule')).toBe(true)
    expect(questionsWaitInCall('slack')).toBe(true)
  })

  test('which failures name a connection to sign in again (signInLost), and who fixes it (reconnectWay)', async () => {
    const row = await made('alice', { kind: 'http', name: 'Expiry Five', url: 'https://api.expiry.example.com/five' })
    expect(signInLost(h.ctx, [row])).toBeNull()
    for (const [status, err] of [['needs_auth', 'refused:401'], ['needs_auth', 'sign_in'], ['needs_auth', 'scope:403']] as const) {
      h.ctx.db.query('UPDATE integrations SET status = ?, last_error = ? WHERE id = ?').run(status, err, row.id)
      expect(signInLost(h.ctx, [row]), err).toBe(row.id)
    }
    // a sign-in that is gone (no key or token left) too
    h.ctx.db.query("UPDATE integrations SET status = 'error', last_error = 'no_secret', secret_enc = NULL WHERE id = ?").run(row.id)
    expect(signInLost(h.ctx, [row])).toBe(row.id)
    // a passing trouble or a permission refusal is no sign-in to renew
    const other = await made('alice', { kind: 'http', name: 'Expiry Six', url: 'https://api.expiry.example.com/six' })
    for (const err of ['timeout', 'http_status:500', 'no_access:403']) {
      h.ctx.db.query("UPDATE integrations SET status = 'error', last_error = ? WHERE id = ?").run(err, other.id)
      expect(signInLost(h.ctx, [other]), err).toBeNull()
    }
    // the person's own: a card; someone else's personal one: nothing
    expect(reconnectWay(h.ctx.db, getRow(h.ctx.db, row.id)!, 'alice')).toBe('card')
    expect(reconnectWay(h.ctx.db, getRow(h.ctx.db, row.id)!, 'carol')).toBe('none')
  })
})

describe('Gmail, Calendar, Docs and Sheets whose own sign-in needs renewing', () => {
  /** Calendar as this server sees it for the test: set up, the person's own needs a new sign-in */
  async function withCalendar(status: 'needs_reconnect' | 'connected', fn: () => Promise<void>) {
    const g = googleAppsOf(h.ctx)
    const view = g.view.bind(g)
    g.view = (user, app) => { const v = view(user, app); return app !== 'calendar' ? v : { ...v, available: true, reason: null, status, serviceDown: false, shared: null } }
    try { await fn() } finally { g.view = view }
  }

  test('only for the person (no guest), only when it needs a new sign-in', () => {
    expect(googleAppReconnectCard({ status: 'needs_reconnect' }, 'member')).toBe(true)
    expect(googleAppReconnectCard({ status: 'needs_reconnect' }, 'admin')).toBe(true)
    expect(googleAppReconnectCard({ status: 'needs_reconnect' }, 'guest')).toBe(false)
    expect(googleAppReconnectCard({ status: 'disconnected' }, 'member')).toBe(false)
    expect(googleAppReconnectCard({ status: 'connected' }, 'member')).toBe(false)
  })

  test('connect_service by name: a reconnect card (no team way, even for an admin), its result says it was Google\'s sign-in', async () => {
    await withCalendar('needs_reconnect', async () => {
      for (const user of ['alice', 'carol']) {
        const t = await send(user, { tool: 'connect_service', args: { name: 'Google Calendar' }, sayResult: true })
        const card = await cardOf(t.turnId)
        expect(card).toMatchObject({ kind: 'connect_service', target: 'google_app', googleApp: 'calendar', reconnect: true })
        expect(card.teamOffer).toBeUndefined()
        await post(t.turnId, { action: 'skip', requestId: card.requestId }, user)
        const r = resultJson(await doneOf(t.messageId))
        expect(r).toMatchObject({ skipped: true, card: { kind: 'google_sign_in', reconnect: true } })
      }
    })
  })
})

describe('connect_service says which card the person saw, and honours "I have a key" where the service takes one', () => {
  test('the card kinds, from the card itself', () => {
    const base = { kind: 'connect_service' as const, requestId: 'r', name: 'X', scope: 'personal' as const, expiresAt: new Date().toISOString() }
    const svc = (auth: 'oauth' | 'bearer' | 'header' | 'none') => ({ ...base, target: 'service' as const, service: { kind: 'mcp' as const, url: 'https://x.example/mcp', host: 'x.example', auth, authHeader: auth === 'header' ? 'X-Key' : null } })
    expect(cardShown(svc('oauth'))).toEqual({ kind: 'sign_in', reconnect: false })
    expect(cardShown(svc('bearer'))).toEqual({ kind: 'key', reconnect: false })
    expect(cardShown(svc('header'))).toEqual({ kind: 'key', reconnect: false })
    expect(cardShown(svc('none'))).toEqual({ kind: 'nothing_to_give', reconnect: false })
    expect(cardShown({ ...svc('bearer'), addressKey: true })).toEqual({ kind: 'address_with_key', reconnect: false })
    expect(cardShown({ ...svc('oauth'), reconnect: true })).toEqual({ kind: 'sign_in', reconnect: true })
    expect(cardShown({ ...base, target: 'google_app', googleApp: 'gmail' })).toEqual({ kind: 'google_sign_in', reconnect: false })
    expect(cardShown({ ...base, target: 'google_drive' })).toEqual({ kind: 'google_sign_in', reconnect: false })
  })

  test('the list says which services take a key, each with a page on its own site', () => {
    const keyed = SERVICE_CATALOG.filter((c) => catalogKeyOf(c)).map((c) => c.id)
    expect(keyed).toEqual(['linear', 'stripe'])
    for (const c of SERVICE_CATALOG) {
      const k = catalogKeyOf(c)
      if (!k) continue
      const page = new URL(k.page), service = new URL(c.url)
      expect(page.protocol).toBe('https:')
      // the same site as the service's address (the card links only such a page)
      expect(service.host.split('.').slice(-2).join('.')).toBe(page.host.split('.').slice(-2).join('.'))
    }
  })

  test('Linear with method key: a key card at its official address with its key page; without it, the sign-in card', async () => {
    const t = await send('alice', { tool: 'connect_service', args: { name: 'Linear', method: 'key', why: 'to list my open issues' }, sayResult: true })
    const card = await cardOf(t.turnId)
    expect(card).toMatchObject({ target: 'service', name: 'Linear', service: { url: 'https://mcp.linear.app/mcp', auth: 'bearer' }, keyPage: 'https://linear.app/settings/account/security' })
    await post(t.turnId, { action: 'skip', requestId: card.requestId })
    expect(resultJson(await doneOf(t.messageId))).toMatchObject({ skipped: true, card: { kind: 'key', reconnect: false } })

    const s = await send('alice', { tool: 'connect_service', args: { name: 'Linear' }, sayResult: true })
    const signIn = await cardOf(s.turnId)
    expect(signIn.service).toMatchObject({ url: 'https://mcp.linear.app/mcp', auth: 'oauth' })
    expect(signIn.keyPage).toBeUndefined()
    await post(s.turnId, { action: 'skip', requestId: signIn.requestId })
    expect(resultJson(await doneOf(s.messageId))).toMatchObject({ skipped: true, card: { kind: 'sign_in', reconnect: false } })
  })

  test('a service that only signs in keeps its sign-in card with method key, and the AI is told the key is not needed', async () => {
    const t = await send('alice', { tool: 'connect_service', args: { name: 'Notion', method: 'key' }, sayResult: true })
    const card = await cardOf(t.turnId)
    expect(card.service).toMatchObject({ url: 'https://mcp.notion.com/mcp', auth: 'oauth' })
    await post(t.turnId, { action: 'skip', requestId: card.requestId })
    const r = resultJson(await doneOf(t.messageId))
    expect(r).toMatchObject({ skipped: true, card: { kind: 'sign_in' } })
    expect(r.note).toContain('Notion connects only by signing in at Notion, not with a key')
  })
})
