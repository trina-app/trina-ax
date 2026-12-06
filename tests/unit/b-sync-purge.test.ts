// Folder sync, PR 1c: content deleted for good leaves the folder's history; the swap's crash recovery; account deletion;
// a folder that becomes limited; backups as git bundles; nightly upkeep (docs/decisions/20261205-folder-sync-purge.md;
// server/src/sync/purge-due.ts, rewrite.ts, bundle.ts). Fixture as b-sync-history: alice writes the team project
// "Promo", the owner purges the trash.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { componentC } from '../../server/src/team-files/component'
import { ensureFolderRow, writeFolderAccess } from '../../server/src/admin/folders'
import { configureSyncGit } from '../../server/src/sync/git'
import { syncLimits, syncOf } from '../../server/src/sync/service'
import { readSendZip } from '../../server/src/sync/zip'
import { purgeItems, addPurgeItem } from '../../server/src/sync/purge-due'
import { buildRewrite, makePlan, MARKER, purgeRoot, recoverRewrites, repoPaths, rewriteHooks, rewriteLimits, swapIn, syncUpkeep } from '../../server/src/sync/rewrite'
import { bundleAll, unbundleAll } from '../../server/src/sync/bundle'
import { BackupManager } from '../../server/src/system/backup'
import { resolveLayout } from '../../server/src/system/layout'
import { silentLogger } from '../../server/src/log'
import { rawZip } from '../lib/sync-zip'
import { openPendingRows } from '../../server/src/sync/pending'

let h: Harness
let owner: Client, alice: Client
let ownerId: string, aliceId: string
let projectId: string, folder: string, aliceChat: string

const files = () => componentC(h.ctx).files
const sync = () => syncOf(h.ctx)
const teamFile = (rel: string) => path.join(files().root, folder, rel)
/** Write a team file over what it holds now (save() keeps both when the base is not the file's sha256). */
function put(userId: string, rel: string, text: string) {
  const abs = path.join(files().root, rel)
  const base = fs.existsSync(abs) ? crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex') : null
  const r = files().save(userId, rel, text, base)
  expect(r.conflict).toBeFalsy()
}

async function linkFolder(sub?: string): Promise<string> {
  return (await alice.call('POST', '/api/sync/link', { chatId: aliceChat, ...(sub ? { subfolder: sub } : {}) })).syncId
}
/** A sync call that commits the team folder's own changes; returns the list. */
async function receive(syncId: string, since?: string): Promise<any> {
  const res = await alice.raw('GET', `/api/sync/${syncId}/changes?chatId=${aliceChat}${since ? `&since=${since}` : ''}`)
  expect(res.status).toBe(200)
  const zip = Buffer.from(await res.arrayBuffer())
  return JSON.parse(readSendZip(zip, { total: 1 << 30, entry: 1 << 30, entries: 100_000 }).find((e) => e.path === 'changes.json')!.bytes.toString())
}
const git = async (syncId: string, args: string[]) => (await sync().repo(syncId).run(args)).stdout.toString()
const head = (syncId: string) => sync().repo(syncId).ref('refs/heads/main')
const commitsAll = async (syncId: string) => (await git(syncId, ['rev-list', '--all'])).trim().split('\n').filter(Boolean)
/** Every path any commit of any ref holds. */
async function pathsEver(syncId: string): Promise<Set<string>> {
  const out = new Set<string>()
  for (const c of await commitsAll(syncId)) for (const p of (await git(syncId, ['ls-tree', '-r', '--name-only', c])).split('\n').filter(Boolean)) out.add(p)
  return out
}
const hasObject = async (syncId: string, oid: string) => (await sync().repo(syncId).run(['cat-file', '-e', oid], { okCodes: [1, 128] })).code === 0
const blobOf = async (syncId: string, commit: string, p: string) => (await git(syncId, ['rev-parse', `${commit}:${p}`])).trim()
const mapped = (syncId: string, old: string) => (h.ctx.db.query('SELECT new_commit FROM sync_idmap WHERE root_id = ? AND old_commit = ?').get(syncId, old) as { new_commit: string } | null)?.new_commit ?? null
const fsck = (syncId: string) => sync().repo(syncId).run(['fsck', '--no-progress', '--no-dangling'])

/** A fresh synced subfolder of Promo with its own files. */
async function freshFolder(name: string, content: Record<string, string>): Promise<{ syncId: string; base: string }> {
  for (const [p, c] of Object.entries(content)) files().save(aliceId, `${folder}/${name}/${p}`, c, null)
  // many linked subfolders in one project: the per-minute link limit and the cap are not under test here
  ;(sync() as unknown as { recent: Map<string, number[]> }).recent.clear()
  const syncId = await linkFolder(name)
  return { syncId, base: `${folder}/${name}` }
}

