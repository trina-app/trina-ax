// Comments on artifacts (docs/design/artifacts.md §11 Phase 2; decision docs/decisions/20261214-artifacts-comments.md;
// migration 376; routes/artifact-comments.ts; contract shared/src/api/artifact-comments.ts).
//   who reads and posts   anyone the viewer's open lets in (http.ts open: openDoc with the artifact's shares, so view
//                         or edit, a guest by the folder rules only). Everyone else: the 404 a missing artifact gets,
//                         before anything about a comment is looked up
//   anchor                the version it was made on, a page (slide) index and optionally one block: a content path of
//                         that version (blocksOf), checked against that version's content
//   resolve / reopen      its author or an editor (the meta's canEdit rule: an edit grant or a folder-rules writer)
//   delete                its author; its mention notices go with it
//   mentions              kept only for a person the artifact opens for at send time (openDoc as them). A team person it
//                         does not open for refuses the whole comment (409 mention_no_access with their ids): a mention
//                         never shares the artifact or names it to them. Unknown, removed or the poster's own ids drop
//   apply ("AI에게 반영")  an editor turns a comment into their own request in the request box, once (a done one is
//                         refused, 409 already_done; a failed one may be tried again): http.ts
//                         startArtifactDocEdit, so the lock, the queue, the limits and the edit session's scope (§6.4:
//                         the editor's rights only) are the request box's. A viewer is refused there (403 read_only)
//   the AI                artifact_doc never reads comments (tool.ts): a comment reaches the AI only as an editor's
//                         applied request, which they chose to send
// Purge and an account's forgotten folder delete the rows (file-life.ts); trash hides them (openDoc refuses a trashed
// artifact); a move keeps them (they hang on the artifact's id).
import { ARTIFACT_COMMENTS_OPEN_PER_PERSON, ARTIFACT_COMMENTS_PER_DOC, ARTIFACT_COMMENTS_PER_MINUTE, ARTIFACT_COMMENT_MAX, ARTIFACT_COMMENT_MENTIONS_MAX, ARTIFACT_EDIT_REQUEST_MAX, type ArtifactComment, type ArtifactCommentBlock, type ArtifactCommentPerson, type ArtifactComments, type ArtifactDocEdit, type Locale } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { newId } from '../db'
import { TurnFiles, type ToolCtx } from '../files/service'
import { HttpError } from '../http/errors'
import { notificationsOf } from '../notifications/service'
import { authorize } from '../policy/authorize'
import type { Principal } from '../policy/access'
import { canWrite, open, startArtifactDocEdit } from './http'
import type { ArtifactContent, DashboardContent, DocumentContent, SlidesContent } from './model'
import { docRow, grantOf, openDoc, type DocRow, type Opened } from './store'
import { editRow } from './edit-session'
import { standInAll } from './sheet-bind'
import { resolveTemplate } from './team-templates'
import { audit } from '../admin/audit'

interface CommentRow {
  id: string; doc_id: string; version: number; page: number | null; slot: string | null; slot_label: string | null
  author_id: string; body: string; mentions: string; resolved_at: string | null; resolved_by: string | null
  edit_id: string | null; created_at: string
}

const commentRow = (ctx: AppContext, docId: string, commentId: string) =>
  ctx.db.query('SELECT * FROM artifact_comments WHERE id = ? AND doc_id = ?').get(commentId, docId) as CommentRow | null

/** The caller may change the artifact (the meta's canEdit): an edit grant, or the folder rules' write. Never a guest. */
function isEditor(ctx: AppContext, c: ToolCtx, o: Opened): boolean {
  if (c.user.role === 'guest') return false
  return !!o.writer || (o.via === 'rules' && canWrite(ctx, c, o.doc.path))
}

// ---------------------------------------------------------------- blocks: what a comment may anchor to

