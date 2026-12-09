// What the artifact viewer's routes do (routes/artifact-docs.ts; contract shared/src/api/artifact-docs.ts; design
// docs/design/artifacts.md §10.5, §6.4, §7.3; decision docs/decisions/20261209-artifacts-viewer.md). Every route opens
// the artifact through store.ts openDoc, the caller's own read check on its file: this file never decides access by
// itself. Someone openDoc refuses gets the 404 a missing artifact gets, so the answer says nothing about it.
//   meta      the file's title, kind, template, newest version; canEdit = the folder rules' write check on the file
//   versions  newest first; request words only where store.ts requestVisible allows
//   pages     the version laid out by its template, one static HTML page a slide (engine/html.ts pageHtml)
//   restore   store.ts restoreDoc, the tool's own restore (write needed: 403 for a reader); 30 a minute per person
//   chat      the artifacts a chat's turns saved, for its answer cards (the chat check first, then openDoc each)
//   export    one version as PowerPoint, PDF or Word (export.ts: built from the content with the requester's pictures,
//             kept per version), opened like the pages; the formats this server can build are meta's `exports`
import { ArtifactDocExport, type ArtifactDocCard, type ArtifactDocMeta, type ArtifactDocPages, type ArtifactDocVersions, type Locale } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { TurnFiles, type ToolCtx } from '../files/service'
import { HttpError } from '../http/errors'
import { authorize } from '../policy/authorize'
import { Denied, ToolError } from '../policy/errors'
import { DECK_FONT_CSS } from '../intro-deck/theme'
import { componentC } from '../team-files/component'
import { artifactTemplate } from './catalogue'
import { pageHtml } from './engine/html'
import { exportArtifactDoc, exportFormats } from './export'
import type { SlidesContent } from './model'
import { docRow, latestOf, openDoc, requestVisible, versionKept, versionsOf, type Opened } from './store'
import { restoreChecked } from './tool'

/** restores a person may make in a minute (as chat artifacts: tools/artifact.ts ARTIFACT_RESTORES_PER_MINUTE) */
export const ARTIFACT_DOC_RESTORES_PER_MINUTE = 30

const ctxOf = (ctx: AppContext, userId: string): ToolCtx => ({ user: ctx.files.principal(userId), turnId: null, files: new TurnFiles() })

/** openDoc as an HTTP answer: not readable (or no such artifact) is 404, a version no longer kept is 404 version_gone,
 * a file no longer readable as an artifact is 409 bad_file. */
function open(ctx: AppContext, userId: string, id: string, version?: number): { c: ToolCtx; o: Opened } {
  let c: ToolCtx
  try { c = ctxOf(ctx, userId) } catch { throw new HttpError('not_found') }
  try { return { c, o: openDoc(ctx, c, id, version) } } catch (e) { throw trashedOr(ctx, userId, id, httpOf(e)) }
}

/** A trashed artifact (artifacts/file-life.ts) is the same 404, saying "in the trash" only to someone who may see that
 * trash item in Files › Trash (team-files/service.ts mayRestoreTrash); a dead row and everyone else: the plain 404. */
function trashedOr(ctx: AppContext, userId: string, id: string, e: unknown): unknown {
  if (!(e instanceof HttpError) || e.code !== 'not_found' || e.extra.params) return e
  const d = docRow(ctx.db, id)
  if (d?.state === 'trashed' && d.trash_id && componentC(ctx).files.mayRestoreTrash(userId, d.trash_id)) return new HttpError('not_found', undefined, { params: { reason: 'trashed' } })
  return e
}

function httpOf(e: unknown): unknown {
  if (e instanceof Denied) return new HttpError('not_found')
  if (e instanceof ToolError) {
    if (e.code === 'version_gone') return new HttpError('not_found', undefined, { params: { reason: 'version_gone' } })
    // a version past the newest: as missing
    if (e.code === 'error' && /^version \d+ does not exist/.test(e.message)) return new HttpError('not_found')
    if (e.code === 'stale' || e.code === 'outside' || e.code === 'bad_file') return new HttpError('conflict', undefined, { params: { reason: e.code } })
    if (e.code === 'no_template') return new HttpError('conflict', undefined, { params: { reason: 'no_template' } })
  }
  return e
}

const canWrite = (ctx: AppContext, c: ToolCtx, rel: string) => {
  if (c.user.role === 'guest') return false
  try { const r = authorize(ctx.files.fx, ctx.files.rules(), c.user, rel, 'write'); return !!r.exists } catch { return false }
}

export function artifactDocMeta(ctx: AppContext, userId: string, id: string, locale: Locale): ArtifactDocMeta {
  const { c, o } = open(ctx, userId, id)
  const t = artifactTemplate(o.doc.template_id)
  return {
    id, title: o.file.title, kind: o.doc.kind,
    template: { id: o.doc.template_id, version: o.doc.template_version, name: t ? (t.name[locale] ?? t.name.en) : null },
    latest: o.latest, path: o.doc.path,
    canEdit: canWrite(ctx, c, o.doc.path),
    confidential: !!o.doc.confidential,
    outside: o.outside,
    // §6.4: the chat behind it is its creator's only
    sourceChatId: o.doc.created_by === userId ? o.doc.source_chat_id : null,
    exports: exportFormats(t, o.doc.kind),
    createdAt: o.doc.created_at, updatedAt: o.doc.updated_at,
  }
}

