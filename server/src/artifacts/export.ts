// Downloads of an artifact (docs/design/artifacts.md §8, §9, §7.4, §6.5; decision
// docs/decisions/20261209-artifacts-export.md). Built on the server from the version's checked content, never from the
// browser's HTML, by the exporter of its template's kind:
//   slides on the engine    PowerPoint (engine/pptx.ts: native tables and charts, Pretendard embedded, EMBED_FONTS)
//                           PDF (engine/typst.ts)
//   a print renderer        PDF from its typst source (PrintRenderer.typst: documents, dashboards)
//   a Word writer           Word (documents: the template's own writer, ArtifactTemplate.word)
// Every PDF is compiled by one runner (compileTypst: tools/isolate.ts, no network, nothing outside its work folder and
// the fonts readable, a time and a memory cap). No artifact goes through the headless-browser print, which runs with
// scripts off and stays so.
// The caller opens the artifact as themselves first (http.ts open: the viewer's read check, a version only as the
// versions list shows it). Pictures are looked at with the requester's own rights (pictureView: the read check, not on
// the download-only list) and read in the build by their bytes' full signature (engine/pptx.ts extOf), only while they
// are the file that was looked at: what they cannot use is drawn as an empty frame. So a build depends on the version's
// bytes, the format, the language and each picture's identity as the requester may use it; that is its cache key
// (no picture is read or hashed to find a kept file), and a kept file never carries a picture to someone who could not
// read it.
// Kept under <data>/artifact-exports/<doc id>/<version>-<key>.<ext> (0700 / 0600, outside the team folder): at most 8
// files an artifact and 2 GiB in all (MYCEL_ARTIFACT_EXPORT_CACHE_MB), the least recently downloaded going first; a file
// not downloaded for 30 days, a version no longer kept and an artifact that is gone are removed (pruneArtifactExports).
// Builds wait in the print queue (files/html-pdf.ts renderSlot: one running and one waiting per person, a few on the
// server, the heavy-job budget); a request the browser cancels leaves the queue or stops typst or the print. A person
// makes at most 60 download requests a minute and starts at most 20 builds in 10 minutes (counted when a build starts in
// its slot); a kept file is not a build.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { ArtifactDocExport, Locale } from '@mycel/shared/api'
import { audit } from '../admin/audit'
import { bundledFontDir, which } from '../config'
import type { AppContext } from '../context'
import { readRegular } from '../files/store'
import { HtmlPdfError, renderSlot } from '../files/html-pdf'
import { HttpError } from '../http/errors'
import { authorize } from '../policy/authorize'
import type { Principal } from '../policy/access'
import { typstJobs } from '../system/limits'
import { makeWorkDir, readOutput, runIsolated } from '../tools/isolate'
import { resolveTemplate } from './team-templates'
import { flat, type ImageItem, type Item, type Rendered } from './engine/display'
import { pretendardDir } from './engine/fonts'
import { buildPptx, extOf } from './engine/pptx'
import { rasterizeSvg, renderAvailable } from './engine/raster'
import { buildTypst, type TypstDoc } from './engine/typst'
import type { BrandTokens } from './engine/template'
import type { ArtifactKind, ArtifactTemplate, SlidesContent } from './model'
import { fileTitle, versionKept, versionsOf, docRow, type Opened } from './store'
import { hideNarrower } from './sheet-bind'
import { resolveBrand, tokensOf } from './project-brand'

/** Bumped when an exporter draws differently: every kept file is built again. */
export const EXPORT_REV = 1
/** builds a person may start in 10 minutes (§7.4); a kept file is not a build */
export const EXPORT_BUILDS_PER_10_MIN = 20
/** a kept file not downloaded for this long goes */
export const EXPORT_KEPT_MS = 30 * 24 * 3600_000
/** typst's limits for one PDF */
export const TYPST_TIMEOUT_MS = 120_000
export const TYPST_RSS_MIB = 1024
/** download requests a person may make in a minute, kept files included */
export const EXPORT_REQUESTS_PER_MINUTE = 60
/** the kept files' total size before the least recently downloaded go (MYCEL_ARTIFACT_EXPORT_CACHE_MB, default 2 GiB) */
export const exportCacheBytes = (env: Record<string, string | undefined> = process.env) => {
  const mb = Number(env.MYCEL_ARTIFACT_EXPORT_CACHE_MB)
  return (Number.isFinite(mb) && mb >= 16 ? mb : 2048) * 1024 * 1024
}
/** the newest kept files of one artifact (versions, formats, picture sets together); older ones go */
export const EXPORT_FILES_PER_DOC = 8
/** the largest picture an export reads */
const PICTURE_MAX = 20 * 1024 * 1024

