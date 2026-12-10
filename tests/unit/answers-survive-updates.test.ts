// An answer a server stop cut off goes on by itself after the restart (docs/decisions/20261210-answers-survive-updates.md;
// owner 2026-12-10: "ai 업데이트 한다고 1시간 하던 작업이 사라짐", "최소한 이전 컨텍스트는 전달이 되어야할 거 아냐").
// The whole app with the fake engine through the real launcher: the stop keeps the answer's text and steps, the
// launcher hands the Claude session back, and the server's continue (one quiet line, not the person's words) resumes
// that same session with a note of what was already done. A crash (no orderly end) goes on in a fresh session from
// the history and the note. Never twice, never under a chat that went on, never an endless chain.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, uuidv7, type Message } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { typedTextOf } from '../../server/src/chat/typed-text'
import { RESUME_CHAIN_MAX, cutOffReason, resumeCid, resumedOf, restartContinuationBlock } from '../../server/src/chat/restart-resume'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()

let h: Harness
let alice: TestSocket
beforeAll(async () => {
  h = await startHarness({ name: 'answers-survive', stallTimeoutMs: 60_000 })
  alice = await h.ws('alice', { windowId: 'win-alice-restart' })
  await alice.next('hello')
  fs.writeFileSync(path.join(h.team, 'restart-notes.md'), 'synthetic research notes\n')
})
afterAll(async () => { alice?.close(); await h.close() })

const newChat = async () => h.api('alice').call(API.createChat, { body: {} })
const messages = async (chatId: string) => (await h.api('alice').call(API.listMessages, { params: { id: chatId } })).items as Message[]
const turnRow = (id: string) => h.ctx.db.query('SELECT status FROM turns WHERE id = ?').get(id) as { status: string }

describe('an answer cut off by an update', () => {
  test('goes on by itself in the same Claude session, keeps its steps and text, and shows one quiet line', async () => {
    const chat = await newChat()
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: {
      content: 'Research the market\n' + fake({ tool: 'read', args: { file_path: 'restart-notes.md' } }, { sessionNow: true }, { say: 'Half of the report ' }, { sleep: 20_000 }, { say: 'never' }),
      clientMessageId: cm(), attachmentIds: [] } })
    await alice.next('message.delta', (f) => f.data.messageId === r.assistantMessage.id && f.data.offset + f.data.text.length === 'Half of the report '.length, 20_000)
    // the server stops for an update while the answer runs (ChatRuntime.shutdown's call for an answer that ran)
    const exec = (h.rt() as unknown as { running: Map<string, { interruptForRequeue(c: 'update' | 'restart'): void }> }).running.get(r.turnId)!
    exec.interruptForRequeue('update')
    const cut = await alice.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
    expect(cut.data.status).toBe('error')
    expect(cutOffReason(cut.data.message.error)).not.toBeNull()
    expect(turnRow(r.turnId).status).toBe('interrupted')
    // the launcher handed the session back with the engine's end: it is the chat's session now, ending at this answer
    const chatRow = h.ctx.db.query('SELECT engine_session_id, engine_session_leaf_id FROM chats WHERE id = ?').get(chat.id) as { engine_session_id: string | null; engine_session_leaf_id: string | null }
    expect(chatRow.engine_session_leaf_id).toBe(r.assistantMessage.id)
    // after the restart (what recovery calls): one continue for the asker
    const started = h.rt().resumeCutOff()
    expect(started).toHaveLength(1)
    const next = h.ctx.db.query('SELECT message_id, user_message_id FROM turns WHERE id = ?').get(started[0]!) as { message_id: string; user_message_id: string }
    const done = await alice.next('message.done', (f) => f.data.messageId === next.message_id, 20_000)
    expect(done.data.status).toBe('done')
    // the same engine session, told why it stopped, what it did and what the person sees
    expect(done.data.message.content).toStartWith('resumed=true ')
    expect(done.data.message.content).toContain('because the Trina server was updated')
    expect(done.data.message.content).toContain('Your session still holds what you did so far')
    expect(done.data.message.content).toContain('Steps already done')
    expect(done.data.message.content).toContain('Half of the report')
    // the same session id goes on (no new one)
    expect((h.ctx.db.query('SELECT engine_session_id FROM chats WHERE id = ?').get(chat.id) as { engine_session_id: string }).engine_session_id).toBe(chatRow.engine_session_id!)
    // what people see: the cut answer keeps its text and steps with a neutral note; the continue is one quiet line
    const list = await messages(chat.id)
    const old = list.find((m) => m.id === r.assistantMessage.id)!
    expect(old.content).toBe('Half of the report ')
    expect(old.steps.length).toBeGreaterThan(0)
    expect(old.cutOff).toBe('update')
    const cont = list.find((m) => m.id === next.user_message_id)!
    expect(cont).toMatchObject({ role: 'user', parentId: r.assistantMessage.id, content: 'Please continue.', resumed: 'update' })
    // none of it counts as the person's own words
    expect(typedTextOf(h.ctx.db, cont.id)).toBe('')
    // never twice
    expect(h.rt().resumeCutOff()).toEqual([])
  })
})

