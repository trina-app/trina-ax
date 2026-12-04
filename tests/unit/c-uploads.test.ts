// Component C: chunked upload sessions (8 MB chunks, resumable, sha256-checked) and chat attachments.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { UPLOAD_CHUNK_SIZE, uuidv7 } from '@mycel/shared/api'
import { componentC } from '../../server/src/team-files/component'
import { imageSize } from '../../server/src/uploads/image'
import { MAX_OPEN_SESSIONS, SESSION_MAX_MS, SESSION_TTL_MS } from '../../server/src/uploads/sessions'
import { JOBS_PER_USER } from '../../server/src/jobs/service'
import { jsonBody, makeCApp, sha256hex, type CApp } from '../lib/c-app'
import { which } from '../../server/src/config'
import { Plan, setPlanForTests } from '../../server/src/system/limits'

// the app setup (database, migrations, team folder, server) takes seconds on a busy machine: room for it and the cases
setDefaultTimeout(30_000)

let A: CApp
beforeAll(async () => { A = await makeCApp('c-uploads') })
afterAll(async () => { await A.close() })

const MB = 1024 * 1024
const blob = (n: number, seed = 1) => { const b = new Uint8Array(n); let x = seed; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; b[i] = x & 255 } return b }
const put = (id: string, n: number, data: Uint8Array, as: 'alice' | 'bob' = 'alice') => A.json(`/api/upload-sessions/${id}/chunks/${n}`, { method: 'PUT', body: new Uint8Array(data), headers: { 'content-type': 'application/octet-stream' }, as })
const create = (target: unknown, data: Uint8Array, as: 'alice' | 'bob' = 'alice') => A.json('/api/upload-sessions', { ...jsonBody({ target, size: data.length, sha256: sha256hex(data) }), as })
const chunk = (d: Uint8Array, n: number) => d.subarray(n * UPLOAD_CHUNK_SIZE, (n + 1) * UPLOAD_CHUNK_SIZE)

describe('the size the sender read (WebKit bug 319985: a file can go out with no bytes)', () => {
  const form = (fields: Record<string, string>, bytes: number, name = 'a.pdf') => {
    const fd = new FormData()
    for (const [k, v] of Object.entries(fields)) fd.set(k, v)
    fd.set('file', new File([new Uint8Array(bytes).fill(7)], name))
    return fd
  }
  const send = (url: string, fd: FormData) => A.json(url, { method: 'POST', body: fd, as: 'alice' })
  const inFolder = (name: string) => path.join(A.team, 'shared', name)

  test('a team file: refused before it takes a name, in the person\'s words', async () => {
    const r = await send('/api/files/upload', form({ folder: 'shared', name: 'lost.pdf', onExists: 'rename', size: '1000' }, 0))
    expect(r.status).toBe(400)
    expect(r.body.error).toMatchObject({ code: 'validation', fields: { 'body.file': 'expected 1000 bytes, got 0' } })
    expect(fs.existsSync(inFolder('lost.pdf'))).toBe(false)
  })

  test('a file that is there is not replaced by a part that came empty', async () => {
    expect((await send('/api/files/upload', form({ folder: 'shared', name: 'keep.pdf', onExists: 'rename' }, 100))).status).toBe(201)
    expect((await send('/api/files/upload', form({ folder: 'shared', name: 'keep.pdf', onExists: 'replace', size: '100' }, 0))).status).toBe(400)
    expect(fs.statSync(inFolder('keep.pdf')).size).toBe(100)
  })

  test('a name the system keeps (_FILES.md) is refused for an upload, and nothing is stored (QA 12-03 #28)', async () => {
    const r = await send('/api/files/upload', form({ folder: 'shared', name: '_FILES.md', onExists: 'rename', size: '10' }, 10, '_FILES.md'))
    expect(r.status).toBe(400)
    expect(fs.existsSync(inFolder('_FILES.md'))).toBe(false)
  })

  test('a chat attachment: refused, and nothing is stored', async () => {
    const chatId = A.chat('alice')
    const r = await send('/api/uploads', form({ chatId, name: 'lost.pdf', size: '1000' }, 10))
    expect(r.status).toBe(400)
    expect(r.body.error.code).toBe('validation')
    expect(fs.existsSync(path.join(A.team, 'users', 'alice', '.attachments', chatId))).toBe(false)
  })

  test('a whole file passes, an empty file too, and a sender that names no size as before', async () => {
    const chatId = A.chat('alice')
    expect((await send('/api/uploads', form({ chatId, name: 'ok.pdf', size: '100' }, 100))).body).toMatchObject({ size: 100 })
    expect((await send('/api/uploads', form({ chatId, name: 'old.pdf' }, 100))).body).toMatchObject({ size: 100 })
    expect((await send('/api/files/upload', form({ folder: 'shared', name: '.gitkeep', onExists: 'rename', size: '0' }, 0, '.gitkeep'))).body).toMatchObject({ size: 0 })
    expect((await send('/api/files/upload', form({ folder: 'shared', name: 'old.pdf', onExists: 'rename' }, 0))).body).toMatchObject({ size: 0 })
  })

  test.each([['many'], [''], [' 10 '], ['1e1'], ['0xA'], ['10.0'], ['-0'], ['-10'], ['+10']])('a size that is not plain digits is a bad field: %j', async (size) => {
    const r = await send('/api/files/upload', form({ folder: 'shared', name: 'bad.pdf', onExists: 'rename', size }, 10))
    expect(r.status).toBe(400)
    expect(r.body.error).toMatchObject({ code: 'validation', fields: { 'body.size': expect.any(String) } })
    expect(fs.existsSync(inFolder('bad.pdf'))).toBe(false)
  })

  test('digits with a leading zero are the same size, and a number too long for a file is simply another size', async () => {
    expect((await send('/api/files/upload', form({ folder: 'shared', name: 'zeros.pdf', onExists: 'rename', size: '0010' }, 10))).status).toBe(201)
    const r = await send('/api/files/upload', form({ folder: 'shared', name: 'long.pdf', onExists: 'rename', size: '99999999999999999999' }, 10))
    expect(r.status).toBe(400)
    expect(fs.existsSync(inFolder('long.pdf'))).toBe(false)
  })
})

