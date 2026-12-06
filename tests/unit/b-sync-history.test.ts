// Folder sync, PR 3: the whole-folder history and restore on a real server (docs/decisions/20261203-folder-history.md;
// server/src/sync/history.ts, server/src/sync/restore.ts, server/src/routes/sync-history.ts). Fixture as
// b-sync-routes: alice writes the team project "Promo", bob reads only, carl is outside it, a guest of the project.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { addGuest } from './guest-lib'
import { rawZip } from '../lib/sync-zip'
import { componentC } from '../../server/src/team-files/component'
import { ensureFolderRow, writeFolderAccess } from '../../server/src/admin/folders'
import { configureSyncGit } from '../../server/src/sync/git'
import { syncHooks, syncOf } from '../../server/src/sync/service'
import { restoreHooks } from '../../server/src/sync/restore'
import { inProjectQueue } from '../../server/src/devenv/track'
import { readSendZip } from '../../server/src/sync/zip'

let h: Harness
let alice: Client, bob: Client, carl: Client, guest: Client
let ids: Record<'alice' | 'bob' | 'carl', string>
let projectId: string, folder: string, aliceChat: string, syncId: string

const files = () => componentC(h.ctx).files
/** a person's name as it is now */
const nm = (id: string) => (h.ctx.db.query('SELECT name FROM users WHERE id = ?').get(id) as { name: string }).name
const teamFile = (rel: string) => path.join(files().root, folder, rel)
const read = (rel: string) => fs.readFileSync(teamFile(rel), 'utf8')
const repo = () => syncOf(h.ctx).repo(syncId)
const head = () => repo().ref('refs/heads/main')
const tree = async (ref = 'main') => (await repo().run(['ls-tree', '-r', '--name-only', ref])).stdout.toString().trim().split('\n').filter(Boolean)
const zipOf = (f: Record<string, string>) => rawZip(Object.entries(f).map(([name, d]) => ({ name, data: Buffer.from(d) })))
const history = (c: Client, q = '') => c.try('GET', `/api/sync/${syncId}/history${q}`)
const restore = (c: Client, commit: string) => c.try('POST', `/api/sync/${syncId}/restore`, { commit })

async function send(meta: Record<string, unknown>, zip: Buffer) {
  const form = new FormData()
  form.set('meta', JSON.stringify(meta))
  form.set('file', new File([new Uint8Array(zip)], 'send.zip'))
  const res = await h.fetch(`/api/sync/${syncId}/send`, { method: 'POST', body: form, headers: { cookie: alice.cookie!, 'x-mycel-csrf': '1' } })
  return { status: res.status, body: await res.json() as any }
}
/** A sync call that commits the team folder's own changes (changes since main); returns the list. */
async function receive(since?: string): Promise<any> {
  const res = await alice.raw('GET', `/api/sync/${syncId}/changes?chatId=${aliceChat}${since ? `&since=${since}` : ''}`)
  const zip = Buffer.from(await res.arrayBuffer())
  return JSON.parse(readSendZip(zip, { total: 1 << 30, entry: 1 << 30, entries: 100_000 }).find((e) => e.path === 'changes.json')!.bytes.toString())
}

