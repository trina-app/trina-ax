// Downloads of an artifact (artifacts PR 9; docs/design/artifacts.md §8, §9, §7.4; decision
// docs/decisions/20261209-artifacts-export.md): who may download (the viewer's read check: its creator, a project member,
// a read-only member; nobody else, never a guest outside their own places: the 404 of a missing one), which version
// (any the versions list shows, kept bytes only), the PowerPoint file's contents (slides, native charts and tables,
// Pretendard embedded; entries hashed, not the zip), the PDF's pages, the cache per version and per requester-visible
// pictures, the queue (cancel, the per-person cap, the build limit) and the file name.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createDoc, saveVersion } from '../../server/src/artifacts/store'
import { artifactExportCountsForTest, exportName, fillArtifactExportCountsForTest, pruneArtifactExports, resetArtifactExportCounts, trimArtifactExports, EXPORT_FILES_PER_DOC } from '../../server/src/artifacts/export'
import { renderAvailable } from '../../server/src/artifacts/engine/raster'
import { registerArtifactTemplate, unregisterArtifactTemplate, artifactTemplate } from '../../server/src/artifacts/catalogue'
import type { ArtifactTemplate } from '../../server/src/artifacts/model'
import { registerBuiltInTemplates } from '../../server/src/artifacts/templates'
import { S1 } from '../../server/src/artifacts/templates/s1'
import { pdfPageCount, renderSlot, _queueForTest } from '../../server/src/files/html-pdf'
import { readZip } from '../../server/src/files/zip-write'
import { makeCApp, type CApp, type Person } from '../lib/c-app'
import { deck, dropTestTemplates, TEST_DOC, TEST_SLIDES, useTestTemplates } from '../lib/artifact-test-template'
import { logoPng, s1Deck } from '../lib/artifact-s1s3-fixtures'

setDefaultTimeout(120_000)

/** A test template whose `picture` layout draws its photo as a picture (the engine's image item), so the export's
 * picture rules are tested end to end. */
const PICS: ArtifactTemplate = {
  ...TEST_SLIDES, id: 'TP', name: { en: 'Picture deck', ko: '사진 덱' },
  engine: {
    id: 'TP', version: 1, kind: 'slides',
    layout: (c) => ({ slides: c.slides.map((s, i) => {
      const photo = s.slots.photo as { path: string } | undefined
      return { kind: s.layout, variant: '', ground: '#ffffff', dark: false, label: `slide ${i + 1}`, notes: [],
        items: photo ? [{ t: 'image' as const, x: 160, y: 160, w: 960, h: 540, src: photo.path, natural: { width: 240, height: 72 }, crop: { x: 0, y: 0, w: 240, h: 72 }, radius: 0 }] : [] }
    }) }),
    problems: () => [],
  },
}

/** A dashboard whose PDF is typst's (PrintRenderer.typst): two pages, its title on the first. */
const BOARD_PDF: ArtifactTemplate = {
  id: 'TBP', version: 1, kind: 'dashboard', name: { en: 'Typst board', ko: '타입스트 보드' }, use: 'tests only',
  layouts: { kpi: { slots: { label: { t: 'text', max: 30 }, value: { t: 'number' } } } },
  print: {
    html: () => '<p>board</p>',
    typst: (_c, o) => ({ source: `#set page(width: 400pt, height: 300pt)\n#text(${JSON.stringify(o.title)})\n#pagebreak()\nsecond`, files: [] }),
  },
}
/** A document with a Word writer: it records what it was given. */
const wordCalls: { title: string; created?: string; lang: string; read: boolean; content?: string }[] = []
const DOC_WORD: ArtifactTemplate = {
  id: 'TDW', version: 1, kind: 'document', name: { en: 'Word doc', ko: '워드 문서' }, use: 'tests only', layouts: {},
  word: { docx: (c, o) => { wordCalls.push({ title: o.title, created: o.created, lang: o.lang, read: typeof o.read === 'function', content: JSON.stringify(c) }); return new TextEncoder().encode('PK fake docx') } },
}