const EXT: Record<ArtifactDocExport, string> = { pptx: 'pptx', pdf: 'pdf', docx: 'docx' }

const typstBin = () => { const p = process.env.MYCEL_TYPST_BIN ?? which('typst'); return p && fs.existsSync(p) ? p : null }

/** What this server can build for an artifact of `kind` made with `t` (null: the template is not on this server). */
export function exportFormats(t: ArtifactTemplate | null, kind: ArtifactKind): ArtifactDocExport[] {
  if (!t || t.kind !== kind) return []
  const out: ArtifactDocExport[] = []
  if (kind === 'slides' && t.engine) {
    out.push('pptx')
    if (renderAvailable()) out.push('pdf')
  }
  // every PDF is typst's: a document or dashboard needs its template's typst source (PrintRenderer.typst)
  if (kind !== 'slides' && t.print?.typst && renderAvailable()) out.push('pdf')
  if (kind === 'document' && t.word) out.push('docx')
  return out
}

/** The download's name: the title as a file name (store.ts fileTitle: no control, direction or path characters) and the
 * version. */
export const exportName = (title: string, version: number, format: ArtifactDocExport) => `${fileTitle(title)} v${version}.${EXT[format]}`

const exportsRoot = (ctx: AppContext) => path.join(ctx.engineConfig.dataDir, 'artifact-exports')
const DOC_ID = /^[A-Za-z0-9_-]{1,64}$/
const sha = (b: Uint8Array | string) => crypto.createHash('sha256').update(b).digest('hex')

/** A picture as `user` may use it now, without reading it: their own read check, a regular file of at most 20 MiB, not on
 * the download-only list. `id`: its identity (device, inode, size, change times in ns), so a kept file is found again
 * without hashing a byte; any change to the file is a new identity. Null: not theirs to use (an empty frame). */
export function pictureView(ctx: AppContext, user: Principal, src: string): { abs: string; id: string } | null {
  try {
    const r = authorize(ctx.files.fx, ctx.files.rules(), user, src, 'read', { mustExist: true })
    if (!r.st!.isFile() || r.st!.size > PICTURE_MAX) return null
    const st = fs.lstatSync(r.abs, { bigint: true })
    if (!st.isFile() || st.nlink !== 1n || Number(st.size) > PICTURE_MAX) return null
    if (ctx.files.quarantine.hasFile(r.abs)) return null
    return { abs: r.abs, id: `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}` }
  } catch { return null }
}

/** The pictures of a build, read once with the requester's rights: only the paths of `views` (the ones the cache key was
 * made from), only while each still has the identity the key saw, by their full signature (engine/pptx.ts extOf).
 * `webp: false` (PowerPoint: Apple's renderers show a WebP inside a .pptx as an empty box): a WebP is not used. */
export function pictureReader(views: ReadonlyMap<string, { abs: string; id: string } | null>, o: { webp: boolean }): (src: string) => Uint8Array | null {
  const got = new Map<string, Uint8Array | null>()
  return (src) => {
    if (got.has(src)) return got.get(src)!
    let b: Uint8Array | null = null
    const v = views.get(src)
    if (v) {
      try {
        const bytes = new Uint8Array(readRegular(v.abs, PICTURE_MAX).bytes)
        const st = fs.lstatSync(v.abs, { bigint: true })
        const ext = extOf(bytes)
        if (`${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}` === v.id && ext && (o.webp || ext !== 'webp')) b = bytes
      } catch { b = null }
    }
    got.set(src, b)
    return b
  }
}

/** Every Drive path the content names as a picture (an image value's `path`), in a stable order. A picture the layout
 * draws that is not here (none today: a brand logo comes with the brand kit) is drawn as unreadable. */
export function contentPictures(content: unknown): string[] {
  const out = new Set<string>()
  const walk = (v: unknown, depth: number) => {
    if (depth > 12 || !v || typeof v !== 'object') return
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return }
    const o = v as Record<string, unknown>
    if (typeof o.path === 'string' && Object.keys(o).every((k) => k === 'path' || k === 'alt')) out.add(o.path)
    for (const x of Object.values(o)) walk(x, depth + 1)
  }
  walk(content, 0)
  return [...out].sort()
}

