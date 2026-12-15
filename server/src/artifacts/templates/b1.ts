// B1 KPI 대시보드 (KPI dashboard), the artifacts design's built-in dashboard template (§3.3, §8, §11 PR 10; decision
// docs/decisions/20261209-artifacts-templates-d1-b1.md). One 16:9 page (1920 × 1080) laid out by the template on the
// engine's display list, so its picture is the slides' (the preview's markup, typst's PDF, raster.ts's thumbnail): a
// head (the artifact's title, the filters as chips, the logo), then the tiles in rows on a 4-unit grid (`w` 1–4; a row
// holds 4 units and its tiles share its width by their `w`), then the kit's footer. Tiles:
//   kpi        a number: its label, the value (and unit), the change as an arrow and its words, an optional note
//   trend      a line chart with a soft area under it (or columns), the slides' chart code (templates/chart.ts)
//   breakdown  horizontal bars (one series) or a donut
//   table      a top-N table (templates/table.ts)
// Rows of KPIs only are short; the other rows share the rest of the page. What does not fit (a tile's text, a chart
// label, a table taller than its tile, more rows than the page holds, a tile wider or narrower than its kind allows) is
// a problem with its exact path. The look follows the brand kit (paper, ink or brand: the brand look draws on paper
// with the brand as the accent; a dashboard is read on screen first).
import { mix } from '@mycel/shared/colour'
import type { Item, Page, Rendered } from '../engine/display'
import { SLIDE_H, SLIDE_W } from '../engine/display'
import { STYLE, esc, fontStyle, slideMarkup } from '../engine/html'
import type { BrandTokens, LayoutProblem } from '../engine/template'
import { buildTypst } from '../engine/typst'
import { measuredIn, width, type Role } from '../engine/text'
import type { ArtifactTemplate, ChartValue, DashboardContent, Layout, NumberValue, PrintOptions, PrintRenderer, TableValue } from '../model'
import { drawBars, drawChart, fmt } from './chart'
import { Deck, R, WORDS, footer, logoItem, place } from './kit'
import { inlinePictures, langOfBoard, PRINT_WORDS } from './print'
import { layoutTable } from './table'
import { alpha, paletteOf, type Palette } from './theme'

export const B1_LAYOUTS: Record<string, Layout> = {
  kpi: { slots: {
    stat: { t: 'number' },
    note: { t: 'text', max: 40, role: 'small', w: 340, optional: true },
  } },
  trend: { slots: {
    title: { t: 'text', max: 40 },
    chart: { t: 'chart', types: ['line', 'bar', 'stacked'], series: [1, 3], points: [2, 24] },
  } },
  breakdown: { slots: {
    title: { t: 'text', max: 40 },
    chart: { t: 'chart', types: ['bar', 'donut'], series: [1, 1], points: [2, 8] },
  } },
  table: { slots: {
    title: { t: 'text', max: 40 },
    table: { t: 'table', cols: [2, 5], rows: [1, 8] },
  } },
}
/** the widths a tile of each kind may take, in grid units */
const WIDTH: Record<string, [number, number]> = { kpi: [1, 1], trend: [2, 4], breakdown: [1, 2], table: [1, 4] }

/** What another dashboard template changes on B1's page (B2, artifacts PR 12): the widths of its tile kinds, the tiles
 * B1 does not draw (kpi is B1's), and marks drawn first. */
export interface BoardSpec {
  width: Record<string, [number, number]>
  /** draws a tile under its title into `box`; false: not one of its kinds */
  tile?: (t: TileCtx) => boolean
  decor?: (p: Palette) => Item[]
}
export interface TileCtx { d: Deck; layout: string; s: Record<string, unknown>; at: string; box: { x: number; y: number; w: number; h: number }; items: Item[] }
const B1_SPEC: BoardSpec = { width: WIDTH }

