// What the artifact viewer's routes do (routes/artifact-docs.ts; contract shared/src/api/artifact-docs.ts; design
// docs/design/artifacts.md §10.5, §6.4, §7.3; decision docs/decisions/20261209-artifacts-viewer.md). Every route opens
// the artifact through store.ts openDoc, the caller's own read check on its file: this file never decides access by
// itself. Someone openDoc refuses gets the 404 a missing artifact gets, so the answer says nothing about it.
//   meta      the file's title, kind, template, newest version; canEdit = the folder rules' write check on the file
//   versions  newest first; request words only where store.ts requestVisible allows
//   pages     the version laid out by its template, one static HTML page a slide (engine/html.ts pageHtml); a
//             dashboard bound to a sheet: its newest version with the sheet's values now, as the caller (sheet-bind.ts)
//   restore   store.ts restoreDoc, the tool's own restore (write needed: 403 for a reader); 30 a minute per person
//   chat      the artifacts a chat's turns saved, for its answer cards (the chat check first, then openDoc each)
//   copy      Make a copy: tool.ts copyChecked into the caller's own My files › Artifacts; 20 a minute per person
//   request   "Request access" on the link page's 404: the file's existing access request (files/shares.ts request),
//             answered the same whether the artifact exists or not
//   edits     the viewer's request box (PR 8, edit-session.ts): start or queue an AI edit as the caller (edit needed: the
//             owner, a folder-rules writer or an edit grant; 403 for a reader), and the running and waiting requests
// The viewer's routes open with { grants: true } (store.ts openDoc): someone the artifact's file is shared with opens it
// through that share (decision docs/decisions/20261209-artifacts-share.md). They never see its path; an edit grant may
// restore. The chat cards stay on the folder rules (a chat's own artifacts).
//   text      direct text editing of a document (phase 2, direct-edit.ts): its text fields, a typed Save as a new
//             version, and the person's edit hold while they type (edit needed, as for edits; 403 read_only for a reader)
//   export    one version as PowerPoint, PDF or Word (export.ts: built from the content with the requester's pictures,
//             kept per version), opened like the pages; the formats this server can build are meta's `exports`
import { ArtifactDocExport, FILE_REQUESTS_PER_HOUR, isTeamTemplateId, type AdminTeamTemplatePreview, type ArtifactDocCard, type ArtifactDocEdit, type ArtifactDocEdits, type ArtifactDocMeta, type ArtifactDocPages, type ArtifactDocVersions, type Locale, type ArtifactDocText, type ArtifactDocTextHold, type ArtifactDocTextSave } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { TurnFiles, type ToolCtx } from '../files/service'
import { HttpError } from '../http/errors'
import { authorize } from '../policy/authorize'
import { Denied, ToolError } from '../policy/errors'
import { DECK_FONT_CSS } from '../intro-deck/theme'
import { componentC } from '../team-files/component'
import { displaySample, resolveTemplate, saveTeamTemplate, teamRow, teamVersion } from './team-templates'
import { pageHtml } from './engine/html'
import { exportArtifactDoc, exportFormats } from './export'
import type { PageContent, SlidesContent } from './model'
import { brandVars, pageForReader } from './page'
import { resolveBrand, resolveProjectBrand, tokensOf, type ResolvedBrand } from './project-brand'
import { docRow, latestOf, openDoc, requestVisible, saveVersion, versionKept, versionsOf, type Opened } from './store'
import { copyChecked, restoreChecked } from './tool'
import { maskPictures, validateArtifact } from './validate'
import { stripServerMarks } from './model'
import { freshAtOpen, hasBindings, hideNarrower } from './sheet-bind'
import { audit } from '../admin/audit'
import { fileSharesOf } from '../files/shares'
import { getChatRuntime } from '../chat/runtime'
import { activeEdits, aiAnswersFor, aiEditRunning, ARTIFACT_EDIT, editLimitHit, heldNow, holdDoc, queueEdit, releaseHold, restoringNow, setEditCheck, settleDoc, withDirectSaveLock, withRestoreLock, type EditRow } from './edit-session'
import { applyTextEdits, directSaveLimit, directTry, problemOf, textFields } from './direct-edit'
import type { DocumentContent } from './model'

/** restores a person may make in a minute (as chat artifacts: tools/artifact.ts ARTIFACT_RESTORES_PER_MINUTE) */
export const ARTIFACT_DOC_RESTORES_PER_MINUTE = 30

const ctxOf = (ctx: AppContext, userId: string): ToolCtx => ({ user: ctx.files.principal(userId), turnId: null, files: new TurnFiles() })

