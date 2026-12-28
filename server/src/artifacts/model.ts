// The artifacts content model (docs/design/artifacts.md §3.1, §3.3, §4; decision
// docs/decisions/20261209-artifacts-content-model.md). A template is code we ship: typed layouts with named slots. The
// AI writes **content** (titles, bullets, numbers, tables, chart data), never markup, coordinates or colours: no slot
// takes them. The content is checked here (schema: zod, built per template so an unknown slot is rejected, not
// dropped), then by validate.ts (fit and grounding), and saved as the JSON of a Drive file (store.ts).
//
// Kinds and their content:
//   slides     { slides: [{ layout, slots, notes? }] }               3–30 slides; one chart or table a slide
//   document   { meta: { title, date, author, docNo? }, blocks: [...] } typed blocks; tables ≤ 12 × 200; ≤ 20 charts
//   dashboard  { filters?, tiles: [{ layout, slots, w: 1..4 }] }      ≤ 24 tiles on a 12-column grid
// The whole file is at most 2 MiB of JSON; pictures are Drive paths, never inlined and never web addresses.
import { z } from 'zod'
import type { Locale } from '@mycel/shared/api'
import type { Rendered } from './engine/display'
import type { BrandTokens, LayoutProblem, Template as EngineTemplate } from './engine/template'
import type { TypstDoc } from './engine/typst'
import type { RoleName } from './engine/text'
import { DEFINED_NAME, parseA1 } from '../files/a1'

/** `page`: a free-form artifact (html, react, svg, mermaid, markdown, code; §4.4, PR 13, artifacts/page.ts): its source
 * and type, run in the viewer's script sandbox, made from the built-in pseudo-template `page`. */
export type ArtifactKind = 'slides' | 'document' | 'dashboard' | 'page'
export const ARTIFACT_KINDS: readonly ArtifactKind[] = ['slides', 'document', 'dashboard', 'page']
/** One extension per kind, so the grid and its icons know the kind without opening the file (§3.1, Q9). */
export const KIND_EXT: Record<ArtifactKind, string> = { slides: '.tslides', document: '.tdoc', dashboard: '.tboard', page: '.tpage' }
export const kindOfPath = (p: string): ArtifactKind | null => (ARTIFACT_KINDS.find((k) => p.toLowerCase().endsWith(KIND_EXT[k])) ?? null)
/** the file format's version (the `format` field) */
export const ARTIFACT_FORMAT = 1
/** the whole file, JSON (§3.3) */
export const ARTIFACT_MAX_BYTES = 2 * 1024 * 1024
/** what `read` returns of the content at most (as the free-form artifact tool, tools/artifact.ts ARTIFACT_READ_MAX_CHARS) */
export const ARTIFACT_DOC_READ_MAX_CHARS = 60_000
/** a change request kept with a version (§3.2) */
export const ARTIFACT_REQUEST_MAX = 500

/** The phase 1 limits per kind (§3.3's table). Document and dashboard charts have no figure in the doc: the slides'
 * series cap and a longer axis. */
export const LIMITS = {
  slides: { min: 3, max: 30, tableCols: 8, tableRows: 8, series: 4, points: 12 },
  document: { pages: 40, blocks: 800, tableCols: 12, tableRows: 200, charts: 20, series: 4, points: 24, text: 4000, items: 30 },
  dashboard: { tiles: 24, tableCols: 12, tableRows: 2000, series: 4, points: 24, filters: 8 },
} as const

// ── templates ──────────────────────────────────────────────────────────────────────────────────────────────────
/** A text slot: at most `max` characters; when the template gives its box (`role` of the engine's type scale and
 * width `w` in px on the 1920 grid) the fitter checks it fits in `lines` lines (default 1). */