export function artifactDocVersions(ctx: AppContext, userId: string, id: string): ArtifactDocVersions {
  const { o } = open(ctx, userId, id)
  const names = new Map<string, string | null>()
  const nameOf = (uid: string | null) => {
    if (!uid) return null
    if (!names.has(uid)) names.set(uid, (ctx.db.query('SELECT name FROM users WHERE id = ?').get(uid) as { name: string } | null)?.name ?? null)
    const n = names.get(uid)
    return n ? { id: uid, name: n } : null
  }
  const items = versionsOf(ctx.db, id).reverse().map((v) => ({
    version: v.version,
    askedBy: nameOf(v.asked_by),
    request: requestVisible(o.doc, v, userId) ? v.request : null,
    restoredFrom: v.restored_from,
    kept: versionKept(ctx.db, o.doc, v, o.latest),
    createdAt: v.created_at,
  }))
  return { items }
}

export function artifactDocPages(ctx: AppContext, userId: string, id: string, version: number | undefined, lang: Locale): ArtifactDocPages {
  const { o } = open(ctx, userId, id, version)
  const t = artifactTemplate(o.doc.template_id)
  // the template drew this version's content when it was saved; laying it out again gives the same pages (pure)
  if (t?.engine && o.file.kind === 'slides') {
    const out = t.engine.layout(o.file.content as SlidesContent)
    return { version: o.version, layout: 'fit', pages: out.slides.map((s) => ({ label: s.label, html: pageHtml(s, { fontCss: DECK_FONT_CSS, lang, title: o.file.title }) })) }
  }
  if (t?.print) return { version: o.version, layout: 'scroll', pages: [{ label: o.file.title, html: t.print.html(o.file.content, { lang, title: o.file.title }) }] }
  return { version: o.version, layout: o.file.kind === 'slides' ? 'fit' : 'scroll', pages: [] }
}

/** One version (default the newest) as a download file (export.ts): opened as the caller like the pages, a format
 * this server cannot build for it is 404 no_export. */
export async function artifactDocExportFile(ctx: AppContext, userId: string, id: string, format: string, version: number | undefined, o: { lang: Locale; signal?: AbortSignal }): Promise<{ abs: string; name: string; cached: boolean }> {
  const { c, o: opened } = open(ctx, userId, id, version)
  const f = ArtifactDocExport.safeParse(format)
  if (!f.success) throw new HttpError('not_found', undefined, { params: { reason: 'no_export' } })
  return exportArtifactDoc(ctx, c.user, opened, f.data, { lang: o.lang, signal: o.signal, reopen: () => open(ctx, userId, id, opened.version).o })
}

const restores = new Map<string, number[]>()
export async function restoreArtifactDocByPerson(ctx: AppContext, userId: string, id: string, version: number): Promise<{ version: number; restoredFrom: number }> {
  const { c, o } = open(ctx, userId, id, version)
  // a reader learns no more than they see already: write is the folder rules' (store.ts saveVersion writes as them)
  if (!canWrite(ctx, c, o.doc.path)) throw new HttpError('forbidden', undefined, { params: { reason: 'read_only' } })
  if (version === o.latest) throw new HttpError('conflict', undefined, { params: { reason: 'already_newest' } })
  // (after the checks above: someone who may not restore gets 404 or 403 first, never a 429)
  const at = Date.now()
  const recent = (restores.get(userId) ?? []).filter((x) => at - x < 60_000)
  if (recent.length >= ARTIFACT_DOC_RESTORES_PER_MINUTE) throw new HttpError('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((60_000 - (at - recent[0]!)) / 1000)) })
  recent.push(at)
  restores.set(userId, recent)
  if (restores.size > 10_000) for (const [k, ts] of restores) if (!ts.some((x) => at - x < 60_000)) restores.delete(k)
  let r
  try { r = await restoreChecked(ctx, c, id, version) } catch (e) { throw httpOf(e) }
  if (r.kind === 'already') throw new HttpError('conflict', undefined, { params: { reason: 'already_newest' } })
  // checked like an edit as the person restoring: a picture they cannot open does not come back. The viewer names it by
  // its file name only (the path is in the version's content, which they may read; the picture's bytes they may not)
  if (r.kind === 'problems') {
    const pic = r.pictures[0]
    throw new HttpError('conflict', undefined, { params: { reason: 'not_restorable', ...(pic ? { picture: pic.split('/').pop()!.slice(0, 120) } : {}), problems: r.problems.length } })
  }
  return { version: r.version, restoredFrom: version }
}
/** Tests only: forget the restore counts. */
export const resetArtifactDocRestores = () => restores.clear()

/** The artifacts a chat's turns saved, one card per artifact and answer (the newest version that answer saved). The
 * caller has passed the chat check (routes/artifact-docs.ts: chatFor 'view'); each artifact is opened again as them. */
export function chatArtifactDocs(ctx: AppContext, userId: string, chatId: string): { items: ArtifactDocCard[] } {
  const rows = ctx.db.query(`SELECT v.doc_id, MAX(v.version) AS version, t.message_id, MIN(v.created_at) AS at
    FROM artifact_doc_versions v JOIN turns t ON t.id = v.turn_id WHERE t.chat_id = ? GROUP BY v.doc_id, t.message_id ORDER BY at LIMIT 200`).all(chatId) as { doc_id: string; version: number; message_id: string | null }[]
  if (!rows.length) return { items: [] }
  let c: ToolCtx
  try { c = ctxOf(ctx, userId) } catch { return { items: [] } }
  const opened = new Map<string, Opened | null>()
  const items: ArtifactDocCard[] = []
  for (const r of rows) {
    if (!opened.has(r.doc_id)) {
      try { opened.set(r.doc_id, openDoc(ctx, c, r.doc_id)) } catch { opened.set(r.doc_id, null) }
    }
    const o = opened.get(r.doc_id)
    if (!o || !latestOf(ctx.db, r.doc_id)) continue
    items.push({ id: r.doc_id, title: o.file.title, kind: o.doc.kind, version: r.version, messageId: r.message_id })
  }
  return { items }
}
