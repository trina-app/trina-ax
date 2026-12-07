// The server's send queue (server/src/chat/send-queue.ts, docs/decisions/20261207-server-send-queue.md): a person's
// waiting messages are theirs alone until the server sends them. Roles x routes on a chat shared with people (alice's,
// with bob and erin by name) while alice's answer runs: bob queues a canary; nobody else (alice who runs the answer,
// erin in the chat, carol the admin and dana the owner outside it) reads it through any route or socket frame, changes
// or removes it, or learns more than how many people wait (the people in the chat) or that the chat exists (outside
// it: the 404 of a missing chat). After the answer the server sends it as bob, and only then does anyone see it.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, ApiError } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { waitFor } from '../lib/wait'

setDefaultTimeout(120_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const CANARY = 'SEC-QUEUE-CANARY-' + crypto.randomUUID()
const PEOPLE = ['alice', 'bob', 'carol', 'dana', 'erin'] as const
type Who = (typeof PEOPLE)[number]

let h: Harness
const ws: Partial<Record<Who, TestSocket>> = {}
let chatId: string, itemId: string, answerId: string
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }

beforeAll(async () => {
  h = await startHarness({ name: 'sec-send-queue', askUserTimeoutMs: 2500, stallTimeoutMs: 60_000 })
  for (const u of PEOPLE) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  chatId = (await h.api('alice').call(API.createChat, { body: {} })).id
  const first = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: fake({ say: 'hi' }), clientMessageId: cm(), attachmentIds: [] } })
  await ws.alice!.next('message.done', (f) => f.data.messageId === first.assistantMessage.id, 30_000)
  const subjects = [{ subjectType: 'user' as const, subjectId: 'bob' }, { subjectType: 'user' as const, subjectId: 'erin' }]
  let s = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects } })
  if (s.status === 'confirm') s = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects, confirmKey: s.confirmKey } })
  expect(s.status).toBe('saved')
  const slow = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: 'slow\n' + fake({ sleep: 6000 }, { say: 'done' }), clientMessageId: cm(), attachmentIds: [] } })
  answerId = slow.assistantMessage.id
  await waitFor(() => h.rt().activeTurnUser(chatId) === 'alice', { timeoutMs: 5000 })
  const q = await h.api('bob').call(API.addQueued, { params: { id: chatId }, body: { id: crypto.randomUUID(), content: `${CANARY}\n${fake({ say: 'bob got it' })}`, attachmentIds: [] } })
  itemId = q.items[0]!.id
})
afterAll(async () => { for (const s of Object.values(ws)) s?.close(); await h.close() })

describe('a waiting message is its author\'s alone', () => {
  test('every other person: the list is their own (empty) or the 404 of a missing chat; edit, remove, send-now, editing and stop-sends never touch bob\'s', async () => {
    const step = async <T>(label: string, p: Promise<T>) => { try { return await p } catch (e) { throw new Error(`${label}: ${(e as ApiError).status}`) } }
    for (const who of ['alice', 'erin'] as const) {
      const mine = await step(`${who} list`, h.api(who).call(API.listQueued, { params: { id: chatId } }))
      expect(mine.items).toEqual([])
      expect(JSON.stringify(mine)).not.toContain(CANARY)
      expect((await errOf(h.api(who).call(API.editQueued, { params: { id: chatId, itemId }, body: { content: 'taken over' } }))).status).toBe(404)
      await step(`${who} remove`, h.api(who).call(API.removeQueued, { params: { id: chatId, itemId } }))
      await step(`${who} editing`, h.api(who).call(API.queueEditing, { params: { id: chatId }, body: { itemId } }))
      await step(`${who} send-now`, h.api(who).call(API.sendQueuedNow, { params: { id: chatId }, body: {} }))
    }
    for (const who of ['carol', 'dana'] as const) {
      // one call at a time: a rejected call made ahead of its await would be an unhandled rejection
      for (const call of [
        () => h.api(who).call(API.listQueued, { params: { id: chatId } }),
        () => h.api(who).call(API.addQueued, { params: { id: chatId }, body: { id: crypto.randomUUID(), content: 'x', attachmentIds: [] } }),
        () => h.api(who).call(API.editQueued, { params: { id: chatId, itemId }, body: { content: 'x' } }),
        () => h.api(who).call(API.removeQueued, { params: { id: chatId, itemId } }),
        () => h.api(who).call(API.sendQueuedNow, { params: { id: chatId }, body: {} }),
        () => h.api(who).call(API.queueEditing, { params: { id: chatId }, body: { itemId: null } }),
        () => h.api(who).call(API.queueStopSends, { params: { id: chatId } }),
      ]) {
        const e = await errOf(call())
        expect(e.status).toBe(404)
        expect(JSON.stringify(e.body)).not.toContain(CANARY)
      }
    }
    // bob's message is still there, unchanged and not held by anyone else's "editing"
    const bobs = await h.api('bob').call(API.listQueued, { params: { id: chatId } })
    expect(bobs.items.map((i) => i.content)).toEqual([`${CANARY}\n${fake({ say: 'bob got it' })}`])
  })

  test('the people in the chat learn only how many wait; no frame to anyone but bob carries the text before it is sent', async () => {
    expect((await h.api('alice').call(API.getChat, { params: { id: chatId } })).shared?.waiting).toBe(1)
    expect((await h.api('erin').call(API.getChat, { params: { id: chatId } })).shared?.waiting).toBe(1)
    expect((await h.api('bob').call(API.getChat, { params: { id: chatId } })).shared?.waiting).toBeUndefined()
    for (const who of ['alice', 'carol', 'dana', 'erin'] as const) expect(JSON.stringify(ws[who]!.frames).includes(CANARY)).toBe(false)
    expect(ws.bob!.frames.some((f) => f.type === 'chat.queue' && JSON.stringify(f).includes(CANARY))).toBe(true)
    // their own queue events (their no-op calls above) only ever hold their own messages: none
    for (const who of ['alice', 'carol', 'dana', 'erin'] as const)
      for (const f of ws[who]!.frames) if (f.type === 'chat.queue') expect((f.data as { queue: { items: unknown[] } }).queue.items).toEqual([])
  })

  test('after the answer the server sends it as bob; only then the people in the chat see it, and no one outside', async () => {
    await ws.alice!.next('message.done', (f) => f.data.messageId === answerId, 30_000)
    await waitFor(async () => (await h.api('bob').call(API.listMessages, { params: { id: chatId }, query: {} })).items.some((m) => m.content.startsWith(CANARY)), { timeoutMs: 20_000 })
    const seen = (await h.api('alice').call(API.listMessages, { params: { id: chatId }, query: {} })).items.find((m) => m.content.startsWith(CANARY))
    expect(seen?.author?.id).toBe('bob')
    for (const who of ['carol', 'dana'] as const) {
      expect((await errOf(h.api(who).call(API.listMessages, { params: { id: chatId }, query: {} }))).status).toBe(404)
      expect(JSON.stringify(ws[who]!.frames).includes(CANARY)).toBe(false)
    }
  })
})
