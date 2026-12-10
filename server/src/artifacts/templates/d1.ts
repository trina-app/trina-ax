// D1 보고서 (report), the artifacts design's built-in document template (§3.3, §8, §11 PR 10; decision
// docs/decisions/20261209-artifacts-templates-d1-b1.md). An original design on the brand kit's tokens, always on paper
// (a report is printed): a cover (the logo, the document number, the title over a short bar in the brand colour, the
// date and the author), a table of contents (level 1 and 2 headings), numbered headings (1, 1.1, 1.1.1) with the number
// in the brand colour, paragraphs, bullet lists, tables ("표 n."), charts as figures ("그림 n.", the slides' chart
// drawing as an inline SVG), callouts, a signature row and page breaks; every page after the cover has a running
// header (the logo and the title) and a footer (the kit's footer text, "대외비" when set, the page number). A4.
//
// One plan (`planDoc`) serves every output: the preview (static HTML, the pages as A4 sheets on screen, no script), the
// PDF (typst, d1-typst.ts: the running header and footer, page numbers, the contents with their page numbers; no browser
// and no script) and the Word file (d1-docx.ts). The plan measures
// every heading, table cell and chart label with the engine's fitter (text.ts, keep-all in Hangul) at the page's sizes,
// and estimates the pages; what does not fit is a problem with its exact path, so nothing is saved until it fits.
import type { ChartItem } from '../engine/display'
import { css, esc } from '../engine/html'
import type { BrandTokens, LayoutProblem } from '../engine/template'
import { fitText, marked, perLine, width, type Role } from '../engine/text'
import { CHART_VALUE_MAX, LIMITS, type ActionStatus, type ArtifactTemplate, type ChartValue, type DocxWriter, type DocumentContent, type PrintOptions, type PrintRenderer, type StatusValue } from '../model'
import { bound, drawChart, fmt, round2 } from './chart'
import { Deck, WORDS, type Lang } from './kit'
import { chartSvg, fontCssOf, langOfDoc, picSrc, PRINT_WORDS } from './print'
import { alpha, paletteOf, type Palette } from './theme'
import { d1Docx } from './d1-docx'
import { d1Typst } from './d1-typst'

// ── the page in CSS px (96 per inch): A4, margins 25 mm top, 22 mm at the sides and the bottom ──────────────────────
export const PAGE = { w: 794, h: 1123, top: 94, side: 83, bottom: 83 } as const
/** the text column */
export const COL = PAGE.w - PAGE.side * 2
const BODY_H = PAGE.h - PAGE.top - PAGE.bottom
/** a figure's chart is drawn in this box (display list px), then scaled to the column: ticks of 22 px read as 11.5 px */
export const CHART_BOX = { x: 0, y: 0, w: 1200, h: 560 } as const
const CHART_H = Math.round(COL * CHART_BOX.h / CHART_BOX.w)
const CELL_PAD = 10
const NUM_W = 34
// the blocks of D2–D4 (artifacts PR 12): a facts block's label column, a timeline's date and status columns, the indent
// of numbered decisions and steps, a RACI role column at least, the head of a memo's first page
export const FACT_W = 132
export const WHEN_W = 116
export const TL_GAP = 28
export const CHIP_W = 84
export const DEC_IND = 34
export const STEP_IND = 44
const RACI_MIN = 64
const MEMO_HEAD_H = 150
/** an action item's state as a chip: its words and its tone */
export const ACTION_WORDS: Record<Lang, Record<ActionStatus, string>> = {
  ko: { todo: '예정', doing: '진행 중', done: '완료', late: '지연' },
  en: { todo: 'To do', doing: 'In progress', done: 'Done', late: 'Late' },
}
export const ACTION_TONE: Record<ActionStatus, Tone> = { todo: 'todo', doing: 'on-track', done: 'done', late: 'late' }
/** a tone's colours on the page: the status colours, and the panel with muted text for "todo" */
export const toneOf = (p: Palette, t: Tone) => (t === 'todo' ? { fill: p.panel, text: p.muted, dot: p.muted } : p.status[t])

/** the type of the page, in CSS px (no step down: a document flows, so a long text takes more lines, never a smaller size) */
export const DR = {
  cover: { size: 34, min: 34, weight: 800, tracking: -0.03, lh: 1.28 },
  h1: { size: 21, min: 21, weight: 800, tracking: -0.02, lh: 1.38 },
  h2: { size: 17, min: 17, weight: 700, tracking: -0.015, lh: 1.42 },
  h3: { size: 15, min: 15, weight: 700, tracking: -0.01, lh: 1.45 },
  body: { size: 14, min: 14, weight: 400, tracking: -0.005, lh: 1.75 },
  cell: { size: 12.5, min: 12.5, weight: 400, tracking: 0, lh: 1.5 },
  cellHead: { size: 12, min: 12, weight: 700, tracking: 0, lh: 1.45 },
  caption: { size: 12, min: 12, weight: 700, tracking: 0, lh: 1.5 },
  /** the title at the top of a memo's first page (D3) */
  memo: { size: 26, min: 26, weight: 800, tracking: -0.03, lh: 1.3 },
} satisfies Record<string, Role>
const HEAD: Record<1 | 2 | 3, Role> = { 1: DR.h1, 2: DR.h2, 3: DR.h3 }

export type PlannedBlock =
  | { t: 'heading'; level: 1 | 2 | 3; num: string; id: string; text: string }
  | { t: 'para'; text: string }
  | { t: 'bullets'; items: string[] }
  | { t: 'table'; no: number; caption?: string; columns: string[]; rows: (string | number)[][]; widths: number[]; numeric: boolean[] }
  | { t: 'chart'; no: number; title?: string; value: ChartValue; chart: ChartItem }
  | { t: 'callout'; text: string; tone: 'info' | 'warn' }
  | { t: 'signature'; names: string[] }
  | { t: 'pagebreak' }
  // the blocks of D2, D3 and D4 (artifacts PR 12)
  | { t: 'facts'; rows: { label: string; value: string }[] }
  | { t: 'timeline'; caption?: string; items: { when: string; what: string; status?: StatusValue }[] }
  | { t: 'decisions'; items: string[] }
  | { t: 'steps'; items: { text: string; note?: string; warn?: string }[] }
  | GridBlock

/** A status chip's tone: the four status colours, and a neutral one for work not started. */
export type Tone = StatusValue | 'todo'
/** a cell of a table-like block: its text, and how it is marked */
export interface GridCell { text: string; chip?: Tone; raci?: 'A' | 'R' | 'CI'; strong?: boolean }
/** The table-like blocks, laid out as one table: a budget (with its computed total row), action items (status chips),
 * a RACI matrix (the letters marked), the revision history. */
