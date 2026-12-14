// Artifacts in Files' grid (docs/design/artifacts.md §9 "Thumbnails", §10.3; decision
// docs/decisions/20261209-artifacts-drive-grid.md): the first page of an artifact's newest version as a small PNG, for
// its grid card. GET /api/files/thumb (routes/files.ts) asks here only after its own checks ran for the file (Fetch
// Metadata, the download read check with the in-app preview rule, quarantine refused) and checks again after the draw.
//
//   - Only the newest version is drawn, and only while the file's bytes are that version (a file changed outside the
//     artifact tools has no thumbnail). The route takes a path, never a version: an older version's picture cannot be
//     asked for.
//   - Slides: the template lays the version out (as the viewer's pages do) and typst draws its first page, 640 × 360,
//     in the converter isolation (engine/raster.ts), at most THUMB_DRAW_MS, stopped when the request is cancelled.
//     Documents and dashboards have no renderer yet: none (the card shows the kind's placeholder).
//   - Pictures in the page: each read with the asker's rights (the folder rules; a file on the download-only list is
//     refused), at most a room photo's size, drawn only when its bytes are PNG, JPEG, GIF or WebP by their signature
//     (engine/pptx.ts extOf, never the name), and only when everyone who can read the artifact can read the picture too
//     (team-files/embed.ts embedNarrowerFor): one thumbnail is kept per version for all its readers. Anything else is an
//     empty frame. The pictures drawn are noted next to the thumbnail (<key>.pics.json: each one's path and the identity
//     of the file read, device, inode, size, change and birth times), and every show of a kept
//     thumbnail checks them again against where the artifact is now: a move into a shared folder, a folder share or a
//     new member of a group that reads it can widen who reads the artifact without a new version. A picture that would
//     reach someone who cannot open it makes the thumbnail be drawn again (with an empty frame there).
//   - Kept in <data dir>/artifact-thumbs/<artifact id>/v<version>-<sha>.png (0700 / 0600, outside the team folder), one per
//     version (a newer version's replaces it), pruned with the Files grid's thumbnails 30 days after the last draw; the queue is
//     the Files grid's (rooms/team-thumbs.ts ThumbQueue: 2 at once, 20 waiting).
import fs from 'node:fs'
import crypto from 'node:crypto'
import type { Locale } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { TurnFiles, type ToolCtx } from '../files/service'
import { readRegular } from '../files/store'
import { authorize } from '../policy/authorize'
import { TEAM_THUMB_INPUT_MAX, TeamThumbs, type ThumbPlace } from '../rooms/team-thumbs'
import { embedNarrowerFor } from '../team-files/embed'
import type { ThumbExt } from '../uploads/image'
import { resolveTemplate } from './team-templates'
import type { Item, Page } from './engine/display'
import { extOf } from './engine/pptx'
import { renderAvailable, renderSlidePngs } from './engine/raster'
import { kindOfPath, type SlidesContent } from './model'
import { rowKind } from './page'
import { asDocRow, openDoc, type DocRow } from './store'
import { resolveBrand, tokensOf } from './project-brand'

/** the cache: one folder per artifact (its link id) */
export const ARTIFACT_THUMBS: ThumbPlace = { dir: 'artifact-thumbs', id: /^[A-Za-z0-9_-]{16,32}$/ }
/** a draw's wall-clock limit (one page: typst takes well under a second) */
export const THUMB_DRAW_MS = 20_000
/** typst's memory cap for one thumbnail (one small page) */
const THUMB_RSS_MIB = 1024
/** 640 px wide: the slide's 1920 at 48 ppi (raster.ts slidePx) */
const THUMB_PPI = 48
/** an empty frame where a picture is left out: the ground's own grey, no border */
const FRAME = '#E7E5E0'

/** The live artifact whose file is `rel` as the check saw it (`st`: the same inode on the same disk), or null. */
export function artifactAt(ctx: AppContext, rel: string, st: Pick<fs.Stats, 'ino' | 'dev'>): DocRow | null {
  if (!kindOfPath(rel)) return null
  const ci = ctx.files.fx.caseInsensitive
  const row = asDocRow(ctx.db.query(`SELECT * FROM artifact_docs WHERE state = 'live' AND ${ci ? 'lower(path) = lower(?)' : 'path = ?'} LIMIT 1`).get(rel) as DocRow | null)
  if (!row || Number(row.ino) !== Number(st.ino) || Number(row.dev) !== Number(st.dev)) return null
  return row
}

/** Each listed artifact's id, kind and newest version, for the Files listing (FileEntry.artifact). `entries` are what
 * the caller may read already; one whose file is not the artifact's (another inode) is left plain. */