let A: CApp
let mine = '', atlas = '', falcon = '', pics = '', odd = '', doc = ''
const projectChat = (user: Person, project: string) => { const c = A.chat(user); A.ctx.db.query('UPDATE chats SET project_id = ? WHERE id = ?').run(project, c); return c }
const put = (rel: string, b: Uint8Array) => { const abs = path.join(A.team, ...rel.split('/')); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, b) }
/** a new newest version of `id` (alice writes it): its number */
const bump = (id: string, title: string) => {
  const latest = (A.ctx.db.query('SELECT MAX(version) AS v FROM artifact_doc_versions WHERE doc_id = ?').get(id) as { v: number }).v
  const v = deck('en'); v.slides[0]!.slots.title = title
  saveVersion(A.ctx, A.toolCtx('alice'), id, { base: latest, content: v })
  return latest + 1
}
const exportsDir = (id: string) => path.join(A.ctx.engineConfig.dataDir, 'artifact-exports', id)

beforeAll(async () => {
  A = await makeCApp('artifacts-export-api')
  useTestTemplates()
  registerBuiltInTemplates()
  if (!artifactTemplate('TP')) registerArtifactTemplate(PICS)
  for (const t of [BOARD_PDF, DOC_WORD]) if (!artifactTemplate(t.id)) registerArtifactTemplate(t)
  A.ctx.db.query("INSERT INTO group_members VALUES ('finance', 'dana')").run()
  A.ctx.db.query("INSERT INTO projects (id, name, folder_path, created_by) VALUES ('p-atlas', 'Atlas', 'projects/atlas', 'bob')").run()
  A.ctx.db.query("INSERT INTO projects (id, name, folder_path, created_by) VALUES ('p-falcon', 'Falcon', 'projects/falcon', 'alice')").run()
  // alice's S1 deck (v1, v2): 8 slides, a native chart and a native table
  const chatA = A.chat('alice')
  const c = A.toolCtx('alice', A.turn('alice', chatA))
  mine = (await createDoc(A.ctx, c, { template: S1, title: '4분기 영업 보고', content: s1Deck('ko'), chatId: chatA, request: '보고서 만들어 줘' })).doc.id
  const v2 = s1Deck('ko'); v2.slides[0]!.slots.title = '4분기 영업 실적 (수정)'
  saveVersion(A.ctx, c, mine, { base: 1, content: v2, request: '표지 제목 고쳐 줘' })
  // bob's project deck; dana (finance, writes projects/atlas) edits it from a confidential chat: the request words are
  // hers alone, the version is everyone's who can open the artifact
  const chatB = projectChat('bob', 'p-atlas')
  atlas = (await createDoc(A.ctx, A.toolCtx('bob', A.turn('bob', chatB)), { template: TEST_SLIDES, title: 'Atlas weekly', content: deck('en'), chatId: chatB })).doc.id
  const chatS = A.chat('dana')
  A.ctx.db.query('INSERT INTO safe_ops_chats (chat_id, material) VALUES (?, 1)').run(chatS)
  const s = deck('en'); s.slides[1]!.slots.title = 'Plan B'
  saveVersion(A.ctx, A.toolCtx('dana', A.turn('dana', chatS)), atlas, { base: 1, content: s, request: 'use the merger numbers' })
  // alice's falcon deck: bob (finance) only reads projects/falcon
  const chatF = projectChat('alice', 'p-falcon')
  falcon = (await createDoc(A.ctx, A.toolCtx('alice', A.turn('alice', chatF)), { template: TEST_SLIDES, title: 'Falcon plan', content: deck('en'), chatId: chatF })).doc.id
  // a picture deck in projects/falcon whose photo is in alice's own folder (bob reads the deck, not the photo)
  put('users/alice/photo.png', logoPng())
  const pd = deck('en'); pd.slides.splice(1, 0, { layout: 'picture', slots: { title: 'Photo', photo: { path: 'users/alice/photo.png' } } })
  const chatP = projectChat('alice', 'p-falcon')
  pics = (await createDoc(A.ctx, A.toolCtx('alice', A.turn('alice', chatP)), { template: PICS, title: 'Falcon photos', content: pd, chatId: chatP })).doc.id
  // a title with a direction override and path parts (store.ts keeps "/" and "." in the title; the file name drops them)
  odd = (await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: '../../etc/passwd report', content: deck('en'), chatId: null })).doc.id
  doc = (await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_DOC, title: 'Plain report', content: { meta: { title: 'Plain report' }, blocks: [{ t: 'para', text: 'hello' }] } as never, chatId: null })).doc.id
})
afterAll(async () => { for (const id of ['TP', 'TBP', 'TDW']) unregisterArtifactTemplate(id); dropTestTemplates(); await A.close() })

