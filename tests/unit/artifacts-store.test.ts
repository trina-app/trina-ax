// Artifacts as Drive files (docs/design/artifacts.md §3.1, §3.2; artifacts PR 3): migration 370, the file written
// through the team-files write path (file_versions keeps each replaced version), versions read back by their hash, and
// the row that follows its file when it moves.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { MIGRATIONS_DIR } from '../../server/src/db'
import { createDoc, docRow, openDoc, parseFile, saveVersion, versionsOf, fileTitle } from '../../server/src/artifacts/store'
import { toolRegistry } from '../../server/src/tools/registry'
import { componentC } from '../../server/src/team-files/component'
import { makeCApp, type CApp } from '../lib/c-app'
import { deck, dropTestTemplates, TEST_SLIDES, useTestTemplates } from '../lib/artifact-test-template'

let A: CApp
beforeAll(async () => { A = await makeCApp('artifacts-store'); useTestTemplates() })
afterAll(async () => { dropTestTemplates(); await A.close() })

describe('migration 370', () => {
  test('is the only migration with its number, and adds the two tables with their columns', () => {
    expect(fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.startsWith('370_'))).toEqual(['370_c_artifact_docs.sql'])
    const cols = (t: string) => (A.ctx.db.query(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name)
    expect(cols('artifact_docs')).toEqual(['id', 'path', 'ino', 'dev', 'birth_ms', 'kind', 'template_id', 'template_version', 'created_by', 'source_chat_id', 'confidential', 'share_id', 'thumb_version', 'state', 'trash_id', 'created_at', 'updated_at', 'source_artifact'])
    // source_artifact: migration 374 (a chat page saved to Drive, artifacts PR 13). request_scope: migration 371 (the viewer's history rule, artifacts PR 5).
    // comment_by: migration 376 (the author of a comment an editor applied with the AI); direct: migration 378 (direct text editing)
    expect(cols('artifact_doc_versions')).toEqual(['doc_id', 'version', 'sha256', 'size', 'asked_by', 'request', 'restored_from', 'turn_id', 'created_at', 'request_scope', 'comment_by', 'direct'])
    expect(() => A.ctx.db.query("INSERT INTO artifact_docs (id, path, kind, template_id, template_version, created_by, created_at, updated_at) VALUES ('x', 'p', 'poster', 'T0', 1, 'alice', '', '')").run()).toThrow()
  })
})

