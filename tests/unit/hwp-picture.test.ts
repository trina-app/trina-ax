// edit_hwp's image change (a signature or seal put into a Hangul document), in the editors and the checks: the picture
// made clean, placed from the page layout at a label or a cell, written into a .hwpx (a zip part, a manifest item, an
// hp:pic) and a .hwp (a BinData stream, DocInfo's picture list, the gso control and its records), every other part
// kept byte for byte, and the server's and the fresh worker's read-back. With the pinned renderer in this checkout
// (native/bin/hwp), a made-up form is laid out, stamped and drawn before and after: only the pictures' boxes change.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { editHwp, hwpVerifyRequest, hwpEditModel } from '../../server/src/files/hwp-edit'
import { editHwpx, hwpxVerifyRequest } from '../../server/src/files/hwpx-edit'
import { cfbMismatch, readCfb, withStreams, writeCfb } from '../../server/src/files/cfb'
import {
  decodeHwpEditRequest, encodeHwpEditRequest, encodeVerifyPictures, hwpEditMismatch, hwpPartsMismatch, hwpxPartsMismatch, hwpxReadLines, type HwpChange,
} from '../../server/src/files/hwpx-check'
import { hwpText, hwpxText } from '../../server/src/files/hwp'
import { inCell, parsePagination, parseRenderTree, placePicture, sanitizeImage, type CleanImage, type HwpLayout, type LPage, type PictureSpot } from '../../server/src/files/hwp-picture'
import { pictureInput } from '../../server/src/files/hwp-changes'
import { NativeHwpEngine, localHwpAssets } from '../../server/src/files/hwp-engine'
import { readZip, writeZip } from '../../server/src/files/zip-write'
import { employmentForm, hwpxDoc, para as hwpxPara, table as hwpxTable } from '../lib/hwpx'
import { defaultSecPrXml } from '../../server/src/files/hwpx-template'
import { defaultScript, hwpDoc, hwpEmploymentForm, hwpStreams, para, sectionDef, sectionRecords, table } from '../lib/hwp'
import { emptyScript } from '../../server/src/files/hwpx-write'

const FIX = path.join(import.meta.dir, '../fixtures/hwp')
const SEAL = new Uint8Array(fs.readFileSync(path.join(FIX, 'seal.png')))
const clean = (b: Uint8Array = SEAL) => sanitizeImage(b, 'seal.png')

/** a one-page layout: lines (text, box), cells (table, row, col, box), the body paragraphs that start on it */
function page(lines: { text: string; x?: number; y: number; cell?: number }[], cells: { table: number; row: number; col: number; x: number; y: number; w: number; h: number }[] = [], starts: { para: number; table?: boolean; preview?: string }[] = [{ para: 0 }]): LPage {
  return {
    w: 793.7, h: 1122.5, section: 0, continued: [], tables: [{ x: 117, y: 198, w: 300, h: 60 }], cells,
    starts: starts.map((s) => ({ para: s.para, table: !!s.table, preview: s.preview ?? '' })),
    lines: lines.map((l, k) => ({ x: l.x ?? 113.4, y: l.y, w: 566.9, h: 13.3, text: l.text, runs: [{ x: l.x ?? 113.4, w: l.text.length * 13.3, text: l.text }], para: `${l.cell ?? 0}:${k}`, cell: l.cell ?? -1 })),
  }
}
/** the made-up employment forms (tests/lib): the seal mark line and the name cell next to its label */
const EMPLOYMENT: HwpLayout = { pages: [page([
  { text: '성명', x: 124, y: 200, cell: 0 },
  { text: '', x: 290, y: 200, cell: 1 },
  { text: '주식회사 가나다상사  대표이사 {{대표자}} (인)', y: 400 },
], [
  { table: 1, row: 0, col: 0, x: 117, y: 198, w: 100, h: 17 },
  { table: 1, row: 0, col: 1, x: 217, y: 198, w: 200, h: 17 },
])] }
const pictures = (changes: HwpChange[], img = clean()) => ({ layout: EMPLOYMENT, images: new Map<number, CleanImage>(changes.flatMap((c, i) => ('image' in c ? [[i, img] as [number, CleanImage]] : []))) })
const SEAL_OVER: HwpChange = { image: 'users/alice/seal.png', at: '(인)' }
const SEAL_CELL: HwpChange = { image: 'users/alice/seal.png', cell: { next_to: '성명' }, width_mm: 20 }

describe('the picture made clean', () => {
  test('a PNG keeps only the chunks that draw it; text chunks and bytes after IEND go', () => {
    const iend = Buffer.from(SEAL).indexOf(Buffer.from('IEND')) - 4
    const text = Buffer.from('0000000d74455874436f6d6d656e740068656c6c6f', 'hex') // tEXt "Comment\0hello", CRC below
    const chunk = Buffer.concat([text, Buffer.alloc(4)])
    chunk.writeUInt32BE(zlib.crc32(chunk.subarray(4, 8 + 13)), 8 + 13)
    const dirty = Buffer.concat([Buffer.from(SEAL).subarray(0, iend), chunk, Buffer.from(SEAL).subarray(iend), Buffer.from('trailing secret')])
    const c = sanitizeImage(dirty, 'x.png')
    expect(c).toMatchObject({ kind: 'png', width: 120, height: 120 })
    expect(Buffer.from(c.bytes).equals(Buffer.from(SEAL))).toBe(true)
  })

  test('a JPEG loses EXIF (APP1) and comments and what follows its end', () => {
    const seg = (m: number, body: Buffer) => { const h = Buffer.from([0xff, m, 0, 0]); h.writeUInt16BE(body.length + 2, 2); return Buffer.concat([h, body]) }
    const sof = seg(0xc0, Buffer.from([8, 0, 2, 0, 3, 1, 1, 0x11, 0]))
    const sos = Buffer.concat([seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])), Buffer.from([0x12, 0xff, 0x00, 0x34])])
    const jpeg = (extra: Buffer[]) => Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from('JFIF\0')), ...extra, sof, sos, Buffer.from([0xff, 0xd9])])
    const dirty = Buffer.concat([jpeg([seg(0xe1, Buffer.from('Exif\0\0GPS 37.5N')), seg(0xfe, Buffer.from('a comment'))]), Buffer.from('zip after')])
    const c = sanitizeImage(dirty, 'x.jpg')
    expect(c).toMatchObject({ kind: 'jpg', width: 3, height: 2 })
    expect(Buffer.from(c.bytes).equals(jpeg([]))).toBe(true)
  })

  test('not a picture, a damaged one or a huge one is refused', () => {
    expect(() => sanitizeImage(new TextEncoder().encode('<svg/>'), 'x.svg')).toThrow(/not a PNG or JPG/)
    const broken = Buffer.from(SEAL); broken[40] ^= 0xff
    expect(() => sanitizeImage(broken, 'x.png')).toThrow(/damaged/)
    const big = Buffer.from(SEAL); big.writeUInt32BE(9000, 16)
    expect(() => sanitizeImage(big, 'x.png')).toThrow(/9000 x 120 pixels/)
  })
})

