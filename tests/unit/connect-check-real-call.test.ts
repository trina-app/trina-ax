// The connect check says "wrong address" only when no call made through the address can reach the path the service
// names, and otherwise lets the AI's first real call decide (docs/decisions/20261201-connect-check-and-card-outcome.md).
// The owner's run on 0.31.0: a key-based HTTP API added from a chat card at its site's first page answered 403 "this key
// is for /api/*" there; the card said "연결하지 못했어요: 주소가 맞지 않는 것 같아요", and a moment later a real
// api_request under /api/ with the same saved connection worked. Held-out fakes (never a real service, no service's
// name in the rule): each one is checked at its base and then called like the AI calls it.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { makeCApp, type CApp } from '../lib/c-app'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import type { NetOptions, NetRequest } from '../../server/src/integrations/connections/net'
import { getRow, unconfirmedRow } from '../../server/src/integrations/connections/store'
import { baseNotEndpoint, wrongBase } from '../../server/src/integrations/connections/refusal'

setDefaultTimeout(60_000)

const KEY = 'svc_CANARY-held-out-7731'
const json = (status: number, v: unknown, headers: Record<string, string> = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(v) })

/** each fake: what its base says, and the real endpoint its documentation would name */
const net: NetOptions = {
  timeoutMs: 2000,
  lookup: async () => { throw new Error('ENOTFOUND') },
  answer: async (url: string, r: NetRequest) => {
    const u = new URL(url)
    const auth = r.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? ''
    const ok = auth === `Bearer ${KEY}`
    const refused = () => json(401, { error: 'invalid token' })
    switch (u.host) {
      // 1. the base answers 404 at "/" and works at its real endpoints
      case 'plain404.test':
        if (u.pathname === '/v1/me') return ok ? json(200, { id: 'u1' }) : refused()
        return json(404, { error: 'not found' })
      // 2. the owner's case, generalised: the base's 403 names the path below it that the key is for
      case 'hint.test':
        if (!ok) return refused()
        if (u.pathname.startsWith('/api/')) return json(200, { id: 'u1' })
        return json(403, { error: 'forbidden', message: 'Personal tokens only work on /api/* endpoints' })
      // 3. the same words in a JSON list of allowed paths, at a base with a path of its own
      case 'list.test':
        if (!ok) return refused()
        if (u.pathname.startsWith('/app/api/')) return json(200, { id: 'u1' })
        return json(403, { error: 'forbidden', allowed: ['/app/api/*'] })
      // 4. a bare 403 at the first page (gateways answer so at any path they do not route), endpoints work
      case 'gateway.test':
        if (u.pathname === '/prod/items') return ok ? json(200, []) : refused()
        return json(403, { message: 'Missing Authentication Token' })
      // 5. it truly lives under another path: the saved address /v2 can never reach /api/v1
      case 'elsewhere.test':
        if (!ok) return refused()
        if (u.pathname.startsWith('/api/v1/')) return json(200, { id: 'u1' })
        return json(403, { error: 'forbidden', message: 'Keys are for /api/v1/* only' })
      // 6. the account has no API access at the API's own base: what the service said, not "not checked yet"
      case 'noaccess.test':
        if (!ok) return refused()
        return json(403, { error: 'forbidden', message: 'Your plan does not include the API' })
    }
    return null
  },
}

