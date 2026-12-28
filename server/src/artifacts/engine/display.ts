// The artifacts engine's display list (docs/design/artifacts.md §2, §8; decision
// docs/decisions/20261209-artifacts-template-engine.md): what a template's layout makes of its checked content, one
// list of placed items per page, on a 1920 × 1080 grid. Every decision is made in the layout once (line breaks and
// sizes with text.ts, crops, grounds); the preview (html.ts), the PowerPoint file (pptx.ts) and the PDF (typst.ts)
// only place what the list says, so the three look the same. The intro deck (server/src/intro-deck/) is the first
// template on it.
import type { Weight } from './text'

/** The page grid in px (16:9; the PowerPoint file and the PDF scale it to 13.333 × 7.5 in). */
export const SLIDE_W = 1920
export const SLIDE_H = 1080

export type Focus = 'center' | 'top' | 'bottom' | 'left' | 'right'
export interface PicInfo { width: number; height: number; /** a PNG with a transparent surround (a product cut out, a screen mock-up): shown whole, never cropped */ cutout?: boolean }

// ── the display list ───────────────────────────────────────────────────────────────────────────────────────────
export interface TextRun { text: string; color: string; size?: number; weight?: Weight }
export interface TextItem {
  t: 'text'
  /** the box: left, top of the first line box, width */
  x: number; y: number; w: number
  size: number; weight: Weight; tracking: number
  /** line pitch in px */
  lh: number
  align: 'l' | 'r' | 'c'
  lines: TextRun[][]
  /** tabular figures (numbers) */
  tabular?: boolean
  role: string
}
export interface Crop { x: number; y: number; w: number; h: number }
export interface ImageItem {
  t: 'image'
  x: number; y: number; w: number; h: number
  /** team path */
  src: string
  natural: PicInfo
  crop: Crop
  radius: number
  /** draw it in one colour (a logo on a ground it does not read on as it is) */
  recolor?: string
  logo?: boolean
}
export interface Stop { at: number; color: string }
/** linear: `angle` as in CSS (0 runs from the bottom up, 90 from left to right); radial: from the centre to the edge of
 * an ellipse that fills the box */
export type Fill = { solid: string } | { linear: { angle: number; stops: Stop[] } } | { radial: { stops: Stop[] } }
/** A stroke (round 2): colour "#rrggbb" or "#rrggbbaa", width in px; `dash` [on, off] in px (a dotted axis: [2, 12]
 * with round caps). */
export interface Stroke { color: string; width: number; dash?: [number, number]; cap?: 'round' | 'butt'; join?: 'round' | 'miter' }
export interface RectItem { t: 'rect'; x: number; y: number; w: number; h: number; fill: Fill; radius: number; ellipse?: boolean; /** round 2: a ring or an outline */ stroke?: Stroke }
export interface LineItem { t: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; width: number; dash?: [number, number]; cap?: 'round' | 'butt' }
/** Round 2: a vector shape in slide px. `d` uses absolute M, L, C and Z only (figures, chevrons, slabs, curves, icons),
 * so every output can draw it natively (an SVG path, a typst curve or SVG, a DrawingML custGeom). `fill` "#rrggbb" or
 * "#rrggbbaa" (absent: none). Consecutive items with the same `group` are one editable group in the PowerPoint file
 * (an icon, a slab). */
export interface PathItem { t: 'path'; d: string; fill?: string; stroke?: Stroke; group?: string; role?: string }
/** Where a drawn pattern fades: its opacity multiplied by a value running linearly from `from` at (x1, y1) to `to` at
 * (x2, y2) (clamped beyond), or radially from `inner` at the centre to `outer` at radius r and beyond. */
export type Fade =
  | { linear: { x1: number; y1: number; x2: number; y2: number; from: number; to: number } }
  | { radial: { cx: number; cy: number; r: number; inner: number; outer: number } }
/** Round 2: a drawn ground pattern over the box (grounds.ts makes its geometry from the seed, the same in every output):
 * dots (`step` apart, radius `size`), lines (`step` apart, `size` wide, at `angle`°) or contours (`levels` isolines of a
 * seeded noise field at `scale`, `size` wide). `opacity` at full strength, faded by `fade`. */
export interface PatternItem {
  t: 'pattern'
  kind: 'dots' | 'lines' | 'contours'
  x: number; y: number; w: number; h: number
  color: string
  opacity: number
  step: number
  size: number
  angle?: number
  seed?: number
  levels?: number
  scale?: number
  fade?: Fade
}
/** Round 2: the AI's accent, already sanitized (accent.ts) with the theme's colours put in, drawn into the box (its
 * viewBox 0 0 800 800 kept square, centred). Never inline in a page: an <img> in the preview, an image in the PDF, a
 * picture in the PowerPoint file. */
export interface SvgItem { t: 'svg'; x: number; y: number; w: number; h: number; svg: string; role: string }
/** A table (artifacts PR 4), already laid out: every cell's box and its text (lines broken by text.ts) are decided here.
 * The preview and the PDF draw its expansion (`flat`: cell fills, the rules under rows, the texts); the PowerPoint file
 * writes one native, editable table (a:tbl) with these column widths and row heights. */