/** openDoc as an HTTP answer: not readable (or no such artifact) is 404, a version no longer kept is 404 version_gone,
 * a file no longer readable as an artifact is 409 bad_file. */
export function open(ctx: AppContext, userId: string, id: string, version?: number): { c: ToolCtx; o: Opened } {
  let c: ToolCtx
  try { c = ctxOf(ctx, userId) } catch { throw new HttpError('not_found') }
  try { return { c, o: openDoc(ctx, c, id, version, { grants: true }) } } catch (e) { throw trashedOr(ctx, userId, id, httpOf(e)) }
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

export const canWrite = (ctx: AppContext, c: ToolCtx, rel: string) => {
  if (c.user.role === 'guest') return false
  try { const r = authorize(ctx.files.fx, ctx.files.rules(), c.user, rel, 'write'); return !!r.exists } catch { return false }
}

export function artifactDocMeta(ctx: AppContext, userId: string, id: string, locale: Locale, o2: { manager?: boolean } = {}): ArtifactDocMeta {
  const { c, o } = open(ctx, userId, id)
  const t = resolveTemplate(ctx.db, o.doc.template_id, o.doc.template_version)
  const canEdit = !!o.writer || (o.via === 'rules' && canWrite(ctx, c, o.doc.path))
  return {
    id, title: o.file.title, kind: o.doc.kind,
    template: { id: o.doc.template_id, version: o.doc.template_version, name: t ? (t.name[locale] ?? t.name.en) : null },
    latest: o.latest,
    // a grant never shows where the file is (files/shares.ts: the id routes serve no path or folder)
    path: o.via === 'rules' ? o.doc.path : null,
    canEdit,
    via: o.via,
    // the Share dialog works on the file's path: for someone the folder rules let read it (it then says what they may do)
    canShare: o.via === 'rules' && c.user.role !== 'guest',
    confidential: !!o.doc.confidential,
    outside: o.outside,
    // §6.4: the chat behind it is its creator's only
    sourceChatId: o.doc.created_by === userId ? o.doc.source_chat_id : null,
    exports: exportFormats(t, o.doc.kind),
    // "템플릿으로 저장" (team-templates.ts): edit on it, never a guest, a confidential artifact, a free-form page or one
    // changed outside the app; an owner or admin past their step-up publishes, anyone else proposes a draft
    saveAsTemplate: canEdit && c.user.role !== 'guest' && !o.doc.confidential && o.doc.kind !== 'page' && !o.outside && !!t ? (o2.manager ? 'publish' : 'propose') : null,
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
    direct: v.direct === 1,
    // an applied comment's author (migration 376): "from <name>'s comment"
    fromComment: nameOf(v.comment_by ?? null),
    kept: versionKept(ctx.db, o.doc, v, o.latest),
    createdAt: v.created_at,
  }))
  return { items }
}

