// The team chat switch OFF, enforced by the server (docs/decisions/20261213-team-chat-switch.md,
// server/src/admin/team-chat.ts): while `teamChat` is `hidden` every room and DM route refuses a general room or DM with
// 403 team_chat_off (a plain message), nobody makes a DM or a group chat, lists, search, 알림 and realtime leave them
// out, an app's delivery is skipped (200), a guest link into one is refused; a project's own room works as before; ON
// again brings everything back, nothing deleted. The setup window lets the owner switch it without a step-up.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { uuidv7 } from '@mycel/shared/api'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { roomOff, TEAM_CHAT_KEY, TEAM_CHAT_OFF_REASON, teamChatDefault, teamChatHidden, teamChatOff } from '../../server/src/admin/team-chat'
import { getSetting, setSetting } from '../../server/src/admin/settings'
import { sideRoomOf } from '../../server/src/chat/side-room'
import { roomsOf } from '../../server/src/rooms/service'
import { roomRows } from '../../server/src/rooms/inbox'

setDefaultTimeout(60_000)
let h: Harness
let owner: Client
let mia: { client: Client; id: string }
let bob: { client: Client; id: string }
let ownerId: string
let dm: string
let group: string
let all: string
let proj: string
let msg: string
let appToken: string

const off = (r: { status: number; body: any }) => {
  if (r.status !== 403 || r.body?.error?.params?.reason !== TEAM_CHAT_OFF_REASON) throw new Error(`${r.status} ${JSON.stringify(r.body)}`)
  // a plain message, never a bare "forbidden" (the team's language: Korean here)
  expect(String(r.body.error.message)).toContain('대화를 쓰지 않아요')
}
const setChat = (v: 'shown' | 'off') => owner.call('PATCH', '/api/admin/settings', { teamChat: v })
const send = (c: Client, roomId: string, body: string, mentions: string[] = []) => c.try('POST', `/api/rooms/${roomId}/messages`, { body, mentions, fileIds: [], clientMessageId: uuidv7(), threadRootId: null })
const ok = (r: { status: number; body: any }) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`) }
const count = (roomId: string) => (h.ctx.db.query('SELECT COUNT(*) n FROM room_messages WHERE room_id = ? AND event IS NULL').get(roomId) as { n: number }).n

beforeAll(async () => {
  h = await harness('b-team-chat-off', { publicOrigins: ['https://team.acme-corp.com'] })
  owner = await withOwner(h)
  ownerId = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
  mia = await addMember(h, owner, { username: 'mia' })
  bob = await addMember(h, owner, { username: 'bob' })
  // while ON: a DM, a group chat, the everyone room, a project's own room, each with a message
  dm = (await mia.client.call('POST', '/api/rooms', { kind: 'dm', userId: bob.id })).id
  group = (await mia.client.call('POST', '/api/rooms', { kind: 'group', userIds: [bob.id, ownerId], name: 'random' })).id
  all = ((await mia.client.call('GET', '/api/rooms')).items as any[]).find((r) => r.kind === 'all').id
  const db = h.ctx.db
  proj = uuidv7()
  const p = uuidv7(), now = new Date().toISOString()
  db.query("INSERT INTO rooms (id, kind, created_at, activity_at, name) VALUES (?, 'group', ?, ?, 'launch')").run(proj, now, now)
  db.query('INSERT INTO projects (id, name, folder_path, created_by, created_at) VALUES (?,?,?,?,?)').run(p, 'Launch', 'projects/Launch', ownerId, now)
  db.query("INSERT INTO room_project_links (room_id, project_id, linked_by, linked_at, mode) VALUES (?, ?, ?, ?, 'room')").run(proj, p, ownerId, now)
  for (const u of [ownerId, mia.id, bob.id]) db.query('INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)').run(proj, u, now)
  for (const r of [dm, group]) ok(await send(mia.client, r, 'hello @bob', [bob.id]))
  msg = (await send(bob.client, dm, 'hi mia')).body.id
  // an app in the group chat (its address works while ON)
  const app = await owner.call('POST', `/api/rooms/${group}/apps`, { kind: 'other', name: 'Builds' })
  appToken = (app.address as string).split('/in/')[1]!
  await setChat('off')
})
afterAll(async () => { await h?.close() })

describe('OFF: every route for a general room or DM is refused', () => {
  test('the switch is on the server, and only a project\'s own room stays on', () => {
    expect(getSetting<string>(h.ctx.db, TEAM_CHAT_KEY)).toBe('off')
    expect(teamChatOff(h.ctx.db)).toBe(true)
    expect(teamChatHidden(h.ctx.db)).toBe(true)
    for (const r of [dm, group, all]) expect(roomOff(h.ctx.db, r)).toBe(true)
    expect(roomOff(h.ctx.db, proj)).toBe(false)
  })

  test('no new DM, no new group chat or private channel', async () => {
    off(await mia.client.try('POST', '/api/rooms', { kind: 'dm', userId: ownerId }))
    // (an existing DM is refused too: opening it is the same call)
    off(await mia.client.try('POST', '/api/rooms', { kind: 'dm', userId: bob.id }))
    off(await mia.client.try('POST', '/api/rooms', { kind: 'group', userIds: [bob.id, ownerId] }))
    off(await mia.client.try('POST', '/api/rooms', { kind: 'group', userIds: [bob.id], name: 'secret' }))
  })

  test('read, send, edit, react, delete, threads, members, files, pins, apps: 403 team_chat_off', async () => {
    const c = mia.client
    const routes: [string, string, unknown?][] = [
      ['GET', `/api/rooms/${dm}`],
      ['PATCH', `/api/rooms/${dm}`, { muted: true }],
      ['GET', `/api/rooms/${dm}/messages`],
      ['POST', `/api/rooms/${dm}/messages`, { body: 'x', mentions: [], fileIds: [], clientMessageId: uuidv7(), threadRootId: null }],
      ['GET', `/api/rooms/${dm}/messages/${msg}/thread`],
      ['POST', `/api/rooms/${dm}/messages/${msg}/thread/read`, { seq: 1 }],
      ['PUT', `/api/rooms/${dm}/messages/${msg}/reactions`, { emoji: '👍', on: true }],
      ['POST', `/api/rooms/${dm}/read`, { seq: 1 }],
      ['GET', `/api/rooms/${dm}/members`],
      ['PUT', `/api/rooms/${dm}/hidden`, { hidden: true }],
      ['POST', `/api/rooms/${dm}/pin`],
      ['GET', `/api/rooms/${dm}/files`],
      ['GET', `/api/rooms/${dm}/saved-files`],
      ['POST', `/api/rooms/${group}/members`, { userIds: [ownerId] }],
      ['POST', `/api/rooms/${group}/leave`],
      ['GET', `/api/rooms/${group}/apps`],
      ['POST', `/api/rooms/${group}/apps`, { kind: 'other', name: 'More' }],
      ['GET', `/api/rooms/${all}/messages`],
      ['POST', `/api/rooms/${all}/messages`, { body: 'all', mentions: [], fileIds: [], clientMessageId: uuidv7(), threadRootId: null }],
    ]
    for (const [method, path, body] of routes) {
      const r = await c.try(method, path, body)
      if (r.status !== 403 || r.body?.error?.params?.reason !== TEAM_CHAT_OFF_REASON) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.body)}`)
    }
    // (bob's own message: edit and delete refused the same)
    off(await bob.client.try('PATCH', `/api/rooms/${dm}/messages/${msg}`, { body: 'edited', mentions: [] }))
    off(await bob.client.try('DELETE', `/api/rooms/${dm}/messages/${msg}`))
    // the AI's side chat of a general room (a chat with sideRoomId) is refused at its start too
    expect((await mia.client.try('POST', '/api/chats', { engine: 'claude-code', sideRoomId: dm })).status).toBeGreaterThanOrEqual(400)
    // nothing was written while off
    expect(count(dm)).toBe(2)
    expect(h.ctx.db.query('SELECT 1 FROM room_reactions WHERE message_id = ?').get(msg)).toBeNull()
  })

  test('someone outside a room still gets 404 (the switch says nothing about rooms one is not in)', async () => {
    const r = await owner.try('GET', `/api/rooms/${dm}`)
    expect(r.status).toBe(404)
  })

  test('a project\'s own room works as before', async () => {
    expect((await mia.client.try('GET', `/api/rooms/${proj}`)).status).toBe(200)
    ok(await send(mia.client, proj, 'Friday works @bob', [bob.id]))
    expect(count(proj)).toBe(1)
  })

  test('lists, search and recent files leave general rooms and DMs out', async () => {
    const rooms = (await mia.client.call('GET', '/api/rooms')).items as { id: string }[]
    expect(rooms.map((r) => r.id)).toEqual([proj])
    const found = await mia.client.call('GET', `/api/room-messages?q=${encodeURIComponent('hello')}`)
    expect((found.items as { roomId: string }[]).every((i) => i.roomId === proj)).toBe(true)
    expect((found.rooms as { id: string }[]).every((r) => r.id === proj)).toBe(true)
    const recent = await mia.client.call('GET', '/api/room-files/recent')
    expect((recent.items as { roomId: string }[]).every((i) => i.roomId === proj)).toBe(true)
  })

  test('알림: the DM\'s and the group\'s notices are left out, the project room\'s mention stays', () => {
    const rows = roomRows(h.ctx.db, bob.id, '2000-01-01T00:00:00Z')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.group.roomId === proj)).toBe(true)
  })

  test('realtime: no event for a general room or DM; a project\'s own room as before', () => {
    // who would be told, per room (the fan-out asks for each open window's person)
    const told: unknown[] = []
    const real = h.ctx.services.realtime
    h.ctx.services.realtime = { ...real, publishEach: (build: (u: string) => unknown) => { for (const u of [mia.id, bob.id]) { const e = build(u); if (e) told.push(e) } } } as typeof real
    try {
      roomsOf(h.ctx).roomEvent(dm, 'updated')
      roomsOf(h.ctx).roomEvent(group, 'members')
      roomsOf(h.ctx).roomEvent(all, 'updated')
      expect(told).toEqual([])
      roomsOf(h.ctx).roomEvent(proj, 'updated')
      expect(told.length).toBe(2)
    } finally { h.ctx.services.realtime = real }
  })

  test('an app\'s delivery into a general room: 200 and skipped, nothing posted', async () => {
    const before = count(group)
    const res = await h.fetch(`/in/${appToken}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'build failed' }) })
    expect(res.status).toBe(200)
    expect(count(group)).toBe(before)
  })

  test('a guest link into a general room is refused in words; into a project, as before', async () => {
    const r = await mia.client.try('POST', '/api/admin/invites', { role: 'guest', place: { kind: 'room', id: group }, ai: { mode: 'none' }, expiresInHours: 24 })
    // (a member makes no guest link at all: staff only) — the owner, who is in the group chat:
    expect(r.status).toBe(403)
    off(await owner.try('POST', '/api/guest-invites', { place: { kind: 'room', id: group }, ai: { mode: 'none' }, expiresInHours: 24 }))
  })
})

describe('the switch writes `off` and `shown`, with an audit row each time', () => {
  test('Me says off; the audit row says from and to', () => {
    const rows = h.ctx.db.query("SELECT actor_id, detail FROM audit_log WHERE action = 'admin.team_chat' ORDER BY id").all() as { actor_id: string; detail: string }[]
    expect(rows.map((r) => JSON.parse(r.detail))).toEqual([{ from: 'shown', to: 'off' }])
    expect(rows[0]!.actor_id).toBe(ownerId)
  })
  test('the side chat of a general room has no room while off', () => {
    const chat = uuidv7(), now = new Date().toISOString()
    h.ctx.db.query("INSERT INTO chats (id, user_id, title, engine, created_at, updated_at, side_room_id) VALUES (?, ?, 'side', 'claude-code', ?, ?, ?)").run(chat, mia.id, now, now, dm)
    expect(sideRoomOf(h.ctx.db, chat, mia.id)).toBeNull()
  })
})

describe('ON again: everything is back, nothing was deleted', () => {
  test('the rooms, their messages and the app come back', async () => {
    await setChat('shown')
    expect(getSetting<string>(h.ctx.db, TEAM_CHAT_KEY)).toBe('shown')
    expect(teamChatHidden(h.ctx.db)).toBe(false)
    expect((h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'admin.team_chat' ORDER BY id DESC").get() as { detail: string }).detail).toBe(JSON.stringify({ from: 'off', to: 'shown' }))
    const ids = ((await mia.client.call('GET', '/api/rooms')).items as { id: string }[]).map((r) => r.id)
    for (const r of [dm, group, all, proj]) expect(ids).toContain(r)
    const page = await mia.client.call('GET', `/api/rooms/${dm}/messages`)
    expect((page.items as { body: string }[]).map((m) => m.body)).toContain('hi mia')
    ok(await send(mia.client, dm, 'back again'))
    const res = await h.fetch(`/in/${appToken}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'build fixed' }) })
    expect(res.status).toBe(200)
    expect(count(group)).toBeGreaterThan(1)
    expect(roomRows(h.ctx.db, bob.id, '2000-01-01T00:00:00Z').some((r) => r.group.roomId === group)).toBe(true)
  })

  test('a team where nobody ever wrote in a room starts ON (the setup steps ask, ON by default)', async () => {
    const fresh = await harness('b-team-chat-off-new')
    try {
      expect(teamChatDefault(fresh.ctx.db)).toBe('shown')
    } finally { await fresh.close() }
  })
})

