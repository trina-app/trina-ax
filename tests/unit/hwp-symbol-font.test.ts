// The HWP preview draws the symbols of Korean forms (㊞ in "대표이사 ○○○ ㊞", ※, ☎, ①, 「」, ℃ …) as glyphs, not as the
// missing-glyph box: the pinned renderer takes them from the second pinned font, Noto Sans CJK KR (resources/hwp/README.md
// "Fonts"). The pinned rhwp and both fonts come from `bun run prepare:hwp`, as for hwp-preview.test.ts.
import { expect, test, setDefaultTimeout } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { localHwpAssets, NativeHwpEngine } from '../../server/src/files/hwp-engine'
import { readZip, writeZip } from '../../server/src/files/zip-write'
import hwpPins from '../../resources/hwp/manifest.json'

setDefaultTimeout(60000)
const REPO = path.join(import.meta.dir, '../..')
const SYMBOLS = ['㊞', '※', '☎', '㉿', '①', '②', '○', '●', '□', '■', '◎', '☞', '「', '『', '【', '℃', '㎡', '㈜', '㉠']
/** An unassigned code point: no font has it (the renderer draws a box on macOS, nothing on Linux). */
const MISSING = '\u0378'
/** Starts every line: Noto Sans KR always draws it. */
const ANCHOR = '가'

/** notice.hwpx with one paragraph per line (the first keeps the section properties). */
function hwpx(lines: string[]): Buffer {
  const src = fs.readFileSync(path.join(REPO, 'tests/fixtures/hwp/notice.hwpx'))
  const entries = readZip(src).map((e) => {
    if (e.name !== 'Contents/section0.xml') return { name: e.name, data: e.data, store: e.name === 'mimetype' }
    const xml = Buffer.from(e.data).toString('utf8')
    const head = xml.slice(0, xml.indexOf('<hp:t>') + '<hp:t>'.length)
    const para = (i: number, t: string) => `<hp:p id="${i}" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0"><hp:t>${t}</hp:t></hp:run></hp:p>`
    return { name: e.name, data: Buffer.from(`${head}${lines[0]}</hp:t></hp:run></hp:p>${lines.slice(1).map((t, i) => para(i + 1, t)).join('')}</hs:sec>`) }
  })
  return Buffer.from(writeZip(entries))
}

/** 8-bit, non-interlaced PNG → a "dark pixel" bitmap. */
function darkPixels(png: Buffer): { width: number; height: number; dark: Uint8Array } {
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20), depth = png[24]!, type = png[25]!, interlace = png[28]!
  if (depth !== 8 || interlace !== 0) throw new Error(`unexpected PNG format ${depth}/${interlace}`)
  const bpp = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[type]
  if (!bpp) throw new Error(`unexpected PNG colour type ${type}`)
  const idat: Buffer[] = []
  for (let p = 8; p < png.length;) {
    const n = png.readUInt32BE(p), kind = png.toString('ascii', p + 4, p + 8)
    if (kind === 'IDAT') idat.push(png.subarray(p + 8, p + 8 + n))
    p += 12 + n
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = width * bpp
  const dark = new Uint8Array(width * height)
  let prev = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!, line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)))
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp]! : 0, b = prev[x]!, c = x >= bpp ? prev[x - bpp]! : 0
      const pr = f === 4 ? (Math.abs(b - c) <= Math.abs(a - c) && Math.abs(b - c) <= Math.abs(a + b - 2 * c) ? a : Math.abs(a - c) <= Math.abs(a + b - 2 * c) ? b : c) : 0
      line[x] = (line[x]! + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pr)) & 255
    }
    for (let x = 0; x < width; x++) {
      const px = line.subarray(x * bpp, x * bpp + bpp)
      const lum = bpp >= 3 ? (px[0]! + px[1]! + px[2]!) / 3 : px[0]!
      const alpha = bpp === 4 ? px[3]! : bpp === 2 ? px[1]! : 255
      dark[y * width + x] = alpha > 128 && lum < 160 ? 1 : 0
    }
    prev = line
  }
  return { width, height, dark }
}

/** The tight box of dark pixels between rows y0 and y1, right of column x0, as a string (equal strings: the same
 * drawing; '' : nothing drawn). */
