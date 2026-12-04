// Folder sync guards (security re-audit 12-03b P2-6, P2-7; server/src/sync/service.ts).
// P2-6: a send must never overwrite or delete a teammate's newer version of a file the hidden repo does not keep (media
// over 1 MB, the pictures of a frames folder, files over 5 MB): such paths are checked against the computer's own base
// sha256, never the team file's sha256 now; no base (an old client) = unknown = kept both / delete not done.
// P2-7: a reader cannot multiply the disk use: link limited per person and project, a few synced folders per project,
// the team-side commit checks the repo cap and the team's storage before it writes.
// Fixture: alice writes the project "Media", bob reads it only.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { rawZip } from '../lib/sync-zip'
import { componentC } from '../../server/src/team-files/component'
import { ensureFolderRow, writeFolderAccess } from '../../server/src/admin/folders'
import { configureSyncGit } from '../../server/src/sync/git'
import { syncHooks, syncOf, syncLimits } from '../../server/src/sync/service'
import { readSendZip } from '../../server/src/sync/zip'
import { cleanupLimits, dropDeadSyncRoots, dropDeadSyncRootsLocked, markMissing, sweepSyncOrphans } from '../../server/src/sync/cleanup'
import { blobOid, GitRepo } from '../../server/src/sync/tree'
import { configureStorageGuard } from '../../server/src/system/storage'
import { __setRaceHook } from '../../server/src/policy/pinned'
import { SYNC_REPO_MAX, SYNC_ROOTS_MAX } from '@mycel/shared/api'

let h: Harness
let alice: Client, bob: Client, owner: Client
let ids: Record<'alice' | 'bob', string>
let projectId: string, folder: string
let aliceChat: string, bobChat: string
let syncId: string

const MB = 1024 * 1024
const GiB = 1024 * MB
const files = () => componentC(h.ctx).files
const sha = (b: string | Buffer) => crypto.createHash('sha256').update(b).digest('hex')
const teamFile = (rel: string) => path.join(files().root, folder, rel)
/** a PNG of `size` bytes filled with `fill` (media by its first bytes and name) */
const png = (size: number, fill: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(size - 8, fill)])
/** A teammate's change in the team folder (a new inode, so no stat cache can hide it). */
function put(rel: string, bytes: Buffer) {
  const abs = teamFile(rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs + '.new', bytes)
  fs.renameSync(abs + '.new', abs)
}
const link = (c: Client, chatId: string, subfolder?: string) => c.try('POST', '/api/sync/link', { chatId, ...(subfolder !== undefined ? { subfolder } : {}) })
async function send(c: Client, id: string, meta: Record<string, unknown>, zip?: Buffer) {
  const form = new FormData()
  form.set('meta', JSON.stringify(meta))
  form.set('file', new File([new Uint8Array(zip ?? Buffer.alloc(0))], 'send.zip'))
  const res = await h.fetch(`/api/sync/${id}/send`, { method: 'POST', body: form, headers: { cookie: c.cookie!, 'x-mycel-csrf': '1' } })
  return { status: res.status, body: await res.json() as any }
}
async function changes(c: Client, id: string, chatId: string, since?: string): Promise<any> {
  const res = await c.raw('GET', `/api/sync/${id}/changes?chatId=${chatId}${since ? `&since=${since}` : ''}`)
  if (res.status !== 200) return { status: res.status, body: await res.json() as any }
  const entries = readSendZip(Buffer.from(await res.arrayBuffer()), { total: 1 << 30, entry: 1 << 30, entries: 100_000 })
  return { status: 200, list: JSON.parse(entries.find((e) => e.path === 'changes.json')!.bytes.toString()) }
}
const zipOf = (f: Record<string, string | Buffer>) => rawZip(Object.entries(f).map(([name, d]) => ({ name, data: Buffer.isBuffer(d) ? d : Buffer.from(d), mode: 0o100644 })))
const head = (id: string) => syncOf(h.ctx).repo(id).ref('refs/heads/main')
const tree = async (id: string) => (await syncOf(h.ctx).repo(id).run(['ls-tree', '-r', '--name-only', 'main'])).stdout.toString().split('\n')
const clearLimits = () => (syncOf(h.ctx) as unknown as { recent: Map<string, number[]> }).recent.clear()
/** The head after a receive (the team-side commit of the teammate's changes so far). */
const now = async () => (await changes(alice, syncId, aliceChat)).list.head as string
async function upload(rel: string, bytes: Buffer): Promise<string> {
  const s = await alice.call('POST', '/api/upload-sessions', { target: { kind: 'path', path: `${folder}/${rel}`, onExists: 'replace' }, size: bytes.length, sha256: sha(bytes) })
  for (let i = 0; i < s.chunkCount; i++) {
    const res = await h.fetch(`/api/upload-sessions/${s.id}/chunks/${i}`, { method: 'PUT', body: new Uint8Array(bytes.subarray(i * s.chunkSize, (i + 1) * s.chunkSize)), headers: { cookie: alice.cookie!, 'x-mycel-csrf': '1' } })
    expect(res.status).toBe(200)
  }
  return s.id as string
}

beforeAll(async () => {
  configureSyncGit(undefined)
  h = await harness('b-sync-guards')
  owner = await withOwner(h)
  const a = await addMember(h, owner, { username: 'alice' })
  const b = await addMember(h, owner, { username: 'bob' })
  alice = a.client; bob = b.client
  ids = { alice: a.id, bob: b.id }
  const p = await alice.call('POST', '/api/projects', { name: 'Media', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: ids.bob }] })
  projectId = p.id
  folder = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(projectId) as { folder_path: string }).folder_path
  const row = ensureFolderRow(h.ctx.db, folder)
  const rules = (h.ctx.db.query('SELECT subject_type, subject_id, access FROM folder_rules WHERE folder_id = ?').all(row.id) as { subject_type: 'user' | 'group' | 'everyone'; subject_id: string | null; access: 'read' | 'write' | 'none' }[])
    .filter((r) => r.access !== 'none').map((r) => ({ subjectType: r.subject_type, subjectId: r.subject_id, access: r.subject_id === ids.bob ? 'read' as const : r.access as 'read' | 'write' }))
  writeFolderAccess(h.ctx.db, row.id, { rules: rules as never }, null)
  aliceChat = (await alice.call('POST', '/api/chats', { projectId })).id
  bobChat = (await bob.call('POST', '/api/chats', { projectId })).id
  files().save(ids.alice, `${folder}/index.html`, '<h1>Media</h1>\n', null)
  put('assets/hero.png', png(2 * MB, 1))
  syncId = (await link(alice, aliceChat)).body.syncId
}, 60_000)
afterAll(() => h.close())
afterEach(() => { __setRaceHook(null); for (const k of Object.keys(syncHooks)) delete (syncHooks as Record<string, unknown>)[k]; configureStorageGuard(null); syncLimits.repoMax = SYNC_REPO_MAX; syncLimits.rootsMax = SYNC_ROOTS_MAX; syncLimits.compactEveryMs = 10 * 60_000; (syncOf(h.ctx) as unknown as { compacted: Map<string, number> }).compacted.clear(); cleanupLimits.missingGraceMs = 7 * 24 * 3600_000; clearLimits() })