// ── the page ───────────────────────────────────────────────────────────────────────────────────────────────────
const BX0 = 88, BX1 = SLIDE_W - 88, BW = BX1 - BX0
const GAP = 28
const GRID_TOP = 204, GRID_BOTTOM = 956
const KPI_H = 212
const PAD = 32
/** the dashboard's own roles on top of the slides' */
const BR = {
  heading: { size: 52, min: 44, weight: 800, tracking: -0.03, lh: 1.15 },
  tile: { size: 28, min: 26, weight: 700, tracking: -0.015, lh: 1.3 },
  value: { size: 68, min: 56, weight: 800, tracking: -0.035, lh: 1.1 },
  unit: { size: 30, min: 30, weight: 700, tracking: -0.01, lh: 1.1 },
  chip: { size: 22, min: 22, weight: 700, tracking: 0, lh: 1.3 },
} satisfies Record<string, Role>

type S = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v : '')

export interface BoardOut extends Rendered { issues: LayoutProblem[] }

/** "+12%", "▲ 3", "-4.1%p" → its direction */
const directionOf = (delta: string): 'up' | 'down' | null => (/^\s*[+▲↑]/.test(delta) ? 'up' : /^\s*[-−▼↓]/.test(delta) ? 'down' : null)

/** What both passes share: the deck (palette, language, problems), the card colours, the dashboard. */
interface Board { d: Deck; c: DashboardContent; spec: BoardSpec; card: string; items: Item[] }
function boardOf(c: DashboardContent, o: { tokens?: BrandTokens }, spec: BoardSpec): Board & { ground: string } {
  const pal = paletteOf(o.tokens)
  // a single page: no page number in its footer
  const d = new Deck({ ...pal, footer: { ...pal.footer, pageNumbers: false } }, langOfBoard(c), 1)
  const p = d.pal
  return { d, c, spec, ground: p.dark ? p.paper : mix(p.paper, p.ink, 0.035), card: p.dark ? p.panel : p.paper, items: spec.decor ? spec.decor(p) : [] }
}

/** The dashboard as one page of the display list. Pure. */
export function layoutBoard(c: DashboardContent, o: { tokens?: BrandTokens; title?: string } = {}, spec: BoardSpec = B1_SPEC): BoardOut {
  // measured for the board's face (text.ts measuredIn): a wider brand font steps down or wraps
  return measuredIn(paletteOf(o.tokens).font, () => boardWide(c, o, spec))
}
function boardWide(c: DashboardContent, o: { tokens?: BrandTokens; title?: string }, spec: BoardSpec): BoardOut {
  const b = boardOf(c, o, spec)
  const { d, items, card } = b
  const p = d.pal

  // the head: title, chips, logo
  const title = o.title ?? ''
  if (title) items.push(place(title, BR.heading, { x: BX0, y: 60, w: BW - 320, lines: 1, color: p.ink, name: 'title' }).item)
  items.push(...logoItem(p, { x: BX1 - 260, y: 64, w: 260, h: 56, anchor: 'r' }, p.dark ? p.ink : undefined))
  let cx = BX0
  for (const [k, f] of (c.filters ?? []).entries()) {
    const tw = Math.ceil(width(f, BR.chip.size, 700, 0) * 1.1) + 40
    if (cx + tw > BX1) { d.problem(`filters[${k}]`, 'the filters do not fit one line under the title: fewer or shorter filters'); break }
    items.push({ t: 'rect', x: cx, y: 140, w: tw, h: 40, fill: { solid: card }, radius: 20, stroke: { color: p.line, width: 2 } })
    items.push(place(f, BR.chip, { x: cx + 20, y: 145, w: tw - 40, lines: 1, color: p.muted, name: 'label' }).item)
    cx += tw + 12
  }

  // rows of at most 4 units, in order
  const rows: { tiles: { i: number; w: number }[]; kpi: boolean }[] = []
  c.tiles.forEach((t, i) => {
    const [lo, hi] = spec.width[t.layout] ?? [1, 4]
    if (t.w < lo || t.w > hi) d.problem(`tiles[${i}].w`, `a ${t.layout} tile is ${lo === hi ? lo : `${lo} to ${hi}`} unit${hi > 1 ? 's' : ''} wide`)
    const w = Math.max(lo, Math.min(hi, t.w))
    const last = rows.at(-1)
    if (!last || last.tiles.reduce((a, b) => a + b.w, 0) + w > 4) rows.push({ tiles: [{ i, w }], kpi: t.layout === 'kpi' })
    else { last.tiles.push({ i, w }); last.kpi &&= t.layout === 'kpi' }
  })
  const kpiRows = rows.filter((r) => r.kpi).length, flexRows = rows.length - kpiRows
  const avail = GRID_BOTTOM - GRID_TOP - GAP * (rows.length - 1) - kpiRows * KPI_H
  const flexH = flexRows ? Math.floor(avail / flexRows) : 0
  if ((flexRows && flexH < 320) || avail < 0) d.problem('tiles', `${rows.length} rows of tiles do not fit one page (a row of charts or a table needs 320 px, ${Math.max(0, flexH)} px are left each): fewer tiles, or wider ones in fewer rows`)

  let y = GRID_TOP
  for (const row of rows) {
    const h = row.kpi ? KPI_H : Math.max(320, flexH)
    const units = row.tiles.reduce((a, b) => a + b.w, 0)
    const inner = BW - GAP * (row.tiles.length - 1)
    let x = BX0
    row.tiles.forEach(({ i, w }, k) => {
      const tw = k === row.tiles.length - 1 ? BX1 - x : Math.round((inner * w) / units)
      drawTile(b, i, x, y, tw, h)
      x += tw + GAP
    })
    y += h + GAP
  }

  // rows taller than the grid (a layout a save refuses, drawn anyway: an older version, a brand face that is wider now)
  // grow the page and push the footer under them, so nothing is cut at the bottom and the footer's rule never runs
  // through a tile (it drew a line across a table's row)
  const grow = Math.max(0, Math.ceil(y - GAP - GRID_BOTTOM))
  items.push(...footer(d, 1, { rule: true }).map((it) => shiftDown(it, grow)))
  const page: Page = { kind: 'dashboard', variant: p.look, ground: b.ground, dark: p.dark, label: title || 'dashboard', items, notes: [], ...(grow ? { size: { w: SLIDE_W, h: SLIDE_H + grow } } : {}) }
  return { slides: [page], font: p.font, issues: d.issues }
}

