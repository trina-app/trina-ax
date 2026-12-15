// The cells of a few ranges of one spreadsheet, for a dashboard bound to a sheet in Drive (artifacts/sheet-bind.ts;
// decision docs/decisions/20261214-artifacts-sheet-dashboards.md). The bytes are untrusted, so this runs only in the
// office worker (mode `sheet-range`, files/office-worker.ts: a bounded child process), never in the server process.
//   - .xlsx / .xls / .ods: SheetJS on the bytes (a zip is checked first, zip-guard.ts). Only the cached value of a
//     formula cell is taken; a formula is never calculated (a cell with no cached value is empty).
//   - .csv / .tsv: parsed here as text (UTF-8, UTF-16 with its mark, or CP949); "=SUM(A1:A3)" stays text.
// A range is A1 notation ("B2:D14", "A:C", "C5") on the named sheet (default the first), or a defined name of the
// workbook ("Sales"). At most SHEET_RANGE_CELLS cells a range: a larger one is refused, never cut silently.
// Request: 4 bytes (the JSON header's length, big-endian), the header { ext, asks: [{ sheet?, range }] }, the file's
// bytes. Answer: JSON { results: [{ ok, sheet, cells } | { ok: false, error }] }, one per ask, in order.
import * as XLSX from 'xlsx'
import { cp949Text } from '@mycel/shared/text-encoding'
import { ToolError } from '../policy/errors'
import { checkZip, isZip } from './zip-guard'
import { DEFINED_NAME, parseA1 } from './a1'

export const SHEET_RANGE_MODE = 'sheet-range'
/** cells one range may have at most */
export const SHEET_RANGE_CELLS = 10_000
/** ranges one request may ask for */
export const SHEET_RANGE_ASKS = 20
/** the extensions a range can be read from */
export const SHEET_RANGE_EXT = new Set(['xlsx', 'xls', 'ods', 'csv', 'tsv'])

/** A cell as the dashboard takes it: a number, a text (the cell's shown text for a date or a formatted number's
 * label), or empty. A boolean is its text. */
export type RangeCell = number | string | null
export interface RangeAsk { sheet?: string; range: string }
export type RangeResult = { ok: true; sheet: string; cells: RangeCell[][] } | { ok: false; error: string }

const ROWS_MAX = 1_048_576

type Grid = { name: string; cell: (r: number, c: number) => RangeCell; rows: number; cols: number }

/** A text cell: control and direction characters taken out, at most 200 characters (the dashboard's cell limit) */
const text = (s: string) => Array.from(s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\r\n\t]+/g, ' ')).slice(0, 200).join('').trim()

function xlsxCell(c: XLSX.CellObject | undefined): RangeCell {
  if (!c) return null
  // an error (#DIV/0!), or a formula with no cached value (SheetJS gives it as an error): empty, never calculated
  if (c.t === 'e' || c.t === 'z') return null
  if (c.t === 'n') {
    if (typeof c.v !== 'number' || !Number.isFinite(c.v)) return null
    // a date: its shown text ("2026-03"), never the serial number
    if (c.z && XLSX.SSF.is_date(c.z as string) && typeof c.w === 'string') return text(c.w)
    return c.v
  }
  if (c.t === 'd') return typeof c.w === 'string' ? text(c.w) : c.v instanceof Date ? c.v.toISOString().slice(0, 10) : null
  if (c.t === 'b') return c.v ? 'TRUE' : 'FALSE'
  return typeof c.v === 'string' ? text(c.v) : c.v === undefined || c.v === null ? null : text(String(c.v))
}

