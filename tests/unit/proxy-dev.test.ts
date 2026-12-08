// The dev proxy route of Local Claude Code (docs/decisions/20261208-dev-mode-local-claude.md; routes/dev-agent.ts
// admitDev, proxy/anthropic-forward.ts): a `dev` token works only for the person who owns it, while their Local Claude
// Code turn runs, and never on the engine proxy on 127.0.0.1; a server turn's `mpx_` token never works on the dev route.
// The dev route forwards the stock Claude Code tools (Bash, Read, Edit, …) the engine proxy refuses, and keeps the
// model check, the budget, the usage count and the streamed answer.
import { afterAll, describe, expect, test } from 'bun:test'
import path from 'node:path'
import { makeEnv } from '../lib/env'
import { addCred, testCredCtx } from '../lib/credentials'
import { issueDevToken, issueProxyToken, renewDevToken, revokeProxyTokens, startModelProxy, type ProxyTurnEvent } from '../../server/src/proxy/model-proxy'
import { anthropicForwarder } from '../../server/src/proxy/anthropic-forward'
import { createBroker } from '../../server/src/credentials/broker'
import { admitDev } from '../../server/src/routes/dev-agent'
import { setEnginesEnabled } from '../../server/src/admin/settings'

const env = makeEnv('proxy-dev')
const KEY = 'sk-ant-api03-' + 'D'.repeat(40)
const seen: { tools: string[]; key: string }[] = []
const upstream = Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    if (req.method === 'GET') return Response.json({ data: [] })
    const body = await req.json() as { tools?: { name: string }[]; stream?: boolean }
    seen.push({ tools: (body.tools ?? []).map((t) => t.name), key: req.headers.get('x-api-key') ?? '' })
    if (body.stream) {
      const sse = [
        'event: message_start', `data: ${JSON.stringify({ type: 'message_start', message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 7 } } })}`, '',
        'event: message_delta', `data: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 3 } })}`, '',
        'event: message_stop', `data: ${JSON.stringify({ type: 'message_stop' })}`, '', '',
      ].join('\n')
      return new Response(sse, { headers: { 'content-type': 'text/event-stream' } })
    }
    return Response.json({ id: 'm', model: 'claude-sonnet-5-5', content: [], usage: { input_tokens: 10, output_tokens: 2 } })
  },
})
for (const [id, user] of [['t-dev', 'alice'], ['t-bob', 'bob'], ['t-srv', 'alice']]) env.db.query("INSERT INTO turns (id, chat_id, user_id, engine, status) VALUES (?, 'c', ?, 'local-claude', 'running')").run(id, user)
const t = testCredCtx(env.db, path.join(env.fx.data, 'secrets'), { upstreams: { anthropic: `http://127.0.0.1:${upstream.port}` } })
const CRED = addCred(t.cc, 'anthropic-api-key', KEY, { label: 'team' })
const broker = createBroker(t.cc)
const events: { turn: string; ev: ProxyTurnEvent }[] = []
const proxy = await startModelProxy({ db: env.db, broker, onTurnEvent: (turn, ev) => events.push({ turn, ev }), peerCheck: async () => true })
const fwd = anthropicForwarder({ db: env.db, broker, onTurnEvent: (turn, ev) => events.push({ turn, ev }) })
afterAll(async () => { await proxy.stop(); upstream.stop(true); env.db.close() })

/** the runtime as admitDev reads it: these turns run as Local Claude Code */
let running = new Set(['t-dev', 't-bob'])
const ownerOf = (id: string) => (env.db.query('SELECT user_id FROM turns WHERE id = ?').get(id) as { user_id: string }).user_id
setEnginesEnabled(env.db, { 'local-claude': true })
const rt = { ctx: { db: env.db, config: { dataDir: env.fx.data } }, execFor: (id: string) => (running.has(id) ? { spec: { userId: ownerOf(id) }, devAgent: {}, status: 'running', stopReason: null } : undefined) } as never