describe('upload sessions', () => {
  // web/src/lib/folderUpload.ts depends on these answers
  test('a folder upload: folders one level at a time, a target with subfolders, the access check for each file', async () => {
    const mkdir = (p: string) => A.json('/api/files/mkdir', { ...jsonBody({ path: p }), as: 'alice' })
    expect((await mkdir('shared/up/raw')).status).toBe(404)
    expect((await mkdir('shared/up')).status).toBe(201)
    expect((await mkdir('shared/up/raw')).status).toBe(201)
    expect((await mkdir('shared/up')).status).toBe(409)
    const data = blob(UPLOAD_CHUNK_SIZE + 10)
    const target = { kind: 'path', path: 'shared/up/raw/a.bin', onExists: 'rename' }
    const s = await create(target, data)
    expect(s.status).toBe(201)
    await put(s.body.id, 0, chunk(data, 0))
    await put(s.body.id, 1, chunk(data, 1))
    expect((await A.json(`/api/upload-sessions/${s.body.id}/complete`, { method: 'POST', as: 'alice' })).body.entry.path).toBe('shared/up/raw/a.bin')
    // another file of that name gets a new one (the same file again is kept: c-uploads-same.test.ts)
    const other = blob(UPLOAD_CHUNK_SIZE + 10, 2)
    const again = await create(target, other)
    await put(again.body.id, 0, chunk(other, 0))
    await put(again.body.id, 1, chunk(other, 1))
    expect((await A.json(`/api/upload-sessions/${again.body.id}/complete`, { method: 'POST', as: 'alice' })).body.entry.path).not.toBe('shared/up/raw/a.bin')
    // no write access: the same answer for a folder and for a file below it, chunked or small
    const denied = (await mkdir('groups/finance/up')).status
    expect(denied).toBeGreaterThanOrEqual(403)
    expect(denied).toBeLessThanOrEqual(404)
    expect((await create({ kind: 'path', path: 'groups/finance/a.bin', onExists: 'rename' }, data)).status).toBe(denied)
  })

  test('out-of-order chunks, resume from GET, re-sent chunk is a no-op, complete places the file', async () => {
    const data = blob(2 * UPLOAD_CHUNK_SIZE + 12345)
    expect((await create({ kind: 'path', path: 'shared/big/video.bin' }, data)).status).toBe(404) // the folder must exist
    fs.mkdirSync(path.join(A.team, 'shared/big'), { recursive: true })
    const s = await create({ kind: 'path', path: 'shared/big/video.bin' }, data)
    expect(s.status).toBe(201)
    expect(s.body).toMatchObject({ chunkSize: UPLOAD_CHUNK_SIZE, chunkCount: 3, received: [] })
    expect((await put(s.body.id, 2, chunk(data, 2))).body.received).toEqual([2])
    expect((await put(s.body.id, 0, chunk(data, 0))).body.received).toEqual([0, 2])
    // "disconnect": the client asks what arrived and sends the rest
    const g = await A.json(`/api/upload-sessions/${s.body.id}`, { as: 'alice' })
    expect(g.body.received).toEqual([0, 2])
    expect((await A.json(`/api/upload-sessions/${s.body.id}/complete`, { method: 'POST', as: 'alice' })).status).toBe(409) // chunk 1 missing
    expect((await put(s.body.id, 1, chunk(data, 1))).body.received).toEqual([0, 1, 2])
    expect((await put(s.body.id, 1, chunk(data, 1))).body.received).toEqual([0, 1, 2])
    const done = await A.json(`/api/upload-sessions/${s.body.id}/complete`, { method: 'POST', as: 'alice' })
    expect(done.status).toBe(200)
    expect(done.body).toMatchObject({ kind: 'path', entry: { path: 'shared/big/video.bin', size: data.length } })
    expect(sha256hex(fs.readFileSync(path.join(A.team, 'shared/big/video.bin')))).toBe(sha256hex(data))
    // a retried complete answers the same; the part file is gone
    expect((await A.json(`/api/upload-sessions/${s.body.id}/complete`, { method: 'POST', as: 'alice' })).body).toEqual(done.body)
    expect(fs.existsSync(path.join(A.data, 'uploads', `${s.body.id}.part`))).toBe(false)
  })
  test('a disk without room for the file: 413 with reason disk_full, and the plan\'s page when there is one (docs/decisions/20261116-storage-full-notices.md)', async () => {
    const data = blob(UPLOAD_CHUNK_SIZE + 1, 9)
    // a 20 GB disk with 800 MB free: above the storage guard's 512 MB reserve, under the file plus the session's 1 GB
    // margin (on a small hosted disk this answer comes first)
    const spy = spyOn(fs, 'statfsSync').mockImplementation((() => ({ type: 0, bsize: 4096, blocks: 5_242_880, bfree: 204_800, bavail: 204_800, files: 0, ffree: 0 })) as unknown as typeof fs.statfsSync)
    try {
      const r = await create({ kind: 'path', path: 'shared/no-room.bin' }, data)
      expect(r.status).toBe(413)
      expect(r.body.error).toMatchObject({ code: 'payload_too_large', params: { reason: 'disk_full' } })
      expect(r.body.error.params.manageUrl).toBeUndefined()
      setPlanForTests(Plan.parse({ format: 1, plan: 'team', maxConcurrency: 1, memoryMiB: 2048, cpuCores: 1, diskGiB: 500, maxActiveMembers: 5, links: { account: 'https://example.invalid/plans', status: 'https://example.invalid/status', support: 'support@example.invalid' } }))
      const hosted = await create({ kind: 'path', path: 'shared/no-room.bin' }, data)
      expect(hosted.status).toBe(413)
      expect(hosted.body.error.params).toMatchObject({ reason: 'disk_full', manageUrl: 'https://example.invalid/plans' })
    } finally { spy.mockRestore(); setPlanForTests(undefined) }
  })
  test('unfinished sessions are limited per person until cancelled: a cancel frees the slot and the part file', async () => {
    const data = blob(UPLOAD_CHUNK_SIZE + 1, 3)
    const ids: string[] = []
    for (let i = 0; i < MAX_OPEN_SESSIONS; i++) {
      const s = await create({ kind: 'path', path: `shared/limit-${i}.bin` }, data, 'bob')
      expect(s.status).toBe(201)
      ids.push(s.body.id)
    }
    expect((await create({ kind: 'path', path: 'shared/limit-x.bin' }, data, 'bob')).status).toBe(429)
    expect((await A.json(`/api/upload-sessions/${ids[0]}`, { method: 'DELETE', as: 'bob' })).status).toBe(204)
    expect(fs.existsSync(path.join(A.data, 'uploads', `${ids[0]}.part`))).toBe(false)
    const again = await create({ kind: 'path', path: 'shared/limit-x.bin' }, data, 'bob')
    expect(again.status).toBe(201)
    for (const id of [...ids.slice(1), again.body.id]) await A.json(`/api/upload-sessions/${id}`, { method: 'DELETE', as: 'bob' })
  })
  test('in-order upload is hashed on the way; wrong chunk sizes and numbers are refused', async () => {
    const data = blob(UPLOAD_CHUNK_SIZE + 10, 7)
    const s = await create({ kind: 'path', path: 'shared/inorder.bin' }, data)
    expect((await put(s.body.id, 0, chunk(data, 0).subarray(0, 100))).status).toBe(400) // short chunk
    expect((await put(s.body.id, 1, new Uint8Array(11))).status).toBe(400) // last chunk must be exactly 10
    expect((await put(s.body.id, 2, new Uint8Array(1))).status).toBe(400) // no chunk 2
    await put(s.body.id, 0, chunk(data, 0))
    await put(s.body.id, 1, chunk(data, 1))
    const t0 = performance.now()
    expect((await A.json(`/api/upload-sessions/${s.body.id}/complete`, { method: 'POST', as: 'alice' })).status).toBe(200)
    expect(performance.now() - t0).toBeLessThan(2000)
  })
  test('a chunk larger than 8 MB is cut off (413)', async () => {
    const data = blob(UPLOAD_CHUNK_SIZE * 2)
    const s = await create({ kind: 'path', path: 'shared/toolarge.bin' }, data)
    expect((await put(s.body.id, 0, new Uint8Array(UPLOAD_CHUNK_SIZE + 1))).status).toBe(413)
  })
  test('checksum mismatch: complete refuses and the client must send everything again', async () => {
    const data = blob(1000, 3)
    const s = await A.json('/api/upload-sessions', { ...jsonBody({ target: { kind: 'path', path: 'shared/bad.bin' }, size: 1000, sha256: '0'.repeat(64) }), as: 'alice' })
    await put(s.body.id, 0, data)
    const r = await A.json(`/api/upload-sessions/${s.body.id}/complete`, { method: 'POST', as: 'alice' })
    expect(r.status).toBe(409)
    expect(r.body.error.fields.sha256).toBe(sha256hex(data))
    expect((await A.json(`/api/upload-sessions/${s.body.id}`, { as: 'alice' })).body.received).toEqual([])
    expect(fs.existsSync(path.join(A.team, 'shared/bad.bin'))).toBe(false)
  })
  test('targets are checked at create and again at complete; other people\'s sessions are invisible', async () => {
    const data = blob(10)
    expect((await create({ kind: 'path', path: 'groups/finance/x.bin' }, data)).status).toBe(404)
    expect((await create({ kind: 'path', path: 'skills/x.bin' }, data)).status).toBe(403)
    expect((await create({ kind: 'path', path: 'shared/glossary.md', onExists: 'fail' }, data)).status).toBe(409)
    const s = await create({ kind: 'path', path: 'shared/later.bin', onExists: 'fail' }, data)
    expect((await put(s.body.id, 0, data, 'bob')).status).toBe(404)
    expect((await A.json(`/api/upload-sessions/${s.body.id}`, { as: 'bob' })).status).toBe(404)
    await put(s.body.id, 0, data)
    fs.writeFileSync(path.join(A.team, 'shared/later.bin'), 'someone was faster')
    expect((await A.json(`/api/upload-sessions/${s.body.id}/complete`, { method: 'POST', as: 'alice' })).status).toBe(409)
    expect(fs.readFileSync(path.join(A.team, 'shared/later.bin'), 'utf8')).toBe('someone was faster')
  })
  test('cancel, expiry (410) and the sweep', async () => {
    const data = blob(10)
    const s = await create({ kind: 'path', path: 'shared/c.bin' }, data)
    expect((await A.req(`/api/upload-sessions/${s.body.id}`, { method: 'DELETE', as: 'alice' })).status).toBe(204)
    expect((await A.json(`/api/upload-sessions/${s.body.id}`, { as: 'alice' })).status).toBe(404)
    const e = await create({ kind: 'path', path: 'shared/e.bin' }, data)
    A.ctx.db.query('UPDATE upload_sessions SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), e.body.id)
    expect((await put(e.body.id, 0, data)).status).toBe(410)
    const f = await create({ kind: 'path', path: 'shared/f.bin' }, data)
    fs.writeFileSync(path.join(A.data, 'uploads', 'orphan.part'), 'x')
    const n = componentC(A.ctx).uploads.sweep(Date.now() + 25 * 3600_000)
    expect(n).toBeGreaterThanOrEqual(2)
    expect(fs.existsSync(path.join(A.data, 'uploads', `${f.body.id}.part`))).toBe(false)
    expect(fs.existsSync(path.join(A.data, 'uploads', 'orphan.part'))).toBe(false)
  })
  test('expiry counts from the last chunk (a laptop that slept overnight resumes), capped at 7 days from the start', async () => {
    const H = 3600_000
    const data = blob(2 * UPLOAD_CHUNK_SIZE + 10, 7)
    const s = await create({ kind: 'path', path: 'shared/idle.bin' }, data)
    const part = path.join(A.data, 'uploads', `${s.body.id}.part`)
    const age = (created: number, expires: number) => A.ctx.db.query('UPDATE upload_sessions SET created_at = ?, expires_at = ? WHERE id = ?')
      .run(new Date(created).toISOString(), new Date(expires).toISOString(), s.body.id)
    // started 23 h ago, one hour left: a chunk arriving now moves the expiry to 24 h from now
    age(Date.now() - 23 * H, Date.now() + H)
    const before = Date.now()
    expect((await put(s.body.id, 0, chunk(data, 0))).status).toBe(200)
    const g = await A.json(`/api/upload-sessions/${s.body.id}`, { as: 'alice' })
    expect(Date.parse(g.body.expiresAt)).toBeGreaterThanOrEqual(before + SESSION_TTL_MS - 1000)
    // the sweep 25 h after the start (2 h from now) keeps it and its part file
    componentC(A.ctx).uploads.sweep(Date.now() + 2 * H)
    expect(fs.existsSync(part)).toBe(true)
    expect((await A.json(`/api/upload-sessions/${s.body.id}`, { as: 'alice' })).status).toBe(200)
    // started 6.5 days ago: a chunk now gives only what is left of the 7 days, and the sweep after that drops it
    const created = Date.now() - SESSION_MAX_MS + 12 * H
    age(created, Date.now() + H)
    expect((await put(s.body.id, 1, chunk(data, 1))).status).toBe(200)
    expect((await A.json(`/api/upload-sessions/${s.body.id}`, { as: 'alice' })).body.expiresAt).toBe(new Date(created + SESSION_MAX_MS).toISOString())
    componentC(A.ctx).uploads.sweep(Date.now() + 13 * H)
    expect(fs.existsSync(part)).toBe(false)
    expect((await A.json(`/api/upload-sessions/${s.body.id}`, { as: 'alice' })).status).toBe(404)
  })
  test('an ended upload names the limit that ended it: 24 h with nothing arriving, or 7 days from the start (QA TC-230)', async () => {
    const H = 3600_000
    const data = blob(10, 3)
    const ended = async (created: number) => {
      const s = await create({ kind: 'path', path: `shared/end-${created}.bin` }, data)
      // a chunk had arrived (a session with none ends after an hour, in its own words: c-uploads-empty-session.test.ts)
      A.ctx.db.query("UPDATE upload_sessions SET created_at = ?, expires_at = ?, received = '[0]' WHERE id = ?").run(new Date(created).toISOString(), new Date(Date.now() - 1000).toISOString(), s.body.id)
      const r = await put(s.body.id, 0, data)
      expect(r.status).toBe(410)
      return r.body.error.message as string
    }
    expect(await ended(Date.now() - 30 * H)).toBe('Nothing arrived for 24 hours, so this upload ended. Start it again.')
    expect(await ended(Date.now() - SESSION_MAX_MS - H)).toBe('An upload has to finish within 7 days of its start. This one passed 7 days and ended. Start it again.')
    // a part file that is gone (a restored database brought the session back): it cannot go on
    const s = await create({ kind: 'path', path: 'shared/lost.bin' }, data)
    fs.rmSync(path.join(A.data, 'uploads', `${s.body.id}.part`))
    const r = await put(s.body.id, 0, data)
    expect(r.status).toBe(410)
    expect(r.body.error.message).toBe('This upload cannot go on. Start it again.')
  })
  test('a recording refused for too many jobs (429) is not left in the work folder', async () => {
    const C = componentC(A.ctx)
    const work = path.join(A.data, 'work')
    fs.mkdirSync(work, { recursive: true })
    const sttIn = () => fs.readdirSync(work).filter((f) => f.startsWith('stt-in-'))
    let release = () => {}
    const hold = new Promise<void>((r) => { release = r })
    const held = Array.from({ length: JOBS_PER_USER }, () => C.jobs.start({ kind: 'transcribe', userId: 'alice', run: () => hold }))
    try {
      const had = sttIn().length
      const rec = path.join(work, 'recording-test.webm')
      fs.writeFileSync(rec, 'audio')
      let err: unknown = null
      try { C.startTranscribe('alice', rec, 'a.webm') } catch (e) { err = e }
      expect((err as { code?: string })?.code).toBe('rate_limited')
      expect(fs.existsSync(rec)).toBe(false)
      expect(sttIn().length).toBe(had)
    } finally {
      release()
      await Promise.all(held.map((id) => C.jobs.wait(id)))
    }
  })
  test('too many open sessions per person', async () => {
    const data = blob(1)
    const ids: string[] = []
    let last = 0
    for (let i = 0; i < 12; i++) { const r = await create({ kind: 'path', path: `shared/many-${i}.bin` }, data, 'bob'); last = r.status; if (r.status === 201) ids.push(r.body.id) }
    expect(last).toBe(429)
    for (const id of ids) await A.req(`/api/upload-sessions/${id}`, { method: 'DELETE', as: 'bob' })
  })
  test('a large upload never sits in memory', async () => {
    const size = 6 * UPLOAD_CHUNK_SIZE
    const one = blob(UPLOAD_CHUNK_SIZE, 11)
    const all = new Bun.CryptoHasher('sha256')
    for (let i = 0; i < 6; i++) all.update(one)
    const s = await A.json('/api/upload-sessions', { ...jsonBody({ target: { kind: 'path', path: 'shared/48mb.bin' }, size, sha256: all.digest('hex') }), as: 'alice' })
    Bun.gc(true)
    const before = process.memoryUsage().rss
    for (let i = 0; i < 6; i++) expect((await put(s.body.id, i, one)).status).toBe(200)
    expect((await A.json(`/api/upload-sessions/${s.body.id}/complete`, { method: 'POST', as: 'alice' })).status).toBe(200)
    expect(process.memoryUsage().rss - before).toBeLessThan(120 * MB)
    expect(fs.statSync(path.join(A.team, 'shared/48mb.bin')).size).toBe(size)
  })
})

describe('attachments', () => {
  const png = () => {
    // 2x3 PNG made by hand (IHDR is enough for the size parser; ffmpeg gets a real one below)
    const b = new Uint8Array(33)
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 2, 0, 0, 0, 3])
    return b
  }
  test('image sizes from headers', () => {
    expect(imageSize(png())).toEqual({ width: 2, height: 3 })
    expect(imageSize(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 10, 0, 20, 0]))).toEqual({ width: 10, height: 20 })
    expect(imageSize(new Uint8Array(10))).toBeNull()
  })
  test('upload into an own chat, stored in users/<me>/.attachments/<chat>/; others cannot attach or see it', async () => {
    const chat = A.chat('alice')
    const fd = new FormData()
    fd.set('chatId', chat)
    fd.set('file', new File(['col1,col2\n1,2\n'], '분기 매출.csv'))
    const r = await A.json('/api/uploads', { method: 'POST', body: fd, as: 'alice' })
    expect(r.status).toBe(201)
    expect(r.body).toMatchObject({ name: '분기 매출.csv', path: `users/alice/.attachments/${chat}/분기 매출.csv`, kind: 'spreadsheet', size: 14 })
    expect(fs.readFileSync(path.join(A.team, r.body.path), 'utf8')).toContain('col1')
    // same name again -> renamed
    const fd2 = new FormData(); fd2.set('chatId', chat); fd2.set('file', new File(['x'], '분기 매출.csv'))
    expect((await A.json('/api/uploads', { method: 'POST', body: fd2, as: 'alice' })).body.name).toBe('분기 매출 (2).csv')
    // bob can't attach to alice's chat; admins can't read alice's attachments
    const fd3 = new FormData(); fd3.set('chatId', chat); fd3.set('file', new File(['x'], 'x.txt'))
    expect((await A.json('/api/uploads', { method: 'POST', body: fd3, as: 'bob' })).status).toBe(404)
    expect((await A.req('/api/files/download?path=' + encodeURIComponent(r.body.path), { as: 'carol' })).status).toBe(404)
    // B looks attachments up by id when the message is sent
    const C = componentC(A.ctx)
    expect(C.attachments.byIds('alice', chat, [uuidv7(), r.body.id]).map((x) => x.id)).toEqual([r.body.id])
    expect(C.attachments.byIds('bob', chat, [r.body.id])).toEqual([])
  })
  test('image attachment: size, thumbnail (ffmpeg) or the small original', async () => {
    const chat = A.chat('alice')
    const work = path.join(A.data, 'imgsrc')
    fs.mkdirSync(work, { recursive: true })
    const ff = which('ffmpeg')
    let bytes: Uint8Array<ArrayBuffer>
    if (ff) {
      Bun.spawnSync([ff, '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=800x600:rate=1', '-frames:v', '1', path.join(work, 'a.png')])
      bytes = new Uint8Array(fs.readFileSync(path.join(work, 'a.png')))
    } else bytes = png()
    const fd = new FormData(); fd.set('chatId', chat); fd.set('file', new File([bytes], 'shot.png'))
    const r = await A.json('/api/uploads', { method: 'POST', body: fd, as: 'alice' })
    expect(r.body.kind).toBe('image')
    if (ff) expect(r.body).toMatchObject({ width: 800, height: 600 })
    const t = await A.req(`/api/uploads/${r.body.id}/thumbnail`, { as: 'alice' })
    expect(t.status).toBe(200)
    const tb = new Uint8Array(await t.arrayBuffer())
    if (ff) {
      expect(t.headers.get('content-type')).toBe('image/jpeg')
      expect(imageSize(tb)).toEqual({ width: 320, height: 240 })
    }
    expect((await A.req(`/api/uploads/${r.body.id}/thumbnail`, { as: 'bob' })).status).toBe(404)
  })
  test('attachment through an upload session', async () => {
    const chat = A.chat('bob')
    const data = blob(3000, 5)
    const s = await create({ kind: 'attachment', chatId: chat, name: 'scan.pdf' }, data, 'bob')
    expect(s.status).toBe(201)
    await put(s.body.id, 0, data, 'bob')
    const r = await A.json(`/api/upload-sessions/${s.body.id}/complete`, { method: 'POST', as: 'bob' })
    expect(r.body).toMatchObject({ kind: 'attachment', attachment: { name: 'scan.pdf', kind: 'pdf', path: `users/bob/.attachments/${chat}/scan.pdf` } })
    expect((await create({ kind: 'attachment', chatId: chat, name: 'x.pdf' }, data, 'alice')).status).toBe(404)
  })
})
