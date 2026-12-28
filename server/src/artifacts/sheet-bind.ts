// Dashboards bound to a sheet in Drive (docs/design/artifacts.md phase 2, "Dashboard data from a Drive sheet"; decision
// docs/decisions/20261214-artifacts-sheet-dashboards.md). A dashboard tile may carry `bind: { slot?, file, sheet?,
// range }` (model.ts SheetBind): its number, chart or table slot takes the cells of that range of an .xlsx, .xls, .ods,
// .csv or .tsv file in Drive.
//
//   Saving (fillAtSave: the tool's create and edit, an edit session, a restore, Make a copy). The content's shape and
//   counts are checked before any file is read (tool.ts checkWithSheets). Every binding is read as the person saving and
//   its values are written into the slot, so a version keeps the numbers it was made with: the exports and the history
//   draw those, the same every time. A new binding (or one whose file, sheet, range or slot changed) must be a
//   spreadsheet of at most BIND_FILE_MAX the saver can read (else a problem, nothing saved), and only then is it pinned
//   to that file by the file's link row (`link`, files/shares.ts file_shares: it follows the file's moves and in-app
//   updates, and goes dead when another file takes its path outside the app). The link is the server's: one the
//   content carries is never taken, and no reader or AI ever sees it (maskBindings). A binding kept as it was (same
//   file, sheet, range, slot; or an edit session's placeholder of it) keeps its saved values when the saver cannot read
//   it now, as a picture already in the artifact is kept (validate.ts grounding `kept`).
//
//   Never wider (hideNarrower): saved values are the sheet's data, so they are kept, and shown, only where everyone who
//   reads the dashboard reads the sheet too: its folder rules' readers, a folder share's people above it and the people
//   of the dashboard's own share (as thumb.ts / team-files/embed.ts embedNarrowerFor does for pictures). Where someone
//   would see them who cannot open the sheet, the slot holds a stand-in (standIn: the tile's own words, every value a
//   dash), at every save, and every page, export and copy checks again against where the dashboard is now and who it is
//   shared with now (it may have moved to a wider folder, or been shared since).
//
//   Opening (freshAtOpen: the viewer's pages of the newest version). Every binding is read again with the VIEWER's own
//   rights through its link (the folder rules, or a grant on the sheet's own share, checked before the server looks at
//   the file; never the artifact's keeper and never the dashboard's share), and the slot shows the fresh values if they
//   fit it (its schema and the template's fitter). A viewer who cannot open the sheet, a guest, a sheet replaced outside
//   the app (the pin is dead) or values that do not fit: the values saved with the version (or their stand-in), and
//   nothing about the file reaches someone who cannot open it (no name, no path, no reason). Older versions always show
//   their saved values.
//
// The bytes are read by the office worker (files/sheet-range.ts, isolated, values only: a formula is never calculated)
// one file after another, inside the worker's slot (files/extract.ts officeWorkerSlot: a waiting read holds no bytes),
// within BIND_READ_MS a request; a file's ranges are read once and kept in memory by the file's identity (device, inode,
// size, change times), and viewers asking for the same file at once share one read. A person's reads that miss the
// cache are limited, opens and saves each on their own (BIND_READS_PER_MINUTE, BIND_SAVE_READS_PER_MINUTE): a save
// uses the cache too. The access check runs for every viewer every time; the cache only saves
// the read.
import type { AppContext } from '../context'
import type fs from 'node:fs'
import { officeWorkerWrite } from '../files/extract'
import { artifactOfFile, COLS, fileSharesOf, REACHES, type ShareRow } from '../files/shares'
import { neverShared, personalProjectFolders, receiverSees } from '../files/share-places'
import { checkRegular } from '../team-files/place'
import { shareAbove, shareGrantees, shareReaders } from '../files/share-readers'
import { folderSharesOf } from '../files/folder-shares'
import { readRegularAsync, readRegularPieces } from '../files/store'
import { SHEET_RANGE_MODE, sheetRangeInput, type RangeAsk, type RangeCell, type RangeResult } from '../files/sheet-range'
import { authorize } from '../policy/authorize'
import { ToolError } from '../policy/errors'
import { atLeast, loadPrincipal, type Principal } from '../policy/access'
import { embedNarrowerFor } from '../team-files/embed'
import { fmt } from './templates/chart'
import { BIND_EXT, BIND_MAX, BindShape, LIMITS, STAND_IN, boundSlotOf, layoutSchema, type ArtifactContent, type ArtifactTemplate, type ChartSlot, type ChartValue, type DashboardContent, type DashboardTile, type NumberSlot, type NumberValue, type SheetBind, type TableSlot, type TableValue } from './model'
import { checkFit, type Problem } from './validate'
import type { BrandTokens } from './engine/template'
import { measuredIn } from './engine/text'
import { paletteOf } from './templates/theme'

/** the largest spreadsheet a binding reads (SheetJS holds a workbook whole, about 100 times its size, in the worker) */
export const BIND_FILE_MAX = 10 * 1024 * 1024
/** one open's or save's reading of all its sheets, at most */
export const BIND_READ_MS = 10_000
/** files whose ranges stay in memory */
const CACHE_FILES = 200
/** cache-missing reads of a sheet a person's opens may make in a minute */
export const BIND_READS_PER_MINUTE = 60
/** cache-missing reads of a sheet a person's saves may make in a minute (their own budget: opens never use it up) */
export const BIND_SAVE_READS_PER_MINUTE = 60
/** A binding's file as someone who cannot open it sees it (an edit session, artifact_doc read): a dot folder is never a
 * Drive file. `-<n>` names which of the version's bindings it stands for (hiddenSheet), so a save keeps that one. */