/** The content as the renderers see it: every picture value the requester may not use (`views` says null, or names no
 * such path) loses its path (an empty one: drawn as an empty frame), so no renderer can put the name of a file or folder
 * they cannot read into the file (an alt text, a description, a source line). Its own alt text stays: that is the
 * artifact's words, which they can read. Nothing else changes.
 * TODO(#1323): grant readers (openDoc via 'grant') reach an artifact through a share; this masking is what keeps the
 * owner's folder and file names out of their downloads (as the viewer's maskPictures does for /pages). Add the grant
 * reader test to tests/unit/artifacts-export-api.test.ts when #1323 is on dev. */
export function maskContentPictures<T>(content: T, views: ReadonlyMap<string, { id: string } | null>): T {
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 12 || !v || typeof v !== 'object') return v
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1))
    const o = v as Record<string, unknown>
    if (typeof o.path === 'string' && Object.keys(o).every((k) => k === 'path' || k === 'alt')) return views.get(o.path) ? o : { ...o, path: '' }
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, walk(x, depth + 1)]))
  }
  return walk(content, 0) as T
}

/** The laid-out pages with every picture the requester cannot read as an empty frame (a logo: left out). */
export function framePictures(out: Rendered, read: (src: string) => Uint8Array | null): Rendered {
  const frame = (it: ImageItem): Item[] => it.logo ? [] : [{ t: 'rect', x: it.x, y: it.y, w: it.w, h: it.h, radius: it.radius, fill: { solid: '#8a8a8a1f' }, stroke: { color: '#8a8a8a73', width: 2, dash: [10, 8] } }]
  return { ...out, slides: out.slides.map((s) => ({ ...s, items: s.items.flatMap((it) => (it.t === 'image' && !read(it.src) ? frame(it) : [it])) })) }
}

/** What a build of `opened` in `format` depends on, worked out without reading a picture: the version's bytes (already
 * read by openDoc, at most 2 MiB), the template, the format, the language and each picture's identity as the requester
 * may use it (pictureView). Its file under the cache, and the views to build with. */
function planOf(ctx: AppContext, user: Principal, t: ArtifactTemplate, op: Opened, format: ArtifactDocExport, lang: Locale) {
  const views = new Map(contentPictures(op.file.content).map((s) => [s, pictureView(ctx, user, s)] as const))
  // a dashboard bound to a sheet: its saved values hidden where its readers now are wider than the sheet's
  // (sheet-bind.ts hideNarrower); which tiles are hidden is part of what the file depends on
  const hid = op.file.kind === 'dashboard' ? hideNarrower(ctx, t, op.file.content, op.doc.path) : null
  // the brand of where the file is now (project-brand.ts): a changed kit, or a move to another project, builds again
  const brand = resolveBrand(ctx, op.doc.path)
  const key = sha(JSON.stringify([EXPORT_REV, format, sha(op.raw), `${t.id}@${t.version}`, lang, [...views].map(([s, v]) => [s, v?.id ?? null]), [...(hid?.hidden ?? [])].sort((a, b) => a - b), brand.key])).slice(0, 40)
  return { file: path.join(exportsRoot(ctx), op.doc.id, `${op.version}-${key}.${EXT[format]}`), views, content: hid ? hid.content : op.file.content, tokens: tokensOf(brand) }
}

