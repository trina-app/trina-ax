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
import { callMessage, integrationsOf } from '../../server/src/integrations/connections/service'
import { McpError } from '../../server/src/integrations/connections/mcp'
import { accessOf, activeUser, getRow } from '../../server/src/integrations/connections/store'
import type { NetOptions, NetRequest } from '../../server/src/integrations/connections/net'
import { wrongBase } from '../../server/src/integrations/connections/refusal'
import { reasonText, TEXT } from '../../server/src/integrations/connections/text'
import { FIX_LISTED_FIRST, integrationToolProvider } from '../../server/src/integrations/connections/tools'
import { CONNECT_RULE } from '../../server/src/chat/prompt'

setDefaultTimeout(60_000)
const LOCALES: Locale[] = ['ko', 'en', 'id', 'ja', 'es', 'zh']
const KEY = 'svc_CANARY-key-1111', NEW_KEY = 'svc_CANARY-key-2222'
/** which keys the fake MCP service takes now */
const good = new Set([KEY, NEW_KEY])
/** runs once when the fake service is asked with this key (a change in Settings while a new key is tried) */
const RACE_KEY = 'svc_CANARY-key-race'
let onRace: (() => void) | null = null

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
    if (u.host === 'html.svc.example.com') return { status: 404, headers: { 'content-type': 'text/html' }, body: '<html>not found</html>' }
    if (u.host === 'boom.svc.example.com' && auth.includes('svc_boom')) throw new Error('boom')
    if (u.host === 'boom.svc.example.com') return json(200, { ok: true })
    if (u.host === 'mcp.svc.example.com' && auth === `Bearer ${RACE_KEY}` && onRace) { const f = onRace; onRace = null; f() }
    if (u.host === 'mcp.svc.example.com') {
      if (!good.has(auth.replace(/^Bearer /, '')) && auth !== `Bearer ${RACE_KEY}`) return json(401, { error: 'invalid token' }, { 'www-authenticate': 'Bearer' })
      if (body.method === 'initialize') return json(200, { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } })
      if (body.method === 'tools/list') return json(200, { jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'whoami', description: 'who', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] } })
      return { status: 202, headers: {}, body: '' }
    }
    return null
  },
}

