// Dashboards bound to a sheet in Drive (phase 2; server/src/artifacts/sheet-bind.ts, server/src/files/sheet-range.ts;
// decision docs/decisions/20261214-artifacts-sheet-dashboards.md). What must hold:
//  1. The office worker's ranges: A1 ranges, whole columns, defined names, cached values only (a formula is never
//     calculated), dates as their shown text, CSV formulas as text, at most 10,000 cells a range.
//  2. Cells to a slot: a table (first rows that fit), a chart (last points that fit), a KPI (value and change).
//  3. Saving reads every binding as the saver and keeps its values in the version; the link is the server's.
//  4. Opening: the owner sees the sheet's values now with "Updated … from <file>"; a viewer through the dashboard's
//     share who cannot open the sheet sees the saved values and nothing about the file; an older version keeps its
//     saved values; a file replaced outside the app is noticed; Refresh is limited.
//  5. Limits: 20 bindings a dashboard, 10,000 cells a range. Make a copy leaves out what the copier cannot open; an
//     edit session masks a sheet the editor cannot open.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import * as XLSX from 'xlsx'
import { sheetRanges, delimited } from '../../server/src/files/sheet-range'
import { parseA1 } from '../../server/src/files/a1'
import { BIND_READS_PER_MINUTE, BIND_SAVE_READS_PER_MINUTE, cellsToSlot, freshAtOpen, setBindReadMsForTests, readLinked, HIDDEN_SHEET, hiddenSheet, hideNarrower, maskBindings, resetSheetCache, setSheetReaderForTests, standIn } from '../../server/src/artifacts/sheet-bind'
import { ARTIFACT_SHEET_REFRESHES_PER_MINUTE, resetArtifactDocRestores } from '../../server/src/artifacts/http'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { docRow, openDoc } from '../../server/src/artifacts/store'
import { registerBuiltInTemplates } from '../../server/src/artifacts/templates'
import { B1, layoutBoard } from '../../server/src/artifacts/templates/b1'
import { layoutSchema, type DashboardContent } from '../../server/src/artifacts/model'
import { folderStat } from '../../server/src/files/folder-id'
import { makeCApp, jsonBody, type CApp, type Person } from '../lib/c-app'

setDefaultTimeout(60_000)

const CANARY = 'SHEET-CANARY-7731'
const SHEET = `users/alice/Sales ${CANARY}.xlsx`

function book(rows: unknown[][], o: { formulas?: Record<string, { f: string; v?: number }>; names?: { Name: string; Ref: string }[]; date?: string } = {}): Buffer {
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet(rows)
  for (const [at, c] of Object.entries(o.formulas ?? {})) ws[at] = c.v === undefined ? { t: 'n', f: c.f } as XLSX.CellObject : { t: 'n', f: c.f, v: c.v }
  if (o.date) ws[o.date] = { t: 'n', v: 46023, z: 'yyyy-mm-dd' }
  const range = XLSX.utils.decode_range(ws['!ref']!)
  for (const at of [...Object.keys(o.formulas ?? {}), ...(o.date ? [o.date] : [])]) { const a = XLSX.utils.decode_cell(at); range.e.r = Math.max(range.e.r, a.r); range.e.c = Math.max(range.e.c, a.c) }
  ws['!ref'] = XLSX.utils.encode_range(range)
  XLSX.utils.book_append_sheet(wb, ws, 'Data')
  if (o.names) wb.Workbook = { Names: o.names }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

describe('1. the worker\'s ranges', () => {
  test('A1 notation', () => {
    expect(parseA1('B2:D14')).toEqual({ c0: 1, r0: 1, c1: 3, r1: 13 })
    expect(parseA1('A:C')).toMatchObject({ c0: 0, r0: 0, c1: 2, r1: Infinity })
    expect(parseA1('C5')).toEqual({ c0: 2, r0: 4, c1: 2, r1: 4 })
    // a name, not a range
    expect(parseA1('Sales')).toBeNull()
    expect(parseA1('ABC')).toBeNull()
    expect(parseA1('A1:B')).toBeNull()
  })

  test('cached values only: a formula is never calculated', () => {
    const b = book([['Month', 'Sales', 'Double'], ['Jan', 1], ['Feb', 2]], { formulas: { C2: { f: 'B2*2', v: 999 }, C3: { f: 'B3*2' } } })
    const [r] = sheetRanges('xlsx', b, [{ range: 'A1:C3' }])
    expect(r).toEqual({ ok: true, sheet: 'Data', cells: [['Month', 'Sales', 'Double'], ['Jan', 1, 999], ['Feb', 2, null]] })
  })

  test('whole columns end at the last row; defined names; dates as their text; an unknown sheet', () => {
    const b = book([['m', 'v'], ['a', 1], ['b', 2]], { names: [{ Name: 'Sales', Ref: 'Data!$A$1:$B$2' }], date: 'C2' })
    const [whole, named, date, bad, noName] = sheetRanges('xlsx', b, [{ range: 'A:B' }, { range: 'Sales' }, { range: 'C2' }, { sheet: 'Nope', range: 'A1' }, { range: 'Other' }])
    expect(whole).toEqual({ ok: true, sheet: 'Data', cells: [['m', 'v'], ['a', 1], ['b', 2]] })
    expect(named).toEqual({ ok: true, sheet: 'Data', cells: [['m', 'v'], ['a', 1]] })
    expect(date).toMatchObject({ ok: true, cells: [['2026-01-01']] })
    expect(bad).toMatchObject({ ok: false, error: expect.stringContaining('no sheet "Nope"') })
    expect(noName).toMatchObject({ ok: false })
  })

  test('a defined name of several areas, another workbook or a formula is refused, naming nothing it refers to', () => {
    const b = book([['m', 'v'], ['a', 1]], { names: [{ Name: 'Two', Ref: 'Data!$A$1:$A$2,Data!$B$1:$B$2' }, { Name: 'Ext', Ref: '[1]Secret!$A$1' }, { Name: 'Calc', Ref: 'SUM(Data!A1:A2)' }, { Name: 'Quoted', Ref: "'Data'!$A$1:$B$2" }] })
    const [two, ext, calc, quoted] = sheetRanges('xlsx', b, [{ range: 'Two' }, { range: 'Ext' }, { range: 'Calc' }, { range: 'Quoted' }])
    for (const r of [two, ext, calc]) {
      expect(r).toMatchObject({ ok: false, error: expect.stringContaining('not one range of cells on a sheet of this workbook') })
      expect(JSON.stringify(r)).not.toContain('Secret')
      expect(JSON.stringify(r)).not.toContain('Data')
    }
    expect(quoted).toEqual({ ok: true, sheet: 'Data', cells: [['m', 'v'], ['a', 1]] })
  })

  test('at most 10,000 cells a range', () => {
    const rows = Array.from({ length: 2001 }, (_, i) => [i, i, i, i, i, i])
    const [r] = sheetRanges('xlsx', book(rows), [{ range: 'A1:F2001' }])
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('at most 10000') })
  })

  test('CSV: numbers are numbers, a formula stays text, quotes and CP949', () => {
    const [r] = sheetRanges('csv', Buffer.from('﻿name,value\n"a, b",3\nsum,=SUM(B2:B2)\n'), [{ range: 'A1:B3' }])
    expect(r).toEqual({ ok: true, sheet: 'CSV', cells: [['name', 'value'], ['a, b', 3], ['sum', '=SUM(B2:B2)']] })
    expect(delimited('a\tb\n1\t2', '\t')).toEqual([['a', 'b'], ['1', '2']])
    const kr = new Uint8Array([0xbf, 0xf9, 0xba, 0xb0, 0x2c, 0xb8, 0xc5, 0xc3, 0xe2, 0x0a, 0x31, 0xbf, 0xf9, 0x2c, 0x35]) // 월별,매출\n1월,5
    expect(sheetRanges('csv', kr, [{ range: 'A1:B2' }])[0]).toMatchObject({ ok: true, cells: [['월별', '매출'], ['1월', 5]] })
  })
})