export interface GridBlock {
  t: 'grid'
  kind: 'budget' | 'actions' | 'raci' | 'revisions'
  /** a budget is numbered with the tables ("표 n.") */
  no?: number
  caption?: string
  unit?: string
  columns: string[]
  rows: GridCell[][]
  widths: number[]
  align: ('l' | 'r' | 'c')[]
  /** a budget's total row (computed here from the number cells) */
  total?: GridCell[]
  /** a RACI matrix's legend */
  legend?: string
}

/** What sets a document template's pages apart (D1 보고서, D2 제안서, D3 회의록, D4 SOP; artifacts PR 12): the cover
 * kind, a table of contents or not, and the noun of its page-limit problem. */
export interface DocStyle {
  /** report: D1's cover sheet; proposal: a sheet with a band in the cover colour; sop: a document-control sheet; memo:
   * no cover sheet, the first page starts with the title and the meeting's facts */
  cover: 'report' | 'proposal' | 'sop' | 'memo'
  toc: boolean
  /** "a report holds" … "two reports" */
  noun: string
  many: string
}
export const D1_STYLE: DocStyle = { cover: 'report', toc: true, noun: 'a report holds', many: 'reports' }

export interface DocPlan {
  pal: Palette
  lang: Lang
  issues: LayoutProblem[]
  /** about how many A4 pages it prints on (the cover and the contents included) */
  pages: number
  blocks: PlannedBlock[]
  toc: { level: 1 | 2; num: string; id: string; text: string }[]
  style: DocStyle
}

const isNumeric = (v: unknown) => typeof v === 'number' || (typeof v === 'string' && /^[-+]?[\d,.]+\s*(%|x|×)?$/.test(v.trim()) && /\d/.test(v))
export const cellText = (v: unknown) => (typeof v === 'number' ? fmt(v) : String(v ?? ''))
/** the lines a text takes in a box (paragraphs by "\n"), or null when a word is wider than the box */
const linesOf = (text: string, role: Role, w: number, max = 400) => fitText(text, role, w, max, { balanced: false, notch: false })?.lines.length ?? null

/** Column widths as parts of the column (sum 1): each column's widest one-line text, every column at least 48 px. */
export function columnWidths(columns: readonly string[], rows: readonly (readonly (string | number)[])[]): number[] {
  const nat = columns.map((h, c) => Math.max(
    width(h, DR.cellHead.size, 700, 0),
    ...rows.map((r) => width(cellText(r[c]), DR.cell.size, 400, 0)),
  ) * 1.1 + CELL_PAD * 2)
  const sum = nat.reduce((a, b) => a + b, 0) || 1
  let px = nat.map((n) => Math.max(48, (n / sum) * COL))
  const k = COL / px.reduce((a, b) => a + b, 0)
  px = px.map((v) => v * k)
  return px.map((v) => Math.round((v / COL) * 10000) / 10000)
}

/** A table-like block's column widths (parts of the column): its texts' natural widths; `wide` columns take what is left
 * over (a task, a change), the others at most their natural width. */
function gridWidths(columns: readonly string[], rows: readonly GridCell[][], wide: number[]): number[] {
  // the fitter keeps 10 % room in a line (text.ts SLACK): a column 20 % wider than its widest text always fits it
  const nat = columns.map((h, c) => Math.max(40, Math.max(width(h, DR.cellHead.size, 700, 0), ...rows.map((r) => width(r[c]?.text ?? '', r[c]?.chip || r[c]?.strong ? DR.cellHead.size : DR.cell.size, r[c]?.chip || r[c]?.strong ? 700 : 400, 0))) * 1.2 + CELL_PAD * 2 + (rows.some((r) => r[c]?.chip) ? 12 : 0)))
  const fixed = nat.map((n, c) => (wide.includes(c) ? 0 : Math.min(n, COL * 0.3)))
  const left = Math.max(COL * 0.3, COL - fixed.reduce((a, b) => a + b, 0))
  const wideNat = wide.reduce((a, c) => a + nat[c]!, 0) || 1
  const px = nat.map((n, c) => (wide.includes(c) ? (left * n) / wideNat : fixed[c]!))
  const sum = px.reduce((a, b) => a + b, 0)
  return px.map((v) => Math.round((v / sum) * 10000) / 10000)
}

/** A table-like block's rows measured at its widths, each cell that does not fit with its path (`pathOf(-1, k)` the
 * header). */
function measureGrid(g: GridBlock, at: string, d: Deck, add: (h: number) => void, pathOf: (r: number, k: number) => string): void {
  add(g.caption || g.no ? 28 : 6)
  const rowH = (cells: readonly GridCell[], head: boolean, r: number) => {
    let h = 0
    cells.forEach((cell, k) => {
      if (!cell.text.trim()) return
      const role = head || cell.strong || cell.chip ? DR.cellHead : DR.cell
      const w = g.widths[k]! * COL - CELL_PAD * 2 - (cell.chip ? 12 : 0)
      const lines = linesOf(cell.text, role, w, head ? 3 : cell.chip ? 1 : 6)
      if (lines === null) d.problem(pathOf(r, k), `does not fit its column in ${head ? 3 : cell.chip ? 1 : 6} line${cell.chip ? '' : 's'} (about ${perLine(role, w)} characters a line): shorten it, or use fewer columns`)
      h = Math.max(h, (lines ?? 2) * role.size * role.lh + (cell.chip ? 6 : 0))
    })
    return h + 14
  }
  add(rowH(g.columns.map((text) => ({ text })), true, -1))
  g.rows.forEach((r, ri) => add(rowH(r, false, ri)))
  if (g.total) add(rowH(g.total, false, -2))
  add(16)
}

/** A budget: a table whose number columns get a total row the server adds up (never the AI's own sum). A column of
 * numbers with a number written as text in it is a problem at that cell, so every total adds up what it shows. */
