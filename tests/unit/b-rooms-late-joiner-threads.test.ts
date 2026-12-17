// A thread that goes on after someone joins a group chat is theirs to see (docs/decisions/
// 20261217-late-joiner-thread-visibility.md; rooms/store.ts seenSeq). The case found on our team server: a person added
// to a group chat while a thread was going (its first message before their join), then @mentioned three times in
// replies after it, saw nothing and got no notice. Now the thread is theirs as a whole (its first message and every
// reply, from before their join too), and every place that decides who sees a message agrees: notices, Activity, push,
// following, unread counts, thread lists, links and their cards, search, the AI's room reading. A thread with nothing
// after their join, and the timeline before it, stay hidden; people outside the room, a guest of another place and a
// member taken out get nothing. A mention of someone who still cannot see the message is dropped, never stored.
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { MIGRATIONS_DIR } from '../../server/src/db'
import { notificationsOf } from '../../server/src/notifications/service'
import { savePreferences } from '../../server/src/notifications/preferences'
import { PushService } from '../../server/src/notifications/push-service'
import type { NativeSend } from '../../server/src/notifications/push-native'
import { presenceFor } from '../../server/src/realtime/presence'
import { getChatRuntime } from '../../server/src/chat/runtime'
import { readRoom, searchRooms } from '../../server/src/rooms/reader'
import { LIST_SQL, memberRow, seeArgs, TIMELINE_SQL } from '../../server/src/rooms/store'
import { addMember, harness, RecordingHub, withOwner, type Client, type Harness } from './a-lib'
import { addGuest, groupChat } from './guest-lib'

setDefaultTimeout(90_000)
let h: Harness, p: PushService | undefined
afterEach(async () => { await p?.stop(); p = undefined; await h?.close() })

const cm = () => 'cm-' + crypto.randomUUID()
const HOST = 'https://acme.example.com'
const TZ = 'Asia/Seoul'

class FanoutHub extends RecordingHub {
  users: string[] = []
  override publishEach(build: (userId: string) => unknown) {
    for (const u of this.users) { const ev = build(u); if (ev) this.events.push({ kind: 'publish', target: u, data: ev }) }
  }
  of(uid: string, type: string) { return this.events.filter((e) => e.target === uid && (e.data as { type?: string }).type === type).map((e) => (e.data as { data: any }).data) }
  clear() { this.events = [] }
}

/** mia's group chat with nora and otto; a thread starts (mia) and gets a reply (nora) and a quiet thread gets one too;
 * then raka is added; pia is a member outside the chat */
async function setup(name: string) {
  h = await harness(name)
  const owner = await withOwner(h)
  const mia = await addMember(h, owner, { username: 'mia' })
  const nora = await addMember(h, owner, { username: 'nora' })
  const otto = await addMember(h, owner, { username: 'otto' })
  const raka = await addMember(h, owner, { username: 'raka' })
  const pia = await addMember(h, owner, { username: 'pia' })
  for (const u of [mia, nora, otto, raka, pia]) savePreferences(h.ctx.db, u.id, { roomThreadReplies: true })
  const hub = new FanoutHub()
  hub.users = [mia.id, nora.id, otto.id, raka.id, pia.id]
  h.ctx.services.realtime = hub
  const send = (c: Client, roomId: string, body: string, extra: Record<string, unknown> = {}) => c.call('POST', `/api/rooms/${roomId}/messages`, { body, clientMessageId: cm(), ...extra })
  const reply = (c: Client, roomId: string, rootId: string, body: string, extra: Record<string, unknown> = {}) => send(c, roomId, body, { threadRootId: rootId, ...extra })
  const timeline = async (c: Client, roomId: string) => (await c.call('GET', `/api/rooms/${roomId}/messages`)).items as any[]
  const thread = (c: Client, roomId: string, rootId: string) => c.try('GET', `/api/rooms/${roomId}/messages/${rootId}/thread`)
  const roomOf = async (c: Client, id: string) => ((await c.call('GET', '/api/rooms')).items as any[]).find((r) => r.id === id)
  const search = async (c: Client, q: string) => ((await c.call('GET', `/api/room-messages?q=${encodeURIComponent(q)}`)).items as any[]).map((i) => i.id as string)
  const notices = (uid: string) => h.ctx.db.query('SELECT id, event_type, source_id FROM room_notices WHERE user_id = ? AND suppressed = 0 ORDER BY created_at, id').all(uid) as { id: string; event_type: string; source_id: string }[]
  const g = await mia.client.call('POST', '/api/rooms', { kind: 'group', userIds: [nora.id, otto.id] })
  const root = await send(mia.client, g.id, 'START budget thread')
  const early = await reply(nora.client, g.id, root.id, 'EARLY reply before raka')
  const quiet = await send(mia.client, g.id, 'QUIET root before raka')
  const quietReply = await reply(nora.client, g.id, quiet.id, 'QUIET reply before raka')
  const before = await send(otto.client, g.id, 'TIMELINE before raka')
  await mia.client.call('POST', `/api/rooms/${g.id}/members`, { userIds: [raka.id] })
  const joinedAt = memberRow(h.ctx.db, g.id, raka.id)!.visible_from_seq
  return { owner, mia, nora, otto, raka, pia, hub, g, root, early, quiet, quietReply, before, joinedAt, send, reply, timeline, thread, roomOf, search, notices }
}

