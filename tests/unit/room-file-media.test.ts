// A video or audio file sent in a room, read by room_file the way read gives a team recording (chat/room-tools.ts
// readRoomMedia, files/service.ts readMedia; docs/decisions/20261129-room-media-guest-office.md): frames with their
// times and a transcript, bound to the room file through ToolCtx.sharedChild. The room checks stay those of every room
// file (a member now, the message visible and not deleted, not held by the safety check, the account on) and run again
// on every open of the read: at the start, after the media slot, before delivery and at the socket's drain. The
// converters are replaced at FileService's seams. Synthetic people only.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { makeCApp, jsonBody, type CApp, type Person } from '../lib/c-app'
import { TurnFiles } from '../../server/src/files/service'
import * as media from '../../server/src/files/media'
import { updateTeamSettings } from '../../server/src/admin/settings'
import { roomFilesOf } from '../../server/src/rooms/files'
import { audienceView } from '../../server/src/rooms/reader'
import { PROJECT_ROOM_TOOL_DESCRIPTIONS, readRoomFileFor, ROOM_TOOL_DESCRIPTIONS, type RoomFileArgs, type RoomFileReader } from '../../server/src/chat/room-tools'
import { RoomFileInput } from '@mycel/shared'
import type { McpContent } from '../../server/src/turns'
import type { ReadSource } from '../../server/src/chat/read-scope'

setDefaultTimeout(60_000)
let A: CApp
const F = () => A.ctx.files
const jpeg = (w = 1024, h = 576) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9])
const VIDEO: media.MediaInfo = { durationSec: 18, format: 'mov', video: { index: 0, codec: 'h264', width: 1920, height: 1080, fps: 30 }, audio: null, cover: false }
const cm = () => 'cm-' + crypto.randomUUID()
let roomId = ''
let n = 0
/** what happens inside the read's first frame (a test changes the room there) */
let duringFrame: () => void = () => {}
const spies: { mockRestore(): void }[] = []

async function sendFile(user: Person, room: string, name: string): Promise<{ id: string; message: string; bytes: Buffer }> {
  const bytes = Buffer.from(`fake recording ${++n}`)
  const src = path.join(A.data, `upload-${crypto.randomUUID()}`)
  fs.writeFileSync(src, bytes)
  const f = await roomFilesOf(A.ctx).create(user, room, name, src, createHash('sha256').update(bytes).digest('hex'))
  const m = await A.json(`/api/rooms/${room}/messages`, { as: user, ...jsonBody({ body: name, clientMessageId: cm(), mentions: [], fileIds: [f.id] }) })
  expect(m.status, JSON.stringify(m.body)).toBe(201)
  return { id: f.id, message: m.body.id, bytes }
}

beforeAll(async () => {
  A = await makeCApp('room-file-media')
  A.ctx.db.query("UPDATE users SET locale = 'en'").run()
  F().backgroundTranscripts = false
  const r = await A.json('/api/rooms', { as: 'alice', ...jsonBody({ kind: 'group', userIds: ['bob', 'carol'], name: 'media check' }) })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  roomId = r.body.id
})
afterAll(async () => { await A?.close() })
beforeEach(() => {
  duringFrame = () => {}
  updateTeamSettings(A.ctx.db, { aiVision: true })
  spies.push(
    spyOn(F(), 'mediaTools').mockReturnValue({ ffmpeg: '/fake/ffmpeg', ffprobe: '/fake/ffprobe' }),
    spyOn(F(), 'mediaProbe').mockImplementation(async () => structuredClone(VIDEO)),
    spyOn(F(), 'mediaDuration').mockResolvedValue(null),
    spyOn(F(), 'mediaFrame').mockImplementation(async () => { duringFrame(); return jpeg() }),
  )
})
afterEach(() => { for (const s of spies.splice(0)) s.mockRestore(); A.ctx.db.query('DELETE FROM safe_ops_artifacts').run() })

function reader(user: Person, o: Partial<RoomFileReader> = {}, seen: ReadSource[] = []): RoomFileReader {
  const files = new TurnFiles()
  const turnId = A.turn(user, A.chat(user))
  return {
    ctx: A.ctx, userId: user, timeZone: 'UTC', signal: new AbortController().signal,
    toolCtx: () => ({ user: A.ctx.files.principal(user), turnId, files }),
    seen: (s) => { seen.push(s) }, canSave: true, pdfPages: true, media: true, ...o,
  }
}
const read = (r: RoomFileReader, a: Omit<RoomFileArgs, 'room'>) => readRoomFileFor(r, { room: roomId, ...a }, () => {})
const images = (out: { content: McpContent[] }) => out.content.filter((c) => c.type === 'image')
const texts = (out: { content: McpContent[] }) => out.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n')