/** An item moved `dy` down, whatever its kind: a line's ends, a path's points (absolute M L C Q S T H V Z, the
 * commands the templates write), a table's and a chart's parts with it, anything else by its `y`. */
export function shiftDown(it: Item, dy: number): Item {
  if (!dy) return it
  switch (it.t) {
    case 'line': return { ...it, y1: it.y1 + dy, y2: it.y2 + dy }
    case 'path': return { ...it, d: shiftPath(it.d, dy) }
    case 'table': return { ...it, y: it.y + dy, cells: it.cells.map((row) => row.map((c) => ({ ...c, y: c.y + dy, text: c.text ? { ...c.text, y: c.text.y + dy } : null }))) }
    case 'chart': return { ...it, y: it.y + dy, draw: it.draw.map((d) => shiftDown(d, dy) as typeof d) }
    default: return { ...it, y: it.y + dy }
  }
}
/** An SVG path's y coordinates moved `dy` (absolute commands; a relative one moves with its absolute start) */
function shiftPath(d: string, dy: number): string {
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? []
  const out: string[] = []
  let cmd = '', k = 0
  for (const tk of tokens) {
    if (/^[A-Za-z]$/.test(tk)) { cmd = tk; k = 0; out.push(tk); continue }
    const n = Number(tk)
    let y = false
    if (cmd === 'V') y = true
    else if ('MLCSQT'.includes(cmd)) y = k % 2 === 1
    else if (cmd === 'A') y = k % 7 === 6
    out.push(String(y ? Math.round((n + dy) * 100) / 100 : n))
    k++
  }
  return out.join(' ')
}