describe('the page layout', () => {
  test('the render tree: body lines with their runs, cells of each table; headers and footers left out', () => {
    const tree = { type: 'Page', bbox: { x: 0, y: 0, w: 793.7, h: 1122.5 }, children: [
      { type: 'Header', bbox: { x: 0, y: 0, w: 1, h: 1 }, children: [{ type: 'TextLine', bbox: { x: 0, y: 0, w: 1, h: 1 }, children: [{ type: 'TextRun', bbox: { x: 0, y: 0, w: 1, h: 1 }, text: '(인)' }] }] },
      { type: 'Body', bbox: { x: 113, y: 132, w: 567, h: 877 }, children: [{ type: 'Column', bbox: { x: 113, y: 132, w: 567, h: 877 }, children: [
        { type: 'TextLine', bbox: { x: 113.4, y: 388.3, w: 566.9, h: 13.3 }, pi: 11, children: [{ type: 'TextRun', bbox: { x: 113.4, y: 388.3, w: 155.5, h: 13.3 }, text: '신청인: 김가나 (인)' }] },
        { type: 'Table', bbox: { x: 117, y: 409, w: 559, h: 51 }, pi: 12, children: [
          { type: 'Cell', bbox: { x: 117, y: 409, w: 168, h: 17 }, row: 0, col: 0, children: [{ type: 'TextLine', bbox: { x: 124, y: 411, w: 154, h: 13 }, pi: 0, children: [{ type: 'TextRun', bbox: { x: 124, y: 411, w: 26, h: 13 }, text: '서명' }] }] },
          { type: 'Cell', bbox: { x: 285, y: 409, w: 392, h: 17 }, row: 0, col: 1, children: [{ type: 'TextLine', bbox: { x: 292, y: 411, w: 378, h: 13 }, pi: 0, children: [] }] },
        ] },
      ] }] },
    ] }
    const p = parseRenderTree(tree)
    expect(p.lines.map((l) => [l.text, l.cell])).toEqual([['신청인: 김가나 (인)', -1], ['서명', 0], ['', 1]])
    expect(p.cells.map((c) => [c.table, c.row, c.col])).toEqual([[1, 0, 0], [1, 0, 1]])
    for (const bad of [{ ...tree, type: 'Other' }, { ...tree, bbox: { x: 0, y: 0, w: Infinity, h: 1 } }, { ...tree, children: [{ type: 'Body', bbox: { x: 0, y: 0, w: 1, h: 1 }, children: 'x' }] }]) expect(() => parseRenderTree(bad)).toThrow(/page layout/)
    const pag = parsePagination({ pages: [{ section: 0, columns: [{ items: [{ kind: 'fullParagraph', paraIndex: 3, textPreview: 'abc' }, { kind: 'partialTable', paraIndex: 4, isContinuation: true }] }] }] }, 1)
    expect(pag).toEqual([{ section: 0, starts: [{ para: 3, table: false, preview: 'abc' }], continued: [4] }])
  })

  test('placement: a seal centred over the label, a picture after it, one fitted in a cell; always on the paper', () => {
    const pg = page([])
    const over = placePicture(pg, 0, { x: 200, y: 400, w: 20, h: 13 }, 'over', {}, 1)
    expect(over.box.w).toBe(Math.round(15 * 7200 / 25.4))
    expect(Math.abs(over.box.x + over.box.w / 2 - 210 * 75)).toBeLessThan(2)
    const after = placePicture(pg, 0, { x: 200, y: 400, w: 20, h: 13 }, 'after', { width_mm: 30 }, 0.5)
    expect(after.box.x).toBeGreaterThan(220 * 75)
    expect(after.box.h).toBe(Math.round(after.box.w * 0.5))
    const edge = placePicture(pg, 0, { x: 790, y: 1120, w: 3, h: 2 }, 'over', { width_mm: 40 }, 1)
    expect(edge.box.x + edge.box.w).toBeLessThanOrEqual(Math.round(793.7 * 75) + 1)
    expect(edge.box.y + edge.box.h).toBeLessThanOrEqual(Math.round(1122.5 * 75) + 1)
  })
})

describe('.hwpx', () => {
  test('a seal over "(인)" and one in the cell next to 성명: a new part each, their manifest items, two hp:pic; the rest byte for byte', () => {
    const before = employmentForm({ cache: true })
    const changes = [SEAL_OVER, SEAL_CELL]
    const r = editHwpx(before, changes, pictures(changes))
    expect(r.report.pictures!.map((p) => [p.change, p.part, p.page])).toEqual([[0, 'BinData/image2.png', 1], [1, 'BinData/image2.png', 1]])
    expect(r.report.pictures![1]!.widthMm).toBe(20)
    expect(r.report.lineEdits).toEqual([])
    const parts = new Map(readZip(r.file).map((e) => [e.name, e.data]))
    const old = new Map(readZip(before).map((e) => [e.name, e.data]))
    for (const [n, d] of old) if (!/section0\.xml|content\.hpf/.test(n)) expect(Buffer.from(parts.get(n)!).equals(Buffer.from(d))).toBe(true)
    expect(Buffer.from(parts.get('BinData/image2.png')!).equals(Buffer.from(SEAL))).toBe(true)
    const hpf = new TextDecoder().decode(parts.get('Contents/content.hpf'))
    expect(hpf).toContain('<opf:item id="image2" href="BinData/image2.png" media-type="image/png" isEmbeded="1"/></opf:manifest>')
    const sec = new TextDecoder().decode(parts.get('Contents/section0.xml'))
    expect(sec.match(/binaryItemIDRef="image2"/g)).toHaveLength(2) // one part, shown twice
    expect(sec).toContain('textWrap="BEHIND_TEXT"')
    expect(sec).toContain('vertRelTo="PAPER" horzRelTo="PAPER"')
    // the text reads as before; the server's checks pass and the fresh worker's comparison too
    expect(hwpxReadLines(hwpxText(r.file))).toEqual(hwpxReadLines(hwpxText(before)))
    expect(hwpxPartsMismatch(before, r.file, ['BinData/image2.png'])).toBeNull()
    expect(hwpxPartsMismatch(before, r.file)).toMatch(/same parts/)
    expect(hwpEditMismatch(changes, hwpxReadLines(hwpxText(before)), hwpxReadLines(hwpxText(r.file)), r.report)).toBeNull()
    expect(new TextDecoder().decode(hwpxVerifyRequest(encodeVerifyPictures(before, r.file)))).toBe('ok')
  })

  test('the fresh worker refuses a file whose manifest or parts changed more than the pictures', () => {
    const before = employmentForm({ cache: true })
    const r = editHwpx(before, [SEAL_OVER], pictures([SEAL_OVER]))
    const entries = readZip(r.file)
    const tamper = (name: string, f: (s: string) => string) => writeZip(entries.map((e) => (e.name === name ? { name: e.name, data: new TextEncoder().encode(f(new TextDecoder().decode(e.data))) } : e)))
    expect(() => hwpxVerifyRequest(encodeVerifyPictures(before, tamper('Contents/content.hpf', (s) => s.replace('</opf:manifest>', '<opf:item id="x" href="settings.xml" media-type="application/xml"/></opf:manifest>'))))).toThrow(/content\.hpf changed more/)
    expect(() => hwpxVerifyRequest(encodeVerifyPictures(before, writeZip(entries.map((e) => (e.name === 'BinData/image2.png' ? { name: e.name, data: Buffer.concat([Buffer.from(e.data), Buffer.from('more')]) } : e)))))).toThrow(/not a clean png/)
  })
})

