// Team templates (artifacts phase 2, "템플릿으로 저장"; decision docs/decisions/20261214-artifacts-team-templates.md;
// server/src/artifacts/team-templates.ts): who saves (a member proposes a draft, an owner or admin publishes), who
// lists and manages them, what the sample keeps (no title, request words or speaker notes; a picture only when the whole
// team reads it), the AI's catalogue and `create` (the base's slots on the template's layouts only), the picker's team
// cards, versions (an artifact keeps its own), hide and delete.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { createDoc, docRow } from '../../server/src/artifacts/store'
import { resetTeamTemplateSaves } from '../../server/src/artifacts/http'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { catalogueListing, fullCatalogueText, layoutsUsed, SAMPLE_DOC_META, scrubSample, resolveTemplate, teamRow, usableTemplate } from '../../server/src/artifacts/team-templates'
import { HIDDEN_PICTURE } from '../../server/src/artifacts/validate'
import type { SlidesContent } from '../../server/src/artifacts/model'
import { makeCApp, jsonBody, type CApp, type Person } from '../lib/c-app'
import { makePng } from '../lib/images'
import { deck, dropTestTemplates, TEST_DOC, TEST_SLIDES, useTestTemplates } from '../lib/artifact-test-template'
import { artifactTemplate, catalogueText, templatePicker as picker } from '../../server/src/artifacts/catalogue'
import type { DocumentContent } from '../../server/src/artifacts/model'

let A: CApp
const get = (p: string, as: Person) => A.json(p, { as })
const post = (p: string, as: Person, body: unknown) => A.json(p, { as, ...jsonBody(body) })
const save = (id: string, as: Person, body: Record<string, unknown>) => post(`/api/artifact-docs/${id}/template`, as, body)
const admin = (as: Person) => get('/api/admin/artifact-templates', as)
const members = (as: Person) => get('/api/artifact-templates', as)
const tool = (as: Person, a: Record<string, unknown>) => runArtifactDoc(A.ctx, a as never, A.toolCtx(as, A.turn(as, A.chat(as))))
const auditRows = (action: string) => A.ctx.db.query('SELECT actor_id AS actor, target, detail FROM audit_log WHERE action = ? ORDER BY id').all(action) as { actor: string; target: string; detail: string }[]

/** a deck with a picture slide and speaker notes: the cover carries `title`, the picture is `photo` */
function pictureDeck(title: string, photo: string): SlidesContent {
  return { slides: [
    { layout: 'cover', slots: { title, subtitle: '영업팀' }, notes: 'NOTES-CANARY 내 메모: 김 부장 연봉 협상' },
    { layout: 'picture', slots: { title: '현장 사진', photo: { path: photo, alt: 'ALT-CANARY 김 부장 집 앞' } } },
    { layout: 'bullets', slots: { title: '요약', points: ['신규 계약 3건'] } },
    { layout: 'closing', slots: { title: '감사합니다' } },
  ] }
}

let aliceDoc = '', aliceTeamPic = '', danaDoc = ''
beforeAll(async () => {
  A = await makeCApp('artifacts-team-templates')
  useTestTemplates()
  // a picture everyone reads (shared/) and one only marketing reads
  fs.mkdirSync(path.join(A.team, 'shared/brand'), { recursive: true })
  fs.writeFileSync(path.join(A.team, 'shared/brand/team.png'), makePng(64, 64))
  fs.writeFileSync(path.join(A.team, 'groups/marketing/private.png'), makePng(64, 64, [200, 0, 0]))
  // alice's deck (a member), with the marketing-only picture
  const c = A.toolCtx('alice', A.turn('alice', A.chat('alice')))
  aliceDoc = (await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'TITLE-CANARY 주간 보고', content: pictureDeck('2026 4분기 영업 보고', 'groups/marketing/private.png'), chatId: null, request: 'REQUEST-CANARY 내 메모로 만들어 줘' })).doc.id
  // another of alice's, with the team's picture
  aliceTeamPic = (await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'team picture', content: pictureDeck('팀 사진 보고', 'shared/brand/team.png'), chatId: null })).doc.id
  // dana's (the owner's) own deck
  const d = A.toolCtx('dana', A.turn('dana', A.chat('dana')))
  danaDoc = (await createDoc(A.ctx, d, { template: TEST_SLIDES, title: 'Dana deck', content: deck('ko'), chatId: null })).doc.id
})
afterAll(async () => { dropTestTemplates(); await A.close() })

