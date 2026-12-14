// Dashboards bound to a sheet in Drive (docs/design/artifacts.md phase 2, "Dashboard data from a Drive sheet"; decision
// docs/decisions/20261214-artifacts-sheet-dashboards.md). A dashboard tile may carry `bind: { slot?, file, sheet?,
// range }` (model.ts SheetBind): its number, chart or table slot takes the cells of that range of an .xlsx, .xls, .ods,
// .csv or .tsv file in Drive.
//
//   Saving (fillAtSave: the tool's create and edit, an edit session, a restore, Make a copy). Every binding is read as
//   the person saving and its values are written into the slot, so a version keeps the numbers it was made with: the
//   exports, the thumbnails and the history draw those, the same every time. A new binding (or one whose file, sheet,
//   range or slot changed) must be a spreadsheet the saver can read (else a problem, nothing saved), and is pinned to
//   that file by the file's link row (`link`, files/shares.ts file_shares: it follows the file's moves and in-app
//   updates, and goes dead when another file takes its path outside the app). The link is the server's: one the AI
//   writes is never taken. A binding kept as it was (same link, file, sheet, range, slot) keeps its saved values when
//   the saver cannot read it now, as a picture already in the artifact is kept (validate.ts grounding `kept`).
//
//   Opening (freshAtOpen: the viewer's pages of the newest version). Every binding is read again with the VIEWER's own
//   rights through its link (FileShares.open: the folder rules, or a grant on the sheet's own share; never the
//   artifact's keeper and never the dashboard's share), and the slot shows the fresh values. A viewer who cannot open
//   the sheet, a guest, a sheet replaced outside the app (the pin is dead) or values that no longer fit the slot: the
//   values saved with the version, and nothing about the file reaches someone who cannot open it (no name, no path, no
//   reason). Older versions always show their saved values.
//
// The bytes are read by the office worker (files/sheet-range.ts, isolated, values only: a formula is never calculated)
// within BIND_READ_MS a request; a file's ranges are read once and kept in memory by the file's identity (device,
// inode, size, change times), so opening a dashboard again costs nothing until the sheet changes. The access check runs
// for every viewer every time; the cache only saves the read.
import type { AppContext } from '../context'
import { officeWorkerWrite } from '../files/extract'
import { fileSharesOf } from '../files/shares'
import { readRegularAsync } from '../files/store'
import { SHEET_RANGE_MODE, sheetRangeInput, type RangeAsk, type RangeCell, type RangeResult } from '../files/sheet-range'
import { authorize } from '../policy/authorize'
import type { Principal } from '../policy/access'
import { fmt } from './templates/chart'
import { BIND_EXT, BindShape, boundSlotOf, layoutSchema, type ArtifactContent, type ArtifactTemplate, type ChartSlot, type ChartValue, type DashboardContent, type DashboardTile, type NumberSlot, type NumberValue, type SheetBind, type TableSlot, type TableValue } from './model'
import type { Problem } from './validate'

/** the largest spreadsheet a binding reads (SheetJS holds a workbook whole, about 100 times its size, in the worker) */
export const BIND_FILE_MAX = 10 * 1024 * 1024
/** one open's or save's reading of all its sheets, at most */
export const BIND_READ_MS = 10_000
/** files whose ranges stay in memory */
const CACHE_FILES = 200
/** A binding's file that only someone who cannot open it would see: a dot folder is never a Drive file. */
export const HIDDEN_SHEET = '.artifact-hidden/sheet.xlsx'

const extOf = (p: string) => (/\.([^./]+)$/.exec(p)?.[1] ?? '').toLowerCase()
const baseName = (p: string) => p.split('/').pop() ?? p
const askKey = (a: RangeAsk) => `${a.sheet ?? ''}\u0000${a.range}`

// ── reading ───────────────────────────────────────────────────────────────────────────────────────────────────────
interface Cached { at: string; results: Map<string, RangeResult> }
const cache = new Map<string, Cached>()
/** Tests only: forget what was read. */
export const resetSheetCache = () => cache.clear()