export const HIDDEN_SHEET = '.artifact-hidden/sheet.xlsx'
export const hiddenSheet = (n: number) => `.artifact-hidden/sheet-${n + 1}.xlsx`
const HIDDEN_RE = /^\.artifact-hidden\/sheet(?:-(\d{1,3}))?\.xlsx$/
/** the binding (index into the version's bindings) a placeholder stands for; -1: a placeholder naming none; null: a file */
const hiddenIndex = (file: string): number | null => { const m = HIDDEN_RE.exec(file); return m ? (m[1] ? Number(m[1]) - 1 : -1) : null }
/** the value a stand-in shows in every cell (model.ts) */
export { STAND_IN }

const extOf = (p: string) => (/\.([^./]+)$/.exec(p)?.[1] ?? '').toLowerCase()
const baseName = (p: string) => p.split('/').pop() ?? p
const askKey = (a: RangeAsk) => `${a.sheet ?? ''}\u0000${a.range}`

// ── reading ───────────────────────────────────────────────────────────────────────────────────────────────────────
interface Cached { at: string; results: Map<string, RangeResult> }
const cache = new Map<string, Cached>()
/** reads running now, by file identity and ranges: viewers asking at once share one */
const inflight = new Map<string, Promise<Cached>>()
/** each person's cache-missing reads of the last minute: their opens', and their saves' */
const reads = { open: new Map<string, number[]>(), save: new Map<string, number[]>() }
const READS_MAX = { open: BIND_READS_PER_MINUTE, save: BIND_SAVE_READS_PER_MINUTE }
/** Tests only: forget what was read (and the read counts, unless `keepCounts`). */
export const resetSheetCache = (keepCounts = false) => { cache.clear(); if (!keepCounts) { reads.open.clear(); reads.save.clear() } }

/** Count one cache-missing read for `userId` in the budget `kind`; false at the limit. */
function takeRead(userId: string, kind: 'open' | 'save'): boolean {
  const at = Date.now()
  const map = reads[kind]
  const recent = (map.get(userId) ?? []).filter((x) => at - x < 60_000)
  if (recent.length >= READS_MAX[kind]) return false
  recent.push(at)
  map.set(userId, recent)
  if (map.size > 10_000) for (const [k, ts] of map) if (!ts.some((x) => at - x < 60_000)) map.delete(k)
  return true
}

/** What reading one file's ranges as `user` gives: the cells (`open`), no access (nothing about the file), the file
 * replaced outside the app (only said to someone who can read what is at its path now), or a failure of a file they
 * can open (too large, not a spreadsheet, too slow, too many reads). */
export type FileRead =
  | { kind: 'open'; name: string; at: string; results: Map<string, RangeResult> }
  | { kind: 'no_access' }
  | { kind: 'replaced'; name: string }
  | { kind: 'failed'; name: string; error: string }

/** Tests only: what reads the cells instead of the office worker (null: the worker) */
let readerForTests: ((ext: string, bytes: Uint8Array, asks: RangeAsk[]) => Promise<RangeResult[]>) | null = null
export const setSheetReaderForTests = (f: typeof readerForTests) => { readerForTests = f }

/** The cells of `asks` of the file at `abs` (the very file `st` saw). The bytes are read once a worker is free, straight
 * into the request (files/extract.ts officeWorkerWrite), never held while waiting and never copied whole again. */
async function readCells(ext: string, abs: string, st: fs.Stats, asks: RangeAsk[], signal: AbortSignal): Promise<RangeResult[]> {
  if (readerForTests) return readerForTests(ext, (await readRegularAsync(abs, BIND_FILE_MAX, st)).bytes, asks)
  const request = () => sheetRangeInput(ext, asks, st.size, async (into) => {
    let off = 0
    await readRegularPieces(abs, st, (piece) => {
      if (off + piece.length > into.length) throw new ToolError('the file changed while it was read')
      into.set(piece, off)
      off += piece.length
    }, signal)
    if (off !== into.length) throw new ToolError('the file changed while it was read')
  })
  const out = await officeWorkerWrite(SHEET_RANGE_MODE, request, signal, 8 * 1024 * 1024)
  return (JSON.parse(out.toString('utf8')) as { results: RangeResult[] }).results
}

/** May `user` open the sheet behind the live link row `row` themselves: the folder rules, a grant of that share (the
 * sheet's own share), or a live, unpaused folder share at or above it with a grant that reaches them? Asked before the
 * share is opened, so someone who may not never makes the server look at the file (no hash, no pin marked dead by their
 * open). FileShares.openPinned decides again after (with the owner's and the folder's own checks). The same people
 * count as the sheet's readers in hideNarrower (sheetReaders). */
function mayOpen(ctx: AppContext, user: Principal, row: { id: string; path: string }): boolean {
  try {
    const r = authorize(ctx.files.fx, ctx.files.rules(), user, row.path, 'read')
    if (r.exists && r.st!.isFile()) return true
  } catch { /* not by the folder rules */ }
  if (ctx.db.query(`SELECT 1 FROM file_share_grants g WHERE g.share_id = ? AND ${REACHES('g')} LIMIT 1`).get(row.id, user.id, user.id, user.id)) return true
  return shareReaders(ctx.db, row.path.split('/'), { unpaused: true }).has(user.id)
}

/** The people a grant of the sheet's own live file share `row` (the binding's link row) lets in, while its owner (when
 * known) still edits the sheet (as FileShares.open counts them): readers of the sheet besides its folder rules and
 * folder shares. Asked only once the pin was checked (FileShares.pinCheck): the row is still that file. */
function sheetGrantees(ctx: AppContext, row: { id: string; path: string; owner_id: string | null }): ReadonlySet<string> {
  if (row.owner_id) {
    const o = loadPrincipal(ctx.db, row.owner_id)
    if (!o || o.role === 'guest' || !atLeast(ctx.files.rules().access(o, row.path.split('/')), 'write')) return new Set()
  }
  return shareGrantees(ctx.db, row.id)
}