describe('the Drive file', () => {
  test('a person\'s own chat: My files › Artifacts, through the write path, with a file event', async () => {
    const c = A.toolCtx('alice', A.turn('alice', A.chat('alice')))
    const { doc, version } = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: '주간 영업 보고', content: deck('ko'), chatId: null, request: '주간 보고 만들어 줘' })
    expect(doc.path).toBe('users/alice/Artifacts/주간 영업 보고.tslides')
    expect(version).toMatchObject({ version: 1, asked_by: 'alice', request: '주간 보고 만들어 줘' })
    const file = parseFile(fs.readFileSync(path.join(A.team, doc.path)))!
    expect(file).toMatchObject({ format: 1, kind: 'slides', template: { id: 'T0', version: 1 }, brandKit: null, title: '주간 영업 보고' })
    expect(A.ctx.db.query("SELECT action FROM file_events WHERE path = ? ORDER BY id").all(doc.path)).toEqual([{ action: 'create' }])
    // the same title again: a free name, never over the first
    const again = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: '주간 영업 보고', content: deck('ko'), chatId: null })
    expect(again.doc.path).toBe('users/alice/Artifacts/주간 영업 보고 (2).tslides')
  })

  test('file names: no path characters', () => {
    expect(fileTitle('a/b\\c:d*e?"f<g>h|i')).toBe('a b c d e f g h i')
    expect(fileTitle('  ../..  ')).toBe('Artifact')
    expect(fileTitle('.hidden')).toBe('hidden')
    expect(fileTitle('')).toBe('Artifact')
  })

  test('each save is a file version; any version reads back by its hash', async () => {
    const c = A.toolCtx('alice')
    const { doc } = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'Versions', content: deck('en'), chatId: null })
    const v2c = deck('en'); v2c.slides[0]!.slots.title = 'Second'
    saveVersion(A.ctx, c, doc.id, { base: 1, content: v2c, request: 'rename the cover' })
    const v3c = deck('en'); v3c.slides[0]!.slots.title = 'Third'
    saveVersion(A.ctx, c, doc.id, { base: 2, content: v3c })
    const fv = A.ctx.db.query('SELECT version, sha256, author_id, kind FROM file_versions WHERE path = ? ORDER BY version').all(doc.path) as { sha256: string }[]
    const vs = versionsOf(A.ctx.db, doc.id)
    expect(vs.map((v) => v.version)).toEqual([1, 2, 3])
    // the file keeps v3; file_versions keeps v1 and v2 (the content each save replaced)
    expect(fv.map((v) => v.sha256)).toEqual([vs[0]!.sha256, vs[1]!.sha256])
    expect(fv).toMatchObject([{ author_id: 'alice', kind: 'edit' }, { author_id: 'alice', kind: 'edit' }])
    expect(vs[1]!.request).toBe('rename the cover')
    const title = (v?: number) => (openDoc(A.ctx, c, doc.id, v).file.content as ReturnType<typeof deck>).slides[0]!.slots.title
    expect([title(1), title(2), title(3), title()]).toEqual(['Q4 2026 sales review', 'Second', 'Third', 'Third'])
    expect(() => openDoc(A.ctx, c, doc.id, 4)).toThrow(/versions 1 to 3/)
    // a stale base is refused and nothing is written
    expect(() => saveVersion(A.ctx, c, doc.id, { base: 2, content: deck('en') })).toThrow(/^stale: you edited version 2, but the newest is version 3/)
    expect(versionsOf(A.ctx.db, doc.id).length).toBe(3)
  })

  test('a file changed outside the tool: read shows it, a save is refused', async () => {
    const c = A.toolCtx('alice')
    const { doc } = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'Outside', content: deck('en'), chatId: null })
    fs.writeFileSync(path.join(A.team, doc.path), fs.readFileSync(path.join(A.team, doc.path), 'utf8').replace('Thank you', 'Thanks'))
    const o = openDoc(A.ctx, c, doc.id)
    expect(o.outside).toBe(true)
    expect(() => saveVersion(A.ctx, c, doc.id, { base: 1, content: deck('en') })).toThrow(/changed outside artifact_doc/)
  })

  test('a move keeps the row and its versions', async () => {
    const c = A.toolCtx('alice')
    const { doc } = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'Moving', content: deck('en'), chatId: null })
    const v2 = deck('en'); v2.slides[0]!.slots.title = 'Moved v2'
    saveVersion(A.ctx, c, doc.id, { base: 1, content: v2 })
    const r = await toolRegistry(A.ctx.files).call('move_files', { paths: [doc.path], to_folder: 'users/alice/Reports' }, c)
    expect(r.isError).toBeFalsy()
    expect(docRow(A.ctx.db, doc.id)!.path).toBe('users/alice/Reports/Moving.tslides')
    expect((openDoc(A.ctx, c, doc.id, 1).file.content as ReturnType<typeof deck>).slides[0]!.slots.title).toBe('Q4 2026 sales review')
    expect(saveVersion(A.ctx, c, doc.id, { base: 2, content: deck('en') }).version).toBe(3)
  })

  test('pinned to its file: another file at the path never opens as the old artifact (review of #1310)', async () => {
    const c = A.toolCtx('alice')
    const { doc } = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'Report', content: deck('en'), chatId: null, request: 'secret request words' })
    // the file deleted outside the app, then a different artifact file written at the same path
    const abs = path.join(A.team, doc.path)
    const other = JSON.parse(fs.readFileSync(abs, 'utf8'))
    other.title = 'Someone else'
    // the old file stays open while the new one is written, so the file system cannot hand its inode number to the new
    // one (Linux reuses a freed inode at once: a CI run did)
    const held = fs.openSync(abs, 'r')
    try {
      fs.unlinkSync(abs)
      fs.writeFileSync(abs, JSON.stringify(other))
      expect(() => openDoc(A.ctx, c, doc.id)).toThrow(`no artifact ${doc.id} you can open`)
    } finally { fs.closeSync(held) }
    // the tool never makes a new artifact on a path a live row still holds
    const again = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'Report', content: deck('en'), chatId: null })
    expect(again.doc.path).toBe('users/alice/Artifacts/Report (2).tslides')
  })

  test('the pin also compares the birth time: an inode number reused by a new file does not pass', async () => {
    const c = A.toolCtx('alice')
    const { doc } = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'Reused inode', content: deck('en'), chatId: null })
    const row = docRow(A.ctx.db, doc.id)!
    if (row.birth_ms === null) return // a file system without birth times: inode and device only
    // as if the file system had given a new file this row's inode: same inode and device, another birth
    A.ctx.db.query('UPDATE artifact_docs SET birth_ms = ? WHERE id = ?').run(row.birth_ms - 5000, doc.id)
    const abs = path.join(A.team, doc.path)
    fs.writeFileSync(abs, fs.readFileSync(abs, 'utf8').replace('Thank you', 'Someone else\'s'))
    expect(() => openDoc(A.ctx, c, doc.id)).toThrow(`no artifact ${doc.id} you can open`)
  })

  test('the trash: the row waits with its file, holds its name, and comes back on restore; a purge drops it', async () => {
    const c = A.toolCtx('alice')
    const tf = componentC(A.ctx).files
    const { doc } = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'Trashed', content: deck('en'), chatId: null })
    const { trashId } = tf.remove('alice', doc.path)
    expect(docRow(A.ctx.db, doc.id)).toMatchObject({ state: 'trashed', trash_id: trashId })
    expect(() => openDoc(A.ctx, c, doc.id)).toThrow('you can open')
    // its name is held while it may come back: a new artifact takes another
    const next = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'Trashed', content: deck('en'), chatId: null })
    expect(next.doc.path).toBe('users/alice/Artifacts/Trashed (2).tslides')
    tf.restoreTrash('alice', trashId)
    expect(docRow(A.ctx.db, doc.id)).toMatchObject({ state: 'live', trash_id: null, path: doc.path })
    expect(openDoc(A.ctx, c, doc.id).version).toBe(1)
    // trashed again and purged: the row and its versions go
    const t2 = tf.remove('alice', doc.path)
    tf.purgeTrash(t2.trashId, 'alice')
    expect(docRow(A.ctx.db, doc.id)).toBeNull()
    expect(versionsOf(A.ctx.db, doc.id)).toEqual([])
  })

  test('file names and titles: no control or direction characters', async () => {
    expect(fileTitle('report\u202Egpj.exe')).toBe('report gpj.exe')
    expect(fileTitle('a\u2066b\u0007c')).toBe('a b c')
    const c = A.toolCtx('alice')
    const { doc } = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'Q4\u202Ereview', content: deck('en'), chatId: null })
    expect(doc.path).toBe('users/alice/Artifacts/Q4 review.tslides')
    expect(parseFile(fs.readFileSync(path.join(A.team, doc.path)))!.title).toBe('Q4 review')
  })
})
