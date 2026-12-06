// Folder sync, PR 1b: the merge of a send whose base is not main (server/src/sync/merge.ts, pending.ts, service.ts
// mergeApply; plan docs/AGENTS/plan/20261202-0756-terminal-project-git.md "Applying a send" steps 5-7). Fixture: alice
// owns the team project "Merge"; the team side is changed with TeamFiles as on the Files screen.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { rawZip } from '../lib/sync-zip'
import { componentC } from '../../server/src/team-files/component'
import { configureSyncGit, GitError, syncGit } from '../../server/src/sync/git'
import { syncClock, syncOf, pairMoves } from '../../server/src/sync/service'
import { copyPathFor, MERGE_LIMITS, mergeByPath, mergeSend, parseMergeTree, renamesOffFor, renamesOffHonored, type Entries } from '../../server/src/sync/merge'
import { hasMarkers, keptLine, markPendingRead, markPendingWrite, type PendingRow } from '../../server/src/sync/pending'
import { GitRepo, blobOid, type TreeEntry } from '../../server/src/sync/tree'
import { getChatRuntime } from '../../server/src/chat/runtime'
import { personLocale } from '../../server/src/files/media-text'

let h: Harness
let alice: Client
let aliceId: string
let folder: string, chat: string, syncId: string

const files = () => componentC(h.ctx).files
const sha = (b: string | Buffer) => crypto.createHash('sha256').update(b).digest('hex')
const teamFile = (rel: string) => path.join(files().root, folder, rel)
const read = (rel: string) => fs.readFileSync(teamFile(rel), 'utf8')
const pendingRow = (id: string) => h.ctx.db.query('SELECT * FROM sync_pending WHERE id = ?').get(id) as PendingRow
/** turn A of the chat read the whole of chat:sync/<id>/<rel> (sync/place.ts marks it so) */
const readConflict = (id: string, rel: string, turn = 'turn-A') => markPendingRead(h.ctx, pendingRow(id), rel, turn)
/** that turn writes the team file with its write tool (the write hook keeps the blob it wrote) */
const turnWrites = (id: string, rel: string, text: string, turn = 'turn-A') => { put(rel, text); markPendingWrite(h.ctx, pendingRow(id), rel, turn, blobOid(Buffer.from(text))) }
const put = (rel: string, text: string) => files().save(aliceId, `${folder}/${rel}`, text, fs.existsSync(teamFile(rel)) ? sha(fs.readFileSync(teamFile(rel))) : null)
const zipOf = (f: Record<string, string | Buffer>) => rawZip(Object.entries(f).map(([name, d]) => ({ name, data: Buffer.isBuffer(d) ? d : Buffer.from(d) })))
const repo = () => syncOf(h.ctx).repo(syncId)
const git = async (args: string[]) => (await repo().run(args)).stdout.toString()
const head = async () => (await repo().ref('refs/heads/main'))!
const tree = async (ref = 'main') => (await git(['ls-tree', '-r', '-z', '--name-only', ref])).split('\0').filter(Boolean)
/** the old path's event: a move says where it went (a delete would go to the trash) */
const movedTo = (rel: string) => (h.ctx.db.query("SELECT detail FROM file_events WHERE path = ? AND action = 'delete' ORDER BY id DESC LIMIT 1").get(`${folder}/${rel}`) as { detail: string } | null)?.detail

async function send(meta: Record<string, unknown>, zip?: Buffer) {
  const form = new FormData()
  form.set('meta', JSON.stringify({ chatId: chat, deletes: [], ...meta }))
  form.set('file', new File([new Uint8Array(zip ?? Buffer.alloc(0))], 'send.zip'))
  const res = await h.fetch(`/api/sync/${syncId}/send`, { method: 'POST', body: form, headers: { cookie: alice.cookie!, 'x-mycel-csrf': '1' } })
  return { status: res.status, body: await res.json() as any }
}
/** a sync call (changes) after the team-side edits: main takes them */
const sync = async () => { const r = await alice.raw('GET', `/api/sync/${syncId}/changes?chatId=${chat}`); expect(r.status).toBe(200); await r.arrayBuffer(); return head() }
/** a point the computer has, then team edits; the send goes on that older point */
async function onOlder(team: () => void): Promise<string> { const base = await sync(); team(); return base }