describe('2. cells to a slot', () => {
  const table = B1.layouts.table!.slots.table as Parameters<typeof cellsToSlot>[0]
  const trend = B1.layouts.trend!.slots.chart as Parameters<typeof cellsToSlot>[0]
  const stat = B1.layouts.kpi!.slots.stat as Parameters<typeof cellsToSlot>[0]
  test('a table: the header and the first rows that fit', () => {
    const rows = [['Product', 'Revenue'], ...Array.from({ length: 12 }, (_, i) => [`P${i}`, i])]
    const v = cellsToSlot(table, { caption: 'c' }, rows)
    expect(v).toEqual({ value: { caption: 'c', columns: ['Product', 'Revenue'], rows: rows.slice(1, 9) } })
    expect(cellsToSlot(table, undefined, [['a', 'b', 'c', 'd', 'e', 'f'], [1, 2, 3, 4, 5, 6]])).toMatchObject({ error: expect.stringContaining('6 columns') })
  })
  test('a chart: series by column, the last points that fit, numbers only', () => {
    const rows: (string | number | null)[][] = [[null, '2026'], ...Array.from({ length: 30 }, (_, i) => [`m${i}`, i])]
    const v = cellsToSlot(trend, { type: 'line', title: 'T' }, rows) as { value: { type: string; labels: string[]; series: { values: number[] }[] } }
    expect(v.value.type).toBe('line')
    expect(v.value.labels).toHaveLength(24)
    expect(v.value.labels[0]).toBe('m6')
    expect(v.value.series[0]!.values.at(-1)).toBe(29)
    expect(cellsToSlot(trend, { type: 'line' }, [[null, 'a'], ['x', 'n/a'], ['y', 2]])).toMatchObject({ error: expect.stringContaining('not a number') })
    expect((cellsToSlot(trend, { type: 'line' }, [[null, 'a'], ['x', '1,200'], ['y', '12.5%']]) as { value: { series: { values: number[] }[] } }).value.series[0]!.values).toEqual([1200, 12.5])
  })
  test('stand-ins: the tile\'s own words, every value a dash, and the template lays them out', () => {
    const donut = B1.layouts.breakdown!.slots.chart as Parameters<typeof cellsToSlot>[0]
    expect(standIn(stat, { label: 'Payroll', value: 9100, delta: '+3', unit: 'M' })).toEqual({ label: 'Payroll', value: '—', unit: 'M' })
    expect(JSON.stringify(standIn(table, { caption: 'c', columns: ['Name', 'Salary'], rows: [['Kim', 9100]] }))).not.toMatch(/Kim|Salary|9100/)
    const d = standIn(donut, { type: 'donut', title: 'Mix', labels: ['A'], series: [{ name: 'S', values: [3] }] }) as { type: string; series: unknown[] }
    expect(d.type).toBe('donut')
    expect(d.series).toHaveLength(1)
    const board: DashboardContent = { tiles: [
      { layout: 'kpi', w: 1, slots: { stat: standIn(stat, { label: 'Total' }) } },
      { layout: 'trend', w: 2, slots: { title: 'T', chart: standIn(trend, { type: 'line' }) } },
      { layout: 'breakdown', w: 1, slots: { title: 'B', chart: d } },
      { layout: 'table', w: 2, slots: { title: 'P', table: standIn(table, {}) } },
    ] }
    for (const tl of board.tiles) expect(layoutSchema(B1.layouts[tl.layout]!).safeParse(tl.slots).success).toBe(true)
    expect(B1.print!.problems!(board)).toEqual([])
    expect(B1.print!.html(board, { lang: 'en', title: 'x', fontCss: '' })).toContain('—')
  })

  test('a hidden chart is an empty box with a dash: no axis, no line, no legend (page and PDF)', () => {
    const donut = B1.layouts.breakdown!.slots.chart as Parameters<typeof cellsToSlot>[0]
    const board: DashboardContent = { tiles: [
      { layout: 'trend', w: 2, slots: { title: 'T', chart: standIn(trend, { type: 'line' }) } },
      { layout: 'breakdown', w: 1, slots: { title: 'B', chart: standIn(donut, { type: 'bar' }) } },
      { layout: 'breakdown', w: 1, slots: { title: 'D', chart: standIn(donut, { type: 'donut' }) } },
    ] }
    const page = layoutBoard(board).slides[0]!
    const charts = page.items.filter((it) => it.t === 'chart')
    expect(charts).toHaveLength(3)
    for (const c of charts) {
      if (c.t !== 'chart') continue
      expect(c.draw.some((d) => d.t === 'line')).toBe(false)
      expect(c.draw.some((d) => d.t === 'path')).toBe(false)
      expect(c.draw.filter((d) => d.t === 'text').map((d) => (d.t === 'text' ? d.lines.flat().map((r) => r.text).join('') : ''))).toEqual(['—'])
    }
    // a chart with values still draws its axis
    const real = layoutBoard({ tiles: [{ layout: 'trend', w: 2, slots: { title: 'T', chart: { type: 'line', labels: ['a', 'b'], series: [{ name: 'S', values: [1, 2] }] } } }] }).slides[0]!
    expect(real.items.some((it) => it.t === 'chart' && it.draw.some((d) => d.t === 'line'))).toBe(true)
  })

  test('the hidden mark is the server\'s: a sent one is stripped, a stand-in carries it', async () => {
    const c = standIn(trend, { type: 'line' }) as { hidden?: boolean }
    expect(c.hidden).toBe(true)
    // a chart that merely looks like a stand-in is drawn as a chart
    const look = { type: 'line' as const, labels: ['—'], series: [{ name: '—', values: [0] }] }
    expect(layoutBoard({ tiles: [{ layout: 'trend', w: 2, slots: { title: 'T', chart: look } }] }).slides[0]!.items.some((it) => it.t === 'chart' && it.draw.some((d) => d.t === 'line'))).toBe(true)
    // what the AI sends: its mark is stripped before the save looks at it
    const r = await call({ action: 'create', template: 'B1', title: 'Marked', content: { tiles: [{ layout: 'trend', w: 2, slots: { title: 'T', chart: { type: 'line', labels: ['a', 'b'], series: [{ name: 'S', values: [1, 2] }], hidden: true } } }] } })
    expect(r.isError).toBeFalsy()
    expect(JSON.stringify(openDoc(A.ctx, A.toolCtx('alice'), (r.structured as { id: string }).id).file.content)).not.toContain('hidden')
  })

  test('shiftDown moves every kind of item (a path\'s points, a table\'s cells)', async () => {
    const { shiftDown } = await import('../../server/src/artifacts/templates/b1')
    expect(shiftDown({ t: 'path', d: 'M 1 2 L 3 4 C 5 6 7 8 9 10 V 11 H 12 Z' }, 100)).toEqual({ t: 'path', d: 'M 1 102 L 3 104 C 5 106 7 108 9 110 V 111 H 12 Z' })
    const tbl = shiftDown({ t: 'table', x: 0, y: 10, cols: [10], rows: [10], cells: [[{ x: 0, y: 10, w: 10, h: 10, text: null }]], rule: { color: '#000000', width: 1 }, header: true, role: 'table' }, 5)
    expect(tbl).toMatchObject({ y: 15, cells: [[{ y: 15 }]] })
    expect(shiftDown({ t: 'line', x1: 0, y1: 1, x2: 0, y2: 2, color: '#000000', width: 1 }, 5)).toMatchObject({ y1: 6, y2: 7 })
  })

  test('rows taller than the grid grow the page; the footer rule never runs through a tile', () => {
    const tall: DashboardContent = { tiles: [
      { layout: 'kpi', w: 1, slots: { stat: { label: 'A', value: 1 } } },
      { layout: 'trend', w: 4, slots: { title: 'T', chart: { type: 'line', labels: ['a', 'b'], series: [{ name: 'S', values: [1, 2] }] } } },
      { layout: 'table', w: 4, slots: { title: 'P', table: { columns: ['상품', '판매량'], rows: [['프로 요금제', '412'], ['베이직 요금제', '655'], ['팀 추가석', '217']] } } },
    ] }
    const page = layoutBoard(tall, { title: 'x' }).slides[0]!
    expect(page.size?.h).toBeGreaterThan(1080)
    const cards = page.items.filter((it) => it.t === 'rect' && it.radius === 20)
    const bottom = Math.max(...cards.map((it) => (it.t === 'rect' ? it.y + it.h : 0)))
    const rules = page.items.filter((it) => it.t === 'line' && it.x2 - it.x1 > 1000)
    expect(rules.length).toBeGreaterThan(0)
    for (const r of rules) if (r.t === 'line') expect(r.y1).toBeGreaterThan(bottom)
    expect(bottom).toBeLessThanOrEqual(page.size!.h)
    const html = B1.print!.html(tall, { lang: 'ko', title: 'x', fontCss: '' })
    expect(html).toContain(`aspect-ratio:1920/${page.size!.h}`)
    // a board that fits keeps its 16:9 page
    expect(layoutBoard({ tiles: [tall.tiles[0]!] }).slides[0]!.size).toBeUndefined()
  })

  test('a KPI: one cell, or the value and its change; the label from the slot or the sheet', () => {
    expect(cellsToSlot(stat, { label: 'Revenue', unit: 'M' }, [[33.4, 0.5]])).toEqual({ value: { label: 'Revenue', unit: 'M', value: 33.4, delta: '+0.5' } })
    expect(cellsToSlot(stat, {}, [['Revenue', 12, '-3%']])).toEqual({ value: { label: 'Revenue', value: 12, delta: '-3%' } })
    expect(cellsToSlot(stat, { label: 'x' }, [[1, 2, 3]])).toMatchObject({ error: expect.any(String) })
    expect(cellsToSlot(stat, {}, [[1]])).toMatchObject({ error: expect.stringContaining('label') })
  })

  test('a KPI label from the sheet (labelFromSheet): read again from the sheet, and a dash in the stand-in', () => {
    // the saved label (the sheet's, or the stand-in's dash) gives way to the sheet's first cell
    expect(cellsToSlot(stat, { label: '—' }, [['Revenue now', 12]], { labelFromSheet: true })).toEqual({ value: { label: 'Revenue now', value: 12 } })
    expect(cellsToSlot(stat, { label: 'Revenue' }, [[12]], { labelFromSheet: true })).toEqual({ value: { label: 'Revenue', value: 12 } })
    // unmarked: a label of its own stays
    expect(cellsToSlot(stat, { label: 'Mine' }, [[12]])).toEqual({ value: { label: 'Mine', value: 12 } })
    expect(standIn(stat, { label: 'LABEL-CANARY', value: 1, unit: 'M' }, { labelFromSheet: true })).toEqual({ label: '—', value: '—', unit: 'M' })
    expect(standIn(stat, { label: 'Mine', value: 1 }, {})).toEqual({ label: 'Mine', value: '—' })
  })
})