beforeAll(async () => {
  configureSyncGit(undefined)
  syncLimits.rootsMax = 100
  h = await harness('b-sync-purge')
  owner = await withOwner(h)
  ownerId = (h.ctx.db.query("SELECT id FROM users WHERE role = 'owner'").get() as { id: string }).id
  const a = await addMember(h, owner, { username: 'alice' })
  alice = a.client; aliceId = a.id
  const p = await alice.call('POST', '/api/projects', { name: 'Promo', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: ownerId }] })
  projectId = p.id
  folder = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(projectId) as { folder_path: string }).folder_path
  aliceChat = (await alice.call('POST', '/api/chats', { projectId })).id
}, 60_000)
afterAll(() => h.close())
afterEach(() => { configureSyncGit(undefined); for (const k of Object.keys(rewriteHooks)) delete (rewriteHooks as Record<string, unknown>)[k] })

describe('deleted for good', () => {
  test('the trash purge hides the file at once; the night removes it from every commit and keeps every other point', async () => {
    const { syncId, base } = await freshFolder('p1', { 'keep.txt': 'keep v1\n', 'index.html': '<h1>1</h1>\n' })
    const p1 = (await head(syncId))!
    files().save(aliceId, `${base}/notes/secret.txt`, 'top secret\n', null)
    await receive(syncId)
    const pSecret = (await head(syncId))!
    const secretBlob = await blobOf(syncId, pSecret, 'notes/secret.txt')
    put(aliceId, `${base}/keep.txt`, 'keep v2 longer\n')
    await receive(syncId)
    const p2 = (await head(syncId))!
    const { trashId } = files().remove(aliceId, `${base}/notes/secret.txt`)
    await receive(syncId)
    const before = await commitsAll(syncId)
    // the purge: the item is set at once, nothing in git yet
    files().purgeTrash(trashId, ownerId)
    expect(purgeItems(h.ctx.db, syncId)).toMatchObject([{ path: 'notes/secret.txt', why: 'deleted' }])
    expect((await pathsEver(syncId)).has('notes/secret.txt')).toBe(true)
    // at once: the history leaves it out, and a restore to the point that held it does not bring it back
    const hist = await alice.call('GET', `/api/sync/${syncId}/history`)
    const secretPoint = hist.points.find((x: { commit: string }) => x.commit === pSecret)
    expect(secretPoint.files).toBe(0)
    expect((await alice.call('GET', `/api/sync/${syncId}/history/${pSecret}`)).files).toEqual([])
    await alice.call('POST', `/api/sync/${syncId}/restore`, { commit: pSecret })
    expect(fs.existsSync(teamFile('p1/notes/secret.txt'))).toBe(false)
    expect(fs.readFileSync(teamFile('p1/keep.txt'), 'utf8')).toBe('keep v1\n')
    const afterRestore = await commitsAll(syncId)
    // the night: every commit is rewritten without it, the blob leaves the repo
    expect(await purgeRoot(sync(), syncId)).toBe('rewritten')
    expect((await pathsEver(syncId)).has('notes/secret.txt')).toBe(false)
    expect(await hasObject(syncId, secretBlob)).toBe(false)
    await fsck(syncId)
    expect(purgeItems(h.ctx.db, syncId)).toEqual([])
    // every other point is still there (same count), and the old ids map to the new ones
    expect((await commitsAll(syncId)).length).toBe(afterRestore.length)
    expect(afterRestore.length).toBe(before.length + 1)
    const p1n = mapped(syncId, p1) ?? p1, p2n = mapped(syncId, p2)!
    expect(p2n).toMatch(/^[0-9a-f]{40}$/)
    expect(await git(syncId, ['show', `${p2n}:keep.txt`])).toBe('keep v2 longer\n')
    expect(await git(syncId, ['show', `${p1n}:keep.txt`])).toBe('keep v1\n')
    // the point that only added it reads as removed; the dialog says so in one line
    const after = await alice.call('GET', `/api/sync/${syncId}/history?limit=100`)
    expect(after.removedAt).toBeTruthy()
    expect(after.points.find((x: { commit: string }) => x.commit === mapped(syncId, pSecret))?.kind).toBe('removed')
    // a restore to an older point still works and still cannot bring it back
    await alice.call('POST', `/api/sync/${syncId}/restore`, { commit: p2n })
    expect(fs.readFileSync(teamFile('p1/keep.txt'), 'utf8')).toBe('keep v2 longer\n')
    expect(fs.existsSync(teamFile('p1/notes/secret.txt'))).toBe(false)
    // a computer on a point from before the rewrite: its base maps, and it is told to delete the purged path
    const list = await receive(syncId, p2)
    expect(list.since).toBe(p2n)
    expect(list.deletes).toContain('notes/secret.txt')
    expect(h.ctx.db.query("SELECT 1 FROM audit_log WHERE action = 'sync.rewrite' AND target = ?").get(syncId)).toBeTruthy()
  }, 60_000)

  test('two paths with the same bytes: the live one keeps the blob in every commit', async () => {
    const { syncId, base } = await freshFolder('p2', { 'a.txt': 'same bytes\n', 'b.txt': 'same bytes\n' })
    const first = (await head(syncId))!
    const blob = await blobOf(syncId, first, 'a.txt')
    const { trashId } = files().remove(aliceId, `${base}/a.txt`)
    await receive(syncId)
    files().purgeTrash(trashId, ownerId)
    expect(await purgeRoot(sync(), syncId)).toBe('rewritten')
    const ever = await pathsEver(syncId)
    expect(ever.has('a.txt')).toBe(false)
    expect(ever.has('b.txt')).toBe(true)
    expect(await hasObject(syncId, blob)).toBe(true)
    for (const c of await commitsAll(syncId)) expect(await blobOf(syncId, c, 'b.txt')).toBe(blob)
  }, 60_000)

  test('a file made again at the purged path stays; a purged folder takes everything under it', async () => {
    const { syncId, base } = await freshFolder('p3', { 'x/one.txt': 'one\n', 'x/two.txt': 'two\n', 'y.txt': 'y\n' })
    const { trashId } = files().remove(aliceId, `${base}/x`)
    await receive(syncId)
    files().save(aliceId, `${base}/x/one.txt`, 'new one\n', null)
    await receive(syncId)
    files().purgeTrash(trashId, ownerId)
    expect(purgeItems(h.ctx.db, syncId)).toMatchObject([{ path: 'x', why: 'deleted' }])
    expect(await purgeRoot(sync(), syncId)).toBe('rewritten')
    const ever = await pathsEver(syncId)
    expect(ever.has('x/two.txt')).toBe(false)
    expect(ever.has('x/one.txt')).toBe(true)
    // only the new bytes at x/one.txt survive
    for (const c of await commitsAll(syncId)) {
      const t = (await git(syncId, ['ls-tree', '-r', '--name-only', c])).split('\n')
      if (t.includes('x/one.txt')) expect((await git(syncId, ['show', `${c}:x/one.txt`]))).toBe('new one\n')
    }
  }, 60_000)

  test('trash expiry purges the same way', async () => {
    const { syncId, base } = await freshFolder('p4', { 'old.txt': 'old\n', 'keep.txt': 'k\n' })
    files().remove(aliceId, `${base}/old.txt`)
    await receive(syncId)
    files().sweep(Date.now() + 400 * 86_400_000)
    expect(purgeItems(h.ctx.db, syncId)).toMatchObject([{ path: 'old.txt', why: 'deleted' }])
    expect(await purgeRoot(sync(), syncId)).toBe('rewritten')
    expect((await pathsEver(syncId)).has('old.txt')).toBe(false)
  }, 60_000)
})

