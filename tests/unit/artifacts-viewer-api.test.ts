// The artifact viewer's routes (artifacts PR 5; docs/design/artifacts.md §10.5, §6.4, §7.3; decision
// docs/decisions/20261209-artifacts-viewer.md): who reaches an artifact (its creator, a project member, nobody without
// read on its file, never a guest outside their own places: the same 404 a missing one gets), the versions with the
// history rule, the pages, a person's restore (a new version through the tool's own restore; a reader gets 403), the
// chat's answer cards and the Fetch Metadata refusal.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { componentC } from '../../server/src/team-files/component'
import { createDoc, saveVersion, versionsOf } from '../../server/src/artifacts/store'
import { resetArtifactDocRestores } from '../../server/src/artifacts/http'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { makeCApp, jsonBody, type CApp, type Person } from '../lib/c-app'
import { deck, dropTestTemplates, TEST_SLIDES, useTestTemplates } from '../lib/artifact-test-template'

let A: CApp
let mine = '', atlas = '', falcon = '', chatA = ''
const projectChat = (user: Person, project: string) => { const c = A.chat(user); A.ctx.db.query('UPDATE chats SET project_id = ? WHERE id = ?').run(project, c); return c }
beforeAll(async () => {
  A = await makeCApp('artifacts-viewer-api')
  useTestTemplates()
  // projects/atlas: the finance group writes there (bob, and dana here). projects/falcon: alice writes, finance reads
  A.ctx.db.query("INSERT INTO group_members VALUES ('finance', 'dana')").run()
  A.ctx.db.query("INSERT INTO projects (id, name, folder_path, created_by) VALUES ('p-atlas', 'Atlas', 'projects/atlas', 'bob')").run()
  A.ctx.db.query("INSERT INTO projects (id, name, folder_path, created_by) VALUES ('p-falcon', 'Falcon', 'projects/falcon', 'alice')").run()
  // alice's own deck, made in her chat (v1, v2)
  chatA = A.chat('alice')
  const turnA = A.turn('alice', chatA)
  A.ctx.db.query("UPDATE turns SET message_id = 'msg-a1' WHERE id = ?").run(turnA)
  const c = A.toolCtx('alice', turnA)
  mine = (await createDoc(A.ctx, c, { template: TEST_SLIDES, title: '주간 영업 보고', content: deck('ko'), chatId: chatA, request: '주간 보고 만들어 줘 (내 메모 참고)' })).doc.id
  const v2 = deck('ko'); v2.slides[0]!.slots.title = '2026년 4분기 영업 보고 (수정)'
  saveVersion(A.ctx, c, mine, { base: 1, content: v2, request: '표지 제목 고쳐 줘' })
  // bob's project deck, made in a project chat of his; dana (finance) edits it from her own chat, then from a
  // confidential one
  const chatB = projectChat('bob', 'p-atlas')
  atlas = (await createDoc(A.ctx, A.toolCtx('bob', A.turn('bob', chatB)), { template: TEST_SLIDES, title: 'Atlas weekly', content: deck('en'), chatId: chatB, request: 'weekly from my notes' })).doc.id
  const e = deck('en'); e.slides[1]!.slots.title = 'This week, updated'
  saveVersion(A.ctx, A.toolCtx('dana', A.turn('dana', A.chat('dana'))), atlas, { base: 1, content: e, request: 'update the summary title' })
  const chatS = A.chat('dana')
  A.ctx.db.query('INSERT INTO safe_ops_chats (chat_id, material) VALUES (?, 1)').run(chatS)
  const s = deck('en'); s.slides[1]!.slots.title = 'Secret plan'
  saveVersion(A.ctx, A.toolCtx('dana', A.turn('dana', chatS)), atlas, { base: 2, content: s, request: 'use the merger numbers' })
  // alice's falcon deck: bob (finance) only reads projects/falcon
  const chatF = projectChat('alice', 'p-falcon')
  const fc = A.toolCtx('alice', A.turn('alice', chatF))
  falcon = (await createDoc(A.ctx, fc, { template: TEST_SLIDES, title: 'Falcon plan', content: deck('en'), chatId: chatF })).doc.id
  const f2 = deck('en'); f2.slides[0]!.slots.title = 'Falcon plan v2'
  saveVersion(A.ctx, fc, falcon, { base: 1, content: f2 })
})
afterAll(async () => { dropTestTemplates(); await A.close() })

