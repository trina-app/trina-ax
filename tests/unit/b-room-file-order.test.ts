// A room message's files keep the order they were attached in (docs/decisions/20261201-room-attachments-layout.md,
// migration 474): uploads run side by side and each file's row is written when its upload finishes, so a big file
// attached second used to come back last. The message, its phone notice and the team export read them in attach order.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { API, uuidv7, type RoomFile, type RoomMessage } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { roomFilesOf } from '../../server/src/rooms/files'
import { roomPreviewFiles } from '../../server/src/notifications/push-service'

setDefaultTimeout(60_000)
let h: Harness
beforeAll(async () => { h = await startHarness({ name: 'b-room-file-order' }) })
afterAll(async () => { await h.close() })

async function upload(user: string, roomId: string, name: string): Promise<RoomFile> {
  const bytes = new TextEncoder().encode(`fake ${name} ${uuidv7()}`)
  const src = path.join(h.dataDir, `upload-${uuidv7()}`)
  fs.writeFileSync(src, bytes)
  return roomFilesOf(h.ctx).create(user, roomId, name, src, createHash('sha256').update(bytes).digest('hex'))
}
const send = (user: string, roomId: string, fileIds: string[]) =>
  h.api(user).call(API.sendRoomMessage, { params: { id: roomId }, body: { body: '', clientMessageId: 'cm-' + uuidv7(), mentions: [], fileIds } }) as Promise<RoomMessage>
const timeline = async (user: string, roomId: string) => (await h.api(user).call(API.listRoomMessages, { params: { id: roomId }, query: {} })).items as RoomMessage[]

test('files whose uploads finish in reverse order come back in the order they were attached', async () => {
  const room = (await h.api('alice').call(API.createRoom, { body: { kind: 'group', name: 'file order', userIds: ['bob'] } })).id
  // the last attached finishes first: its row (created_at, rowid) is the oldest
  const c = await upload('alice', room, 'c-third.pdf')
  const b = await upload('alice', room, 'b-second.pdf')
  const a = await upload('alice', room, 'a-first.png')
  h.ctx.db.query('UPDATE room_files SET created_at = ? WHERE id = ?').run('2026-01-01T00:00:03.000Z', a.id)
  h.ctx.db.query('UPDATE room_files SET created_at = ? WHERE id = ?').run('2026-01-01T00:00:02.000Z', b.id)
  h.ctx.db.query('UPDATE room_files SET created_at = ? WHERE id = ?').run('2026-01-01T00:00:01.000Z', c.id)
  // a repeated id keeps its first place
  const sent = await send('alice', room, [a.id, b.id, c.id, a.id])
  expect(sent.files.map((f) => f.name)).toEqual(['a-first.png', 'b-second.pdf', 'c-third.pdf'])
  const read = (await timeline('bob', room)).find((m) => m.id === sent.id)!
  expect(read.files.map((f) => f.name)).toEqual(['a-first.png', 'b-second.pdf', 'c-third.pdf'])
  // the column stays inside the server
  expect(Object.keys(read.files[0]!)).not.toContain('position')
  // the phone notice's file list (its first file names a single-file message) follows the same order
  expect(roomPreviewFiles(h.ctx.db, sent.id).map((f) => f.name)).toEqual(['a-first.png', 'b-second.pdf', 'c-third.pdf'])
})

test('a message sent before migration 474 (no position) keeps its old order', async () => {
  const room = (await h.api('alice').call(API.createRoom, { body: { kind: 'group', name: 'old order', userIds: ['bob'] } })).id
  const x = await upload('alice', room, 'x.pdf')
  const y = await upload('alice', room, 'y.pdf')
  const sent = await send('alice', room, [y.id, x.id])
  h.ctx.db.query('UPDATE room_files SET position = NULL WHERE message_id = ?').run(sent.id)
  const read = (await timeline('bob', room)).find((m) => m.id === sent.id)!
  expect(read.files.map((f) => f.name)).toEqual(['x.pdf', 'y.pdf'])
})
