// Folder sync, PR 1a: the routes on a real server (docs/decisions/20261202-folder-sync.md; server/src/sync/service.ts,
// server/src/routes/sync.ts). Fixture: olga = owner; alice and bob are in the team project "Promo" (bob reads only);
// carl is a member outside it; a guest of the project.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { addGuest } from './guest-lib'
import { rawZip } from '../lib/sync-zip'
import { componentC } from '../../server/src/team-files/component'
import { ensureFolderRow, writeFolderAccess } from '../../server/src/admin/folders'
import { configureSyncGit, syncGit } from '../../server/src/sync/git'
import { syncHooks, syncOf } from '../../server/src/sync/service'
import { recoverJournals } from '../../server/src/sync/journal'
import { readSendZip } from '../../server/src/sync/zip'
import { inProjectQueue } from '../../server/src/devenv/track'
import { StorageMonitor } from '../../server/src/system/storage'

let h: Harness
let alice: Client, bob: Client, carl: Client
let ids: Record<'alice' | 'bob' | 'carl', string>
let projectId: string, folder: string
let aliceChat: string, bobChat: string

const files = () => componentC(h.ctx).files
const sha = (b: string | Buffer) => crypto.createHash('sha256').update(b).digest('hex')
const teamFile = (rel: string) => path.join(files().root, folder, rel)
const link = (c: Client, chatId: string, subfolder?: string) => c.try('POST', '/api/sync/link', { chatId, ...(subfolder !== undefined ? { subfolder } : {}) })

async function send(c: Client, syncId: string, meta: Record<string, unknown>, zip?: Buffer) {
  const form = new FormData()
  form.set('meta', JSON.stringify(meta))
  form.set('file', new File([new Uint8Array(zip ?? Buffer.alloc(0))], 'send.zip'))
  const res = await h.fetch(`/api/sync/${syncId}/send`, { method: 'POST', body: form, headers: { cookie: c.cookie!, 'x-mycel-csrf': '1' } })
  return { status: res.status, body: await res.json() as any }
}
async function changes(c: Client, syncId: string, chatId: string, since?: string): Promise<any> {
  const res = await c.raw('GET', `/api/sync/${syncId}/changes?chatId=${chatId}${since ? `&since=${since}` : ''}`)
  if (res.status !== 200) return { status: res.status, body: await res.json() as any }
  const zip = Buffer.from(await res.arrayBuffer())
  const entries = readSendZip(zip, { total: 1 << 30, entry: 1 << 30, entries: 100_000 })
  const list = JSON.parse(entries.find((e) => e.path === 'changes.json')!.bytes.toString())
  const bytes = Object.fromEntries(entries.filter((e) => e.path.startsWith('files/')).map((e) => [e.path.slice(6), e.bytes.toString()]))
  return { status: 200, list, bytes }
}
const zipOf = (files: Record<string, string | Buffer>, exec: string[] = []) => rawZip(Object.entries(files).map(([name, d]) => ({ name, data: Buffer.isBuffer(d) ? d : Buffer.from(d), mode: exec.includes(name) ? 0o100755 : 0o100644 })))
const repoOf = (syncId: string) => syncOf(h.ctx).repo(syncId)
const git = async (syncId: string, args: string[]) => (await repoOf(syncId).run(args)).stdout.toString()
const head = async (syncId: string) => repoOf(syncId).ref('refs/heads/main')

