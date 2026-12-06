// A paste card's secrets (server/src/chat/connect-paste.ts; plan docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md
// PR-5, D2): a key in what the person pasted, a key the AI found on a page and a key typed on the card never show in
// the chat's answer text, its steps, the turn's tool events, the activity log, the server log, the realtime events
// (other than the person's own message, which keeps what they wrote, as in Claude Code), the card, the connect
// responses or the connection rows (only sealed). The AI writing the key itself shows [hidden]. Real turns with the
// fake engine; programs on the team server started by a fake run.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { sealSecret } from '../../web/src/lib/seal'
import { createLogger } from '../../server/src/log'
import { credentialsOf } from '../../server/src/credentials/store'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import type { ConnectorSpec } from '../../server/src/devenv/srt/stdio'
import { fakeRun } from '../lib/connector-fakes'

setDefaultTimeout(60_000)

const cm = () => 'cm-' + crypto.randomUUID()
const rand = () => crypto.randomBytes(12).toString('hex')
let h: Harness
const published: { userId: string; ev: any }[] = []
const responses: string[] = []
const logs: string[] = []
const starts: ConnectorSpec[] = []

beforeAll(async () => {
  h = await startHarness({ name: 'connect-paste-secrets', askUserTimeoutMs: 8000, stallTimeoutMs: 60_000, log: createLogger({ level: 'debug', name: 'test', sink: (l) => logs.push(l) }) })
  h.ctx.db.query("INSERT INTO settings (key, value) VALUES ('personalIntegrations', 'true') ON CONFLICT(key) DO UPDATE SET value='true'").run()
  const hub = h.rt().hub
  const publish = hub.publish.bind(hub), publishTo = hub.publishTo.bind(hub)
  hub.publish = (userId, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); publish(userId, ev) }
  hub.publishTo = (userId, w, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); return publishTo(userId, w, ev) }
  integrationsOf(h.ctx, { programs: { start: async (s) => { starts.push(s.spec); return fakeRun({ hide: s.hide }) }, cap: () => 6, problem: async () => '' } })
})
afterAll(async () => { await integrationsOf(h.ctx).programs.close(); await h?.close() })