describe('.hwp', () => {
  test('a seal over "(인)" and one in the cell next to 성명: two BinData streams, DocInfo\'s list and count, the gso records; the rest byte for byte', () => {
    const before = hwpEmploymentForm()
    const changes = [SEAL_OVER, SEAL_CELL]
    const r = editHwp(before, changes, pictures(changes))
    expect(r.report.pictures!.map((p) => [p.change, p.part])).toEqual([[0, 'BinData/BIN0001.png'], [1, 'BinData/BIN0001.png']])
    const a = hwpStreams(before), b = hwpStreams(r.file)
    const x = (d: Buffer) => zlib.inflateRawSync(d)
    for (const [n, d] of a) if (!/^(DocInfo|BodyText\/Section0)$/.test(n)) expect(b.get(n)!.equals(d)).toBe(true)
    expect([...b.keys()].filter((k) => !a.has(k)).sort()).toEqual(['BinData/BIN0001.png'])
    expect(x(b.get('BinData/BIN0001.png')!).equals(Buffer.from(SEAL))).toBe(true)
    expect(hwpText(r.file)).toBe(hwpText(before))
    // the label paragraph ends with the control, its layout cache kept; ID_MAPPINGS counts two pictures
    const m = hwpEditModel(r.file)
    expect(m.paras.find((p) => p.text.includes("(인)"))!.header[5]! & (1 << 3)).toBe(1 << 3) // control mask bit 11 (byte 5 bit 3)
    const recs = (d: Buffer) => { const out: { tag: number; data: Buffer }[] = []; for (let i = 0; i < d.length;) { const h = d.readUInt32LE(i); let n = h >>> 20, o = i + 4; if (n === 0xfff) { n = d.readUInt32LE(i + 4); o += 4 } out.push({ tag: h & 0x3ff, data: d.subarray(o, o + n) }); i = o + n } return out }
    const was = recs(x(a.get('DocInfo')!)), now = recs(x(b.get('DocInfo')!))
    expect(now.find((x) => x.tag === 17)!.data.readUInt32LE(0)).toBe(1)
    expect(now.filter((x) => x.tag === 18).map((x) => [x.data.readUInt16LE(2), x.data.subarray(6).toString('utf16le')])).toEqual([[1, 'png']])
    expect(now.length).toBe(was.length + 1)
    // right after ID_MAPPINGS, before the face names and shapes its counts list next
    expect(now.map((r) => r.tag).slice(0, 4)).toEqual([...was.map((r) => r.tag).slice(0, 2), 18, was[2]!.tag])
    expect(hwpPartsMismatch(before, r.file, ['BinData/BIN0001.png'])).toBeNull()
    expect(hwpPartsMismatch(before, r.file)).toMatch(/directory|DocInfo/)
    expect(new TextDecoder().decode(hwpVerifyRequest(encodeVerifyPictures(before, r.file)))).toBe('ok')
  })

  test('the fresh worker refuses a DocInfo that changed more than its picture list', () => {
    const before = hwpEmploymentForm()
    const r = editHwp(before, [SEAL_OVER], pictures([SEAL_OVER]))
    const c = readCfb(r.file)
    const raw = zlib.inflateRawSync(c.streams.get('DocInfo')!.data)
    const changed = Buffer.from(raw); changed[changed.length - 1] ^= 1
    const bad = writeCfb(c, new Map([['DocInfo', new Uint8Array(zlib.deflateRawSync(changed))]]))
    expect(() => hwpVerifyRequest(encodeVerifyPictures(before, bad))).toThrow(/DocInfo changed more/)
  })

  test('refused: at and cell together, a label that is not in the document; a label drawn twice is placed, not refused', () => {
    const before = hwpEmploymentForm()
    const twice: HwpLayout = { pages: [{ ...EMPLOYMENT.pages[0]!, lines: [...EMPLOYMENT.pages[0]!.lines, { ...EMPLOYMENT.pages[0]!.lines[2]!, para: 'x' }] }] }
    expect(editHwp(before, [SEAL_OVER], { layout: twice, images: new Map([[0, clean()]]) }).report.pictures).toHaveLength(1)
    const both = { ...SEAL_OVER, cell: { next_to: '성명' } } as HwpChange
    expect(() => editHwp(before, [both], pictures([both]))).toThrow(/give one of at/)
    expect(() => editHwp(before, [{ image: 'x.png', at: '없는 글자' }], pictures([{ image: 'x.png', at: '없는 글자' }]))).toThrow(/is not in the document/)
  })
})

/** real code a comment-stripping check took for an empty script (review of #450) */
const ATTACKS = ['/* // */ globalThis.PWN=1; /*\n*/', '// x globalThis.PWN=2;']