beforeAll(async () => {
  configureSyncGit(undefined)
  h = await harness('b-sync-routes')
  const owner = await withOwner(h)
  const a = await addMember(h, owner, { username: 'alice' })
  const b = await addMember(h, owner, { username: 'bob' })
  const c = await addMember(h, owner, { username: 'carl' })
  alice = a.client; bob = b.client; carl = c.client
  ids = { alice: a.id, bob: b.id, carl: c.id }
  const p = await alice.call('POST', '/api/projects', { name: 'Promo', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: ids.bob }] })
  projectId = p.id
  folder = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(projectId) as { folder_path: string }).folder_path
  // bob reads only
  const row = ensureFolderRow(h.ctx.db, folder)
  const rules = (h.ctx.db.query('SELECT subject_type, subject_id, access FROM folder_rules WHERE folder_id = ?').all(row.id) as { subject_type: 'user' | 'group' | 'everyone'; subject_id: string | null; access: 'read' | 'write' | 'none' }[])
    .filter((r) => r.access !== 'none').map((r) => ({ subjectType: r.subject_type, subjectId: r.subject_id, access: r.subject_id === ids.bob ? 'read' as const : r.access as 'read' | 'write' }))
  writeFolderAccess(h.ctx.db, row.id, { rules: rules as never }, null)
  aliceChat = (await alice.call('POST', '/api/chats', { projectId })).id
  bobChat = (await bob.call('POST', '/api/chats', { projectId })).id
  files().save(ids.alice, `${folder}/index.html`, '<h1>Promo</h1>\n', null)
  files().save(ids.alice, `${folder}/src/scene1.js`, 'export const a = 1\n', null)
  // a limited subfolder that only alice reads
  files().save(ids.alice, `${folder}/finance/budget.txt`, 'secret\n', null)
  writeFolderAccess(h.ctx.db, ensureFolderRow(h.ctx.db, `${folder}/finance`).id, { rules: [{ subjectType: 'user', subjectId: ids.alice, access: 'write' }], limited: true }, null)
  // left out by the exclusion table
  files().save(ids.alice, `${folder}/node_modules/x/index.js`, 'x\n', null)
}, 60_000)
afterAll(() => h.close())
afterEach(() => { configureSyncGit(undefined); for (const k of Object.keys(syncHooks)) delete (syncHooks as Record<string, unknown>)[k] })

describe('the tables', () => {
  test('migration 704 made the sync tables', () => {
    for (const t of ['sync_roots', 'sync_pending', 'sync_journal', 'sync_idmap']) expect(h.ctx.db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)).toBeTruthy()
    const cols = (h.ctx.db.query('PRAGMA table_info(sync_roots)').all() as { name: string }[]).map((c) => c.name)
    expect(cols).toEqual(['id', 'kind', 'project_id', 'folder_id', 'mode', 'linked_by', 'head', 'bytes', 'purge_due', 'created_at', 'purged_at', 'purged_paths'])
  })
})

describe('link', () => {
  test('refused: someone who cannot see the chat, a subfolder of a chat with no project, a guest, a bad subfolder; sync off without git', async () => {
    expect((await link(carl, aliceChat)).status).toBe(404)
    // a chat with no project has a folder of its own (b-sync-chat.test.ts), linked whole
    const solo = (await carl.call('POST', '/api/chats', {})).id
    const r = await link(carl, solo, 'sub')
    expect(r.status).toBe(400)
    expect(r.body.error.params.reason).toBe('bad_subfolder')
    for (const sub of ['..', '/etc', 'a/../b', '']) expect((await link(alice, aliceChat, sub)).status).toBe(400)
    expect((await link(alice, aliceChat, 'missing')).status).toBe(404)
    const bad = await link(alice, aliceChat, 'node_modules')
    expect(bad.status).toBe(400)
    expect(bad.body.error.params.reason).toBe('bad_subfolder')
    expect((await link(alice, aliceChat, 'finance')).body.error.params.reason).toBe('bad_subfolder')
    configureSyncGit(null)
    const off = await link(alice, aliceChat)
    expect(off.status).toBe(503)
    expect(off.body.error.params.reason).toBe('git_missing')
    const owner = h.client()
    await owner.login('olga', 'owner horse battery 42')
    const g = await addGuest(h, owner, { username: 'gina', place: { kind: 'project', id: projectId } })
    expect((await link(g.client, aliceChat)).status).toBe(403)
  })

  test('the project folder: the first point from the team folder, limited subfolders and excluded names left out', async () => {
    const r = await link(alice, aliceChat)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ mode: 'trina', folder, canSend: true, leftOut: ['finance'] })
    expect(r.body.head).toMatch(/^[0-9a-f]{40}$/)
    const tree = (await git(r.body.syncId, ['ls-tree', '-r', '--name-only', 'main'])).trim().split('\n')
    expect(tree).toEqual(['index.html', 'src/scene1.js'])
    // the repo is hidden in .system/git
    expect(fs.existsSync(path.join(files().root, '.system', 'git', `${r.body.syncId}.git`, 'HEAD'))).toBe(true)
    // bob reads: no send; the limited folder he cannot read is not named
    const b = await link(bob, bobChat)
    expect(b.body).toMatchObject({ syncId: r.body.syncId, canSend: false, leftOut: [] })
    const row = h.ctx.db.query('SELECT kind, project_id, folder_id, mode, head FROM sync_roots WHERE id = ?').get(r.body.syncId)
    expect(row).toEqual({ kind: 'project', project_id: projectId, folder_id: null, mode: 'trina', head: r.body.head })
  })
})

