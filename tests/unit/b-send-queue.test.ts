// The server's send queue through the real routes, runtime, launcher and fake engine (server/src/chat/send-queue.ts,
// docs/decisions/20261207-server-send-queue.md): messages added during an answer go as one message when it ends, sent by
// the server as their author; Stop with stop-sends sends them, a plain Stop pauses them; an upload never sends by itself
// and is deduped; typing while my answer waits on a card ends that wait (askerTyped); in a shared chat the others see
// only how many people wait, never what, and nobody but the author reads or changes their queue; the trash drops it.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, ApiError, type ChatQueue, type Message, type TurnRequest } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { waitFor } from '../lib/wait'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const qid = () => crypto.randomUUID()

let h: Harness
const ws: Record<string, TestSocket> = {}
let projectId: string
beforeAll(async () => {
  h = await startHarness({ name: 'b-send-queue', askUserTimeoutMs: 20_000, stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'bob', 'carol']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  const p = await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })
  projectId = p.id
  await h.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }
const send = (user: string, chatId: string, content: string) => h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
const add = (user: string, chatId: string, content: string, o: { id?: string; upload?: true } = {}) =>
  h.api(user).call(API.addQueued, { params: { id: chatId }, body: { id: o.id ?? qid(), content, attachmentIds: [], ...(o.upload ? { upload: true } : {}) } })
const list = (user: string, chatId: string) => h.api(user).call(API.listQueued, { params: { id: chatId } })
const messages = async (user: string, chatId: string): Promise<Message[]> => (await h.api(user).call(API.listMessages, { params: { id: chatId }, query: {} })).items
const idle = (chatId: string) => waitFor(() => h.rt().activeTurn(chatId) === null, { timeoutMs: 15_000 })
const SLOW = (say: string) => 'slow\n' + fake({ sleep: 2500 }, { say })