export interface TextSlot { t: 'text'; max: number; lines?: number; role?: RoleName; w?: number; optional?: boolean }
/** `items`: [fewest, most]; each item at most `max` characters, fitted like a text slot when the box is given */
export interface BulletsSlot { t: 'bullets'; max: number; items: [number, number]; lines?: number; role?: RoleName; w?: number; optional?: boolean }
/** a KPI: a value with its label, and an optional delta ("+12%") */
export interface NumberSlot { t: 'number'; unit?: string; optional?: boolean }
export interface TableSlot { t: 'table'; cols: [number, number]; rows: [number, number]; optional?: boolean }
export type ChartType = 'bar' | 'line' | 'donut' | 'stacked'
export interface ChartSlot { t: 'chart'; types: ChartType[]; series: [number, number]; points: [number, number]; optional?: boolean }
/** a Drive path the asker can read; `brand`: from the brand kit's folder (PR 1), `drive`: any readable file */
export interface ImageSlot { t: 'image'; from: 'brand' | 'drive'; optional?: boolean }
export type StatusValue = 'on-track' | 'at-risk' | 'late' | 'done'
export interface StatusSlot { t: 'status'; values: StatusValue[]; optional?: boolean }
export type Slot = TextSlot | BulletsSlot | NumberSlot | TableSlot | ChartSlot | ImageSlot | StatusSlot
export interface Layout { slots: Record<string, Slot> }

/** What a print renderer is given: the brand (absent: the template's own neutral colours), the language of the page's
 * own words (lang attribute, the font's language), the artifact's title (the page title, a dashboard's heading, a
 * document's running header), the font stylesheet the viewer serves (absent: none linked), and pictures' bytes by team
 * path: given, every picture is inlined as a data: address of the type its bytes say (engine/pptx.ts extOf; anything
 * else is left out); absent, a picture is addressed by its team path, as the deck preview does (the panel inlines it). */
export interface PrintOptions {
  tokens?: BrandTokens
  lang: Locale
  title: string
  fontCss?: string
  read?: (src: string) => Uint8Array | null
}

/** The renderer seam of documents and dashboards (§8): they are not drawn as slides but as pages of their own: a
 * document flows over A4 pages, a dashboard is one page laid out by its template (on the engine's display list). The
 * preview is static HTML; the PDF is typst's (no browser, no script). Every string is escaped by the renderer, as the
 * engine's html.ts and typst.ts do. */
export interface PrintRenderer<C extends ArtifactContent = ArtifactContent> {
  /** the page as static HTML (no script), A4 for documents, a 12-column grid for dashboards */
  html(content: C, o: PrintOptions): string
  /** what the layout could not place, with exact paths (validate.ts's fit step; empty: all placed) */
  problems?(content: C, o?: { tokens?: BrandTokens; title?: string }): LayoutProblem[]
  /** the PDF as typst source and its files, compiled by the caller in its isolation */
  typst?(content: C, o: PrintOptions): TypstDoc
}

/** A document template's Word writer (docs/design/artifacts.md §8: `docx`, D1 brings the first): the .docx bytes of
 * checked content. Offered as a download (artifacts/export.ts) only for a template that has one. `created`: the
 * version's date, written as the file's dates (absent: a fixed date, so the same content gives the same file). */
export interface DocxWriter<C extends ArtifactContent = ArtifactContent> {
  docx(content: C, o: { tokens?: BrandTokens; lang: Locale; title: string; read: (src: string) => Uint8Array | null; created?: string }): Uint8Array | Promise<Uint8Array>
}

/** A template (§3.3): what the `templates` action lists (name, layouts with their slots and limits, order) and how it
 * is drawn. Slides: `engine` lays checked content out into the engine's display list (the preview, the PowerPoint file
 * and the PDF). Documents and dashboards: `print` (D1 and B1, artifacts PR 10). Absent: no renderer yet; the content is still checked
 * and saved. */
export interface ArtifactTemplate {
  /** 'S1' … 'B2'; phase 2: 'team:<uuid>' */
  id: string
  /** bumped on any layout change; an artifact keeps the version it was made with */
  version: number
  kind: ArtifactKind
  name: Partial<Record<Locale, string>> & { en: string; ko: string }
  /** one line for the AI: what the template is for */
  use: string
  /** slides and dashboards: the layouts and their slots. A document's blocks are the same for every template. */
  layouts: Record<string, Layout>
  /** slides: layouts that must come first or last, and the most slides (within the kind's limit) */
  order?: { first?: string[]; last?: string[]; max?: number }
  /** slides only */
  engine?: EngineTemplate<SlidesContent, Rendered>
  /** documents and dashboards only */
  print?: PrintRenderer
  /** documents only: the Word download (none: no Word download) */
  word?: DocxWriter
  /** documents only: the block types this template takes (absent: BASE_BLOCKS), the ones it needs at
   * least once, and the one its first block must be (artifacts PR 12) */
  blocks?: { allow: readonly DocBlockType[]; require?: readonly DocBlockType[]; first?: DocBlockType }
}