describe('P2-6: files the repo does not keep are checked against the computer\'s base', () => {
  test('zip entry: a teammate\'s newer media is kept, the computer\'s version next to it (stale base; no base at all)', async () => {
    const v1 = png(2 * MB, 1)
    const base = await now()
    expect(await tree(syncId)).not.toContain('assets/hero.png')
    put('assets/hero.png', png(2 * MB, 2)) // the teammate; main does not move
    expect(await now()).toBe(base)
    const r = await send(alice, syncId, { chatId: aliceChat, base, bases: [{ path: 'assets/hero.png', baseSha256: sha(v1) }] }, zipOf({ 'assets/hero.png': png(2 * MB, 3) }))
    expect(r.status).toBe(200)
    expect(r.body.needsCombine).toBeUndefined()
    expect(r.body.applied).toEqual([])
    expect(r.body.keptBoth.map((k: { path: string }) => k.path)).toEqual(['assets/hero.png'])
    expect(fs.readFileSync(teamFile('assets/hero.png')).equals(png(2 * MB, 2))).toBe(true)
    expect(fs.readFileSync(teamFile(r.body.keptBoth[0].copy)).equals(png(2 * MB, 3))).toBe(true)
    // an old client (no bases): the base is unknown, never the team's sha256 now
    const r2 = await send(alice, syncId, { chatId: aliceChat, base: await now() }, zipOf({ 'assets/hero.png': png(2 * MB, 4) }))
    expect(r2.body.applied).toEqual([])
    expect(r2.body.keptBoth.map((k: { path: string }) => k.path)).toEqual(['assets/hero.png'])
    expect(fs.readFileSync(teamFile('assets/hero.png')).equals(png(2 * MB, 2))).toBe(true)
  })

  test('zip entry: the right base is written; the same bytes need no base; unchanged media stays on the fast path', async () => {
    const v2 = png(2 * MB, 2)
    const r = await send(alice, syncId, { chatId: aliceChat, base: await now(), bases: [{ path: 'assets/hero.png', baseSha256: sha(v2) }] }, zipOf({ 'assets/hero.png': png(2 * MB, 5) }))
    expect(r.body).toMatchObject({ applied: ['assets/hero.png'], keptBoth: [] })
    expect(fs.readFileSync(teamFile('assets/hero.png')).equals(png(2 * MB, 5))).toBe(true)
    // the same bytes again with no base: nothing to keep both
    const same = await send(alice, syncId, { chatId: aliceChat, base: await now() }, zipOf({ 'assets/hero.png': png(2 * MB, 5) }))
    expect(same.body).toMatchObject({ applied: ['assets/hero.png'], keptBoth: [] })
    // a text file next to unchanged media: written at once, the media untouched
    const t = await send(alice, syncId, { chatId: aliceChat, base: await now() }, zipOf({ 'notes.txt': 'n\n' }))
    expect(t.body.needsCombine).toBeUndefined()
    expect(t.body).toMatchObject({ applied: ['notes.txt'], keptBoth: [] })
    expect(fs.readFileSync(teamFile('assets/hero.png')).equals(png(2 * MB, 5))).toBe(true)
  })

  test('media upload: a teammate\'s newer version is kept both; the right base is written', async () => {
    put('assets/hero.png', png(2 * MB, 6))
    const stale = await send(alice, syncId, { chatId: aliceChat, base: await now(), media: [{ path: 'assets/hero.png', uploadId: await upload('assets/hero.png', png(2 * MB, 7)), baseSha256: sha(png(2 * MB, 5)) }] })
    expect(stale.body.applied).toEqual([])
    expect(stale.body.keptBoth.map((k: { path: string }) => k.path)).toEqual(['assets/hero.png'])
    expect(fs.readFileSync(teamFile('assets/hero.png')).equals(png(2 * MB, 6))).toBe(true)
    const ok = await send(alice, syncId, { chatId: aliceChat, base: await now(), media: [{ path: 'assets/hero.png', uploadId: await upload('assets/hero.png', png(2 * MB, 8)), baseSha256: sha(png(2 * MB, 6)) }] })
    expect(ok.body.applied).toEqual(['assets/hero.png'])
  }, 60_000)

  test('deletes of media and of a file over 5 MB: not done when the teammate changed it or the base is unknown', async () => {
    put('assets/hero.png', png(2 * MB, 9))
    const v8 = sha(png(2 * MB, 8)), v9 = sha(png(2 * MB, 9))
    let r = await send(alice, syncId, { chatId: aliceChat, base: await now(), deletes: ['assets/hero.png'], bases: [{ path: 'assets/hero.png', baseSha256: v8 }] })
    expect(r.body.applied).toEqual([])
    expect(r.body.notDeleted).toEqual(['assets/hero.png'])
    expect(fs.existsSync(teamFile('assets/hero.png'))).toBe(true)
    r = await send(alice, syncId, { chatId: aliceChat, base: await now(), deletes: ['assets/hero.png'] })
    expect(r.body.applied).toEqual([])
    expect(fs.existsSync(teamFile('assets/hero.png'))).toBe(true)
    // over 5 MB (not media): the same
    put('render/big.bin', Buffer.alloc(6 * MB, 1))
    const b1 = sha(Buffer.alloc(6 * MB, 1))
    await now()
    put('render/big.bin', Buffer.alloc(6 * MB, 2))
    for (const bases of [[{ path: 'render/big.bin', baseSha256: b1 }], [], [{ path: 'render/big.bin', baseSha256: null }]]) {
      r = await send(alice, syncId, { chatId: aliceChat, base: await now(), deletes: ['render/big.bin'], bases })
      expect(r.body.applied).toEqual([])
      expect(r.body.notDeleted).toEqual(['render/big.bin'])
      expect(fs.existsSync(teamFile('render/big.bin'))).toBe(true)
    }
    // the computer's base is the team file: deleted
    r = await send(alice, syncId, { chatId: aliceChat, base: await now(), deletes: ['assets/hero.png', 'render/big.bin'], bases: [{ path: 'assets/hero.png', baseSha256: v9 }, { path: 'render/big.bin', baseSha256: sha(Buffer.alloc(6 * MB, 2)) }] })
    expect(r.body.applied.sort()).toEqual(['assets/hero.png', 'render/big.bin'])
    expect(r.body.notDeleted).toBeUndefined()
    expect(fs.existsSync(teamFile('assets/hero.png'))).toBe(false)
    expect(fs.existsSync(teamFile('render/big.bin'))).toBe(false)
  }, 60_000)

  test('a delete checks the file it removes: a change during the read, a folder in its place; gone counts as done', async () => {
    // tracked and untracked paths alike
    files().save(ids.alice, `${folder}/t.txt`, 't\n', null)
    put('pics/x.png', png(2 * MB, 1))
    const xs = sha(png(2 * MB, 1))
    // the teammate replaces the file after it was hashed (the same bytes would not matter: a new file is a new file)
    for (const p of ['t.txt', 'pics/x.png']) {
      syncHooks.afterHash = (q) => { if (q === p) put(p, Buffer.from('teammate\n')) }
      const r = await send(alice, syncId, { chatId: aliceChat, base: await now(), deletes: [p], bases: [{ path: 'pics/x.png', baseSha256: xs }] })
      expect({ p, applied: r.body.applied, notDeleted: r.body.notDeleted }).toEqual({ p, applied: [], notDeleted: [p] })
      expect(fs.readFileSync(teamFile(p), 'utf8')).toBe('teammate\n')
      delete syncHooks.afterHash
      put(p, p === 't.txt' ? Buffer.from('t\n') : png(2 * MB, 1))
    }
    // the path became a teammate's folder before the delete step
    syncHooks.afterJournal = () => { fs.rmSync(teamFile('pics/x.png')); put('pics/x.png/work.txt', Buffer.from('important\n')) }
    let r = await send(alice, syncId, { chatId: aliceChat, base: await now(), deletes: ['pics/x.png'], bases: [{ path: 'pics/x.png', baseSha256: xs }] })
    expect(r.body.notDeleted).toEqual(['pics/x.png'])
    expect(fs.readFileSync(teamFile('pics/x.png/work.txt'), 'utf8')).toBe('important\n')
    delete syncHooks.afterJournal
    fs.rmSync(teamFile('pics'), { recursive: true })
    // gone meanwhile: done
    put('pics/y.png', png(2 * MB, 2))
    syncHooks.afterJournal = () => { fs.rmSync(teamFile('pics/y.png')) }
    r = await send(alice, syncId, { chatId: aliceChat, base: await now(), deletes: ['pics/y.png'], bases: [{ path: 'pics/y.png', baseSha256: sha(png(2 * MB, 2)) }] })
    expect(r.body.applied).toEqual(['pics/y.png'])
    expect(r.body.notDeleted).toBeUndefined()
    fs.rmSync(teamFile('pics'), { recursive: true, force: true })
  }, 60_000)

  test('a new file is never placed over one a teammate made while it was staged: both kept', async () => {
    const src = path.join(h.ctx.config.dataDir, 'staged.png')
    fs.writeFileSync(src, png(2 * MB, 40))
    __setRaceHook((op, dir, name) => { if (op === 'place' && name === 'late.png' && !fs.existsSync(path.join(dir, name))) fs.writeFileSync(path.join(dir, name), 'teammate\n') })
    const r = await files().writeIfUnchanged(ids.alice, `${folder}/assets/late.png`, { file: src, sha256: sha(png(2 * MB, 40)) }, null)
    __setRaceHook(null)
    expect(r.conflict).toBe(true)
    expect(fs.readFileSync(teamFile('assets/late.png'), 'utf8')).toBe('teammate\n')
    expect(fs.readFileSync(path.join(files().root, r.path)).equals(png(2 * MB, 40))).toBe(true)
  })

  test('frames folder: a small picture a teammate changed is kept both', async () => {
    for (let i = 0; i <= 200; i++) put(`frames/f${String(i).padStart(3, '0')}.png`, png(100, i % 250))
    await now()
    expect((await tree(syncId)).some((p) => p.startsWith('frames/'))).toBe(false)
    put('frames/f000.png', png(120, 77))
    for (const bases of [[{ path: 'frames/f000.png', baseSha256: sha(png(100, 0)) }], []]) {
      const r = await send(alice, syncId, { chatId: aliceChat, base: await now(), bases }, zipOf({ 'frames/f000.png': png(100, 88) }))
      expect(r.body.needsCombine).toBeUndefined()
      expect(r.body.applied).toEqual([])
      expect(r.body.keptBoth.map((k: { path: string }) => k.path)).toEqual(['frames/f000.png'])
      expect(fs.readFileSync(teamFile('frames/f000.png')).equals(png(120, 77))).toBe(true)
    }
    fs.rmSync(teamFile('frames'), { recursive: true, force: true })
  }, 60_000)

  test('a fresh computer (base null) on a folder of media only: the team\'s media is kept', async () => {
    put('only/hero.png', png(2 * MB, 1))
    const r0 = await link(alice, aliceChat, 'only')
    expect(r0.body.head).toBeNull()
    const id = r0.body.syncId
    const r = await send(alice, id, { chatId: aliceChat, base: null }, zipOf({ 'hero.png': png(2 * MB, 2) }))
    expect(r.body.needsCombine).toBeUndefined()
    expect(r.body.applied).toEqual([])
    expect(r.body.keptBoth.map((k: { path: string }) => k.path)).toEqual(['hero.png'])
    expect(fs.readFileSync(teamFile('only/hero.png')).equals(png(2 * MB, 1))).toBe(true)
    // the same bytes: no copy
    const same = await send(alice, id, { chatId: aliceChat, base: null }, zipOf({ 'hero.png': png(2 * MB, 1) }))
    expect(same.body).toMatchObject({ applied: ['hero.png'], keptBoth: [] })
  })

  test('a path twice in bases is refused', async () => {
    const r = await send(alice, syncId, { chatId: aliceChat, base: await now(), bases: [{ path: 'a.png', baseSha256: null }, { path: 'a.png', baseSha256: null }] })
    expect(r.status).toBe(400)
  })
})

