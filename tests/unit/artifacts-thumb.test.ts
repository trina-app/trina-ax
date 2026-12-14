// Artifacts in Files' grid (artifacts PR 6; decision docs/decisions/20261209-artifacts-drive-grid.md): the first page of an
// artifact's newest version through GET /api/files/thumb, after the route's own checks (the download read check, the
// download-only list, Fetch Metadata), kept once per version under <data dir>/artifact-thumbs; documents and dashboards
// have none until their renderer lands; pictures drawn only when their bytes are a picture; the queue's limits and
// cancelled requests; the listing's artifact mark.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { createDoc, saveVersion } from '../../server/src/artifacts/store'
import { ARTIFACT_THUMBS, framePictures } from '../../server/src/artifacts/thumb'
import { renderAvailable } from '../../server/src/artifacts/engine/raster'
import { extOf } from '../../server/src/artifacts/engine/pptx'
import type { Page } from '../../server/src/artifacts/engine/display'
import { ThumbQueue, TeamThumbs, WAITING_MAX } from '../../server/src/rooms/team-thumbs'
import { imageSize } from '../../server/src/uploads/image'
import { makeCApp, type CApp, type Person } from '../lib/c-app'
import { registerArtifactTemplate, unregisterArtifactTemplate, artifactTemplate } from '../../server/src/artifacts/catalogue'
import type { ArtifactTemplate, SlidesContent } from '../../server/src/artifacts/model'
import type { Item } from '../../server/src/artifacts/engine/display'
import { componentC } from '../../server/src/team-files/component'
import { newLinkId } from '../../server/src/files/shares'
import { saveFolderId } from '../../server/src/files/folder-id'
import { PER_PERSON_MAX } from '../../server/src/rooms/team-thumbs'
import { deck, dropTestTemplates, TEST_BOARD, TEST_DOC, TEST_SLIDES, useTestTemplates } from '../lib/artifact-test-template'

setDefaultTimeout(60_000)

let A: CApp
let mine = '', minePath = '', atlas = '', atlasPath = '', report = '', reportPath = '', board = '', boardPath = ''
const typst = renderAvailable()

beforeAll(async () => {
  A = await makeCApp('artifacts-thumb')
  useTestTemplates()
  // projects/atlas: the finance group (bob, dana) writes there
  A.ctx.db.query("INSERT INTO group_members VALUES ('finance', 'dana')").run()
  A.ctx.db.query("INSERT INTO projects (id, name, folder_path, created_by) VALUES ('p-atlas', 'Atlas', 'projects/atlas', 'bob')").run()
  const ca = A.toolCtx('alice', A.turn('alice', A.chat('alice')))
  const m = await createDoc(A.ctx, ca, { template: TEST_SLIDES, title: '주간 영업 보고', content: deck('ko'), chatId: null })
  mine = m.doc.id; minePath = m.doc.path
  const chatB = A.chat('bob'); A.ctx.db.query("UPDATE chats SET project_id = 'p-atlas' WHERE id = ?").run(chatB)
  const b = await createDoc(A.ctx, A.toolCtx('bob', A.turn('bob', chatB)), { template: TEST_SLIDES, title: 'Atlas weekly', content: deck('en'), chatId: chatB })
  atlas = b.doc.id; atlasPath = b.doc.path
  const r = await createDoc(A.ctx, ca, { template: TEST_DOC, title: '회의록', content: { meta: { title: '회의록', date: '2026-12-09', author: '김지민' }, blocks: [{ t: 'heading', level: 1, text: '요약' }, { t: 'para', text: '이번 주 매출이 늘었습니다.' }] } as never, chatId: null })
  report = r.doc.id; reportPath = r.doc.path
  const d = await createDoc(A.ctx, ca, { template: TEST_BOARD, title: 'KPI', content: { tiles: [{ layout: 'kpi', w: 1, slots: { label: '매출', value: { value: 12, label: '억 원' } } }] } as never, chatId: null })
  board = d.doc.id; boardPath = d.doc.path
})
afterAll(async () => { dropTestTemplates(); unregisterArtifactTemplate('TP'); await A.close() })

const q = (p: string) => '/api/files/thumb?' + new URLSearchParams({ path: p }).toString()
const thumb = (p: string, as?: Person, headers: Record<string, string> = {}) => A.req(q(p), { as, headers })
const cacheDir = (id: string) => path.join(A.data, ARTIFACT_THUMBS.dir, id)
const reason = async (r: Response) => (await r.json()).error?.params?.reason