describe('who may save, and what a save is', () => {
  test('the viewer says what the caller may do: a member proposes, the owner publishes, a reader nothing', async () => {
    expect((await get(`/api/artifact-docs/${aliceDoc}`, 'alice')).body.saveAsTemplate).toBe('propose')
    expect((await get(`/api/artifact-docs/${danaDoc}`, 'dana')).body.saveAsTemplate).toBe('publish')
  })

  test('someone who cannot open it: the 404 of a missing artifact, nothing saved', async () => {
    const r = await save(aliceDoc, 'bob', { name: 'Bob 템플릿' })
    expect(r.status).toBe(404)
    // the owner and admins do not read alice's folder either
    expect((await save(aliceDoc, 'dana', { name: 'x' })).status).toBe(404)
    expect(A.ctx.db.query('SELECT COUNT(*) n FROM team_templates').get()).toEqual({ n: 0 })
  })

  test('a member\'s save is a draft: in Admin only, never in the members\' list, the AI\'s catalogue or create', async () => {
    resetTeamTemplateSaves()
    const r = await save(aliceDoc, 'alice', { name: '우리 주간 보고', description: '매주 월요일 영업 보고' })
    expect(r.status).toBe(200)
    expect(r.body.template).toMatchObject({ status: 'draft', version: 1, placeholders: 1 })
    const id = r.body.template.id as string
    expect(id).toMatch(/^team:[0-9a-f-]{36}$/)
    expect((await members('alice')).body.items).toEqual([])
    expect((await members('carol')).body.items).toEqual([])
    const list = await admin('carol')
    expect(list.status).toBe(200)
    expect(list.body.items).toEqual([expect.objectContaining({ id, name: '우리 주간 보고', status: 'draft', hidden: false, placeholders: 1, createdBy: { id: 'alice', name: 'Alice Kim' }, base: { id: 'T0', name: 'Test deck' }, layouts: ['cover', 'picture', 'bullets', 'closing'] })])
    expect(fullCatalogueText(A.ctx)).not.toContain(id)
    expect(usableTemplate(A.ctx.db, id)).toBeNull()
    await expect(tool('alice', { action: 'create', template: id, title: 'x', content: deck('en') })).rejects.toThrow('no template')
  })

  test('the sample: no title, no request words, no speaker notes; a picture not every member reads is a placeholder', () => {
    const row = A.ctx.db.query('SELECT sample, layouts FROM team_template_versions').get() as { sample: string; layouts: string }
    expect(row.sample).not.toContain('TITLE-CANARY')
    expect(row.sample).not.toContain('REQUEST-CANARY')
    expect(row.sample).not.toContain('NOTES-CANARY')
    expect(row.sample).not.toContain('groups/marketing')
    // the alt text of a hidden picture names it as much as its path (review of #1487)
    expect(row.sample).not.toContain('ALT-CANARY')
    expect(row.sample).toContain(HIDDEN_PICTURE)
    expect(row.sample).toContain('2026 4분기 영업 보고')
    expect(JSON.parse(row.layouts)).toEqual(['cover', 'picture', 'bullets', 'closing'])
  })

  test('a picture the whole team reads stays', async () => {
    const r = await save(aliceTeamPic, 'alice', { name: '팀 사진 보고' })
    expect(r.status).toBe(200)
    expect(r.body.template.placeholders).toBe(0)
    const s = A.ctx.db.query('SELECT sample FROM team_template_versions WHERE template_id = ?').get(r.body.template.id.slice(5)) as { sample: string }
    expect(s.sample).toContain('shared/brand/team.png')
    // a picture the team reads keeps its alt text
    expect(s.sample).toContain('ALT-CANARY')
    expect(s.sample).not.toContain(HIDDEN_PICTURE)
  })

  test('a reader (a view grant) may not save; a member may not replace; a guest-like or unknown name is refused', async () => {
    const p = docRow(A.ctx.db, aliceDoc)!.path
    const s = await A.json('/api/files/shares', { as: 'alice', ...jsonBody({ path: p, add: [{ subjectType: 'user', subjectId: 'bob' }] }, 'PUT') })
    expect(s.status).toBe(200)
    const r = await save(aliceDoc, 'bob', { name: 'bob' })
    expect(r.status).toBe(403)
    expect(r.body.error.params.reason).toBe('read_only')
    expect((await get(`/api/artifact-docs/${aliceDoc}`, 'bob')).body.saveAsTemplate).toBeNull()
    const draft = (await admin('carol')).body.items[0].id
    const rep = await save(aliceDoc, 'alice', { name: 'x', replace: draft })
    expect(rep.status).toBe(403)
    // an owner may not replace a draft either (the contract: a published template's new version)
    const dr = await save(danaDoc, 'dana', { name: 'x', replace: draft })
    expect(dr.status).toBe(409)
    expect(dr.body.error.params.reason).toBe('draft')
    expect((await save(aliceDoc, 'alice', { name: '' })).status).toBe(400)
    expect((await save(aliceDoc, 'alice', { name: 'a\u202eb' })).status).toBe(400)
  })

  test('a confidential artifact and a free-form page are never templates', async () => {
    const chatS = A.chat('alice')
    A.ctx.db.query('INSERT INTO safe_ops_chats (chat_id, material) VALUES (?, 1)').run(chatS)
    const secret = await createDoc(A.ctx, A.toolCtx('alice', A.turn('alice', chatS)), { template: TEST_SLIDES, title: 'Secret', content: deck('en'), chatId: chatS })
    const r = await save(secret.doc.id, 'alice', { name: 'secret' })
    expect(r.status).toBe(409)
    expect(r.body.error.params.reason).toBe('artifact_confidential')
    expect((await get(`/api/artifact-docs/${secret.doc.id}`, 'alice')).body.saveAsTemplate).toBeNull()
    const page = await tool('alice', { action: 'create', template: 'page', title: 'page', content: { type: 'html', source: '<p>hi</p>' } })
    const pid = (page.structured as { id: string }).id
    const pr = await save(pid, 'alice', { name: 'page' })
    expect(pr.status).toBe(409)
    expect(pr.body.error.params.reason).toBe('page')
  })
})