describe('P2-7: a reader cannot multiply the disk use', () => {
  test('link: limited per person and project, whatever the subfolder name', async () => {
    for (const d of ['s1', 's2']) files().save(ids.alice, `${folder}/${d}/x.txt`, 'x\n', null)
    const codes: number[] = []
    for (let i = 0; i < 11; i++) codes.push((await link(alice, aliceChat, [undefined, 's1', 's2'][i % 3])).status)
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true)
    expect(codes[10]).toBe(429)
  })

  test('the limiter keeps a bounded number of keys', () => {
    const s = syncOf(h.ctx) as unknown as { limit: (k: string, max: number) => void; recent: Map<string, number[]> }
    for (let i = 0; i < 10_050; i++) s.limit(`x:${i}`, 10)
    expect(s.recent.size).toBeLessThanOrEqual(10_000)
  })

  test('linked subfolders: at most SYNC_ROOTS_MAX live ones besides the project folder; writers only; trash, restore and purge cycles cannot pass or fill the cap; none nested', async () => {
    for (const d of ['n1', 'n2', 'n3', 'c', 'outer/in']) files().save(ids.alice, `${folder}/${d}/x.txt`, 'x\n', null)
    const idOf = (sub: string) => (h.ctx.db.query('SELECT id FROM sync_roots WHERE folder_id = (SELECT id FROM folders WHERE path = ?)').get(`${folder}/${sub}`) as { id: string }).id
    // only, s1, s2 are linked: two more
    expect((await link(alice, aliceChat, 'n1')).status).toBe(200)
    expect((await link(alice, aliceChat, 'n2')).status).toBe(200)
    let r = await link(alice, aliceChat, 'n3')
    expect(r.status).toBe(400)
    expect(r.body.error.params.reason).toBe('too_many_roots')
    // the project folder's own root is always allowed, also for a reader; a reader links no subfolder
    expect((await link(bob, bobChat)).status).toBe(200)
    expect((await link(bob, bobChat, 'n3')).body.error.params.reason).toBe('read_only')
    // one in the trash leaves room; after its restore the newest one past the cap is refused at use
    const s1 = idOf('s1')
    const { trashId } = files().remove(ids.alice, `${folder}/s1`)
    const n3 = (await link(alice, aliceChat, 'n3')).body.syncId
    expect(n3).toBeTruthy()
    files().restoreTrash(ids.alice, trashId)
    expect((await changes(alice, n3, aliceChat)).body?.error?.params?.reason).toBe('too_many_roots')
    expect((await link(alice, aliceChat, 'n3')).body.error?.params?.reason).toBe('too_many_roots')
    expect((await changes(alice, s1, aliceChat)).status).toBe(200)
    // purged for good: the row, the repo and the cache go, so delete-and-recreate cycles never fill the cap
    for (const sub of ['n3', 'n2']) files().purgeTrash(files().remove(ids.alice, `${folder}/${sub}`).trashId, ids.alice, { manager: true })
    for (let i = 0; i < 3; i++) {
      clearLimits()
      files().save(ids.alice, `${folder}/c/x.txt`, `x${i}\n`, null)
      const l = await link(alice, aliceChat, 'c')
      expect({ i, status: l.status }).toEqual({ i, status: 200 })
      files().purgeTrash(files().remove(ids.alice, `${folder}/c`).trashId, ids.alice, { manager: true })
      // the purge drops it right after (under the project's lock)
      for (let k = 0; k < 50 && h.ctx.db.query('SELECT 1 FROM sync_roots WHERE id = ?').get(l.body.syncId); k++) await new Promise((r) => setTimeout(r, 20))
      expect(h.ctx.db.query('SELECT 1 FROM sync_roots WHERE id = ?').get(l.body.syncId)).toBeNull()
      expect(fs.existsSync(path.join(files().root, '.system', 'git', `${l.body.syncId}.git`))).toBe(false)
    }
    // nested subfolders copy the same files again: refused both ways
    syncLimits.rootsMax = 100
    files().save(ids.alice, `${folder}/n1/inner/y.txt`, 'y\n', null)
    expect((await link(alice, aliceChat, 'n1/inner')).body.error?.params?.reason).toBe('nested_root')
    expect((await link(alice, aliceChat, 'outer/in')).status).toBe(200)
    expect((await link(alice, aliceChat, 'outer')).body.error?.params?.reason).toBe('nested_root')
  })

  test('over the repo cap the history starts again by itself; a folder larger than the cap: a receive answers with full, a send is refused', async () => {
    const before = await now()
    const treeOf = async (c: string) => (await syncOf(h.ctx).repo(syncId).run(['rev-parse', `${c}^{tree}`])).stdout.toString().trim()
    const beforeTree = await treeOf(before)
    syncLimits.repoMax = 1000 // smaller than the folder itself
    files().save(ids.alice, `${folder}/grow.txt`, 'g'.repeat(50_000), null)
    // receiving keeps working: the history started again (one point, the same files as before), the new file waits
    const r = await changes(bob, syncId, bobChat)
    expect(r.status).toBe(200)
    expect(r.list.full).toBe('repo_full')
    expect(await treeOf(r.list.head)).toBe(beforeTree)
    expect((await syncOf(h.ctx).repo(syncId).run(['rev-list', '--count', 'main'])).stdout.toString().trim()).toBe('1')
    // the old point maps to the new one: a computer that was up to date is not sent into a combine
    for (const base of [before, r.list.head]) {
      const s = await send(alice, syncId, { chatId: aliceChat, base }, zipOf({ 'a.txt': 'a\n' }))
      expect(s.status).toBe(413)
      expect(s.body.error.params.reason).toBe('repo_full')
    }
    expect(fs.existsSync(teamFile('a.txt'))).toBe(false)
    // no start again per call once the history is one point
    const reroots = () => (h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'sync.reroot' AND target = ?").get(syncId) as { n: number }).n
    const n = reroots()
    await changes(bob, syncId, bobChat)
    expect(reroots()).toBe(n)
    syncLimits.repoMax = SYNC_REPO_MAX
    const ok = await changes(bob, syncId, bobChat)
    expect(ok.list.full).toBeUndefined()
    expect(ok.list.head).not.toBe(r.list.head)
  })

  test('history churn never fills the repo for good: it starts again, a computer up to date gets only the change, an older one combines', async () => {
    const id = (await link(alice, aliceChat)).body.syncId
    const repo = syncOf(h.ctx).repo(id)
    const old = await now()
    const churn = (i: number) => put('churn.txt', Buffer.from(crypto.randomBytes(100_000).toString('hex') + i))
    churn(0)
    let last = (await changes(alice, id, aliceChat)).list.head as string
    syncLimits.repoMax = repo.bytes() + 600_000
    syncLimits.compactEveryMs = 0
    let started = 0
    for (let i = 1; i <= 12; i++) {
      clearLimits()
      churn(i)
      const c = await changes(alice, id, aliceChat, last)
      expect(c.status).toBe(200)
      expect(c.list.full).toBeUndefined()
      // only the changed file, also across a start again (the old point maps to the new one)
      expect(c.list.files.map((f: { path: string }) => f.path)).toEqual(['churn.txt'])
      if (c.list.since !== last) started++
      last = c.list.head
    }
    expect(started).toBeGreaterThan(0)
    expect(repo.bytes()).toBeLessThan(syncLimits.repoMax + 400_000)
    // a computer on a point from before the start again: nothing written, it combines
    const r = await send(alice, id, { chatId: aliceChat, base: old }, zipOf({ 'churn.txt': 'mine\n' }))
    expect(r.body.needsCombine).toBeTruthy()
    expect(fs.readFileSync(teamFile('churn.txt'), 'utf8')).not.toBe('mine\n')
    fs.rmSync(teamFile('churn.txt'))
  }, 120_000)

  test('while the team\'s storage is full (plan guard; free-disk floor): a receive answers main with full, a send and a new synced folder are refused', async () => {
    syncLimits.rootsMax = 100 // the test before used them all
    const before = await now()
    files().save(ids.alice, `${folder}/grow2.txt`, 'h'.repeat(50_000), null)
    files().save(ids.alice, `${folder}/fresh/x.txt`, 'x\n', null)
    const full = { bsize: 4096, blocks: 20 * GiB / 4096, bfree: 0.1 * GiB / 4096, bavail: 0.1 * GiB / 4096 }
    for (const enforce of [true, false]) {
      configureStorageGuard({ root: '/', statfs: () => full, enforce: () => enforce })
      const r = await changes(bob, syncId, bobChat)
      expect({ enforce, status: r.status, full: r.list?.full }).toEqual({ enforce, status: 200, full: 'storage_full' })
      expect(await head(syncId)).toBe(before)
      const s = await send(alice, syncId, { chatId: aliceChat, base: before }, zipOf({ 'b.txt': 'b\n' }))
      expect({ enforce, status: s.status }).toEqual({ enforce, status: 507 })
      const l = await link(alice, aliceChat, 'fresh')
      expect({ enforce, status: l.status }).toEqual({ enforce, status: 507 })
    }
    configureStorageGuard(null)
    expect((await changes(bob, syncId, bobChat)).status).toBe(200)
    // nothing new on the team: a receive still works on a full disk
    configureStorageGuard({ root: '/', statfs: () => full, enforce: () => true })
    expect((await changes(bob, syncId, bobChat)).status).toBe(200)
  })
})