const url = (id: string, format: string, version?: number) => `/api/artifact-docs/${id}/export/${format}${version ? `?version=${version}` : ''}`
const dl = async (id: string, format: string, as: Person, o: { version?: number; headers?: Record<string, string>; signal?: AbortSignal } = {}) => {
  resetArtifactExportCounts()
  const res = await A.req(url(id, format, o.version), { as, headers: { 'sec-fetch-site': 'same-origin', ...o.headers }, signal: o.signal })
  return { res, bytes: new Uint8Array(await res.arrayBuffer()) }
}
const entries = (b: Uint8Array) => new Map(readZip(b).map((e) => [e.name, crypto.createHash('sha256').update(e.data).digest('hex')]))
const text = (b: Uint8Array, name: string) => Buffer.from(readZip(b, (n) => n === name)[0]!.data).toString('utf8')
const filename = (res: Response) => decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? '')

describe('the PowerPoint file', () => {
  test('its creator downloads the newest: slides, a native chart and table, Pretendard embedded, safe headers', async () => {
    const { res, bytes } = await dl(mine, 'pptx', 'alice')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('presentationml.presentation')
    expect(res.headers.get('content-disposition')).toStartWith('attachment;')
    expect(filename(res)).toBe('4분기 영업 보고 v2.pptx')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('content-security-policy')).toContain('sandbox')
    const e = entries(bytes)
    const slides = [...e.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    expect(slides).toHaveLength(8)
    expect([...e.keys()].some((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n))).toBe(true)
    expect([...e.keys()].some((n) => /^ppt\/embeddings\/.+\.xlsx$/.test(n))).toBe(true)
    expect(slides.some((n) => text(bytes, n).includes('<a:tbl>'))).toBe(true)
    expect(e.has('ppt/fonts/font1.fntdata')).toBe(true)
    expect(text(bytes, 'ppt/presentation.xml')).toContain('<p:embeddedFont><p:font typeface="Pretendard"')
    expect(text(bytes, 'ppt/slides/slide1.xml')).toContain('수정')
    // the owner's review: the file opened in LibreOffice (scripts in the PR)
    if (process.env.ARTIFACT_SHOTS) fs.writeFileSync(path.join(process.env.ARTIFACT_SHOTS, 'export-s1.pptx'), bytes)
    // kept: the second download is the same file, entry for entry, and counts as no build
    fillArtifactExportCountsForTest('alice', 20)
    const again = await A.req(url(mine, 'pptx'), { as: 'alice', headers: { 'sec-fetch-site': 'same-origin' } })
    expect(again.status).toBe(200)
    expect(entries(new Uint8Array(await again.arrayBuffer()))).toEqual(e)
    resetArtifactExportCounts()
  })

  test('an old version: its own file and name, kept apart from the newest', async () => {
    const { res, bytes } = await dl(mine, 'pptx', 'alice', { version: 1 })
    expect(res.status).toBe(200)
    expect(filename(res)).toBe('4분기 영업 보고 v1.pptx')
    expect(text(bytes, 'ppt/slides/slide1.xml')).not.toContain('수정')
    const kept = fs.readdirSync(exportsDir(mine)).filter((f) => f.endsWith('.pptx')).sort()
    expect(kept.map((f) => f.split('-')[0])).toEqual(['1', '2'])
    expect((await dl(mine, 'pptx', 'alice', { version: 9 })).res.status).toBe(404)
  })

  test('the meta lists what this server can build', async () => {
    const m = await A.json(`/api/artifact-docs/${mine}`, { as: 'alice' })
    expect(m.body.exports).toEqual(renderAvailable() ? ['pptx', 'pdf'] : ['pptx'])
    const d = await A.json(`/api/artifact-docs/${doc}`, { as: 'alice' })
    expect(d.body.exports).toEqual([])
    const none = await dl(doc, 'pdf', 'alice')
    expect(none.res.status).toBe(404)
    expect(JSON.parse(Buffer.from(none.bytes).toString()).error.params.reason).toBe('no_export')
    expect((await dl(mine, 'xlsx', 'alice')).res.status).toBe(404)
  })
})

