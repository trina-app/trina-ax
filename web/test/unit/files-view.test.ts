// Files' list or grid (lib/filesView.ts; docs/decisions/20261209-files-grid-view.md): the place a folder belongs to, the
// choice kept per person and place (the list by default, and when storage is blocked), which cards ask for a
// thumbnail, the type tile's tag, and where the arrow keys move in a grid.
import { describe, expect, test } from 'bun:test'
import { extTag, filesPlace, filesViewKey, gridMove, readFilesView, wantsThumb, writeFilesView } from '../../src/lib/filesView'

const memory = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }
}

describe('the place of a folder', () => {
  test('my own files, project folders, the rest of the team folder', () => {
    expect(filesPlace('users/u1', 'u1')).toBe('mine')
    expect(filesPlace('users/u1/사진', 'u1')).toBe('mine')
    expect(filesPlace('users/u10', 'u1')).toBe('team')
    expect(filesPlace('users', 'u1')).toBe('team')
    expect(filesPlace('projects', 'u1')).toBe('projects')
    expect(filesPlace('projects/런칭', 'u1')).toBe('projects')
    expect(filesPlace('', 'u1')).toBe('team')
    expect(filesPlace('groups/marketing', 'u1')).toBe('team')
  })
})

describe('the choice, per person and place', () => {
  test('the list until a person picks the grid; each place and person on its own', () => {
    const s = memory()
    expect(readFilesView('u1', 'mine', s)).toBe('list')
    writeFilesView('u1', 'mine', 'grid', s)
    expect(readFilesView('u1', 'mine', s)).toBe('grid')
    expect(readFilesView('u1', 'recent', s)).toBe('list')
    expect(readFilesView('u2', 'mine', s)).toBe('list')
    expect(s.m.get(filesViewKey('u1', 'mine'))).toBe('grid')
    writeFilesView('u1', 'mine', 'list', s)
    expect(readFilesView('u1', 'mine', s)).toBe('list')
  })
  test('storage that throws or is missing: the list, and nothing breaks', () => {
    const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('full') } }
    expect(readFilesView('u1', 'team', broken)).toBe('list')
    expect(() => writeFilesView('u1', 'team', 'grid', broken)).not.toThrow()
    expect(readFilesView('u1', 'team', null)).toBe('list')
    expect(readFilesView('u1', 'team', { getItem: () => 'something else', setItem: () => {} })).toBe('list')
  })
})

describe('cards', () => {
  test('raster pictures ask for a thumbnail; SVG, documents and PDFs show their tile', () => {
    for (const n of ['a.png', 'B.JPG', 'c.jpeg', 'd.gif', 'e.webp', 'IMG_1.HEIC', 'scan.bmp']) expect(wantsThumb(n)).toBe(true)
    for (const n of ['logo.svg', 'report.pdf', '견적서.docx', '예산.xlsx', '발표.pptx', '공문.hwp', 'notes.md', 'noext']) expect(wantsThumb(n)).toBe(false)
  })
  test('the tag is the extension in capitals, none when there is none or it is long', () => {
    expect(extTag('견적서 최종.pdf')).toBe('PDF')
    expect(extTag('budget.xlsx')).toBe('XLSX')
    expect(extTag('공문.hwpx')).toBe('HWPX')
    expect(extTag('README')).toBeNull()
    expect(extTag('x.markdown')).toBeNull()
  })
})

describe('arrow keys in a grid', () => {
  // 7 cards, 3 a row: rows at 0, 100, 200
  const tops = [0, 0, 0, 100, 100, 100, 200]
  test('left and right go one card; up and down one row in the same column', () => {
    expect(gridMove(1, 'ArrowRight', tops)).toBe(2)
    expect(gridMove(3, 'ArrowLeft', tops)).toBe(2)
    expect(gridMove(4, 'ArrowUp', tops)).toBe(1)
    expect(gridMove(1, 'ArrowDown', tops)).toBe(4)
  })
  test('down to a shorter last row lands on its last card; edges do not move', () => {
    expect(gridMove(5, 'ArrowDown', tops)).toBe(6)
    expect(gridMove(6, 'ArrowDown', tops)).toBeNull()
    expect(gridMove(0, 'ArrowLeft', tops)).toBeNull()
    expect(gridMove(6, 'ArrowRight', tops)).toBeNull()
    expect(gridMove(1, 'ArrowUp', tops)).toBeNull()
  })
  test('Home and End; other keys do nothing; one column', () => {
    expect(gridMove(4, 'Home', tops)).toBe(0)
    expect(gridMove(4, 'End', tops)).toBe(6)
    expect(gridMove(4, 'Enter', tops)).toBeNull()
    expect(gridMove(0, 'ArrowDown', [0, 50, 100])).toBe(1)
  })
})