const get = (p: string, as: Person, headers: Record<string, string> = {}) => A.json(p, { as, headers })
const restore = (id: string, as: Person, version: number) => A.json(`/api/artifact-docs/${id}/restore`, { as, ...jsonBody({ version }) })

describe('who reaches an artifact', () => {
  test('its creator: meta, versions and pages', async () => {
    const m = await get(`/api/artifact-docs/${mine}`, 'alice')
    expect(m.status).toBe(200)
    expect(m.body).toMatchObject({ id: mine, title: '주간 영업 보고', kind: 'slides', latest: 2, canEdit: true, confidential: false, outside: false, sourceChatId: chatA, template: { id: 'T0', version: 1, name: 'Test deck' } })
    expect(m.body.exports[0]).toBe('pptx')
    const p = await get(`/api/artifact-docs/${mine}/pages`, 'alice')
    expect(p.status).toBe(200)
    expect(p.body).toMatchObject({ version: 2, layout: 'fit' })
    expect(p.body.pages).toHaveLength(4)
    expect(p.body.pages[0].html).toContain('2026년 4분기 영업 보고 (수정)')
    // static: the engine's markup, no script
    expect(p.body.pages.some((x: { html: string }) => /<script/i.test(x.html))).toBe(false)
    const v1 = await get(`/api/artifact-docs/${mine}/pages?version=1`, 'alice')
    expect(v1.body.version).toBe(1)
    expect(v1.body.pages[0].html).toContain('2026년 4분기 영업 보고<')
    expect((await get(`/api/artifact-docs/${mine}/pages?version=7`, 'alice')).status).toBe(404)
  })

  test('content is text, never markup', async () => {
    const x = deck('en'); x.slides[0]!.slots.title = '<img src=x onerror=alert(1)>'
    const d = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'Escape', content: x, chatId: null })
    const p = await get(`/api/artifact-docs/${d.doc.id}/pages`, 'alice')
    expect(p.body.pages[0].html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(p.body.pages[0].html).not.toContain('<img src=x')
  })

  test('a project member reads it and may restore; the chat behind it stays its creator\'s', async () => {
    const m = await get(`/api/artifact-docs/${atlas}`, 'dana')
    expect(m.status).toBe(200)
    expect(m.body).toMatchObject({ canEdit: true, sourceChatId: null, latest: 3 })
  })

  test('someone who cannot read the file, and a guest, get the 404 of a missing one', async () => {
    const missing = await get('/api/artifact-docs/AAAAAAAAAAAAAAAAAAAAAA', 'carol')
    expect(missing.status).toBe(404)
    for (const who of ['bob', 'carol', 'erin'] as const) {
      for (const p of [`/api/artifact-docs/${mine}`, `/api/artifact-docs/${mine}/versions`, `/api/artifact-docs/${mine}/pages`]) {
        const r = await get(p, who)
        expect(r.status).toBe(404)
        expect(r.body.error.code).toBe(missing.body.error.code)
        expect(JSON.stringify(r.body)).not.toContain('영업')
      }
      expect((await restore(mine, who, 1)).status).toBe(404)
    }
    A.ctx.db.query("UPDATE users SET guest = 1 WHERE id = 'erin'").run()
    try {
      expect((await get(`/api/artifact-docs/${atlas}`, 'erin')).status).toBe(404)
      expect((await restore(atlas, 'erin', 1)).status).toBe(404)
    } finally { A.ctx.db.query("UPDATE users SET guest = 0 WHERE id = 'erin'").run() }
  })

  test('a request another site starts is refused', async () => {
    const r = await get(`/api/artifact-docs/${mine}`, 'alice', { 'sec-fetch-site': 'cross-site' })
    expect(r.status).toBe(403)
    expect(r.body.error.params.reason).toBe('cross_site')
    expect((await get(`/api/artifact-docs/${mine}/pages`, 'alice', { 'sec-fetch-site': 'same-site' })).status).toBe(403)
    expect((await get(`/api/artifact-docs/${mine}`, 'alice', { 'sec-fetch-site': 'same-origin' })).status).toBe(200)
  })
})

