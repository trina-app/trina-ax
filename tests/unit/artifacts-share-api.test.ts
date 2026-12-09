// Artifacts shared with view or edit (artifacts PR 7; docs/design/artifacts.md §6, §10.4; decision
// docs/decisions/20261209-artifacts-share.md): who reaches an artifact through its file's share (a view grant, an edit
// grant, a group, the whole team; never a guest, never someone without a grant: the 404 of a missing one), what an edit
// grant may do (restore, written as the file's keeper, named in the version as the editor), how the grant follows the
// file (a move by someone else to a narrower place, the trash, a removal), the link page's Request access (the same
// answer whether the artifact exists or not), "사본 만들기", the edit level on plain files and confidential artifacts,
// and the audit rows.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { createDoc, docRow, saveVersion, versionsOf } from '../../server/src/artifacts/store'
import { ARTIFACT_REQUEST_MIN_MS, resetArtifactDocRestores } from '../../server/src/artifacts/http'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { HIDDEN_PICTURE, maskPictures } from '../../server/src/artifacts/validate'
import { makeCApp, jsonBody, type CApp, type Person } from '../lib/c-app'
import { deck, dropTestTemplates, TEST_SLIDES, useTestTemplates } from '../lib/artifact-test-template'

let A: CApp
let mine = '', minePath = '', chatA = ''
const get = (p: string, as: Person) => A.json(p, { as })
const meta = (id: string, as: Person) => get(`/api/artifact-docs/${id}`, as)
const restore = (id: string, as: Person, version: number) => A.json(`/api/artifact-docs/${id}/restore`, { as, ...jsonBody({ version }) })
const share = (as: Person, p: string, body: Record<string, unknown>) => A.json('/api/files/shares', { as, ...jsonBody({ path: p, ...body }, 'PUT') })
const user = (id: string, edit?: boolean) => ({ subjectType: 'user' as const, subjectId: id, ...(edit !== undefined ? { edit } : {}) })
const auditRows = (action: string) => A.ctx.db.query('SELECT actor_id AS actor, detail FROM audit_log WHERE action = ? ORDER BY id').all(action) as { actor: string; detail: string }[]

beforeAll(async () => {
  A = await makeCApp('artifacts-share-api')
  useTestTemplates()
  // alice's own deck, made in her chat (v1, v2), in users/alice/Artifacts
  chatA = A.chat('alice')
  const c = A.toolCtx('alice', A.turn('alice', chatA))
  const d = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: '주간 영업 보고', content: deck('ko'), chatId: chatA, request: '내 메모로 주간 보고 만들어 줘' })
  mine = d.doc.id
  minePath = d.doc.path
  const v2 = deck('ko'); v2.slides[0]!.slots.title = '표지 수정'
  saveVersion(A.ctx, c, mine, { base: 1, content: v2, request: '표지 고쳐 줘' })
})
afterAll(async () => { dropTestTemplates(); await A.close() })

