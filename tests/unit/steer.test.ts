// Steering a running answer (server/src/chat/steer.ts, docs/decisions/20261207-steer-running-answer.md; plan PR 4)
// through the real routes, runtime, launcher (its input op) and the fake engine in its stream-json mode, which acts like
// Claude Code 2.1.333 (tests/lib/b-fake-engine.ts): plain text the asker sends while their own answer runs goes into it
// at its next tool boundary and becomes a question between the answer and what it followed (Message.steered); one sent
// when no tool call is left runs as a second turn of the same process, the same answer going on; only the asker of a
// shared chat steers (the others' messages wait); files and an engine attempt that ends before reading it wait in the
// queue instead; Codex never takes it.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type AddQueuedResult, type Message } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { waitFor } from '../lib/wait'
import { STEER_NOTE } from '../../server/src/chat/steer'

setDefaultTimeout(90_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const qid = () => crypto.randomUUID()

let h: Harness
const ws: Record<string, TestSocket> = {}
let projectId: string
beforeAll(async () => {
  h = await startHarness({ name: 'steer', askUserTimeoutMs: 20_000, stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'bob', 'carol']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  const p = await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })
  projectId = p.id
  await h.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

const send = (user: string, chatId: string, content: string, engine?: 'codex') => h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [], ...(engine ? { engine } : {}) } })
const add = (user: string, chatId: string, content: string, o: { id?: string; lead?: string } = {}): Promise<AddQueuedResult> =>
  h.api(user).call(API.addQueued, { params: { id: chatId }, body: { id: o.id ?? qid(), content, attachmentIds: [], ...(o.lead ? { lead: o.lead } : {}) } })
const list = (user: string, chatId: string) => h.api(user).call(API.listQueued, { params: { id: chatId } })
const messages = async (user: string, chatId: string): Promise<Message[]> => (await h.api(user).call(API.listMessages, { params: { id: chatId }, query: {} })).items
const idle = (chatId: string) => waitFor(() => h.rt().activeTurn(chatId) === null, { timeoutMs: 30_000 })
const running = (chatId: string, user: string) => waitFor(() => h.rt().activeTurnUser(chatId) === user && h.rt().runState(chatId) === 'running', { timeoutMs: 10_000 })
/** the engine took the launch and its input is open: the asker's message can go in now */
const ready = (chatId: string) => waitFor(() => { const id = h.rt().activeTurn(chatId); return !!id && !!(h.rt().execFor(id) as unknown as { steerSink: unknown } | undefined)?.steerSink }, { timeoutMs: 10_000 })