describe('the history (§6.4, §6.3, §7.3)', () => {
  test('its creator sees every request of their own', async () => {
    const r = await get(`/api/artifact-docs/${mine}/versions`, 'alice')
    expect(r.body.items.map((v: { version: number }) => v.version)).toEqual([2, 1])
    expect(r.body.items[0]).toMatchObject({ version: 2, askedBy: { id: 'alice' }, request: '표지 제목 고쳐 줘', restoredFrom: null, kept: true })
    expect(r.body.items[1]).toMatchObject({ version: 1, request: '주간 보고 만들어 줘 (내 메모 참고)', kept: true })
  })

  test('another person sees who asked and when; the words of the source chat and of a confidential chat stay hidden', async () => {
    const r = await get(`/api/artifact-docs/${atlas}/versions`, 'dana')
    const [v3, v2, v1] = r.body.items
    // v1: bob, in his source chat: who and when only
    expect(v1).toMatchObject({ version: 1, askedBy: { id: 'bob' }, request: null })
    // dana's own requests: hers to see
    expect(v2).toMatchObject({ version: 2, askedBy: { id: 'dana' }, request: 'update the summary title' })
    expect(v3).toMatchObject({ version: 3, askedBy: { id: 'dana' }, request: 'use the merger numbers' })
    const b = await get(`/api/artifact-docs/${atlas}/versions`, 'bob')
    const [b3, b2, b1] = b.body.items
    expect(b1.request).toBe('weekly from my notes')
    // dana's edit from her own, not confidential, chat: shown to everyone who opens it
    expect(b2.request).toBe('update the summary title')
    // from her confidential chat: never to anyone else
    expect(b3).toMatchObject({ askedBy: { id: 'dana' }, request: null })
  })

  test('the AI acting for someone reads the same history', async () => {
    const r = await runArtifactDoc(A.ctx, { action: 'read', id: atlas }, A.toolCtx('bob'))
    expect(r.text).toContain('"update the summary title"')
    expect(r.text).not.toContain('merger')
    const d = await runArtifactDoc(A.ctx, { action: 'read', id: atlas }, A.toolCtx('dana'))
    expect(d.text).not.toContain('weekly from my notes')
  })
})

