// Local Claude Code checkpoints on the server (docs/decisions/20261208-local-claude-checkpoints.md;
// chat/dev-checkpoints.ts, routes/dev-checkpoints.ts): the desktop app's changes summary becomes the answer's Changes
// step while the turn runs or just after it ended (Stop), only for the turn's owner; Undo marks that answer and every
// later one Undone, and the next turn cuts the CLI's conversation back (--resume-session-at) or starts fresh with a note.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, DEVAGENT_RUN_CALL, type DevAgentRunArgs, type DevTurnChanges, type EngineId, type Step } from '@mycel/shared/api'
import { TERMINAL_BRIDGE_VERSION_DEV_AGENT } from '@mycel/shared'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { setEnginesEnabled } from '../../server/src/admin/settings'
import { REWIND_NOTE } from '../../server/src/chat/dev-checkpoints'

setDefaultTimeout(60_000)
const WINDOW = 'win-alice-ckpt'
let h: Harness
let desk: TestSocket

beforeAll(async () => {
  h = await startHarness({ name: 'b-dev-checkpoints' })
  setEnginesEnabled(h.ctx.db, { 'local-claude': true })
  desk = await h.ws('alice', { windowId: WINDOW, client: 'desktop', pane: TERMINAL_BRIDGE_VERSION_DEV_AGENT }); await desk.next('hello')
})
afterAll(async () => { desk?.close(); await h?.close() })