/** What reading one file's ranges as `user` gives: the cells (`open`), no access (nothing about the file), the file
 * replaced outside the app (only said to someone who can read what is at its path now), or a failure of a file they
 * can open (too large, not a spreadsheet, too slow). */
export type FileRead =
  | { kind: 'open'; name: string; at: string; results: Map<string, RangeResult> }
  | { kind: 'no_access' }
  | { kind: 'replaced'; name: string }
  | { kind: 'failed'; name: string; error: string }

/** Tests only: what reads the cells instead of the office worker (null: the worker) */
let readerForTests: ((ext: string, bytes: Uint8Array, asks: RangeAsk[]) => Promise<RangeResult[]>) | null = null
export const setSheetReaderForTests = (f: typeof readerForTests) => { readerForTests = f }

async function readCells(ext: string, bytes: Uint8Array, asks: RangeAsk[], signal: AbortSignal): Promise<RangeResult[]> {
  if (readerForTests) return readerForTests(ext, bytes, asks)
  const out = await officeWorkerWrite(SHEET_RANGE_MODE, sheetRangeInput(ext, asks, bytes), signal, 8 * 1024 * 1024)
  return (JSON.parse(out.toString('utf8')) as { results: RangeResult[] }).results
}

/** The ranges `asks` of the file behind `link`, read as `user` (FileShares.open: their own rights, the pin checked). */
export async function readLinked(ctx: AppContext, user: Principal, link: string, asks: RangeAsk[], o: { fresh?: boolean; signal: AbortSignal }): Promise<FileRead> {
  if (user.role === 'guest') return { kind: 'no_access' }
  const shares = fileSharesOf(ctx)
  const op = shares.open(user.id, link)
  if (op.kind !== 'open') {
    // the pin is dead (another file at its path): said only to someone the folder rules let read what is there now
    // (read again: open() marks the row dead as it finds the file replaced, after it took the row)
    const row = op.kind === 'no_access' && op.share ? shares.row(link) : null
    if (row && row.state === 'dead' && row.kind === 'file') {
      try { const r = authorize(ctx.files.fx, ctx.files.rules(), user, row.path, 'read'); if (r.exists && r.st!.isFile()) return { kind: 'replaced', name: baseName(r.rel) } } catch {}
    }
    return { kind: 'no_access' }
  }
  const name = op.name
  const ext = extOf(name)
  if (!(BIND_EXT as readonly string[]).includes(ext)) return { kind: 'failed', name, error: 'not a spreadsheet (.xlsx, .xls, .ods, .csv or .tsv)' }
  if (op.st.size > BIND_FILE_MAX) return { kind: 'failed', name, error: `larger than ${BIND_FILE_MAX / 1024 / 1024} MB` }
  const id = `${link}:${op.st.dev}:${op.st.ino}:${op.st.size}:${op.st.mtimeMs}:${op.st.ctimeMs}`
  const have = cache.get(id)
  if (have && !o.fresh && asks.every((a) => have.results.has(askKey(a)))) {
    cache.delete(id); cache.set(id, have)
    // the file was checked now (the same identity as when it was read): its values are as of now
    return { kind: 'open', name, at: new Date().toISOString(), results: have.results }
  }
  try {
    const { bytes } = await readRegularAsync(op.abs, BIND_FILE_MAX, op.st)
    const results = await readCells(ext, bytes, asks, o.signal)
    const at = new Date().toISOString()
    const map = new Map(asks.map((a, i) => [askKey(a), results[i] ?? { ok: false as const, error: 'not read' }]))
    // drop older entries of this link (a changed file) and the least recent past the cap
    for (const k of cache.keys()) if (k.startsWith(`${link}:`)) cache.delete(k)
    cache.set(id, { at, results: map })
    while (cache.size > CACHE_FILES) cache.delete(cache.keys().next().value!)
    return { kind: 'open', name, at, results: map }
  } catch (e) {
    if (o.signal.aborted) return { kind: 'failed', name, error: `it took longer than ${BIND_READ_MS / 1000} s` }
    return { kind: 'failed', name, error: e instanceof Error ? e.message.slice(0, 200) : 'could not be read' }
  }
}