function workbookGrids(bytes: Uint8Array, ext: string): { grids: Grid[]; names: Map<string, string> } {
  if (ext !== 'xls') {
    if (!isZip(bytes)) throw new ToolError('not a spreadsheet this can read')
    checkZip(bytes)
  }
  // values only: no formulas, no styles, no HTML (the number formats, to tell a date); dense rows (less memory)
  const wb = XLSX.read(bytes, { type: 'buffer', dense: true, cellFormula: false, cellHTML: false, cellStyles: false, cellNF: true, cellDates: false, WTF: false })
  const grids: Grid[] = wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name]!
    const data = ((ws as { '!data'?: (XLSX.CellObject | undefined)[][] })['!data']) ?? []
    let cols = 0
    for (const row of data) if (row && row.length > cols) cols = row.length
    return { name, rows: data.length, cols, cell: (r, c) => xlsxCell(data[r]?.[c]) }
  })
  const names = new Map<string, string>()
  for (const n of wb.Workbook?.Names ?? []) if (n.Name && n.Ref && n.Sheet === undefined) names.set(n.Name.toLowerCase(), n.Ref)
  return { grids, names }
}

/** CSV / TSV records (RFC 4180 quoting) */
export function delimited(s: string, sep: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false, i = 0
  if (s.charCodeAt(0) === 0xfeff) i = 1
  for (; i < s.length; i++) {
    const ch = s[i]!
    if (quoted) {
      if (ch === '"') { if (s[i + 1] === '"') { field += '"'; i++ } else quoted = false }
      else field += ch
      continue
    }
    if (ch === '"' && field === '') quoted = true
    else if (ch === sep) { row.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
      if (rows.length > ROWS_MAX) break
    } else field += ch
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

function textOf(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch {}
  return cp949Text(bytes) ?? new TextDecoder('utf-8').decode(bytes)
}

const NUMBER = /^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/
function csvGrid(bytes: Uint8Array, ext: string): Grid {
  const rows = delimited(textOf(bytes), ext === 'tsv' ? '\t' : ',')
  let cols = 0
  for (const r of rows) if (r.length > cols) cols = r.length
  return {
    name: ext.toUpperCase(), rows: rows.length, cols,
    cell: (r, c) => {
      const v = rows[r]?.[c]
      if (v === undefined) return null
      const t = v.trim()
      if (!t) return null
      // a plain number is a number; anything else (a formula's text included) stays text, never calculated
      if (NUMBER.test(t)) { const n = Number(t); if (Number.isFinite(n)) return n }
      return text(v)
    },
  }
}

const unquote = (s: string) => (s.startsWith("'") && s.endsWith("'") ? s.slice(1, -1).replace(/''/g, "'") : s)

/** One ask on the grids: its cells, row by row (a whole-column range ends at the sheet's last row). */
function readAsk(grids: Grid[], names: Map<string, string>, a: RangeAsk): RangeResult {
  let sheetName = a.sheet
  let ref = a.range.trim()
  let box = parseA1(ref)
  if (!box) {
    // a defined name of the workbook: "Data!$A$1:$C$10"
    const def = DEFINED_NAME.test(ref) ? names.get(ref.toLowerCase()) : undefined
    if (!def) return { ok: false, error: `"${a.range.slice(0, 60)}" is not a range like "A1:D13" or a name defined in the workbook` }
    // one area on one sheet of this workbook only: "Data!$A$1:$C$10" or "'My data'!A1:C10". Several areas ("A1:B2,D1:E2"),
    // another workbook ("[1]Data!A1"), a formula or a constant: refused with the name alone (never what it refers to)
    const m = /^('(?:[^']|'')+'|[^'!,()[\]"]+)!([$A-Za-z0-9:]+)$/.exec(def.trim())
    if (!m) return { ok: false, error: `the name "${ref}" is not one range of cells on a sheet of this workbook` }
    sheetName = unquote(m[1]!)
    box = parseA1(m[2]!)
    if (!box) return { ok: false, error: `the name "${ref}" is not one range of cells on a sheet of this workbook` }
  }
  let g: Grid | undefined
  if (sheetName === undefined || sheetName === '') g = grids[0]
  else g = grids.find((x) => x.name === sheetName) ?? grids.find((x) => x.name.trim().toLowerCase() === sheetName!.trim().toLowerCase())
  if (!g) return { ok: false, error: `no sheet "${String(sheetName).slice(0, 60)}"; its sheets: ${grids.slice(0, 20).map((x) => `"${x.name}"`).join(', ')}` }
  const r1 = Math.min(box.r1, Math.max(box.r0, g.rows - 1))
  const c1 = Math.min(box.c1, Math.max(box.c0, g.cols - 1))
  const cells = (r1 - box.r0 + 1) * (c1 - box.c0 + 1)
  if (cells > SHEET_RANGE_CELLS) return { ok: false, error: `the range has ${cells} cells, at most ${SHEET_RANGE_CELLS}` }
  const out: RangeCell[][] = []
  for (let r = box.r0; r <= r1; r++) {
    const row: RangeCell[] = []
    for (let c = box.c0; c <= c1; c++) row.push(g.cell(r, c))
    out.push(row)
  }
  // rows past the last one with a value are left out (a whole-column range, or a range drawn larger than its data)
  while (out.length > 1 && out.at(-1)!.every((v) => v === null)) out.pop()
  return { ok: true, sheet: g.name, cells: out }
}

/** The ranges of one file. ToolError for a file it cannot read at all. */
export function sheetRanges(ext: string, bytes: Uint8Array, asks: RangeAsk[]): RangeResult[] {
  if (!SHEET_RANGE_EXT.has(ext)) throw new ToolError(`not a spreadsheet: .${ext}`)
  if (asks.length > SHEET_RANGE_ASKS) throw new ToolError(`at most ${SHEET_RANGE_ASKS} ranges a file`)
  let grids: Grid[], names = new Map<string, string>()
  if (ext === 'csv' || ext === 'tsv') grids = [csvGrid(bytes, ext)]
  else {
    try { ({ grids, names } = workbookGrids(bytes, ext)) } catch (e) {
      if (e instanceof ToolError) throw e
      throw new ToolError('not a spreadsheet this can read')
    }
  }
  if (!grids.length) throw new ToolError('the workbook has no sheets')
  return asks.map((a) => readAsk(grids, names, a))
}

/** The worker's mode: the request as above in, the results' JSON out. */
export function sheetRangeRequest(input: Uint8Array): Uint8Array {
  if (input.length < 4) throw new ToolError('a bad request')
  const n = new DataView(input.buffer, input.byteOffset, 4).getUint32(0)
  if (4 + n > input.length || n > 64 * 1024) throw new ToolError('a bad request')
  const head = JSON.parse(new TextDecoder().decode(input.subarray(4, 4 + n))) as { ext?: unknown; asks?: unknown }
  if (typeof head.ext !== 'string' || !Array.isArray(head.asks)) throw new ToolError('a bad request')
  const asks = head.asks.map((a: { sheet?: unknown; range?: unknown }) => ({ ...(typeof a?.sheet === 'string' ? { sheet: a.sheet.slice(0, 100) } : {}), range: typeof a?.range === 'string' ? a.range.slice(0, 260) : '' }))
  return new TextEncoder().encode(JSON.stringify({ results: sheetRanges(head.ext, input.subarray(4 + n), asks) }))
}

/** The request's bytes (artifacts/sheet-bind.ts): one buffer, the header written and the file's `size` bytes left for
 * `fill` to read into (no second copy of the file). */
export async function sheetRangeInput(ext: string, asks: RangeAsk[], size: number, fill: (into: Uint8Array) => Promise<void>): Promise<Uint8Array> {
  const head = new TextEncoder().encode(JSON.stringify({ ext, asks }))
  const out = new Uint8Array(4 + head.length + size)
  new DataView(out.buffer).setUint32(0, head.length)
  out.set(head, 4)
  await fill(out.subarray(4 + head.length))
  return out
}