function planBudget(b: Extract<DocumentContent['blocks'][number], { t: 'budget' }>, at: string, no: number, lang: Lang, d: Deck): GridBlock {
  const nums = b.columns.map((_, k) => b.rows.some((r) => typeof r[k] === 'number'))
  b.rows.forEach((r, ri) => r.forEach((v, k) => {
    if (nums[k] && typeof v === 'string' && v.trim()) d.problem(`${at}.rows[${ri}][${k}]`, `write the amount as a number (1200000, not "1,200,000"), so the total row adds it up; leave the cell "" when there is none`)
  }))
  if (!nums.some(Boolean)) d.problem(`${at}.rows`, 'a budget needs a column of amounts written as numbers: the server adds them up into the total row')
  // the sum of the numbers as the rows show them (rounded as fmt rounds), so the rows always add up to the total; a
  // total beyond the charts' bound (CHART_VALUE_MAX) is a problem, never Infinity or a number that lost its digits
  const sums = b.columns.map((_, k) => (nums[k] ? round2(b.rows.reduce((a, r) => a + (typeof r[k] === 'number' ? round2(r[k] as number) : 0), 0)) : null))
  sums.forEach((v, k) => { if (v !== null && !(Number.isFinite(v) && Math.abs(v) <= CHART_VALUE_MAX)) d.problem(`${at}.rows`, `column ${k + 1}'s total is beyond ${CHART_VALUE_MAX.toExponential()}: give the amounts in a larger unit, such as thousands or millions`) })
  const total: GridCell[] = sums.map((v, k) => ({ text: v === null ? (k === 0 ? WORDS[lang].total : '') : fmt(bound(v)), strong: true }))
  if (nums[0]) total[0] = { text: `${WORDS[lang].total} ${total[0]!.text}`, strong: true }
  const rows: GridCell[][] = b.rows.map((r) => r.map((v) => ({ text: typeof v === 'number' ? fmt(bound(v)) : cellText(v) })))
  const widths = columnWidths(b.columns, [...b.rows, total.map((c) => c.text)])
  return { t: 'grid', kind: 'budget', no, ...(b.caption ? { caption: b.caption } : {}), ...(b.unit ? { unit: b.unit } : {}), columns: b.columns, rows, widths, align: nums.map((n) => (n ? 'r' : 'l')), total }
}