const line = (o: unknown) => JSON.stringify(o)
const post = (who: string, p: string, body?: unknown) => h.req(who, p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
const send = (chatId: string) => h.api('alice', { window: WINDOW, client: 'desktop' }).call(API.sendMessage, { params: { id: chatId }, body: { content: 'change it', clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
const msg = (id: string) => h.ctx.db.query('SELECT status, steps FROM messages WHERE id = ?').get(id) as { status: string; steps: string }
const changesOf = (id: string) => (JSON.parse(msg(id).steps) as Step[]).find((s) => s.id === 'changes')
const CH = (before: number, after: number, over: Partial<DevTurnChanges> = {}): DevTurnChanges => ({ before, after, files: [{ path: 'src/app.ts', status: 'M', add: 2, del: 1 }, { path: 'NOTES.md', status: 'A', add: 1, del: 0 }], count: 2, add: 3, del: 1, ...over })

async function started(): Promise<DevAgentRunArgs> {
  const f = await desk.next('browser.call', (x) => x.data.call.tool === DEVAGENT_RUN_CALL)
  desk.send({ type: 'browser.ack', callId: f.data.call.callId })
  desk.send({ type: 'browser.result', result: { callId: f.data.call.callId, ok: true, content: [], devagent: { started: true, cliVersion: '2.1.339' } } })
  desk.frames.splice(desk.frames.indexOf(f as never), 1)
  return f.data.call.args as DevAgentRunArgs
}
/** one whole turn: its lines (session, a last message), its changes while it runs, its end */
async function turn(chatId: string, o: { session: string; last: string; changes?: DevTurnChanges }) {
  const r = await send(chatId)
  const args = await started()
  await post('alice', args.eventsPath, { seq: 0, lines: [
    line({ type: 'system', subtype: 'init', session_id: o.session }),
    line({ type: 'assistant', uuid: o.last, message: { content: [{ type: 'text', text: 'Done.' }] } }),
    line({ type: 'result', subtype: 'success', session_id: o.session, result: 'Done.' }),
  ] })
  if (o.changes) expect((await post('alice', `/api/dev-agent/turns/${args.turnId}/changes`, o.changes)).status).toBe(200)
  await post('alice', args.eventsPath, { seq: 1, done: { exitCode: 0, sessionId: o.session } })
  await waitFor(() => msg(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
  return { id: r.assistantMessage.id, args }
}

describe('the changes summary', () => {
  test('on the running turn\'s answer as its Changes step; only its owner; once', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const r = await send(chat.id)
    const args = await started()
    const path = `/api/dev-agent/turns/${args.turnId}/changes`
    // another person, a malformed body: refused
    expect((await post('bob', path, CH(0, 1))).status).toBe(404)
    expect((await post('alice', path, { ...CH(0, 1), files: [{ path: 'a', status: 'X', add: 0, del: 0 }] })).status).toBe(400)
    expect((await post('alice', path, { ...CH(0, 1), content: 'secret' })).status).toBe(400)
    expect((await post('alice', path, CH(0, 1))).status).toBe(200)
    const seen = await desk.next('message.step', (f) => f.data.step.id === 'changes' && !!f.data.step.changes)
    expect(seen.data.step.changes).toEqual(CH(0, 1))
    // a second summary for the turn is ignored
    expect((await post('alice', path, CH(5, 6))).status).toBe(200)
    await post('alice', args.eventsPath, { seq: 0, done: { exitCode: 0 } })
    await waitFor(() => msg(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    expect(changesOf(r.assistantMessage.id)).toMatchObject({ kind: 'tool', status: 'ok', changes: CH(0, 1) })
  })

  test('after Stop: taken for a turn that just ended; not later, not for a turn of another engine', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const r = await send(chat.id)
    const args = await started()
    await h.api('alice').call(API.stop, { params: { id: chat.id } })
    await waitFor(() => msg(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    const path = `/api/dev-agent/turns/${args.turnId}/changes`
    expect((await post('bob', path, CH(2, 3))).status).toBe(404)
    expect((await post('alice', path, CH(2, 3))).status).toBe(200)
    expect(changesOf(r.assistantMessage.id)).toMatchObject({ changes: CH(2, 3) })
    // too late: 404
    h.ctx.db.query('UPDATE turns SET ended_at = ? WHERE id = ?').run(new Date(Date.now() - 10 * 60_000).toISOString(), args.turnId)
    h.ctx.db.query('UPDATE messages SET steps = ? WHERE id = ?').run('[]', r.assistantMessage.id)
    expect((await post('alice', path, CH(2, 3))).status).toBe(404)
    expect((await post('alice', `/api/dev-agent/turns/${crypto.randomUUID()}/changes`, CH(0, 1))).status).toBe(404)
  })

  test('the engine switched off: refused', async () => {
    setEnginesEnabled(h.ctx.db, { 'local-claude': false })
    try { expect((await post('alice', `/api/dev-agent/turns/${crypto.randomUUID()}/changes`, CH(0, 1))).status).toBe(404) }
    finally { setEnginesEnabled(h.ctx.db, { 'local-claude': true }) }
  })
})

describe('Undo', () => {
  test('marks that answer and every later one Undone; the next turn cuts the CLI back before it', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const a = await turn(chat.id, { session: 'sess-a', last: 'msg-a', changes: CH(0, 1) })
    const b = await turn(chat.id, { session: 'sess-a', last: 'msg-b', changes: CH(2, 3) })
    expect(b.args.resume).toBe('sess-a')
    const c = await turn(chat.id, { session: 'sess-a', last: 'msg-c', changes: CH(4, 5) })
    const undo = (who: string, id: string) => post(who, `/api/chats/${chat.id}/messages/${id}/changes-undone`)
    // another person: 404
    expect((await undo('bob', b.id)).status).toBe(404)
    const res = await undo('alice', b.id)
    expect(res.status).toBe(200)
    expect((await res.json()).messageIds).toEqual([b.id, c.id])
    expect(changesOf(a.id)!.undone).toBeUndefined()
    expect(changesOf(b.id)!.undone).toBe(true)
    expect(changesOf(c.id)!.undone).toBe(true)
    // the next turn: the session b went on from, cut at a's last message, forked
    const d = await turn(chat.id, { session: 'sess-d', last: 'msg-d' })
    expect(d.args.resume).toBe('sess-a')
    expect(d.args.rewind).toEqual({ at: 'msg-a', note: REWIND_NOTE })
    // used up: the turn after goes on as usual
    const e = await turn(chat.id, { session: 'sess-d', last: 'msg-e', changes: CH(6, 7) })
    expect(e.args.resume).toBe('sess-d')
    expect(e.args.rewind).toBeUndefined()
    // undoing the forked turn's successor cuts back to the forked turn's end
    expect((await undo('alice', e.id)).status).toBe(200)
    const f = await turn(chat.id, { session: 'sess-f', last: 'msg-f' })
    expect(f.args).toMatchObject({ resume: 'sess-d', rewind: { at: 'msg-d' } })
    // an answer without a Changes step: 404
    expect((await undo('alice', f.id)).status).toBe(404)
  })

  test('the first turn of the conversation undone: the next one starts fresh with the note', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const a = await turn(chat.id, { session: 'sess-1', last: 'm-1', changes: CH(0, 1) })
    expect((await post('alice', `/api/chats/${chat.id}/messages/${a.id}/changes-undone`)).status).toBe(200)
    const b = await turn(chat.id, { session: 'sess-2', last: 'm-2' })
    expect(b.args.resume).toBeNull()
    expect(b.args.rewind).toEqual({ at: null, note: REWIND_NOTE })
  })

  test('a turn with the cut that fails (the CLI refused the flag): the next one starts fresh with the note; a stopped turn is recorded', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    await turn(chat.id, { session: 'sess-a', last: 'msg-a' })
    const b = await turn(chat.id, { session: 'sess-a', last: 'msg-b', changes: CH(0, 1) })
    expect((await post('alice', `/api/chats/${chat.id}/messages/${b.id}/changes-undone`)).status).toBe(200)
    // the next turn tries the cut, and the CLI fails at once (no lines, an error)
    const r = await send(chat.id)
    const args = await started()
    expect(args.rewind).toEqual({ at: 'msg-a', note: REWIND_NOTE })
    await post('alice', args.eventsPath, { seq: 0, done: { exitCode: 1, error: "error: unknown option '--resume-session-at'" } })
    await waitFor(() => msg(r.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    expect(msg(r.assistantMessage.id).status).toBe('error')
    const d = await turn(chat.id, { session: 'sess-d', last: 'msg-d' })
    expect(d.args.resume).toBeNull()
    expect(d.args.rewind).toEqual({ at: null, note: REWIND_NOTE })
    // used up now
    const e = await turn(chat.id, { session: 'sess-d', last: 'msg-e' })
    expect(e.args.rewind).toBeUndefined()
    // a stopped turn still says where its conversation stood
    const s = await send(chat.id)
    const sa = await started()
    await post('alice', sa.eventsPath, { seq: 0, lines: [line({ type: 'system', subtype: 'init', session_id: 'sess-d' }), line({ type: 'assistant', uuid: 'msg-s', message: { content: [{ type: 'text', text: 'Half' }] } })] })
    await h.api('alice').call(API.stop, { params: { id: chat.id } })
    await waitFor(() => msg(s.assistantMessage.id).status !== 'streaming', { timeoutMs: 20_000 })
    const rec = h.ctx.db.query("SELECT detail FROM chat_card_approvals WHERE chat_id = ? AND kind = 'devagent_cli' AND target = ?").get(chat.id, sa.turnId) as { detail: string }
    expect(JSON.parse(rec.detail)).toMatchObject({ session: 'sess-d', last: 'msg-s', stopped: true })
  })

  test('a summary without checkpoints (not a git repository) cannot be undone', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'local-claude' as EngineId } })
    const a = await turn(chat.id, { session: 's', last: 'm', changes: { before: null, after: null, files: [], count: 0, add: 0, del: 0, skipped: 'not_git' } })
    expect(changesOf(a.id)!.changes!.skipped).toBe('not_git')
    expect((await post('alice', `/api/chats/${chat.id}/messages/${a.id}/changes-undone`)).status).toBe(404)
  })
})
