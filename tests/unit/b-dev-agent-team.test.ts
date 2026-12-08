// Local Claude Code's team tools on the server (docs/decisions/20261208-local-claude-team-tools.md; chat/dev-agent-team.ts,
// routes/dev-agent.ts POST /api/dev-agent/turns/:turnId/mcp): the run call names the MCP route and carries the team
// context; the route needs the person's session and the turn's own dev token while the turn runs and the engine is on;
// tools/list is the server engine's set for that chat minus the terminal, hook and browser tools; a call runs through the
// server engine's handler (its card in the chat, the call waiting for the answer, its tool_events row); a connected
// service's tool is the person's own; the CLI's team tool names become the turn's own steps.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, DEVAGENT_RUN_CALL, DEV_TOKEN_HEADER, type DevAgentRunArgs, type EngineId } from '@mycel/shared/api'
import { FILE_TOOLS, TERMINAL_BRIDGE_VERSION_DEV_AGENT } from '@mycel/shared'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { setEnginesEnabled } from '../../server/src/admin/settings'
import { getChatRuntime } from '../../server/src/chat/runtime'
import { buildToolSet } from '../../server/src/chat/tools'
import { LOCAL_CLAUDE_LEFT_OUT, renameTeamTools, teamContextText } from '../../server/src/chat/dev-agent-team'
import type { TurnToolProvider } from '../../server/src/services'
import { DevTeamMcp } from '../../server/src/chat/dev-agent-team'
import { TurnFiles } from '../../server/src/files/service'
import type { TurnToolSet } from '../../server/src/turns'
import { FakeServices } from '../lib/fake-services'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { outsideSeen } from '../../server/src/integrations/connections/tools'
import { updateTeamSettings } from '../../server/src/admin/settings'

setDefaultTimeout(60_000)
const WINDOW = 'win-alice-team'
let h: Harness
let desk: TestSocket
let svc: FakeServices
/** who the fake connected service was built for (a provider builds per person) */
const builtFor: string[] = []

beforeAll(async () => {
  h = await startHarness({ name: 'b-dev-agent-team' })
  setEnginesEnabled(h.ctx.db, { 'local-claude': true })
  fs.mkdirSync(path.join(h.team, 'skills/release-notes'), { recursive: true })
  fs.writeFileSync(path.join(h.team, 'skills/release-notes/SKILL.md'), '---\nname: release-notes\ndescription: Release notes from merged pull requests\n---\nWrite the notes.\n')
  // a connected service of the person's own (the integrations provider's shape): only alice has it
  const provider: TurnToolProvider = {
    name: 'fake-service',
    build: (t) => {
      builtFor.push(t.userId)
      if (t.userId !== 'alice') return { tools: [] }
      return {
        tools: [{ name: 'fakedrive_search', description: 'Search the user\'s FakeDrive.', inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
          call: async (args: unknown) => ({ content: [{ type: 'text', text: `FakeDrive of ${t.userId}: ${(args as { q?: string }).q}` }], summary: 'fakedrive_search -> 1 hit' }) }],
        prompt: '## Connected services\n- FakeDrive (fakedrive_search)',
      }
    },
  }
  ;(h.ctx.services.turnToolProviders ??= []).push(provider)
  // a team connection everyone may use, whose run_scraper is a create the service marks non-destructive (the create tier:
  // no card in a chat that holds nothing from outside)
  svc = new FakeServices()
  svc.tools = [...svc.tools, { name: 'run_scraper', title: 'Run Scraper', description: 'Starts a collection for the given inputs', inputSchema: { type: 'object', properties: { dataset_id: { type: 'string' } }, required: ['dataset_id'] }, annotations: { title: 'Run Scraper', readOnlyHint: false, destructiveHint: false, openWorldHint: true } }]
  integrationsOf(h.ctx, { net: svc.net() })
  const team = await h.api('carol').call(API.createTeamIntegration, { body: { kind: 'mcp', name: 'Bright Data', url: `${svc.base}/mcp-open`, auth: 'none', writePolicy: 'allow', access: { everyone: true, groups: [], users: [] } } as never })
  expect(team.status).toBe('connected')
  desk = await h.ws('alice', { windowId: WINDOW, client: 'desktop', pane: TERMINAL_BRIDGE_VERSION_DEV_AGENT }); await desk.next('hello')
})
afterAll(async () => { desk?.close(); svc?.stop(); await h?.close() })

const post = (p: string, body: unknown) => h.req('alice', p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const rpc = (args: DevAgentRunArgs, msg: unknown, o: { as?: string; token?: string | null; path?: string } = {}) => h.req(o.as ?? 'alice', o.path ?? args.mcpPath!, {
  method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(o.token === null ? {} : { [DEV_TOKEN_HEADER]: o.token ?? args.token }) }, body: JSON.stringify(msg) })