/** The document laid out: numbers, widths, charts and the problems with their paths. Pure. */
export function planDoc(c: DocumentContent, tokens?: BrandTokens, style: DocStyle = D1_STYLE): DocPlan {
  // a report is printed: always the paper look, with the kit's colours, face, logo and footer
  // on white (a printer's paper): the kit's off-white paper is for screens; every colour only gains contrast on white
  const kit = paletteOf(tokens ? { ...tokens, theme: 'paper' } : undefined)
  const pal: Palette = { ...kit, paper: '#ffffff' }
  const lang = langOfDoc(c)
  const d = new Deck(pal, lang, 0)
  const blocks: PlannedBlock[] = []
  const toc: DocPlan['toc'] = []
  const n = [0, 0, 0]
  let tables = 0, figures = 0
  // the page estimate: blocks placed down the page; a block that does not fit what is left starts a new page, a tall
  // one (a long paragraph or table) runs on over pages
  let pages = 1, y = 0
  const add = (h: number) => {
    if (y > 0 && y + h > BODY_H) { pages++; y = 0 }
    y += h
    while (y > BODY_H) { pages++; y -= BODY_H }
  }
  if (style.cover === 'memo') add(MEMO_HEAD_H)
  if (!fitText(c.meta.title, style.cover === 'memo' ? DR.memo : DR.cover, COL, style.cover === 'memo' ? 2 : 3, { notch: false })) d.problem('meta.title', style.cover === 'memo' ? `${[...c.meta.title].length} characters do not fit 2 lines at the top of the first page (about ${perLine(DR.memo, COL) * 2} fit): shorten it` : `${[...c.meta.title].length} characters do not fit 3 lines on the cover (about ${perLine(DR.cover, COL) * 3} fit): shorten it`)

  c.blocks.forEach((b, i) => {
    const at = `blocks[${i}]`
    switch (b.t) {
      case 'heading': {
        if (b.level >= 2 && n[0] === 0) d.problem(`${at}.level`, `a level ${b.level} heading needs a level 1 heading before it`)
        else if (b.level === 3 && n[1] === 0) d.problem(`${at}.level`, 'a level 3 heading needs a level 2 heading before it (since the last level 1)')
        n[b.level - 1]!++
        for (let k = b.level; k < 3; k++) n[k] = 0
        const num = n.slice(0, b.level).join('.')
        const id = `h-${i}`
        const lines = linesOf(b.text, HEAD[b.level], COL - NUM_W, 2)
        if (lines === null) d.problem(`${at}.text`, `${[...b.text].length} characters do not fit 2 lines (about ${perLine(HEAD[b.level], COL - NUM_W) * 2} fit): shorten it`)
        add((b.level === 1 ? 30 : b.level === 2 ? 20 : 14) + (lines ?? 2) * HEAD[b.level].size * HEAD[b.level].lh + 8)
        if (b.level <= 2) toc.push({ level: b.level as 1 | 2, num, id, text: b.text })
        blocks.push({ t: 'heading', level: b.level, num, id, text: b.text })
        return
      }
      case 'para': {
        for (const part of b.text.split('\n').filter((s) => s.trim())) add((linesOf(part, DR.body, COL) ?? 4) * DR.body.size * DR.body.lh + 10)
        blocks.push({ t: 'para', text: b.text })
        return
      }
      case 'bullets': {
        for (const it of b.items) add((linesOf(it, DR.body, COL - 22) ?? 2) * DR.body.size * DR.body.lh + 4)
        add(8)
        blocks.push({ t: 'bullets', items: b.items })
        return
      }
      case 'table': {
        const no = ++tables
        const widths = columnWidths(b.columns, b.rows)
        const numeric = b.columns.map((_, k) => b.rows.length > 0 && b.rows.every((r) => isNumeric(r[k])))
        add(28)
        const rowH = (cells: readonly unknown[], head: boolean, pathOf: (k: number) => string) => {
          let h = 0
          cells.forEach((v, k) => {
            const txt = cellText(v)
            if (!txt.trim()) return
            const role = head ? DR.cellHead : DR.cell
            const w = widths[k]! * COL - CELL_PAD * 2
            const lines = linesOf(txt, role, w, head ? 3 : 6)
            if (lines === null) d.problem(pathOf(k), `does not fit its column in ${head ? 3 : 6} lines (about ${perLine(role, w)} characters a line): shorten it, or use fewer columns`)
            h = Math.max(h, (lines ?? 2) * role.size * role.lh)
          })
          return h + 14
        }
        add(rowH(b.columns, true, (k) => `${at}.columns[${k}]`))
        b.rows.forEach((r, ri) => add(rowH(r, false, (k) => `${at}.rows[${ri}][${k}]`)))
        add(16)
        blocks.push({ t: 'table', no, ...(b.caption ? { caption: b.caption } : {}), columns: b.columns, rows: b.rows, widths, numeric })
        return
      }
      case 'chart': {
        const no = ++figures
        const value: ChartValue = { type: b.type, labels: b.labels, series: b.series, ...(b.title ? { title: b.title } : {}) }
        const chart = drawChart(d, value, CHART_BOX, at)
        add(CHART_H + 28 + 16)
        blocks.push({ t: 'chart', no, ...(b.title ? { title: b.title } : {}), value, chart })
        return
      }
      case 'callout': {
        add((linesOf(b.text, DR.body, COL - 40) ?? 3) * DR.body.size * DR.body.lh + 40)
        blocks.push({ t: 'callout', text: b.text, tone: b.tone ?? 'info' })
        return
      }
      case 'signature': {
        const w = Math.min(120, COL / (b.names.length + 1)) - 12
        b.names.forEach((name, k) => { if (linesOf(name, DR.cellHead, w, 1) === null) d.problem(`${at}.names[${k}]`, `does not fit its box on one line (about ${perLine(DR.cellHead, w)} characters): shorten it`) })
        add(116)
        blocks.push({ t: 'signature', names: b.names })
        return
      }
      case 'facts': {
        b.rows.forEach((r, k) => {
          if (linesOf(r.label, DR.cellHead, FACT_W - CELL_PAD * 2, 1) === null) d.problem(`${at}.rows[${k}].label`, `does not fit its column on one line (about ${perLine(DR.cellHead, FACT_W - CELL_PAD * 2)} characters): shorten it`)
          const lines = linesOf(r.value, DR.cell, COL - FACT_W - CELL_PAD * 2, 6)
          if (lines === null) d.problem(`${at}.rows[${k}].value`, `does not fit 6 lines (about ${perLine(DR.cell, COL - FACT_W - CELL_PAD * 2) * 6} characters): shorten it`)
          add((lines ?? 2) * DR.cell.size * DR.cell.lh + 14)
        })
        add(20)
        blocks.push({ t: 'facts', rows: b.rows })
        return
      }
      case 'timeline': {
        const hasStatus = b.items.some((it) => it.status)
        const whatW = COL - WHEN_W - TL_GAP - (hasStatus ? CHIP_W : 0)
        if (b.caption) add(28)
        b.items.forEach((it, k) => {
          if (linesOf(it.when, DR.cellHead, WHEN_W - 8, 1) === null) d.problem(`${at}.items[${k}].when`, `does not fit its column on one line (about ${perLine(DR.cellHead, WHEN_W - 8)} characters): shorten it`)
          const lines = linesOf(it.what, DR.body, whatW, 3)
          if (lines === null) d.problem(`${at}.items[${k}].what`, `does not fit 3 lines (about ${perLine(DR.body, whatW) * 3} characters): shorten it`)
          add((lines ?? 2) * DR.body.size * DR.body.lh + 12)
        })
        add(16)
        blocks.push({ t: 'timeline', ...(b.caption ? { caption: b.caption } : {}), items: b.items })
        return
      }
      case 'decisions': {
        b.items.forEach((it, k) => {
          const lines = linesOf(it, DR.body, COL - DEC_IND, 6)
          if (lines === null) d.problem(`${at}.items[${k}]`, `does not fit 6 lines (about ${perLine(DR.body, COL - DEC_IND) * 6} characters): shorten it`)
          add((lines ?? 2) * DR.body.size * DR.body.lh + 10)
        })
        add(12)
        blocks.push({ t: 'decisions', items: b.items })
        return
      }
      case 'steps': {
        b.items.forEach((it, k) => {
          const lines = linesOf(it.text, DR.body, COL - STEP_IND, 6)
          if (lines === null) d.problem(`${at}.items[${k}].text`, `does not fit 6 lines (about ${perLine(DR.body, COL - STEP_IND) * 6} characters): shorten it`)
          let h = (lines ?? 2) * DR.body.size * DR.body.lh + 14
          for (const key of ['note', 'warn'] as const) {
            const v = it[key]
            if (!v) continue
            const nl = linesOf(v, DR.cell, COL - STEP_IND - 28, 4)
            if (nl === null) d.problem(`${at}.items[${k}].${key}`, `does not fit 4 lines (about ${perLine(DR.cell, COL - STEP_IND - 28) * 4} characters): shorten it`)
            h += (nl ?? 2) * DR.cell.size * DR.cell.lh + 20
          }
          add(h)
        })
        add(12)
        blocks.push({ t: 'steps', items: b.items })
        return
      }
      case 'budget': {
        const g = planBudget(b, at, ++tables, lang, d)
        measureGrid(g, at, d, add, (r, k) => (r === -1 ? `${at}.columns[${k}]` : r === -2 ? `${at}.rows` : `${at}.rows[${r}][${k}]`))
        blocks.push(g)
        return
      }
      case 'actions': {
        const W = PRINT_WORDS[lang]
        const rows: GridCell[][] = b.items.map((it, k) => [{ text: String(k + 1) }, { text: it.task }, { text: it.owner }, { text: it.due }, { text: ACTION_WORDS[lang][it.status], chip: ACTION_TONE[it.status] }])
        const columns = ['#', W.task, W.owner, W.due, W.status]
        const g: GridBlock = { t: 'grid', kind: 'actions', columns, rows, widths: gridWidths(columns, rows, [1]), align: ['r', 'l', 'l', 'l', 'c'] }
        const field = ['', '.task', '.owner', '.due', '.status']
        measureGrid(g, at, d, add, (r, k) => (r < 0 ? at : `${at}.items[${r}]${field[k]}`))
        blocks.push(g)
        return
      }
      case 'raci': {
        const W = PRINT_WORDS[lang]
        const rows: GridCell[][] = b.rows.map((r) => [{ text: r.task }, ...r.cells.map((x): GridCell => ({ text: x, ...(x ? { raci: x.split('/').includes('A') ? 'A' as const : x.split('/').includes('R') ? 'R' as const : 'CI' as const } : {}) }))])
        const columns = [W.task, ...b.roles]
        const roleW = b.roles.map((r) => Math.max(RACI_MIN, width(r, DR.cellHead.size, 700, 0) * 1.2 + CELL_PAD * 2))
        const taskW = COL - roleW.reduce((a, x) => a + x, 0)
        if (taskW < 140) d.problem(`${at}.roles`, `${b.roles.length} roles leave ${Math.max(0, Math.round(taskW))} px for the tasks (140 needed): fewer or shorter role names`)
        const widths = [Math.max(140, taskW), ...roleW].map((v, _, a) => Math.round((v / a.reduce((x, y) => x + y, 0)) * 10000) / 10000)
        const g: GridBlock = { t: 'grid', kind: 'raci', columns, rows, widths, align: ['l', ...b.roles.map(() => 'c' as const)], legend: W.raci }
        measureGrid(g, at, d, add, (r, k) => (r < 0 ? (k === 0 ? `${at}.rows` : `${at}.roles[${k - 1}]`) : k === 0 ? `${at}.rows[${r}].task` : `${at}.rows[${r}].cells[${k - 1}]`))
        add(22)
        blocks.push(g)
        return
      }
      case 'revisions': {
        const W = PRINT_WORDS[lang]
        const rows: GridCell[][] = b.items.map((it) => [{ text: it.version, strong: true }, { text: it.date }, { text: it.author }, { text: it.change }])
        const columns = [W.version, W.date, W.author, W.change]
        const g: GridBlock = { t: 'grid', kind: 'revisions', columns, rows, widths: gridWidths(columns, rows, [3]), align: ['l', 'l', 'l', 'l'] }
        const field = ['version', 'date', 'author', 'change']
        measureGrid(g, at, d, add, (r, k) => (r < 0 ? at : `${at}.items[${r}].${field[k]}`))
        blocks.push(g)
        return
      }
      case 'pagebreak': {
        if (i === c.blocks.length - 1) d.problem(at, 'a page break at the end makes an empty page: remove it')
        else if (c.blocks[i + 1]?.t === 'pagebreak') d.problem(at, 'two page breaks in a row make an empty page: remove one')
        if (y > 0) { pages++; y = 0 }
        blocks.push({ t: 'pagebreak' })
        return
      }
    }
  })
  // the cover and the contents (about 30 px a line)
  const tocPages = style.toc && toc.length ? Math.max(1, Math.ceil((toc.length * 30 + 60) / BODY_H)) : 0
  const total = (style.cover === 'memo' ? 0 : 1) + tocPages + pages
  if (total > LIMITS.document.pages) d.problem('blocks', `about ${total} A4 pages; ${style.noun} at most ${LIMITS.document.pages}: make it shorter, or split it into two ${style.many}`)
  return { pal, lang, issues: d.issues, pages: total, blocks, toc: style.toc ? toc : [], style }
}

