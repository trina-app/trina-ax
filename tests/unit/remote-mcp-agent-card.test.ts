// The answer card in AI apps (server/src/connectors/remote-mcp/agent/: outputs.ts, card-answer.ts, ui.ts): a done answer
// names the files it read (sources) and made, each checked with the person's read access now; small web pictures it
// made go to the card as data URLs in the result's _meta (never to the model's text); a one-choice question of the
// team's AI comes with buttons whose one-time token is only in _meta, the page-only tool presses one with it, and a
// token that is spent, foreign, wrong or old presses nothing. The built card file is served when the web build made
// it, else the built-in page. Synthetic people only.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { RemoteTools } from '../../server/src/connectors/remote-mcp/tools'
import { challenge } from '../../server/src/connectors/remote-mcp/policy'
import { updateAgentSettings } from '../../server/src/connectors/remote-mcp/agent/settings'
import { answerFiles, kindOf, previewsOf } from '../../server/src/connectors/remote-mcp/agent/outputs'
import { ASK_CARD_ANSWER, CHOICES_META, _tokensForTest } from '../../server/src/connectors/remote-mcp/agent/card-answer'
import { ASK_UI_HTML, askUiHtml } from '../../server/src/connectors/remote-mcp/agent/ui'
import { ASK_FILE, FILE_TOKENS_META, viewOf } from '../../server/src/connectors/remote-mcp/agent/file-view'
import { startHarness, type Harness } from '../lib/b-harness'