export function artifactMarks(ctx: AppContext, entries: readonly { path: string; type: 'file' | 'folder' }[], statOf: (rel: string) => Pick<fs.Stats, 'ino' | 'dev'> | null): Map<string, { id: string; kind: DocRow['kind']; version: number }> {
  const out = new Map<string, { id: string; kind: DocRow['kind']; version: number }>()
  const want = entries.filter((e) => e.type === 'file' && kindOfPath(e.path)).map((e) => e.path)
  if (!want.length) return out
  const ci = ctx.files.fx.caseInsensitive
  const key = (p: string) => (ci ? p.toLowerCase() : p)
  const byPath = new Map(want.map((p) => [key(p), p]))
  for (let i = 0; i < want.length; i += 200) {
    const part = want.slice(i, i + 200)
    const rows = ctx.db.query(`SELECT d.id, d.path, d.ino, d.dev, d.kind, d.template_id, (SELECT MAX(version) FROM artifact_doc_versions v WHERE v.doc_id = d.id) AS version
      FROM artifact_docs d WHERE d.state = 'live' AND ${ci ? 'lower(d.path)' : 'd.path'} IN (${part.map(() => (ci ? 'lower(?)' : '?')).join(',')})`).all(...part) as { id: string; path: string; ino: number | null; dev: number | null; kind: DocRow['kind']; template_id: string; version: number | null }[]
    for (const r of rows) {
      const p = byPath.get(key(r.path))
      if (!p || !r.version) continue
      const st = statOf(p)
      if (!st || Number(st.ino) !== Number(r.ino) || Number(st.dev) !== Number(r.dev)) continue
      out.set(p, { id: r.id, kind: rowKind(r), version: r.version })
    }
  }
  return out
}

/** The picture items of a page with the pictures that may be drawn read in (`pics`, by team path); every other picture
 * replaced by an empty frame of its size and corners. */
export function framePictures(page: Page, readPic: (src: string) => Uint8Array | null): { page: Page; pics: Map<string, Uint8Array> } {
  const pics = new Map<string, Uint8Array>()
  const tried = new Map<string, boolean>()
  const items: Item[] = page.items.map((it) => {
    if (it.t !== 'image') return it
    if (!tried.has(it.src)) {
      const b = readPic(it.src)
      // the bytes decide what a picture is, never its name
      const ok = !!b && extOf(b) !== null
      tried.set(it.src, ok)
      if (ok) pics.set(it.src, b!)
    }
    if (tried.get(it.src)) return it
    return { t: 'rect', x: it.x, y: it.y, w: it.w, h: it.h, fill: { solid: FRAME }, radius: it.radius }
  })
  return { page: { ...page, items }, pics }
}

/** The file a picture was read from: another file at the same path (moved away and replaced), or the same file
 * written again, is another picture. */
export interface PicId { src: string; dev: number; ino: number; size: number; mtime: number; ctime: number; birth: number }
const picId = (src: string, st: fs.Stats): PicId => ({ src, dev: Number(st.dev), ino: Number(st.ino), size: st.size, mtime: Math.trunc(st.mtimeMs), ctime: Math.trunc(st.ctimeMs), birth: Math.trunc(st.birthtimeMs || 0) })
const samePic = (a: PicId, b: PicId) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtime === b.mtime && a.ctime === b.ctime && a.birth === b.birth

/** A picture of the artifact (`docSegs`, actual names) that the thumbnail may show: readable by the asker (not on the
 * download-only list), a regular file of at most a room photo's size, and readable by everyone who can read the
 * artifact now. Its bytes, or null; `ids` keeps the identity of each file read (the very file readRegular read, pinned
 * to the stat the check saw). The people and the rules are loaded once for all the pictures of one draw. */
function pictureReader(ctx: AppContext, c: ToolCtx, docSegs: readonly string[]): { read: (src: string) => Uint8Array | null; ids: Map<string, PicId> } {
  const rules = ctx.files.rules()
  const narrower = embedNarrowerFor(ctx.db, rules, docSegs)
  const ids = new Map<string, PicId>()
  const read = (src: string) => {
    try {
      const r = authorize(ctx.files.fx, rules, c.user, src.replace(/^\/+/, ''), 'read')
      if (!r.exists || !r.st!.isFile() || r.st!.size > TEAM_THUMB_INPUT_MAX) return null
      if (narrower(r.segs)) return null
      const got = readRegular(r.abs, TEAM_THUMB_INPUT_MAX, r.st)
      ids.set(src, picId(src, got.st))
      return new Uint8Array(got.bytes)
    } catch { return null }
  }
  return { read, ids }
}

/** the note of the pictures a kept thumbnail shows, next to it */
const picsNote = (png: string) => png.replace(/\.(png|jpg)$/, '.pics.json')
const isPicId = (x: unknown): x is PicId => !!x && typeof x === 'object' && typeof (x as PicId).src === 'string' && ['dev', 'ino', 'size', 'mtime', 'ctime', 'birth'].every((k) => typeof (x as Record<string, unknown>)[k] === 'number')

/** May the kept thumbnail `abs` still be shown for the artifact at `docSegs`? Every picture it shows (its note) must
 * still be the very file that was drawn (the same identity at its path), readable by the asker and by everyone who
 * reads the artifact where it is now. No note, an unreadable one or one of an older shape: no. */