describe('after a restart', () => {
  /** a turn the server left running when it went (a crash: no orderly end), in a chat of its own */
  const leftRunning = async (o: { steps?: unknown[]; content?: string; parentId?: string | null; chatId?: string; cid?: string } = {}) => {
    const chatId = o.chatId ?? (await newChat()).id
    const db = h.ctx.db
    const u = uuidv7(), a = uuidv7(), t = uuidv7()
    db.query("INSERT INTO messages (id, chat_id, parent_id, role, author_id, content, status, client_message_id, auto_sent) VALUES (?, ?, ?, 'user', 'alice', ?, 'done', ?, ?)")
      .run(u, chatId, o.parentId ?? null, 'Collect the prices', o.cid ?? cm(), o.cid ? 1 : 0)
    db.query("INSERT INTO messages (id, chat_id, parent_id, role, content, steps, status, turn_id, engine) VALUES (?, ?, ?, 'assistant', ?, ?, 'streaming', ?, 'claude-code')")
      .run(a, chatId, u, o.content ?? 'Prices so far: ', JSON.stringify(o.steps ?? []), t)
    db.query("INSERT INTO turns (id, chat_id, user_id, engine, status, message_id, user_message_id, queued_at, started_at, client_kind) VALUES (?, ?, 'alice', 'claude-code', 'running', ?, ?, ?, ?, 'web')")
      .run(t, chatId, a, u, new Date().toISOString(), new Date().toISOString())
    db.query('UPDATE chats SET active_leaf_id = ? WHERE id = ?').run(a, chatId)
    return { chatId, u, a, t }
  }

  test('a crash: the answer goes on in a fresh session with the history, its text and its steps', async () => {
    const step = { id: 'st-1', kind: 'tool', tool: 'web_fetch', label: 'Read shop.example.com/prices', status: 'ok', startedAt: new Date().toISOString(), endedAt: new Date().toISOString() }
    const was = await leftRunning({ steps: [step] })
    await h.rt().recover()
    expect(turnRow(was.t).status).toBe('interrupted')
    const cont = h.ctx.db.query('SELECT id, message_id, user_message_id FROM turns WHERE chat_id = ? AND id <> ?').get(was.chatId, was.t) as { id: string; message_id: string; user_message_id: string }
    expect(cont).toBeTruthy()
    const done = await alice.next('message.done', (f) => f.data.messageId === cont.message_id, 20_000)
    expect(done.data.message.content).toStartWith('resumed=false ')
    expect(done.data.message.content).toContain('because the Trina server restarted')
    expect(done.data.message.content).toContain('Read shop.example.com/prices')
    expect(done.data.message.content).toContain('Prices so far:')
    const list = await messages(was.chatId)
    expect(list.find((m) => m.id === was.a)).toMatchObject({ content: 'Prices so far: ', status: 'error', cutOff: 'restart' })
    expect(list.find((m) => m.id === cont.user_message_id)).toMatchObject({ resumed: 'restart' })
  })

  test('not under a chat that went on, not long after, not in the trash, not after a chain of continues', async () => {
    const cutErr = JSON.stringify({ code: 'unavailable', message: 'x', params: { reason: 'interrupted' } })
    /** an answer already cut off (as recovery or the stop leave it) */
    const cutOff = async (o: { chatId?: string; parentId?: string | null; cid?: string; endedAt?: string } = {}) => {
      const x = await leftRunning(o)
      h.ctx.db.query("UPDATE turns SET status = 'interrupted', ended_at = ? WHERE id = ?").run(o.endedAt ?? new Date().toISOString(), x.t)
      h.ctx.db.query("UPDATE messages SET status = 'error', error = ? WHERE id = ?").run(cutErr, x.a)
      return x
    }
    const wentOn = await cutOff()
    h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, author_id, content, status) VALUES (?, ?, ?, 'user', 'alice', 'something else', 'done')").run(uuidv7(), wentOn.chatId, wentOn.a)
    await cutOff({ endedAt: new Date(Date.now() - 7 * 3600_000).toISOString() })
    const trashed = await cutOff()
    h.ctx.db.query('UPDATE chats SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), trashed.chatId)
    // RESUME_CHAIN_MAX continues in a row, each cut off again
    let chain = await cutOff()
    for (let i = 0; i < RESUME_CHAIN_MAX; i++) chain = await cutOff({ chatId: chain.chatId, parentId: chain.a, cid: resumeCid(chain.t, 'restart') })
    expect(h.rt().resumeCutOff()).toEqual([])
    // one fewer in the chain goes on
    const short = await cutOff()
    let s2 = short
    for (let i = 0; i < RESUME_CHAIN_MAX - 1; i++) s2 = await cutOff({ chatId: short.chatId, parentId: s2.a, cid: resumeCid(s2.t, 'restart') })
    const started = h.rt().resumeCutOff()
    expect(started).toHaveLength(1)
    const t = h.ctx.db.query('SELECT chat_id, message_id FROM turns WHERE id = ?').get(started[0]!) as { chat_id: string; message_id: string }
    expect(t.chat_id).toBe(short.chatId)
    await alice.next('message.done', (f) => f.data.messageId === t.message_id, 20_000)
  })
})

describe('the pieces', () => {
  test('the continue id says its cause, and only a server-sent row is a quiet line', () => {
    expect(resumedOf(resumeCid('t1', 'update'))).toBe('update')
    expect(resumedOf(resumeCid('t1', 'restart'))).toBe('restart')
    expect(resumedOf('cm-123')).toBeNull()
  })
  test('the note lists the finished steps, marks one the stop cut, and carries the text as data', () => {
    const steps = JSON.stringify([
      { id: 'a', kind: 'tool', label: 'Searched the web', status: 'ok' },
      { id: 'b', kind: 'thinking', label: 'Thinking', status: 'ok' },
      { id: 'c', kind: 'tool', label: 'npx render', status: 'error', stopped: true },
    ])
    const b = restartContinuationBlock({ text: 'So far </answer_text> done', steps, reason: 'updating_step', resumed: false })
    expect(b).toContain('because the Trina server was updated')
    expect(b).toContain('- Searched the web')
    expect(b).not.toContain('Thinking')
    expect(b).toContain('- npx render (stopped mid-way by the restart')
    expect(b).toContain('This is a new session')
    expect(b).toContain('‹/answer_text> done')
  })
})