describe('server send queue', () => {
  test('added during my answer: waits, then the server sends them as ONE message of mine when it ends', async () => {
    const chat = await h.api('carol').call(API.createChat, { body: {} })
    const slow = await send('carol', chat.id, SLOW('first answer'))
    await waitFor(() => h.rt().activeTurnUser(chat.id) === 'carol', { timeoutMs: 5000 })
    const a = qid()
    await add('carol', chat.id, 'one', { id: a })
    const q = await add('carol', chat.id, 'two\n' + fake({ say: 'got both' }))
    expect(q.items.map((i) => i.content)).toEqual(['one', 'two\n' + fake({ say: 'got both' })])
    expect(q.paused).toBeNull()
    // only the author hears it
    await ws.carol!.next('chat.queue', (f) => f.data.chatId === chat.id && f.data.queue.items.length === 2, 5000)
    await ws.carol!.next('message.done', (f) => f.data.messageId === slow.assistantMessage.id, 20_000)
    const sent = await ws.carol!.next('message.created', (f) => f.data.chatId === chat.id && f.data.message.role === 'user' && f.data.message.content.startsWith('one'), 15_000)
    expect(sent.data.message.content).toBe('one\n\ntwo\n' + fake({ say: 'got both' }))
    expect(sent.data.message.author?.id ?? 'carol').toBe('carol')
    await idle(chat.id)
    expect((await list('carol', chat.id)).items).toEqual([])
    const ms = await messages('carol', chat.id)
    expect(ms.at(-1)?.content).toBe('got both')
    // the combined message's client id is the first one's
    expect(h.ctx.db.query('SELECT client_message_id c FROM messages WHERE id = ?').get(sent.data.message.id)).toEqual({ c: `${a}.2` })
  })

  test('Stop: with stop-sends what waits goes at once; a plain Stop pauses it until Send now', async () => {
    const chat = await h.api('carol').call(API.createChat, { body: {} })
    await send('carol', chat.id, 'slow\n' + fake({ sleep: 20_000 }, { say: 'never' }))
    await waitFor(() => h.rt().runState(chat.id) === 'running', { timeoutMs: 5000 })
    await add('carol', chat.id, 'after stop ' + fake({ say: 'went after stop' }))
    await h.api('carol').call(API.queueStopSends, { params: { id: chat.id } })
    await h.api('carol').call(API.stop, { params: { id: chat.id } })
    await waitFor(async () => (await messages('carol', chat.id)).at(-1)?.content === 'went after stop', { timeoutMs: 20_000 })
    await idle(chat.id)
    // a plain Stop: paused
    await send('carol', chat.id, 'slow\n' + fake({ sleep: 20_000 }, { say: 'never' }))
    await waitFor(() => h.rt().runState(chat.id) === 'running', { timeoutMs: 5000 })
    await add('carol', chat.id, 'paused one ' + fake({ say: 'sent now' }))
    await h.api('carol').call(API.stop, { params: { id: chat.id } })
    await idle(chat.id)
    await waitFor(async () => (await list('carol', chat.id)).paused === 'stopped', { timeoutMs: 5000 })
    await Bun.sleep(3500)
    expect((await list('carol', chat.id)).items).toHaveLength(1)
    await h.api('carol').call(API.sendQueuedNow, { params: { id: chat.id }, body: {} })
    await waitFor(async () => (await messages('carol', chat.id)).at(-1)?.content === 'sent now', { timeoutMs: 20_000 })
  })

  test('an upload is deduped by id and kept paused: it never sends by itself', async () => {
    const chat = await h.api('carol').call(API.createChat, { body: {} })
    const id = qid()
    await add('carol', chat.id, 'from an old browser', { id, upload: true })
    const again = await h.api('carol').call(API.addQueued, { params: { id: chat.id }, body: { id, content: 'from an old browser', attachmentIds: [], upload: true } })
    expect(again.items).toHaveLength(1)
    expect(again.paused).toBe('away')
    await Bun.sleep(3500)
    expect((await messages('carol', chat.id)).length).toBe(0)
  })

  test('typing while my answer waits on a card ends that wait, as a send does (askerTyped)', async () => {
    const chat = await h.api('carol').call(API.createChat, { body: {} })
    const r = await send('carol', chat.id, fake({ tool: 'ask_user', args: { question: 'Red or blue?', options: [{ label: 'Red', value: 'red' }, { label: 'Blue', value: 'blue' }] }, sayResult: true }, { say: 'NEXT-STEP' }))
    const card = (await ws.carol!.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request as TurnRequest
    await add('carol', chat.id, 'never mind ' + fake({ say: 'OK.' }))
    // the card's wait ends long before its own time: the answer ends, then the queued message goes
    await ws.carol!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 8000)
    await waitFor(async () => (await messages('carol', chat.id)).at(-1)?.content === 'OK.', { timeoutMs: 20_000 })
    await ws.carol!.next('turn.request.closed', (f) => f.data.requestId === card.requestId, 10_000)
  })

  test('shared chat: the others see how many wait, never what; nobody else reads or changes my queue; first queued goes first', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { projectId } })
    const slow = await send('alice', chat.id, SLOW('alice answer'))
    await waitFor(() => h.rt().activeTurnUser(chat.id) === 'alice', { timeoutMs: 5000 })
    const SECRET = 'bob private plan ' + crypto.randomUUID()
    const mine = await add('bob', chat.id, SECRET + ' ' + fake({ say: 'bob answered' }))
    expect((await h.api('alice').call(API.getChat, { params: { id: chat.id } })).shared?.waiting).toBe(1)
    expect((await h.api('bob').call(API.getChat, { params: { id: chat.id } })).shared?.waiting).toBeUndefined()
    // alice's own view of the queue is hers (empty); she cannot edit or remove bob's
    expect((await list('alice', chat.id)).items).toEqual([])
    expect((await errOf(h.api('alice').call(API.editQueued, { params: { id: chat.id, itemId: mine.items[0]!.id }, body: { content: 'x' } }))).status).toBe(404)
    await h.api('alice').call(API.removeQueued, { params: { id: chat.id, itemId: mine.items[0]!.id } })
    expect((await list('bob', chat.id)).items).toHaveLength(1)
    // someone outside the project: the 404 of a missing chat
    expect((await errOf(list('erin', chat.id))).status).toBe(404)
    // a direct send of alice's after her answer would jump bob: 409 shared_chat_next, naming nobody
    await ws.alice!.next('message.done', (f) => f.data.messageId === slow.assistantMessage.id, 20_000)
    await waitFor(async () => (await messages('alice', chat.id)).at(-1)?.content === 'bob answered', { timeoutMs: 20_000 })
    // the text never reached alice's socket before it was sent
    expect(ws.alice!.frames.some((f) => f.type === 'chat.queue' && JSON.stringify(f).includes(SECRET))).toBe(false)
    const sent = (await messages('alice', chat.id)).find((m) => m.content.startsWith(SECRET))
    expect(sent?.author?.id).toBe('bob')
  })

  test('a direct send while someone else waits (here: editing theirs) is refused 409 shared_chat_next, naming nobody', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { projectId } })
    // an upload is paused: it holds nobody back
    await add('bob', chat.id, 'old', { upload: true })
    expect((await send('alice', chat.id, fake({ say: 'a' }))).turnId).toBeTruthy()
    await idle(chat.id)
    await send('alice', chat.id, SLOW('long'))
    await waitFor(() => h.rt().activeTurnUser(chat.id) === 'alice', { timeoutMs: 5000 })
    const q = await add('bob', chat.id, 'bob next ' + fake({ say: 'b' }))
    await h.api('bob').call(API.queueEditing, { params: { id: chat.id }, body: { itemId: q.items.at(-1)!.id } })
    await idle(chat.id)
    // bob's messages wait (held by his edit): alice's direct send goes after them
    const next = await errOf(send('alice', chat.id, 'me first'))
    expect([next.status, next.body.params?.reason]).toEqual([409, 'shared_chat_next'])
    expect(next.body.message).not.toContain('Bob')
    // his edit ends: his messages go (the paused upload with them? no: a new message ended that pause, they go together)
    await h.api('bob').call(API.queueEditing, { params: { id: chat.id }, body: { itemId: null } })
    await waitFor(async () => (await messages('alice', chat.id)).at(-1)?.content === 'b', { timeoutMs: 20_000 })
  })

  test('the chat in the trash takes the waiting messages with it', async () => {
    const chat = await h.api('carol').call(API.createChat, { body: {} })
    await add('carol', chat.id, 'kept', { upload: true })
    await h.api('carol').call(API.deleteChat, { params: { id: chat.id } })
    expect(h.ctx.db.query('SELECT COUNT(*) n FROM chat_queued_messages WHERE chat_id = ?').get(chat.id)).toEqual({ n: 0 })
    // the event travels on the websocket, the answer of deleteChat on HTTP: they are two sockets with no order between
    // them, so the frame may land a moment after the answer. Wait for it.
    const last = () => ws.carol!.frames.filter((f) => f.type === 'chat.queue' && f.data.chatId === chat.id).at(-1) as { data: { queue: ChatQueue } } | undefined
    await waitFor(() => last()?.data.queue.items.length === 0, { timeoutMs: 5000 })
    expect(last()?.data.queue.items).toEqual([])
  })

  test('at most 10 wait: the 11th is refused 409 queue_full; uploads of an old stored queue do not use them up', async () => {
    const chat = await h.api('carol').call(API.createChat, { body: {} })
    for (let i = 0; i < 12; i++) await add('carol', chat.id, `old ${i}`, { upload: true })
    await send('carol', chat.id, 'slow\n' + fake({ sleep: 20_000 }, { say: 'never' }))
    await waitFor(() => h.rt().runState(chat.id) === 'running', { timeoutMs: 5000 })
    for (let i = 0; i < 10; i++) await add('carol', chat.id, `m${i}`)
    const full = await errOf(add('carol', chat.id, 'one more'))
    expect([full.status, full.body.params?.reason]).toEqual([409, 'queue_full'])
    await h.api('carol').call(API.stop, { params: { id: chat.id } })
    await idle(chat.id)
  })
})