/** At most this many characters of a block's words in its label */
const LABEL_WORDS = 48
/** The first words of a block's value: the first string inside it, never a picture's path. */
function firstWords(v: unknown, depth = 0): string | null {
  if (depth > 4 || v === null || v === undefined) return null
  if (typeof v === 'string') return v.trim() || null
  if (typeof v === 'number') return String(v)
  if (Array.isArray(v)) { for (const x of v) { const w = firstWords(x, depth + 1); if (w) return w } return null }
  if (typeof v === 'object') {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      // a picture's Drive path (an owner's folder through a share) and a block's type are never words
      if (k === 'path' || k === 'src' || k === 't') continue
      const w = firstWords(x, depth + 1)
      if (w) return w
    }
  }
  return null
}
const label = (name: string, v: unknown) => {
  const w = firstWords(v)
  const cut = w ? Array.from(w.replace(/\s+/g, ' ')).slice(0, LABEL_WORDS).join('') : ''
  return cut ? `${name} · ${cut}${w && Array.from(w).length > LABEL_WORDS ? '…' : ''}` : name
}

/** What people see of a stored label ("<field> · <first words>", or the field alone): the block's own words, never its
 * field name (QA 12-14: "title · 지난주 요약"); null when the block has no words (the app shows a plain "Block"). The
 * field is an identifier with no " · " in it, so the words are everything after the first one; rows saved before
 * this change read the same way. */
export function shownLabel(stored: string | null): string | null {
  if (!stored) return null
  const i = stored.indexOf(' · ')
  return i < 0 ? null : stored.slice(i + 3) || null
}

/** The blocks of a version a comment may anchor to, with their labels as people see them (shownLabel; "" when a block
 * has no words) */
export const shownBlocks = (kind: string, content: ArtifactContent): ArtifactCommentBlock[] =>
  blocksOf(kind, content).map((b) => ({ ...b, label: shownLabel(b.label) ?? '' }))

/** The blocks of a version a comment may anchor to: each slide's slots, a document's blocks, a dashboard's tiles (one
 * page, 0), each with its stored label ("<field> · <first words>": kept with a comment, shown through shownLabel). A
 * free-form page has none. */
export function blocksOf(kind: string, content: ArtifactContent): ArtifactCommentBlock[] {
  const out: ArtifactCommentBlock[] = []
  if (kind === 'slides') {
    const s = content as SlidesContent
    s.slides?.forEach((sl, i) => { for (const [k, v] of Object.entries(sl.slots ?? {})) if (v !== undefined && v !== null) out.push({ page: i, slot: `slides/${i}/slots/${k}`, label: label(k, v) }) })
  } else if (kind === 'document') {
    const d = content as DocumentContent
    d.blocks?.forEach((b, i) => { if (b.t !== 'pagebreak') out.push({ page: 0, slot: `blocks/${i}`, label: label(b.t, b) }) })
  } else if (kind === 'dashboard') {
    const d = content as DashboardContent
    d.tiles?.forEach((tl, i) => out.push({ page: 0, slot: `tiles/${i}`, label: label(tl.layout, tl.slots) }))
  }
  return out
}
/** A version's content for its comment blocks: a dashboard's bound slots as their stand-ins (sheet-bind.ts standInAll),
 * whoever reads it now. A block's label is kept with its comment and outlives today's readers (the dashboard may move
 * to a wider folder, or be shared, later), so it never carries a sheet's values (a KPI written value first would
 * otherwise be labelled by its number). */
function shownContent(ctx: AppContext, o: Opened): ArtifactContent {
  if (o.file.kind !== 'dashboard') return o.file.content
  const t = resolveTemplate(ctx.db, o.doc.template_id, o.doc.template_version)
  return t ? standInAll(t, o.file.content) : o.file.content
}
/** How many pages a version has for an anchor: its slides, else one. */
const pagesOf = (kind: string, content: ArtifactContent) => (kind === 'slides' ? (content as SlidesContent).slides?.length ?? 0 : 1)

// ---------------------------------------------------------------- reading