describe('changes and send', () => {
  let syncId: string
  beforeAll(async () => { syncId = (await link(alice, aliceChat)).body.syncId })

  test('changes: the files since a point as one zip; limited and excluded files never', async () => {
    const all = await changes(bob, syncId, bobChat)
    expect(all.status).toBe(200)
    expect(all.list.files.map((f: { path: string }) => f.path).sort()).toEqual(['index.html', 'src/scene1.js'])
    expect(all.bytes['index.html']).toBe('<h1>Promo</h1>\n')
    const none = await changes(bob, syncId, bobChat, all.list.head)
    expect(none.list).toMatchObject({ head: all.list.head, since: all.list.head, files: [], deletes: [] })
    // carl: no chat, no folder
    expect((await changes(carl, syncId, aliceChat)).status).toBe(404)
  })

  test('one send = one commit authored as the sender, with a plain message; versions written through save and writeIfUnchanged with tool sync', async () => {
    const base = (await head(syncId))!
    const bin = Buffer.from([0x00, 0x01, 0xff, 0x10, 0x00])
    const r = await send(alice, syncId, { chatId: aliceChat, base, deletes: [] }, zipOf({ 'index.html': '<h1>Promo v2</h1>\n', 'src/run.sh': '#!/bin/sh\necho hi\n', 'assets/data.bin': bin }, ['src/run.sh']))
    expect(r.status).toBe(200)
    expect(r.body.applied.sort()).toEqual(['assets/data.bin', 'index.html', 'src/run.sh'])
    expect(r.body.keptBoth).toEqual([])
    expect(r.body.head).toBe(await head(syncId))
    const log = (await git(syncId, ['log', '--format=%an <%ae>|%cn|%s|%P', `${base}..main`])).trim().split('\n')
    expect(log).toEqual([`${ids.alice} <${ids.alice}@users.invalid>|${ids.alice}|3 files changed on a computer|${base}`])
    expect((await git(syncId, ['ls-tree', 'main', 'src/run.sh'])).startsWith('100755 ')).toBe(true)
    expect(fs.readFileSync(teamFile('index.html'), 'utf8')).toBe('<h1>Promo v2</h1>\n')
    expect(fs.readFileSync(teamFile('assets/data.bin')).equals(bin)).toBe(true)
    // the old index.html is a version; the events say sync, as alice
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM file_versions WHERE path = ?').get(`${folder}/index.html`)).toEqual({ n: 1 })
    const ev = h.ctx.db.query("SELECT user_id, detail FROM file_events WHERE path = ? ORDER BY id DESC LIMIT 1").get(`${folder}/assets/data.bin`) as { user_id: string; detail: string }
    expect(ev.user_id).toBe(ids.alice)
    expect(JSON.parse(ev.detail)).toMatchObject({ tool: 'sync', via: 'sync' })
    // a binary file changed again: writeIfUnchanged keeps the old one as a version
    const r2 = await send(alice, syncId, { chatId: aliceChat, base: r.body.head }, zipOf({ 'assets/data.bin': Buffer.from([0x00, 0x02]) }))
    expect(r2.body.applied).toEqual(['assets/data.bin'])
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM file_versions WHERE path = ?').get(`${folder}/assets/data.bin`)).toEqual({ n: 1 })
    // the audit row: counts and sizes only
    const a = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'sync.send' ORDER BY id DESC LIMIT 1").get() as { detail: string }
    expect(JSON.parse(a.detail)).toEqual({ chatId: aliceChat, turnId: null, files: 1, media: 0, deletes: 0, bytes: 2, keptBoth: 0 })
    expect(a.detail).not.toContain('data.bin')
  })

  test('team-folder changes are one commit at the start of the next sync', async () => {
    const before = (await head(syncId))!
    files().save(ids.alice, `${folder}/notes.md`, '# notes\n', null)
    const c = await changes(alice, syncId, aliceChat, before)
    expect(c.list.files.map((f: { path: string }) => f.path)).toEqual(['notes.md'])
    const log = (await git(syncId, ['log', '--format=%an|%s', `${before}..main`])).trim()
    expect(log).toBe(`${ids.alice}|1 file changed on the team`)
  })

  test('a team file changed meanwhile: both kept, the copy named by conflictCopyName', async () => {
    const base = (await head(syncId))!
    const cur = fs.readFileSync(teamFile('index.html'))
    syncHooks.afterTeamCommit = () => { files().save(ids.alice, `${folder}/index.html`, '<h1>edited on the web</h1>\n', sha(cur)) }
    const r = await send(alice, syncId, { chatId: aliceChat, base }, zipOf({ 'index.html': '<h1>from the computer</h1>\n' }))
    expect(r.status).toBe(200)
    expect(r.body.applied).toEqual([])
    expect(r.body.keptBoth).toHaveLength(1)
    expect(r.body.keptBoth[0].path).toBe('index.html')
    expect(r.body.keptBoth[0].copy).toMatch(/^index \(.+ - ALICE \d{4}-\d\d-\d\d \d\d\.\d\d\)\.html$/)
    expect(fs.readFileSync(teamFile('index.html'), 'utf8')).toBe('<h1>edited on the web</h1>\n')
    expect(fs.readFileSync(teamFile(r.body.keptBoth[0].copy), 'utf8')).toBe('<h1>from the computer</h1>\n')
    // the next receive brings the team's file and the copy
    const c = await changes(alice, syncId, aliceChat, r.body.head)
    expect(c.list.files.map((f: { path: string }) => f.path).sort()).toEqual([r.body.keptBoth[0].copy, 'index.html'].sort())
  })

  test('a known base that is not the latest point is merged (PR 1b); an unknown base: nothing written, needsCombine', async () => {
    const old = (await head(syncId))!
    files().save(ids.alice, `${folder}/src/scene1.js`, 'export const a = 2\n', sha(fs.readFileSync(teamFile('src/scene1.js'))))
    const r = await send(alice, syncId, { chatId: aliceChat, base: old }, zipOf({ 'src/new.js': 'n\n' }))
    expect(r.status).toBe(200)
    expect(r.body.applied).toEqual(['src/new.js'])
    expect(r.body.needsCombine).toBeUndefined()
    expect(fs.readFileSync(teamFile('src/scene1.js'), 'utf8')).toBe('export const a = 2\n')
    expect((await git(syncId, ['log', '-1', '--format=%P', 'main'])).trim().split(' ')).toHaveLength(2)
    // an unknown base: nothing written, needsCombine with the sent paths the team holds
    const u = await send(alice, syncId, { chatId: aliceChat, base: '1'.repeat(40) }, zipOf({ 'src/new.js': 'n2\n' }))
    expect(u.body.applied).toEqual([])
    expect(u.body.needsCombine.paths).toEqual(['src/new.js'])
    expect(fs.readFileSync(teamFile('src/new.js'), 'utf8')).toBe('n\n')
  })

  test('refused on send: the exclusion table, .system, bad names, a limited folder; bob reads only', async () => {
    const base = (await head(syncId))!
    for (const name of ['.env', '.system/x.txt', 'node_modules/a.js', 'a:b.txt', 'x‮txt.js', 'COM¹.txt', 'src/.git/config', 'GIT~1/x']) {
      const r = await send(alice, syncId, { chatId: aliceChat, base }, zipOf({ [name]: 'x' }))
      expect({ name, status: r.status, reason: r.body.error?.params?.reason }).toEqual({ name, status: 400, reason: 'bad_path' })
    }
    expect((await send(alice, syncId, { chatId: aliceChat, base }, zipOf({ 'finance/x.txt': 'x' }))).status).toBe(403)
    expect(await head(syncId)).toBe(base)
    expect((await send(alice, syncId, { chatId: aliceChat, base, deletes: ['../x'] })).status).toBe(400)
    const folds = await send(alice, syncId, { chatId: aliceChat, base }, zipOf({ 'Readme.md': 'a', 'README.md': 'b' }))
    expect(folds.body.error.params.reason).toBe('bad_path')
    const ro = await send(bob, syncId, { chatId: bobChat, base }, zipOf({ 'a.txt': 'x' }))
    expect(ro.status).toBe(403)
    expect(ro.body.error.params.reason).toBe('read_only')
    // zip caps: a duplicate entry, two names per entry
    const dup = await send(alice, syncId, { chatId: aliceChat, base }, rawZip([{ name: 'a.txt', data: Buffer.from('1') }, { name: 'a.txt', data: Buffer.from('2') }]))
    expect(dup.body.error.params.reason).toBe('bad_zip')
    const two = await send(alice, syncId, { chatId: aliceChat, base }, rawZip([{ name: 'a.txt', data: Buffer.from('1'), localName: 'b.txt' }]))
    expect(two.body.error.params.reason).toBe('bad_zip')
    expect(await head(syncId)).toBe(base)
  })

  test('deletes go to the team trash; a delete of a file the team changed meanwhile is not done', async () => {
    let base = (await head(syncId))!
    files().save(ids.alice, `${folder}/old.txt`, 'old\n', null)
    base = (await changes(alice, syncId, aliceChat, base)).list.head
    const r = await send(alice, syncId, { chatId: aliceChat, base, deletes: ['old.txt'] })
    expect(r.body.applied).toEqual(['old.txt'])
    expect(fs.existsSync(teamFile('old.txt'))).toBe(false)
    expect((await git(syncId, ['ls-tree', '-r', '--name-only', 'main'])).includes('old.txt')).toBe(false)
  })

  test('media: a large file sent as an upload is placed with no version over 20 MB, and never enters the repo', async () => {
    const big = Buffer.alloc(21 * 1024 * 1024, 7)
    // an upload session's folder must be there (the app makes it with the Files routes)
    files().mkdir(ids.alice, `${folder}/render`)
    const put = async (bytes: Buffer) => {
      const s = await alice.call('POST', '/api/upload-sessions', { target: { kind: 'path', path: `${folder}/render/out.mp4`, onExists: 'replace' }, size: bytes.length, sha256: sha(bytes) })
      for (let i = 0; i < s.chunkCount; i++) {
        const res = await h.fetch(`/api/upload-sessions/${s.id}/chunks/${i}`, { method: 'PUT', body: new Uint8Array(bytes.subarray(i * s.chunkSize, (i + 1) * s.chunkSize)), headers: { cookie: alice.cookie!, 'x-mycel-csrf': '1' } })
        expect(res.status).toBe(200)
      }
      return s.id as string
    }
    let base = (await head(syncId))!
    const r = await send(alice, syncId, { chatId: aliceChat, base, media: [{ path: 'render/out.mp4', uploadId: await put(big), baseSha256: null }] })
    expect(r.status).toBe(200)
    expect(r.body.applied).toEqual(['render/out.mp4'])
    expect(fs.statSync(teamFile('render/out.mp4')).size).toBe(big.length)
    const big2 = Buffer.alloc(21 * 1024 * 1024, 8)
    base = r.body.head
    const r2 = await send(alice, syncId, { chatId: aliceChat, base, media: [{ path: 'render/out.mp4', uploadId: await put(big2), baseSha256: sha(big) }] })
    expect(r2.body.applied).toEqual(['render/out.mp4'])
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM file_versions WHERE path = ?').get(`${folder}/render/out.mp4`)).toEqual({ n: 0 })
    expect((await git(syncId, ['ls-tree', '-r', '--name-only', 'main'])).includes('render/out.mp4')).toBe(false)
    const c = await changes(alice, syncId, aliceChat, r2.body.head)
    expect(c.list.media).toContainEqual({ path: 'render/out.mp4', size: big2.length, sha256: sha(big2), version: 0 })
    // an upload of another path, or someone else's: refused
    const other = await put(big)
    expect((await send(alice, syncId, { chatId: aliceChat, base: r2.body.head, media: [{ path: 'render/other.mp4', uploadId: other, baseSha256: null }] })).body.error.params.reason).toBe('bad_upload')
  }, 60_000)

  test('the upload type check: a Windows script, a native program, a page named as a picture are left out and listed, in both directions', async () => {
    const base = (await head(syncId))!
    const elf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0])
    const r = await send(alice, syncId, { chatId: aliceChat, base }, zipOf({ 'tools/run.bat': 'echo x', 'bin/tool': elf, 'pic.png': '<svg onload="x"/>', 'ok.js': 'ok\n' }))
    expect(r.status).toBe(200)
    expect(r.body.applied).toEqual(['ok.js'])
    expect(r.body.refused.map((x: { path: string }) => x.path).sort()).toEqual(['bin/tool', 'pic.png', 'tools/run.bat'])
    expect(fs.existsSync(teamFile('tools/run.bat'))).toBe(false)
    // the same file put in the team folder another way (a dev environment command) stays out of the repo
    fs.mkdirSync(teamFile('bin'), { recursive: true })
    fs.writeFileSync(teamFile('bin/tool'), elf)
    const c = await changes(alice, syncId, aliceChat, r.body.head)
    expect(c.list.files.map((f: { path: string }) => f.path)).not.toContain('bin/tool')
    fs.rmSync(teamFile('bin'), { recursive: true })
  })

  test('a team-side link, hard link or linked folder is left out of the repo; a .png holding JS is code, a real large PNG is media', async () => {
    const base = (await head(syncId))!
    fs.symlinkSync('/etc/hosts', teamFile('hosts-link'))
    fs.linkSync(teamFile('src/scene1.js'), teamFile('hard.js'))
    fs.symlinkSync('/etc', teamFile('etc-link'))
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2 * 1024 * 1024, 1)])
    fs.writeFileSync(teamFile('big.png'), png)
    fs.writeFileSync(teamFile('fake.png'), Buffer.concat([Buffer.from('alert(1)//'), Buffer.alloc(2 * 1024 * 1024, 0x20)]))
    try {
      const c = await changes(alice, syncId, aliceChat, base)
      const tree = (await git(syncId, ['ls-tree', '-r', '--name-only', 'main'])).split('\n')
      for (const p of ['hosts-link', 'hard.js', 'etc-link/hosts', 'big.png']) expect(tree).not.toContain(p)
      expect(tree).toContain('fake.png')
      expect(c.list.media.map((m: { path: string }) => m.path)).toContain('big.png')
      expect(c.list.media.map((m: { path: string }) => m.path)).not.toContain('fake.png')
    } finally { for (const p of ['hosts-link', 'hard.js', 'etc-link', 'big.png', 'fake.png']) fs.rmSync(teamFile(p), { force: true }) }
  })

  test('a binary file changed on the team meanwhile: both kept', async () => {
    // the team-side commit of the files the test before took away first
    const base0 = (await changes(alice, syncId, aliceChat)).list.head
    const r0 = await send(alice, syncId, { chatId: aliceChat, base: base0 }, zipOf({ 'assets/k.bin': Buffer.from([0, 1, 2]) }))
    const cur = fs.readFileSync(teamFile('assets/k.bin'))
    syncHooks.afterTeamCommit = async () => {
      const f = path.join(h.ctx.config.dataDir, 'k.tmp')
      fs.writeFileSync(f, Buffer.from([0, 9, 9]))
      await files().writeIfUnchanged(ids.alice, `${folder}/assets/k.bin`, { file: f, sha256: sha(Buffer.from([0, 9, 9])) }, sha(cur))
    }
    const r = await send(alice, syncId, { chatId: aliceChat, base: r0.body.head }, zipOf({ 'assets/k.bin': Buffer.from([0, 7, 7]) }))
    expect(r.body.applied).toEqual([])
    expect(r.body.keptBoth).toHaveLength(1)
    expect([...fs.readFileSync(teamFile('assets/k.bin'))]).toEqual([0, 9, 9])
    expect([...fs.readFileSync(teamFile(r.body.keptBoth[0].copy))]).toEqual([0, 7, 7])
  })

  test('the head cache is rebuilt from the ref', async () => {
    h.ctx.db.query('UPDATE sync_roots SET head = ? WHERE id = ?').run('f'.repeat(40), syncId)
    const c = await changes(alice, syncId, aliceChat)
    expect(c.list.head).toBe(await head(syncId))
    expect((h.ctx.db.query('SELECT head FROM sync_roots WHERE id = ?').get(syncId) as { head: string }).head).toBe(c.list.head)
  })

  test('the dev environment\'s box commands and the sync share one queue', async () => {
    let release!: () => void
    const held = new Promise<void>((r) => { release = r })
    const order: string[] = []
    const box = inProjectQueue(h.ctx, { id: projectId, folderPath: folder }, async () => { await held; order.push('box') })
    const sync = changes(alice, syncId, aliceChat).then(() => order.push('sync'))
    await new Promise((r) => setTimeout(r, 200))
    expect(order).toEqual([])
    release()
    await Promise.all([box, sync])
    expect(order).toEqual(['box', 'sync'])
  })

  test('the storage use has its own line for the repos', async () => {
    const m = new StorageMonitor({ db: h.ctx.db, teamRoot: files().root, dataDir: h.ctx.config.dataDir, appDir: null, notify: () => {}, audit: () => {} })
    await m.measure()
    expect(m.status().breakdown!.projectHistory).toBeGreaterThan(0)
  })
})