export function keptStillShowable(ctx: AppContext, c: ToolCtx, docSegs: readonly string[], abs: string): boolean {
  let list: unknown
  try { list = JSON.parse(fs.readFileSync(picsNote(abs), 'utf8')) } catch { return false }
  if (!Array.isArray(list) || !list.every(isPicId)) return false
  if (!list.length) return true
  const rules = ctx.files.rules()
  const narrower = embedNarrowerFor(ctx.db, rules, docSegs)
  return list.every((p) => {
    try {
      const r = authorize(ctx.files.fx, rules, c.user, p.src.replace(/^\/+/, ''), 'read')
      return !!r.exists && r.st!.isFile() && samePic(picId(p.src, r.st!), p) && !narrower(r.segs)
    } catch { return false }
  })
}

/** Write `data` to `abs` whole or not at all: a temporary file beside it (0600), then a rename. */
function writeWhole(abs: string, data: string | Uint8Array) {
  const tmp = `${abs}.${process.pid}-${Math.random().toString(36).slice(2)}.tmp`
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 })
    fs.renameSync(tmp, abs)
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e }
}

/** The slide drawer (raster.ts renderSlidePngs); a test may watch what it is given (the deck's font). */
export const thumbDraw = { render: renderSlidePngs }

export type ArtifactThumb = { abs: string; ext: ThumbExt } | 'none'

/**
 * The thumbnail of the artifact `doc`, whose file the route's check saw at `rel`, for `userId`: from the cache, or
 * drawn now (`signal`: the request's). 'none' when it has none (no renderer for its kind, no typst here, its file
 * changed outside the artifact tools, a failed draw, a full queue). Opens the artifact with the caller's own read check
 * (store.ts openDoc) as everything else does.
 */
export async function artifactThumb(ctx: AppContext, thumbs: TeamThumbs, userId: string, doc: DocRow, o: { lang: Locale; signal?: AbortSignal }): Promise<ArtifactThumb> {
  if (doc.kind !== 'slides') return 'none'
  const c: ToolCtx = { user: ctx.files.principal(userId), turnId: null, files: new TurnFiles() }
  let opened
  try { opened = openDoc(ctx, c, doc.id) } catch { return 'none' }
  if (opened.outside) return 'none'
  const t = resolveTemplate(ctx.db, opened.doc.template_id, opened.doc.template_version)
  if (!t?.engine) return 'none'
  const latest = ctx.db.query('SELECT sha256 FROM artifact_doc_versions WHERE doc_id = ? AND version = ?').get(doc.id, opened.latest) as { sha256: string } | null
  if (!latest) return 'none'
  // the brand of where the file is now (project-brand.ts): a changed kit, or a move into another project, draws it again
  const brand = resolveBrand(ctx, opened.doc.path)
  const tokens = tokensOf(brand)
  const key = `v${opened.latest}-${latest.sha256.slice(0, 16)}${brand.source === 'none' ? '' : `-${crypto.createHash('sha256').update(brand.key).digest('hex').slice(0, 12)}`}`
  const docSegs = authorize(ctx.files.fx, ctx.files.rules(), c.user, opened.doc.path, 'read').segs
  const have = thumbs.cached(doc.id, key)
  if (have) {
    if (keptStillShowable(ctx, c, docSegs, have.abs)) return have
    // a picture in it would now reach someone who cannot open it (or it has no note): drawn again as things are now
    thumbs.forget(doc.id, key)
  }
  if (!renderAvailable()) return 'none'
  const made = await thumbs.makeWith(doc.id, key, async (dest, signal) => {
    const drawn = t.engine!.layout(opened.file.content as SlidesContent, tokens ? { tokens } : undefined)
    const first = drawn.slides[0]
    if (!first) return null
    const reader = pictureReader(ctx, c, docSegs)
    const { page, pics } = framePictures(first, reader.read)
    const out = await thumbDraw.render([page], { title: opened.file.title, lang: o.lang, read: (src) => pics.get(src) ?? null, ppi: THUMB_PPI, timeoutMs: THUMB_DRAW_MS, background: false, maxRssMiB: THUMB_RSS_MIB, signal, log: ctx.log, ...(drawn.font ? { font: drawn.font } : {}) })
    const png = out?.full[0]
    if (!png || extOf(png) !== 'png') return null
    // the note first: a thumbnail without one is never shown
    writeWhole(`${dest}.pics.json`, JSON.stringify([...pics.keys()].map((src) => reader.ids.get(src)!)))
    writeWhole(`${dest}.png`, png)
    return 'png'
  }, o.signal, userId)
  // a draw someone else started may have been made before a change of who reads it: checked as a kept one is
  if (made && !keptStillShowable(ctx, c, docSegs, made.abs)) return 'none'
  if (!made) return 'none'
  try { ctx.db.query('UPDATE artifact_docs SET thumb_version = ? WHERE id = ?').run(opened.latest, doc.id) } catch { /* only a note */ }
  return made
}
