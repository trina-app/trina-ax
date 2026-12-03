// Chunked uploads (tab 4 "큰 업로드"): create (target, size, sha256) -> PUT 8 MB chunks in any order, resumable
// -> complete (sha256 check, then through the policy function into place; a room target: into the room's own folder,
// rooms/files.ts). Chunks are written straight into one
// sparse part file at their offset (<data>/uploads/<id>.part), so nothing is buffered beyond one network read and
// completing needs no assembly. While chunks arrive in order the sha256 is computed on the way, so complete only
// hashes what came out of order. A session with no chunk yet is removed after an hour; an unfinished session is removed 24 hours after its last chunk (a laptop that slept
// overnight resumes where it stopped), and at the latest 7 days after it started (its part file holds disk room).
import { BY_PERSON } from '../files/own-upload'
import { isGuestUser } from '../credentials/guest-ai'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import type { UploadComplete, UploadSession, UploadTarget } from '@mycel/shared/api'
import { UPLOAD_CHUNK_SIZE } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { newId } from '../db'
import { HttpError, fail } from '../http/errors'
import { authorize } from '../policy/authorize'
import { badSegment } from '../policy/names'
import { assertStorageRoom } from '../system/storage'
import { planManageUrl } from '../system/limits'
import { fileError } from '../team-files/errors'
import { hashFile } from '../team-files/place'
import type { TeamFiles } from '../team-files/service'
import type { Attachments } from './attachments'
import { defaultChunkGate, type ChunkGate } from './chunk-gate'
import { diskStat } from '../system/disk-stat'
import { roomFilesOf } from '../rooms/files'
import { assertGuestUploadSize } from './guest-limit'
import { roomsOf } from '../rooms/service'
import { assertRoomUpload } from '../rooms/project-room'
import { personLocale } from '../files/media-text'
import { assertUploadType, typeProblemMessage, uploadTypeProblem } from './file-type'

/** The name an upload is kept under: a folder target's last segment, else the target's name. */
const targetName = (t: UploadTarget): string => (t.kind === 'path' ? t.path.slice(t.path.lastIndexOf('/') + 1) : t.name)

/** idle expiry: every accepted chunk moves expires_at to now + this */
export const SESSION_TTL_MS = 24 * 3600_000
/** A session that has not received a chunk yet lives this long: nothing of it could be resumed, and until it goes it
 * holds its whole size of team disk room and one of the person's MAX_OPEN_SESSIONS (a tab closed right after it
 * started, a file taken out as the session was made). The first chunk gives it the 24 hours. */
export const SESSION_EMPTY_TTL_MS = 3600_000
/** absolute cap from created_at: a trickling upload can't keep its reserved disk room forever */
export const SESSION_MAX_MS = 7 * 24 * 3600_000
export const MAX_OPEN_SESSIONS = 10
/** keep this much free disk beyond the upload itself */
export const DISK_MARGIN = 1024 * 1024 * 1024

interface Row { id: string; user_id: string; target: string; size: number; sha256: string; chunk_size: number; received: string; expires_at: string; created_at: string | null; result: string | null }

/** What happens with a finished transcribe upload (component C jobs, installed by routes/jobs.ts). `chatId`: the chat
 * the voice input is for (absent: a chat not created yet). */
export type TranscribeStarter = (userId: string, file: string, name: string, chatId?: string) => string

export class UploadSessions {
  /** running sha256 over the contiguous prefix of chunks (only kept in memory; a restart re-hashes at complete) */
  private hashes = new Map<string, { hash: crypto.Hash; next: number }>()
  /** complete() in progress: a retried complete (client timed out during the hash of a big file) joins it */
  private completing = new Map<string, Promise<UploadComplete>>()
  transcribe: TranscribeStarter | null = null
  /** refuses a transcribe upload before it starts (a confidential chat's recording that would go out) */
  transcribeCheck: ((userId: string, chatId?: string) => void) | null = null
  /** limits chunks read at once and refuses them while the server is short of memory (chunk-gate.ts) */
  gate: ChunkGate = defaultChunkGate()

  constructor(private ctx: AppContext, private files: TeamFiles, private attachments: Attachments) {
    fs.mkdirSync(this.dir(), { recursive: true, mode: 0o700 })
  }
  dir() { return path.join(this.ctx.config.dataDir, 'uploads') }
  part(id: string) { return path.join(this.dir(), `${id}.part`) }

