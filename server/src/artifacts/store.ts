// An artifact is a Drive file (docs/design/artifacts.md §3.1, §3.2; decision
// docs/decisions/20261209-artifacts-content-model.md). Its JSON (`{ format, kind, template, brandKit, title, content }`)
// is written through the team-files write path, FileService.writeBytes, never around it: the folder rules' write check
// as the person whose turn it is, the size limits, the produced-type check, file events, and the file_versions row
// that keeps the content it replaces. artifact_docs / artifact_doc_versions (migration 370) keep what the file cannot.
//
// Where a new artifact goes (§3.1, decision 20261117-ai-save-my-files-default):
//   a person's own chat (or no chat)  users/<me>/Artifacts/
//   a project chat                    <project folder>/Artifacts/
//   a folder the person named         that folder, after the wider-audience card (ToolCtx.confirmWidening)
// Version n's bytes: the newest is the file itself; an older one is the file_versions row of this path with the hash
// that version recorded (file_versions.path follows moves, as artifact_docs.path does: team-files/service.ts).
// Reads and writes run with the caller's own rights (§6.4): a person reaches an artifact through the folder rules of
// where its file is, and, on the viewer's routes only ({ grants: true }), through its file's share (PR 7, decision
// docs/decisions/20261209-artifacts-share.md): the file's live file_shares row must open for them by a grant
// (FileShares.open: never a guest, the row pinned to the same file, its owner still editing it). The file is then read
// as its keeper (its person for a personal file, else the server), never with more than that one file; an edit grant
// (file_share_grants.edit, migration 372) writes it as the keeper too, while what the change may bring in (pictures) is
// still checked with the person's own rights (tool.ts restoreChecked).
// A folder share above the file (files/folder-shares.ts: a person's folder shared view only) opens it the same way on
// the viewer's routes (decision docs/decisions/20261211-artifacts-followups.md): FolderShares.openChild must open the
// very file for them by a grant, it is read as the folder's owner, and it never writes (folder shares are view only;
// an edit grant on the file's own share still does). A confidential artifact never opens through a folder share (L5).
import crypto from 'node:crypto'
import path from 'node:path'
import type { Database } from 'bun:sqlite'
import type { AppContext } from '../context'
import type { ToolCtx } from '../files/service'
import { readRegular } from '../files/store'
import { authorize } from '../policy/authorize'
import { loadPrincipal, SYSTEM_PRINCIPAL, type Principal } from '../policy/access'
import { fileSharesOf, REACHES } from '../files/shares'
import { folderSharesOf } from '../files/folder-shares'
import { Denied, ToolError } from '../policy/errors'
import { ARTIFACTS_DIR } from '@mycel/shared'
import { confidentialChat } from '../safe-ops/confidential'
import { ARTIFACT_FORMAT, ARTIFACT_MAX_BYTES, ARTIFACT_REQUEST_MAX, ArtifactFileShape, KIND_EXT, type ArtifactContent, type ArtifactFile, type ArtifactTemplate } from './model'
import { PAGE_ROW_KIND, rowKind } from './page'

export interface DocRow {
  id: string; path: string; ino: number | null; dev: number | null; birth_ms: number | null
  kind: ArtifactFile['kind']; template_id: string; template_version: number
  created_by: string; source_chat_id: string | null; confidential: number
  share_id: string | null; thumb_version: number | null; state: 'live' | 'trashed' | 'dead'; trash_id: string | null
  created_at: string; updated_at: string
  /** migration 374: the chat page (`<chat id>/<key>`) a free-form artifact was saved from (Drive에 저장) */
  source_artifact?: string | null
}
export type RequestScope = 'asker' | 'creator' | 'all'
export interface VersionRow { doc_id: string; version: number; sha256: string; size: number; asked_by: string | null; request: string | null; restored_from: number | null; turn_id: string | null; created_at: string; /** migration 371: who may read `request` (requestVisible); null: the asker only */ request_scope?: RequestScope | null; /** migration 378: 1 when a person typed it in the viewer's edit mode (direct-edit.ts) */ direct?: number; /** migration 376: the author of the comment an editor applied with the AI */ comment_by?: string | null }