describe('the PDF', () => {
  test.skipIf(!renderAvailable())('one page a slide', async () => {
    const { res, bytes } = await dl(mine, 'pdf', 'alice')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/pdf')
    expect(filename(res)).toBe('4분기 영업 보고 v2.pdf')
    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe('%PDF-')
    expect(pdfPageCount(Buffer.from(bytes))).toBe(8)
    if (process.env.ARTIFACT_SHOTS) fs.writeFileSync(path.join(process.env.ARTIFACT_SHOTS, 'export-s1.pdf'), bytes)
  })
})

describe('documents and dashboards', () => {
  test.skipIf(!renderAvailable())("a dashboard's PDF comes from its template's typst source, through the same runner", async () => {
    const id = (await createDoc(A.ctx, A.toolCtx('alice'), { template: BOARD_PDF, title: 'KPI 보드', content: { tiles: [] } as never, chatId: null })).doc.id
    const m = await A.json(`/api/artifact-docs/${id}`, { as: 'alice' })
    expect(m.body.exports).toEqual(['pdf'])
    const { res, bytes } = await dl(id, 'pdf', 'alice')
    expect(res.status).toBe(200)
    expect(filename(res)).toBe('KPI 보드 v1.pdf')
    expect(pdfPageCount(Buffer.from(bytes))).toBe(2)
  })

  test("a document's Word file: its template's writer, given the version's date, the title, the language and the pictures", async () => {
    const id = (await createDoc(A.ctx, A.toolCtx('alice'), { template: DOC_WORD, title: '주간 보고서', content: { meta: { title: '주간 보고서' }, blocks: [] } as never, chatId: null })).doc.id
    const m = await A.json(`/api/artifact-docs/${id}`, { as: 'alice' })
    expect(m.body.exports).toEqual(['docx'])
    const { res } = await dl(id, 'docx', 'alice')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('wordprocessingml')
    expect(filename(res)).toBe('주간 보고서 v1.docx')
    const created = (A.ctx.db.query('SELECT created_at FROM artifact_doc_versions WHERE doc_id = ? AND version = 1').get(id) as { created_at: string }).created_at
    expect(wordCalls.at(-1)).toMatchObject({ title: '주간 보고서', created, lang: 'en', read: true })
    // no PDF without a typst source: the headless print is never used for an artifact
    expect((await dl(id, 'pdf', 'alice')).res.status).toBe(404)
  })
})

describe('who may download', () => {
  test('a project member, and a read-only member, get the file', async () => {
    expect((await dl(atlas, 'pptx', 'dana')).res.status).toBe(200)
    const m = await A.json(`/api/artifact-docs/${falcon}`, { as: 'bob' })
    expect(m.body.canEdit).toBe(false)
    expect((await dl(falcon, 'pptx', 'bob')).res.status).toBe(200)
  })

  test('someone who cannot read the file, and a guest, get the 404 of a missing one and nothing of it', async () => {
    const missing = await dl('AAAAAAAAAAAAAAAAAAAAAA', 'pptx', 'carol')
    expect(missing.res.status).toBe(404)
    for (const who of ['bob', 'carol', 'erin'] as const) {
      for (const f of ['pptx', 'pdf']) {
        const r = await dl(mine, f, who)
        expect(r.res.status).toBe(404)
        expect(r.res.headers.get('content-disposition')).toBeNull()
        expect(Buffer.from(r.bytes).toString()).not.toContain('영업')
      }
    }
    expect((await dl(falcon, 'pptx', 'carol')).res.status).toBe(404)
    A.ctx.db.query("UPDATE users SET guest = 1 WHERE id = 'erin'").run()
    try { expect((await dl(atlas, 'pptx', 'erin')).res.status).toBe(404) } finally { A.ctx.db.query("UPDATE users SET guest = 0 WHERE id = 'erin'").run() }
  })

  test('a request another site starts is refused', async () => {
    const r = await dl(mine, 'pptx', 'alice', { headers: { 'sec-fetch-site': 'cross-site' } })
    expect(r.res.status).toBe(403)
    expect((await dl(mine, 'pptx', 'alice', { headers: { 'sec-fetch-site': 'same-site' } })).res.status).toBe(403)
  })
})