describe('the thumbnail of each kind', () => {
  test.skipIf(!typst)('slides: the first page of the newest version, 640 × 360 PNG, with the download\'s headers', async () => {
    const res = await thumb(minePath, 'alice')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('content-security-policy')).toContain('sandbox')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toMatch(/^private/)
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect(extOf(bytes)).toBe('png')
    expect(imageSize(bytes)).toEqual({ width: 640, height: 360 })
    expect(A.ctx.db.query('SELECT thumb_version FROM artifact_docs WHERE id = ?').get(mine)).toEqual({ thumb_version: 1 })
  })

  test('documents and dashboards: none until their renderer lands (503 no_preview; the card shows its placeholder)', async () => {
    for (const p of [reportPath, boardPath]) {
      const res = await thumb(p, 'alice')
      expect(res.status).toBe(503)
      expect(await reason(res)).toBe('no_preview')
    }
    expect(fs.existsSync(cacheDir(report))).toBe(false)
    expect(fs.existsSync(cacheDir(board))).toBe(false)
  })

  test('a file named like an artifact without its row, or changed outside the artifact tools: none', async () => {
    const fake = 'users/alice/fake.tslides'
    fs.writeFileSync(path.join(A.team, fake), '{"format":1}')
    const res = await thumb(fake, 'alice')
    expect(res.status).toBe(503)
    expect(await reason(res)).toBe('no_preview')
    // an artifact whose file someone rewrote by hand: its bytes are no version
    const c = A.toolCtx('alice')
    const { doc } = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'outside', content: deck('en'), chatId: null })
    const abs = path.join(A.team, doc.path)
    const j = JSON.parse(fs.readFileSync(abs, 'utf8')); j.content.slides[0].slots.title = 'hand edit'
    fs.writeFileSync(abs, JSON.stringify(j))
    const out = await thumb(doc.path, 'alice')
    expect(out.status).toBe(503)
    expect(fs.existsSync(cacheDir(doc.id))).toBe(false)
  })
})

describe('the cache, one per version', () => {
  test.skipIf(!typst)('kept once made (not drawn again); a new version replaces it; only the newest is ever drawn', async () => {
    const c = A.toolCtx('alice')
    const { doc } = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'versions', content: deck('en'), chatId: null })
    expect((await thumb(doc.path, 'alice')).status).toBe(200)
    const pngs = (id: string) => fs.readdirSync(cacheDir(id)).filter((n) => n.endsWith('.png'))
    const [v1] = pngs(doc.id)
    expect(v1).toMatch(/^v1-[0-9a-f]{16}\.png$/)
    const st1 = fs.statSync(path.join(cacheDir(doc.id), v1!))
    expect((await thumb(doc.path, 'alice')).status).toBe(200)
    expect(fs.statSync(path.join(cacheDir(doc.id), v1!)).ino).toBe(st1.ino)
    // 0700 / 0600, outside the team folder
    expect(fs.statSync(cacheDir(doc.id)).mode & 0o777).toBe(0o700)
    expect(st1.mode & 0o777).toBe(0o600)
    expect(cacheDir(doc.id).startsWith(A.team)).toBe(false)
    const v2 = deck('en'); v2.slides[0]!.slots.title = 'Second version'
    saveVersion(A.ctx, c, doc.id, { base: 1, content: v2 })
    expect((await thumb(doc.path, 'alice')).status).toBe(200)
    const after = pngs(doc.id)
    expect(after).toHaveLength(1)
    expect(after[0]).toMatch(/^v2-[0-9a-f]{16}\.png$/)
    // the route takes a path, never a version: asking for version 1 still gets the newest
    const old = await A.req(q(doc.path) + '&version=1', { as: 'alice' })
    expect(old.status === 200 || old.status === 400).toBe(true)
    expect(pngs(doc.id)).toEqual(after)
    // its note of pictures goes with it: one version kept
    expect(fs.readdirSync(cacheDir(doc.id)).filter((n) => n.endsWith('.pics.json'))).toHaveLength(1)
  })
})