describe('repos never outlive their synced folder', () => {
  const repoDir = (id: string) => path.join(files().root, '.system', 'git', `${id}.git`)
  const stateFile = (id: string) => path.join(h.ctx.config.dataDir, 'sync', 'state', `${id}.json`)
  const row = (id: string) => h.ctx.db.query('SELECT 1 FROM sync_roots WHERE id = ?').get(id)

  test('a deleted project takes its repos and state caches with it (personal and team, with and without files)', async () => {
    for (const scope of ['personal', 'team'] as const) {
      const p = await alice.call('POST', '/api/projects', { name: `Gone ${scope}`, scope, instructions: '', ...(scope === 'team' ? { participants: [] } : {}) })
      const f = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(p.id) as { folder_path: string }).folder_path
      files().save(ids.alice, `${f}/a.txt`, 'a\n', null)
      files().save(ids.alice, `${f}/sub/b.txt`, 'b\n', null)
      const chat = (await alice.call('POST', '/api/chats', { projectId: p.id })).id
      const made = [(await link(alice, chat)).body.syncId, (await link(alice, chat, 'sub')).body.syncId]
      for (const id of made) { expect(fs.existsSync(repoDir(id))).toBe(true); expect(fs.existsSync(stateFile(id))).toBe(true) }
      const d = await alice.raw('DELETE', `/api/projects/${p.id}`)
      expect(d.status).toBeLessThan(300)
      // a team project goes to the trash first: deleted for good from there by the owner
      if (scope === 'team') {
        const t = h.ctx.db.query('SELECT id FROM trash_items WHERE original_path = ? AND restored_at IS NULL').get(f) as { id: string }
        expect((await owner.raw('DELETE', `/api/files/trash/${t.id}`)).status).toBe(204)
      }
      for (const id of made) expect({ scope, row: row(id), repo: fs.existsSync(repoDir(id)), state: fs.existsSync(stateFile(id)) }).toEqual({ scope, row: null, repo: false, state: false })
    }
  })

  test('the start-up sweep removes repos and caches with no row, never a live one', () => {
    const fake = '0192aaaa-bbbb-7ccc-8ddd-eeeeffff0000'
    fs.mkdirSync(path.join(repoDir(fake), 'objects'), { recursive: true })
    fs.mkdirSync(path.dirname(stateFile(fake)), { recursive: true })
    fs.writeFileSync(stateFile(fake), '{}')
    expect(sweepSyncOrphans(h.ctx)).toBe(1)
    expect(fs.existsSync(repoDir(fake))).toBe(false)
    expect(fs.existsSync(stateFile(fake))).toBe(false)
    expect(fs.existsSync(repoDir(syncId))).toBe(true)
  })

  test('a linked subfolder moved out of the project is dropped (row, repo, cache); one missing from the disk only frees its place', async () => {
    syncLimits.rootsMax = 2
    const live = () => (h.ctx.db.query("SELECT f.path FROM sync_roots s JOIN folders f ON f.id = s.folder_id WHERE s.project_id = ? AND s.kind = 'folder'").all(projectId) as { path: string }[]).filter((r) => r.path.startsWith(folder + '/') && fs.existsSync(path.join(files().root, r.path))).length
    // make room: earlier tests linked several; their folders leave the disk and their grace is over (dropped at the link)
    for (const r of h.ctx.db.query("SELECT s.id, f.path FROM sync_roots s JOIN folders f ON f.id = s.folder_id WHERE s.project_id = ? AND s.kind = 'folder'").all(projectId) as { id: string; path: string }[]) {
      fs.rmSync(path.join(files().root, r.path), { recursive: true, force: true })
      markMissing(h.ctx, r.id, true)
    }
    cleanupLimits.missingGraceMs = 0
    for (const d of ['m1', 'm2', 'm3', 'm4']) files().save(ids.alice, `${folder}/${d}/x.txt`, 'x\n', null)
    const m1 = (await link(alice, aliceChat, 'm1')).body.syncId
    cleanupLimits.missingGraceMs = 7 * 24 * 3600_000
    expect(live()).toBe(1)
    const m2 = (await link(alice, aliceChat, 'm2')).body.syncId
    expect((await link(alice, aliceChat, 'm3')).body.error?.params?.reason).toBe('too_many_roots')
    // moved out (into alice's own files): gone from this project's sync for good
    files().move(ids.alice, `${folder}/m1`, `users/${ids.alice}/m1-out`, 'fail', { confirm: true })
    // the sweep (start-up, a purge, a project delete) holds no project lock: it leaves a moved-out one to the link below
    sweepSyncOrphans(h.ctx)
    expect(!!row(m1)).toBe(true)
    // missing from the disk (an AI shell's rm -rf, a rename outside the app): no longer live, but kept (it may come back)
    fs.rmSync(teamFile('m2'), { recursive: true })
    expect((await link(alice, aliceChat, 'm3')).status).toBe(200)
    expect({ row: row(m1), repo: fs.existsSync(repoDir(m1)), state: fs.existsSync(stateFile(m1)) }).toEqual({ row: null, repo: false, state: false })
    expect({ row: !!row(m2), repo: fs.existsSync(repoDir(m2)) }).toEqual({ row: true, repo: true })
    expect((await link(alice, aliceChat, 'm4')).status).toBe(200)
    expect(live()).toBe(2)
  })

  test('a linked subfolder moved into another linked subfolder is refused at use; the outer one goes on', async () => {
    syncLimits.rootsMax = 100
    for (const d of ['outer2', 'inner2']) files().save(ids.alice, `${folder}/${d}/x.txt`, 'x\n', null)
    const o = (await link(alice, aliceChat, 'outer2')).body.syncId
    const i = (await link(alice, aliceChat, 'inner2')).body.syncId
    files().move(ids.alice, `${folder}/inner2`, `${folder}/outer2/inner2`, 'fail')
    expect((await changes(alice, o, aliceChat)).status).toBe(200)
    expect((await changes(alice, i, aliceChat)).body?.error?.params?.reason).toBe('nested_root')
  })

  test('missing from the disk: dropped after the grace, kept (and live again) if it comes back; every row counts against twice the cap', async () => {
    syncLimits.rootsMax = 2
    // a clean slate for this project's subfolders
    cleanupLimits.missingGraceMs = 0
    for (const r of h.ctx.db.query("SELECT s.id, f.path FROM sync_roots s JOIN folders f ON f.id = s.folder_id WHERE s.project_id = ? AND s.kind = 'folder'").all(projectId) as { id: string; path: string }[]) {
      fs.rmSync(path.join(files().root, r.path), { recursive: true, force: true }); markMissing(h.ctx, r.id, true)
    }
    files().save(ids.alice, `${folder}/q0/x.txt`, 'x\n', null)
    const q0 = (await link(alice, aliceChat, 'q0')).body.syncId
    cleanupLimits.missingGraceMs = 7 * 24 * 3600_000
    // renamed outside the app and linked again under the new name, over and over: stops at twice the cap
    let refused: any = null
    for (let i = 1; i <= 6 && !refused; i++) {
      fs.renameSync(teamFile(`q${i - 1}`), teamFile(`q${i}`))
      clearLimits()
      const r = await link(alice, aliceChat, `q${i}`)
      if (r.status !== 200) refused = r
    }
    expect(refused?.body.error.params.reason).toBe('too_many_roots')
    expect((h.ctx.db.query("SELECT COUNT(*) AS n FROM sync_roots WHERE project_id = ? AND kind = 'folder'").get(projectId) as { n: number }).n).toBe(2 * syncLimits.rootsMax)
    // the first one comes back within the grace: kept, its mark cleared
    fs.mkdirSync(teamFile('q0'))
    expect((await changes(alice, q0, aliceChat)).status).not.toBe(404)
    expect(row(q0)).toBeTruthy()
    // past the grace: dropped (row, repo) at the next link
    fs.rmSync(teamFile('q0'), { recursive: true })
    await link(alice, aliceChat) // marks
    cleanupLimits.missingGraceMs = 0
    await link(alice, aliceChat)
    expect({ row: row(q0), repo: fs.existsSync(repoDir(q0)) }).toEqual({ row: null, repo: false })
  })

  test('a missing mark expires only while the folder is still missing: back on disk or in the trash, the start-up clean-up keeps it', async () => {
    syncLimits.rootsMax = 100
    for (const d of ['back', 'binned']) files().save(ids.alice, `${folder}/${d}/a.txt`, 'a\n', null)
    const back = (await link(alice, aliceChat, 'back')).body.syncId
    const binned = (await link(alice, aliceChat, 'binned')).body.syncId
    markMissing(h.ctx, back, true)
    markMissing(h.ctx, binned, true)
    files().remove(ids.alice, `${folder}/binned`)
    cleanupLimits.missingGraceMs = 0
    // a clean-up with every rule (the one a link runs under the lock) while 'back' is on the disk and 'binned' in the trash
    dropDeadSyncRoots(h.ctx)
    expect({ back: !!row(back), binned: !!row(binned), repo: fs.existsSync(repoDir(back)) }).toEqual({ back: true, binned: true, repo: true })
    expect((await changes(alice, back, aliceChat)).status).toBe(200)
  })

  test('a purge of a trashed linked subfolder drops its repo at once', async () => {
    syncLimits.rootsMax = 100
    files().save(ids.alice, `${folder}/p1/x.txt`, 'x\n', null)
    const id = (await link(alice, aliceChat, 'p1')).body.syncId
    const { trashId } = files().remove(ids.alice, `${folder}/p1`)
    expect(fs.existsSync(repoDir(id))).toBe(true)
    files().purgeTrash(trashId, ids.alice, { manager: true })
    // under the project's lock, right after
    for (let i = 0; i < 50 && row(id); i++) await new Promise((r) => setTimeout(r, 20))
    expect({ row: row(id), repo: fs.existsSync(repoDir(id)) }).toEqual({ row: null, repo: false })
  })
})