describe('the edit level and the dialog', () => {
  test('nobody opens it before it is shared: the 404 of a missing one', async () => {
    const missing = await meta('AAAAAAAAAAAAAAAAAAAAAA', 'bob')
    const r = await meta(mine, 'bob')
    expect(r.status).toBe(404)
    expect(r.body.error.code).toBe(missing.body.error.code)
    expect(JSON.stringify(r.body)).not.toContain('영업')
  })

  test('the Share dialog knows the file is an artifact', async () => {
    const r = await get(`/api/files/shares?path=${encodeURIComponent(minePath)}`, 'alice')
    expect(r.status).toBe(200)
    expect(r.body.artifact).toEqual({ id: mine })
  })

  test('a view grant: opens, pages, history, but never the path and never restore', async () => {
    const s = await share('alice', minePath, { add: [user('bob')] })
    expect(s.status).toBe(200)
    expect(s.body.people).toEqual([expect.objectContaining({ subjectId: 'bob' })])
    expect(s.body.people[0].edit).toBeUndefined()
    const m = await meta(mine, 'bob')
    expect(m.status).toBe(200)
    expect(m.body).toMatchObject({ via: 'grant', path: null, canEdit: false, canShare: false, sourceChatId: null, latest: 2 })
    expect((await get(`/api/artifact-docs/${mine}/pages`, 'bob')).body.pages[0].html).toContain('표지 수정')
    // the request words stay as #1312's request_scope says: alice's source-chat requests are hers
    const v = await get(`/api/artifact-docs/${mine}/versions`, 'bob')
    expect(v.body.items.map((x: { request: string | null }) => x.request)).toEqual([null, null])
    const r = await restore(mine, 'bob', 1)
    expect(r.status).toBe(403)
    expect(r.body.error.params.reason).toBe('read_only')
    // the owner's view of the same artifact still has its path
    expect((await meta(mine, 'alice')).body).toMatchObject({ via: 'rules', path: minePath, canEdit: true, canShare: true })
  })

  test('raised to edit: the editor restores; the version names them, the file stays the owner\'s', async () => {
    const s = await share('alice', minePath, { add: [], remove: [], levels: [user('bob', true)] })
    expect(s.status).toBe(200)
    expect(s.body.people[0]).toMatchObject({ subjectId: 'bob', edit: true })
    expect((await meta(mine, 'bob')).body).toMatchObject({ via: 'grant', canEdit: true, path: null })
    resetArtifactDocRestores()
    const r = await restore(mine, 'bob', 1)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ version: 3, restoredFrom: 1 })
    const v = versionsOf(A.ctx.db, mine).at(-1)!
    expect(v).toMatchObject({ version: 3, asked_by: 'bob', restored_from: 1 })
    expect(fs.existsSync(path.join(A.team, minePath))).toBe(true)
    // sharing never widens the request words: still none of alice's for bob
    const h = await get(`/api/artifact-docs/${mine}/versions`, 'bob')
    expect(h.body.items.filter((x: { askedBy: { id: string } | null }) => x.askedBy?.id === 'alice').every((x: { request: string | null }) => x.request === null)).toBe(true)
    // audited as artifact.share with the edit count
    const a = auditRows('artifact.share').at(-1)!
    expect(JSON.parse(a.detail)).toMatchObject({ edit: 1, levels: 1, artifact: mine, personal: true })
    expect(JSON.stringify(a)).not.toContain(minePath)
  })

  test('the AI tool still reads by the folder rules alone (editing through the AI comes later)', async () => {
    let text = ''
    try { const out = await runArtifactDoc(A.ctx, { action: 'read', id: mine }, A.toolCtx('bob', A.turn('bob', A.chat('bob')))); text = out.isError ? out.text : 'opened' } catch (e) { text = (e as Error).message }
    expect(text).toContain('no artifact')
    expect(text).not.toContain('영업')
  })

  test('a group grant and the whole team; a guest never', async () => {
    // erin is in marketing, a group of alice's
    expect((await meta(mine, 'erin')).status).toBe(404)
    expect((await share('alice', minePath, { add: [{ subjectType: 'group', subjectId: 'marketing' }] })).status).toBe(200)
    expect((await meta(mine, 'erin')).body).toMatchObject({ via: 'grant', canEdit: false })
    A.ctx.db.query("UPDATE users SET guest = 1 WHERE id = 'erin'").run()
    try { expect((await meta(mine, 'erin')).status).toBe(404) } finally { A.ctx.db.query("UPDATE users SET guest = 0 WHERE id = 'erin'").run() }
    // carol (an admin) never reads a member's own files; the whole team as edit lets her
    expect((await meta(mine, 'carol')).status).toBe(404)
    expect((await share('alice', minePath, { add: [{ subjectType: 'group', subjectId: '*', edit: true }] })).status).toBe(200)
    expect((await meta(mine, 'carol')).body).toMatchObject({ via: 'grant', canEdit: true })
    expect((await share('alice', minePath, { remove: [{ subjectType: 'group', subjectId: '*' }, { subjectType: 'group', subjectId: 'marketing' }] })).status).toBe(200)
    expect((await meta(mine, 'carol')).status).toBe(404)
    expect(auditRows('artifact.unshare').length).toBeGreaterThan(0)
  })

  test('only the owner gives edit; a plain file never takes it; a confidential artifact is never shared', async () => {
    // bob (an editor) may not share it on (the dialog needs read by the rules: 404 to him)
    expect((await share('bob', minePath, { add: [user('carol', true)] })).status).toBe(404)
    // a plain file: edit refused
    fs.writeFileSync(path.join(A.team, 'users/alice/note.txt'), 'hi')
    const plain = await share('alice', 'users/alice/note.txt', { add: [user('bob', true)] })
    expect(plain.status).toBe(400)
    expect(plain.body.error.params.reason).toBe('edit_artifact_only')
    expect((await share('alice', 'users/alice/note.txt', { add: [user('bob')], levels: [user('bob', true)] })).body.error.params.reason).toBe('edit_artifact_only')
    // a confidential artifact
    const chatS = A.chat('alice')
    A.ctx.db.query('INSERT INTO safe_ops_chats (chat_id, material) VALUES (?, 1)').run(chatS)
    const secret = await createDoc(A.ctx, A.toolCtx('alice', A.turn('alice', chatS)), { template: TEST_SLIDES, title: 'Secret', content: deck('en'), chatId: chatS })
    const r = await share('alice', secret.doc.path, { add: [user('bob')] })
    expect(r.status).toBe(409)
    expect(r.body.error.params.reason).toBe('artifact_confidential')
    expect((await get(`/api/files/shares?path=${encodeURIComponent(secret.doc.path)}`, 'alice')).body.artifact).toEqual({ id: secret.doc.id, confidential: true })
  })
})

