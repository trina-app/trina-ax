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
import { width, type Role } from '../engine/text'
import type { ArtifactTemplate, ChartValue, DashboardContent, Layout, NumberValue, PrintOptions, PrintRenderer, TableValue } from '../model'
import { drawBars, drawChart, fmt } from './chart'
import { Deck, R, footer, logoItem, place } from './kit'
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

/** The dashboard as one page of the display list. Pure. */
export function layoutBoard(c: DashboardContent, o: { tokens?: BrandTokens; title?: string } = {}, spec: BoardSpec = B1_SPEC): BoardOut {
  const pal = paletteOf(o.tokens)
  // a single page: no page number in its footer
  const d = new Deck({ ...pal, footer: { ...pal.footer, pageNumbers: false } }, langOfBoard(c), 1)
  const p = d.pal
  const W = PRINT_WORDS[d.lang]
  const ground = p.dark ? p.paper : mix(p.paper, p.ink, 0.035)
  const card = p.dark ? p.panel : p.paper
  const items: Item[] = spec.decor ? spec.decor(p) : []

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
      tile(i, x, y, tw, h)
      x += tw + GAP
    })
    y += h + GAP
  }

  function tile(i: number, x: number, y: number, w: number, h: number) {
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
      items.push(val.item)
      if (v.unit) {
        const vw = Math.ceil(width(valueText, val.item.size, 800, -0.035))
        items.push(place(v.unit, BR.unit, { x: x + PAD + vw + 10, y: y + 64 + val.h - 46, w: unitW, lines: 1, color: p.muted, name: 'label' }).item)
      }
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

  items.push(...footer(d, 1, { rule: true }))
  const page: Page = { kind: 'dashboard', variant: p.look, ground, dark: p.dark, label: title || 'dashboard', items, notes: [] }
  return { slides: [page], font: p.font, issues: d.issues }
}

const PAGE_CSS = `html,body{background:#f2f1ee}
.bd{max-width:1600px;margin:0 auto;padding:12px}
.one{position:relative;width:100%;aspect-ratio:${SLIDE_W}/${SLIDE_H};container-type:inline-size;border-radius:8px;overflow:hidden;box-shadow:0 1px 2px rgba(0,0,0,.08),0 8px 28px rgba(0,0,0,.10)}
/* a phone: the board keeps a readable size (about half of its 1920 px canvas) and scrolls sideways in its own box,
   instead of shrinking until its words cannot be read */
@media (max-width:759px){.bd{padding:0;overflow-x:auto;overscroll-behavior-x:contain}.one{width:1040px;border-radius:0;box-shadow:none}}`

/** The dashboard as a static page: its one page's markup scaled to the width (on a phone at a readable width that
 * scrolls sideways), no script. */
export function boardHtml(c: DashboardContent, o: PrintOptions, spec: BoardSpec = B1_SPEC): string {
  const out = layoutBoard(c, { tokens: o.tokens, title: o.title }, spec)
  const s = out.slides[0]!
  const fontLink = o.fontCss ? `<link rel="stylesheet" href="${esc(o.fontCss)}">` : ''
  const html = `<!doctype html><html lang="${esc(o.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title>${fontLink}<style>${STYLE}${fontStyle(out.font)}${PAGE_CSS}</style></head>`
    + `<body><main class="bd" aria-label="${esc(o.title)}"><div class="one">${slideMarkup(s, 'b')}</div></main></body></html>`
  const pics = s.items.flatMap((it) => (it.t === 'image' ? [it.src] : []))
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