/** One tile (its card, then its content) in the box: the wide page's and the narrow page's code. */
function drawTile(b: Board, i: number, x: number, y: number, w: number, h: number) {
  const { d, c, spec, items, card } = b
  const p = d.pal
  const W = PRINT_WORDS[d.lang]
  const t = c.tiles[i]!
  const s = t.slots as S
  const at = `tiles[${i}].slots`
  items.push({ t: 'rect', x, y, w, h, fill: { solid: card }, radius: 20, ...(p.dark ? {} : { stroke: { color: p.line, width: 2 } }) })
  if (t.layout === 'kpi') {
    const v = s.stat as NumberValue
    items.push(place(v.label, R.small, { x: x + PAD, y: y + 26, w: w - PAD * 2, lines: 1, color: p.muted, name: 'label' }, (r) => d.problem(`${at}.stat.label`, r)).item)
    const valueText = typeof v.value === 'number' ? fmt(v.value) : v.value
    const unitW = v.unit ? Math.ceil(width(v.unit, BR.unit.size, 700, -0.01) * 1.1) + 10 : 0
    const val = place(valueText, BR.value, { x: x + PAD, y: y + 64, w: w - PAD * 2 - unitW, lines: 1, color: p.ink, tabular: true, name: 'stat' }, (r) => d.problem(`${at}.stat.value`, r))
    // the unit as a second run of the value's line, so every output sets it right after the number as drawn, on the
    // same baseline (it used to be its own item after the number's measured width, which runs wide for figures:
    // "23" measured 81 px and drawn 63, so the unit stood apart from it)
    // (the space at the number's size: about a fifth of the number's height between them)
    if (v.unit) val.item.lines[0]?.push({ text: ' ', color: p.muted }, { text: v.unit, color: p.muted, size: BR.unit.size, weight: BR.unit.weight })
    items.push(val.item)
    const by = y + h - PAD - 26
    let nx = x + PAD
    if (v.delta) {
      const dir = directionOf(v.delta)
      const tone = dir === 'up' ? p.status['on-track'] : dir === 'down' ? p.status.late : null
      const label = `${dir === 'up' ? '▲ ' : dir === 'down' ? '▼ ' : ''}${v.delta.replace(/^\s*[▲▼↑↓]\s*/, '')}`
      const lw = Math.ceil(width(label, R.foot.size, 700, 0) * 1.1) + 28
      items.push({ t: 'rect', x: nx, y: by - 4, w: lw, h: 36, fill: { solid: tone ? tone.fill : p.panel }, radius: 18 })
      const lt = place(label, R.foot, { x: nx + 14, y: by + 1, w: lw - 28, lines: 1, color: tone ? tone.text : p.muted, tabular: true, name: 'label' }, (r) => d.problem(`${at}.stat.delta`, r))
      lt.item.weight = 700
      items.push(lt.item)
      nx += lw + 14
    }
    if (s.note) items.push(place(str(s.note), R.small, { x: nx, y: by - 1, w: x + w - PAD - nx, lines: 1, color: p.muted, name: 'note' }, (r) => d.problem(`${at}.note`, r)).item)
    return
  }
  items.push(place(str(s.title), BR.tile, { x: x + PAD, y: y + 26, w: w - PAD * 2, lines: 1, color: p.ink, name: 'head' }, (r) => d.problem(`${at}.title`, r)).item)
  const box = { x: x + PAD, y: y + 26 + 56, w: w - PAD * 2, h: h - 26 - 56 - PAD + 8 }
  if (spec.tile?.({ d, layout: t.layout, s, at, box, items })) return
  if (t.layout === 'trend') {
    const v = s.chart as ChartValue
    items.push(drawChart(d, v, box, `${at}.chart`, { area: v.type === 'line' }))
  } else if (t.layout === 'breakdown') {
    const v = s.chart as ChartValue
    items.push(v.type === 'donut' ? drawChart(d, v, box, `${at}.chart`) : drawBars(d, v, box, `${at}.chart`))
  } else if (t.layout === 'table') {
    const tv = s.table as TableValue
    if (!tv.rows.length) items.push(place(W.none, R.small, { x: box.x, y: box.y, w: box.w, lines: 1, color: p.muted, name: 'note' }).item)
    else items.push(layoutTable(d, tv, { x: box.x, y: box.y, w: box.w, maxH: box.h }, `${at}.table`, { compact: true }).item)
  }
}

// ── the narrow page (a phone) ─────────────────────────────────────────────────────────────────────────────────────
/** The narrow page's width in layout px: at a phone's 390 px a tile's value is about 37 px and a chart's ticks about
 * 12 px, the slides' own sizes scaled about 0.54. */
export const NARROW_W = 720
const NX0 = 28, NX1 = NARROW_W - 28, NW = NX1 - NX0
const NGAP = 20
/** a chart tile's height on the narrow page; a table's and a milestone list's follow their rows */
const N_CHART_H = 470