// ── content ────────────────────────────────────────────────────────────────────────────────────────────────────
/** Control and direction characters never belong in content (an RLO reverses what follows it on screen). A line break
 * only where the slot is several lines by design (`multi`). */
export const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/
const clean = (multi: boolean) => (s: string) => !CONTROL.test(s) && (multi || !s.includes('\n'))
const NO_CONTROL = 'control or text-direction characters (or a line break where the slot is one line): remove them'
const line = (max: number, multi = false) => z.string().trim().min(1, 'empty').max(max, `longer than ${max} characters`).refine(clean(multi), NO_CONTROL)
/** a Drive path: never a web or data address, never ".." */
export const DrivePath = z.string().trim().min(1).max(1000)
  .refine((p) => !/^[a-z][a-z0-9+.-]*:/i.test(p), 'a Drive path, not a web address')
  .refine((p) => !p.split('/').includes('..'), 'no ".." in a path')
const Cell = z.union([z.string().max(200, 'a cell longer than 200 characters').refine(clean(false), NO_CONTROL), z.number().finite()])

export interface TableValue { columns: string[]; rows: (string | number)[][]; caption?: string }
export interface ChartValue { type: ChartType; title?: string; labels: string[]; series: { name: string; values: number[] }[]; /** the server's mark of a stand-in whose values are hidden (artifacts/sheet-bind.ts standIn): drawn as an empty box; never taken from what the AI or a person sent (stripServerMarks) */ hidden?: true }
export interface NumberValue { value: number | string; label: string; delta?: string; unit?: string }
export interface ImageValue { path: string; alt?: string }

const tableShape = (cols: [number, number], rows: [number, number], cell: typeof Cell = Cell) => ({
  caption: line(120).optional(),
  columns: z.array(line(60)).min(cols[0], `at least ${cols[0]} columns`).max(cols[1], `at most ${cols[1]} columns`),
  rows: z.array(z.array(cell)).min(rows[0], `at least ${rows[0]} rows`).max(rows[1], `at most ${rows[1]} rows`),
})
const tableRefine = (v: TableValue, c: z.RefinementCtx, at: (string | number)[] = []) => {
  v.rows.forEach((r, i) => { if (r.length !== v.columns.length) c.addIssue({ code: 'custom', path: [...at, 'rows', i], message: `${r.length} cells, the table has ${v.columns.length} columns` }) })
}
/** A chart value: finite and at most 10^15 either way (a chart of trillions still draws; 1.7e308 would overflow the
 * axis and a donut's total to Infinity). */
export const CHART_VALUE_MAX = 1e15
/** a budget's cell (D2): a number within the charts' bound, so its total stays finite and exact (artifacts PR 12) */
const BudgetCell = z.union([z.string().max(200, 'a cell longer than 200 characters').refine(clean(false), NO_CONTROL), z.number().finite().min(-CHART_VALUE_MAX, `at least -${CHART_VALUE_MAX.toExponential()}`).max(CHART_VALUE_MAX, `at most ${CHART_VALUE_MAX.toExponential()} (give the amounts in a larger unit, such as thousands)`)])
const ChartNumber = z.number().finite().min(-CHART_VALUE_MAX, `at least -${CHART_VALUE_MAX.toExponential()}`).max(CHART_VALUE_MAX, `at most ${CHART_VALUE_MAX.toExponential()} (give the numbers in a larger unit, such as millions)`)
const chartShape = (types: readonly ChartType[], series: [number, number], points: [number, number]) => ({
  type: z.enum(types as [ChartType, ...ChartType[]]),
  title: line(80).optional(),
  labels: z.array(line(40)).min(points[0], `at least ${points[0]} points`).max(points[1], `at most ${points[1]} points`),
  series: z.array(z.object({ name: line(40), values: z.array(ChartNumber) }).strict()).min(series[0], `at least ${series[0]} series`).max(series[1], `at most ${series[1]} series`),
  hidden: z.literal(true).optional(),
})
const chartRefine = (v: ChartValue, c: z.RefinementCtx, at: (string | number)[] = []) => {
  v.series.forEach((s, i) => { if (s.values.length !== v.labels.length) c.addIssue({ code: 'custom', path: [...at, 'series', i, 'values'], message: `${s.values.length} values for ${v.labels.length} labels` }) })
  if (v.type === 'donut' && v.series.length !== 1) c.addIssue({ code: 'custom', path: [...at, 'series'], message: 'a donut has one series' })
}
export const tableSchema = (cols: [number, number], rows: [number, number]) => z.object(tableShape(cols, rows)).strict().superRefine((v, c) => tableRefine(v, c))
export const chartSchema = (types: readonly ChartType[], series: [number, number], points: [number, number]) => z.object(chartShape(types, series, points)).strict().superRefine((v, c) => chartRefine(v, c))
const numberSchema = z.object({ value: z.union([ChartNumber, z.string().trim().min(1).max(24).refine(clean(false), NO_CONTROL)]), label: line(40), delta: line(24).optional(), unit: line(12).optional() }).strict()
const imageSchema = z.object({ path: DrivePath, alt: line(200).optional() }).strict()

