// Messages sent while an answer runs (store/sendQueue.ts): a thin client of the server's queue
// (docs/decisions/20261207-server-send-queue.md), here against a fake REST server that keeps the queue like the real one
// (dedupe by id, 10 at most, uploads kept paused). The server's own sending is tested in
// tests/unit/send-queue-server.test.ts; the whole flow in web/test/e2e/send-queue.spec.ts.
import { APP, prefilled, TYPED } from '../../src/lib/provenance'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { QUEUE_ITEMS_MAX, uuidv7, type Attachment, type ChatQueue, type QueuedMessage } from '@mycel/shared/api'
import { parseQueue, queueKey, serializeQueue, type StoredQueued } from '../../src/lib/sendQueue'
import { useChats } from '../../src/store/chats'
import { forgetUploadsForTest, queueRetry, QueueFull, queueTimings, stopAndSendQueued, uploadStoredQueues, useSendQueue } from '../../src/store/sendQueue'
import { useUi } from '../../src/store/ui'
import { CHAT, msg } from './fixtures'

const me = { id: 'olga', name: 'Olga' }
const att = (name: string): Attachment => ({ id: uuidv7(), name, path: `users/olga/.attachments/${CHAT}/${name}`, size: 3, mime: 'text/plain', kind: 'text' })
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
const err = (status: number, code: string, params?: Record<string, string>) => json({ error: { code, message: code, ...(params ? { params } : {}) } }, status)
const base = `/api/chats/${CHAT}/queued`

const realFetch = globalThis.fetch
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const stored = new Map<string, string>()
let calls: { method: string; path: string; body: any }[] = []
/** the fake server's queue of the chat (mine) */
let queue: ChatQueue
/** a route the test answers itself first (null: the fake server's) */
let override: ((method: string, path: string, body: any) => Response | Promise<Response> | null) | null = null
/** the chat's answer runs: a POST waits (else the server sends it at once) */
let busy = true

function server(method: string, path: string, body: any): Response {
  if (path === base && method === 'GET') return json(queue)
  if (path === base && method === 'POST') {
    if (!queue.items.some((i) => i.id === body.id)) {
      if (queue.items.length >= (body.upload ? 50 : QUEUE_ITEMS_MAX)) return err(409, 'conflict', { reason: 'queue_full' })
      const it: QueuedMessage = { id: body.id, content: body.content, attachments: [], createdAt: body.createdAt ?? new Date().toISOString(), ...(body.lead ? { lead: body.lead } : {}), ...(body.provenance ? { provenance: body.provenance } : {}) }
      queue = { ...queue, items: [...queue.items, it], paused: body.upload ? 'away' : queue.paused }
    }
    // nothing runs: sent at once
    if (!busy && !queue.paused) queue = { ...queue, items: [] }
    return json(queue, 201)
  }
  const one = new RegExp(`^${base}/([^/]+)$`).exec(path)
  if (one && method === 'PATCH') { queue = { ...queue, items: queue.items.map((i) => (i.id === one[1] ? { ...i, content: body.content } : i)) }; return json(queue) }
  if (one && method === 'DELETE' && one[1] !== 'editing') { queue = { ...queue, items: queue.items.filter((i) => i.id !== one[1]) }; return json(queue) }
  if (path === `${base}/send-now`) { queue = { ...queue, items: [], paused: null }; return json(queue) }
  if (path === `${base}/editing` || path === `${base}/stop-sends`) return new Response(null, { status: 204 })
  if (path === `/api/chats/${CHAT}/stop`) return json({ stopped: true, turnId: null })
  return err(404, 'not_found')
}

beforeEach(() => {
  calls = []
  stored.clear()
  override = null
  busy = true
  queue = { chatId: CHAT, items: [], paused: null, error: null }
  queueRetry.delays = [0, 0]
  forgetUploadsForTest()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k),
    key: (i: number) => [...stored.keys()][i] ?? null, get length() { return stored.size },
  } })
  useChats.getState().reset()
  useSendQueue.getState().reset()
  useUi.setState({ toasts: [] })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://team.localhost')
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, path: url.pathname, body })
    return (await override?.(method, url.pathname, body)) ?? server(method, url.pathname, body)
  }) as typeof fetch
})
afterEach(() => {
  useSendQueue.getState().reset()
  useChats.getState().reset()
  globalThis.fetch = realFetch
  queueRetry.delays = [1_000, 3_000, 8_000]
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
  else delete (globalThis as { localStorage?: unknown }).localStorage
})

