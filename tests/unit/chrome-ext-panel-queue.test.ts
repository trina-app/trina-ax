/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// A message sent in the Chrome side panel while an answer runs waits and goes when it ends, as in the web app
// (docs/AGENTS/plan/20261221-0214-chrome-panel-send-queue.md): the team's AI uses the server's send queue (and holds it in
// the panel on a team server that does not let the panel use it yet), the local engines hold it in the panel
// (panel-queue.ts) with the same rules. Never a send failure for a message that can wait.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { MESSAGES, LOCALES } from '../../chrome-extension/src/messages'
import type { PanelSend } from '../../chrome-extension/src/panel-engine'
import type { LocalDeps, NativePort } from '../../chrome-extension/src/panel-local'

// (other test files of the same run may have put their own stand-in there: only what is missing is added)
const g = globalThis as unknown as { chrome?: Record<string, any>; WebSocket: unknown }
g.chrome ??= {}
g.chrome.i18n ??= { getUILanguage: () => 'en-US', getMessage: () => '' }
g.chrome.runtime ??= { getManifest: () => ({ version: '0.0.0' }) }
g.chrome.action ??= { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} }

// put back what this file replaces (fetch, WebSocket, the runtime's sendMessage) for the files after it
const realFetch = globalThis.fetch
const realWs = g.WebSocket
const realSend = (g.chrome.runtime as Record<string, unknown>).sendMessage
afterAll(() => {
  globalThis.fetch = realFetch
  g.WebSocket = realWs
  ;(g.chrome!.runtime as Record<string, unknown>).sendMessage = realSend
})

let queueMod: typeof import('../../chrome-extension/src/panel-queue')
let trinaMod: typeof import('../../chrome-extension/src/panel-trina')
let localMod: typeof import('../../chrome-extension/src/panel-local')
beforeAll(async () => {
  queueMod = await import('../../chrome-extension/src/panel-queue')
  trinaMod = await import('../../chrome-extension/src/panel-trina')
  localMod = await import('../../chrome-extension/src/panel-local')
})
const tick = () => new Promise((r) => setTimeout(r, 5))

describe('the panel\'s own hold (panel-queue.ts)', () => {
  test('one message when the answer ends; an error pauses it until Send now; Don\'t send; at most 10', async () => {
    const sent: { chatId: string; m: PanelSend }[] = []
    const events: number[] = []
    const q = new queueMod.HeldQueue(async (chatId, m) => { sent.push({ chatId, m }) }, (_c, v) => { events.push(v.items.length) })
    q.add('c1', { text: 'one' })
    const two = q.add('c1', { text: ' two ' })
    q.add('c1', { text: 'drop me' })
    const drop = q.view('c1').items[2]!.id
    expect(q.remove('c1', drop).items.map((i) => i.content)).toEqual(['one', ' two '])
    expect(two.paused).toBeNull()
    q.ended('c1', 'done')
    await tick()
    expect(sent.map((s) => [s.chatId, s.m.text])).toEqual([['c1', 'one\n\ntwo']])
    expect(q.has('c1')).toBe(false)
    // an answer that failed: they wait with Send now
    q.add('c1', { text: 'after error' })
    q.ended('c1', 'error')
    await tick()
    expect(q.view('c1').paused).toBe('error')
    expect(sent).toHaveLength(1)
    q.ended('c1', 'done') // still paused: never by itself
    await tick()
    expect(sent).toHaveLength(1)
    await q.sendNow('c1')
    expect(sent.at(-1)!.m.text).toBe('after error')
    // Stop sends them (the web's Stop)
    q.add('c1', { text: 'after stop' })
    q.ended('c1', 'stopped')
    await tick()
    expect(sent.at(-1)!.m.text).toBe('after stop')
    for (let i = 0; i < queueMod.HELD_MAX; i++) q.add('c2', { text: `m${i}` })
    expect(() => q.add('c2', { text: 'one more' })).toThrow(queueMod.QueueFull)
    expect(events.length).toBeGreaterThan(5)
  })

  test('a send that fails keeps them, paused, in front of newer ones', async () => {
    let fail = true
    const sent: string[] = []
    const q = new queueMod.HeldQueue(async (_c, m) => { if (fail) throw new Error('offline'); sent.push(m.text) }, () => {})
    q.add('c', { text: 'a' })
    q.ended('c', 'done')
    await tick()
    q.add('c', { text: 'b' })
    expect(q.view('c')).toMatchObject({ paused: 'error', items: [{ content: 'a' }, { content: 'b' }] })
    fail = false
    await q.sendNow('c')
    expect(sent).toEqual(['a\n\nb'])
  })

  test('files of all go together; a second screenshot as a file', () => {
    const shot = new Blob(['png'], { type: 'image/png' })
    const f = new File(['x'], 'x.txt')
    const m = queueMod.combine([{ text: 'a', screenshot: shot, files: [f] }, { text: 'b', screenshot: shot }])
    expect(m.text).toBe('a\n\nb')
    expect(m.screenshot).toBe(shot)
    expect(m.files!.map((x) => x.name)).toEqual(['x.txt', 'screenshot-2.png'])
    expect(m.notTyped).toBeUndefined()
    expect(queueMod.combine([{ text: 'a', notTyped: true }]).notTyped).toBe(true)
  })
})

