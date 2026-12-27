// A video sent in a room gets a light play copy (rooms/files.ts queuePlayCopy, files/play-copy.ts,
// docs/decisions/20261227-video-play-copy.md): H.264 with its index first and no metadata, a poster as its thumbnail.
// The room's inline read plays the copy, download=1 is always the original, the checks are the original's, and every
// delete takes the copy with it. Real ffmpeg (with libx264 and libx265) where it is installed; skipped where not.
// Synthetic people only.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { makeCApp, jsonBody, type CApp, type Person } from '../lib/c-app'
import { roomFilesOf } from '../../server/src/rooms/files'
import { encodeArgs, playFilter } from '../../server/src/files/play-copy'

setDefaultTimeout(120_000)

const ffmpeg = Bun.which('ffmpeg'), ffprobe = Bun.which('ffprobe')
const encoders = ffmpeg ? spawnSync(ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout ?? '' : ''
const canConvert = !!ffprobe && /libx264/.test(encoders) && /libx265/.test(encoders)

let A: CApp
let roomId = ''
let sample: Buffer = Buffer.alloc(0)
const cm = () => 'cm-' + crypto.randomUUID()
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const files = () => roomFilesOf(A.ctx)
const roomDir = () => path.join(files().root(), roomId)

/** an iPhone-like recording, small: HEVC at a high bitrate, 60 fps, sound, a place in its metadata, the index at the end */
function makeSample(dir: string): Buffer {
  const out = path.join(dir, 'sample.mov')
  const r = spawnSync(ffmpeg!, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=360x780:rate=60', '-f', 'lavfi', '-i', 'sine=frequency=440',
    '-t', '1', '-c:v', 'libx265', '-tag:v', 'hvc1', '-x265-params', 'log-level=error', '-b:v', '8M', '-c:a', 'aac',
    '-metadata', 'location=+37.5665+126.9780/', out], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stderr)
  return fs.readFileSync(out)
}

/** a video already lighter than its H.264 copy would be (a very low bitrate): no copy is kept */
function makeLight(dir: string, codec: 'libx264' | 'libx265'): Buffer {
  const out = path.join(dir, `light-${codec}.mp4`)
  const r = spawnSync(ffmpeg!, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=15', '-t', '1', '-c:v', codec,
    ...(codec === 'libx265' ? ['-tag:v', 'hvc1', '-x265-params', 'log-level=error'] : []), '-b:v', '20k', out], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stderr)
  return fs.readFileSync(out)
}

async function send(user: Person, name: string, bytes: Buffer, o: { message?: boolean } = {}): Promise<{ id: string; message?: string }> {
  const src = path.join(A.data, `upload-${crypto.randomUUID()}`)
  fs.writeFileSync(src, bytes)
  const f = await files().create(user, roomId, name, src, sha(bytes))
  await files().playsDone()
  if (o.message === false) return { id: f.id }
  const m = await A.json(`/api/rooms/${roomId}/messages`, { as: user, ...jsonBody({ body: name, clientMessageId: cm(), mentions: [], fileIds: [f.id] }) })
  expect(m.status, JSON.stringify(m.body)).toBe(201)
  return { id: f.id, message: m.body.id }
}
const get = (user: Person, id: string, q = '', headers: Record<string, string> = {}) => A.req(`/api/rooms/${roomId}/files/${id}${q}`, { as: user, headers })
const row = (id: string) => A.ctx.db.query('SELECT * FROM room_files WHERE id = ?').get(id) as { play_size: number | null; thumb: number; width: number | null; height: number | null; size: number }
const tags = (file: string) => spawnSync(ffprobe!, ['-v', 'error', '-show_entries', 'format_tags:stream=codec_name,profile,width,height,avg_frame_rate', '-of', 'json', file], { encoding: 'utf8' }).stdout

beforeAll(async () => {
  A = await makeCApp('room-video-play-copy')
  files().playCopies = true
  const r = await A.json('/api/rooms', { as: 'alice', ...jsonBody({ kind: 'group', userIds: ['bob', 'carol'], name: 'video check' }) })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  roomId = r.body.id
  if (canConvert) sample = makeSample(A.data)
})
afterAll(async () => { await A?.close() })