/** a chat with a question and a running answer on screen */
function running() {
  const q = msg({ role: 'user', content: 'long task' })
  const a = msg({ role: 'assistant', parentId: q.id, status: 'streaming', turnId: uuidv7() })
  useChats.setState({ threads: { [CHAT]: { messages: [q, a], nextCursor: null, stale: false } } })
  return a
}
const posts = () => calls.filter((c) => c.method === 'POST' && c.path === base)
const shown = () => useSendQueue.getState().queues[CHAT]
const event = (q: ChatQueue) => useSendQueue.getState().apply(CHAT, q)

describe('adding', () => {
  test('a message shows at once and is posted with its id, text, files, the end it follows and its time zone', async () => {
    const a = running()
    const files = [att('notes.txt')]
    useSendQueue.getState().enqueue(me.id, CHAT, { provenance: TYPED, content: 'also check Q4', attachments: files, author: me })
    // before the server answered
    expect(shown()!.items.map((i) => i.content)).toEqual(['also check Q4'])
    const id = shown()!.items[0]!.id
    await tick()
    expect(posts()).toHaveLength(1)
    const body = posts()[0]!.body
    expect(body).toMatchObject({ id, content: 'also check Q4', attachmentIds: [files[0]!.id], after: a.id })
    expect('provenance' in body).toBe(false)
    expect('upload' in body).toBe(false)
    expect(shown()!.items.map((i) => i.id)).toEqual([id])
    expect(shown()!.paused).toBeNull()
  })

  test('what of it the app wrote and the line on top go along', async () => {
    running()
    useSendQueue.getState().enqueue(me.id, CHAT, { provenance: prefilled('Tone: Formal'), content: 'Tone: Formal\nmore', attachments: [], author: me, lead: '> Ben · 4:32 PM\n> logo?' })
    useSendQueue.getState().enqueue(me.id, CHAT, { provenance: APP, content: 'Ask about it', attachments: [], author: me })
    await tick()
    expect(posts().map((c) => c.body.provenance)).toEqual([{ kind: 'prefilled', base: 'Tone: Formal' }, { kind: 'app' }])
    expect(posts()[0]!.body.lead).toBe('> Ben · 4:32 PM\n> logo?')
    expect(shown()!.items[0]!.lead).toBe('> Ben · 4:32 PM\n> logo?')
  })

  test('nothing runs: the server sends it at once and nothing stays waiting', async () => {
    busy = false
    useSendQueue.getState().enqueue(me.id, CHAT, { provenance: TYPED, content: 'now', attachments: [], author: me })
    await tick()
    expect(posts()).toHaveLength(1)
    expect(shown()).toBeUndefined()
  })

  test(`at most ${QUEUE_ITEMS_MAX}: the next one is refused at once (QueueFull) and never posted`, async () => {
    running()
    event({ ...queue, items: Array.from({ length: QUEUE_ITEMS_MAX }, (_, i) => ({ id: uuidv7(), content: `m${i}`, attachments: [], createdAt: new Date().toISOString() })) })
    expect(() => useSendQueue.getState().enqueue(me.id, CHAT, { provenance: TYPED, content: 'one too many', attachments: [], author: me })).toThrow(QueueFull)
    await tick()
    expect(posts()).toHaveLength(0)
  })

  test('the server is full (another device added some): the message goes away again and the person is told', async () => {
    running()
    override = (m, p) => (m === 'POST' && p === base ? err(409, 'conflict', { reason: 'queue_full' }) : null)
    useSendQueue.getState().enqueue(me.id, CHAT, { provenance: TYPED, content: 'late', attachments: [], author: me })
    expect(shown()!.items).toHaveLength(1)
    await tick(5)
    expect(shown()).toBeUndefined()
    expect(useUi.getState().toasts.map((t) => t.text)).toContain('Too many messages are waiting. Send this one after the answer is done.')
  })

  test('a POST that fails is tried again, then kept here paused, never lost; Send now posts it again', async () => {
    running()
    let down = true
    override = (m, p) => (m === 'POST' && p === base && down ? err(503, 'unavailable') : null)
    useSendQueue.getState().enqueue(me.id, CHAT, { provenance: TYPED, content: 'keep me', attachments: [], author: me })
    await tick(20)
    // the first try and the two again
    expect(posts()).toHaveLength(3)
    expect(shown()!.items.map((i) => i.content)).toEqual(['keep me'])
    expect(shown()!.paused).toBe('error')
    // a refusal that will not pass is not tried again
    down = false
    useSendQueue.getState().sendNow(CHAT)
    await tick(5)
    expect(posts()).toHaveLength(4)
    expect(posts()[3]!.body.content).toBe('keep me')
    expect(shown()!.paused).toBeNull()
    expect(shown()!.items.map((i) => i.content)).toEqual(['keep me'])
    expect(queue.items.map((i) => i.content)).toEqual(['keep me'])
  })

  test('a refusal that will not pass (403) is kept paused at once, not tried again', async () => {
    running()
    override = (m, p) => (m === 'POST' && p === base ? err(403, 'forbidden') : null)
    useSendQueue.getState().enqueue(me.id, CHAT, { provenance: TYPED, content: 'mine', attachments: [], author: me })
    await tick(5)
    expect(posts()).toHaveLength(1)
    expect(shown()!.paused).toBe('error')
  })
})