// ── limits ─────────────────────────────────────────────────────────────────────────────────────────────────────
/** A sliding window of times per person. */
class Window {
  private at = new Map<string, number[]>()
  constructor(readonly max: number, readonly ms: number) {}
  private recent(userId: string, now: number) { return (this.at.get(userId) ?? []).filter((x) => now - x < this.ms) }
  /** 429 when `userId` is at the limit (nothing counted) */
  check(userId: string, now = Date.now()) {
    const r = this.recent(userId, now)
    if (r.length >= this.max) throw new HttpError('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((this.ms - (now - r[0]!)) / 1000)) })
  }
  /** check, then count one */
  take(userId: string, now = Date.now()) {
    this.check(userId, now)
    const r = this.recent(userId, now)
    r.push(now)
    this.at.set(userId, r)
    if (this.at.size > 10_000) for (const [k, ts] of this.at) if (!ts.some((x) => now - x < this.ms)) this.at.delete(k)
  }
  clear() { this.at.clear() }
  count(userId: string, now = Date.now()) { return this.recent(userId, now).length }
  fill(userId: string, n: number) { this.at.set(userId, Array.from({ length: n }, () => Date.now())) }
}
/** builds that started (in the queue's slot); a kept file is not a build (§7.4) */
const builds = new Window(EXPORT_BUILDS_PER_10_MIN, 10 * 60_000)
/** every download request, kept files included: the hit path stats a few files and streams one, but not without end */
const requests = new Window(EXPORT_REQUESTS_PER_MINUTE, 60_000)
/** Tests only: how many builds and requests `userId` has in their windows now. */
export const artifactExportCountsForTest = (userId: string) => ({ builds: builds.count(userId), requests: requests.count(userId) })
/** Tests only: forget the counts. */
export const resetArtifactExportCounts = () => { builds.clear(); requests.clear() }
/** Tests only: `n` builds (or download requests) of `userId` just now. */
export const fillArtifactExportCountsForTest = (userId: string, n: number, which: 'builds' | 'requests' = 'builds') => (which === 'builds' ? builds : requests).fill(userId, n)

function queueError(e: unknown): unknown {
  if (e instanceof HtmlPdfError) {
    if (e.code === 'busy') return new HttpError('unavailable', undefined, { params: { reason: 'busy' }, retryAfter: 30 })
    if (e.code === 'aborted') return new HttpError('unavailable', undefined, { params: { reason: 'aborted' } })
    return new HttpError('unavailable', undefined, { params: { reason: 'export_failed' } })
  }
  return e
}

// ── builders ───────────────────────────────────────────────────────────────────────────────────────────────────
/** What every renderer is given. `tokens`: the brand to draw with, the same seam the viewer's pages use (project-brand.ts
 * resolveBrand: the project's kit, else the team's; none saved: each template's own colours); `read`: the pictures as the requester may use them;
 * `created`: the version's date, so the same version gives the same file. */
interface BuildInput { ctx: AppContext; opened: Opened; template: ArtifactTemplate; tokens?: BrandTokens; read: (src: string) => Uint8Array | null; lang: Locale; created: string; signal?: AbortSignal }

const slidesOf = (b: BuildInput) => framePictures(b.template.engine!.layout(b.opened.file.content as SlidesContent, b.tokens ? { tokens: b.tokens } : undefined), b.read)

async function buildSlidesPptx(b: BuildInput): Promise<Uint8Array> {
  const out = slidesOf(b)
  const accents = new Map<string, Uint8Array | null>()
  for (const s of out.slides) for (const it of flat(s.items)) if (it.t === 'svg' && !accents.has(it.svg)) accents.set(it.svg, await rasterizeSvg(it.svg, 1200))
  return buildPptx(out, { title: b.opened.file.title, lang: b.lang, read: b.read, fonts: pretendardDir(), created: b.created, svgPng: (svg) => accents.get(svg) ?? null })
}

/** One typst document to a PDF: its files in a fresh work folder, compiled in tools/isolate.ts (no network, only the work
 * folder and the fonts readable) with the bundled fonts, TYPST_TIMEOUT_MS, TYPST_RSS_MIB and 512 MiB of work files; the
 * request's signal stops it. Every artifact PDF goes through here (slides, documents, dashboards). */
async function compileTypst(b: BuildInput, t: TypstDoc): Promise<Uint8Array> {
  const typst = typstBin(), fonts = pretendardDir()
  if (!typst || !fonts) throw new HttpError('not_found', undefined, { params: { reason: 'no_export' } })
  const work = makeWorkDir(path.join(b.ctx.engineConfig.dataDir, 'work'))
  try {
    for (const [name, bytes] of t.files) {
      // the renderer names its files; never a path out of the work folder
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name)) throw new HtmlPdfError('browser', 'a typst file name is not plain')
      fs.writeFileSync(path.join(work, name), bytes, { flag: 'wx', mode: 0o600 })
    }
    fs.writeFileSync(path.join(work, 'main.typ'), t.source, { flag: 'wx', mode: 0o600 })
    const extra = bundledFontDir()
    const fontArgs = ['--font-path', fonts, ...(extra && extra !== fonts ? ['--font-path', extra] : [])]
    const jobs = typstJobs()
    const res = await runIsolated({
      cmd: typst, args: ['compile', ...(jobs ? ['--jobs', String(jobs)] : []), ...fontArgs, '--root', work, 'main.typ', 'out.pdf'],
      workDir: work, readPaths: [fonts, ...(extra && extra !== fonts ? [extra] : [])], timeoutMs: TYPST_TIMEOUT_MS, maxRssMiB: TYPST_RSS_MIB,
      maxWorkBytes: 512 * 1024 * 1024, signal: b.signal,
    })
    if (res.killed === 'aborted') throw new HtmlPdfError('aborted', 'stopped')
    if (res.code !== 0) { b.ctx.log.warn('artifact pdf failed', { doc: b.opened.doc.id, killed: res.killed, stderr: res.stderr.slice(-1500) }); throw new HtmlPdfError('browser', 'typst failed') }
    const pdf = readOutput(work, 'out.pdf', 200 * 1024 * 1024)
    if (!pdf.ok || pdf.bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new HtmlPdfError('browser', 'typst wrote no PDF')
    return new Uint8Array(pdf.bytes)
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
}

const buildSlidesPdf = (b: BuildInput) => compileTypst(b, buildTypst(slidesOf(b), { title: b.opened.file.title, lang: b.lang, read: b.read }))

/** A document's or a dashboard's PDF: its template's typst source (PrintRenderer.typst), the same runner as the slides'.
 * (No artifact is printed by the headless browser: that path runs with scripts off and stays so.) */
const buildPrintPdf = (b: BuildInput) => compileTypst(b, b.template.print!.typst!(b.opened.file.content, { ...(b.tokens ? { tokens: b.tokens } : {}), lang: b.lang, title: b.opened.file.title, read: b.read }))

async function buildWord(b: BuildInput): Promise<Uint8Array> {
  return await b.template.word!.docx(b.opened.file.content, { ...(b.tokens ? { tokens: b.tokens } : {}), lang: b.lang, title: b.opened.file.title, read: b.read, created: b.created })
}

function builder(t: ArtifactTemplate, format: ArtifactDocExport): (b: BuildInput) => Promise<Uint8Array> {
  if (format === 'pptx') return buildSlidesPptx
  if (format === 'docx') return buildWord
  return t.kind === 'slides' ? buildSlidesPdf : buildPrintPdf
}

export interface ExportOptions {
  lang: Locale
  signal?: AbortSignal
  /** open the artifact again as the requester (after the queue: their access may have changed meanwhile) */
  reopen: () => Opened
}

/** A kept file: a plain file of ours, touched so the budget keeps what people download (least recently used goes). */
function kept(abs: string): boolean {
  try {
    const st = fs.lstatSync(abs)
    if (!st.isFile() || st.nlink !== 1) return false
    const now = new Date()
    fs.utimesSync(abs, now, now)
    return true
  } catch { return false }
}

/** The file of `format` of the opened version, built now or kept from before: its path on disk and download name.
 * Order: the request limit; the plan (stats only); a kept file is sent; else the build limit is checked (nothing
 * counted), the queue is waited for, and inside the slot the artifact is opened again, the pictures are looked at again
 * with the requester's rights as they are now, a file another tab built meanwhile is sent, and only then a build counts
 * and runs. */
export async function exportArtifactDoc(ctx: AppContext, user: Principal, opened: Opened, format: ArtifactDocExport, o: ExportOptions): Promise<{ abs: string; name: string; cached: boolean }> {
  const t = resolveTemplate(ctx.db, opened.doc.template_id, opened.doc.template_version)
  if (!t || !exportFormats(t, opened.doc.kind).includes(format) || !DOC_ID.test(opened.doc.id)) throw new HttpError('not_found', undefined, { params: { reason: 'no_export' } })
  requests.take(user.id)
  const done = (op: Opened, abs: string, cached: boolean) => {
    audit(ctx.db, { actor: user.id, action: 'artifact.export', target: `artifact:${op.doc.id}`, detail: { format, version: op.version, cached } })
    return { abs, name: exportName(op.file.title, op.version, format), cached }
  }
  const first = planOf(ctx, user, t, opened, format, o.lang)
  if (kept(first.file)) return done(opened, first.file, true)
  builds.check(user.id)
  let release: () => void
  try { release = await renderSlot(user.id, o.signal, 'print') } catch (e) { throw queueError(e) }
  try {
    const again = o.reopen()
    const plan = planOf(ctx, user, t, again, format, o.lang)
    if (kept(plan.file)) return done(again, plan.file, true)
    if (o.signal?.aborted) throw queueError(new HtmlPdfError('aborted', 'stopped'))
    builds.take(user.id)
    const started = Date.now()
    const created = versionsOf(ctx.db, again.doc.id).find((v) => v.version === again.version)?.created_at ?? again.doc.created_at
    const read = pictureReader(plan.views, { webp: format !== 'pptx' })
    // the renderers see the content without the paths of pictures the requester may not use (maskContentPictures)
    const shown: Opened = { ...again, file: { ...again.file, content: maskContentPictures(plan.content, plan.views) } }
    let bytes: Uint8Array
    try { bytes = await builder(t, format)({ ctx, opened: shown, template: t, ...(plan.tokens ? { tokens: plan.tokens } : {}), read, lang: o.lang, created, signal: o.signal }) } catch (e) { throw queueError(e) }
    fs.mkdirSync(path.dirname(plan.file), { recursive: true, mode: 0o700 })
    const part = `${plan.file}.${crypto.randomBytes(6).toString('hex')}.part`
    fs.writeFileSync(part, bytes, { flag: 'wx', mode: 0o600 })
    fs.renameSync(part, plan.file)
    ctx.log.info('artifact export built', { doc: again.doc.id, format, version: again.version, ms: Date.now() - started, bytes: bytes.length })
    try { trimArtifactExports(ctx, { keep: plan.file }) } catch (e) { ctx.log.debug('artifact export trim failed', { err: e }) }
    return done(again, plan.file, false)
  } finally { release() }
}

/** The cache within its bounds: each artifact keeps its newest EXPORT_FILES_PER_DOC files, and all together stay under
 * exportCacheBytes(), the least recently downloaded going first (`kept` touches a file on every download). `keep`: the
 * file just built, never removed here. */
export function trimArtifactExports(ctx: AppContext, o: { keep?: string; budget?: number } = {}): number {
  const root = exportsRoot(ctx)
  const files: { abs: string; size: number; at: number }[] = []
  let n = 0
  let ids: string[]
  try { ids = fs.readdirSync(root) } catch { return 0 }
  for (const id of ids) {
    let names: string[]
    try { names = fs.readdirSync(path.join(root, id)) } catch { continue }
    const mine: typeof files = []
    for (const f of names) {
      if (f.endsWith('.part')) continue
      const abs = path.join(root, id, f)
      try { const st = fs.lstatSync(abs); if (st.isFile()) mine.push({ abs, size: st.size, at: st.mtimeMs }) } catch { /* gone */ }
    }
    mine.sort((a, b) => b.at - a.at)
    for (const [i, f] of mine.entries()) {
      if (i < EXPORT_FILES_PER_DOC || f.abs === o.keep) files.push(f)
      else { try { fs.rmSync(f.abs, { force: true }); n++ } catch { /* the next pass */ } }
    }
  }
  const budget = o.budget ?? exportCacheBytes()
  let total = files.reduce((s, f) => s + f.size, 0)
  for (const f of files.sort((a, b) => a.at - b.at)) {
    if (total <= budget) break
    if (f.abs === o.keep) continue
    try { fs.rmSync(f.abs, { force: true }); total -= f.size; n++ } catch { /* the next pass */ }
  }
  return n
}

/** Remove what is no longer wanted: files not downloaded for `ageMs`, files of versions no longer kept, left-over parts,
 * and the folders of artifacts that are gone (a dead or missing row; a trashed one keeps its files until it is). */
export function pruneArtifactExports(ctx: AppContext, ageMs = EXPORT_KEPT_MS, now = Date.now()): number {
  const root = exportsRoot(ctx)
  let n = 0
  let ids: string[]
  try { ids = fs.readdirSync(root) } catch { return 0 }
  for (const id of ids) {
    const dir = path.join(root, id)
    const doc = DOC_ID.test(id) ? docRow(ctx.db, id) : null
    if (!doc || doc.state === 'dead') { try { fs.rmSync(dir, { recursive: true, force: true }); n++ } catch { /* the next pass */ } continue }
    const versions = versionsOf(ctx.db, id)
    const latest = versions.at(-1)?.version ?? 0
    let names: string[]
    try { names = fs.readdirSync(dir) } catch { continue }
    for (const f of names) {
      const at = path.join(dir, f)
      try {
        const st = fs.lstatSync(at)
        const v = Number(/^(\d+)-/.exec(f)?.[1])
        const row = versions.find((x) => x.version === v)
        const stale = f.endsWith('.part') ? now - st.mtimeMs > 3600_000 : now - st.mtimeMs > ageMs
        if (stale || !st.isFile() || !row || !versionKept(ctx.db, doc, row, latest)) { fs.rmSync(at, { force: true }); n++ }
      } catch { /* the next pass */ }
    }
    try { if (!fs.readdirSync(dir).length) fs.rmdirSync(dir) } catch { /* in use */ }
  }
  return n + trimArtifactExports(ctx)
}