describe('placing and checking, more cases', () => {
  const two = { ...EMPLOYMENT, pages: [{ ...EMPLOYMENT.pages[0]!, lines: [{ ...EMPLOYMENT.pages[0]!.lines[2]!, text: '갑 김가나 (인) 을 이다라 (인)', runs: [{ x: 200, w: 300, text: '갑 김가나 (인) 을 이다라 (인)' }] }] }] }
  const twoSeals: HwpChange[] = [{ image: 's.png', at: '(인)', occurrence: 1 }, { image: 's.png', at: '(인)', occurrence: 2 }]

  test('two seals in one paragraph: both controls and records go in', () => {
    const doc = hwpDoc([Buffer.concat([para([[0, sectionDef()]]), para('갑 김가나 (인) 을 이다라 (인)', { last: true })])])
    const r = editHwp(doc, twoSeals, { layout: two, images: new Map([[0, clean()], [1, clean()]]) })
    expect(new Set(r.report.pictures!.map((p) => p.part)).size).toBe(2)
    expect(sectionRecords(r.file).filter((x) => x.tag === 85)).toHaveLength(2)
    expect(hwpText(r.file)).toBe(hwpText(doc))
  })

  test('a document that already has a picture: the id goes on, its storage is reused, the count follows', () => {
    const before = hwpEmploymentForm({ pictures: [SEAL] })
    const r = editHwp(before, [SEAL_OVER], pictures([SEAL_OVER]))
    expect(r.report.pictures![0]!.part).toBe('BinData/BIN0002.png')
    const c = readCfb(r.file)
    expect(c.entries.filter((e) => e.type === 1 && e.path === 'BinData')).toHaveLength(1)
    const di = zlib.inflateRawSync(c.streams.get('DocInfo')!.data)
    let count = -1
    for (let i = 0; i < di.length;) { const h = di.readUInt32LE(i); const n = h >>> 20; if ((h & 0x3ff) === 17) count = di.readUInt32LE(i + 4); i += 4 + n }
    expect(count).toBe(2)
    expect(sectionRecords(r.file).find((x) => x.tag === 85)!.data.readUInt16LE(71)).toBe(2)
    expect(new TextDecoder().decode(hwpVerifyRequest(encodeVerifyPictures(before, r.file)))).toBe('ok')
  })

  test('the fresh worker refuses a new picture that shows an old entry (.hwp) or part (.hwpx)', () => {
    const before = hwpEmploymentForm({ pictures: [SEAL] })
    const r = editHwp(before, [SEAL_OVER], pictures([SEAL_OVER]))
    const c = readCfb(r.file)
    const raw = Buffer.from(zlib.inflateRawSync(c.streams.get('BodyText/Section0')!.data))
    for (let i = 0; i < raw.length;) { const h = raw.readUInt32LE(i); const n = h >>> 20; if ((h & 0x3ff) === 85) raw.writeUInt16LE(1, i + 4 + 71); i += 4 + n }
    const bad = writeCfb(c, new Map([['BodyText/Section0', new Uint8Array(zlib.deflateRawSync(raw))]]))
    expect(() => hwpVerifyRequest(encodeVerifyPictures(before, bad))).toThrow(/does not show a new picture entry/)
    const x0 = employmentForm({ cache: true })
    const x = editHwpx(x0, [SEAL_OVER], pictures([SEAL_OVER]))
    const entries = readZip(x.file)
    const tampered = writeZip(entries.map((e) => (e.name === 'Contents/section0.xml' ? { name: e.name, data: new TextEncoder().encode(new TextDecoder().decode(e.data).replace('binaryItemIDRef="image2"', 'binaryItemIDRef="image1"')) } : e)))
    expect(() => hwpxVerifyRequest(encodeVerifyPictures(x0, tampered))).toThrow(/does not show a new picture part/)
  })

  test('no layout stored by Hangul: the picture is placed from its paragraph; with one, from the paper', () => {
    const bare = hwpDoc([Buffer.concat([para([[0, sectionDef()]], { lines: 0 }), para('대표이사 김가나 (인)', { lines: 0, last: true })])])
    const layout: HwpLayout = { pages: [page([{ text: '대표이사 김가나 (인)', y: 400 }], [], [{ para: 0 }, { para: 1 }])] }
    layout.pages[0]!.lines[0]!.para = '1:1'
    const none = editHwp(bare, [SEAL_OVER], { layout, images: new Map([[0, clean()]]) })
    expect(none.report.pictures![0]!.fromParagraph).toBe(true)
    const gso = sectionRecords(none.file).find((x) => x.tag === 71 && x.data.toString('latin1', 0, 4) === ' osg')!
    expect((gso.data.readUInt32LE(4) >>> 3) & 3).toBe(2) // vertical from the paragraph
    expect(gso.data.readInt32LE(8)).toBeLessThan(0) // a seal taller than its line starts above it
    const paper = editHwp(hwpEmploymentForm(), [SEAL_OVER], pictures([SEAL_OVER]))
    expect(paper.report.pictures![0]!.fromParagraph).toBeUndefined()
  })

  const gsos = (b: Uint8Array) => sectionRecords(b).filter((x) => x.tag === 71 && x.data.toString('latin1', 0, 4) === ' osg')
  test('a place in a table of a stored-layout document: anchored in a plain body paragraph, in front of the table', () => {
    const r = editHwp(hwpEmploymentForm(), [SEAL_CELL], { layout: { pages: [{ ...EMPLOYMENT.pages[0]!, starts: [{ para: 1, table: false, preview: '재직' }, { para: 2, table: true, preview: '' }] }] }, images: new Map([[0, clean()]]) })
    const g = gsos(r.file)[0]!
    expect(g.level).toBe(1) // a body paragraph's control, not a cell's
    expect((g.data.readUInt32LE(4) >>> 21) & 7).toBe(3) // in front: a filled cell would hide what is behind the text
    expect((g.data.readUInt32LE(4) >>> 3) & 3).toBe(0) // from the paper
  })

  // a made-up 주주명부: the page is one table placed as a character, in the paragraph that also holds the section setting;
  // the representative's line with ㊞ in its last, merged cell (no real company or person)
  const ledgerRows = (lines?: number) => {
    const cell = (text: string, width: number) => ({ text, width, height: 2000, paras: para(text, { level: 2, paraShape: 2, last: true, lines }) })
    return [
      [cell('성명', 8000), cell('주소', 16000), cell('주식수', 8000), cell('지분율', 8000)],
      [cell('가나다', 8000), cell('서울시 테스트구 1', 16000), cell('6,000', 8000), cell('60%', 8000)],
      [{ width: 40000, colSpan: 4, height: 6000, nParas: 3, paras: Buffer.concat([
        para('위 주주명부는 사실과 다름없음을 확인합니다.', { level: 2, paraShape: 2, lines }),
        para('주식회사 가나다테스트', { level: 2, paraShape: 2, lines }),
        para('대표이사 홍 길 동 ㊞', { level: 2, paraShape: 2, last: true, lines }),
      ]) }],
    ]
  }
  const ledger = (o: { lines?: number; tableLines?: number } = {}) => writeCfb(readCfb(hwpDoc([table(ledgerRows(o.lines), { lead: sectionDef(), inline: true, lines: o.tableLines ?? o.lines })])))
  /** the ledger as drawn: the merged cell and its three lines */
  const ledgerLayout = (starts: { para: number; table?: boolean }[], continued: number[] = []): HwpLayout => {
    const pg = page([
      { text: '위 주주명부는 사실과 다름없음을 확인합니다.', x: 124, y: 225, cell: 0 },
      { text: '주식회사 가나다테스트', x: 124, y: 246, cell: 0 },
      { text: '대표이사 홍 길 동 ㊞', x: 124, y: 268, cell: 0 },
    ], [{ table: 1, row: 2, col: 0, x: 117, y: 213, w: 533, h: 80 }], starts)
    pg.lines.forEach((l) => { l.w = 520; l.para = `9:${l.para.split(':')[1]}` })
    pg.lines[2]!.runs = [{ x: 124, w: 120, text: '대표이사 홍 길 동 ㊞' }]
    pg.continued = continued
    return { pages: [pg] }
  }
  const STAMP: HwpChange = { image: 's.png', at: '㊞' }
  const ctrlIds = (b: Uint8Array) => sectionRecords(b).filter((x) => x.tag === 71 && x.level === 1).map((x) => x.data.toString('latin1', 0, 4))

  test('a page that is one table: the picture goes in the paragraph holding the table, right before the table, from the paper', () => {
    const doc = ledger({ tableLines: 4 })
    const r = editHwp(doc, [STAMP], { layout: ledgerLayout([{ para: 0, table: true }]), images: new Map([[0, clean()]]) })
    const g = gsos(r.file)[0]!
    expect(g.level).toBe(1) // the body paragraph's control, not a cell's
    expect((g.data.readUInt32LE(4) >>> 3) & 3).toBe(0) // from the paper
    expect((g.data.readUInt32LE(4) >>> 8) & 3).toBe(0)
    // the controls' records in the order of their characters: section, columns, the picture, then the table
    expect(ctrlIds(r.file)).toEqual(['dces', 'dloc', ' osg', ' lbt'])
    const text = sectionRecords(r.file).find((x) => x.tag === 67 && x.level === 1)!.data
    const codes = Array.from({ length: text.length / 2 }, (_, k) => text.readUInt16LE(k * 2))
    expect([codes[16], codes[24]]).toEqual([11, 11])
    expect([text.toString('latin1', 34, 38), text.toString('latin1', 50, 54)]).toEqual([' osg', ' lbt'])
    // the layout cache's lines: one that started after the table's place (WCHAR 16) starts 8 WCHARs later, the others stay
    const starts = (b: Uint8Array) => { const d = sectionRecords(b).find((x) => x.tag === 69 && x.level === 1)!.data; return Array.from({ length: d.length / 36 }, (_, k) => d.readUInt32LE(k * 36)) }
    expect(starts(doc)).toEqual([0, 6, 12, 18])
    expect(starts(r.file)).toEqual([0, 6, 12, 26])
    const note = r.report.pictures![0]!
    expect([note.page, note.where.includes('row 3, column 1, over'), note.where.includes('kept inside'), note.fromParagraph]).toEqual([1, true, false, undefined])
    expect(hwpText(r.file)).toBe(hwpText(doc))
    expect(new TextDecoder().decode(hwpVerifyRequest(encodeVerifyPictures(doc, r.file)))).toBe('ok')
  })

  test('a .hwpx page that is one table: the picture goes right before the table in its run, and that paragraph\'s layout cache goes', () => {
    const rows = [[{ text: '성명', width: 8000 }, { text: '대표이사 홍 길 동 ㊞', width: 32000 }]]
    const doc = hwpxDoc([''], { firstPara: `<hp:p id="0" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0">${defaultSecPrXml()}<hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl></hp:run>${hwpxTable(rows).match(/<hp:run[\s\S]*<\/hp:run>/)![0]}<hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="42520" flags="393216"/></hp:linesegarray></hp:p>` })
    const lay: HwpLayout = { pages: [page([{ text: '성명', x: 124, y: 200, cell: 0 }, { text: '대표이사 홍 길 동 ㊞', x: 230, y: 200, cell: 1 }], [{ table: 1, row: 0, col: 0, x: 117, y: 198, w: 107, h: 32 }, { table: 1, row: 0, col: 1, x: 224, y: 198, w: 427, h: 32 }], [{ para: 0, table: true }])] }
    lay.pages[0]!.lines.forEach((l, k) => { l.para = `${k + 1}:0` })
    const r = editHwpx(doc, [STAMP], { layout: lay, images: new Map([[0, clean()]]) })
    const xml = new TextDecoder().decode(readZip(r.file).find((e) => e.name === 'Contents/section0.xml')!.data)
    expect(xml).toMatch(/<hp:pic [^>]*>[\s\S]*?vertRelTo="PAPER" horzRelTo="PAPER"[\s\S]*?<\/hp:pic><hp:tbl /)
    expect(xml).toMatch(/<\/hp:tbl><hp:t\/><\/hp:run><\/hp:p><\/hs:sec>$/) // the body paragraph's layout cache went; the cells' stay
    expect(hwpxText(r.file)).toBe(hwpxText(doc))
  })

  test('a table that goes on from the page before: the picture is in the cell, placed from its paragraph, kept in the cell at its size', () => {
    const doc = ledger()
    // nothing starts on this page: the table (paragraph 0) goes on from the page before
    const r = editHwp(doc, [{ ...STAMP, shift: { x_mm: 0, y_mm: 40 } }], { layout: ledgerLayout([], [0]), images: new Map([[0, clean()]]) })
    const g = gsos(r.file)[0]!
    expect(g.level).toBeGreaterThan(1)
    const attr = g.data.readUInt32LE(4)
    expect([(attr >>> 3) & 3, (attr >>> 8) & 3]).toEqual([2, 3]) // vertically and horizontally from the paragraph
    // kept in the cell (Hangul places it from its paragraph, on this page, only so; else from the table's first page)
    expect((attr >>> 13) & 1).toBe(1)
    const p = r.report.pictures![0]!
    expect(p.fromParagraph).toBe(true)
    expect(p.unverified).toBeUndefined()
    // the seal's 15 mm (it was made as small as the row: 3.5 mm in Hancom Docs)
    expect([p.widthMm, p.heightMm]).toEqual([15, 15])
    // moved 40 mm down, it cannot go below the cell, and it is taller than the room below its paragraph (268..293 px):
    // at the paragraph's top, and the row grows
    expect(p.where).toContain('kept inside its table cell')
    expect(p.where).toContain('the row grows')
    const px = (mm: number) => (mm * 96) / 25.4
    expect(Math.abs(px(p.yMm) - 268)).toBeLessThan(0.2)
    // the offsets are from the label's paragraph: its line at x 124, y 268 px
    expect(Math.abs(g.data.readInt32LE(12) - (Math.round(px(p.xMm) * 75) - 124 * 75))).toBeLessThan(10)
    expect(g.data.readInt32LE(8)).toBe(0)
  })

  test('a table that goes on from the page before, its cell split across the break: the picture goes in a paragraph that starts on this page', () => {
    const doc = ledger()
    const layout = ledgerLayout([], [0])
    // the page before: the same cell (row 3, column 1) of its last table with the merged cell's first two paragraphs
    const before = page([{ text: '위 주주명부는 사실과 다름없음을 확인합니다.', x: 124, y: 1000, cell: 0 }, { text: '주식회사', x: 124, y: 1021, cell: 0 }], [{ table: 1, row: 2, col: 0, x: 117, y: 990, w: 533, h: 60 }], [{ para: 0, table: true }])
    before.lines.forEach((l) => { l.para = `4:${l.para.split(':')[1]}` })
    // this page: the second paragraph goes on (its second line), the third starts here
    const pg = layout.pages[0]!
    pg.lines.splice(0, 1)
    pg.lines[0]!.text = pg.lines[0]!.runs[0]!.text = '가나다테스트'
    layout.pages = [before, pg]
    const r = editHwp(doc, [{ image: 's.png', at: '가나다테스트' }], { layout, images: new Map([[0, clean()]]) })
    const p = r.report.pictures![0]!
    // in the third paragraph, from its first line (y 268 px): its top
    expect(p.page).toBe(2)
    const px = (mm: number) => (mm * 96) / 25.4
    expect(Math.abs(px(p.yMm) - 268)).toBeLessThan(0.2)
    const recs = sectionRecords(r.file)
    const k = recs.findIndex((x) => x.tag === 71 && x.data.toString('latin1', 0, 4) === ' osg')
    // the paragraph before the picture's records is the third one: its text record reads 대표이사
    const text = recs.slice(0, k).reverse().find((x) => x.tag === 67)!.data.toString('utf16le')
    expect(text).toContain('대표이사')
    // when no paragraph of that cell starts on the page: refused, with what to give instead
    const third = ledgerLayout([], [0]).pages[0]!
    before.lines.push({ ...before.lines[1]!, text: '대표이사', runs: [{ x: 124, w: 50, text: '대표이사' }], para: '4:2', y: 1042 })
    expect(() => editHwp(doc, [{ image: 's.png', at: '가나다테스트' }], { layout: { pages: [before, { ...third, lines: [pg.lines[0]!, ...third.lines.slice(2)] }] }, images: new Map([[0, clean()]]) })).toThrow(/no paragraph of the cell .* starts on page 2/)
  })

  // the owner's case (2026-12-21): a seal next to "대표이사 … ㊞" on a page that is one table was drawn at the table's
  // corner by the preview, while the note said it was at ㊞, and moving it changed nothing
  test.skipIf(!fs.existsSync(localHwpAssets().bin))('with the pinned renderer: the seal is drawn where the note says, at ㊞, and no text moves (.hwp with and without a stored layout, .hwpx)', async () => {
    const engine = new NativeHwpEngine()
    const px = (mm: number) => (mm * 96) / 25.4
    const hwpxLedger = () => {
      const cell = (text: string, width: number) => ({ text, width })
      const sec = `<hp:run charPrIDRef="0">${defaultSecPrXml()}<hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl></hp:run>`
      const t = hwpxTable([[cell('성명', 8000), cell('주소', 24000), cell('주식수', 8000)], [cell('가나다', 8000), cell('서울시 테스트구 1', 24000), cell('6,000', 8000)], [{ text: '대표이사 홍 길 동 ㊞', width: 40000, colSpan: 3, height: 6000 }]])
      return hwpxDoc([''], { firstPara: t.replace(/^(<hp:p [^>]*>)/, `$1${sec}`) })
    }
    for (const [ext, doc] of [['hwp', ledger()], ['hwp', ledger({ lines: 0 })], ['hwpx', hwpxLedger()]] as const) {
      const before = Buffer.from(doc)
      const layout = await engine.layout(before, ext)
      const line = layout.pages[0]!.lines.find((l) => l.text.endsWith('㊞'))!
      const r = ext === 'hwp' ? editHwp(doc, [STAMP], { layout, images: new Map([[0, clean()]]) }) : editHwpx(doc, [STAMP], { layout, images: new Map([[0, clean()]]) })
      const note = r.report.pictures![0]!
      expect(note.where.includes('kept inside')).toBe(false)
      const again = await engine.layout(Buffer.from(r.file), ext)
      const drawn = again.pages[0]!.images![0]!
      // drawn where the note says (within 1 px), its centre on the ㊞ (the last character of the line)
      expect(Math.abs(drawn.x - px(note.xMm))).toBeLessThan(1)
      expect(Math.abs(drawn.y - px(note.yMm))).toBeLessThan(1)
      const end = line.runs.at(-1)!
      expect(Math.abs(drawn.x + drawn.w / 2 - (end.x + end.w - line.h / 2))).toBeLessThan(line.h)
      expect(Math.abs(drawn.y + drawn.h / 2 - (line.y + line.h / 2))).toBeLessThan(2)
      const text = (l: HwpLayout) => l.pages[0]!.lines.filter((x) => x.text).map((x) => [x.text, x.x, x.y])
      expect(text(again)).toEqual(text(layout))
    }
  }, 60_000)

  // the cell case in Hancom Docs (2026-12-21): a seal for ㊞ on a page the table goes on to was drawn 3.5 mm wide at the
  // table's top, on its first page. Here a table runs over three pages and ㊞ is in a cell on page 2 or 3, where no body
  // paragraph starts: the seal is in the cell's paragraph, kept in the cell, at its size, drawn on that page at ㊞
  test.skipIf(!fs.existsSync(localHwpAssets().bin))('with the pinned renderer: a seal in a table that goes on from the page before is drawn on that page at ㊞, at its size', async () => {
    const engine = new NativeHwpEngine()
    const px = (mm: number) => (mm * 96) / 25.4
    const hwpxLong = () => {
      const cell = (text: string, width: number) => ({ text, width })
      const rows: Parameters<typeof hwpxTable>[0] = [[cell('성명', 8000), cell('주소', 24000), cell('주식수', 8000)]]
      for (let r = 1; r <= 110; r++) {
        rows.push([cell(`가나다${r}`, 8000), cell(`서울시 테스트구 ${r}`, 24000), cell(`${r},000`, 8000)])
        if (r === 60) rows.push([{ text: '대표이사 홍 길 동 ㊞', width: 40000, colSpan: 3 }])
      }
      const sec = `<hp:run charPrIDRef="0">${defaultSecPrXml()}<hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl></hp:run>`
      return hwpxDoc([''], { firstPara: hwpxTable(rows, { treatAsChar: false }).replace(/^(<hp:p [^>]*>)/, `$1${sec}`) })
    }
    // .hwpx only: this test kit's .hwp tables do not split across pages in the renderer (the .hwp writer's bits are checked
    // above, and the .hwp case was checked in Hancom Docs on a file Hancom saved)
    const ext = 'hwpx', doc = hwpxLong()
    const layout = await engine.layout(Buffer.from(doc), ext)
    const at = layout.pages.findIndex((p) => p.lines.some((l) => l.text.endsWith('㊞')))
    const pg = layout.pages[at]!, line = pg.lines.find((l) => l.text.endsWith('㊞'))!
    // the case: a page the table goes on to, where no body paragraph starts
    expect([at > 0, pg.starts.length, pg.continued]).toEqual([true, 0, [0]])
    const r = editHwpx(doc, [STAMP], { layout, images: new Map([[0, clean()]]) })
    const note = r.report.pictures![0]!
    expect([note.page, note.widthMm, note.heightMm, note.where.includes('kept inside its table cell')]).toEqual([at + 1, 15, 15, true])
    const xml = new TextDecoder().decode(readZip(r.file).find((e) => e.name === 'Contents/section0.xml')!.data)
    expect(xml).toMatch(/㊞<\/hp:t><hp:pic [\s\S]*?flowWithText="1"[\s\S]*?vertRelTo="PARA" horzRelTo="PARA"/)
    const again = await engine.layout(Buffer.from(r.file), ext)
    // drawn on that page only, at its size, its centre over ㊞ across, within the row that grew to hold it
    expect(again.pages.map((p) => p.images?.length ?? 0)).toEqual(layout.pages.map((_, k) => (k === at ? 1 : 0)))
    const drawn = again.pages[at]!.images![0]!
    expect(Math.abs(drawn.w - px(15))).toBeLessThan(1)
    const end = line.runs.at(-1)!
    expect(Math.abs(drawn.x + drawn.w / 2 - (end.x + end.w - line.h / 2))).toBeLessThan(line.h)
    const row = again.pages[at]!.lines.find((l) => l.text.endsWith('㊞'))!
    const cell = again.pages[at]!.cells[row.cell]!
    expect(drawn.y).toBeGreaterThanOrEqual(cell.y)
    expect(drawn.y).toBeLessThan(cell.y + cell.h)
    expect(drawn.y - row.y).toBeLessThan(row.h + 1)
  }, 60_000)

  test('a picture kept in a cell keeps its size, is made narrower only to the paragraph\'s width, and is never above its paragraph', () => {
    // a seal 57 px over a row 17 px high: its size stays, at the paragraph's top, the row grows
    const spot: PictureSpot = { page: 0, box: { x: 100 * 75, y: 100 * 75, w: 57 * 75, h: 57 * 75 } }
    expect(inCell(spot, { x: 90, y: 110, w: 200, h: 17 }, { x: 97, y: 112, w: 186 })).toBe(true)
    expect(spot).toMatchObject({ box: { x: 100 * 75, y: 112 * 75, w: 57 * 75, h: 57 * 75 }, fromParaX: 3 * 75, fromPara: 0, inCell: true })
    // one that fits stays where it was asked, inside the cell
    const low: PictureSpot = { page: 0, box: { x: 100 * 75, y: 130 * 75, w: 20 * 75, h: 20 * 75 } }
    expect(inCell(low, { x: 90, y: 110, w: 200, h: 80 }, { x: 97, y: 112, w: 186 })).toBe(false)
    expect(low).toMatchObject({ box: { y: 130 * 75 }, fromPara: 18 * 75 })
    // and is moved up into it when asked below it
    const below: PictureSpot = { page: 0, box: { x: 100 * 75, y: 300 * 75, w: 20 * 75, h: 20 * 75 } }
    expect(inCell(below, { x: 90, y: 110, w: 200, h: 80 }, { x: 97, y: 112, w: 186 })).toBe(false)
    expect(below.box.y + below.box.h).toBe(190 * 75 - 141)
    // wider than the paragraph: as wide as it, its shape kept, about its centre
    const wide: PictureSpot = { page: 0, box: { x: 50 * 75, y: 112 * 75, w: 300 * 75, h: 150 * 75 } }
    inCell(wide, { x: 90, y: 110, w: 200, h: 17 }, { x: 97, y: 112, w: 186 })
    expect(wide.box).toMatchObject({ x: 97 * 75, w: 186 * 75, h: 93 * 75 })
  })

  test('Hangul\'s empty script template passes, with a handler per check box; a statement in a handler does not', () => {
    const empty = 'function OnDocument_New()\r\n{\r\n\t//todo : \r\n}\r\nfunction OnCheckBox1_Click()\r\n{\r\n\t//todo : \r\n}\r\n'
    const head = 'var Documents = XHwpDocuments;var Document = Documents.Active_XHwpDocument;'
    expect(emptyScript(head, empty)).toBe(true)
    expect(emptyScript(head, 'function OnDocument_New(){ Run("x") }')).toBe(false)
    expect(emptyScript(head + 'Run();', empty)).toBe(false)
    expect(emptyScript(head, 'function a(){}b()')).toBe(false)
    for (const code of ATTACKS) {
      expect(emptyScript(head, code)).toBe(false)
      expect(emptyScript(code, empty)).toBe(false)
      const inHwp = hwpEmploymentForm({ extra: { 'Scripts/DefaultJScript': zlib.deflateRawSync(defaultScript(code)) } })
      expect(() => editHwp(inHwp, [{ find: '{{대표자}}', replace: '김예시' }])).toThrow(/scripts/)
      const part = (t: string) => new Uint8Array(Buffer.from(t, 'utf16le'))
      const inHwpx = hwpxDoc([hwpxPara('본문')], { extra: { 'Scripts/headerScripts': part(head), 'Scripts/sourceScripts': part(code) } })
      expect(() => editHwpx(inHwpx, [{ find: '본문', replace: '바뀐 글' }])).toThrow(/scripts/)
    }
  })
})

