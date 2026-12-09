// Downloads of an artifact (docs/design/artifacts.md §8, §9, §7.4, §6.5; decision
// docs/decisions/20261209-artifacts-export.md). Built on the server from the version's checked content, never from the
// browser's HTML, by the exporter of its template's kind:
//   slides on the engine    PowerPoint (engine/pptx.ts: native tables and charts, Pretendard embedded, EMBED_FONTS)
//                           PDF (engine/typst.ts compiled in tools/isolate.ts: no network, nothing outside its work
//                           folder and the fonts readable, a time and a memory cap)
//   a print renderer        PDF from the server's headless print (files/html-pdf.ts, scripts off)
//   a Word writer           Word (documents: the template's own writer; none ships yet)
// The caller opens the artifact as themselves first (http.ts open: the viewer's read check, a version only as the
// versions list shows it). Pictures are read with the requester's own rights, by their bytes' full signature
// (engine/pptx.ts extOf), and never when the bytes are on the download-only list: what they cannot read is drawn as an
// empty frame. So a build depends on the version's bytes, the format, the language and the pictures the requester
// could read; that is its cache key, and a kept file never carries a picture to someone who could not read it.
// Kept under <data>/artifact-exports/<doc id>/<version>-<key>.<ext> (0700 / 0600, outside the team folder); a file not
// downloaded for 30 days, a version no longer kept and an artifact that is gone are removed (pruneArtifactExports).
// Builds wait in the print queue (files/html-pdf.ts renderSlot: one running and one waiting per person, a few on the
// server, the heavy-job budget); a request the browser cancels leaves the queue or stops typst or the print. A person
// builds at most 20 files in 10 minutes; a kept file is free.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { ArtifactDocExport, Locale } from '@mycel/shared/api'
import { audit } from '../admin/audit'
import { bundledFontDir, which } from '../config'
import type { AppContext } from '../context'
import { readRegular } from '../files/store'
import { findPdfBrowser, htmlPdfUnavailable, HtmlPdfError, renderHtmlPdf, renderSlot, serverFontDirs } from '../files/html-pdf'
import { HttpError } from '../http/errors'
import { authorize } from '../policy/authorize'
import type { Principal } from '../policy/access'
import { typstJobs } from '../system/limits'
import { makeWorkDir, readOutput, runIsolated } from '../tools/isolate'
import { artifactTemplate } from './catalogue'
import { flat, type ImageItem, type Item, type Rendered } from './engine/display'
import { pretendardDir } from './engine/fonts'
import { buildPptx, extOf } from './engine/pptx'
import { rasterizeSvg, renderAvailable } from './engine/raster'
import { buildTypst } from './engine/typst'
import type { ArtifactKind, ArtifactTemplate, SlidesContent } from './model'
import { fileTitle, versionKept, versionsOf, docRow, type Opened } from './store'

/** Bumped when an exporter draws differently: every kept file is built again. */
export const EXPORT_REV = 1
/** builds a person may start in 10 minutes (§7.4); a kept file is not a build */
export const EXPORT_BUILDS_PER_10_MIN = 20
/** a kept file not downloaded for this long goes */
export const EXPORT_KEPT_MS = 30 * 24 * 3600_000
/** typst's limits for one PDF */
export const TYPST_TIMEOUT_MS = 120_000
export const TYPST_RSS_MIB = 1024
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
  if (kind !== 'slides' && t.print && !htmlPdfUnavailable()) out.push('pdf')
  if (kind === 'document' && t.word) out.push('docx')
  return out
}

/** The download's name: the title as a file name (store.ts fileTitle: no control, direction or path characters) and the
 * version. */
export const exportName = (title: string, version: number, format: ArtifactDocExport) => `${fileTitle(title)} v${version}.${EXT[format]}`

const exportsRoot = (ctx: AppContext) => path.join(ctx.engineConfig.dataDir, 'artifact-exports')
const DOC_ID = /^[A-Za-z0-9_-]{1,64}$/
const sha = (b: Uint8Array | string) => crypto.createHash('sha256').update(b).digest('hex')

/** Pictures as `user` may read them now: their own read check, at most 20 MiB, a known picture by its full signature,
 * never bytes on the download-only list. `webp: false` (PowerPoint: Apple's renderers show a WebP inside a .pptx as an
 * empty box): a WebP is not used either. */