// ── HTML ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** a text with *stars* as the accent, escaped */
function runs(raw: string): string {
  const { text, accent } = marked(raw)
  let out = '', cur: boolean | null = null, buf = ''
  const flush = () => { if (buf) out += cur ? `<b class="acc">${esc(buf)}</b>` : esc(buf); buf = '' }
  ;[...text].forEach((ch, i) => { const a = accent[i] ?? false; if (a !== cur) { flush(); cur = a } buf += ch })
  flush()
  return out
}
const paras = (text: string) => text.split('\n').filter((s) => s.trim()).map((s) => `<p>${runs(s)}</p>`).join('')

function docStyle(p: Palette): string {
  const warn = p.status['at-risk']
  const v = `:root{--paper:${css(p.paper)};--ink:${css(p.ink)};--muted:${css(p.muted)};--line:${css(p.line)};--panel:${css(p.panel)};--accent:${css(p.accent)};--mark:${css(p.mark)};--soft:${css(alpha(p.mark, 0.07))};--warn:${css(warn.dot)};--warn-soft:${css(warn.fill)};--seal:${css(p.status.late.text)};--font:${fontCssOf(p.font)}}`
  const base = `*{box-sizing:border-box}
html{background:#e7e6e2}
body{margin:0;font-family:var(--font);color:var(--ink);font-size:14px;line-height:1.75;-webkit-font-smoothing:antialiased;font-synthesis:none;word-break:keep-all;overflow-wrap:anywhere;line-break:strict}
.sheet{position:relative;width:${PAGE.w}px;min-height:${PAGE.h}px;margin:24px auto;padding:${PAGE.top}px ${PAGE.side}px ${PAGE.bottom}px;background:var(--paper);box-shadow:0 1px 2px rgba(0,0,0,.06),0 10px 30px rgba(0,0,0,.08)}
.cover{display:flex;flex-direction:column}
.cover .top{display:flex;align-items:center;justify-content:space-between;min-height:40px}
.cover .logo{height:36px;width:auto;max-width:220px;object-fit:contain;display:block}
.cover .no{font-size:12px;color:var(--muted);letter-spacing:.02em;font-variant-numeric:tabular-nums}
.cover .mid{margin-top:200px}
.cover .bar{width:64px;height:6px;background:var(--mark);border-radius:3px;margin-bottom:28px}
.cover h1{font-size:${DR.cover.size}px;line-height:${DR.cover.lh};font-weight:800;letter-spacing:-.03em;margin:0}
.cover dl{margin:auto 0 0;display:grid;grid-template-columns:max-content 1fr;gap:6px 24px;font-size:13px;padding-top:20px;border-top:1px solid var(--line)}
.cover dt{color:var(--muted)}.cover dd{margin:0;font-weight:700}
.cover .conf{margin-top:18px;font-size:12px;font-weight:800;color:var(--seal);letter-spacing:.08em}
.toc h2{font-size:20px;font-weight:800;letter-spacing:-.02em;margin:0 0 20px;padding-bottom:12px;border-bottom:2px solid var(--ink)}
.toc ol{list-style:none;margin:0;padding:0}
.toc li{display:flex;align-items:baseline;gap:10px;padding:7px 0;border-bottom:1px solid var(--line)}
.toc li.l2{padding-left:${NUM_W}px;font-size:13px;color:var(--muted)}
.toc .n{min-width:${NUM_W - 10}px;color:var(--accent);font-weight:700;font-variant-numeric:tabular-nums}
.toc a{color:inherit;text-decoration:none;flex:1;display:flex;gap:8px}
.toc a::after{content:"";flex:1}
.rh{display:flex;align-items:center;justify-content:space-between;gap:16px;font-size:10.5px;color:var(--muted);padding-bottom:10px;border-bottom:1px solid var(--line);margin:-40px 0 28px}
.rh img{height:20px;width:auto;max-width:140px;object-fit:contain;display:block}
.rh span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rf{display:flex;justify-content:space-between;gap:16px;font-size:10.5px;color:var(--muted);border-top:1px solid var(--line);padding-top:10px;margin-top:40px}
.rf .c{color:var(--seal);font-weight:800;letter-spacing:.06em;margin-left:12px}
h2.h{display:flex;gap:10px;align-items:baseline;margin:0;letter-spacing:-.02em;break-after:avoid}
h2.h .n{min-width:${NUM_W - 10}px;color:var(--accent);font-variant-numeric:tabular-nums}
h2.l1{font-size:${DR.h1.size}px;line-height:${DR.h1.lh};font-weight:800;margin:30px 0 10px;padding-bottom:8px;border-bottom:1px solid var(--line)}
h2.l2{font-size:${DR.h2.size}px;line-height:${DR.h2.lh};font-weight:700;margin:22px 0 8px}
h2.l3{font-size:${DR.h3.size}px;line-height:${DR.h3.lh};font-weight:700;margin:16px 0 6px}
main>h2.l1:first-child,main>.rh+h2.l1{margin-top:0}
p{margin:0 0 10px}
ul{margin:0 0 12px;padding-left:22px}li{margin:0 0 4px}li::marker{color:var(--mark)}
.acc{color:var(--accent);font-weight:700}
figure{margin:18px 0 20px;break-inside:avoid}
figcaption{font-size:${DR.caption.size}px;font-weight:700;color:var(--ink);margin:0 0 8px}
figcaption .k{color:var(--accent);margin-right:6px}
figure.fig figcaption{margin:10px 0 0}
svg.chart{display:block;width:100%;height:auto;overflow:visible}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:${DR.cell.size}px;line-height:${DR.cell.lh}}
thead{display:table-header-group}tr{break-inside:avoid}
th{background:var(--panel);font-size:${DR.cellHead.size}px;font-weight:700;text-align:left;border-top:1.5px solid var(--ink)}
td,th{padding:7px ${CELL_PAD}px;border-bottom:1px solid var(--line);vertical-align:top}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.callout{margin:16px 0;padding:14px 18px;background:var(--soft);border-left:3px solid var(--mark);border-radius:0 10px 10px 0;break-inside:avoid}
.callout.warn{background:var(--warn-soft);border-left-color:var(--warn)}
.callout p:last-child{margin:0}
.sign{display:flex;justify-content:flex-end;margin:28px 0 12px;break-inside:avoid}
.sign table{width:auto;table-layout:auto}
.sign th{border-top:1px solid var(--line);border-left:1px solid var(--line);text-align:center;min-width:92px;font-size:11.5px}
.sign th:first-child{min-width:0;background:var(--paper);color:var(--muted);writing-mode:vertical-rl;letter-spacing:.3em;padding:8px 6px}
.sign td{height:64px;border-left:1px solid var(--line);border-right:1px solid var(--line)}
.pb{break-after:page}
`
  const screen = `.pb{height:0;border-top:1px dashed var(--line);margin:28px -24px}
@media (max-width:${PAGE.w + 20}px){html{background:var(--paper)}.sheet{width:auto;min-height:0;margin:0;padding:28px 20px;box-shadow:none;border-bottom:8px solid #e7e6e2}.cover .mid{margin-top:72px}.cover dl{margin-top:48px}.rh{margin-top:0}}
`
  return v + base + screen
}