describe('a team with `hidden` stored (the 12-09 default) keeps today\'s behaviour: nothing is refused', () => {
  test('DMs, group chats, guests, guest links, app deliveries and 알림 work; only the menus hide them', async () => {
    setSetting(h.ctx.db, TEAM_CHAT_KEY, 'hidden')
    try {
      expect(teamChatHidden(h.ctx.db)).toBe(true)
      expect(teamChatOff(h.ctx.db)).toBe(false)
      for (const r of [dm, group, all]) expect(roomOff(h.ctx.db, r)).toBe(false)
      // a DM opens and takes a message; a new group chat can be made
      const opened = await mia.client.try('POST', '/api/rooms', { kind: 'dm', userId: bob.id })
      expect(opened.status).toBeLessThan(300)
      const sent = await send(mia.client, dm, 'still here @bob', [bob.id])
      expect(sent.status).toBeLessThan(300)
      expect((await mia.client.try('POST', '/api/rooms', { kind: 'group', userIds: [bob.id, ownerId] })).status).toBeLessThan(300)
      // the rooms list and 알림 keep general rooms
      const ids = ((await mia.client.call('GET', '/api/rooms')).items as { id: string }[]).map((r) => r.id)
      expect(ids).toContain(dm)
      expect(roomRows(h.ctx.db, bob.id, '2000-01-01T00:00:00Z').some((r) => r.group.roomId !== proj)).toBe(true)
      // an app still posts into the group chat
      const before = count(group)
      const res = await h.fetch(`/in/${appToken}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'build ok' }) })
      expect(res.status).toBe(200)
      expect(count(group)).toBe(before + 1)
      // a guest link into the group chat can still be made
      const link = await owner.try('POST', '/api/guest-invites', { place: { kind: 'room', id: group }, ai: { mode: 'none' }, expiresInHours: 24 })
      expect(link.status).toBeLessThan(300)
      // a guest already in a group chat keeps reading and writing it
      const guestRoom = (await owner.call('POST', '/api/rooms', { kind: 'group', userIds: [mia.id], name: 'vendors' })).id as string
      h.ctx.db.query("UPDATE users SET guest = 1 WHERE id = ?").run(bob.id)
      h.ctx.db.query('INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)').run(guestRoom, bob.id, new Date().toISOString())
      h.ctx.db.query("INSERT INTO guests (user_id, place_kind, place_id, ai, created_at) VALUES (?, 'room', ?, 'none', ?)").run(bob.id, guestRoom, new Date().toISOString())
      try {
        expect((await bob.client.try('GET', `/api/rooms/${guestRoom}/messages`)).status).toBe(200)
        expect((await send(bob.client, guestRoom, 'hello from a guest')).status).toBeLessThan(300)
      } finally {
        h.ctx.db.query('DELETE FROM guests WHERE user_id = ?').run(bob.id)
        h.ctx.db.query('UPDATE users SET guest = 0 WHERE id = ?').run(bob.id)
      }
    } finally { setSetting(h.ctx.db, TEAM_CHAT_KEY, 'shown') }
  })
})