describe('a folder that becomes limited', () => {
  test('hidden at once from receives; at night every entry under it leaves the history, main too', async () => {
    const { syncId, base } = await freshFolder('l1', { 'pub.txt': 'pub\n', 'hr/list.txt': 'names\n' })
    const first = (await head(syncId))!
    const blob = await blobOf(syncId, first, 'hr/list.txt')
    writeFolderAccess(h.ctx.db, ensureFolderRow(h.ctx.db, `${base}/hr`).id, { rules: [{ subjectType: 'user', subjectId: aliceId, access: 'write' }], limited: true }, null)
    expect(purgeItems(h.ctx.db, syncId)).toMatchObject([{ path: 'hr', why: 'limited' }])
    expect((await receive(syncId)).files.map((f: { path: string }) => f.path)).not.toContain('hr/list.txt')
    expect(await purgeRoot(sync(), syncId)).toBe('rewritten')
    expect([...(await pathsEver(syncId))].some((p) => p.startsWith('hr/'))).toBe(false)
    expect(await hasObject(syncId, blob)).toBe(false)
    // the team file itself is untouched
    expect(fs.readFileSync(teamFile('l1/hr/list.txt'), 'utf8')).toBe('names\n')
  }, 60_000)

  test('the rewrite fails: a limited folder starts the history again at once; deleted files after 7 failed nights', async () => {
    const { syncId, base } = await freshFolder('l2', { 'a.txt': 'a\n', 'sec/s.txt': 's\n' })
    put(aliceId, `${base}/a.txt`, 'a2\n')
    await receive(syncId)
    writeFolderAccess(h.ctx.db, ensureFolderRow(h.ctx.db, `${base}/sec`).id, { rules: [{ subjectType: 'user', subjectId: aliceId, access: 'write' }], limited: true }, null)
    rewriteHooks.build = () => { throw new Error('test: the rewrite fails') }
    expect(await purgeRoot(sync(), syncId)).toBe('restarted')
    expect(await commitsAll(syncId)).toHaveLength(1)
    expect([...(await pathsEver(syncId))]).toEqual(['a.txt'])
    expect(await git(syncId, ['log', '-1', '--format=%s'])).toContain('History restarted because files were permanently deleted')
    expect(purgeItems(h.ctx.db, syncId)).toEqual([])

    const d = await freshFolder('l3', { 'gone.txt': 'g\n', 'b.txt': 'b\n' })
    const { trashId } = files().remove(aliceId, `${d.base}/gone.txt`)
    await receive(d.syncId)
    files().purgeTrash(trashId, ownerId)
    expect(await purgeRoot(sync(), d.syncId)).toBe('failed')
    expect(purgeItems(h.ctx.db, d.syncId)[0]!.failed).toBe(1)
    // still hidden while it waits
    expect((await alice.call('GET', `/api/sync/${d.syncId}/history?limit=100`)).points.every((x: { files: number }) => x.files <= 1)).toBe(true)
    h.ctx.db.query('UPDATE sync_roots SET purge_due = ? WHERE id = ?').run(JSON.stringify(purgeItems(h.ctx.db, d.syncId).map((i) => ({ ...i, failed: 6 }))), d.syncId)
    expect(await purgeRoot(sync(), d.syncId)).toBe('restarted')
    expect((await pathsEver(d.syncId)).has('gone.txt')).toBe(false)
  }, 60_000)
})