/** The CSS of D2–D4's covers and blocks (artifacts PR 12); D1's page is left as it was. */
function styleMore(p: Palette): string {
  const tones = (['on-track', 'at-risk', 'late', 'done', 'todo'] as const).map((t) => { const c = toneOf(p, t); return `.t-${t}{background:${css(c.fill)};color:${css(c.text)}}.s-${t} .d{background:${css(c.dot)};border-color:${css(c.dot)}}` }).join('')
  return `:root{--cover:${css(p.cover)};--on-cover:${css(p.onCover)};--on-cover-muted:${css(p.onCoverMuted)}}
.chip{display:inline-block;padding:1px 9px;border-radius:999px;font-size:11px;font-weight:700;line-height:1.6;white-space:nowrap}${tones}
table.facts{margin:4px 0 20px;table-layout:fixed}
table.facts th{background:var(--panel);border-top:0;color:var(--muted);font-size:${DR.cellHead.size}px;vertical-align:top}
table.facts td{font-weight:600}
table.facts tr:first-child th,table.facts tr:first-child td{border-top:1.5px solid var(--ink)}
.tl ol{list-style:none;margin:0;padding:0;position:relative}
.tl li{display:grid;grid-template-columns:${WHEN_W}px ${TL_GAP}px 1fr auto;align-items:baseline;padding:0 0 12px;position:relative}
.tl li::before{content:"";position:absolute;left:${WHEN_W + TL_GAP / 2 - 1}px;top:12px;bottom:-6px;width:2px;background:var(--line)}
.tl li:last-child::before{display:none}
.tl .w{font-size:${DR.cellHead.size}px;font-weight:700;color:var(--accent);font-variant-numeric:tabular-nums}
.tl .d{width:12px;height:12px;border-radius:50%;border:2.5px solid var(--mark);background:var(--paper);justify-self:center;position:relative;z-index:1;top:1px}
.tl .s-done .d{background:var(--mark)}
.tl .chip{margin-left:12px}
ol.dec{list-style:none;margin:6px 0 16px;padding:0}
ol.dec li{display:flex;gap:12px;align-items:baseline;padding:8px 0;border-bottom:1px solid var(--line)}
ol.dec li:first-child{border-top:1.5px solid var(--ink)}
ol.dec .n{flex:none;width:22px;height:22px;border-radius:6px;background:var(--mark);color:var(--paper);font-size:12px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;position:relative;top:-1px}
ol.steps{list-style:none;margin:6px 0 16px;padding:0;counter-reset:s}
ol.steps>li{display:flex;gap:14px;padding:0 0 16px;break-inside:avoid}
ol.steps .n{flex:none;width:30px;height:30px;border-radius:50%;border:2px solid var(--mark);color:var(--accent);font-weight:800;font-size:14px;display:inline-flex;align-items:center;justify-content:center;font-variant-numeric:tabular-nums}
ol.steps>li>div{flex:1;min-width:0;padding-top:2px}
ol.steps p{margin:0 0 6px}
ol.steps .note,ol.steps .warn{font-size:${DR.cell.size}px;line-height:${DR.cell.lh};padding:8px 12px;border-radius:8px;background:var(--panel)}
ol.steps .warn{background:var(--warn-soft);border-left:3px solid var(--warn);border-radius:0 8px 8px 0}
ol.steps .note b,ol.steps .warn b{margin-right:8px}
ol.steps .warn b{color:var(--seal)}
td.c,th.c{text-align:center}
tr.sum td{border-top:1.5px solid var(--ink);background:var(--panel);font-weight:700}
figcaption .u{float:right;font-weight:400;color:var(--muted)}
.r-a{display:inline-block;min-width:26px;padding:0 6px;border-radius:6px;background:var(--soft);color:var(--accent);font-weight:800}
.r-r{font-weight:800}.r-ci{color:var(--muted)}
.legend{font-size:11px;color:var(--muted);margin:6px 0 0}
.pcover{padding-top:0}
.pcover .band{margin:0 -${PAGE.side}px;padding:${PAGE.top}px ${PAGE.side}px 56px;background:var(--cover);color:var(--on-cover);min-height:520px;display:flex;flex-direction:column}
.pcover .kick{font-size:12px;font-weight:800;letter-spacing:.24em;text-transform:uppercase;color:var(--on-cover-muted)}
.pcover .band .no{margin-left:auto;font-size:12px;color:var(--on-cover-muted);font-variant-numeric:tabular-nums}
.pcover .band .top{display:flex;align-items:center}
.pcover h1{margin-top:auto;color:var(--on-cover)}
/* the accent words on the band in the cover's own text colour, as the PDF and Word covers draw them (the accent can be
   the band's colour) */
.pcover h1 .acc{color:var(--on-cover)}
/* a phone: the band reaches the sheet's narrower edges (the sheet's phone padding, below), never past the screen */
@media (max-width:${PAGE.w + 20}px){.pcover .band{margin:0 -20px;padding:28px 20px 36px;min-height:380px}}
.pcover .rule{width:64px;height:6px;border-radius:3px;background:var(--on-cover);opacity:.85;margin:0 0 24px}
.pcover .foot{margin-top:auto;display:flex;align-items:flex-end;justify-content:space-between;gap:24px}
.pcover .foot dl{margin:0;border-top:0;padding-top:0}
.scover .kick,.mh .kick{font-size:12px;font-weight:800;letter-spacing:.2em;text-transform:uppercase;color:var(--accent)}
.scover .mid{margin-top:150px}
.scover table.ctl{margin-top:auto;table-layout:fixed}
.scover table.ctl th{width:132px;background:var(--panel);color:var(--muted);font-size:12px;border-top:0}
.scover table.ctl td{font-weight:700;font-variant-numeric:tabular-nums}
.scover table.ctl tr:first-child th,.scover table.ctl tr:first-child td{border-top:1.5px solid var(--ink)}
.mh{display:grid;grid-template-columns:1fr auto;gap:6px 24px;align-items:start;padding-bottom:16px;margin-bottom:18px;border-bottom:2px solid var(--ink)}
.mh .logo{height:28px;width:auto;max-width:180px;object-fit:contain;grid-row:1 / span 2;grid-column:2}
.mh h1{font-size:${DR.memo.size}px;line-height:${DR.memo.lh};font-weight:800;letter-spacing:-.03em;margin:4px 0 0}
.mh .by{grid-column:1 / -1;font-size:12px;color:var(--muted);display:flex;gap:16px;flex-wrap:wrap}
.mh .by b{color:var(--seal);letter-spacing:.06em}
`
}