// ── cells to a slot ───────────────────────────────────────────────────────────────────────────────────────────────
const shown = (v: RangeCell): string => (v === null ? '' : typeof v === 'number' ? fmt(v) : v)
/** a number from a cell: a number, or a text like "1,234", "12.5%", "₩3,000" */
function numberOf(v: RangeCell): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v !== 'string') return null
  const t = v.replace(/[,\s₩$€£¥%]/g, '')
  return /^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t) ? Number(t) : null
}
/** cut empty columns at the right and empty rows at the bottom */
function trim(cells: RangeCell[][]): RangeCell[][] {
  const rows = cells.filter((r, i) => i === 0 || r.some((v) => v !== null))
  let cols = 0
  for (const r of rows) for (let c = r.length - 1; c >= 0; c--) if (r[c] !== null) { if (c + 1 > cols) cols = c + 1; break }
  return rows.map((r) => r.slice(0, cols))
}
const cellName = (r: number, c: number) => `row ${r + 1}, column ${c + 1}`

/** The slot's value from the range's cells, on top of the value saved in it (a chart keeps its type and title, a KPI
 * its label and unit); or why the cells do not fit it. */
export function cellsToSlot(slot: NumberSlot | ChartSlot | TableSlot, saved: unknown, raw: RangeCell[][]): { value: unknown } | { error: string } {
  const cells = trim(raw)
  if (slot.t === 'number') {
    const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<NumberValue>
    const flat = cells.flat().filter((v) => v !== null)
    let label = s.label
    // a KPI's label from the sheet when the slot has none: "Revenue | 1,200 | +4%"
    if (!label && flat.length >= 2 && typeof flat[0] === 'string' && numberOf(flat[0]) === null) label = flat.shift() as string
    if (!flat.length) return { error: 'the range is empty' }
    if (flat.length > 2) return { error: `a KPI takes one cell (its value) or two (the value and its change); the range has ${flat.length} cells with values` }
    if (!label) return { error: 'the KPI has no label: give "label" in its slot' }
    const v = flat[0]!
    const value = numberOf(v) !== null && typeof v === 'number' ? v : typeof v === 'string' ? v.slice(0, 24) : v
    const d = flat[1]
    const delta = d === undefined ? s.delta : typeof d === 'number' ? `${d > 0 ? '+' : ''}${fmt(d)}` : d.slice(0, 24)
    return { value: { ...s, label, value, ...(delta !== undefined ? { delta } : {}) } }
  }
  if (slot.t === 'table') {
    if (!cells.length || !cells[0]!.length) return { error: 'the range is empty' }
    const head = cells[0]!
    if (head.length < slot.cols[0] || head.length > slot.cols[1]) return { error: `the range has ${head.length} columns; this table takes ${slot.cols[0]} to ${slot.cols[1]}` }
    const columns = head.map((v, c) => (shown(v).slice(0, 60) || `Column ${c + 1}`))
    // a table shows the first rows that fit it (a top-N table is sorted in its sheet)
    const rows = cells.slice(1, 1 + slot.rows[1]).map((r) => head.map((_, c) => { const v = r[c] ?? null; return v === null ? '' : v }))
    if (rows.length < slot.rows[0]) return { error: `the range has ${rows.length} rows under its header; this table takes at least ${slot.rows[0]}` }
    const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<TableValue>
    return { value: { ...(s.caption ? { caption: s.caption } : {}), columns, rows } }
  }
  // a chart: the first row names the series (its first cell is the labels' column), each row below is a point
  if (cells.length < 2 || cells[0]!.length < 2) return { error: 'a chart\'s range has a header row (the series names) and a row a point: a label, then a value per series' }
  const head = cells[0]!
  const names = head.slice(1).map((v, i) => shown(v).slice(0, 40) || `Series ${i + 1}`)
  if (names.length < slot.series[0] || names.length > slot.series[1]) return { error: `the range has ${names.length} series (columns after the labels); this chart takes ${slot.series[0]} to ${slot.series[1]}` }
  let body = cells.slice(1)
  // a chart shows the last points that fit it (a series over time grows at its end)
  if (body.length > slot.points[1]) body = body.slice(body.length - slot.points[1])
  if (body.length < slot.points[0]) return { error: `the range has ${body.length} points; this chart takes at least ${slot.points[0]}` }
  const labels: string[] = []
  const series = names.map((name) => ({ name, values: [] as number[] }))
  const first = cells.length - body.length
  for (const [k, r] of body.entries()) {
    labels.push(shown(r[0] ?? null).slice(0, 40) || String(k + 1))
    for (let c = 1; c <= names.length; c++) {
      const n = numberOf(r[c] ?? null)
      if (n === null) return { error: `${cellName(first + k, c)} is ${r[c] === null || r[c] === undefined ? 'empty' : 'not a number'}: a chart's values are numbers` }
      series[c - 1]!.values.push(n)
    }
  }
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<ChartValue>
  const type = s.type && slot.types.includes(s.type) ? s.type : slot.types[0]!
  return { value: { type, ...(s.title ? { title: s.title } : {}), labels, series } }
}

