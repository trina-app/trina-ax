// An outside AI app asks the team's AI over MCP (server/src/connectors/remote-mcp/agent/, docs/decisions/
// 20261221-mcp-agent-ask.md): off until an admin turns the team's switch on (no box, no tool, no answer), the scope
// mcp:agent only when the person ticks it, an allowed question is a normal turn of the person in a chat of their own
// (the fake engine answers), a follow-up continues that chat, layer 1 of the gate refuses over the quota, a blocked word
// and keeps no question text, and the audit line never holds the question. Synthetic people only.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { RemoteTools } from '../../server/src/connectors/remote-mcp/tools'
import { challenge } from '../../server/src/connectors/remote-mcp/policy'
import { AGENT_DEFAULTS, agentSettings, updateAgentSettings } from '../../server/src/connectors/remote-mcp/agent/settings'
import { rules } from '../../server/src/connectors/remote-mcp/agent/gate'
import { startHarness, type Harness } from '../lib/b-harness'

setDefaultTimeout(60_000)
let h: Harness
let oauth: RemoteOAuth, tools: RemoteTools
const redirect = 'https://claude.ai/api/mcp/auth_callback', verifier = 'v'.repeat(43)
type Res = { content: { text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> }
const say = (s: string) => `@fake ${JSON.stringify({ say: s })}`

beforeAll(async () => {
  h = await startHarness({ name: 'remote-mcp-agent-ask' })
  oauth = new RemoteOAuth(h.ctx.db, { origin: 'https://team.example' })
  tools = new RemoteTools(h.ctx, () => oauth)
})
afterAll(async () => { await h?.close() })

/** a signed-in browser of `user` allows a new connection with these boxes */
function connect(user: string, choice: { agent?: boolean } = {}) {
  const sid = 'sess-' + crypto.randomUUID(), now = new Date().toISOString(), end = new Date(Date.now() + 86400_000).toISOString()
  h.ctx.db.query("INSERT INTO sessions (id, user_id, token_hash, client, user_agent, created_at, last_seen_at, expires_at, temp_login) VALUES (?, ?, ?, 'web', 'test', ?, ?, ?, 0)").run(sid, user, 'h-' + sid, now, now, end)
  const role = (h.ctx.db.query('SELECT role FROM users WHERE id = ?').get(user) as { role: string }).role
  const auth = { user: { id: user, role }, session: { id: sid, tempLogin: false, stepUpNeeded: false } } as never
  const client = oauth.register({ redirect_uris: [redirect] })
  const id = new URL(oauth.authorize({ client_id: client.client_id, redirect_uri: redirect, resource: oauth.resource(), response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), scope: 'mcp:read offline_access' })).searchParams.get('id')!
  const consent = oauth.consent(id, auth)
  const code = new URL(oauth.decide(id, auth, true, choice).redirectUrl).searchParams.get('code')!
  const issued = oauth.token({ client_id: client.client_id, code, grant_type: 'authorization_code', code_verifier: verifier, redirect_uri: redirect, resource: oauth.resource() })
  return { optional: consent.optional, token: issued.access_token as string, scope: issued.scope as string }
}
const names = (token: string) => tools.list(oauth.authenticate(token)).map(t => t.name)
const call = (token: string, name: string, args: unknown) => tools.call(token, name, args) as Promise<Res>
const out = (r: Res) => r.structuredContent as { status: string; ask_id: string; answer?: string; reason?: string; url?: string }
const asks = () => h.ctx.db.query('SELECT * FROM mcp_agent_asks ORDER BY created_at').all() as { id: string; user_id: string; state: string; question: string | null; chat_id: string | null; turn_id: string | null; reason: string | null }[]

test('off by default: no box on the consent page, no scope even when the page sends it, no tool, a refusal that says why', async () => {
  expect(agentSettings(h.ctx.db)).toEqual(AGENT_DEFAULTS)
  expect(oauth.metadata().scopes_supported).not.toContain('mcp:agent')
  const c = connect('alice', { agent: true })
  expect(c.optional).not.toContain('mcp:agent')
  expect(c.scope.split(' ')).not.toContain('mcp:agent')
  expect(names(c.token)).not.toContain('ask')
  const r = await call(c.token, 'ask', { question: 'hello' })
  expect(r.isError).toBe(true)
  expect(r.content[0]!.text).toContain('has not opened its AI')
  expect(asks()).toEqual([])
})