/** The tile's height on the narrow page: a KPI as on the wide page, a chart at N_CHART_H, a table or a list of
 * milestones as tall as its rows. */
function narrowHeight(b: Board, i: number): number {
  const t = b.c.tiles[i]!
  if (t.layout === 'kpi') return KPI_H
  const s = t.slots as S
  const chrome = 26 + 56 + PAD - 8
  const tv = (s.table ?? null) as TableValue | null
  if (tv && Array.isArray(tv.rows)) {
    if (!tv.rows.length) return chrome + 60
    // measured with a deck of its own: the narrow page never reports problems
    const probe = new Deck(b.d.pal, b.d.lang, 1)
    return chrome + Math.ceil(layoutTable(probe, tv, { x: 0, y: 0, w: NW - PAD * 2, maxH: 1e6 }, 'probe', { compact: true }).h) + 8
  }
  const ms = (s.milestones ?? null) as TableValue | null
  if (ms && Array.isArray(ms.rows)) return chrome + Math.max(2, ms.rows.length) * 104
  return N_CHART_H
}

/**
 * The dashboard on a phone (decision docs/decisions/20261211-artifacts-followups.md): the same tiles, drawn by the same
 * code as the wide page, one a row on a page NARROW_W wide and as tall as they need, under the title (two lines), the
 * filters (wrapping) and the logo, over the footer's words. Only the viewer's static page shows it (boardHtml, below
 * 760 px); PowerPoint, the PDF, thumbnails and the wide page never use it. Its problems are not the dashboard's (the
 * content was checked on the wide page): none are reported. Pure.
 */
export function layoutBoardNarrow(c: DashboardContent, o: { tokens?: BrandTokens; title?: string } = {}, spec: BoardSpec = B1_SPEC): Rendered & { h: number } {
  return measuredIn(paletteOf(o.tokens).font, () => boardNarrow(c, o, spec))
}
function boardNarrow(c: DashboardContent, o: { tokens?: BrandTokens; title?: string }, spec: BoardSpec): Rendered & { h: number } {
  const b = boardOf(c, o, spec)
  const { d, items, card } = b
  const p = d.pal
  let y = 40
  const logo = logoItem(p, { x: NX1 - 150, y, w: 150, h: 44, anchor: 'r' }, p.dark ? p.ink : undefined)
  items.push(...logo)
  const title = o.title ?? ''
  if (title) {
    const t = place(title, BR.heading, { x: NX0, y, w: NW - (logo.length ? 170 : 0), lines: 2, color: p.ink, name: 'title' })
    items.push(t.item)
    y += Math.max(t.h, logo.length ? 44 : 0) + 20
  } else if (logo.length) y += 64
  let cx = NX0
  let chips = false
  for (const f of c.filters ?? []) {
    const tw = Math.min(NW, Math.ceil(width(f, BR.chip.size, 700, 0) * 1.1) + 40)
    if (cx > NX0 && cx + tw > NX1) { cx = NX0; y += 52 }
    items.push({ t: 'rect', x: cx, y, w: tw, h: 40, fill: { solid: card }, radius: 20, stroke: { color: p.line, width: 2 } })
    items.push(place(f, BR.chip, { x: cx + 20, y: y + 5, w: tw - 40, lines: 1, color: p.muted, name: 'label' }).item)
    cx += tw + 12
    chips = true
  }
  if (chips) y += 40 + 28
  else y += 8
  c.tiles.forEach((_, i) => {
    const h = narrowHeight(b, i)
    drawTile(b, i, NX0, y, NW, h)
    y += h + NGAP
  })
  // the footer: its words and the confidential mark, under a rule
  y += 8
  items.push({ t: 'line', x1: NX0, y1: y, x2: NX1, y2: y, color: p.line, width: 2 })
  y += 20
  if (p.footer.confidential) {
    const t = place(WORDS[d.lang].confidential, R.foot, { x: NX0, y, w: NW, lines: 1, color: p.status.late.text, name: 'footer' })
    t.item.weight = 700
    items.push(t.item)
    y += t.h + 6
  }
  if (p.footer.text) {
    const t = place(p.footer.text, R.foot, { x: NX0, y, w: NW, lines: 2, color: p.muted, name: 'footer' })
    items.push(t.item)
    y += t.h
  }
  const h = Math.ceil(y + 32)
  const page: Page = { kind: 'dashboard', variant: p.look, ground: b.ground, dark: p.dark, label: title || 'dashboard', items, notes: [], size: { w: NARROW_W, h } }
  return { slides: [page], font: p.font, h }
}