const lines = (n: number, at: Record<number, string> = {}) => Array.from({ length: n }, (_, i) => at[i] ?? `line ${i}`).join('\n') + '\n'

beforeAll(async () => {
  configureSyncGit(undefined)
  h = await harness('b-sync-merge')
  const owner = await withOwner(h)
  const a = await addMember(h, owner, { username: 'alice' })
  alice = a.client; aliceId = a.id
  const p = await alice.call('POST', '/api/projects', { name: 'Merge', scope: 'team', instructions: '', participants: [] })
  folder = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(p.id) as { folder_path: string }).folder_path
  chat = (await alice.call('POST', '/api/chats', { projectId: p.id })).id
  put('index.html', '<h1>x</h1>\n')
  syncId = (await alice.call('POST', '/api/sync/link', { chatId: chat })).syncId
}, 60_000)
afterAll(() => h.close())
afterEach(() => { syncClock.now = () => Date.now(); MERGE_LIMITS.timeoutMs = 10_000; MERGE_LIMITS.textBytes = 512 * 1024; MERGE_LIMITS.textLines = 20_000 })

describe('merge', () => {
  test('clean: both changes in one file; a merge commit with both parents; own is the computer\'s commit', async () => {
    put('src/a.js', lines(20))
    const base = await onOlder(() => put('src/a.js', lines(20, { 1: 'team' })))
    const r = await send({ base }, zipOf({ 'src/a.js': lines(20, { 18: 'computer' }), 'src/b.js': 'b\n' }))
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ conflicts: [], keptBoth: [] })
    expect(r.body.applied.sort()).toEqual(['src/a.js', 'src/b.js'])
    expect(read('src/a.js')).toBe(lines(20, { 1: 'team', 18: 'computer' }))
    const parents = (await git(['log', '-1', '--format=%P', 'main'])).trim().split(' ')
    expect(parents).toHaveLength(2)
    expect(parents[1]).toBe(r.body.own)
    expect(r.body.head).toBe(await head())
    // own holds the computer's files exactly; head also the team's line
    expect((await repo().blob((await git(['rev-parse', `${r.body.own}:src/a.js`])).trim())).toString()).toBe(lines(20, { 18: 'computer' }))
    const s = (await git(['log', '-1', '--format=%an|%s', 'main'])).trim()
    expect(s).toBe(`${aliceId}|2 files changed on a computer`)
  })

  test('text conflict: clean files written now, the team file stays, a pending row and refs; the AI\'s combined file closes it at the next sync', async () => {
    put('c.html', lines(5))
    const base = await onOlder(() => put('c.html', lines(5, { 2: 'team' })))
    const r = await send({ base }, zipOf({ 'c.html': lines(5, { 2: 'computer' }), 'clean.txt': 'clean\n' }))
    expect(r.status).toBe(200)
    expect(r.body.conflicts).toEqual(['c.html'])
    expect(r.body.applied).toEqual(['clean.txt'])
    expect(read('c.html')).toBe(lines(5, { 2: 'team' }))
    expect(read('clean.txt')).toBe('clean\n')
    const id = r.body.pendingId as string
    const row = h.ctx.db.query('SELECT root_id, user_id, chat_id, ref, conflicts_json, done_at FROM sync_pending WHERE id = ?').get(id) as any
    expect(row).toMatchObject({ root_id: syncId, user_id: aliceId, chat_id: chat, ref: `refs/pending/${id}`, done_at: null })
    expect(await repo().ref(`refs/pending/${id}`)).toBe(r.body.own)
    const c = JSON.parse(row.conflicts_json)[0]
    const markers = (await repo().blob(c.merged)).toString()
    expect(hasMarkers(markers)).toBe(true)
    expect(markers).toContain('team')
    expect(markers).toContain('computer')
    // main: one parent (the merge comes when combined)
    expect((await git(['log', '-1', '--format=%P', 'main'])).trim().split(' ')).toHaveLength(1)
    // a sync with the file not combined yet: still open
    await sync()
    expect((h.ctx.db.query('SELECT done_at FROM sync_pending WHERE id = ?').get(id) as any).done_at).toBeNull()
    // the chat's turn reads the conflict at chat:sync/ (only then does a later write count as its combine)
    readConflict(id, 'c.html')
    // a file with markers still in it does not count
    turnWrites(id, 'c.html', markers)
    await sync()
    expect((h.ctx.db.query('SELECT done_at FROM sync_pending WHERE id = ?').get(id) as any).done_at).toBeNull()
    // the AI's turn that read it writes the combined file
    turnWrites(id, 'c.html', lines(5, { 2: 'team and computer' }))
    const after = await sync()
    expect((h.ctx.db.query('SELECT done_at FROM sync_pending WHERE id = ?').get(id) as any).done_at).toBeTruthy()
    const parents = (await git(['log', '-1', '--format=%P', after])).trim().split(' ')
    expect(parents).toHaveLength(2)
    expect(parents[1]).toBe(r.body.own)
    expect(await repo().ref(`refs/pending/${id}`)).toBeNull()
    expect(await repo().ref(`refs/pending-markers/${id}`)).toBeNull()
  })

  test('a team file changed with no read of chat:sync/ (an edit in Files, another chat\'s AI) is no combine: the computer\'s version becomes a conflict copy at once, with the step line', async () => {
    const rt = getChatRuntime(h.ctx)
    rt.store.insertMessage({ chatId: chat, parentId: null, role: 'assistant', authorId: null, content: 'ok', status: 'done' })
    put('edit.html', lines(3))
    const base = await onOlder(() => put('edit.html', lines(3, { 1: 'team' })))
    const r = await send({ base }, zipOf({ 'edit.html': lines(3, { 1: 'computer' }) }))
    const id = r.body.pendingId as string
    expect(id).toBeTruthy()
    // someone edits the team file by hand (nobody read the conflict)
    put('edit.html', lines(3, { 1: 'phone edit' }))
    const after = await sync()
    expect((h.ctx.db.query('SELECT done_at FROM sync_pending WHERE id = ?').get(id) as any).done_at).toBeTruthy()
    // no merge: main's last point has one parent, and the computer's side is kept as a copy
    expect((await git(['log', '-1', '--format=%P', after])).trim().split(' ')).toHaveLength(1)
    expect(read('edit.html')).toBe(lines(3, { 1: 'phone edit' }))
    const copy = fs.readdirSync(teamFile('.')).find((n) => n.startsWith('edit (') && n.endsWith(').html'))!
    expect(read(copy)).toBe(lines(3, { 1: 'computer' }))
    const msg = h.ctx.db.query("SELECT steps FROM messages WHERE chat_id = ? AND role = 'assistant' ORDER BY created_at DESC LIMIT 1").get(chat) as { steps: string }
    expect(JSON.parse(msg.steps).some((s: any) => s.id === `sync-${id}`)).toBe(true)
    expect(await repo().ref(`refs/pending/${id}`)).toBeNull()
  })

  test('read by the chat\'s turn, then edited in Files (not that turn\'s write): a conflict copy, not the combine', async () => {
    put('pre.html', lines(3))
    const base = await onOlder(() => put('pre.html', lines(3, { 1: 'team' })))
    const r = await send({ base }, zipOf({ 'pre.html': lines(3, { 1: 'computer' }) }))
    const id = r.body.pendingId as string
    readConflict(id, 'pre.html')
    // a person edits the team file in Files: no marker, but not the reading turn's write
    put('pre.html', lines(3, { 1: 'edited in Files' }))
    const after = await sync()
    expect((h.ctx.db.query('SELECT done_at FROM sync_pending WHERE id = ?').get(id) as any).done_at).toBeTruthy()
    expect((await git(['log', '-1', '--format=%P', after])).trim().split(' ')).toHaveLength(1)
    const copy = fs.readdirSync(teamFile('.')).find((n) => n.startsWith('pre (') && n.endsWith(').html'))!
    expect(read(copy)).toBe(lines(3, { 1: 'computer' }))
  })

  test('a write by another turn than the one that read it is no combine either', async () => {
    put('two.html', lines(3))
    const base = await onOlder(() => put('two.html', lines(3, { 1: 'team' })))
    const r = await send({ base }, zipOf({ 'two.html': lines(3, { 1: 'computer' }) }))
    const id = r.body.pendingId as string
    readConflict(id, 'two.html', 'turn-A')
    turnWrites(id, 'two.html', lines(3, { 1: 'team and computer' }), 'turn-B')
    await sync()
    expect((h.ctx.db.query('SELECT done_at FROM sync_pending WHERE id = ?').get(id) as any).done_at).toBeTruthy()
    expect(fs.readdirSync(teamFile('.')).some((n) => n.startsWith('two ('))).toBe(true)
  })

  test('over the size or line limit, both changed: keep both, not merged', async () => {
    MERGE_LIMITS.textLines = 10
    put('big.txt', lines(12))
    const base = await onOlder(() => put('big.txt', lines(12, { 0: 'team' })))
    const r = await send({ base }, zipOf({ 'big.txt': lines(12, { 11: 'computer' }) }))
    expect(r.body.conflicts).toEqual([])
    expect(r.body.keptBoth).toHaveLength(1)
    expect(r.body.keptBoth[0].path).toBe('big.txt')
    expect(read('big.txt')).toBe(lines(12, { 0: 'team' }))
    expect(read(r.body.keptBoth[0].copy)).toBe(lines(12, { 11: 'computer' }))
    MERGE_LIMITS.textLines = 20_000
    MERGE_LIMITS.textBytes = 50
    put('big2.txt', lines(8))
    const base2 = await onOlder(() => put('big2.txt', lines(8, { 0: 'team' })))
    const r2 = await send({ base: base2 }, zipOf({ 'big2.txt': lines(8, { 7: 'computer' }) }))
    expect(r2.body.keptBoth.map((k: any) => k.path)).toEqual(['big2.txt'])
  })

  test('binary both changed: keep both', async () => {
    const bin = (n: number) => Buffer.from([0, 1, 2, n])
    fs.writeFileSync(teamFile('data.bin'), bin(1))
    const base = await onOlder(() => fs.writeFileSync(teamFile('data.bin'), bin(2)))
    const r = await send({ base }, zipOf({ 'data.bin': bin(3) }))
    expect(r.body.keptBoth).toHaveLength(1)
    expect(fs.readFileSync(teamFile('data.bin')).equals(bin(2))).toBe(true)
    expect(fs.readFileSync(teamFile(r.body.keptBoth[0].copy)).equals(bin(3))).toBe(true)
  })

  test('timeout: keep both where both changed; a change only the computer made is written', async () => {
    put('t.txt', lines(5))
    put('t2.txt', 'one\n')
    const base = await onOlder(() => put('t.txt', lines(5, { 0: 'team' })))
    // git's merge out of time, every time: a 1 ms limit raced git's exit (a quick merge-tree on a busy runner finished
    // first and merged cleanly, merge queue 2026-12-05), so the call answers as runGit does when its timer fires
    const run = GitRepo.prototype.run
    GitRepo.prototype.run = function (this: GitRepo, args, o) {
      return args.includes('merge-tree') ? Promise.reject(new GitError(args, null, '', 'timeout')) : run.call(this, args, o)
    }
    let r: Awaited<ReturnType<typeof send>>
    try { r = await send({ base }, zipOf({ 't.txt': lines(5, { 4: 'computer' }), 't2.txt': 'two\n' })) } finally { GitRepo.prototype.run = run }
    expect(r.status).toBe(200)
    expect(r.body.applied).toEqual(['t2.txt'])
    expect(r.body.keptBoth.map((k: any) => k.path)).toEqual(['t.txt'])
    expect(read('t.txt')).toBe(lines(5, { 0: 'team' }))
    expect(read(r.body.keptBoth[0].copy)).toBe(lines(5, { 4: 'computer' }))
    expect(read('t2.txt')).toBe('two\n')
  })

  test('file/folder: the team\'s file stays, the computer\'s folder is kept as a conflict copy; no invented name reaches the tree', async () => {
    const base = await onOlder(() => put('d', 'a file\n'))
    const r = await send({ base }, zipOf({ 'd/x.js': 'x\n' }))
    expect(r.status).toBe(200)
    expect(read('d')).toBe('a file\n')
    expect(r.body.keptBoth).toHaveLength(1)
    const copy = r.body.keptBoth[0].copy as string
    expect(copy).toMatch(/^d \(.+ - ALICE \d{4}-\d\d-\d\d \d\d\.\d\d\)\/x\.js$/)
    expect(read(copy)).toBe('x\n')
    expect((await tree()).some((p) => p.includes('~'))).toBe(false)
    // the other way: the team made a folder, the computer a file of that name
    const base2 = await onOlder(() => put('e/y.js', 'y\n'))
    const r2 = await send({ base: base2 }, zipOf({ e: 'a file e\n' }))
    expect(r2.status).toBe(200)
    expect(read('e/y.js')).toBe('y\n')
    expect(read(r2.body.keptBoth[0].copy)).toBe('a file e\n')
    expect((await tree()).some((p) => p.includes('~'))).toBe(false)
  })

  test('rename/rename: both names stay with the bytes; the old name is gone', async () => {
    put('r.txt', 'renamed bytes\n')
    const base = await onOlder(() => files().move(aliceId, `${folder}/r.txt`, `${folder}/r3.txt`, 'fail'))
    const r = await send({ base, deletes: ['r.txt'] }, zipOf({ 'r2.txt': 'renamed bytes\n' }))
    expect(r.status).toBe(200)
    const t = await tree()
    expect(t).toContain('r2.txt')
    expect(t).toContain('r3.txt')
    expect(t).not.toContain('r.txt')
    expect(read('r2.txt')).toBe('renamed bytes\n')
    expect(fs.existsSync(teamFile('r.txt'))).toBe(false)
  })

  test('edit against delete: the edit wins on either side', async () => {
    put('e1.txt', 'e1\n'); put('e2.txt', 'e2\n')
    const base = await onOlder(() => { files().remove(aliceId, `${folder}/e1.txt`, null); put('e2.txt', 'e2 team\n') })
    const r = await send({ base, deletes: ['e2.txt'] }, zipOf({ 'e1.txt': 'e1 computer\n' }))
    expect(r.status).toBe(200)
    expect(read('e1.txt')).toBe('e1 computer\n')
    expect(read('e2.txt')).toBe('e2 team\n')
    const t = await tree()
    expect(t).toContain('e1.txt')
    expect(t).toContain('e2.txt')
  })

  test('a delete a folder restore made: the computer\'s edit on an older point is a conflict copy, the file does not come back', async () => {
    const before = await sync()
    put('rs/x.txt', 'x\n')
    const base = await sync()
    // Files › Version history: back to the point before x.txt (the restore removes it)
    const res = await alice.raw('POST', `/api/sync/${syncId}/restore`, { commit: before })
    expect(res.status).toBe(200)
    expect(fs.existsSync(teamFile('rs/x.txt'))).toBe(false)
    const r = await send({ base }, zipOf({ 'rs/x.txt': 'x computer\n' }))
    expect(r.status).toBe(200)
    expect(fs.existsSync(teamFile('rs/x.txt'))).toBe(false)
    expect(await tree()).not.toContain('rs/x.txt')
    const k = (r.body.keptBoth as { path: string; copy: string }[]).find((x) => x.path === 'rs/x.txt')
    expect(k).toBeDefined()
    expect(k!.copy).not.toBe('rs/x.txt')
    expect(read(k!.copy)).toBe('x computer\n')
  })

  test('a new name that is the team\'s name on a Mac or Windows: nothing written, needsCombine names it', async () => {
    const base = await onOlder(() => put('case/logo.txt', 'team\n'))
    const r = await send({ base }, zipOf({ 'case/Logo.txt': 'computer\n' }))
    expect(r.status).toBe(200)
    expect(r.body.needsCombine.paths).toEqual(['case/Logo.txt'])
    expect(read('case/logo.txt')).toBe('team\n')
    expect(await tree()).not.toContain('case/Logo.txt')
  })

  test('moves: a delete and a new file with the same bytes are one Files move (fast path and merge)', async () => {
    put('m/a.txt', 'move me\n')
    let base = await sync()
    const r = await send({ base, deletes: ['m/a.txt'] }, zipOf({ 'm2/a.txt': 'move me\n' }))
    expect(r.body.applied.sort()).toEqual(['m/a.txt', 'm2/a.txt'])
    expect(read('m2/a.txt')).toBe('move me\n')
    expect(fs.existsSync(teamFile('m/a.txt'))).toBe(false)
    // a move, not a delete to the trash
    expect(JSON.parse(movedTo('m/a.txt')!)).toMatchObject({ movedTo: `${folder}/m2/a.txt`, tool: 'sync' })
    // on an older base
    put('m3/b.txt', 'move me too\n')
    base = await onOlder(() => put('other.txt', 'o\n'))
    const r2 = await send({ base, deletes: ['m3/b.txt'] }, zipOf({ 'm4/b.txt': 'move me too\n' }))
    expect(r2.body.applied.sort()).toEqual(['m3/b.txt', 'm4/b.txt'])
    expect(JSON.parse(movedTo('m3/b.txt')!)).toMatchObject({ movedTo: `${folder}/m4/b.txt` })
    expect(pairMoves([{ path: 'a', sha256: 'x' }, { path: 'b', sha256: null }], [{ path: 'c', sha256: 'x' }, { path: 'd', sha256: 'x' }])).toEqual(new Map([['c', 'a']]))
  })

  test('24 h fallback: the team version stays, the computer\'s becomes a conflict copy, refs deleted, one step line', async () => {
    const rt = getChatRuntime(h.ctx)
    rt.store.insertMessage({ chatId: chat, parentId: null, role: 'assistant', authorId: null, content: 'ok', status: 'done' })
    put('late.html', lines(3))
    const base = await onOlder(() => put('late.html', lines(3, { 1: 'team' })))
    const r = await send({ base }, zipOf({ 'late.html': lines(3, { 1: 'computer' }) }))
    const id = r.body.pendingId as string
    expect(id).toBeTruthy()
    syncClock.now = () => Date.now() + 25 * 3600_000
    await sync()
    expect((h.ctx.db.query('SELECT done_at FROM sync_pending WHERE id = ?').get(id) as any).done_at).toBeTruthy()
    expect(await repo().ref(`refs/pending/${id}`)).toBeNull()
    expect(await repo().ref(`refs/pending-markers/${id}`)).toBeNull()
    expect(read('late.html')).toBe(lines(3, { 1: 'team' }))
    const copy = fs.readdirSync(teamFile('.')).find((n) => n.startsWith('late (') && n.endsWith(').html'))!
    expect(copy).toMatch(/^late \(.+ - ALICE \d{4}-\d\d-\d\d \d\d\.\d\d\)\.html$/)
    expect(read(copy)).toBe(lines(3, { 1: 'computer' }))
    const msg = h.ctx.db.query("SELECT steps FROM messages WHERE chat_id = ? AND role = 'assistant' ORDER BY created_at DESC LIMIT 1").get(chat) as { steps: string }
    const step = JSON.parse(msg.steps).find((s: any) => s.id === `sync-${id}`)
    // a project chat is shared: the file names only for those who may see the paths (sv)
    // in the turn person's language
    const locale = personLocale(h.ctx.db, aliceId)
    expect(step.label).not.toContain('late')
    expect(step.sv.label).toBe(keptLine('ALICE', [{ path: 'late.html', copy }], locale))
    expect(step.sv.label).toContain(copy)
    expect(step.sv.paths).toEqual([`${folder}/late.html`, `${folder}/${copy}`])
    // the next sync records the copy
    await sync()
    expect(await tree()).toContain(copy)
  })
})

