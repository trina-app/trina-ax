// A Local Claude Code turn end to end on the server (chat/turn.ts runLocalClaude, routes/dev-agent.ts): the desktop
// window that sent it gets devagent.run with a dev token, its stream-json lines become the answer's text and steps, an
// ask shows on the call's step and the answer goes back, the CLI's session id is kept for --resume, the turn writes its
// ai.devmode audit row; Stop sends devagent.stop and revokes the token; a turn from the web is refused.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, DEVAGENT_RUN_CALL, DEVAGENT_STOP_CALL, type DevAgentRunArgs, type EngineId } from '@mycel/shared/api'
import { DEV_AGENT_BRIDGE_VERSION } from '@mycel/shared'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { setEnginesEnabled } from '../../server/src/admin/settings'

setDefaultTimeout(60_000)
const WINDOW = 'win-alice-local'
let h: Harness
let desk: TestSocket

beforeAll(async () => {
  h = await startHarness({ name: 'b-dev-agent-turn' })
  setEnginesEnabled(h.ctx.db, { 'local-claude': true })
  desk = await h.ws('alice', { windowId: WINDOW, client: 'desktop', pane: DEV_AGENT_BRIDGE_VERSION }); await desk.next('hello')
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
})