describe('the request scope is decided when a version is saved, and fails closed (review of #1312)', () => {
  test('each version records its scope from the chat it was asked in', () => {
    const scopes = (id: string) => versionsOf(A.ctx.db, id).map((v) => v.request_scope)
    // bob's source chat (creator), dana's own chat (all), dana's confidential chat (asker)
    expect(scopes(atlas).slice(0, 3)).toEqual(['creator', 'all', 'asker'])
  })

  test('purging the confidential chat keeps its words hidden', async () => {
    const v3 = versionsOf(A.ctx.db, atlas)[2]!
    const chat = (A.ctx.db.query('SELECT chat_id FROM turns WHERE id = ?').get(v3.turn_id) as { chat_id: string }).chat_id
    A.ctx.db.query('DELETE FROM safe_ops_chats WHERE chat_id = ?').run(chat)
    A.ctx.db.query('DELETE FROM turns WHERE chat_id = ?').run(chat)
    A.ctx.db.query('DELETE FROM chats WHERE id = ?').run(chat)
    const r = await get(`/api/artifact-docs/${atlas}/versions`, 'bob')
    expect(r.body.items.find((x: { version: number }) => x.version === 3)).toMatchObject({ askedBy: { id: 'dana' }, request: null })
    const t = await runArtifactDoc(A.ctx, { action: 'read', id: atlas }, A.toolCtx('bob'))
    expect(t.text).not.toContain('merger')
    // still the asker's own
    expect((await get(`/api/artifact-docs/${atlas}/versions`, 'dana')).body.items.find((x: { version: number }) => x.version === 3).request).toBe('use the merger numbers')
  })

  // both on a falcon artifact (alice writes there, bob only reads), so only the stored scope can hide the words: no
  // source-chat or confidential rule applies to them
  const bobSees = async (id: string, version: number) => {
    const h = (await get(`/api/artifact-docs/${id}/versions`, 'bob')).body.items.find((x: { version: number }) => x.version === version)
    const t = await runArtifactDoc(A.ctx, { action: 'read', id }, A.toolCtx('bob'))
    return { history: h.request as string | null, tool: t.text }
  }

  test('a version saved with no turn: the asker only', async () => {
    const chatF = projectChat('alice', 'p-falcon')
    const { doc } = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'No turn', content: deck('en'), chatId: chatF, request: 'my private words' })
    expect(doc.path.startsWith('projects/falcon/')).toBe(true)
    expect(versionsOf(A.ctx.db, doc.id)[0]!.request_scope).toBe('asker')
    const seen = await bobSees(doc.id, 1)
    expect(seen.history).toBeNull()
    expect(seen.tool).not.toContain('my private words')
    expect((await get(`/api/artifact-docs/${doc.id}/versions`, 'alice')).body.items[0].request).toBe('my private words')
  })

  test('a row with no scope (saved before migration 371), asked outside the source chat: the asker only', async () => {
    const chatF = projectChat('alice', 'p-falcon')
    const { doc } = await createDoc(A.ctx, A.toolCtx('alice', A.turn('alice', chatF)), { template: TEST_SLIDES, title: 'Older row', content: deck('en'), chatId: chatF })
    // version 2 asked from another chat of alice's (neither the source chat nor confidential), its scope then cleared
    const other = A.toolCtx('alice', A.turn('alice', A.chat('alice')))
    const v2 = deck('en'); v2.slides[0]!.slots.title = 'Older row v2'
    saveVersion(A.ctx, other, doc.id, { base: 1, content: v2, request: 'older words' })
    expect(versionsOf(A.ctx.db, doc.id)[1]!.request_scope).toBe('all')
    A.ctx.db.query('UPDATE artifact_doc_versions SET request_scope = NULL WHERE doc_id = ? AND version = 2').run(doc.id)
    const seen = await bobSees(doc.id, 2)
    expect(seen.history).toBeNull()
    expect(seen.tool).not.toContain('older words')
    expect((await get(`/api/artifact-docs/${doc.id}/versions`, 'alice')).body.items[0].request).toBe('older words')
  })
})