describe('room_file reads a recording', () => {
  test('the tool contract: time, frames and transcript in a chat turn; the descriptions no longer say it cannot', () => {
    for (const k of ['time', 'frames', 'transcript']) expect(Object.keys(RoomFileInput.shape)).toContain(k)
    for (const d of [ROOM_TOOL_DESCRIPTIONS.room_file, PROJECT_ROOM_TOOL_DESCRIPTIONS.room_file]) {
      expect(d).not.toContain('Video and audio cannot be read here')
      expect(d).toContain('Video and audio as read gives them')
    }
  })

  test('a member gets its frames as read gives them; the room joins the read scope; no inner path, no name in the audit line', async () => {
    const f = await sendFile('bob', roomId, 'site walk.mp4')
    const seen: ReadSource[] = []
    const out = await read(reader('alice', {}, seen), { file: f.id, frames: 2, transcript: false })
    expect(out.isError ?? false, texts(out)).toBe(false)
    expect(images(out)).toHaveLength(2)
    const t = texts(out)
    expect(t).toContain('<room_file name="site walk.mp4">')
    expect(t).toContain('--- frame')
    expect(t).not.toContain('.system/')
    expect(seen).toEqual([{ type: 'room', id: roomId, fromSeq: expect.any(Number) }])
    expect(out.summary.startsWith('room_file -> ')).toBe(true)
    expect(out.summary).not.toContain('site walk')
    expect(out.summary).not.toContain('.system/')
    // checked again at the socket's drain
    expect(typeof out.beforeDelivery).toBe('function')
    expect(() => out.beforeDelivery!()).not.toThrow()
  })

  test('not a member, a deleted message, a held file: the same refusals as any room file, nothing converted', async () => {
    const f = await sendFile('bob', roomId, 'outsider.mp4')
    const outsider = await read(reader('dana'), { file: f.id })
    expect(texts(outsider)).toContain('No room')
    const gone = await sendFile('bob', roomId, 'gone.mp4')
    expect((await A.req(`/api/rooms/${roomId}/messages/${gone.message}`, { as: 'bob', method: 'DELETE' })).status).toBe(204)
    expect(texts(await read(reader('alice'), { file: gone.id }))).toContain(`No file "${gone.id}" in that room that the user can see`)
    const held = await sendFile('bob', roomId, 'held.mp4')
    F().quarantine.add(held.bytes, 'image')
    const out = await read(reader('alice'), { file: held.id })
    expect(out.isError).toBe(true)
    expect(texts(out)).toContain("This file is held by the team's safety check, so it cannot be read here.")
    expect(F().mediaProbe).not.toHaveBeenCalled()
  })

  test('taken out of the room, the message deleted or the account disabled while the frames are made: nothing goes', async () => {
    const changes: [string, () => unknown, () => void][] = [
      ['left the room', () => A.ctx.db.query("DELETE FROM room_members WHERE room_id = ? AND user_id = 'carol'").run(roomId), () => { A.ctx.db.query("INSERT INTO room_members (room_id, user_id, joined_at, last_read_seq, visible_from_seq) VALUES (?, 'carol', '2026-01-01T00:00:00.000Z', 0, 0)").run(roomId) }],
      ['account disabled', () => A.ctx.db.query("UPDATE users SET status = 'disabled' WHERE id = 'carol'").run(), () => { A.ctx.db.query("UPDATE users SET status = 'active' WHERE id = 'carol'").run() }],
    ]
    for (const [why, change, undo] of changes) {
      const f = await sendFile('bob', roomId, `during-${why.replace(/ /g, '-')}.mp4`)
      duringFrame = () => { change() }
      try {
        const out = await read(reader('carol'), { file: f.id, frames: 1, transcript: false })
        expect(out.isError, why).toBe(true)
        expect(texts(out), why).toContain('Access changed during the call. Please retry.')
        expect(images(out), why).toEqual([])
      } finally { duringFrame = () => {}; undo() }
    }
    const f = await sendFile('bob', roomId, 'deleted-during.mp4')
    duringFrame = () => { A.ctx.db.query('UPDATE room_messages SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), f.message) }
    const out = await read(reader('carol'), { file: f.id, frames: 1, transcript: false })
    expect(texts(out)).toContain('Access changed during the call. Please retry.')
    expect(images(out)).toEqual([])
  })

  test('left the room after the read: the result waiting at the socket is dropped', async () => {
    const f = await sendFile('bob', roomId, 'drain.mp4')
    const out = await read(reader('carol'), { file: f.id, frames: 1, transcript: false })
    expect(images(out)).toHaveLength(1)
    A.ctx.db.query("DELETE FROM room_members WHERE room_id = ? AND user_id = 'carol'").run(roomId)
    try { expect(() => out.beforeDelivery!()).toThrow() } finally {
      A.ctx.db.query("INSERT INTO room_members (room_id, user_id, joined_at, last_read_seq, visible_from_seq) VALUES (?, 'carol', '2026-01-01T00:00:00.000Z', 0, 0)").run(roomId)
    }
  })

  test("the AI-app connector keeps only the name; media arguments on a file that is not a recording are refused", async () => {
    const f = await sendFile('bob', roomId, 'connector.m4a')
    const out = await read(reader('alice', { media: false }), { file: f.id })
    expect(texts(out)).toContain('only its name is known')
    expect(F().mediaProbe).not.toHaveBeenCalled()
    const src = path.join(A.data, `upload-${crypto.randomUUID()}`)
    fs.writeFileSync(src, '# notes\n')
    const doc = await roomFilesOf(A.ctx).create('bob', roomId, 'notes.md', src, createHash('sha256').update('# notes\n').digest('hex'))
    const m = await A.json(`/api/rooms/${roomId}/messages`, { as: 'bob', ...jsonBody({ body: 'notes', clientMessageId: cm(), mentions: [], fileIds: [doc.id] }) })
    expect(m.status).toBe(201)
    const bad = await read(reader('alice'), { file: doc.id, frames: 2 })
    expect(bad.isError).toBe(true)
    expect(texts(bad)).toContain('only for video and audio files')
  })

  test('a shared AI chat: a recording one of its people cannot see in the room is not read, nothing converted', async () => {
    const shared = (ids: Person[]) => ({ only: roomId, audience: audienceView(A.ctx.db, roomId, ids), audienceIds: ids })
    // someone here who is not in the room
    const f = await sendFile('bob', roomId, 'audience-outsider.mp4')
    const missing = await read(reader('alice', shared(['alice', 'dana'])), { file: f.id })
    expect(images(missing)).toEqual([])
    expect(texts(missing)).toContain('Not everyone who sees this chat')
    // someone here who is in the room but sees it only from a later message on
    const g = await sendFile('bob', roomId, 'audience-before.mp4')
    const seq = (A.ctx.db.query('SELECT seq FROM room_messages WHERE id = ?').get(g.message) as { seq: number }).seq
    A.ctx.db.query("UPDATE room_members SET history_from_seq = ? WHERE room_id = ? AND user_id = 'carol'").run(seq + 1, roomId)
    try {
      const before = await read(reader('alice', shared(['alice', 'carol'])), { file: g.id })
      expect(images(before)).toEqual([])
      expect(texts(before)).toContain(`No file "${g.id}" in that room`)
      expect(F().mediaProbe).not.toHaveBeenCalled()
    } finally { A.ctx.db.query("UPDATE room_members SET history_from_seq = NULL WHERE room_id = ? AND user_id = 'carol'").run(roomId) }
    // one of them taken out of the room while the frames are made: nothing goes
    const h = await sendFile('bob', roomId, 'audience-leaves.mp4')
    duringFrame = () => { A.ctx.db.query("DELETE FROM room_members WHERE room_id = ? AND user_id = 'carol'").run(roomId) }
    try {
      const out = await read(reader('alice', shared(['alice', 'carol'])), { file: h.id, frames: 1, transcript: false })
      expect(out.isError).toBe(true)
      expect(texts(out)).toContain('Access changed during the call. Please retry.')
      expect(images(out)).toEqual([])
    } finally {
      duringFrame = () => {}
      A.ctx.db.query("INSERT INTO room_members (room_id, user_id, joined_at, last_read_seq, visible_from_seq) VALUES (?, 'carol', '2026-01-01T00:00:00.000Z', 0, 0)").run(roomId)
    }
  })

  test('the bytes changed or the file put on the safety hold while the frames are made: nothing goes', async () => {
    const changed = await sendFile('bob', roomId, 'changed-during.mp4')
    const abs = roomFilesOf(A.ctx).open('bob', roomId, changed.id, false).abs
    duringFrame = () => { fs.writeFileSync(abs, 'other bytes, written while the read runs') }
    try {
      const out = await read(reader('carol'), { file: changed.id, frames: 1, transcript: false })
      expect(out.isError).toBe(true)
      expect(texts(out)).toContain('Access changed during the call. Please retry.')
      expect(images(out)).toEqual([])
    } finally { duringFrame = () => {} }
    const held = await sendFile('bob', roomId, 'held-during.mp4')
    duringFrame = () => { F().quarantine.add(held.bytes, 'image') }
    try {
      const out = await read(reader('carol'), { file: held.id, frames: 1, transcript: false })
      expect(out.isError).toBe(true)
      expect(texts(out)).toContain('Access changed during the call. Please retry.')
      expect(images(out)).toEqual([])
    } finally { duringFrame = () => {} }
  })
})