function slotSchema(s: Slot): z.ZodType {
  const base = ((): z.ZodType => {
    switch (s.t) {
      // several lines by design: a line break is allowed (the fitter breaks paragraphs at it)
      case 'text': return line(s.max, (s.lines ?? 1) > 1)
      case 'bullets': return z.array(line(s.max)).min(s.items[0], `at least ${s.items[0]} items`).max(s.items[1], `at most ${s.items[1]} items`)
      case 'number': return numberSchema
      case 'table': return tableSchema(s.cols, s.rows)
      case 'chart': return chartSchema(s.types, s.series, s.points)
      case 'image': return imageSchema
      case 'status': return z.enum(s.values as [StatusValue, ...StatusValue[]])
    }
  })()
  return s.optional ? base.optional() : base
}
const layoutSchemas = new WeakMap<Layout, z.ZodType>()
/** A layout's slots as a strict object: an unknown slot is an error, never dropped (intro-deck/accent.ts rule). */
export function layoutSchema(l: Layout): z.ZodType {
  let s = layoutSchemas.get(l)
  if (!s) { s = z.object(Object.fromEntries(Object.entries(l.slots).map(([k, v]) => [k, slotSchema(v)]))).strict(); layoutSchemas.set(l, s) }
  return s
}

export type SlotValues = Record<string, unknown>
export interface SlidesContent { slides: { layout: string; slots: SlotValues; notes?: string }[] }
export type DocBlock =
  | { t: 'heading'; level: 1 | 2 | 3; text: string }
  | { t: 'para'; text: string }
  | { t: 'bullets'; items: string[] }
  | ({ t: 'table' } & TableValue)
  | ({ t: 'chart' } & ChartValue)
  | { t: 'callout'; text: string; tone?: 'info' | 'warn' }
  | { t: 'signature'; names: string[] }
  | { t: 'pagebreak' }
  // the blocks only some templates take (ArtifactTemplate.blocks; artifacts PR 12)
  | { t: 'facts'; rows: { label: string; value: string }[] }
  | { t: 'timeline'; caption?: string; items: { when: string; what: string; status?: StatusValue }[] }
  | ({ t: 'budget'; unit?: string } & TableValue)
  | { t: 'decisions'; items: string[] }
  | { t: 'actions'; items: { task: string; owner: string; due: string; status: ActionStatus }[] }
  | { t: 'steps'; items: { text: string; note?: string; warn?: string }[] }
  | { t: 'raci'; roles: string[]; rows: { task: string; cells: string[] }[] }
  | { t: 'revisions'; items: { version: string; date: string; author: string; change: string }[] }
export type DocBlockType = DocBlock['t']
/** an action item's state (D3 회의록) */
export type ActionStatus = 'todo' | 'doing' | 'done' | 'late'
/** the block types every document template takes (D1's set) */
export const BASE_BLOCKS: readonly DocBlockType[] = ['heading', 'para', 'bullets', 'table', 'chart', 'callout', 'signature', 'pagebreak']
/** a RACI cell: empty, or letters of R, A, C, I joined by "/" ("A/R") */
export const RACI_CELL = /^(?:[RACI](?:\/[RACI])*)?$/
export interface DocumentContent { meta: { title: string; date: string; author: string; docNo?: string }; blocks: DocBlock[] }
/** A dashboard tile's data from a spreadsheet in Drive (phase 2, artifacts/sheet-bind.ts; decision
 * docs/decisions/20261214-artifacts-sheet-dashboards.md): the tile's `slot` (default its one number, chart or table slot)
 * takes the cells of `range` (A1 notation or a defined name) on `sheet` (default the first) of the file at `file`.
 * `link`: set by the server only (the file's file_shares id, its pin), never taken from the AI. `labelFromSheet`: set by
 * the server only (sheet-bind.ts fillAtSave): the KPI's label is a cell of the sheet, so a stand-in never shows it. */
