// A table slot laid out in its box (artifacts PR 4): column widths from the cells' own widths, every cell's text broken
// by the fitter (two lines at most, keep-all), numbers right-aligned, a tinted header row, hairlines between rows. The
// result is one display list `table` item: drawn as rects, lines and texts in the preview and the PDF, and written as
// one native, editable table in the PowerPoint file (engine/pptx.ts). A status table (S3) shows a cell that names a
// status (on-track / at-risk / late / done, or 정상 / 주의 / 지연 / 완료) as a tinted cell in the status colour, with
// its word, so it reads without colour too. A cell or a table that does not fit is a problem with its path.
import type { TableCell, TableItem } from '../engine/display'
import { width } from '../engine/text'
import type { StatusValue, TableValue } from '../model'
import { fmt } from './chart'
import { R, WORDS, place, type Deck } from './kit'

const PAD_WIDE = 20
const STATUS_WORDS: Record<string, StatusValue> = {
  'on-track': 'on-track', 'on track': 'on-track', 'green': 'on-track', '정상': 'on-track', '순조': 'on-track', '양호': 'on-track',
  'at-risk': 'at-risk', 'at risk': 'at-risk', 'amber': 'at-risk', 'yellow': 'at-risk', '주의': 'at-risk', '위험': 'at-risk',
  'late': 'late', 'red': 'late', 'delayed': 'late', 'blocked': 'late', '지연': 'late', '중단': 'late',
  'done': 'done', 'complete': 'done', 'completed': 'done', '완료': 'done',
}
/** The status a cell names, if any. */
export const statusOf = (v: unknown): StatusValue | null => (typeof v === 'string' ? STATUS_WORDS[v.trim().toLowerCase()] ?? null : null)
const isNumeric = (v: unknown) => typeof v === 'number' || (typeof v === 'string' && /^[-+]?[\d,.]+\s*(%|원|만원|억|건|명|개|x|×)?$/.test(v.trim()) && /\d/.test(v))
const cellText = (v: unknown) => (typeof v === 'number' ? fmt(v) : String(v ?? ''))

export interface TableOpts {
  status?: boolean
  /** smaller type, insets and rows for a narrow box (the dashboard's tiles, artifacts PR 10); off for the slides */
  compact?: boolean
  /** a cell's chip (its word and colours) instead of the four statuses (B2's task states, artifacts PR 12) */
  chip?: (v: unknown) => Chip | null
}
export interface Chip { word: string; fill: string; text: string }
const COMPACT = {
  cell: { size: 24, min: 22, weight: 400, tracking: -0.01, lh: 1.35 },
  cellHead: { size: 20, min: 20, weight: 700, tracking: 0, lh: 1.3 },
} as const

/** The table in the box (x, y, width w; at most maxH tall); problems go to `at`. */
export function layoutTable(d: Deck, v: TableValue, box: { x: number; y: number; w: number; maxH: number }, at: string, o: TableOpts = {}): { item: TableItem; h: number } {
  const p = d.pal
  const C = v.columns.length
  const cellRole = o.compact ? COMPACT.cell : R.cell, headRole = o.compact ? COMPACT.cellHead : R.cellHead
  const PAD = o.compact ? 14 : PAD_WIDE, minCol = o.compact ? 90 : 140
  const numeric = v.columns.map((_, c) => v.rows.length > 0 && v.rows.every((r) => isNumeric(r[c])))
  const chipOf = (val: unknown): Chip | null => {
    if (o.chip) return o.chip(val)
    const st = statusOf(val)
    return st ? { word: WORDS[d.lang].status[st], fill: p.status[st].fill, text: p.status[st].text } : null
  }
  const status = v.columns.map((_, c) => (!!o.status || !!o.chip) && v.rows.some((r) => chipOf(r[c])))
  // natural widths: the widest one-line text in each column, with its insets
  const nat = v.columns.map((h, c) => Math.max(
    width(h, headRole.size, 700, headRole.tracking),
    ...v.rows.map((r) => width(status[c] && chipOf(r[c]) ? chipOf(r[c])!.word : cellText(r[c]), cellRole.size, status[c] ? 700 : 400, cellRole.tracking)),
  ) * 1.1 + PAD * 2)
  const sum = nat.reduce((a, b) => a + b, 0)
  let cols = nat.map((n) => Math.max(minCol, (n / sum) * box.w))
  const k = box.w / cols.reduce((a, b) => a + b, 0)
  cols = cols.map((c) => Math.round(c * k))
  cols[C - 1] = box.w - cols.slice(0, -1).reduce((a, b) => a + b, 0)

  const cells: TableCell[][] = []
  const rows: number[] = []
  let y = box.y
  const all = [v.columns, ...v.rows] as unknown[][]
  all.forEach((row, r) => {
    const headRow = r === 0
    const role = headRow ? headRole : cellRole
    const placed = row.map((val, c) => {
      const st = !headRow && status[c] ? chipOf(val) : null
      const txt = st ? st.word : cellText(val)
      if (!txt.trim()) return null
      const color = headRow ? p.ink : st ? st.text : p.ink
      const x = box.x + cols.slice(0, c).reduce((a, b) => a + b, 0)
      const align = st || (headRow && status[c]) ? 'c' : numeric[c] ? 'r' : 'l'
      const path = headRow ? `${at}.columns[${c}]` : `${at}.rows[${r - 1}][${c}]`
      const t = place(txt, st ? { ...role, weight: 700 } : role, { x: x + PAD, y: 0, w: cols[c]! - PAD * 2, lines: 2, color, align, tabular: numeric[c], name: headRow ? 'label' : 'cell' }, (why) => d.problem(path, why))
      return { t, st }
    })
    const h = o.compact
      ? Math.max(headRow ? 44 : 50, ...placed.map((q) => (q ? q.t.h + (headRow ? 18 : 20) : 0)))
      : Math.max(headRow ? 60 : 68, ...placed.map((q) => (q ? q.t.h + (headRow ? 28 : 32) : 0)))
    cells.push(placed.map((q, c) => {
      const x = box.x + cols.slice(0, c).reduce((a, b) => a + b, 0)
      if (q) q.t.item.y = Math.round(y + (h - q.t.h) / 2)
      const fill = headRow ? p.panel : q?.st ? q.st.fill : undefined
      return { x, y, w: cols[c]!, h, ...(fill ? { fill } : {}), text: q?.t.item ?? null }
    }))
    rows.push(h)
    y += h
  })
  const h = y - box.y
  if (h > box.maxH) d.problem(`${at}.rows`, `the table is ${Math.round(h)} px tall and ${Math.round(box.maxH)} px fit: fewer rows or shorter cells (or split it over two slides)`)
  return { item: { t: 'table', x: box.x, y: box.y, cols, rows, cells, rule: { color: p.line, width: 2 }, header: true, role: 'table' }, h }
}