/** Refreshes of a bound dashboard (`refresh=1`) a person may ask in a minute */
export const ARTIFACT_SHEET_REFRESHES_PER_MINUTE = 30
const refreshes = new Map<string, number[]>()
export async function artifactDocPages(ctx: AppContext, userId: string, id: string, version: number | undefined, lang: Locale, o2: { refresh?: boolean } = {}): Promise<ArtifactDocPages> {
  const { c, o } = open(ctx, userId, id, version)
  const t = resolveTemplate(ctx.db, o.doc.template_id, o.doc.template_version)
  // the template drew this version's content when it was saved; laying it out again gives the same pages (pure)
  // through a grant: a picture the reader cannot open themselves is drawn from a placeholder, so no path of the owner's
  // folders reaches the page (the frame fails closed either way; review of #1323)
  let content = t && o.via === 'grant' ? maskPictures(t, o.file.content, (p) => readable(ctx, userId, p)) : o.file.content
  // a dashboard bound to a sheet (sheet-bind.ts): the newest version with the sheet's values now, read with the caller's
  // own rights; an older version keeps the values it was saved with
  let data: ArtifactDocPages['data']
  // the brand of where the file is now (project-brand.ts: the project's own kit, else the team's), applied as it is drawn
  const brand = resolveBrand(ctx, o.doc.path)
  const tokens = tokensOf(brand)
  // the saved values of a sheet someone who reads the dashboard now cannot read: stand-ins, whatever the version
  const hid = t && o.file.kind === 'dashboard' ? hideNarrower(ctx, t, content, o.doc.path) : null
  if (hid) content = hid.content
  if (t && o.file.kind === 'dashboard' && o.version === o.latest && hasBindings(t, content)) {
    if (o2.refresh) {
      // (after the read check: someone who cannot open it gets the 404 first, never a 429)
      const at = Date.now()
      const recent = (refreshes.get(userId) ?? []).filter((x) => at - x < 60_000)
      if (recent.length >= ARTIFACT_SHEET_REFRESHES_PER_MINUTE) throw new HttpError('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((60_000 - (at - recent[0]!)) / 1000)) })
      recent.push(at)
      refreshes.set(userId, recent)
      if (refreshes.size > 10_000) for (const [k, ts] of refreshes) if (!ts.some((x) => at - x < 60_000)) refreshes.delete(k)
    }
    const f = await freshAtOpen(ctx, c.user, t, content, { fresh: o2.refresh, hidden: hid?.hidden, ...(tokens ? { tokens } : {}) })
    if (f) {
      content = f.content
      const v = versionsOf(ctx.db, id).find((x) => x.version === o.version)
      data = { ...f.data, savedAt: v?.created_at ?? o.doc.updated_at }
    }
  }
  if (t?.engine && o.file.kind === 'slides') {
    const out = t.engine.layout(content as SlidesContent, tokens ? { tokens } : undefined)
    return { version: o.version, layout: 'fit', pages: out.slides.map((s) => ({ label: s.label, html: pageHtml(s, { fontCss: DECK_FONT_CSS, lang, title: o.file.title, ...(out.font ? { font: out.font } : {}) }) })) }
  }
  // a free-form page: its source for the sandbox frame (the web builds the frame's document, as the chat panel does);
  // through a grant too, since this route is the viewer (raw download through the share stays refused)
  if (o.file.kind === 'page') {
    // through a grant: every team path in the source the reader cannot open is masked (page.ts maskPageSource), so the
    // viewer, its Download and the frame never carry a name from the owner's folders (review of #1327)
    const c = o.via === 'grant' ? pageForReader(ctx, ctx.files.principal(userId), o.file.content as PageContent) : (o.file.content as PageContent)
    return { version: o.version, layout: 'scroll', pages: [], free: { type: c.type, source: c.source, language: c.language ?? null, brand: pageBrand(brand) } }
  }
  if (t?.print) return { version: o.version, layout: 'scroll', pages: [{ label: o.file.title, html: t.print.html(content, { ...(tokens ? { tokens } : {}), lang, title: o.file.title, fontCss: DECK_FONT_CSS }) }], ...(data ? { data } : {}) }
  return { version: o.version, layout: o.file.kind === 'slides' ? 'fit' : 'scroll', pages: [] }
}

/** The resolved brand kit's base for a free-form page (page.ts brandVars): the project's own kit, else the team's saved
 * one; none while neither is saved (the page keeps its own look, nothing is guessed from the company profile here). */
function pageBrand(b: ResolvedBrand): Record<string, string> {
  try { return b.fields ? brandVars(b.fields) : {} } catch { return {} }
}

/** a team path the person can read by the folder rules (a picture of a shared artifact) */
function readable(ctx: AppContext, userId: string, rel: string): boolean {
  try { const r = authorize(ctx.files.fx, ctx.files.rules(), ctx.files.principal(userId), rel, 'read'); return !!r.exists && r.st!.isFile() } catch { return false }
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
  // a reader learns no more than they see already: write is the folder rules' (store.ts saveVersion writes as them), or
  // an edit grant on the file's share (written as the file's keeper)
  if (!o.writer && (o.via === 'grant' || !canWrite(ctx, c, o.doc.path))) throw new HttpError('forbidden', undefined, { params: { reason: 'read_only' } })
  if (version === o.latest) throw new HttpError('conflict', undefined, { params: { reason: 'already_newest' } })
  // (after the checks above: someone who may not restore gets 404 or 403 first, never a 429)
  const at = Date.now()
  const recent = (restores.get(userId) ?? []).filter((x) => at - x < 60_000)
  if (recent.length >= ARTIFACT_DOC_RESTORES_PER_MINUTE) throw new HttpError('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((60_000 - (at - recent[0]!)) / 1000)) })
  recent.push(at)
  restores.set(userId, recent)
  if (restores.size > 10_000) for (const [k, ts] of restores) if (!ts.some((x) => at - x < 60_000)) restores.delete(k)
  let r
  // the artifact's lock (§7.2): refused while an AI edit runs or waits, and no edit starts while this is saved
  try { r = await withRestoreLock(ctx, id, () => new HttpError('conflict', undefined, { params: { reason: 'busy' } }), () => restoreChecked(ctx, c, id, version, undefined, { grants: true }), userId) } catch (e) { throw httpOf(e) }
  if (r.kind === 'already') throw new HttpError('conflict', undefined, { params: { reason: 'already_newest' } })
  // checked like an edit as the person restoring: a picture they cannot open does not come back. The viewer names it by
  // its file name only (the path is in the version's content, which they may read; the picture's bytes they may not)
  if (r.kind === 'problems') {
    const pic = r.pictures[0]
    // through a grant the picture's name is the owner's (a file the editor cannot open): left out
    throw new HttpError('conflict', undefined, { params: { reason: 'not_restorable', ...(pic && o.via === 'rules' ? { picture: pic.split('/').pop()!.slice(0, 120) } : {}), problems: r.problems.length } })
  }
  return { version: r.version, restoredFrom: version }
}
/** Tests only: forget the restore and copy counts. */
export const resetArtifactDocRestores = () => { restores.clear(); copies.clear(); quietAsks.clear(); refreshes.clear() }

/** copies a person may make in a minute */
export const ARTIFACT_DOC_COPIES_PER_MINUTE = 20
const copies = new Map<string, number[]>()
/** POST /api/artifact-docs/:id/copy: Make a copy (tool.ts copyChecked). Anyone who can open it (also through a grant). */
export async function copyArtifactDocByPerson(ctx: AppContext, userId: string, id: string, version: number | undefined): Promise<{ id: string; version: 1 }> {
  const { c, o } = open(ctx, userId, id, version)
  if (c.user.role === 'guest') throw new HttpError('forbidden', undefined, { params: { reason: 'guest' } })
  const at = Date.now()
  const recent = (copies.get(userId) ?? []).filter((x) => at - x < 60_000)
  if (recent.length >= ARTIFACT_DOC_COPIES_PER_MINUTE) throw new HttpError('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((60_000 - (at - recent[0]!)) / 1000)) })
  recent.push(at)
  copies.set(userId, recent)
  if (copies.size > 10_000) for (const [k, ts] of copies) if (!ts.some((x) => at - x < 60_000)) copies.delete(k)
  let r
  try { r = await copyChecked(ctx, c, id, version) } catch (e) { throw httpOf(e) }
  const viaRules = o.via === 'rules'
  if (r.kind === 'problems') {
    const pic = r.pictures[0]
    throw new HttpError('conflict', undefined, { params: { reason: 'not_copyable', ...(pic && viaRules ? { picture: pic.split('/').pop()!.slice(0, 120) } : {}), problems: r.problems.length } })
  }
  // the source by its link id only (its path may be one the copier cannot read); the copy is the caller's own
  audit(ctx.db, { actor: userId, action: 'artifact.copy', target: `artifact:${r.id}`, detail: { from: id, ...(version ? { version } : {}) } })
  return { id: r.id, version: 1 as const }
}

/**
 * POST /api/artifact-docs/:id/request: "Request access" on the link page (decision 20261209-artifacts-share.md). The
 * same answer ('sent') for an artifact that does not exist, one the caller can already open, one in the trash and one
 * nobody can be asked about, so the answer never tells that an artifact is there. For a live one the caller cannot
 * open, the file's share row is made if it has none (as linkFor would, as its keeper) and the existing file access
 * request goes to the file's owner (or the team's owner and admins): their Activity notice names the file, which they can
 * open; the requester's side names only the link. The owner's Share gives view; they raise it to edit in the dialog.
 */
/** Request access calls that wrote no request row (an unknown, trashed, confidential, already-open or already-asked
 * artifact), per asker: they cost the hourly budget like a real request, so the budget tells nothing either */
const quietAsks = new Map<string, number[]>()
/** Request access takes at least this long, whatever the artifact (a real one does a little more work than an unknown
 * id: about 2 ms against 0.2 ms), so the answer's time tells nothing either (review of #1323) */
export const ARTIFACT_REQUEST_MIN_MS = 5
export async function requestArtifactDocAccess(ctx: AppContext, userId: string, id: string, locale: Locale): Promise<{ status: 'sent'; askedAt: string }> {
  const started = performance.now()
  try { return requestArtifactDocAccessNow(ctx, userId, id, locale) } finally {
    const left = ARTIFACT_REQUEST_MIN_MS - (performance.now() - started)
    if (left > 0) await Bun.sleep(left)
  }
}
function requestArtifactDocAccessNow(ctx: AppContext, userId: string, id: string, locale: Locale): { status: 'sent'; askedAt: string } {
  let p
  try { p = ctx.files.principal(userId) } catch { throw new HttpError('not_found') }
  if (!p || p.role === 'guest') throw new HttpError('forbidden', undefined, { params: { reason: 'guest' } })
  const at = Date.now()
  // one answer for every id: always now, never the time of an earlier request (review of #1323)
  const sent = { status: 'sent' as const, askedAt: new Date(at).toISOString() }
  // the asker's hourly budget, for every id alike: the request rows they wrote (files/shares.ts request counts them the
  // same way) plus this route's calls that wrote none. Each call costs one, whatever the artifact
  const hourAgo = new Date(at - 3600_000).toISOString()
  const quiet = (quietAsks.get(userId) ?? []).filter((x) => at - x < 3600_000)
  const hour = quiet.length + (ctx.db.query('SELECT COUNT(*) n FROM file_access_requests WHERE requester_id = ? AND asked_by IS NULL AND created_at > ?').get(userId, hourAgo) as { n: number }).n
    + (ctx.db.query('SELECT COUNT(*) n FROM access_requests WHERE requester_id = ? AND created_at > ?').get(userId, hourAgo) as { n: number }).n
  if (hour >= FILE_REQUESTS_PER_HOUR) throw new HttpError('rate_limited', undefined, { retryAfter: 3600 })
  const before = (ctx.db.query('SELECT COUNT(*) n FROM file_access_requests WHERE requester_id = ?').get(userId) as { n: number }).n
  try {
    const d = docRow(ctx.db, id)
    if (d && d.state === 'live' && !d.confidential) {
      let opens = false
      try { openDoc(ctx, ctxOf(ctx, userId), id, undefined, { grants: true }); opens = true } catch {}
      const shareId = opens ? null : fileSharesOf(ctx).ensureFor(d.path, d.created_by)
      // every refusal (already asked, nobody to ask, the owner's daily limit) is answered as sent: the asker learns
      // nothing about the artifact from it
      if (shareId) { try { fileSharesOf(ctx).request(userId, shareId, undefined, locale) } catch {} }
    }
  } finally {
    const wrote = (ctx.db.query('SELECT COUNT(*) n FROM file_access_requests WHERE requester_id = ?').get(userId) as { n: number }).n > before
    if (!wrote) { quiet.push(at); quietAsks.set(userId, quiet) } else if (quiet.length) quietAsks.set(userId, quiet)
    if (quietAsks.size > 10_000) for (const [k, ts] of quietAsks) if (!ts.some((x) => at - x < 3600_000)) quietAsks.delete(k)
  }
  return sent
}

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
    items.push({ id: r.doc_id, title: o.file.title, kind: o.doc.kind, version: r.version, messageId: r.message_id, path: o.doc.path })
  }
  return { items }
}

// ---------------------------------------------------------------- editing through the AI (PR 8)

/** May `userId` change the artifact now: open it (also through a grant), not a guest, not confidential (its edits stay
 * in its own confidential chat), and write by the folder rules or an edit grant. */
function editorOf(ctx: AppContext, userId: string, id: string): { c: ToolCtx; o: Opened } | 'read_only' | 'guest' | 'confidential' {
  const { c, o } = open(ctx, userId, id)
  if (c.user.role === 'guest') return 'guest'
  if (!o.writer && (o.via === 'grant' || !canWrite(ctx, c, o.doc.path))) return 'read_only'
  if (o.doc.confidential) return 'confidential'
  return { c, o }
}
// the queue's check when a waiting request's turn comes: the asker may still change it
setEditCheck((ctx, userId, id) => { try { return typeof editorOf(ctx, userId, id) === 'object' } catch { return false } })

const userName = (ctx: AppContext, uid: string) => (ctx.db.query('SELECT name FROM users WHERE id = ?').get(uid) as { name: string } | null)?.name ?? null
/** One request as the caller may see it: who asked and the outcome for everyone who opens the artifact; the words and
 * the AI's reply for the asker only. */
function editView(ctx: AppContext, r: EditRow, userId: string, position: number | null): ArtifactDocEdit {
  const mine = r.user_id === userId
  const name = userName(ctx, r.user_id)
  return {
    id: r.id, status: r.status, mine,
    askedBy: name ? { id: r.user_id, name } : null,
    request: mine ? r.request : null,
    position,
    version: r.result_version,
    reply: mine ? r.reply : null,
    error: r.error,
    createdAt: r.created_at,
  }
}

/** GET /api/artifact-docs/:id/edits: the running and waiting requests (anyone who opens the artifact sees them, without
 * others' words), and the caller's own last ones of the past hour (their outcome and the AI's reply). */
export function artifactDocEdits(ctx: AppContext, userId: string, id: string): ArtifactDocEdits {
  open(ctx, userId, id)
  settleDoc(ctx, id)
  const active = activeEdits(ctx.db, id)
  let q = 0
  const items = active.map((r) => editView(ctx, r, userId, r.status === 'queued' ? ++q : null))
  const own = ctx.db.query("SELECT * FROM artifact_edit_requests WHERE doc_id = ? AND user_id = ? AND status IN ('done','failed') AND created_at > ? ORDER BY created_at DESC, rowid DESC LIMIT 3").all(id, userId, new Date(Date.now() - 3600_000).toISOString()) as EditRow[]
  return { items: [...items, ...own.map((r) => editView(ctx, r, userId, null))], queueMax: ARTIFACT_EDIT.queueMax }
}

/** POST /api/artifact-docs/:id/edits: ask the AI to change the artifact (§7). Who: edit on it (403 read_only for a
 * reader or view grant, 403 guest; 404 for someone who cannot open it); 409 artifact_confidential, outside,
 * no_template, queue_full or no_ai; 429 by the limits (§7.4). Queued, and started at once when nothing runs. */
export function startArtifactDocEdit(ctx: AppContext, userId: string, id: string, request: string, locale: Locale, comment?: { id: string; by: string }): { edit: ArtifactDocEdit } {
  const e = editorOf(ctx, userId, id)
  if (e === 'guest') throw new HttpError('forbidden', undefined, { params: { reason: 'guest' } })
  if (e === 'read_only') throw new HttpError('forbidden', undefined, { params: { reason: 'read_only' } })
  if (e === 'confidential') throw new HttpError('conflict', undefined, { params: { reason: 'artifact_confidential' } })
  const { o } = e
  if (o.outside) throw new HttpError('conflict', undefined, { params: { reason: 'outside' } })
  if (!resolveTemplate(ctx.db, o.doc.template_id, o.doc.template_version)) throw new HttpError('conflict', undefined, { params: { reason: 'no_template' } })
  const words = request.trim()
  if (!words) throw new HttpError('validation', undefined, { fields: { request: 'empty' } })
  // (after the checks above: someone who may not edit gets 404 or 403 first, never a 429)
  const hit = editLimitHit(ctx.db, userId, id)
  if (hit) throw new HttpError('rate_limited', undefined, { retryAfter: hit.retryAfter, params: { limit: hit.limit } })
  settleDoc(ctx, id)
  const waiting = activeEdits(ctx.db, id).filter((r) => r.status === 'queued').length
  // a person's restore being saved, or a person typing in the edit mode, holds the lock like a running edit: the queue's
  // room is the same then
  const running = activeEdits(ctx.db, id).some((r) => r.status === 'running') || restoringNow(id) || heldNow(id)
  if (running && waiting >= ARTIFACT_EDIT.queueMax) throw new HttpError('conflict', undefined, { params: { reason: 'queue_full' } })
  const rt = getChatRuntime(ctx)
  if (!aiAnswersFor(ctx, rt, ctx.files.principal(userId), locale)) throw new HttpError('conflict', undefined, { params: { reason: 'no_ai' } })
  const row = queueEdit(ctx, id, userId, words, comment)
  const after = activeEdits(ctx.db, id)
  const pos = row.status === 'queued' ? after.filter((r) => r.status === 'queued').findIndex((r) => r.id === row.id) + 1 : null
  const now = after.find((r) => r.id === row.id) ?? row
  return { edit: editView(ctx, now, userId, pos && pos > 0 ? pos : null) }
}

// ---------------------------------------------------------------- direct text editing (phase 2)

/** May `userId` type into the document `id` now: open it (also through a grant), not a guest, write by the folder rules
 * or an edit grant (403 read_only otherwise: the same rule as the request box), a document of a template on this
 * server, its file the app's own (not changed outside). A confidential document may be edited: no AI and no request
 * words are involved, and the version stays in its own file. */
function docEditorOf(ctx: AppContext, userId: string, id: string): { c: ToolCtx; o: Opened } {
  const { c, o } = open(ctx, userId, id)
  if (c.user.role === 'guest') throw new HttpError('forbidden', undefined, { params: { reason: 'guest' } })
  if (!o.writer && (o.via === 'grant' || !canWrite(ctx, c, o.doc.path))) throw new HttpError('forbidden', undefined, { params: { reason: 'read_only' } })
  if (o.file.kind !== 'document') throw new HttpError('conflict', undefined, { params: { reason: 'not_document' } })
  if (!resolveTemplate(ctx.db, o.doc.template_id, o.doc.template_version)?.print) throw new HttpError('conflict', undefined, { params: { reason: 'no_template' } })
  if (o.outside) throw new HttpError('conflict', undefined, { params: { reason: 'outside' } })
  return { c, o }
}

/** GET /api/artifact-docs/:id/text: the newest version's text fields (direct-edit.ts textFields). */
export function artifactDocText(ctx: AppContext, userId: string, id: string): ArtifactDocText {
  const { o } = docEditorOf(ctx, userId, id)
  settleDoc(ctx, id)
  return { version: o.latest, blocks: textFields(o.file.content as DocumentContent), aiRunning: aiEditRunning(ctx.db, id) }
}

/** POST /api/artifact-docs/:id/text/hold: take or renew the caller's hold (edit-session.ts holdDoc). */
export function holdArtifactDocText(ctx: AppContext, userId: string, id: string): ArtifactDocTextHold {
  const { o } = docEditorOf(ctx, userId, id)
  settleDoc(ctx, id)
  const h = holdDoc(ctx, id, userId)
  return { held: !!h, until: h ? new Date(h.until).toISOString() : null, latest: o.latest, aiRunning: aiEditRunning(ctx.db, id) }
}

/** DELETE /api/artifact-docs/:id/text/hold: the caller's hold ends (only theirs). Anyone who opens it may call it; it
 * changes nothing for someone who holds nothing. */
export function releaseArtifactDocText(ctx: AppContext, userId: string, id: string): void {
  open(ctx, userId, id)
  releaseHold(ctx, id, userId)
}

/** PUT /api/artifact-docs/:id/text: the typed fields saved as a new version (see direct-edit.ts). `base` is the version
 * the fields were read from: another version since then is 409 stale (nothing saved; the person copies their text). */
export async function saveArtifactDocText(ctx: AppContext, userId: string, id: string, base: number, fields: readonly { path: string; value: string }[]): Promise<ArtifactDocTextSave> {
  docEditorOf(ctx, userId, id)
  // (after the checks above: someone who may not edit gets 404 or 403 first, never a 429)
  const wait = directTry(userId)
  if (wait) throw new HttpError('rate_limited', undefined, { retryAfter: wait, params: { limit: 'tries' } })
  const hit = directSaveLimit(ctx.db, userId, id)
  if (hit) throw new HttpError('rate_limited', undefined, { retryAfter: hit.retryAfter, params: { limit: hit.limit } })
  if (new Set(fields.map((f) => f.path)).size !== fields.length) throw new HttpError('validation', undefined, { fields: { fields: 'duplicate' } })
  const busy = () => new HttpError('conflict', undefined, { params: { reason: 'busy' } })
  let r: ArtifactDocTextSave
  try {
    r = await withDirectSaveLock(ctx, id, busy, async () => {
      // read again under the lock: a version saved since the person's read is theirs to see first
      const { c, o } = docEditorOf(ctx, userId, id)
      if (base !== o.latest) throw new HttpError('conflict', undefined, { params: { reason: 'stale', latest: o.latest } })
      const t = resolveTemplate(ctx.db, o.doc.template_id, o.doc.template_version)!
      let next
      try { next = applyTextEdits(o.file.content as DocumentContent, fields) } catch (e) {
        if (e instanceof ToolError && e.code === 'bad_field') throw new HttpError('bad_request', undefined, { params: { reason: 'bad_field' } })
        throw e
      }
      // a document has no pictures (grounding then checks nothing); any it ever had would fail closed here
      // the server's marks (a stand-in chart's `hidden`) are never taken from what a person sends
      const checked = await validateArtifact(t, stripServerMarks(next), { canRead: () => false })
      if (!checked.ok) return { saved: false as const, problems: checked.problems.slice(0, 200).map(problemOf) }
      const v = saveVersion(ctx, c, id, { base, content: checked.content, grants: true, direct: true })
      return { saved: true as const, version: v.version }
    })
  } catch (e) { throw httpOf(e) }
  if (r.saved) {
    // saved: the edit mode ends, so does the hold (waiting AI edits now run, on this version)
    releaseHold(ctx, id, userId)
    audit(ctx.db, { actor: userId, action: 'artifact.direct_edit', target: `artifact:${id}`, detail: { version: r.version, fields: fields.length } })
  }
  return r
}

// ---------------------------------------------------------------- 템플릿으로 저장 (team templates, phase 2)

/** saves as a template a person may make in a minute */
export const TEAM_TEMPLATE_SAVES_PER_MINUTE = 20
const templateSaves = new Map<string, number[]>()
/** Tests only: forget the save counts. */
export const resetTeamTemplateSaves = () => templateSaves.clear()

/** POST /api/artifact-docs/:id/template: the newest version's content of an artifact the caller may edit becomes a team template (team-templates.ts saveTeamTemplate). Who: edit on it as for an AI edit (editorOf: 404 for
 * someone who cannot open it, 403 read_only or guest, 409 artifact_confidential); 409 page, outside, no_template.
 * `manager`: an owner or admin past their step-up (auth/mfa.ts canManage) publishes; anyone else proposes a draft. */
export function saveArtifactDocTemplate(ctx: AppContext, userId: string, id: string, body: { name: string; description?: string; replace?: string }, manager: boolean): { template: { id: string; status: 'draft' | 'published'; version: number; placeholders: number } } {
  const e = editorOf(ctx, userId, id)
  if (e === 'guest') throw new HttpError('forbidden', undefined, { params: { reason: 'guest' } })
  if (e === 'read_only') throw new HttpError('forbidden', undefined, { params: { reason: 'read_only' } })
  if (e === 'confidential') throw new HttpError('conflict', undefined, { params: { reason: 'artifact_confidential' } })
  const { o } = e
  if (o.doc.kind === 'page') throw new HttpError('conflict', undefined, { params: { reason: 'page' } })
  if (o.outside) throw new HttpError('conflict', undefined, { params: { reason: 'outside' } })
  // the built-in template it is drawn by: an artifact made from a team template is saved on that template's base
  const t = resolveTemplate(ctx.db, o.doc.template_id, o.doc.template_version)
  const base = t ? resolveTemplate(ctx.db, baseIdOf(ctx, o.doc.template_id)) : null
  if (!t || !base) throw new HttpError('conflict', undefined, { params: { reason: 'no_template' } })
  // (after the checks above: someone who may not save gets 404 or 403 first, never a 429)
  const at = Date.now()
  const recent = (templateSaves.get(userId) ?? []).filter((x) => at - x < 60_000)
  if (recent.length >= TEAM_TEMPLATE_SAVES_PER_MINUTE) throw new HttpError('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((60_000 - (at - recent[0]!)) / 1000)) })
  recent.push(at)
  templateSaves.set(userId, recent)
  if (templateSaves.size > 10_000) for (const [k, ts] of templateSaves) if (!ts.some((x) => at - x < 60_000)) templateSaves.delete(k)
  const saved = saveTeamTemplate(ctx, { userId, manager, base, content: o.file.content, name: body.name, description: body.description, replace: body.replace, docId: id })
  return { template: saved }
}
/** the built-in template an artifact's template is drawn by: itself, or a team template's base */
function baseIdOf(ctx: AppContext, templateId: string): string {
  if (!isTeamTemplateId(templateId)) return templateId
  return teamRow(ctx.db, templateId)?.base_id ?? templateId
}

/** GET /api/admin/artifact-templates/:id/preview (the route is the admins'): the newest version's sample drawn by its
 * base template, as the viewer draws an artifact's pages, with its pictures looked at again (displaySample); and the
 * artifact it was saved from when this admin can open it themselves (openDoc: the folder rules or a grant). */
export function previewTeamTemplate(ctx: AppContext, userId: string, id: string, lang: Locale): AdminTeamTemplatePreview {
  const row = teamRow(ctx.db, id)
  if (!row || row.deleted_at) throw new HttpError('not_found')
  const t = resolveTemplate(ctx.db, id)
  const ver = teamVersion(ctx.db, id)
  if (!t || !ver) throw new HttpError('conflict', undefined, { params: { reason: 'no_template' } })
  const content = displaySample(ctx, t, ver.sample)
  let sourceDocId: string | null = null
  if (ver.source_doc_id) { try { openDoc(ctx, ctxOf(ctx, userId), ver.source_doc_id, undefined, { grants: true }); sourceDocId = ver.source_doc_id } catch {} }
  const title = row.name
  // Admin › Brand › Templates is the team's: drawn with the team's kit (a project's own kit applies in that project)
  const tokens = tokensOf(resolveProjectBrand(ctx, null))
  if (t.engine && t.kind === 'slides') {
    const out = t.engine.layout(content as SlidesContent, tokens ? { tokens } : undefined)
    return { version: row.version, layout: 'fit', pages: out.slides.map((s) => ({ label: s.label, html: pageHtml(s, { fontCss: DECK_FONT_CSS, lang, title, ...(out.font ? { font: out.font } : {}) }) })), sourceDocId }
  }
  if (t.print) return { version: row.version, layout: 'scroll', pages: [{ label: title, html: t.print.html(content, { ...(tokens ? { tokens } : {}), lang, title, fontCss: DECK_FONT_CSS }) }], sourceDocId }
  return { version: row.version, layout: t.kind === 'slides' ? 'fit' : 'scroll', pages: [], sourceDocId }
}