describe('the play copy, without ffmpeg', () => {
  test('migration 713 adds room_files.play_size (additive, NULL by default)', () => {
    const col = (A.ctx.db.query('PRAGMA table_info(room_files)').all() as { name: string; dflt_value: unknown; notnull: number }[]).find((c) => c.name === 'play_size')
    expect(col).toBeDefined()
    expect(col!.notnull).toBe(0)
    expect(col!.dflt_value).toBeNull()
  })

  test('the encode: H.264 High + AAC, index first, no metadata, the long side and the frame rate capped', () => {
    const a = encodeArgs('in.mov', 0, 1, 59.94)
    for (const w of ['libx264', 'high', '23', '+faststart', 'aac']) expect(a).toContain(w)
    expect(a.join(' ')).toContain('-map_metadata -1')
    expect(a.slice(0, a.indexOf('-i')).join(' ')).toContain('-codec_whitelist')
    expect(playFilter(59.94)).toContain('fps=30')
    expect(playFilter(30)).not.toContain('fps=')
    expect(playFilter(null)).toContain('min(1920,iw)')
    expect(encodeArgs('in.mov', 0, null, 30)).toContain('-an')
  })

  test('no ffmpeg (an office Mac without it): the original alone, played as before', async () => {
    const spy = spyOn(files(), 'playTools').mockReturnValue(null)
    try {
      const bytes = canConvert ? sample : Buffer.from('not really a video')
      const f = await send('alice', 'clip.mov', bytes)
      expect(row(f.id).play_size).toBeNull()
      expect(fs.existsSync(path.join(roomDir(), `${f.id}.play.mp4`))).toBe(false)
      const r = await get('bob', f.id)
      expect(r.status).toBe(200)
      expect(sha(new Uint8Array(await r.arrayBuffer()))).toBe(sha(bytes))
    } finally { spy.mockRestore() }
  })

  test('a file ffmpeg cannot read: no copy, no poster, the original', async () => {
    const bytes = Buffer.from('fake recording, not a movie at all')
    const f = await send('alice', 'broken.mp4', bytes)
    expect(row(f.id).play_size).toBeNull()
    expect(row(f.id).thumb).toBe(0)
    expect(fs.readdirSync(roomDir()).filter((n) => n.startsWith(f.id))).toEqual([f.id])
    const r = await get('bob', f.id)
    expect(sha(new Uint8Array(await r.arrayBuffer()))).toBe(sha(bytes))
  })
})