function blockHtml(b: PlannedBlock, k: number, lang: Lang): string {
  const W = PRINT_WORDS[lang]
  switch (b.t) {
    case 'heading': return `<h2 class="h l${b.level}" id="${esc(b.id)}"><span class="n">${esc(b.num)}</span><span>${runs(b.text)}</span></h2>`
    case 'para': return paras(b.text)
    case 'bullets': return `<ul>${b.items.map((it) => `<li>${runs(it)}</li>`).join('')}</ul>`
    case 'table': {
      const cols = b.widths.map((w) => `<col style="width:${Math.round(w * 10000) / 100}%">`).join('')
      const head = b.columns.map((c, i) => `<th${b.numeric[i] ? ' class="n"' : ''}>${esc(c)}</th>`).join('')
      const body = b.rows.map((r) => `<tr>${r.map((v, i) => `<td${b.numeric[i] ? ' class="n"' : ''}>${esc(cellText(v))}</td>`).join('')}</tr>`).join('')
      return `<figure class="tbl"><figcaption><span class="k">${esc(`${W.table} ${b.no}.`)}</span>${b.caption ? esc(b.caption) : ''}</figcaption><table><colgroup>${cols}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></figure>`
    }
    case 'chart': {
      const label = `${W.figure} ${b.no}${b.title ? `. ${b.title}` : ''}`
      return `<figure class="fig">${chartSvg(b.chart.draw, CHART_BOX, `f${k}`, label)}<figcaption><span class="k">${esc(`${W.figure} ${b.no}.`)}</span>${b.title ? esc(b.title) : ''}</figcaption></figure>`
    }
    case 'callout': return `<aside class="callout${b.tone === 'warn' ? ' warn' : ''}">${paras(b.text)}</aside>`
    case 'signature': return `<div class="sign"><table><tr><th rowspan="2">${esc(W.approval)}</th>${b.names.map((n) => `<th>${esc(n)}</th>`).join('')}</tr><tr>${b.names.map(() => '<td></td>').join('')}</tr></table></div>`
    case 'pagebreak': return '<div class="pb"></div>'
    case 'facts': return `<table class="facts"><colgroup><col style="width:${FACT_W}px"><col></colgroup><tbody>${b.rows.map((r) => `<tr><th scope="row">${esc(r.label)}</th><td>${esc(r.value)}</td></tr>`).join('')}</tbody></table>`
    case 'timeline': return `<figure class="tl">${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}<ol>${b.items.map((it) => `<li${it.status ? ` class="s-${it.status}"` : ''}><span class="w">${esc(it.when)}</span><span class="d" aria-hidden="true"></span><span class="x">${runs(it.what)}</span>${it.status ? `<span class="chip t-${it.status}">${esc(WORDS[lang].status[it.status])}</span>` : ''}</li>`).join('')}</ol></figure>`
    case 'decisions': return `<ol class="dec">${b.items.map((it, i) => `<li><span class="n">${i + 1}</span><span>${runs(it)}</span></li>`).join('')}</ol>`
    case 'steps': return `<ol class="steps">${b.items.map((it, i) => `<li><span class="n">${i + 1}</span><div><p>${runs(it.text)}</p>${it.note ? `<p class="note"><b>${esc(W.note)}</b>${runs(it.note)}</p>` : ''}${it.warn ? `<p class="warn"><b>${esc(W.warn)}</b>${runs(it.warn)}</p>` : ''}</div></li>`).join('')}</ol>`
    case 'grid': return gridHtml(b, lang)
  }
}

/** a table-like block (budget, action items, RACI, revisions) as a table */
function gridHtml(b: GridBlock, lang: Lang): string {
  const W = PRINT_WORDS[lang]
  const cols = b.widths.map((w) => `<col style="width:${Math.round(w * 10000) / 100}%">`).join('')
  const cls = (k: number) => (b.align[k] === 'r' ? ' class="n"' : b.align[k] === 'c' ? ' class="c"' : '')
  const cell = (c: GridCell, k: number, tag = 'td') => {
    const inner = c.chip ? `<span class="chip t-${c.chip}">${esc(c.text)}</span>` : c.raci ? `<span class="r-${c.raci.toLowerCase()}">${esc(c.text)}</span>` : c.strong ? `<b>${esc(c.text)}</b>` : esc(c.text)
    return `<${tag}${cls(k)}>${inner}</${tag}>`
  }
  const head = b.columns.map((c, k) => `<th${cls(k)}>${esc(c)}</th>`).join('')
  const body = b.rows.map((r) => `<tr>${r.map((c, k) => cell(c, k)).join('')}</tr>`).join('')
  const total = b.total ? `<tfoot><tr class="sum">${b.total.map((c, k) => cell(c, k)).join('')}</tr></tfoot>` : ''
  const cap = b.no || b.caption || b.unit ? `<figcaption>${b.no ? `<span class="k">${esc(`${W.table} ${b.no}.`)}</span>` : ''}${b.caption ? esc(b.caption) : ''}${b.unit ? `<span class="u">${esc(`${W.unit}: ${b.unit}`)}</span>` : ''}</figcaption>` : ''
  return `<figure class="tbl g-${b.kind}">${cap}<table><colgroup>${cols}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${total}</table>${b.legend ? `<p class="legend">${esc(b.legend)}</p>` : ''}</figure>`
}