export interface SheetBind { slot?: string; file: string; sheet?: string; range: string; link?: string; labelFromSheet?: true }
/** The value a sheet dashboard's stand-in shows in every cell (artifacts/sheet-bind.ts standIn) */
export const STAND_IN = '—'
/** A chart slot's stand-in (sheet-bind.ts standIn marks it `hidden`): drawn as an empty box with a dash, never as an
 * axis with a flat line (templates/chart.ts). */
export const isStandInChart = (v: { hidden?: unknown }): boolean => v.hidden === true

/** A chart value that shows nothing: every label and series name a dash, every value 0. */
const isBareStandIn = (o: Record<string, unknown>): boolean =>
  Array.isArray(o.labels) && o.labels.length > 0 && o.labels.every((l) => l === STAND_IN) && Array.isArray(o.series) && o.series.length > 0
  && o.series.every((x) => !!x && typeof x === 'object' && (x as { name?: unknown }).name === STAND_IN && Array.isArray((x as { values?: unknown }).values) && ((x as { values: unknown[] }).values).every((v) => v === 0))

/** The content without the server's own marks (a chart's `hidden`): what the AI or a person sends never sets one
 * (validate.ts validateArtifact); the server marks a stand-in again where it hides a slot (sheet-bind.ts hideNarrower). */
export function stripServerMarks(raw: unknown): unknown {
  let changed = false
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 12 || !v || typeof v !== 'object') return v
    if (Array.isArray(v)) { const out = v.map((x) => walk(x, depth + 1)); return out.some((x, i) => x !== v[i]) ? out : v }
    const o = v as Record<string, unknown>
    let out: Record<string, unknown> | null = null
    // kept on a chart that is exactly a stand-in (every label and series name a dash, every value 0: nothing to hide,
    // e.g. a copy's binding dropped), so an edit keeps it an empty box; stripped from any chart with something in it
    if ('hidden' in o && Array.isArray(o.series) && !isBareStandIn(o)) { out = { ...o }; delete out.hidden; changed = true }
    for (const [k, x] of Object.entries(out ?? o)) { const y = walk(x, depth + 1); if (y !== x) { out ??= { ...o }; out[k] = y } }
    return out ?? o
  }
  const r = walk(raw, 0)
  return changed ? r : raw
}
export interface DashboardTile { layout: string; slots: SlotValues; w: number; bind?: SheetBind }
export interface DashboardContent { filters?: string[]; tiles: DashboardTile[] }
/** the slot kinds a binding fills */
export const BINDABLE: readonly Slot['t'][] = ['number', 'chart', 'table']
/** The slot a tile's binding fills: the one it names, or the layout's only number, chart or table slot; else why not. */
export function boundSlotOf(l: Layout, b: Pick<SheetBind, 'slot'>): { name: string; slot: NumberSlot | ChartSlot | TableSlot } | string {
  const data = Object.entries(l.slots).filter(([, sl]) => BINDABLE.includes(sl.t))
  if (b.slot !== undefined) {
    const sl = Object.hasOwn(l.slots, b.slot) ? l.slots[b.slot]! : null
    if (!sl) return `no slot "${b.slot}" in this layout; its slots: ${Object.keys(l.slots).join(', ')}`
    if (!BINDABLE.includes(sl.t)) return `slot "${b.slot}" is ${sl.t}: only a number, chart or table slot takes a sheet's cells`
    return { name: b.slot, slot: sl as NumberSlot | ChartSlot | TableSlot }
  }
  if (data.length === 1) return { name: data[0]![0], slot: data[0]![1] as NumberSlot | ChartSlot | TableSlot }
  return data.length ? `this layout has ${data.length} data slots (${data.map(([k]) => k).join(', ')}): name one as "slot"` : 'this layout has no number, chart or table slot to fill from a sheet'
}
/** The types a free-form artifact may be: those of the chat panel's pages (shared ArtifactType). */
export const PAGE_TYPES = ['html', 'react', 'svg', 'mermaid', 'markdown', 'code'] as const
export type PageType = (typeof PAGE_TYPES)[number]
/** A free-form artifact's content: its source as the chat panel's page keeps it, and the language of a `code` page. */
export interface PageContent { type: PageType; source: string; language?: string }
export type ArtifactContent = SlidesContent | DocumentContent | DashboardContent | PageContent