  private row(userId: string, id: string): Row {
    const r = this.ctx.db.query('SELECT id, user_id, target, size, sha256, chunk_size, received, expires_at, created_at, result FROM upload_sessions WHERE id = ?').get(id) as Row | null
    if (!r || r.user_id !== userId) throw new HttpError('not_found')
    if (Date.parse(r.expires_at) < Date.now() && !r.result) {
      this.drop(id)
      // the words name the limit that ended it (QA TC-230: a 7-day upload was told "24 h" seconds after a chunk)
      const started = r.created_at ? Date.parse(r.created_at) : NaN
      fileError('gone', Number.isFinite(started) && Date.now() >= started + SESSION_MAX_MS ? 'expiredMax' : neverStarted(r, started) ? 'expiredEmpty' : 'expired')
    }
    return r
  }
  private toApi(r: Row): UploadSession {
    return { id: r.id, target: JSON.parse(r.target), size: r.size, sha256: r.sha256, chunkSize: r.chunk_size, chunkCount: chunkCount(r.size, r.chunk_size), received: JSON.parse(r.received), expiresAt: r.expires_at }
  }

  create(userId: string, target: UploadTarget, size: number, sha256: string): UploadSession {
    const db = this.ctx.db
    const open = (db.query('SELECT COUNT(*) AS n FROM upload_sessions WHERE user_id = ? AND result IS NULL AND expires_at > ?').get(userId, new Date().toISOString()) as { n: number }).n
    if (open >= MAX_OPEN_SESSIONS) fileError('rate_limited', 'tooManySessions')
    this.checkTarget(userId, target, sha256, size)
    let free = Infinity
    try { const s = diskStat(this.dir()); free = Number(s.bavail) * Number(s.bsize) } catch (e) { this.ctx.log.warn('free disk space unreadable', { err: e }) }
    // part files are sparse: what unfinished sessions will still write counts as used
    const reserved = (db.query('SELECT COALESCE(SUM(size), 0) AS n FROM upload_sessions WHERE result IS NULL AND expires_at > ?').get(new Date().toISOString()) as { n: number }).n
    // the team disk near full or over the plan's limit (system/storage.ts): 507 storage_full before anything is written.
    // The hard cap counts the open sessions too, or several at once could pass it.
    assertStorageRoom(size, reserved)
    // reason 'disk_full': a room's box tells it apart from the file-size refusal (web rooms/storageRefusal.tsx); on a small
    // hosted disk this 1 GB margin can come before the guard's reserve, so the plan's page goes with it as with a 507
    if (free < size + reserved + DISK_MARGIN) {
      const plans = planManageUrl()
      fileError('payload_too_large', 'diskFull', undefined, { reason: 'disk_full', ...(plans ? { manageUrl: plans } : {}) })
    }
    const id = newId()
    const fd = fs.openSync(this.part(id), fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600)
    try { fs.ftruncateSync(fd, size) } finally { fs.closeSync(fd) }
    const now = Date.now()
    // no chunk yet: an hour (SESSION_EMPTY_TTL_MS); each accepted chunk then moves it to 24 h from that chunk
    const expires = new Date(now + SESSION_EMPTY_TTL_MS).toISOString()
    db.query('INSERT INTO upload_sessions (id, user_id, target, size, sha256, chunk_size, received, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, userId, JSON.stringify(target), size, sha256, UPLOAD_CHUNK_SIZE, '[]', expires, new Date(now).toISOString())
    return this.get(userId, id)
  }

  /** Early checks (complete checks again: rules may change during a long upload). */
  private checkTarget(userId: string, t: UploadTarget, sha256: string, size?: number) {
    // a program or script by its name: refused before a byte is sent (uploads/file-type.ts; the content is checked at
    // complete)
    if (uploadTypeProblem(targetName(t), new Uint8Array(0)) === 'blocked_extension') {
      fail('validation', typeProblemMessage('blocked_extension', personLocale(this.ctx.db, userId)), { fields: { 'body.target': 'blocked_extension' } })
    }
    // a guest's own limit, whatever the target (uploads/guest-limit.ts; a room target checks it in its own words below):
    // refused before a byte is sent or any disk room is reserved
    if (t.kind !== 'room' && size !== undefined) assertGuestUploadSize(this.ctx.db, userId, size)
    if (t.kind === 'path') {
      const user = this.files.principal(userId)
      const r = authorize(this.files.fx, this.files.rules(), user, t.path, 'write', { mustExist: false })
      if (r.exists && (r.st!.isDirectory() || t.onExists === 'fail')) fileError('conflict', 'exists', { path: r.rel })
    } else if (t.kind === 'attachment') {
      this.attachments.assertUploadChat(userId, t.chatId, sha256, size)
      const bad = t.name.includes('/') ? 'names cannot contain "/"' : badSegment(t.name.normalize('NFC'))
      if (bad) fileError('validation', 'badName', { name: bad })
    } else if (t.kind === 'room') {
      // in the room now, a name that can be kept, at most 1 GB: refused here, before a byte is sent (rooms/files.ts)
      // the room as the person may use it now (rooms/service.ts: a DM closed since answers like one that is not there)
      roomsOf(this.ctx).get(userId, t.roomId)
      // a project's room: only someone who may add files to the project (rooms/project-room.ts)
      assertRoomUpload(this.ctx, userId, t.roomId, personLocale(this.ctx.db, userId))
      roomFilesOf(this.ctx).assertUpload(userId, t.roomId, t.name, size ?? 0)
    } else if (isGuestUser(this.ctx.db, userId)) {
      // a guest: no speech to text (a team cost outside the guest's own limit; POST /api/transcribe is off their list too)
      throw new HttpError('forbidden')
    } else if (!this.transcribe) {
      throw new HttpError('unavailable')
    } else {
      if (t.chatId) this.attachments.assertVoiceChat(userId, t.chatId)
      this.transcribeCheck?.(userId, t.chatId)
    }
  }

  get(userId: string, id: string): UploadSession { return this.toApi(this.row(userId, id)) }

  async putChunk(userId: string, id: string, n: number, body: AsyncIterable<Uint8Array>): Promise<{ received: number[] }> {
    const r = this.row(userId, id)
    if (r.result) return { received: JSON.parse(r.received) }
    if (this.completing.has(id)) fileError('conflict', 'completing')
    const count = chunkCount(r.size, r.chunk_size)
    if (!Number.isInteger(n) || n < 0 || n >= count) fileError('validation', 'chunkSize', { n: `chunk number must be 0..${count - 1}` })
    const already: number[] = JSON.parse(r.received)
    if (already.includes(n)) { for await (const _ of body) { /* drain */ } return { received: already } }
    const release = await this.gate.enter()
    try { return await this.writeChunk(id, n, count, r, body) } finally { release() }
  }

  private async writeChunk(id: string, n: number, count: number, r: Row, body: AsyncIterable<Uint8Array>): Promise<{ received: number[] }> {
    const expected = n === count - 1 ? r.size - n * r.chunk_size : r.chunk_size
    const offset = n * r.chunk_size
    const h = this.hashes.get(id) ?? (n === 0 ? { hash: crypto.createHash('sha256'), next: 0 } : null)
    const inOrder = h && h.next === n ? h.hash.copy() : null
    let fh: fs.promises.FileHandle
    try { fh = await fs.promises.open(this.part(id), fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW) } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      // the part file is gone (a restored DB brought the session back, the folder was cleaned): this session can
      // never finish; end it so the client starts a new one instead of retrying
      this.drop(id)
      fileError('gone', 'uploadLost')
    }
    let got = 0
    try {
      for await (const ch of body) {
        if (got + ch.byteLength > expected) fileError('validation', 'chunkSize', { body: `chunk ${n} must be ${expected} bytes` })
        let off = 0
        while (off < ch.byteLength) { const { bytesWritten } = await fh.write(ch, off, ch.byteLength - off, offset + got + off); off += bytesWritten }
        inOrder?.update(ch)
        got += ch.byteLength
      }
    } finally { await fh.close() }
    if (got !== expected) fileError('validation', 'chunkSize', { body: `chunk ${n} must be ${expected} bytes, got ${got}` })
    if (inOrder) this.hashes.set(id, { hash: inOrder, next: n + 1 })
    // read-modify-write in one synchronous transaction: concurrent chunk requests can't lose each other's updates.
    // An accepted chunk also moves the expiry (24 h idle, capped at 7 days from the start).
    const received = this.ctx.db.transaction(() => {
      const cur = this.ctx.db.query('SELECT received, created_at FROM upload_sessions WHERE id = ?').get(id) as { received: string; created_at: string | null } | null
      if (!cur) throw new HttpError('not_found')
      const set = new Set<number>(JSON.parse(cur.received))
      set.add(n)
      const list = [...set].sort((a, b) => a - b)
      const expires = expiry(Date.now(), cur.created_at ? Date.parse(cur.created_at) : NaN)
      this.ctx.db.query('UPDATE upload_sessions SET received = ?, expires_at = ? WHERE id = ?').run(JSON.stringify(list), expires, id)
      return list
    })()
    return { received }
  }