/** A dead pin: what is at its path now, by name, only to someone the folder rules let read it; else nothing. */
function replacedFor(ctx: AppContext, user: Principal, path: string): FileRead {
  try { const r = authorize(ctx.files.fx, ctx.files.rules(), user, path, 'read'); if (r.exists && r.st!.isFile()) return { kind: 'replaced', name: baseName(r.rel) } } catch {}
  return { kind: 'no_access' }
}

const ABORTED = new Error('aborted')
/** `p`, or ABORTED as soon as `signal` ends (this caller stops waiting; `p` goes on for the others) */
function untilAborted<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(ABORTED)
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(ABORTED)
    signal.addEventListener('abort', stop, { once: true })
    p.then((v) => { signal.removeEventListener('abort', stop); resolve(v) }, (e) => { signal.removeEventListener('abort', stop); reject(e) })
  })
}

/** The ranges `asks` of the file behind `link`, read as `user` (their own rights, the pin checked). `limit`: whose
 * budget a cache-missing read takes (an open's, BIND_READS_PER_MINUTE, or a save's, BIND_SAVE_READS_PER_MINUTE). */
export async function readLinked(ctx: AppContext, user: Principal, link: string, asks: RangeAsk[], o: { fresh?: boolean; signal: AbortSignal; limit?: 'open' | 'save' }): Promise<FileRead> {
  if (user.role === 'guest') return { kind: 'no_access' }
  const shares = fileSharesOf(ctx)
  const row = shares.row(link)
  if (!row || row.kind !== 'file') return { kind: 'no_access' }
  if (row.state === 'dead') return replacedFor(ctx, user, row.path)
  if (row.state !== 'live' || !mayOpen(ctx, user, row)) return { kind: 'no_access' }
  const op = shares.openPinned(user.id, link)
  if (op.kind !== 'open') {
    // open() makes the row dead as it finds the file replaced
    const now = shares.row(link)
    return now?.state === 'dead' ? replacedFor(ctx, user, now.path) : { kind: 'no_access' }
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
  const key = `${id}\u0001${asks.map(askKey).sort().join('\u0001')}`
  let running = inflight.get(key)
  if (!running) {
    if (o.limit && !takeRead(user.id, o.limit)) return { kind: 'failed', name, error: 'read too often just now: try again in a minute' }
    running = (async () => {
      // the shared read's own time limit: one viewer's request ending (their open's BIND_READ_MS) never stops it for the
      // others waiting on it
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), BIND_READ_MS)
      let results: RangeResult[]
      try { results = await readCells(ext, op.abs, op.st, asks, ctl.signal) } finally { clearTimeout(timer) }
      const got: Cached = { at: new Date().toISOString(), results: new Map(asks.map((a, i) => [askKey(a), results[i] ?? { ok: false as const, error: 'not read' }])) }
      // drop older entries of this link (a changed file) and the least recent past the cap
      for (const k of cache.keys()) if (k.startsWith(`${link}:`)) cache.delete(k)
      cache.set(id, got)
      while (cache.size > CACHE_FILES) cache.delete(cache.keys().next().value!)
      return got
    })()
    inflight.set(key, running)
    const mine = running
    void mine.catch(() => {}).finally(() => { if (inflight.get(key) === mine) inflight.delete(key) })
  }
  try {
    const got = await untilAborted(running, o.signal)
    return { kind: 'open', name, at: got.at, results: got.results }
  } catch (e) {
    if (o.signal.aborted || e === ABORTED) return { kind: 'failed', name, error: `it took longer than ${BIND_READ_MS / 1000} s` }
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
export function cellsToSlot(slot: NumberSlot | ChartSlot | TableSlot, saved: unknown, raw: RangeCell[][], o: { labelFromSheet?: boolean } = {}): { value: unknown } | { error: string } {
  const cells = trim(raw)
  if (slot.t === 'number') {
    const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<NumberValue>
    const flat = cells.flat().filter((v) => v !== null)
    let label = s.label
    // a KPI's label from the sheet when the slot has none: "Revenue | 1,200 | +4%"; `labelFromSheet`: the saved label is
    // the sheet's (or its stand-in), so the sheet's first cell is taken again (the saved one when it has no label now)
    const derive = !label || !!o.labelFromSheet
    if (derive && flat.length >= 2 && typeof flat[0] === 'string' && numberOf(flat[0]) === null) label = flat.shift() as string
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
/** The tiles of `content` with a well-formed binding to a slot of their layout (anything else is left to validate.ts).
 * Walks at most the dashboard's tile limit and returns at most BIND_MAX: content past those is refused by its schema
 * before anything is read (tool.ts checkWithSheets). */
function boundTiles(t: ArtifactTemplate, content: unknown): Bound[] {
  if (t.kind !== 'dashboard' || !content || typeof content !== 'object') return []
  const tiles = (content as { tiles?: unknown }).tiles
  if (!Array.isArray(tiles)) return []
  const out: Bound[] = []
  for (let i = 0; i < Math.min(tiles.length, LIMITS.dashboard.tiles) && out.length < BIND_MAX; i++) {
    const tile = tiles[i] as DashboardTile
    if (!tile || typeof tile !== 'object' || !tile.bind || typeof tile.layout !== 'string' || !tile.slots || typeof tile.slots !== 'object') continue
    const b = BindShape.safeParse(tile.bind)
    const l = Object.hasOwn(t.layouts, tile.layout) ? t.layouts[tile.layout]! : null
    if (!b.success || !l) continue
    const s = boundSlotOf(l, b.data)
    if (typeof s === 'string') continue
    out.push({ i, tile, bind: b.data, slot: s.name, spec: s.slot })
  }
  return out
}
/** The pins (`link`) of the content's well-formed bindings (artifacts/sheet-reseal.ts: which sheets a version reads). */
export const bindLinks = (t: ArtifactTemplate, content: unknown): string[] => boundTiles(t, content).flatMap((b) => (b.bind.link ? [b.bind.link] : []))
/** Does the content have a tile bound to a sheet? */
export const hasBindings = (t: ArtifactTemplate, content: unknown) => boundTiles(t, content).length > 0

const sameBind = (a: SheetBind, b: SheetBind, slotA: string, slotB: string) => a.file === b.file && (a.sheet ?? '') === (b.sheet ?? '') && a.range === b.range && slotA === slotB
const askOf = (b: SheetBind): RangeAsk => ({ ...(b.sheet ? { sheet: b.sheet } : {}), range: b.range })
/** Where a binding's sheet is, and where to check who reads it. `now`: its link row's path (live, or trashed: where it
 * last was), else the path it was bound at. `check`: the paths whose readers must all read the dashboard's readers'
 * way for its values to be shown: the live row's path; a trashed row's path and the path at the last save (the
 * narrowest of both: its readers are not who reads it now); null (no row, a dead pin, a purged row, no link): nobody
 * is known to read it, so its values are shown to nobody but as stand-ins. `row`: the live or trashed row. */
function sheetWhere(ctx: AppContext, b: SheetBind): { now: string; check: string[] | null; row: ShareRow | null } {
  const row = b.link ? fileSharesOf(ctx).row(b.link) : null
  if (!row || row.kind !== 'file' || (row.state !== 'live' && row.state !== 'trashed')) return { now: b.file, check: null, row: null }
  if (row.state === 'live') return { now: row.path, check: [row.path], row }
  return { now: row.path, check: row.path === b.file ? [row.path] : [row.path, b.file], row }
}

/** Tests only: one open's or save's time limit (null: BIND_READ_MS) */
let readMsForTests: number | null = null
export const setBindReadMsForTests = (ms: number | null) => { readMsForTests = ms }

/** Read the bindings grouped by file, one file after another, all within BIND_READ_MS. */
async function readAll(ctx: AppContext, user: Principal, byLink: Map<string, RangeAsk[]>, o: { fresh: boolean; limit: 'open' | 'save' }): Promise<Map<string, FileRead>> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), readMsForTests ?? BIND_READ_MS)
  try {
    const out = new Map<string, FileRead>()
    for (const [link, asks] of byLink) {
      // past the time limit: no more files are read (nor counted against the person's reads); those left out keep their
      // saved values, as a file not read in time does
      if (ctl.signal.aborted) break
      out.set(link, await readLinked(ctx, user, link, asks, { fresh: o.fresh, signal: ctl.signal, limit: o.limit }))
    }
    return out
  } finally { clearTimeout(timer) }
}