describe('the swap after a crash', () => {
  /** A synced folder with a purge item and its rewrite built (the .new repo with its marker). */
  async function built(name: string) {
    const { syncId, base } = await freshFolder(name, { 'k.txt': 'k\n', 'z.txt': 'z\n' })
    const { trashId } = files().remove(aliceId, `${base}/z.txt`)
    const main0 = (await receive(syncId)).head as string
    files().purgeTrash(trashId, ownerId)
    const repo = sync().repo(syncId)
    const items = purgeItems(h.ctx.db, syncId)
    const entries = await sync().entriesOf(repo, main0)
    const r = await buildRewrite(h.ctx, syncId, repo, items, makePlan(items, new Map([...entries].map(([p, e]) => [p, e.oid]))))
    expect(r).not.toBeNull()
    return { syncId, main0, paths: repoPaths(h.ctx, syncId), newMain: r!.map.get(main0)! }
  }

  test('a .new without its marker is deleted; a .new next to the untouched repo is deleted and the items stay', async () => {
    const a = await built('c1')
    fs.rmSync(path.join(a.paths.next, MARKER))
    recoverRewrites(h.ctx)
    expect(fs.existsSync(a.paths.next)).toBe(false)
    expect(await head(a.syncId)).toBe(a.main0)
    const b = await built('c2')
    recoverRewrites(h.ctx)
    expect(fs.existsSync(b.paths.next)).toBe(false)
    expect(await head(b.syncId)).toBe(b.main0)
    expect(purgeItems(h.ctx.db, b.syncId)).toHaveLength(1)
  }, 60_000)

  test('stopped between the renames: rolled forward, the map applied, .old deleted', async () => {
    const a = await built('c3')
    fs.renameSync(a.paths.live, a.paths.old)
    recoverRewrites(h.ctx)
    expect(fs.existsSync(a.paths.old)).toBe(false)
    expect(fs.existsSync(a.paths.next)).toBe(false)
    expect(await head(a.syncId)).toBe(a.newMain)
    expect(mapped(a.syncId, a.main0)).toBe(a.newMain)
    expect(purgeItems(h.ctx.db, a.syncId)).toEqual([])
    expect(fs.existsSync(path.join(a.paths.live, MARKER))).toBe(false)
    await fsck(a.syncId)
    // in the running server: a failure between the renames is put right at once
    const b = await built('c4')
    rewriteHooks.betweenRenames = () => { throw new Error('test: stop between the renames') }
    expect(() => swapIn(h.ctx, b.syncId)).toThrow('test: stop')
    expect(await head(b.syncId)).toBe(b.newMain)
    expect(fs.existsSync(b.paths.old)).toBe(false)
  }, 60_000)

  test('stopped after the second rename: the marker in the repo is applied; an .old next to a good repo is deleted; an .old alone comes back', async () => {
    const a = await built('c5')
    fs.renameSync(a.paths.live, a.paths.old)
    fs.renameSync(a.paths.next, a.paths.live)
    recoverRewrites(h.ctx)
    expect(mapped(a.syncId, a.main0)).toBe(a.newMain)
    expect(fs.existsSync(a.paths.old)).toBe(false)
    expect(fs.existsSync(path.join(a.paths.live, MARKER))).toBe(false)
    const b = await built('c6')
    fs.rmSync(b.paths.next, { recursive: true, force: true })
    fs.renameSync(b.paths.live, b.paths.old)
    recoverRewrites(h.ctx)
    expect(await head(b.syncId)).toBe(b.main0)
    expect(fs.existsSync(b.paths.old)).toBe(false)
  }, 60_000)
})

describe('account deletion', () => {
  async function personal(username: string) {
    const m = await addMember(h, owner, { username })
    const p = await m.client.call('POST', '/api/projects', { name: `Mine ${username}`, scope: 'personal', instructions: '' })
    const pf = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(p.id) as { folder_path: string }).folder_path
    const chat = (await m.client.call('POST', '/api/chats', { projectId: p.id })).id
    componentC(h.ctx).files.save(m.id, `${pf}/a.txt`, 'one\n', null)
    const syncId = (await m.client.call('POST', '/api/sync/link', { chatId: chat })).syncId
    put(m.id, `${pf}/a.txt`, 'two\n')
    await m.client.raw('GET', `/api/sync/${syncId}/changes?chatId=${chat}`)
    expect((await commitsAll(syncId)).length).toBe(2)
    return { m, syncId }
  }

  test('transfer: the personal folder moves to the archive and its history starts again at night', async () => {
    const { m, syncId } = await personal('dave')
    expect((await owner.try('DELETE', `/api/admin/users/${m.id}`)).status).toBe(204)
    expect(purgeItems(h.ctx.db, syncId)).toMatchObject([{ path: '', why: 'account' }])
    expect(await purgeRoot(sync(), syncId)).toBe('restarted')
    expect(await commitsAll(syncId)).toHaveLength(1)
    expect(h.ctx.db.query("SELECT 1 FROM audit_log WHERE action = 'sync.reroot' AND target = ? AND detail LIKE '%account%'").get(syncId)).toBeTruthy()
  }, 60_000)

  test('delete: the synced folder and its history go with the folder', async () => {
    const { m, syncId } = await personal('erin')
    const live = repoPaths(h.ctx, syncId).live
    expect((await owner.try('DELETE', `/api/admin/users/${m.id}?personalFolder=delete`)).status).toBe(204)
    for (let i = 0; i < 50 && h.ctx.db.query('SELECT 1 FROM sync_roots WHERE id = ?').get(syncId); i++) await new Promise((r) => setTimeout(r, 20))
    expect(h.ctx.db.query('SELECT 1 FROM sync_roots WHERE id = ?').get(syncId)).toBeNull()
    expect(fs.existsSync(live)).toBe(false)
  }, 60_000)
})