describe('the container and the request', () => {
  test('a stream added to a compound file hangs from one empty pointer; the read-back allows exactly it', () => {
    const before = hwpEmploymentForm()
    const c = readCfb(before)
    const out = writeCfb(withStreams(c, new Map([['BinData/BIN0001.png', SEAL]])))
    const again = readCfb(out)
    expect(Buffer.from(again.streams.get('BinData/BIN0001.png')!.data).equals(Buffer.from(SEAL))).toBe(true)
    expect(cfbMismatch(c, again, () => false, (p) => p === 'BinData' || p === 'BinData/BIN0001.png')).toBeNull()
    expect(cfbMismatch(c, again, () => false)).toMatch(/does not add/)
    expect(() => withStreams(c, new Map([['FileHeader', SEAL]]))).toThrow(/cannot add/)
  })

  test('the worker request carries the layout and each image change\'s picture; the worker reads them again', () => {
    const changes: HwpChange[] = [{ find: 'a', replace: 'b' }, SEAL_OVER]
    const req = decodeHwpEditRequest(encodeHwpEditRequest(changes, new Uint8Array([1, 2, 3]), { layout: EMPLOYMENT, images: [{ changes: [1], bytes: SEAL }] }))
    expect([...req.doc]).toEqual([1, 2, 3])
    expect(req.images.get(1)!.length).toBe(SEAL.length)
    const pi = pictureInput(req, '.hwp')!
    expect(pi.images.get(1)!.kind).toBe('png')
    expect(() => pictureInput({ ...req, images: new Map() }, '.hwp')).toThrow(/damaged request/)
    expect(() => pictureInput({ ...req, layout: { pages: [{ w: 'x' }] } }, '.hwp')).toThrow(/damaged request/)
    expect(decodeHwpEditRequest(encodeHwpEditRequest([{ find: 'a', replace: 'b' }], new Uint8Array([9]))).images.size).toBe(0)
  })
})