// ---------------------------------------------------------------- the team's AI
type Call = { method: string; path: string; body: any }
function trinaWith(answer: (c: Call) => { status: number; body?: unknown }) {
  const calls: Call[] = []
  ;(g.chrome!.runtime as Record<string, unknown>).sendMessage = async (m: { type: string }) => (m.type === 'panel.signIn' ? { origin: 'https://acme.trina.test', token: 'tok' } : null)
  g.WebSocket = class { close() {} } as unknown
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body ?? null
    const c = { method: init.method ?? 'GET', path, body }
    calls.push(c)
    const r = answer(c)
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
  const e = new trinaMod.TrinaEngine()
  return { e, calls }
}
const CHAT = { id: 'chat-1', title: 'T', updatedAt: '2026-12-21T00:00:00.000Z', runState: 'running', projectId: null, deletedAt: null }
const IDLE = { ...CHAT, runState: 'idle' }
const wireQueue = (items: string[], paused: string | null = null) => ({ chatId: 'chat-1', items: items.map((c, i) => ({ id: `q${i}`, content: c, attachments: [], createdAt: CHAT.updatedAt })), paused })

describe('the team\'s AI: the server\'s send queue', () => {
  test('a send refused because the chat still answers waits in the queue, never a failure', async () => {
    const { e, calls } = trinaWith((c) => {
      // the panel had not heard the answer run yet: the chat looked idle, the send meets 409
      if (c.method === 'GET' && c.path === '/api/chats/chat-1') return { status: 200, body: IDLE }
      if (c.path === '/api/uploads') return { status: 201, body: { id: 'up-1' } }
      if (c.path === '/api/chats/chat-1/messages') return { status: 409, body: { error: { code: 'conflict', message: 'An answer is in progress.' } } }
      if (c.method === 'POST' && c.path === '/api/chats/chat-1/queued') return { status: 201, body: wireQueue([c.body.content]) }
      return { status: 404 }
    })
    await e.start()
    const r = await e.send('chat-1', { text: 'next one', files: [new File(['x'], 'a.txt')] })
    expect(r.messages).toEqual([])
    expect(r.queue!.items.map((i) => i.content)).toEqual(['next one'])
    const add = calls.find((c) => c.path === '/api/chats/chat-1/queued')!
    // the files uploaded once, sent with it
    expect(add.body).toMatchObject({ content: 'next one', attachmentIds: ['up-1'], provenance: { kind: 'typed' } })
    expect(calls.filter((c) => c.path === '/api/uploads')).toHaveLength(1)
    // a refusal that will not pass by itself is still a refusal
    const other = trinaWith((c) => {
      if (c.method === 'GET') return { status: 200, body: IDLE }
      return { status: 409, body: { error: { code: 'conflict', params: { reason: 'shared_chat_upload' } } } }
    })
    await other.e.start()
    await expect(other.e.send('chat-1', { text: 'x' })).rejects.toBeInstanceOf(trinaMod.Refused)
  })

  test('enqueue, Don\'t send, Send now and the queue event; Stop asks the waiting ones to go first', async () => {
    const { e, calls } = trinaWith((c) => {
      if (c.method === 'POST' && c.path === '/api/chats/chat-1/queued') return { status: 201, body: wireQueue(['one']) }
      if (c.method === 'GET' && c.path === '/api/chats/chat-1/queued') return { status: 200, body: wireQueue(['one']) }
      if (c.method === 'DELETE') return { status: 200, body: wireQueue([]) }
      if (c.path.endsWith('/send-now')) return { status: 200, body: wireQueue([]) }
      if (c.path.endsWith('/stop-sends') || c.path.endsWith('/stop')) return { status: 204 }
      return { status: 404 }
    })
    await e.start()
    const heard: unknown[] = []
    e.subscribe((x) => { if (x.type === 'queue') heard.push(x.queue) })
    expect((await e.enqueue('chat-1', { text: 'one' })).items).toHaveLength(1)
    expect((await e.queued('chat-1')).items[0]!.content).toBe('one')
    expect((await e.unqueue('chat-1', 'q0')).items).toEqual([])
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/chats/chat-1/queued/q0')).toBe(true)
    await e.sendQueuedNow('chat-1')
    await e.cancel('chat-1')
    const tail = calls.slice(-2).map((c) => c.path)
    expect(tail).toEqual(['/api/chats/chat-1/queued/stop-sends', '/api/chats/chat-1/stop'])
    ;(e as unknown as { onWire(t: string, d: unknown): void }).onWire('chat.queue', { chatId: 'chat-1', queue: wireQueue(['x', 'y'], 'stopped') })
    expect(heard.at(-1)).toMatchObject({ paused: 'stopped', items: [{ content: 'x' }, { content: 'y' }] })
  })

  test('a team server that does not let the panel use its queue yet (403): the panel holds it and sends it when the chat is free', async () => {
    let running = true
    const { e, calls } = trinaWith((c) => {
      if (c.method === 'GET' && c.path === '/api/chats/chat-1') return { status: 200, body: { ...CHAT, runState: running ? 'running' : 'idle' } }
      if (c.path.startsWith('/api/chats/chat-1/queued')) return { status: 403, body: { error: { code: 'forbidden' } } }
      if (c.path === '/api/chats/chat-1/messages') return { status: 202, body: { userMessage: { id: 'u', chatId: 'chat-1', role: 'user', content: c.body.content, attachments: [], steps: [], status: 'done', createdAt: CHAT.updatedAt }, assistantMessage: { id: 'a', chatId: 'chat-1', role: 'assistant', content: '', attachments: [], steps: [], status: 'streaming', createdAt: CHAT.updatedAt } } }
      return { status: 404 }
    })
    await e.start()
    await e.enqueue('chat-1', { text: 'one' })
    expect((await e.enqueue('chat-1', { text: 'two' })).items.map((i) => i.content)).toEqual(['one', 'two'])
    expect(calls.filter((c) => c.path === '/api/chats/chat-1/messages')).toHaveLength(0)
    running = false
    const wire = e as unknown as { onWire(t: string, d: unknown): void }
    wire.onWire('message.done', { chatId: 'chat-1', message: { role: 'assistant', status: 'done' } })
    wire.onWire('chat.updated', { chatId: 'chat-1', chat: { ...CHAT, runState: 'idle' } })
    await tick(); await tick()
    const sends = calls.filter((c) => c.path === '/api/chats/chat-1/messages')
    expect(sends.map((c) => c.body.content)).toEqual(['one\n\ntwo'])
    expect((await e.queued('chat-1')).items).toEqual([])
  })
})