describe('backups and upkeep', () => {
  test('each repo as a bundle; restore gives the same refs and a repo that passes fsck', async () => {
    const { syncId } = await freshFolder('b1', { 'a.txt': 'a\n' })
    put(aliceId, `${folder}/b1/a.txt`, 'a2\n')
    await receive(syncId)
    const out = path.join(h.ctx.config.dataDir, 'bundle-test', 'git')
    fs.rmSync(out, { recursive: true, force: true })
    const r = await bundleAll(files().root, out)
    expect(r!.count).toBeGreaterThan(0)
    expect(fs.existsSync(path.join(out, `${syncId}.bundle`))).toBe(true)
    const dest = path.join(h.ctx.config.dataDir, 'bundle-restore')
    fs.rmSync(dest, { recursive: true, force: true })
    expect(await unbundleAll(out, dest)).toBeGreaterThanOrEqual(r!.count)
    const restored = path.join(dest, '.system', 'git', `${syncId}.git`)
    const { runGit } = await import('../../server/src/sync/git')
    const home = path.join(h.ctx.config.dataDir, 'sync', 'home')
    const refs = (dir: string) => runGit({ repo: dir, home, args: ['for-each-ref', '--format=%(objectname) %(refname)'] }).then((x) => x.stdout.toString())
    expect(await refs(restored)).toBe(await refs(sync().repo(syncId).dir))
    await runGit({ repo: restored, home, args: ['fsck', '--no-progress'] })
  }, 60_000)

  test('the team backup takes bundles (not the live repo files) and its restore puts the repos back', async () => {
    const { syncId } = await freshFolder('b2', { 'a.txt': 'a\n' })
    const layout = resolveLayout(h.ctx.config)
    const mgr = new BackupManager({ db: h.ctx.db, dbFile: path.join(h.ctx.config.dataDir, 'app.db'), layout, log: silentLogger, version: '0.1.0' })
    const meta = await mgr.run({ kind: 'manual', scope: 'full' })
    expect(meta.team!.gitBundles).toBeGreaterThan(0)
    const manifest = JSON.parse(fs.readFileSync(path.join(mgr.teamDir(meta.id), 'manifest.json'), 'utf8')) as Record<string, unknown>
    expect(Object.keys(manifest).some((p) => p.startsWith('.system/git/'))).toBe(false)
    const dest = path.join(h.ctx.config.dataDir, 'team-restore')
    fs.rmSync(dest, { recursive: true, force: true })
    await mgr.restoreTeamTo(meta.id, dest)
    expect(fs.existsSync(path.join(dest, '.system', 'git', `${syncId}.git`, 'HEAD'))).toBe(true)
  }, 120_000)

  test('nightly upkeep: purges first, then a repack; the repo stays whole', async () => {
    const { syncId, base } = await freshFolder('u1', { 'a.txt': 'a\n', 'b.txt': 'b\n' })
    for (let i = 0; i < 3; i++) { put(aliceId, `${base}/a.txt`, `a${i}\n`); await receive(syncId) }
    files().remove(aliceId, `${base}/b.txt`)
    await receive(syncId)
    addPurgeItem(h.ctx.db, syncId, { path: 'b.txt', why: 'deleted' })
    await syncUpkeep(h.ctx)
    expect((await pathsEver(syncId)).has('b.txt')).toBe(false)
    expect(purgeItems(h.ctx.db, syncId)).toEqual([])
    await fsck(syncId)
    expect(fs.readdirSync(path.join(sync().repo(syncId).dir, 'objects', 'pack')).some((n) => n.endsWith('.pack'))).toBe(true)
  }, 120_000)
})

