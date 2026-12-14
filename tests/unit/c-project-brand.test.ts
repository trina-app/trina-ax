// A brand kit per project (artifacts phase 2, Q6; decision docs/decisions/20261214-artifacts-project-brand.md;
// server/src/artifacts/project-brand.ts, server/src/routes/project-brand.ts): which kit an artifact is drawn with (the
// project whose folder holds it now: its own kit, else the team's, else none), that a move follows the folder, that the
// viewer's pages, a free-form page's base, the downloads and the picker's card use it, who reads and saves a project's
// kit (its members read, its creator and the owner and admins in it save, anyone outside it gets the 404 of a missing
// project), the stale version, going back to the team kit, and the logo's upload checks.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createDoc, docRow } from '../../server/src/artifacts/store'
import { registerArtifactTemplate, unregisterArtifactTemplate, artifactTemplate } from '../../server/src/artifacts/catalogue'
import type { ArtifactTemplate } from '../../server/src/artifacts/model'
import type { BrandTokens } from '../../server/src/artifacts/engine/template'
import type { DeckFont } from '../../server/src/artifacts/engine/display'
import fs from 'node:fs'
import path from 'node:path'
import { pickerBrand, projectLogoFiles, projectOfPath, resolveBrand, saveProjectKit, tokensOf } from '../../server/src/artifacts/project-brand'
import { thumbDraw } from '../../server/src/artifacts/thumb'
import { renderAvailable, slidesTypst } from '../../server/src/artifacts/engine/raster'
import { resetArtifactExportCounts } from '../../server/src/artifacts/export'
import { makeCApp, jsonBody, type CApp, type Person } from '../lib/c-app'
import { deck, dropTestTemplates, TEST_SLIDES, useTestTemplates } from '../lib/artifact-test-template'
import { makePng } from '../lib/images'

/** a deck whose layout records the brand it was given */
const seen: (BrandTokens | undefined)[] = []
const REC: ArtifactTemplate = {
  ...TEST_SLIDES, id: 'TPB',
  // and, as the built-in decks do (s1.ts: Rendered.font), names the kit's face as the deck's font
  engine: { ...TEST_SLIDES.engine!, id: 'TPB', layout: (c, o) => { seen.push(o?.tokens); const out = TEST_SLIDES.engine!.layout(c); return o?.tokens?.font ? { ...out, font: o.tokens.font as DeckFont } : out } },
}
/** a document whose Word writer records the brand it was given */
const words: (BrandTokens | undefined)[] = []
const WORD: ArtifactTemplate = {
  id: 'TPBW', version: 1, kind: 'document', name: { en: 'Word doc', ko: '워드 문서' }, use: 'tests only', layouts: {},
  word: { docx: (_c, o) => { words.push(o.tokens); return new TextEncoder().encode('PK fake docx') } },
}

const KIT = { name: 'Client Co', logo: null, primary: '#7a1fa2', secondary: null, font: 'noto-serif-kr', footer: 'Client Co', pageNumbers: true, confidential: false, theme: 'paper' }
const TEAM = (v = 1) => `INSERT OR REPLACE INTO brand_kits (id, name, logo, "primary", secondary, font, footer, footer_flags, theme, version, updated_by, updated_at) VALUES ('team', 'Acme', NULL, '#1f6feb', NULL, 'pretendard', 'Acme', '{}', 'auto', ${v}, 'carol', '2026-12-14T00:00:00Z')`

let A: CApp
let atlasDeck = '', atlasDoc = '', mineDeck = ''
const get = (p: string, as: Person) => A.json(p, { as, headers: { 'sec-fetch-site': 'same-origin' } })
const put = (p: string, as: Person, body: unknown) => A.json(p, { as, ...jsonBody(body, 'PUT') })
const projectChat = (user: Person, project: string) => { const c = A.chat(user); A.ctx.db.query('UPDATE chats SET project_id = ? WHERE id = ?').run(project, c); return c }