/** The folder for new artifacts, under My files or a project folder (a plain folder people may rename or move); shown
 * in the person's words (shared/src/folder-labels.ts ARTIFACTS_LABEL). */
export const ARTIFACTS_FOLDER = ARTIFACTS_DIR
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex')
const now = () => new Date().toISOString()
/** a link id like file_shares.id: 16 random bytes, base64url */
const newDocId = () => crypto.randomBytes(16).toString('base64url')

/** A row as the code reads it: a free-form page's row is stored as kind 'document' with template 'page' (page.ts). */
export const asDocRow = (r: DocRow | null): DocRow | null => (r ? { ...r, kind: rowKind(r) } : null)
export const docRow = (db: Database, id: string) => asDocRow(db.query('SELECT * FROM artifact_docs WHERE id = ?').get(id) as DocRow | null)
export const versionsOf = (db: Database, id: string) => db.query('SELECT * FROM artifact_doc_versions WHERE doc_id = ? ORDER BY version').all(id) as VersionRow[]
export const latestOf = (db: Database, id: string) => db.query('SELECT * FROM artifact_doc_versions WHERE doc_id = ? ORDER BY version DESC LIMIT 1').get(id) as VersionRow | null

/** Characters that never belong in a name: control characters, the direction marks and overrides (an RLO would show
 * "report\u202Eexe.tslides" as another extension, U+061C is Arabic's), the zero-width ones, the line and paragraph
 * separators and the byte-order mark. */
