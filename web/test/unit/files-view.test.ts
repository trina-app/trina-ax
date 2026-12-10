// Files' list or grid (lib/filesView.ts; docs/decisions/20261209-files-grid-view.md): the place a folder belongs to, the
// choice kept per person and place (the list by default, and when storage is blocked), which cards ask for a
// thumbnail, the type tile's tag, and where the arrow keys move in a grid.
import { describe, expect, test } from 'bun:test'
import { artifactTitle, cardKind, extTag, filesPlace, filesViewKey, gridMove, gridSections, readFilesView, wantsThumb, writeFilesView } from '../../src/lib/filesView'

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

describe('the grid\'s sections', () => {
  test('folders, then pictures, then documents; a download-only picture is a document', () => {
    expect(cardKind({ name: '사진', type: 'folder' })).toBe('folder')
    expect(cardKind({ name: 'a', kind: 'folder' })).toBe('folder')
    expect(cardKind({ name: '현장.jpg', type: 'file' })).toBe('picture')
    expect(cardKind({ name: '생성된 그림.png', type: 'file', downloadOnly: true })).toBe('doc')
    expect(cardKind({ name: '견적서.pdf', type: 'file' })).toBe('doc')
    expect(cardKind({ name: 'logo.svg', type: 'file' })).toBe('doc')
  })
  test('each section keeps the listing\'s order; empty sections are left out', () => {
    const items = ['b.pdf', 'Z', 'a.jpg', 'A', 'c.png', 'd.docx'].map((name) => ({ name, type: /\./.test(name) ? 'file' as const : 'folder' as const }))
    expect(gridSections(items, cardKind).map((s) => [s.kind, s.items.map((i) => i.name)])).toEqual([
      ['folder', ['Z', 'A']], ['picture', ['a.jpg', 'c.png']], ['doc', ['b.pdf', 'd.docx']],
    ])
    expect(gridSections(items.filter((i) => i.name.endsWith('.pdf')), cardKind).map((s) => s.kind)).toEqual(['doc'])
    expect(gridSections([], cardKind)).toEqual([])
  })
  test('artifacts (marked by the listing) get their own section between folders and pictures', () => {
    const art = (name: string, kind: 'slides' | 'document' | 'dashboard') => ({ name, type: 'file' as const, artifact: { id: name, kind, version: 1 } })
    expect(cardKind(art('주간 보고.tslides', 'slides'))).toBe('artifact')
    // a file named like one without the listing's mark is a document; a download-only one stays a document too
    expect(cardKind({ name: 'fake.tslides', type: 'file' })).toBe('doc')
    expect(cardKind({ ...art('held.tslides', 'slides'), downloadOnly: true })).toBe('doc')
    const items = [{ name: 'b.pdf', type: 'file' as const }, art('회의록.tdoc', 'document'), { name: 'a.jpg', type: 'file' as const }, { name: 'Artifacts', type: 'folder' as const }, art('KPI.tboard', 'dashboard'), art('주간 보고.tslides', 'slides')]
    expect(gridSections(items, cardKind).map((s) => [s.kind, s.items.map((i) => i.name)])).toEqual([
      ['folder', ['Artifacts']], ['artifact', ['회의록.tdoc', 'KPI.tboard', '주간 보고.tslides']], ['picture', ['a.jpg']], ['doc', ['b.pdf']],
    ])
    expect(artifactTitle('주간 보고.tslides')).toBe('주간 보고')
    expect(artifactTitle('Q4.TDOC')).toBe('Q4')
    expect(artifactTitle('notes.tslides.md')).toBe('notes.tslides.md')
  })
})

describe('arrow keys across the sections', () => {
  // folders: 3 a row at 0 (one row of 2); pictures: 3 a row at 100 and 300 (4 cards); documents: 2 a row at 500, wider
  const box = (top: number, col: number, w = 100) => ({ top, mid: col * w + w / 2 })
  const boxes = [box(0, 0), box(0, 1), box(100, 0), box(100, 1), box(100, 2), box(300, 0), box(500, 0, 150), box(500, 1, 150)]
  test('left and right go one card, into the next section too', () => {
    expect(gridMove(1, 'ArrowRight', boxes)).toBe(2)
    expect(gridMove(2, 'ArrowLeft', boxes)).toBe(1)
    expect(gridMove(0, 'ArrowLeft', boxes)).toBeNull()
    expect(gridMove(7, 'ArrowRight', boxes)).toBeNull()
  })
  test('down and up go to the next row, whatever its section, to the card nearest in the middle', () => {
    expect(gridMove(1, 'ArrowDown', boxes)).toBe(3)
    expect(gridMove(4, 'ArrowDown', boxes)).toBe(5)
    expect(gridMove(5, 'ArrowDown', boxes)).toBe(6)
    expect(gridMove(4, 'ArrowUp', boxes)).toBe(1)
    expect(gridMove(7, 'ArrowUp', boxes)).toBe(5)
    expect(gridMove(7, 'ArrowDown', boxes)).toBeNull()
    expect(gridMove(0, 'ArrowUp', boxes)).toBeNull()
  })
  test('Home and End; other keys do nothing', () => {
    expect(gridMove(4, 'Home', boxes)).toBe(0)
    expect(gridMove(4, 'End', boxes)).toBe(7)
    expect(gridMove(4, 'Enter', boxes)).toBeNull()
  })
})