describe('the server says', () => {
  test('chat.queue replaces what the chat shows (another device added, the server sent them)', () => {
    const it: QueuedMessage = { id: uuidv7(), content: 'from my phone', attachments: [], createdAt: new Date().toISOString() }
    event({ ...queue, items: [it] })
    expect(shown()!.items.map((i) => i.content)).toEqual(['from my phone'])
    event({ ...queue, items: [it], paused: 'error', error: 'The file is gone.' })
    expect(shown()!.paused).toBe('error')
    expect(shown()!.error).toBe('The file is gone.')
    event({ ...queue, items: [] })
    expect(shown()).toBeUndefined()
  })

  test('an answer to a call made before the latest event is not applied over it', async () => {
    running()
    let release = () => {}
    override = (m, p, b) => (m === 'POST' && p === base ? new Promise<Response>((r) => { release = () => r(server(m, p, b)) }) : null)
    useSendQueue.getState().enqueue(me.id, CHAT, { provenance: TYPED, content: 'one', attachments: [], author: me })
    await tick()
    // the answer ended meanwhile and the server sent it: the event comes before the POST's answer
    event({ ...queue, items: [] })
    release()
    await tick(5)
    expect(shown()).toBeUndefined()
  })

  test('restore reads the queue; after a reconnect every chat with waiting messages is read again', async () => {
    queue = { ...queue, items: [{ id: uuidv7(), content: 'kept', attachments: [], createdAt: new Date().toISOString() }] }
    useSendQueue.getState().restore(me.id, CHAT)
    await tick()
    expect(shown()!.items.map((i) => i.content)).toEqual(['kept'])
    calls = []
    useSendQueue.getState().refreshAll()
    await tick()
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${base}`])
  })
})

describe('editing, taking back, Stop', () => {
  test('edit and take back go to the server', async () => {
    running()
    useSendQueue.getState().enqueue(me.id, CHAT, { provenance: TYPED, content: 'frist', attachments: [], author: me })
    useSendQueue.getState().enqueue(me.id, CHAT, { provenance: TYPED, content: 'not this', attachments: [], author: me })
    await tick()
    const [a, b] = shown()!.items
    useSendQueue.getState().update(CHAT, a!.id, 'first')
    expect(shown()!.items[0]!.content).toBe('first')
    useSendQueue.getState().remove(CHAT, b!.id)
    expect(shown()!.items).toHaveLength(1)
    await tick()
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => [c.path, c.body])).toEqual([[`${base}/${a!.id}`, { content: 'first' }]])
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual([`${base}/${b!.id}`])
    expect(queue.items.map((i) => i.content)).toEqual(['first'])
  })

  test('an edit or take-back while the server sends that message: refused, the person is told why, the queue shows it as it is', async () => {
    running()
    useSendQueue.getState().enqueue(me.id, CHAT, { provenance: TYPED, content: 'on its way', attachments: [], author: me })
    await tick()
    const [a] = shown()!.items
    override = (m) => (m === 'PATCH' || m === 'DELETE' ? json({ error: { code: 'conflict', message: 'This message is being sent right now, so it can no longer be changed or taken back.', params: { reason: 'queue_sending' } } }, 409) : null)
    const before = useUi.getState().toasts.length
    useSendQueue.getState().update(CHAT, a!.id, 'changed')
    await tick(5)
    expect(useUi.getState().toasts.slice(before).map((x) => x.text)).toEqual(['This message is being sent right now, so it can no longer be changed or taken back.'])
    expect(shown()!.items[0]!.content).toBe('on its way')
    useSendQueue.getState().remove(CHAT, a!.id)
    await tick(5)
    expect(shown()!.items.map((i) => i.content)).toEqual(['on its way'])
  })

  test('an open edit is said to the server and said again while it lasts; its end says null once', async () => {
    queueTimings.editingRefreshMs = 15
    try {
      running()
      useSendQueue.getState().enqueue(me.id, CHAT, { provenance: TYPED, content: 'x', attachments: [], author: me })
      await tick()
      const id = shown()!.items[0]!.id
      useSendQueue.getState().setEditing(CHAT, id)
      await tick(40)
      const puts = () => calls.filter((c) => c.method === 'PUT' && c.path === `${base}/editing`).map((c) => c.body.itemId)
      expect(puts().length).toBeGreaterThanOrEqual(2)
      expect(new Set(puts())).toEqual(new Set([id]))
      const n = puts().length
      useSendQueue.getState().setEditing(CHAT, null)
      await tick(40)
      expect(puts()).toHaveLength(n + 1)
      expect(puts().at(-1)).toBeNull()
      // leaving a chat with no edit open says nothing
      useSendQueue.getState().setEditing(CHAT, null)
      await tick()
      expect(puts()).toHaveLength(n + 1)
    } finally {
      queueTimings.editingRefreshMs = 30_000
    }
  })

  test('Stop with messages waiting: stop-sends first, then the stop; a stop that failed is thrown', async () => {
    running()
    useSendQueue.getState().enqueue(me.id, CHAT, { provenance: TYPED, content: 'next', attachments: [], author: me })
    await tick()
    calls = []
    await stopAndSendQueued(CHAT)
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`POST ${base}/stop-sends`, `POST /api/chats/${CHAT}/stop`])
    // stop-sends refused: the Stop still goes
    calls = []
    override = (_m, p) => (p === `${base}/stop-sends` ? err(500, 'internal') : null)
    await stopAndSendQueued(CHAT)
    expect(calls.map((c) => c.path).at(-1)).toBe(`/api/chats/${CHAT}/stop`)
    override = (_m, p) => (p === `/api/chats/${CHAT}/stop` ? err(500, 'internal') : null)
    await expect(stopAndSendQueued(CHAT)).rejects.toThrow()
  })

  test('Stop with nothing waiting: only the stop', async () => {
    running()
    await stopAndSendQueued(CHAT)
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`POST /api/chats/${CHAT}/stop`])
  })

  test('Send now with a message just typed: send-now carries it', async () => {
    event({ ...queue, items: [{ id: uuidv7(), content: 'old', attachments: [], createdAt: new Date().toISOString() }], paused: 'stopped' })
    queue = { ...queue, items: [...shown()!.items], paused: 'stopped' }
    useSendQueue.getState().sendNow(CHAT, { provenance: TYPED, content: 'and this', attachments: [], author: me })
    await tick(5)
    const now = calls.filter((c) => c.path === `${base}/send-now`)
    expect(now).toHaveLength(1)
    expect(now[0]!.body.extra).toMatchObject({ content: 'and this' })
    expect(shown()).toBeUndefined()
  })
})

describe('the queue an older page kept in this browser', () => {
  const old = (content: string, extra: Partial<StoredQueued> = {}): StoredQueued => ({ id: uuidv7(), content, attachments: [], author: me, createdAt: new Date(Date.now() - 60_000).toISOString(), ...extra })

  test('each message is posted in order with upload and its time, then the stored copy goes; the server keeps them paused', async () => {
    const lead = '> 🧵 Ben · 4:31 PM'
    const items = [old('first', { lead }), old('second', { attachments: [att('a.txt')], provenance: APP })]
    stored.set(queueKey(me.id, CHAT), serializeQueue({ items, paused: null, after: null }))
    stored.set(queueKey('someone-else', CHAT), serializeQueue({ items: [old('not mine')], paused: null, after: null }))
    await uploadStoredQueues(me.id)
    expect(posts().map((c) => c.body)).toEqual([
      expect.objectContaining({ id: items[0]!.id, content: 'first', lead, upload: true, createdAt: items[0]!.createdAt }),
      expect.objectContaining({ id: items[1]!.id, content: 'second', attachmentIds: [items[1]!.attachments[0]!.id], provenance: { kind: 'app' }, upload: true }),
    ])
    expect(stored.has(queueKey(me.id, CHAT))).toBe(false)
    expect(stored.has(queueKey('someone-else', CHAT))).toBe(true)
    expect(queue.paused).toBe('away')
    expect(queue.items.map((i) => i.content)).toEqual(['first', 'second'])
  })

  test('a failure keeps the stored copy for the next load; a second upload of the same queue makes no second copy', async () => {
    const items = [old('first'), old('second')]
    stored.set(queueKey(me.id, CHAT), serializeQueue({ items, paused: null, after: null }))
    let fail = true
    override = (m, p, b) => (m === 'POST' && p === base && fail && b.id === items[1]!.id ? err(500, 'internal') : null)
    await uploadStoredQueues(me.id)
    expect(stored.has(queueKey(me.id, CHAT))).toBe(true)
    // once per page load
    await uploadStoredQueues(me.id)
    expect(posts()).toHaveLength(2)
    // the next load: the first again (the server keeps one copy), then the second
    forgetUploadsForTest()
    fail = false
    await uploadStoredQueues(me.id)
    expect(posts()).toHaveLength(4)
    expect(queue.items.map((i) => i.content)).toEqual(['first', 'second'])
    expect(stored.has(queueKey(me.id, CHAT))).toBe(false)
  })

  test('a message whose file is gone goes again without it; the stored copy goes and the person is told once', async () => {
    const items = [old('with a lost file', { attachments: [att('gone.txt')] }), old('next one')]
    stored.set(queueKey(me.id, CHAT), serializeQueue({ items, paused: null, after: null }))
    override = (m, p, b) => (m === 'POST' && p === base && b.attachmentIds?.length ? err(400, 'validation', { reason: 'team_files_unavailable' }) : null)
    const toasts = () => useUi.getState().toasts.filter((x) => x.level === 'warn')
    const before = toasts().length
    await uploadStoredQueues(me.id)
    expect(posts().map((c) => [c.body.content, c.body.attachmentIds])).toEqual([['with a lost file', [items[0]!.attachments[0]!.id]], ['with a lost file', []], ['next one', []]])
    expect(queue.items.map((i) => i.content)).toEqual(['with a lost file', 'next one'])
    expect(stored.has(queueKey(me.id, CHAT))).toBe(false)
    expect(toasts().length).toBe(before + 1)
    // the next load has nothing left to try
    forgetUploadsForTest()
    await uploadStoredQueues(me.id)
    expect(posts()).toHaveLength(3)
  })

  test('one the server will never take (another 400, a computer file in a shared chat, a full queue) is dropped, the rest go, no loop', async () => {
    const items = [old('bad'), old('shared upload'), old('full'), old('fine')]
    stored.set(queueKey(me.id, CHAT), serializeQueue({ items, paused: null, after: null }))
    override = (m, p, b) => {
      if (m !== 'POST' || p !== base) return null
      if (b.content === 'bad') return err(400, 'validation')
      if (b.content === 'shared upload') return err(409, 'conflict', { reason: 'shared_chat_upload' })
      if (b.content === 'full') return err(409, 'conflict', { reason: 'queue_full' })
      return null
    }
    const toasts = () => useUi.getState().toasts.filter((x) => x.level === 'warn')
    const before = toasts().length
    await uploadStoredQueues(me.id)
    expect(queue.items.map((i) => i.content)).toEqual(['fine'])
    expect(stored.has(queueKey(me.id, CHAT))).toBe(false)
    expect(toasts().length).toBe(before + 1)
  })

  test('a chat that is gone or no longer mine (404, 403): the stored copy goes', async () => {
    stored.set(queueKey(me.id, CHAT), serializeQueue({ items: [old('lost')], paused: null, after: null }))
    override = (m, p) => (m === 'POST' && p === base ? err(404, 'not_found') : null)
    await uploadStoredQueues(me.id)
    expect(stored.has(queueKey(me.id, CHAT))).toBe(false)
  })

  test('the stored shape reads back as it was written (a lead, what the app wrote)', () => {
    const q = { items: [old('a', { lead: '> x' }), old('b', { provenance: prefilled('b') })], paused: null, after: null }
    const back = parseQueue(serializeQueue(q))!
    expect(back.items[0]!.lead).toBe('> x')
    expect(back.items[1]!.provenance).toEqual(prefilled('b'))
    expect(parseQueue(serializeQueue({ ...q, items: [] }))).toBeNull()
    expect(parseQueue('{not json')).toBeNull()
  })
})