// ── never wider ───────────────────────────────────────────────────────────────────────────────────────────────────
/** What a bound slot shows where its values may not be shown: the tile's own words (a KPI's label and unit, a chart's
 * type and title, a table's caption), every value a dash (a chart's a zero), the fewest rows, columns, points and
 * series its slot takes. Nothing of the sheet's cells: a KPI label taken from the sheet (`bind.labelFromSheet`) is a
 * dash too. */
export function standIn(slot: NumberSlot | ChartSlot | TableSlot, saved: unknown, bind?: { labelFromSheet?: unknown } | null): unknown {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>
  const words = (k: string) => (typeof s[k] === 'string' && s[k] ? { [k]: s[k] as string } : {})
  const ownLabel = bind?.labelFromSheet !== true && typeof s.label === 'string' && s.label ? s.label : null
  if (slot.t === 'number') return { label: ownLabel ?? STAND_IN, value: STAND_IN, ...words('unit') }
  if (slot.t === 'table') {
    const cols = Math.max(1, slot.cols[0]), rows = Math.min(slot.rows[1], Math.max(1, slot.rows[0]))
    return { ...words('caption'), columns: Array<string>(cols).fill(STAND_IN), rows: Array.from({ length: rows }, () => Array<string>(cols).fill(STAND_IN)) }
  }
  const type = typeof s.type === 'string' && (slot.types as string[]).includes(s.type) ? s.type as ChartValue['type'] : slot.types[0]!
  const points = Math.max(1, slot.points[0]), series = type === 'donut' ? 1 : Math.max(1, slot.series[0])
  return { type, ...words('title'), labels: Array<string>(points).fill(STAND_IN), series: Array.from({ length: series }, () => ({ name: STAND_IN, values: Array<number>(points).fill(0) })), hidden: true as const }
}

/** The content with every bound slot as its stand-in, whoever reads it: for what is kept apart from the version and
 * outlives today's readers (a comment's block label, comments.ts), so it never carries a sheet's values. */
export function standInAll(t: ArtifactTemplate, content: ArtifactContent): ArtifactContent {
  const bound = boundTiles(t, content)
  if (!bound.length) return content
  const out = structuredClone(content) as DashboardContent
  for (const b of bound) out.tiles[b.i]!.slots[b.slot] = standIn(b.spec, b.tile.slots[b.slot], b.bind)
  return out
}

/** Who reads the dashboard at `docPath` now against a sheet: (the sheet's segments) => can one of them not read it? Its
 * readers: the folder rules and a folder share above it (embedNarrowerFor, files/share-readers.ts readerCheck; a paused
 * one counts: more readers is the safe side) and the people of the dashboard's own file share (a grant reaches only the
 * viewer routes, which show what this allows). The sheet's readers, as mayOpen lets them open it: the folder rules, a
 * live unpaused folder share above it (a paused one opens nothing now) and the people of the sheet's own share. */