const NAME_JUNK = /[\u0000-\u001f\u007f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g
/** The first `n` characters by code point: never half of an emoji (a lone surrogate makes encodeURIComponent throw). */
export const codePoints = (s: string, n: number) => Array.from(s.toWellFormed()).slice(0, n).join('')
/** Windows' reserved device names: "CON.pptx" cannot be saved there under any extension */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** A file name from the title: no path or reserved characters, no control, direction or zero-width characters, at most 80
 * characters (code points), no leading dots, no trailing dot or space, and never a Windows device name. */
export function fileTitle(title: string): string {
  const cut = codePoints(title.toWellFormed().replace(NAME_JUNK, ' ').replace(/[/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim(), 80)
  const t = cut.replace(/^[.\s]+/, '').replace(/[.\s]+$/, '').trim()
  if (!t) return 'Artifact'
  return RESERVED.test(t.split('.')[0]!.trim()) ? `_${t}` : t
}

/** The folder a new artifact goes to (see the header). Throws when the person may not write there. */
export async function placeFolder(ctx: AppContext, c: ToolCtx, chatId: string | null, place?: string): Promise<string> {
  const own = `users/${c.user.id}`
  let folder: string
  if (place) folder = place.replace(/^\/+|\/+$/g, '')
  else {
    const p = chatId ? ctx.db.query('SELECT p.folder_path FROM chats c JOIN projects p ON p.id = c.project_id WHERE c.id = ? AND p.trashed_with IS NULL').get(chatId) as { folder_path: string } | null : null
    folder = `${p ? p.folder_path : own}/${ARTIFACTS_FOLDER}`
  }
  // the folder rules decide, as for any write (a guest: only their own places; another person's folder: no)
  const r = authorize(ctx.files.fx, ctx.files.rules(), c.user, folder, 'write', { mustExist: false, createDirs: true })
  if (r.exists && !r.st!.isDirectory()) throw new ToolError(`'${r.rel}' is a file, not a folder`, 'not_folder')
  const isOwn = r.rel === own || r.rel.startsWith(own + '/')
  // the wider-audience card, as save_url and make_file: more people can read the target than this chat's material
  if (!c.confirmWidening && !isOwn && place) throw new ToolError('outside a chat an artifact can only be saved in your own folder (users/<you>/)')
  const refusal = isOwn ? null : await c.confirmWidening?.(`${r.rel}/x${KIND_EXT.slides}`, [])
  if (refusal) throw new ToolError(refusal)
  return r.rel
}

/** A free name in `folder`: "<title>.<ext>", then "<title> (2).<ext>" … A name is free when no file is there and no
 * live or trashed artifact row holds it (a trashed file's row comes back with it: artifacts/file-life.ts). */
function freeName(ctx: AppContext, c: ToolCtx, folder: string, title: string, ext: string): string {
  const base = fileTitle(title)
  const held = (rel: string) => !!ctx.db.query(`SELECT 1 FROM artifact_docs WHERE state IN ('live', 'trashed') AND ${ctx.files.fx.caseInsensitive ? 'lower(path) = lower(?)' : 'path = ?'}`).get(rel)
  for (let n = 1; n <= 200; n++) {
    const rel = `${folder}/${base}${n > 1 ? ` (${n})` : ''}${ext}`
    const r = authorize(ctx.files.fx, ctx.files.rules(), c.user, rel, 'write', { mustExist: false, createDirs: true })
    if (!r.exists && !held(r.rel)) return r.rel
  }
  throw new ToolError(`too many artifacts named "${base}" in ${folder}: pick another title`)
}

/** A file's birth time in ms, or null where the file system keeps none (it then reads as 0 or the epoch). */
export const birthOf = (st: { birthtimeMs?: number }) => (st.birthtimeMs && st.birthtimeMs > 0 ? Math.round(st.birthtimeMs * 1000) / 1000 : null)
/** Is the file at the path the one this row was last pinned to? Same inode and device, and the same birth time when
 * both sides know one (an inode number the file system reused after a delete has a new birth). */
export const samePin = (doc: Pick<DocRow, 'ino' | 'dev' | 'birth_ms'>, st: { ino: number; dev: number; birthtimeMs?: number }) => {
  if (Number(st.ino) !== Number(doc.ino) || Number(st.dev) !== Number(doc.dev)) return false
  const b = birthOf(st)
  return doc.birth_ms === null || b === null || Math.abs(b - doc.birth_ms) < 1
}

export const fileBytes = (f: ArtifactFile) => Buffer.from(JSON.stringify(f), 'utf8')

/** Write the file through the team-files path; `expect`: the hash of the content it replaces (null: a new file). */
function writeFile(ctx: AppContext, c: ToolCtx, rel: string, data: Buffer, expect: string | null): { rel: string; ino: number; dev: number; birth: number | null } {
  if (data.length > ARTIFACT_MAX_BYTES) throw new ToolError(`the artifact is ${data.length} bytes, at most ${ARTIFACT_MAX_BYTES}`)
  const seen = new Map<string, string>()
  if (expect) seen.set(rel, expect)
  // a file changed since it was read: refused here, before writeBytes would keep both files as a conflict copy (in a
  // shared artifact's case, a stray file in its owner's folder; review of #1323). Synchronous up to the write.
  if (expect) {
    const now = authorize(ctx.files.fx, ctx.files.rules(), c.user, rel, 'read')
    if (!now.exists || sha(readRegular(now.abs, ARTIFACT_MAX_BYTES + 1, now.st).bytes) !== expect) throw new ToolError('the file changed while it was being saved: read it again and repeat the change', 'stale')
  }
  const out = ctx.files.writeBytes(c, rel, data, seen, 'artifact_doc')
  if (out.isError) throw new ToolError(out.text)
  const r = authorize(ctx.files.fx, ctx.files.rules(), c.user, rel, 'read')
  // a change between our read and the write makes writeBytes keep both files: the artifact is then not saved
  if (sha(readRegular(r.abs, undefined, r.st).bytes) !== sha(data)) throw new ToolError('the file changed while it was being saved: read it again and repeat the change', 'stale')
  return { rel: r.rel, ino: r.st!.ino, dev: r.st!.dev, birth: birthOf(r.st!) }
}

export interface CreateInput {
  template: ArtifactTemplate; title: string; content: ArtifactContent; chatId: string | null; place?: string; request?: string
  /** a copy keeps its source's (http.ts copyArtifactDoc) */ confidential?: boolean
  /** a chat page saved to Drive (artifacts/chat-page.ts): `<chat id>/<key>` */ sourceArtifact?: string
  /** the content as it may be kept at `rel`, the new file's path (a dashboard bound to a sheet: sheet-bind.ts
   * hideNarrower, once the place is known) */ seal?: (rel: string) => ArtifactContent
}
/** A new artifact: its file (version 1) and its rows. */
export async function createDoc(ctx: AppContext, c: ToolCtx, o: CreateInput): Promise<{ doc: DocRow; version: VersionRow }> {
  const folder = await placeFolder(ctx, c, o.chatId, o.place)
  const rel = freeName(ctx, c, folder, o.title, KIND_EXT[o.template.kind])
  const content = o.seal ? o.seal(rel) : o.content
  const file: ArtifactFile = { format: ARTIFACT_FORMAT, kind: o.template.kind, template: { id: o.template.id, version: o.template.version }, brandKit: null, title: codePoints(o.title.toWellFormed().replace(NAME_JUNK, ' ').replace(/\s+/g, ' ').trim(), 120).trim() || fileTitle(o.title), content }
  const data = fileBytes(file)
  const w = writeFile(ctx, c, rel, data, null)
  const id = newDocId(), at = now()
  const confidential = o.confidential || (o.chatId ? confidentialChat(ctx.db, o.chatId) : false)
  ctx.db.transaction(() => {
    // a page's row keeps the stored kind 'document' (the kind CHECK, migration 370; page.ts)
    ctx.db.query('INSERT INTO artifact_docs (id, path, ino, dev, birth_ms, kind, template_id, template_version, created_by, source_chat_id, confidential, created_at, updated_at, source_artifact) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, w.rel, w.ino, w.dev, w.birth, file.kind === 'page' ? PAGE_ROW_KIND : file.kind, file.template.id, file.template.version, c.user.id, o.chatId, confidential ? 1 : 0, at, at, o.sourceArtifact ?? null)
    addVersion(ctx.db, id, 1, data, { askedBy: c.user.id, request: o.request, scope: requestScopeAt(ctx.db, c.turnId, o.chatId), turnId: c.turnId, at })
  })()
  return { doc: docRow(ctx.db, id)!, version: latestOf(ctx.db, id)! }
}

function addVersion(db: Database, id: string, version: number, data: Buffer, o: { askedBy: string; request?: string; scope: RequestScope; restoredFrom?: number; turnId: string | null; at: string; direct?: boolean; commentBy?: string | null }) {
  // the `direct` column only when set (migration 378), so a version saved any other way writes what it always wrote
  if (o.direct) {
    db.query('INSERT INTO artifact_doc_versions (doc_id, version, sha256, size, asked_by, request, restored_from, turn_id, created_at, request_scope, direct) VALUES (?,?,?,?,?,NULL,NULL,NULL,?,?,1)')
      .run(id, version, sha(data), data.length, o.askedBy, o.at, o.scope)
    return
  }
  db.query('INSERT INTO artifact_doc_versions (doc_id, version, sha256, size, asked_by, request, restored_from, turn_id, created_at, request_scope, comment_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, version, sha(data), data.length, o.askedBy, o.request ? o.request.trim().slice(0, ARTIFACT_REQUEST_MAX) : null, o.restoredFrom ?? null, o.turnId, o.at, o.scope, o.commentBy ?? null)
}

/** Who may read a request's words, decided as the version is saved from the chat of the turn that asked (§6.4, §6.3,
 * §7.3): a confidential chat, or no chat to tell, is the asker's; the artifact's source chat is the asker's and its
 * creator's; any other chat is everyone's who can open the artifact. Stored (migration 371), so nothing that happens to
 * the chat later (a purge, a confidential chat's record going) can widen it. */
export function requestScopeAt(db: Database, turnId: string | null, sourceChatId: string | null): RequestScope {
  const chat = turnId ? (db.query('SELECT chat_id FROM turns WHERE id = ?').get(turnId) as { chat_id: string } | null)?.chat_id ?? null : null
  if (!chat || confidentialChat(db, chat)) return 'asker'
  if (sourceChatId && chat === sourceChatId) return 'creator'
  return 'all'
}

export interface Opened {
  doc: DocRow; file: ArtifactFile; version: number; latest: number; /** the file was changed outside artifact_doc since its newest version */ outside: boolean; raw: Buffer
  /** how the caller reaches it: the folder rules, or a grant on its file's share (only with { grants: true }) */
  via: 'rules' | 'grant'
  /** an edit grant (migration 372) reaching the caller where the folder rules give no write: who writes the file for
   * them (its person, or a team file's share owner); null otherwise (a view grant, or they write by the rules) */
  writer: Principal | null
}
/** Through a grant: the caller reaches the artifact's file by its share, and whether the grant reaching them carries
 * edit. null: no grant opens it for them (no share row, a guest, the row dead or trashed or another file now, the owner
 * no longer edits it, no grant reaches them). */
export function grantOf(ctx: AppContext, user: Principal, doc: DocRow, o: { rulesRead?: boolean } = {}): { keeper: Principal; writer: Principal | null } | null {
  if (user.role === 'guest') return null
  const s = ctx.db.query("SELECT id, owner_id FROM file_shares WHERE state = 'live' AND kind = 'file' AND path = ?").get(doc.path) as { id: string; owner_id: string | null } | null
  const shares = fileSharesOf(ctx)
  // read: the folder rules already let them (`rulesRead`, then only an edit grant matters), or a grant opens it: the
  // file's own share, else a folder share above it
  if (!s && o.rulesRead) return null
  if (!o.rulesRead) {
    const op = s ? shares.open(user.id, s.id) : null
    const byFile = op?.kind === 'open' && op.by === 'grant'
    if (!byFile && !folderShareOpens(ctx, user, doc)) return null
  }
  const segs = doc.path.split('/')
  const personal = segs[0] === 'users'
  const keeper = personal ? (segs[1] ? loadPrincipal(ctx.db, segs[1]) : null) : SYSTEM_PRINCIPAL
  if (!keeper) return null
  // an edit grant (live, the same file, its owner still editing it) writes as the file's person, or for a team file as
  // the share's owner; a team file with no owner known takes no edit (never written as the server)
  const writeAs = personal ? keeper : s?.owner_id ? loadPrincipal(ctx.db, s.owner_id) : null
  const writer = s && writeAs && shares.editGrantFor(user.id, s.id) ? writeAs : null
  return { keeper, writer }
}

/** A live folder share at or above the artifact's file opens that very file for `user` by a grant (FolderShares.openChild:
 * the same checks as the folder's /f/ page, never a guest, never a confidential artifact). Read only. */
export function folderShareOpens(ctx: AppContext, user: Principal, doc: Pick<DocRow, 'path' | 'confidential'>): boolean {
  if (user.role === 'guest' || doc.confidential) return false
  const segs = doc.path.split('/')
  // only a person's own folders are shared (users/<owner>/<folder>/…): the folder rows above the file, nearest first
  if (segs[0] !== 'users' || segs.length < 4) return false
  const above: string[] = []
  for (let n = segs.length - 1; n >= 3; n--) above.push(segs.slice(0, n).join('/'))
  const rows = ctx.db.query(`SELECT id, path FROM file_shares WHERE kind = 'folder' AND state = 'live' AND paused_at IS NULL AND path IN (${above.map(() => '?').join(',')})`).all(...above) as { id: string; path: string }[]
  rows.sort((a, b) => b.path.length - a.path.length)
  const fs = folderSharesOf(ctx)
  for (const r of rows) {
    const o = fs.openChild(user.id, r.id, doc.path.slice(r.path.length + 1))
    if (o.kind === 'open' && o.by === 'grant' && o.st.isFile() && o.child.rel === doc.path) return true
  }
  return false
}
const NO_DOC = (id: string) => new Denied(`no artifact ${id} you can open (it may have been moved to a folder you cannot read, or deleted)`)
/** the refusal of a change to a file someone changed outside the tool (edit, restore) */
export const OUTSIDE = (rel: string, latest: number) => new ToolError(`the file ${rel} was changed outside artifact_doc since version ${latest}: nothing was saved. Read it again (action "read") and tell the user`, 'outside')

/** The artifact `id` as the caller may see it: its file read with their rights (op 'read'), version `version` or the
 * newest. Someone the folder rules do not let read the file learns nothing about it. */
export function openDoc(ctx: AppContext, c: ToolCtx, id: string, version?: number, o: { change?: boolean; grants?: boolean } = {}): Opened {
  const doc = docRow(ctx.db, id)
  // a trashed or dead row never opens: its file waits in the trash, or another file took its path
  if (!doc || doc.state !== 'live') throw NO_DOC(id)
  let r
  let via: Opened['via'] = 'rules'
  let writer: Principal | null = null
  try { r = authorize(ctx.files.fx, ctx.files.rules(), c.user, doc.path, 'read') } catch (e) {
    if (!(e instanceof Denied || e instanceof ToolError)) throw e
    // the viewer's routes: the file's share, read as its keeper (see the header)
    const g = o.grants ? grantOf(ctx, c.user, doc) : null
    if (!g) throw NO_DOC(id)
    try { r = authorize(ctx.files.fx, ctx.files.rules(), g.keeper, doc.path, 'read') } catch { throw NO_DOC(id) }
    via = 'grant'
    writer = g.writer
  }
  // a folder-rule reader without write there: an edit grant on the file's share still lets them change it (review of
  // #1323: a team artifact in a read-only folder shared as Can edit)
  if (via === 'rules' && o.grants && c.user.role !== 'guest') {
    let writes = false
    try { writes = !!authorize(ctx.files.fx, ctx.files.rules(), c.user, doc.path, 'write').exists } catch {}
    if (!writes) writer = grantOf(ctx, c.user, doc, { rulesRead: true })?.writer ?? null
  }
  if (!r.exists || !r.st!.isFile()) throw NO_DOC(id)
  const latest = latestOf(ctx.db, id)!
  const cur = readRegular(r.abs, ARTIFACT_MAX_BYTES + 1, r.st).bytes
  const outside = sha(cur) !== latest.sha256
  // pinned to its file (review of #1310): another file at the path (the old one deleted, a new one written there) is
  // not this artifact. A file restored from the trash as a copy has a new inode but this artifact's newest content:
  // pinned again to it.
  if (!samePin(doc, r.st!)) {
    if (outside) throw NO_DOC(id)
    ctx.db.query('UPDATE artifact_docs SET ino = ?, dev = ?, birth_ms = ? WHERE id = ?').run(r.st!.ino, r.st!.dev, birthOf(r.st!), id)
  }
  // a change (edit, restore) to a file changed outside the tool: refused before its content is even parsed, so a file
  // broken outside the app gets this refusal too
  if (o.change && outside) throw OUTSIDE(doc.path, latest.version)
  const want = version ?? latest.version
  if (want < 1 || want > latest.version) throw new ToolError(`version ${want} does not exist: versions 1 to ${latest.version}`)
  let raw: Buffer
  // the newest: the file as it is now (changed outside or not: `outside` says which)
  if (want === latest.version) raw = cur
  else {
    const v = ctx.db.query('SELECT * FROM artifact_doc_versions WHERE doc_id = ? AND version = ?').get(id, want) as VersionRow
    if (v.sha256 === sha(cur)) raw = cur
    else {
      const fv = ctx.db.query('SELECT storage_path FROM file_versions WHERE path = ? AND sha256 = ? AND storage_path IS NOT NULL ORDER BY version DESC LIMIT 1').get(doc.path, v.sha256) as { storage_path: string } | null
      if (!fv) throw new ToolError(`version ${want} is no longer kept (older file versions are removed by the team's version rules)`, 'version_gone')
      raw = readRegular(path.join(ctx.files.fx.root, fv.storage_path)).bytes
    }
  }
  const parsed = parseFile(raw)
  if (!parsed) throw new ToolError(`the file ${doc.path} is not a readable artifact any more (changed outside artifact_doc)`, 'bad_file')
  return { doc, file: parsed, version: want, latest: latest.version, outside, raw, via, writer }
}

export function parseFile(raw: Buffer): ArtifactFile | null {
  try {
    const j = ArtifactFileShape.safeParse(JSON.parse(raw.toString('utf8')))
    return j.success ? (j.data as ArtifactFile) : null
  } catch { return null }
}

/** A new version: `content` written over the newest, which must be `base` (else 'stale'). The write checks the
 * caller's write access to the file's folder. */
export function saveVersion(ctx: AppContext, c: ToolCtx, id: string, o: { base: number; content: ArtifactContent; request?: string; restoredFrom?: number; grants?: boolean; /** who may read `request`, when the caller decides it (an edit session: tool.ts runInSession); else requestScopeAt */ scope?: RequestScope; /** a person's typed save in the viewer's edit mode (direct-edit.ts): no request words, no turn, scope 'asker' */ direct?: boolean; /** an applied comment's author (migration 376) */ commentBy?: string | null }): VersionRow {
  const cur = openDoc(ctx, c, id, undefined, { change: true, grants: o.grants })
  // a view grant never writes; an edit grant writes as the file's keeper (the version names the person: asked_by)
  if (cur.via === 'grant' && !cur.writer) throw new Denied(`read-only: you can view this artifact but not change it`)
  if (o.base !== cur.latest) throw new ToolError(`stale: you edited version ${o.base}, but the newest is version ${cur.latest}. Read the newest (action "read") and apply the change to it`, 'stale')
  const file: ArtifactFile = { ...cur.file, content: o.content }
  const data = fileBytes(file)
  const w = writeFile(ctx, cur.writer ? { ...c, user: cur.writer } : c, cur.doc.path, data, sha(cur.raw))
  const at = now()
  ctx.db.transaction(() => {
    ctx.db.query('UPDATE artifact_docs SET ino = ?, dev = ?, birth_ms = ?, updated_at = ? WHERE id = ?').run(w.ino, w.dev, w.birth, at, id)
    addVersion(ctx.db, id, cur.latest + 1, data, o.direct
      ? { askedBy: c.user.id, scope: 'asker', turnId: null, at, direct: true }
      : { askedBy: c.user.id, request: o.request, scope: o.scope ?? requestScopeAt(ctx.db, c.turnId, cur.doc.source_chat_id), restoredFrom: o.restoredFrom, turnId: c.turnId, at, commentBy: o.commentBy })
  })()
  return latestOf(ctx.db, id)!
}

/** Whether `viewer` may read a version's request words (docs/design/artifacts.md §6.4, §6.3, §7.3). Who asked and when
 * are shown to everyone who can open the artifact; the words follow the scope stored when the version was saved
 * (requestScopeAt): 'all' everyone, 'creator' the asker and the artifact's creator, 'asker' or none (an older row) the
 * asker only. Nothing is looked up again here, so it never fails open. The tool's `read` and the viewer's history both go
 * through this, so an editor's AI never reads the creator's chat. */
export function requestVisible(doc: DocRow, v: VersionRow, viewerId: string): boolean {
  if (!v.request) return false
  if (v.asked_by && v.asked_by === viewerId) return true
  if (v.request_scope === 'all') return true
  if (v.request_scope === 'creator') return viewerId === doc.created_by
  return false
}

/** Whether version `v`'s bytes are still kept: the newest is the file; an older one needs its file_versions row. */
export function versionKept(db: Database, doc: DocRow, v: VersionRow, latest: number): boolean {
  if (v.version === latest) return true
  return !!db.query('SELECT 1 FROM file_versions WHERE path = ? AND sha256 = ? AND storage_path IS NOT NULL LIMIT 1').get(doc.path, v.sha256)
}
