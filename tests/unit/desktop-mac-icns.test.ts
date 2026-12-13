// The Mac app's icon file (desktop/build-resources/icon.icns, packed by Apple's iconutil in
// editions/trina/branding/logo/make.py). electron-builder's own converter once wrote PNG data into the 16 and 32 px
// entries icp4/icp5, which macOS reads as old 24-bit RGB: System Settings › Privacy & Security showed a colourful
// striped square instead of the logo (2026-12-13). This decodes every entry the way macOS would and compares it with
// the 1024 px picture scaled down, so a wrong type, a wrong encoding or a wrong size fails here, not on someone's Mac.
import { expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import builder from '../../desktop/electron-builder.config'
import { decodePng, type Rgba } from '../../server/src/artifacts/engine/png'

const root = path.resolve(import.meta.dir, '../..')
const ICNS = path.join(root, 'desktop/build-resources/icon.icns')

/** every entry iconutil writes for a full .iconset, and its size in pixels. ic04/ic05 are ARGB (RLE), the rest PNG. */
const ENTRIES: Record<string, { px: number; format: 'argb' | 'png' }> = {
  ic04: { px: 16, format: 'argb' }, ic05: { px: 32, format: 'argb' }, ic11: { px: 32, format: 'png' },
  ic12: { px: 64, format: 'png' }, ic07: { px: 128, format: 'png' }, ic13: { px: 256, format: 'png' },
  ic08: { px: 256, format: 'png' }, ic14: { px: 512, format: 'png' }, ic09: { px: 512, format: 'png' },
  ic10: { px: 1024, format: 'png' },
}

function entries(file: Buffer) {
  expect(file.subarray(0, 4).toString('latin1')).toBe('icns')
  expect(file.readUInt32BE(4)).toBe(file.length)
  const out: { type: string; body: Buffer }[] = []
  for (let at = 8; at < file.length;) {
    const type = file.subarray(at, at + 4).toString('latin1'), len = file.readUInt32BE(at + 4)
    expect(len).toBeGreaterThan(8)
    out.push({ type, body: file.subarray(at + 8, at + len) })
    at += len
  }
  return out
}

/** ic04/ic05: "ARGB", then the A, R, G and B planes one after the other, each in the icns run-length code (a byte
 * n < 0x80 copies the next n + 1 bytes; n >= 0x80 repeats the next byte n - 125 times) */
function decodeArgb(body: Buffer, px: number): Rgba {
  expect(body.subarray(0, 4).toString('latin1')).toBe('ARGB')
  const n = px * px, planes = new Uint8Array(n * 4)
  let at = 4, o = 0
  while (o < planes.length) {
    if (at >= body.length) throw new Error(`ARGB data ends after ${o} of ${planes.length} bytes`)
    const c = body[at++]!
    if (c < 0x80) { for (let i = 0; i <= c; i++) planes[o++] = body[at++]! }
    else { const v = body[at++]!; for (let i = 0; i < c - 125; i++) planes[o++] = v }
  }
  expect(o).toBe(planes.length)
  const data = new Uint8Array(n * 4)
  for (let i = 0; i < n; i++) {
    data[i * 4] = planes[n + i]!; data[i * 4 + 1] = planes[2 * n + i]!; data[i * 4 + 2] = planes[3 * n + i]!; data[i * 4 + 3] = planes[i]!
  }
  return { width: px, height: px, data }
}

/** the picture scaled down to px by averaging (alpha-weighted), as a reference for each entry */
function downscale(src: Rgba, px: number): Float64Array {
  const out = new Float64Array(px * px * 4), k = src.width / px
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    let r = 0, g = 0, b = 0, a = 0
    for (let sy = y * k; sy < (y + 1) * k; sy++) for (let sx = x * k; sx < (x + 1) * k; sx++) {
      const i = (sy * src.width + sx) * 4, al = src.data[i + 3]! / 255
      r += src.data[i]! * al; g += src.data[i + 1]! * al; b += src.data[i + 2]! * al; a += al
    }
    const o = (y * px + x) * 4, cnt = k * k
    out.set([r / cnt, g / cnt, b / cnt, (a / cnt) * 255], o)
  }
  return out
}

/** mean difference per channel (0..255) between an entry and the reference, colours weighted by alpha */
function difference(img: Rgba, ref: Float64Array) {
  let sum = 0
  for (let i = 0; i < img.data.length; i += 4) {
    const al = img.data[i + 3]! / 255
    for (let c = 0; c < 3; c++) sum += Math.abs(img.data[i + c]! * al - ref[i + c]!)
    sum += Math.abs(img.data[i + 3]! - ref[i + 3]!)
  }
  return sum / img.data.length
}

test('electron-builder packs the committed .icns, not one it converts from icon.png', () => {
  expect((builder.mac as { icon?: string }).icon).toBe('build-resources/icon.icns')
  expect(fs.existsSync(ICNS)).toBe(true)
})

test('every entry of the Mac app icon is a type macOS reads, in its format and size, and looks like the logo', () => {
  const list = entries(fs.readFileSync(ICNS))
  const types = list.map((e) => e.type).filter((t) => t !== 'info')
  // no icp4/icp5/icp6 (read as RGB by IconServices), no is32/il32 masks, nothing twice
  expect([...types].sort()).toEqual(Object.keys(ENTRIES).sort())
  const source = decodePng(new Uint8Array(fs.readFileSync(path.join(root, 'desktop/build-resources/icon.png'))))!
  expect([source.width, source.height]).toEqual([1024, 1024])
  for (const { type, body } of list) {
    if (type === 'info') continue
    const { px, format } = ENTRIES[type]!
    const isPng = body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    expect({ type, format: isPng ? 'png' : 'argb' }).toEqual({ type, format })
    const img = isPng ? decodePng(new Uint8Array(body)) : decodeArgb(body, px)
    expect(img, type).not.toBeNull()
    expect({ type, w: img!.width, h: img!.height }).toEqual({ type, w: px, h: px })
    // a scaled render differs from a box average by a little at the edges; noise or a wrong picture by far more
    const diff = difference(img!, downscale(source, px))
    expect({ type, close: diff < 12 }).toEqual({ type, close: true })
  }
})
