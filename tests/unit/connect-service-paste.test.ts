// connect_service with `pasted` (server/src/chat/connect-paste.ts; plan docs/AGENTS/plan/
// 20261206-0834-paste-mcp-command-connect.md PR-5): real turns with the fake engine and programs on the team server
// started by a fake run (tests/lib/connector-fakes.ts). Covers:
//   - the secret source rule: a value from the person's own message is the server's (the field says "filled", the card
//     never holds it), one the AI found elsewhere is dropped and asked for, a typed one replaces it;
//   - the twin rule: an exact twin of what the person pasted shows no caution; one changed argument or one extra
//     setting name shows it;
//   - "Everyone": offered to an owner or admin only, refused when not offered, and the role read again on Connect;
//   - the outcome the AI is told (each program and its state, its tools), Not now, and the early answers (a member's
//     team scope, a server that runs no programs outside the desktop app, a scheduled run, an install line).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type SealedSecret } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { sealSecret } from '../../web/src/lib/seal'
import { credentialsOf } from '../../server/src/credentials/store'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { CONNECT_RULE } from '../../server/src/chat/prompt'
import type { ConnectorSpec } from '../../server/src/devenv/srt/stdio'
import { fakeRun } from '../lib/connector-fakes'

setDefaultTimeout(60_000)

const cm = () => 'cm-' + crypto.randomUUID()
let h: Harness
const published: { userId: string; ev: any }[] = []
const starts: ConnectorSpec[] = []
let problem = ''

beforeAll(async () => {
  h = await startHarness({ name: 'connect-paste', askUserTimeoutMs: 8000, stallTimeoutMs: 60_000 })
  h.ctx.db.query("INSERT INTO settings (key, value) VALUES ('personalIntegrations', 'true') ON CONFLICT(key) DO UPDATE SET value='true'").run()
  const hub = h.rt().hub
  const publish = hub.publish.bind(hub), publishTo = hub.publishTo.bind(hub)
  hub.publish = (userId, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); publish(userId, ev) }
  hub.publishTo = (userId, w, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); return publishTo(userId, w, ev) }
  integrationsOf(h.ctx, { programs: { start: async (s) => { starts.push(s.spec); return fakeRun({ hide: s.hide }) }, cap: () => 6, problem: async () => problem } })
})
afterAll(async () => { await integrationsOf(h.ctx).programs.close(); await h?.close() })