beforeAll(async () => {
  configureSyncGit(undefined)
  h = await harness('b-sync-history')
  const owner = await withOwner(h)
  const a = await addMember(h, owner, { username: 'alice' })
  const b = await addMember(h, owner, { username: 'bob' })
  const c = await addMember(h, owner, { username: 'carl' })
  alice = a.client; bob = b.client; carl = c.client
  ids = { alice: a.id, bob: b.id, carl: c.id }
  const p = await alice.call('POST', '/api/projects', { name: 'Promo', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: ids.bob }] })
  projectId = p.id
  folder = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(projectId) as { folder_path: string }).folder_path
  const row = ensureFolderRow(h.ctx.db, folder)
  const rules = (h.ctx.db.query('SELECT subject_type, subject_id, access FROM folder_rules WHERE folder_id = ?').all(row.id) as { subject_type: 'user' | 'group' | 'everyone'; subject_id: string | null; access: 'read' | 'write' | 'none' }[])
    .filter((r) => r.access !== 'none').map((r) => ({ subjectType: r.subject_type, subjectId: r.subject_id, access: r.subject_id === ids.bob ? 'read' as const : r.access as 'read' | 'write' }))
  writeFolderAccess(h.ctx.db, row.id, { rules: rules as never }, null)
  aliceChat = (await alice.call('POST', '/api/chats', { projectId })).id
  files().save(ids.alice, `${folder}/index.html`, '<h1>v1</h1>\n', null)
  files().save(ids.alice, `${folder}/src/scene1.js`, 'export const a = 1\n', null)
  files().save(ids.alice, `${folder}/finance/budget.txt`, 'secret\n', null)
  writeFolderAccess(h.ctx.db, ensureFolderRow(h.ctx.db, `${folder}/finance`).id, { rules: [{ subjectType: 'user', subjectId: ids.alice, access: 'write' }], limited: true }, null)
  syncId = (await alice.call('POST', '/api/sync/link', { chatId: aliceChat })).syncId
  guest = (await addGuest(h, owner, { username: 'gina', place: { kind: 'project', id: projectId } })).client
}, 60_000)
afterAll(() => h.close())
afterEach(() => { configureSyncGit(undefined); delete restoreHooks.afterJournal; delete syncHooks.afterHash })

describe('who sees the history', () => {
  test('the folder list: editors can restore, readers see the list only, people outside and guests see nothing', async () => {
    expect((await alice.call('GET', '/api/sync/folders')).folders).toEqual([{ syncId, folder, mode: 'trina', canRestore: true }])
    expect((await bob.call('GET', '/api/sync/folders')).folders).toEqual([{ syncId, folder, mode: 'trina', canRestore: false }])
    expect((await carl.call('GET', '/api/sync/folders')).folders).toEqual([])
    // a guest: refused by the guest allow-list, and the service lists nothing for a guest anyway
    expect((await guest.try('GET', '/api/sync/folders')).status).toBe(403)
  })

  test('the list and restore: read for the list, write for restore and restart', async () => {
    expect((await history(bob)).status).toBe(200)
    expect((await history(bob)).body.canRestore).toBe(false)
    expect((await history(carl)).status).toBe(404)
    expect((await history(guest)).status).toBe(403)
    const first = (await head())!
    const r = await restore(bob, first)
    expect(r.status).toBe(403)
    expect(r.body.error.params.reason).toBe('read_only')
    expect((await restore(carl, first)).status).toBe(404)
    expect((await bob.try('POST', `/api/sync/${syncId}/restart`)).status).toBe(403)
    // a commit that is not a point of the folder
    expect((await restore(alice, 'a'.repeat(40))).status).toBe(404)
    configureSyncGit(null)
    expect((await history(alice)).body.error.params.reason).toBe('git_missing')
  })
})