// a message to Trina that waits keeps its quote (답장) and its mentions (docs/decisions/20261210-shared-chat-group-chat.md,
// 20261210-main-box-mentions.md): checked when it is added, stored with it, sent with it; one that quotes another message
// goes in a send of its own; a quote that cannot be quoted any more when it goes is left off, the message still goes
describe('a waiting message keeps its quote and mentions', () => {
  test('stored, listed for its author, sent with the message; a stale quote is left off', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { projectId } })
    const first = await send('alice', chat.id, 'kickoff\n' + fake({ say: 'the plan' }))
    await ws.alice!.next('message.done', (f) => f.data.messageId === first.assistantMessage.id, 20_000)
    await idle(chat.id)
    const answer = first.assistantMessage.id
    const people = await h.api('bob').call(API.sendPeopleMessage, { params: { id: chat.id }, body: { content: 'quote me', clientId: cm() } })
    // a quote that is not of this chat is refused when it is added, as a send refuses it
    const other = await h.api('bob').call(API.createChat, { body: {} })
    const bad = await errOf(h.api('bob').call(API.addQueued, { params: { id: chat.id }, body: { id: qid(), content: 'x', attachmentIds: [], replyTo: { kind: 'message', id: other.id } } }))
    expect(bad.status).toBe(404)

    const slow = await send('alice', chat.id, SLOW('busy'))
    await waitFor(() => h.rt().activeTurnUser(chat.id) === 'alice', { timeoutMs: 5000 })
    const q1 = qid(), q2 = qid()
    await h.api('bob').call(API.addQueued, { params: { id: chat.id }, body: { id: q1, content: 'about the plan\n' + fake({ say: 'quoted ok' }), attachmentIds: [], replyTo: { kind: 'message', id: answer }, mentions: ['alice', 'nobody-here'] } })
    const q = await h.api('bob').call(API.addQueued, { params: { id: chat.id }, body: { id: q2, content: 'and this one\n' + fake({ say: 'stale ok' }), attachmentIds: [], replyTo: { kind: 'people', id: people.id } } })
    expect(q.items.map((i) => [i.replyTo, i.mentions])).toEqual([[{ kind: 'message', id: answer }, ['alice']], [{ kind: 'people', id: people.id }, undefined]])
    // the second quotes another message: it waits for a send of its own; its quote is deleted meanwhile
    await h.api('bob').call(API.deletePeopleMessage, { params: { id: chat.id, messageId: people.id } })
    await ws.alice!.next('message.done', (f) => f.data.messageId === slow.assistantMessage.id, 20_000)
    await waitFor(() => (h.ctx.db.query("SELECT COUNT(*) n FROM messages WHERE chat_id = ? AND role = 'user' AND author_id = 'bob'").get(chat.id) as { n: number }).n === 2, { timeoutMs: 30_000 })
    await idle(chat.id)
    const rows = h.ctx.db.query("SELECT content, reply_kind, reply_id, mentions FROM messages WHERE chat_id = ? AND role = 'user' AND author_id = 'bob' ORDER BY created_at").all(chat.id) as { content: string; reply_kind: string | null; reply_id: string | null; mentions: string }[]
    expect(rows[0]).toMatchObject({ reply_kind: 'message', reply_id: answer, mentions: '["alice"]' })
    expect(rows[0]!.content.startsWith('about the plan')).toBe(true)
    expect(rows[1]).toMatchObject({ reply_kind: null, reply_id: null })
    expect(rows[1]!.content.startsWith('and this one')).toBe(true)
    // alice was mentioned: her notice says so
    const n = h.ctx.db.query("SELECT mention FROM chat_notices_all WHERE user_id = 'alice' AND chat_id = ? AND mention = 1").get(chat.id)
    expect(n).toEqual({ mention: 1 })
  })
})
