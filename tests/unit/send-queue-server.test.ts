// The server's queue of messages sent while an answer runs (server/src/chat/send-queue.ts,
// docs/decisions/20261207-server-send-queue.md): idempotent adds, uploads that never send by themselves, the pause rules,
// Stop that sends, editing holds, first queued first sent between people, refusals, clean-up, and that a person's
// waiting text only ever goes to them.
import { describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { QUEUE_ITEMS_MAX, type Attachment, type ChatQueue, type MessageStatus } from '@mycel/shared/api'
import { HttpError } from '../../server/src/http/errors'
import { combine, combinedClientId, combinedReply, combinedTyped, SendQueue, type QueueSend } from '../../server/src/chat/send-queue'

const MIGRATION = fs.readFileSync(path.join(import.meta.dir, '../../server/migrations/482_b_chat_send_queue.sql'), 'utf8')
// a waiting message's quote and mentions (migration 484): its lines for this table
const QUEUE_484 = fs.readFileSync(path.join(import.meta.dir, '../../server/migrations/484_b_chat_people_messages.sql'), 'utf8')
  .split('\n').filter((l) => l.startsWith('ALTER TABLE chat_queued_messages')).join('\n')
const CHAT = '0190a000-0000-7000-8000-000000000001'
const OTHER = '0190a000-0000-7000-8000-000000000002'
const from = { sessionId: 's1', clientKind: 'web', windowId: null }
let idn = 0
const id = () => `0190b000-0000-7000-8000-${String(++idn).padStart(12, '0')}`
const att = (n: number): Attachment => ({ id: `0190c000-0000-7000-8000-${String(n).padStart(12, '0')}`, name: `f${n}.txt`, path: `users/a/f${n}.txt`, size: 1, mime: 'text/plain', kind: 'text' })

function setup(o: { busy?: boolean; legacyAhead?: (chatId: string, userId: string) => boolean; send?: (s: QueueSend) => Promise<unknown> } = {}) {
  const db = new Database(':memory:')
  db.exec('CREATE TABLE chats (id TEXT PRIMARY KEY)')
  db.query('INSERT INTO chats (id) VALUES (?), (?)').run(CHAT, OTHER)
  db.exec(MIGRATION)
  db.exec(QUEUE_484)
  const events: { to: string; chatId: string; queue: ChatQueue }[] = []
  const changed: string[] = []
  const sent: QueueSend[] = []
  const state = { busy: o.busy ?? false, turn: 'turn-1' }
  const q = new SendQueue({
    db,
    activeTurn: () => (state.busy ? state.turn : null),
    endingUnconfirmed: () => false,
    publishTo: (to, e) => { events.push({ to, chatId: e.data.chatId, queue: e.data.queue }) },
    chatChanged: (c) => { changed.push(c) },
    legacyAhead: o.legacyAhead ?? (() => false),
    log: { warn() {}, info() {} },
  })
  q.setSender(async (s) => {
    if (o.send) return o.send(s)
    sent.push(s)
    // a send starts the answer: the chat is busy until it ends
    state.busy = true
    return null
  })
  const settle = () => new Promise((r) => setTimeout(r, 5))
  const end = async (asker: string, status: MessageStatus = 'done') => {
    state.busy = false
    q.answerEnded(CHAT, state.turn, asker, status)
    await settle()
  }
  return { db, q, events, changed, sent, state, settle, end }
}

/** a second queue over the same database (a restart), with its own sender */
function restart(db: Database, sender: (s: QueueSend) => Promise<unknown>, busy = () => false) {
  const q = new SendQueue({ db, activeTurn: () => (busy() ? 't' : null), endingUnconfirmed: () => false, publishTo() {}, chatChanged() {}, legacyAhead: () => false, log: { warn() {}, info() {} } })
  q.setSender(sender)
  return q
}

describe('server send queue', () => {
  test('a message added while an answer runs waits; it goes as the person when the answer ends, one message for all', async () => {
    const { q, sent, end, settle } = setup({ busy: true })
    const a = id(), b = id()
    q.add(CHAT, 'alice', { id: a, content: 'first', attachments: [att(1)] }, from)
    q.add(CHAT, 'alice', { id: b, content: 'second', attachments: [att(1), att(2)], timeZone: 'Asia/Seoul' }, from)
    await settle()
    expect(sent).toHaveLength(0)
    expect(q.view(CHAT, 'alice').items.map((i) => i.content)).toEqual(['first', 'second'])
    await end('alice')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ userId: 'alice', chatId: CHAT, sessionId: 's1', clientKind: 'web' })
    expect(sent[0]!.body).toEqual({ content: 'first\n\nsecond', attachmentIds: [att(1).id, att(2).id], clientMessageId: `${a}.2`, timeZone: 'Asia/Seoul' })
    expect(q.view(CHAT, 'alice').items).toHaveLength(0)
  })

  test('nothing running: it goes at once', async () => {
    const { q, sent, settle } = setup()
    q.add(CHAT, 'alice', { id: id(), content: 'now' }, from)
    await settle()
    expect(sent.map((s) => s.body.content)).toEqual(['now'])
  })

  test('the same id twice is one message (two devices uploading one stored queue)', async () => {
    const { q } = setup({ busy: true })
    const a = id()
    q.add(CHAT, 'alice', { id: a, content: 'once', upload: true }, from)
    q.add(CHAT, 'alice', { id: a, content: 'once', upload: true }, { ...from, sessionId: 's2' })
    expect(q.view(CHAT, 'alice').items).toHaveLength(1)
  })

  test('an upload of an old stored queue is paused and never sends by itself; Send now sends it', async () => {
    const { q, sent, settle, end } = setup({ busy: true })
    q.add(CHAT, 'alice', { id: id(), content: 'old one', upload: true, createdAt: '2026-11-01T00:00:00.000Z' }, from)
    expect(q.view(CHAT, 'alice')).toMatchObject({ paused: 'away' })
    await end('bob')
    q.sweep()
    await settle()
    expect(sent).toHaveLength(0)
    q.sendNow(CHAT, 'alice', null, from)
    await settle()
    expect(sent.map((s) => s.body.content)).toEqual(['old one'])
  })

  test(`at most ${QUEUE_ITEMS_MAX} wait (409 queue_full); an upload may bring more`, () => {
    const { q } = setup({ busy: true })
    for (let i = 0; i < QUEUE_ITEMS_MAX; i++) q.add(CHAT, 'alice', { id: id(), content: `m${i}` }, from)
    expect(() => q.add(CHAT, 'alice', { id: id(), content: 'one too many' }, from)).toThrow(HttpError)
    try { q.add(CHAT, 'alice', { id: id(), content: 'x' }, from) } catch (e) { expect((e as HttpError).extra.params?.reason).toBe('queue_full') }
    q.add(CHAT, 'alice', { id: id(), content: 'uploaded', upload: true }, from)
    expect(q.view(CHAT, 'alice').items).toHaveLength(QUEUE_ITEMS_MAX + 1)
  })

  test('my own stopped or failed answer pauses my messages; someone else\'s does not', async () => {
    for (const status of ['stopped', 'error'] as const) {
      const { q, sent, end } = setup({ busy: true })
      q.add(CHAT, 'alice', { id: id(), content: 'mine' }, from)
      await end('alice', status)
      expect(sent).toHaveLength(0)
      expect(q.view(CHAT, 'alice').paused).toBe(status)
    }
    const { q, sent, end } = setup({ busy: true })
    q.add(CHAT, 'alice', { id: id(), content: 'mine' }, from)
    await end('bob', 'stopped')
    expect(sent.map((s) => s.userId)).toEqual(['alice'])
    expect(q.view(CHAT, 'alice').paused).toBeNull()
  })

  test('Stop with stop-sends: what waits goes at once when that answer has stopped', async () => {
    const { q, sent, end } = setup({ busy: true })
    q.add(CHAT, 'alice', { id: id(), content: 'go after stop' }, from)
    q.stopSends(CHAT, 'alice')
    await end('alice', 'stopped')
    expect(sent.map((s) => s.body.content)).toEqual(['go after stop'])
  })

  test('a pause for a stopped answer: away once someone else went on; my own Edit or Regenerate takes it off', async () => {
    const { q, end } = setup({ busy: true })
    q.add(CHAT, 'alice', { id: id(), content: 'mine' }, from)
    await end('alice', 'stopped')
    q.chatWentOn(CHAT, 'bob')
    expect(q.view(CHAT, 'alice').paused).toBe('away')
    // an Edit or a Regenerate of alice's own after her Stop: hers wait for that answer and then go
    const own = setup({ busy: true })
    own.q.add(CHAT, 'alice', { id: id(), content: 'two' }, from)
    await own.end('alice', 'stopped')
    expect(own.q.view(CHAT, 'alice').paused).toBe('stopped')
    own.state.busy = true
    own.q.chatWentOn(CHAT, 'alice')
    expect(own.q.view(CHAT, 'alice').paused).toBeNull()
    await own.end('alice')
    expect(own.sent.map((x) => x.body.content)).toEqual(['two'])
  })

  test('a new message ends a pause: everything waiting goes when the answer is done', async () => {
    const { q, sent, end, state } = setup({ busy: true })
    q.add(CHAT, 'alice', { id: id(), content: 'one' }, from)
    await end('alice', 'stopped')
    state.busy = true
    q.add(CHAT, 'alice', { id: id(), content: 'two' }, from)
    expect(q.view(CHAT, 'alice').paused).toBeNull()
    await end('alice')
    expect(sent.map((s) => s.body.content)).toEqual(['one\n\ntwo'])
  })

  test('an edit in progress holds my messages, not the next person\'s', async () => {
    const { q, sent, end, settle } = setup({ busy: true })
    const a = id()
    q.add(CHAT, 'alice', { id: a, content: 'alice' }, from)
    await settle()
    q.add(CHAT, 'bob', { id: id(), content: 'bob' }, from)
    q.editing(CHAT, 'alice', a)
    await end('carol')
    expect(sent.map((s) => s.userId)).toEqual(['bob'])
    q.edit(CHAT, 'alice', a, 'alice, edited')
    q.editing(CHAT, 'alice', null)
    await end('bob')
    expect(sent.map((s) => s.body.content)).toEqual(['bob', 'alice, edited'])
  })

  test('first queued, first sent; a sender with more waiting goes to the back', async () => {
    const { q, sent, end, settle } = setup({ busy: true })
    q.add(CHAT, 'alice', { id: id(), content: 'a1' }, from)
    await settle()
    q.add(CHAT, 'bob', { id: id(), content: 'b1' }, from)
    expect(q.waiting(CHAT)).toEqual(['alice', 'bob'])
    expect(q.othersAhead(CHAT, 'bob')).toBe(true)
    expect(q.othersAhead(CHAT, 'carol')).toBe(true)
    await end('carol')
    expect(sent.map((s) => s.userId)).toEqual(['alice'])
    q.add(CHAT, 'alice', { id: id(), content: 'a2' }, from)
    await end('alice')
    expect(sent.map((s) => s.body.content)).toEqual(['a1', 'b1'])
    await end('bob')
    expect(sent.map((s) => s.body.content)).toEqual(['a1', 'b1', 'a2'])
  })

  test('a page of the old kind waiting ahead goes first (one release)', async () => {
    let ahead = true
    const { q, sent, end, settle } = setup({ busy: true, legacyAhead: () => ahead })
    q.add(CHAT, 'alice', { id: id(), content: 'later' }, from)
    await end('carol')
    expect(sent).toHaveLength(0)
    ahead = false
    q.sweep()
    await settle()
    expect(sent).toHaveLength(1)
  })

  test('messages under another lead go in the next message; provenance becomes prefill', () => {
    const items = [
      { id: 'a', content: 'x', attachments: [], createdAt: '', lead: 'L1', provenance: { kind: 'prefilled' as const, base: 'L1' } },
      { id: 'b', content: 'y', attachments: [], createdAt: '', lead: 'L1', provenance: { kind: 'prefilled' as const, base: 'L1' } },
      { id: 'c', content: 'z', attachments: [], createdAt: '', lead: 'L2' },
    ]
    const c = combine(items)
    expect(c.take.map((i) => i.id)).toEqual(['a', 'b'])
    expect(c.content).toBe('L1\n\nx\n\ny')
    expect(combinedClientId(c.take)).toBe('a.2')
    expect(combinedTyped(c.take)).toEqual({ prefill: 'L1\n\nL1' })
    expect(combinedTyped([{ content: 'typed' }])).toEqual({})
    expect(combinedTyped([{ content: 'chip', provenance: { kind: 'app' } }])).toEqual({ prefill: 'chip' })
  })

  test('a busy refusal waits and tries again; a lost chat drops the queue; anything else pauses with the reason', async () => {
    let answer: unknown = new HttpError('conflict')
    const { q, settle } = setup({ send: async () => { throw answer } })
    q.add(CHAT, 'alice', { id: id(), content: 'try' }, from)
    await settle()
    expect(q.view(CHAT, 'alice')).toMatchObject({ paused: null })
    answer = new HttpError('budget_exceeded', 'Your usage limit is reached.')
    q.sweep()
    await settle()
    expect(q.view(CHAT, 'alice')).toMatchObject({ paused: 'error', error: 'Your usage limit is reached.' })
    answer = new HttpError('not_found')
    q.sendNow(CHAT, 'alice', null, from)
    await settle()
    expect(q.view(CHAT, 'alice').items).toHaveLength(0)
  })

  test('only the author ever hears their queue; others get a chat change with no text', async () => {
    const { q, events, changed, settle } = setup({ busy: true })
    q.add(CHAT, 'alice', { id: id(), content: 'secret plan B' }, from)
    q.add(CHAT, 'bob', { id: id(), content: 'bob text' }, from)
    await settle()
    for (const e of events) for (const it of e.queue.items) expect(it.content).toBe(e.to === 'alice' ? 'secret plan B' : 'bob text')
    expect(events.filter((e) => e.to !== 'alice').some((e) => JSON.stringify(e).includes('secret plan B'))).toBe(false)
    expect(changed.every((c) => c === CHAT)).toBe(true)
    expect(q.view(CHAT, 'bob').items.map((i) => i.content)).toEqual(['bob text'])
  })

  test('clean-up: the chat in the trash drops everyone; unshared keeps the creator; a removed person loses theirs everywhere', () => {
    const { q } = setup({ busy: true })
    q.add(CHAT, 'alice', { id: id(), content: 'a' }, from)
    q.add(CHAT, 'bob', { id: id(), content: 'b' }, from)
    q.add(OTHER, 'bob', { id: id(), content: 'b2' }, from)
    q.dropChat(CHAT, 'alice')
    expect(q.view(CHAT, 'alice').items).toHaveLength(1)
    expect(q.view(CHAT, 'bob').items).toHaveLength(0)
    q.dropUser('bob', null)
    expect(q.view(OTHER, 'bob').items).toHaveLength(0)
    q.dropChat(CHAT)
    expect(q.view(CHAT, 'alice').items).toHaveLength(0)
  })

  test('remove takes one back; the place goes with the last one', async () => {
    const { q, db } = setup({ busy: true })
    const a = id()
    q.add(CHAT, 'alice', { id: a, content: 'a' }, from)
    q.remove(CHAT, 'alice', a)
    expect(db.query('SELECT COUNT(*) n FROM chat_queued_state').get()).toEqual({ n: 0 })
    expect(() => q.edit(CHAT, 'alice', a, 'gone')).toThrow(HttpError)
  })

  test('a restart between the turn and the rows\' removal: the retry is the same message (same id), a message added since goes after', async () => {
    const sentIds: string[] = []
    // the first send reaches the turn but the server stops before the rows go (it never answers)
    const { q, db, settle } = setup({ send: (x) => { sentIds.push(x.body.clientMessageId); return new Promise(() => {}) } })
    const a = id()
    q.add(CHAT, 'alice', { id: a, content: 'one' }, from)
    await settle()
    expect(sentIds).toEqual([`${a}.1`])
    q.stop()
    const after: QueueSend[] = []
    let busy = false
    const q2 = restart(db, async (x) => { after.push(x); busy = true; return null }, () => busy)
    // the person queues another one after the restart, while nothing runs
    q2.add(CHAT, 'alice', { id: id(), content: 'two' }, from)
    await settle()
    expect(after.map((x) => [x.body.clientMessageId, x.body.content])).toEqual([[`${a}.1`, 'one']])
    busy = false
    q2.answerEnded(CHAT, 't', 'alice', 'done')
    await settle()
    expect(after.map((x) => x.body.content)).toEqual(['one', 'two'])
  })

  test('while a send is on its way its messages cannot be edited or taken back (409 queue_sending); others can', async () => {
    let finish!: () => void
    const { q, sent, settle, state } = setup({ send: (x) => { sent.push(x); return new Promise<void>((r) => { finish = () => { state.busy = true; r() } }) } })
    const a = id()
    q.add(CHAT, 'alice', { id: a, content: 'going' }, from)
    await settle()
    expect(sent).toHaveLength(1)
    for (const f of [() => q.edit(CHAT, 'alice', a, 'changed', 'en'), () => q.remove(CHAT, 'alice', a, 'en')]) {
      try { f(); throw new Error('not refused') } catch (e) { expect([(e as HttpError).code, (e as HttpError).extra.params?.reason]).toEqual(['conflict', 'queue_sending']); expect((e as HttpError).userMessage).toContain('being sent') }
    }
    const b = id()
    q.add(CHAT, 'alice', { id: b, content: 'later' }, from)
    q.edit(CHAT, 'alice', b, 'later, edited', 'en')
    finish()
    await settle()
    expect(sent[0]!.body.content).toBe('going')
    expect(q.view(CHAT, 'alice').items.map((i) => i.content)).toEqual(['later, edited'])
  })

  test('a chat that turned confidential pauses the queue with its reason (no retry every sweep); off again, it waits for Send now', async () => {
    let confidential = true
    let tries = 0
    const { q, sent, settle } = setup({ send: async (x) => { tries++; if (confidential) throw new HttpError('conflict', 'This chat is confidential now.', { params: { reason: 'safe_ops' } }); sent.push(x); return null } })
    q.add(CHAT, 'alice', { id: id(), content: 'hold' }, from)
    await settle()
    expect(q.view(CHAT, 'alice')).toMatchObject({ paused: 'error', error: 'This chat is confidential now.' })
    q.sweep(); q.sweep()
    await settle()
    expect(tries).toBe(1)
    confidential = false
    q.sweep()
    await settle()
    expect(sent).toHaveLength(0)
    q.sendNow(CHAT, 'alice', null, from)
    await settle()
    expect(sent.map((x) => x.body.content)).toEqual(['hold'])
  })

  test('an upload is always held, also next to messages that go by themselves; 50 in all for uploads, 10 for the rest', async () => {
    const { q, sent, end } = setup({ busy: true })
    q.add(CHAT, 'alice', { id: id(), content: 'live' }, from)
    q.add(CHAT, 'alice', { id: id(), content: 'old', upload: true }, from)
    expect(q.view(CHAT, 'alice').paused).toBeNull()
    await end('bob')
    expect(sent.map((x) => x.body.content)).toEqual(['live'])
    expect(q.view(CHAT, 'alice')).toMatchObject({ items: [expect.objectContaining({ content: 'old' })], paused: 'away' })
    expect(q.waiting(CHAT)).toEqual([])
    const fresh = setup({ busy: true })
    for (let i = 0; i < 45; i++) fresh.q.add(CHAT, 'alice', { id: id(), content: `u${i}`, upload: true }, from)
    // the person's own messages still have their 10
    for (let i = 0; i < QUEUE_ITEMS_MAX; i++) fresh.q.add(CHAT, 'alice', { id: id(), content: `m${i}` }, from)
    expect(() => fresh.q.add(CHAT, 'alice', { id: id(), content: 'eleventh' }, from)).toThrow(HttpError)
    // uploads stop at 50 in all
    expect(() => fresh.q.add(CHAT, 'alice', { id: id(), content: 'u-more', upload: true }, from)).toThrow(HttpError)
  })
})