describe('the grant follows the file', () => {
  test('a revoked grant: the 404 again', async () => {
    const d = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'Revoke me', content: deck('en'), chatId: null })
    await share('alice', d.doc.path, { add: [user('bob')] })
    expect((await meta(d.doc.id, 'bob')).status).toBe(200)
    await share('alice', d.doc.path, { remove: [user('bob')] })
    expect((await meta(d.doc.id, 'bob')).status).toBe(404)
  })

  test('the trash: nobody opens it through the share; the restore brings the share back', async () => {
    const d = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'Trash me', content: deck('en'), chatId: null })
    await share('alice', d.doc.path, { add: [user('bob')] })
    const del = await A.json(`/api/files?path=${encodeURIComponent(d.doc.path)}`, { as: 'alice', method: 'DELETE' })
    expect(del.status).toBe(200)
    const r = await meta(d.doc.id, 'bob')
    expect(r.status).toBe(404)
    expect(r.body.error.params?.reason).toBeUndefined()
    expect((await A.json(`/api/files/trash/${del.body.trashId}/restore`, { as: 'alice', method: 'POST' })).status).toBe(200)
    expect((await meta(d.doc.id, 'bob')).status).toBe(200)
  })

  test('moved by someone else to where fewer people read it: the grants go', async () => {
    // a team artifact of alice's in groups/marketing, shared with bob (finance); erin (marketing) moves it to her own files
    const d = await createDoc(A.ctx, { ...A.toolCtx('alice'), confirmWidening: async () => null }, { template: TEST_SLIDES, title: 'Team deck', content: deck('en'), chatId: null, place: 'groups/marketing' })
    expect(d.doc.path.startsWith('groups/marketing/')).toBe(true)
    await share('alice', d.doc.path, { add: [user('bob', true)] })
    expect((await meta(d.doc.id, 'bob')).body.canEdit).toBe(true)
    fs.mkdirSync(path.join(A.team, 'users/erin'), { recursive: true })
    const to = `users/erin/${path.basename(d.doc.path)}`
    const mv = await A.json('/api/files/move', { as: 'erin', ...jsonBody({ from: d.doc.path, to, confirm: true }) })
    expect(mv.status).toBe(200)
    expect(docRow(A.ctx.db, d.doc.id)!.path).toBe(to)
    expect((await meta(d.doc.id, 'bob')).status).toBe(404)
    expect((await restore(d.doc.id, 'bob', 1)).status).toBe(404)
  })

  test('a file replaced outside the app is another file: the grant does not open it', async () => {
    const d = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'Replaced', content: deck('en'), chatId: null })
    await share('alice', d.doc.path, { add: [user('bob')] })
    const abs = path.join(A.team, d.doc.path)
    fs.rmSync(abs)
    fs.writeFileSync(abs, '{"other":true}')
    expect((await meta(d.doc.id, 'bob')).status).toBe(404)
  })
})