export function pictureReader(ctx: AppContext, user: Principal, o: { webp: boolean }): (src: string) => Uint8Array | null {
  const got = new Map<string, Uint8Array | null>()
  return (src) => {
    if (got.has(src)) return got.get(src)!
    let b: Uint8Array | null = null
    try {
      const r = authorize(ctx.files.fx, ctx.files.rules(), user, src, 'read', { mustExist: true })
      if (r.st!.isFile() && r.st!.size <= PICTURE_MAX) {
        const bytes = new Uint8Array(readRegular(r.abs, PICTURE_MAX, r.st).bytes)
        const ext = extOf(bytes)
        if (ext && (o.webp || ext !== 'webp') && !ctx.files.quarantine.hasBytes(bytes)) b = bytes
      }
    } catch { b = null }
    got.set(src, b)
    return b
  }
}

/** Every Drive path the content names as a picture (an image value's `path`), in a stable order. */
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

/** The laid-out pages with every picture the requester cannot read as an empty frame (a logo: left out). */
export function framePictures(out: Rendered, read: (src: string) => Uint8Array | null): Rendered {
  const frame = (it: ImageItem): Item[] => it.logo ? [] : [{ t: 'rect', x: it.x, y: it.y, w: it.w, h: it.h, radius: it.radius, fill: { solid: '#8a8a8a1f' }, stroke: { color: '#8a8a8a73', width: 2, dash: [10, 8] } }]
  return { ...out, slides: out.slides.map((s) => ({ ...s, items: s.items.flatMap((it) => (it.t === 'image' && !read(it.src) ? frame(it) : [it])) })) }
}

/** The cache key: what the built bytes depend on. */
function keyOf(o: { format: ArtifactDocExport; raw: Uint8Array; template: string; lang: Locale; pictures: [string, string | null][] }): string {
  return sha(JSON.stringify([EXPORT_REV, o.format, sha(o.raw), o.template, o.lang, o.pictures])).slice(0, 40)
}