describe('who gets a thumbnail', () => {
  test.skipIf(!typst)('the owner, and a project member who reads the project folder', async () => {
    expect((await thumb(minePath, 'alice')).status).toBe(200)
    expect((await thumb(atlasPath, 'bob')).status).toBe(200)
    expect((await thumb(atlasPath, 'dana')).status).toBe(200)
  })

  test('someone who cannot read the file, a guest, no session: the 404 of a missing file (401 without a session)', async () => {
    const missing = await thumb('users/alice/Artifacts/nope.tslides', 'carol')
    expect(missing.status).toBe(404)
    for (const who of ['bob', 'carol', 'erin'] as const) {
      const r = await thumb(minePath, who)
      expect(r.status).toBe(404)
      expect(JSON.stringify(await r.json())).not.toContain('영업')
    }
    expect((await thumb(atlasPath, 'carol')).status).toBe(404)
    A.ctx.db.query("UPDATE users SET guest = 1 WHERE id = 'erin'").run()
    try { expect((await thumb(atlasPath, 'erin')).status).toBe(404) } finally { A.ctx.db.query("UPDATE users SET guest = 0 WHERE id = 'erin'").run() }
    expect((await thumb(minePath)).status).toBe(401)
  })

  test('an artifact file on the download-only list: 503 quarantined, never a thumbnail', async () => {
    const c = A.toolCtx('alice')
    const { doc } = await createDoc(A.ctx, c, { template: TEST_SLIDES, title: 'held', content: deck('en'), chatId: null })
    A.ctx.files.quarantine.add(fs.readFileSync(path.join(A.team, doc.path)), 'pptx')
    const res = await thumb(doc.path, 'alice')
    expect(res.status).toBe(503)
    expect(await reason(res)).toBe('quarantined')
    expect(fs.existsSync(cacheDir(doc.id))).toBe(false)
  })

  test('a request another site starts is refused before anything is read', async () => {
    for (const site of ['cross-site', 'same-site']) {
      const res = await thumb(minePath, 'alice', { 'sec-fetch-site': site, 'sec-fetch-dest': 'image' })
      expect(res.status).toBe(403)
      expect(await reason(res)).toBe('cross_site')
    }
  })
})