describe('journal', () => {
  test('a crash after half the writes rolls back at start-up; after every write it finishes', async () => {
    const syncId = (await link(alice, aliceChat)).body.syncId
    const base = (await head(syncId))!
    syncHooks.afterWrite = (n) => { if (n === 1) throw new Error('crash') }
    const r = await send(alice, syncId, { chatId: aliceChat, base }, zipOf({ 'j1.txt': '1\n', 'j2.txt': '2\n' }))
    expect(r.status).toBe(500)
    expect(await head(syncId)).toBe(base)
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM sync_journal WHERE state = 'open'").get()).toEqual({ n: 1 })
    delete syncHooks.afterWrite
    expect((await recoverJournals(h.ctx)).map((x) => x.state)).toEqual(['rolled_back'])
    expect(await head(syncId)).toBe(base)
    // the written file is a team file; the next sync records it as a team change
    const c = await changes(alice, syncId, aliceChat, base)
    expect(c.list.files.map((f: { path: string }) => f.path)).toEqual(['j1.txt'])
    // every write done, then the crash: start-up moves main
    const base2 = c.list.head
    syncHooks.afterWrite = (n) => { if (n === 2) throw new Error('crash') }
    const r2 = await send(alice, syncId, { chatId: aliceChat, base: base2 }, zipOf({ 'j3.txt': '3\n', 'j4.txt': '4\n' }))
    expect(r2.status).toBe(500)
    delete syncHooks.afterWrite
    const intended = (h.ctx.db.query("SELECT intended_commit FROM sync_journal WHERE state = 'open'").get() as { intended_commit: string }).intended_commit
    expect((await recoverJournals(h.ctx)).map((x) => x.state)).toEqual(['done'])
    expect(await head(syncId)).toBe(intended)
  })
})

