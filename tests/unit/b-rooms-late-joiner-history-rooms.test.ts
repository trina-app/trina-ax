// Where the late-joiner thread rule (docs/decisions/20261217-late-joiner-thread-visibility.md, rooms/store.ts seenSeq)
// stops: only 1:1s and group chats that are not a project's room open an older thread to a later member. A team room,
// the everyone room and a project's room keep their own history rule (rooms/history.ts), so a later member whose history
// is not worked out yet gets nothing of an old answer, and a project room's later member sees from its floor; the
// migration's backfill counts only replies for the whole room. (From the independent security review of PR #1529.)
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { uuidv7 } from '@mycel/shared/api'
import { openHistories } from '../../server/src/rooms/history'
import { setHiddenAnswersCutover } from '../../server/src/chat/shared-answers'
import { canSee, memberRow, messageRow } from '../../server/src/rooms/store'
import { addMember, harness, RecordingHub, withOwner, type Harness } from './a-lib'

setDefaultTimeout(90_000)
let h: Harness
afterEach(async () => { await h?.close() })
const cm = () => 'cm-' + crypto.randomUUID()
const user = (id: string) => ({ subjectType: 'user', subjectId: id })

class FanoutHub extends RecordingHub {
  users: string[] = []
  override publishEach(build: (userId: string) => unknown) {
    for (const u of this.users) { const ev = build(u); if (ev) this.events.push({ kind: 'publish', target: u, data: ev }) }
  }
  bodies(uid: string) { return this.events.filter((e) => e.target === uid && (e.data as any).type === 'room.message').map((e) => (e.data as any).data.message.body as string) }
}

// F1. A team room's (here the everyone room's) later member whose history is not worked out yet (history_from_seq NULL:
// rooms/history.ts calls this "the safe state whatever fails") has no room_hidden_answers rows yet. Before the PR they saw
// nothing from before their join in that state. Now a reply in the thread of an old answer that openHistory will hide
// from them makes the answer theirs: canSee says yes and the websocket fan-out (Rooms.afterReply) sends its body.
test('F1: an old answer hidden from a later member never reaches them while their history is still being worked out', async () => {
  h = await harness('b-review-1529-f1')
  const owner = await withOwner(h)
  const mia = await addMember(h, owner, { username: 'mia' })
  const nora = await addMember(h, owner, { username: 'nora' })
  const db = h.ctx.db
  const all = ((await mia.client.call('GET', '/api/rooms')).items as any[]).find((r) => r.kind === 'all')
  // an answer from before the cutover whose scope was not kept: hidden from every later member (rule b)
  setHiddenAnswersCutover(db, '9999-12-31T00:00:00.000Z')
  const seq = (db.query('UPDATE rooms SET last_seq = last_seq + 1 WHERE id = ? RETURNING last_seq').get(all.id) as { last_seq: number }).last_seq
  const answerId = uuidv7()
  db.query(`INSERT INTO room_messages (id, room_id, seq, author_kind, author_id, asked_by, visibility, body, mentions, created_at) VALUES (?, ?, ?, 'ai', NULL, ?, 'room', 'SECRET old answer', '[]', ?)`)
    .run(answerId, all.id, seq, mia.id, new Date().toISOString())
  const raka = await addMember(h, owner, { username: 'raka' })
  await raka.client.call('GET', '/api/rooms')
  // what openHistory decides once it runs: the answer is hidden from raka
  const probe = memberRow(db, all.id, raka.id)!
  expect(probe.visible_from_seq).toBeGreaterThanOrEqual(seq)
  // the state before the walk has run (a failed or postponed walk, a row an older build made)
  db.query('UPDATE room_members SET history_from_seq = NULL WHERE room_id = ? AND user_id = ?').run(all.id, raka.id)
  db.query('DELETE FROM room_hidden_answers WHERE room_id = ? AND user_id = ?').run(all.id, raka.id)
  const hub = new FanoutHub()
  hub.users = [mia.id, nora.id, raka.id]
  h.ctx.services.realtime = hub
  await nora.client.call('POST', `/api/rooms/${all.id}/messages`, { body: 'a reply after raka joined', clientMessageId: cm(), threadRootId: answerId })
  openHistories(h.ctx, { roomId: all.id, userId: raka.id })
  // once worked out, the answer is hidden from raka
  const after = memberRow(db, all.id, raka.id)!
  expect(after.history_from_seq).toBe(0)
  expect(canSee(db, messageRow(db, all.id, answerId)!, after)).toBe(false)
  // ...and it must never have gone to his windows before that
  expect(hub.bodies(raka.id)).not.toContain('SECRET old answer')
})