setDefaultTimeout(60_000)
let h: Harness
let oauth: RemoteOAuth, tools: RemoteTools
const redirect = 'https://claude.ai/api/mcp/auth_callback', verifier = 'v'.repeat(43)
type Res = { content: { text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown>; _meta?: Record<string, unknown> }
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
// a 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const put = (rel: string, body: string | Buffer = 'x\n') => { const a = path.join(h.team, ...rel.split('/')); fs.mkdirSync(path.dirname(a), { recursive: true }); fs.writeFileSync(a, body) }

beforeAll(async () => {
  h = await startHarness({ name: 'remote-mcp-agent-card' })
  oauth = new RemoteOAuth(h.ctx.db, { origin: 'https://team.example' })
  tools = new RemoteTools(h.ctx, () => oauth)
  updateAgentSettings(h.ctx.db, { enabled: true }, 'dana')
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

test('the files an answer read and made: only what the person may read now, with kinds; previews only for small web pictures', () => {
  const turn = crypto.randomUUID(), msg = crypto.randomUUID()
  put('users/alice/q4/grafik.png', PNG); put('users/alice/q4/ringkasan.pdf', '%PDF-1.4\n'); put('users/alice/q4/data.xlsx', 'x')
  put('users/bob/secret.png', PNG); put('users/alice/notes/sop.md', '# SOP\n')
  // the turn and the answer are made up: no rows of their own
  h.ctx.db.exec('PRAGMA foreign_keys = OFF')
  for (const p of ['users/alice/q4/grafik.png', 'users/alice/q4/ringkasan.pdf', 'users/alice/q4/data.xlsx', 'users/alice/q4/gone.png'])
    h.ctx.db.query("INSERT INTO file_events (turn_id, user_id, path, action) VALUES (?, 'alice', ?, 'create')").run(turn, p)
  // another person's file made in the same turn id is not hers
  h.ctx.db.query("INSERT INTO file_events (turn_id, user_id, path, action) VALUES (?, 'bob', 'users/bob/secret.png', 'create')").run(turn)
  for (const [i, p] of ['users/alice/notes/sop.md', 'users/bob/secret.png', 'users/alice/q4/grafik.png'].entries())
    h.ctx.db.query("INSERT INTO message_sources (message_id, ord, path, sha256, locs, via, by_main, by_subagent) VALUES (?, ?, ?, 'x', '[]', 'read', 1, 0)").run(msg, i, p)
  h.ctx.db.exec('PRAGMA foreign_keys = ON')
  const alice = h.ctx.files.principal('alice')
  const got = answerFiles(h.ctx, alice, msg, turn)
  expect(got.sources).toEqual(['users/alice/notes/sop.md'])
  expect(got.files.map(f => [f.name, f.kind]).sort()).toEqual([['data.xlsx', 'sheet'], ['grafik.png', 'image'], ['ringkasan.pdf', 'pdf']])
  const previews = previewsOf(h.ctx, alice, got.files)
  expect(Object.keys(previews)).toEqual(['users/alice/q4/grafik.png'])
  expect(previews['users/alice/q4/grafik.png']).toBe('data:image/png;base64,' + PNG.toString('base64'))
  // a picture over the size limit is a chip only
  expect(previewsOf(h.ctx, alice, [{ ...got.files.find(f => f.kind === 'image')!, size: 50 * 1024 * 1024 }])).toEqual({})
  expect([kindOf('a.MOV'), kindOf('b.pptx'), kindOf('c.hwpx'), kindOf('d.zip')]).toEqual(['video', 'slides', 'doc', 'other'])
})

test('a one-choice question of the team\'s AI: buttons with a token in _meta only; the page-only tool presses one once, and the answer goes on', async () => {
  const token = connect('alice')
  const listed = tools.list(oauth.authenticate(token)).find(t => t.name === ASK_CARD_ANSWER) as { _meta?: { ui?: { visibility?: string[] } } } | undefined
  expect(listed?._meta?.ui?.visibility).toEqual(['app'])
  const q = fake({ tool: 'ask_user', args: { question: 'Send the summary to finance?', options: [{ label: 'Send', value: 'yes' }, { label: 'Do not send', value: 'no' }] }, sayResult: true }, { say: 'FINISHED' })
  const r = await call(token, 'ask', { question: q })
  const out = r.structuredContent as { status: string; ask_id: string }
  expect(out.status).toBe('needs_you')
  const choices = r._meta?.[CHOICES_META] as { request_id: string; question: string; options: { value: string }[]; token: string }[]
  expect(choices).toHaveLength(1)
  expect(choices[0]!.question).toBe('Send the summary to finance?')
  expect(choices[0]!.options.map(o => o.value)).toEqual(['yes', 'no'])
  // the model's text never holds the token
  expect(r.content[0]!.text).not.toContain(choices[0]!.token)
  const c = choices[0]!
  // another person's connection, a made-up token and a wrong ask press nothing (and spend only what they named)
  const bob = connect('bob')
  expect((await call(bob, ASK_CARD_ANSWER, { ask_id: out.ask_id, request_id: c.request_id, token: 'made-up', value: 'yes' })).isError).toBe(true)
  const again = (await call(token, 'ask_result', { ask_id: out.ask_id }))._meta?.[CHOICES_META] as typeof choices
  expect((await call(token, ASK_CARD_ANSWER, { ask_id: 'other', request_id: again[0]!.request_id, token: again[0]!.token, value: 'yes' })).isError).toBe(true)
  // spent by the wrong try: the same token no longer works
  expect((await call(token, ASK_CARD_ANSWER, { ask_id: out.ask_id, request_id: again[0]!.request_id, token: again[0]!.token, value: 'yes' })).content[0]!.text).toContain('expired')
  // typed text is not a button, even where the app would take it
  expect((await call(token, ASK_CARD_ANSWER, { ask_id: out.ask_id, request_id: c.request_id, token: c.token, value: 'maybe' })).content[0]!.text).toContain('not one of')
  const fresh = (await call(token, 'ask_result', { ask_id: out.ask_id }))._meta?.[CHOICES_META] as typeof choices
  const pressed = await call(token, ASK_CARD_ANSWER, { ask_id: out.ask_id, request_id: fresh[0]!.request_id, token: fresh[0]!.token, value: 'yes' })
  expect(pressed.isError).toBeUndefined()
  // every token of that card is spent with it
  expect([..._tokensForTest.values()].some(x => x.requestId === fresh[0]!.request_id)).toBe(false)
  const done = (await call(token, 'ask_result', { ask_id: out.ask_id })).structuredContent as { status: string; answer?: string }
  expect(done.status).toBe('done')
  expect(done.answer).toContain('FINISHED')
  const line = h.ctx.db.query("SELECT actor_id, detail FROM audit_log WHERE action = 'remote_mcp.agent.card_answer'").get() as { actor_id: string; detail: string }
  expect(line.actor_id).toBe('alice')
  expect(line.detail).not.toContain('finance')
})

test('an old token presses nothing', async () => {
  const token = connect('alice')
  const r = await call(token, 'ask', { question: fake({ tool: 'ask_user', args: { question: 'OK?', options: [{ label: 'Yes', value: 'y' }, { label: 'No', value: 'n' }] } }, { say: 'X' }) })
  const c = (r._meta?.[CHOICES_META] as { request_id: string; token: string }[])[0]!
  _tokensForTest.get(c.token)!.until = Date.now() - 1
  const id = (r.structuredContent as { ask_id: string }).ask_id
  expect((await call(token, ASK_CARD_ANSWER, { ask_id: id, request_id: c.request_id, token: c.token, value: 'y' })).content[0]!.text).toContain('expired')
  expect((await call(token, ASK_CARD_ANSWER, { ask_id: id, request_id: c.request_id, token: c.token })).content[0]!.text).toContain('Invalid tool input')
})

test('an owner answers the admin decision on their own escalated ask in the card; a member never gets that button', async () => {
  const esc = (user: string, token: string) => {
    const id = crypto.randomUUID(), grant = oauth.authenticate(token)
    h.ctx.db.query(`INSERT INTO mcp_agent_asks (id, grant_id, user_id, state, decision, decided_by, reason, question, created_at)
      VALUES (?, ?, ?, 'escalated', 'escalate', 'rules', 'rule', ?, ?)`).run(id, grant.id, user, fake({ say: 'ESCALATED ANSWER' }), new Date().toISOString())
    return id
  }
  const alice = connect('alice'), aliceAsk = esc('alice', alice)
  const r1 = await call(alice, 'ask_result', { ask_id: aliceAsk })
  expect((r1.structuredContent as { status: string }).status).toBe('waiting_approval')
  expect(r1._meta?.[CHOICES_META]).toBeUndefined()
  const dana = connect('dana'), danaAsk = esc('dana', dana)
  const r2 = await call(dana, 'ask_result', { ask_id: danaAsk })
  const c = (r2._meta?.[CHOICES_META] as { kind: string; request_id: string; token: string }[])[0]!
  expect(c.kind).toBe('escalation')
  expect((await call(dana, ASK_CARD_ANSWER, { ask_id: danaAsk, request_id: c.request_id, token: c.token, value: 'allow' })).isError).toBeUndefined()
  const row = h.ctx.db.query('SELECT state, admin_id FROM mcp_agent_asks WHERE id = ?').get(danaAsk) as { state: string; admin_id: string }
  expect(row.admin_id).toBe('dana')
  expect(row.state).not.toBe('escalated')
  const done = (await call(dana, 'ask_result', { ask_id: danaAsk })).structuredContent as { status: string; answer?: string }
  expect(done.status).toBe('done')
  expect(done.answer).toContain('ESCALATED ANSWER')
})

test('the answer\'s files in the card: text and the file to save, by the card\'s token only, with read access checked again', async () => {
  put('users/alice/notes/plan.md', '# Plan\n')
  put('users/alice/notes/data.csv', 'a,b\n1,2\n')
  const token = connect('alice')
  // a done answer that made two files
  const q = fake({ tool: 'write', args: { file_path: 'users/alice/notes/made.csv', content: 'x,y\n3,4\n' } }, { say: 'MADE' })
  const r = await call(token, 'ask', { question: q })
  const out = r.structuredContent as { status: string; ask_id: string; files?: { path: string }[] }
  expect(out.status).toBe('done')
  expect(out.files?.map(f => f.path)).toEqual(['users/alice/notes/made.csv'])
  const tokens = r._meta?.[FILE_TOKENS_META] as Record<string, string>
  expect(r.content[0]!.text).not.toContain(tokens['users/alice/notes/made.csv']!)
  const t = tokens['users/alice/notes/made.csv']!
  const text = await call(token, ASK_FILE, { ask_id: out.ask_id, path: 'users/alice/notes/made.csv', token: t, mode: 'text' })
  expect((text.structuredContent as { text: string }).text).toBe('x,y\n3,4\n')
  const saved = await call(token, ASK_FILE, { ask_id: out.ask_id, path: 'users/alice/notes/made.csv', token: t, mode: 'download' }) as unknown as { content: { type: string; resource?: { blob: string; mimeType: string } }[] }
  expect(saved.content[0]!.resource!.mimeType).toBe('text/csv')
  expect(Buffer.from(saved.content[0]!.resource!.blob, 'base64').toString()).toBe('x,y\n3,4\n')
  // the token names one file: another path, another ask or another connection gets nothing
  expect((await call(token, ASK_FILE, { ask_id: out.ask_id, path: 'users/alice/notes/plan.md', token: t, mode: 'text' })).isError).toBe(true)
  expect((await call(connect('alice'), ASK_FILE, { ask_id: out.ask_id, path: 'users/alice/notes/made.csv', token: t, mode: 'text' })).isError).toBe(true)
  // gone from the folder: nothing either
  fs.rmSync(path.join(h.team, 'users/alice/notes/made.csv'))
  expect((await call(token, ASK_FILE, { ask_id: out.ask_id, path: 'users/alice/notes/made.csv', token: t, mode: 'text' })).isError).toBe(true)
  expect([viewOf('a.pdf'), viewOf('b.pptx'), viewOf('c.csv'), viewOf('d.png')]).toEqual(['pages', 'pages', 'text', null])
})

test('the card page: the web build\'s file when there is one, else the built-in page', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-ui-'))
  const file = path.join(dir, 'ask-answer.html')
  expect(askUiHtml(file)).toBe(ASK_UI_HTML)
  fs.writeFileSync(file, '<!DOCTYPE html><title>built</title>')
  expect(askUiHtml(file)).toContain('built')
  fs.rmSync(dir, { recursive: true, force: true })
})