describe('review of #1095', () => {
  test('critical 1: main behind the team folder still loses the purged file; a team-side point that fails keeps the items', async () => {
    // deleted and purged with no sync call between: main still holds it, the team folder does not
    const { syncId, base } = await freshFolder('r1', { 'keep.txt': 'k\n', 'gone.txt': 'gone bytes\n' })
    const blob = await blobOf(syncId, (await head(syncId))!, 'gone.txt')
    const { trashId } = files().remove(aliceId, `${base}/gone.txt`)
    files().purgeTrash(trashId, ownerId)
    expect(await purgeRoot(sync(), syncId)).toBe('rewritten')
    expect((await pathsEver(syncId)).has('gone.txt')).toBe(false)
    expect(await hasObject(syncId, blob)).toBe(false)
    // the team-side point cannot be made (full, or an error): the night fails and the items stay, counted
    const d = await freshFolder('r1b', { 'x.txt': 'x\n', 'y.txt': 'y bytes\n' })
    const t2 = files().remove(aliceId, `${d.base}/y.txt`)
    await receive(d.syncId)
    files().purgeTrash(t2.trashId, ownerId)
    const s = sync() as unknown as { teamCommit: (...a: unknown[]) => Promise<unknown> }
    const real = s.teamCommit
    try {
      s.teamCommit = async (...a: unknown[]) => ({ ...(await real.apply(sync(), a) as object), full: 'repo_full' })
      expect(await purgeRoot(sync(), d.syncId)).toBe('failed')
      s.teamCommit = async () => { throw new Error('test: no team-side point') }
      expect(await purgeRoot(sync(), d.syncId)).toBe('failed')
    } finally { s.teamCommit = real }
    expect(purgeItems(h.ctx.db, d.syncId)[0]).toMatchObject({ path: 'y.txt', failed: 2 })
    expect((await pathsEver(d.syncId)).has('y.txt')).toBe(true)
    expect(await purgeRoot(sync(), d.syncId)).toBe('rewritten')
    expect((await pathsEver(d.syncId)).has('y.txt')).toBe(false)
  }, 60_000)

  test('high 2: the off-site copy carries the bundles (git.tar) and a restore from it puts the repos back', async () => {
    const { syncId } = await freshFolder('r2', { 'a.txt': 'a\n' })
    const { cloudBackupPrepare } = await import('../../server/src/system/cloud-admin')
    const { restoreTeamChain } = await import('../../server/src/system/backup')
    const layout = resolveLayout(h.ctx.config)
    const r = await cloudBackupPrepare({ db: h.ctx.db, dbFile: path.join(h.ctx.config.dataDir, 'app.db'), layout, dataDir: h.ctx.config.dataDir, version: '0.1.0', log: silentLogger }, 'manual', null)
    expect(r.files.map((f) => f.name)).toContain('git.tar')
    // a downloaded chain item: the team files and git.tar side by side, no git/ folder
    const mgr = new BackupManager({ db: h.ctx.db, dbFile: path.join(h.ctx.config.dataDir, 'app.db'), layout, log: silentLogger, version: '0.1.0' })
    const items: string[] = []
    for (const id of mgr.chain(r.localId)) {
      const item = path.join(h.ctx.config.dataDir, 'offsite', id)
      fs.rmSync(item, { recursive: true, force: true })
      fs.mkdirSync(item, { recursive: true })
      for (const n of ['team.tar.zst', 'manifest.json', 'deleted.json', 'dirs.json']) fs.copyFileSync(path.join(mgr.teamDir(id), n), path.join(item, n))
      if (id === r.localId) fs.copyFileSync(path.join(h.ctx.config.dataDir, 'cloud-staging', r.localId, 'git.tar'), path.join(item, 'git.tar'))
      else fs.cpSync(path.join(mgr.teamDir(id), 'git'), path.join(item, 'git'), { recursive: true })
      items.push(item)
    }
    const dest = path.join(h.ctx.config.dataDir, 'offsite-restore')
    fs.rmSync(dest, { recursive: true, force: true })
    await restoreTeamChain(items, dest)
    expect(fs.existsSync(path.join(dest, '.system', 'git', `${syncId}.git`, 'HEAD'))).toBe(true)
  }, 120_000)

  test('high 3: a repo that cannot be bundled is logged and walked; the backup goes on', async () => {
    const bad = path.join(files().root, '.system', 'git', 'badbadbad-0000.git')
    fs.mkdirSync(path.join(bad, 'refs', 'heads'), { recursive: true })
    fs.mkdirSync(path.join(bad, 'objects'), { recursive: true })
    fs.writeFileSync(path.join(bad, 'HEAD'), 'ref: refs/heads/main\n')
    fs.writeFileSync(path.join(bad, 'refs', 'heads', 'main'), `${'1'.repeat(40)}\n`)
    try {
      const layout = resolveLayout(h.ctx.config)
      const mgr = new BackupManager({ db: h.ctx.db, dbFile: path.join(h.ctx.config.dataDir, 'app.db'), layout, log: silentLogger, version: '0.1.0' })
      const meta = await mgr.run({ kind: 'manual', scope: 'full' })
      const manifest = JSON.parse(fs.readFileSync(path.join(mgr.teamDir(meta.id), 'manifest.json'), 'utf8')) as Record<string, unknown>
      expect(Object.keys(manifest)).toContain('.system/git/badbadbad-0000.git/HEAD')
      // the good repos are bundled (or unchanged since the backup this one builds on: medium 9) and not walked
      const refs = JSON.parse(fs.readFileSync(path.join(mgr.teamDir(meta.id), 'git', 'refs.json'), 'utf8')) as Record<string, string>
      expect(Object.keys(refs).length).toBeGreaterThan(0)
      expect(refs['badbadbad-0000']).toBeUndefined()
      expect(Object.keys(manifest).some((p) => p.startsWith(`.system/git/${Object.keys(refs)[0]}.git/`))).toBe(false)
    } finally { fs.rmSync(bad, { recursive: true, force: true }) }
  }, 120_000)

  test('high 4: untouched subtrees keep their ids; past the time limit the night fails', async () => {
    const { syncId, base } = await freshFolder('r4', { 'big/a.txt': 'a\n', 'big/b/c.txt': 'c\n', 'top.txt': 'secret top\n' })
    const first = (await head(syncId))!
    const bigTree = (await git(syncId, ['rev-parse', `${first}:big`])).trim()
    const { trashId } = files().remove(aliceId, `${base}/top.txt`)
    await receive(syncId)
    files().purgeTrash(trashId, ownerId)
    rewriteLimits.maxMs = 0
    try { expect(await purgeRoot(sync(), syncId)).toBe('failed') } finally { rewriteLimits.maxMs = 20 * 60_000 }
    expect(await purgeRoot(sync(), syncId)).toBe('rewritten')
    expect((await git(syncId, ['rev-parse', `${mapped(syncId, first)}:big`])).trim()).toBe(bigTree)
  }, 60_000)

  test('high 5: a renamed copy leaves too; a folder moved after the delete is still found', async () => {
    const { syncId, base } = await freshFolder('r5', { 'keep.txt': 'k\n', 'secret.txt': 'very secret\n' })
    const blob = await blobOf(syncId, (await head(syncId))!, 'secret.txt')
    files().move(aliceId, `${base}/secret.txt`, `${base}/s2.txt`, 'fail')
    await receive(syncId)
    const { trashId } = files().remove(aliceId, `${base}/s2.txt`)
    await receive(syncId)
    files().purgeTrash(trashId, ownerId)
    expect(purgeItems(h.ctx.db, syncId)[0]!.oids).toEqual([blob])
    expect(await purgeRoot(sync(), syncId)).toBe('rewritten')
    const ever = await pathsEver(syncId)
    expect(ever.has('secret.txt') || ever.has('s2.txt')).toBe(false)
    expect(await hasObject(syncId, blob)).toBe(false)
    // the synced folder renamed between the delete and the purge
    const m = await freshFolder('r5m', { 'a.txt': 'a bytes\n', 'b.txt': 'b\n' })
    const t = files().remove(aliceId, `${m.base}/a.txt`)
    await receive(m.syncId)
    files().move(aliceId, m.base, `${folder}/r5m-renamed`, 'fail')
    files().purgeTrash(t.trashId, ownerId)
    expect(purgeItems(h.ctx.db, m.syncId)).toMatchObject([{ path: 'a.txt', why: 'deleted' }])
  }, 60_000)

  test('medium 7: a file made again at the purged path keeps its own history; medium 10: an empty repo in place of .old gives way', async () => {
    const { syncId, base } = await freshFolder('r7', { 'f.txt': 'first bytes\n', 'o.txt': 'o\n' })
    const t = files().remove(aliceId, `${base}/f.txt`)
    await receive(syncId)
    put(aliceId, `${base}/f.txt`, 'second v1\n')
    await receive(syncId)
    put(aliceId, `${base}/f.txt`, 'second v2 longer\n')
    await receive(syncId)
    files().purgeTrash(t.trashId, ownerId)
    expect(await purgeRoot(sync(), syncId)).toBe('rewritten')
    const contents = new Set<string>()
    for (const c of await commitsAll(syncId)) { const r = await sync().repo(syncId).run(['show', `${c}:f.txt`], { okCodes: [128] }); if (r.code === 0) contents.add(r.stdout.toString()) }
    expect(contents.has('first bytes\n')).toBe(false)
    expect(contents.has('second v1\n')).toBe(true)
    // a cut-off swap whose live repo was made again empty: the .old (with refs) comes back
    const p = repoPaths(h.ctx, syncId)
    const main0 = await head(syncId)
    fs.renameSync(p.live, p.old)
    await sync().repo(syncId).init()
    recoverRewrites(h.ctx)
    expect(await head(syncId)).toBe(main0)
    expect(fs.existsSync(p.old)).toBe(false)
  }, 60_000)

  test('medium 6: a deleted account\'s folder starts again with its files', async () => {
    const m = await addMember(h, owner, { username: 'fred' })
    const pr = await m.client.call('POST', '/api/projects', { name: 'Mine fred', scope: 'personal', instructions: '' })
    const pf = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(pr.id) as { folder_path: string }).folder_path
    const chat = (await m.client.call('POST', '/api/chats', { projectId: pr.id })).id
    files().save(m.id, `${pf}/a.txt`, 'one\n', null)
    const syncId = (await m.client.call('POST', '/api/sync/link', { chatId: chat })).syncId
    expect((await owner.try('DELETE', `/api/admin/users/${m.id}`)).status).toBe(204)
    expect(await purgeRoot(sync(), syncId)).toBe('restarted')
    expect([...(await pathsEver(syncId))]).toEqual(['a.txt'])
  }, 60_000)
})