let A: CApp
let board = '', chatA = ''
const pages = (id: string, as: Person, q = '') => A.json(`/api/artifact-docs/${id}/pages${q}`, { as })
const share = (as: Person, p: string, body: Record<string, unknown>) => A.json('/api/files/shares', { as, ...jsonBody({ path: p, add: [], remove: [], ...body }, 'PUT') })
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex')
/** the sheet written by alice through the file service (an in-app update keeps the binding's pin) */
function writeSheet(bytes: Buffer) {
  const c = A.toolCtx('alice')
  const abs = path.join(A.team, SHEET)
  const seen = new Map<string, string>()
  if (fs.existsSync(abs)) seen.set(SHEET, sha(fs.readFileSync(abs)))
  const out = A.ctx.files.writeBytes(c, SHEET, bytes, seen, 'human')
  if (out.isError) throw new Error(out.text)
}
const sales = (n: number) => book([
  ['Month', 'Revenue'], ['Jan', 10 + n], ['Feb', 20 + n], ['Mar', 30 + n],
  [], ['Total', 60 + n * 3], ['Change', 0.1],
  [], ['Product', 'Units', 'Note'], ['Pro', 5 + n, CANARY], ['Basic', 3, 'x'],
])
const content = (): DashboardContent => ({
  tiles: [
    { layout: 'kpi', w: 1, slots: { stat: { label: 'Total' } }, bind: { file: SHEET, range: 'B6:B7' } },
    { layout: 'trend', w: 3, slots: { title: 'Monthly revenue', chart: { type: 'line' } }, bind: { file: SHEET, range: 'A1:B4' } },
    { layout: 'table', w: 2, slots: { title: 'Products' }, bind: { file: SHEET, range: 'A9:C11', link: 'AAAAAAAAAAAAAAAAAAAAAA' } },
  ],
})
const call = (a: Record<string, unknown>, as: Person = 'alice') => runArtifactDoc(A.ctx, a as never, A.toolCtx(as, A.turn(as, chatA)))
const html = (r: { body: { pages: { html: string }[] } }) => r.body.pages[0]!.html

beforeAll(async () => {
  A = await makeCApp('artifacts-sheet-bind')
  registerBuiltInTemplates()
  chatA = A.chat('alice')
  writeSheet(sales(0))
  const r = await call({ action: 'create', template: 'B1', title: 'Sales board', content: content() })
  if (r.isError) throw new Error(r.text)
  board = (r.structured as { id: string }).id
})
afterAll(async () => { setSheetReaderForTests(null); await A.close() })

describe('3. saving', () => {
  test('every binding is read as the saver and its values kept in the version; the link is the server\'s', () => {
    const o = openDoc(A.ctx, A.toolCtx('alice'), board)
    const c = o.file.content as DashboardContent
    expect(c.tiles[0]!.slots.stat).toEqual({ label: 'Total', value: 60, delta: '+0.1' })
    expect(c.tiles[1]!.slots.chart).toEqual({ type: 'line', labels: ['Jan', 'Feb', 'Mar'], series: [{ name: 'Revenue', values: [10, 20, 30] }] })
    expect(c.tiles[2]!.slots.table).toEqual({ columns: ['Product', 'Units', 'Note'], rows: [['Pro', 5, CANARY], ['Basic', 3, 'x']] })
    const links = new Set(c.tiles.map((t) => t.bind!.link))
    expect(links.size).toBe(1)
    expect(links.has('AAAAAAAAAAAAAAAAAAAAAA')).toBe(false)
    const row = A.ctx.db.query("SELECT path FROM file_shares WHERE id = ? AND state = 'live'").get([...links][0]!) as { path: string }
    expect(row.path).toBe(SHEET)
  })

  test('a sheet the saver cannot read is a problem and nothing is saved', async () => {
    fs.mkdirSync(path.join(A.team, 'users/bob'), { recursive: true })
    fs.writeFileSync(path.join(A.team, 'users/bob/b.csv'), 'a,b\n1,2\n')
    const c = content(); c.tiles = [{ layout: 'kpi', w: 1, slots: { stat: { label: 'x' } }, bind: { file: 'users/bob/b.csv', range: 'B2' } }]
    const r = await call({ action: 'create', template: 'B1', title: 'Nope', content: c })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('tiles[0].bind.file')
    expect(r.text).toContain('no spreadsheet you can read')
  })

  test('limits: 20 bound tiles a dashboard, 10,000 cells a range', async () => {
    const many = content()
    many.tiles = Array.from({ length: 21 }, () => ({ layout: 'kpi', w: 1, slots: { stat: { label: 'T' } }, bind: { file: SHEET, range: 'B6' } }))
    const r = await call({ action: 'create', template: 'B1', title: 'Many', content: many })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('at most 20')
    // (a range is cut to the cells the sheet has: the limit counts real cells)
    fs.writeFileSync(path.join(A.team, 'users/alice/big.csv'), Array.from({ length: 2001 }, (_, i) => `${i},${i},${i},${i},${i},${i}`).join('\n'))
    const big = content(); big.tiles = [{ layout: 'table', w: 2, slots: { title: 'T' }, bind: { file: 'users/alice/big.csv', range: 'A1:F2001' } }]
    const b = await call({ action: 'create', template: 'B1', title: 'Big', content: big })
    expect(b.isError).toBe(true)
    expect(b.text).toContain('at most 10000')
  })
})