  async complete(userId: string, id: string): Promise<UploadComplete> {
    const r = this.row(userId, id)
    if (r.result) return JSON.parse(r.result)
    const running = this.completing.get(id)
    if (running) return running
    const p = this.finish(userId, r).finally(() => this.completing.delete(id))
    this.completing.set(id, p)
    return p
  }

  private async finish(userId: string, r: Row): Promise<UploadComplete> {
    const id = r.id
    // a guest's limit as it is now, before anything else is done with the file (lowered while it was on its way: nothing
    // of it is kept, and the session ends). A room target says it in the room's words, where the file is kept
    if ((JSON.parse(r.target) as UploadTarget).kind !== 'room') {
      try { assertGuestUploadSize(this.ctx.db, userId, r.size) } catch (e) { this.drop(id); throw e }
    }
    const count = chunkCount(r.size, r.chunk_size)
    const received = new Set<number>(JSON.parse(r.received))
    const missing: number[] = []
    for (let i = 0; i < count && missing.length < 50; i++) if (!received.has(i)) missing.push(i)
    if (missing.length) fileError('conflict', 'missingChunks', { missing: missing.join(',') })
    const h = this.hashes.get(id)
    const sha = h && h.next === count ? h.hash.digest('hex') : await hashFile(this.part(id), h ? { hash: h.hash, offset: h.next * r.chunk_size } : undefined)
    this.hashes.delete(id)
    if (sha !== r.sha256) {
      this.ctx.db.query("UPDATE upload_sessions SET received = '[]' WHERE id = ?").run(id)
      fileError('conflict', 'checksum', { sha256: sha })
    }
    const target = JSON.parse(r.target) as UploadTarget
    // the assembled file's type (uploads/file-type.ts, CASA 5.2.1): refused for good, nothing of it is kept
    try { assertUploadType(targetName(target), this.part(id), personLocale(this.ctx.db, userId), target.kind === 'transcribe' ? 'audio' : 'any') } catch (e) { this.drop(id); throw e }
    let result: UploadComplete
    if (target.kind === 'path') {
      const slash = target.path.lastIndexOf('/')
      // the same file at that name already (picked again after its first upload ended): kept, no "(2)"
      const entry = await this.files.placeUpload(userId, slash < 0 ? '' : target.path.slice(0, slash), target.path.slice(slash + 1), this.part(id), target.onExists, sha, { action: 'upload', detail: BY_PERSON }, { keepSame: true })
      result = { kind: 'path', entry }
    } else if (target.kind === 'attachment') {
      result = { kind: 'attachment', attachment: await this.attachments.create(userId, target.chatId, target.name, this.part(id), sha) }
    } else if (target.kind === 'room') {
      // checked again (create: in the room now); the part file is moved into the room's folder, never read whole
      try {
        roomsOf(this.ctx).get(userId, target.roomId)
        assertRoomUpload(this.ctx, userId, target.roomId, personLocale(this.ctx.db, userId))
        result = { kind: 'room', file: await roomFilesOf(this.ctx).create(userId, target.roomId, target.name, this.part(id), sha) }
      } catch (e) {
        // refused for good (the room left or closed meanwhile, a photo that cannot be read, its bytes taken away): this
        // session can never finish, so it ends here and its part file gives its disk room back at once
        if ((e instanceof HttpError && (e.code === 'not_found' || e.code === 'validation' || e.code === 'payload_too_large')) || !fs.existsSync(this.part(id))) this.drop(id)
        throw e
      }
    } else {
      if (!this.transcribe) throw new HttpError('unavailable')
      // checked again here: the chat may be gone or locked confidential during a long upload; refused, nothing of the
      // recording is kept
      try {
        if (target.chatId) this.attachments.assertVoiceChat(userId, target.chatId)
        result = { kind: 'transcribe', jobId: this.transcribe(userId, this.part(id), target.name, target.chatId) }
      } catch (e) { this.drop(id); throw e }
    }
    fs.rmSync(this.part(id), { force: true })
    this.ctx.db.query('UPDATE upload_sessions SET result = ? WHERE id = ?').run(JSON.stringify(result), id)
    return result
  }