export interface TableCell {
  x: number; y: number; w: number; h: number
  /** "#rrggbb" or absent (no fill) */
  fill?: string
  /** the cell's text, placed in slide px (its left inset is text.x − x); null: an empty cell */
  text: TextItem | null
}
export interface TableItem {
  t: 'table'
  x: number; y: number
  /** column widths and row heights in px */
  cols: number[]
  rows: number[]
  /** rows × cols */
  cells: TableCell[][]
  /** the hairline under each row (and over the first), "#rrggbb" */
  rule: { color: string; width: number }
  /** the first row is the header (PowerPoint's "Header Row") */
  header: boolean
  role: string
}
/** A chart's data as the PowerPoint file keeps it (the series colours already the theme's). */
export interface ChartData {
  type: 'bar' | 'line' | 'donut' | 'stacked'
  labels: string[]
  series: { name: string; color: string; values: number[] }[]
  /** the look of the native chart: tick labels, gridlines, the font size of its texts in px */
  muted: string
  grid: string
  ink: string
  size: number
  /** the value axis as drawn (bar, line, stacked): the native chart uses the same scale */
  axis?: { min: number; max: number; step: number }
  /** the donut: one colour per point (its labels) */
  pointColors?: string[]
}
/** A chart (artifacts PR 4) in its box: `draw` is its picture as plain items (bars, lines, dots, ticks, the legend),
 * the same in the preview and the PDF; the PowerPoint file writes a native chart with `data` instead (the numbers stay
 * editable: Edit Data opens its own workbook). */
export interface ChartItem {
  t: 'chart'
  x: number; y: number; w: number; h: number
  data: ChartData
  draw: Exclude<Item, TableItem | ChartItem>[]
  role: string
}
export type Item = TextItem | ImageItem | RectItem | LineItem | PathItem | PatternItem | SvgItem | TableItem | ChartItem
/** What the preview and the PDF draw: every item but tables and charts, which they draw as their parts. */
export type Drawn = Exclude<Item, TableItem | ChartItem>

/** A table as plain items: the cell fills, the rules (over the first row and under every row), then the texts. */
export function tableParts(t: TableItem): Drawn[] {
  const out: Drawn[] = []
  for (const row of t.cells) for (const c of row) if (c.fill) out.push({ t: 'rect', x: c.x, y: c.y, w: c.w, h: c.h, fill: { solid: c.fill }, radius: 0 })
  const w = t.cols.reduce((a, b) => a + b, 0)
  let y = t.y
  if (t.rule.width > 0) {
    out.push({ t: 'line', x1: t.x, y1: y, x2: t.x + w, y2: y, color: t.rule.color, width: t.rule.width })
    for (const h of t.rows) { y += h; out.push({ t: 'line', x1: t.x, y1: y, x2: t.x + w, y2: y, color: t.rule.color, width: t.rule.width }) }
  }
  for (const row of t.cells) for (const c of row) if (c.text) out.push(c.text)
  return out
}

/** A page's items as the preview and the PDF draw them (tables and charts as their parts, in place). */
export function flat(items: readonly Item[]): Drawn[] {
  const out: Drawn[] = []
  for (const it of items) {
    if (it.t === 'table') out.push(...tableParts(it))
    else if (it.t === 'chart') out.push(...it.draw)
    else out.push(it)
  }
  return out
}
/** One page of the display list. `kind` and `variant` name the template's layout (a deck's slide kind); `ground` is
 * the page's background colour; `notes` become the speaker notes of the PowerPoint file. */
export interface Page {
  kind: string
  variant: string
  ground: string
  dark: boolean
  /** what a screen reader calls the page */
  label: string
  items: Item[]
  notes: string[]
  /** a page off the 1920 × 1080 grid (a dashboard's narrow page, templates/b1.ts layoutBoardNarrow): its width and
   * height in the same px. Only the preview's markup draws such a page (html.ts slideMarkup); never PowerPoint or PDF */
  size?: { w: number; h: number }
}
/** What a template's layout gives the renderers: the pages in order. A template's own result (the deck's DeckOut)
 * carries more beside them. */
export interface Rendered {
  slides: readonly Page[]
  /** the deck's type family (artifacts PR 4: the brand kit's font); absent: Pretendard, as the intro deck always was */
  font?: DeckFont
}
/** A brand kit font (shared/src/brand-tokens.ts BRAND_FONTS). Lines are measured with Pretendard's widths (text.ts)
 * with 10 % to spare, times the face's factor for a wider one (text.ts measuredIn, FONT_WIDTH: Noto Serif KR). */
export type DeckFont = 'pretendard' | 'noto-serif-kr' | 'malgun-gothic'

// ── pictures ───────────────────────────────────────────────────────────────────────────────────────────────────
const FOCUS: Record<Focus, [number, number]> = { center: [0.5, 0.5], top: [0.5, 0.2], bottom: [0.5, 0.8], left: [0.2, 0.5], right: [0.8, 0.5] }
/** The part of a picture that fills a frame (cover), kept around the focus. */
export function cropFor(pic: PicInfo, fw: number, fh: number, focus: Focus = 'center'): Crop {
  const fr = fw / fh, ir = pic.width / pic.height
  const [fx, fy] = FOCUS[focus] ?? FOCUS.center
  if (ir > fr) {
    const w = Math.round(pic.height * fr)
    return { x: Math.round((pic.width - w) * fx), y: 0, w, h: pic.height }
  }
  const h = Math.round(pic.width / fr)
  return { x: 0, y: Math.round((pic.height - h) * fy), w: pic.width, h }
}
