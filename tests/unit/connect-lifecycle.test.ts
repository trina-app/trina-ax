// A connection's whole life from the chat, for every service (two real owner cases, made general): a wrong address is
// said as the address (the service named the path its key is for), a working key can be changed on the same card
// (checked before it replaces the old one), a broken team connection is fixed on a card by an owner or admin, one more
// connection of a service is possible, and the words never assert one cause for a 403 or say "sign in" for a key.
// On fakes only (never a real service or key).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type Locale } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { sealSecret } from '../../web/src/lib/seal'
import { credentialsOf } from '../../server/src/credentials/store'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { accessOf, activeUser, getRow } from '../../server/src/integrations/connections/store'
import type { NetOptions, NetRequest } from '../../server/src/integrations/connections/net'
import { wrongBase } from '../../server/src/integrations/connections/refusal'
import { reasonText, TEXT } from '../../server/src/integrations/connections/text'
import { integrationToolProvider } from '../../server/src/integrations/connections/tools'
import { CONNECT_RULE } from '../../server/src/chat/prompt'

setDefaultTimeout(60_000)
const LOCALES: Locale[] = ['ko', 'en', 'id', 'ja', 'es', 'zh']
const KEY = 'svc_CANARY-key-1111', NEW_KEY = 'svc_CANARY-key-2222'
/** which keys the fake MCP service takes now */
const good = new Set([KEY, NEW_KEY])

const net: NetOptions = {
  timeoutMs: 2000,
  lookup: async () => { throw new Error('ENOTFOUND') },
  answer: async (url: string, r: NetRequest) => {
    const u = new URL(url)
    const json = (status: number, v: unknown, headers: Record<string, string> = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(v) })
    const auth = r.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? ''
    const body = r.body ? JSON.parse(r.body.toString('utf8') || '{}') : {}
    // a web app whose API is under /api/*: its first page refuses a key with the path it is for
    if (u.host === 'pm.example.com') {
      if (u.pathname.startsWith('/api/')) return auth === `Bearer ${KEY}` ? json(200, { ok: true }) : json(401, { error: 'invalid token' })
      return json(403, { error: 'PAT is for /api/* only' })
    }
    if (u.host === 'mcp.svc.example.com') {
      if (!good.has(auth.replace(/^Bearer /, ''))) return json(401, { error: 'invalid token' }, { 'www-authenticate': 'Bearer' })
      if (body.method === 'initialize') return json(200, { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } })
      if (body.method === 'tools/list') return json(200, { jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'whoami', description: 'who', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] } })
      return { status: 202, headers: {}, body: '' }
    }
    return null
  },
}

describe('a wrong address said as the address (refusal.ts wrongBase)', () => {
  test('the service names the path its key is for; a 403 at a first page; else not the address', () => {
    expect(wrongBase('https://pm.example.com/', 403, 'PAT is for /api/* only')).toBe('wrong_base:403:/api/*')
    expect(wrongBase('https://pm.example.com/v2', 401, 'use "/api/cli" with this token')).toBe('wrong_base:401:/api/cli')
    expect(wrongBase('https://pm.example.com/api/cli', 403, 'PAT is for /api/* only')).toBeNull()
    expect(wrongBase('https://pm.example.com/', 403, '')).toBe('wrong_base:403')
    expect(wrongBase('https://pm.example.com/', 401, 'invalid token')).toBeNull()
    expect(wrongBase('https://pm.example.com/api', 403, 'not allowed for this account')).toBeNull()
  })

  test('the words: the address, the path named, in six languages; a 403 asserts no cause; a key never "signs in"', () => {
    for (const L of LOCALES) {
      expect(reasonText('wrong_base:403:/api/*', L)).toContain('/api/*')
      expect(reasonText('wrong_base:403', L)).toBe(TEXT.wrong_base_bare[L])
      expect(reasonText('scope:403', L, undefined, 'X', true)).toBe(TEXT.key_scope[L])
    }
    expect(reasonText('wrong_base:403:/api/*', 'ko')).toContain('주소가 맞지 않는 것 같아요')
    // the 403 of the owner's case before: "로그인은 됐지만 … 소유자에게 켜 달라고" asserted one cause
    for (const w of [TEXT.no_access.ko, TEXT.no_access_bare.ko, TEXT.key_scope.ko, TEXT.unreachable.ko]) expect(w).not.toContain('로그인')
    expect(TEXT.no_access.ko).toContain('서비스의 답')
    expect(TEXT.unreachable.ko).toContain('지금 서비스가 응답하지 않아요')
    for (const L of LOCALES) expect(TEXT.oauth_unsupported[L]).not.toMatch(/API/)
  })
})