// F2. A project room's later member sees it from the floor (rooms/history.ts openHistory sets history_from_seq below
// visible_from_seq). A thread from before the floor whose reply came after the floor but before the member joined: canSee
// says the whole thread is theirs, but threads_from_seq was never set for them (bumpThread ran before their row existed),
// so SEE_SQL / LIST_SQL start at the floor and leave the thread's first message out of the timeline.
test('F2: canSee and the timeline agree for a project room member whose history starts at the floor', async () => {
  h = await harness('b-review-1529-f2')
  const owner = await withOwner(h)
  const mia = await addMember(h, owner, { username: 'mia' })
  const nora = await addMember(h, owner, { username: 'nora' })
  const otto = await addMember(h, owner, { username: 'otto' })
  const db = h.ctx.db
  const launch = await mia.client.call('POST', '/api/projects', { name: 'Launch site', participants: [user(nora.id)] })
  const room = await mia.client.call('POST', `/api/projects/${launch.id}/room`)
  const send = (c: typeof mia.client, body: string, extra: Record<string, unknown> = {}) => c.call('POST', `/api/rooms/${room.id}/messages`, { body, clientMessageId: cm(), ...extra })
  const root = await send(mia.client, 'PRE-FLOOR root')
  await send(mia.client, 'two')
  // the floor (a converted channel's) after the root
  db.query('UPDATE room_project_links SET history_floor_seq = ? WHERE room_id = ?').run(root.seq + 1, room.id)
  await send(nora.client, 'reply after the floor', { threadRootId: root.id })
  await send(mia.client, 'four')
  const acc = await mia.client.call('GET', `/api/projects/${launch.id}/access`)
  await mia.client.call('PUT', `/api/projects/${launch.id}/participants`, { participants: [user(nora.id), user(otto.id)], expectedHash: acc.rulesHash })
  const page = await otto.client.call('GET', `/api/rooms/${room.id}/messages`)
  const me = memberRow(db, room.id, otto.id)!
  expect(me.history_from_seq).toBe(root.seq + 1)
  const sees = canSee(db, messageRow(db, room.id, root.id)!, me)
  const listed = (page.items as any[]).some((m) => m.id === root.id)
  expect({ sees, listed }).toEqual({ sees, listed: sees })
})

// F3. Migration 713's backfill takes the thread's newest seq from every reply row, an old room AI's private preview (one
// person's, visibility 'private') and a deleted reply too. A group chat's later member then sees a thread whose only
// message after their join was someone else's private preview: nothing the room got after their join.
test("F3: the backfill does not open a thread through a reply only one other person could see", async () => {
  h = await harness('b-review-1529-f3')
  const owner = await withOwner(h)
  const mia = await addMember(h, owner, { username: 'mia' })
  const nora = await addMember(h, owner, { username: 'nora' })
  const otto = await addMember(h, owner, { username: 'otto' })
  const raka = await addMember(h, owner, { username: 'raka' })
  const db = h.ctx.db
  const g = await mia.client.call('POST', '/api/rooms', { kind: 'group', userIds: [nora.id, otto.id] })
  const root = await mia.client.call('POST', `/api/rooms/${g.id}/messages`, { body: 'OLD thread', clientMessageId: cm() })
  await mia.client.call('POST', `/api/rooms/${g.id}/members`, { userIds: [raka.id] })
  // a private preview in the thread after raka's join, as the old room AI wrote them (only mia saw it)
  const seq = (db.query('UPDATE rooms SET last_seq = last_seq + 1 WHERE id = ? RETURNING last_seq').get(g.id) as { last_seq: number }).last_seq
  db.query(`INSERT INTO room_messages (id, room_id, seq, author_kind, author_id, asked_by, visibility, visible_to, body, mentions, created_at, thread_root_id, thread_root_seq) VALUES (?, ?, ?, 'ai', NULL, ?, 'private', ?, 'preview', '[]', ?, ?, ?)`)
    .run(uuidv7(), g.id, seq, mia.id, mia.id, new Date().toISOString(), root.id, root.seq)
  // the backfill as migration 713 runs it
  const sql = (await Bun.file(new URL('../../server/migrations/713_g_room_thread_last_seq.sql', import.meta.url)).text())
  const updates = sql.split('\n').filter((l) => !l.startsWith('--')).join('\n').split(';').map((s) => s.trim()).filter((s) => s.startsWith('UPDATE room_messages'))
  expect(updates.length).toBe(2)
  db.query('UPDATE room_messages SET thread_last_seq = NULL').run()
  for (const u of updates) db.exec(u)
  expect(canSee(db, messageRow(db, g.id, root.id)!, memberRow(db, g.id, raka.id)!)).toBe(false)
})