function audienceNarrower(ctx: AppContext, docPath: string, people?: readonly Principal[]): (sheetSegs: readonly string[], grantees: ReadonlySet<string>, o?: { noFolderShares?: boolean }) => boolean {
  const share = ctx.db.query("SELECT id FROM file_shares WHERE state = 'live' AND kind = 'file' AND path = ?").get(docPath) as { id: string } | null
  let now: ReadonlySet<string> = new Set()
  const narrower = embedNarrowerFor(ctx.db, ctx.files.rules(), docPath.split('/'), share ? shareGrantees(ctx.db, share.id) : new Set(), { unpaused: true, also: () => now, ...(people ? { people } : {}) })
  return (segs, grantees, o) => { now = grantees; try { return narrower(segs, o) } finally { now = new Set() } }
}

/** The people the live, unpaused folder shares above the live sheet row `row` let open that very file now, as
 * FileShares.openPinned would (FolderShares.openChild through the nearest one, grantFor for the rows above): only while
 * the nearest one would open it (its owner, a place a receiver sees, a regular singly linked file of the row's inode
 * and device), and of each row only while its own folder is still the one shared (FolderShares.pinHolds). A swapped
 * folder above counts nobody. Only looks: it runs on every viewer's page, export, AI read and save, so it never
 * pauses, ends, audits or tells anyone (openChild does, as its owner), and any error counts nobody (the folder rules
 * alone: fewer readers of the sheet, the safe side). */
function folderReaders(ctx: AppContext, row: ShareRow): ReadonlySet<string> {
  const none = new Set<string>()
  try {
    const segs = row.path.split('/')
    const above = shareAbove(ctx.db, segs)
    if (!above) return none
    const shares = fileSharesOf(ctx)
    const owner = segs[1]!
    const ownerP = shares.principal(owner)
    if (!ownerP || ownerP.role === 'guest') return none
    const projects = personalProjectFolders(ctx.db, owner)
    if (!receiverSees(ctx.db, segs, projects)) return none
    const rules = ctx.files.rules()
    const file = authorize(ctx.files.fx, rules, ownerP, row.path, 'read')
    if (file.rel !== row.path) return none
    const st = checkRegular(file.abs)
    if (st.ino !== row.ino || st.dev !== row.dev || artifactOfFile(ctx.db, file.rel, st)?.confidential) return none
    const paths: string[] = []
    for (let n = segs.length - 1; n >= 3; n--) paths.push(segs.slice(0, n).join('/'))
    const rows = (ctx.db.query(`SELECT ${COLS} FROM file_shares WHERE kind = 'folder' AND state = 'live' AND paused_at IS NULL AND owner_id = ?
        AND path IN (${paths.map(() => '?').join(',')})`).all(owner, ...paths) as ShareRow[]).sort((a, b) => b.path.length - a.path.length)
    const folders = folderSharesOf(ctx)
    const ids: string[] = []
    for (const a of rows) {
      const aSegs = a.path.split('/')
      let holds = !neverShared(ctx.db, aSegs, projects)
      if (holds) {
        const root = authorize(ctx.files.fx, rules, ownerP, a.path, 'read')
        holds = root.rel === a.path && !!root.st?.isDirectory() && folders.pinHolds(a, root.segs)
      }
      if (holds) ids.push(a.id)
      else if (a.id === above) return none
    }
    const out = new Set<string>()
    for (const id of ids) for (const u of shareGrantees(ctx.db, id)) out.add(u)
    out.delete(owner)
    return out
  } catch { return none }
}

/** Can someone who reads the dashboard not read the binding's sheet (see sheetWhere)? The sheet's own share's people and
 * a folder share's count only while its row is live and still its file by identity (FileShares.pinCheck 'same', and
 * folderReaders: only the folder shares above it that would open it now); a row whose pin would need its hash checked:
 * the folder rules alone (nothing is read here); a trashed sheet opens through no share. A live row whose file is gone,
 * replaced, a link or hard-linked: nobody is known to read it. */
function bindNarrower(ctx: AppContext, narrower: ReturnType<typeof audienceNarrower>, b: SheetBind): boolean {
  const w = sheetWhere(ctx, b)
  if (!w.check || !w.row) return true
  let grantees: ReadonlySet<string> = new Set()
  if (w.row.state === 'live') {
    const pin = fileSharesOf(ctx).pinCheck(w.row.id)
    if (pin === 'no') return true
    if (pin === 'unsure') return w.check.some((p) => narrower(p.split('/'), grantees, { noFolderShares: true }))
    // the folder shares' people come from folderReaders (each row checked), never from readerCheck (which counts every
    // unpaused row above, a swapped one too)
    grantees = new Set([...sheetGrantees(ctx, w.row), ...folderReaders(ctx, w.row)])
    return w.check.some((p) => narrower(p.split('/'), grantees, { noFolderShares: true }))
  }
  // a trashed sheet opens through no share: the folder rules alone
  return w.check.some((p) => narrower(p.split('/'), grantees, { noFolderShares: true }))
}

/**
 * The content of a dashboard at `docPath` with every bound slot whose sheet someone who reads the dashboard now cannot
 * read shown as its stand-in (see the header, "Never wider"). At every save (the file never keeps them) and every page,
 * export and copy (where the dashboard is now, who it is shared with now). `hidden`: the tiles shown so.
 */