// ── the tiles ─────────────────────────────────────────────────────────────────────────────────────────────────────
interface Bound { i: number; tile: DashboardTile; bind: SheetBind; slot: string; spec: NumberSlot | ChartSlot | TableSlot }
/** The tiles of `content` with a well-formed binding to a slot of their layout (anything else is left to validate.ts). */
function boundTiles(t: ArtifactTemplate, content: unknown): Bound[] {
  if (t.kind !== 'dashboard' || !content || typeof content !== 'object') return []
  const tiles = (content as { tiles?: unknown }).tiles
  if (!Array.isArray(tiles)) return []
  const out: Bound[] = []
  tiles.forEach((tile: DashboardTile, i) => {
    if (!tile || typeof tile !== 'object' || !tile.bind || typeof tile.layout !== 'string' || !tile.slots || typeof tile.slots !== 'object') return
    const b = BindShape.safeParse(tile.bind)
    const l = Object.hasOwn(t.layouts, tile.layout) ? t.layouts[tile.layout]! : null
    if (!b.success || !l) return
    const s = boundSlotOf(l, b.data)
    if (typeof s === 'string') return
    out.push({ i, tile, bind: b.data, slot: s.name, spec: s.slot })
  })
  return out
}
/** Does the content have a tile bound to a sheet? */
export const hasBindings = (t: ArtifactTemplate, content: unknown) => boundTiles(t, content).length > 0

const sameBind = (a: SheetBind, b: SheetBind, slotA: string, slotB: string) => a.file === b.file && (a.sheet ?? '') === (b.sheet ?? '') && a.range === b.range && slotA === slotB
const askOf = (b: SheetBind): RangeAsk => ({ ...(b.sheet ? { sheet: b.sheet } : {}), range: b.range })

/** Read the bindings grouped by file, all within BIND_READ_MS. */
async function readAll(ctx: AppContext, user: Principal, byLink: Map<string, RangeAsk[]>, fresh: boolean): Promise<Map<string, FileRead>> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), BIND_READ_MS)
  try {
    const out = new Map<string, FileRead>()
    await Promise.all([...byLink].map(async ([link, asks]) => { out.set(link, await readLinked(ctx, user, link, asks, { fresh, signal: ctl.signal })) }))
    return out
  } finally { clearTimeout(timer) }
}

/**
 * Saving (see the header): `content` as the AI or a person sent it, `prev` the newest version's content (null for a
 * new artifact or a copy). Every well-formed binding is read as `user` and its values written into its slot; a new or
 * changed binding is pinned (`link`) to the file the saver read. Problems for what the saver cannot read or what does not
 * fit, with exact paths; nothing else changes. `dropUnreadable`: Make a copy leaves out the bindings the copier cannot
 * open (their saved values stay).
 */