describe('which answers at the base say the address is wrong (refusal.ts)', () => {
  test('an HTTP API: wrong only when the named path is out of reach of its calls', () => {
    expect(wrongBase('https://h.test/', 403, 'only /api/*', true)).toBeNull()
    expect(wrongBase('https://h.test/app', 403, 'allowed: "/app/api/*"', true)).toBeNull()
    expect(wrongBase('https://h.test/api/v1', 403, 'only /api/*', true)).toBeNull()
    expect(wrongBase('https://h.test/v2', 403, 'only /api/v1/*', true)).toBe('wrong_base:403:/api/v1/*')
    expect(wrongBase('https://h.test/', 403, '', true)).toBeNull()
    // a 401 is the key, whatever its words name
    expect(wrongBase('https://h.test/v2', 401, 'see /api/docs', true)).toBeNull()
  })
  test('the base is no endpoint: a path below it named, or a bare 403 at the first page; not the base itself', () => {
    expect(baseNotEndpoint('https://h.test/', 403, 'only /api/*')).toBe(true)
    expect(baseNotEndpoint('https://h.test/', 403, '')).toBe(true)
    expect(baseNotEndpoint('https://h.test/app/', 403, '["/app/api/*"]')).toBe(true)
    expect(baseNotEndpoint('https://h.test/api', 403, 'not allowed for this account')).toBe(false)
    expect(baseNotEndpoint('https://h.test/api', 403, 'only /api/*')).toBe(false)
    expect(baseNotEndpoint('https://h.test/', 401, 'only /api/*')).toBe(false)
  })
})

describe('the check, then the AI\'s real call, on held-out services', () => {
  let A: CApp
  beforeAll(async () => {
    A = await makeCApp('connect-check-real-call')
    integrationsOf(A.ctx, { net })
  })
  afterAll(async () => { await A?.close() })
  const add = async (url: string, secret = KEY) => (await A.json('/api/integrations', { method: 'POST', as: 'alice', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'http', name: `S ${new URL(url).host}`, url, auth: 'bearer', secret }) })).body
  const call = (id: string, url: string) => integrationsOf(A.ctx).apiRequest(getRow(A.ctx.db, id)!, url, { method: 'GET', body: null, contentType: null })

  for (const [what, base, endpoint, code] of [
    ['a base that answers 404 at "/"', 'https://plain404.test/', 'https://plain404.test/v1/me', 'http_status:404'],
    ['a 403 that names the path below the base its key is for', 'https://hint.test/', 'https://hint.test/api/me', 'http_status:403'],
    ['a JSON error that lists the allowed paths below the base', 'https://list.test/app', 'https://list.test/app/api/me', 'http_status:403'],
    ['a bare 403 at the first page', 'https://gateway.test/', 'https://gateway.test/prod/items', 'http_status:403'],
  ] as const) {
    test(`${what}: "saved, not checked yet" (never "wrong address" or "not connected"); the real call makes it connected`, async () => {
      const r = await add(base)
      expect(r.lastErrorReason).not.toBe('wrong_base')
      expect(r.unconfirmed).toBe(true)
      const row = getRow(A.ctx.db, r.id)!
      expect(row.last_error).toBe(code)
      expect(unconfirmedRow(row)).toBe(true)
      expect((await call(r.id, endpoint)).status).toBeLessThan(300)
      expect(getRow(A.ctx.db, r.id)).toMatchObject({ status: 'connected', last_error: null })
    })
  }

  test('a service that truly lives under another path: the address is said wrong, with the path it named', async () => {
    const r = await add('https://elsewhere.test/v2')
    expect(getRow(A.ctx.db, r.id)).toMatchObject({ status: 'error', last_error: 'wrong_base:403:/api/v1/*' })
    expect(r.lastErrorReason).toBe('wrong_base')
  })

  test('a wrong key is still refused at the check (clear evidence), whatever the base says otherwise', async () => {
    for (const base of ['https://hint.test/', 'https://list.test/app', 'https://elsewhere.test/v2']) {
      const r = await add(base, 'svc_CANARY-wrong-0000')
      expect(r).toMatchObject({ status: 'needs_auth', lastErrorReason: 'refused' })
    }
  })

  test('no API access at the API\'s own base: the service\'s answer stands (not "not checked yet")', async () => {
    const r = await add('https://noaccess.test/api')
    expect(r).toMatchObject({ status: 'error', lastErrorReason: 'no_access' })
    expect(r.unconfirmed).toBeUndefined()
  })
})