// ---------------------------------------------------------------- with the pinned renderer: before and after
const RHWP = fs.existsSync(localHwpAssets().bin)
if (!RHWP) test('HWP Preview renderer not in this checkout: placement rendering skipped', () => { console.log(`skipped: no ${localHwpAssets().bin}`) })
else describe('laid out, stamped and drawn by the pinned renderer', () => {
  const engine = new NativeHwpEngine()
  /** the rows of pixels that differ (any channel by more than 40) */
  const diffRows = (a: Buffer, b: Buffer) => {
    const pa = decodePng(a), pb = decodePng(b)
    const rows: number[] = []
    for (let y = 0; y < pa.h; y++) for (let x = 0; x < pa.w; x++) { const o = (y * pa.w + x) * 4; if ([0, 1, 2].some((k) => Math.abs(pa.d[o + k]! - pb.d[o + k]!) > 40)) { rows.push(y); break } }
    return rows
  }
  for (const ext of ['hwp', 'hwpx'] as const) test(`.${ext}: the seal lands on "(인)" and the signature in the 서명 cell, nothing else moves`, async () => {
    const before = fs.readFileSync(path.join(FIX, `sign-form.${ext}`))
    const layout = await engine.layout(before, ext)
    const changes: HwpChange[] = [{ image: 'seal.png', at: '(인)' }, { image: 'seal.png', cell: { next_to: '서명' } }]
    const images = new Map([[0, clean()], [1, clean()]])
    const r = ext === 'hwp' ? editHwp(new Uint8Array(before), changes, { layout, images }) : editHwpx(new Uint8Array(before), changes, { layout, images })
    const [seal, sign] = r.report.pictures!
    // "(인)" is drawn at about x 248-268, y 388-401 px; the empty 서명 cell at x 285-677, y 427-444 px (96 dpi)
    const px = (mm: number) => (mm * 96) / 25.4
    expect(Math.abs(px(seal!.xMm + seal!.widthMm / 2) - 258)).toBeLessThan(8)
    expect(Math.abs(px(seal!.yMm + seal!.heightMm / 2) - 395)).toBeLessThan(4)
    expect(Math.abs(px(sign!.xMm + sign!.widthMm / 2) - 481)).toBeLessThan(4)
    expect(Math.abs(px(sign!.yMm + sign!.heightMm / 2) - 435)).toBeLessThan(4)
    const a = await engine.render(before, ext, 1), b = await engine.render(Buffer.from(r.file), ext, 1)
    expect([a.meta.width, a.meta.height]).toEqual([b.meta.width, b.meta.height])
    const rows = diffRows(a.bytes, b.bytes)
    const top = Math.floor(px(Math.min(seal!.yMm, sign!.yMm))) - 1, bottom = Math.ceil(px(Math.max(seal!.yMm + seal!.heightMm, sign!.yMm + sign!.heightMm))) + 1
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter((y) => y < top || y > bottom)).toEqual([])
    // the new file is laid out again with the same text where it was (an empty paragraph that now holds a picture has
    // no empty text line in the render tree: nothing is drawn either way)
    const again = await engine.layout(Buffer.from(r.file), ext)
    const text = (l: HwpLayout) => l.pages[0]!.lines.filter((x) => x.text).map((x) => [x.text, x.y])
    expect(text(again)).toEqual(text(layout))
  }, 60_000)
})

