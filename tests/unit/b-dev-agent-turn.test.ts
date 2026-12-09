// A Local Claude Code turn end to end on the server (chat/turn.ts runLocalClaude, routes/dev-agent.ts): the desktop
// window that sent it gets devagent.run with a dev token, its stream-json lines become the answer's text and steps, an
// ask shows on the call's step and the answer goes back, the CLI's session id is kept for --resume, the turn writes its
// ai.devmode audit row; Stop sends devagent.stop and revokes the token; a turn from the web is refused.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, DEVAGENT_RUN_CALL, DEVAGENT_STOP_CALL, type DevAgentRunArgs, type EngineId } from '@mycel/shared/api'
import { TERMINAL_BRIDGE_VERSION_DEV_AGENT } from '@mycel/shared'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { setEnginesEnabled } from '../../server/src/admin/settings'
import { getChatRuntime } from '../../server/src/chat/runtime'
import { turnEngine } from '../../server/src/admin/engine-choice'

setDefaultTimeout(60_000)
const WINDOW = 'win-alice-local'
let h: Harness
let desk: TestSocket

beforeAll(async () => {
  h = await startHarness({ name: 'b-dev-agent-turn' })
  setEnginesEnabled(h.ctx.db, { 'local-claude': true })
  desk = await h.ws('alice', { windowId: WINDOW, client: 'desktop', pane: TERMINAL_BRIDGE_VERSION_DEV_AGENT }); await desk.next('hello')
})
afterAll(async () => { desk?.close(); await h?.close() })