  /** Drop an upload. An attachment's chip taken out while its file was being put in place, or just after (the person
   * never got its id): a file a shared chat put in its project folder goes to the trash once it is there
   * (TeamFileRefs.discard, which leaves anything sent, changed or attached elsewhere). */
  async cancel(userId: string, id: string) {
    const r = this.row(userId, id)
    const running = this.completing.get(id)
    const target = JSON.parse(r.target) as UploadTarget
    // a room file whose chip was taken out while it was put in place, or just after: the unsent upload is removed (a
    // sent one stays: discardUnsent only takes files not in a message)
    const dropRoomFile = (done: UploadComplete | null) => { if (target.kind === 'room' && done?.kind === 'room') roomFilesOf(this.ctx).discardUnsent(userId, target.roomId, [done.file.id]) }
    if (running) {
      if (target.kind !== 'attachment' && target.kind !== 'room') fileError('conflict', 'completing')
      const done = await running.catch(() => null)
      if (target.kind === 'room') { dropRoomFile(done); if (this.ctx.db.query('SELECT 1 FROM upload_sessions WHERE id = ?').get(id)) this.drop(id) }
      else this.attachments.discardSaved(userId, done?.kind === 'attachment' ? done.attachment : null)
      return
    }
    const done = r.result ? JSON.parse(r.result) as UploadComplete : null
    if (done?.kind === 'attachment') this.attachments.discardSaved(userId, done.attachment)
    dropRoomFile(done)
    this.drop(id)
  }
  /**
   * The folder sync's media (server/src/sync/service.ts): an upload of this person for exactly `teamPath` (target path,
   * onExists replace), every chunk there and its sha256 right, not completed. Its part file moves to a file of the
   * caller's (the caller places it with TeamFiles.writeIfUnchanged and removes it) and the session ends. Null when it is
   * not such an upload (nothing changes then).
   */
  async takeHeld(userId: string, id: string, teamPath: string): Promise<{ file: string; sha256: string; size: number } | null> {
    const r = this.ctx.db.query('SELECT id, user_id, target, size, sha256, chunk_size, received, expires_at, created_at, result FROM upload_sessions WHERE id = ? AND user_id = ?').get(id, userId) as Row | null
    if (!r || r.result || this.completing.has(id)) return null
    const t = JSON.parse(r.target) as UploadTarget
    if (t.kind !== 'path' || t.onExists !== 'replace' || t.path.normalize('NFC') !== teamPath.normalize('NFC')) return null
    const received = new Set<number>(JSON.parse(r.received))
    for (let i = 0; i < chunkCount(r.size, r.chunk_size); i++) if (!received.has(i)) return null
    const file = path.join(this.dir(), `${id}.held`)
    try { fs.renameSync(this.part(id), file) } catch { return null }
    this.hashes.delete(id)
    this.ctx.db.query('DELETE FROM upload_sessions WHERE id = ?').run(id)
    const sha = await hashFile(file).catch(() => null)
    if (sha !== r.sha256) { fs.rmSync(file, { force: true }); return null }
    return { file, sha256: sha, size: r.size }
  }