export async function fillAtSave(ctx: AppContext, user: Principal, t: ArtifactTemplate, content: unknown, prev: ArtifactContent | null, o: { dropUnreadable?: boolean } = {}): Promise<{ content: unknown; problems: Problem[] }> {
  const bound = boundTiles(t, content)
  if (!bound.length) return { content, problems: [] }
  const out = structuredClone(content) as DashboardContent
  const before = boundTiles(t, prev).filter((b) => b.bind.link)
  const problems: Problem[] = []
  const byLink = new Map<string, RangeAsk[]>()
  const plan: { b: Bound; tile: DashboardTile; kept: boolean }[] = []
  for (const b of bound) {
    const tile = out.tiles[b.i]!
    const at = `tiles[${b.i}].bind`
    const was = b.bind.link ? before.find((p) => p.bind.link === b.bind.link && (b.bind.file === HIDDEN_SHEET || sameBind(p.bind, b.bind, p.slot, b.slot))) : undefined
    if (was) {
      // kept as it was (or masked in an edit session: its own file, sheet and range back)
      tile.bind = { ...(b.bind.slot ? { slot: b.bind.slot } : {}), file: was.bind.file, ...(was.bind.sheet ? { sheet: was.bind.sheet } : {}), range: was.bind.range, link: was.bind.link }
      plan.push({ b: { ...b, bind: tile.bind }, tile, kept: true })
    } else {
      // new or changed: the server pins it, never the link the content carried
      const bind: SheetBind = { ...b.bind }
      delete bind.link
      if (bind.file === HIDDEN_SHEET) { problems.push({ path: `${at}.file`, message: `"${HIDDEN_SHEET}" is a placeholder, not a file: leave that tile's bind as it was` }); continue }
      let rel: string
      try {
        const r = authorize(ctx.files.fx, ctx.files.rules(), user, bind.file, 'read')
        if (!r.exists || !r.st!.isFile()) throw new Error('none')
        rel = r.rel
      } catch {
        if (o.dropUnreadable) { delete tile.bind; continue }
        problems.push({ path: `${at}.file`, message: `no spreadsheet you can read at "${bind.file}": bind a file the person asking can open` })
        continue
      }
      const link = user.role === 'guest' ? null : fileSharesOf(ctx).ensureFor(rel, user.id)
      if (!link) { problems.push({ path: `${at}.file`, message: `no spreadsheet you can read at "${bind.file}"` }); continue }
      tile.bind = { ...bind, file: rel, link }
      plan.push({ b: { ...b, bind: tile.bind }, tile, kept: false })
    }
    const link = tile.bind!.link!
    const asks = byLink.get(link) ?? []
    if (!asks.some((a) => askKey(a) === askKey(askOf(tile.bind!)))) asks.push(askOf(tile.bind!))
    byLink.set(link, asks)
  }
  const reads = await readAll(ctx, user, byLink, true)
  for (const { b, tile, kept } of plan) {
    const at = `tiles[${b.i}].bind`
    const r = reads.get(tile.bind!.link!)
    const fail = (message: string) => {
      // kept as it was: the saved values stay (as a picture already in the artifact); new: the saver fixes it
      if (kept) return
      if (o.dropUnreadable) { delete tile.bind; return }
      problems.push({ path: at, message })
    }
    if (!r || r.kind === 'no_access') { fail(`no spreadsheet you can read at "${b.bind.file}"`); continue }
    if (r.kind === 'replaced') { fail(`"${b.bind.file}" was replaced outside the app since it was bound: bind it again`); continue }
    if (r.kind === 'failed') { fail(`"${b.bind.file}" could not be read: ${r.error}`); continue }
    const res = r.results.get(askKey(askOf(tile.bind!)))
    if (!res || !res.ok) { fail(`${res && !res.ok ? res.error : 'not read'}`); continue }
    const v = cellsToSlot(b.spec, tile.slots[b.slot], res.cells)
    if ('error' in v) { fail(`the cells of ${b.bind.range} do not fit slot "${b.slot}": ${v.error}`); continue }
    tile.slots[b.slot] = v.value
  }
  return { content: out, problems }
}