describe('versions and the history rule', () => {
  test('a version made from a confidential chat downloads for the project, its request words nowhere in the file', async () => {
    const h = await A.json(`/api/artifact-docs/${atlas}/versions`, { as: 'bob' })
    expect(h.body.items[0]).toMatchObject({ version: 2, request: null })
    const { res, bytes } = await dl(atlas, 'pptx', 'bob', { version: 2 })
    expect(res.status).toBe(200)
    const all = readZip(bytes).map((e) => Buffer.from(e.data).toString('latin1')).join('\n')
    expect(all).toContain('Plan B')
    expect(all).not.toContain('merger')
  })

  test('a version no longer kept: 404 version_gone, as in the versions list', async () => {
    const before = await A.json(`/api/artifact-docs/${falcon}/versions`, { as: 'alice' })
    expect(before.body.items).toHaveLength(1)
    const c = A.toolCtx('alice')
    const f2 = deck('en'); f2.slides[0]!.slots.title = 'Falcon plan v2'
    saveVersion(A.ctx, c, falcon, { base: 1, content: f2 })
    expect((await dl(falcon, 'pptx', 'bob', { version: 1 })).res.status).toBe(200)
    A.ctx.db.query("UPDATE file_versions SET storage_path = NULL WHERE path LIKE 'projects/falcon/Artifacts/%'").run()
    const h = await A.json(`/api/artifact-docs/${falcon}/versions`, { as: 'bob' })
    expect(h.body.items.find((v: { version: number }) => v.version === 1).kept).toBe(false)
    const gone = await dl(falcon, 'pptx', 'bob', { version: 1 })
    expect(gone.res.status).toBe(404)
    expect(JSON.parse(Buffer.from(gone.bytes).toString()).error.params.reason).toBe('version_gone')
    // and its kept file goes with it
    pruneArtifactExports(A.ctx)
    expect((fs.existsSync(exportsDir(falcon)) ? fs.readdirSync(exportsDir(falcon)) : []).some((f) => f.startsWith('1-'))).toBe(false)
  })
})