test('combine: a message that quotes another goes in a send of its own; the send carries its quote and everyone mentioned', () => {
  const at = '2026-12-10T00:00:00.000Z'
  const A = { kind: 'message' as const, id: '0190d000-0000-7000-8000-000000000001' }
  const B = { kind: 'people' as const, id: '0190d000-0000-7000-8000-000000000002' }
  const m = (content: string, o: { replyTo?: typeof A | typeof B; mentions?: string[] } = {}) => ({ id: id(), content, attachments: [], createdAt: at, ...o })
  const items = [m('one', { replyTo: A, mentions: ['bob'] }), m('two', { replyTo: A, mentions: ['carol', 'bob'] }), m('three', { replyTo: B }), m('four')]
  const first = combine(items)
  expect(first.take.map((i) => i.content)).toEqual(['one', 'two'])
  expect(combinedReply(first.take)).toEqual({ replyTo: A, mentions: ['bob', 'carol'] })
  expect(combine(items.slice(2)).take.map((i) => i.content)).toEqual(['three'])
  expect(combine(items.slice(3)).take.map((i) => i.content)).toEqual(['four'])
  expect(combinedReply(items.slice(3))).toEqual({})
})

test('combinedReply: mentions of several messages together stay within a send\'s limit, and that send goes', async () => {
  const { SendMessageBody, ROOM_MENTIONS_MAX } = await import('@mycel/shared/api')
  const at = '2026-12-10T00:00:00.000Z'
  const people = (from: number) => Array.from({ length: 30 }, (_, i) => `user-${from + i}`)
  // three messages of 30 mentions each, 90 different people: more than one send may carry
  const take = [0, 30, 60].map((n) => ({ id: id(), content: `m${n}`, attachments: [], createdAt: at, mentions: people(n) }))
  const r = combinedReply(take)
  expect(r.mentions).toHaveLength(ROOM_MENTIONS_MAX)
  expect(r.mentions!.slice(0, 3)).toEqual(['user-0', 'user-1', 'user-2'])
  // the send body the queue makes from them passes the send route's check
  const body = { content: 'all of them', attachmentIds: [], clientMessageId: combinedClientId(take), ...r }
  expect(SendMessageBody.safeParse(body).success).toBe(true)
  expect(SendMessageBody.safeParse({ ...body, mentions: [...people(0), ...people(30)] }).success).toBe(false)
})