beforeAll(async () => {
  A = await makeCApp('c-project-brand')
  useTestTemplates()
  for (const t of [REC, WORD]) if (!artifactTemplate(t.id)) registerArtifactTemplate(t)
  // dana (the owner) is in finance, which writes projects/atlas: a member of Atlas; carol (an admin) is not
  A.ctx.db.query("INSERT INTO group_members VALUES ('finance', 'dana')").run()
  A.ctx.db.query("INSERT INTO projects (id, name, folder_path, created_by) VALUES ('p-atlas', 'Atlas', 'projects/atlas', 'bob')").run()
  // alice writes projects/falcon (she made it); bob, in finance, only reads it
  A.ctx.db.query("INSERT INTO projects (id, name, folder_path, created_by) VALUES ('p-falcon', 'Falcon', 'projects/falcon', 'alice')").run()
  const chatB = projectChat('bob', 'p-atlas')
  atlasDeck = (await createDoc(A.ctx, A.toolCtx('bob', A.turn('bob', chatB)), { template: REC, title: 'Atlas weekly', content: deck('en'), chatId: chatB })).doc.id
  atlasDoc = (await createDoc(A.ctx, A.toolCtx('bob', A.turn('bob', chatB)), { template: WORD, title: 'Atlas memo', content: { meta: { title: 'Atlas memo' }, blocks: [{ t: 'para', text: 'hi' }] } as never, chatId: chatB })).doc.id
  mineDeck = (await createDoc(A.ctx, A.toolCtx('bob'), { template: REC, title: 'Bob own', content: deck('en'), chatId: null })).doc.id
})
afterAll(async () => { for (const id of ['TPB', 'TPBW']) unregisterArtifactTemplate(id); dropTestTemplates(); await A.close() })