describe('the team\'s AI: the tab a running answer works on', () => {
  test('a message queued after switching tabs never moves the running answer: its tab is noted only when it goes', async () => {
    const noted: string[] = []
    let front = 'tab-A'
    const beforeSend = async (chatId: string) => { noted.push(`${chatId}@${front}`) }
    const { e, calls } = trinaWith((c) => {
      if (c.method === 'GET' && c.path === '/api/chats/chat-1') return { status: 200, body: CHAT }
      if (c.method === 'POST' && c.path === '/api/chats/chat-1/queued') return { status: 201, body: wireQueue([c.body.content]) }
      return { status: 404 }
    })
    await e.start()
    // the running answer was sent from tab A (noted then); the person switches to tab B and queues the next one
    noted.push('chat-1@tab-A')
    front = 'tab-B'
    await e.enqueue('chat-1', { text: 'next', beforeSend })
    // a send that finds the chat answering waits too, without a note
    const r = await e.send('chat-1', { text: 'and this', beforeSend })
    expect(r.queue).toBeTruthy()
    expect(calls.some((c) => c.path === '/api/chats/chat-1/messages')).toBe(false)
    expect(noted).toEqual(['chat-1@tab-A'])
    // the server sends it (its user message comes in): now the tab in front is noted for its answer
    front = 'tab-C'
    ;(e as unknown as { onWire(t: string, d: unknown): void }).onWire('message.created', { message: { id: 'u2', chatId: 'chat-1', role: 'user', content: 'next', attachments: [], steps: [], status: 'done', createdAt: CHAT.updatedAt } })
    await tick()
    expect(noted).toEqual(['chat-1@tab-A', 'chat-1@tab-C'])
  })
})