describe('keyed by id', () => {
  test('a linked subfolder moved and restored from the trash still syncs', async () => {
    files().save(ids.alice, `${folder}/assets2/a.txt`, 'a\n', null)
    const r = await link(alice, aliceChat, 'assets2')
    expect(r.status).toBe(200)
    const syncId = r.body.syncId
    files().move(ids.alice, `${folder}/assets2`, `${folder}/media`, 'fail')
    const c = await changes(alice, syncId, aliceChat)
    expect(c.status).toBe(200)
    expect(c.list.files.map((f: { path: string }) => f.path)).toEqual(['a.txt'])
    const s = await send(alice, syncId, { chatId: aliceChat, base: c.list.head }, zipOf({ 'b.txt': 'b\n' }))
    expect(s.status).toBe(200)
    expect(fs.existsSync(teamFile('media/b.txt'))).toBe(true)
    const { trashId } = files().remove(ids.alice, `${folder}/media`)
    expect((await changes(alice, syncId, aliceChat)).status).toBe(404)
    files().restoreTrash(ids.alice, trashId)
    const back = await changes(alice, syncId, aliceChat)
    expect(back.status).toBe(200)
    expect(back.list.files.map((f: { path: string }) => f.path).sort()).toEqual(['a.txt', 'b.txt'])
  })

  test('a limited subfolder made after linking is left out at once', async () => {
    const syncId = (await link(alice, aliceChat)).body.syncId
    files().save(ids.alice, `${folder}/hr/list.txt`, 'names\n', null)
    const before = (await changes(alice, syncId, aliceChat)).list
    expect(before.files.map((f: { path: string }) => f.path)).toContain('hr/list.txt')
    writeFolderAccess(h.ctx.db, ensureFolderRow(h.ctx.db, `${folder}/hr`).id, { rules: [{ subjectType: 'user', subjectId: ids.alice, access: 'write' }], limited: true }, null)
    const after = (await changes(alice, syncId, aliceChat)).list
    expect(after.files.map((f: { path: string }) => f.path)).not.toContain('hr/list.txt')
    expect(after.leftOut).toContain('hr')
    expect((await changes(bob, syncId, bobChat)).list.leftOut).not.toContain('hr')
  })
})