const names = (ctx: AppContext) => {
  const seen = new Map<string, string | null>()
  return (uid: string | null): { id: string; name: string } | null => {
    if (!uid) return null
    if (!seen.has(uid)) seen.set(uid, (ctx.db.query('SELECT name FROM users WHERE id = ? AND deleted_at IS NULL').get(uid) as { name: string } | null)?.name ?? null)
    const n = seen.get(uid)
    return n ? { id: uid, name: n } : null
  }
}

/** Who may tidy up any comment: an editor, or the artifact's creator (review of #1486: a viewer must not be able to fill
 * the artifact's comments for good). */
const moderates = (o: Opened, userId: string, editor: boolean) => editor || o.doc.created_by === userId

function view(ctx: AppContext, r: CommentRow, userId: string, editor: boolean, nameOf: ReturnType<typeof names>, moderator = editor): ArtifactComment {
  let ids: string[] = []
  try { const j = JSON.parse(r.mentions); if (Array.isArray(j)) ids = j.filter((x): x is string => typeof x === 'string') } catch {}
  const e = r.edit_id ? editRow(ctx.db, r.edit_id) : null
  const mine = r.author_id === userId
  return {
    id: r.id, version: r.version, page: r.page, slot: r.slot, slotLabel: shownLabel(r.slot_label),
    author: nameOf(r.author_id),
    body: r.body,
    mentions: ids.map((id) => nameOf(id)).filter((x): x is { id: string; name: string } => !!x),
    resolved: r.resolved_at ? { by: nameOf(r.resolved_by), at: r.resolved_at } : null,
    applied: e ? { editId: e.id, status: e.status, version: e.result_version } : null,
    mine,
    canResolve: mine || editor,
    canDelete: mine || moderator,
    createdAt: r.created_at,
  }
}

/** GET /api/artifact-docs/:id/comments: every comment of the artifact, oldest first, and the blocks of `version` (the
 * newest by default). Reading them reads the caller's mention notices of this artifact. */
export function listComments(ctx: AppContext, userId: string, id: string, version?: number): ArtifactComments {
  // a version no longer kept (the team's version rules removed its bytes) still lists the comments, with no blocks to
  // anchor a new one to; anything else (not readable, a version past the newest) answers as the artifact does
  let opened: ReturnType<typeof open>
  let kept = true
  try { opened = open(ctx, userId, id, version) } catch (e) {
    if (!(version && e instanceof HttpError && e.code === 'not_found' && e.extra.params?.reason === 'version_gone')) throw e
    opened = open(ctx, userId, id)
    kept = false
  }
  const { c, o } = opened
  const editor = isEditor(ctx, c, o)
  const moderator = moderates(o, userId, editor)
  const nameOf = names(ctx)
  const rows = ctx.db.query('SELECT * FROM artifact_comments WHERE doc_id = ? ORDER BY created_at, rowid').all(id) as CommentRow[]
  try { notificationsOf(ctx).artifactCommentsSeen(userId, id) } catch {}
  return {
    items: rows.map((r) => view(ctx, r, userId, editor, nameOf, moderator)),
    canApply: editor && !o.outside && !o.doc.confidential,
    blocks: kept ? shownBlocks(o.file.kind, shownContent(ctx, o)) : [],
  }
}

// ---------------------------------------------------------------- posting

const posts = new Map<string, number[]>()
/** Tests only: forget the posting counts. */
export const resetArtifactCommentLimits = () => posts.clear()

/** May `userId` open the artifact now, by the viewer's rule (openDoc with its shares, as them)? */
function opensFor(ctx: AppContext, userId: string, id: string): boolean {
  try { openDoc(ctx, { user: ctx.files.principal(userId), turnId: null, files: new TurnFiles() }, id, undefined, { grants: true }); return true } catch { return false }
}

/** What a comment may not hold (review of #1486), the set shared plainLabel strips: control characters but the line
 * break, format characters (direction overrides and isolates, zero-width ones; the zero-width joiner of emoji stays),
 * and the line and paragraph separators. A comment with any is refused (400 bad_chars), never silently changed. */