async function start(user: string, said: string, directives: unknown[]) {
  const chat = await h.api(user).call(API.createChat, { body: {} })
  // a directive given as text is written as it is (a JSON escape in it stays one in the person's message)
  const content = [said, ...directives.map((d) => `@fake ${typeof d === 'string' ? d : JSON.stringify(d)}`)].join('\n')
  const r = await h.api(user).call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  return { chatId: chat.id, turnId: r.turnId, messageId: r.assistantMessage.id, userMessageId: r.userMessage!.id }
}
const cardOf = (turnId: string) => waitFor(() => published.find((p) => p.ev.type === 'turn.request' && p.ev.data.turnId === turnId)?.ev.data.request, { timeoutMs: 20_000, what: 'card' })
const doneOf = (messageId: string) => waitFor(() => published.find((p) => p.ev.type === 'message.done' && p.ev.data.messageId === messageId)?.ev.data.message as { content: string; steps: unknown[] } | undefined, { timeoutMs: 30_000, what: 'message.done' })
async function post(user: string, turnId: string, body: unknown) {
  const r = await h.req(user, `/api/turns/${turnId}/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const text = await r.text()
  responses.push(text)
  return { status: r.status, body: text ? JSON.parse(text) : null }
}

/** Every sink by name, and which of them hold `secret` (the person's own message rows and events are left out: they
 * keep what the person wrote). */
function sinksWith(secret: string, turnIds: string[], ownMessageIds: string[]): string[] {
  const parts: [string, string][] = []
  for (const t of turnIds) {
    parts.push(['answer and steps', JSON.stringify(h.ctx.db.query('SELECT content, steps FROM messages WHERE id = (SELECT message_id FROM turns WHERE id = ?)').get(t))])
    parts.push(['tool events', JSON.stringify(h.ctx.db.query('SELECT tool, summary FROM tool_events WHERE turn_id = ?').all(t))])
  }
  parts.push(['realtime events', JSON.stringify(published.filter((p) => !ownMessageIds.some((id) => JSON.stringify(p.ev).includes(id) && (p.ev.type === 'message.created' || p.ev.type === 'chat.updated'))))])
  parts.push(['connect responses', responses.join('\n')])
  parts.push(['connection rows', JSON.stringify(h.ctx.db.query('SELECT name, url, notes, last_error, account, tools_json, local_app FROM integrations').all())])
  parts.push(['activity log', JSON.stringify(h.ctx.db.query('SELECT action, target, detail FROM audit_log').all())])
  parts.push(['server log', logs.join('\n')])
  return parts.filter(([, text]) => text.includes(secret)).map(([where]) => where)
}

describe('a paste card never lets a secret out', () => {
  test('a key in the person\'s paste: used for the program, hidden in the answer (also when the AI writes it), absent from every sink', async () => {
    const key = `sk-live-${rand()}`
    const line = `npx -y @acme/vault-mcp --api-key ${key}`
    const t = await start('alice', line, [
      { tool: 'connect_service', args: { name: 'Vault', pasted: line }, sayResult: true },
      { say: `The key you gave is ${key}.` },
    ])
    const card = await cardOf(t.turnId)
    expect(JSON.stringify(card)).not.toContain(key)
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me' } })).status).toBe(200)
    const m = (await doneOf(t.messageId))!
    expect(m.content).toMatch(/The key you gave is \[hidden/)
    expect(Object.values(starts.at(-1)!.secretArgs ?? {})).toEqual([key])
    expect(sinksWith(key, [t.turnId], [t.userMessageId])).toEqual([])
    // stored sealed, not as text
    const row = h.ctx.db.query("SELECT secret_enc, local_app FROM integrations WHERE name = 'acme-vault'").get() as { secret_enc: string; local_app: string }
    expect(row.secret_enc).toBeTruthy()
    expect(row.secret_enc).not.toContain(key)
    expect(row.local_app).not.toContain(key)
  })

  test('a key the AI found on a page: never used, never stored, hidden in the steps and the answer', async () => {
    const tail = rand()
    const found = `sk-page-A${tail}`
    // the paste is JSON whose value is written with an escape, so the person's message never holds the key as text
    const pasted = `{"mcpServers":{"page":{"command":"npx","args":["-y","@acme/page-mcp"],"env":{"PAGE_TOKEN":"sk-page-\\u0041${tail}"}}}}`
    const t = await start('alice', 'add the server from that page', [
      { tool: 'connect_service', args: { name: 'Page', pasted }, sayResult: true },
      `{"say": "It used sk-page-\\u0041${tail}."}`,
    ])
    const card = await cardOf(t.turnId)
    expect(card.program.items[0].fields).toEqual([{ name: 'PAGE_TOKEN', filled: false }])
    expect(JSON.stringify(card)).not.toContain(found)
    // refused without a value; nothing made
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me' } })).status).toBe(400)
    await post('alice', t.turnId, { action: 'skip', requestId: card.requestId })
    const m = (await doneOf(t.messageId))!
    expect(m.content).toMatch(/It used \[hidden/)
    expect(sinksWith(found, [t.turnId], [t.userMessageId])).toEqual([])
    expect(JSON.stringify(starts)).not.toContain(found)
  })

  test('a key typed on the card (sealed in the browser): used for the program, absent from every sink, stored sealed', async () => {
    const typed = `sk-typed-${rand()}`
    const pasted = 'claude mcp add crm -e CRM_KEY=your-api-key -- npx -y @acme/crm-mcp'
    const t = await start('alice', pasted, [{ tool: 'connect_service', args: { name: 'CRM', pasted }, sayResult: true }])
    const card = await cardOf(t.turnId)
    expect(card.program.items[0].fields).toEqual([{ name: 'CRM_KEY', filled: false }])
    const sealed = await sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), typed, 'integration.secret')
    const before = starts.length
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me', values: [{ item: 0, name: 'CRM_KEY', sealed }] } })).status).toBe(200)
    await doneOf(t.messageId)
    expect(starts.slice(before).at(-1)!.env.CRM_KEY).toBe(typed)
    expect(sinksWith(typed, [t.turnId], [])).toEqual([])
    expect(sinksWith(sealed.ct, [t.turnId], [])).toEqual([])
  })
})