export function hideNarrower(ctx: AppContext, t: ArtifactTemplate, content: ArtifactContent, docPath: string, o: { people?: readonly Principal[] } = {}): { content: ArtifactContent; hidden: Set<number> } {
  const bound = boundTiles(t, content)
  const hidden = new Set<number>()
  if (!bound.length) return { content, hidden }
  const narrower = audienceNarrower(ctx, docPath, o.people)
  const out = structuredClone(content) as DashboardContent
  for (const b of bound) {
    if (!bindNarrower(ctx, narrower, b.bind)) continue
    out.tiles[b.i]!.slots[b.slot] = standIn(b.spec, b.tile.slots[b.slot], b.bind)
    hidden.add(b.i)
  }
  return { content: hidden.size ? out : content, hidden }
}

/** A slot kept as it was that could not be read now: the values of the newest version's slot (`was`), with the tile's own
 * words from what was sent (a KPI's label unless it is the sheet's, its unit; a chart's type and title; a table's
 * caption). A `was` of another kind than the slot: its stand-in. */
export function keptValues(slot: NumberSlot | ChartSlot | TableSlot, sent: unknown, was: unknown, labelFromSheet = false): unknown {
  const s = (sent && typeof sent === 'object' ? sent : {}) as Record<string, unknown>
  const w = (was && typeof was === 'object' ? was : null) as Record<string, unknown> | null
  const words = (k: string) => (typeof s[k] === 'string' && s[k] ? { [k]: s[k] as string } : {})
  if (slot.t === 'number') {
    if (!w || !('value' in w)) return standIn(slot, sent, { labelFromSheet })
    const label = labelFromSheet ? w.label : s.label
    return { ...(typeof label === 'string' && label ? { label } : {}), value: w.value, ...(w.delta !== undefined ? { delta: w.delta } : {}), ...words('unit') }
  }
  if (slot.t === 'table') {
    if (!w || !Array.isArray(w.columns) || !Array.isArray(w.rows)) return standIn(slot, sent)
    return { ...words('caption'), columns: w.columns, rows: w.rows }
  }
  if (!w || !Array.isArray(w.labels) || !Array.isArray(w.series) || w.hidden === true) return standIn(slot, sent)
  const type = typeof s.type === 'string' && (slot.types as string[]).includes(s.type) ? s.type : w.type
  return { ...(type !== undefined ? { type } : {}), ...words('title'), labels: w.labels, series: w.series }
}

// ── saving ────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Saving (see the header): `content` as the AI or a person sent it (its shape already checked), `prev` the newest
 * version's content (null for a new artifact or a copy). Every well-formed binding is read as `user` and its values
 * written into its slot; a new or changed binding is pinned (`link`) to the file the saver read, after the read check
 * and the size check. Problems for what the saver cannot read or what does not fit, with exact paths; nothing else
 * changes. `dropUnreadable`: Make a copy leaves out the bindings the copier cannot open or that cannot be read now
 * (failed, replaced): their slots become stand-ins (dropBind), never values without a binding. `trustMarks`: the content
 * is a saved version's own (a restore, a copy), so a KPI label it marks as the sheet's (labelFromSheet) stays so.
 */