describe('4. opening', () => {
  test('the owner sees the sheet as it is now, with where it came from', async () => {
    resetSheetCache()
    writeSheet(sales(100))
    const r = await pages(board, 'alice')
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ fresh: 3, saved: 0, files: [path.basename(SHEET)], failed: [] })
    expect(typeof r.body.data.readAt).toBe('string')
    expect(html(r)).toContain('105')
    // the saved version is unchanged: its file still has the values it was made with
    expect(((openDoc(A.ctx, A.toolCtx('alice'), board).file.content as DashboardContent).tiles[2]!.slots.table as { rows: unknown[][] }).rows[0]).toEqual(['Pro', 5, CANARY])
  })

  test('a viewer through the dashboard\'s share who cannot open the sheet: stand-ins, and nothing about the file', async () => {
    const s = await share('alice', docRow(A.ctx.db, board)!.path, { add: [{ subjectType: 'user', subjectId: 'bob' }] })
    expect(s.status).toBe(200)
    const r = await pages(board, 'bob')
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ fresh: 0, saved: 3, hidden: 3, files: [], failed: [], readAt: null })
    const text = JSON.stringify(r.body)
    // the saved values are the sheet's: bob may not see them either (sheet-bind.ts hideNarrower)
    expect(text).not.toContain(CANARY)
    expect(html(r)).toContain('—')
    expect(text).not.toContain('.xlsx')
    expect(text).not.toContain(`Sales ${CANARY}`)
    expect(text).not.toContain('users/alice')
    expect(html(r)).not.toContain('105')
    // a refresh is the same for them
    const f = await pages(board, 'bob', '?refresh=1')
    expect(f.body.data).toMatchObject({ fresh: 0, saved: 3, files: [] })
    expect(JSON.stringify(f.body)).not.toContain('.xlsx')
  })

  test('once bob may open the sheet himself (its own share), he sees it fresh too', async () => {
    const s = await share('alice', SHEET, { add: [{ subjectType: 'user', subjectId: 'bob' }] })
    expect(s.status).toBe(200)
    const r = await pages(board, 'bob')
    expect(r.body.data).toMatchObject({ fresh: 3, files: [path.basename(SHEET)] })
    await share('alice', SHEET, { remove: [{ subjectType: 'user', subjectId: 'bob' }] })
    expect((await pages(board, 'bob')).body.data).toMatchObject({ fresh: 0, saved: 3, hidden: 3 })
  })

  test('an older version keeps the values it was saved with; a save while bob is on the share keeps none', async () => {
    const o = openDoc(A.ctx, A.toolCtx('alice'), board)
    const e = await call({ action: 'edit', id: board, base: o.latest, patch: [{ op: 'set', path: '/tiles/1/slots/title', value: 'Revenue by month' }] })
    expect(e.isError).toBeFalsy()
    // v2 was saved while bob reads the dashboard but not the sheet: stand-ins in the file, never the sheet's values
    const v2 = openDoc(A.ctx, A.toolCtx('alice'), board).file.content as DashboardContent
    expect(v2.tiles[2]!.slots.table).toEqual(standIn(B1.layouts.table!.slots.table as never, { columns: ['Product'], rows: [] }))
    expect(JSON.stringify(v2.tiles[2]!.slots.table)).toMatch(/^\{"columns":\["—"(,"—")*\],"rows":\[\["—"/)
    expect(v2.tiles[0]!.slots.stat).toEqual({ label: 'Total', value: '—' })
    expect(JSON.stringify(v2.tiles.map((t) => t.slots))).not.toContain(CANARY)
    // alice still sees it fresh; v1 (older) is drawn from what it saved, never fresh
    expect((await pages(board, 'alice')).body.data).toMatchObject({ fresh: 3, hidden: 0 })
    const v1 = await pages(board, 'alice', '?version=1')
    expect(v1.body.data).toBeUndefined()
    expect(html(v1)).not.toContain('105')
  })

  test('a sheet replaced outside the app is noticed: the saved values, and the owner is told', async () => {
    const abs = path.join(A.team, SHEET)
    const tmp = abs + '.swap'
    fs.writeFileSync(tmp, sales(500))
    fs.renameSync(tmp, abs)
    resetSheetCache()
    const r = await pages(board, 'alice', '?refresh=1')
    expect(r.body.data).toMatchObject({ fresh: 0, saved: 3, files: [], failed: [path.basename(SHEET)] })
    expect(html(r)).not.toContain('505')
    // bob (no access) is told nothing about it
    const b = await pages(board, 'bob')
    expect(b.body.data).toMatchObject({ fresh: 0, saved: 3, hidden: 3, failed: [] })
    expect(JSON.stringify(b.body)).not.toContain('.xlsx')
  })

  test('binding it again (an edit that names the file) pins the file that is there now', async () => {
    const o = openDoc(A.ctx, A.toolCtx('alice'), board)
    const c = o.file.content as DashboardContent
    const patch = c.tiles.map((_, i) => ({ op: 'set', path: `/tiles/${i}/bind`, value: { file: SHEET, range: c.tiles[i]!.bind!.range } }))
    const e = await call({ action: 'edit', id: board, base: o.latest, patch })
    expect(e.isError).toBeFalsy()
    const r = await pages(board, 'alice')
    expect(r.body.data).toMatchObject({ fresh: 3, saved: 0 })
    expect(html(r)).toContain('505')
  })

  test('Refresh is limited per person', async () => {
    resetArtifactDocRestores()
    setSheetReaderForTests(async (_ext, _b, asks) => asks.map(() => ({ ok: true as const, sheet: 'Data', cells: [[1]] })))
    try {
      for (let i = 0; i < ARTIFACT_SHEET_REFRESHES_PER_MINUTE; i++) expect((await pages(board, 'alice', '?refresh=1')).status).toBe(200)
      expect((await pages(board, 'alice', '?refresh=1')).status).toBe(429)
      // carol cannot open the dashboard: the 404 first, never a 429
      expect((await pages(board, 'carol', '?refresh=1')).status).toBe(404)
    } finally { setSheetReaderForTests(null); resetArtifactDocRestores() }
  })
})

describe('5. copies and edit sessions', () => {
  test('Make a copy by someone who cannot open the sheet: the stand-ins stay, the bindings go', async () => {
    resetArtifactDocRestores()
    const r = await A.json(`/api/artifact-docs/${board}/copy`, { as: 'bob', ...jsonBody({}) })
    expect(r.status).toBe(200)
    const copy = openDoc(A.ctx, A.toolCtx('bob'), r.body.id).file.content as DashboardContent
    expect(copy.tiles.every((t) => !t.bind)).toBe(true)
    expect(JSON.stringify(copy)).not.toContain('users/alice')
    expect(JSON.stringify(copy)).not.toContain(CANARY)
  })

  test('an edit session masks a sheet the editor cannot open; nobody sees the link', () => {
    const o = openDoc(A.ctx, A.toolCtx('alice'), board)
    const hidden: string[] = []
    const m = maskBindings(A.ctx, B1, o.file.content, () => false, hidden) as DashboardContent
    expect(m.tiles.map((t) => t.bind?.file)).toEqual([hiddenSheet(0), hiddenSheet(1), hiddenSheet(2)])
    expect(m.tiles.every((t) => t.bind!.range === 'A1' && !t.bind!.sheet && !t.bind!.link)).toBe(true)
    expect(hidden).toContain(SHEET)
    expect(JSON.stringify(m.tiles.map((t) => t.bind))).not.toContain(CANARY)
    // one who can read it: the path, sheet and range, never the link
    const mine = maskBindings(A.ctx, B1, o.file.content, () => true, []) as DashboardContent
    expect(mine.tiles.every((t) => t.bind!.file === SHEET && !t.bind!.link)).toBe(true)
  })

  test('an older version\'s placeholders carry no index, and an edit refuses them', async () => {
    const hidden: string[] = []
    const o = openDoc(A.ctx, A.toolCtx('alice'), board)
    const m = maskBindings(A.ctx, B1, o.file.content, () => false, hidden, { older: true }) as DashboardContent
    expect(m.tiles.map((t) => t.bind?.file)).toEqual([HIDDEN_SHEET, HIDDEN_SHEET, HIDDEN_SHEET])
    // carol's AI reading version 1 in an edit session (the board shared with her) sees no indexed placeholder
    await share('alice', docRow(A.ctx.db, board)!.path, { add: [{ subjectType: 'user', subjectId: 'carol', edit: true }] })
    const chat = A.chat('carol'), turn = A.turn('carol', chat), now = new Date().toISOString()
    A.ctx.db.query("INSERT INTO artifact_edit_requests (id, doc_id, user_id, request, status, chat_id, turn_id, created_at, started_at) VALUES (?,?,?,?,'running',?,?,?,?)").run(crypto.randomUUID(), board, 'carol', 'typed', chat, turn, now, now)
    try {
      const rd = await runArtifactDoc(A.ctx, { action: 'read', id: board, version: 1 } as never, A.toolCtx('carol', turn))
      expect(rd.isError ? rd.text : '').toBe('')
      expect(rd.text).toContain(HIDDEN_SHEET)
      expect(rd.text).not.toMatch(/sheet-\d+\.xlsx/)
    } finally {
      A.ctx.db.query("UPDATE artifact_edit_requests SET status = 'done' WHERE turn_id = ?").run(turn)
      await share('alice', docRow(A.ctx.db, board)!.path, { remove: [{ subjectType: 'user', subjectId: 'carol' }] })
    }
    // an edit that writes that placeholder back is refused: nothing saved
    const bad = await call({ action: 'edit', id: board, base: o.latest, patch: [{ op: 'set', path: '/tiles/0/bind', value: { file: HIDDEN_SHEET, range: 'A1' } }] })
    expect(bad.isError).toBe(true)
    expect(bad.text).toContain('placeholder')
    expect(openDoc(A.ctx, A.toolCtx('alice'), board).latest).toBe(o.latest)
  })

  test('an edit that leaves a placeholder keeps that binding; a stray placeholder is a problem', async () => {
    const o = openDoc(A.ctx, A.toolCtx('alice'), board)
    const before = (o.file.content as DashboardContent).tiles.map((t) => t.bind!.link)
    const e = await call({ action: 'edit', id: board, base: o.latest, patch: [{ op: 'set', path: '/tiles/2/bind', value: { file: hiddenSheet(2), range: 'A1' } }, { op: 'set', path: '/tiles/0/bind', value: { file: hiddenSheet(0), range: 'A1' } }] })
    expect(e.isError).toBeFalsy()
    const after = openDoc(A.ctx, A.toolCtx('alice'), board).file.content as DashboardContent
    expect(after.tiles.map((t) => t.bind!.link)).toEqual(before)
    expect(after.tiles[2]!.bind!.range).toBe('A9:C11')
    const o2 = openDoc(A.ctx, A.toolCtx('alice'), board)
    const bad = await call({ action: 'edit', id: board, base: o2.latest, patch: [{ op: 'set', path: '/tiles/1/bind', value: { file: hiddenSheet(7), range: 'A1' } }] })
    expect(bad.isError).toBe(true)
    expect(bad.text).toContain('placeholder')
    expect(HIDDEN_SHEET).toMatch(/^\.artifact-hidden\//)
  })
})

describe('6. reading: checks first, one read at a time, limits', () => {
  test('someone who cannot open the sheet never makes the server look at it (the pin stays as it was)', async () => {
    const o = openDoc(A.ctx, A.toolCtx('alice'), board)
    const link = (o.file.content as DashboardContent).tiles[0]!.bind!.link!
    const abs = path.join(A.team, SHEET)
    // the file replaced outside the app: an open by bob must not be the one that finds it (and marks the pin dead)
    const tmp = abs + '.swap'
    fs.writeFileSync(tmp, sales(700))
    fs.renameSync(tmp, abs)
    resetSheetCache()
    await pages(board, 'bob', '')
    expect((A.ctx.db.query('SELECT state FROM file_shares WHERE id = ?').get(link) as { state: string }).state).toBe('live')
    // alice's open finds it
    const a = await pages(board, 'alice', '')
    expect(a.body.data).toMatchObject({ fresh: 0, failed: [path.basename(SHEET)] })
    expect((A.ctx.db.query('SELECT state FROM file_shares WHERE id = ?').get(link) as { state: string }).state).toBe('dead')
    // bound again for the next tests
    const c = openDoc(A.ctx, A.toolCtx('alice'), board)
    const patch = (c.file.content as DashboardContent).tiles.map((t, i) => ({ op: 'set', path: `/tiles/${i}/bind`, value: { file: SHEET, range: t.bind!.range } }))
    expect((await call({ action: 'edit', id: board, base: c.latest, patch })).isError).toBeFalsy()
  })

  test('viewers opening at once share one read; a person\'s cache-missing reads are limited', async () => {
    let n = 0
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    setSheetReaderForTests(async (_e, _b, asks) => { n++; await gate; return asks.map(() => ({ ok: true as const, sheet: 'Data', cells: [[1]] })) })
    try {
      resetSheetCache()
      const both = Promise.all([pages(board, 'alice'), pages(board, 'alice')])
      await new Promise((r) => setTimeout(r, 50))
      release()
      await both
      expect(n).toBe(1)
      resetSheetCache()
      resetArtifactDocRestores()
      for (let i = 0; i < BIND_READS_PER_MINUTE; i++) { resetSheetCache(true); await pages(board, 'alice') }
      const before = n
      resetSheetCache(true)
      const r = await pages(board, 'alice')
      expect(n).toBe(before)
      expect(r.body.data).toMatchObject({ fresh: 0, failed: [path.basename(SHEET)] })
    } finally { setSheetReaderForTests(null); resetSheetCache() }
  })

  test('one shared read: a viewer whose time ran out stops waiting, the others still get it', async () => {
    let n = 0
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    setSheetReaderForTests(async (_e, _b, asks) => { n++; await gate; return asks.map(() => ({ ok: true as const, sheet: 'Data', cells: [[1]] })) })
    try {
      resetSheetCache()
      const link = (openDoc(A.ctx, A.toolCtx('alice'), board).file.content as DashboardContent).tiles[0]!.bind!.link!
      const alice = A.ctx.files.principal('alice')
      const first = new AbortController(), second = new AbortController()
      const a = readLinked(A.ctx, alice, link, [{ range: 'B6:B7' }], { signal: first.signal })
      const b = readLinked(A.ctx, alice, link, [{ range: 'B6:B7' }], { signal: second.signal })
      await new Promise((r) => setTimeout(r, 30))
      first.abort()
      expect(await a).toMatchObject({ kind: 'failed', error: expect.stringContaining('longer than') })
      release()
      expect((await b).kind).toBe('open')
      expect(n).toBe(1)
    } finally { setSheetReaderForTests(null); resetSheetCache() }
  })

  test('saves have their own budget of cache-missing reads, and use the cache too', async () => {
    let n = 0
    setSheetReaderForTests(async (_e, _b, asks) => { n++; return asks.map(() => ({ ok: true as const, sheet: 'Data', cells: [[1]] })) })
    try {
      resetSheetCache()
      const link = (openDoc(A.ctx, A.toolCtx('alice'), board).file.content as DashboardContent).tiles[0]!.bind!.link!
      const alice = A.ctx.files.principal('alice')
      const read = (limit: 'open' | 'save') => readLinked(A.ctx, alice, link, [{ range: 'B6:B7' }], { signal: new AbortController().signal, limit })
      for (let i = 0; i < BIND_SAVE_READS_PER_MINUTE; i++) { resetSheetCache(true); expect((await read('save')).kind).toBe('open') }
      resetSheetCache(true)
      expect(await read('save')).toMatchObject({ kind: 'failed', error: expect.stringContaining('too often') })
      // opens keep their own budget
      expect((await read('open')).kind).toBe('open')
      // a save after it takes the cache (the same file): no read, and its spent budget does not matter
      const before = n
      expect((await read('save')).kind).toBe('open')
      expect(n).toBe(before)
      // so does a save through the tool, after an open read every range
      await pages(board, 'alice')
      const after = n
      const o = openDoc(A.ctx, A.toolCtx('alice'), board)
      expect((await call({ action: 'edit', id: board, base: o.latest, patch: [{ op: 'set', path: '/tiles/1/slots/title', value: 'Cached' }] })).isError).toBeFalsy()
      expect(n).toBe(after)
    } finally { setSheetReaderForTests(null); resetSheetCache() }
  })

  test('values too long for their box at open: the saved ones (the template\'s fitter decides)', async () => {
    setSheetReaderForTests(async (_e, _b, asks) => asks.map((a) => ({ ok: true as const, sheet: 'Data', cells: a.range === 'A9:C11' ? [['Product', 'Units', 'Note'], ['x'.repeat(200), 1, 'y'.repeat(200)]] : a.range === 'B6:B7' ? [[1], [2]] : [[null, 'R'], ['a', 1], ['b', 2]] })))
    try {
      resetSheetCache()
      const r = await pages(board, 'alice')
      expect(r.status).toBe(200)
      expect(html(r)).not.toContain('x'.repeat(200))
      // the table's tile shows its saved value; the other two are fresh (their file is named once, as read)
      expect(r.body.data).toMatchObject({ fresh: 2, saved: 1, files: [path.basename(SHEET)] })
    } finally { setSheetReaderForTests(null); resetSheetCache() }
  })
})

describe('7. who reads the sheet: its own share, a folder share (paused: nobody)', () => {
  const CANARY2 = 'TEAM-CANARY-5520'
  const tableOf = (n: number) => `Name,Note\nPro,${CANARY2}-${n}\nBasic,x\n`
  /** alice's board at `dir` bound to the sheet `rel` (written there first) */
  async function boardAt(dir: string, rel: string, title: string): Promise<string> {
    fs.mkdirSync(path.join(A.team, path.dirname(rel)), { recursive: true })
    fs.writeFileSync(path.join(A.team, rel), tableOf(1))
    const c: DashboardContent = { tiles: [{ layout: 'table', w: 2, slots: { title: 'T' }, bind: { file: rel, range: 'A1:B3' } }] }
    const r = await call({ action: 'create', template: 'B1', title, content: c, place: dir })
    if (r.isError) throw new Error(r.text)
    return (r.structured as { id: string }).id
  }
  const rawOf = (id: string) => fs.readFileSync(path.join(A.team, docRow(A.ctx.db, id)!.path), 'utf8')
  /** alice edits the title: a new version, sealed against the readers now */
  async function touch(id: string, title: string) {
    const o = openDoc(A.ctx, A.toolCtx('alice'), id)
    const e = await call({ action: 'edit', id, base: o.latest, patch: [{ op: 'set', path: '/tiles/0/slots/title', value: title }] })
    expect(e.isError).toBeFalsy()
  }

  test('the sheet\'s own share: its people read it, so the values are kept; fresh for them, and an older version shows its saved values', async () => {
    resetSheetCache()
    const rel = 'users/alice/Own share/g.csv'
    const id = await boardAt('users/alice/Own share', rel, 'Own share board')
    expect((await share('alice', rel, { add: [{ subjectType: 'user', subjectId: 'bob' }] })).status).toBe(200)
    expect((await share('alice', docRow(A.ctx.db, id)!.path, { add: [{ subjectType: 'user', subjectId: 'bob' }] })).status).toBe(200)
    await touch(id, 'T2')
    // bob reads the dashboard (its share) and the sheet (its share): v2 keeps the values
    expect(rawOf(id)).toContain(`${CANARY2}-1`)
    const fresh = await pages(id, 'bob')
    expect(fresh.body.data).toMatchObject({ fresh: 1, hidden: 0, files: ['g.csv'] })
    const v1 = await pages(id, 'bob', '?version=1')
    expect(v1.status).toBe(200)
    expect(JSON.stringify(v1.body)).toContain(`${CANARY2}-1`)
    // the sheet's share taken back: stand-ins again, for every version
    await share('alice', rel, { remove: [{ subjectType: 'user', subjectId: 'bob' }] })
    for (const q of ['', '?version=1']) expect(JSON.stringify((await pages(id, 'bob', q)).body)).not.toContain(CANARY2)
  })

  test('a folder share above both: its people open the sheet through it (fresh), an older version shows its saved values; paused, it opens nothing and the values are stand-ins', async () => {
    resetSheetCache()
    const dir = 'users/alice/Team data'
    const rel = `${dir}/t.csv`
    const id = await boardAt(dir, rel, 'Team board')
    const s = await share('alice', dir, { add: [{ subjectType: 'user', subjectId: 'bob' }] })
    expect(s.status).toBe(200)
    await touch(id, 'T2')
    expect(rawOf(id)).toContain(`${CANARY2}-1`)
    // bob opens the sheet through the folder share: fresh values
    // (an in-app update keeps the pin)
    const w = A.ctx.files.writeBytes(A.toolCtx('alice'), rel, Buffer.from(tableOf(2)), new Map([[rel, sha(fs.readFileSync(path.join(A.team, rel)))]]), 'human')
    if (w.isError) throw new Error(w.text)
    resetSheetCache()
    const fresh = await pages(id, 'bob')
    expect(fresh.status).toBe(200)
    expect(fresh.body.data).toMatchObject({ fresh: 1, files: ['t.csv'] })
    expect(JSON.stringify(fresh.body)).toContain(`${CANARY2}-2`)
    const v1 = await pages(id, 'bob', '?version=1')
    expect(JSON.stringify(v1.body)).toContain(`${CANARY2}-1`)
    // paused: the folder's people still count as the dashboard's readers (the safe side), never as the sheet's
    const row = A.ctx.db.query("SELECT id FROM file_shares WHERE kind = 'folder' AND path = ? AND state = 'live'").get(dir) as { id: string }
    A.ctx.db.query('UPDATE file_shares SET paused_at = ? WHERE id = ?').run(new Date().toISOString(), row.id)
    try {
      const o = openDoc(A.ctx, A.toolCtx('alice'), id)
      const h = hideNarrower(A.ctx, B1, o.file.content, o.doc.path)
      expect([...h.hidden]).toEqual([0])
      expect(JSON.stringify(h.content)).not.toContain(CANARY2)
      await touch(id, 'T3')
      expect(rawOf(id)).not.toContain(CANARY2)
    } finally { A.ctx.db.query('UPDATE file_shares SET paused_at = NULL WHERE id = ?').run(row.id) }
  })

  const folderRow = (p: string) => A.ctx.db.query("SELECT id, paused_at, folder_id FROM file_shares WHERE kind = 'folder' AND path = ? AND state = 'live'").get(p) as { id: string; paused_at: string | null; folder_id: string }
  const auditsOf = (id: string) => (A.ctx.db.query('SELECT COUNT(*) n FROM audit_log WHERE target = ?').get(`file-share:${id}`) as { n: number }).n

  test('review of #1501 L4: a transient error checking the folder never pauses the share (no audit, no notice); the values are stand-ins meanwhile', async () => {
    resetSheetCache()
    const dir = 'users/alice/Busy folder'
    const id = await boardAt(dir, `${dir}/b.csv`, 'Busy board')
    expect((await share('alice', dir, { add: [{ subjectType: 'user', subjectId: 'bob' }] })).status).toBe(200)
    const row = folderRow(dir)
    const audits = auditsOf(row.id)
    const notes = (A.ctx.db.query('SELECT COUNT(*) n FROM notification_inbox').get() as { n: number }).n
    const doc = openDoc(A.ctx, A.toolCtx('alice'), id)
    expect([...hideNarrower(A.ctx, B1, doc.file.content, doc.doc.path).hidden]).toEqual([])
    const was = folderStat.lstat
    folderStat.lstat = () => { throw Object.assign(new Error('too many open files'), { code: 'EMFILE' }) }
    try {
      const h = hideNarrower(A.ctx, B1, doc.file.content, doc.doc.path)
      expect([...h.hidden]).toEqual([0])
      expect(JSON.stringify(h.content)).not.toContain(CANARY2)
    } finally { folderStat.lstat = was }
    expect(folderRow(dir).paused_at).toBeNull()
    expect(auditsOf(row.id)).toBe(audits)
    expect((A.ctx.db.query('SELECT COUNT(*) n FROM notification_inbox').get() as { n: number }).n).toBe(notes)
    expect([...hideNarrower(A.ctx, B1, doc.file.content, doc.doc.path).hidden]).toEqual([])
  })

  test('review of #1501 L2: an outer folder share whose folder was swapped counts nobody as the sheet\'s readers (and is not paused by the check)', async () => {
    resetSheetCache()
    const outer = 'users/alice/Outer swap'
    const inner = `${outer}/Inner`
    const id = await boardAt(outer, `${inner}/s.csv`, 'Outer board')
    expect((await share('alice', outer, { add: [{ subjectType: 'user', subjectId: 'carol' }] })).status).toBe(200)
    expect((await share('alice', inner, { add: [{ subjectType: 'user', subjectId: 'bob' }] })).status).toBe(200)
    const doc = openDoc(A.ctx, A.toolCtx('alice'), id)
    // carol reads the board and, through the outer share, the sheet
    expect([...hideNarrower(A.ctx, B1, doc.file.content, doc.doc.path).hidden]).toEqual([])
    const o = folderRow(outer)
    // the outer folder is not the one shared any more (its pin differs): its people never count for the sheet
    A.ctx.db.query('UPDATE file_shares SET folder_id = ? WHERE id = ?').run('1:2:3', o.id)
    try {
      const h = hideNarrower(A.ctx, B1, doc.file.content, doc.doc.path)
      expect([...h.hidden]).toEqual([0])
      expect(JSON.stringify(h.content)).not.toContain(CANARY2)
      expect(folderRow(outer).paused_at).toBeNull()
    } finally { A.ctx.db.query('UPDATE file_shares SET folder_id = ? WHERE id = ?').run(o.folder_id, o.id) }
    expect([...hideNarrower(A.ctx, B1, doc.file.content, doc.doc.path).hidden]).toEqual([])
  })
})

describe('8. what outlives today\'s readers: comment labels, copies', () => {
  const HEAD = 'HEADER-CANARY-6610'
  /** alice's private board whose bound table comes first in its tile (its label's first words would be the sheet's) */
  async function privateBoard(title: string): Promise<string> {
    const rel = `users/alice/Labels/${title}.csv`
    fs.mkdirSync(path.join(A.team, 'users/alice/Labels'), { recursive: true })
    fs.writeFileSync(path.join(A.team, rel), `${HEAD},Amount\nPro,87123\nBasic,3\n`)
    const c = { tiles: [
      { layout: 'table', w: 2, slots: { table: { columns: ['a', 'b'], rows: [['x', 'y']] }, title: 'Plain title' }, bind: { file: rel, range: 'A1:B3' } },
      { layout: 'kpi', w: 1, slots: { stat: { value: 0, label: 'Total' } }, bind: { file: rel, range: 'B2' } },
    ] }
    const r = await call({ action: 'create', template: 'B1', title, content: c, place: 'users/alice/Labels' })
    if (r.isError) throw new Error(r.text)
    const id = (r.structured as { id: string }).id
    // private to alice: the values are kept in the version
    expect(fs.readFileSync(path.join(A.team, docRow(A.ctx.db, id)!.path), 'utf8')).toContain(HEAD)
    return id
  }

  test('a comment on a bound tile is labelled from its stand-in, never the sheet\'s cells', async () => {
    const id = await privateBoard('Label board')
    const blocks = (await A.json(`/api/artifact-docs/${id}/comments`, { as: 'alice' })).body.blocks as { slot: string; label: string }[]
    // (the KPI was written value first: its raw first words are the sheet's number)
    expect((openDoc(A.ctx, A.toolCtx('alice'), id).file.content as DashboardContent).tiles[1]!.slots.stat).toMatchObject({ value: 87123 })
    expect(blocks.find((b) => b.slot === 'tiles/0')!.label).toBe('Plain title')
    expect(blocks.find((b) => b.slot === 'tiles/1')!.label).not.toContain('87')
    for (const slot of ['tiles/0', 'tiles/1']) {
      const p = await A.json(`/api/artifact-docs/${id}/comments`, { as: 'alice', ...jsonBody({ version: 1, page: 0, slot, body: 'Check this' }) })
      expect(p.status).toBe(200)
    }
    const rows = A.ctx.db.query('SELECT slot_label FROM artifact_comments WHERE doc_id = ?').all(id) as { slot_label: string | null }[]
    expect(rows.length).toBe(2)
    for (const r of rows) { expect(r.slot_label ?? '').not.toContain(HEAD); expect(r.slot_label ?? '').not.toContain('87') }
    // and later, shared with bob, nothing of it in what he reads
    await share('alice', docRow(A.ctx.db, id)!.path, { add: [{ subjectType: 'user', subjectId: 'bob' }] })
    const seen = JSON.stringify((await A.json(`/api/artifact-docs/${id}/comments`, { as: 'bob' })).body)
    expect(seen).not.toContain(HEAD)
    expect(seen).not.toContain('87123')
  })

  test('a KPI label from the sheet is marked by the server: hidden where the sheet is narrower, kept across saves', async () => {
    resetSheetCache()
    const LABEL = 'KPI-LABEL-CANARY-5150'
    const rel = 'users/alice/Labels/kpi.csv'
    fs.mkdirSync(path.join(A.team, 'users/alice/Labels'), { recursive: true })
    fs.writeFileSync(path.join(A.team, rel), `${LABEL},4242\n`)
    const c = { tiles: [
      { layout: 'kpi', w: 1, slots: { stat: {} }, bind: { file: rel, range: 'A1:B1' } },
      // a label written by the AI stays, and a mark the content carries for it is not "false" (the schema takes only true)
      { layout: 'kpi', w: 1, slots: { stat: { label: 'Mine' } }, bind: { file: rel, range: 'B1' } },
    ] }
    const r = await call({ action: 'create', template: 'B1', title: 'Kpi label', content: c, place: 'users/alice/Labels' })
    if (r.isError) throw new Error(r.text)
    const id = (r.structured as { id: string }).id
    const saved = openDoc(A.ctx, A.toolCtx('alice'), id).file.content as DashboardContent
    expect(saved.tiles[0]!.slots.stat).toEqual({ label: LABEL, value: 4242 })
    expect(saved.tiles[0]!.bind!.labelFromSheet).toBe(true)
    expect(saved.tiles[1]!.bind!.labelFromSheet).toBeUndefined()
    const bad = await call({ action: 'create', template: 'B1', title: 'Bad mark', content: { tiles: [{ ...c.tiles[1], bind: { ...c.tiles[1]!.bind, labelFromSheet: false } }] }, place: 'users/alice/Labels' })
    expect(bad.isError).toBe(true)
    // the AI's read never shows the mark (the server's, like the pin)
    const rd = await call({ action: 'read', id })
    expect(rd.text).toContain(LABEL)
    expect(rd.text).not.toContain('labelFromSheet')
    // where the sheet is narrower than the dashboard's readers: a dash for the sheet's label, the own label stays
    const wide = hideNarrower(A.ctx, B1, saved, 'shared/x.tboard')
    expect(wide.hidden.size).toBe(2)
    expect(JSON.stringify(wide.content)).not.toContain(LABEL)
    expect((wide.content as DashboardContent).tiles[0]!.slots.stat).toEqual({ label: '—', value: '—' })
    expect((wide.content as DashboardContent).tiles[1]!.slots.stat).toEqual({ label: 'Mine', value: '—' })
    // an edit by alice that leaves the label as it was keeps the mark; one that writes her own label drops it
    const keep = await call({ action: 'edit', id, base: 1, patch: [{ op: 'set', path: '/tiles/1/slots/stat/unit', value: 'pts' }] })
    expect(keep.isError ? keep.text : '').toBe('')
    expect((openDoc(A.ctx, A.toolCtx('alice'), id).file.content as DashboardContent).tiles[0]!.bind!.labelFromSheet).toBe(true)
    const own = await call({ action: 'edit', id, base: 2, patch: [{ op: 'set', path: '/tiles/0/slots/stat/label', value: 'Revenue (mine)' }] })
    expect(own.isError ? own.text : '').toBe('')
    const after = openDoc(A.ctx, A.toolCtx('alice'), id).file.content as DashboardContent
    expect(after.tiles[0]!.bind!.labelFromSheet).toBeUndefined()
    expect(after.tiles[0]!.slots.stat).toMatchObject({ label: 'Revenue (mine)' })
    // a restore of version 1 (the saved version's own content) brings the mark back with its label
    const rs = await call({ action: 'restore', id, version: 1 })
    expect(rs.isError ? rs.text : '').toBe('')
    const back = openDoc(A.ctx, A.toolCtx('alice'), id).file.content as DashboardContent
    expect(back.tiles[0]!.bind!.labelFromSheet).toBe(true)
    expect(back.tiles[0]!.slots.stat).toMatchObject({ label: LABEL })
    // a mark the AI writes itself is not taken
    const sent = await call({ action: 'create', template: 'B1', title: 'Sent mark', content: { tiles: [{ ...c.tiles[1], bind: { ...c.tiles[1]!.bind, labelFromSheet: true } }] }, place: 'users/alice/Labels' })
    if (sent.isError) throw new Error(sent.text)
    expect((openDoc(A.ctx, A.toolCtx('alice'), (sent.structured as { id: string }).id).file.content as DashboardContent).tiles[0]!.bind!.labelFromSheet).toBeUndefined()
  })

  test('a copy that leaves a binding out keeps a stand-in there, never the values: no access by the rules (a folder share only), or a read that failed', async () => {
    resetSheetCache()
    resetArtifactDocRestores()
    const dir = 'users/alice/Copy data'
    const rel = `${dir}/c.csv`
    fs.mkdirSync(path.join(A.team, dir), { recursive: true })
    fs.writeFileSync(path.join(A.team, rel), `Name,Note\nPro,${HEAD}\nBasic,x\n`)
    const r = await call({ action: 'create', template: 'B1', title: 'Copy board', content: { tiles: [{ layout: 'table', w: 2, slots: { title: 'T' }, bind: { file: rel, range: 'A1:B3' } }] }, place: dir })
    if (r.isError) throw new Error(r.text)
    const id = (r.structured as { id: string }).id
    expect((await share('alice', dir, { add: [{ subjectType: 'user', subjectId: 'bob' }] })).status).toBe(200)
    // bob reads both through the folder share (the values shown to him), but a copy binds as the folder rules let him
    const cp = await A.json(`/api/artifact-docs/${id}/copy`, { as: 'bob', ...jsonBody({}) })
    expect(cp.status).toBe(200)
    const copy = openDoc(A.ctx, A.toolCtx('bob'), cp.body.id).file.content as DashboardContent
    expect(copy.tiles[0]!.bind).toBeUndefined()
    expect(JSON.stringify(copy)).not.toContain(HEAD)
    expect(copy.tiles[0]!.slots.table).toEqual(standIn(B1.layouts.table!.slots.table as never, {}))
    // alice's own copy while the sheet cannot be read: the binding goes, a stand-in stays
    setSheetReaderForTests(async () => { throw new Error('broken') })
    try {
      resetSheetCache()
      resetArtifactDocRestores()
      const mine = await A.json(`/api/artifact-docs/${id}/copy`, { as: 'alice', ...jsonBody({}) })
      expect(mine.status).toBe(200)
      const c2 = openDoc(A.ctx, A.toolCtx('alice'), mine.body.id).file.content as DashboardContent
      expect(c2.tiles[0]!.bind).toBeUndefined()
      expect(JSON.stringify(c2)).not.toContain(HEAD)
    } finally { setSheetReaderForTests(null); resetSheetCache() }
  })
})

describe('9. review of #1501: time limit, hard links, kept values', () => {
  const CANARY3 = 'KEPT-CANARY-1501'
  async function boardOf(title: string, files: string[], place?: string): Promise<string> {
    for (const f of files) { fs.mkdirSync(path.join(A.team, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(A.team, f), `Name,Note\nPro,${CANARY3}\nBasic,x\nTotal,42\n`) }
    const c: DashboardContent = { tiles: [
      ...files.map((f) => ({ layout: 'table', w: 2, slots: { title: 'T' }, bind: { file: f, range: 'A1:B3' } })),
      { layout: 'kpi', w: 1, slots: { stat: { label: 'Total' } }, bind: { file: files[0]!, range: 'B4' } },
    ] }
    const r = await call({ action: 'create', template: 'B1', title, content: c, ...(place ? { place } : {}) })
    if (r.isError) throw new Error(r.text)
    return (r.structured as { id: string }).id
  }

  test('past the time limit no further file is read (nor counted against the reads)', async () => {
    const id = await boardOf('Slow board', ['users/alice/slow/one.csv', 'users/alice/slow/two.csv'])
    let n = 0
    setSheetReaderForTests(async (_e, _b, asks) => { n++; await new Promise((r) => setTimeout(r, 150)); return asks.map(() => ({ ok: true as const, sheet: 'S', cells: [['a']] })) })
    setBindReadMsForTests(30)
    try {
      resetSheetCache()
      const o = openDoc(A.ctx, A.toolCtx('alice'), id)
      const r = await freshAtOpen(A.ctx, A.ctx.files.principal('alice'), B1, o.file.content)
      expect(r!.data.fresh).toBe(0)
      expect(n).toBe(1)
      await new Promise((r) => setTimeout(r, 200))
      expect(n).toBe(1)
    } finally { setBindReadMsForTests(null); setSheetReaderForTests(null); resetSheetCache() }
  })

  test('a folder share counts as the sheet\'s readers only while it would open the sheet: a hard-linked sheet is nobody\'s', async () => {
    resetSheetCache()
    const dir = 'users/alice/Linked data'
    const rel = `${dir}/h.csv`
    const id = await boardOf('Linked board', [rel], dir)
    expect((await share('alice', dir, { add: [{ subjectType: 'user', subjectId: 'bob' }] })).status).toBe(200)
    const o = openDoc(A.ctx, A.toolCtx('alice'), id)
    expect([...hideNarrower(A.ctx, B1, o.file.content, o.doc.path).hidden]).toEqual([])
    // a second link to the sheet (outside the app): open() and the folder share refuse it, so nobody counts
    const extra = path.join(A.team, 'users/alice/h-link.csv')
    fs.linkSync(path.join(A.team, rel), extra)
    try {
      const h = hideNarrower(A.ctx, B1, o.file.content, o.doc.path)
      expect([...h.hidden].sort()).toEqual([0, 1])
      expect(JSON.stringify(h.content)).not.toContain(CANARY3)
      // and nothing was marked: the check reads no file and changes no row
      expect((A.ctx.db.query("SELECT COUNT(*) n FROM file_shares WHERE path = ? AND state = 'live'").get(rel) as { n: number }).n).toBe(1)
    } finally { fs.unlinkSync(extra) }
    // the link gone, the sheet's ctime moved: its pin needs its hash checked, which a page never does: the folder rules
    // alone until someone who opens the sheet re-checks it (alice's page)
    expect([...hideNarrower(A.ctx, B1, o.file.content, o.doc.path).hidden].sort()).toEqual([0, 1])
    expect((await pages(id, 'alice')).status).toBe(200)
    expect([...hideNarrower(A.ctx, B1, o.file.content, o.doc.path).hidden]).toEqual([])
  })

  test('a binding kept as it was that cannot be read now keeps the newest version\'s values, never numbers the edit put there', async () => {
    resetSheetCache()
    const id = await boardOf('Kept board', ['users/alice/kept/k.csv'])
    const o = openDoc(A.ctx, A.toolCtx('alice'), id)
    expect((o.file.content as DashboardContent).tiles[1]!.slots.stat).toMatchObject({ label: 'Total', value: 42 })
    setSheetReaderForTests(async () => { throw new Error('broken') })
    try {
      resetSheetCache()
      const e = await call({ action: 'edit', id, base: o.latest, patch: [
        { op: 'set', path: '/tiles/1/slots/stat', value: { label: 'Total now', value: 999999, delta: '+77%', unit: 'pts' } },
        { op: 'set', path: '/tiles/0/slots/table/rows/0/1', value: 'PLANTED-1501' },
      ] })
      expect(e.isError ? e.text : '').toBe('')
    } finally { setSheetReaderForTests(null); resetSheetCache() }
    const after = openDoc(A.ctx, A.toolCtx('alice'), id)
    const c = after.file.content as DashboardContent
    expect(after.latest).toBe(o.latest + 1)
    // the tile's own words as sent, the values as saved
    expect(c.tiles[1]!.slots.stat).toEqual({ label: 'Total now', value: 42, unit: 'pts' })
    expect(JSON.stringify(c)).not.toContain('PLANTED-1501')
    expect(JSON.stringify(c)).not.toContain('999999')
    expect(JSON.stringify(c.tiles[0]!.slots.table)).toContain(CANARY3)
  })
})