describe('managing them (owner and admins)', () => {
  test('members are refused the admin routes; guests never reach the list', async () => {
    const id = (await admin('carol')).body.items[0].id
    expect((await admin('alice')).status).toBe(403)
    expect((await post(`/api/admin/artifact-templates/${encodeURIComponent(id)}/publish`, 'alice', {})).status).toBe(403)
    expect((await A.json(`/api/admin/artifact-templates/${encodeURIComponent(id)}`, { as: 'alice', ...jsonBody({ hidden: true }, 'PATCH') })).status).toBe(403)
    expect((await A.json(`/api/admin/artifact-templates/${encodeURIComponent(id)}`, { as: 'alice', method: 'DELETE' })).status).toBe(403)
    expect(teamRow(A.ctx.db, id)).toMatchObject({ status: 'draft', hidden: 0, deleted_at: null })
  })

  test('publish: from now on the members\' list, the catalogue, the picker and create offer it', async () => {
    const id = (await admin('carol')).body.items.find((x: { name: string }) => x.name === '우리 주간 보고').id as string
    const r = await post(`/api/admin/artifact-templates/${encodeURIComponent(id)}/publish`, 'carol', {})
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ id, status: 'published' })
    expect((await post(`/api/admin/artifact-templates/${encodeURIComponent(id)}/publish`, 'carol', {})).body.error.params.reason).toBe('already_published')
    const m = await members('bob')
    expect(m.body.items).toEqual([{ id, name: '우리 주간 보고', description: '매주 월요일 영업 보고', kind: 'slides', base: { id: 'T0', name: 'Test deck' }, version: 1, layouts: ['cover', 'picture', 'bullets', 'closing'] }])
    // the tool's listing (each turn): one short line, no layouts and no sample; the templates action: its layouts only
    const listing = catalogueListing(A.ctx.db)
    expect(listing).toContain(`${id}@1 (slides) "우리 주간 보고", on T0`)
    expect(listing.split('Team templates')[1]).not.toContain('  - ')
    expect(listing).not.toContain('2026 4분기')
    const full = fullCatalogueText(A.ctx)
    expect(full).toContain(`${id}@1 (slides) "우리 주간 보고", on T0@1`)
    expect(full.split('Team templates')[1]).not.toContain('  - kpi:')
    const t = await tool('bob', { action: 'templates', template: id })
    expect(t.text).toContain('sample content')
    expect(t.text).toContain('2026 4분기 영업 보고')
    expect(t.text).not.toContain('NOTES-CANARY')
    // the picker: a team card
    const p = picker([{ label: 'a', value: 'T0' }, { label: 'b', value: id }], 'ko', '템플릿 없이', (x) => usableTemplate(A.ctx.db, x))
    expect(p?.templates).toEqual([
      { id: 'T0', kind: 'slides', name: '테스트 덱', layouts: ['cover', 'bullets', 'kpi', 'picture', 'closing'] },
      { id, kind: 'slides', name: '우리 주간 보고', layouts: ['cover', 'picture', 'bullets', 'closing'], team: true },
    ])
    expect(auditRows('artifact.template.publish').at(-1)).toMatchObject({ actor: 'carol', target: id })
  })

  test('create from a team template: the base\'s slots on its layouts only', async () => {
    const id = (await members('bob')).body.items[0].id as string
    // a kpi slide: a layout of the base the template does not keep
    const bad = await tool('bob', { action: 'create', template: id, title: 'Bob 보고', content: deck('ko') })
    expect(bad.isError).toBe(true)
    expect(bad.text).toContain('unknown layout "kpi"')
    const ok = await tool('bob', { action: 'create', template: id, title: 'Bob 보고', content: deck('en') })
    expect(ok.isError ?? false).toBe(false)
    const made = docRow(A.ctx.db, (ok.structured as { id: string }).id)!
    expect(made).toMatchObject({ template_id: id, template_version: 1, kind: 'slides' })
    // a base's slot rule still holds (a title too long for its slot)
    const long = deck('en'); long.slides[0]!.slots.title = 'x'.repeat(41)
    expect((await tool('bob', { action: 'create', template: id, title: 'long', content: long })).isError).toBe(true)
  })

  test('the owner replaces it from another artifact: a new version; an artifact made before keeps its own', async () => {
    const id = (await members('bob')).body.items.find((x: { name: string }) => x.name === '우리 주간 보고').id as string
    const before = A.ctx.db.query('SELECT id FROM artifact_docs WHERE template_id = ?').get(id) as { id: string }
    resetTeamTemplateSaves()
    // dana's deck has no picture slide: version 2 keeps cover, bullets, kpi, closing
    const r = await save(danaDoc, 'dana', { name: '우리 주간 보고', replace: id })
    expect(r.status).toBe(200)
    expect(r.body.template).toMatchObject({ id, status: 'published', version: 2 })
    expect(layoutsUsed('slides', deck('ko'))).toEqual(['cover', 'bullets', 'kpi', 'closing'])
    expect(Object.keys(resolveTemplate(A.ctx.db, id)!.layouts)).toEqual(['cover', 'bullets', 'kpi', 'closing'])
    expect(Object.keys(resolveTemplate(A.ctx.db, id, 1)!.layouts)).toEqual(['cover', 'picture', 'bullets', 'closing'])
    // bob's artifact (v1 of the template) is still edited against v1: a kpi slide is refused there
    const read = await tool('bob', { action: 'read', id: before.id })
    expect(read.text).toContain(`template ${id}@1`)
    const add = await tool('bob', { action: 'edit', id: before.id, base: 1, patch: [{ op: 'insert', path: '/slides/1', value: deck('ko').slides[2] }] })
    expect(add.isError).toBe(true)
    expect(add.text).toContain('unknown layout "kpi"')
    // a new one is made with v2, where kpi is allowed
    const made = await tool('bob', { action: 'create', template: id, title: 'v2', content: deck('ko') })
    expect(made.isError ?? false).toBe(false)
    expect(docRow(A.ctx.db, (made.structured as { id: string }).id)!.template_version).toBe(2)
    // a template of another base is not replaced by it
    expect((await save(danaDoc, 'dana', { name: 'x', replace: 'team:00000000-0000-0000-0000-000000000000' })).status).toBe(404)
  })

  test('rename and hide: no new version; a hidden one leaves the lists and create, its artifacts stay', async () => {
    const id = (await members('bob')).body.items.find((x: { name: string }) => x.name === '우리 주간 보고').id as string
    const r = await A.json(`/api/admin/artifact-templates/${encodeURIComponent(id)}`, { as: 'carol', ...jsonBody({ name: '주간 보고 (팀)', hidden: true }, 'PATCH') })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ name: '주간 보고 (팀)', hidden: true, version: 2 })
    expect((await members('bob')).body.items.map((x: { id: string }) => x.id)).not.toContain(id)
    expect(fullCatalogueText(A.ctx)).not.toContain(id)
    await expect(tool('bob', { action: 'create', template: id, title: 'x', content: deck('en') })).rejects.toThrow('no template')
    const doc = A.ctx.db.query('SELECT id FROM artifact_docs WHERE template_id = ? AND created_by = ?').get(id, 'bob') as { id: string }
    const m = await get(`/api/artifact-docs/${doc.id}`, 'bob')
    expect(m.status).toBe(200)
    expect(m.body.template).toMatchObject({ id, name: '주간 보고 (팀)' })
    expect((await get(`/api/artifact-docs/${doc.id}/pages`, 'bob')).body.pages.length).toBeGreaterThan(0)
    expect(auditRows('artifact.template.update').at(-1)).toMatchObject({ actor: 'carol', target: id })
  })

  test('delete: gone from Admin and every list; artifacts made from it still open and change', async () => {
    const id = (await admin('carol')).body.items.find((x: { name: string }) => x.name === '주간 보고 (팀)').id as string
    const r = await A.json(`/api/admin/artifact-templates/${encodeURIComponent(id)}`, { as: 'dana', method: 'DELETE' })
    expect(r.status).toBe(204)
    expect((await admin('carol')).body.items.map((x: { id: string }) => x.id)).not.toContain(id)
    expect((await A.json(`/api/admin/artifact-templates/${encodeURIComponent(id)}`, { as: 'dana', method: 'DELETE' })).status).toBe(404)
    const doc = A.ctx.db.query('SELECT id FROM artifact_docs WHERE template_id = ? AND created_by = ? AND template_version = 1').get(id, 'bob') as { id: string }
    const edit = await tool('bob', { action: 'edit', id: doc.id, base: 1, patch: [{ op: 'set', path: '/slides/0/slots/title', value: 'Still mine' }] })
    expect(edit.isError ?? false).toBe(false)
    expect(auditRows('artifact.template.delete')).toEqual([expect.objectContaining({ actor: 'dana', target: id })])
  })

  test('saves are audited with the artifact\'s link id, never its title or path', () => {
    const rows = auditRows('artifact.template.save')
    expect(rows.length).toBeGreaterThanOrEqual(3)
    for (const r of rows) {
      expect(r.detail).not.toContain('TITLE-CANARY')
      expect(r.detail).not.toContain('users/')
    }
    expect(JSON.parse(rows[0]!.detail)).toMatchObject({ status: 'draft', from: aliceDoc, base: 'T0', placeholders: 1 })
  })
})