/** RGBA pixels of a PNG the renderer drew (8-bit, colour type 2 or 6, no interlace) */
function decodePng(b: Buffer): { w: number; h: number; d: Uint8Array } {
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20), type = b[25]!
  const ch = type === 6 ? 4 : 3
  const idat: Buffer[] = []
  for (let p = 8; p < b.length;) { const n = b.readUInt32BE(p); const t = b.toString('ascii', p + 4, p + 8); if (t === 'IDAT') idat.push(b.subarray(p + 8, p + 8 + n)); p += 12 + n }
  const raw = zlib.inflateSync(Buffer.concat(idat))
  const out = new Uint8Array(w * h * 4), stride = w * ch
  let prev = new Uint8Array(stride)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!, line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), cur = new Uint8Array(stride)
    for (let x = 0; x < stride; x++) {
      const left = x >= ch ? cur[x - ch]! : 0, up = prev[x]!, ul = x >= ch ? prev[x - ch]! : 0
      const pa = Math.abs(up - ul), pb = Math.abs(left - ul), pc = Math.abs(left + up - 2 * ul)
      const pred = f === 0 ? 0 : f === 1 ? left : f === 2 ? up : f === 3 ? (left + up) >> 1 : pa <= pb && pa <= pc ? left : pb <= pc ? up : ul
      cur[x] = (line[x]! + pred) & 0xff
    }
    for (let x = 0; x < w; x++) for (let k = 0; k < 4; k++) out[(y * w + x) * 4 + k] = k < ch ? cur[x * ch + k]! : 255
    prev = cur
  }
  return { w, h, d: out }
}