function inkBetween(img: ReturnType<typeof darkPixels>, y0: number, y1: number, x0 = 0): string {
  let top = Infinity, bottom = -1, left = Infinity, right = -1
  for (let y = Math.max(0, y0); y < Math.min(img.height, y1); y++) for (let x = Math.max(0, x0); x < img.width; x++) if (img.dark[y * img.width + x]) {
    top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x)
  }
  if (bottom < 0) return ''
  const rows: string[] = []
  for (let y = top; y <= bottom; y++) rows.push(Array.from(img.dark.subarray(y * img.width + left, y * img.width + right + 1)).join(''))
  return rows.join('\n')
}

/** The rightmost column with ink between rows y0 and y1. */
function inkRight(img: ReturnType<typeof darkPixels>, y0: number, y1: number): number {
  let right = -1
  for (let y = y0; y < y1; y++) for (let x = 0; x < img.width; x++) if (img.dark[y * img.width + x]) right = Math.max(right, x)
  return right
}

/** Row ranges of the text lines: runs of rows with ink. */
function lineRows(img: ReturnType<typeof darkPixels>): [number, number][] {
  const out: [number, number][] = []
  let start = -1
  for (let y = 0; y <= img.height; y++) {
    const ink = y < img.height && img.dark.subarray(y * img.width, (y + 1) * img.width).some((v) => v)
    if (ink && start < 0) start = y
    if (!ink && start >= 0) { out.push([start, y]); start = -1 }
  }
  return out
}

test('the second pinned font is the one the renderer gets, and it is optional in the pins', () => {
  const cjk = hwpPins.fonts.find((f) => f.file === 'NotoSansCJKkr-Regular.otf') as { family: string; optional?: boolean; url?: string } | undefined
  expect(cjk).toMatchObject({ family: 'Noto Sans CJK KR', optional: true })
  expect(cjk!.url).toMatch(/^https:\/\/raw\.githubusercontent\.com\/notofonts\/noto-cjk\/Sans2\.004\//)
  // the first font stays required: a package without it is refused (server/src/plugins/drivers.ts)
  expect((hwpPins.fonts[0] as { optional?: boolean }).optional).toBeUndefined()
})

/** The symbols an engine draws as it draws a character no font has. That is a box on macOS and nothing on Linux, so
 * it is measured, not assumed: each line starts with a Hangul anchor (always drawn, so the lines can be found), and the
 * first and the last line hold an unassigned code point after it. */
async function boxedSymbols(engine: NativeHwpEngine): Promise<string[]> {
  const ref = darkPixels((await engine.render(hwpx([...SYMBOLS, MISSING, MISSING].map(() => ANCHOR)), 'hwpx', 1)).bytes)
  const lines = lineRows(ref)
  expect(lines).toHaveLength(SYMBOLS.length + 2)
  const anchor = inkBetween(ref, ...lines[0]!)
  for (const l of lines) expect(inkBetween(ref, ...l)).toBe(anchor)
  const after = inkRight(ref, ...lines[0]!) + 2
  const got = darkPixels((await engine.render(hwpx([MISSING, ...SYMBOLS, MISSING].map((c) => ANCHOR + c)), 'hwpx', 1)).bytes)
  const pitch = lines[1]![0] - lines[0]![0]
  const window = (i: number): [number, number] => [lines[i]![0] - Math.floor(pitch / 3), lines[i]![1] + Math.floor(pitch / 3)]
  // both missing-character lines, the first and the last, look the same: the windows line up
  const missing = inkBetween(got, ...window(0), after)
  expect(inkBetween(got, ...window(SYMBOLS.length + 1), after)).toBe(missing)
  return SYMBOLS.filter((_, i) => { const ink = inkBetween(got, ...window(i + 1), after); return ink === '' || ink === missing })
}

test('the pinned renderer draws ㊞ ※ ☎ ① 「 ℃ and the other form symbols as glyphs, not as a missing character', async () => {
  expect(await boxedSymbols(new NativeHwpEngine())).toEqual([])
})

test('a package without the optional font (plugin 1.0.0) still renders, with those symbols missing', async () => {
  const assets = localHwpAssets()
  const engine = new NativeHwpEngine({ ...assets, fonts: ['NotoSansKR-Regular.ttf'] })
  expect(engine.identity).not.toBe(new NativeHwpEngine(assets).identity)
  expect(await boxedSymbols(engine)).toEqual(expect.arrayContaining(['㊞', '※', '☎', '①', '「']))
})