describe('the template round trip (§11 phase 2 tests)', () => {
  test('save as template, create from it: the same layouts in the same order', async () => {
    resetTeamTemplateSaves()
    const r = await save(danaDoc, 'dana', { name: 'Round trip' })
    const id = r.body.template.id as string
    const sample = JSON.parse((A.ctx.db.query('SELECT sample FROM team_template_versions WHERE template_id = ?').get(id.slice(5)) as { sample: string }).sample) as SlidesContent
    const made = await tool('alice', { action: 'create', template: id, title: 'from sample', content: sample })
    expect(made.isError ?? false).toBe(false)
    const read = await tool('alice', { action: 'read', id: (made.structured as { id: string }).id })
    const content = (read.structured as { content: SlidesContent }).content
    expect(content.slides.map((s) => s.layout)).toEqual(deck('ko').slides.map((s) => s.layout))
  })
})

describe('review of #1487: what the sample never carries, and what is looked at again', () => {
  test('no team templates: the listing is the built-ins\' text, byte for byte', () => {
    const empty = new (A.ctx.db.constructor as typeof import('bun:sqlite').Database)(':memory:')
    empty.exec("CREATE TABLE team_templates (id TEXT, kind TEXT, base_id TEXT, name TEXT, description TEXT, status TEXT, hidden INTEGER, version INTEGER, created_by TEXT, published_by TEXT, published_at TEXT, deleted_at TEXT, created_at TEXT, updated_at TEXT)")
    expect(catalogueListing(empty)).toBe(catalogueText())
    empty.close()
  })

  test('a document\'s title, date, author, number, signers and owners never reach the sample or any list', async () => {
    const c = A.toolCtx('alice', A.turn('alice', A.chat('alice')))
    const doc: DocumentContent = {
      meta: { title: 'META-CANARY 인수합병 검토 (대외비)', date: '2026-12-01', author: 'AUTHOR-CANARY 김철수 상무', docNo: 'DOCNO-CANARY-77' },
      blocks: [
        { t: 'heading', level: 1, text: '개요' },
        { t: 'para', text: '검토 내용' },
        { t: 'signature', names: ['SIGN-CANARY 박대표'] },
      ],
    }
    const made = await createDoc(A.ctx, c, { template: TEST_DOC, title: 'META-CANARY doc', content: doc, chatId: null })
    resetTeamTemplateSaves()
    const r = await save(made.doc.id, 'alice', { name: '검토 보고서' })
    expect(r.status).toBe(200)
    const id = r.body.template.id as string
    const stored = (A.ctx.db.query('SELECT sample FROM team_template_versions WHERE template_id = ?').get(id.slice(5)) as { sample: string }).sample
    for (const canary of ['META-CANARY', 'AUTHOR-CANARY', 'DOCNO-CANARY', 'SIGN-CANARY', '2026-12-01']) expect(stored).not.toContain(canary)
    expect(JSON.parse(stored).meta).toEqual(SAMPLE_DOC_META)
    expect(stored).toContain('검토 내용')
    // published: the members' list, the catalogue, the templates action and the picker show none of it
    expect((await post(`/api/admin/artifact-templates/${encodeURIComponent(id)}/publish`, 'carol', {})).status).toBe(200)
    const shown = [
      JSON.stringify((await members('bob')).body), catalogueListing(A.ctx.db), fullCatalogueText(A.ctx),
      (await tool('bob', { action: 'templates', template: id })).text,
      JSON.stringify(picker([{ label: 'a', value: 'TD' }, { label: 'b', value: id }], 'ko', 'free', (x) => usableTemplate(A.ctx.db, x))),
      JSON.stringify((await get(`/api/admin/artifact-templates/${encodeURIComponent(id)}/preview`, 'carol')).body),
    ].join('\n')
    for (const canary of ['META-CANARY', 'AUTHOR-CANARY', 'DOCNO-CANARY', 'SIGN-CANARY']) expect(shown).not.toContain(canary)
  })

  test('a picture whose folder narrowed after the save is a placeholder when the sample is shown, without path or alt', async () => {
    // a picture in shared/ (the team reads it) saved into a published template by the owner
    fs.mkdirSync(path.join(A.team, 'shared/later'), { recursive: true })
    fs.writeFileSync(path.join(A.team, 'shared/later/LATER-CANARY.png'), makePng(64, 64))
    const d = A.toolCtx('dana', A.turn('dana', A.chat('dana')))
    const made = await createDoc(A.ctx, d, { template: TEST_SLIDES, title: 'later', content: { slides: [
      { layout: 'cover', slots: { title: '표지' } },
      { layout: 'picture', slots: { title: '사진', photo: { path: 'shared/later/LATER-CANARY.png', alt: 'LATER-ALT' } } },
      { layout: 'closing', slots: { title: '끝' } },
    ] }, chatId: null })
    resetTeamTemplateSaves()
    const r = await save(made.doc.id, 'dana', { name: 'Later' })
    expect(r.body.template).toMatchObject({ status: 'published', placeholders: 0 })
    const id = r.body.template.id as string
    expect((await tool('bob', { action: 'templates', template: id })).text).toContain('LATER-CANARY')
    // the folder is narrowed to finance only: the next showing masks it
    const fid = 'f_shared_later'
    A.ctx.db.query('INSERT INTO folders (id, path, limited) VALUES (?, ?, 1)').run(fid, 'shared/later')
    A.ctx.db.query("INSERT INTO folder_rules (id, folder_id, subject_type, subject_id, access) VALUES (?, ?, 'everyone', NULL, 'none')").run(crypto.randomUUID(), fid)
    A.ctx.db.query("INSERT INTO folder_rules (id, folder_id, subject_type, subject_id, access) VALUES (?, ?, 'group', 'finance', 'read')").run(crypto.randomUUID(), fid)
    const t = (await tool('bob', { action: 'templates', template: id })).text
    expect(t).not.toContain('LATER-CANARY')
    expect(t).not.toContain('LATER-ALT')
    expect(t).toContain(HIDDEN_PICTURE)
    const pv = JSON.stringify((await get(`/api/admin/artifact-templates/${encodeURIComponent(id)}/preview`, 'carol')).body)
    expect(pv).not.toContain('LATER-CANARY')
    expect(pv).not.toContain('LATER-ALT')
  })

  test('the admin\'s preview: the sample drawn by the base, the source only to an admin who can open it', async () => {
    const list = (await admin('carol')).body.items as { id: string; name: string }[]
    const fromAlice = list.find((x) => x.name === '팀 사진 보고')!.id
    const p = await get(`/api/admin/artifact-templates/${encodeURIComponent(fromAlice)}/preview`, 'carol')
    expect(p.status).toBe(200)
    expect(p.body.layout).toBe('fit')
    expect(p.body.pages.length).toBe(4)
    expect(p.body.pages[0].html).toContain('팀 사진 보고')
    // alice's own folder: carol cannot open the source artifact
    expect(p.body.sourceDocId).toBeNull()
    const fromDana = list.find((x) => x.name === 'Round trip')!.id
    expect((await get(`/api/admin/artifact-templates/${encodeURIComponent(fromDana)}/preview`, 'dana')).body.sourceDocId).toBe(danaDoc)
    expect((await get(`/api/admin/artifact-templates/${encodeURIComponent(fromDana)}/preview`, 'alice')).status).toBe(403)
    expect((await get(`/api/admin/artifact-templates/${encodeURIComponent('team:00000000-0000-4000-8000-000000000000')}/preview`, 'carol')).status).toBe(404)
  })
})