describe('pictures in an artifact: the bytes decide', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  test('magic bytes, never the name', () => {
    expect(extOf(PNG)).toBe('png')
    expect(extOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg')
    expect(extOf(new TextEncoder().encode('GIF89a....'))).toBe('gif')
    expect(extOf(new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '))).toBe('webp')
    // the old two-byte prefixes are not enough any more
    expect(extOf(new Uint8Array([0x89, 0x50, 0x3c, 0x73, 0x76, 0x67]))).toBeNull()
    expect(extOf(new TextEncoder().encode('GIxx'))).toBeNull()
    expect(extOf(new Uint8Array([0xff, 0xd8]))).toBeNull()
    expect(extOf(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
    expect(extOf(new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WAVEfmt '))).toBeNull()
  })

  test('a picture whose bytes are no picture, or that cannot be read, is an empty frame of its size', () => {
    const img = (src: string) => ({ t: 'image' as const, x: 10, y: 20, w: 300, h: 200, src, natural: { width: 300, height: 200 }, crop: { x: 0, y: 0, w: 300, h: 200 }, radius: 12 })
    const page: Page = { kind: 'cover', variant: '', ground: '#ffffff', dark: false, label: 's1', notes: [], items: [img('users/alice/real.png'), img('users/alice/fake.png'), img('users/alice/secret.png')] }
    const files: Record<string, Uint8Array> = { 'users/alice/real.png': PNG, 'users/alice/fake.png': new TextEncoder().encode('<html><script>alert(1)</script>') }
    const { page: out, pics } = framePictures(page, (src) => files[src] ?? null)
    expect(out.items[0]).toMatchObject({ t: 'image', src: 'users/alice/real.png' })
    expect(out.items[1]).toEqual({ t: 'rect', x: 10, y: 20, w: 300, h: 200, fill: { solid: '#E7E5E0' }, radius: 12 })
    expect(out.items[2]).toMatchObject({ t: 'rect' })
    expect([...pics.keys()]).toEqual(['users/alice/real.png'])
  })
})

describe('the queue', () => {
  test('a wait whose request is cancelled leaves the queue; a full queue makes nothing now', async () => {
    const queue = new ThumbQueue()
    expect(await queue.slot()).toBe(true)
    expect(await queue.slot()).toBe(true)
    const ac = new AbortController()
    const waiting = queue.slot(ac.signal)
    expect(queue.waits).toBe(1)
    ac.abort()
    expect(await waiting).toBe(false)
    expect(queue.waits).toBe(0)
    for (let i = 0; i < WAITING_MAX; i++) void queue.slot()
    expect(queue.room()).toBe(false)
    const t = new TeamThumbs(A.data, undefined, ARTIFACT_THUMBS, queue)
    let drew = 0
    expect(await t.makeWith('AAAAAAAAAAAAAAAAAAAAAA', 'v1-0', async () => { drew++; return null })).toBeNull()
    expect(drew).toBe(0)
  })

  test('a draw whose every asker went away is stopped, and not remembered as failed', async () => {
    const t = new TeamThumbs(A.data, undefined, ARTIFACT_THUMBS, new ThumbQueue())
    const id = 'BBBBBBBBBBBBBBBBBBBBBB'
    let stopped = false
    const a = new AbortController(), b = new AbortController()
    const draw = (_dest: string, signal: AbortSignal) => new Promise<null>((resolve) => signal.addEventListener('abort', () => { stopped = true; resolve(null) }))
    const p1 = t.makeWith(id, 'v1-0', draw, a.signal)
    const p2 = t.makeWith(id, 'v1-0', draw, b.signal)
    a.abort()
    await Bun.sleep(5)
    expect(stopped).toBe(false)
    b.abort()
    expect(await p1).toBeNull()
    expect(await p2).toBeNull()
    expect(stopped).toBe(true)
    expect(t.failed(id, 'v1-0')).toBe(false)
  })
})

describe('the listing marks artifacts', () => {
  test('a folder listing gives each artifact its viewer id, kind and newest version; other files nothing', async () => {
    const r = await A.json('/api/files/tree?path=users%2Falice%2FArtifacts', { as: 'alice' })
    expect(r.status).toBe(200)
    const byName = new Map((r.body.entries as { name: string; artifact?: unknown }[]).map((e) => [e.name, e.artifact]))
    expect(byName.get('주간 영업 보고.tslides')).toEqual({ id: mine, kind: 'slides', version: 1 })
    expect(byName.get('회의록.tdoc')).toEqual({ id: report, kind: 'document', version: 1 })
    expect(byName.get('KPI.tboard')).toEqual({ id: board, kind: 'dashboard', version: 1 })
    const top = await A.json('/api/files/tree?path=users%2Falice', { as: 'alice' })
    expect((top.body.entries as { name: string; artifact?: unknown }[]).find((e) => e.name === 'fake.tslides')?.artifact).toBeUndefined()
  })
})

// A test template that draws every picture of the deck on its first page, so the thumbnail shows them.
const PIC_DECK: ArtifactTemplate = {
  ...TEST_SLIDES, id: 'TP',
  engine: {
    ...TEST_SLIDES.engine!, id: 'TP',
    layout(c: SlidesContent) {
      const base = TEST_SLIDES.engine!.layout(c)
      const pics: Item[] = c.slides.flatMap((sl) => Object.values(sl.slots)).filter((v): v is { path: string } => !!v && typeof v === 'object' && typeof (v as { path?: unknown }).path === 'string')
        .map((v, i) => ({ t: 'image', x: 960 + i * 20, y: 300, w: 800, h: 600, src: v.path, natural: { width: 800, height: 600 }, crop: { x: 0, y: 0, w: 800, h: 600 }, radius: 0 }))
      return { slides: base.slides.map((p, i) => (i === 0 ? { ...p, items: [...p.items, ...pics] } : p)) }
    },
  },
}
const PNG_PIC = fs.readFileSync(path.join(import.meta.dir, '..', 'fixtures', 'exif', 'photo-text.png'))
const putTeam = (rel: string, bytes: Uint8Array) => { const abs = path.join(A.team, ...rel.split('/')); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, bytes); return abs }
const picDeck = (pic: string) => ({ slides: [
  { layout: 'cover', slots: { title: '급여 현황' } },
  { layout: 'picture', slots: { title: '차트', photo: { path: pic } } },
  { layout: 'closing', slots: { title: '끝' } },
] }) as SlidesContent
/** the pictures a kept thumbnail of `id` shows (its note), or null when none is kept */
const shown = (id: string): string[] | null => {
  try { const n = fs.readdirSync(cacheDir(id)).find((x) => x.endsWith('.pics.json')); return n ? (JSON.parse(fs.readFileSync(path.join(cacheDir(id), n), 'utf8')) as { src: string }[]).map((p) => p.src) : null } catch { return null }
}

describe.skipIf(!typst)('a kept thumbnail never shows a picture to someone who cannot open it', () => {
  beforeAll(() => { if (!artifactTemplate('TP')) registerArtifactTemplate(PIC_DECK) })

  test('the deck moved into a shared folder without a new version: drawn again with an empty frame', async () => {
    const pic = 'users/alice/private/salary-chart.png'
    putTeam(pic, PNG_PIC)
    const { doc } = await createDoc(A.ctx, A.toolCtx('alice'), { template: PIC_DECK, title: '급여 move', content: picDeck(pic), chatId: null })
    const first = await thumb(doc.path, 'alice')
    expect(first.status).toBe(200)
    const withChart = new Uint8Array(await first.arrayBuffer())
    expect(shown(doc.id)).toEqual([pic])
    const to = 'shared/decks/급여 move.tslides'
    fs.mkdirSync(path.join(A.team, 'shared', 'decks'), { recursive: true })
    componentC(A.ctx).files.move('alice', doc.path, to, 'fail', { confirm: true })
    const bob = await thumb(to, 'bob')
    expect(bob.status).toBe(200)
    expect(Buffer.from(new Uint8Array(await bob.arrayBuffer())).equals(Buffer.from(withChart))).toBe(false)
    expect(shown(doc.id)).toEqual([])
  })

  test('its folder shared with someone: the kept one is checked again and drawn without the picture', async () => {
    const pic = 'users/alice/private/salary-2.png'
    putTeam(pic, PNG_PIC)
    const dir = 'users/alice/share-me'
    const { doc } = await createDoc(A.ctx, A.toolCtx('alice'), { template: PIC_DECK, title: '급여 share', content: picDeck(pic), chatId: null, place: dir })
    expect((await thumb(doc.path, 'alice')).status).toBe(200)
    expect(shown(doc.id)).toEqual([pic])
    const id = newLinkId(), at = new Date().toISOString()
    A.ctx.db.query("INSERT INTO file_shares (id, path, ino, dev, owner_id, state, created_by, created_at, kind, folder_id) VALUES (?,?,?,?,?,'live',?,?,'folder',?)").run(id, dir, 0, 0, 'alice', 'alice', at, saveFolderId(A.ctx.files.fx, dir.split('/')))
    A.ctx.db.query("INSERT INTO file_share_grants (share_id, subject_type, subject_id, role, granted_by, granted_at, via) VALUES (?, 'user', 'bob', 'view', 'alice', ?, 'dialog')").run(id, at)
    expect((await thumb(doc.path, 'alice')).status).toBe(200)
    expect(shown(doc.id)).toEqual([])
  })

  test('someone joins a group that reads the deck but not the picture: they never get the kept picture', async () => {
    const pic = 'groups/finance/pics/budget-chart.png'
    putTeam(pic, PNG_PIC)
    // deckview reads the decks folder only; nobody is in it yet
    A.ctx.db.query("INSERT INTO groups (id, name) VALUES ('deckview', 'Deck viewers')").run()
    A.ctx.db.query("INSERT INTO folders (id, path) VALUES ('f_decks', 'groups/finance/decks')").run()
    A.ctx.db.query("INSERT INTO folder_rules (id, folder_id, subject_type, subject_id, access) VALUES ('r_decks', 'f_decks', 'group', 'deckview', 'read')").run()
    const { doc } = await createDoc(A.ctx, { ...A.toolCtx('bob'), confirmWidening: async () => null }, { template: PIC_DECK, title: 'budget', content: picDeck(pic), chatId: null, place: 'groups/finance/decks' })
    expect((await thumb(doc.path, 'bob')).status).toBe(200)
    expect(shown(doc.id)).toEqual([pic])
    expect((await thumb(doc.path, 'erin')).status).toBe(404)
    A.ctx.db.query("INSERT INTO group_members VALUES ('deckview', 'erin')").run()
    const erin = await thumb(doc.path, 'erin')
    expect(erin.status).toBe(200)
    expect(shown(doc.id)).toEqual([])
  })

  test('a picture moved away and another file put at its path: the kept one is drawn again from the new file', async () => {
    // a picture everyone reads, drawn into alice's deck in the shared folder
    const pic = 'shared/pics/team-chart.png'
    const abs = putTeam(pic, PNG_PIC)
    fs.mkdirSync(path.join(A.team, 'shared', 'decks2'), { recursive: true })
    const { doc } = await createDoc(A.ctx, { ...A.toolCtx('alice'), confirmWidening: async () => null }, { template: PIC_DECK, title: 'team chart', content: picDeck(pic), chatId: null, place: 'shared/decks2' })
    expect((await thumb(doc.path, 'bob')).status).toBe(200)
    const note = () => JSON.parse(fs.readFileSync(path.join(cacheDir(doc.id), fs.readdirSync(cacheDir(doc.id)).find((x) => x.endsWith('.pics.json'))!), 'utf8')) as { src: string; ino: number }[]
    const before = note()
    expect(before.map((p) => p.src)).toEqual([pic])
    expect(before[0]!.ino).toBe(fs.statSync(abs).ino)
    // the drawn file goes somewhere private; a different picture takes its path (still readable by everyone)
    fs.mkdirSync(path.join(A.team, 'users', 'alice', 'private'), { recursive: true })
    fs.renameSync(abs, path.join(A.team, 'users', 'alice', 'private', 'team-chart.png'))
    const other = fs.readFileSync(path.join(import.meta.dir, '..', 'fixtures', 'exif', 'photo-text.png'))
    putTeam(pic, Buffer.concat([other, Buffer.from('another file')]))
    const keptPng = fs.readdirSync(cacheDir(doc.id)).find((x) => x.endsWith('.png'))!
    const keptIno = fs.statSync(path.join(cacheDir(doc.id), keptPng)).ino
    expect((await thumb(doc.path, 'bob')).status).toBe(200)
    // not served as kept: drawn again, its note naming the new file at that path
    const after = note()
    expect(after[0]!.ino).toBe(fs.statSync(path.join(A.team, pic)).ino)
    expect(after[0]!.ino).not.toBe(before[0]!.ino)
    expect(fs.statSync(path.join(cacheDir(doc.id), fs.readdirSync(cacheDir(doc.id)).find((x) => x.endsWith('.png'))!)).ino).not.toBe(keptIno)
  })

  test('a kept thumbnail without its note of pictures is never shown as it is', async () => {
    const { doc } = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'no note', content: deck('en'), chatId: null })
    expect((await thumb(doc.path, 'alice')).status).toBe(200)
    const note = fs.readdirSync(cacheDir(doc.id)).find((x) => x.endsWith('.pics.json'))!
    fs.rmSync(path.join(cacheDir(doc.id), note))
    expect((await thumb(doc.path, 'alice')).status).toBe(200)
    expect(shown(doc.id)).toEqual([])
  })
})

describe('the queue is fair', () => {
  test('one person waits for at most PER_PERSON_MAX draws; someone else still gets one', async () => {
    const t = new TeamThumbs(A.data, undefined, ARTIFACT_THUMBS, new ThumbQueue())
    const ac = new AbortController()
    const hold = (_d: string, signal: AbortSignal) => new Promise<null>((r) => signal.addEventListener('abort', () => r(null)))
    const mine = Array.from({ length: PER_PERSON_MAX }, (_, i) => t.makeWith(`C${String(i).padStart(21, 'C')}`, 'v1-0', hold, ac.signal, 'alice'))
    let drew = false
    expect(await t.makeWith('DDDDDDDDDDDDDDDDDDDDDD', 'v1-0', async () => { drew = true; return null }, undefined, 'alice')).toBeNull()
    expect(drew).toBe(false)
    const other = t.makeWith('EEEEEEEEEEEEEEEEEEEEEE', 'v1-0', async () => { drew = true; return null }, undefined, 'bob')
    ac.abort()
    await Promise.all(mine)
    await other
    expect(drew).toBe(true)
  })

  test('a request after every asker left a draw starts a new draw, never joins the stopping one', async () => {
    const t = new TeamThumbs(A.data, undefined, ARTIFACT_THUMBS, new ThumbQueue())
    const id = 'FFFFFFFFFFFFFFFFFFFFFF'
    const a = new AbortController()
    let release!: () => void
    const slow = (_d: string, _s: AbortSignal) => new Promise<null>((r) => { release = () => r(null) })
    const p1 = t.makeWith(id, 'v1-0', slow, a.signal)
    await Bun.sleep(1)
    a.abort()
    let second = false
    const p2 = t.makeWith(id, 'v1-0', async () => { second = true; return null })
    release()
    await p1
    await p2
    expect(second).toBe(true)
  })
})