export async function fillAtSave(ctx: AppContext, user: Principal, t: ArtifactTemplate, content: unknown, prev: ArtifactContent | null, o: { dropUnreadable?: boolean; trustMarks?: boolean } = {}): Promise<{ content: unknown; problems: Problem[] }> {
  const bound = boundTiles(t, content)
  if (!bound.length) return { content, problems: [] }
  const out = structuredClone(content) as DashboardContent
  const before = boundTiles(t, prev).filter((b) => b.bind.link)
  const problems: Problem[] = []
  const byLink = new Map<string, RangeAsk[]>()
  const plan: { b: Bound; tile: DashboardTile; kept: Bound | null; fromSheet: boolean }[] = []
  const rules = ctx.files.rules()
  // Make a copy leaving a binding out: its slot becomes the stand-in, never the values without their binding (they would
  // be the copy's own data from then on, shown wherever the copy goes, its sheet's readers no longer asked)
  const dropBind = (tile: DashboardTile, b: Bound) => { delete tile.bind; tile.slots[b.slot] = standIn(b.spec, tile.slots[b.slot], b.bind) }
  // Is the KPI's label the sheet's (labelFromSheet, the server's only, never taken from what the AI or a person sent)?
  // None given; or, for a binding kept as it was whose label was the sheet's, the label left as it was (or as its
  // stand-in showed it); or `trustMarks` (a restore, a copy: the content is a saved version's own) and marked so there
  const fromSheet = (b: Bound, was: Bound | undefined): boolean => {
    if (b.spec.t !== 'number') return false
    const label = (b.tile.slots[b.slot] as Partial<NumberValue> | undefined)?.label
    if (typeof label !== 'string' || !label) return true
    if (o.trustMarks && b.bind.labelFromSheet === true) return true
    if (!was?.bind.labelFromSheet) return false
    return label === STAND_IN || label === (was.tile.slots[was.slot] as Partial<NumberValue> | undefined)?.label
  }
  for (const b of bound) {
    const tile = out.tiles[b.i]!
    const at = `tiles[${b.i}].bind`
    const k = hiddenIndex(b.bind.file)
    // kept as it was: the same file, sheet, range and slot as a binding of the newest version, or an edit session's
    // placeholder of one (its own file, sheet and range back); never by a link the content carries
    // (one whose pin is dead, written again rather than left as it was, is bound again: it pins what is there now)
    const same = k === null ? before.find((p) => sameBind(p.bind, b.bind, p.slot, b.slot)) : before[k]
    if (k !== null && !same) { problems.push({ path: `${at}.file`, message: `"${b.bind.file}" is a placeholder, not a file: leave that tile's bind as it was` }); continue }
    const was = same && (k !== null || b.bind.link === same.bind.link || fileSharesOf(ctx).row(same.bind.link!)?.state === 'live') ? same : undefined
    if (was) {
      const sheetLabel = fromSheet(b, was)
      tile.bind = { ...(b.bind.slot ? { slot: b.bind.slot } : {}), file: sheetWhere(ctx, was.bind).now, ...(was.bind.sheet ? { sheet: was.bind.sheet } : {}), range: was.bind.range, link: was.bind.link, ...(sheetLabel ? { labelFromSheet: true as const } : {}) }
      plan.push({ b: { ...b, bind: tile.bind }, tile, kept: was, fromSheet: sheetLabel })
    } else {
      // new or changed: the server pins it, never the link the content carried
      const bind: SheetBind = { ...b.bind }
      delete bind.link
      delete bind.labelFromSheet
      let r
      try {
        r = authorize(ctx.files.fx, rules, user, bind.file, 'read')
        if (!r.exists || !r.st!.isFile()) throw new Error('none')
      } catch {
        if (o.dropUnreadable) { dropBind(tile, b); continue }
        problems.push({ path: `${at}.file`, message: `no spreadsheet you can read at "${bind.file}": bind a file the person asking can open` })
        continue
      }
      // the size before anything else touches the file (the pin hashes it)
      if (r.st!.size > BIND_FILE_MAX) {
        if (o.dropUnreadable) { dropBind(tile, b); continue }
        problems.push({ path: `${at}.file`, message: `"${bind.file}" is larger than ${BIND_FILE_MAX / 1024 / 1024} MB` })
        continue
      }
      const link = user.role === 'guest' ? null : fileSharesOf(ctx).ensureFor(r.rel, user.id)
      if (!link) { problems.push({ path: `${at}.file`, message: `no spreadsheet you can read at "${bind.file}"` }); continue }
      const sheetLabel = fromSheet(b, undefined)
      tile.bind = { ...bind, file: r.rel, link, ...(sheetLabel ? { labelFromSheet: true as const } : {}) }
      plan.push({ b: { ...b, bind: tile.bind }, tile, kept: null, fromSheet: sheetLabel })
    }
    const link = tile.bind!.link!
    const asks = byLink.get(link) ?? []
    if (!asks.some((a) => askKey(a) === askKey(askOf(tile.bind!)))) asks.push(askOf(tile.bind!))
    byLink.set(link, asks)
  }
  if (problems.length) return { content: out, problems }
  // the cache by the file's identity (the same file as read then: the same values), and the save's own budget
  const got = await readAll(ctx, user, byLink, { fresh: false, limit: 'save' })
  for (const { b, tile, kept, fromSheet: sheetLabel } of plan) {
    const at = `tiles[${b.i}].bind`
    const r = got.get(tile.bind!.link!)
    const fail = (message: string) => {
      // kept as it was: the saved values stay (as a picture already in the artifact), those of the newest version, never
      // what the content sent put in the slot (an AI could plant made-up "saved" numbers under a real binding); a KPI's
      // label of its own, a chart's type and title, a table's caption are the tile's words and stay as sent
      // (`trustMarks`: a restore's content is a saved version's own, its values the server's: they stay)
      if (kept) { if (!o.trustMarks) tile.slots[b.slot] = keptValues(b.spec, tile.slots[b.slot], kept.tile.slots[kept.slot], sheetLabel); return }
      if (o.dropUnreadable) { dropBind(tile, b); return }
      problems.push({ path: at, message })
    }
    if (!r || r.kind === 'no_access') { fail(`no spreadsheet you can read at "${b.bind.file}"`); continue }
    if (r.kind === 'replaced') { fail(`"${b.bind.file}" was replaced outside the app since it was bound: bind it again`); continue }
    if (r.kind === 'failed') { fail(`"${b.bind.file}" could not be read: ${r.error}`); continue }
    const res = r.results.get(askKey(askOf(tile.bind!)))
    if (!res || !res.ok) { fail(`${res && !res.ok ? res.error : 'not read'}`); continue }
    const v = cellsToSlot(b.spec, tile.slots[b.slot], res.cells, { labelFromSheet: sheetLabel })
    if ('error' in v) { fail(`the cells of ${b.bind.range} do not fit slot "${b.slot}": ${v.error}`); continue }
    tile.slots[b.slot] = v.value
  }
  return { content: out, problems }
}

// ── opening ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** What the viewer is told about a bound dashboard's data (shared ArtifactDocPages.data). */
export interface BoundData {
  /** bindings drawn from their sheet now, and those showing the values saved with the version */
  fresh: number
  saved: number
  /** of `saved`, those showing a stand-in (their sheet is narrower than the dashboard's readers) */
  hidden: number
  /** when the fresh values were read (the oldest of them); null when none is fresh */
  readAt: string | null
  /** the files read now, by name (each one the viewer can open) */
  files: string[]
  /** files the viewer can open that could not be read now, by name (their saved values are shown) */
  failed: string[]
}

/** Problems of the content by tile: the slots' schemas, the fitter and the template's own layout (validate.ts steps 1–2).
 * `all`: a problem of no one tile. `tokens`: the dashboard's resolved brand, so the fitter measures in the face the page
 * is drawn in (text.ts measuredIn), as the page itself is laid out. */
function tileProblems(t: ArtifactTemplate, c: DashboardContent, tokens?: BrandTokens): { tiles: Set<number>; all: boolean } {
  const tiles = new Set<number>()
  let all = false
  c.tiles.forEach((tile, i) => { const l = t.layouts[tile.layout]; if (!l || !layoutSchema(l).safeParse(tile.slots).success) tiles.add(i) })
  const more: { path: string }[] = [...measuredIn(paletteOf(tokens).font, () => checkFit(t, c))]
  if (!more.length && t.print?.problems) { try { more.push(...t.print.problems(c, tokens ? { tokens } : undefined)) } catch { all = true } }
  for (const p of more) { const m = /^tiles\[(\d+)\]/.exec(p.path); if (m) tiles.add(Number(m[1])); else all = true }
  return { tiles, all }
}