// ── limits ─────────────────────────────────────────────────────────────────────────────────────────────────────
const builds = new Map<string, number[]>()
function countBuild(userId: string): void {
  const at = Date.now(), win = 10 * 60_000
  const recent = (builds.get(userId) ?? []).filter((x) => at - x < win)
  if (recent.length >= EXPORT_BUILDS_PER_10_MIN) throw new HttpError('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((win - (at - recent[0]!)) / 1000)) })
  recent.push(at)
  builds.set(userId, recent)
  if (builds.size > 10_000) for (const [k, ts] of builds) if (!ts.some((x) => at - x < win)) builds.delete(k)
}
/** Tests only: forget the build counts. */
export const resetArtifactExportCounts = () => builds.clear()
/** Tests only: `n` builds of `userId` just now. */
export const fillArtifactExportCountsForTest = (userId: string, n: number) => builds.set(userId, Array.from({ length: n }, () => Date.now()))

function queueError(e: unknown): unknown {
  if (e instanceof HtmlPdfError) {
    if (e.code === 'busy') return new HttpError('unavailable', undefined, { params: { reason: 'busy' }, retryAfter: 30 })
    if (e.code === 'aborted') return new HttpError('unavailable', undefined, { params: { reason: 'aborted' } })
    return new HttpError('unavailable', undefined, { params: { reason: 'export_failed' } })
  }
  return e
}

// ── builders ───────────────────────────────────────────────────────────────────────────────────────────────────
interface BuildInput { ctx: AppContext; opened: Opened; template: ArtifactTemplate; read: (src: string) => Uint8Array | null; lang: Locale; created: string; signal?: AbortSignal }

async function buildSlidesPptx(b: BuildInput): Promise<Uint8Array> {
  const out = framePictures(b.template.engine!.layout(b.opened.file.content as SlidesContent), b.read)
  const accents = new Map<string, Uint8Array | null>()
  for (const s of out.slides) for (const it of flat(s.items)) if (it.t === 'svg' && !accents.has(it.svg)) accents.set(it.svg, await rasterizeSvg(it.svg, 1200))
  return buildPptx(out, { title: b.opened.file.title, lang: b.lang, read: b.read, fonts: pretendardDir(), created: b.created, svgPng: (svg) => accents.get(svg) ?? null })
}

async function buildSlidesPdf(b: BuildInput): Promise<Uint8Array> {
  const typst = typstBin(), fonts = pretendardDir()
  if (!typst || !fonts) throw new HttpError('not_found', undefined, { params: { reason: 'no_export' } })
  const out = framePictures(b.template.engine!.layout(b.opened.file.content as SlidesContent), b.read)
  const t = buildTypst(out, { title: b.opened.file.title, lang: b.lang, read: b.read })
  const work = makeWorkDir(path.join(b.ctx.engineConfig.dataDir, 'work'))
  try {
    for (const [name, bytes] of t.files) fs.writeFileSync(path.join(work, name), bytes, { flag: 'wx', mode: 0o600 })
    fs.writeFileSync(path.join(work, 'deck.typ'), t.source, { flag: 'wx', mode: 0o600 })
    const extra = bundledFontDir()
    const fontArgs = ['--font-path', fonts, ...(extra && extra !== fonts ? ['--font-path', extra] : [])]
    const jobs = typstJobs()
    const res = await runIsolated({
      cmd: typst, args: ['compile', ...(jobs ? ['--jobs', String(jobs)] : []), ...fontArgs, '--root', work, 'deck.typ', 'out.pdf'],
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

async function buildPrintPdf(b: BuildInput): Promise<Uint8Array> {
  const browser = findPdfBrowser()
  if (!browser) throw new HttpError('not_found', undefined, { params: { reason: 'no_export' } })
  const html = b.template.print!.html(b.opened.file.content, { lang: b.lang, title: b.opened.file.title })
  const r = await renderHtmlPdf({
    browser, html: Buffer.from(html, 'utf8'), page: b.opened.doc.path, workBase: b.ctx.engineConfig.dataDir, fonts: serverFontDirs(), signal: b.signal,
    // a picture the page names: as the requester reads it (the same reader as the other exports); nothing else
    asset: (p) => { const bytes = b.read(p); return bytes ? Buffer.from(bytes) : null },
  })
  return new Uint8Array(r.pdf)
}

async function buildWord(b: BuildInput): Promise<Uint8Array> {
  return await b.template.word!.docx(b.opened.file.content, { lang: b.lang, title: b.opened.file.title, read: b.read })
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

/** The file of `format` of the opened version, built now or kept from before: its path on disk and download name. */
export async function exportArtifactDoc(ctx: AppContext, user: Principal, opened: Opened, format: ArtifactDocExport, o: ExportOptions): Promise<{ abs: string; name: string; cached: boolean }> {
  const t = artifactTemplate(opened.doc.template_id)
  if (!t || !exportFormats(t, opened.doc.kind).includes(format) || !DOC_ID.test(opened.doc.id)) throw new HttpError('not_found', undefined, { params: { reason: 'no_export' } })
  const read = pictureReader(ctx, user, { webp: format !== 'pptx' })
  const plan = (op: Opened) => {
    const srcs = new Set(contentPictures(op.file.content))
    if (t.engine && op.file.kind === 'slides') for (const s of t.engine.layout(op.file.content as SlidesContent).slides) for (const it of flat(s.items)) if (it.t === 'image') srcs.add(it.src)
    const pictures = [...srcs].sort().map((s): [string, string | null] => { const b = read(s); return [s, b ? sha(b) : null] })
    const key = keyOf({ format, raw: op.raw, template: `${t.id}@${t.version}`, lang: o.lang, pictures })
    return path.join(exportsRoot(ctx), op.doc.id, `${op.version}-${key}.${EXT[format]}`)
  }
  const name = exportName(opened.file.title, opened.version, format)
  const kept = (abs: string) => {
    try {
      const st = fs.lstatSync(abs)
      if (!st.isFile() || st.nlink !== 1) return false
      const now = new Date()
      fs.utimesSync(abs, now, now)
      return true
    } catch { return false }
  }
  const file = plan(opened)
  if (kept(file)) { audit(ctx.db, { actor: user.id, action: 'artifact.export', target: `artifact:${opened.doc.id}`, detail: { format, version: opened.version, cached: true } }); return { abs: file, name, cached: true } }
  countBuild(user.id)
  let release: () => void
  try { release = await renderSlot(user.id, o.signal, 'print') } catch (e) { throw queueError(e) }
  try {
    // after the wait: still theirs to open, and maybe built meanwhile (their other tab)
    const again = o.reopen()
    const target = plan(again)
    if (kept(target)) return { abs: target, name: exportName(again.file.title, again.version, format), cached: true }
    const started = Date.now()
    const created = versionsOf(ctx.db, again.doc.id).find((v) => v.version === again.version)?.created_at ?? again.doc.created_at
    let bytes: Uint8Array
    try { bytes = await builder(t, format)({ ctx, opened: again, template: t, read, lang: o.lang, created, signal: o.signal }) } catch (e) { throw queueError(e) }
    const dir = path.dirname(target)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const part = `${target}.${crypto.randomBytes(6).toString('hex')}.part`
    fs.writeFileSync(part, bytes, { flag: 'wx', mode: 0o600 })
    fs.renameSync(part, target)
    ctx.log.info('artifact export built', { doc: again.doc.id, format, version: again.version, ms: Date.now() - started, bytes: bytes.length })
    audit(ctx.db, { actor: user.id, action: 'artifact.export', target: `artifact:${again.doc.id}`, detail: { format, version: again.version, cached: false } })
    return { abs: target, name: exportName(again.file.title, again.version, format), cached: false }
  } finally { release() }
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
  return n
}
