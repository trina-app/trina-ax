// A group chat whose thread a reply opened to a later member (who was mentioned, followed and replied) is made a project
// (rooms/project-room.ts settleLinkedInTx): what the member already had stays theirs, and a later project member still
// sees nothing from before the room's floor (docs/decisions/20261217-late-joiner-thread-visibility.md; from the security
// re-review of PR #1529).
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { roomFileMovesOf } from '../../server/src/rooms/file-moves'
import { notificationsOf } from '../../server/src/notifications/service'
import { canSee, memberRow, messageRow } from '../../server/src/rooms/store'
import { addMember, harness, withOwner, type Harness } from './a-lib'

setDefaultTimeout(120_000)
let h: Harness
afterEach(async () => { await h?.close() })
const cm = () => 'cm-' + crypto.randomUUID()

test('a group chat made a project keeps what a member already had of a thread before the group chat became a project', async () => {
  h = await harness('b-review-1529-close')
  const owner = await withOwner(h)
  const mia = await addMember(h, owner, { username: 'mia' })
  const nora = await addMember(h, owner, { username: 'nora' })
  const raka = await addMember(h, owner, { username: 'raka' })
  roomFileMovesOf(h.ctx).auto = false
  const db = h.ctx.db
  const g = (await mia.client.call('POST', '/api/rooms', { kind: 'group', userIds: [nora.id], name: 'Launch talk' })).id as string
  const send = (c: typeof mia.client, body: string, extra: Record<string, unknown> = {}) => c.call('POST', `/api/rooms/${g}/messages`, { body, clientMessageId: cm(), ...extra })
  const root = await send(mia.client, 'START budget thread')
  await mia.client.call('POST', `/api/rooms/${g}/members`, { userIds: [raka.id] })
  const m1 = await send(nora.client, 'AFTER @RAKA', { threadRootId: root.id, mentions: [raka.id] })
  const own = await send(raka.client, 'raka answers in the thread', { threadRootId: root.id })
  // before: the thread is his as a whole
  expect((await raka.client.try('GET', `/api/rooms/${g}/messages/${root.id}/thread`)).status).toBe(200)
  const i = await mia.client.call('GET', `/api/rooms/${g}/make-project`)
  await mia.client.call('POST', `/api/rooms/${g}/make-project`, { name: 'Launch site', membersHash: i.membersHash })
  const me = memberRow(db, g, raka.id)!
  const state = {
    rootSeen: canSee(db, messageRow(db, g, root.id)!, me),
    thread: (await raka.client.try('GET', `/api/rooms/${g}/messages/${root.id}/thread`)).status,
    // his own reply and the reply that mentioned him: still "his" one by one (by their own seq)
    ownSeen: canSee(db, messageRow(db, g, own.id)!, me),
    mentionSeen: canSee(db, messageRow(db, g, m1.id)!, me),
    // the Inbox row of that mention still points into the thread
    inbox: notificationsOf(h.ctx).list(raka.id, {}).items.filter((x) => x.room?.thread === root.id).length > 0,
  }
  // what a member already read and answered in stays theirs (nobody loses a conversation they took part in)
  expect(state).toEqual({ rootSeen: true, thread: 200, ownSeen: true, mentionSeen: true, inbox: true })
})

test('made a project: a later project member still gets nothing from before the floor', async () => {
  h = await harness('b-review-1529-close2')
  const owner = await withOwner(h)
  const mia = await addMember(h, owner, { username: 'mia' })
  const nora = await addMember(h, owner, { username: 'nora' })
  const raka = await addMember(h, owner, { username: 'raka' })
  const otto = await addMember(h, owner, { username: 'otto' })
  roomFileMovesOf(h.ctx).auto = false
  const db = h.ctx.db
  const g = (await mia.client.call('POST', '/api/rooms', { kind: 'group', userIds: [nora.id], name: 'Launch talk' })).id as string
  const send = (c: typeof mia.client, body: string, extra: Record<string, unknown> = {}) => c.call('POST', `/api/rooms/${g}/messages`, { body, clientMessageId: cm(), ...extra })
  const root = await send(mia.client, 'START budget thread')
  await mia.client.call('POST', `/api/rooms/${g}/members`, { userIds: [raka.id] })
  await send(nora.client, 'AFTER', { threadRootId: root.id })
  const i = await mia.client.call('GET', `/api/rooms/${g}/make-project`)
  const r = await mia.client.call('POST', `/api/rooms/${g}/make-project`, { name: 'Launch site', membersHash: i.membersHash })
  // a reply after the conversion, then otto joins the project
  await send(nora.client, 'AFTER conversion', { threadRootId: root.id })
  const acc = await mia.client.call('GET', `/api/projects/${r.project.id}/access`)
  const people = (acc.participants ?? []) as any[]
  await mia.client.call('PUT', `/api/projects/${r.project.id}/participants`, { participants: [...people, { subjectType: 'user', subjectId: otto.id }], expectedHash: acc.rulesHash })
  await otto.client.call('GET', `/api/rooms/${g}/messages`)
  const me = memberRow(db, g, otto.id)
  expect(me).not.toBeNull()
  expect(canSee(db, messageRow(db, g, root.id)!, me!)).toBe(false)
  expect((await otto.client.try('GET', `/api/rooms/${g}/messages/${root.id}/thread`)).status).toBe(404)
})