describe('who reads and saves a project\'s kit', () => {
  test('its members read it (no kit of its own: own false, the team kit null while none is saved)', async () => {
    const r = await get('/api/projects/p-atlas/brand', 'bob')
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ own: false, canEdit: true, saved: false, team: null })
    const d = await get('/api/projects/p-atlas/brand', 'dana')
    expect(d.status).toBe(200)
    expect(d.body.canEdit).toBe(true)
  })
  test('anyone outside it gets the 404 of a missing project: an admin outside it, a member outside it, an unknown id', async () => {
    for (const [p, who] of [['p-atlas', 'carol'], ['p-atlas', 'erin'], ['p-atlas', 'alice'], ['nope', 'bob']] as const) {
      const r = await get(`/api/projects/${p}/brand`, who)
      expect({ p, who, status: r.status }).toEqual({ p, who, status: 404 })
      expect(JSON.stringify(r.body)).not.toContain('Client Co')
      expect((await put(`/api/projects/${p}/brand`, who, { ...KIT, own: true, version: 0 })).status).toBe(404)
      expect((await get(`/api/projects/${p}/brand/logo?source=team-icon`, who)).status).toBe(404)
    }
  })
  test('a member who may not edit the project reads it, is refused a save (403) and never sees a pending upload', async () => {
    const r = await get('/api/projects/p-falcon/brand', 'bob')
    expect(r.status).toBe(200)
    expect(r.body.canEdit).toBe(false)
    expect(r.body.logos.pending).toBeNull()
    expect((await put('/api/projects/p-falcon/brand', 'bob', { ...KIT, own: true, version: 0 })).status).toBe(403)
    const up = await A.req('/api/projects/p-falcon/brand/logo?type=image%2Fpng', { as: 'bob', method: 'PUT', body: makePng(64, 64), headers: { 'content-type': 'application/octet-stream', 'sec-fetch-site': 'same-origin' } })
    expect(up.status).toBe(403)
    expect((await get('/api/projects/p-falcon/brand/logo?source=pending', 'bob')).status).toBe(403)
  })
  test('its creator saves it: audited, the version checked, a stale save refused', async () => {
    const r = await put('/api/projects/p-atlas/brand', 'bob', { ...KIT, own: true, version: 0 })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ own: true, saved: true, kit: { primary: '#7a1fa2', version: 1, font: 'noto-serif-kr' } })
    const a = A.ctx.db.query("SELECT actor_id, target FROM audit_log WHERE action = 'project.brand' ORDER BY id DESC").get() as { actor_id: string; target: string }
    expect(a).toEqual({ actor_id: 'bob', target: 'project:p-atlas' })
    expect((await put('/api/projects/p-atlas/brand', 'dana', { ...KIT, footer: 'stale', own: true, version: 0 })).status).toBe(409)
    // a member reads the saved kit (erin is not one)
    expect((await get('/api/projects/p-atlas/brand', 'dana')).body.kit.primary).toBe('#7a1fa2')
  })
  test('the logo: the team logo\'s checks (not an image: refused), pending until Save, then served to members only', async () => {
    const bad = await A.req('/api/projects/p-atlas/brand/logo?type=image%2Fpng', { as: 'bob', method: 'PUT', body: new TextEncoder().encode('<html>'), headers: { 'content-type': 'application/octet-stream', 'sec-fetch-site': 'same-origin' } })
    expect(bad.status).toBe(400)
    const big = await A.req('/api/projects/p-atlas/brand/logo?type=image%2Fpng', { as: 'bob', method: 'PUT', body: new Uint8Array(1024 * 1024 + 10), headers: { 'content-type': 'application/octet-stream', 'sec-fetch-site': 'same-origin' } })
    expect(big.status).toBe(413)
    const ok = await A.req('/api/projects/p-atlas/brand/logo?type=image%2Fpng', { as: 'bob', method: 'PUT', body: makePng(64, 64), headers: { 'content-type': 'application/octet-stream', 'sec-fetch-site': 'same-origin' } })
    expect(ok.status).toBe(200)
    // pending: not the kit's logo yet
    expect((await get('/api/projects/p-atlas/brand/logo', 'dana')).status).toBe(404)
    const cur = (await get('/api/projects/p-atlas/brand', 'bob')).body
    expect(cur.logos.pending).toBeTruthy()
    const saved = await put('/api/projects/p-atlas/brand', 'bob', { ...KIT, logo: 'upload', own: true, version: cur.kit.version })
    expect(saved.status).toBe(200)
    expect(saved.body.kit.logoUrl).toContain('/api/projects/p-atlas/brand/logo?v=')
    const logo = await A.req('/api/projects/p-atlas/brand/logo', { as: 'dana', headers: { 'sec-fetch-site': 'same-origin' } })
    expect(logo.status).toBe(200)
    expect(logo.headers.get('content-type')).toBe('image/png')
    expect((await A.req('/api/projects/p-atlas/brand/logo', { as: 'carol', headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(404)
    // another site's request is refused
    expect((await A.req('/api/projects/p-atlas/brand/logo', { as: 'dana', headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
  })
})

describe('which kit an artifact is drawn with', () => {
  test('a path in a project folder is that project\'s; a deeper project wins; elsewhere none', () => {
    expect(projectOfPath(A.ctx, 'projects/atlas/Artifacts/x.tslides')?.id).toBe('p-atlas')
    expect(projectOfPath(A.ctx, 'projects/atlas')?.id).toBe('p-atlas')
    expect(projectOfPath(A.ctx, 'projects/atlas-2/x.tslides')).toBeNull()
    expect(projectOfPath(A.ctx, 'users/bob/Artifacts/x.tslides')).toBeNull()
  })
  test('the project\'s own kit; else the team\'s saved one; else none', () => {
    expect(resolveBrand(A.ctx, docRow(A.ctx.db, atlasDeck)!.path)).toMatchObject({ source: 'project', projectId: 'p-atlas' })
    expect(resolveBrand(A.ctx, docRow(A.ctx.db, mineDeck)!.path)).toMatchObject({ source: 'none', fields: null, key: 'none' })
    A.ctx.db.query(TEAM()).run()
    try {
      expect(resolveBrand(A.ctx, docRow(A.ctx.db, mineDeck)!.path)).toMatchObject({ source: 'team', key: 'team@1' })
      // Falcon has none of its own: the team's
      expect(resolveBrand(A.ctx, 'projects/falcon/Artifacts/x.tslides')).toMatchObject({ source: 'team', projectId: 'p-falcon' })
    } finally { A.ctx.db.query("DELETE FROM brand_kits WHERE id = 'team'").run() }
  })
  test('a project whose folder is in the trash holds nothing', () => {
    A.ctx.db.query("UPDATE projects SET trashed_with = 'x' WHERE id = 'p-atlas'").run()
    try { expect(resolveBrand(A.ctx, docRow(A.ctx.db, atlasDeck)!.path).source).toBe('none') } finally { A.ctx.db.query("UPDATE projects SET trashed_with = NULL WHERE id = 'p-atlas'").run() }
  })
  test('the viewer\'s pages draw with the project\'s kit; the tokens carry its colour and font', async () => {
    seen.length = 0
    const r = await get(`/api/artifact-docs/${atlasDeck}/pages`, 'dana')
    expect(r.status).toBe(200)
    const tk = seen.at(-1)
    expect(tk).toMatchObject({ brand: '#7a1fa2', font: 'noto-serif-kr', theme: 'paper', footer: { text: 'Client Co' } })
    expect(tk).toEqual(tokensOf(resolveBrand(A.ctx, docRow(A.ctx.db, atlasDeck)!.path)))
    // bob's own deck, no team kit: drawn without tokens (the template's own colours)
    seen.length = 0
    await get(`/api/artifact-docs/${mineDeck}/pages`, 'bob')
    expect(seen.at(-1)).toBeUndefined()
  })
  test('the viewer\'s slide pages are set in the kit\'s face (Noto Serif KR), not only given its tokens', async () => {
    const r = await get(`/api/artifact-docs/${atlasDeck}/pages`, 'dana')
    expect(r.status).toBe(200)
    expect(r.body.pages.length).toBeGreaterThan(0)
    for (const p of r.body.pages) expect(p.html).toMatch(/\{font-family:"Noto Serif KR"/)
    // bob's own deck (no kit): Pretendard, no face of a kit
    const mine = await get(`/api/artifact-docs/${mineDeck}/pages`, 'bob')
    for (const p of mine.body.pages) expect(p.html).not.toContain('Noto Serif KR')
  })
  test.skipIf(!renderAvailable())('the slide thumbnail is drawn in the kit\'s face: its typst source names Noto Serif KR first', async () => {
    const sources: string[] = []
    const real = thumbDraw.render
    thumbDraw.render = async (pages, o) => { sources.push(slidesTypst(pages, o).source); return real(pages, o) }
    try {
      const res = await A.req('/api/files/thumb?' + new URLSearchParams({ path: docRow(A.ctx.db, atlasDeck)!.path }), { as: 'dana' })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/png')
    } finally { thumbDraw.render = real }
    expect(sources.length).toBe(1)
    expect(sources[0]).toMatch(/#set text\(font: \("Noto Serif KR", "Noto Serif CJK KR", "Pretendard"/)
  })
  test('a moved artifact follows its new folder: moved out of the project, it is drawn with the team kit', async () => {
    const chat = projectChat('bob', 'p-atlas')
    const id = (await createDoc(A.ctx, A.toolCtx('bob', A.turn('bob', chat)), { template: REC, title: 'Moving deck', content: deck('en'), chatId: chat })).doc.id
    expect(docRow(A.ctx.db, id)!.path.startsWith('projects/atlas/')).toBe(true)
    // moved in Drive (the files route; the row follows its file, team-files/service.ts)
    const from = docRow(A.ctx.db, id)!.path
    const mv = await A.json('/api/files/move', { as: 'bob', ...jsonBody({ from, to: `users/bob/${from.split('/').pop()}`, confirm: true }) })
    expect(mv.status).toBe(200)
    expect(docRow(A.ctx.db, id)!.path.startsWith('users/bob/')).toBe(true)
    A.ctx.db.query(TEAM()).run()
    try {
      seen.length = 0
      expect((await get(`/api/artifact-docs/${id}/pages`, 'bob')).status).toBe(200)
      expect(seen.at(-1)?.brand).toBe('#1f6feb')
    } finally { A.ctx.db.query("DELETE FROM brand_kits WHERE id = 'team'").run() }
  })
  test('a download is built with the project\'s kit, and a changed kit builds it again', async () => {
    const dl = async () => { resetArtifactExportCounts(); return A.req(`/api/artifact-docs/${atlasDoc}/export/docx`, { as: 'dana', headers: { 'sec-fetch-site': 'same-origin' } }) }
    words.length = 0
    expect((await dl()).status).toBe(200)
    expect(words.at(-1)).toMatchObject({ brand: '#7a1fa2', font: 'noto-serif-kr' })
    // kept: no second build
    expect((await dl()).status).toBe(200)
    expect(words.length).toBe(1)
    const cur = (await get('/api/projects/p-atlas/brand', 'bob')).body
    expect((await put('/api/projects/p-atlas/brand', 'bob', { ...KIT, logo: cur.kit.logo, primary: '#0b3d91', own: true, version: cur.kit.version })).status).toBe(200)
    expect((await dl()).status).toBe(200)
    expect(words.length).toBe(2)
    expect(words.at(-1)?.brand).toBe('#0b3d91')
  })
  test('the template picker\'s card names the chat\'s project\'s kit, else the team\'s, else none', () => {
    expect(pickerBrand(A.ctx, projectChat('bob', 'p-atlas'))).toMatchObject({ source: 'project', brand: '#0b3d91' })
    expect(pickerBrand(A.ctx, A.chat('bob'))).toBeNull()
    A.ctx.db.query(TEAM()).run()
    try { expect(pickerBrand(A.ctx, A.chat('bob'))).toMatchObject({ source: 'team', brand: '#1f6feb' }) } finally { A.ctx.db.query("DELETE FROM brand_kits WHERE id = 'team'").run() }
  })
})

describe('back to the team kit', () => {
  test('the kit and its logo go; artifacts use the team\'s again; a stale version is refused', async () => {
    const cur = (await get('/api/projects/p-atlas/brand', 'bob')).body
    expect((await put('/api/projects/p-atlas/brand', 'bob', { own: false, version: cur.kit.version - 1 })).status).toBe(409)
    const r = await put('/api/projects/p-atlas/brand', 'bob', { own: false, version: cur.kit.version })
    expect(r.status).toBe(200)
    expect(r.body.own).toBe(false)
    expect(A.ctx.db.query("SELECT 1 FROM project_brand_kits WHERE project_id = 'p-atlas'").get()).toBeNull()
    expect((await get('/api/projects/p-atlas/brand/logo?source=upload', 'bob')).status).toBe(404)
    expect(resolveBrand(A.ctx, docRow(A.ctx.db, atlasDeck)!.path).source).toBe('none')
  })
  test('a project deleted for good takes its logo folder with it (DELETE /api/projects/:id, not only at the next start)', async () => {
    // a project whose folder is not on disk: deleted for good at once (chat/project-delete.ts deleteProjectForGood)
    A.ctx.db.query("INSERT INTO projects (id, name, folder_path, created_by) VALUES ('p-gone', 'Gone', 'projects/gone', 'alice')").run()
    expect(saveProjectKit(A.ctx, 'p-gone', { ...KIT, logo: null } as never, 0, 'alice')).not.toBe('stale')
    const files = projectLogoFiles(A.data, 'p-gone')
    fs.mkdirSync(path.dirname(files.live), { recursive: true })
    fs.writeFileSync(files.live, makePng(8, 8))
    const r = await A.req('/api/projects/p-gone', { as: 'dana', method: 'DELETE', headers: { 'sec-fetch-site': 'same-origin', 'x-mycel-csrf': '1' } })
    expect(r.status).toBeLessThan(300)
    expect(A.ctx.db.query("SELECT 1 FROM projects WHERE id = 'p-gone'").get()).toBeNull()
    expect(A.ctx.db.query("SELECT 1 FROM project_brand_kits WHERE project_id = 'p-gone'").get()).toBeNull()
    expect(fs.existsSync(path.dirname(files.live))).toBe(false)
  })
  test('a project deleted for good takes its kit with it', async () => {
    expect((await put('/api/projects/p-falcon/brand', 'alice', { ...KIT, own: true, version: 0 })).status).toBe(200)
    A.ctx.db.query("DELETE FROM projects WHERE id = 'p-falcon'").run()
    expect(A.ctx.db.query("SELECT 1 FROM project_brand_kits WHERE project_id = 'p-falcon'").get()).toBeNull()
  })
})