describe.skipIf(!canConvert)('the play copy, with ffmpeg', () => {
  let id = ''
  let message = ''
  test('a moov-at-end HEVC recording: a smaller H.264 copy with its index first and no place, a poster, its size', async () => {
    expect(sample.indexOf('moov')).toBeGreaterThan(sample.indexOf('mdat'))
    const f = await send('alice', 'IMG_0001.MOV', sample)
    id = f.id; message = f.message!
    const r = row(id)
    expect(r.size).toBe(sample.length)
    expect(r.play_size).toBeGreaterThan(0)
    expect(r.play_size!).toBeLessThan(sample.length * 0.9)
    expect(r.thumb).toBe(1)
    expect([r.width, r.height]).toEqual([360, 780])
    const copy = path.join(roomDir(), `${id}.play.mp4`)
    expect(fs.statSync(copy).size).toBe(r.play_size!)
    expect(fs.statSync(copy).mode & 0o777).toBe(0o600)
    const bytes = fs.readFileSync(copy)
    expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'))
    const info = JSON.parse(tags(copy))
    expect(info.streams.map((s: { codec_name: string }) => s.codec_name).sort()).toEqual(['aac', 'h264'])
    expect(info.streams.find((s: { codec_name: string }) => s.codec_name === 'h264').profile).toBe('High')
    expect(info.streams.find((s: { codec_name: string }) => s.codec_name === 'h264').avg_frame_rate).toBe('30/1')
    expect(JSON.stringify(info.format?.tags ?? {})).not.toContain('location')
    expect(tags(path.join(roomDir(), id))).toContain('location')
    // nothing left behind in the work folder or as a half copy
    expect(fs.readdirSync(roomDir()).filter((n) => n.endsWith('.moving'))).toEqual([])
    expect(fs.readdirSync(path.join(A.ctx.config.dataDir, 'work')).filter((n) => n.includes('-conv-') || n.startsWith('vid-'))).toEqual([])
  })

  test('inline plays the copy (video/mp4, Range from it); download=1 is the original; thumb=1 the poster', async () => {
    const copy = fs.readFileSync(path.join(roomDir(), `${id}.play.mp4`))
    const inline = await get('bob', id)
    expect(inline.status).toBe(200)
    expect(inline.headers.get('content-type')).toContain('video/mp4')
    expect(sha(new Uint8Array(await inline.arrayBuffer()))).toBe(sha(copy))
    const part = await get('bob', id, '', { range: 'bytes=0-99' })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe(`bytes 0-99/${copy.length}`)
    expect(Buffer.from(await part.arrayBuffer()).equals(copy.subarray(0, 100))).toBe(true)
    const etag = inline.headers.get('etag')
    const dl = await get('bob', id, '?download=1')
    expect(dl.status).toBe(200)
    expect(dl.headers.get('content-disposition')).toContain('attachment')
    expect(sha(new Uint8Array(await dl.arrayBuffer()))).toBe(sha(sample))
    expect(dl.headers.get('etag')).not.toBe(etag)
    const thumb = await get('bob', id, '?thumb=1')
    expect(thumb.status).toBe(200)
    const jpg = Buffer.from(await thumb.arrayBuffer())
    expect([jpg[0], jpg[1], jpg[2]]).toEqual([0xff, 0xd8, 0xff])
  })

  test('the same checks as the original: not in the room, taken out, an unsent upload of someone else all 404', async () => {
    for (const q of ['', '?download=1', '?thumb=1']) expect((await get('dana', id, q)).status).toBe(404)
    A.ctx.db.query("DELETE FROM room_members WHERE room_id = ? AND user_id = 'carol'").run(roomId)
    try {
      expect((await get('carol', id)).status).toBe(404)
    } finally {
      A.ctx.db.query("INSERT INTO room_members (room_id, user_id, joined_at, last_read_seq, visible_from_seq) VALUES (?, 'carol', '2026-01-01T00:00:00.000Z', 0, 0)").run(roomId)
    }
    const unsent = await send('bob', 'mine.mov', sample, { message: false })
    expect(row(unsent.id).play_size).toBeGreaterThan(0)
    expect((await get('alice', unsent.id)).status).toBe(404)
    expect((await get('bob', unsent.id)).status).toBe(200)
  })

  test('deleting the message deletes the copy and the poster with the original', async () => {
    expect(fs.readdirSync(roomDir()).filter((n) => n.startsWith(id)).sort()).toEqual([id, `${id}.play.mp4`, `${id}.thumb.jpg`])
    expect((await A.req(`/api/rooms/${roomId}/messages/${message}`, { as: 'alice', method: 'DELETE' })).status).toBe(204)
    expect(fs.readdirSync(roomDir()).filter((n) => n.startsWith(id))).toEqual([])
    expect((await get('bob', id)).status).toBe(404)
  })

  test('a row deleted while its copy is made: nothing is left on disk', async () => {
    const src = path.join(A.data, `upload-${crypto.randomUUID()}`)
    fs.writeFileSync(src, sample)
    const f = await files().create('alice', roomId, 'gone.mov', src, sha(sample))
    files().discardUnsent('alice', roomId, [f.id])
    await files().playsDone()
    expect(fs.readdirSync(roomDir()).filter((n) => n.startsWith(f.id))).toEqual([])
  })

  test('no copy worth keeping: an H.264 original keeps the poster; any other codec gets none (the browser may not decode it, the frame must become its chip)', async () => {
    const h264 = await send('alice', 'light.mp4', makeLight(A.data, 'libx264'))
    expect(row(h264.id).play_size).toBeNull()
    expect(row(h264.id).thumb).toBe(1)
    const hevc = await send('alice', 'light-hevc.mp4', makeLight(A.data, 'libx265'))
    expect(row(hevc.id).play_size).toBeNull()
    expect(row(hevc.id).thumb).toBe(0)
    expect(fs.readdirSync(roomDir()).filter((n) => n.startsWith(hevc.id))).toEqual([hevc.id])
  })

  test('too little free disk for a conversion (three times the video and a margin): nothing is made', async () => {
    const room = files() as unknown as { playRoom: (workBase: string, size: number) => boolean }
    const workBase = path.join(A.ctx.config.dataDir, 'work')
    expect(room.playRoom(workBase, sample.length)).toBe(true)
    expect(room.playRoom(workBase, Number.MAX_SAFE_INTEGER / 4)).toBe(false)
    const spy = spyOn(room, 'playRoom').mockReturnValue(false)
    try {
      const f = await send('alice', 'full-disk.mov', sample)
      expect(row(f.id).play_size).toBeNull()
      expect(row(f.id).thumb).toBe(0)
      expect(fs.readdirSync(roomDir()).filter((n) => n.startsWith(f.id))).toEqual([f.id])
    } finally { spy.mockRestore() }
  })

  test('the start check keeps a copy with its row and sets aside one without', async () => {
    const kept = await send('alice', 'kept.mov', sample)
    fs.writeFileSync(path.join(roomDir(), `${crypto.randomUUID()}.play.mp4`), 'stray')
    fs.writeFileSync(path.join(roomDir(), `${kept.id}.play.mp4.moving`), 'half')
    const out = files().reconcile()
    expect(out.orphansMoved).toBe(1)
    expect(fs.existsSync(path.join(roomDir(), `${kept.id}.play.mp4`))).toBe(true)
    expect(fs.existsSync(path.join(roomDir(), `${kept.id}.play.mp4.moving`))).toBe(false)
  })
})
