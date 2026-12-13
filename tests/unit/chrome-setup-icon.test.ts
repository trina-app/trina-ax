// The Windows "Trina AX in Chrome" setup exe's icon (owner, chrome-v0.16.18: File Explorer drew a blurry 16 px logo).
// bun build --compile --windows-icon writes our .ico as a new icon group but leaves bun's own named group, whose one
// "256 px" entry then points at our 16 px picture; Windows takes that first group. build.ts points every group at ours
// (windowsIconGroups) and takes the desktop app's .ico, which has every size File Explorer draws.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { icoSizes, SETUP_ICON, windowsIconGroups } from '../../chrome-extension/local/build'

const root = path.resolve(import.meta.dir, '../..')

test('the setup takes the desktop app\'s .ico, with every size from 16 to 256 and a real 256 px picture', () => {
  expect(path.relative(root, SETUP_ICON)).toBe(path.join('desktop', 'build-resources', 'icon.ico'))
  const ico = fs.readFileSync(SETUP_ICON)
  expect(icoSizes(ico)).toEqual([16, 20, 24, 32, 40, 48, 64, 96, 128, 256])
  const last = 6 + 16 * 9, at = ico.readUInt32LE(last + 12)
  // the 256 entry is a 256 px PNG (the old .ico filed a 512 px picture there)
  expect(ico.subarray(at, at + 4).toString('latin1')).toBe('\x89PNG')
  expect([ico.readUInt32BE(at + 16), ico.readUInt32BE(at + 20)]).toEqual([256, 256])
  const build = fs.readFileSync(path.join(root, 'chrome-extension/local/build.ts'), 'utf8')
  expect(build).toContain("'--windows-icon', SETUP_ICON")
  expect(build).toMatch(/windowsIconGroups\(readFileSync\(out\), icoSizes\(readFileSync\(SETUP_ICON\)\)\)/)
})

test('the Mac setup app carries the desktop app\'s .icns, not a store square resized with sips', () => {
  const pkg = fs.readFileSync(path.join(root, 'chrome-extension/local/package.ts'), 'utf8')
  expect(pkg).toContain("cpSync(join(ROOT, 'desktop', 'build-resources', 'icon.icns'), join(app, 'Contents', 'Resources', 'icon.icns'))")
  expect(pkg).not.toContain('app-icon-1024.png')
})

