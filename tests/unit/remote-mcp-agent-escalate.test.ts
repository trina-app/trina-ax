// Escalations of the company agent's `ask` (server/src/connectors/remote-mcp/agent/escalate.ts, routes/company-agent.ts):
// a question the gate sends to an admin (here: layer 2 in enforce mode with no key, which fails closed) waits with its
// text, the owner and admins get a notice that links to Admin › AI apps (never the text), an admin allows it (the
// person's turn starts and answers) or refuses it (the text goes), a second decision is a 404, an escalation nobody
// decided in 24 hours is refused, and only admins reach these endpoints. Synthetic people only.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { RemoteTools } from '../../server/src/connectors/remote-mcp/tools'
import { challenge } from '../../server/src/connectors/remote-mcp/policy'
import { updateAgentSettings } from '../../server/src/connectors/remote-mcp/agent/settings'
import { ADMIN_PAGE, ESCALATION_TTL_MS, NOTICE_CODE, decideAsk, listAsks } from '../../server/src/connectors/remote-mcp/agent/escalate'
import { startHarness, type Harness } from '../lib/b-harness'

setDefaultTimeout(60_000)
let h: Harness
let oauth: RemoteOAuth, tools: RemoteTools
const redirect = 'https://claude.ai/api/mcp/auth_callback', verifier = 'v'.repeat(43)
type Res = { content: { text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> }
const say = (s: string) => `@fake ${JSON.stringify({ say: s })}`
const notices: { userId: string; ev: { type: string; data?: { code?: string; link?: string; message?: string } } }[] = []

beforeAll(async () => {
  h = await startHarness({ name: 'remote-mcp-agent-escalate' })
  oauth = new RemoteOAuth(h.ctx.db, { origin: 'https://team.example' })
  tools = new RemoteTools(h.ctx, () => oauth)
  const rt = h.ctx.services.realtime, publish = rt.publish.bind(rt)
  rt.publish = (userId, ev) => { if (ev.type === 'notice') notices.push({ userId, ev: ev as never }); return publish(userId, ev) }
  // on, and layer 2 enforced with no key saved: every question that passes layer 1 is escalated (fail closed)
  updateAgentSettings(h.ctx.db, { enabled: true, jev: { mode: 'enforce' } }, 'dana')
})
afterAll(async () => { await h?.close() })

function connect(user: string) {
  const sid = 'sess-' + crypto.randomUUID(), now = new Date().toISOString(), end = new Date(Date.now() + 86400_000).toISOString()
  h.ctx.db.query("INSERT INTO sessions (id, user_id, token_hash, client, user_agent, created_at, last_seen_at, expires_at, temp_login) VALUES (?, ?, ?, 'web', 'test', ?, ?, ?, 0)").run(sid, user, 'h-' + sid, now, now, end)
  const role = (h.ctx.db.query('SELECT role FROM users WHERE id = ?').get(user) as { role: string }).role
  const auth = { user: { id: user, role }, session: { id: sid, tempLogin: false, stepUpNeeded: false } } as never
  const client = oauth.register({ redirect_uris: [redirect] })
  const id = new URL(oauth.authorize({ client_id: client.client_id, redirect_uri: redirect, resource: oauth.resource(), response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge(verifier), scope: 'mcp:read offline_access' })).searchParams.get('id')!
  oauth.consent(id, auth)
  const code = new URL(oauth.decide(id, auth, true, { agent: true }).redirectUrl).searchParams.get('code')!
  return oauth.token({ client_id: client.client_id, code, grant_type: 'authorization_code', code_verifier: verifier, redirect_uri: redirect, resource: oauth.resource() }).access_token as string
}
const call = (token: string, name: string, args: unknown) => tools.call(token, name, args) as Promise<Res>
const out = (r: Res) => r.structuredContent as { status: string; ask_id: string; answer?: string; reason?: string }
const row = (id: string) => h.ctx.db.query('SELECT * FROM mcp_agent_asks WHERE id = ?').get(id) as { state: string; question: string | null; reason: string | null; admin_id: string | null; admin_at: string | null; decided_by: string; turn_id: string | null }

test('an escalated ask waits with its text; owner and admins get a notice with the Admin link and no text', async () => {
  notices.length = 0
  const token = connect('alice')
  const a = out(await call(token, 'ask', { question: say('Escalated refund answer.') }))
  expect(a.status).toBe('waiting_approval')
  expect(row(a.ask_id)).toMatchObject({ state: 'escalated', decided_by: 'fallback', reason: 'jev_unavailable' })
  expect(row(a.ask_id).question).toContain('Escalated refund answer.')
  const told = notices.filter(n => n.ev.data?.code === NOTICE_CODE)
  expect(told.map(n => n.userId).sort()).toEqual(['carol', 'dana'])
  for (const n of told) { expect(n.ev.data!.link).toBe(ADMIN_PAGE); expect(JSON.stringify(n.ev)).not.toContain('refund') }
  // the Admin page: waiting first, with the text and the person's name; the count in the info
  const list = await h.api('dana').call(API.listCompanyAgentAsks)
  expect(list.items[0]).toMatchObject({ id: a.ask_id, state: 'escalated', userId: 'alice', userName: 'Alice Kim' })
  expect(list.items[0]!.question).toContain('Escalated refund answer.')
  const info = await h.api('carol').call(API.getCompanyAgent)
  expect(info.waiting).toBeGreaterThanOrEqual(1)
  expect(info.jevKeySet).toBe(false)
  expect(info.jev.mode).toBe('enforce')
})

test('an admin allows it: the person\'s turn starts and answers; the text goes; a second decision is a 404', async () => {
  const token = connect('alice')
  const a = out(await call(token, 'ask', { question: say('Approved: the SOP is in Finance.') }))
  expect(a.status).toBe('waiting_approval')
  const decided = await h.api('dana').call(API.decideCompanyAgentAsk, { params: { id: a.ask_id }, body: { allow: true } })
  expect(decided.question).toBeNull()
  expect(row(a.ask_id)).toMatchObject({ admin_id: 'dana', question: null })
  expect(row(a.ask_id).turn_id).toBeTruthy()
  const done = out(await call(token, 'ask_result', { ask_id: a.ask_id }))
  expect(done.status).toBe('done')
  expect(done.answer).toContain('Approved: the SOP is in Finance.')
  // carol too late
  const again = await h.req('carol', `/api/admin/company-agent/asks/${a.ask_id}`, { method: 'POST', body: JSON.stringify({ allow: false }), headers: { 'content-type': 'application/json' } })
  expect(again.status).toBe(404)
  expect(decideAsk(h.ctx, 'carol', a.ask_id, false)).toBeNull()
  const audits = (h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'remote_mcp.agent.decided'").all() as { detail: string }[]).map(r => r.detail)
  expect(audits.some(d => JSON.parse(d).ask === a.ask_id && JSON.parse(d).allow === true)).toBe(true)
  for (const d of audits) expect(d).not.toContain('SOP')
})

test('an admin refuses it: refused for the person, no text kept', async () => {
  const token = connect('bob')
  const a = out(await call(token, 'ask', { question: 'What does Alice earn?' }))
  expect(a.status).toBe('waiting_approval')
  const decided = await h.api('carol').call(API.decideCompanyAgentAsk, { params: { id: a.ask_id }, body: { allow: false } })
  expect(decided).toMatchObject({ state: 'refused', reason: 'admin', question: null })
  expect(row(a.ask_id)).toMatchObject({ state: 'refused', reason: 'admin', question: null, admin_id: 'carol' })
  const r = out(await call(token, 'ask_result', { ask_id: a.ask_id }))
  expect(r.status).toBe('refused')
  expect(r.reason).toContain('admin did not allow')
})

test('an escalation nobody decided in 24 hours is refused and its text dropped', async () => {
  const token = connect('erin')
  const a = out(await call(token, 'ask', { question: 'Old question' }))
  const old = new Date(Date.now() - ESCALATION_TTL_MS - 60_000).toISOString()
  h.ctx.db.query('UPDATE mcp_agent_asks SET created_at = ? WHERE id = ?').run(old, a.ask_id)
  const item = listAsks(h.ctx).find(i => i.id === a.ask_id)!
  expect(item).toMatchObject({ state: 'refused', reason: 'expired', question: null })
  expect(row(a.ask_id).question).toBeNull()
  expect(decideAsk(h.ctx, 'dana', a.ask_id, true)).toBeNull()
})

test('only admins: a member gets 403; the key is saved, never sent back, and removed', async () => {
  expect((await h.req('alice', '/api/admin/company-agent/asks')).status).toBe(403)
  expect((await h.req('alice', '/api/admin/company-agent')).status).toBe(403)
  const key = 'ts-escalate-' + 'x'.repeat(24)
  await h.api('dana').call(API.setCompanyAgentJevKey, { body: { key } })
  const info = await h.api('dana').call(API.getCompanyAgent)
  expect(info.jevKeySet).toBe(true)
  expect(JSON.stringify(info)).not.toContain(key)
  const bad = await h.req('dana', '/api/admin/company-agent/jev-key', { method: 'PUT', body: JSON.stringify({ key: 'has spaces in it' }), headers: { 'content-type': 'application/json' } })
  expect(bad.status).toBe(400)
  await h.api('dana').call(API.deleteCompanyAgentJevKey)
  expect((await h.api('dana').call(API.getCompanyAgent)).jevKeySet).toBe(false)
  const patched = await h.api('dana').call(API.updateCompanyAgent, { body: { quotaPerHour: 5, jev: { mode: 'log' } } })
  expect(patched).toMatchObject({ quotaPerHour: 5, jev: { mode: 'log', threshold: 0.7 } })
})