describe('the list', () => {
  test('newest first, names as they are now, file counts, the file names of a point; limited subfolders never named', async () => {
    const base = (await head())!
    expect((await send({ chatId: aliceChat, base }, zipOf({ 'index.html': '<h1>v2</h1>\n', 'src/scene2.js': 'b\n' }))).status).toBe(200)
    files().save(ids.alice, `${folder}/finance/budget.txt`, 'secret 2\n', null)
    files().save(ids.alice, `${folder}/notes.txt`, 'n\n', null)
    await receive()
    const list = (await history(bob)).body
    expect(list.points.map((p: { kind: string }) => p.kind)).toEqual(['team', 'computer', 'team'])
    // the oldest point is the team folder's own (its files before the first link), not a computer's first send
    expect(list.points.map((p: { first?: true }) => p.first)).toEqual([undefined, undefined, undefined])
    expect(list.points[1]).toMatchObject({ kind: 'computer', files: 2, people: [{ id: ids.alice, name: nm(ids.alice) }] })
    // the team point changed notes.txt and the limited budget.txt: bob sees one file and no name inside finance
    expect(list.points[0].files).toBe(1)
    const named = await bob.call('GET', `/api/sync/${syncId}/history/${list.points[0].commit}`)
    expect(named.files).toEqual([{ path: 'notes.txt', change: 'added' }])
    const open = await bob.call('GET', `/api/sync/${syncId}/history/${list.points[1].commit}`)
    expect(open.files).toEqual([{ path: 'index.html', change: 'changed' }, { path: 'src/scene2.js', change: 'added' }])
    expect(list).toMatchObject({ folder, mode: 'trina', maxBytes: 1024 ** 3, more: false })
    expect(list.bytes).toBeGreaterThan(0)
    // paging
    const p2 = (await history(bob, '?offset=1&limit=1')).body
    expect(p2.points.map((p: { commit: string }) => p.commit)).toEqual([list.points[1].commit])
    expect(p2.more).toBe(true)
    // renamed: the new name; deleted: Former member (null)
    const aliceName = nm(ids.alice)
    h.ctx.db.query('UPDATE users SET name = ? WHERE id = ?').run('Alice Kim', ids.alice)
    expect((await history(bob)).body.points[1].people).toEqual([{ id: ids.alice, name: 'Alice Kim' }])
    h.ctx.db.query('UPDATE users SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), ids.carl)
    const r = repo()
    const main = (await head())!
    const c = await r.commit(await r.treeOf(main), [main], { name: ids.carl, email: `${ids.carl}@users.invalid` }, '0 files changed on a computer')
    expect(await r.casRef('refs/heads/main', c, main)).toBe(true)
    expect((await history(bob)).body.points[0].people).toEqual([{ id: ids.carl, name: null }])
    h.ctx.db.query('UPDATE users SET name = ?, deleted_at = NULL WHERE id = ?').run(aliceName, ids.alice)
  })

  test('a merge reads as both people\'s changes combined', async () => {
    const r = repo()
    const main = (await head())!
    const side = await r.commit(await r.treeOf(main), [main], { name: ids.bob, email: `${ids.bob}@users.invalid` }, '1 file changed on a computer')
    const merge = await r.commit(await r.treeOf(main), [main, side], { name: ids.alice, email: `${ids.alice}@users.invalid` }, 'Changes combined')
    expect(await r.casRef('refs/heads/main', merge, main)).toBe(true)
    const p = (await history(bob)).body.points[0]
    expect(p.kind).toBe('merge')
    expect(p.people.map((x: { name: string }) => x.name)).toEqual([nm(ids.alice), nm(ids.bob)])
  })
})

describe('restore', () => {
  test('takes the lock, closes pending rows as conflict copies, writes versions and trash, leaves media and excluded files; undoable', async () => {
    await receive()
    const points = (await history(alice)).body.points as { commit: string; kind: string; at: string }[]
    const first = points.at(-1)!
    const before = await tree()
    const beforeIndex = read('index.html')
    const budgetBefore = read('finance/budget.txt')
    // media and an excluded name are not in the repo: they stay
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2 * 1024 * 1024, 1)])
    fs.writeFileSync(teamFile('big.png'), png)
    files().save(ids.alice, `${folder}/node_modules/x/index.js`, 'x\n', null)
    // a computer's change waiting to be combined (merge, PR 1b): a pending ref and row
    const r = repo()
    const main = (await head())!
    const [blob] = [await r.run(['hash-object', '-w', '--stdin'], { input: 'export const a = 99\n' })].map((x) => x.stdout.toString().trim())
    const entries = (await r.lsTree(await r.treeOf(main))).map((e) => (e.path === 'src/scene1.js' ? { ...e, oid: blob! } : e)) as never
    const pending = await r.commit(await r.buildTree(entries), [main], { name: ids.bob, email: `${ids.bob}@users.invalid` }, '1 file changed on a computer')
    await r.run(['update-ref', 'refs/pending/p1', pending])
    // the row as the merge writes it (pending.ts): each path with the team's, the computer's and the markers' blob
    const ours = (await r.lsTree(await r.treeOf(main))).find((e) => e.path === 'src/scene1.js')!.oid
    await r.run(['update-ref', 'refs/pending-markers/p1', pending])
    h.ctx.db.query('INSERT INTO sync_pending (id, root_id, user_id, chat_id, ref, conflicts_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('p1', syncId, ids.bob, null, 'refs/pending/p1', JSON.stringify([{ path: 'src/scene1.js', ours, theirs: blob, merged: blob }]), new Date().toISOString())
    // the lock: a box command holds the project's queue; the restore waits for it
    let release!: () => void
    const held = inProjectQueue(h.ctx, { id: projectId, folderPath: folder }, () => new Promise<void>((res) => { release = res }))
    let done = false
    const p = restore(alice, first.commit).then((x) => { done = true; return x })
    await new Promise((res) => setTimeout(res, 300))
    expect(done).toBe(false)
    release()
    await held
    const res = await p
    expect(res.status).toBe(200)
    expect(res.body.closed).toBe(1)
    expect(res.body.removed).toBeGreaterThan(0)
    // the folder is the point again
    expect(read('index.html')).toBe('<h1>v1</h1>\n')
    expect(fs.existsSync(teamFile('src/scene2.js'))).toBe(false)
    expect(fs.existsSync(teamFile('notes.txt'))).toBe(false)
    expect(fs.readFileSync(teamFile('big.png')).length).toBe(png.length)
    expect(fs.existsSync(teamFile('node_modules/x/index.js'))).toBe(true)
    expect(fs.readFileSync(teamFile('finance/budget.txt'), 'utf8')).toBe(budgetBefore)
    // the pending row: closed, its ref deleted, bob's version kept as a conflict copy
    expect(h.ctx.db.query('SELECT done_at FROM sync_pending WHERE id = ?').get('p1')).not.toEqual({ done_at: null })
    expect(await r.ref('refs/pending/p1')).toBeNull()
    expect(await r.ref('refs/pending-markers/p1')).toBeNull()
    const copy = fs.readdirSync(teamFile('src')).find((n) => n.startsWith('scene1 (') && n.includes(nm(ids.bob)))
    expect(copy).toBeTruthy()
    expect(read(`src/${copy}`)).toBe('export const a = 99\n')
    // versions: the replaced index.html keeps its earlier content; removed files are in the team trash
    const versions = h.ctx.db.query('SELECT COUNT(*) AS n FROM file_versions WHERE path = ?').get(`${folder}/index.html`) as { n: number }
    expect(versions.n).toBeGreaterThanOrEqual(2)
    const trash = files().trash(ids.alice, {}).items.map((i) => i.originalPath)
    expect(trash).toContain(`${folder}/src/scene2.js`)
    // one new point by alice
    const top = (await history(alice)).body.points[0]
    expect(top).toMatchObject({ kind: 'restore', people: [{ id: ids.alice, name: nm(ids.alice) }], restoredTo: first.at })
    expect(await head()).toBe(res.body.head)
    // the desktop app learns of it as received code (PR 2)
    const got = await receive(main)
    expect(got.restores).toEqual([{ commit: res.body.head, by: ids.alice, at: top.at, to: first.at }])
    // a computer still on the old point does not bring a removed file back: the merge (PR 1b) keeps its edit as a
    // conflict copy (the restore seam)
    const old = await send({ chatId: aliceChat, base: main }, zipOf({ 'src/scene2.js': 'b edited\n' }))
    expect(old.status).toBe(200)
    expect(old.body.needsCombine).toBeUndefined()
    expect(fs.existsSync(teamFile('src/scene2.js'))).toBe(false)
    const kept = (old.body.keptBoth as { path: string; copy: string }[]).find((k) => k.path === 'src/scene2.js')
    expect(kept && read(kept.copy)).toBe('b edited\n')
    // nothing is lost: restoring the point before the restore gives the folder back (the conflict copy, written after
    // that point, goes to the trash with it)
    const undo = await restore(alice, main)
    expect(undo.status).toBe(200)
    expect(read('index.html')).toBe(beforeIndex)
    expect((await tree()).filter((p) => !p.includes('Conflict')).sort()).toEqual(before.sort())
    const audits = h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'sync.restore'").get() as { n: number }
    expect(audits.n).toBe(2)
  }, 30_000)

  test('paths waiting to be removed for good are left out of the list and of a restore', async () => {
    const start = (await head())!
    files().save(ids.alice, `${folder}/purged.txt`, 'gone for good\n', null)
    await receive()
    const withIt = (await head())!
    files().remove(ids.alice, `${folder}/purged.txt`, null)
    await receive()
    h.ctx.db.query('UPDATE sync_roots SET purge_due = ? WHERE id = ?').run(JSON.stringify([{ path: 'purged.txt', sha256: 'x' }]), syncId)
    try {
      const points = (await history(alice)).body.points
      const at = points.find((p: { commit: string }) => p.commit === withIt)
      const named = (await alice.call('GET', `/api/sync/${syncId}/history/${withIt}`)).files as { path: string }[]
      expect(named.map((f) => f.path)).not.toContain('purged.txt')
      expect(at.files).toBe(named.length)
      expect((await restore(alice, withIt)).status).toBe(200)
      expect(fs.existsSync(teamFile('purged.txt'))).toBe(false)
      expect(await tree()).not.toContain('purged.txt')
    } finally { h.ctx.db.query('UPDATE sync_roots SET purge_due = NULL WHERE id = ?').run(syncId) }
    expect(start).toBeTruthy()
  })

  test('a file the restore would remove but someone changed meanwhile stays (an edit wins over the delete)', async () => {
    const before = (await head())!
    files().save(ids.alice, `${folder}/draft.txt`, 'v1\n', null)
    await receive()
    // the point has no draft.txt, so the restore removes it; the Files screen does not take the folder's lock, so an
    // edit can land after the restore's first step (the restore seam)
    restoreHooks.afterJournal = () => { fs.writeFileSync(teamFile('draft.txt'), 'edited meanwhile\n') }
    const res = await restore(alice, before)
    expect(res.status).toBe(200)
    expect(read('draft.txt')).toBe('edited meanwhile\n')
    expect(res.body.skipped).toContain('draft.txt')
    expect(files().trash(ids.alice, {}).items.map((i) => i.originalPath)).not.toContain(`${folder}/draft.txt`)
    // the restore's own point keeps main's entry (computers never read the file as removed by the restore); the next
    // sync call records the edit as a point
    expect((await repo().run(['show', `${res.body.head}:draft.txt`])).stdout.toString()).toBe('v1\n')
    await receive()
    expect((await repo().run(['show', 'main:draft.txt'])).stdout.toString()).toBe('edited meanwhile\n')
  })

  test('an edit between the hash and the remove also keeps the file (same size: the second lstat sees it)', async () => {
    const before = (await head())!
    files().save(ids.alice, `${folder}/late.txt`, 'v1\n', null)
    await receive()
    syncHooks.afterHash = (p) => { if (p === 'late.txt') fs.writeFileSync(teamFile('late.txt'), 'v2\n') }
    const res = await restore(alice, before)
    expect(res.status).toBe(200)
    expect(read('late.txt')).toBe('v2\n')
    expect(res.body.skipped).toContain('late.txt')
    await receive()
  })
})

describe('start the history again', () => {
  test('the folder now is the only point, earlier points are gone, files stay, an up-to-date computer keeps its base', async () => {
    const old = (await head())!
    const files0 = await tree()
    const r = await alice.try('POST', `/api/sync/${syncId}/restart`)
    expect(r.status).toBe(200)
    const list = (await history(bob)).body
    expect(list.points).toHaveLength(1)
    expect(list.points[0]).toMatchObject({ kind: 'restart', people: [{ id: ids.alice, name: nm(ids.alice) }] })
    expect(await tree()).toEqual(files0)
    expect(await repo().hasCommit(old)).toBe(false)
    expect(h.ctx.db.query('SELECT new_commit FROM sync_idmap WHERE root_id = ? AND old_commit = ?').get(syncId, old)).toEqual({ new_commit: r.body.head })
    const sent = await send({ chatId: aliceChat, base: old }, zipOf({ 'after.txt': 'a\n' }))
    expect(sent.body.needsCombine).toBeUndefined()
    expect(sent.body.applied).toEqual(['after.txt'])
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'sync.reroot'").get()).toEqual({ n: 1 })
  })
})