describe('pictures', () => {
  // The names of pictures the requester cannot read never reach their file (export.ts maskContentPictures; the share's
  // grant readers of #1323 rely on it, as the viewer's maskPictures does for /pages).
  // TODO(#1323): the same with a grant reader (a person the artifact is shared with, openDoc via 'grant') once it is on dev.
  test("no path or name of a picture the requester cannot read is anywhere in their PowerPoint, PDF or Word file", async () => {
    put('users/alice/photo.png', logoPng())
    // (the artifact's own title, "Falcon photos", is theirs to read: only the picture's path and file name are hidden)
    const hidden = ['users/alice', 'photo.png']
    const b = await dl(pics, 'pptx', 'bob')
    expect(b.res.status).toBe(200)
    const all = readZip(b.bytes).map((e) => Buffer.from(e.data).toString('latin1')).join('\n')
    for (const h of hidden) expect(all).not.toContain(h)
    if (renderAvailable()) {
      const p = await dl(pics, 'pdf', 'bob')
      expect(p.res.status).toBe(200)
      for (const h of hidden) expect(Buffer.from(p.bytes).toString('latin1')).not.toContain(h)
    }
    // a Word writer gets the content without the path; alice, who can read it, gets it as it is
    const chatW = projectChat('alice', 'p-falcon')
    const wd = (await createDoc(A.ctx, A.toolCtx('alice', A.turn('alice', chatW)), { template: DOC_WORD, title: 'Falcon memo', content: { meta: { title: 'Falcon memo' }, blocks: [{ t: 'image', image: { path: 'users/alice/photo.png', alt: '제품 사진' } }] } as never, chatId: chatW })).doc.id
    expect((await dl(wd, 'docx', 'bob')).res.status).toBe(200)
    const bobSaw = wordCalls.at(-1)!.content!
    for (const h of hidden) expect(bobSaw).not.toContain(h)
    expect(bobSaw).toContain('제품 사진')
    expect((await dl(wd, 'docx', 'alice')).res.status).toBe(200)
    expect(wordCalls.at(-1)!.content).toContain('users/alice/photo.png')
    // and a refusal says nothing of it either
    const gone = await dl(wd, 'docx', 'bob', { version: 7 })
    expect(gone.res.status).toBe(404)
    for (const h of hidden) expect(Buffer.from(gone.bytes).toString()).not.toContain(h)
  })

  test('a picture the requester can read is in their file; one they cannot is an empty frame, in a file of its own', async () => {
    const a = await dl(pics, 'pptx', 'alice')
    expect(a.res.status).toBe(200)
    expect([...entries(a.bytes).keys()].some((n) => n.startsWith('ppt/media/'))).toBe(true)
    const b = await dl(pics, 'pptx', 'bob')
    expect(b.res.status).toBe(200)
    expect([...entries(b.bytes).keys()].some((n) => n.startsWith('ppt/media/'))).toBe(false)
    expect(text(b.bytes, 'ppt/slides/slide2.xml')).toContain('<a:custDash>')
    // two files kept for one version: one per set of readable pictures
    expect(fs.readdirSync(exportsDir(pics)).filter((f) => f.endsWith('.pptx'))).toHaveLength(2)
  })

  test('bytes that are not the picture they claim, or are on the download-only list, are left out', async () => {
    put('users/alice/photo.png', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))
    expect([...entries((await dl(pics, 'pptx', 'alice')).bytes).keys()].some((n) => n.startsWith('ppt/media/'))).toBe(false)
    const png = logoPng(); png[png.length - 20] ^= 1
    put('users/alice/photo.png', png)
    A.ctx.files.quarantine.add(png, 'image')
    expect([...entries((await dl(pics, 'pptx', 'alice')).bytes).keys()].some((n) => n.startsWith('ppt/media/'))).toBe(false)
  })
})