test('the reported case: a thread started before the join and mentioned after it reaches the person whole (notice, Activity, push, follow, unread, thread list, search, the AI)', async () => {
  const s = await setup('b-late-joiner-case')
  const { mia, nora, otto, raka, g, root, early, quiet, before, joinedAt, reply, timeline, thread, roomOf, search, notices, hub } = s
  expect(root.seq).toBeLessThan(joinedAt)
  // his phone, away from the computer
  const sent: NativeSend[] = []
  p = new PushService(h.ctx, {
    config: () => null, native: () => ({ url: 'https://push.example.test' }), transport: async () => { throw new Error('no web push here') },
    nativeTransport: async (i) => { sent.push(i); return { statusCode: 200 } },
  })
  const sid = (h.ctx.db.query('SELECT id FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(raka.id) as { id: string }).id
  p.registerDevice(raka.id, sid, { consent: true, platform: 'ios', environment: 'production', token: crypto.randomBytes(32).toString('hex') })
  getChatRuntime(h.ctx)
  const pr = presenceFor(h.ctx)!
  pr.open(raka.id, 'w1')
  pr.activity(raka.id, 'w1', 'idle')
  // before anything after his join: none of the thread is his
  expect((await thread(raka.client, g.id, root.id)).status).toBe(404)
  hub.clear()
  // three replies after his join, each mentioning him
  const m1 = await reply(nora.client, g.id, root.id, 'AFTER one @RAKA', { mentions: [raka.id] })
  const m2 = await reply(otto.client, g.id, root.id, 'AFTER two @RAKA', { mentions: [raka.id] })
  const m3 = await reply(mia.client, g.id, root.id, 'AFTER three @RAKA', { mentions: [raka.id] })
  // the mentions are stored as sent (the sender sees them highlighted) and reach him: a notice each, in Activity
  for (const m of [m1, m2, m3]) expect(m.mentions).toEqual([raka.id])
  expect(notices(raka.id).map((n) => n.source_id)).toEqual([m1.id, m2.id, m3.id])
  const activity = notificationsOf(h.ctx).list(raka.id, {}).items.filter((x) => x.room)
  expect(activity.length).toBeGreaterThan(0)
  expect(activity.every((x) => x.room!.id === g.id && x.room!.thread === root.id)).toBe(true)
  expect(activity.some((x) => x.room!.reason === 'mention')).toBe(true)
  // the single notice a push opens, and the push itself
  const n = notificationsOf(h.ctx)
  expect(n.get(raka.id, notices(raka.id)[0]!.id).room).toMatchObject({ id: g.id, thread: root.id, reason: 'mention', message: m1.id })
  h.ctx.db.query("UPDATE room_push_deliveries SET next_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 second') WHERE state = 'pending'").run()
  await p.tick()
  expect(sent.length).toBeGreaterThan(0)
  // the live events: each reply, and the thread's first message once (it now sits in his timeline)
  expect(hub.of(raka.id, 'room.message').map((d) => d.message.id)).toEqual([m1.id, root.id, m2.id, m3.id])
  // he follows the thread from the first mention on; the room says a followed thread has unread replies that mention him
  expect(h.ctx.db.query('SELECT last_read_seq FROM room_thread_follows WHERE root_id = ? AND user_id = ?').get(root.id, raka.id)).toEqual({ last_read_seq: m1.seq - 1 })
  expect(await roomOf(raka.client, g.id)).toMatchObject({ threadsUnread: 1, nextThreadId: root.id, mentioned: true, unreadCount: 0 })
  // the thread as a whole: its first message in the timeline (before his join line), every reply in the thread
  const tl = await timeline(raka.client, g.id)
  expect(tl.map((m) => m.body).filter(Boolean)).toEqual(['START budget thread'])
  expect(tl[0].thread).toMatchObject({ replyCount: 4, newReplies: true })
  const t = await thread(raka.client, g.id, root.id)
  expect(t.status).toBe(200)
  expect(t.body.items.map((m: any) => m.id)).toEqual([early.id, m1.id, m2.id, m3.id])
  // reading the thread clears the badge and the mention
  await raka.client.call('POST', `/api/rooms/${g.id}/messages/${root.id}/thread/read`, { seq: m3.seq })
  expect(await roomOf(raka.client, g.id)).toMatchObject({ threadsUnread: 0, mentioned: false })
  // ⌘K finds the whole thread, not the quiet one, not the timeline before his join
  expect(await search(raka.client, 'START')).toEqual([root.id])
  expect(await search(raka.client, 'EARLY')).toEqual([early.id])
  expect(await search(raka.client, 'QUIET')).toEqual([])
  expect(await search(raka.client, 'TIMELINE')).toEqual([])
  // the AI's room reading (room_read of Team AX MCP and the chat tools): the same
  const read = readRoom(h.ctx.db, raka.id, TZ, { room: g.id })
  expect(read.text).toContain('START budget thread')
  expect(read.text).not.toContain('QUIET')
  expect(read.text).not.toContain('TIMELINE before raka')
  const readThread = readRoom(h.ctx.db, raka.id, TZ, { room: g.id, thread: root.id })
  for (const b of ['EARLY reply before raka', 'AFTER one', 'AFTER three']) expect(readThread.text).toContain(b)
  expect(readRoom(h.ctx.db, raka.id, TZ, { room: g.id, thread: quiet.id }).text).toContain(`No thread "${quiet.id}"`)
  expect(searchRooms(h.ctx.db, raka.id, TZ, { query: 'EARLY', room: g.id }).text).toContain('EARLY reply before raka')
  expect(searchRooms(h.ctx.db, raka.id, TZ, { query: 'QUIET', room: g.id }).text).not.toContain('QUIET reply')
  // the read scope: those who see the thread (his join is before its newest message)
  expect(readThread.seen[0]!.fromSeq!).toBeGreaterThan(joinedAt)
  // the timeline before his join stays his to never see
  expect(JSON.stringify(tl)).not.toContain(before.id)
})

test('a link to the thread: its card is live for him, and the composer no longer says he cannot see it', async () => {
  const { mia, nora, raka, g, root, early, quiet, reply, send, timeline } = await setup('b-late-joiner-links')
  await reply(nora.client, g.id, root.id, 'AFTER the join')
  const toEarly = `${HOST}/rooms/${g.id}/t/${root.id}?m=${early.id}`
  const toQuiet = `${HOST}/rooms/${g.id}?m=${quiet.id}`
  // the composer's question: a link into the thread is one everyone here sees; one to the quiet thread is not
  const ask = await mia.client.call('POST', `/api/rooms/${g.id}/message-links/audience`, { links: [{ roomId: g.id, messageId: early.id, rootId: root.id }, { roomId: g.id, messageId: quiet.id }] })
  expect(ask.items.map((i: any) => i.messageId)).toEqual([quiet.id])
  // the send: refused while one link is to something he cannot see (the quiet thread); with only the thread's, it goes
  expect((await mia.client.try('POST', `/api/rooms/${g.id}/messages`, { body: `see ${toEarly} and ${toQuiet}`, clientMessageId: cm() })).body.error.params.reason).toBe('link_not_shared')
  const linked = await send(mia.client, g.id, `see ${toEarly} and ${toQuiet}`, { linkOnly: true })
  const mine = (await timeline(raka.client, g.id)).find((m) => m.id === linked.id)
  expect(mine.linkPreviews.map((x: any) => x.messageId)).toEqual([early.id])
  expect(mine.linkPreviews[0]).toMatchObject({ rootId: root.id, deleted: false, body: 'EARLY reply before raka' })
})

test('a guest added to the chat later sees the same; a guest and a member elsewhere, and a member taken out, get nothing', async () => {
  h = await harness('b-late-joiner-guest')
  const owner = await withOwner(h)
  const mia = await addMember(h, owner, { username: 'mia' })
  const nora = await addMember(h, owner, { username: 'nora' })
  const otto = await addMember(h, owner, { username: 'otto' })
  const pia = await addMember(h, owner, { username: 'pia' })
  const send = (c: Client, roomId: string, body: string, extra: Record<string, unknown> = {}) => c.call('POST', `/api/rooms/${roomId}/messages`, { body, clientMessageId: cm(), ...extra })
  const room = await groupChat(mia.client, [nora.id, otto.id])
  const other = await groupChat(mia.client, [nora.id], 'another place')
  const root = await send(mia.client, room, 'GUEST-ROOT before the guest')
  const early = await send(nora.client, room, 'GUEST-EARLY reply', { threadRootId: root.id })
  const quiet = await send(mia.client, room, 'GUEST-QUIET root')
  const gus = await addGuest(h, mia.client, { username: 'gus', place: { kind: 'room', id: room } })
  const vic = await addGuest(h, mia.client, { username: 'vic', place: { kind: 'room', id: other } })
  const late = await send(nora.client, room, 'GUEST-LATE @gus', { threadRootId: root.id, mentions: [gus.id, vic.id, pia.id] })
  // only people in the room are mentioned: the guest of the other place and the member outside are dropped
  expect(late.mentions).toEqual([gus.id])
  // the guest in the chat: the thread whole, a notice for the mention; not the quiet root
  const t = await gus.client.call('GET', `/api/rooms/${room}/messages/${root.id}/thread`)
  expect(t.items.map((m: any) => m.id)).toEqual([early.id, late.id])
  expect((h.ctx.db.query("SELECT COUNT(*) n FROM room_notices WHERE user_id = ? AND source_id = ?").get(gus.id, late.id) as { n: number }).n).toBe(1)
  expect(JSON.stringify((await gus.client.call('GET', `/api/rooms/${room}/messages`)).items)).not.toContain(quiet.id)
  // people outside the room: 404 like any room, no notice
  for (const c of [vic.client, pia.client]) expect((await c.try('GET', `/api/rooms/${room}/messages/${root.id}/thread`)).status).toBe(404)
  for (const u of [vic.id, pia.id]) expect((h.ctx.db.query('SELECT COUNT(*) n FROM room_notices WHERE user_id = ?').get(u) as { n: number }).n).toBe(0)
  // otto taken out: nothing of it, even with replies after
  await mia.client.call('DELETE', `/api/rooms/${room}/members/${otto.id}`)
  await send(nora.client, room, 'GUEST-AFTER-OTTO @otto', { threadRootId: root.id, mentions: [otto.id] })
  expect((await otto.client.try('GET', `/api/rooms/${room}/messages/${root.id}/thread`)).status).toBe(404)
  expect((await otto.client.try('GET', `/api/rooms/${room}/messages`)).status).toBe(404)
  expect(((await otto.client.call('GET', `/api/room-messages?q=${encodeURIComponent('GUEST')}`)).items as any[])).toEqual([])
  expect(readRoom(h.ctx.db, otto.id, TZ, { room }).text).not.toContain('GUEST-')
})

test('a mention of someone who cannot see the message is dropped: an old message edited to mention a later member', async () => {
  const { mia, raka, nora, g, root, quiet, notices } = await setup('b-late-joiner-mention-drop')
  const editAs = (c: Client, messageId: string, who: string) => c.call('PATCH', `/api/rooms/${g.id}/messages/${messageId}`, { body: 'edited @RAKA', mentions: [who] })
  // his name added by an edit to a message from before his join (a quiet thread's root): dropped, not stored
  expect((await editAs(mia.client, quiet.id, raka.id)).mentions).toEqual([])
  expect((h.ctx.db.query('SELECT mentions FROM room_messages WHERE id = ?').get(quiet.id) as { mentions: string }).mentions).toBe('[]')
  // to a thread's first message he sees once the thread went on: kept (an edit notifies nobody, as for anyone)
  await mia.client.call('POST', `/api/rooms/${g.id}/messages`, { body: 'after', clientMessageId: cm(), threadRootId: root.id })
  expect((await editAs(mia.client, root.id, raka.id)).mentions).toEqual([raka.id])
  expect(notices(raka.id)).toEqual([])
  // a new message mentions everyone in the room it names (all of them see it)
  const fresh = await mia.client.call('POST', `/api/rooms/${g.id}/messages`, { body: 'hi @RAKA @NORA', clientMessageId: cm(), mentions: [raka.id, nora.id] })
  expect(fresh.mentions).toEqual([raka.id, nora.id])
})

test('the thread\'s first message goes once, to the one who sees it only now; the old members get only the reply', async () => {
  const { mia, nora, otto, raka, g, root, hub, reply } = await setup('b-late-joiner-events')
  hub.clear()
  const r = await reply(nora.client, g.id, root.id, 'AFTER plain')
  for (const u of [mia.id, nora.id, otto.id]) expect(hub.of(u, 'room.message').map((d) => d.message.id)).toEqual([r.id])
  expect(hub.of(raka.id, 'room.message').map((d) => d.message.id)).toEqual([r.id, root.id])
  expect(hub.of(raka.id, 'room.message').find((d) => d.message.id === root.id).notice).toBeUndefined()
  // a second reply: no second root event
  hub.clear()
  const r2 = await reply(otto.client, g.id, root.id, 'AFTER again')
  expect(hub.of(raka.id, 'room.message').map((d) => d.message.id)).toEqual([r2.id])
})

test('migration 492 fills both columns from the replies there are; the timeline read starts on the index where he may see from', async () => {
  const { raka, g, root, early, quiet, quietReply, joinedAt, reply, nora } = await setup('b-late-joiner-migration')
  const late = await reply(nora.client, g.id, root.id, 'AFTER the join')
  const db = h.ctx.db
  // as a database written before the migration: no thread's newest seq, no member's floor
  db.query('UPDATE room_messages SET thread_last_seq = NULL').run()
  db.query('UPDATE room_members SET threads_from_seq = NULL').run()
  const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, '492_b_room_thread_last_seq.sql'), 'utf8').split('\n').filter((l) => !l.startsWith('--') && !l.startsWith('ALTER')).join('\n')
  db.exec(sql)
  const last = (id: string) => (db.query('SELECT thread_last_seq n FROM room_messages WHERE id = ?').get(id) as { n: number | null }).n
  expect([last(root.id), last(early.id), last(late.id)]).toEqual([late.seq, late.seq, late.seq])
  expect([last(quiet.id), last(quietReply.id)]).toEqual([quietReply.seq, quietReply.seq])
  expect(memberRow(db, g.id, raka.id)!.threads_from_seq).toBe(root.seq)
  expect(memberRow(db, g.id, nora.id)!.threads_from_seq).toBeNull()
  // the newest page for him: one range on (room_id, seq) from just before the thread's first message
  const me = memberRow(db, g.id, raka.id)!
  expect(seeArgs(me)[0]).toBe(root.seq - 1)
  expect(seeArgs(me)[0]).toBeLessThan(joinedAt)
  const plan = (db.query(`EXPLAIN QUERY PLAN SELECT m.id FROM room_messages m WHERE m.room_id = ? AND ${LIST_SQL} AND ${TIMELINE_SQL} ORDER BY m.seq DESC LIMIT 51`).all(g.id, ...seeArgs(me)) as { detail: string }[]).map((x) => x.detail)
  expect(plan.join(' | ')).toMatch(/room_id=\? AND seq>\?/)
})