describe('Request access on the link page', () => {
  test('the same answer for a real artifact, an unknown one and one already open; the owner is asked only for the real one', async () => {
    const before = (A.ctx.db.query('SELECT COUNT(*) n FROM file_access_requests').get() as { n: number }).n
    const unknown = await A.json('/api/artifact-docs/AAAAAAAAAAAAAAAAAAAAAA/request', { as: 'carol', ...jsonBody({}) })
    expect(unknown.status).toBe(200)
    expect(unknown.body.status).toBe('sent')
    const open = await A.json(`/api/artifact-docs/${mine}/request`, { as: 'bob', ...jsonBody({}) })
    expect(open.body.status).toBe('sent')
    expect((A.ctx.db.query('SELECT COUNT(*) n FROM file_access_requests').get() as { n: number }).n).toBe(before)
    const real = await A.json(`/api/artifact-docs/${mine}/request`, { as: 'carol', ...jsonBody({}) })
    expect(real.status).toBe(200)
    expect(Object.keys(real.body).sort()).toEqual(Object.keys(unknown.body).sort())
    expect(JSON.stringify(real.body)).not.toContain('영업')
    const q = A.ctx.db.query("SELECT id, share_id FROM file_access_requests WHERE requester_id = 'carol' AND state = 'pending'").get() as { id: string; share_id: string }
    expect(q).toBeTruthy()
    expect(docRow(A.ctx.db, mine)!.share_id).toBe(q.share_id)
    // the owner's Activity notice (the existing one), and the owner's Share opens it to view
    expect(A.ctx.db.query("SELECT 1 FROM file_share_notices WHERE user_id = 'alice' AND event_type = 'file.access_requested'").get()).toBeTruthy()
    const ans = await A.json(`/api/files/requests/${q.id}`, { as: 'alice', ...jsonBody({ answer: 'approve' }) })
    expect(ans.body.state).toBe('approved')
    expect((await meta(mine, 'carol')).body).toMatchObject({ via: 'grant', canEdit: false })
  })

  test('a guest may not ask', async () => {
    A.ctx.db.query("UPDATE users SET guest = 1 WHERE id = 'erin'").run()
    try { expect((await A.json(`/api/artifact-docs/${mine}/request`, { as: 'erin', ...jsonBody({}) })).status).toBe(403) } finally { A.ctx.db.query("UPDATE users SET guest = 0 WHERE id = 'erin'").run() }
  })
})

describe('사본 만들기', () => {
  test('a viewer copies it into their own files: its own history from v1, no request words, audited', async () => {
    const r = await A.json(`/api/artifact-docs/${mine}/copy`, { as: 'bob', ...jsonBody({}) })
    expect(r.status).toBe(200)
    expect(r.body.version).toBe(1)
    const c = docRow(A.ctx.db, r.body.id)!
    expect(c.path.startsWith('users/bob/Artifacts/')).toBe(true)
    expect(c).toMatchObject({ created_by: 'bob', source_chat_id: null, confidential: 0, share_id: null })
    const vs = versionsOf(A.ctx.db, r.body.id)
    expect(vs).toHaveLength(1)
    expect(vs[0]).toMatchObject({ version: 1, asked_by: 'bob', request: null, restored_from: null })
    expect((await meta(r.body.id, 'bob')).body).toMatchObject({ via: 'rules', latest: 1, canEdit: true })
    // the source is unchanged, and nobody else got the copy
    expect((await meta(r.body.id, 'alice')).status).toBe(404)
    expect(JSON.parse(auditRows('artifact.copy').at(-1)!.detail)).toEqual({ from: mine })
  })

  test('an older version, and someone who cannot open it gets the 404', async () => {
    const r = await A.json(`/api/artifact-docs/${mine}/copy`, { as: 'alice', ...jsonBody({ version: 1 }) })
    expect(r.status).toBe(200)
    expect((await get(`/api/artifact-docs/${r.body.id}/pages`, 'alice')).body.pages[0].html).not.toContain('표지 수정')
    expect((await A.json(`/api/artifact-docs/${mine}/copy`, { as: 'dana', ...jsonBody({}) })).status).toBe(404)
  })
})