describe('the chat card through a connection\'s life', () => {
  let h: Harness
  const published: { userId: string; ev: any }[] = []
  const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
  beforeAll(async () => {
    h = await startHarness({ name: 'connect-lifecycle', askUserTimeoutMs: 6000, stallTimeoutMs: 60_000 })
    h.ctx.db.query("INSERT INTO settings (key, value) VALUES ('personalIntegrations', 'true') ON CONFLICT(key) DO UPDATE SET value='true'").run()
    const hub = h.rt().hub
    const publish = hub.publish.bind(hub), publishTo = hub.publishTo.bind(hub)
    hub.publish = (userId, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); publish(userId, ev) }
    hub.publishTo = (userId, w, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); return publishTo(userId, w, ev) }
    integrationsOf(h.ctx, { net })
  })
  afterAll(async () => { await h?.close() })
  const cardOf = (turnId: string) => waitFor(() => published.find((p) => p.ev.type === 'turn.request' && p.ev.data.turnId === turnId)?.ev.data.request, { timeoutMs: 20_000, what: 'card' })
  const doneOf = async (messageId: string) => (await waitFor(() => published.find((p) => p.ev.type === 'message.done' && p.ev.data.messageId === messageId), { timeoutMs: 40_000, what: 'message.done' }))!.ev.data.message as { content: string }
  const post = async (who: string, turnId: string, body: unknown) => (await h.req(who, `/api/turns/${turnId}/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>
  const send = async (who: string, args: Record<string, unknown>) => {
    const chat = await h.api(who).call(API.createChat, { body: {} })
    return h.api(who).call(API.sendMessage, { params: { id: chat.id }, body: { content: fake({ tool: 'connect_service', args, sayResult: true }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
  }
  const sealed = async (k: string) => sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), k, 'integration.secret')
  const create = (who: string, scope: 'personal' | 'team', name: string) => integrationsOf(h.ctx).create(activeUser(h.ctx.db, who)!, { kind: 'mcp', name, url: 'https://mcp.svc.example.com/mcp', auth: 'bearer', authHeader: null, notes: null, writePolicy: 'ask', secret: KEY, ...(scope === 'team' ? { access: { everyone: true, groups: [], users: [] } } : {}) }, scope, 'en')

  test('an HTTP API saved at a site\'s first page: the service named the path its key is for, so the address is said wrong', async () => {
    const r = await integrationsOf(h.ctx).create(activeUser(h.ctx.db, 'alice')!, { kind: 'http', name: 'PM', url: 'https://pm.example.com/', auth: 'bearer', authHeader: null, notes: null, writePolicy: 'ask', secret: KEY }, 'personal', 'ko')
    expect(getRow(h.ctx.db, r.id)).toMatchObject({ status: 'error', last_error: 'wrong_base:403:/api/*' })
    expect(r.lastError).toContain('주소가 맞지 않는 것 같아요')
    expect(r.lastError).not.toContain('로그인')
    await integrationsOf(h.ctx).remove(activeUser(h.ctx.db, 'alice')!, r.id)
  })

  test('change the key of a working connection: the same card; a wrong new key keeps the old one working; a right one replaces it', async () => {
    const made = await create('alice', 'personal', 'Svc')
    expect(made.status).toBe('connected')
    // asked without replaceKey: nothing to fix, no card (as before)
    const plain = await send('alice', { name: 'Svc', connection: made.id })
    expect((await doneOf(plain.assistantMessage.id)).content).toContain('does not need a new sign-in or key now')
    const t = await send('alice', { name: 'Svc', connection: made.id, replaceKey: true })
    const card = await cardOf(t.turnId)
    expect(card).toMatchObject({ reconnect: true, replaceKey: true, service: { auth: 'bearer' } })
    const wrong = await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, sealed: await sealed('svc_wrong') })
    expect(wrong, JSON.stringify(wrong)).toMatchObject({ state: 'retry' })
    expect(wrong.lastError).toContain('The current key was kept.')
    // the old key still works: connected, and a check goes through with it
    expect(getRow(h.ctx.db, made.id)!.status).toBe('connected')
    expect((await integrationsOf(h.ctx).refresh(activeUser(h.ctx.db, 'alice')!, made.id, 'en')).status).toBe('connected')
    good.delete(KEY)
    const ok = await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, sealed: await sealed(NEW_KEY) })
    expect(ok.state).toBe('connected')
    expect((await integrationsOf(h.ctx).refresh(activeUser(h.ctx.db, 'alice')!, made.id, 'en')).status).toBe('connected')
    good.add(KEY)
    await doneOf(t.assistantMessage.id)
    // by its address too, and "one more" makes a second connection instead
    const again = await send('alice', { name: 'Svc', url: 'https://mcp.svc.example.com/mcp', kind: 'mcp', auth: 'bearer', replaceKey: true })
    expect(await cardOf(again.turnId)).toMatchObject({ reconnect: true, replaceKey: true })
    await post('alice', again.turnId, { action: 'skip', requestId: (await cardOf(again.turnId)).requestId })
    const more = await send('alice', { name: 'Svc work', url: 'https://mcp.svc.example.com/mcp', kind: 'mcp', auth: 'bearer', another: true })
    const second = await cardOf(more.turnId)
    expect(second.reconnect).toBeUndefined()
    expect((await post('alice', more.turnId, { action: 'connect', requestId: second.requestId, sealed: await sealed(KEY) })).state).toBe('connected')
    expect((h.ctx.db.query("SELECT count(*) AS n FROM integrations WHERE owner_user_id = 'alice' AND url = 'https://mcp.svc.example.com/mcp'").get() as { n: number }).n).toBe(2)
    expect(JSON.stringify(published)).not.toContain(NEW_KEY)
  })

  test('a team connection that does not work: an owner or admin fixes it on a card here; who may use it stays; a member is told to ask', async () => {
    const team = await create('carol', 'team', 'Team svc')
    h.ctx.db.query("UPDATE integrations SET status = 'needs_auth', last_error = 'refused:401' WHERE id = ?").run(team.id)
    // the instructions name who added it, and tell the admin to fix it with the card
    const chat = await h.api('carol').call(API.createChat, { body: {} })
    const b = integrationToolProvider(h.ctx).build({ userId: 'carol', chatId: chat.id, turnId: 't-life', browser: false, scheduled: false })
    const line = (b.prompt ?? '').split('\n').find((l) => l.startsWith('- Team svc')) ?? `NO LINE: ${b.prompt}`
    expect(line, b.prompt ?? '').toContain(`call connect_service with connection "${team.id}"`)
    expect(line).toMatch(/added by /)
    const t = await send('carol', { name: 'Team svc', connection: team.id })
    const card = await cardOf(t.turnId)
    expect(card).toMatchObject({ reconnect: true, scope: 'team' })
    const before = accessOf(h.ctx.db, team.id)
    expect((await post('carol', t.turnId, { action: 'connect', requestId: card.requestId, sealed: await sealed(KEY) })).state).toBe('connected')
    expect(accessOf(h.ctx.db, team.id)).toEqual(before)
    await doneOf(t.assistantMessage.id)
  })

  test('the AI\'s rule: change a key on the card whatever the state, plain words on the card, never read a key', () => {
    for (const w of ['replaceKey true', 'whatever the connection\'s state', 'never say it cannot be changed', 'another true', 'plain words, never CLI, PAT, token, API or MCP', 'only on the person\'s own click or OK']) expect(CONNECT_RULE).toContain(w)
  })
})