test('switched on: the box is offered, unticked grants nothing, ticked grants mcp:agent and lists ask and ask_result', () => {
  updateAgentSettings(h.ctx.db, { enabled: true }, 'dana')
  const audit = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'company_agent.settings' ORDER BY id DESC").get() as { detail: string }
  expect(JSON.parse(audit.detail)).toMatchObject({ enabled: true, switched: 'on' })
  expect(oauth.metadata().scopes_supported).toContain('mcp:agent')
  const unticked = connect('alice')
  expect(unticked.optional).toContain('mcp:agent')
  expect(unticked.scope.split(' ')).not.toContain('mcp:agent')
  expect(names(unticked.token)).not.toContain('ask')
  const ticked = connect('alice', { agent: true })
  expect(ticked.scope.split(' ')).toContain('mcp:agent')
  expect(names(ticked.token)).toEqual(expect.arrayContaining(['ask', 'ask_result']))
  // turning the switch off hides the tools again from a connection that has the scope
  updateAgentSettings(h.ctx.db, { enabled: false }, 'dana')
  expect(names(ticked.token)).not.toContain('ask')
  updateAgentSettings(h.ctx.db, { enabled: true }, 'dana')
})

test('an allowed question is a turn of the person in a chat of their own; a follow-up continues that chat; nothing of it is audited', async () => {
  const c = connect('alice', { agent: true })
  const first = out(await call(c.token, 'ask', { question: say('The refund SOP is in Finance/SOP.md.') }))
  expect(first.status).toBe('done')
  expect(first.answer).toContain('The refund SOP is in Finance/SOP.md.')
  expect(first.url).toMatch(/^https:\/\/team\.example\/c\//)
  const row = asks().find(a => a.id === first.ask_id)!
  expect(row).toMatchObject({ user_id: 'alice', state: 'done', question: null })
  const chat = h.ctx.db.query('SELECT user_id FROM chats WHERE id = ?').get(row.chat_id) as { user_id: string }
  expect(chat.user_id).toBe('alice')
  expect((h.ctx.db.query('SELECT client_kind FROM turns WHERE id = ?').get(row.turn_id) as { client_kind: string }).client_kind).toBe('mcp')
  // a follow-up in the same chat
  const second = out(await call(c.token, 'ask', { question: say('And it needs a receipt.'), follow_up_of: first.ask_id }))
  expect(second.status).toBe('done')
  expect(asks().find(a => a.id === second.ask_id)!.chat_id).toBe(row.chat_id)
  // ask_result answers the same; another person never sees it
  expect(out(await call(c.token, 'ask_result', { ask_id: first.ask_id })).status).toBe('done')
  const bob = connect('bob', { agent: true })
  expect((await call(bob.token, 'ask_result', { ask_id: first.ask_id })).content[0]!.text).toContain('No such ask_id')
  expect((await call(bob.token, 'ask', { question: 'x', follow_up_of: first.ask_id })).isError).toBe(true)
  // the audit says what was decided, never what was asked
  const lines = (h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'remote_mcp.agent.ask'").all() as { detail: string }[]).map(r => r.detail)
  expect(lines.length).toBeGreaterThanOrEqual(2)
  for (const l of lines) { expect(l).not.toContain('refund'); expect(JSON.parse(l)).toMatchObject({ decision: 'allow', by: 'rules' }) }
})

test('layer 1: a blocked word and the hourly quota refuse, and keep no question text', async () => {
  updateAgentSettings(h.ctx.db, { blockedWords: ['  Salary  '] }, 'dana')
  expect(agentSettings(h.ctx.db).blockedWords).toEqual(['Salary'])
  const c = connect('carol', { agent: true })
  const blocked = out(await call(c.token, 'ask', { question: 'What is the salary of Bob?' }))
  expect(blocked.status).toBe('refused')
  expect(asks().find(a => a.id === blocked.ask_id)).toMatchObject({ state: 'refused', question: null, reason: 'blocked_word' })
  updateAgentSettings(h.ctx.db, { blockedWords: [], quotaPerHour: 1 }, 'dana')
  // carol's refused ask counts: one an hour is used
  const over = out(await call(c.token, 'ask', { question: say('hi') }))
  expect(over.status).toBe('refused')
  expect(over.reason).toContain('the most this team allows (1)')
  const s = agentSettings(h.ctx.db)
  expect(rules(h.ctx, s, { userId: 'erin', role: 'member', groups: [], question: 'hello', locale: 'en' })).toBeNull()
  updateAgentSettings(h.ctx.db, { quotaPerHour: 30 }, 'dana')
})

test('invalid input is refused with what ask takes', async () => {
  const c = connect('erin', { agent: true })
  for (const args of [{}, { question: '' }, { question: 'x'.repeat(8001) }, { question: 'ok', extra: 1 }]) {
    const r = await call(c.token, 'ask', args)
    expect(r.isError).toBe(true)
    expect(r.content[0]!.text).toContain('ask takes')
  }
})