/** the one JSON-RPC message of an event-stream answer */
const sseResult = (text: string) => JSON.parse(text.split('\n').find((l) => l.startsWith('data: '))!.slice(6)) as { id: number; result: { content: { type: string; text: string }[]; isError?: boolean } }
const status = (id: string) => h.ctx.db.query('SELECT status, content, steps, error FROM messages WHERE id = ?').get(id) as { status: string; content: string; steps: string; error: string | null }

async function start(): Promise<{ args: DevAgentRunArgs; messageId: string }> {
  const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
  const r = await h.api('alice', { window: WINDOW, client: 'desktop' }).call(API.sendMessage, { params: { id: chat.id }, body: { content: 'look at the team files', clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
  const f = await desk.next("browser.call", (x) => x.data.call.tool === DEVAGENT_RUN_CALL).catch((e) => { console.log("ERR", JSON.stringify(h.ctx.db.query("SELECT error FROM messages WHERE id = ?").get(r.assistantMessage.id))); throw e })
  desk.send({ type: 'browser.ack', callId: f.data.call.callId })
  desk.send({ type: 'browser.result', result: { callId: f.data.call.callId, ok: true, content: [], devagent: { started: true, cliVersion: '2.1.339' } } })
  desk.frames.splice(desk.frames.indexOf(f as never), 1)
  return { args: f.data.call.args as DevAgentRunArgs, messageId: r.assistantMessage.id }
}
async function end(x: { args: DevAgentRunArgs; messageId: string }, seq = 0) {
  await post(x.args.eventsPath, { seq, done: { exitCode: 0 } })
  await waitFor(() => status(x.messageId).status !== 'streaming', { timeoutMs: 20_000 })
}

describe('the run call', () => {
  test('names the turn\'s MCP route and carries the team context (skills, connected services, how to call the tools)', async () => {
    const x = await start()
    expect(x.args.mcpPath).toBe(`/api/dev-agent/turns/${x.args.turnId}/mcp`)
    const ctx = x.args.teamContext!
    expect(ctx).toContain('mcp__mycel_team__')
    expect(ctx).toContain('## Team skills')
    expect(ctx).toContain('release-notes')
    expect(ctx).toContain('FakeDrive (fakedrive_search)')
    expect(ctx.length).toBeLessThanOrEqual(40_000)
    expect(builtFor).toContain('alice')
    await end(x)
  })
  test('the context is cut to its limit', () => {
    const t = teamContextText({ person: 'A\nB', sections: ['x'.repeat(60_000)] })
    expect(t.length).toBeLessThanOrEqual(40_000)
    expect(t).toContain('for A B.')
  })
})

describe('the MCP route', () => {
  test('refusals: no token, another person, another turn\'s path, an ended turn, the engine off', async () => {
    const x = await start()
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
    expect((await rpc(x.args, list, { token: null })).status).toBe(401)
    expect((await rpc(x.args, list, { as: 'bob' })).status).toBe(403)
    expect((await rpc(x.args, list, { path: `/api/dev-agent/turns/01900000-0000-7000-8000-0000000000ff/mcp` })).status).toBe(404)
    setEnginesEnabled(h.ctx.db, { 'local-claude': false })
    try { expect((await rpc(x.args, list)).status).toBe(401) } finally { setEnginesEnabled(h.ctx.db, { 'local-claude': true }) }
    // (switching the engine off stopped the turn: a fresh one)
    await waitFor(() => status(x.messageId).status !== 'streaming', { timeoutMs: 20_000 })
    const y = await start()
    expect((await rpc(y.args, list)).status).toBe(200)
    await end(y)
    expect((await rpc(y.args, list)).status).toBe(401)
  })

  test('tools/list is the server engine\'s set for this chat without the terminal, hook and browser tools', async () => {
    const x = await start()
    const init = await (await rpc(x.args, { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).json() as { result: { serverInfo: { name: string } } }
    expect(init.result.serverInfo.name).toBe('team')
    expect((await rpc(x.args, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)
    const listed = (await (await rpc(x.args, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).json() as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name)
    const exec = getChatRuntime(h.ctx).execFor(x.args.turnId)!
    const server = [...Object.keys(FILE_TOOLS), ...buildToolSet(exec).list().map((t) => t.name)]
    expect(listed.sort()).toEqual(server.filter((n) => !LOCAL_CLAUDE_LEFT_OUT.has(n)).sort())
    for (const n of ['read', 'write', 'skill', 'find_skills', 'delete_files', 'fakedrive_search']) expect(listed).toContain(n)
    for (const n of ['terminal_run', 'terminal_files', 'terminal_read', 'terminal_check', 'permission_prompt', 'todo_write']) expect(listed).not.toContain(n)
    // a left-out tool called anyway: refused, nothing runs
    const t = sseResult(await (await rpc(x.args, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'terminal_run', arguments: { command: 'ls' } } })).text())
    expect(t.result.isError).toBe(true)
    await end(x)
  })

  test('a file read and a connected service: the person\'s own, as an event stream, with tool_events rows; the CLI\'s names become the turn\'s steps', async () => {
    const x = await start()
    const res = await rpc(x.args, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read', arguments: { file_path: 'users/alice/todo.md' }, _meta: { 'claudecode/toolUseId': 'tu-r1' } } })
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    const text = await res.text()
    expect(text.startsWith(': calling')).toBe(true)
    expect(sseResult(text).result.content[0]!.text).toContain('Alice todo')
    // another person's file: the same refusal as for the server engine
    const no = sseResult(await (await rpc(x.args, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'read', arguments: { file_path: 'projects/atlas/notes.md' } } })).text())
    expect(no.result.isError).toBe(true)
    const svc = sseResult(await (await rpc(x.args, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'fakedrive_search', arguments: { q: 'budget' } } })).text())
    expect(svc.result.content[0]!.text).toBe('FakeDrive of alice: budget')
    const rows = h.ctx.db.query('SELECT tool, ok, user_id FROM tool_events WHERE turn_id = ? ORDER BY id').all(x.args.turnId) as { tool: string; ok: number; user_id: string }[]
    expect(rows.map((r) => [r.tool, r.ok])).toEqual([['read', 1], ['read', 0], ['fakedrive_search', 1]])
    expect(rows.every((r) => r.user_id === 'alice')).toBe(true)
    // the CLI's line names the tool mcp__mycel_team__read: the step is the turn's own `read`
    await post(x.args.eventsPath, { seq: 0, lines: [JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-r1', name: 'mcp__mycel_team__read', input: { file_path: 'users/alice/todo.md' } }] } })] })
    await end(x, 1)
    const steps = JSON.parse(status(x.messageId).steps) as { id: string; tool?: string }[]
    expect(steps.find((s) => s.id === 'tu-r1')?.tool).toBe('read')
    expect(renameTeamTools('{"type":"user"}')).toBe('{"type":"user"}')
  })

  test('a tool behind a card: the card shows in the chat, the call waits (keep-alive comments) and runs with the yes', async () => {
    const x = await start()
    fs.writeFileSync(path.join(h.team, 'users/alice/ledger-team.txt'), 'ledger\n')
    const shared = () => !!h.ctx.db.query('SELECT 1 FROM file_shares WHERE path = ?').get('users/alice/ledger-team.txt')
    const res = rpc(x.args, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'share_with_person', arguments: { paths: ['users/alice/ledger-team.txt'], people: ['Erin Yoo'] } } })
    const card = await desk.next('turn.request', (f) => f.data.turnId === x.args.turnId, 20_000)
    expect(shared()).toBe(false)
    const req = card.data.request as { requestId: string; options?: { value: string }[] }
    expect(req.options!.map((o) => o.value)).toEqual(['share', '__always', 'no'])
    await h.api('alice').call(API.answerTurn, { params: { id: x.args.turnId }, body: { kind: 'ask_user', requestId: req.requestId, answer: 'share' } })
    const text = await (await res).text()
    expect(text.startsWith(': calling')).toBe(true)
    expect(sseResult(text).result.isError).toBeUndefined()
    expect(shared()).toBe(true)
    const row = h.ctx.db.query("SELECT ok FROM tool_events WHERE turn_id = ? AND tool = 'share_with_person'").get(x.args.turnId) as { ok: number }
    expect(row.ok).toBe(1)
    await end(x)
  })

  test('outside content from the start: a change at a team connection that sends without asking asks on its card while the team\'s Always switch is off', async () => {
    // (the admin's "send without asking" holds only in a chat with nothing from outside while the switch is off:
    // integrations/connections/tools.ts outsideSeen; the CLI's own reads are outside content)
    updateTeamSettings(h.ctx.db, { roomAlwaysAllow: false })
    try {
      const x = await start()
      expect(outsideSeen(h.ctx.db, x.args.chatId)).toBe(true)
      const before = svc.calls.filter((c) => c.name === 'run_scraper').length
      const res = rpc(x.args, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'team_brightdata__run_scraper', arguments: { dataset_id: 'd1' } } })
      const card = await desk.next('turn.request', (f) => f.data.turnId === x.args.turnId, 20_000)
      expect(svc.calls.filter((c) => c.name === 'run_scraper').length).toBe(before)
      const req = card.data.request as { requestId: string; options?: { value: string }[] }
      await h.api('alice').call(API.answerTurn, { params: { id: x.args.turnId }, body: { kind: 'ask_user', requestId: req.requestId, answer: req.options!.at(-1)!.value } })
      expect(sseResult(await (await res).text()).result.isError).toBe(true)
      expect(svc.calls.filter((c) => c.name === 'run_scraper').length).toBe(before)
      await end(x)
    } finally { updateTeamSettings(h.ctx.db, { roomAlwaysAllow: true }) }
  })

  test('initialize, ping, tools/list and notifications answer at once while a call waits on its card; not JSON-RPC 2.0: -32600', async () => {
    const x = await start()
    fs.writeFileSync(path.join(h.team, 'users/alice/ledger-wait.txt'), 'ledger\n')
    const waiting = rpc(x.args, { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'share_with_person', arguments: { paths: ['users/alice/ledger-wait.txt'], people: ['Erin Yoo'] } } })
    const card = await desk.next('turn.request', (f) => f.data.turnId === x.args.turnId, 20_000)
    const t0 = Date.now()
    expect(((await (await rpc(x.args, { jsonrpc: '2.0', id: 9, method: 'tools/list' })).json()) as { result: { tools: unknown[] } }).result.tools.length).toBeGreaterThan(5)
    expect(await (await rpc(x.args, { jsonrpc: '2.0', id: 10, method: 'ping' })).json()).toEqual({ jsonrpc: '2.0', id: 10, result: {} })
    expect((await rpc(x.args, { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 8 } })).status).toBe(202)
    expect(Date.now() - t0).toBeLessThan(5000)
    expect(await (await rpc(x.args, { jsonrpc: '1.0', id: 11, method: 'ping' })).json()).toMatchObject({ id: 11, error: { code: -32600 } })
    expect((await rpc(x.args, { jsonrpc: '1.0', method: 'ping' })).status).toBe(202)
    const req = card.data.request as { requestId: string; options?: { value: string }[] }
    await h.api('alice').call(API.answerTurn, { params: { id: x.args.turnId }, body: { kind: 'ask_user', requestId: req.requestId, answer: 'no' } })
    await (await waiting).text()
    await end(x)
  })

  test('the local tool set is built for the person\'s own private chat only: no other author, fork copy or missed folder sync', async () => {
    const x = await start()
    const exec = getChatRuntime(h.ctx).execFor(x.args.turnId)!
    expect({ others: exec.otherAuthors, fork: (exec as unknown as { forkCopy: boolean }).forkCopy, sync: (exec as unknown as { folderSyncMissed: boolean }).folderSyncMissed }).toEqual({ others: false, fork: false, sync: false })
    await end(x)
    // a chat another person wrote in (a fork of a shared chat keeps its authors too): never a Local Claude Code turn
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    h.ctx.db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status, created_at, updated_at) VALUES (?, ?, 'user', 'bob', 'hi', 'done', ?, ?)").run(crypto.randomUUID(), chat.id, new Date().toISOString(), new Date().toISOString())
    const before = desk.frames.filter((f) => f.type === 'browser.call').length
    const r = await h.api('alice', { window: WINDOW, client: 'desktop' }).call(API.sendMessage, { params: { id: chat.id }, body: { content: 'go', clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } }).catch(() => null)
    if (r) await waitFor(() => status(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    expect(desk.frames.filter((f) => f.type === 'browser.call').length).toBe(before)
  })
})

describe('only the main AI\'s tools (DevTeamMcp)', () => {
  const team = (files: TurnFiles) => {
    const ran: string[] = []
    const tools: TurnToolSet = { list: () => [{ name: 'remember', description: 'r', inputSchema: { type: 'object' } }], has: (n) => n === 'remember',
      call: async (name) => { ran.push(name); return { content: [{ type: 'text', text: 'ok' }], summary: 'remember -> ok' } } }
    return { ran, mcp: new DevTeamMcp({ files: h.ctx.files, db: h.ctx.db, ctx: { user: h.ctx.files.principal('alice'), turnId: null, files }, tools, ended: () => false }) }
  }
  const callIt = (id: string) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'remember', arguments: {}, _meta: { 'claudecode/toolUseId': id } } })
  test('the main AI\'s call (named by its stream line) runs; a sub-agent\'s and, once a sub-agent started, an unknown caller\'s are refused', async () => {
    const files = new TurnFiles()
    const t = team(files)
    // before any sub-agent: every call is the main AI's
    expect((await t.mcp.run(callIt('tu-a')))!.result).toMatchObject({ content: [{ text: 'ok' }] })
    files.subagents = true
    files.noteToolUse('tu-main', null)
    files.noteToolUse('tu-sub', 'agent-1')
    expect((await t.mcp.run(callIt('tu-main')))!.result).toMatchObject({ content: [{ text: 'ok' }] })
    expect((await t.mcp.run(callIt('tu-sub')))!.result).toMatchObject({ isError: true })
    const unknown = t.mcp.run(callIt('tu-never'))
    expect((await unknown)!.result).toMatchObject({ isError: true })
    expect(t.ran).toEqual(['remember', 'remember'])
  })
})