/**
 * Opening the newest version (see the header): `content` is the version as this viewer may see it (hideNarrower
 * done: `hidden` its tiles); every binding is read again as the viewer, and a slot whose fresh values fit it shows them,
 * every other keeps the saved value (or its stand-in). `fresh`: Refresh (read again even when the file has not
 * changed). `tokens`: the dashboard's resolved brand (project-brand.ts), fitted as the page is drawn. Nothing is saved.
 */
export async function freshAtOpen(ctx: AppContext, user: Principal, t: ArtifactTemplate, content: ArtifactContent, o: { fresh?: boolean; hidden?: ReadonlySet<number>; tokens?: BrandTokens } = {}): Promise<{ content: ArtifactContent; data: BoundData } | null> {
  const bound = boundTiles(t, content).filter((b) => b.bind.link)
  if (!bound.length) return null
  const byLink = new Map<string, RangeAsk[]>()
  for (const b of bound) {
    const asks = byLink.get(b.bind.link!) ?? []
    if (!asks.some((a) => askKey(a) === askKey(askOf(b.bind)))) asks.push(askOf(b.bind))
    byLink.set(b.bind.link!, asks)
  }
  const got = await readAll(ctx, user, byLink, { fresh: !!o.fresh, limit: 'open' })
  const out = structuredClone(content) as DashboardContent
  const failed = new Set<string>()
  const took: { b: Bound; name: string; at: string }[] = []
  for (const b of bound) {
    const r = got.get(b.bind.link!)
    if (!r || r.kind === 'no_access') continue
    if (r.kind === 'replaced' || r.kind === 'failed') { failed.add(r.name); continue }
    const res = r.results.get(askKey(askOf(b.bind)))
    if (!res?.ok) { failed.add(r.name); continue }
    const v = cellsToSlot(b.spec, b.tile.slots[b.slot], res.cells, { labelFromSheet: b.bind.labelFromSheet === true })
    if ('error' in v) { failed.add(r.name); continue }
    out.tiles[b.i]!.slots = { ...out.tiles[b.i]!.slots, [b.slot]: v.value }
    took.push({ b, name: r.name, at: r.at })
  }
  // values that no longer fit their slot (a sheet grown past it, a text where a number was, a cell too long for its
  // box): the saved ones, tile by tile, until the page lays out as the template draws it
  let keep = took
  // (a problem the saved version has too is not the fresh values')
  const base = keep.length ? tileProblems(t, content as DashboardContent, o.tokens) : { tiles: new Set<number>(), all: false }
  for (let pass = 0; pass < 3 && keep.length; pass++) {
    const p = tileProblems(t, out, o.tokens)
    const bad = p.all && !base.all ? keep : keep.filter((x) => p.tiles.has(x.b.i))
    if (!bad.length) break
    for (const x of bad) { out.tiles[x.b.i]!.slots = structuredClone((content as DashboardContent).tiles[x.b.i]!.slots); failed.add(x.name) }
    keep = keep.filter((x) => !bad.includes(x))
  }
  if (keep.length && !base.all && tileProblems(t, out, o.tokens).all) {
    for (const x of keep) failed.add(x.name)
    keep = []
  }
  const files = new Set(keep.map((x) => x.name))
  const readAt = keep.reduce<string | null>((m, x) => (!m || x.at < m ? x.at : m), null)
  const freshTiles = new Set(keep.map((x) => x.b.i))
  const hidden = bound.filter((b) => !freshTiles.has(b.i) && o.hidden?.has(b.i)).length
  return {
    content: keep.length ? out : content,
    data: { fresh: keep.length, saved: bound.length - keep.length, hidden, readAt, files: [...files].slice(0, 10), failed: [...failed].filter((n) => !files.has(n)).slice(0, 10) },
  }
}

// ── what readers and the AI see of a binding ──────────────────────────────────────────────────────────────────────
/** The content's bindings as `keep` lets a reader see them (artifact_doc read, an edit session: tool.ts): never the
 * link (the server's pin), a sheet they can open as its path now, sheet and range, any other as hiddenSheet(n) with no
 * sheet and range (kept as it was when the AI leaves it so: fillAtSave). `older`: a version before the newest: its
 * placeholders are HIDDEN_SHEET, with no index (its bindings are not the newest version's, which an index names; an
 * edit refuses them). `hidden`: the paths masked. */
export function maskBindings(ctx: AppContext, t: ArtifactTemplate, content: ArtifactContent, keep: (path: string) => boolean, hidden: string[], o: { older?: boolean } = {}): ArtifactContent {
  if (t.kind !== 'dashboard') return content
  const all = boundTiles(t, content)
  if (!all.length) return content
  const linked = all.filter((b) => b.bind.link)
  const out = structuredClone(content) as DashboardContent
  for (const b of all) {
    const tile = out.tiles[b.i]!
    // where the sheet is now, shown only to a reader of it there (and, for a trashed one, where it was at the save too):
    // never the path of the last save, which may name a folder the reader cannot see
    const w = sheetWhere(ctx, b.bind)
    const file = w.now
    if ((w.check ?? [file]).every(keep)) { tile.bind = { ...(b.bind.slot ? { slot: b.bind.slot } : {}), file, ...(b.bind.sheet ? { sheet: b.bind.sheet } : {}), range: b.bind.range }; continue }
    hidden.push(b.bind.file)
    if (file !== b.bind.file) hidden.push(file)
    const n = linked.indexOf(b)
    tile.bind = { ...(b.bind.slot ? { slot: b.bind.slot } : {}), file: n >= 0 && !o.older ? hiddenSheet(n) : HIDDEN_SHEET, range: 'A1' }
  }
  return out
}
