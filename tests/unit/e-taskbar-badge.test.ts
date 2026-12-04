// The unread count on the Windows taskbar button (desktop/src/common/taskbar-badge.ts): the same count or dot the Mac
// Dock shows, drawn as a small overlay picture (docs/AGENTS/plan/20261203-0700-windows-parity.md G1).
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { inflateSync } from 'node:zlib'
import { DOCK_DOT } from '../../desktop/src/common/notify'
import { overlayLabel, overlayPixels, overlayPng } from '../../desktop/src/common/taskbar-badge'
import { STRINGS, UI_LOCALES } from '../../desktop/src/common/i18n'

const at = (px: Buffer, size: number, x: number, y: number) => [...px.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)]

describe('overlay label', () => {
  test('the Dock count as the overlay says it', () => {
    expect(overlayLabel(0)).toBeNull()
    expect(overlayLabel(-3)).toBeNull()
    expect(overlayLabel(Number.NaN)).toBeNull()
    expect(overlayLabel(1)).toBe('1')
    expect(overlayLabel(9)).toBe('9')
    expect(overlayLabel(10)).toBe('9+')
    expect(overlayLabel(250)).toBe('9+')
    expect(overlayLabel(DOCK_DOT)).toBe(DOCK_DOT)
  })
})

describe('overlay picture', () => {
  test('a red circle with white digits; transparent corners', () => {
    const px = overlayPixels('3', 32)
    expect(px.length).toBe(32 * 32 * 4)
    expect(at(px, 32, 0, 0)[3]).toBe(0)
    expect(at(px, 32, 31, 31)[3]).toBe(0)
    // the edge of the circle (left middle) is red
    expect(at(px, 32, 2, 16)).toEqual([0xd9, 0x30, 0x25, 255])
    // some white in the middle, nothing white outside the circle
    let white = 0
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (at(px, 32, x, y).join() === '255,255,255,255') white++
    expect(white).toBeGreaterThan(20)
  })
  test('9+ fits inside the circle', () => {
    const px = overlayPixels('9+', 32)
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const p = at(px, 32, x, y)
      if (p.join() === '255,255,255,255') expect((x + 0.5 - 16) ** 2 + (y + 0.5 - 16) ** 2).toBeLessThan(16 * 16)
    }
  })
  test('the dot is a smaller red circle without white', () => {
    const px = overlayPixels(DOCK_DOT, 32)
    expect(at(px, 32, 16, 16)).toEqual([0xd9, 0x30, 0x25, 255])
    expect(at(px, 32, 2, 16)[3]).toBe(0)
    for (let i = 0; i < px.length; i += 4) expect(px[i] === 255 && px[i + 1] === 255).toBe(false)
  })
  test('a valid PNG that decodes back to the same pixels', () => {
    const o = overlayPng(12)!
    expect(o.label).toBe('9+')
    expect([...o.png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(o.png.readUInt32BE(16)).toBe(32)
    expect(o.png.readUInt32BE(20)).toBe(32)
    const idatLen = o.png.readUInt32BE(33)
    expect(o.png.subarray(37, 41).toString('latin1')).toBe('IDAT')
    const raw = inflateSync(o.png.subarray(41, 41 + idatLen))
    const px = overlayPixels('9+', 32)
    for (let y = 0; y < 32; y++) {
      expect(raw[y * 129]).toBe(0)
      expect(raw.subarray(y * 129 + 1, (y + 1) * 129).equals(px.subarray(y * 128, (y + 1) * 128))).toBe(true)
    }
    expect(overlayPng(0)).toBeNull()
  })
})

describe('wiring', () => {
  const main = fs.readFileSync(path.join(import.meta.dir, '../../desktop/src/main/main.ts'), 'utf8')
  test('bridge:badge reaches Windows and Linux too, not only the Dock', () => {
    const handler = main.slice(main.indexOf("ipcMain.on('bridge:badge'"), main.indexOf("ipcMain.handle('bridge:focus'"))
    expect(handler).not.toContain("process.platform !== 'darwin') return")
    expect(handler).toContain("process.platform === 'win32'")
    expect(handler).toContain("process.platform === 'linux'")
    expect(main).toContain('setOverlayIcon(')
  })
  test('the overlay has words in every app language', () => {
    for (const { id: l } of UI_LOCALES) {
      expect(STRINGS[l]['badge.count']).toContain('{n}')
      expect(STRINGS[l]['badge.dot'].length).toBeGreaterThan(3)
    }
  })
})

describe('team switch', () => {
  const win = fs.readFileSync(path.join(import.meta.dir, '../../desktop/src/main/app-window.ts'), 'utf8')
  const main = fs.readFileSync(path.join(import.meta.dir, '../../desktop/src/main/main.ts'), 'utf8')
  test('the team page going away clears the taskbar and the launcher, as it clears the Dock', () => {
    expect(win).toMatch(/if \(process\.platform === 'darwin'\) electronApp\.setBadgeCount\(0\)\s*else this\.o\.badgeCleared\?\.\(\)/)
    expect(main).toMatch(/badgeCleared: \(\) => \{\s*taskbarBadge = 0\s*showTaskbarBadge\(\)/)
  })
})