const line = (o: unknown) => JSON.stringify(o)
const post = (p: string, body: unknown) => h.req('alice', p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const send = (chatId: string, o: { web?: boolean } = {}) => (o.web ? h.api('alice') : h.api('alice', { window: WINDOW, client: 'desktop' }))
  .call(API.sendMessage, { params: { id: chatId }, body: { content: 'fix the test', clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
const status = (id: string) => h.ctx.db.query('SELECT status, content, steps, error FROM messages WHERE id = ?').get(id) as { status: string; content: string; steps: string; error: string | null }

/** the run call the window got; answered as started */
async function started(): Promise<DevAgentRunArgs> {
  const f = await desk.next('browser.call', (x) => x.data.call.tool === DEVAGENT_RUN_CALL)
  desk.send({ type: 'browser.ack', callId: f.data.call.callId })
  desk.send({ type: 'browser.result', result: { callId: f.data.call.callId, ok: true, content: [], devagent: { started: true, cliVersion: '2.1.5' } } })
  desk.frames.splice(desk.frames.indexOf(f as never), 1)
  return f.data.call.args as DevAgentRunArgs
}

describe('a turn', () => {
  test('lines become the answer; an ask on the call\'s step; the session id kept; the audit row', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const r = await send(chat.id)
    const args = await started()
    expect(args).toMatchObject({ chatId: chat.id, mode: 'ask', message: 'fix the test', resume: null, proxyPath: '/api/dev-proxy' })
    expect(args.token.startsWith('mdv_')).toBe(true)
    const turnId = args.turnId
    expect((await post(args.eventsPath, { seq: 0, lines: [
      line({ type: 'system', subtype: 'init', session_id: 'sess-9', tools: ['Bash', 'Edit'], mcp_servers: [{ name: 'their-own' }], plugins: ['x'] }),
      line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Running the tests.' } } }),
      line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-9', name: 'Bash', input: { command: 'bun test' } }] } }),
    ] })).status).toBe(200)
    // the CLI asks before the run: the card sits on that call's step
    const asked = post(args.askPath, { askId: 'ask-1', tool: 'Bash', input: { command: 'bun test' }, toolUseId: 'tu-9' })
    const card = await desk.next('message.step', (f) => f.data.step.id === 'tu-9' && f.data.step.approval?.state === 'pending')
    expect(card.data.step.approval).toMatchObject({ askId: 'ask-1', tool: 'Bash', input: 'Bash · bun test' })
    expect((await post(`/api/dev-agent/turns/${turnId}/asks/ask-1/answer`, { allow: true })).status).toBe(204)
    expect(await (await asked).json()).toEqual({ behavior: 'allow' })
    expect((await post(args.eventsPath, { seq: 1, lines: [
      line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-9', content: '3 pass' }] } }),
      line({ type: 'result', subtype: 'success', session_id: 'sess-9', usage: { input_tokens: 5, output_tokens: 1 } }),
    ] })).status).toBe(200)
    expect((await post(args.eventsPath, { seq: 2, done: { exitCode: 0, sessionId: 'sess-9', cliVersion: '2.1.5' } })).status).toBe(200)
    await waitFor(() => status(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    const m = status(r.assistantMessage.id)
    expect(m.error).toBeNull()
    expect(m.status).toBe('done')
    expect(m.content).toBe('Running the tests.')
    const steps = JSON.parse(m.steps) as { id: string; tool?: string; status: string; approval?: { state: string } }[]
    expect(steps.find((s) => s.id === 'tu-9')).toMatchObject({ tool: 'Bash', status: 'ok', approval: { state: 'allowed' } })
    expect(h.ctx.db.query('SELECT engine_session_id AS s, engine_session_leaf_id AS l FROM chats WHERE id = ?').get(chat.id)).toEqual({ s: 'sess-9', l: r.assistantMessage.id })
    const a = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'ai.devmode' AND target = ? ORDER BY id DESC").get(chat.id) as { detail: string }
    expect(JSON.parse(a.detail)).toMatchObject({ turnId, mode: 'ask', result: 'done', tools: { Bash: 1 }, asks: { allowed: 1 }, exitCode: 0, cliVersion: '2.1.5' })
    expect(a.detail).not.toContain('bun test')
    // the token is gone with the turn
    expect((h.ctx.db.query("SELECT COUNT(*) AS n FROM proxy_tokens WHERE turn_id = ? AND family = 'dev' AND revoked_at IS NULL").get(turnId) as { n: number }).n).toBe(0)
    // the next message goes on from that session
    const r2 = await send(chat.id)
    const args2 = await started()
    expect(args2.resume).toBe('sess-9')
    await post(args2.eventsPath, { seq: 0, done: { exitCode: 0 } })
    await waitFor(() => status(r2.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
  })

  // docs/decisions/20261209-local-claude-steer.md: typed while it works, the message waits on the server and goes as the
  // next Local Claude Code turn, from the same window, through the same send (never into the running CLI)
  test('a message typed while it works waits, then runs as the next Local Claude Code turn in the same window; one taken back never runs', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const desktop = h.api('alice', { window: WINDOW, client: 'desktop' })
    const r = await send(chat.id)
    const args = await started()
    await post(args.eventsPath, { seq: 0, lines: [line({ type: 'system', subtype: 'init', session_id: 'sess-q' })] })
    const keep = 'q-' + crypto.randomUUID().slice(0, 12), drop = 'q-' + crypto.randomUUID().slice(0, 12)
    await desktop.call(API.addQueued, { params: { id: chat.id }, body: { id: keep, content: 'and also update the README', attachmentIds: [] } })
    const q = await desktop.call(API.addQueued, { params: { id: chat.id }, body: { id: drop, content: 'never mind this one', attachmentIds: [] } })
    expect(q.items.map((x) => x.content)).toEqual(['and also update the README', 'never mind this one'])
    // nothing reaches the running CLI meanwhile
    expect(desk.frames.some((f) => f.type === 'browser.call' && f.data.call.tool === DEVAGENT_RUN_CALL)).toBe(false)
    expect((await desktop.call(API.removeQueued, { params: { id: chat.id, itemId: drop } })).items.map((x) => x.id)).toEqual([keep])
    await post(args.eventsPath, { seq: 1, lines: [line({ type: 'result', subtype: 'success', session_id: 'sess-q' })] })
    await post(args.eventsPath, { seq: 2, done: { exitCode: 0, sessionId: 'sess-q' } })
    await waitFor(() => status(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    // the next turn: Local Claude Code again, to the same window, going on from the session, with only the kept message
    const next = await started()
    expect(next.turnId).not.toBe(args.turnId)
    expect(next).toMatchObject({ chatId: chat.id, message: 'and also update the README', resume: 'sess-q' })
    const t = h.ctx.db.query('SELECT engine, window_id AS w, client_kind AS k FROM turns WHERE id = ?').get(next.turnId) as { engine: string; w: string | null; k: string | null } | null
    expect(t).toEqual({ engine: 'local-claude', w: WINDOW, k: 'desktop' })
    expect((await desktop.call(API.listQueued, { params: { id: chat.id } })).items).toEqual([])
    await post(next.eventsPath, { seq: 0, done: { exitCode: 0 } })
    const m = h.ctx.db.query("SELECT id FROM messages WHERE chat_id = ? AND role = 'user' AND content = 'never mind this one'").get(chat.id)
    expect(m).toBeNull()
    await waitFor(() => !getChatRuntime(h.ctx).activeTurn(chat.id), { timeoutMs: 20_000 })
  })

  test('"Always allow" on the card: the person\'s own, in their next Local Claude Code chat too; Settings lists and removes it', async () => {
    const ask = async (chatId: string, askId: string) => {
      const r = await send(chatId)
      const args = await started()
      return { r, args, asked: post(args.askPath, { askId, tool: 'Bash', input: { command: 'cargo test --lib' } }) }
    }
    const end = async (x: { r: { assistantMessage: { id: string } }; args: DevAgentRunArgs }) => {
      await post(x.args.eventsPath, { seq: 0, done: { exitCode: 0 } })
      await waitFor(() => status(x.r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    }
    const one = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const a = await ask(one.id, 'al-1')
    await desk.next('message.step', (f) => f.data.step.approval?.askId === 'al-1' && f.data.step.approval?.state === 'pending')
    expect((await post(`/api/dev-agent/turns/${a.args.turnId}/asks/al-1/answer`, { allow: true, always: true })).status).toBe(204)
    expect(await (await a.asked).json()).toEqual({ behavior: 'allow', always: true })
    await end(a)
    const listed = (await h.api('alice').call(API.listAiAllowances)).items.filter((x) => x.kind === 'devagent')
    expect(listed.map((x) => x.kind === 'devagent' && x.rule)).toEqual(['Bash(cargo test:*)'])
    // another chat: no card
    const two = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const b = await ask(two.id, 'al-2')
    expect(await (await b.asked).json()).toEqual({ behavior: 'allow' })
    await end(b)
    // removed in Settings: asked again
    expect((await h.req('alice', `/api/ai-allowances/${listed[0]!.id}`, { method: 'DELETE' })).status).toBe(204)
    const c = await ask(two.id, 'al-3')
    await desk.next('message.step', (f) => f.data.step.approval?.askId === 'al-3' && f.data.step.approval?.state === 'pending')
    expect((await post(`/api/dev-agent/turns/${c.args.turnId}/asks/al-3/answer`, { allow: false })).status).toBe(204)
    expect(await (await c.asked).json()).toMatchObject({ behavior: 'deny' })
    await end(c)
  })

  test('Stop: devagent.stop goes to the window and the dev token is revoked', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const r = await send(chat.id)
    const args = await started()
    await post(args.eventsPath, { seq: 0, lines: [line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Working' } } })] })
    await h.api('alice').call(API.stop, { params: { id: chat.id } })
    const stop = await desk.next('browser.call', (x) => x.data.call.tool === DEVAGENT_STOP_CALL)
    expect(stop.data.call.args).toEqual({ turnId: args.turnId })
    await waitFor(() => status(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    expect(status(r.assistantMessage.id).status).toBe('stopped')
    expect((h.ctx.db.query("SELECT COUNT(*) AS n FROM proxy_tokens WHERE turn_id = ? AND family = 'dev' AND revoked_at IS NULL").get(args.turnId) as { n: number }).n).toBe(0)
    // the stopped turn takes no more events
    expect((await post(args.eventsPath, { seq: 1, lines: [] })).status).toBe(404)
  })

  test('from the web: refused with a clear error, nothing sent to any window', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const before = desk.frames.filter((f) => f.type === 'browser.call').length
    const r = await send(chat.id, { web: true })
    await waitFor(() => status(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    expect(JSON.parse(status(r.assistantMessage.id).error!)).toMatchObject({ params: { reason: 'local_engine_off' } })
    expect(desk.frames.filter((f) => f.type === 'browser.call').length).toBe(before)
  })

  test('cost and tokens never come from the CLI\'s lines (a made-up negative cost moves no budget)', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const r = await send(chat.id)
    const args = await started()
    await post(args.eventsPath, { seq: 0, lines: [
      line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'ok' } } }),
      line({ type: 'result', subtype: 'success', session_id: 'sess-c', total_cost_usd: -1e9, usage: { input_tokens: 1e9, output_tokens: 1e9 }, modelUsage: { m: { inputTokens: 5, outputTokens: 5, costUSD: -5 } } }),
    ] })
    await post(args.eventsPath, { seq: 1, done: { exitCode: 0 } })
    await waitFor(() => status(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    const t = h.ctx.db.query('SELECT cost_usd AS c, input_tokens AS i, usage_source AS s FROM turns WHERE id = ?').get(args.turnId) as { c: number | null; i: number | null; s: string | null }
    expect(t.c ?? 0).toBe(0)
    expect(t.i ?? 0).toBe(0)
    expect(t.s).not.toBe('engine')
    expect((h.ctx.db.query("SELECT COUNT(*) AS n FROM turn_models WHERE turn_id = ?").get(args.turnId) as { n: number }).n).toBe(0)
  })

  test('the dev token: 15 minutes, renewed by the app for its own running turn; the old one ends 30 s later', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const r = await send(chat.id)
    const args = await started()
    expect(args.tokenPath).toBe(`/api/dev-agent/turns/${args.turnId}/token`)
    const rows = () => h.ctx.db.query("SELECT expires_at AS e FROM proxy_tokens WHERE turn_id = ? AND family = 'dev' AND revoked_at IS NULL ORDER BY expires_at").all(args.turnId) as { e: string }[]
    const life = Date.parse(rows()[0]!.e) - Date.now()
    expect(life).toBeLessThanOrEqual(15 * 60_000)
    expect(life).toBeGreaterThan(14 * 60_000)
    // another person: the same 404 as no such turn
    expect((await h.req('bob', args.tokenPath!, { method: 'POST' })).status).toBe(404)
    const res = await h.req('alice', args.tokenPath!, { method: 'POST' })
    expect(res.status).toBe(200)
    const fresh = await res.json() as { token: string; expiresAt: string }
    expect(fresh.token.startsWith('mdv_')).toBe(true)
    expect(fresh.token).not.toBe(args.token)
    const all = rows()
    expect(all.length).toBe(2)
    expect(Date.parse(all[0]!.e) - Date.now()).toBeLessThanOrEqual(30_000)
    expect(Date.parse(all[1]!.e) - Date.now()).toBeGreaterThan(14 * 60_000)
    await post(args.eventsPath, { seq: 0, done: { exitCode: 0 } })
    await waitFor(() => status(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    // an ended turn: no renewal, every token revoked
    expect((await h.req('alice', args.tokenPath!, { method: 'POST' })).status).toBe(404)
    expect(rows().length).toBe(0)
  })

  test('the app\'s heartbeat (an empty batch) keeps a long silent command from ending the turn as stalled', async () => {
    const rt = getChatRuntime(h.ctx)
    const was = rt.stallTimeoutMs
    rt.stallTimeoutMs = 2500
    try {
      const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
      const r = await send(chat.id)
      const args = await started()
      let seq = 0
      for (let i = 0; i < 5; i++) {
        expect((await post(args.eventsPath, { seq: seq++, lines: [] })).status).toBe(200)
        await new Promise((ok) => setTimeout(ok, 1000))
      }
      expect(status(r.assistantMessage.id).status).toBe('streaming')
      await post(args.eventsPath, { seq: seq++, done: { exitCode: 0 } })
      await waitFor(() => status(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    } finally { rt.stallTimeoutMs = was }
  })

  test('Admin turns the engine off: its running turns stop and its routes refuse', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const r = await send(chat.id)
    const args = await started()
    expect((await post(args.eventsPath, { seq: 0, lines: [] })).status).toBe(200)
    await h.api('dana').call(API.updateEngines, { body: { enabled: { 'local-claude': false } } })
    try {
      await desk.next('browser.call', (x) => x.data.call.tool === DEVAGENT_STOP_CALL && (x.data.call.args as { turnId: string }).turnId === args.turnId)
      await waitFor(() => status(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
      expect(status(r.assistantMessage.id).status).toBe('stopped')
      expect((await post(args.eventsPath, { seq: 1, lines: [] })).status).toBe(404)
      expect((await h.req('alice', args.tokenPath!, { method: 'POST' })).status).toBe(404)
    } finally { setEnginesEnabled(h.ctx.db, { 'local-claude': true }) }
  })

  test('a chat picked for Local Claude Code reads back as it (the picker jumped back to Claude: QA 12-09)', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const changed = await h.api('alice').call(API.updateChat, { params: { id: chat.id }, body: { engine: 'local-claude' as EngineId, model: 'claude-opus-5-5' } })
    expect(changed).toMatchObject({ engine: 'local-claude', model: 'claude-opus-5-5' })
    expect((await h.api('alice').call(API.getChat, { params: { id: chat.id } })).engine).toBe('local-claude')
    expect((await h.api('alice').call(API.listChats, { query: {} })).items.find((c) => c.id === chat.id)?.engine).toBe('local-claude')
  })

  test('a schedule, Slack or any turn but the person\'s own send gets the team default for a Local Claude Code chat', () => {
    const chat = { engine: 'local-claude', model: null }
    const p = { id: 'alice', role: 'member' } as never
    const def = (e: EngineId) => e === 'local-claude' ? null : 'm'
    expect(turnEngine(h.ctx as never, p, chat, {}, 'en', def, { local: true }).engine).toBe('local-claude')
    const other = turnEngine(h.ctx as never, p, chat, {}, 'en', def)
    expect(other.engine).not.toBe('local-claude')
    expect(other.substitutedFrom).toBe('local-claude')
  })
})
