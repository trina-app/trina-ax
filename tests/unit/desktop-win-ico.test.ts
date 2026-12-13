// The Windows app's icon file (desktop/build-resources/icon.ico, written by editions/trina/branding/logo/make.py): the
// app's program, the installer, the uninstaller and the one-click window's header. electron-builder's own converter
// once made seven PNG entries scaled with a ringing filter (pixels outside the tile at alpha 1..5, white or black),
// which Windows drew as a dark ring and coloured specks around the tile at Explorer's small sizes (owner, 2026-12-13,
// 0.50.0 installer). This decodes every entry the way Windows does and compares it with the 1024 px picture scaled down.
import { expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import builder from '../../desktop/electron-builder.config'
import { decodePng, type Rgba } from '../../server/src/artifacts/engine/png'

const root = path.resolve(import.meta.dir, '../..')
const ICO = path.join(root, 'desktop/build-resources/icon.ico')
/** every size Explorer and the taskbar ask for at 100…200 % scale; BMP below 256, PNG at 256 */
const SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]

/** a 32-bit BMP entry (BITMAPINFOHEADER, bottom-up BGRA rows, then the 1-bit AND mask) as Windows draws it: a pixel
 * the mask marks is transparent whatever its colour */
function decodeBmp(body: Buffer, size: number): Rgba {
  expect(body.readUInt32LE(0)).toBe(40)
  expect([body.readInt32LE(4), body.readInt32LE(8), body.readUInt16LE(12), body.readUInt16LE(14), body.readUInt32LE(16)]).toEqual([size, size * 2, 1, 32, 0])
  const maskStride = Math.ceil(size / 32) * 4, xorAt = 40, maskAt = 40 + size * size * 4
  expect(body.length).toBe(maskAt + maskStride * size)
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const row = size - 1 - y, s = xorAt + (row * size + x) * 4, o = (y * size + x) * 4
    const masked = (body[maskAt + row * maskStride + (x >> 3)]! >> (7 - (x & 7))) & 1
    // a pixel transparent in the mask has alpha 0, and an opaque one has alpha above 0: the two agree
    expect({ x, y, size, agree: masked === 1 ? body[s + 3] === 0 : body[s + 3]! > 0 }).toEqual({ x, y, size, agree: true })
    data.set(masked ? [0, 0, 0, 0] : [body[s + 2]!, body[s + 1]!, body[s]!, body[s + 3]!], o)
  }
  return { width: size, height: size, data }
}

function downscale(src: Rgba, px: number): Float64Array {
  const out = new Float64Array(px * px * 4), k = src.width / px
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    let r = 0, g = 0, b = 0, a = 0, n = 0
    for (let sy = Math.floor(y * k); sy < Math.floor((y + 1) * k); sy++) for (let sx = Math.floor(x * k); sx < Math.floor((x + 1) * k); sx++) {
      const i = (sy * src.width + sx) * 4, al = src.data[i + 3]! / 255
      r += src.data[i]! * al; g += src.data[i + 1]! * al; b += src.data[i + 2]! * al; a += al; n++
    }
    out.set([r / n, g / n, b / n, (a / n) * 255], (y * px + x) * 4)
  }
  return out
}

test('electron-builder packs the committed .ico for the app, the installer, the uninstaller and the header', () => {
  expect((builder.win as { icon?: string }).icon).toBe('build-resources/icon.ico')
  const nsis = builder.nsis as Record<string, unknown>
  expect([nsis.installerIcon, nsis.uninstallerIcon, nsis.installerHeaderIcon]).toEqual(Array(3).fill('build-resources/icon.ico'))
  expect(fs.existsSync(ICO)).toBe(true)
})

test('every entry of the Windows icon decodes to its size, looks like the logo and has nothing outside the tile', () => {
  const file = fs.readFileSync(ICO)
  expect([file.readUInt16LE(0), file.readUInt16LE(2)]).toEqual([0, 1])
  const count = file.readUInt16LE(4)
  const source = decodePng(new Uint8Array(fs.readFileSync(path.join(root, 'desktop/build-resources/icon.png'))))!
  const seen: number[] = []
  for (let i = 0; i < count; i++) {
    const d = 6 + 16 * i, size = file[d] || 256, len = file.readUInt32LE(d + 8), at = file.readUInt32LE(d + 12)
    expect([file[d + 1] || 256, file.readUInt16LE(d + 4), file.readUInt16LE(d + 6)]).toEqual([size, 1, 32])
    expect(at + len).toBeLessThanOrEqual(file.length)
    const body = file.subarray(at, at + len)
    const isPng = body.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    // PNG only for 256 px, where every Windows since Vista expects it; BMP with a mask below
    expect({ size, png: isPng }).toEqual({ size, png: size === 256 })
    const img = isPng ? decodePng(new Uint8Array(body))! : decodeBmp(body, size)
    expect([img.width, img.height]).toEqual([size, size])
    const ref = downscale(source, size)
    let diff = 0, stray = 0
    for (let p = 0; p < img.data.length; p += 4) {
      const al = img.data[p + 3]! / 255
      for (let c = 0; c < 3; c++) diff += Math.abs(img.data[p + c]! * al - ref[p + c]!)
      diff += Math.abs(img.data[p + 3]! - ref[p + 3]!)
      // the ring the old converter left: faint pixels where the picture has nothing at all
      if (ref[p + 3]! === 0 && img.data[p + 3]! > 0) stray++
    }
    expect({ size, close: diff / img.data.length < 12, stray }).toEqual({ size, close: true, stray: 0 })
    seen.push(size)
  }
  expect(seen.sort((a, b) => a - b)).toEqual(SIZES)
})