describe('windowsIconGroups', () => {
  const png = (px: number) => { const b = Buffer.alloc(32); b.write('\x89PNG\r\n\x1a\n', 0, 'latin1'); b.writeUInt32BE(px, 16); b.writeUInt32BE(px, 20); return b }
  const bmp = (px: number) => { const b = Buffer.alloc(40); b.writeUInt32LE(40, 0); b.writeInt32LE(px, 4); b.writeInt32LE(px * 2, 8); return b }
  const group = (list: [number, number][]) => {
    const b = Buffer.alloc(6 + 14 * list.length)
    b.writeUInt16LE(1, 2); b.writeUInt16LE(list.length, 4)
    list.forEach(([size, id], i) => { b[6 + 14 * i] = size % 256; b[7 + 14 * i] = size % 256; b.writeUInt16LE(id, 6 + 14 * i + 12) })
    return b
  }
  /** a PE32+ with one .rsrc section (virtual address 0x1000 at file offset 0x200) laid out as bun leaves it: icons
   * 1…n (ours), a named group "BUN" of one 256 px entry pointing at icon 1, and our group 0 */
  function exe(pictures: Buffer[], ours: [number, number][]) {
    const VA = 0x1000, RAW = 0x200
    const leaves: { type: number; name: number | string; data: Buffer }[] = [
      ...pictures.map((data, i) => ({ type: 3, name: i + 1, data })),
      { type: 14, name: 'BUN', data: group([[256, 1]]) },
      { type: 14, name: 0, data: group(ours) },
    ]
    const buf = Buffer.alloc(0x4000)
    let at = 0
    const dir = (n: { named: number; ids: number }) => { const o = at; buf.writeUInt16LE(n.named, o + 12); buf.writeUInt16LE(n.ids, o + 14); at += 16 + 8 * (n.named + n.ids); return o }
    const types = [3, 14]
    const rootDir = dir({ named: 0, ids: 2 })
    const dataEntries: { leaf: (typeof leaves)[number]; entry: number }[] = []
    types.forEach((type, ti) => {
      const mine = leaves.filter((l) => l.type === type)
      const named = mine.filter((l) => typeof l.name === 'string'), ids = mine.filter((l) => typeof l.name === 'number')
      const td = dir({ named: named.length, ids: ids.length })
      buf.writeUInt32LE(type, rootDir + 16 + 8 * ti); buf.writeUInt32LE((0x80000000 | td) >>> 0, rootDir + 20 + 8 * ti)
      ;[...named, ...ids].forEach((l, li) => {
        const nd = dir({ named: 0, ids: 1 })
        let nameField = l.name as number
        if (typeof l.name === 'string') { nameField = (0x80000000 | (0x3000 + li * 16)) >>> 0 }
        buf.writeUInt32LE(nameField, td + 16 + 8 * li); buf.writeUInt32LE((0x80000000 | nd) >>> 0, td + 20 + 8 * li)
        const entry = at; at += 16
        buf.writeUInt32LE(1033, nd + 16); buf.writeUInt32LE(entry, nd + 20)
        dataEntries.push({ leaf: l, entry })
      })
    })
    at = Math.max(at, 0x400)
    for (const d of dataEntries) { d.leaf.data.copy(buf, at); buf.writeUInt32LE(VA + at, d.entry); buf.writeUInt32LE(d.leaf.data.length, d.entry + 4); at += d.leaf.data.length + 8 }
    const pe = Buffer.alloc(RAW)
    pe.write('MZ', 0, 'latin1'); pe.writeUInt32LE(0x80, 0x3c); pe.write('PE\0\0', 0x80, 'latin1')
    pe.writeUInt16LE(1, 0x80 + 6); pe.writeUInt16LE(240, 0x80 + 20)
    const opt = 0x80 + 24
    pe.writeUInt16LE(0x20b, opt); pe.writeUInt32LE(VA, opt + 112 + 16); pe.writeUInt32LE(at, opt + 112 + 20)
    const sec = opt + 240
    pe.write('.rsrc', sec, 'latin1'); pe.writeUInt32LE(buf.length, sec + 8); pe.writeUInt32LE(VA, sec + 12); pe.writeUInt32LE(buf.length, sec + 16); pe.writeUInt32LE(RAW, sec + 20)
    return { file: Buffer.concat([pe, buf]), groupEntries: dataEntries.filter((d) => d.leaf.type === 14).map((d) => RAW + d.entry) }
  }
  const SIZES = [16, 32, 256]
  const PICS = [bmp(16), bmp(32), png(256)]

  test('bun\'s named group ends up pointing at our group; nothing else in the file changes', () => {
    const { file, groupEntries } = exe(PICS, [[16, 1], [32, 2], [256, 3]])
    const [named, ours] = groupEntries as [number, number]
    expect(file.readUInt32LE(named)).not.toBe(file.readUInt32LE(ours))
    const out = windowsIconGroups(file, SIZES)
    expect([out.readUInt32LE(named), out.readUInt32LE(named + 4)]).toEqual([out.readUInt32LE(ours), out.readUInt32LE(ours + 4)])
    const changed = [...out].map((x, i) => (x !== file[i] ? i : -1)).filter((i) => i >= 0)
    expect(changed.every((i) => i >= named && i < named + 8)).toBe(true)
  })

  test('a build without our group, or with a picture not the size its group says, fails', () => {
    expect(() => windowsIconGroups(exe(PICS, [[16, 1], [32, 2], [256, 3]]).file, [16, 32, 48, 256])).toThrow(/no icon group/)
    // the old .ico: a 512 px picture filed as 256
    expect(() => windowsIconGroups(exe([bmp(16), bmp(32), png(512)], [[16, 1], [32, 2], [256, 3]]).file, SIZES)).toThrow(/512 px, its group says 256/)
  })
})