describe('a wrong address said as the address (refusal.ts wrongBase)', () => {
  test('the service names the path its key is for; a 403 at a first page; else not the address', () => {
    // an MCP server (called at exactly its address): a named path the address is not under is the address
    expect(wrongBase('https://pm.example.com/', 403, 'PAT is for /api/* only')).toBe('wrong_base:403:/api/*')
    expect(wrongBase('https://pm.example.com/v2', 403, 'use "/api/cli" with this token')).toBe('wrong_base:403:/api/cli')
    // an HTTP API (every call is built under its base): a path below the base is reachable, never the address
    expect(wrongBase('https://pm.example.com/', 403, 'PAT is for /api/* only', true)).toBeNull()
    expect(wrongBase('https://pm.example.com/v2', 403, 'use "/api/cli" with this token', true)).toBe('wrong_base:403:/api/cli')
    expect(wrongBase('https://pm.example.com/', 403, '', true)).toBeNull()
    // a 401 refuses the key itself, whatever path its words name; never "//" or ".."
    expect(wrongBase('https://pm.example.com/v2', 401, 'Invalid token, see /docs/auth')).toBeNull()
    expect(wrongBase('https://pm.example.com/v2', 403, 'go to //evil.example/x')).toBeNull()
    expect(wrongBase('https://pm.example.com/v2', 403, 'use /api/../../etc')).toBeNull()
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

  test('a sign-in connection never reads "key", a key one never "sign in" (the owner\'s Higgsfield case, 2026-11-29)', () => {
    for (const L of LOCALES) {
      expect(reasonText('refused:401', L, undefined, 'X', 'sign_in')).toBe(TEXT.signin_refused[L])
      expect(reasonText('scope:403', L, undefined, 'X', 'sign_in')).toBe(TEXT.signin_scope[L])
      // a reader who cannot fix it: the team's sign-in, or the team's key
      expect(reasonText('refused:401', L, { address: true, key: false }, 'X', 'sign_in')).toBe(TEXT.signInMember[L])
      expect(reasonText('sign_in', L, { address: true, key: false }, 'X', 'sign_in')).toBe(TEXT.signInMember[L])
      expect(reasonText('refused:401', L, { address: true, key: false }, 'X', true)).toBe(TEXT.keyMemberKey[L])
      // not known how it signs in: both, as before
      expect(reasonText('refused:401', L, { address: true, key: false })).toBe(TEXT.keyMember[L])
    }
    for (const w of [TEXT.signin_refused, TEXT.signin_scope, TEXT.signInMember]) { expect(w.ko).not.toContain('키'); expect(w.en).not.toMatch(/\bkey\b/i) }
    for (const w of [TEXT.key_wrong, TEXT.key_scope, TEXT.keyMemberKey]) { expect(w.ko).not.toContain('로그인'); expect(w.en).not.toMatch(/sign.?in/i) }
  })

  test('a refused call, in the words of how the connection gets in (key, sign-in or neither)', () => {
    const row = (auth: 'bearer' | 'header' | 'oauth' | 'none') => ({ auth, name: 'Svc', id: 'c1', google_app: null, scope: 'personal' as const, template_id: null })
    const err = (status: number, error = '') => new McpError(status === 401 ? 'unauthorized' : 'forbidden', status, '', { error, said: '' })
    for (const auth of ['bearer', 'header'] as const) {
      for (const e of [err(401), err(403, 'insufficient_scope'), err(403)]) expect(callMessage(e, row(auth))).not.toMatch(/sign.?in/i)
      expect(callMessage(err(403, 'insufficient_scope'), row(auth))).toContain('gives a key that has it')
      expect(callMessage(err(401), row(auth))).toContain('refused the stored key')
    }
    for (const e of [err(401), err(403, 'insufficient_scope'), err(403)]) expect(callMessage(e, row('oauth'))).not.toMatch(/\bkey\b/)
    expect(callMessage(err(401), row('oauth'))).toContain('refused the stored sign-in')
    // neither: never "the stored key"
    expect(callMessage(err(401), row('none'))).not.toContain('stored key')
    expect(callMessage(err(401), row('none'))).toContain('no key or sign-in here')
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

  test('an HTTP API saved at a site\'s first page whose 403 names a path below it: not checked yet, never "wrong address" (owner, 0.31.0)', async () => {
    // the owner's run: "PAT is for /api/* only" at the base, and a real call under /api/ with the same key worked
    const r = await integrationsOf(h.ctx).create(activeUser(h.ctx.db, 'alice')!, { kind: 'http', name: 'PM', url: 'https://pm.example.com/', auth: 'bearer', authHeader: null, notes: null, writePolicy: 'ask', secret: KEY }, 'personal', 'ko')
    expect(getRow(h.ctx.db, r.id)).toMatchObject({ status: 'error', last_error: 'http_status:403' })
    expect(r.unconfirmed).toBe(true)
    expect(r.lastError ?? '').not.toContain('주소가 맞지 않는 것 같아요')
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

  test('no dead twin: a team connection that does not work is fixed or deleted before a second one at its address (owner, two "Higgsfield" rows)', async () => {
    const svc = integrationsOf(h.ctx)
    const carol = activeUser(h.ctx.db, 'carol')!
    const URL_ = 'https://mcp.higgsfield.ai/mcp'
    const everyone = { everyone: true, groups: [], users: [] }
    const teamAt = () => h.ctx.db.query("SELECT id, auth, status FROM integrations WHERE scope = 'team' AND url = ? ORDER BY created_at").all(URL_) as { id: string; auth: string; status: string }[]
    // the owner's first one: a pasted key, which the service now refuses
    const dead = await svc.create(carol, { kind: 'mcp', name: 'Higgsfield', url: URL_, auth: 'bearer', authHeader: null, notes: null, writePolicy: 'ask', secret: KEY, access: everyone }, 'team', 'en')
    const kill = () => h.ctx.db.query("UPDATE integrations SET status = 'needs_auth', last_error = 'refused:401' WHERE id = ?").run(dead.id)
    kill()
    try {
      // Settings or Admin: a second team connection at its address (a trailing slash aside) is refused, naming it
      for (const url of [URL_, `${URL_}/`]) {
        const err = await svc.create(carol, { kind: 'mcp', name: 'Higgsfield', url, auth: 'oauth', authHeader: null, notes: null, writePolicy: 'ask', access: everyone }, 'team', 'ko').then(() => null, (e) => e)
        expect(err, 'refused').toBeTruthy()
        expect(err.code).toBe('conflict')
        expect(err.extra.params.integrationId).toBe(dead.id)
        expect(err.userMessage).toContain('"Higgsfield"')
      }
      // an error only for now (a timeout, 429, 5xx) is not "does not work": no block
      h.ctx.db.query("UPDATE integrations SET status = 'error', last_error = 'http_status:503' WHERE id = ?").run(dead.id)
      const beside = await svc.create(carol, { kind: 'mcp', name: 'Higgsfield', url: URL_, auth: 'bearer', authHeader: null, notes: null, writePolicy: 'ask', secret: KEY, access: everyone }, 'team', 'en')
      await svc.remove(carol, beside.id)
      kill()
      // a member's "one more" beside a broken team connection they cannot fix: their own new connection's card
      const m = await send('alice', { name: 'Higgsfield', url: URL_, kind: 'mcp', auth: 'oauth', another: true })
      const mine = await cardOf(m.turnId)
      expect(mine).toMatchObject({ scope: 'personal', service: { auth: 'oauth' } })
      expect(mine.reconnect).toBeUndefined()
      await post('alice', m.turnId, { action: 'skip', requestId: mine.requestId })
      await doneOf(m.assistantMessage.id)
      // an admin without "another": the broken one's own key card, as before
      const k = await send('carol', { name: 'Higgsfield', url: URL_, kind: 'mcp', auth: 'oauth', scope: 'team' })
      const keyCard = await cardOf(k.turnId)
      expect(keyCard).toMatchObject({ reconnect: true, scope: 'team', service: { auth: 'bearer' } })
      await post('carol', k.turnId, { action: 'skip', requestId: keyCard.requestId })
      await doneOf(k.assistantMessage.id)
      expect(teamAt().map((r) => r.id)).toEqual([dead.id])
      // then "another way in": the same connection's card offers the sign-in; Connect switches that one to sign-in
      // (its dead key goes) and starts the sign-in, with no second row
      const t = await send('carol', { name: 'Higgsfield', url: URL_, kind: 'mcp', auth: 'oauth', scope: 'team', another: true })
      const card = await cardOf(t.turnId)
      expect(card).toMatchObject({ reconnect: true, scope: 'team', service: { auth: 'oauth' } })
      const r = await post('carol', t.turnId, { action: 'connect', requestId: card.requestId })
      expect(r, JSON.stringify(r)).toMatchObject({ state: 'sign_in', integrationId: dead.id })
      expect(teamAt()).toEqual([{ id: dead.id, auth: 'oauth', status: 'needs_auth' }])
      expect(getRow(h.ctx.db, dead.id)!.secret_enc).toBeNull()
      await post('carol', t.turnId, { action: 'skip', requestId: card.requestId })
      await doneOf(t.assistantMessage.id)
      expect(teamAt().map((r) => r.id)).toEqual([dead.id])
      // Add again while it waits for its first sign-in: that same one, never a second row
      const again = await svc.create(carol, { kind: 'mcp', name: 'Higgsfield', url: URL_, auth: 'oauth', authHeader: null, notes: null, writePolicy: 'ask', access: everyone }, 'team', 'en')
      expect(again.id).toBe(dead.id)
      // a team Add with a key, or at the address with a trailing slash, beside the one waiting for its sign-in: refused
      for (const [url, auth] of [[URL_, 'bearer'], [`${URL_}/`, 'oauth']] as const) {
        const err = await svc.create(carol, { kind: 'mcp', name: 'Higgsfield', url, auth, authHeader: null, notes: null, writePolicy: 'ask', ...(auth === 'bearer' ? { secret: KEY } : {}), access: everyone }, 'team', 'en').then(() => null, (e) => e)
        expect(err?.code, `${auth} at ${url}`).toBe('conflict')
        expect(err.extra.params.integrationId).toBe(dead.id)
      }
      expect(teamAt().map((r) => r.id)).toEqual([dead.id])
      // a working team one (another account) beside a working one: still allowed
      h.ctx.db.query("UPDATE integrations SET status = 'connected', last_error = NULL WHERE id = ?").run(dead.id)
      const second = await svc.create(carol, { kind: 'mcp', name: 'Higgsfield', url: URL_, auth: 'bearer', authHeader: null, notes: null, writePolicy: 'ask', secret: KEY, access: everyone }, 'team', 'en')
      expect(teamAt()).toHaveLength(2)
      await svc.remove(carol, second.id)
    } finally {
      // Delete removes a broken team connection
      kill()
      await svc.remove(carol, dead.id)
      for (const r of h.ctx.db.query("SELECT id FROM integrations WHERE owner_user_id = 'alice' AND url = ?").all(URL_) as { id: string }[]) await svc.remove(activeUser(h.ctx.db, 'alice')!, r.id)
    }
    expect(teamAt()).toHaveLength(0)
  })

  test('a sign-in team connection that stopped: the AI reads "a new sign-in", never "a key", and fixes that one before another way in', async () => {
    const svc = integrationsOf(h.ctx)
    const team = await svc.create(activeUser(h.ctx.db, 'carol')!, { kind: 'mcp', name: 'Sign svc', url: 'https://mcp.sign.example.com/mcp', auth: 'oauth', authHeader: null, notes: null, writePolicy: 'ask', access: { everyone: true, groups: [], users: [] } }, 'team', 'en')
    expect(getRow(h.ctx.db, team.id)).toMatchObject({ status: 'needs_auth', last_error: 'sign_in' })
    try {
      // the instructions: a member and an admin both read "a new sign-in", and the rule to fix the listed one first
      for (const who of ['alice', 'carol']) {
        const chat = await h.api(who).call(API.createChat, { body: {} })
        const b = integrationToolProvider(h.ctx).build({ userId: who, chatId: chat.id, turnId: `t-sign-${who}`, browser: false, scheduled: false })
        const line = (b.prompt ?? '').split('\n').find((l) => l.startsWith('- Sign svc')) ?? `NO LINE: ${b.prompt}`
        expect(line).toContain('it needs a new sign-in')
        expect(line).not.toMatch(/\bkey\b/)
        expect(b.prompt).toContain(FIX_LISTED_FIRST)
        expect(b.context).toContain(FIX_LISTED_FIRST)
      }
      expect(FIX_LISTED_FIRST).toMatch(/an API key page, a command-line tool, another address/)
      // a scheduled run: nobody to ask, so no "fix it first" line
      const sc = await h.api('alice').call(API.createChat, { body: {} })
      expect(integrationToolProvider(h.ctx).build({ userId: 'alice', chatId: sc.id, turnId: 't-sign-sched', browser: false, scheduled: true }).prompt ?? '').not.toContain(FIX_LISTED_FIRST)
      // asked for by its address, a member is told what it needs in the words of how it signs in (stateOf)
      const t = await send('alice', { name: 'Sign svc', url: 'https://mcp.sign.example.com/mcp' })
      const said = (await doneOf(t.assistantMessage.id)).content
      expect(said).toContain('needs a new sign-in')
      expect(said).not.toMatch(/new key|its key/)
      // the page's words for the member: the team's sign-in, not "key or sign-in"
      const view = (await h.api('alice').call(API.listIntegrations)).items.find((i: { id: string }) => i.id === team.id)
      if (view?.lastError) expect(view.lastError).not.toMatch(/\bkey\b/i)
    } finally { await svc.remove(activeUser(h.ctx.db, 'carol')!, team.id) }
    // no connection stopped: no such line
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    expect(integrationToolProvider(h.ctx).build({ userId: 'alice', chatId: chat.id, turnId: 't-sign-none', browser: false, scheduled: false }).prompt ?? '').not.toContain(FIX_LISTED_FIRST)
  })

  test('the AI\'s rule: change a key whatever the state, plain words on the card, a key it made moves without being seen', () => {
    for (const w of ['replaceKey true', 'whatever the connection\'s state', 'never say it cannot be changed', 'another true', 'plain words, never CLI, PAT, token, API or MCP', 'only on the person\'s own OK', 'with capturedKey when you made the new key yourself', 'never write one into your answer']) expect(CONNECT_RULE).toContain(w)
  })

  test('change a key of an HTTP API whose check cannot tell: nothing saved, said honestly; saved only on "save anyway"', async () => {
    const r0 = await integrationsOf(h.ctx).create(activeUser(h.ctx.db, 'alice')!, { kind: 'http', name: 'Html', url: 'https://html.svc.example.com/v1', auth: 'bearer', authHeader: null, notes: null, writePolicy: 'ask', secret: KEY }, 'personal', 'en')
    const enc = () => getRow(h.ctx.db, r0.id)!.secret_enc
    const before = enc()
    const t = await send('alice', { name: 'Html', connection: r0.id, replaceKey: true })
    const card = await cardOf(t.turnId)
    const res = await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, sealed: await sealed(NEW_KEY) })
    expect(res).toMatchObject({ state: 'retry', unchecked: true })
    expect(res.lastError).toContain('could not be checked')
    expect(enc()).toBe(before)
    const saved = await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, sealed: await sealed(NEW_KEY), saveAnyway: true })
    expect(saved.state).not.toBe('retry')
    expect(enc()).not.toBe(before)
    await doneOf(t.assistantMessage.id)
  })

  test('a check that throws while the new key is tried: nothing is written, the old key stays', async () => {
    const r0 = await integrationsOf(h.ctx).create(activeUser(h.ctx.db, 'alice')!, { kind: 'http', name: 'Boom', url: 'https://boom.svc.example.com/v1', auth: 'bearer', authHeader: null, notes: null, writePolicy: 'ask', secret: KEY }, 'personal', 'en')
    const before = getRow(h.ctx.db, r0.id)!
    const t = await send('alice', { name: 'Boom', connection: r0.id, replaceKey: true })
    const card = await cardOf(t.turnId)
    const res = await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, sealed: await sealed('svc_boom') })
    expect(res.state).toBe('retry')
    const after = getRow(h.ctx.db, r0.id)!
    expect([after.secret_enc, after.status, after.version]).toEqual([before.secret_enc, before.status, before.version])
    // closed: the AI is told the key was not changed and the old one keeps working
    await post('alice', t.turnId, { action: 'skip', requestId: card.requestId })
    expect((await doneOf(t.assistantMessage.id)).content).toContain('The key was not changed')
  })

  test('a member, or a guest, never gets a team connection\'s card (by its id or its address)', async () => {
    const team = h.ctx.db.query("SELECT id FROM integrations WHERE name = 'Team svc'").get() as { id: string }
    h.ctx.db.query("UPDATE integrations SET status = 'needs_auth', last_error = 'refused:401' WHERE id = ?").run(team.id)
    const byId = await send('alice', { name: 'Team svc', connection: team.id })
    expect((await doneOf(byId.assistantMessage.id)).content).toContain('there is no such connection of this person')
    const byAddress = await send('alice', { name: 'Team svc', url: 'https://mcp.svc.example.com/mcp', kind: 'mcp', auth: 'bearer', scope: 'team' })
    expect((await doneOf(byAddress.assistantMessage.id)).content).toContain('Only an admin can add a team connection')
    h.ctx.db.query("UPDATE users SET guest = 1 WHERE id = 'erin'").run()
    try {
      // a guest with no AI of theirs: the send to Trina is refused before anything is saved or started (guest_ai_off),
      // so no turn and no card
      const asked = published.length
      const g = await send('erin', { name: 'Team svc', connection: team.id }).then(() => null, (e: unknown) => e as { status: number; body: { params?: { reason?: string } } })
      expect(g).toMatchObject({ status: 403, body: { params: { reason: 'guest_ai_off' } } })
      expect(published.slice(asked).some((p) => p.ev.type === 'turn.request')).toBe(false)
    } finally { h.ctx.db.query("UPDATE users SET guest = 0 WHERE id = 'erin'").run() }
  })

  test('the connection changed in Settings while the new key was tried: nothing is written, the card says it changed', async () => {
    const made = await create('alice', 'personal', 'Race')
    const before = getRow(h.ctx.db, made.id)!
    const t = await send('alice', { name: 'Race', connection: made.id, replaceKey: true })
    const card = await cardOf(t.turnId)
    // Settings saves another name meanwhile (a new version of the connection)
    onRace = () => { h.ctx.db.query('UPDATE integrations SET name = ?, version = version + 1 WHERE id = ?').run('Race 2', made.id) }
    const r = await h.req('alice', `/api/turns/${t.turnId}/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'connect', requestId: card.requestId, sealed: await sealed(RACE_KEY) }) })
    expect(r.status).toBe(409)
    expect(getRow(h.ctx.db, made.id)!.secret_enc).toBe(before.secret_enc)
    await post('alice', t.turnId, { action: 'skip', requestId: card.requestId })
    await doneOf(t.assistantMessage.id)
  })
})