describe('rights and work across the queue', () => {
  test('a picture lost while the request waits is an empty frame in what is built', async () => {
    resetArtifactExportCounts()
    put('users/alice/photo.png', logoPng())
    const c = A.toolCtx('alice')
    const pd = deck('en'); pd.slides.splice(1, 0, { layout: 'picture', slots: { title: 'Photo again', photo: { path: 'users/alice/photo.png' } } })
    const latest = (A.ctx.db.query('SELECT MAX(version) AS v FROM artifact_doc_versions WHERE doc_id = ?').get(pics) as { v: number }).v
    saveVersion(A.ctx, c, pics, { base: latest, content: pd })
    const hold = await renderSlot('alice')
    const p = A.req(url(pics, 'pptx'), { as: 'alice', headers: { 'sec-fetch-site': 'same-origin' } })
    await Bun.sleep(50)
    expect(_queueForTest().waiting).toBe(1)
    // the photo goes while the request waits
    fs.renameSync(path.join(A.team, 'users/alice/photo.png'), path.join(A.team, 'users/alice/photo-moved.png'))
    hold()
    const res = await p
    expect(res.status).toBe(200)
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect([...entries(bytes).keys()].some((n) => n.startsWith('ppt/media/'))).toBe(false)
    expect(text(bytes, 'ppt/slides/slide2.xml')).toContain('<a:custDash>')
    fs.renameSync(path.join(A.team, 'users/alice/photo-moved.png'), path.join(A.team, 'users/alice/photo.png'))
  })

  test('two tabs at once: one build, the other gets the kept file, both in the audit log', async () => {
    resetArtifactExportCounts()
    const c = A.toolCtx('alice')
    const v = deck('en'); v.slides[0]!.slots.title = 'two tabs'
    const latest = (A.ctx.db.query('SELECT MAX(version) AS v FROM artifact_doc_versions WHERE doc_id = ?').get(odd) as { v: number }).v
    saveVersion(A.ctx, c, odd, { base: latest, content: v })
    const before = (A.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'artifact.export' AND target = ?").get(`artifact:${odd}`) as { n: number }).n
    const go = () => A.req(url(odd, 'pptx'), { as: 'alice', headers: { 'sec-fetch-site': 'same-origin' } })
    const [a, b] = await Promise.all([go(), go()])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(artifactExportCountsForTest('alice').builds).toBe(1)
    const rows = A.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'artifact.export' AND target = ? ORDER BY id DESC LIMIT 2").all(`artifact:${odd}`) as { detail: string }[]
    expect((A.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'artifact.export' AND target = ?").get(`artifact:${odd}`) as { n: number }).n).toBe(before + 2)
    expect(rows.map((r) => JSON.parse(r.detail).cached).sort()).toEqual([false, true])
  })

  test('HEAD builds nothing', async () => {
    resetArtifactExportCounts()
    const c = A.toolCtx('alice')
    const v = deck('en'); v.slides[0]!.slots.title = 'head only'
    const latest = (A.ctx.db.query('SELECT MAX(version) AS v FROM artifact_doc_versions WHERE doc_id = ?').get(odd) as { v: number }).v
    saveVersion(A.ctx, c, odd, { base: latest, content: v })
    const r = await A.req(url(odd, 'pptx'), { as: 'alice', method: 'HEAD', headers: { 'sec-fetch-site': 'same-origin' } })
    expect(r.status).toBe(405)
    expect(r.headers.get('allow')).toBe('GET')
    expect(fs.readdirSync(exportsDir(odd)).some((f) => f.startsWith(`${latest + 1}-`))).toBe(false)
    expect(artifactExportCountsForTest('alice')).toEqual({ builds: 0, requests: 0 })
  })
})

describe('the queue and the limits', () => {
  test('a request the browser cancels leaves the queue, and builds nothing', async () => {
    resetArtifactExportCounts()
    const cancelled = bump(odd, 'cancel me')
    const hold = await renderSlot('alice')
    try {
      const ac = new AbortController()
      const p = A.req(url(odd, 'pptx'), { as: 'alice', headers: { 'sec-fetch-site': 'same-origin' }, signal: ac.signal }).catch(() => null)
      await Bun.sleep(50)
      expect(_queueForTest().waiting).toBe(1)
      // the per-person cap: one waiting each; the next is told the queue is busy
      const busy = await A.json(url(odd, 'pdf'), { as: 'alice', headers: { 'sec-fetch-site': 'same-origin' } })
      if (renderAvailable()) { expect(busy.status).toBe(503); expect(busy.body.error.params.reason).toBe('busy') }
      ac.abort()
      await p
      await Bun.sleep(20)
      expect(_queueForTest().waiting).toBe(0)
    } finally { hold() }
    expect((fs.existsSync(exportsDir(odd)) ? fs.readdirSync(exportsDir(odd)) : []).filter((f) => f.startsWith(`${cancelled}-`))).toHaveLength(0)
    // neither the cancelled request nor the busy one counts as a build
    expect(artifactExportCountsForTest('alice').builds).toBe(0)
  })

  test('20 builds in 10 minutes, then 429; a kept file is still free', async () => {
    const fresh = bump(odd, 'over the limit')
    fillArtifactExportCountsForTest('alice', 20)
    const r = await A.json(url(odd, 'pptx', fresh), { as: 'alice', headers: { 'sec-fetch-site': 'same-origin' } })
    expect(r.status).toBe(429)
    const kept = await A.req(url(mine, 'pptx', 1), { as: 'alice', headers: { 'sec-fetch-site': 'same-origin' } })
    expect(kept.status).toBe(200)
    resetArtifactExportCounts()
  })

  test('60 download requests a minute, kept files included, then 429', async () => {
    resetArtifactExportCounts()
    fillArtifactExportCountsForTest('alice', 60, 'requests')
    const r = await A.req(url(mine, 'pptx', 1), { as: 'alice', headers: { 'sec-fetch-site': 'same-origin' } })
    expect(r.status).toBe(429)
    resetArtifactExportCounts()
    expect((await A.req(url(mine, 'pptx', 1), { as: 'alice', headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(200)
  })

  test('each download is in the audit log', () => {
    const rows = A.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'artifact.export' AND target = ?").all(`artifact:${mine}`) as { detail: string }[]
    expect(rows.length).toBeGreaterThan(2)
    expect(rows.some((r) => JSON.parse(r.detail).cached === true)).toBe(true)
  })
})

describe('the file name', () => {
  test('no path parts, no direction characters', async () => {
    const { res } = await dl(odd, 'pptx', 'alice', { version: 1 })
    expect(res.status).toBe(200)
    const name = filename(res)
    expect(name).toBe('etc passwd report v1.pptx')
    expect(name).not.toContain('/')
    expect(exportName('보고‮exe.pptx', 3, 'pdf')).toBe('보고 exe.pptx v3.pdf')
    expect(exportName('..\\..\\a⁦b', 1, 'pptx')).toBe('a b v1.pptx')
    expect(exportName('‮', 1, 'pdf')).toBe('Artifact v1.pdf')
  })
})

describe('the kept files', () => {
  test('the newest few per artifact, and a byte budget with the least recently downloaded going first', () => {
    // fakes in the folder of an artifact that has no real kept files (the document without an exporter)
    const dir = path.join(A.ctx.engineConfig.dataDir, 'artifact-exports', doc)
    fs.mkdirSync(dir, { recursive: true })
    const t0 = Date.now() / 1000
    for (let i = 0; i < EXPORT_FILES_PER_DOC + 3; i++) {
      const f = path.join(dir, `1-fake${String(i).padStart(2, '0')}.pdf`)
      fs.writeFileSync(f, Buffer.alloc(1000))
      fs.utimesSync(f, t0 - 1000 + i, t0 - 1000 + i)
    }
    trimArtifactExports(A.ctx, { budget: 1e12 })
    const left = fs.readdirSync(dir)
    expect(left.length).toBe(EXPORT_FILES_PER_DOC)
    expect(left.includes('1-fake00.pdf')).toBe(false)
    expect(left.includes(`1-fake${String(EXPORT_FILES_PER_DOC + 2).padStart(2, '0')}.pdf`)).toBe(true)
    // a budget of the real files plus 3 KB: the real ones (downloaded just now) stay, the oldest fakes go until it fits,
    // and `keep` (the oldest of all) is never removed
    const root = path.join(A.ctx.engineConfig.dataDir, 'artifact-exports')
    const listAll = () => fs.readdirSync(root).flatMap((d) => fs.readdirSync(path.join(root, d)).map((f) => path.join(d, f)))
    const real = listAll().filter((f) => !f.includes('fake')).reduce((n, f) => n + fs.statSync(path.join(root, f)).size, 0)
    const keep = path.join(dir, '1-fake03.pdf')
    fs.utimesSync(keep, t0 - 5000, t0 - 5000)
    trimArtifactExports(A.ctx, { budget: real + 3000, keep })
    const pad = (i: number) => `${doc}/1-fake${String(i).padStart(2, '0')}.pdf`
    expect(listAll().filter((f) => f.includes('fake')).sort()).toEqual([pad(3), pad(EXPORT_FILES_PER_DOC + 1), pad(EXPORT_FILES_PER_DOC + 2)].sort())
    expect(listAll().filter((f) => !f.includes('fake')).length).toBeGreaterThan(0)
  })

  test('an artifact that is gone loses its files; old files go after 30 days unused', async () => {
    expect(fs.existsSync(exportsDir(atlas))).toBe(true)
    A.ctx.db.query("UPDATE artifact_docs SET state = 'dead' WHERE id = ?").run(atlas)
    pruneArtifactExports(A.ctx)
    expect(fs.existsSync(exportsDir(atlas))).toBe(false)
    const n = fs.readdirSync(exportsDir(mine)).length
    expect(n).toBeGreaterThan(0)
    expect(pruneArtifactExports(A.ctx, 30 * 24 * 3600_000, Date.now() + 31 * 24 * 3600_000)).toBeGreaterThanOrEqual(n)
    expect(fs.existsSync(exportsDir(mine))).toBe(false)
  })
})
