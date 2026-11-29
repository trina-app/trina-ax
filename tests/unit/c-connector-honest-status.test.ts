// A connector says "not connected" only on clear evidence, and a real call decides the rest
// (docs/decisions/20261129-connector-honest-status.md). The owner connected AI PM (an HTTP API with a personal access
// token) on a chat card: the step said "연결 안 됨", and moments later the AI read the account through the same
// connection. The check had been one GET of the base address, which no API documents as an endpoint.
//
// Measured on a fake that behaves like AI PM (never the real service): its base address answers 404 (or 500, or
// nothing in time), `/api/cli/me` answers 200 with the right PAT and 401 with any other, and a revoked PAT is refused.
//  - a 401 at the check: needs a new key (clear evidence), never "not checked yet";
//  - an unclear check (404, 500, a timeout): "not checked yet" in every language, still offered to the AI, its
//    instructions say to confirm it with one harmless read call; the AI's real call that answers 2xx makes it
//    connected, a real 401 (or a 403 invalid_token) makes it need a new key, any other answer changes nothing;
//  - a DNS failure stays a clear error;
//  - the chat card: after an unclear check it closes as saved (step "저장됨 · 확인 전", never "연결 안 됨"), the AI is told to verify, the same answer goes on with
//    api_request, and its 2xx call flips the connection to connected;
//  - a site's own first page as an MCP address is said plainly to be no MCP or API address;
//  - the AI says a connection works only after its own call did (one rule in its instructions);
//  - wording: the key label is "API 키(토큰)" in Korean, every new string in six languages.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type Locale } from '@mycel/shared/api'
import { STEP_TEXT } from '@mycel/shared'
import { makeCApp, type CApp, type Person } from '../lib/c-app'
import { startHarness, type Harness } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { sealSecret } from '../../web/src/lib/seal'
import { credentialsOf } from '../../server/src/credentials/store'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { NetError, type NetOptions, type NetRequest } from '../../server/src/integrations/connections/net'
import { getRow, unconfirmedRow } from '../../server/src/integrations/connections/store'
import { TEXT, unclearCode, unconfirmedText } from '../../server/src/integrations/connections/text'
import { CONNECTION_CLAIM_RULE, integrationToolProvider } from '../../server/src/integrations/connections/tools'
import { ko } from '../../web/src/i18n/ko'
import { en } from '../../web/src/i18n/en'
import { id as idL } from '../../web/src/i18n/id'
import { ja } from '../../web/src/i18n/ja'
import { es } from '../../web/src/i18n/es'
import { zh } from '../../web/src/i18n/zh'

setDefaultTimeout(60_000)

const PAT = 'aipm_CANARY-pat-5521'
const OTHER = 'aipm_CANARY-other-8830'
const BASE = 'https://aipm.test'
const LOCALES: Locale[] = ['ko', 'en', 'id', 'ja', 'es', 'zh']

/** AI PM as this test needs it: `/api/cli/me` is its who-am-I; everything else at the base is the web app */
class AiPm {
  base: number | 'timeout' = 404
  revoked = new Set<string>()
  calls: { path: string; auth: string }[] = []
  net(): NetOptions {
    return {
      timeoutMs: 2000,
      lookup: async () => { throw new Error('ENOTFOUND') },
      answer: async (url: string, r: NetRequest) => {
        const u = new URL(url)
        if (u.host !== 'aipm.test') return null
        const auth = r.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? ''
        this.calls.push({ path: u.pathname, auth: auth ? 'Bearer …' : '' })
        const token = /^Bearer (.+)$/.exec(auth)?.[1] ?? ''
        const ok = token === PAT && !this.revoked.has(token)
        const json = (status: number, v: unknown, headers: Record<string, string> = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(v) })
        if (u.pathname === '/api/cli/me') return ok ? json(200, { name: 'Dion', workspace: 'Potenlab' }) : json(401, { error: 'invalid token' })
        if (u.pathname === '/api/cli/expired') return json(403, { error: 'invalid_token' }, { 'www-authenticate': 'Bearer error="invalid_token"' })
        if (u.pathname === '/api/cli/admin-only') return json(403, { error: 'forbidden', message: 'admins only' })
        // the base: a PAT that is wrong is refused, else the web app's answer (a 404 page, a 500, or nothing in time)
        if (token && !ok) return json(401, { error: 'invalid token' })
        if (this.base === 'timeout') throw new NetError('timeout')
        return { status: this.base, headers: { 'content-type': 'text/html' }, body: '<!doctype html><title>AI PM</title>' }
      },
    }
  }
}