  private drop(id: string) {
    this.hashes.delete(id)
    fs.rmSync(this.part(id), { force: true })
    this.ctx.db.query('DELETE FROM upload_sessions WHERE id = ?').run(id)
  }

  /** Expired sessions (expires_at: 24 h after the last chunk, at most 7 days after the start) and orphan part files. */
  sweep(now = Date.now()): number {
    let n = 0
    for (const r of this.ctx.db.query('SELECT id FROM upload_sessions WHERE expires_at <= ?').all(new Date(now).toISOString()) as { id: string }[]) {
      if (this.completing.has(r.id)) continue
      this.drop(r.id); n++
    }
    try {
      for (const f of fs.readdirSync(this.dir())) {
        const id = f.replace(/\.part$/, '')
        if (f.endsWith('.part') && !this.ctx.db.query('SELECT 1 FROM upload_sessions WHERE id = ?').get(id)) { fs.rmSync(path.join(this.dir(), f), { force: true }); n++ }
      }
    } catch { /* folder missing */ }
    return n
  }
}

/** It ended within its first hour with no chunk: it never started (a session whose chunks were thrown away after a
 * checksum mismatch had started, and ends in the 24 hour words). */
const neverStarted = (r: Pick<Row, 'received' | 'expires_at'>, started: number) => r.received === '[]' && Number.isFinite(started) && Date.parse(r.expires_at) - started <= SESSION_EMPTY_TTL_MS

export const chunkCount = (size: number, chunk: number) => (size === 0 ? 0 : Math.ceil(size / chunk))

/** When a session with chunks last accepted at `now` expires: 24 h idle, never past 7 days from `createdAt` (a row
 * from before created_at was kept has no cap). */
export function expiry(now: number, createdAt: number): string {
  const cap = Number.isFinite(createdAt) ? createdAt + SESSION_MAX_MS : Infinity
  return new Date(Math.min(now + SESSION_TTL_MS, cap)).toISOString()
}