/** What the viewer is told about a bound dashboard's data (shared ArtifactDocPages.data). */
export interface BoundData {
  /** bindings drawn from their sheet now, and those showing the values saved with the version */
  fresh: number
  saved: number
  /** when the fresh values were read (the oldest of them); null when none is fresh */
  readAt: string | null
  /** the files read now, by name (each one the viewer can open) */
  files: string[]
  /** files the viewer can open that could not be read now, by name (their saved values are shown) */
  failed: string[]
}

/**
 * Opening the newest version (see the header): every binding read again as the viewer; a slot whose fresh values the
 * viewer may see and that fit it shows them, every other keeps the saved value. `fresh`: Refresh (read again even when
 * the file has not changed). Nothing is saved.
 */
export async function freshAtOpen(ctx: AppContext, user: Principal, t: ArtifactTemplate, content: ArtifactContent, o: { fresh?: boolean } = {}): Promise<{ content: ArtifactContent; data: BoundData } | null> {
  const bound = boundTiles(t, content).filter((b) => b.bind.link)
  if (!bound.length) return null
  const byLink = new Map<string, RangeAsk[]>()
  for (const b of bound) {
    const asks = byLink.get(b.bind.link!) ?? []
    if (!asks.some((a) => askKey(a) === askKey(askOf(b.bind)))) asks.push(askOf(b.bind))
    byLink.set(b.bind.link!, asks)
  }
  const reads = await readAll(ctx, user, byLink, !!o.fresh)
  const out = structuredClone(content) as DashboardContent
  const files = new Set<string>(), failed = new Set<string>()
  let fresh = 0, readAt: string | null = null
  for (const b of bound) {
    const r = reads.get(b.bind.link!)
    if (!r || r.kind === 'no_access') continue
    if (r.kind === 'replaced' || r.kind === 'failed') { failed.add(r.name); continue }
    const res = r.results.get(askKey(askOf(b.bind)))
    if (!res?.ok) { failed.add(r.name); continue }
    const v = cellsToSlot(b.spec, b.tile.slots[b.slot], res.cells)
    const tile = out.tiles[b.i]!
    const next = { ...tile.slots, ...('value' in v ? { [b.slot]: v.value } : {}) }
    // values that no longer fit the slot (a sheet grown past it, a text where a number was): the saved ones
    if ('error' in v || !layoutSchema(t.layouts[tile.layout]!).safeParse(next).success) { failed.add(r.name); continue }
    tile.slots = next
    fresh++
    files.add(r.name)
    if (!readAt || r.at < readAt) readAt = r.at
  }
  return { content: out, data: { fresh, saved: bound.length - fresh, readAt, files: [...files].slice(0, 10), failed: [...failed].filter((n) => !files.has(n)).slice(0, 10) } }
}

/** An edit session's view (tool.ts sessionView, §6.4): a binding to a file the editor cannot read shows as HIDDEN_SHEET
 * with no sheet and range (kept as it was when the AI leaves it so: fillAtSave). `hidden`: the paths masked. */
export function maskBindings(t: ArtifactTemplate, content: ArtifactContent, keep: (path: string) => boolean, hidden: string[]): ArtifactContent {
  if (t.kind !== 'dashboard') return content
  const out = structuredClone(content) as DashboardContent
  if (!Array.isArray(out.tiles)) return content
  for (const tile of out.tiles) {
    const b = tile?.bind
    if (!b || typeof b.file !== 'string' || keep(b.file)) continue
    hidden.push(b.file)
    tile.bind = { ...(b.slot ? { slot: b.slot } : {}), file: HIDDEN_SHEET, range: 'A1', ...(b.link ? { link: b.link } : {}) }
  }
  return out
}