/** The document as one page of HTML for the viewer: A4 sheets on screen, no script. */
export function docHtml(c: DocumentContent, o: PrintOptions, style: DocStyle = D1_STYLE): string {
  const plan = planDoc(c, o.tokens, style)
  const p = plan.pal
  const W = PRINT_WORDS[plan.lang], K = WORDS[plan.lang]
  const logo = p.logo ? picSrc(p.logo.src, o.read) : null
  const logoImg = (cls = '') => (logo ? `<img${cls ? ` class="${cls}"` : ''} src="${esc(logo)}" alt="">` : '')
  const meta = [[W.date, c.meta.date], [W.author, c.meta.author]] as const
  const conf = p.footer.confidential ? `<div class="conf">${esc(K.confidential)}</div>` : ''
  const dl = (rows: readonly (readonly [string, string])[]) => `<dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`
  let cover = ''
  if (style.cover === 'report') {
    cover = `<section class="sheet cover"><div class="top">${logoImg('logo') || '<span></span>'}${c.meta.docNo ? `<span class="no">${esc(`${W.docNo} ${c.meta.docNo}`)}</span>` : ''}</div>`
      + `<div class="mid"><div class="bar"></div><h1>${runs(c.meta.title)}</h1></div>`
      + `${dl(meta)}${conf}</section>`
  } else if (style.cover === 'proposal') {
    cover = `<section class="sheet cover pcover"><div class="band"><div class="top"><span class="kick">${esc(W.proposal)}</span>${c.meta.docNo ? `<span class="no">${esc(`${W.docNo} ${c.meta.docNo}`)}</span>` : ''}</div>`
      + `<h1>${runs(c.meta.title)}</h1></div>`
      + `<div class="foot">${dl([[W.proposalDate, c.meta.date], [W.proposer, c.meta.author]])}${logoImg('logo')}</div>${conf}</section>`
  } else if (style.cover === 'sop') {
    const rev = c.blocks.find((b) => b.t === 'revisions')
    const version = rev && rev.t === 'revisions' ? rev.items.at(-1)!.version : ''
    const rows: [string, string][] = [...(c.meta.docNo ? [[W.docNo, c.meta.docNo] as [string, string]] : []), ...(version ? [[W.current, version] as [string, string]] : []), [W.effective, c.meta.date], [W.author, c.meta.author]]
    cover = `<section class="sheet cover scover"><div class="top">${logoImg('logo') || '<span></span>'}<span class="kick">${esc(W.sop)}</span></div>`
      + `<div class="mid"><div class="bar"></div><h1>${runs(c.meta.title)}</h1></div>`
      + `<table class="ctl"><tbody>${rows.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</tbody></table>${conf}</section>`
  }
  const foot = `<div class="rf"><span>${esc(p.footer.text)}</span>${p.footer.confidential ? `<span class="c">${esc(K.confidential)}</span>` : ''}</div>`
  const toc = plan.toc.length ? `<nav class="sheet toc" aria-label="${esc(W.contents)}"><h2>${esc(W.contents)}</h2><ol>${plan.toc.map((t) => `<li class="l${t.level}"><span class="n">${esc(t.num)}</span><a href="#${esc(t.id)}">${esc(marked(t.text).text)}</a></li>`).join('')}</ol></nav>` : ''
  const head = style.cover === 'memo'
    ? `<header class="mh"><span class="kick">${esc(W.minutes)}</span>${logoImg('logo')}<h1>${runs(c.meta.title)}</h1><div class="by"><span>${esc(`${W.date} ${c.meta.date}`)}</span><span>${esc(`${W.author} ${c.meta.author}`)}</span>${c.meta.docNo ? `<span>${esc(`${W.docNo} ${c.meta.docNo}`)}</span>` : ''}${p.footer.confidential ? `<b>${esc(K.confidential)}</b>` : ''}</div></header>`
    : `<div class="rh">${logoImg() || '<span></span>'}<span>${esc(o.title)}</span></div>`
  const body = `<main class="sheet body">${head}${plan.blocks.map((b, k) => blockHtml(b, k, plan.lang)).join('')}${p.footer.text || p.footer.confidential ? foot : ''}</main>`
  const fontLink = o.fontCss ? `<link rel="stylesheet" href="${esc(o.fontCss)}">` : ''
  const css2 = style === D1_STYLE ? '' : styleMore(p)
  return `<!doctype html><html lang="${esc(o.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title>${fontLink}<style>${docStyle(p)}${css2}</style></head>`
    + `<body><article class="doc">${cover}${toc}${body}</article></body></html>`
}

/** A document template's three outputs from one plan with its style (D2–D4 use these with their own style). */
export function docRenderers(style: DocStyle): { print: PrintRenderer<DocumentContent>; word: DocxWriter<DocumentContent> } {
  return {
    print: {
      html: (c, o) => docHtml(c, o, style),
      problems: (c, o) => planDoc(c, o?.tokens, style).issues,
      typst: (c, o) => d1Typst(planDoc(c, o.tokens, style), c, o),
    },
    word: { docx: (c, o) => d1Docx(planDoc(c, o.tokens, style), c, o) },
  }
}

export const D1_PRINT: PrintRenderer<DocumentContent> = {
  html: docHtml,
  problems: (c, o) => planDoc(c, o?.tokens).issues,
  typst: (c, o) => d1Typst(planDoc(c, o.tokens), c, o),
}
export const D1_WORD: DocxWriter<DocumentContent> = {
  docx: (c, o) => d1Docx(planDoc(c, o.tokens), c, o),
}

export const D1: ArtifactTemplate = {
  id: 'D1', version: 1, kind: 'document',
  name: { ko: '보고서', en: 'Report', ja: '報告書', zh: '报告', es: 'Informe', id: 'Laporan' },
  use: 'a report on A4 pages: a cover from meta (title ≤ 3 lines, date, author, docNo), a table of contents made from the level 1 and 2 headings, numbered headings (start with level 1; level 2 under a 1, level 3 under a 2), paragraphs, bullet lists, tables (caption = "표 n." title), charts (title = "그림 n." caption), callouts (tone info or warn), a signature row of approvers and page breaks; at most 40 pages. Put *stars* around a key phrase to set it in the brand colour.',
  layouts: {},
  print: D1_PRINT as unknown as PrintRenderer,
  word: D1_WORD as unknown as DocxWriter,
}