describe('review of #1323', () => {
  const ask = (id: string, as: Person) => A.json(`/api/artifact-docs/${id}/request`, { as, ...jsonBody({}) })

  test('H1: Request access answers a real and a made-up id the same, twice, and costs the same budget', async () => {
    resetArtifactDocRestores()
    const d = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'Oracle check', content: deck('en'), chatId: null })
    const real1 = await ask(d.doc.id, 'dana'), real2 = await ask(d.doc.id, 'dana')
    const fake1 = await ask('ZZZZZZZZZZZZZZZZZZZZZZ', 'erin'), fake2 = await ask('ZZZZZZZZZZZZZZZZZZZZZZ', 'erin')
    for (const r of [real1, real2, fake1, fake2]) {
      expect(r.status).toBe(200)
      expect(Object.keys(r.body).sort()).toEqual(['askedAt', 'status'])
      expect(r.body.status).toBe('sent')
    }
    // never the first request's time: each answer is its own moment
    expect(Date.parse(real2.body.askedAt)).toBeGreaterThanOrEqual(Date.parse(real1.body.askedAt))
    expect(Date.parse(real2.body.askedAt)).toBeGreaterThanOrEqual(Date.parse(fake1.body.askedAt) - 5_000)
    // the hourly budget: 2 used by each; 18 more pass, the 21st is 429 for both
    for (let i = 0; i < 18; i++) {
      expect((await ask(d.doc.id, 'dana')).status).toBe(200)
      expect((await ask('ZZZZZZZZZZZZZZZZZZZZZZ', 'erin')).status).toBe(200)
    }
    const realOver = await ask(d.doc.id, 'dana'), fakeOver = await ask('ZZZZZZZZZZZZZZZZZZZZZZ', 'erin')
    expect(realOver.status).toBe(429)
    expect(fakeOver.status).toBe(429)
    expect(realOver.body.error.code).toBe(fakeOver.body.error.code)
    resetArtifactDocRestores()
    A.ctx.db.query("DELETE FROM file_access_requests WHERE requester_id IN ('dana', 'erin')").run()
  })

  test('M1: a folder-rule reader with an edit grant restores (a team artifact in a folder they only read)', async () => {
    resetArtifactDocRestores()
    // projects/falcon: alice writes, bob (finance) reads
    const c = { ...A.toolCtx('alice'), confirmWidening: async () => null }
    const d = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'Falcon deck', content: deck('en'), chatId: null, place: 'projects/falcon' })
    const v2 = deck('en'); v2.slides[0]!.slots.title = 'Falcon v2'
    saveVersion(A.ctx, A.toolCtx('alice'), d.doc.id, { base: 1, content: v2 })
    expect((await meta(d.doc.id, 'bob')).body).toMatchObject({ via: 'rules', canEdit: false })
    expect((await restore(d.doc.id, 'bob', 1)).status).toBe(403)
    expect((await share('alice', d.doc.path, { add: [user('bob', true)] })).status).toBe(200)
    expect((await meta(d.doc.id, 'bob')).body).toMatchObject({ via: 'rules', canEdit: true })
    const r = await restore(d.doc.id, 'bob', 1)
    expect(r.status).toBe(200)
    expect(versionsOf(A.ctx.db, d.doc.id).at(-1)).toMatchObject({ asked_by: 'bob', restored_from: 1 })
    // the file was written as its share's owner (alice), never as the server
    const ev = A.ctx.db.query("SELECT user_id FROM file_events WHERE path = ? AND action = 'update' ORDER BY id DESC LIMIT 1").get(d.doc.path) as { user_id: string }
    expect(ev.user_id).toBe('alice')
  })

  test('M2: a grant reader\'s pages never take the path of a picture they cannot open', async () => {
    fs.writeFileSync(path.join(A.team, 'users/alice/secret-plan-photo.png'), Buffer.from('89504e470d0a1a0a', 'hex'))
    const c = deck('en')
    c.slides.splice(1, 0, { layout: 'picture', slots: { title: 'Office', photo: { path: 'users/alice/secret-plan-photo.png' } } })
    const d = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'With photo', content: c, chatId: null })
    await share('alice', d.doc.path, { add: [user('bob')] })
    // what the template lays out (no template of this server draws pictures yet: the content it gets is what matters)
    const seen: string[] = []
    const engine = TEST_SLIDES.engine!
    const layout = engine.layout
    engine.layout = (x) => { seen.push(JSON.stringify(x)); return layout(x) }
    try {
      expect((await get(`/api/artifact-docs/${d.doc.id}/pages`, 'alice')).status).toBe(200)
      expect(seen.pop()).toContain('secret-plan-photo')
      const r = await get(`/api/artifact-docs/${d.doc.id}/pages`, 'bob')
      expect(r.status).toBe(200)
      const got = seen.pop()!
      expect(got).not.toContain('secret-plan-photo')
      expect(got).not.toContain('users/alice')
      expect(got).toContain(HIDDEN_PICTURE)
      expect(JSON.stringify(r.body)).not.toContain('secret-plan-photo')
    } finally { engine.layout = layout }
    // a picture the reader can open stays
    const masked = maskPictures(TEST_SLIDES, c, (p) => p === 'users/alice/secret-plan-photo.png')
    expect(JSON.stringify(masked)).toContain('secret-plan-photo')
    expect(JSON.stringify(c)).toContain('secret-plan-photo')
  })

  test('L3: a pure downgrade is logged as artifact.share with level view', async () => {
    const d = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'Downgrade', content: deck('en'), chatId: null })
    await share('alice', d.doc.path, { add: [user('bob', true)] })
    await share('alice', d.doc.path, { levels: [user('bob', false)] })
    const row = A.ctx.db.query("SELECT action, detail FROM audit_log WHERE action LIKE 'artifact.%share' ORDER BY id DESC LIMIT 1").get() as { action: string; detail: string }
    expect(row.action).toBe('artifact.share')
    expect(JSON.parse(row.detail)).toMatchObject({ level: 'view', levels: 1, edit: 0, removed: 0 })
  })

  test('L4: a team artifact with no owner known takes view but never edit', async () => {
    const c = { ...A.toolCtx('alice'), confirmWidening: async () => null }
    const d = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'Ownerless', content: deck('en'), chatId: null, place: 'shared' })
    A.ctx.db.query('DELETE FROM file_events WHERE path = ?').run(d.doc.path)
    const r = await share('carol', d.doc.path, { add: [user('bob', true)] })
    expect(r.status).toBe(400)
    expect(r.body.error.params.reason).toBe('edit_no_owner')
    expect((await share('carol', d.doc.path, { add: [user('bob')] })).status).toBe(200)
  })
})