describe('the check and the real call (service)', () => {
  let A: CApp
  const pm = new AiPm()
  beforeAll(async () => {
    A = await makeCApp('c-connector-honest-status')
    integrationsOf(A.ctx, { net: pm.net() })
  })
  afterAll(async () => { await A?.close() })
  const send = (as: Person, method: string, p: string, body?: unknown) =>
    A.json(p, { method, as, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
  const add = async (secret: string, url = BASE) => (await send('alice', 'POST', '/api/integrations', { kind: 'http', name: 'AI PM', url, auth: 'bearer', secret, notes: 'GET /api/cli/me says who the token is' })).body
  const get = async (id: string) => ((await send('alice', 'GET', '/api/integrations')).body.items as any[]).find((x) => x.id === id)
  const prompt = (user: Person) => { const chat = A.chat(user); return integrationToolProvider(A.ctx).build({ userId: user, chatId: chat, turnId: A.turn(user, chat), browser: false, scheduled: false }) }
  const apiCall = (id: string, path: string) => integrationsOf(A.ctx).apiRequest(getRow(A.ctx.db, id)!, `${BASE}${path}`, { method: 'GET', body: null, contentType: null })

  test('a wrong PAT: 401 at the check is clear evidence, it needs a new key (never "not checked yet")', async () => {
    const r = await add(OTHER)
    expect(r).toMatchObject({ status: 'needs_auth', lastErrorReason: 'refused' })
    expect(r.unconfirmed).toBeUndefined()
    expect(JSON.stringify(r)).not.toContain(OTHER)
    await send('alice', 'DELETE', `/api/integrations/${r.id}`)
  })

  let id = ''
  test('the right PAT, the base answers 404: "not checked yet", never an error; still offered to the AI with "confirm it first"', async () => {
    pm.base = 404
    const r = await add(PAT)
    id = r.id
    expect(r).toMatchObject({ status: 'error', unconfirmed: true, lastErrorReason: 'http_status' })
    expect(r.lastError).toBe(TEXT.unconfirmed.en.replace('{why}', TEXT.http_check.en.replace('{status}', '404')))
    expect(getRow(A.ctx.db, id)!.last_error).toBe('http_status:404')
    const b = prompt('alice')
    expect(b.tools.map((t) => t.name)).toContain('api_request')
    const line = (b.prompt ?? '').split('\n').find((l) => l.startsWith('- AI PM'))!
    expect(line).toContain('not confirmed yet')
    expect(line).toContain('one harmless read call')
    expect(line).not.toMatch(/not usable|needs its key/)
  })

  test('the AI\'s real who-am-I call answers 200: connected, and the page says so', async () => {
    const res = await apiCall(id, '/api/cli/me')
    expect(res.status).toBe(200)
    const now = await get(id)
    expect(now).toMatchObject({ status: 'connected', lastError: null })
    expect(now.unconfirmed).toBeUndefined()
    expect(prompt('alice').prompt ?? '').not.toContain('not confirmed yet')
  })

  test('a call to a path this account may not use (a plain 403) changes nothing: one path is not the key', async () => {
    expect((await apiCall(id, '/api/cli/admin-only')).status).toBe(403)
    expect(await get(id)).toMatchObject({ status: 'connected' })
  })

  test('the PAT is revoked: the next real call\'s 401 flips it to "needs a new key"', async () => {
    pm.revoked.add(PAT)
    expect((await apiCall(id, '/api/cli/me')).status).toBe(401)
    expect(await get(id)).toMatchObject({ status: 'needs_auth', lastErrorReason: 'refused' })
    pm.revoked.clear()
    // a new key, checked again (the base still 404): not checked yet, not connected and not failed
    const r = (await send('alice', 'PATCH', `/api/integrations/${id}`, { secret: PAT })).body
    expect(r).toMatchObject({ status: 'error', unconfirmed: true })
  })

  test('a 403 that names the token invalid on a real call is a refused key too', async () => {
    expect((await apiCall(id, '/api/cli/expired')).status).toBe(403)
    expect(getRow(A.ctx.db, id)).toMatchObject({ status: 'needs_auth', last_error: 'refused:403' })
  })

  test('a base that answers 500, nothing in time, or its web page (200 HTML, no key needed): not checked yet as well', async () => {
    for (const base of [500, 'timeout', 200] as const) {
      pm.base = base
      const r = (await send('alice', 'POST', `/api/integrations/${id}/refresh`, {})).body
      expect(r, String(base)).toMatchObject({ status: 'error', unconfirmed: true })
      expect(r.lastError).toContain('Not checked yet.')
      expect(r.lastError).toContain('does not mean the key is wrong')
    }
    pm.base = 404
  })

  test('a name that does not resolve (DNS) is clear evidence: an error, not "not checked yet"', async () => {
    const r = await add(PAT, 'https://nowhere.example/api')
    expect(r).toMatchObject({ status: 'error', lastErrorReason: 'unreachable' })
    expect(r.unconfirmed).toBeUndefined()
  })

  test('which codes are unclear, and the words in every language', () => {
    for (const c of ['http_status:404', 'http_status:500', 'http_status:302', 'timeout', 'list_timeout', 'call_idle', 'too_large']) expect(unclearCode(c), c).toBe(true)
    for (const c of ['refused:401', 'refused:403', 'scope:403', 'no_access:403:x', 'unreachable', 'tls', 'private_address', 'not_mcp', 'redirect:302', null]) expect(unclearCode(c), String(c)).toBe(false)
    expect(unconfirmedRow({ status: 'error', last_error: 'timeout', local_app: null })).toBe(true)
    expect(unconfirmedRow({ status: 'connected', last_error: 'timeout', local_app: null })).toBe(false)
    for (const L of LOCALES) {
      for (const kind of ['http', 'mcp'] as const) {
        const w = unconfirmedText('http_status:404', kind, L)
        expect(w, `${L} ${kind}`).toContain('404')
        expect(w).not.toMatch(/[{}]/)
      }
      if (L !== 'en') expect(TEXT.unconfirmed[L], L).not.toBe(TEXT.unconfirmed.en)
    }
    // Korean reads the particle after the number as said aloud: 404(사백사) -> 로
    expect(unconfirmedText('http_status:404', 'http', 'ko')).toContain('HTTP 404로 답했어요')
    expect(unconfirmedText('timeout', 'http', 'ko')).toContain('아직 확인 못 했어요.')
    // never the words of a failure
    for (const L of LOCALES) expect(unconfirmedText('http_status:500', 'http', L)).not.toBe(TEXT.http_status[L])
  })
})

describe('the chat card: the AI checks the key, the status follows its call', () => {
  let h: Harness
  const pm = new AiPm()
  const published: { userId: string; ev: any }[] = []
  const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
  beforeAll(async () => {
    h = await startHarness({ name: 'connector-honest-card', askUserTimeoutMs: 6000, stallTimeoutMs: 60_000 })
    h.ctx.db.query("INSERT INTO settings (key, value) VALUES ('personalIntegrations', 'true') ON CONFLICT(key) DO UPDATE SET value='true'").run()
    const hub = h.rt().hub
    const publish = hub.publish.bind(hub), publishTo = hub.publishTo.bind(hub)
    hub.publish = (userId, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); publish(userId, ev) }
    hub.publishTo = (userId, w, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); return publishTo(userId, w, ev) }
    integrationsOf(h.ctx, { net: pm.net() })
  })
  afterAll(async () => { await h?.close() })
  const cardOf = (turnId: string) => waitFor(() => published.find((p) => p.ev.type === 'turn.request' && p.ev.data.turnId === turnId)?.ev.data.request, { timeoutMs: 20_000, what: 'connect card' })
  const doneOf = async (messageId: string) => (await waitFor(() => published.find((p) => p.ev.type === 'message.done' && p.ev.data.messageId === messageId), { timeoutMs: 40_000, what: 'message.done' }))!.ev.data.message as { content: string; steps: any[] }
  const post = async (turnId: string, body: unknown) => {
    const r = await h.req('alice', `/api/turns/${turnId}/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return r.json() as Promise<any>
  }

  test('after an unclear check the tool result says saved, not connected, and what to do', async () => {
    pm.base = 404
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    // the continuation writes nothing, so the words after the card (the result, said) stay in the answer
    const content = fake({ tool: 'connect_service', args: { name: 'AI PM Quiet', kind: 'http', url: `${BASE}/quiet`, auth: 'bearer' }, sayResult: true }, { afterContinue: [] })
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
    const card = await cardOf(r.turnId)
    const sealed = await sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), PAT, 'integration.secret')
    expect(await post(r.turnId, { action: 'connect', requestId: card.requestId, sealed })).toMatchObject({ state: 'unconfirmed' })
    const m = await doneOf(r.assistantMessage.id)
    expect(m.content).toContain('"saved":true')
    expect(m.content).toContain('"connected":false')
    expect(m.content).toContain('one harmless read call with api_request')
    expect(m.content).toContain('Never say it does not work before that call')
  })

  test('after an unclear check the card closes as saved, and the AI\'s who-am-I call connects it', async () => {
    pm.base = 404
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const content = fake(
      { tool: 'connect_service', args: { name: 'AI PM', kind: 'http', url: BASE, auth: 'bearer', why: 'to read my projects' }, sayResult: true },
      { afterContinue: [{ say: 'CONTINUED ' }, { echo: 'message' }, { say: ' | ' }, { tool: 'api_request', args: { connection: 'my_aipm', method: 'GET', path: '/api/cli/me' }, sayResult: true }] },
    )
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
    const card = await cardOf(r.turnId)
    expect(card).toMatchObject({ kind: 'connect_service', name: 'AI PM' })
    const sealed = await sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), PAT, 'integration.secret')
    const res = await post(r.turnId, { action: 'connect', requestId: card.requestId, sealed })
    // saved, never "could not connect": the card closes and the AI checks it
    expect(res).toMatchObject({ state: 'unconfirmed', status: 'error' })
    expect(res.lastError).toContain('Not checked yet.')
    const m = await doneOf(r.assistantMessage.id)
    // what the AI said after the card (the tool result) is not in the answer: the continuation answered
    expect(m.content).not.toContain('"saved":true')
    // the step: "Saved · not checked yet", never "Not connected"
    const step = m.steps.find((s) => s.tool === 'connect_service')
    expect(step.detail).toBe(STEP_TEXT.connectUnconfirmed.en)
    expect(step.detail).not.toBe(STEP_TEXT.connectNotConnected.en)
    // the same answer went on, told to confirm it first (never "is connected now"), and its who-am-I call answered 200
    const after = m.content.slice(m.content.indexOf('CONTINUED '))
    expect(after).toContain('is saved but not confirmed yet')
    expect(after).not.toContain('is connected now')
    expect(after).toContain('Dion')
    expect(pm.calls.some((c) => c.path === '/api/cli/me' && c.auth)).toBe(true)
    // the status follows that real call
    const row = h.ctx.db.query("SELECT status, last_error FROM integrations WHERE name = 'AI PM' AND owner_user_id = 'alice'").get()
    expect(row).toEqual({ status: 'connected', last_error: null })
    // the PAT never reached the AI or a step
    expect(JSON.stringify(m)).not.toContain(PAT)
  })

  test('a 401 on the card: stays for another key (clear evidence), no "saved" outcome', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const content = fake({ tool: 'connect_service', args: { name: 'AI PM Two', kind: 'http', url: `${BASE}/two`, auth: 'bearer' }, sayResult: true })
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
    const card = await cardOf(r.turnId)
    const sealed = await sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), OTHER, 'integration.secret')
    const res = await post(r.turnId, { action: 'connect', requestId: card.requestId, sealed })
    expect(res).toMatchObject({ state: 'retry', status: 'needs_auth' })
    await post(r.turnId, { action: 'skip', requestId: card.requestId })
    await doneOf(r.assistantMessage.id)
  })
})

describe('a site\'s own page as the address, and what the AI may claim', () => {
  // AI PM's site as it answers in public (checked without a key, 2026-11-29): its first page sends to /login (307)
  let A: CApp
  const SITE = 'https://site.test'
  const net: NetOptions = {
    timeoutMs: 2000,
    lookup: async () => { throw new Error('ENOTFOUND') },
    answer: async (url: string): Promise<{ status: number; headers: Record<string, string>; body: string } | null> => {
      const u = new URL(url)
      if (u.host !== 'site.test') return null
      if (u.pathname.startsWith('/api/')) return { status: 404, headers: { 'content-type': 'text/html' }, body: 'not found' }
      return { status: 307, headers: { location: `${SITE}/login`, 'content-type': 'text/plain' }, body: '' }
    },
  }
  beforeAll(async () => {
    A = await makeCApp('c-connector-site-page')
    integrationsOf(A.ctx, { net })
  })
  afterAll(async () => { await A?.close() })
  const send = (as: Person, method: string, p: string, body?: unknown) =>
    A.json(p, { method, as, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
  const prompt = (user: Person) => { const chat = A.chat(user); return integrationToolProvider(A.ctx).build({ userId: user, chatId: chat, turnId: A.turn(user, chat), browser: false, scheduled: false }) }

  test('an MCP connection saved at the site\'s first page (it sends to /login): said plainly, it is not an MCP or API address', async () => {
    const r = (await send('alice', 'POST', '/api/integrations', { kind: 'mcp', name: 'Site', url: `${SITE}/`, auth: 'bearer', secret: PAT })).body
    expect(r).toMatchObject({ status: 'error', lastErrorReason: 'not_endpoint', lastError: TEXT.not_endpoint.en })
    expect(r.unconfirmed).toBeUndefined()
    // an MCP address with a path keeps its own reason (only a site's first page is this)
    const deep = (await send('alice', 'POST', '/api/integrations', { kind: 'mcp', name: 'Deep', url: `${SITE}/somewhere`, auth: 'bearer', secret: PAT })).body
    expect(deep.lastErrorReason).toBe('redirect')
    expect(JSON.stringify([r, deep])).not.toContain(PAT)
    for (const x of [r, deep]) await send('alice', 'DELETE', `/api/integrations/${x.id}`)
  })

  test('an HTTP API at the site\'s first page (it sends to /login): not checked yet, never connected', async () => {
    const r = (await send('alice', 'POST', '/api/integrations', { kind: 'http', name: 'Site API', url: `${SITE}/`, auth: 'bearer', secret: PAT })).body
    expect(r).toMatchObject({ status: 'error', unconfirmed: true })
    expect(getRow(A.ctx.db, r.id)!.last_error).toBe('http_status:307')
    await send('alice', 'DELETE', `/api/integrations/${r.id}`)
  })

  test('a connection whose key was refused: the AI is told it is not connected and never to say it works, whatever else shows the account', async () => {
    const r = (await send('alice', 'POST', '/api/integrations', { kind: 'http', name: 'AI PM', url: `${SITE}/`, auth: 'bearer', secret: PAT })).body
    A.ctx.db.query("UPDATE integrations SET status = 'needs_auth', last_error = 'refused:401' WHERE id = ?").run(r.id)
    const b = prompt('alice')
    const text = b.prompt ?? ''
    expect(text).toContain(CONNECTION_CLAIM_RULE)
    expect(text.split('\n').find((l) => l.startsWith('- AI PM'))).toContain('not usable now')
    expect(b.tools.map((t) => t.name)).not.toContain('api_request')
    expect(CONNECTION_CLAIM_RULE).toContain('only after its own call')
  })
})

describe('wording', () => {
  const all = { ko, en, id: idL, ja, es, zh } as Record<Locale, Record<string, string>>
  test('the key field: "{name} key" (docs/decisions/20261129-connect-for-non-developers.md); the neutral words in six languages', () => {
    expect(ko['connect.key']).toBe('{name} 키')
    expect(en['connect.key']).toBe('{name} key')
    for (const L of LOCALES) {
      for (const k of ['connect.key', 'connect.saved', 'integrations.status.unconfirmed', 'integrations.savedUnconfirmed']) expect(all[L][k], `${L} ${k}`).toBeTruthy()
      expect(STEP_TEXT.connectUnconfirmed[L]).toBeTruthy()
    }
    expect(ko['integrations.status.unconfirmed']).toBe('아직 확인 못 했어요')
    expect(STEP_TEXT.connectUnconfirmed.ko).toBe('저장됨 · 확인 전')
  })
})