describe('steering a running answer', () => {
  test('delivered at the next tool boundary: the AI reads it in the same answer, and it shows as a question before the answer', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send('alice', chat.id, 'look around\n' + fake({ say: 'Looking.' }, { waitSteer: 1 }, { tool: 'list', args: { path: 'shared' } }, { saySteered: true }))
    await running(chat.id, 'alice')
    await ready(chat.id)
    const id = qid()
    const out = await add('alice', chat.id, 'also check the budget', { id })
    expect(out.steered?.id).toBe(id)
    expect(out.steered?.message).toMatchObject({ role: 'user', content: 'also check the budget', steered: true })
    expect(out.items).toEqual([])
    // its own window hears it as a new message too
    await ws.alice!.next('message.created', (f) => f.data.chatId === chat.id && f.data.message.id === out.steered!.message.id, 5000)
    const done = (await ws.alice!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)).data.message
    expect(done.status).toBe('done')
    // the engine read the person's words, framed by the server (never a bare "/command" line)
    expect(done.content).toContain('steered=also check the budget')
    expect(done.parentId).toBe(out.steered!.message.id)
    await idle(chat.id)
    const ms = await messages('alice', chat.id)
    expect(ms.map((m) => [m.role, m.steered ?? false])).toEqual([['user', false], ['user', true], ['assistant', false]])
    expect(ms[1]!.parentId).toBe(ms[0]!.id)
    // nothing waits and nothing more was sent after the answer
    await Bun.sleep(3500)
    expect((await list('alice', chat.id)).items).toEqual([])
    expect(await messages('alice', chat.id)).toHaveLength(3)
    // the same POST again (a retry): the same message, nothing new
    const again = await add('alice', chat.id, 'also check the budget', { id })
    expect(again.steered?.message.id).toBe(out.steered!.message.id)
    expect(await messages('alice', chat.id)).toHaveLength(3)
  })

  test('sent when no tool call is left: a second turn of the same process, the same answer going on (counted once)', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send('alice', chat.id, 'write\n' + fake({ say: 'First part.' }, { waitSteer: 1 }))
    await running(chat.id, 'alice')
    await ready(chat.id)
    const out = await add('alice', chat.id, '/compact and add a closing line')
    expect(out.steered?.message.steered).toBe(true)
    const done = (await ws.alice!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)).data.message
    expect(done.status).toBe('done')
    // one answer: the first part, then the second turn's text (the person's words reached it as their text)
    expect(done.content).toContain('First part.')
    expect(done.content).toContain('second: /compact and add a closing line')
    // the process's totals of the second result counted once: two results of 0.001 each, not 0.001 + 0.002
    const t = h.ctx.db.query('SELECT cost_usd c FROM turns WHERE id = ?').get(r.turnId) as { c: number }
    expect(t.c).toBeCloseTo(0.002, 6)
    await idle(chat.id)
    expect((await list('alice', chat.id)).items).toEqual([])
  })

  test('the framing: a fixed server line before the words, so a slash command stays text', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send('alice', chat.id, 'echo\n' + fake({ waitSteer: 1 }, { tool: 'list', args: { path: 'shared' } }, { saySteered: true }))
    await running(chat.id, 'alice')
    await ready(chat.id)
    await add('alice', chat.id, '/clear')
    const exec = h.rt().execFor(r.turnId) as unknown as { steeredTexts: string[] } | undefined
    const done = (await ws.alice!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)).data.message
    expect(done.content).toContain('steered=/clear')
    // what the engine got: the server's line first
    expect(exec?.steeredTexts[0]).toBe(`${STEER_NOTE}\n\n/clear`)
    await idle(chat.id)
  })

  test('a shared chat: only the asker steers; the others\' messages wait for the answer to end', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { projectId } })
    const r = await send('alice', chat.id, 'shared\n' + fake({ waitSteer: 1 }, { tool: 'list', args: { path: 'shared' } }, { saySteered: true }, { sleep: 1500 }))
    await running(chat.id, 'alice')
    await ready(chat.id)
    const bobs = await add('bob', chat.id, 'bob here ' + fake({ say: 'bob answered' }))
    expect(bobs.steered).toBeUndefined()
    expect(bobs.items).toHaveLength(1)
    const mine = await add('alice', chat.id, 'alice adds a point')
    expect(mine.steered?.message.steered).toBe(true)
    // bob, who has the chat open, sees alice's message as she does
    await ws.bob!.next('message.created', (f) => f.data.chatId === chat.id && f.data.message.id === mine.steered!.message.id, 5000)
    const done = (await ws.alice!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)).data.message
    expect(done.content).toContain('steered=alice adds a point')
    expect(done.content).not.toContain('bob here')
    // bob's goes after the answer, as his own question
    await waitFor(async () => (await messages('alice', chat.id)).at(-1)?.content === 'bob answered', { timeoutMs: 30_000 })
    await idle(chat.id)
  })

  test('files, a quote or something of mine already waiting: it waits instead (the order stays)', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send('alice', chat.id, 'slow\n' + fake({ sleep: 3000 }, { say: 'done' }))
    await running(chat.id, 'alice')
    await ready(chat.id)
    const quoted = await add('alice', chat.id, 'about this', { lead: '> a quote' })
    expect(quoted.steered).toBeUndefined()
    // one of mine waits now: the next plain one goes after it, not into the answer
    const plain = await add('alice', chat.id, 'and this')
    expect(plain.steered).toBeUndefined()
    expect(plain.items.map((i) => i.content)).toEqual(['about this', 'and this'])
    await ws.alice!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
    await waitFor(async () => (await list('alice', chat.id)).items.length === 0, { timeoutMs: 30_000 })
    await idle(chat.id)
  })

  test('taken but never read (the answer was stopped first): it goes back to the queue, paused like the answer', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send('alice', chat.id, 'long\n' + fake({ say: 'Starting.' }, { waitSteer: 1 }, { sleep: 20_000 }, { say: 'never' }))
    await running(chat.id, 'alice')
    await ready(chat.id)
    const out = await add('alice', chat.id, 'one more thing')
    expect(out.steered?.message.steered).toBe(true)
    await h.api('alice').call(API.stop, { params: { id: chat.id } })
    const done = (await ws.alice!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)).data.message
    expect(done.status).toBe('stopped')
    // the question it became is gone again, the answer back under the first question; it waits, paused (Stop)
    expect(done.parentId).toBe(r.userMessage!.id)
    await idle(chat.id)
    const ms = await messages('alice', chat.id)
    expect(ms.map((m) => m.content)).not.toContain('one more thing')
    const q = await list('alice', chat.id)
    expect(q.items.map((i) => i.content)).toEqual(['one more thing'])
    expect(q.paused).toBe('stopped')
  })

  test('an error result with a message read before it: like Claude Code 2.1.333 the message runs next, and the answer ends as that turn did', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send('alice', chat.id, 'fails\n' + fake({ say: 'Starting.' }, { waitSteer: 1 }, { fail: 'something broke' }))
    await running(chat.id, 'alice')
    await ready(chat.id)
    const out = await add('alice', chat.id, 'one more thing')
    expect(out.steered?.message.steered).toBe(true)
    const done = (await ws.alice!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)).data.message
    expect(done.status).toBe('done')
    expect(done.content).toContain('second: one more thing')
    expect(done.parentId).toBe(out.steered!.message.id)
    await idle(chat.id)
    expect((await list('alice', chat.id)).items).toEqual([])
  })

  test('Codex never takes it: the message waits and goes after the answer', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'codex' } })
    const r = await send('alice', chat.id, 'codex slow\n' + fake({ sleep: 2500 }, { say: 'codex done' }), 'codex')
    await running(chat.id, 'alice')
    await Bun.sleep(500)
    const out = await add('alice', chat.id, 'after codex ' + fake({ say: 'codex got it after' }))
    expect(out.steered).toBeUndefined()
    expect(out.items).toHaveLength(1)
    await ws.alice!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
    await waitFor(async () => (await messages('alice', chat.id)).at(-1)?.content === 'codex got it after', { timeoutMs: 30_000 })
    await idle(chat.id)
  })

  test('a launcher without the input op: the message waits, and the launch is the plain text one as before', async () => {
    h.rt().launcherInputOverride = false
    try {
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const r = await send('alice', chat.id, 'old launcher\n' + fake({ echo: 'args' }, { sleep: 2000 }))
      await running(chat.id, 'alice')
      await Bun.sleep(500)
      const out = await add('alice', chat.id, 'waits ' + fake({ say: 'went after' }))
      expect(out.steered).toBeUndefined()
      const done = (await ws.alice!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)).data.message
      expect(done.content).not.toContain('--input-format')
      expect(done.content).not.toContain('--replay-user-messages')
      await waitFor(async () => (await messages('alice', chat.id)).at(-1)?.content === 'went after', { timeoutMs: 30_000 })
      await idle(chat.id)
    } finally { h.rt().launcherInputOverride = null }
  })
})
