// The unread count on the taskbar button (Windows), as the Dock shows it on a Mac (main.ts bridge:badge,
// docs/AGENTS/plan/20261203-0700-windows-parity.md G1). Windows has no number on a taskbar button: an app puts a small
// picture over its icon (BrowserWindow.setOverlayIcon), so this draws one: a red circle with the count (1-9, then 9+)
// or a plain dot. Pure: no Electron import (unit tests read the pixels); the PNG is made with node:zlib only.
import { deflateSync } from 'node:zlib'
import { DOCK_DOT } from './notify'

/** What the overlay says: '1'..'9', '9+', the dot, or null (no overlay). */
export function overlayLabel(badge: number | typeof DOCK_DOT): string | null {
  if (badge === DOCK_DOT) return DOCK_DOT
  if (!Number.isFinite(badge) || badge <= 0) return null
  return badge > 9 ? '9+' : String(Math.floor(badge))
}

/** 3x5 pixel digits (and +), one string per row, '#' set */
const GLYPHS: Record<string, readonly string[]> = {
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '.##', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '.#.', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
  '+': ['...', '.#.', '###', '.#.', '...'],
}

/** the badge red (Slack's and Windows' own badges are this kind of red) and white */
const RED = [0xd9, 0x30, 0x25] as const
const WHITE = [0xff, 0xff, 0xff] as const

/** RGBA pixels (size x size) of the overlay for this label: a red circle, white glyphs centred; the dot is a smaller
 * circle. size is the pixel size (32 for a 16-point overlay at 200%). */
export function overlayPixels(label: string, size = 32): Buffer {
  const px = Buffer.alloc(size * size * 4)
  const set = (x: number, y: number, c: readonly number[], a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    const i = (y * size + x) * 4
    px[i] = c[0]!; px[i + 1] = c[1]!; px[i + 2] = c[2]!; px[i + 3] = a
  }
  const dot = label === DOCK_DOT
  const r = dot ? size * 0.3 : size / 2
  const mid = size / 2
  // the circle, with a one-pixel soft edge (4x4 samples per pixel)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let inside = 0
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const dx = x + (sx + 0.5) / 4 - mid, dy = y + (sy + 0.5) / 4 - mid
        if (dx * dx + dy * dy <= r * r) inside++
      }
      if (inside) set(x, y, RED, Math.round((inside / 16) * 255))
    }
  }
  if (dot) return px
  const glyphs = [...label].map((ch) => GLYPHS[ch]).filter((g): g is readonly string[] => !!g)
  if (!glyphs.length) return px
  // scale: as large as fits in the circle's middle (two glyphs get less room than one)
  const gap = 1
  const cols = glyphs.length * 3 + (glyphs.length - 1) * gap
  const scale = Math.max(1, Math.floor(Math.min((size * 0.62) / cols, (size * 0.56) / 5)))
  const w = cols * scale, h = 5 * scale
  const x0 = Math.round((size - w) / 2), y0 = Math.round((size - h) / 2)
  glyphs.forEach((g, gi) => {
    const gx = x0 + gi * (3 + gap) * scale
    g.forEach((row, ry) => {
      for (let rx = 0; rx < 3; rx++) {
        if (row[rx] !== '#') continue
        for (let yy = 0; yy < scale; yy++) for (let xx = 0; xx < scale; xx++) set(gx + rx * scale + xx, y0 + ry * scale + yy, WHITE)
      }
    })
  })
  return px
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(b: Buffer): number {
  let c = 0xffffffff
  for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

/** RGBA pixels as a PNG file (8-bit RGBA, no filter) */
export function pngOf(rgba: Buffer, width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** The overlay PNG for a badge (null: clear the overlay), at 2x for a 16-point overlay. */
export function overlayPng(badge: number | typeof DOCK_DOT, size = 32): { label: string; png: Buffer } | null {
  const label = overlayLabel(badge)
  return label ? { label, png: pngOf(overlayPixels(label, size), size, size) } : null
}