describe('the team\'s AI on a server without the panel\'s queue', () => {
  const started = (content: string) => ({ status: 202, body: { userMessage: { id: 'u', chatId: 'chat-1', role: 'user', content, attachments: [], steps: [], status: 'done', createdAt: CHAT.updatedAt }, assistantMessage: { id: 'a', chatId: 'chat-1', role: 'assistant', content: '', attachments: [], steps: [], status: 'streaming', createdAt: CHAT.updatedAt } } })

  test('files go up once: a send that meets the busy chat keeps the uploaded ids', async () => {
    let busy = true
    const { e, calls } = trinaWith((c) => {
      if (c.method === 'GET' && c.path === '/api/chats/chat-1') return { status: 200, body: IDLE }
      if (c.path === '/api/uploads') return { status: 201, body: { id: `up-${calls.filter((x) => x.path === '/api/uploads').length}` } }
      if (c.path.startsWith('/api/chats/chat-1/queued')) return { status: 403, body: { error: { code: 'forbidden' } } }
      if (c.path === '/api/chats/chat-1/messages') return busy ? { status: 409, body: { error: { code: 'conflict' } } } : started(c.body.content)
      return { status: 404 }
    })
    await e.start()
    const r = await e.send('chat-1', { text: 'with a file', files: [new File(['x'], 'a.txt')] })
    expect(r.queue!.items[0]!.attachments.map((a) => a.name)).toEqual(['a.txt'])
    busy = false
    ;(e as unknown as { onWire(t: string, d: unknown): void }).onWire('message.done', { chatId: 'chat-1', message: { role: 'assistant', status: 'done' } })
    ;(e as unknown as { onWire(t: string, d: unknown): void }).onWire('chat.updated', { chatId: 'chat-1', chat: IDLE })
    await tick(); await tick()
    const sends = calls.filter((c) => c.path === '/api/chats/chat-1/messages')
    expect(sends.at(-1)!.body.attachmentIds).toEqual(['up-1'])
    expect(calls.filter((c) => c.path === '/api/uploads')).toHaveLength(1)
  })

  test('a held send that keeps meeting a busy chat is tried again, then waits for Send now (never stuck)', async () => {
    const { e, calls } = trinaWith((c) => {
      if (c.method === 'GET' && c.path === '/api/chats/chat-1') return { status: 200, body: IDLE }
      if (c.path.startsWith('/api/chats/chat-1/queued')) return { status: 403, body: { error: { code: 'forbidden' } } }
      if (c.path === '/api/chats/chat-1/messages') return { status: 409, body: { error: { code: 'conflict', params: { reason: 'earlier_answer_ending' } } } }
      return { status: 404 }
    })
    await e.start()
    await e.queued('chat-1') // learns the server has no queue for the panel
    await e.enqueue('chat-1', { text: 'held' })
    const wire = e as unknown as { onWire(t: string, d: unknown): void }
    wire.onWire('message.done', { chatId: 'chat-1', message: { role: 'assistant', status: 'done' } })
    wire.onWire('chat.updated', { chatId: 'chat-1', chat: IDLE })
    for (let i = 0; i < 100 && (await e.queued('chat-1')).paused === null; i++) await Bun.sleep(100)
    expect(await e.queued('chat-1')).toMatchObject({ paused: 'error', items: [{ content: 'held' }] })
    expect(calls.filter((c) => c.path === '/api/chats/chat-1/messages')).toHaveLength(3)
  }, 15_000)

  test('the chat goes idle before its answer\'s end is heard: an answer that failed still pauses them', async () => {
    const { e, calls } = trinaWith((c) => {
      if (c.path.startsWith('/api/chats/chat-1/queued')) return { status: 403, body: { error: { code: 'forbidden' } } }
      return { status: 404 }
    })
    await e.start()
    await e.queued('chat-1')
    const wire = e as unknown as { onWire(t: string, d: unknown): void }
    // an earlier answer ended well; then a new answer starts (its end not known yet)
    wire.onWire('message.done', { chatId: 'chat-1', message: { role: 'assistant', status: 'done' } })
    wire.onWire('message.created', { message: { id: 'a2', chatId: 'chat-1', role: 'assistant', content: '', attachments: [], steps: [], status: 'streaming', createdAt: CHAT.updatedAt } })
    await e.enqueue('chat-1', { text: 'held' })
    wire.onWire('chat.updated', { chatId: 'chat-1', chat: IDLE })
    wire.onWire('message.done', { chatId: 'chat-1', message: { role: 'assistant', status: 'error' } })
    await tick()
    expect((await e.queued('chat-1')).paused).toBe('error')
    expect(calls.filter((c) => c.path === '/api/chats/chat-1/messages')).toHaveLength(0)
  })
})

