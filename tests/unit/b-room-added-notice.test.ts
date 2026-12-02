// Being added to a group chat or a private channel leaves one quiet Activity line, never a push
// (docs/decisions/20261202-activity-quiet-cleanup.md; full audit 2026-12-02 C #40): "{who} added you to {chat}" while
// I am in it, nothing of it once I left; opening the chat reads it; the person who made or invited gets none.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'

let h: Harness
let mia: Client, rita: Client, otto: Client
let ids: Record<'mia' | 'rita' | 'otto', string>
const added = async (c: Client) => ((await c.call('GET', '/api/notifications?limit=100')).items as any[]).filter((n) => n.code === 'room.added')

beforeAll(async () => {
  h = await harness('b-room-added-notice')
  const owner = await withOwner(h)
  const m = await addMember(h, owner, { username: 'mia' })
  const r = await addMember(h, owner, { username: 'rita' })
  const o = await addMember(h, owner, { username: 'otto' })
  mia = m.client; rita = r.client; otto = o.client
  ids = { mia: m.id, rita: r.id, otto: o.id }
}, 60_000)
afterAll(() => h.close())

test('a new unnamed group chat: each person put in gets one line with who and a link; the maker none', async () => {
  const room = await mia.call('POST', '/api/rooms', { kind: 'group', userIds: [ids.rita, ids.otto] })
  for (const c of [rita, otto]) {
    const rows = await added(c)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ readAt: null, link: 'room', roomAdded: { by: 'MIA', roomId: room.id, name: null } })
  }
  expect(await added(mia)).toHaveLength(0)
  // never pushed: room.added is no push event (its own table, which no push source reads)
  const { PushEventType } = await import('@mycel/shared/api')
  expect(PushEventType.options as readonly string[]).not.toContain('room.added')
  // opening the chat (its read) reads the line
  const r = await rita.call('GET', `/api/rooms/${room.id}`)
  await rita.call('POST', `/api/rooms/${room.id}/read`, { seq: r.lastSeq })
  expect((await added(rita))[0].readAt).not.toBeNull()
  expect((await added(otto))[0].readAt).toBeNull()
})

test('invited later to a named channel: its name; after leaving, no name and no link', async () => {
  const room = await mia.call('POST', '/api/rooms', { kind: 'group', userIds: [ids.rita], name: 'Launch' })
  const before = (await added(otto)).length
  await rita.call('POST', `/api/rooms/${room.id}/members`, { userIds: [ids.otto] })
  const mine = (await added(otto)).filter((n) => n.roomAdded.roomId === room.id)
  expect((await added(otto)).length).toBe(before + 1)
  expect(mine[0]).toMatchObject({ link: 'room', roomAdded: { by: expect.any(String), name: 'Launch' } })
  // inviting someone already in it adds nothing
  await rita.call('POST', `/api/rooms/${room.id}/members`, { userIds: [ids.otto] })
  expect((await added(otto)).length).toBe(before + 1)
  await otto.call('POST', `/api/rooms/${room.id}/leave`, {})
  const gone = (await added(otto)).find((n) => n.id === mine[0].id)
  expect(gone).toMatchObject({ link: null, roomAdded: { roomId: null, name: null, gone: true } })
  expect(JSON.stringify(gone)).not.toContain('Launch')
})