describe('second review of #1323', () => {
  const photoDeck = async (title: string) => {
    fs.writeFileSync(path.join(A.team, 'users/alice/secret-plan-photo.png'), Buffer.from('89504e470d0a1a0a', 'hex'))
    const c = deck('en')
    c.slides.splice(1, 0, { layout: 'picture', slots: { title: 'Office', photo: { path: 'users/alice/secret-plan-photo.png' } } })
    return (await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title, content: c, chatId: null })).doc
  }

  test('a grant reader never gets the raw file: download 409 artifact_use_viewer; Shared with me and the link page point at /a/<id>; the AI\'s reads refuse', async () => {
    const d = await photoDeck('Raw guard')
    const s = await share('alice', d.path, { add: [user('erin')] })
    const linkId = s.body.link.id as string
    const list = await get('/api/files/shared-with-me', 'erin')
    expect(list.body.items.find((x: { linkId: string }) => x.linkId === linkId)).toMatchObject({ artifact: d.id })
    expect((await get(`/api/files/shared/${linkId}`, 'erin')).body).toMatchObject({ status: 'open', artifact: d.id })
    const dl = await A.req(`/api/files/shared/${linkId}/download`, { as: 'erin' })
    expect(dl.status).toBe(409)
    const text = await dl.text()
    expect(JSON.parse(text).error.params).toEqual({ reason: 'artifact_use_viewer', artifact: d.id })
    expect(text).not.toContain('secret-plan-photo')
    // its owner, who reads it by the folder rules, still downloads it
    expect((await A.req(`/api/files/shared/${linkId}/download`, { as: 'alice' })).status).toBe(200)
    // the AI's reads through the grant: by the link, and by the path
    const erin = A.ctx.files.principal('erin')
    expect(() => A.ctx.files.shared!.link(erin, `/f/${linkId}`)).toThrow(/artifact/)
    expect(() => A.ctx.files.shared!.at(erin, d.path)).toThrow(/artifact/)
    // a plain file shared the same way still downloads
    fs.writeFileSync(path.join(A.team, 'users/alice/plain-note.txt'), 'hello')
    const p = await share('alice', 'users/alice/plain-note.txt', { add: [user('erin')] })
    expect((await A.req(`/api/files/shared/${p.body.link.id}/download`, { as: 'erin' })).status).toBe(200)
  })

  test('copy through a grant does not name the picture it cannot copy', async () => {
    resetArtifactDocRestores()
    const d = await photoDeck('Copy guard')
    await share('alice', d.path, { add: [user('erin')] })
    const r = await A.json(`/api/artifact-docs/${d.id}/copy`, { as: 'erin', ...jsonBody({}) })
    expect(r.status).toBe(409)
    expect(r.body.error.params.reason).toBe('not_copyable')
    expect(r.body.error.params.picture).toBeUndefined()
    expect(JSON.stringify(r.body)).not.toContain('secret-plan-photo')
  })

  test('Undo of a removal brings an editor back as an editor', async () => {
    const d = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'Undo edit', content: deck('en'), chatId: null })
    await share('alice', d.doc.path, { add: [user('erin', true)] })
    const rm = await share('alice', d.doc.path, { remove: [user('erin')] })
    expect(rm.body.undo?.id).toBeTruthy()
    const back = await A.json('/api/files/shares/undo', { as: 'alice', ...jsonBody({ id: rm.body.undo.id }) })
    expect(back.status).toBe(200)
    expect(back.body.people.find((x: { subjectId: string }) => x.subjectId === 'erin')).toMatchObject({ edit: true })
  })

  test('Request access takes at least its minimum time, for a made-up id too', async () => {
    resetArtifactDocRestores()
    const t0 = performance.now()
    expect((await A.json('/api/artifact-docs/YYYYYYYYYYYYYYYYYYYYYY/request', { as: 'carol', ...jsonBody({}) })).status).toBe(200)
    expect(performance.now() - t0).toBeGreaterThanOrEqual(ARTIFACT_REQUEST_MIN_MS - 0.5)
    resetArtifactDocRestores()
  })
})