/** A send from alice's computer on `base` (the folder sync's desktop app): files as a zip. */
async function sendFrom(syncId: string, base: string, f: Record<string, string>, deletes: string[] = []): Promise<any> {
  const form = new FormData()
  form.set('meta', JSON.stringify({ chatId: aliceChat, base, deletes }))
  form.set('file', new File([new Uint8Array(rawZip(Object.entries(f).map(([name, d]) => ({ name, data: Buffer.from(d) }))))], 'send.zip'))
  const res = await h.fetch(`/api/sync/${syncId}/send`, { method: 'POST', body: form, headers: { cookie: alice.cookie!, 'x-mycel-csrf': '1' } })
  expect(res.status).toBe(200)
  return res.json()
}
const lines = (n: number, at: Record<number, string> = {}) => Array.from({ length: n }, (_, i) => at[i] ?? `line ${i}`).join('\n') + '\n'

describe('audit of folder sync (purge)', () => {
  test('the fallback start again keeps a waiting text conflict on a path that stays as a conflict copy', async () => {
    const { syncId, base } = await freshFolder('fb1', { 'doc.txt': lines(10), 'gone.txt': 'g\n' })
    const old = (await head(syncId))!
    put(aliceId, `${base}/doc.txt`, lines(10, { 3: 'team' }))
    await receive(syncId)
    const r = await sendFrom(syncId, old, { 'doc.txt': lines(10, { 3: 'computer' }) })
    expect(r.conflicts).toEqual(['doc.txt'])
    expect(openPendingRows(h.ctx, syncId)).toHaveLength(1)
    const { trashId } = files().remove(aliceId, `${base}/gone.txt`)
    await receive(syncId)
    files().purgeTrash(trashId, ownerId)
    h.ctx.db.query('UPDATE sync_roots SET purge_due = ? WHERE id = ?').run(JSON.stringify(purgeItems(h.ctx.db, syncId).map((i) => ({ ...i, failed: 6 }))), syncId)
    rewriteHooks.build = () => { throw new Error('test: the rewrite fails') }
    expect(await purgeRoot(sync(), syncId)).toBe('restarted')
    expect(openPendingRows(h.ctx, syncId)).toHaveLength(0)
    // the team file stays; the computer's version is next to it as a conflict copy
    expect(fs.readFileSync(teamFile('fb1/doc.txt'), 'utf8')).toBe(lines(10, { 3: 'team' }))
    const copies = fs.readdirSync(teamFile('fb1')).filter((n) => n.startsWith('doc (') && n.endsWith('.txt'))
    expect(copies).toHaveLength(1)
    expect(fs.readFileSync(teamFile(`fb1/${copies[0]}`), 'utf8')).toBe(lines(10, { 3: 'computer' }))
    expect(fs.existsSync(teamFile('fb1/gone.txt'))).toBe(false)
  }, 60_000)

  test('an offline edit of a file deleted for good is a conflict copy; the file does not come back (waiting and rewritten); its bytes never come back', async () => {
    const { syncId, base } = await freshFolder('off1', { 'a.txt': 'a\n', 'secret.txt': 'top secret\n', 'other.txt': 'o\n' })
    const old = (await head(syncId))!
    const { trashId } = files().remove(aliceId, `${base}/secret.txt`)
    await receive(syncId)
    files().purgeTrash(trashId, ownerId)
    // waiting for the night: the computer on its older point sends an edit, and the purged bytes at another name
    const r = await sendFrom(syncId, old, { 'secret.txt': 'top secret, edited offline\n', 'copy/secret.txt': 'top secret\n' })
    expect(fs.existsSync(teamFile('off1/secret.txt'))).toBe(false)
    expect(fs.existsSync(teamFile('off1/copy/secret.txt'))).toBe(false)
    expect((await git(syncId, ['ls-tree', '-r', '--name-only', 'main'])).split('\n')).not.toContain('secret.txt')
    const k = (r.keptBoth as { path: string; copy: string }[]).find((x) => x.path === 'secret.txt')
    expect(k).toBeDefined()
    expect(k!.copy).not.toBe('secret.txt')
    expect(fs.readFileSync(teamFile(`off1/${k!.copy}`), 'utf8')).toBe('top secret, edited offline\n')
    // after the night's rewrite: the old point maps to one without the file; an edit from it is still a copy
    expect(await purgeRoot(sync(), syncId)).toBe('rewritten')
    const r2 = await sendFrom(syncId, old, { 'secret.txt': 'edited offline again\n' })
    expect(fs.existsSync(teamFile('off1/secret.txt'))).toBe(false)
    const k2 = (r2.keptBoth as { path: string; copy: string }[]).find((x) => x.path === 'secret.txt')
    expect(k2).toBeDefined()
    expect(fs.readFileSync(teamFile(`off1/${k2!.copy}`), 'utf8')).toBe('edited offline again\n')
    // a file made at another path on the same old point still goes in (only the purged path is held back)
    const r3 = await sendFrom(syncId, old, { 'new.txt': 'n\n' })
    expect(r3.applied).toContain('new.txt')
  }, 60_000)
})