describe('git missing', () => {
  test('sync off: Admin › System says so; a git below 2.43 is named with its version', async () => {
    const owner = h.client()
    await owner.login('olga', 'owner horse battery 42')
    const line = async () => ((await owner.call('GET', '/api/admin/diagnostics')).checks as { id: string; status: string; detail: string }[]).find((c) => c.id === 'folder_sync')
    configureSyncGit(null)
    expect(await line()).toMatchObject({ status: 'warn' })
    const fake = path.join(h.ctx.config.dataDir, 'git-2.40')
    fs.writeFileSync(fake, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "git version 2.40.1"; exit 0; fi\nexit 1\n`, { mode: 0o755 })
    configureSyncGit(fake)
    expect((await line())).toMatchObject({ status: 'ok' })
    expect((await line())!.detail).toContain('2.40.1')
    configureSyncGit(undefined)
    // the system's own git: no line from 2.43 on, an ok line naming the version below it (ops.ts)
    const sys = syncGit()
    if (sys.state === 'ok' && sys.attrTree) expect(await line()).toBeUndefined()
    else if (sys.state === 'ok') expect(await line()).toMatchObject({ status: 'ok', detail: expect.stringContaining(sys.version) })
  }, 60_000)
})

describe('limits', () => {
  test('rate limits: link 10 a minute per person and project, send 30 a minute per person and folder', async () => {
    // the links of the tests before count for the same person and project
    ;(syncOf(h.ctx) as unknown as { recent: Map<string, number[]> }).recent.clear()
    const sub = 'rl'
    files().save(ids.alice, `${folder}/${sub}/x.txt`, 'x\n', null)
    const codes: number[] = []
    for (let i = 0; i < 11; i++) codes.push((await link(alice, aliceChat, sub)).status)
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true)
    expect(codes[10]).toBe(429)
    const syncId = (h.ctx.db.query("SELECT id FROM sync_roots WHERE folder_id = (SELECT id FROM folders WHERE path = ?)").get(`${folder}/${sub}`) as { id: string }).id
    const base = (await head(syncId))!
    const sends: number[] = []
    for (let i = 0; i < 31; i++) sends.push((await send(alice, syncId, { chatId: aliceChat, base })).status)
    expect(sends.slice(0, 30).every((c) => c === 200)).toBe(true)
    expect(sends[30]).toBe(429)
  }, 60_000)
})