const PAGE_CSS = `html,body{background:#f2f1ee}
.bd{max-width:1600px;margin:0 auto;padding:12px}
.one{position:relative;width:100%;aspect-ratio:${SLIDE_W}/${SLIDE_H};container-type:inline-size;border-radius:8px;overflow:hidden;box-shadow:0 1px 2px rgba(0,0,0,.08),0 8px 28px rgba(0,0,0,.10)}
.one.n{display:none}
/* a phone: the narrow page (layoutBoardNarrow), its tiles in one column at the full width, instead of the 16:9 board */
@media (max-width:759px){.bd{padding:0}.one.w{display:none}.one.n{display:block;border-radius:0;box-shadow:none}}`

/** The dashboard as a static page, no script: the 16:9 board scaled to the width, and on a phone (under 760 px) the
 * narrow page instead (layoutBoardNarrow: one tile a row). Both are in the page; the CSS shows one. */
export function boardHtml(c: DashboardContent, o: PrintOptions, spec: BoardSpec = B1_SPEC): string {
  const out = layoutBoard(c, { tokens: o.tokens, title: o.title }, spec)
  const s = out.slides[0]!
  const narrow = layoutBoardNarrow(c, { tokens: o.tokens, title: o.title }, spec)
  const n = narrow.slides[0]!
  const fontLink = o.fontCss ? `<link rel="stylesheet" href="${esc(o.fontCss)}">` : ''
  const html = `<!doctype html><html lang="${esc(o.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title>${fontLink}<style>${STYLE}${fontStyle(out.font)}${PAGE_CSS}</style></head>`
    + `<body><main class="bd" aria-label="${esc(o.title)}"><div class="one w"${s.size ? ` style="aspect-ratio:${s.size.w}/${s.size.h}"` : ''}>${slideMarkup(s, 'b')}</div>`
    + `<div class="one n" style="aspect-ratio:${NARROW_W}/${narrow.h}">${slideMarkup(n, 'n')}</div></main></body></html>`
  const pics = [...s.items, ...n.items].flatMap((it) => (it.t === 'image' ? [it.src] : []))
  return inlinePictures(html, pics, o.read)
}

/** A dashboard template's outputs from its spec: the static preview, its layout problems, the typst PDF. */
export function boardRenderers(spec: BoardSpec): PrintRenderer<DashboardContent> {
  return {
    html: (c, o) => boardHtml(c, o, spec),
    problems: (c, o) => layoutBoard(c, o ?? {}, spec).issues,
    typst: (c, o) => buildTypst(layoutBoard(c, { tokens: o.tokens, title: o.title }, spec), { title: o.title, lang: o.lang, read: o.read ?? (() => null) }),
  }
}
export const B1_PRINT: PrintRenderer<DashboardContent> = boardRenderers(B1_SPEC)

export const B1: ArtifactTemplate = {
  id: 'B1', version: 1, kind: 'dashboard',
  name: { ko: 'KPI 대시보드', en: 'KPI dashboard', ja: 'KPIダッシュボード', zh: 'KPI 仪表板', es: 'Panel de KPI', id: 'Dasbor KPI' },
  use: 'a one-page KPI dashboard (16:9) under the artifact\'s title and the filters (e.g. ["2026년 11월", "전 지역"]): rows of 4 units, each tile w units wide (kpi 1, trend 2–4, breakdown 1–2, table 1–4), tiles fill their row in order. Usual: 4 kpi tiles (w 1; delta like "+12.4%" or "-3건"), a trend (w 2, a line chart over time), a breakdown (w 1, bars of one series, or a donut) and a top-N table (w 1, ≤ 5 rows). At most 3 rows.',
  layouts: B1_LAYOUTS,
  print: B1_PRINT as unknown as PrintRenderer,
}
