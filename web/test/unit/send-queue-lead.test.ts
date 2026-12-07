// A waiting message's `lead` (store/sendQueue.ts): a room's side chat keeps the thread line or quoted message its box
// showed when the message was queued, and the server sends it on top of the text (messages about different things
// never go as one: server/src/chat/send-queue.ts combine, tests/unit/send-queue-server.test.ts). Here: the lead goes to
// the server with the message, and one an older page kept in this browser goes with its upload.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { uuidv7, type ChatQueue } from '@mycel/shared/api'
import { TYPED } from '../../src/lib/provenance'
import { parseQueue, queueKey, serializeQueue, type StoredQueued } from '../../src/lib/sendQueue'
import { forgetUploadsForTest, uploadStoredQueues, useSendQueue } from '../../src/store/sendQueue'
import { CHAT } from './fixtures'

const me = { id: 'olga', name: 'Olga' }
const item = (content: string, lead?: string): StoredQueued => ({ id: uuidv7(), content, attachments: [], author: me, createdAt: new Date().toISOString(), ...(lead ? { lead } : {}) })
const THREAD = '> 🧵 Ben · 4:31 PM (thread_id 0190a0b0-0000-7000-8000-000000000001 in this room)'
const QUOTE = '> Ben · 4:32 PM\n> logo drafts by Friday?'

const realFetch = globalThis.fetch
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const stored = new Map<string, string>()
let posted: Record<string, unknown>[] = []
beforeEach(() => {
  posted = []
  stored.clear()
  forgetUploadsForTest()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k),
    key: (i: number) => [...stored.keys()][i] ?? null, get length() { return stored.size },
  } })
  let queue: ChatQueue = { chatId: CHAT, items: [], paused: null, error: null }
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}'))
    posted.push(body)
    queue = { ...queue, items: [...queue.items, { id: body.id, content: body.content, attachments: [], createdAt: new Date().toISOString(), ...(body.lead ? { lead: body.lead } : {}) }] }
    return new Response(JSON.stringify(queue), { status: 201, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
})
afterEach(() => {
  useSendQueue.getState().reset()
  globalThis.fetch = realFetch
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
  else delete (globalThis as { localStorage?: unknown }).localStorage
})

test('the lead goes to the server with the message, kept apart from its text', async () => {
  useSendQueue.getState().enqueue(me.id, CHAT, { content: 'what was decided?', attachments: [], author: me, lead: THREAD, provenance: TYPED })
  useSendQueue.getState().enqueue(me.id, CHAT, { content: 'plain', attachments: [], author: me, provenance: TYPED })
  await new Promise((r) => setTimeout(r, 5))
  expect(posted.map((b) => [b.content, b.lead])).toEqual([['what was decided?', THREAD], ['plain', undefined]])
  expect(useSendQueue.getState().queues[CHAT]!.items.map((i) => i.lead)).toEqual([THREAD, undefined])
})

test('the lead an older page kept in this browser goes with its upload', async () => {
  const q = { items: [item('translate this', QUOTE), item('plain')], paused: null, after: null }
  expect(parseQueue(serializeQueue(q))!.items.map((i) => i.lead)).toEqual([QUOTE, undefined])
  stored.set(queueKey(me.id, CHAT), serializeQueue(q))
  await uploadStoredQueues(me.id)
  expect(posted.map((b) => [b.content, b.lead, b.upload])).toEqual([['translate this', QUOTE, true], ['plain', undefined, true]])
})
