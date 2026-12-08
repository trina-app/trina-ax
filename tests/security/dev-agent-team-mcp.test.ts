// Local Claude Code's team tool route over real HTTP (routes/dev-agent.ts POST /api/dev-agent/turns/:turnId/mcp,
// docs/decisions/20261208-local-claude-team-tools.md): the session alone is not enough (the turn's dev token is needed),
// a token alone is not enough (the session and CSRF are needed), another person's session gets nothing with someone's
// token, a server turn's mpx_ token never works, a dev token of another turn is refused at this turn's path, a tool the
// turn does not offer to Local Claude Code never runs, and the engine switched off refuses it all.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { DEV_TOKEN_HEADER } from '@mycel/shared/api'
import { makeCApp, type CApp } from '../lib/c-app'
import { getChatRuntime } from '../../server/src/chat/runtime'
import { issueDevToken, issueProxyToken } from '../../server/src/proxy/model-proxy'
import { DevAgentRun } from '../../server/src/chat/dev-agent'
import { DevTeamMcp } from '../../server/src/chat/dev-agent-team'
import { TurnFiles } from '../../server/src/files/service'
import { setEnginesEnabled } from '../../server/src/admin/settings'
import type { TurnToolSet } from '../../server/src/turns'

let a: CApp
let chat: string, turn: string, other: string, token: string, otherToken: string, mpx: string
const ran: string[] = []
beforeAll(async () => {
  a = await makeCApp('sec-dev-team-mcp')
  setEnginesEnabled(a.ctx.db, { 'local-claude': true })
  chat = a.chat('alice')
  turn = a.turn('alice', chat)
  other = a.turn('alice', a.chat('alice'))
  token = issueDevToken(a.ctx.db, turn, 'alice', { ttlMs: 60_000, credentialId: 'cred-x' })
  otherToken = issueDevToken(a.ctx.db, other, 'alice', { ttlMs: 60_000, credentialId: 'cred-x' })
  mpx = issueProxyToken(a.ctx.db, turn, 'alice', { credentialId: 'cred-x', family: 'anthropic' })
  const run = new DevAgentRun({ db: a.ctx.db, chatId: chat, userId: 'alice', turnId: turn, onLines: () => {}, showAsk: () => 's1', updateAsk: () => {}, waiting: () => {}, redact: (s) => s }, 'ask')
  // a turn's set of one tool (the real set is chat/tools.ts buildToolSet: b-dev-agent-team.test.ts)
  const tools: TurnToolSet = {
    list: () => [{ name: 'echo', description: 'echo', inputSchema: { type: 'object' } }],
    has: (n) => n === 'echo',
    call: async (name, args) => { ran.push(name); return { content: [{ type: 'text', text: `echo ${JSON.stringify(args)}` }], summary: 'echo -> ok' } },
  }
  const devTeam = new DevTeamMcp({ files: a.ctx.files as never, db: a.ctx.db, ctx: { user: (a.ctx.files as never as { principal(id: string): never }).principal('alice'), turnId: turn, files: new TurnFiles() }, tools, ended: () => false })
  const rt = getChatRuntime(a.ctx)
  const exec = { spec: { userId: 'alice', chatId: chat }, devAgent: run, devTeam, status: 'running', stopReason: null }
  const otherExec = { ...exec, devTeam: null }
  rt.execFor = ((id: string) => (id === turn ? exec : id === other ? otherExec : undefined)) as typeof rt.execFor
})
afterAll(async () => { await a?.close() })

const msg = (m: unknown) => JSON.stringify(m)
const call = (o: { as?: 'alice' | 'bob'; tok?: string | null; csrf?: boolean; path?: string; body?: unknown }) => a.req(o.path ?? `/api/dev-agent/turns/${turn}/mcp`, {
  method: 'POST', body: msg(o.body ?? { jsonrpc: '2.0', id: 1, method: 'tools/list' }), ...(o.as ? { as: o.as } : {}), ...(o.csrf === false ? { csrf: false } : {}),
  headers: { 'content-type': 'application/json', ...(o.tok ? { [DEV_TOKEN_HEADER]: o.tok } : {}) },
})

describe('the team tool route', () => {
  test('no session: 401, even with the right token', async () => {
    expect((await call({ tok: token })).status).toBe(401)
  })
  test('the owner\'s session without a token: 401', async () => {
    expect((await call({ as: 'alice' })).status).toBe(401)
  })
  test('without the CSRF header: refused before anything', async () => {
    expect((await call({ as: 'alice', tok: token, csrf: false })).status).toBe(403)
  })
  test('another person\'s session with the owner\'s token: 403', async () => {
    expect((await call({ as: 'bob', tok: token })).status).toBe(403)
  })
  test('a server turn\'s mpx_ token: 403', async () => {
    expect((await call({ as: 'alice', tok: mpx })).status).toBe(403)
  })
  test('the dev token of another turn of the same person at this turn\'s path: 404', async () => {
    expect((await call({ as: 'alice', tok: otherToken })).status).toBe(404)
    // ...and this turn's token at the other turn's path
    expect((await call({ as: 'alice', tok: token, path: `/api/dev-agent/turns/${other}/mcp` })).status).toBe(404)
  })
  test('the engine switched off: refused, the owner\'s too', async () => {
    setEnginesEnabled(a.ctx.db, { 'local-claude': false })
    try { expect((await call({ as: 'alice', tok: token })).status).toBe(401) } finally { setEnginesEnabled(a.ctx.db, { 'local-claude': true }) }
  })
  test('the owner with the token: the turn\'s tools; a tool the turn does not offer never runs', async () => {
    const list = await call({ as: 'alice', tok: token })
    expect(list.status).toBe(200)
    expect(((await list.json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name)).toContain('echo')
    const no = await call({ as: 'alice', tok: token, body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'terminal_run', arguments: { command: 'id' } } } })
    expect(no.headers.get('content-type')).toContain('text/event-stream')
    expect(await no.text()).toContain('"isError":true')
    expect(ran).toEqual([])
    const yes = await call({ as: 'alice', tok: token, body: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'echo', arguments: { a: 1 } } } })
    expect(await yes.text()).toContain('echo {\\"a\\":1}')
    expect(ran).toEqual(['echo'])
  })
  test('a body that is not one JSON-RPC message: 400', async () => {
    const r = await a.req(`/api/dev-agent/turns/${turn}/mcp`, { method: 'POST', as: 'alice', body: '[1,2]', headers: { 'content-type': 'application/json', [DEV_TOKEN_HEADER]: token } })
    expect(r.status).toBe(400)
  })
})