const slotsBag = z.record(z.string(), z.unknown())
/** the spreadsheets a dashboard tile may be bound to */
export const BIND_EXT = ['xlsx', 'xls', 'ods', 'csv', 'tsv'] as const
/** bindings a dashboard may have at most */
export const BIND_MAX = 20
export const BindShape = z.object({
  slot: z.string().trim().min(1).max(40).optional(),
  file: DrivePath.refine((p) => (BIND_EXT as readonly string[]).includes((/\.([^./]+)$/.exec(p)?.[1] ?? '').toLowerCase()), 'a spreadsheet in Drive: .xlsx, .xls, .ods, .csv or .tsv'),
  sheet: line(100).optional(),
  range: z.string().trim().min(1).max(260).refine((r) => !!parseA1(r) || DEFINED_NAME.test(r), 'a range like "A1:D13" (or "B:C", "C5") or a name defined in the workbook'),
  link: z.string().regex(/^[A-Za-z0-9_-]{22}$/).optional(),
  labelFromSheet: z.literal(true).optional(),
}).strict()
const D = LIMITS.document
/** The outer shape of each kind. The slots are checked against their layout afterwards (validate.ts), so a problem
 * names the slide and the slot. */
export const SHAPE = {
  slides: z.object({
    slides: z.array(z.object({ layout: z.string().min(1).max(40), slots: slotsBag, notes: z.string().max(2000).refine(clean(true), NO_CONTROL).optional() }).strict())
      .min(LIMITS.slides.min, `at least ${LIMITS.slides.min} slides`).max(LIMITS.slides.max, `at most ${LIMITS.slides.max} slides`),
  }).strict(),
  document: z.object({
    meta: z.object({ title: line(120), date: line(40), author: line(80), docNo: line(40).optional() }).strict(),
    blocks: z.array(z.discriminatedUnion('t', [
      z.object({ t: z.literal('heading'), level: z.union([z.literal(1), z.literal(2), z.literal(3)]), text: line(120) }).strict(),
      z.object({ t: z.literal('para'), text: line(D.text, true) }).strict(),
      z.object({ t: z.literal('bullets'), items: z.array(line(400)).min(1).max(D.items) }).strict(),
      z.object({ t: z.literal('table'), ...tableShape([1, D.tableCols], [1, D.tableRows]) }).strict(),
      z.object({ t: z.literal('chart'), ...chartShape(['bar', 'line', 'donut', 'stacked'], [1, D.series], [1, D.points]) }).strict(),
      z.object({ t: z.literal('callout'), text: line(600, true), tone: z.enum(['info', 'warn']).optional() }).strict(),
      z.object({ t: z.literal('signature'), names: z.array(line(40)).min(1).max(6) }).strict(),
      z.object({ t: z.literal('pagebreak') }).strict(),
      z.object({ t: z.literal('facts'), rows: z.array(z.object({ label: line(30), value: line(300) }).strict()).min(1, 'at least 1 row').max(12, 'at most 12 rows') }).strict(),
      z.object({ t: z.literal('timeline'), caption: line(120).optional(), items: z.array(z.object({ when: line(30), what: line(200), status: z.enum(['on-track', 'at-risk', 'late', 'done']).optional() }).strict()).min(1, 'at least 1 item').max(20, 'at most 20 items') }).strict(),
      z.object({ t: z.literal('budget'), unit: line(30).optional(), ...tableShape([2, 8], [1, 60], BudgetCell) }).strict(),
      z.object({ t: z.literal('decisions'), items: z.array(line(400)).min(1, 'at least 1 item').max(20, 'at most 20 items') }).strict(),
      z.object({ t: z.literal('actions'), items: z.array(z.object({ task: line(200), owner: line(40), due: line(30), status: z.enum(['todo', 'doing', 'done', 'late']) }).strict()).min(1, 'at least 1 item').max(40, 'at most 40 items') }).strict(),
      z.object({ t: z.literal('steps'), items: z.array(z.object({ text: line(400), note: line(300).optional(), warn: line(300).optional() }).strict()).min(1, 'at least 1 step').max(40, 'at most 40 steps') }).strict(),
      z.object({ t: z.literal('raci'), roles: z.array(line(30)).min(2, 'at least 2 roles').max(8, 'at most 8 roles'), rows: z.array(z.object({ task: line(120), cells: z.array(z.string().max(7).refine((v) => RACI_CELL.test(v), 'R, A, C or I (joined by "/", e.g. "A/R"), or "" for none').refine((v) => new Set(v.split('/')).size === v.split('/').length, 'a letter once in a cell ("A/R", not "A/A")')) }).strict()).min(1, 'at least 1 row').max(30, 'at most 30 rows') }).strict(),
      z.object({ t: z.literal('revisions'), items: z.array(z.object({ version: line(20), date: line(30), author: line(40), change: line(300) }).strict()).min(1, 'at least 1 revision').max(30, 'at most 30 revisions') }).strict(),
    ])).min(1, 'at least one block').max(D.blocks, `at most ${D.blocks} blocks`),
  }).strict().superRefine((v, c) => {
    // the table and chart rules the discriminated union cannot carry (a refined object is not a union member)
    v.blocks.forEach((b, i) => {
      if (b.t === 'table') tableRefine(b, c, ['blocks', i])
      if (b.t === 'chart') chartRefine(b, c, ['blocks', i])
      if (b.t === 'budget') tableRefine(b, c, ['blocks', i])
      if (b.t === 'raci') b.rows.forEach((r, k) => {
        if (r.cells.length !== b.roles.length) { c.addIssue({ code: 'custom', path: ['blocks', i, 'rows', k, 'cells'], message: `${r.cells.length} cells, the block has ${b.roles.length} roles` }); return }
        // RACI: one person answers for each task (exactly one A), and someone does it (at least one R)
        const has = (l: string) => r.cells.filter((x) => x.split('/').includes(l)).length
        if (has('A') !== 1) c.addIssue({ code: 'custom', path: ['blocks', i, 'rows', k, 'cells'], message: `${has('A')} roles marked A; exactly one role is accountable (A) for a task` })
        if (has('R') < 1) c.addIssue({ code: 'custom', path: ['blocks', i, 'rows', k, 'cells'], message: 'no role marked R; at least one role does the task (R, or "A/R")' })
      })
    })
    const charts = v.blocks.filter((b) => b.t === 'chart').length
    if (charts > D.charts) c.addIssue({ code: 'custom', path: ['blocks'], message: `${charts} charts, at most ${D.charts}` })
  }),
  dashboard: z.object({
    filters: z.array(line(40)).max(LIMITS.dashboard.filters).optional(),
    tiles: z.array(z.object({ layout: z.string().min(1).max(40), slots: slotsBag, w: z.number().int().min(1).max(4), bind: BindShape.optional() }).strict())
      .min(1, 'at least one tile').max(LIMITS.dashboard.tiles, `at most ${LIMITS.dashboard.tiles} tiles`),
  }).strict().superRefine((v, c) => {
    const n = v.tiles.filter((t) => t.bind).length
    if (n > BIND_MAX) c.addIssue({ code: 'custom', path: ['tiles'], message: `${n} tiles bound to a sheet, at most ${BIND_MAX}` })
  }),
  // free-form (§4.4): the source is the page itself, run only in the viewer's script sandbox; no slot, no layout. The
  // whole file stays within ARTIFACT_MAX_BYTES (checked after the shape). A NUL never belongs in a page.
  page: z.object({
    type: z.enum(PAGE_TYPES),
    source: z.string().min(1, 'empty').refine((s) => !s.includes('\u0000'), 'a NUL character: remove it'),
    language: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9+#._-]+$/, 'a language name such as "python" or "tsx"').optional(),
  }).strict(),
} as const

/** The file: `{ format, kind, template, brandKit, title, content }` (§3.1). brandKit: the kit's id and version used to
 * draw it (§4.3), null until the brand kit (parallel PR) exists: the renderer's default colours (engine BrandTokens
 * absent). */
export interface ArtifactFile {
  format: number
  kind: ArtifactKind
  template: { id: string; version: number }
  brandKit: { id: string; version: number } | null
  title: string
  content: ArtifactContent
}
export const ArtifactFileShape = z.object({
  format: z.literal(ARTIFACT_FORMAT),
  kind: z.enum(['slides', 'document', 'dashboard', 'page']),
  template: z.object({ id: z.string().min(1).max(60), version: z.number().int().min(1) }).strict(),
  brandKit: z.object({ id: z.string().min(1).max(60), version: z.number().int().min(1) }).strict().nullable(),
  title: z.string().min(1).max(120),
  content: z.unknown(),
}).strict()
