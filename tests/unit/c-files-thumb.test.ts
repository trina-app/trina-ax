// The Files grid's picture thumbnails (GET /api/files/thumb, routes/files.ts; docs/decisions/20261209-files-grid-view.md):
// a team picture's thumbnail goes only to someone who may read the file, never for a file on the download-only list,
// never to a request another site starts, and is made once per version of the file (rooms/team-thumbs.ts FILE_THUMBS).
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { makeCApp, type CApp } from '../lib/c-app'
import { FILE_THUMBS, resetConvertTools, TeamThumbs, teamFileThumbId } from '../../server/src/rooms/team-thumbs'
import { which } from '../../server/src/config'
import { imageSize } from '../../server/src/uploads/image'

setDefaultTimeout(60_000)

let A: CApp
beforeAll(async () => { A = await makeCApp('c-files-thumb') })
afterAll(async () => { await A.close() })
afterEach(() => resetConvertTools())

const ROOT = path.join(import.meta.dir, '..', '..')
const JPG = fs.readFileSync(path.join(ROOT, 'tests/fixtures/exif/photo-gps.jpg'))
const put = (rel: string, bytes: Uint8Array | string) => {
  const abs = path.join(A.team, ...rel.split('/'))
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, bytes)
  return abs
}
const q = (p: string) => '/api/files/thumb?' + new URLSearchParams({ path: p }).toString()
const ffmpeg = !!which('ffmpeg')

describe('GET /api/files/thumb', () => {
  test('a picture the person may read: a thumbnail (or, with no converter, the small picture itself)', async () => {
    put('shared/photos/사진 1.jpg', JPG)
    const res = await A.req(q('shared/photos/사진 1.jpg'), { as: 'alice' })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^image\/(jpeg|png)$/)
    expect(res.headers.get('content-security-policy')).toContain('sandbox')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toMatch(/^private/)
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect(imageSize(bytes)).not.toBeNull()
    if (ffmpeg) {
      // kept under the data folder by the file's inode, outside the team folder
      const st = fs.statSync(path.join(A.team, 'shared/photos/사진 1.jpg'))
      expect(fs.existsSync(path.join(A.data, FILE_THUMBS.dir, teamFileThumbId(st)))).toBe(true)
    }
  })

  test('no converter: a BMP or a HEIC has none (the card shows its tile); a small web image still has one', async () => {
    resetConvertTools({ ffmpeg: false, heic: false })
    put('shared/photos/scan.bmp', 'BM' + 'x'.repeat(64))
    put('shared/photos/IMG_1.heic', 'not really')
    for (const p of ['shared/photos/scan.bmp', 'shared/photos/IMG_1.heic']) {
      const res = await A.req(q(p), { as: 'alice' })
      expect(res.status).toBe(503)
      expect((await res.json()).error.params).toEqual({ reason: 'no_preview' })
    }
    put('shared/photos/small.jpg', JPG)
    const res = await A.req(q('shared/photos/small.jpg'), { as: 'alice' })
    expect(res.status).toBe(200)
    expect(imageSize(new Uint8Array(await res.arrayBuffer()))).not.toBeNull()
  })

  test('a file someone may not read: 404, the same as a missing file; no session: 401', async () => {
    put('groups/finance/receipt.jpg', JPG)
    expect((await A.req(q('groups/finance/receipt.jpg'), { as: 'alice' })).status).toBe(404)
    expect((await A.req(q('groups/finance/nope.jpg'), { as: 'alice' })).status).toBe(404)
    expect((await A.req(q('shared/photos/사진 1.jpg'))).status).toBe(401)
  })

  test('not a picture, or a folder: 503 no_preview / 400, nothing made', async () => {
    put('shared/docs/report.pdf', '%PDF-1.4\n')
    const pdf = await A.req(q('shared/docs/report.pdf'), { as: 'alice' })
    expect(pdf.status).toBe(503)
    expect((await pdf.json()).error.params).toEqual({ reason: 'no_preview' })
    expect((await A.req(q('shared/docs'), { as: 'alice' })).status).toBe(400)
  })

  test('a file on the download-only list never gets a thumbnail', async () => {
    const bytes = Buffer.concat([JPG, Buffer.from('held')])
    put('shared/photos/held.jpg', bytes)
    A.ctx.files.quarantine.add(bytes, 'image')
    const res = await A.req(q('shared/photos/held.jpg'), { as: 'alice' })
    expect(res.status).toBe(503)
    expect((await res.json()).error.params).toEqual({ reason: 'quarantined' })
  })

  test('another site\'s request is refused before anything is read (Fetch Metadata)', async () => {
    put('shared/photos/site.jpg', JPG)
    for (const site of ['cross-site', 'same-site']) {
      const res = await A.req(q('shared/photos/site.jpg'), { as: 'alice', headers: { 'sec-fetch-site': site, 'sec-fetch-dest': 'image' } })
      expect(res.status).toBe(403)
      expect((await res.json()).error.params).toEqual({ reason: 'cross_site' })
    }
    const own = await A.req(q('shared/photos/site.jpg'), { as: 'alice', headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'image' } })
    expect(own.status).toBe(200)
  })

  test.skipIf(!ffmpeg)('a new version of the file is a new thumbnail; the old one goes', async () => {
    const abs = put('shared/photos/changes.jpg', JPG)
    expect((await A.req(q('shared/photos/changes.jpg'), { as: 'alice' })).status).toBe(200)
    const st = fs.statSync(abs)
    const dir = path.join(A.data, FILE_THUMBS.dir, teamFileThumbId(st))
    const before = fs.readdirSync(dir)
    fs.appendFileSync(abs, Buffer.alloc(16))
    fs.utimesSync(abs, new Date(), new Date(Date.now() + 5000))
    expect((await A.req(q('shared/photos/changes.jpg'), { as: 'alice' })).status).toBe(200)
    const after = fs.readdirSync(dir)
    expect(after.length).toBe(1)
    expect(after).not.toEqual(before)
  })
})

describe('the thumbnail cache', () => {
  test('an entry not made again for the kept time goes; a newer one and nothing else is touched', () => {
    const t = new TeamThumbs(A.data, undefined, FILE_THUMBS)
    const root = t.root()
    fs.mkdirSync(path.join(root, '1-111'), { recursive: true })
    fs.mkdirSync(path.join(root, '1-222'), { recursive: true })
    fs.mkdirSync(path.join(root, 'not-an-id'), { recursive: true })
    const old = new Date(Date.now() - 40 * 86_400_000)
    fs.utimesSync(path.join(root, '1-111'), old, old)
    t.pruneOlderThan(30 * 86_400_000)
    expect(fs.existsSync(path.join(root, '1-111'))).toBe(false)
    expect(fs.existsSync(path.join(root, '1-222'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'not-an-id'))).toBe(false)
  })
})