describe('the repo cap never leaves sync stuck', () => {
  const objects = (id: string, oids: string[]) => syncOf(h.ctx).repo(id).missing(oids)
  const reroots = (id: string) => (h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'sync.reroot' AND target = ?").get(id) as { n: number }).n
  let id: string, sub: string
  beforeAll(async () => {
    syncLimits.rootsMax = 100
    sub = 'capped'
    files().save(ids.alice, `${folder}/${sub}/keep.txt`, 'k\n', null)
    id = (await link(alice, aliceChat, sub)).body.syncId
  })
  const base = async () => (await changes(alice, id, aliceChat)).list.head as string

  test('a refused send writes nothing to the repo; stray objects of a one-point repo are pruned', async () => {
    const repo = syncOf(h.ctx).repo(id)
    // a stray object (an older build's refused send): unreachable
    const stray = Buffer.from(crypto.randomBytes(200_000).toString('hex'))
    await repo.writeBlobs([stray])
    const strayOid = blobOid(stray)
    h.ctx.db.query('UPDATE sync_roots SET bytes = 0 WHERE id = ?').run(id)
    const size = repo.bytes()
    syncLimits.repoMax = size - 50_000 // over the cap only because of the stray object
    syncLimits.compactEveryMs = 0
    // the send fits once the stray object is gone (one point: no start again, only the prune)
    const small = await send(alice, id, { chatId: aliceChat, base: await base() }, zipOf({ 'small.txt': 's\n' }))
    expect(small.status).toBe(200)
    expect((await objects(id, [strayOid])).has(strayOid)).toBe(true)
    syncLimits.compactEveryMs = 60 * 60_000
    // too large for the cap: refused, and its bytes are not in the repo
    const big = Buffer.from(crypto.randomBytes(600_000).toString('hex'))
    const r = await send(alice, id, { chatId: aliceChat, base: await base() }, zipOf({ 'big.txt': big }))
    expect(r.status).toBe(413)
    const bigOid = blobOid(big)
    expect((await objects(id, [bigOid])).has(bigOid)).toBe(true)
  })

  test('near the cap: the send that crosses it starts the history again and goes through; clean-ups are spaced out', async () => {
    const repo = syncOf(h.ctx).repo(id)
    syncLimits.repoMax = repo.bytes() + 500_000
    syncLimits.compactEveryMs = 0
    const before = reroots(id)
    for (let i = 0; i < 8; i++) {
      clearLimits()
      const r = await send(alice, id, { chatId: aliceChat, base: await base() }, zipOf({ 'churn.txt': crypto.randomBytes(80_000).toString('hex') + i }))
      expect({ i, status: r.status, applied: r.body.applied }).toEqual({ i, status: 200, applied: ['churn.txt'] })
    }
    expect(reroots(id)).toBeGreaterThan(before)
    // spaced out: within the interval no second clean-up, the send is refused instead
    syncLimits.compactEveryMs = 60 * 60_000
    let refused = 0
    const n = reroots(id)
    for (let i = 0; i < 8 && !refused; i++) {
      clearLimits()
      const r = await send(alice, id, { chatId: aliceChat, base: await base() }, zipOf({ 'churn.txt': crypto.randomBytes(80_000).toString('hex') + i }))
      if (r.status === 413) refused++
    }
    expect(refused).toBe(1)
    expect(reroots(id)).toBeLessThanOrEqual(n + 1)
  }, 120_000)

  test('a folder larger than the cap: receives answer full, with no clean-up each time once there is nothing to free', async () => {
    const repo = syncOf(h.ctx).repo(id)
    await base()
    const compacted = () => (syncOf(h.ctx) as unknown as { compacted: Map<string, { at: number }> }).compacted.get(id)?.at
    syncLimits.compactEveryMs = 0
    syncLimits.repoMax = repo.bytes() + 1000
    files().save(ids.alice, `${folder}/${sub}/huge.txt`, 'h'.repeat(300_000), null)
    const c1 = await changes(alice, id, aliceChat)
    expect(c1.list.full).toBe('repo_full')
    const at = compacted()
    expect(at).toBeDefined()
    for (let i = 0; i < 3; i++) {
      clearLimits()
      expect((await changes(alice, id, aliceChat)).list.full).toBe('repo_full')
    }
    expect(compacted()).toBe(at)
    fs.rmSync(teamFile(`${sub}/huge.txt`))
  })

  test('a file that grew after the state was read: the caps are checked again on the real bytes before writing', async () => {
    put(`${sub}/grow-late.txt`, Buffer.from('tiny\n'))
    const repo = syncOf(h.ctx).repo(id)
    await base()
    syncLimits.repoMax = repo.bytes() + 200_000
    syncLimits.compactEveryMs = 60 * 60_000
    put(`${sub}/grow-late.txt`, Buffer.from('tiny2\n'))
    const orig = GitRepo.prototype.missing
    let fired = false
    GitRepo.prototype.missing = async function (this: GitRepo, o: Iterable<string>) {
      const r = await orig.call(this, o)
      if (!fired) { fired = true; fs.writeFileSync(teamFile(`${sub}/grow-late.txt`), crypto.randomBytes(1024 * 1024).toString('base64')) }
      return r
    } as typeof orig
    try {
      const c = await changes(alice, id, aliceChat)
      expect(c.list.full).toBe('repo_full')
      expect(repo.bytes()).toBeLessThanOrEqual(syncLimits.repoMax)
    } finally { GitRepo.prototype.missing = orig }
    fs.rmSync(teamFile(`${sub}/grow-late.txt`))
  })
})

describe('clean-up without a link; trash in the ceiling; a stuck one-point repo (review of #1048)', () => {
  const repoDir = (id: string) => path.join(files().root, '.system', 'git', `${id}.git`)
  const row = (id: string) => !!h.ctx.db.query('SELECT 1 FROM sync_roots WHERE id = ?').get(id)
  async function proj(name: string) {
    const p = await alice.call('POST', '/api/projects', { name, scope: 'team', instructions: '', participants: [] })
    const f = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(p.id) as { folder_path: string }).folder_path
    const chat = (await alice.call('POST', '/api/chats', { projectId: p.id })).id
    return { id: p.id as string, f, chat: chat as string }
  }

  test('a long-missing subfolder is dropped by the start-up (and daily) clean-up, with no further link', async () => {
    syncLimits.rootsMax = 100
    const P = await proj('Zombie')
    files().save(ids.alice, `${P.f}/z/x.txt`, 'x\n', null)
    files().save(ids.alice, `${P.f}/live/x.txt`, 'x\n', null)
    const z = (await link(alice, P.chat, 'z')).body.syncId
    const live = (await link(alice, P.chat, 'live')).body.syncId
    fs.rmSync(path.join(files().root, P.f, 'z'), { recursive: true })
    // first seen missing by a clean-up (no sync call needed)
    await dropDeadSyncRootsLocked(h.ctx)
    expect(row(z)).toBe(true)
    cleanupLimits.missingGraceMs = 0
    dropDeadSyncRoots(h.ctx, undefined, { purgedOnly: true }); sweepSyncOrphans(h.ctx)
    expect(row(z)).toBe(true)
    await dropDeadSyncRootsLocked(h.ctx)
    expect({ row: row(z), repo: fs.existsSync(repoDir(z)), live: row(live) }).toEqual({ row: false, repo: false, live: true })
  })

  test('the ceiling reached by subfolders in the trash: the refusal says how many are there', async () => {
    syncLimits.rootsMax = 2
    const P = await proj('TrashBlock')
    let last: any = null
    for (const n of ['a', 'b', 'c', 'd', 'e']) {
      files().save(ids.alice, `${P.f}/${n}/x.txt`, 'x\n', null)
      clearLimits()
      const r = await link(alice, P.chat, n)
      if (r.status === 200) files().remove(ids.alice, `${P.f}/${n}`); else last = r
    }
    expect(last?.body.error.params).toEqual({ reason: 'too_many_roots', trashed: 4 })
  })

  test('a one-point repo holding a file the team deleted starts again from the team folder when that fits', async () => {
    syncLimits.rootsMax = 100
    syncLimits.compactEveryMs = 0
    const P = await proj('Stuck')
    files().save(ids.alice, `${P.f}/s/keep.txt`, 'k\n', null)
    const id = (await link(alice, P.chat, 's')).body.syncId
    const repo = syncOf(h.ctx).repo(id)
    const abs = (r: string) => path.join(files().root, P.f, 's', r)
    fs.writeFileSync(abs('B.bin'), crypto.randomBytes(300_000))
    clearLimits()
    expect((await changes(alice, id, P.chat)).list.full).toBeUndefined()
    syncLimits.repoMax = repo.bytes() + 100_000
    fs.rmSync(abs('B.bin'))
    fs.writeFileSync(abs('C.bin'), crypto.randomBytes(200_000))
    const res: string[] = []
    for (let i = 0; i < 3; i++) { clearLimits(); const c = await changes(alice, id, P.chat); res.push(c.list.full ?? 'ok') }
    expect(res).toEqual(['ok', 'ok', 'ok'])
    expect(repo.bytes()).toBeLessThanOrEqual(syncLimits.repoMax)
    const tree = (await repo.run(['ls-tree', '-r', '--name-only', 'main'])).stdout.toString().trim().split('\n').sort()
    expect(tree).toEqual(['C.bin', 'keep.txt'])
  })

  test('after one start from the team folder, a later one-point repo whose main holds deleted files starts again too', async () => {
    syncLimits.rootsMax = 100
    syncLimits.compactEveryMs = 0
    const P = await proj('Stuck2')
    files().save(ids.alice, `${P.f}/s/keep.txt`, 'k\n', null)
    const id = (await link(alice, P.chat, 's')).body.syncId
    const repo = syncOf(h.ctx).repo(id)
    const abs = (r: string) => path.join(files().root, P.f, 's', r)
    const tree = async () => (await repo.run(['ls-tree', '-r', '--name-only', 'main'])).stdout.toString().trim().split('\n').sort()
    fs.writeFileSync(abs('B.bin'), crypto.randomBytes(300_000))
    clearLimits()
    expect((await changes(alice, id, P.chat)).list.full).toBeUndefined()
    syncLimits.repoMax = repo.bytes() + 100_000
    fs.rmSync(abs('B.bin'))
    fs.writeFileSync(abs('C.bin'), crypto.randomBytes(200_000))
    clearLimits()
    expect((await changes(alice, id, P.chat)).list.full).toBeUndefined()
    expect(await tree()).toEqual(['C.bin', 'keep.txt'])
    // the team deletes C and adds D: the team's files fit, main (keep + C) + D does not
    fs.rmSync(abs('C.bin'))
    fs.writeFileSync(abs('D.bin'), crypto.randomBytes(250_000))
    const res: string[] = []
    for (let i = 0; i < 3; i++) { clearLimits(); const c = await changes(alice, id, P.chat); res.push(c.list.full ?? 'ok') }
    expect(res).toEqual(['ok', 'ok', 'ok'])
    expect(await tree()).toEqual(['D.bin', 'keep.txt'])
  })

  test('a subfolder counts as missing only while its project folder is on the disk', async () => {
    syncLimits.rootsMax = 100
    const P = await proj('Mount')
    files().save(ids.alice, `${P.f}/m/x.txt`, 'x\n', null)
    const m = (await link(alice, P.chat, 'm')).body.syncId
    // the whole project folder away (a mount not there): no mark, nothing dropped
    const away = path.join(files().root, P.f) + '.away'
    fs.renameSync(path.join(files().root, P.f), away)
    cleanupLimits.missingGraceMs = 0
    await dropDeadSyncRootsLocked(h.ctx)
    await dropDeadSyncRootsLocked(h.ctx)
    expect(row(m)).toBe(true)
    fs.renameSync(away, path.join(files().root, P.f))
  })

  test('a start from the team folder that cannot happen now (storage full) reads nothing, and waits for the interval', async () => {
    syncLimits.rootsMax = 100
    const P = await proj('Stuck3')
    files().save(ids.alice, `${P.f}/s/keep.txt`, 'k\n', null)
    const id = (await link(alice, P.chat, 's')).body.syncId
    const repo = syncOf(h.ctx).repo(id)
    const abs = (r: string) => path.join(files().root, P.f, 's', r)
    fs.writeFileSync(abs('C.bin'), crypto.randomBytes(200_000))
    clearLimits()
    expect((await changes(alice, id, P.chat)).list.full).toBeUndefined()
    syncLimits.repoMax = repo.bytes() + 100_000
    fs.rmSync(abs('C.bin'))
    fs.writeFileSync(abs('D.bin'), crypto.randomBytes(250_000))
    configureStorageGuard({ root: '/', statfs: () => ({ bsize: 4096, blocks: 20 * GiB / 4096, bfree: 0.1 * GiB / 4096, bavail: 0.1 * GiB / 4096 }), enforce: () => true })
    clearLimits()
    expect((await changes(alice, id, P.chat)).list.full).toBeTruthy()
    // with no interval at all (a start is considered on every receive), D.bin is still never read: the room is checked
    // from the sizes before anything is read
    syncLimits.compactEveryMs = 0
    // (the team's missing files are read by collect(), which looks up the missing objects once more: one look-up per
    // receive means nothing was read)
    const orig = GitRepo.prototype.missing
    let lookups = 0
    GitRepo.prototype.missing = async function (this: GitRepo, o: Iterable<string>) { lookups++; return orig.call(this, o) } as typeof orig
    try {
      for (let i = 0; i < 4; i++) { clearLimits(); expect((await changes(alice, id, P.chat)).list.full).toBeTruthy() }
      expect(lookups).toBe(4)
    } finally { GitRepo.prototype.missing = orig }
    // and with the interval, a start that could not happen is not considered again before it
    syncLimits.compactEveryMs = 60 * 60_000
    const before = (syncOf(h.ctx) as unknown as { compacted: Map<string, { at: number }> }).compacted.get(id)!.at
    clearLimits(); await changes(alice, id, P.chat)
    expect((syncOf(h.ctx) as unknown as { compacted: Map<string, { at: number }> }).compacted.get(id)!.at).toBe(before)
  })
  test('a one-point repo whose file the team rewrote (old and new over the cap, the team\'s files fit) starts again from the team folder', async () => {
    syncLimits.rootsMax = 100
    syncLimits.compactEveryMs = 0
    const P = await proj('StuckMod')
    files().save(ids.alice, `${P.f}/s/keep.txt`, 'k\n', null)
    const id = (await link(alice, P.chat, 's')).body.syncId
    const repo = syncOf(h.ctx).repo(id)
    const abs = (r: string) => path.join(files().root, P.f, 's', r)
    fs.writeFileSync(abs('B.bin'), crypto.randomBytes(300_000))
    clearLimits()
    expect((await changes(alice, id, P.chat)).list.full).toBeUndefined()
    syncLimits.repoMax = repo.bytes() + 100_000
    fs.writeFileSync(abs('B.bin'), crypto.randomBytes(300_000))
    const res: string[] = []
    for (let i = 0; i < 3; i++) { clearLimits(); const c = await changes(alice, id, P.chat); res.push(c.list.full ?? 'ok') }
    expect(res).toEqual(['ok', 'ok', 'ok'])
  })
})