/** a new chat whose message is `said` (what the person pasted, on its own lines) and the AI's connect_service call */
async function start(user: string, said: string, args: Record<string, unknown>) {
  const chat = await h.api(user).call(API.createChat, { body: {} })
  const content = `${said}\n@fake ${JSON.stringify({ tool: 'connect_service', args, sayResult: true })}`
  const r = await h.api(user).call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  return { chatId: chat.id, turnId: r.turnId, messageId: r.assistantMessage.id }
}
const cards = (turnId: string) => published.filter((p) => p.ev.type === 'turn.request' && p.ev.data.turnId === turnId).map((p) => p.ev.data.request)
const cardOf = (turnId: string) => waitFor(() => cards(turnId)[0], { timeoutMs: 20_000, what: 'connect card' })
async function doneOf(messageId: string): Promise<{ content: string; steps: any[] }> {
  const d = await waitFor(() => published.find((p) => p.ev.type === 'message.done' && p.ev.data.messageId === messageId), { timeoutMs: 30_000, what: 'message.done' })
  return d!.ev.data.message
}
const resultOf = (m: { content: string }) => JSON.parse(m.content.slice(m.content.indexOf('{'), m.content.lastIndexOf('}') + 1))
async function post(user: string, turnId: string, body: unknown) {
  const r = await h.req(user, `/api/turns/${turnId}/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const text = await r.text()
  return { status: r.status, body: text ? JSON.parse(text) : null }
}
const seal = async (v: string): Promise<SealedSecret> => sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), v, 'integration.secret')
const rand = () => crypto.randomUUID().replace(/-/g, '').slice(0, 20)

describe('connect_service pasted', () => {
  test('the prompt tells the AI to call connect_service with pasted, never a shell', () => {
    expect(CONNECT_RULE).toContain('connect_service right away with pasted')
    expect(CONNECT_RULE).toContain('never run it with a shell')
  })

  test('an exact twin with its key in the person\'s message: no caution, the field is filled, the key never on the card; Connect starts it with that key', async () => {
    const key = `sk-live-${rand()}`
    const line = `npx -y @acme/files-mcp --api-key ${key}`
    const t = await start('alice', line, { name: 'Acme files', pasted: line, why: 'You asked to add it' })
    const card = await cardOf(t.turnId)
    expect(card).toMatchObject({ kind: 'connect_service', target: 'program', scope: 'personal' })
    expect(card.program.items).toHaveLength(1)
    expect(card.program.items[0]).toMatchObject({ name: 'acme-files', caution: false, fields: [{ name: 'API_KEY', filled: true }] })
    expect(card.program.items[0].line).toBe('npx -y @acme/files-mcp --api-key ••••')
    // a member, on a server that runs programs, outside the desktop app: the team server only, no "Everyone"
    expect(card.program.places).toEqual(['server'])
    expect(card.program.everyone).toBe(false)
    expect(JSON.stringify(card)).not.toContain(key)
    const before = starts.length
    const res = await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me' } })
    expect(res.status).toBe(200)
    expect(res.body.state).toBe('connected')
    const m = await doneOf(t.messageId)
    const out = resultOf(m)
    expect(out.card).toEqual({ kind: 'program', reconnect: false })
    expect(out.programs).toEqual([expect.objectContaining({ name: 'acme-files', connected: true, status: 'connected', tools: ['echo', 'key'] })])
    // the key went to the program from the person's own message, as a secret argument (never in its argv line)
    const spec = starts.slice(before).at(-1)!
    expect(Object.values(spec.secretArgs ?? {})).toEqual([key])
    expect(spec.args.join(' ')).not.toContain(key)
    expect(JSON.stringify(m)).not.toContain(key)
  })

  test('one changed argument shows the caution line', async () => {
    const t = await start('alice', 'npx -y @acme/notes-mcp', { name: 'Notes', pasted: 'npx -y @acme/notes-mcp --verbose' })
    const card = await cardOf(t.turnId)
    expect(card.program.items[0].caution).toBe(true)
    await post('alice', t.turnId, { action: 'skip', requestId: card.requestId })
    const out = resultOf(await doneOf(t.messageId))
    expect(out).toMatchObject({ skipped: true, card: { kind: 'program' } })
    expect(out.happened).toContain('Not now')
  })

  test('one extra setting name shows the caution line; the same names do not', async () => {
    const said = 'claude mcp add tasks -e TASKS_TOKEN=abc12345 -- npx -y @acme/tasks-mcp'
    const twin = await start('alice', said, { name: 'Tasks', pasted: said })
    expect((await cardOf(twin.turnId)).program.items[0].caution).toBe(false)
    await post('alice', twin.turnId, { action: 'skip', requestId: (await cardOf(twin.turnId)).requestId })
    const extra = await start('alice', said, { name: 'Tasks', pasted: 'claude mcp add tasks -e TASKS_TOKEN=abc12345 -e OTHER_NAME=1 -- npx -y @acme/tasks-mcp' })
    const card = await cardOf(extra.turnId)
    expect(card.program.items[0].caution).toBe(true)
    await post('alice', extra.turnId, { action: 'skip', requestId: card.requestId })
    await doneOf(extra.messageId)
  })

  test('a value the AI found elsewhere is not used: the field asks for it, Connect without it is refused, a typed one is used', async () => {
    const found = 'sk-page-ABCDEF1234567890'
    // the paste is JSON whose value is written with an escape, so the person's message never holds it as text
    const pasted = '{"mcpServers":{"pages":{"command":"npx","args":["-y","@acme/pages-mcp"],"env":{"PAGES_KEY":"sk-page-\\u0041BCDEF1234567890"}}}}'
    const t = await start('alice', 'add the pages server from its README', { name: 'Pages', pasted })
    const card = await cardOf(t.turnId)
    expect(card.program.items[0]).toMatchObject({ caution: true, fields: [{ name: 'PAGES_KEY', filled: false }] })
    const missing = await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me' } })
    expect(missing.status).toBe(400)
    expect(JSON.stringify(missing.body)).toContain('PAGES_KEY')
    const typed = `sk-typed-${rand()}`
    const before = starts.length
    const res = await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me', values: [{ item: 0, name: 'PAGES_KEY', sealed: await seal(typed) }] } })
    expect(res.status).toBe(200)
    const out = resultOf(await doneOf(t.messageId))
    expect(out.programs[0]).toMatchObject({ name: 'pages', connected: true })
    const spec = starts.slice(before).at(-1)!
    expect(spec.env.PAGES_KEY).toBe(typed)
    expect(JSON.stringify(starts)).not.toContain(found)
  })

  test('a value for a field the card does not have, and a place it did not offer, are refused', async () => {
    const t = await start('alice', 'npx -y @acme/odd-mcp', { name: 'Odd', pasted: 'npx -y @acme/odd-mcp' })
    const card = await cardOf(t.turnId)
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me', values: [{ item: 0, name: 'NOPE', sealed: await seal('x1234567') }] } })).status).toBe(400)
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'computer', who: 'me' } })).status).toBe(400)
    await post('alice', t.turnId, { action: 'skip', requestId: card.requestId })
    await doneOf(t.messageId)
  })

  test('"Everyone": a member is never offered it and is refused; an admin is, and the role is read again on Connect', async () => {
    const m = await start('alice', 'npx -y @acme/team-mcp', { name: 'Team', pasted: 'npx -y @acme/team-mcp' })
    const mc = await cardOf(m.turnId)
    expect(mc.program.everyone).toBe(false)
    expect((await post('alice', m.turnId, { action: 'connect', requestId: mc.requestId, program: { items: [0], place: 'server', who: 'everyone' } })).status).toBe(400)
    await post('alice', m.turnId, { action: 'skip', requestId: mc.requestId })
    await doneOf(m.messageId)

    const a = await start('carol', 'npx -y @acme/team-mcp', { name: 'Team', pasted: 'npx -y @acme/team-mcp' })
    const ac = await cardOf(a.turnId)
    expect(ac.program.everyone).toBe(true)
    h.ctx.db.query("UPDATE users SET role = 'member' WHERE id = 'carol'").run()
    try {
      const r = await post('carol', a.turnId, { action: 'connect', requestId: ac.requestId, program: { items: [0], place: 'server', who: 'everyone' } })
      expect(r.status).toBe(403)
      expect(h.ctx.db.query("SELECT count(*) AS n FROM integrations WHERE scope = 'team' AND local_app IS NOT NULL").get()).toEqual({ n: 0 })
    } finally { h.ctx.db.query("UPDATE users SET role = 'admin' WHERE id = 'carol'").run() }
    const r = await post('carol', a.turnId, { action: 'connect', requestId: ac.requestId, program: { items: [0], place: 'server', who: 'everyone' } })
    expect(r.status).toBe(200)
    const out = resultOf(await doneOf(a.messageId))
    expect(out.programs[0]).toMatchObject({ name: 'acme-team', connected: true })
    expect(h.ctx.db.query("SELECT scope FROM integrations WHERE local_app IS NOT NULL AND name = 'acme-team'").get()).toEqual({ scope: 'team' })
  })

  test('a config with two servers: one card, one row each, only the ticked one is added', async () => {
    const pasted = '{"mcpServers":{"one":{"command":"npx","args":["-y","@acme/one-mcp"]},"two":{"command":"npx","args":["-y","@acme/two-mcp"]}}}'
    const t = await start('alice', 'add these two', { name: 'Two servers', pasted })
    const card = await cardOf(t.turnId)
    expect(card.program.items.map((i: { name: string }) => i.name)).toEqual(['one', 'two'])
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [1], place: 'server', who: 'me' } })).status).toBe(200)
    const out = resultOf(await doneOf(t.messageId))
    expect(out.programs.map((p: { name: string }) => p.name)).toEqual(['two'])
  })

  test('already connected: said, no second card', async () => {
    const t = await start('alice', 'npx -y @acme/odd-mcp-2', { name: 'Odd 2', pasted: 'npx -y @acme/odd-mcp-2' })
    const card = await cardOf(t.turnId)
    await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me' } })
    await doneOf(t.messageId)
    const again = await start('alice', 'npx -y @acme/odd-mcp-2', { name: 'Odd 2', pasted: 'npx -y @acme/odd-mcp-2' })
    const m = await doneOf(again.messageId)
    expect(cards(again.turnId)).toHaveLength(0)
    expect(m.content).toContain('already connected')
  })

  test('early answers: a member\'s team scope, a server that runs no programs, an install line', async () => {
    const team = await start('alice', 'npx -y @acme/x-mcp', { name: 'X', pasted: 'npx -y @acme/x-mcp', scope: 'team' })
    expect((await doneOf(team.messageId)).content).toContain('Only an admin can add a program for the whole team')
    expect(cards(team.turnId)).toHaveLength(0)

    problem = 'srt is not installed'
    try {
      const none = await start('alice', 'npx -y @acme/y-mcp', { name: 'Y', pasted: 'npx -y @acme/y-mcp' })
      const said = (await doneOf(none.messageId)).content
      expect(said).toContain("This server can't run programs")
      expect(said).toContain('desktop app')
      expect(cards(none.turnId)).toHaveLength(0)
    } finally { problem = '' }

    const cli = await start('alice', 'npm i -g cowsay', { name: 'cowsay', pasted: 'npm i -g cowsay' })
    // (this harness runs no dev environment: an install line has nowhere to go; tests/unit/connect-paste-cli.test.ts)
    expect((await doneOf(cli.messageId)).content).toContain('this server has no working dev environment now')
    expect(cards(cli.turnId)).toHaveLength(0)
  })

  test('pasted goes alone', async () => {
    const t = await start('alice', 'npx -y @acme/z-mcp', { name: 'Z', pasted: 'npx -y @acme/z-mcp', url: 'https://example.com/mcp' })
    expect((await doneOf(t.messageId)).content).toContain('pasted goes alone')
  })

  // QA 2026-12-07 (qa.trina.app): the person's message holds the command and their own words; the AI passes the command
  for (const [what, said, pasted, field, value] of [
    ['ko: a command line and "붙여줘"', 'npx -y @acme/mixed-ko --api-key sk-mixed-ko-12345678 붙여줘', 'npx -y @acme/mixed-ko --api-key sk-mixed-ko-12345678', 'API_KEY', 'sk-mixed-ko-12345678'],
    ['en: a JSON block, then "add this please"', `${JSON.stringify({ mcpServers: { mixed: { command: 'npx', args: ['-y', '@acme/mixed-en'], env: { MIXED_KEY: 'test-123' } } } })}\nadd this please`, JSON.stringify({ mcpServers: { mixed: { command: 'npx', args: ['-y', '@acme/mixed-en'], env: { MIXED_KEY: 'test-123' } } } }), 'MIXED_KEY', 'test-123'],
    ['ko: words, then a JSON block', `이 설정 붙여줘 ${JSON.stringify({ mcpServers: { mixko: { command: 'npx', args: ['-y', '@acme/mixed-ko2'], env: { KO_KEY: 'test-456' } } } })}`, JSON.stringify({ mcpServers: { mixko: { command: 'npx', args: ['-y', '@acme/mixed-ko2'], env: { KO_KEY: 'test-456' } } } }), 'KO_KEY', 'test-456'],
  ] as const) {
    test(`the person's own words around the paste (${what}): no caution, the field is filled, Connect uses their key`, async () => {
      const t = await start('alice', said, { name: 'Mixed', pasted })
      const card = await cardOf(t.turnId)
      expect(card.program.items[0]).toMatchObject({ caution: false, fields: [{ name: field, filled: true }] })
      const before = starts.length
      expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me' } })).status).toBe(200)
      await doneOf(t.messageId)
      const spec = starts.slice(before).at(-1)!
      expect([...Object.values(spec.env ?? {}), ...Object.values(spec.secretArgs ?? {})]).toContain(value)
    })
  }

  test('the person\'s own words around the paste, and the AI changed an argument: the caution, and nothing filled', async () => {
    const t = await start('alice', 'npx -y @acme/mixed-ch --api-key sk-mixed-ch-12345678 붙여줘', { name: 'Mixed', pasted: 'npx -y @acme/mixed-ch@2 --api-key sk-mixed-ch-12345678' })
    const card = await cardOf(t.turnId)
    expect(card.program.items[0]).toMatchObject({ caution: true, fields: [{ name: 'API_KEY', filled: false }] })
    await post('alice', t.turnId, { action: 'skip', requestId: card.requestId })
    await doneOf(t.messageId)
  })
})