describe('review of #1487 (2): facts, dates, people columns and meta lines never reach a sample', () => {
  const T = (id: string) => artifactTemplate(id)!
  const leaks = (x: unknown, canaries: string[]) => canaries.filter((c) => JSON.stringify(x).includes(c))

  test('documents: facts values, revision dates and authors, action owners and dues, timeline times, person columns', () => {
    const doc = {
      meta: { title: 'Q4 회의', date: '2026-12-01', author: '기록자' },
      blocks: [
        { t: 'facts', rows: [{ label: '일시', value: 'FACT-WHEN 12월 3일 10시' }, { label: '장소', value: 'FACT-WHERE 본사 7층' }, { label: '참석자', value: 'FACT-WHO 김철수, 이영희' }] },
        { t: 'heading', level: 1, text: '안건' },
        { t: 'table', columns: ['항목', '담당자', 'Owner'], rows: [['예산', 'COL-KO 박과장', 'COL-EN Kim'], ['일정', 'COL-KO2 최대리', 'COL-EN2 Lee']] },
        { t: 'timeline', items: [{ when: 'TL-WHEN 2027-01-15', what: '착수' }] },
        { t: 'actions', items: [{ task: '견적 받기', owner: 'ACT-OWNER 정사원', due: 'ACT-DUE 12/20', status: 'todo' }] },
        { t: 'revisions', items: [{ version: '1.0', date: 'REV-DATE 2026-11-30', author: 'REV-AUTHOR 한팀장', change: '최초 작성' }] },
      ],
    }
    const out = scrubSample(T('D3'), doc as never)
    expect(leaks(out, ['FACT-WHEN', 'FACT-WHERE', 'FACT-WHO', 'COL-KO', 'COL-EN', 'TL-WHEN', 'ACT-OWNER', 'ACT-DUE', 'REV-DATE', 'REV-AUTHOR', '2026-12-01', '기록자'])).toEqual([])
    // the labels, the task and the rest of the table stay: the shape is the example
    const facts = (out as { blocks: { t: string; rows?: { label: string }[] }[] }).blocks[0]!
    expect(facts.rows!.map((r) => r.label)).toEqual(['일시', '장소', '참석자'])
    expect(JSON.stringify(out)).toContain('예산')
    expect(JSON.stringify(out)).toContain('견적 받기')
  })

  test('slides: S3\'s week, meta and contact; S1\'s source; a status table\'s owner column', () => {
    const s3 = { slides: [
      { layout: 'cover', slots: { week: 'WEEK-CANARY 12월 2주차', title: '주간 보고', meta: 'META-LINE 영업팀 김철수' } },
      { layout: 'status', slots: { title: '현황', table: { columns: ['업무', '담당', '상태'], rows: [['계약', 'OWNER-CELL 박과장', 'on-track']] } } },
      { layout: 'closing', slots: { title: '감사합니다', contact: 'CONTACT-LINE kim@example.com' } },
    ] }
    const out = scrubSample(T('S3'), s3 as never) as SlidesContent
    expect(leaks(out, ['WEEK-CANARY', 'META-LINE', 'CONTACT-LINE', 'OWNER-CELL'])).toEqual([])
    expect(out.slides[0]!.slots.week).toBe('Week N')
    expect(JSON.stringify(out)).toContain('계약')
    const s1 = { slides: [
      { layout: 'cover', slots: { title: '보고' } },
      { layout: 'chart', slots: { title: '매출', chart: { type: 'bar', labels: ['1월', '2월'], series: [{ name: '매출', values: [1, 2] }] }, takeaway: '증가', source: 'SOURCE-LINE 내부 ERP' } },
      { layout: 'closing', slots: { title: '끝' } },
    ] }
    expect(leaks(scrubSample(T('S1'), s1 as never), ['SOURCE-LINE'])).toEqual([])
  })

  test('dashboards: the filters, and a table\'s person column (B1, B2)', () => {
    const b1 = { filters: ['FILTER-CANARY 고객사 A', '전 지역'], tiles: [{ layout: 'table', w: 2, slots: { title: '상위', table: { columns: ['거래처', 'Name'], rows: [['A사', 'B1-NAME 홍길동']] } } }] }
    expect(leaks(scrubSample(T('B1'), b1 as never), ['FILTER-CANARY', 'B1-NAME'])).toEqual([])
    const b2 = { tiles: [{ layout: 'tasks', w: 4, slots: { title: '작업', table: { columns: ['작업', 'Assignee', '상태'], rows: [['디자인', 'B2-ASSIGNEE 이디자이너', '진행 중']] } } }] }
    expect(leaks(scrubSample(T('B2'), b2 as never), ['B2-ASSIGNEE'])).toEqual([])
  })

  test('end to end: a D3 meeting note saved as a template keeps none of its facts in the sample or any list', async () => {
    const c = A.toolCtx('alice', A.turn('alice', A.chat('alice')))
    const content = {
      meta: { title: '주간 회의', date: '2026-12-02', author: '김기록' },
      blocks: [
        { t: 'facts', rows: [{ label: '참석자', value: 'E2E-WHO 김철수 이영희' }, { label: '장소', value: 'E2E-WHERE 본사' }] },
        { t: 'heading', level: 1, text: '안건' },
        { t: 'actions', items: [{ task: '정리', owner: 'E2E-OWNER 박과장', due: 'E2E-DUE 12/9', status: 'todo' }] },
      ],
    }
    const made = await createDoc(A.ctx, c, { template: T('D3'), title: '회의록', content: content as never, chatId: null })
    resetTeamTemplateSaves()
    const r = await save(made.doc.id, 'alice', { name: '회의록 양식' })
    expect(r.status).toBe(200)
    const id = r.body.template.id as string
    expect((await post(`/api/admin/artifact-templates/${encodeURIComponent(id)}/publish`, 'carol', {})).status).toBe(200)
    const stored = (A.ctx.db.query('SELECT sample FROM team_template_versions WHERE template_id = ?').get(id.slice(5)) as { sample: string }).sample
    const shown = [stored, JSON.stringify((await members('bob')).body), (await tool('bob', { action: 'templates', template: id })).text, JSON.stringify((await get(`/api/admin/artifact-templates/${encodeURIComponent(id)}/preview`, 'carol')).body)].join('\n')
    for (const k of ['E2E-WHO', 'E2E-WHERE', 'E2E-OWNER', 'E2E-DUE']) expect(shown).not.toContain(k)
  })
})