describe('second review of #1323: a shared folder', () => {
  test('an artifact inside a folder shared with someone: never its raw file, by the page or the AI', async () => {
    fs.mkdirSync(path.join(A.team, 'users/alice/Box'), { recursive: true })
    const c = deck('en')
    const d = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'In a box', content: c, chatId: null, place: 'users/alice/Box' })
    fs.writeFileSync(path.join(A.team, 'users/alice/Box/readme.txt'), 'plain')
    const s = await share('alice', 'users/alice/Box', { add: [user('erin')] })
    expect(s.status).toBe(200)
    const linkId = s.body.link.id as string
    const sub = path.basename(d.doc.path)
    const dl = await A.req(`/api/files/shared/${linkId}/download?sub=${encodeURIComponent(sub)}`, { as: 'erin' })
    expect(dl.status).toBe(409)
    expect(JSON.parse(await dl.text()).error.params.reason).toBe('artifact_use_viewer')
    // a plain file beside it still downloads
    expect((await A.req(`/api/files/shared/${linkId}/download?sub=readme.txt`, { as: 'erin' })).status).toBe(200)
    // the AI's read inside the shared folder
    const { sharedFolderChild } = await import('../../server/src/files/shared-folder-reads')
    expect(() => sharedFolderChild(A.ctx, A.ctx.files.principal('erin'), `/f/${linkId}/${sub}`, 'en')).toThrow(/artifact/)
  })
})