describe('restore', () => {
  test('an old version comes back as a new version; nothing is deleted', async () => {
    resetArtifactDocRestores()
    const r = await restore(mine, 'alice', 1)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ version: 3, restoredFrom: 1 })
    const vs = versionsOf(A.ctx.db, mine)
    expect(vs.map((v) => v.version)).toEqual([1, 2, 3])
    expect(vs[2]).toMatchObject({ asked_by: 'alice', restored_from: 1, request: null })
    expect(vs[2]!.sha256).toBe(vs[0]!.sha256)
    const p = await get(`/api/artifact-docs/${mine}/pages`, 'alice')
    expect(p.body.pages[0].html).toContain('2026년 4분기 영업 보고<')
    const again = await restore(mine, 'alice', 3)
    expect(again.status).toBe(409)
    expect(again.body.error.params.reason).toBe('already_newest')
    expect((await restore(mine, 'alice', 9)).status).toBe(404)
  })

  test('a reader of the folder sees it and its history, but may not restore', async () => {
    const m = await get(`/api/artifact-docs/${falcon}`, 'bob')
    expect(m.status).toBe(200)
    expect(m.body.canEdit).toBe(false)
    expect((await get(`/api/artifact-docs/${falcon}/versions`, 'bob')).body.items).toHaveLength(2)
    const r = await restore(falcon, 'bob', 1)
    expect(r.status).toBe(403)
    expect(r.body.error.params.reason).toBe('read_only')
    expect(versionsOf(A.ctx.db, falcon)).toHaveLength(2)
  })

  test('a project member restores, through the same write as the tool', async () => {
    resetArtifactDocRestores()
    const r = await restore(atlas, 'dana', 1)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ version: 4, restoredFrom: 1 })
    const fv = A.ctx.db.query("SELECT author_id FROM file_versions WHERE path = 'projects/atlas/Artifacts/Atlas weekly.tslides' ORDER BY version DESC LIMIT 1").get() as { author_id: string }
    expect(fv.author_id).toBe('dana')
  })

  test('30 a minute per person', async () => {
    resetArtifactDocRestores()
    let last = 0
    for (let i = 0; i < 31 && (last === 0 || last === 200); i++) {
      const n = versionsOf(A.ctx.db, mine).length
      last = (await restore(mine, 'alice', n - 1)).status
    }
    expect(last).toBe(429)
    resetArtifactDocRestores()
  })
})

describe('the chat\'s answer cards', () => {
  test('the chat\'s person sees the artifacts its turns saved, with the answer they belong to', async () => {
    const r = await get(`/api/chats/${chatA}/artifact-docs`, 'alice')
    expect(r.status).toBe(200)
    // with its file's path (the card's folder words; the answer's file note leaves out a file with its card)
    expect(r.body.items).toEqual([{ id: mine, title: '주간 영업 보고', kind: 'slides', version: 2, messageId: 'msg-a1', path: expect.stringMatching(/^users\/[^/]+\/Artifacts\/주간 영업 보고\.tslides$/) }])
  })
  test('someone else\'s chat: the 404 of a missing chat', async () => {
    expect((await get(`/api/chats/${chatA}/artifact-docs`, 'bob')).status).toBe(404)
  })
})

describe('restore is checked as the person restoring (review of #1310)', () => {
  test('a picture they cannot open does not come back, and the refusal names it', async () => {
    fs.mkdirSync(path.join(A.team, 'users/bob'), { recursive: true })
    fs.writeFileSync(path.join(A.team, 'users/bob/private.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const chat = projectChat('bob', 'p-atlas')
    const c = deck('en'); c.slides.splice(1, 0, { layout: 'picture', slots: { title: 'Private', photo: { path: 'users/bob/private.png' } } })
    const bc = A.toolCtx('bob', A.turn('bob', chat))
    const { doc } = await createDoc(A.ctx, bc, { template: TEST_SLIDES, title: 'With a picture', content: c, chatId: chat })
    saveVersion(A.ctx, bc, doc.id, { base: 1, content: deck('en') })
    resetArtifactDocRestores()
    const r = await restore(doc.id, 'dana', 1)
    expect(r.status).toBe(409)
    expect(r.body.error.params).toMatchObject({ reason: 'not_restorable', picture: 'private.png' })
    expect(versionsOf(A.ctx.db, doc.id)).toHaveLength(2)
    // bob can open it: restored
    expect((await restore(doc.id, 'bob', 1)).body).toEqual({ version: 3, restoredFrom: 1 })
  })
})

describe('an artifact in the trash', () => {
  test('says "in the trash" only to someone who may see it there; the others get the plain 404', async () => {
    const { doc } = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'To the trash', content: deck('en'), chatId: null })
    componentC(A.ctx).files.remove('alice', doc.path)
    const a = await get(`/api/artifact-docs/${doc.id}`, 'alice')
    expect(a.status).toBe(404)
    expect(a.body.error.params).toEqual({ reason: 'trashed' })
    const b = await get(`/api/artifact-docs/${doc.id}`, 'bob')
    expect(b.status).toBe(404)
    expect(b.body.error.params).toBeUndefined()
  })
})