// ---------------------------------------------------------------- Claude Code / Codex
class FakePort implements NativePort {
  sent: any[] = []
  private msg: ((m: unknown) => void)[] = []
  onMessage = { addListener: (f: (m: unknown) => void) => { this.msg.push(f) } }
  onDisconnect = { addListener: () => {} }
  postMessage(m: unknown) { this.sent.push(m) }
  disconnect() {}
  emit(m: unknown) { for (const f of this.msg) f(m) }
}

describe('the local engines hold it in the panel', () => {
  test('sent while the CLI answers: it waits (never "busy") and goes as one message when the answer ends', async () => {
    const store = new Map<string, unknown>()
    const ports: FakePort[] = []
    const d: LocalDeps = {
      sendNative: async () => ({ type: 'engine.status', engine: 'claude-code', ready: true, version: '2.1.0', mcp: { state: 'ready', name: 'trina-ax' } }),
      connectNative: () => { const p = new FakePort(); ports.push(p); return p },
      store: { get: async (k) => (store.has(k) ? { [k]: store.get(k) } : {}), set: async (o) => { for (const [k, v] of Object.entries(o)) store.set(k, structuredClone(v)) } },
      link: async () => ({ origin: 'https://acme.trina.test', label: 'Work', locale: 'en' }),
    }
    const e = new localMod.LocalEngine('claude-code', d)
    await e.start()
    const first = await e.send(null, { text: 'first' })
    const chatId = first.chat.id
    const r = await e.send(chatId, { text: 'second' })
    expect(r.queue!.items.map((i) => i.content)).toEqual(['second'])
    await e.enqueue(chatId, { text: 'third' })
    expect(ports).toHaveLength(1)
    ports[0]!.emit({ type: 'engine.end', runId: ports[0]!.sent[0].runId, status: 'done' })
    await tick(); await tick(); await tick()
    expect(ports).toHaveLength(2)
    expect(ports[1]!.sent[0]).toMatchObject({ type: 'engine.run', text: 'second\n\nthird' })
    expect((await e.queued(chatId)).items).toEqual([])
  })
})

describe('words', () => {
  test('every language has the queue\'s words; the hint is the web\'s', () => {
    for (const l of LOCALES) for (const k of ['panelQueuePlaceholder', 'panelQueuePlaceholderChoice', 'panelSendLater', 'panelQueueOne', 'panelQueueMany', 'panelQueueRemove', 'panelQueueSendNow', 'panelQueueFull'] as const) expect(MESSAGES[l][k]).toBeTruthy()
    expect(MESSAGES.ko.panelQueuePlaceholder).toBe('답이 끝나면 보낼 메시지')
    expect(MESSAGES.en.panelQueuePlaceholder).toBe('Sends after this answer')
    for (const l of LOCALES) expect(MESSAGES[l].panelQueueMany).toContain('$1')
  })
})