const STOCK = ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'TodoWrite', 'WebFetch', 'Task'].map((name) => ({ name, description: name, input_schema: { type: 'object' } }))
const body = (o: { stream?: boolean } = {}) => JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 5, ...(o.stream ? { stream: true } : {}), tools: STOCK, messages: [{ role: 'user', content: 'hi' }] })
const devCall = async (tok: string | null, user: string, o: { stream?: boolean } = {}) => {
  const row = admitDev(env.db, rt, tok, user)
  if (row instanceof Response) return row
  const req = new Request('http://team.localhost/api/dev-proxy/v1/messages?beta=true', { method: 'POST', headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', cookie: 'session=secret' }, body: body(o) })
  return fwd.forward(req, new URL('/v1/messages?beta=true', 'http://dev-proxy.invalid'), row, { own: false, lockdown: false, body: await req.clone().arrayBuffer() })
}

describe('admitting a dev token', () => {
  test('the owner\'s token while the turn runs: forwarded with the stock tools, on the bound connection, usage counted', async () => {
    const tok = issueDevToken(env.db, 't-dev', 'alice', { ttlMs: 60_000, credentialId: CRED })
    expect(tok.startsWith('mdv_')).toBe(true)
    seen.length = 0
    const r = await devCall(tok, 'alice')
    expect(r.status).toBe(200)
    expect(seen).toEqual([{ tools: STOCK.map((x) => x.name), key: KEY }])
    const u = env.db.query('SELECT input_tokens, output_tokens, usage_source FROM turns WHERE id = ?').get('t-dev') as { input_tokens: number; output_tokens: number; usage_source: string }
    expect(u).toMatchObject({ input_tokens: 10, output_tokens: 2, usage_source: 'proxy' })
  })
  test('an answer that streams comes through as a stream, and its usage is read from it', async () => {
    const tok = issueDevToken(env.db, 't-dev', 'alice', { ttlMs: 60_000, credentialId: CRED })
    const r = await devCall(tok, 'alice', { stream: true })
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toContain('text/event-stream')
    const text = await r.text()
    expect(text).toContain('message_start')
    expect(text).toContain('message_stop')
  })
  test('refused: no token, another person\'s session, a server turn\'s mpx_ token, an ended or revoked turn', async () => {
    const tok = issueDevToken(env.db, 't-dev', 'alice', { ttlMs: 60_000, credentialId: CRED })
    seen.length = 0
    expect((await devCall(null, 'alice')).status).toBe(401)
    expect((await devCall(tok, 'bob')).status).toBe(403)
    const mpx = issueProxyToken(env.db, 't-srv', 'alice', { credentialId: CRED, family: 'anthropic' })
    expect((await devCall(mpx, 'alice')).status).toBe(403)
    running = new Set(['t-bob'])
    expect((await devCall(tok, 'alice')).status).toBe(401)
    running = new Set(['t-dev', 't-bob'])
    revokeProxyTokens(env.db, 't-dev')
    expect((await devCall(tok, 'alice')).status).toBe(401)
    const expired = issueDevToken(env.db, 't-dev', 'alice', { ttlMs: -1, credentialId: CRED })
    expect((await devCall(expired, 'alice')).status).toBe(401)
    expect(seen).toEqual([])
  })
  test('refused while Admin › Engines has Local Claude Code off', async () => {
    const tok = issueDevToken(env.db, 't-bob', 'bob', { ttlMs: 60_000, credentialId: CRED })
    seen.length = 0
    setEnginesEnabled(env.db, { 'local-claude': false })
    try { expect((await devCall(tok, 'bob')).status).toBe(401) } finally { setEnginesEnabled(env.db, { 'local-claude': true }) }
    expect(seen).toEqual([])
  })
  test('a renewal: the new token works, the old one ends after the grace', async () => {
    const old = issueDevToken(env.db, 't-bob', 'bob', { ttlMs: 60_000, credentialId: CRED })
    const fresh = renewDevToken(env.db, 't-bob', 'bob', { ttlMs: 60_000, graceMs: -1, credentialId: CRED })
    expect((await devCall(fresh.token, 'bob')).status).toBe(200)
    expect((await devCall(old, 'bob')).status).toBe(401)
  })
})

describe('the engine proxy on 127.0.0.1 is not the dev route', () => {
  test('a dev token is refused there (another family)', async () => {
    const tok = issueDevToken(env.db, 't-bob', 'bob', { ttlMs: 60_000, credentialId: CRED })
    seen.length = 0
    const r = await fetch(proxy.url + '/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': tok }, body: body() })
    expect(r.status).toBe(403)
    expect((await r.json()).error.message).toContain('not for the Claude path')
    expect(seen).toEqual([])
  })
  test('the stock tools stay refused there for a server turn (the lockdown), forwarded only on the dev route', async () => {
    const mpx = issueProxyToken(env.db, 't-srv', 'alice', { credentialId: CRED, family: 'anthropic', tools: { agent: false, webSearch: false, team: [] } })
    seen.length = 0
    const r = await fetch(proxy.url + '/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': mpx }, body: body() })
    expect(r.status).toBe(403)
    expect((await r.json()).error.message).toContain('tools outside the lockdown')
    expect(events.some((e) => e.turn === 't-srv' && e.ev.type === 'lockdown')).toBe(true)
    expect(seen).toEqual([])
  })
  test('the dev route keeps the forwarding rules: a non-Claude model and a server-side MCP connector are refused', async () => {
    const tok = issueDevToken(env.db, 't-bob', 'bob', { ttlMs: 60_000, credentialId: CRED })
    const row = admitDev(env.db, rt, tok, 'bob')
    if (row instanceof Response) throw new Error('not admitted')
    const send = (b: unknown) => fwd.forward(new Request('http://x/', { method: 'POST', body: JSON.stringify(b) }), new URL('/v1/messages', 'http://dev-proxy.invalid'), row, { own: false, lockdown: false, body: new TextEncoder().encode(JSON.stringify(b)).buffer as ArrayBuffer })
    seen.length = 0
    expect((await send({ model: 'gpt-5', max_tokens: 1, messages: [] })).status).toBe(403)
    expect((await send({ model: 'claude-sonnet-5-5', max_tokens: 1, mcp_servers: [{}], messages: [] })).status).toBe(403)
    expect(seen).toEqual([])
  })
})