describe('merge pieces', () => {
  const E = (o: Record<string, string>): Entries => new Map(Object.entries(o).map(([p, oid]) => [p, { path: p, mode: '100644', oid } as TreeEntry]))
  const name = (s: string) => `${s} (copy)`

  test('parseMergeTree reads the tree, the stages and the conflict types', () => {
    const out = Buffer.from(['t'.repeat(40), '100644 aaa 2\tf.txt', '100644 bbb 3\tf.txt', '', '1', 'f.txt', 'CONFLICT (contents)', 'CONFLICT (content): x\n', '2', 'd~main', 'd', 'CONFLICT (file/directory)', 'words\n', ''].join('\0'))
    const p = parseMergeTree(out)
    expect(p.tree).toBe('t'.repeat(40))
    expect(p.stages.get('f.txt')!.get(3)!.oid).toBe('bbb')
    expect(p.messages).toEqual([{ paths: ['f.txt'], type: 'CONFLICT (contents)' }, { paths: ['d~main', 'd'], type: 'CONFLICT (file/directory)' }])
  })

  test('copyPathFor names the part that clashes', () => {
    expect(copyPathFor('d/x.js', E({ d: '1' }), name)).toBe('d (copy)/x.js')
    expect(copyPathFor('e', E({ 'e/y.js': '1' }), name)).toBe('e (copy)')
  })

  test('mergeByPath: one side keeps its change, both changed keep both, edit beats delete', () => {
    const B = E({ a: '1', b: '1', c: '1', d: '1' })
    const O = E({ a: '2', b: '1', d: '2' }) // team: edits a, deletes c, edits d
    const T = E({ a: '3', b: '3', c: '3', n: '9' }) // computer: edits a, b, c; deletes d; adds n
    const m = mergeByPath(B, O, T, name)
    expect(Object.fromEntries([...m.final].map(([p, e]) => [p, e.oid]))).toEqual({ a: '2', b: '3', c: '3', d: '2', n: '9' })
    expect(m.keepBoth.map((k) => k.at)).toEqual(['a'])
  })

  test('the restore seam: a team delete a restore made beats the computer\'s edit, which becomes a conflict copy', () => {
    const m = mergeByPath(E({ c: '1' }), E({}), E({ c: '3' }), name, (p) => p === 'c')
    expect(m.final.has('c')).toBe(false)
    expect(m.keepBoth).toEqual([{ at: 'c', copyAt: 'c (copy)', entry: { path: 'c (copy)', mode: '100644', oid: '3' } }])
  })

  test('rename detection is off over 1,000 added and deleted paths (where this git takes merge.renames=false)', async () => {
    const big = E(Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`f${i}`, '1'])))
    expect(renamesOffFor(new Map(), new Map(), big)).toBe(true)
    expect(renamesOffFor(new Map(), new Map(), E({ a: '1' }))).toBe(false)
    if (syncGit().state !== 'ok') return
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-'))
    try {
      const r = new GitRepo(path.join(dir, 'r.git'), dir, path.join(dir, 'tmp'))
      await r.init()
      const blob = async (s: string) => { await r.writeBlobs([Buffer.from(s)]); return blobOid(Buffer.from(s)) }
      const who = { name: 't', email: 't@users.invalid' }
      const one = await blob('same\n')
      const many = Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`m/f${i}.txt`, one]))
      const B = E({ 'a.txt': await blob(lines(30)), ...many })
      const O = E({ 'a.txt': await blob(lines(30, { 25: 'team' })), ...many })
      const T = E({ 'b.txt': await blob(lines(30, { 2: 'computer' })) })
      const commit = async (m: Entries, parents: string[]) => r.commit(await r.buildTree([...m.values()].sort((x, y) => (x.path < y.path ? -1 : 1))), parents, who, 'x')
      const base = await commit(B, [])
      const main = await commit(O, [base])
      const theirs = await commit(T, [base])
      const res = await mergeSend(r, { main, base, theirs, B, O, T, who, name })
      expect(res.renamesOff).toBe(true)
      // with rename detection the computer's edit of the renamed file would meet the team's edit in b.txt
      if (await renamesOffHonored(r)) {
        expect(res.final.has('a.txt')).toBe(true)
        expect(res.final.has('b.txt')).toBe(true)
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })

  test('the step line words, in six languages', () => {
    const kept = [{ path: 'src/index.html', copy: 'src/index (Conflict copy - Raka 2026-12-02 14.05).html' }]
    expect(keptLine('Raka', kept)).toBe("Raka's changes to index.html are kept as index (Conflict copy - Raka 2026-12-02 14.05).html.")
    for (const l of ['ko', 'id', 'ja', 'es', 'zh'] as const) { const s = keptLine('Raka', kept, l); expect(s).toContain('Raka'); expect(s).toContain('index (Conflict copy'); expect(s).not.toContain('{') }
  })
})