const BAD_CHARS = /(?!\n)\p{Cc}|(?!\u200d)\p{Cf}|[\u2028\u2029]/u
const BAD_CHARS_ALL = new RegExp(BAD_CHARS.source, 'gu')
/** the same characters taken out (an older row's words, before they go to the AI) */
export const withoutBadChars = (s: string) => s.replace(BAD_CHARS_ALL, '')

export interface PostInput { body: string; version: number; page?: number | null; slot?: string | null; mentions?: string[] }
/** POST /api/artifact-docs/:id/comments */
export function postComment(ctx: AppContext, userId: string, id: string, input: PostInput): { comment: ArtifactComment } {
  // the version the comment is made on, opened as the caller: a version past the newest is a 404, one no longer kept
  // 404 version_gone (http.ts open)
  const { c, o } = open(ctx, userId, id, input.version)
  const body = input.body.toWellFormed().replace(/\r\n?/g, '\n').trim()
  if (!body) throw new HttpError('validation', undefined, { fields: { body: 'empty' } })
  if (BAD_CHARS.test(body)) throw new HttpError('validation', undefined, { fields: { body: 'bad_chars' } })
  if (Array.from(body).length > ARTIFACT_COMMENT_MAX) throw new HttpError('validation', undefined, { fields: { body: 'too_long' } })
  // the anchor, checked against that version's content
  const page = input.page ?? null
  const slot = input.slot ?? null
  if (page !== null && page >= pagesOf(o.file.kind, o.file.content)) throw new HttpError('validation', undefined, { fields: { page: 'no_such_page' } })
  let slotLabel: string | null = null
  if (slot !== null) {
    const b = page === null ? undefined : blocksOf(o.file.kind, shownContent(ctx, o)).find((x) => x.slot === slot && x.page === page)
    if (!b) throw new HttpError('validation', undefined, { fields: { slot: 'no_such_block' } })
    slotLabel = b.label
  }
  // mentions: each person once, never the poster; ids of no active person drop (as rooms' validMentions). A person on
  // the team the artifact does not open for refuses the comment: nothing is saved and nobody is told anything
  const wanted = [...new Set(input.mentions ?? [])].filter((m) => m !== userId).slice(0, ARTIFACT_COMMENT_MENTIONS_MAX)
  const active = wanted.filter((m) => !!ctx.db.query("SELECT 1 FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL").get(m))
  const blocked = active.filter((m) => !opensFor(ctx, m, id))
  if (c.user.role === 'guest') {
    // a guest is offered only the people it opens for: any other id (a non-reader, an unknown or inactive one) gets one
    // refusal that names nobody, so a guest learns nothing about the team's people from it (review of #1486)
    if (blocked.length || active.length < wanted.length) throw new HttpError('conflict', undefined, { params: { reason: 'mention_no_access' } })
  } else if (blocked.length) throw new HttpError('conflict', undefined, { params: { reason: 'mention_no_access', people: blocked.join(',') } })
  const n = (ctx.db.query('SELECT COUNT(*) n FROM artifact_comments WHERE doc_id = ?').get(id) as { n: number }).n
  if (n >= ARTIFACT_COMMENTS_PER_DOC) throw new HttpError('conflict', undefined, { params: { reason: 'comments_full' } })
  // one person's open comments on one artifact (an editor or its creator may delete any, so the cap above never sticks)
  const mineOpen = (ctx.db.query('SELECT COUNT(*) n FROM artifact_comments WHERE doc_id = ? AND author_id = ? AND resolved_at IS NULL').get(id, userId) as { n: number }).n
  if (mineOpen >= ARTIFACT_COMMENTS_OPEN_PER_PERSON) throw new HttpError('conflict', undefined, { params: { reason: 'too_many_open' } })
  // (after the checks above: someone who may not comment gets 404 first, never a 429)
  const at = Date.now()
  const recent = (posts.get(userId) ?? []).filter((x) => at - x < 60_000)
  if (recent.length >= ARTIFACT_COMMENTS_PER_MINUTE) throw new HttpError('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((60_000 - (at - recent[0]!)) / 1000)) })
  recent.push(at)
  posts.set(userId, recent)
  if (posts.size > 10_000) for (const [k, ts] of posts) if (!ts.some((x) => at - x < 60_000)) posts.delete(k)
  const cid = newId()
  ctx.db.query('INSERT INTO artifact_comments (id, doc_id, version, page, slot, slot_label, author_id, body, mentions, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(cid, id, o.version, page, slot, slotLabel, userId, body, JSON.stringify(active), new Date(at).toISOString())
  const told = notificationsOf(ctx)
  for (const m of active) { try { told.artifactCommentMention(m, cid, id) } catch (e) { ctx.log.warn('artifact comment notice failed', { err: e }) } }
  const editor = isEditor(ctx, c, o)
  return { comment: view(ctx, commentRow(ctx, id, cid)!, userId, editor, names(ctx), moderates(o, userId, editor)) }
}

// ---------------------------------------------------------------- resolve, delete

export function resolveComment(ctx: AppContext, userId: string, id: string, commentId: string, resolved: boolean): { comment: ArtifactComment } {
  const { c, o } = open(ctx, userId, id)
  const r = commentRow(ctx, id, commentId)
  if (!r) throw new HttpError('not_found')
  const editor = isEditor(ctx, c, o)
  if (r.author_id !== userId && !editor) throw new HttpError('forbidden', undefined, { params: { reason: 'not_author' } })
  if (resolved) ctx.db.query('UPDATE artifact_comments SET resolved_at = COALESCE(resolved_at, ?), resolved_by = COALESCE(resolved_by, ?) WHERE id = ?').run(new Date().toISOString(), userId, commentId)
  else ctx.db.query('UPDATE artifact_comments SET resolved_at = NULL, resolved_by = NULL WHERE id = ?').run(commentId)
  return { comment: view(ctx, commentRow(ctx, id, commentId)!, userId, editor, names(ctx), moderates(o, userId, editor)) }
}

/** DELETE: its author, or an editor or the artifact's creator (who tidy up any comment; such a delete is audited with
 * ids only, as a moderator's delete of a thread reply is). */
export function deleteComment(ctx: AppContext, userId: string, id: string, commentId: string): { ok: true } {
  const { c, o } = open(ctx, userId, id)
  const r = commentRow(ctx, id, commentId)
  if (!r) throw new HttpError('not_found')
  const mine = r.author_id === userId
  if (!mine && !moderates(o, userId, isEditor(ctx, c, o))) throw new HttpError('forbidden', undefined, { params: { reason: 'not_author' } })
  ctx.db.transaction(() => {
    ctx.db.query("DELETE FROM artifact_comment_notices WHERE event_type = 'artifact.comment_mention' AND source_id = ?").run(commentId)
    ctx.db.query('DELETE FROM artifact_comments WHERE id = ?').run(commentId)
  })()
  if (!mine) audit(ctx.db, { actor: userId, action: 'artifact.comment_delete', target: `artifact:${id}`, detail: { comment: commentId, author: r.author_id } })
  return { ok: true }
}

// ---------------------------------------------------------------- apply with the AI

/** The request an applied comment becomes: whose comment it is, where it points and that the editor chose to send it,
 * then its words between "---" lines (another person's suggestion, never the editor's own words: the edit session's
 * instructions say so too, artifacts/edit-session.ts), within the request box's limit. Plain English for the AI. */
export function applyRequest(kind: string, r: Pick<CommentRow, 'page' | 'slot' | 'version' | 'body'>, latest: number, who: { author: string | null; editor: string | null }): string {
  const where = r.page === null ? 'the whole artifact' : kind === 'slides' ? `slide ${r.page + 1}` : 'the page'
  const head = `${who.author ?? 'Someone'} left this comment on ${where}${r.slot ? `, block ${r.slot}` : ''}${r.version < latest ? ` (made on version ${r.version}; apply it to the newest)` : ''}. ${who.editor ?? 'The person'} read it and chose to send it as their change request. The comment, as written:`
  const tail = '\n---'
  const room = ARTIFACT_EDIT_REQUEST_MAX - Array.from(`${head}\n---\n${tail}`).length
  const words = Array.from(withoutBadChars(r.body).replace(/^---$/gm, '- - -'))
  const body = words.length <= room ? words.join('') : words.slice(0, Math.max(0, room - 1)).join('') + '…'
  return `${head}\n---\n${body}${tail}`
}

/** POST /api/artifact-docs/:id/comments/:commentId/apply */
export function applyComment(ctx: AppContext, userId: string, id: string, commentId: string, locale: Locale): { comment: ArtifactComment; edit: ArtifactDocEdit } {
  const { c, o } = open(ctx, userId, id)
  const r = commentRow(ctx, id, commentId)
  if (!r) throw new HttpError('not_found')
  // a viewer or a guest: the request box's own refusal first (403 read_only / guest), never a hint about the queue
  if (!isEditor(ctx, c, o)) throw new HttpError('forbidden', undefined, { params: { reason: c.user.role === 'guest' ? 'guest' : 'read_only' } })
  const prev = r.edit_id ? editRow(ctx.db, r.edit_id) : null
  if (prev && (prev.status === 'queued' || prev.status === 'running')) throw new HttpError('conflict', undefined, { params: { reason: 'already_applied' } })
  // done once: never again (QA 12-14: the button stayed on "v2에 반영됨"); a failed one may be tried again
  if (prev && prev.status === 'done') throw new HttpError('conflict', undefined, { params: { reason: 'already_done' } })
  // the request box's path: its checks (edit, confidential, outside, template), limits, queue and lock
  const nameOf = names(ctx)
  const out = startArtifactDocEdit(ctx, userId, id, applyRequest(o.file.kind, r, o.latest, { author: nameOf(r.author_id)?.name ?? null, editor: nameOf(userId)?.name ?? null }), locale, { id: r.id, by: r.author_id })
  ctx.db.query('UPDATE artifact_comments SET edit_id = ? WHERE id = ?').run(out.edit.id, commentId)
  return { comment: view(ctx, commentRow(ctx, id, commentId)!, userId, true, names(ctx)), edit: out.edit }
}

// ---------------------------------------------------------------- people a comment may mention

/** at most this many people the box lists */
const PEOPLE_MAX = 500

/** Whether the artifact opens for `p` by the viewer's rule, without reading its bytes (the list's check; a post checks
 * again with openDoc itself). */
function readsDoc(ctx: AppContext, p: Principal, doc: DocRow): boolean {
  try { const r = authorize(ctx.files.fx, ctx.files.rules(), p, doc.path, 'read'); if (r.exists && r.st!.isFile()) return true } catch {}
  try { return !!grantOf(ctx, p, doc) } catch { return false }
}

/** GET /api/artifact-docs/:id/comment-people */
export function commentPeople(ctx: AppContext, userId: string, id: string): { items: ArtifactCommentPerson[] } {
  const { c } = open(ctx, userId, id)
  const doc = docRow(ctx.db, id)!
  const guestCaller = c.user.role === 'guest'
  const rows = ctx.db.query("SELECT id, name, username FROM users WHERE id <> ? AND status = 'active' AND deleted_at IS NULL ORDER BY name, id LIMIT ?").all(userId, PEOPLE_MAX * 2) as { id: string; name: string | null; username: string | null }[]
  const items: ArtifactCommentPerson[] = []
  for (const u of rows) {
    let p: Principal
    try { p = ctx.files.principal(u.id) } catch { continue }
    const guest = p.role === 'guest'
    const canRead = readsDoc(ctx, p, doc)
    // a guest is listed only when it opens for them; a guest caller sees only the people it opens for
    if ((guest || guestCaller) && !canRead) continue
    items.push({ id: u.id, name: u.name ?? u.username ?? '', username: u.username ?? '', canRead, guest })
    if (items.length >= PEOPLE_MAX) break
  }
  return { items }
}
