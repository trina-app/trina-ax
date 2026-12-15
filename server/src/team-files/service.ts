// The file screen (design tab 4 "파일", tab 2 "동시 수정"): tree, text content, save, folders, move / rename,
// trash, version history. Every path goes through authorize() (policy/authorize.ts) with the caller's own rules;
// what the caller may not read looks exactly like what does not exist.
import { internalWhy } from '../tools/internal-error'
import { assertSafeTeamPath, replacedAsRead } from '../files/office-exit'
import { markTeamShares } from '../chat/team-shares'
import fs from 'node:fs'
import path from 'node:path'
import type { FileChange, FileContent, FileEntry, FileHistoryEvent, FileVersion, FileMoved, FolderAudience, NamesTaken, Page, SaveResult, TrashItem, TreeResponse, UserRef } from '@mycel/shared/api'
import { FILE_LIST_NAME } from '@mycel/shared/api'
import { ATTACHMENTS_DIR } from '../uploads/attachments-dir'
import type { AppContext } from '../context'
import { teamDefaultLocale, teamTimeZone } from '../admin/settings'
import { forgetLiveViewers, resetEngineSessions } from '../chat/runtime'
import { projectsRestored } from '../chat/project-restore'
import { newId } from '../db'
import { ext, isOffice } from '../files/extract'
import { atomicWrite, beforeRawRead, conflictCopyName, fileEvent, readRegular, recordConflictCopy, saveVersion, sealedView, sha256 } from '../files/store'
import { CONTENT_KINDS, fileTimeline, placeNow } from '../files/timeline'
import { movedFact } from '../files/moved'
import { HttpError } from '../http/errors'
import { atLeast, inPlace, inProjectZone, isProjectsTop, isStaff, RuleSet, splitOf, SYSTEM_PRINCIPAL, type Principal } from '../policy/access'
import { authorize, siblingVisible, type Authorized } from '../policy/authorize'
import { Denied, ToolError } from '../policy/errors'
import { inAnySkills, inSkills, SKILL_FILES_REFUSAL, SKILLS_DIR, skillRootOf, takeSkillAction, type SkillActionGrant } from '../skills/guard'
import { recordCarriedSkills, skillOwner, type CarriedSkill } from '../skills/changes'
import { badSegment, foldKey, hiddenEntry, volumeKey } from '../policy/names'
import { isRunPlaceholder } from '../devenv/srt/placeholders'
import { skillsUnder } from '../skills/switch-on'
import { skillEntriesOnDisk } from '../chat/skills'
import { currentPlan } from '../system/limits'
import { assertStorageRoom, assertStorageRoomForAI } from '../system/storage'
import { parseInput, verifyChain } from '../policy/resolve'
import { CHANGED, listIn, lstatIn, lstatPinned, mkdirAt, mkdirPinned, mkdirsFor, mkdirsPinned, openChild, readdirPinned, readdirTypesPinned, renamePinned, rmdirAt, rmdirPinned, rmTreePinned, segsUnder, statsInPinned, teamFs, withDir, writeAt, type Dir, type DirEntry } from '../policy/pinned'
import { getTeamSettings } from '../admin/settings'
import { dropFolderRow, hasAccessSettings, runAccessHooks } from '../admin/folders'
import { isTeamDefaultFolder } from '../admin/folder-keep'
import { chatFolderAt } from '../sync/chat-folder-at'
import { PRODUCT } from '@mycel/shared'
import { publishChanges } from './changes'
import { FileError, fileError } from './errors'
import { abortStaged, checkRegular, commitStaged, copyTeamFile, freeName, hashFile, hashOpen, installRenamed, moveIntoTrash, openChecked, replaceKeeping, restoredName, sameFile, splitExt, stageInstall, stageTeamCopy, treeSize, type Staged } from './place'
import { AI_TRASH_MAX_ENTRIES, AiTrashChanged, TrashStranded, aiSkillPath, holdsSkillRoot, instructionFile, sameStamps, stampTree, type Stamp } from './ai-trash'
import crypto from 'node:crypto'
import { folderSharesOf } from '../files/folder-shares'
import { sweepEntry } from '../devenv/srt/hook-sweep'
import { readerCheck, shareAbove, shareReaders } from '../files/share-readers'
import { artifactMarks } from '../artifacts/thumb'
import { artifactDocsForgotten, artifactDocsMoved, artifactDocsPurged, artifactDocsRestored, artifactDocsTrashed } from '../artifacts/file-life'
import { fileSharesOf, linkPeopleIn, sharesForgotten, sharesMoved, sharesNarrowedByMove, sharesPurged, sharesRestored, sharesTrashed, type UnsharedByMove } from '../files/shares'
import { dropPurgedSyncRoots } from '../sync/cleanup'
import { markPurge } from '../sync/purge-due'
import { isManager } from '../policy/access'

/** Files the file screen treats as binary (rendered by the client from /download, never edited as text). */
const BINARY_EXT = new Set(['docx', 'doc', 'pptx', 'ppt', 'xlsx', 'xls', 'odt', 'ods', 'odp', 'pdf', 'hwp', 'hwpx', 'zip', 'gz', 'tgz', '7z', 'rar',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'bmp', 'tiff', 'ico', 'mp3', 'm4a', 'wav', 'ogg', 'flac', 'aac', 'webm', 'mp4', 'mov', 'avi', 'mkv',
  'woff', 'woff2', 'ttf', 'otf', 'exe', 'dmg', 'pkg', 'bin', 'sqlite', 'db', 'key', 'numbers', 'pages'])
/** Can this path be saved as text with save() (not a binary or Office type by its name)? The folder sync uses it. */
export const savableAsText = (rel: string) => !BINARY_EXT.has(ext(rel)) && !isOffice(rel)
export const DEFAULT_CONTENT_BYTES = 2 * 1024 * 1024
/** design tab 4: copy takes files up to 2 GB; sharing a project folder copies at most 1,000 files / 500 MB */
export const COPY_MAX_BYTES = 2 * 1024 ** 3
export const SHARE_MAX_FILES = 1000
export const SHARE_MAX_BYTES = 500 * 1024 ** 2
const DAY = 86_400_000

export const mimeOf = (name: string): string | null => {
  const t = Bun.file(name).type
  return t && t !== 'application/octet-stream' ? t : (ext(name) ? 'application/octet-stream' : null)
}
const segsOf = (rel: string) => (rel === '' ? [] : rel.split('/'))
/** names sameFileAt() looks at: the name and its first renamed forms (a lost answer is retried within minutes) */
const SAME_FILE_NAMES = 20
/** how long a person's own upload counts as "this upload, sent again" (a resumed upload, photos picked again on a phone
 * after the network dropped); after that the same file uploaded again is a new copy, as before */
const SAME_UPLOAD_WINDOW_MS = 24 * 60 * 60 * 1000
const isUnder = (anc: string, p: string) => anc === '' ? p !== '' : p.startsWith(anc + '/')
const iso = (ms: number) => new Date(ms).toISOString()
/** A path a person typed, for a name the server makes from it (a new folder or file, a rename, a move): composed (NFC),
 * like uploads (QA TC-225: a Mac types Korean decomposed, which Windows shows as split letters). Folders already on
 * the way are still found in either form (policy/resolve.ts walk compares NFC), so names stored in NFD keep working. */
const composedPath = (p: string) => (typeof p === 'string' ? p.normalize('NFC') : p)

/** GET /api/files/history `current` */
interface HistoryCurrent { version: number; sha256: string; size: number; author: UserRef | null; turnId: string | null; at: string | null }
interface VersionRow { id: string; path: string; version: number; sha256: string; size: number; author_id: string | null; turn_id: string | null; saved_by?: string | null; saved_turn_id?: string | null; kind: FileVersion['kind']; conflict_path: string | null; storage_path: string | null; created_at: string; folder_id: string | null; path_at_save: string | null }
interface TrashRow { id: string; original_path: string; storage_path: string; size: number; deleted_by: string; turn_id: string | null; deleted_at: string; purge_at: string; kind: 'file' | 'folder'; folder_id: string | null }

export interface Actor { userId: string; turnId?: string | null }

/** Who changes files: a person on the Files screen (default), or the AI in a chat turn (tools/file-moves.ts). */
type By = { turnId?: string | null; tool?: string }

/** One item the AI's delete_files card showed (chat/delete-files.ts): what the person's yes is bound to. */
export interface AiTrashItem {
  /** the path as the file layer resolved it for the person (the actual letter case and Unicode form) */
  rel: string
  kind: 'file' | 'folder'
  /** files and folders inside it (a folder; 0 for a file) */
  files: number
  folders: number
  /** every entry on disk, the item first (team-files/ai-trash.ts) */
  entries: Stamp[]
  /** who of the other active people can read it, who can write it, and their roles now (a hash) */
  audience: string
}
/** What one delete_files call would put in the trash, as its card says it (TeamFiles.planAiTrash). */
export interface AiTrashPlan {
  items: AiTrashItem[]
  /** entries in all, the items and everything inside them (at most AI_TRASH_MAX_ENTRIES) */
  entries: number
  /** the team's trash setting when the card was made; purged that many days after it goes */
  retentionDays: number
  /** other active people who can read at least one item now: they no longer can */
  lost: number
  /** of those, the people who cannot write it: they cannot see it in the trash, so cannot restore it */
  noRestore: number
  /** the person may see who can write it (the owner and admins: Admin › Folder permissions), so the card says how many
   * of those who lose it cannot restore it; anyone else is told the rule without that number, which would say how many
   * people can write the folder (delete-files.ts deleteCard). The audit keeps both numbers either way. */
  writersShown: boolean
  /** other people who made or changed these files, as the file history shows them to this person */
  others: UserRef[]
}
/** delete_files' refusal for a skill root (also TeamFiles.remove's for every AI turn). Only for a skill folder,
 * something in one, or a folder with one in it now: the other folders that hold a skill root by their path get the
 * reason of what they are (AI_TRASH_FOLDER_REFUSAL). */
export const AI_SKILL_TRASH_REFUSAL = 'a skill folder (skills/, a group\'s, a project\'s or a person\'s own skills: what people\'s AI follows), something in one, or a folder that holds one: skills are not deleted from a chat. The user deletes it in Drive or the Skills page'
/** Who deletes it where a reason says so: the asker when they may (the owner or an admin; a project's creator for the
 * project), else in general words ("an admin"). Never a person's name (docs/DECISIONS.md "Admins are never named"). */
const deletes = (mayDelete: boolean, others = 'An admin') => (mayDelete ? 'The user deletes' : `${others} deletes`)
/** delete_files' refusals for the other folders that never go to the trash from a chat, each by what the folder is
 * (TeamFiles.aiFolderRefusal; QA TC-016: a project's folder got the skill reason, and the AI sent an admin to the Skills
 * page). Each says where it is done and who may do it: `may` is whether the asker may (see `deletes`). */
export const AI_TRASH_FOLDER_REFUSAL = {
  project: (may: boolean) => `a project's folder, or a folder that holds one: it does not go to the trash from a chat. ${deletes(may, 'Its creator or an admin')} the project on the Projects screen, where a team project's own folder can go to the trash with it`,
  group: (may: boolean) => `a group's folder, or a folder that holds one (what the group's members share): it does not go to the trash from a chat. ${deletes(may)} it in Drive; deleting the group itself keeps its folder`,
  own: 'the user\'s own personal folder: it never goes to the trash, from a chat or in Drive. The files and folders in it can',
  rule: (may: boolean) => `a folder with its own permissions, or a folder that holds one: it does not go to the trash from a chat. ${deletes(may)} it in Drive`,
  projectsPlace: (may: boolean) => `a folder right in projects/, where a team project keeps its folder and skills: it does not go to the trash from a chat. ${deletes(may)} it in Drive`,
  groupsPlace: (may: boolean) => `a folder right in groups/, where a group keeps its folder and skills: it does not go to the trash from a chat. ${deletes(may)} it in Drive`,
  /** a folder holding a group, project or rule folder the asker cannot read: which kind it is would say what is there */
  managed: (may: boolean) => `a group, project or rule folder, or a folder that holds one: it does not go to the trash from a chat. ${deletes(may)} it in Drive`,
}

/** Names the system keeps in a folder (QA 12-03 #28): the file list the AI reads there (`_FILES.md`, file-list/) and
 * the folder of a person's chat attachments (`.attachments`, uploads/attachments.ts). Nobody makes a new folder or
 * file with one of these names, renames or moves to one, uploads or copies as one, on the Files screen or through
 * these methods (any case, any width: foldKey). Only the new name is checked: what is inside such a folder keeps its
 * own rules, and the server's own writes do not go through these checks. */
const KEPT_NAMES = new Set([FILE_LIST_NAME, ATTACHMENTS_DIR].map((n) => foldKey(n)))
export const keptName = (name: string): boolean => KEPT_NAMES.has(foldKey(name))
function refuseKept(name: string | undefined, field: string) {
  if (name && keptName(name)) fileError('validation', 'keptName', { [field]: `'${name}' is a name the system keeps` })
}
/** The words of a "more people will see it" 409: into a shared folder of someone's own, out of a personal folder, or
 * between team folders */
const widenedKey = (from: readonly string[], to: readonly string[]) => (to[0] === 'users' ? 'sharedFolderWidened' : from[0] === 'users' ? 'audienceWidened' : 'audienceWidenedAny') as 'sharedFolderWidened' | 'audienceWidened' | 'audienceWidenedAny'

export class TeamFiles {
  /** sha256 by (path, inode, size, mtime) so repeated previews of big files don't re-hash */
  private shaCache = new Map<string, string>()
  constructor(readonly ctx: AppContext) {}

  get root() { return this.ctx.files.fx.root }
  get fx() { return this.ctx.files.fx }
  rules() { return RuleSet.load(this.ctx.db) }
  principal(userId: string): Principal { return this.ctx.files.principal(userId) }

  // ---------------- entries ----------------
  /** `mark`: look up FileEntry.downloadOnly (a listing that pages its entries marks only the page it returns) */
  entry(user: Principal, rules: RuleSet, segs: string[], st?: fs.Stats, mark = true): FileEntry {
    const abs = path.join(this.root, ...segs)
    const s = st ?? lstatPinned(abs)
    const folder = s.isDirectory()
    return {
      name: segs[segs.length - 1] ?? '',
      path: segs.join('/'),
      type: folder ? 'folder' : 'file',
      size: folder ? null : s.size,
      mtime: s.mtime.toISOString(),
      mime: folder ? null : mimeOf(segs[segs.length - 1] ?? ''),
      access: rules.access(user, segs),
      ...(mark && !folder && this.downloadOnly(abs) ? { downloadOnly: true as const } : {}),
    }
  }
  /** the same test the AI's read and the previews use (policy/authorize.ts: Quarantine.hasFile); a file that cannot be
   * checked now is listed without the mark (the read still refuses it) */
  private downloadOnly(abs: string): boolean {
    try { return this.ctx.files.quarantine.hasFile(abs) } catch { return false }
  }
  private userRefs(ids: (string | null)[]): Map<string, UserRef> {
    const want = [...new Set(ids.filter((x): x is string => !!x))]
    const m = new Map<string, UserRef>()
    if (!want.length) return m
    const rows = this.ctx.db.query(`SELECT id, name FROM users WHERE id IN (${want.map(() => '?').join(',')})`).all(...want) as UserRef[]
    for (const r of rows) m.set(r.id, { id: r.id, name: r.name })
    return m
  }
  /** `before`: the rules loaded before a change that moved folders rows (see changes.ts) */
  private publish(changes: FileChange[], before?: RuleSet) { publishChanges(this.ctx, changes, before) }
  private by(userId: string): UserRef { const u = this.userRefs([userId]).get(userId); return u ?? { id: userId, name: userId } }

  // ---------------- tree ----------------
  tree(userId: string, rel: string, cursor: string | undefined, limit = 200): TreeResponse {
    const user = this.principal(userId)
    const rules = this.rules()
    const r = authorize(this.fx, rules, user, rel, 'list')
    if (!r.st!.isDirectory()) throw new ToolError(`'${r.rel}' is a file`, 'not_folder')
    const out: FileEntry[] = []
    // the folder opened once, each entry stat'ed in it (policy/pinned.ts statsInPinned)
    for (const e of statsInPinned(r.abs)) {
      const st = e.st
      if (!st || hiddenEntry(e.name, r.segs.length) || badSegment(e.name) || st.isSymbolicLink() || isRunPlaceholder(path.join(r.abs, e.name))) continue
      // the chat attachments folder goes with the chats, not in the Files list (QA 12-03 #28); its files still open by
      // their own links
      if (st.isDirectory() && r.segs.length === 2 && r.segs[0] === 'users' && foldKey(e.name) === foldKey(ATTACHMENTS_DIR)) continue
      const c = [...r.segs, e.name]
      if (st.isDirectory()) { if (rules.canList(user, c)) out.push(this.entry(user, rules, c, st)) }
      else if (st.isFile() && st.nlink === 1 && atLeast(rules.access(user, c), 'read')) out.push(this.entry(user, rules, c, st, false))
    }
    const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    out.sort((a, b) => (a.type === b.type ? coll.compare(a.name, b.name) : a.type === 'folder' ? -1 : 1))
    const start = decodeCursor(cursor)
    // download-only and fixed are looked up for the returned page only (a big folder is listed whole, then paged)
    const items = out.slice(start, start + limit).map((e) => {
      if (e.type === 'file') return this.downloadOnly(path.join(this.root, e.path)) ? { ...e, downloadOnly: true as const } : e
      const fixed = e.access === 'write' ? this.fixedFor(user, rules, e.path) : null
      return fixed ? { ...e, fixed } : e
    })
    // the caller's own files: which entries are shared (their own people, or through a shared folder above; files/folder-shares.ts)
    const mark = folderSharesOf(this.ctx).entryMarks(user, r.segs)
    const marked = mark ? items.map((e) => { const m = mark(e.name); return m ? { ...e, shared: m } : e }) : items
    // artifacts made from a template (artifacts/thumb.ts): their viewer id, kind and newest version, on this page only
    const docs = artifactMarks(this.ctx, marked, (rel) => { try { return lstatPinned(path.join(this.root, ...rel.split('/'))) } catch { return null } })
    const entries = docs.size ? marked.map((e) => { const d = docs.get(e.path); return d ? { ...e, artifact: d } : e }) : marked
    return { path: r.rel, access: rules.access(user, r.segs), entries, nextCursor: start + limit < out.length ? encodeCursor(start + limit) : null }
  }

  // ---------------- audience: who can see a folder, as far as the caller may know ----------------
  /** GET /api/files/moved: where the file that was at `rel` went (files/moved.ts movedFact: told only to someone who
   * may open the folder it was in; the new path only where they may read it). */
  moved(userId: string, rel: string): FileMoved {
    const user = this.principal(userId)
    const f = movedFact(this.ctx.db, this.fx, this.rules(), user, rel)
    if (!f) return { status: 'no' }
    const by = { id: f.by, name: f.byName }
    return f.kind === 'trashed' ? { status: 'trashed', by, at: f.at } : { status: 'moved', by, at: f.at, ...(f.to ? { to: f.to } : {}) }
  }

  /**
   * GET /api/files/audience (docs/DECISIONS.md "Who can see a folder, in place"). The tree's own check and answers for
   * the path, then a folder the caller can only pass through answers like one they cannot see. The count only where a
   * write by the caller would pass (authorize's write check, so not in a plugin's managed folder): there the copy dry
   * run from their own folder already gives it (viewersAdded + 1). On a folder they can only read, a count would tell
   * them about rules above folders they cannot open (a group's size), so it is left out. One RuleSet for the check and
   * the count; active people only (as /api/people); never a name, an id, a group or how many can write.
   */
  audience(userId: string, rel: string): FolderAudience {
    const user = this.principal(userId)
    const rules = this.rules()
    const r = authorize(this.fx, rules, user, rel, 'list')
    if (!r.st!.isDirectory()) throw new ToolError(`'${r.rel}' is a file`, 'not_folder')
    const access = rules.access(user, r.segs)
    if (!atLeast(access, 'read')) throw new Denied(`not found or no access: '${typeof rel === 'string' ? rel : ''}'`)
    let writable = false
    try { authorize(this.fx, rules, user, r.rel, 'write'); writable = true } catch { writable = false }
    if (!writable) return { path: r.rel, access }
    const active = activePeople(this.ctx.db)
    // (the owner's own shared folder: its people count too, files/share-readers.ts)
    const reads = readerCheck(this.ctx.db, rules)
    const readers = active.filter((p) => reads(p, r.segs))
    const people = readers.length
    // the count apart (by its rules, by role only): the owner and admins only. Beside `people`, a member would learn how
    // many see it only as the owner or an admin (docs/DECISIONS.md "Who sees it: the project's own people first")
    const admin = user.role === 'owner' || user.role === 'admin'
    return { path: r.rel, access, people, everyone: people === active.length, ...(admin ? { split: splitOf(rules, readers, r.segs) } : {}) }
  }

  // ---------------- content ----------------
  async content(userId: string, rel: string, maxBytes = DEFAULT_CONTENT_BYTES): Promise<FileContent> {
    const user = this.principal(userId)
    const rules = this.rules()
    let r = authorize(this.fx, rules, user, rel, 'read')
    if (r.st!.isDirectory()) throw new ToolError('folder', 'is_folder')
    // a sheet dashboard: sealed first when it waits (or refused: try again), then looked at again; bytes written outside
    // artifact_doc are given as their sealed copy (its bytes and hash; the access is the file's): artifacts/sheet-reseal.ts
    let view: { abs: string; st: fs.Stats } | null = null
    if (r.rel.toLowerCase().endsWith('.tboard')) {
      beforeRawRead(this.ctx.db, r.rel)
      r = authorize(this.fx, rules, user, rel, 'read')
      view = sealedView(this.ctx.db, r.rel)
    }
    if (!view) checkRegular(r.abs)
    // one open, of the file the check saw (place.ts openChecked): the hash and the text both come from it
    const { fd, st } = view ? openChecked(view.abs) : openChecked(r.abs, r.st)
    let buf: Buffer
    let base: Omit<FileContent, 'binary' | 'content' | 'truncated'>
    try {
      const sha = view ? crypto.createHash('sha256').update(fs.readFileSync(view.abs)).digest('hex') : await this.sha(r.abs, st, fd)
      base = { path: r.rel, size: st.size, mtime: st.mtime.toISOString(), sha256: sha, mime: mimeOf(r.rel), access: rules.access(user, r.segs) }
      if (BINARY_EXT.has(ext(r.rel))) return { ...base, binary: true, content: null, truncated: false }
      const n = Math.min(st.size, maxBytes)
      buf = Buffer.alloc(n)
      let off = 0
      while (off < n) { const k = fs.readSync(fd, buf, off, n - off, off); if (k <= 0) break; off += k }
    } finally { fs.closeSync(fd) }
    if (buf.subarray(0, 8000).includes(0)) return { ...base, binary: true, content: null, truncated: false }
    const truncated = st.size > maxBytes
    // a multi-byte character cut at the limit is dropped (on the bytes: a regex over the decoded text was quadratic
    // for files full of invalid UTF-8)
    const text = new TextDecoder('utf-8').decode(truncated ? buf.subarray(0, utf8Boundary(buf, buf.length)) : buf)
    return { ...base, binary: false, content: text, truncated }
  }

  /** A readable regular file for the download endpoint. `st`: what this check saw; whoever sends the file opens it as
   * that very file (place.ts openChecked). */
  fileForDownload(userId: string, rel: string, download = true): { abs: string; name: string; st: fs.Stats } {
    let r = authorize(this.fx, this.rules(), this.principal(userId), rel, 'read', {download})
    // a sheet dashboard waiting for its re-seal is sealed before its bytes are served (artifacts/sheet-reseal.ts), then
    // looked at again (a seal writes a new file)
    if (!r.st!.isDirectory() && r.rel.toLowerCase().endsWith('.tboard')) {
      beforeRawRead(this.ctx.db, r.rel)
      r = authorize(this.fx, this.rules(), this.principal(userId), rel, 'read', {download})
    }
    if (r.st!.isDirectory()) throw new ToolError('folder', 'is_folder')
    const st = checkRegular(r.abs)
    return { abs: r.abs, name: r.segs[r.segs.length - 1]!, st }
  }

  /**
   * Replace the team file `r` with `incoming` (staged next to it, place.ts stageInstall / stageTeamCopy), keeping the
   * current file as a version. The current file is hashed, `skip` decides on that hash (a value: nothing is replaced),
   * then its content is copied for the version, both off the event loop (a 20 GB file on ext4 takes minutes:
   * docs/decisions/20261127-restart.md). Only then, in one synchronous step (place.ts replaceKeeping), the file must
   * still be the one that was hashed (inode, size, mtime): `check`, the version row, and the rename of the new content,
   * with nothing in between; a failed rename takes the version back. Looked at again when it changed (11-11 code audit,
   * row 33: two replace uploads at once kept the first one's bytes under the hash of the file before it, and restoring
   * that version did nothing; a hash from the cache let the other one in between too). A file that never holds still
   * (someone outside keeps writing): conflict. `incoming` is the caller's: placed here, or aborted by the caller.
   */
  private async replacing<T>(r: { abs: string; rel: string; segs: string[] }, o: {
    userId: string
    kind: 'edit' | 'restore'
    incoming: () => Promise<Staged>
    skip?: (sha: string) => T | undefined
    check?: () => void
  }): Promise<{ replaced: true } | { replaced: false; value: T }> {
    let incoming: Staged | null = null
    for (let i = 0; i < 5; i++) {
      const st = checkRegular(r.abs)
      const h = await this.sha(r.abs, st)
      if (o.skip) {
        if (!sameFile(st, checkRegular(r.abs))) continue
        const v = o.skip(h)
        if (v !== undefined) return { replaced: false, value: v }
      }
      if (await replaceKeeping(this.ctx.db, this.root, r.abs, r.rel, r.segs, st, h, async () => (incoming ??= await o.incoming()), { userId: o.userId, turnId: null }, o.kind, o.check)) return { replaced: true }
    }
    throw new HttpError('conflict')
  }

  /** `fd`: the caller's checked descriptor of `abs` (`st` its fstat), hashed instead of opening the path again */
  private async sha(abs: string, st: fs.Stats, fd?: number): Promise<string> {
    const k = `${abs}\0${st.ino}\0${st.size}\0${st.mtimeMs}`
    const hit = this.shaCache.get(k)
    if (hit) return hit
    const h = fd === undefined ? await hashFile(abs) : await hashOpen(fd)
    this.shaCache.set(k, h)
    if (this.shaCache.size > 1000) this.shaCache.delete(this.shaCache.keys().next().value!)
    return h
  }

  // ---------------- save (text) ----------------
  /** `o`: who and what wrote it, for the file event (default the file screen, no turn). The folder sync passes its turn
   * and tool 'sync' (server/src/sync/apply.ts). */
  save(userId: string, rel: string, content: string, baseSha: string | null, o: By = {}): SaveResult {
    const user = this.principal(userId)
    const rules = this.rules()
    const r = authorize(this.fx, rules, user, composedPath(rel), 'write', { createDirs: true })
    // a new file only (an existing one keeps its name); after the access check, so a refusal never tells whether a file
    // of that name is in a folder the person cannot see
    if (!r.exists) refuseKept(r.segs.at(-1), 'path')
    if (BINARY_EXT.has(ext(r.rel)) || isOffice(r.rel)) fileError('validation', 'notText', { path: r.rel })
    const data = Buffer.from(content, 'utf8')
    const ndata = sha256(data)
    const turnId = o.turnId ?? null
    const detail = eventDetail(o)
    if (r.exists) {
      if (r.st!.isDirectory()) throw new ToolError('folder', 'is_folder')
      const cur = readRegular(r.abs, undefined, r.st).bytes
      const csha = sha256(cur)
      if (csha === ndata) return { path: r.rel, conflict: false, entry: this.entry(user, rules, r.segs) }
      // a sheet dashboard written outside artifact_doc is shown as its sealed copy (artifacts/sheet-reseal.ts
      // sealedViewOf): an edit of what was shown is an edit of this file, not a conflict
      if (baseSha !== null && baseSha !== csha && r.rel.toLowerCase().endsWith('.tboard')) {
        // (a copy that cannot be made now: as any other base that differs, a conflict copy)
        try { const v = sealedView(this.ctx.db, r.rel); if (v && sha256(readRegular(v.abs).bytes) === baseSha) baseSha = csha } catch { /* conflict copy below */ }
      }
      if (baseSha === null || baseSha !== csha) return this.conflictCopy(user, rules, r, data, o)
      saveVersion(this.ctx.db, this.root, r.rel, cur, { userId, turnId })
      atomicWrite(this.root, r.segs, data)
      fileEvent(this.ctx.db, { turnId, userId, path: r.rel, action: 'update', size: data.length, sha256: ndata, detail })
      this.publish([{ path: r.rel, action: 'update', by: this.by(userId), turnId }])
    } else {
      atomicWrite(this.root, r.segs, data, { createDirs: true })
      fileEvent(this.ctx.db, { turnId, userId, path: r.rel, action: 'create', size: data.length, sha256: ndata, detail })
      this.publish([{ path: r.rel, action: 'create', by: this.by(userId), turnId }])
    }
    return { path: r.rel, conflict: false, entry: this.entry(user, rules, r.segs) }
  }

  /** Someone changed the file since the editor loaded it: keep the original, save "name (충돌 사본 - 사람 날짜 HH.mm).ext". */
  private conflictCopy(user: Principal, rules: RuleSet, r: Authorized, data: Buffer, o: By = {}): SaveResult {
    const dir = r.segs.slice(0, -1)
    const copy = [...dir, this.conflictName(user, r.segs)]
    atomicWrite(this.root, copy, data)
    return this.recordCopy(user, rules, r.rel, copy, data.length, sha256(data), o)
  }

  /** A free conflict-copy name next to `segs` for this person (conflictCopyName, in the team's language and time). */
  private conflictName(user: Principal, segs: readonly string[]): string {
    const dirAbs = path.join(this.root, ...segs.slice(0, -1))
    let name = conflictCopyName(segs[segs.length - 1]!, user.name, new Date(), teamDefaultLocale(this.ctx.db), teamTimeZone(this.ctx.db))
    if (badSegment(name)) name = `conflict-${Date.now()}-${segs[segs.length - 1]}`
    return freeName(dirAbs, name)
  }

  private recordCopy(user: Principal, rules: RuleSet, original: string, copy: string[], size: number, sha: string, o: By): SaveResult {
    const copyRel = copy.join('/')
    const turnId = o.turnId ?? null
    recordConflictCopy(this.ctx.db, this.ctx.files.events, { original, copy: copyRel, userId: user.id, turnId, size, sha256: sha, tool: o.tool ?? 'file-screen' })
    fileEvent(this.ctx.db, { turnId, userId: user.id, path: copyRel, action: 'create', size, sha256: sha, detail: { conflictCopyOf: original, ...(o.tool === 'sync' ? { via: 'sync' } : {}) } })
    this.publish([{ path: copyRel, action: 'create', by: this.by(user.id), turnId }])
    return { path: copyRel, conflict: true, entry: this.entry(user, rules, copy) }
  }

  // ---------------- conditional binary write (folder sync) ----------------
  /**
   * Write `src` (a file of the server's own: it is moved or copied into place) at `rel` only when the team file there
   * still has the sha256 `baseSha` (null: there must be no file). Otherwise the team file stays and the content is kept
   * next to it as a conflict copy, named by conflictCopyName (the same check as save() for text, for bytes). The
   * replaced content becomes a file version, except with `noVersion` (a file over 20 MB: only its latest content is
   * kept). The caller holds the folder's sync lock (server/src/sync/).
   */
  async writeIfUnchanged(userId: string, rel: string, src: { file: string; sha256: string }, baseSha: string | null, o: By & { noVersion?: boolean } = {}): Promise<SaveResult> {
    const user = this.principal(userId)
    const rules = this.rules()
    const r = authorize(this.fx, rules, user, composedPath(rel), 'write', { createDirs: true })
    const size = fs.statSync(src.file).size
    assertStorageRoom(size)
    const turnId = o.turnId ?? null
    const detail = eventDetail(o)
    const keepBoth = async (): Promise<SaveResult> => {
      const copy = [...r.segs.slice(0, -1), this.conflictName(user, r.segs)]
      const s = await stageInstall(this.root, copy.slice(0, -1), src.file)
      try { commitStaged(s, copy) } finally { abortStaged(s) }
      return this.recordCopy(user, rules, r.rel, copy, size, src.sha256, o)
    }
    if (r.exists) {
      if (r.st!.isDirectory()) return keepBoth()
      const cur = await this.sha(r.abs, checkRegular(r.abs))
      if (cur === src.sha256) return { path: r.rel, conflict: false, entry: this.entry(user, rules, r.segs) }
      if (baseSha === null || baseSha !== cur) return keepBoth()
      let inc: Staged | null = null
      const stage = async () => (inc ??= await stageInstall(this.root, r.segs.slice(0, -1), src.file))
      try {
        if (o.noVersion) {
          const s = await stage()
          // checked again right before the one rename: still the content the send was based on, and still that very file
          // after the (yielding) hash, as replacing() does
          const st0 = checkRegular(r.abs)
          if ((await this.sha(r.abs, st0)) !== baseSha || !sameFile(st0, checkRegular(r.abs))) { abortStaged(s); inc = null; return keepBoth() }
          commitStaged(s, r.segs)
        } else {
          const done = await this.replacing(r, { userId, kind: 'edit', incoming: stage, skip: (h) => (h !== baseSha ? 'changed' as const : undefined) })
          if (!done.replaced) return keepBoth()
        }
      } finally { if (inc) abortStaged(inc) }
      fileEvent(this.ctx.db, { turnId, userId, path: r.rel, action: 'update', size, sha256: src.sha256, detail })
      this.extractText(r.rel)
      this.publish([{ path: r.rel, action: 'update', by: this.by(userId), turnId }])
    } else {
      // not there: new, or deleted on the team meanwhile (the edit wins: plan "Edit against delete"). A file someone made
      // there while staging (a copy across disks takes seconds) is never replaced: both are kept
      const s = await stageInstall(this.root, r.segs.slice(0, -1), src.file)
      let taken = false
      // (ENOTSUP: a disk that cannot refuse a taken name atomically; both kept there too)
      try { commitStaged(s, r.segs, { noReplace: true }) } catch (e) { const c = (e as { code?: string }).code; if (c !== 'EEXIST' && c !== 'ENOTSUP') throw e; taken = true } finally { abortStaged(s) }
      if (taken) return keepBoth()
      fileEvent(this.ctx.db, { turnId, userId, path: r.rel, action: 'create', size, sha256: src.sha256, detail })
      this.extractText(r.rel)
      this.publish([{ path: r.rel, action: 'create', by: this.by(userId), turnId }])
    }
    return { path: r.rel, conflict: false, entry: this.entry(user, rules, r.segs) }
  }

  // ---------------- folders ----------------
  mkdir(userId: string, rel: string): FileEntry {
    const user = this.principal(userId)
    const rules = this.rules()
    refuseKept(segsOf(composedPath(rel)).at(-1), 'path')
    const r = authorize(this.fx, rules, user, composedPath(rel), 'write', { mustExist: false })
    if (r.exists) fileError('conflict', 'exists', { path: r.rel })
    teamFs.mkdir(this.root, r.abs)
    fileEvent(this.ctx.db, { turnId: null, userId, path: r.rel, action: 'create', detail: { folder: true, tool: 'file-screen' } })
    this.publish([{ path: r.rel, action: 'mkdir', by: this.by(userId), turnId: null }])
    return this.entry(user, rules, r.segs)
  }

  /** root, users/, users/<id>/, .system/ and the top projects/ never move or go to the trash; nor does a folder holding
   * a skill pack's managed folder (server/src/plugins/manager.ts: turn the plugin off first) */
  private assertMovable(segs: string[]) {
    const why = this.unmovable(segs)
    if (why === 'protected') fileError('forbidden', 'protectedFolder')
    if (why === 'plugin') fileError('forbidden', 'pluginManaged', undefined, { reason: 'plugin_managed' })
  }
  /**
   * A chat's synced folder (sync/chat-folder.ts chatFolderAt) is `rel` or inside it: refused for everyone, owner
   * included (409 managed_by_chat, with the chat's title). Its rules are the chat's people, written only where it is:
   * moved into someone's own files it would be theirs alone (a member who can write it took it from the chat), renamed
   * or moved elsewhere it would leave the place the chat named in its line, in the trash the chat's people lose it. A
   * solo chat's folder may move inside its owner's own files (`to` there too), never out of them (it would carry no
   * rules). Every client goes through here: the Files screen, the AI's file tools, MCP, the HTTP API.
   */
  private assertNotChatFolder(rel: string, to?: readonly string[]) {
    const m = chatFolderAt(this.ctx.db, rel) ?? (to && to[0] !== 'users' ? chatFolderAt(this.ctx.db, rel, 'any') : null)
    if (m) fileError('conflict', 'managedByChat', undefined, { reason: 'managed_by_chat', chatId: m.chatId, chat: m.title })
  }
  /** Why assertMovable() refuses `segs` (null: it does not); the file listing's `fixed: 'always'` asks the same. */
  private unmovable(segs: string[]): 'protected' | 'plugin' | null {
    if (segs.length === 0 || (segs[0] === 'users' && segs.length <= 2) || segs[0] === PRODUCT.systemDir) return 'protected'
    // the top projects/ folder (any letter case): moved or renamed, every project folder would leave the members-only
    // zone and open to the owner and admins (docs/DECISIONS.md "Project contents only for members")
    if (isProjectsTop(segs)) return 'protected'
    if (this.fx.managed?.heldBelow(segs)) return 'plugin'
    return null
  }
  /**
   * A folder the caller may write that the file screen's rename, move and trash would still refuse (QA TC-224), for the
   * listing (`FileEntry.fixed`): 'always' when nobody may (assertMovable), 'admin' when only the owner or an admin may
   * (assertMayChangeManaged: a group, project or rule folder, shared/, skills/, or one holding such a folder). The
   * refusal itself says the same when pressed, so the mark tells a member nothing new; never 'admin' for an admin.
   */
  private fixedFor(user: Principal, rules: RuleSet, rel: string): 'admin' | 'always' | null {
    if (this.unmovable(segsOf(rel))) return 'always'
    // a chat's synced folder whose access the chat manages: nobody moves, renames or deletes it (assertNotChatFolder)
    if (chatFolderAt(this.ctx.db, rel)) return 'always'
    if (user.role !== 'owner' && user.role !== 'admin' && this.managedInside(rules, rel)) return 'admin'
    return null
  }
  /** A folder may move / go to the trash only if the caller can write every rule folder inside it: otherwise
   * moving it under users/<me>/ (where rules don't apply) or deleting it would reach what they cannot see. */
  private assertSubtreeWritable(user: Principal, rules: RuleSet, segs: string[]) {
    const base = segs.join('/')
    for (const f of rules.boundaryFolders()) if (isUnder(base, f) && rules.access(user, segsOf(f)) !== 'write') fileError('forbidden', 'hiddenInside')
    const rows = this.ctx.db.query('SELECT path FROM folders').all() as { path: string }[]
    for (const f of rows) if (isUnder(base, f.path) && rules.access(user, segsOf(f.path)) !== 'write') fileError('forbidden', 'hiddenInside')
  }

  /**
   * true when `base` or something below it is a managed folder: a rule folder, a group's folder, shared/, skills/, or a
   * folder a project uses. Design tab 4 move/delete: those move, are renamed and go to the trash only by an admin or the
   * owner, and never move under users/ (rules there are not read, tab 2 rule 3). A rule-less folders row no project
   * uses any more (the project was deleted or moved elsewhere) does not count: it would lock an ordinary folder, its
   * author's included, for good (security review r2).
   */
  private managedInside(rules: RuleSet, base: string): boolean {
    if (rules.boundaryFolders().some((f) => f === base || isUnder(base, f))) return true
    return this.managedRows(base, base)
  }
  /** Is one of the folders rows at or below `rowPrefix` managed? `livePrefix`: the path `rowPrefix` stands for
   * (differs for rows parked with a trashed folder, whose projects still name the path it had). */
  private managedRows(rowPrefix: string, livePrefix: string, trashId?: string): boolean {
    const db = this.ctx.db
    const rows = db.query("SELECT id, path FROM folders WHERE path = ? OR substr(path, 1, length(?) + 1) = ? || '/'").all(rowPrefix, rowPrefix, rowPrefix) as { id: string; path: string }[]
    for (const f of rows) {
      const live = livePrefix + f.path.slice(rowPrefix.length)
      if (live === 'shared' || live === 'skills') return true
      if (hasAccessSettings(db, f.id)) return true
      if (db.query('SELECT 1 FROM groups WHERE folder_id = ? LIMIT 1').get(f.id)) return true
    }
    // a project's folder (with or without a marker row: a project repointed by an admin has none); personal projects
    // live under users/<me>/, where nothing is managed
    if (livePrefix === 'users' || livePrefix.startsWith('users/')) return false
    // a trashed folder (trashId): the projects that went to the trash with it are its own, so it is a project folder
    // there too, admin-only to see and restore (trashVisible); review round 3: members restored such a folder
    if (trashId && db.query('SELECT 1 FROM projects WHERE trashed_with = ? LIMIT 1').get(trashId)) return true
    // otherwise a project whose folder is in the trash does not use the folder now at its old path
    return !!db.query(`SELECT 1 FROM projects WHERE trashed_with IS NULL AND substr(folder_path, 1, 6) <> 'users/' AND (${livePrefix === '' ? "folder_path <> ''" : "folder_path = ?1 OR substr(folder_path, 1, length(?1) + 1) = ?1 || '/'"}) LIMIT 1`)
      .get(...(livePrefix === '' ? [] : [livePrefix]))
  }
  /** managedInside() for what is strictly below `base` (base itself left out). */
  private managedBelow(rules: RuleSet, base: string): boolean {
    if (rules.boundaryFolders().some((f) => f !== base && isUnder(base, f))) return true
    const db = this.ctx.db
    const rows = db.query("SELECT path FROM folders WHERE substr(path, 1, length(?) + 1) = ? || '/'").all(base, base) as { path: string }[]
    for (const f of rows) if (this.managedRows(f.path, f.path)) return true
    return !!db.query("SELECT 1 FROM projects WHERE trashed_with IS NULL AND substr(folder_path, 1, length(?) + 1) = ? || '/' LIMIT 1").get(base, base)
  }
  private assertMayChangeManaged(user: Principal, rules: RuleSet, base: string): boolean {
    const managed = this.managedInside(rules, base)
    // moving or trashing a group, project or rule folder is management: a stepped-up owner or admin (auth/manage-context.ts)
    if (managed && !isManager(user)) fileError('forbidden', 'ruleFolder')
    return managed
  }
  /** Active people other than `self` who can read `from` now but could not read `to` (counted, never named). */
  private lostViewers(rules: RuleSet, self: string, from: string[], to: string[]): number {
    let n = 0
    const reads = readerCheck(this.ctx.db, rules)
    for (const p of activePeople(this.ctx.db)) {
      if (p.id === self) continue
      if (reads(p, from) && !reads(p, to)) n++
    }
    return n
  }

  /** Active people who can read `segs` under `rules` (before a move or delete, to see who lost it after). */
  private readersOf(rules: RuleSet, segs: string[]): Principal[] {
    // (a folder share's people too: a move or delete out of a shared folder resets their sessions, files/share-readers.ts)
    const reads = readerCheck(this.ctx.db, rules)
    return activePeople(this.ctx.db).filter((p) => reads(p, segs))
  }
  /**
   * People who could read a file and no longer can after a move or delete: their chats start a fresh engine session
   * at the next turn, as after a rule change (H7). A stashed session may hold the file's content (an attachment or a
   * read by the AI) and a resumed session answered from it although the app showed the file as unavailable (security
   * round 4).
   */
  private dropSessionsOf(lost: Principal[], why: { path: string; to?: string }) {
    for (const p of lost) {
      const n = resetEngineSessions(this.ctx, p.id)
      if (n) this.ctx.log.info('engine sessions reset after a file left a person\'s reach', { user: p.id, chats: n, ...why })
    }
  }

  // ---------------- move / rename ----------------
  /** The checks of a move that come before anything else (move() runs them first): the source and the target, who may
   * move a managed folder, a folder into itself, what never moves. `same`: a case-only rename that changes nothing. */
  private moveChecks(user: Principal, rules: RuleSet, from: string, to: string, onExists: 'fail' | 'rename', createDirs = false) {
    const fr = authorize(this.fx, rules, user, from, 'write', { mustExist: true })
    this.assertMovable(fr.segs)
    // shared/ or skills/ itself renamed only in case on a case-sensitive disk: they are kept by their exact name
    // (admin/folder-keep.ts), so `Shared` would lose the protection. Said as the folder's own reason, before the chat
    // check below: shared/ holds chats' synced folders, and naming one chat told the person nothing about shared/
    if (fr.segs.length === 1 && !this.fx.caseInsensitive && isTeamDefaultFolder(fr.rel, false)) {
      const typed = segsOf(composedPath(to))
      if (typed.length === 1 && typed[0] !== fr.rel && foldKey(typed[0]!) === foldKey(fr.rel)) fileError('conflict', 'protectedFolder')
    }
    // a chat's synced folder whose access the chat manages: nobody, said as that (before "admins only")
    if (fr.st!.isDirectory()) this.assertNotChatFolder(fr.rel)
    // a group / project / rule folder (or one holding such a folder): admins and the owner only, renames included
    const managed = this.assertMayChangeManaged(user, rules, fr.rel)
    const isDir = fr.st!.isDirectory()
    if (!isDir) checkRegular(fr.abs)
    const typedSegs = segsOf(composedPath(to))
    refuseKept(typedSegs.at(-1), 'to')
    // `renaming`: a case-only rename on a case-sensitive disk goes through (folder sync: Readme.md -> README.md), except
    // for shared/ and skills/: there they are kept by their exact name (admin/folder-keep.ts), so `Shared` would lose the
    // protection; the look-alike refusal stays for them
    const keptHere = !this.fx.caseInsensitive && isTeamDefaultFolder(fr.rel, false)
    let tr = authorize(this.fx, rules, user, composedPath(to), 'write', { mustExist: false, createDirs, ...(keptHere ? {} : { renaming: fr.segs }) })
    let target: string[]
    if (tr.exists && tr.rel === fr.rel) {
      // same entry: case-only / Unicode-form rename on a case-insensitive volume
      target = [...fr.segs.slice(0, -1), typedSegs[typedSegs.length - 1]!]
      if (target.join('/') === fr.rel) return { fr, target, isDir, managed, same: true }
    } else {
      if (tr.exists) {
        if (onExists === 'fail') fileError('conflict', 'exists', { to: tr.rel })
        const parent = tr.segs.slice(0, -1)
        const free = freeName(path.join(this.root, ...parent), tr.segs[tr.segs.length - 1]!, isDir, (n) => siblingVisible(this.fx, rules, user, parent, n))
        tr = authorize(this.fx, rules, user, [...parent, free].join('/'), 'write', { mustExist: false })
      }
      target = tr.segs
    }
    if (isDir && (target.join('/') === fr.rel || isUnder(fr.rel, target.join('/')))) fileError('validation', 'intoItself', { to })
    this.assertMovable(target)
    if (isDir) this.assertNotChatFolder(fr.rel, target)
    if (isDir) this.assertSubtreeWritable(user, rules, fr.segs)
    return { fr, target, isDir, managed, same: false }
  }

  /**
   * Would this move go through, and where to (skill_files' card, skills/folder-actions.ts): every check of move() but
   * the AI's skill-root guard, and nothing changes. `narrowed`: how many others could no longer read it (a move into
   * the caller's own folder asks first); `switchOn`: the skills a move into projects/ would switch on. `createDirs`: the
   * target's folders may be missing (a project's skills folder made right before the move: ensureSkillsFolder).
   */
  checkMove(userId: string, from: string, to: string, onExists: 'fail' | 'rename', o: { createDirs?: boolean } = {}): { from: string; to: string; isDir: boolean; managed: boolean; narrowed: number; switchOn: string[] } {
    const user = this.principal(userId)
    const rules = this.rules()
    const c = this.moveChecks(user, rules, from, to, onExists, !!o.createDirs)
    if (c.same) fileError('conflict', 'exists', { to: c.fr.rel })
    if (c.managed && c.target[0] === 'users') fileError('validation', 'ruleFolderToUsers', { to: 'invalid_path: a group, project or rule folder cannot move under users/' })
    const narrowed = c.target[0] === 'users' && !(c.fr.segs[0] === 'users' && c.fr.segs[1] === c.target[1]) ? this.lostViewers(rules, user.id, c.fr.segs, c.target) : 0
    const switchOn = c.isDir ? this.skillsSwitchingOn(c.fr, c.target)?.names ?? [] : []
    return { from: c.fr.rel, to: c.target.join('/'), isDir: c.isDir, managed: c.managed, narrowed, switchOn }
  }

  /** Does a move of `fr` to `target` touch a skill root (skills/guard.ts): into or out of one, a folder holding a
   * skills/ folder into groups/<g>/ or projects/<name> (it would make that group's or project's skills folder), or
   * groups/, projects/, a groups/<g>/ or a projects/<name>/ that holds one anywhere (their skills would leave with it;
   * docs/DECISIONS.md "Project skills"). */
  private touchesSkills(fr: { rel: string; segs: string[]; abs: string }, target: string[], isDir: boolean): boolean {
    // NFKC as policy/names.ts foldKey: a folding disk reads "ſkills" as skills
    const fold = (n: string) => n.normalize('NFKC').toLowerCase().normalize('NFKC')
    const hasSkills = (abs: string) => { try { return readdirPinned(abs).some((n) => fold(n) === 'skills') } catch { return true } }
    const children = (abs: string) => { try { return readdirTypesPinned(abs).filter((d) => d.isDirectory()).map((d) => path.join(abs, d.name)) } catch { return null } }
    // groups/<g>/skills and projects/<name>/skills are both skill roots by their path (skills/guard.ts)
    const holder = (n: string | undefined) => fold(n ?? '') === 'groups' || fold(n ?? '') === 'projects'
    const intoGroup = isDir && target.length === 2 && holder(target[0]) && hasSkills(fr.abs)
    const groupOut = isDir && holder(fr.segs[0]) && (
      fr.segs.length === 2 ? hasSkills(fr.abs) : fr.segs.length === 1 ? (children(fr.abs)?.some(hasSkills) ?? true) : false)
    return inAnySkills(fr.rel) || inAnySkills(target.join('/')) || intoGroup || groupOut
  }

  /** `skillMove`: skills/move.ts runMove, which checked write on both places and has the person's yes for exactly these
   * files (the AI's move_skill card or the Skills page): the AI's refusal for skill roots does not apply. `skillGrant`:
   * skill_files' grant for exactly this move (skills/guard.ts takeSkillAction), planned again right before the rename. */
  move(userId: string, from: string, to: string, onExists: 'fail' | 'rename', o: { confirm?: boolean; skillMove?: boolean; skillsOk?: boolean; skillGrant?: string; askWiden?: boolean } & By = {}): { entry: FileEntry } {
    const user = this.principal(userId)
    const rules = this.rules()
    const { fr, target, isDir, managed, same } = this.moveChecks(user, rules, from, to, onExists)
    if (same) return { entry: this.entry(user, rules, fr.segs) }
    // the AI never moves anything into or out of a skill root (skills/, a group's groups/<g>/skills/, a project's
    // projects/<name>/skills/; skills/guard.ts), nor a folder that holds one (touchesSkills), unless the person allowed
    // exactly this move on skill_files' card (a grant for this call, with its card's token checked again right before
    // the rename) or it is move_skill's. What everyone's AI follows changes only through those cards and write / edit's
    // (docs/DECISIONS.md "Group skills", "Skill folders: the AI's file actions"); people on the Files screen (no turn)
    // move as before. A grant names the exact target: never a " (2)" next to a name that is taken
    let grant: SkillActionGrant | null = null
    if (o.turnId != null && !o.skillMove && (o.skillGrant !== undefined || this.touchesSkills(fr, target, isDir))) {
      if (onExists !== 'fail') throw new Denied(SKILL_FILES_REFUSAL)
      grant = takeSkillAction(this.ctx.files, o.skillGrant, { userId, turnId: o.turnId, action: 'move', from: fr.rel, to: target.join('/') })
    }
    // under users/ folder rules are not read: the folder would become private to one person and the rest of the team,
    // admins included, could not see it to move it back. Nobody may do that, owner included (design tab 2 rule 3).
    if (managed && target[0] === 'users') fileError('validation', 'ruleFolderToUsers', { to: 'invalid_path: a group, project or rule folder cannot move under users/' })
    // a project's own folder stays in projects/ (docs/DECISIONS.md "Project contents only for members"): moved out, its
    // project would follow it out of the members-only zone and open to the owner and admins
    if (isDir && fr.segs.length === 2 && inProjectZone(fr.segs) && !(target.length === 2 && inProjectZone(target))) fileError('conflict', 'projectFolderStays', { to: 'project_location' }, { reason: 'project_location' })
    // an ordinary item into the caller's own folder: whoever could read it and cannot any more must be confirmed
    let narrowed = 0
    if (target[0] === 'users' && !(fr.segs[0] === 'users' && fr.segs[1] === target[1])) {
      narrowed = this.lostViewers(rules, user.id, fr.segs, target)
      // (the move confirm also says how many people have files here by their link: files/shares.ts)
      if (narrowed > 0 && !o.confirm) { const linked = linkPeopleIn(this.ctx.db, fr.rel); fileError('conflict', 'audienceNarrowed', undefined, { reason: 'audience_narrowed', lostViewers: narrowed, ...(linked ? { linkPeople: linked } : {}) }) }
    }
    // the other way (QA TC-115, TC-r2b-02): an item moved to where more people can read it is confirmed first, for
    // EVERY client (QA audit 12-02 #65: only the Files screen asked, through askWiden; an app or a script over the HTTP
    // API moved a private file to Company-wide with no question). 409 audience_widened with how many, until the
    // client sends confirm. Not a rename in its own folder, except into a folder its owner shares (a hidden name made
    // plain there: files/folder-shares.ts). askWiden is kept for older clients and changes nothing now. The AI's own
    // moves ask on their cards (tools/file-moves.ts) and pass confirm.
    let widened = 0
    const sameFolder = fr.segs.length === target.length && fr.segs.slice(0, -1).join('/') === target.slice(0, -1).join('/')
    if (!sameFolder || (target[0] === 'users' && shareAbove(this.ctx.db, target))) {
      widened = this.viewersAdded(rules, user.id, fr.segs, target)
      if (widened > 0 && !o.confirm) fileError('conflict', widenedKey(fr.segs, target), undefined, { reason: 'audience_widened', viewersAdded: widened })
    }
    // a project's folder moved to projects/<name> from elsewhere: the project follows it, and the skills in its skills/
    // folder start to count in its chats (docs/DECISIONS.md "Project skills"). Said first, with their names (409
    // project_skills_on unless skillsOk), and each recorded as a skill change once moved
    const switchOn = isDir ? this.skillsSwitchingOn(fr, target) : null
    if (switchOn?.names.length && !o.skillsOk) fileError('conflict', 'projectSkillsOn', undefined, { reason: 'project_skills_on', skills: switchOn.names.slice(0, 20).join('\n'), count: switchOn.names.length })
    const toRel = target.join('/')
    const readers = this.readersOf(rules, fr.segs)
    /** shared files whose grants this move removed (relocate), for their owners' notices once it is done */
    const unshared: UnsharedByMove[] = []
    // the skills below a moved folder whose place as a skill changes with it: each recorded once moved, on or off
    const carried = isDir ? this.carriedSkills(fr, target) : []
    // "I" and a skill's folder renamed (skill_files): the bytes its card showed, made ready as new files beside the
    // target first; they go into place in the move's own step (relocate), so a process that kept the moved files open
    // cannot change the skill, and nothing lands half done. A file whose bytes change (a renamed skill's SKILL.md)
    // keeps its old ones as a version, and is recorded as changed once moved
    const fresh = grant?.fresh ? this.freshTree(target, isDir, grant.fresh, fr.abs) : null
    const changed = grant?.fresh ? this.freshChanges(fr, isDir, grant.fresh) : []
    let aside: string | null = null
    try {
      // the card's plan again, right before the rename: files, hashes, target, readers and editors as shown
      grant?.recheck()
      // the old bytes of a changed file as a version, in the move's own transaction (after its history was moved, so at
      // the new path)
      const inTx = changed.length ? () => { for (const c of changed) saveVersion(this.ctx.db, this.root, [...target, ...c.segs].join('/'), c.old, { userId, turnId: o.turnId ?? null }) } : undefined
      aside = this.relocate(userId, fr, target, isDir, { ...o, narrowed, widened, readers, unshared, ...(fresh ? { fresh } : {}), ...(inTx ? { inTx } : {}) })
    } catch (e) { if (fresh) try { teamFs.rmTree(this.root, fresh) } catch { /* a temp name */ } throw e }
    // what was moved: the files the card showed go; anything else (written after the last check) goes to the trash
    if (aside && grant?.fresh) {
      const was = new Map(changed.map((c) => [c.segs.join('/'), sha256(c.old)]))
      this.settleAside(userId, aside, fr, isDir, new Map(grant.fresh.map((f) => [f.segs.join('/'), was.get(f.segs.join('/')) ?? sha256(f.bytes)])), o.turnId ?? null)
    }
    for (const c of changed) {
      const rel = [...target, ...c.segs].join('/')
      fileEvent(this.ctx.db, { turnId: o.turnId ?? null, userId, path: rel, action: 'update', size: c.bytes.length, sha256: sha256(c.bytes), detail: { tool: o.tool ?? 'file-screen' } })
      this.dropTextCache(rel, false)
      this.publish([{ path: rel, action: 'update', by: this.by(userId), turnId: o.turnId ?? null }])
    }
    if (carried.length) recordCarriedSkills(this.ctx, userId, carried, { turnId: o.turnId ?? null, tool: o.tool ?? null })
    const after = this.rules()
    this.dropSessionsOf(readers.filter((p) => !atLeast(after.access(p, target), 'read')), { path: fr.rel, to: toRel })
    // the owners of shared files whose grants the move removed are told (the removal itself was in the move's step)
    if (unshared.length) fileSharesOf(this.ctx).tellUnshared(unshared)
    // the folder's rules moved with it: who could see where it was is judged by the rules loaded before the move
    this.publish([{ path: toRel, from: fr.rel, action: 'move', by: this.by(userId), turnId: o.turnId ?? null }], rules)
    return { entry: this.entry(user, rules, target) }
  }

  /**
   * The skill entries below a moved folder whose place as a skill changes with it (docs/DECISIONS.md "Skill folders:
   * the AI's file actions", M5): every SKILL.md folder, and in a group's skills folder every .md, of a skills/ folder in
   * the moved folder or one level below it, by its path before and after. `off`: it leaves the skill roots (a project's
   * folder moved out of projects/, a group's out of groups/), `on`: it comes into one, `moved`: it stays one somewhere
   * else (a group's or project's folder renamed). A skills folder itself, or a folder in one, that leaves the skill
   * roots: each skill in it, as stopped (its own file event records the folder: skills/changes.ts skillChangeOf).
   */
  private carriedSkills(fr: { rel: string; abs: string }, target: string[]): CarriedSkill[] {
    const toRel = target.join('/')
    if (inSkills(fr.rel)) {
      // a skills folder itself, or a folder in one, moved out of the skill roots: each skill at or below it stops (its
      // folder event says that the folder moved); within the skill roots its folder event says it all. The skills as
      // the loader finds them (chat/skills.ts skillEntriesOnDisk), single-file skills in subfolders included
      if (inSkills(toRel)) return []
      const root = skillRootOf(fr.rel)!
      const rootRel = fr.rel.split('/').slice(0, root.kind === 'team' ? 1 : 3).join('/')
      const owner = skillOwner(this.ctx, `${fr.rel}/x`)
      return skillEntriesOnDisk(this.root, rootRel).map((e) => `${rootRel}/${e.path}`).filter((p) => p === fr.rel || p.startsWith(fr.rel + '/'))
        .map((p) => ({ from: p, to: toRel + p.slice(fr.rel.length), state: 'off' as const, owner }))
    }
    const dir = (abs: string) => { try { return lstatPinned(abs).isDirectory() } catch { return false } }
    const roots: string[] = []
    if (dir(path.join(fr.abs, SKILLS_DIR))) roots.push(SKILLS_DIR)
    let kids: DirEntry[] = []
    try { kids = readdirTypesPinned(fr.abs) } catch { kids = [] }
    for (const k of kids) if (k.isDirectory() && !k.name.startsWith('.') && dir(path.join(fr.abs, k.name, SKILLS_DIR))) roots.push(`${k.name}/${SKILLS_DIR}`)
    const out: CarriedSkill[] = []
    for (const r of roots) {
      const before = `${fr.rel}/${r}`, after = `${toRel}/${r}`
      const a = inSkills(before), b = inSkills(after)
      if (!a && !b) continue
      // whose skills they were, read now: the group or project follows the folder when it moves
      const owner = a && !b ? skillOwner(this.ctx, `${before}/x`) : undefined
      // the skills as the loader finds them there (as the skills folder it is now, or the one it becomes)
      for (const e of skillEntriesOnDisk(this.root, before, a ? before : after)) out.push({ from: `${before}/${e.path}`, to: `${after}/${e.path}`, state: a && b ? 'moved' : a ? 'off' : 'on', ...(owner ? { owner } : {}) })
    }
    return out
  }

  /** "I": the bytes skill_files' card showed (`files`, segments below the moved folder; [] for a single file), written as
   * new files under a server temp name beside where the move goes (the parent folder exists: the move needs it). */
  private freshTree(target: string[], isDir: boolean, files: { segs: string[]; bytes: Uint8Array; exec?: boolean }[], fromAbs: string): string {
    const tmpSegs = [...target.slice(0, -1), PRODUCT.tmpPrefix + crypto.randomUUID()]
    const tmp = path.join(this.root, ...tmpSegs)
    // every folder and file made through held folders (policy/pinned.ts): a folder swapped for a link meanwhile is refused
    try {
      if (isDir) {
        mkdirAt(this.root, tmpSegs)
        // the folders as they are, empty ones too (a folder's rules or a project may name one); never through a link
        // listed through held folders too: a folder swapped for a link meanwhile is never listed (its names copied)
        const dirs = (from: Dir, segs: string[]) => {
          for (const name of listIn(from)) {
            if (name === '.' || name === '..' || name.includes('/') || !lstatIn(from, name)?.isDirectory()) continue
            mkdirAt(this.root, [...tmpSegs, ...segs, name])
            const child = openChild(from, name)
            try { dirs(child, [...segs, name]) } finally { child.close() }
          }
        }
        withDir(this.root, segsUnder(this.root, fromAbs), (from) => dirs(from, []))
        for (const f of files) {
          if (!f.segs.length || f.segs.some((x) => !x || x === '.' || x === '..' || x.includes('/') || x.includes('\\'))) throw new Denied('bad path in a skill folder')
          writeAt(this.root, [...tmpSegs, ...f.segs], f.bytes, { mode: f.exec ? 0o700 : 0o600, noReplace: true, createDirs: true })
        }
      } else {
        if (files.length !== 1 || files[0]!.segs.length) throw new Denied('bad file in a skill folder')
        writeAt(this.root, tmpSegs, files[0]!.bytes, { mode: files[0]!.exec ? 0o700 : 0o600, noReplace: true, createDirs: false })
      }
    } catch (e) { try { teamFs.rmTree(this.root, tmp) } catch { /* a temp name */ } throw e }
    return tmp
  }

  /**
   * After skill_files placed the card's files (relocate `fresh`): what was moved, put aside under a server temp name.
   * The files the card showed, as they were then (`shown`: hash by path below it), are removed; anything else, written
   * there after the last check (by a dev-environment job, say), goes to the trash at the path it was moved from, where
   * the person can look at it and restore it (never removed for good). A failure here never undoes the move.
   */
  private settleAside(userId: string, aside: string, fr: { rel: string; segs: string[] }, isDir: boolean, shown: Map<string, string>, turnId: string | null) {
    const same = (abs: string, key: string) => { try { return shown.get(key) === sha256(readRegular(abs).bytes) } catch { return false } }
    try {
      if (!isDir) { if (same(aside, '')) { teamFs.unlink(this.root, aside, { missingOk: true }); return } }
      else {
        const prune = (abs: string, segs: string[]) => {
          for (const d of readdirTypesPinned(abs)) {
            const p = path.join(abs, d.name), key = [...segs, d.name].join('/')
            if (d.isDirectory()) { prune(p, [...segs, d.name]); try { teamFs.rmdir(this.root, p) } catch { /* something left in it */ } }
            else if (d.isFile() && same(p, key)) teamFs.unlink(this.root, p, { missingOk: true })
          }
        }
        prune(aside, [])
        if (!readdirPinned(aside).length) { teamFs.rmdir(this.root, aside); return }
      }
      const storage = moveIntoTrash(this.root, [...fr.segs.slice(0, -1), path.basename(aside)])
      const id = newId()
      const size = isDir ? treeSize(path.join(this.root, ...storage.split('/'))).bytes : lstatPinned(path.join(this.root, ...storage.split('/'))).size
      const purgeAt = iso(Date.now() + getTeamSettings(this.ctx.db).trashRetentionDays * DAY)
      this.ctx.db.query('INSERT INTO trash_items (id, original_path, storage_path, size, deleted_by, turn_id, purge_at, kind) VALUES (?,?,?,?,?,?,?,?)')
        .run(id, fr.rel, storage, size, userId, turnId, purgeAt, isDir ? 'folder' : 'file')
      fileEvent(this.ctx.db, { turnId, userId, path: fr.rel, action: 'delete', size, detail: { folder: isDir, trashId: id, leftAfterSkillMove: true } })
      this.ctx.log.warn('files written after a skill placement\'s last check went to the trash', { path: fr.rel, trashId: id })
    } catch (err) { this.ctx.log.warn('moved files not settled after a skill placement', { err, path: fr.rel }) }
  }

  /** The fresh files whose bytes differ from the file they replace (a renamed skill's SKILL.md with its new name line),
   * with the bytes there now (kept as a version). */
  private freshChanges(fr: { rel: string; abs: string }, isDir: boolean, files: { segs: string[]; bytes: Uint8Array }[]): { from: string; segs: string[]; old: Buffer; bytes: Uint8Array }[] {
    const out: { from: string; segs: string[]; old: Buffer; bytes: Uint8Array }[] = []
    for (const f of files) {
      const abs = isDir ? path.join(fr.abs, ...f.segs) : fr.abs
      let old: Buffer
      try { old = readRegular(abs, undefined, lstatPinned(abs)).bytes } catch { continue }
      if (sha256(old) !== sha256(f.bytes)) out.push({ from: isDir ? [fr.rel, ...f.segs].join('/') : fr.rel, segs: f.segs, old, bytes: f.bytes })
    }
    return out
  }

  /**
   * The skills a move of folder `fr` to `target` turns on (docs/DECISIONS.md "Project skills"): `target` is
   * projects/<name>, `fr` is not one already, a live project's folder is `fr` (the project follows it), and its skills/
   * holds SKILL.md folders. Their names and their paths below the folder; null when the move turns nothing on.
   */
  private skillsSwitchingOn(fr: { rel: string; segs: string[]; abs: string }, target: string[]): { names: string[]; paths: string[]; project: { id: string; name: string } } | null {
    const fold = (n: string) => n.normalize('NFC').toLowerCase()
    if (target.length !== 2 || fold(target[0]!) !== 'projects') return null
    if (fr.segs.length === 2 && fold(fr.segs[0]!) === 'projects') return null
    // the live project on that folder, letter case and Unicode form folded (as the guard compares names)
    const k = foldKey(fr.rel)
    const project = (this.ctx.db.query('SELECT id, name, folder_path FROM projects WHERE trashed_with IS NULL ORDER BY created_at, id').all() as { id: string; name: string; folder_path: string }[])
      .find((p) => foldKey(p.folder_path) === k)
    if (!project) return null
    const found = skillsUnder(this.root, fr.rel)
    return found.names.length ? { ...found, project: { id: project.id, name: project.name } } : null
  }


  /**
   * A deleted member's personal folder `fromRel` (users/<id>) goes to `toRel` in the owner's personal folder (the
   * "transfer" of admin/users.ts deleteUser), with the same bookkeeping as a move on the Files screen: version history,
   * folders rows, projects and the text cache follow it, and the file events say where it went. Its chat attachments
   * (.attachments/, uploads/attachments.ts ATTACHMENTS_DIR) are removed first: they go with the chats. There is no
   * access check: nobody can open the folder of a deleted account, and deleting it was the decision. What the member
   * had deleted stays where it was (trash items do not cross the edge of a personal folder, as in move).
   * `actorId`: who deleted the member. The archive folder that holds `toRel` must exist.
   */
  archiveFolder(actorId: string, fromRel: string, toRel: string): void {
    const segs = segsOf(fromRel), target = segsOf(toRel)
    if (segs.length !== 2 || segs[0] !== 'users' || target.length < 3 || target[0] !== 'users' || target[1] === segs[1]) throw new Error(`not a personal folder to archive: ${fromRel} -> ${toRel}`)
    const abs = path.join(this.root, ...segs)
    const st = lstatPinned(abs)
    if (!st.isDirectory() || st.isSymbolicLink()) throw new Error(`not a folder: ${fromRel}`)
    if (fs.existsSync(path.join(this.root, ...target))) throw new Error(`already there: ${toRel}`)
    teamFs.rmTree(this.root, path.join(abs, '.attachments'))
    this.dropTextCache(`${fromRel}/.attachments`, true)
    const before = this.rules()
    this.relocate(actorId, { rel: fromRel, segs, abs }, target, true, { tool: 'member-delete' })
    this.publish([{ path: toRel, from: fromRel, action: 'move', by: this.by(actorId), turnId: null }], before)
  }

  /**
   * The database and disk part of a move, after its checks: the history, folders rows, projects, attachments and
   * trash items of the moved path follow it, two file events record it, then the rename and the text cache. move()
   * checks the caller's access first; archiveFolder() is the server's own move of a deleted member's folder.
   */
  private relocate(userId: string, fr: { rel: string; segs: string[]; abs: string }, target: string[], isDir: boolean, o: By & { narrowed?: number; widened?: number; fresh?: string; inTx?: () => void; onto?: true; readers?: Principal[]; unshared?: UnsharedByMove[] }): string | null {
    const toRel = target.join('/')
    const narrowed = o.narrowed ?? 0
    const widened = o.widened ?? 0
    const db = this.ctx.db
    // `onto` (moveFolderOnto): the target is the empty folder the server just made for this move, and its own folders
    // row (its rules) stays; only a row below it clashes
    if (isDir && toRel.toLowerCase() !== fr.rel.toLowerCase()) {
      const clash = (o.onto
        ? db.query('SELECT path FROM folders WHERE substr(path, 1, length(?) + 1) = ? || \'/\'').get(toRel, toRel)
        : db.query('SELECT path FROM folders WHERE path = ? OR substr(path, 1, length(?) + 1) = ? || \'/\'').get(toRel, toRel, toRel)) as { path: string } | null
      if (clash) fileError('conflict', 'exists', { to: toRel })
    }
    verifyChain(this.root, fr.segs)
    verifyChain(this.root, target, !o.onto)
    const aside = path.join(path.dirname(fr.abs), PRODUCT.tmpPrefix + crypto.randomUUID())
    // DB first, the rename last inside the same transaction: if anything fails nothing has moved
    let renamed = false
    try {
    db.transaction(() => {
      const under = (col: string) => `(${col} = ? OR substr(${col}, 1, length(?) + 1) = ? || '/')`
      // history kept for a file that used to live at the new path: the moved history continues after it
      const moved = db.query(`SELECT DISTINCT path FROM file_versions WHERE ${under('path')}`).all(fr.rel, fr.rel, fr.rel) as { path: string }[]
      for (const m of moved) {
        const np = toRel + m.path.slice(fr.rel.length)
        const top = (db.query('SELECT MAX(version) AS v FROM file_versions WHERE path = ?').get(np) as { v: number | null }).v
        if (top) db.query('UPDATE file_versions SET version = version + ? WHERE path = ?').run(top, m.path)
      }
      // one project per folder: a project inside the moved folder must not land on a folder another project in place
      // still names (one whose folder is gone from disk keeps its path). Two projects that already shared a folder
      // before the rule move together and stay as they are. Projects whose folder is in the trash hold no path.
      if (isDir) {
        const key = (p: string) => volumeKey(p, this.fx.caseInsensitive)
        const inside = db.query(`SELECT folder_path FROM projects WHERE trashed_with IS NULL AND ${under('folder_path')}`).all(fr.rel, fr.rel, fr.rel) as { folder_path: string }[]
        if (inside.length) {
          const others = new Set((db.query(`SELECT folder_path FROM projects WHERE trashed_with IS NULL AND NOT ${under('folder_path')}`).all(fr.rel, fr.rel, fr.rel) as { folder_path: string }[]).map((r) => key(r.folder_path)))
          for (const r of inside) {
            const next = toRel + r.folder_path.slice(fr.rel.length)
            if (key(next) !== key(r.folder_path) && others.has(key(next))) fileError('conflict', 'projectThere', { to: toRel }, { reason: 'project_folder_taken' })
          }
        }
      }
      const re = (table: string, col: string) => db.query(`UPDATE ${table} SET ${col} = ? || substr(${col}, length(?) + 1) WHERE ${under(col)}`).run(toRel, fr.rel, fr.rel, fr.rel, fr.rel)
      // onto: the moved folder's own row (a rule-less marker; moveFolderOnto refused rules and groups) gives way to the
      // target's, which keeps its rules
      if (o.onto) { const own = db.query('SELECT id FROM folders WHERE path = ?').get(fr.rel) as { id: string } | null; if (own) dropFolderRow(db, own.id) }
      re('folders', 'path')
      // projects follow the folder: those in place, and those whose folder went to the trash from inside it while the
      // trash items follow it (below), so that they come back with it. A project whose folder was trashed from the
      // moved folder's own path (another folder) keeps its path.
      const trashFollows = isDir && personalSide(fr.segs) === personalSide(target)
      db.query(`UPDATE projects SET folder_path = ? || substr(folder_path, length(?) + 1) WHERE ${under('folder_path')} AND (trashed_with IS NULL${trashFollows ? " OR trashed_with IN (SELECT id FROM trash_items WHERE restored_at IS NULL AND substr(original_path, 1, length(?) + 1) = ? || '/')" : ''})`)
        .run(toRel, fr.rel, fr.rel, fr.rel, fr.rel, ...(trashFollows ? [fr.rel, fr.rel] : []))
      // a project whose folder left users/ is a team project now: it shares its new chats (docs/DECISIONS.md "Team
      // project chats shared by default"; the column for a rollback build)
      // (onto a new project folder: the share records it itself, routes/chats.ts shareProject)
      if (!o.onto) {
        const moved = (db.query(`SELECT id FROM projects WHERE ${under('folder_path')}`).all(toRel, toRel, toRel) as { id: string }[]).map((r) => r.id)
        if (moved.length) markTeamShares(db, userId, 'moved', moved)
      }
      re('file_versions', 'path')
      // an artifact's row follows its file (artifacts/file-life.ts)
      artifactDocsMoved(db, fr.rel, toRel)
      re('file_versions', 'conflict_path')
      // a shared file's link follows it (files/shares.ts)
      sharesMoved(db, fr.rel, toRel)
      // fewer people can read it where it goes (the readers before, judged by the rules as they are inside this step,
      // the moved folder's rules moved already): the grants of shared files someone else owns go, audited, in this same
      // step, so a move never commits with grants that widen past the new place (review of #979; files/shares.ts)
      if (o.readers?.length) {
        const after = RuleSet.load(db)
        if (o.readers.some((p) => !atLeast(after.access(p, target), 'read'))) o.unshared?.push(...sharesNarrowedByMove(db, userId, toRel))
      }
      re('attachments', 'path')
      // items trashed from inside the moved folder: their place to go back to moves with it. Otherwise the trash checks
      // write access on the old path (no rule there any more: the group stops seeing its own trash), and a restore
      // recreates the old name, or lands in whatever folder took that name since (another group's).
      // Only while the folder stays on the same side of a personal folder's edge (team folders, or one person's own
      // users/<id>/): a file someone deleted in their personal folder stays theirs when they share the folder by
      // moving it into a team folder, and what the team deleted stays the team's when someone moves the folder into
      // their personal folder. Otherwise the whole team saw and restored a file the owner had deleted on purpose
      // before sharing the folder (security review r3).
      // Only what was inside the folder: a trashed file or folder that merely had the moved entry's own path was
      // another one and stays where it was deleted.
      if (isDir && personalSide(fr.segs) === personalSide(target)) {
        db.query("UPDATE trash_items SET original_path = ? || substr(original_path, length(?) + 1) WHERE restored_at IS NULL AND substr(original_path, 1, length(?) + 1) = ? || '/'")
          .run(toRel, fr.rel, fr.rel, fr.rel)
      }
      fileEvent(db, { turnId: o.turnId ?? null, userId, path: fr.rel, action: 'delete', detail: { movedTo: toRel, folder: isDir, tool: o.tool ?? 'file-screen' } })
      fileEvent(db, { turnId: o.turnId ?? null, userId, path: toRel, action: 'create', detail: { movedFrom: fr.rel, folder: isDir, tool: o.tool ?? 'file-screen', ...(narrowed ? { audienceNarrowed: narrowed } : {}), ...(widened ? { audienceWidened: widened } : {}) } })
      const toAbs = path.join(this.root, ...target)
      // the caller's own rows, in the same transaction (the rename is the last step)
      o.inTx?.()
      if (o.onto) {
        // onto the empty folder made for it: POSIX rename(2) replaces an empty folder in one step, so the target never
        // goes missing and the files land under its rules at once. Windows refuses that: there the empty folder goes
        // first and comes back if the rename fails (the database part rolls back with it)
        if (process.platform !== 'win32') teamFs.rename(this.root, fr.abs, toAbs)
        else {
          rmdirPinned(toAbs)
          try { renamePinned(fr.abs, toAbs) } catch (e) { try { mkdirPinned(toAbs, 0o700) } catch {} throw e }
        }
        renamed = true
      } else if (!o.fresh) teamFs.rename(this.root, fr.abs, toAbs)
      else {
        // skill_files: the new files (the card's bytes) go where the move goes, and what moved is put aside to be
        // removed: either both happen or neither (the database part rolls back with them)
        teamFs.rename(this.root, o.fresh, toAbs)
        try { teamFs.rename(this.root, fr.abs, aside, { noReplace: true }) } catch (e) {
          // the card's files never stay without the move: put back, or else removed
          try { teamFs.rename(this.root, toAbs, o.fresh, { noReplace: true }) } catch { try { teamFs.rmTree(this.root, toAbs) } catch { /* left */ } }
          throw e
        }
      }
    })()
    } catch (e) {
      // onto: renamed, but the transaction did not commit (its COMMIT failed, say): the folder goes back where the
      // database still says it is, so nothing is left where its caller would take the empty folder away again
      const gone = (abs: string) => { try { lstatPinned(abs); return false } catch { return true } }
      if (renamed || (o.onto && gone(fr.abs) && !gone(path.join(this.root, ...target)))) {
        try { teamFs.rename(this.root, path.join(this.root, ...target), fr.abs, { noReplace: true }); if (process.platform !== 'win32') mkdirAt(this.root, target) } catch (err) {
          this.ctx.log.error('a folder moved onto a project folder could not go back after the move failed', { from: fr.rel, to: toRel, err: String((err as Error)?.message ?? err) })
        }
      }
      throw e
    }
    this.hookSafe(userId, path.join(this.root, ...target))
    this.moveTextCache(fr.rel, toRel, isDir)
    // what was moved, put aside: the caller settles it (settleAside)
    return o.fresh ? aside : null
  }

  /**
   * For the AI's move_files / copy_files (tools/file-moves.ts), before anything changes: how many other active people
   * could read the items in `toFolder` and cannot read all of them now (added), and, for a move, how many can read one
   * of them now and could not in `toFolder` (lost). Counted once per person, never named. Every path is checked like
   * the move / copy itself (a path the caller may not use throws: the tool checks them one by one first). `total`: the
   * active people other than the caller who can read `toFolder` (the same count, so the card's "n more" and the AI's
   * "m in all" come from one pass, QA TC-cards-8).
   */
  audienceChange(userId: string, from: string[], toFolder: string, mode: 'move' | 'copy'): { added: number; lost: number; total: number; fingerprint: string; isNew: boolean; folder: string } {
    const user = this.principal(userId)
    const rules = this.rules()
    const srcs = from.map((f) => authorize(this.fx, rules, user, f, mode === 'move' ? 'write' : 'read', { mustExist: true }).segs)
    // a folder that is not there yet is made by the tool (ensureFolder) after the card: its readers are those its
    // nearest existing folder's rules give it (a new folder has no rules of its own), under the same write check as a
    // new file's folders (docs/DECISIONS.md "move_files and copy_files make the target folder")
    const to = authorize(this.fx, rules, user, toFolder, 'write', { mustExist: false, createDirs: true })
    if (to.exists && !to.st!.isDirectory()) throw new ToolError('not a folder', 'not_folder')
    let added = 0, lost = 0, total = 0
    const audience: string[] = []
    // the folder rules, and a folder share's people (a private file moved into a folder its owner shares: "N more")
    const reads = readerCheck(this.ctx.db, rules)
    for (const p of activePeople(this.ctx.db)) {
      if (p.id === user.id) continue
      const sees = reads(p, to.segs)
      audience.push(JSON.stringify([p.id, sees, srcs.map(s => reads(p, s))]))
      if (sees) total++
      if (sees && srcs.some((s) => !reads(p, s))) added++
      if (mode === 'move' && !sees && srcs.some((s) => reads(p, s))) lost++
    }
    // Compare identities as well as counts without exposing reader names to the tool.
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(audience.sort())).digest('hex')
    return { added, lost, total, fingerprint, isNew: !to.exists, folder: to.rel }
  }

  /** How many active people other than `userId` can read at least one of `rels` now (the folder rules and folder
   * shares, as audienceChange counts them). A path `userId` may not read, or one that is not there, adds nobody. For
   * the AI's card before many moves or renames in places other people use (tools/file-moves.ts, QA TC-r2u-25). */
  othersReading(userId: string, rels: readonly string[], o: { any?: boolean } = {}): number {
    const user = this.principal(userId)
    const rules = this.rules()
    const segs: string[][] = []
    for (const rel of rels) { try { segs.push(authorize(this.fx, rules, user, rel, 'read', { mustExist: false }).segs) } catch { /* nobody */ } }
    if (!segs.length) return 0
    const reads = readerCheck(this.ctx.db, rules)
    let n = 0
    // `any`: stop at the first one (is anyone else there at all)
    for (const p of activePeople(this.ctx.db)) if (p.id !== user.id && segs.some((s) => reads(p, s)) && (++n, o.any)) break
    return n
  }
  /** Which of `rels` someone other than `userId` can read now: the people and the rules loaded once, the first reader
   * found ends a path's check (rename_files names up to 500 paths). */
  readByOthers(userId: string, rels: readonly string[]): string[] {
    const user = this.principal(userId)
    const rules = this.rules()
    const reads = readerCheck(this.ctx.db, rules)
    const people = activePeople(this.ctx.db).filter((p) => p.id !== user.id)
    const out: string[] = []
    for (const rel of rels) {
      let segs: string[]
      try { segs = authorize(this.fx, rules, user, rel, 'read', { mustExist: false }).segs } catch { continue }
      if (people.some((p) => reads(p, segs))) out.push(rel)
    }
    return out
  }

  /**
   * The AI's move_files / copy_files into a folder that is not there yet (docs/DECISIONS.md "move_files and copy_files
   * make the target folder"): the missing folders are made one by one under the same checks as a new file's folders
   * (write access, names, look-alike names: authorize createDirs). Before, the AI was told to write a README.md into a
   * new folder first, a file nobody asked for. Returns the folder as on disk and the folders made (none when it was
   * there); the caller records them once something went in (recordFolders), or takes them away again (dropFolders).
   */
  ensureFolder(userId: string, rel: string): { path: string; created: string[] } {
    const user = this.principal(userId)
    const rules = this.rules()
    const r = authorize(this.fx, rules, user, composedPath(rel), 'write', { mustExist: false, createDirs: true })
    if (r.exists) {
      if (!r.st!.isDirectory()) throw new ToolError('not a folder', 'not_folder')
      return { path: r.rel, created: [] }
    }
    const created: string[] = []
    try {
      for (let i = r.existing; i < r.segs.length; i++) {
        const segs = r.segs.slice(0, i + 1)
        try { mkdirAt(this.root, segs) } catch (e: any) { if (e.code !== 'EEXIST') throw e; continue }
        created.push(segs.join('/'))
      }
    } catch (e) { this.dropFolders(created); throw e }
    return { path: r.rel, created }
  }
  /** The folders ensureFolder made, each a new folder of this turn in the file history and on the Files screen. */
  recordFolders(userId: string, created: string[], o: By = {}) {
    for (const at of created) fileEvent(this.ctx.db, { turnId: o.turnId ?? null, userId, path: at, action: 'create', detail: { folder: true, tool: o.tool ?? 'file-screen' } })
    if (created.length) this.publish(created.map((p) => ({ path: p, action: 'mkdir' as const, by: this.by(userId), turnId: o.turnId ?? null })))
  }
  /** The folders ensureFolder made, taken away again while still empty (nothing went in), the deepest first. */
  dropFolders(created: string[]) {
    for (const at of [...created].reverse()) { try { rmdirAt(this.root, at.split('/')) } catch { /* not empty, or gone: left */ } }
  }

  // ---------------- copy: sharing a personal file / project (design tab 2 rule 3, tab 4 POST /api/files/copy) ----------------
  /** Active people other than `self` who could read `to` and cannot read `from` (counted, never named). */
  private viewersAdded(rules: RuleSet, self: string, from: string[], to: string[]): number {
    let n = 0
    // (a folder share's people count as readers: files/share-readers.ts)
    const reads = readerCheck(this.ctx.db, rules)
    for (const p of activePeople(this.ctx.db)) {
      if (p.id === self) continue
      if (reads(p, to) && !reads(p, from)) n++
    }
    return n
  }

  /**
   * Copy one file the caller can read to `to` (a new name in a folder the caller can write). Sibling-name and conflict
   * rules as for uploads: onExists rename (default) -> "name (2).ext"; replace -> the current file becomes a version, or,
   * when baseSha256 no longer matches it, the copy is saved as a conflict copy next to it; fail -> 409.
   * dryRun: nothing is copied; how many more people would see the copy than see the original.
   * A source the caller cannot read answers exactly like a missing one (not_found).
   */
  async copy(userId: string, from: string, to: string, o: { baseSha256?: string | null; dryRun?: boolean; onExists?: 'fail' | 'replace' | 'rename'; skillGrant?: string; confirm?: boolean } & By = {}): Promise<{ path: string; sha256: string } | { viewersAdded: number }> {
    let user = this.principal(userId)
    let rules = this.rules()
    const fr = authorize(this.fx, rules, user, from, 'read', { mustExist: true })
    if (fr.st!.isDirectory()) throw new ToolError('folder', 'is_folder')
    const st = checkRegular(fr.abs)
    if (st.size > COPY_MAX_BYTES) fileError('payload_too_large', 'tooLarge')
    const typed = segsOf(to.normalize('NFC'))
    const name = typed[typed.length - 1] ?? ''
    const bad = badSegment(name)
    if (!name || bad) fileError('validation', 'badName', { to: bad || 'empty name' })
    refuseKept(name, 'to')
    const pr = authorize(this.fx, rules, user, typed.slice(0, -1).join('/'), 'write', { mustExist: true })
    if (!pr.st!.isDirectory()) throw new ToolError('not a folder', 'not_folder')
    let r = authorize(this.fx, rules, user, [...pr.segs, name].join('/'), 'write', { mustExist: false })
    // the AI never copies into or out of a skill root (skills/, a group's or a project's skills; as move above) without
    // the person's yes for exactly this copy on skill_files' card (a grant for this call, its card's plan checked again
    // right before the copy, never next to a name that is taken). People on the Files screen (no turn) copy as before
    let grant: SkillActionGrant | null = null
    if (o.turnId != null && (o.skillGrant !== undefined || inAnySkills(r.rel) || inAnySkills(fr.rel))) {
      if ((o.onExists ?? 'rename') !== 'fail' || o.dryRun) throw new Denied(SKILL_FILES_REFUSAL)
      grant = takeSkillAction(this.ctx.files, o.skillGrant, { userId, turnId: o.turnId, action: 'copy', from: fr.rel, to: r.rel })
    }
    const added0 = this.viewersAdded(rules, user.id, fr.segs, r.segs)
    if (o.dryRun) return { viewersAdded: added0 }
    // the AI's copy is a new file the AI puts into a team folder: the one check (files/office-exit.ts), by its content,
    // with only a replaced file (as this caller last saw it, baseSha256) vouching for what it already held
    if (o.turnId != null) await assertSafeTeamPath(name, fr.abs, (o.onExists === 'replace' && r.exists) ? replacedAsRead(r.abs, o.baseSha256 ?? undefined) : null, undefined, { writeBack: false })
    // where more people will see it: the person's yes first (the dry run's count on the Files screen, the AI's card), for
    // every client (QA audit 12-02 #65: a copy out of a personal folder into Company-wide went through for anyone who
    // skipped the dry run; 409 audience_widened without confirm)
    this.assertWidenConfirmed(fr.segs, r.segs, added0, o.confirm)
    // with a plan, the team disk near full or over the plan's limit (system/storage.ts): a tool gets a tool error, the
    // Files screen a 507. A server with no plan has no check here, as before.
    if (currentPlan()) { if (o.tool) assertStorageRoomForAI(st.size); else assertStorageRoom(st.size) }
    const onExists = o.onExists ?? 'rename'
    let replaced = false
    let conflictOf: string | null = null
    // refused before anything is copied (and again after: the copy is awaited)
    if (r.exists && (r.st!.isDirectory() || onExists === 'fail')) fileError('conflict', 'exists', { to: r.rel })
    if (r.exists && r.rel === fr.rel && onExists === 'replace') fileError('conflict', 'exists', { to: r.rel })
    // the copy is made first, off the event loop, under a temp name next to where it goes (a clone on APFS; bytes on
    // ext4); from the fresh look at the name below to the rename, every step is synchronous, so a name checked free is
    // still free when the copy appears there
    const inc = await stageTeamCopy(this.root, fr.abs, pr.segs)
    let out: fs.Stats
    let added = added0
    try {
      // the rules and the person as they are now (the copy may have taken minutes): may they still write here, and
      // did the folder get more readers meanwhile (the yes is asked again)
      user = this.principal(userId)
      rules = this.rules()
      r = authorize(this.fx, rules, user, [...pr.segs, name].join('/'), 'write', { mustExist: false })
      added = this.viewersAdded(rules, user.id, fr.segs, r.segs)
      if (added > added0) this.assertWidenConfirmed(fr.segs, r.segs, added, o.confirm)
      let placed = false
      if (r.exists) {
        if (r.st!.isDirectory() || onExists === 'fail') fileError('conflict', 'exists', { to: r.rel })
        if (r.rel === fr.rel && onExists === 'replace') fileError('conflict', 'exists', { to: r.rel })
        if (onExists === 'rename') r = authorize(this.fx, rules, user, [...pr.segs, freeName(pr.abs, name, false, (n) => siblingVisible(this.fx, rules, user, pr.segs, n))].join('/'), 'write', { mustExist: false })
        else {
          const target = r
          const res = await this.replacing(target, {
            userId, kind: 'edit', incoming: async () => inc,
            skip: (cur) => (o.baseSha256 && o.baseSha256 !== cur ? true : undefined),
            // the card's plan again, right before the copy is put in place (the snapshot in the same step)
            check: () => grant?.recheck(),
          })
          if (res.replaced) { replaced = true; placed = true }
          else {
            // changed since the caller looked at it: keep it, put the copy next to it (tab 2 "동시 수정")
            let cn = conflictCopyName(name, user.name, new Date(), teamDefaultLocale(this.ctx.db), teamTimeZone(this.ctx.db))
            if (badSegment(cn)) cn = `conflict-${Date.now()}-${name}`
            conflictOf = r.rel
            r = authorize(this.fx, rules, user, [...pr.segs, freeName(pr.abs, cn)].join('/'), 'write', { mustExist: false })
          }
        }
      }
      if (!placed) {
        // the card's plan again, right before the copy
        grant?.recheck()
        commitStaged(inc, r.segs)
      }
      out = inc.st
    } finally { abortStaged(inc) }
    const sha = await this.sha(path.join(this.root, ...r.segs), lstatPinned(path.join(this.root, ...r.segs)))
    // a conflict copy is told to both people and listed in the original's history, like a conflicting save
    const turnId = o.turnId ?? null, tool = o.tool ?? 'file-screen'
    if (conflictOf) recordConflictCopy(this.ctx.db, this.ctx.files.events, { original: conflictOf, copy: r.rel, userId, turnId, size: out.size, sha256: sha, tool })
    fileEvent(this.ctx.db, { turnId, userId, path: r.rel, action: 'create', size: out.size, sha256: sha, detail: { sourcePaths: [fr.rel], widened: added > 0, replaced, tool, ...(conflictOf ? { conflictCopyOf: conflictOf } : {}) } })
    this.extractText(r.rel)
    this.publish([{ path: r.rel, action: replaced ? 'update' : 'create', by: this.by(userId), turnId }])
    return { path: r.rel, sha256: sha }
  }

  /**
   * A skill copied to another level (skills/move.ts runCopy, after the person's yes on its card or the Skills page):
   * `files` are the bytes the card was bound to (by their hashes), placed at `to`, a folder (`folder`: a SKILL.md folder,
   * each file at `segs` inside it) or a single file that is not there yet, where the caller may write. Built under a
   * server temp name beside it, then renamed into place. One event for it, with where it was copied from (`copiedFrom`:
   * skills/changes.ts lists it as the change's `from`; null for a person's own skill, never named to others).
   */
  writeSkillCopy(userId: string, from: string | null, to: string, files: { segs: string[]; bytes: Uint8Array }[], o: { folder: boolean; turnId?: string | null; tool?: string }): void {
    const user = this.principal(userId)
    const rules = this.rules()
    const tr = authorize(this.fx, rules, user, to, 'write', { mustExist: false })
    if (tr.exists) fileError('conflict', 'exists', { to: tr.rel })
    const size = files.reduce((n, f) => n + f.bytes.length, 0)
    if (currentPlan()) { if (o.turnId != null) assertStorageRoomForAI(size); else assertStorageRoom(size) }
    this.placeTree(tr, files, o.folder)
    const turnId = o.turnId ?? null
    fileEvent(this.ctx.db, { turnId, userId, path: tr.rel, action: 'create', size, detail: { folder: o.folder, copiedFrom: from, ...(from ? { sourcePaths: [from] } : {}), ...(o.folder ? { files: files.length } : {}), tool: o.tool ?? 'skill_copy' } })
    for (const f of files) this.extractText(o.folder ? [...tr.segs, ...f.segs].join('/') : tr.rel)
    this.publish([{ path: tr.rel, action: o.folder ? 'mkdir' : 'create', by: this.by(userId), turnId }])
  }

  /**
   * skill_files' "I" for a copy (skills/folder-actions.ts): `files`, the bytes its card showed (a SKILL.md folder's
   * files, or one media file), placed at `to` in a skill root as new files, only with the grant for exactly this
   * placement (its card's plan checked again right before the rename into place). The folders above it are made when a
   * skills folder is not there yet. One event for it, with where it was copied from (`from`: skills/changes.ts lists it
   * as the change's `from`).
   */
  placeSkillTree(userId: string, from: string, to: string, files: { segs: string[]; bytes: Uint8Array; exec?: boolean }[], o: { folder: boolean; turnId: string; tool: string; skillGrant: string }): { path: string } {
    const user = this.principal(userId)
    const rules = this.rules()
    const tr = authorize(this.fx, rules, user, to, 'write', { mustExist: false, createDirs: true })
    if (tr.exists) fileError('conflict', 'exists', { to: tr.rel })
    const grant = takeSkillAction(this.ctx.files, o.skillGrant, { userId, turnId: o.turnId, action: 'place', from, to: tr.rel })
    const size = files.reduce((n, f) => n + f.bytes.length, 0)
    if (currentPlan()) assertStorageRoomForAI(size)
    // a project's first skill: its skills folder is made (it has no rules of its own, so its folder's rules apply), and
    // taken away again when nothing is placed (never an empty skills folder left behind)
    const parent = tr.segs.slice(0, -1)
    const parentAbs = path.join(this.root, ...parent)
    verifyChain(this.root, parent, true)
    const made = !fs.existsSync(parentAbs)
    if (made) mkdirAt(this.root, parent)
    try { this.placeTree(tr, files, o.folder, () => grant.recheck()) } catch (e) { if (made) this.dropEmptySkillsFolder(parent.join('/')); throw e }
    fileEvent(this.ctx.db, { turnId: o.turnId, userId, path: tr.rel, action: 'create', size, detail: { folder: o.folder, copiedFrom: from, sourcePaths: [from], ...(o.folder ? { files: files.length } : {}), tool: o.tool } })
    for (const f of files) this.extractText(o.folder ? [...tr.segs, ...f.segs].join('/') : tr.rel)
    this.publish([{ path: tr.rel, action: o.folder ? 'mkdir' : 'create', by: this.by(userId), turnId: o.turnId }])
    return { path: tr.rel }
  }

  /** Files built under a server temp name beside `tr`, then renamed into place (`folder`: each at its segments inside
   * it; else the one file). `last`: run right before the rename (a card's plan checked again). Nothing is left when
   * anything fails. */
  private placeTree(tr: Authorized, files: { segs: string[]; bytes: Uint8Array; exec?: boolean }[], folder: boolean, last?: () => void) {
    const tmpSegs = [...tr.segs.slice(0, -1), PRODUCT.tmpPrefix + crypto.randomUUID()]
    const tmp = path.join(this.root, ...tmpSegs)
    // built and placed through held folders (policy/pinned.ts)
    try {
      if (folder) {
        mkdirAt(this.root, tmpSegs)
        for (const f of files) {
          if (!f.segs.length || f.segs.some((s) => !s || s === '.' || s === '..' || s.includes('/') || s.includes('\\'))) throw new Denied('bad path in a skill copy')
          writeAt(this.root, [...tmpSegs, ...f.segs], f.bytes, { mode: f.exec ? 0o700 : 0o600, noReplace: true, createDirs: true })
        }
      } else writeAt(this.root, tmpSegs, files[0]?.bytes ?? new Uint8Array(), { mode: files[0]?.exec ? 0o700 : 0o600, noReplace: true, createDirs: false })
      verifyChain(this.root, tr.segs, true)
      if (fs.existsSync(tr.abs)) fileError('conflict', 'exists', { to: tr.rel })
      last?.()
      teamFs.rename(this.root, tmp, tr.abs, { noReplace: true })
    } catch (e) { try { teamFs.rmTree(this.root, tmp) } catch { /* a temp name */ } throw e }
  }

  /** skill_files' "I" into a skills folder that is not there yet (a project's first skill): made now, right before the
   * move, under the same write check as any new folder; true when it was made (dropEmptySkillsFolder takes it away
   * again when the move then fails: never an empty skills folder left behind). */
  ensureSkillsFolder(userId: string, rel: string): boolean {
    const user = this.principal(userId)
    const r = authorize(this.fx, this.rules(), user, rel, 'write', { mustExist: false })
    if (r.exists) return false
    const k = (n: string | undefined) => (n ?? '').normalize('NFC').toLowerCase()
    const rootFolder = (r.segs.length === 1 && k(r.segs[0]) === SKILLS_DIR) || (r.segs.length === 3 && (k(r.segs[0]) === 'groups' || k(r.segs[0]) === 'projects') && k(r.segs[2]) === SKILLS_DIR)
    if (!rootFolder) throw new Denied(SKILL_FILES_REFUSAL)
    teamFs.mkdir(this.root, r.abs)
    return true
  }
  /** The skills folder ensureSkillsFolder made, taken away again while it is still empty. */
  /**
   * Remove the caller's folder `rel` only while it is empty (the folder of a project that 되돌리기 took back right after
   * making it: routes/chats.ts deleteProject ifEmpty). rmdir, never recursive: a file saved there in the moment since
   * keeps the folder, and nothing is lost. false when it stayed.
   */
  removeEmptyFolder(userId: string, rel: string): boolean {
    let r: Authorized
    try { r = authorize(this.fx, this.rules(), this.principal(userId), rel, 'write', { mustExist: true }) } catch { return false }
    // only inside my own personal folder, never the folder itself
    if (r.segs[0] !== 'users' || r.segs[1] !== userId || r.segs.length < 3) return false
    if (!r.st!.isDirectory() || r.st!.isSymbolicLink()) return false
    try { teamFs.rmdir(this.root, r.abs) } catch { return false }
    fileEvent(this.ctx.db, { turnId: null, userId, path: r.rel, action: 'delete', detail: { folder: true, empty: true, tool: 'file-screen' } })
    this.publish([{ path: r.rel, action: 'delete', by: this.by(userId), turnId: null }])
    return true
  }

  dropEmptySkillsFolder(rel: string) {
    try { rmdirAt(this.root, rel.split('/')) } catch { /* not empty, or gone: left */ }
  }

  /**
   * Copy a whole folder the caller can read into `toParent` (a folder the caller can write), under the same name
   * (" (2)" when taken). Only what the caller can read is copied (links, hard links, odd names and hidden entries are
   * left out); at most `limits` files / bytes (413 beyond). Built under a hidden temp name, then renamed into place.
   * One file_events row for the whole copy (create {folder, sourcePaths}); the files inside get none. The history walk
   * (files/timeline.ts fileTimelineWalk) follows a file inside to its source through that row, so the outside mark of
   * the source's content and names goes with the copy (chat/turn.ts noteOwnReads, noteOwnNames).
   */
  async copyFolderTree(userId: string, from: string, toParent: string, o: { dryRun?: boolean; maxFiles?: number; maxBytes?: number; confirm?: boolean } = {}): Promise<{ path: string; files: number; bytes: number } | { viewersAdded: number }> {
    const user = this.principal(userId)
    const rules = this.rules()
    const fr = authorize(this.fx, rules, user, from, 'read', { mustExist: true })
    if (!fr.st!.isDirectory()) throw new ToolError('not a folder', 'not_folder')
    const pr = authorize(this.fx, rules, user, toParent, 'write', { mustExist: true })
    if (!pr.st!.isDirectory()) throw new ToolError('not a folder', 'not_folder')
    if (pr.rel === fr.rel || isUnder(fr.rel, pr.rel)) fileError('validation', 'intoItself', { toParent })
    // the name comes from the caller's own folder: step around only siblings they can see (a hidden one is refused
    // by authorize() like a missing name, so the " (2)" never tells them it exists). Also around every path a project
    // names: a project whose folder vanished from disk another way than the trash still takes a folder made at its
    // path, which would then carry its instructions and be admin-only to move (one project per folder,
    // docs/DECISIONS.md "Projects: a folder with instructions"). A project whose folder is in the trash holds no path,
    // but stepping around it too costs nothing. The caller learns only that some project names the path, never which.
    const projectKeys = new Set((this.ctx.db.query('SELECT folder_path FROM projects').all() as { folder_path: string }[]).map((r) => volumeKey(r.folder_path, this.fx.caseInsensitive)))
    const name = freeName(pr.abs, fr.segs[fr.segs.length - 1]!, true, (n) => siblingVisible(this.fx, rules, user, pr.segs, n), (n) => projectKeys.has(volumeKey([...pr.segs, n].join('/'), this.fx.caseInsensitive)))
    const tr = authorize(this.fx, rules, user, [...pr.segs, name].join('/'), 'write', { mustExist: false })
    const added = this.viewersAdded(rules, user.id, fr.segs, tr.segs)
    if (o.dryRun) return { viewersAdded: added }
    this.assertWidenConfirmed(fr.segs, tr.segs, added, o.confirm)
    const { files, bytes } = await this.copyTree(user, rules, fr, pr.abs, (tmp) => {
      // checked before the copies were made (they are awaited, maybe for minutes): looked at again right before the
      // rename, with the rules as they are now: the name still free, the person may still write there, and a folder
      // that got more readers meanwhile asks the yes again
      if (fs.existsSync(tr.abs)) fileError('conflict', 'exists', { to: tr.rel })
      const nowRules = this.rules(), nowUser = this.principal(userId)
      authorize(this.fx, nowRules, nowUser, tr.rel, 'write', { mustExist: false })
      const nowAdded = this.viewersAdded(nowRules, nowUser.id, fr.segs, tr.segs)
      if (nowAdded > added) this.assertWidenConfirmed(fr.segs, tr.segs, nowAdded, o.confirm)
      teamFs.rename(this.root, tmp, tr.abs, { noReplace: true })
    }, o)
    this.hookSafe(userId, tr.abs)
    fileEvent(this.ctx.db, { turnId: null, userId, path: tr.rel, action: 'create', size: bytes, detail: { folder: true, sourcePaths: [fr.rel], widened: added > 0, files: files.length, tool: 'file-screen' } })
    for (const f of files) this.extractText([...tr.segs, ...f.segs].join('/'))
    this.publish([{ path: tr.rel, action: 'mkdir', by: this.by(userId), turnId: null }])
    return { path: tr.rel, files: files.length, bytes }
  }

  /**
   * The readable files and listable folders of `fr`, copied into a temporary folder made in `intoAbs` (a server temp
   * name: nobody sees it), which `place` then puts where it goes. Walked without following anything; refused past
   * `maxFiles` / `maxBytes`; the temporary folder goes again when anything fails.
   */
  private async copyTree(user: Principal, rules: RuleSet, fr: Authorized, intoAbs: string, place: (tmp: string) => void, o: { maxFiles?: number; maxBytes?: number }): Promise<{ files: { segs: string[]; size: number }[]; bytes: number }> {
    const maxFiles = o.maxFiles ?? SHARE_MAX_FILES, maxBytes = o.maxBytes ?? SHARE_MAX_BYTES
    // what to copy: readable regular files and listable folders, walked without following anything
    const dirs: string[][] = [], files: { segs: string[]; size: number; st: fs.Stats }[] = []
    let bytes = 0
    const walk = (segs: string[]) => {
      for (const e of readdirTypesPinned(path.join(this.root, ...fr.segs, ...segs))) {
        if (hiddenEntry(e.name, fr.segs.length + segs.length) || badSegment(e.name) || e.isSymbolicLink()) continue
        const rel = [...segs, e.name]
        const abs = path.join(this.root, ...fr.segs, ...rel)
        let st: fs.Stats
        try { st = lstatPinned(abs) } catch { continue }
        if (st.isDirectory()) {
          if (!atLeast(rules.access(user, [...fr.segs, ...rel]), 'read')) continue
          dirs.push(rel)
          walk(rel)
        } else if (st.isFile() && st.nlink === 1 && atLeast(rules.access(user, [...fr.segs, ...rel]), 'read')) {
          files.push({ segs: rel, size: st.size, st })
          bytes += st.size
          if (files.length > maxFiles || bytes > maxBytes) fileError('payload_too_large', 'tooLarge')
        }
      }
    }
    walk([])
    if (currentPlan()) assertStorageRoom(bytes)
    const tmpSegs = [...segsUnder(this.root, intoAbs), PRODUCT.tmpPrefix + crypto.randomUUID()]
    const tmp = path.join(this.root, ...tmpSegs)
    mkdirAt(this.root, tmpSegs)
    try {
      for (const d of dirs) mkdirAt(this.root, [...tmpSegs, ...d])
      for (const f of files) {
        // each source opened through its held folders and copied from that descriptor, off the event loop; each copy
        // made in its held folder (policy/pinned.ts): a folder swapped for a link on either side is refused, never followed
        const copied = await copyTeamFile(this.root, path.join(this.root, ...fr.segs, ...f.segs), [...tmpSegs, ...f.segs.slice(0, -1)], f.segs[f.segs.length - 1]!, () => {}, false)
        // the file copied is the one walked and checked above (same inode), not one swapped in since
        if (copied.ino !== f.st.ino || copied.dev !== f.st.dev) throw new Denied(CHANGED)
      }
      place(tmp)
    } catch (e) { try { teamFs.rmTree(this.root, tmp) } catch { /* a temp name */ } throw e }
    return { files, bytes }
  }

  /**
   * Take back a folder that copyFolderTree() made in this request when the request's next step failed (sharing a
   * project refuses a folder another project names, routes/chats.ts): removed for good, not through the trash, so
   * nothing of it stays behind for an old project to take over. The copy holds only folders and files this request
   * made.
   */
  discardCopy(userId: string, rel: string) {
    const segs = segsOf(rel)
    verifyChain(this.root, segs)
    teamFs.rmTree(this.root, path.join(this.root, ...segs))
    this.dropTextCache(rel, true)
    fileEvent(this.ctx.db, { turnId: null, userId, path: rel, action: 'delete', detail: { folder: true, discarded: true, tool: 'file-screen' } })
    this.publish([{ path: rel, action: 'delete', by: this.by(userId), turnId: null }])
  }

  /**
   * Move the caller's personal project folder `from` (users/<me>/...) onto `to`, the empty team project folder
   * projects/<name> the server just made for it with its members' rules (routes/chats.ts shareProject: sharing a
   * personal project moves its files, docs/DECISIONS.md "Making a project"). As a move on the Files screen (relocate:
   * history, attachments, projects and the text cache follow; what I deleted from it stays in my own trash): the
   * database part and the rename in one transaction, so either all of it moved or nothing did and the folder is where
   * it was. `to` keeps its folders row and rules, so the files are the members' alone the moment they arrive. `inTx`
   * runs in that transaction right before the rename (the project's own row). A folder row with rules or a group below
   * `from` (rules are not read under users/; moved, they would start to count) refuses the move. `into: 'shared'`: onto
   * `shared/<name>` instead, the folder the server made for a chat's synced folder when the chat is shared by name, with
   * the chat's rules (sync/chat-folder.ts; docs/decisions/20261205-folder-sync-solo.md).
   */
  moveFolderOnto(userId: string, from: string, to: string, inTx: () => void, o: { into?: 'projects' | 'shared' } = {}): { files: number; bytes: number } {
    const user = this.principal(userId)
    const rules = this.rules()
    const fr = authorize(this.fx, rules, user, from, 'write', { mustExist: true })
    if (!fr.st!.isDirectory() || fr.st!.isSymbolicLink()) throw new ToolError('not a folder', 'not_folder')
    if (fr.segs[0] !== 'users' || fr.segs[1] !== user.id || fr.segs.length < 3) throw new Denied('only a folder in my own personal folder moves onto a project folder')
    this.assertMovable(fr.segs)
    this.assertSubtreeWritable(user, rules, fr.segs)
    const tr = authorize(this.fx, rules, user, to, 'write', { mustExist: true })
    if (!tr.st!.isDirectory() || tr.st!.isSymbolicLink()) throw new ToolError('not a folder', 'not_folder')
    if (o.into === 'shared') {
      if (tr.segs.length !== 2 || tr.segs[0]!.normalize('NFC').toLowerCase() !== 'shared' || !isTeamDefaultFolder(tr.segs[0]!, this.fx.caseInsensitive)) throw new Denied('only onto a shared/<name> folder')
    } else if (tr.segs.length !== 2 || !inProjectZone(tr.segs)) throw new Denied('only onto a projects/<name> folder')
    if (readdirPinned(tr.abs).length) fileError('conflict', 'exists', { to: tr.rel })
    const db = this.ctx.db
    const rows = db.query("SELECT id FROM folders WHERE path = ? OR substr(path, 1, length(?) + 1) = ? || '/'").all(fr.rel, fr.rel, fr.rel) as { id: string }[]
    for (const f of rows) {
      if (hasAccessSettings(db, f.id) || db.query('SELECT 1 FROM groups WHERE folder_id = ? LIMIT 1').get(f.id)) fileError('forbidden', 'ruleFolder')
    }
    const size = treeSize(fr.abs)
    this.relocate(userId, fr, tr.segs, true, { tool: o.into === 'shared' ? 'chat-share' : 'project-share', onto: true, inTx })
    this.publish([{ path: tr.rel, from: fr.rel, action: 'move', by: this.by(userId), turnId: null }], rules)
    return size
  }

  /** A git hook that a move, copy or restore puts in place loses its exec bit (QA TC-5348, devenv/srt/hook-sweep.ts): a
   * run sweeps only when it starts and ends, and these keep a file's mode. A hook-named link changes only a target the
   * person who moved it may read (never a personal folder). Off the request (find, async); a sweep that fails is tried
   * once more, then left to the server's next start (it sweeps the whole team folder). Never fails the move. */
  private hookSafe(userId: string, abs: string, again = true) {
    const users = path.join(this.root, 'users')
    const mayRead = (t: string) => {
      if (!(t === this.root || t.startsWith(this.root + '/')) || t === users || t.startsWith(users + '/')) return false
      try { authorize(this.fx, this.rules(), this.principal(userId), path.relative(this.root, t), 'read', { mustExist: true }); return true } catch { return false }
    }
    void sweepEntry(abs, { visible: { read: [this.root], deny: [users] }, mayRead, timeoutMs: again ? undefined : 5 * 60_000 }).catch((e) => {
      this.ctx.log.warn('a git hook could not be made safe after a move', { err: String((e as Error)?.message ?? e), again })
      if (again) setTimeout(() => this.hookSafe(userId, abs, false), 60_000).unref?.()
    })
  }
  private moveTextCache(from: string, to: string, isDir: boolean) {
    const office = this.ctx.files.office
    try {
      const src = isDir ? path.join(office.dir, ...from.split('/')) : office.cachePath(from)
      if (!fs.existsSync(src)) return
      const dst = isDir ? path.join(office.dir, ...to.split('/')) : office.cachePath(to)
      mkdirsPinned(path.dirname(dst), 0o700)
      rmTreePinned(dst)
      renamePinned(src, dst)
    } catch (e) { this.ctx.log.warn('text cache move failed', { err: e }) }
  }
  private dropTextCache(rel: string, isDir: boolean) {
    const office = this.ctx.files.office
    try { rmTreePinned(isDir ? path.join(office.dir, ...rel.split('/')) : office.cachePath(rel)) } catch {}
  }
  /** Pre-extract office text into the grep sidecar cache (design tab 2 "업로드·변경 때 추출"). Fire and forget. */
  extractText(rel: string) {
    if (!isOffice(rel)) return
    this.ctx.files.office.update(rel).catch((e) => this.ctx.log.debug('office text extraction failed', { path: rel, err: String(e?.message ?? e) }))
  }

  // ---------------- delete -> trash ----------------
  /**
   * `turnId`: an AI turn's delete (chat/delete-files.ts, the only one): it never takes a skill root, something in one
   * or a folder that holds one, whatever the role (fail closed here, not only in the tool), and nothing without `ai`,
   * the item its card showed. With `ai` the item must still be exactly that: the same entry, still one the AI may put
   * in the trash, the same people reading and writing it, the same entries on disk (checked right before the move and
   * again where it went, in the same synchronous block as moveIntoTrash), and the same trash setting. A folder that
   * changed between the two checks goes back where it was (`AiTrashChanged`); one that cannot go back (something took
   * its place meanwhile) stays in the trash with its row, nothing lost, and `changed` says so.
   */
  remove(userId: string, rel: string, turnId: string | null = null, o: { projectFolder?: boolean; manager?: true; system?: true; ai?: { item: AiTrashItem; retentionDays: number } } = {}): { trashId: string; purgeAt: string; changed?: true } {
    // `manager`: a team project's own folder, put in the trash by whoever manages the project without reading it (the
    // owner or an admin who is not a member: routes/chats.ts deleteProject checked mayManageProject and that `rel` is
    // exactly its projects/<name>). The checks run as the system; the trash row and the events name the person.
    // `system`: the server's own clean-up of a file it put there itself (rooms/file-moves.ts: the moved file of a
    // deleted message when neither its sender nor the actor may write there now); never a folder, never by an AI turn
    const sys = !!o.system && turnId === null
    const user = sys || (o.manager && o.projectFolder && turnId === null && rel.split('/').length === 2 && inProjectZone(rel.split('/'))) ? SYSTEM_PRINCIPAL : this.principal(userId)
    const rules = this.rules()
    const r = authorize(this.fx, rules, user, rel, 'write', { mustExist: true })
    this.assertMovable(r.segs)
    if (r.st!.isDirectory()) this.assertNotChatFolder(r.rel)
    if (turnId !== null) {
      if (aiSkillPath(r.rel)) throw new Denied(AI_SKILL_TRASH_REFUSAL)
      // a folder that holds a skill root by its path, whatever it holds now; the reason says what it is
      if (r.st!.isDirectory() && holdsSkillRoot(r.segs)) throw new Denied(this.aiFolderRefusal(user, rules, r.segs) ?? AI_SKILL_TRASH_REFUSAL)
      if (!o.ai) throw new Denied('an AI turn puts things in the trash only with delete_files, after the user\'s yes on its card')
    }
    // trashing a group / project / rule folder takes it from everyone who works there: admins and the owner only. Not
    // asked for the folder of a team project its editor deletes along with it (routes/chats.ts deleteProject: the
    // project's creator or an admin, a projects/<name> folder they write; a folder inside it they cannot write still
    // stops it, below)
    if (!o.projectFolder) this.assertMayChangeManaged(user, rules, r.rel)
    // the project's own folder is its editor's to trash; anything managed inside it (a rule folder, a group's folder,
    // another project's folder) stays admin-only, as for any other trash (review: another project went to the trash)
    else if (!isManager(user) && this.managedBelow(rules, r.rel)) fileError('forbidden', 'ruleFolder')
    const isDir = r.st!.isDirectory()
    if (sys && isDir) throw new Denied('the server\'s own clean-up removes single files only')
    let size: number
    if (isDir) { this.assertSubtreeWritable(user, rules, r.segs); size = treeSize(r.abs).bytes }
    else size = checkRegular(r.abs).size
    const ai = o.ai
    if (ai) this.aiItemStill(user, rules, ai.item, r)
    const days = getTeamSettings(this.ctx.db).trashRetentionDays
    if (ai && days !== ai.retentionDays) throw new AiTrashChanged(r.rel)
    const id = newId()
    const purgeAt = iso(Date.now() + days * DAY)
    const db = this.ctx.db
    const readers = this.readersOf(rules, r.segs)
    let changed = false
    /** the item's rows in the trash list, as one set of writes (inside the move's transaction, or again in a rescue) */
    const record = (storage: string, rescued: boolean) => {
      db.query('INSERT INTO trash_items (id, original_path, storage_path, size, deleted_by, turn_id, purge_at, kind) VALUES (?,?,?,?,?,?,?,?)')
        .run(id, r.rel, storage, size, userId, turnId, purgeAt, isDir ? 'folder' : 'file')
      // the folder's rules go with it (parked under its trash path): a new folder made at the same path does not
      // inherit them, and the deleted one gets them back wherever it is restored
      if (isDir) rebaseFolders(db, r.rel, storage)
      // shared files' links wait in the trash with them (files/shares.ts)
      sharesTrashed(db, r.rel, id)
      artifactDocsTrashed(db, r.rel, id)
      // the team projects of this folder and below go with it: nobody reads them until it comes back, the owner and admins
      // manage them (chat/projects.ts canSeeProject, mayManageProject), and they follow it when it is restored. A project already marked keeps the
      // folder trashed first. Personal projects are their person's in the trash too.
      if (isDir && r.segs[0] !== 'users') db.query("UPDATE projects SET trashed_with = ? WHERE trashed_with IS NULL AND substr(folder_path, 1, 6) <> 'users/' AND (folder_path = ? OR substr(folder_path, 1, length(?) + 1) = ? || '/')").run(id, r.rel, r.rel, r.rel)
      fileEvent(db, { turnId, userId, path: r.rel, action: 'delete', size, detail: { folder: isDir, trashId: id, ...(ai ? { tool: 'delete_files' } : {}), ...(changed ? { changedWhileMoving: true } : {}), ...(rescued ? { rescued: true } : {}) } })
    }
    // an item that went to the trash storage, whose rows then failed and which could not go back (something took its place)
    const out: { stranded: { storage: string; cause: unknown } | null } = { stranded: null }
    try {
      db.transaction(() => {
        if (ai && !this.aiSameOnDisk(r.abs, ai.item)) throw new AiTrashChanged(r.rel)
        const storage = moveIntoTrash(this.root, r.segs)
        const storageAbs = path.join(this.root, ...storage.split('/'))
        // a folder can still change between that check and the move: a dev-environment job writes project folders from
        // outside this process (devenv/srt/access.ts). Checked again where it is now; put back when it differs
        if (ai && !this.aiSameOnDisk(storageAbs, ai.item)) {
          if (this.putBack(storageAbs, r.segs)) throw new AiTrashChanged(r.rel)
          changed = true
          this.ctx.log.warn('an item the AI put in the trash changed while it moved and could not go back; it stays in the trash', { path: r.rel, turn: turnId })
        }
        try { record(storage, false) } catch (e) {
          // back where it was, and never over what took that place meanwhile (a writer outside this process); when it
          // cannot go back it must not stay without a row (below)
          if (!this.putBack(storageAbs, r.segs)) out.stranded = { storage, cause: e }
          throw e
        }
      })()
    } catch (e) {
      const s = out.stranded
      if (!s) throw e
      // the rows were rolled back and the item could not go back: it sits in the trash storage. Logged at error level with
      // where it is, then its rows are written once more, and failing that the trash row alone, so it can be restored
      this.ctx.log.error('an item in the trash storage could not go back and its trash rows failed; writing them again', { path: r.rel, storage: s.storage, err: s.cause })
      let rescued = false
      try { db.transaction(() => record(s.storage, true))(); rescued = true } catch (again) {
        // the row alone only for an item that carries no folders rows and no project: a folder's rules (and a project's
        // place) stay at the old path without rebaseFolders, so whatever took that place would get them, and the item
        // would come back from the trash with none (review of #278: a closed folder's files readable by every member
        // after a restore). Such an item stays only in the trash storage, logged above, for an admin to recover
        if ((isDir && this.holdsFolderRows(r.rel)) || inProjectZone(r.segs)) {
          // also anything inside a team project: a bare row is judged by its old path alone, which falls back to the
          // rules above the project's folder once that is renamed or gone (docs/DECISIONS.md "Project contents only for
          // members")
          this.ctx.log.error('the trash rows failed again and the folder carries folder rules or a project (or the item is inside one): it stays only in the trash storage', { path: r.rel, storage: s.storage, err: again })
        } else {
          this.ctx.log.error('the trash rows failed again; writing the trash row alone', { path: r.rel, storage: s.storage, err: again })
          try {
            db.query('INSERT INTO trash_items (id, original_path, storage_path, size, deleted_by, turn_id, purge_at, kind) VALUES (?,?,?,?,?,?,?,?)')
              .run(id, r.rel, s.storage, size, userId, turnId, purgeAt, isDir ? 'folder' : 'file')
            rescued = true
          } catch (last) { this.ctx.log.error('no trash row could be written: the item is only in the trash storage', { path: r.rel, storage: s.storage, err: last }) }
        }
      }
      if (!rescued) throw new TrashStranded(r.rel, s.storage)
    }
    const followUp = () => {
      // a team project's folder in the trash: nobody sees its shared chats; their running answers' live text works out
      // who gets it again (chat/live-answer.ts)
      if (isDir) { try { forgetLiveViewers(this.ctx) } catch { /* nothing running */ } }
      this.dropTextCache(r.rel, isDir)
      // whoever could read it and cannot see it in the trash either (they could restore it from there) lost it
      const t = this.trashRow(id)
      const after = this.rules()
      this.dropSessionsOf(readers.filter((p) => !t || !this.trashVisible(p, after, t)), { path: r.rel })
      // a trashed folder's rules were parked with it: judge the deleted path by the rules as they were before
      this.publish([{ path: r.rel, action: 'delete', by: this.by(userId), turnId }], rules)
      // a folder holding a team project went to the trash: a guest whose one place it was is switched off (admin/guests.ts,
      // through the access-change hooks; the project's rules were parked, no afterAccessChange runs here)
      if (isDir && r.segs[0] !== 'users') runAccessHooks(this.ctx, userId)
      // the projects it took along: their linked channels lose the Files button and Save to project now
      // (rooms/project-link.ts: a link of a project in the trash is inactive); required lazily (rooms reach files)
      if (isDir && r.segs[0] !== 'users') {
        const marked = (this.ctx.db.query('SELECT id FROM projects WHERE trashed_with = ?').all(id) as { id: string }[]).map((x) => x.id)
        if (marked.length) {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          try { (require('../rooms/service') as typeof import('../rooms/service')).roomsOf(this.ctx).projectsChanged(marked) } catch (e) { this.ctx.log.warn('linked channels not told of a trash', { err: e }) }
        }
      }
    }
    // the AI's delete: it is in the trash now, with its row, whatever a listener does next; the call says so (its trash
    // id goes into the audit row)
    if (ai) { try { followUp() } catch (e) { this.ctx.log.warn('after the AI put an item in the trash, a follow-up failed', { err: e, path: r.rel }) } }
    else followUp()
    return { trashId: id, purgeAt, ...(changed ? { changed: true as const } : {}) }
  }

  /** Any folders row (rules, a group's folder, a stamp versions are judged by) or any project at `rel` or below it. Fails
   * closed: a table that cannot be read counts as rows. */
  private holdsFolderRows(rel: string): boolean {
    const db = this.ctx.db
    // exact, and on a case-insensitive volume also without letter case (SQLite folds ASCII only; the exact form covers
    // the names as the file layer resolved them)
    const one = (c: string) => `(${c} = ?1 OR substr(${c}, 1, length(?1) + 1) = ?1 || '/')`
    const under = (col: string) => this.fx.caseInsensitive ? `(${one(col)} OR ${one(`lower(${col})`).replaceAll('?1', 'lower(?1)')})` : one(col)
    try {
      return !!db.query(`SELECT 1 FROM folders WHERE ${under('path')} LIMIT 1`).get(rel) || !!db.query(`SELECT 1 FROM projects WHERE ${under('folder_path')} LIMIT 1`).get(rel)
    } catch { return true }
  }

  /** Put an item the AI was moving into the trash back at `segs` (it changed on the way). Only where nothing took its
   * place meanwhile and the folders above are still folders: a rename would replace a file or an empty folder made
   * there. false: it could not go back. */
  private putBack(fromAbs: string, segs: string[]): boolean {
    try {
      verifyChain(this.root, segs, true)
      const to = path.join(this.root, ...segs)
      try { lstatPinned(to); return false } catch (e: any) { if (e?.code !== 'ENOENT') return false }
      teamFs.rename(this.root, fromAbs, to, { noReplace: true })
      return true
    } catch { return false }
  }

  // ---------------- the AI's delete_files (chat/delete-files.ts) ----------------
  /**
   * Why the AI may not put `segs` in the trash, for every role (admins and the owner included), or null. Never the
   * team root, a top-level folder, .system, chat attachments, someone else's personal folder, a hidden item, a skill
   * root, something in one or a folder that holds one, an instruction file, a group / project / rule folder or a
   * folder that holds one (managedInside), a plugin's folder or one that holds it, or the target of an open upload
   * link. The Files screen keeps its own rules (assertMovable, assertMayChangeManaged): this is on top of them. A
   * reason says where it is done and who may do it, never a person's name (AI_TRASH_FOLDER_REFUSAL).
   */
  private aiTrashRefusal(user: Principal, rules: RuleSet, segs: string[], isDir: boolean): string | null {
    const rel = segs.join('/')
    const fold = (x: string) => x.normalize('NFC').toLowerCase()
    const manager = user.role === 'owner' || user.role === 'admin'
    if (segs.length === 0 || fold(segs[0]!) === fold(PRODUCT.systemDir)) return 'the team root and the system folder never go to the trash'
    if (segs.some((x) => fold(x) === '.attachments')) return 'chat attachments (.attachments) go with their chats, not to the trash'
    if (fold(segs[0]!) === 'users' && segs.length >= 2 && segs[1] !== user.id) return 'another person\'s folder'
    if (isDir && segs.length === 1) return `a top-level folder never goes to the trash from a chat; ${manager ? 'the user deletes' : 'an admin deletes'} it in Drive`
    if (aiSkillPath(rel)) return AI_SKILL_TRASH_REFUSAL
    if (isDir && chatFolderAt(this.ctx.db, rel)) return 'a chat\'s synced folder (or one that holds it): who can open it follows that chat, and it is not moved or deleted by hand'
    // a folder by what it is: a project's, a group's, the person's own, a rule folder, one that holds a skill root
    const folder = isDir ? this.aiFolderRefusal(user, rules, segs) : null
    if (folder) return folder
    if (segs.some((x) => x.startsWith('.'))) return 'a hidden item; the user deletes it in Drive'
    if (instructionFile(rel)) return 'an instruction file (CLAUDE.md, AGENTS.md, GEMINI.md, SKILL.md: what an AI follows); the user deletes it in Drive'
    // a file is never a rule folder; asked as before all the same
    if (this.managedInside(rules, rel)) return AI_TRASH_FOLDER_REFUSAL.rule(manager)
    if (this.fx.managed?.managerOf(segs) || this.fx.managed?.heldBelow(segs)) return 'a plugin\'s folder, or one that holds it: an admin turns the plugin off in Admin > Plugins'
    if (this.linkTarget(rel, isDir)) return 'an open upload link points here; it can go to the trash once the link is used or expires'
    return null
  }

  /**
   * Why the folder `segs` never goes to the trash from a chat, by what it is, or null. The same folders as before
   * (QA TC-016 changed only the words): every folder that holds a skill root by its path (holdsSkillRoot: groups/<g>,
   * projects/<p>, users/<id>, whatever is in it now), a live project's folder or one that holds one (personal projects
   * too: managedInside leaves users/ out, and the project would lose its folder), and a group, project or rule folder
   * or one that holds one (managedInside). What the folder is comes before what it holds; the skill reason only when a
   * skills folder is in it now. Another person's folder never reaches here (aiTrashRefusal).
   */
  private aiFolderRefusal(user: Principal, rules: RuleSet, segs: string[]): string | null {
    const rel = segs.join('/')
    const top = segs[0]!.normalize('NFC').toLowerCase()
    const manager = user.role === 'owner' || user.role === 'admin'
    if (top === 'users' && segs.length === 2) return AI_TRASH_FOLDER_REFUSAL.own
    const projects = this.liveProjects()
    const project = this.placeAmong(rel, projects.map((p) => p.folder_path))
    const group = this.placeAmong(rel, this.groupFolders())
    // the project's creator deletes it too (routes/chats.ts deleteProject): every project there is the asker's
    const mine = () => manager || projects.filter((p) => this.placeAmong(rel, [p.folder_path])).every((p) => p.created_by === user.id)
    if (project === 'at') return AI_TRASH_FOLDER_REFUSAL.project(mine())
    if (group === 'at') return AI_TRASH_FOLDER_REFUSAL.group(manager)
    const holder = holdsSkillRoot(segs)
    if (holder && this.skillsFolderIn(segs)) return AI_SKILL_TRASH_REFUSAL
    // a managed folder inside it that the asker cannot read: the generic words, so the kind does not tell what is there
    if (this.unreadableManagedBelow(user, rules, rel, projects.map((p) => p.folder_path))) return AI_TRASH_FOLDER_REFUSAL.managed(manager)
    if (project) return AI_TRASH_FOLDER_REFUSAL.project(mine())
    if (group) return AI_TRASH_FOLDER_REFUSAL.group(manager)
    if (this.managedInside(rules, rel)) return AI_TRASH_FOLDER_REFUSAL.rule(manager)
    if (holder) return top === 'groups' ? AI_TRASH_FOLDER_REFUSAL.groupsPlace(manager) : AI_TRASH_FOLDER_REFUSAL.projectsPlace(manager)
    return null
  }

  /** A project's, a group's or a rule folder strictly inside `rel` that `user` cannot read. */
  private unreadableManagedBelow(user: Principal, rules: RuleSet, rel: string, projectFolders: readonly string[]): boolean {
    const k = (p: string) => volumeKey(p, this.fx.caseInsensitive)
    const me = k(rel)
    const below = [...projectFolders, ...this.groupFolders(), ...rules.boundaryFolders()].filter((f) => k(f).startsWith(me + '/'))
    return below.some((f) => !atLeast(rules.access(user, segsOf(f)), 'read'))
  }

  /** `rel` among `folders`: 'at' (it is one of them), 'above' (one is inside it) or null; letter case and Unicode form
   * as this volume compares names. */
  private placeAmong(rel: string, folders: readonly string[]): 'at' | 'above' | null {
    const k = (p: string) => volumeKey(p, this.fx.caseInsensitive)
    const me = k(rel)
    let above = false
    for (const f of folders) {
      const p = k(f)
      if (p === me) return 'at'
      if (p.startsWith(me + '/')) above = true
    }
    return above ? 'above' : null
  }
  /** The live projects (not in the trash), personal projects included: their folders and who made them. */
  private liveProjects(): { folder_path: string; created_by: string }[] {
    return this.ctx.db.query('SELECT folder_path, created_by FROM projects WHERE trashed_with IS NULL').all() as { folder_path: string; created_by: string }[]
  }
  /** The groups' folders. */
  private groupFolders(): string[] {
    return (this.ctx.db.query('SELECT f.path FROM groups g JOIN folders f ON f.id = g.folder_id').all() as { path: string }[]).map((x) => x.path)
  }
  /** A skill root is in the folder `segs` now: an entry named skills, in any letter case or Unicode form (the guard
   * reads its path that way). Unreadable: counted as one. */
  private skillsFolderIn(segs: string[]): boolean {
    try {
      return readdirPinned(path.join(this.root, ...segs)).some((n) => n.normalize('NFC').toLowerCase() === SKILLS_DIR)
    } catch { return true }
  }

  /** An unused, unexpired upload link of the app connector (connectors/remote-mcp/upload-link.ts) points at `rel` (or,
   * for a folder, somewhere inside it). Fails closed: a link table that cannot be read counts as a link. */
  private linkTarget(rel: string, isDir: boolean): boolean {
    const k = (p: string) => volumeKey(p.split('/').filter((x) => x !== '' && x !== '.').join('/'), this.fx.caseInsensitive)
    const me = k(rel)
    let rows: { path: string }[]
    try { rows = this.ctx.db.query('SELECT path FROM remote_mcp_upload_links WHERE used_at IS NULL AND expires_at > ?').all(Date.now()) as { path: string }[] } catch { return true }
    return rows.some((x) => { const p = k(x.path); return p === me || (isDir && p.startsWith(me + '/')) })
  }

  /** The other active people who can read `segs` now and who can write it (they see it in the trash and may restore
   * it), with a hash of who they are, what they may do and their role. */
  private aiAudience(rules: RuleSet, self: string, segs: string[]): { fingerprint: string; readers: string[]; writers: string[] } {
    const rows: string[] = [], readers: string[] = [], writers: string[] = []
    // (a folder share's people read it too, never write it: files/share-readers.ts)
    const shared = shareReaders(this.ctx.db, segs)
    for (const p of activePeople(this.ctx.db)) {
      if (p.id === self) continue
      const a = rules.access(p, segs)
      const read = atLeast(a, 'read') || shared.has(p.id), write = a === 'write'
      rows.push(JSON.stringify([p.id, p.role, read, write]))
      if (read) readers.push(p.id)
      if (write) writers.push(p.id)
    }
    return { fingerprint: crypto.createHash('sha256').update(JSON.stringify(rows.sort())).digest('hex'), readers, writers }
  }

  /** The people (not `user`) who made or changed the file `rel`, as its history shows it to `user` (history(): only
   * where they may read the place it happened, judged where that place is now). */
  private historyPeople(user: Principal, rules: RuleSet, rel: string, into: Set<string>) {
    const db = this.ctx.db
    const readable = (p: string) => atLeast(rules.access(user, segsOf(p)), 'read')
    for (const e of fileTimeline(db, rel, { limit: 50 })) {
      if (!CONTENT_KINDS.has(e.kind) || !e.userId || e.userId === user.id || into.has(e.userId) || !readable(e.path)) continue
      const now = placeNow(db, e.path, e.id)
      if ('at' in now ? now.at === e.path || readable(now.at) : isStaff(user) && !inProjectZone(segsOf(e.path))) into.add(e.userId)
    }
  }

  /**
   * Is `item` still exactly what the card showed: the same entry for this person (`r`, resolved again), still one the
   * AI may put in the trash, the same audience, the same entries on disk? Throws AiTrashChanged (or the access error).
   */
  private aiItemStill(user: Principal, rules: RuleSet, item: AiTrashItem, r?: Authorized) {
    const now = r ?? authorize(this.fx, rules, user, item.rel, 'write', { mustExist: true })
    if (now.rel !== item.rel) throw new AiTrashChanged(item.rel)
    const isDir = now.st!.isDirectory()
    if ((item.kind === 'folder') !== isDir) throw new AiTrashChanged(item.rel)
    const no = this.aiTrashRefusal(user, rules, now.segs, isDir)
    if (no) throw new Denied(no)
    if (this.aiAudience(rules, user.id, now.segs).fingerprint !== item.audience) throw new AiTrashChanged(item.rel)
    if (!this.aiSameOnDisk(now.abs, item)) throw new AiTrashChanged(item.rel)
  }
  /** The entries at `abs` (the item where it is, or where it went in the trash) are exactly the card's. */
  private aiSameOnDisk(abs: string, item: AiTrashItem): boolean {
    try { return sameStamps(stampTree(abs, item.entries.length), item.entries) } catch { return false }
  }

  /**
   * What one delete_files call would put in the trash, before its card: each path resolved for the person like the
   * Files screen's delete (write access, the same normalization as every file tool: no absolute paths, no '..', the
   * actual letter case and Unicode form), then the AI's own refusals (aiTrashRefusal). Any refused path refuses the
   * whole call (`refused`, each with its reason): the card shows only a call that runs as asked. Duplicates (another
   * spelling of the same entry) and items inside a listed folder go once. Every entry is walked and counted, inside
   * folders too, and the walk stops past AI_TRASH_MAX_ENTRIES (a ToolError). Nothing changes.
   */
  planAiTrash(userId: string, paths: readonly string[], o: { maxEntries?: number; noHistory?: boolean } = {}): { plan: AiTrashPlan } | { refused: { path: string; error: string }[] } {
    // the AI's own files of this chat (chat/own-files.ts) may go in larger numbers: the caller checks that first. Their
    // plan needs no "made or changed by others" (noHistory: own files have nobody else in their history, checked there)
    const max = o.maxEntries ?? AI_TRASH_MAX_ENTRIES
    const user = this.principal(userId)
    const rules = this.rules()
    const refused: { path: string; error: string }[] = []
    const found: { r: Authorized; isDir: boolean }[] = []
    for (const p of paths) {
      try {
        const r = authorize(this.fx, rules, user, p, 'write', { mustExist: true })
        const isDir = r.st!.isDirectory()
        if (!isDir) checkRegular(r.abs)
        const no = this.aiTrashRefusal(user, rules, r.segs, isDir)
        if (no) refused.push({ path: r.rel, error: no })
        else found.push({ r, isDir })
      } catch (e) { refused.push({ path: p, error: aiReason(e) }) }
    }
    if (refused.length) return { refused }
    const key = (p: string) => volumeKey(p, this.fx.caseInsensitive)
    const uniq = new Map<string, { r: Authorized; isDir: boolean }>()
    for (const f of found) if (!uniq.has(key(f.r.rel))) uniq.set(key(f.r.rel), f)
    const all = [...uniq.values()]
    const listed = all.filter((f) => !all.some((g) => g !== f && g.isDir && key(f.r.rel).startsWith(key(g.r.rel) + '/')))
    const tooMany = `more than ${max} files and folders (everything inside a folder counts), so nothing was moved to the trash. Ask the user to delete fewer at once, or to delete it in Drive`
    let total = 0
    const items: AiTrashItem[] = []
    const lost = new Set<string>(), noRestore = new Set<string>(), others = new Set<string>()
    for (const f of listed) {
      let entries: Stamp[] | null
      try { entries = stampTree(f.r.abs, max - total) } catch { return { refused: [{ path: f.r.rel, error: 'it could not be read through' }] } }
      if (!entries) throw new ToolError(tooMany, 'too_many')
      total += entries.length
      // inside a folder too: no skill root, no chat attachments, no instruction file, nothing a plugin manages
      for (const e of entries) {
        if (!e.rel) continue
        const full = `${f.r.rel}/${e.rel}`
        const segs = segsOf(full)
        const no = aiSkillPath(full) ? AI_SKILL_TRASH_REFUSAL : segs.at(-1)!.normalize('NFC').toLowerCase() === '.attachments' ? 'it holds chat attachments (.attachments)'
          : instructionFile(full) ? `it holds an instruction file (${full}); the user deletes it in Drive` : this.fx.managed?.managerOf(segs) ? 'it holds a plugin\'s folder' : null
        if (no) return { refused: [{ path: f.r.rel, error: no }] }
      }
      const aud = this.aiAudience(rules, user.id, f.r.segs)
      for (const id of aud.readers) { lost.add(id); if (!aud.writers.includes(id)) noRestore.add(id) }
      if (!o.noHistory) for (const e of entries) if (e.kind === 'file') this.historyPeople(user, rules, e.rel ? `${f.r.rel}/${e.rel}` : f.r.rel, others)
      items.push({
        rel: f.r.rel, kind: f.isDir ? 'folder' : 'file',
        files: f.isDir ? entries.filter((e) => e.kind !== 'dir').length : 0, folders: entries.filter((e) => e.rel && e.kind === 'dir').length,
        entries, audience: aud.fingerprint,
      })
    }
    const refs = this.userRefs([...others])
    const coll = new Intl.Collator(undefined, { sensitivity: 'base' })
    return {
      plan: {
        items, entries: total, retentionDays: getTeamSettings(this.ctx.db).trashRetentionDays, lost: lost.size, noRestore: noRestore.size,
        writersShown: user.role === 'owner' || user.role === 'admin',
        others: [...others].map((id) => refs.get(id) ?? { id, name: id }).sort((a, b) => coll.compare(a.name, b.name)),
      },
    }
  }

  /**
   * After the person's yes on delete_files' card: every item checked again first (aiItemStill, the trash setting), in
   * this one synchronous block, so no other call of this server (a move_files of the same turn, a save) runs between
   * the checks and the moves; any item that changed since the card stops the whole call before anything moves
   * (`changed`, nothing trashed). Then each item goes with remove(), which checks it once more around the move itself
   * (a writer outside this process, devenv/srt/access.ts). What went, what changed on the way (put back, or kept in
   * the trash when it could not go back) and what failed.
   */
  trashAiPlan(userId: string, plan: AiTrashPlan, turnId: string): { trashed: { path: string; trashId: string; purgeAt: string; changed?: true }[]; changed: string[]; failed: { path: string; error: string }[]; stranded: { path: string; storage: string }[] } {
    const user = this.principal(userId)
    const rules = this.rules()
    if (getTeamSettings(this.ctx.db).trashRetentionDays !== plan.retentionDays) return { trashed: [], changed: plan.items.map((i) => i.rel), failed: [], stranded: [] }
    for (const item of plan.items) {
      try { this.aiItemStill(user, rules, item) }
      catch (e) {
        if (e instanceof AiTrashChanged || (e instanceof ToolError && e.code === 'not_found') || e instanceof Denied) return { trashed: [], changed: [item.rel], failed: [], stranded: [] }
        throw e
      }
    }
    const out: ReturnType<TeamFiles['trashAiPlan']> = { trashed: [], changed: [], failed: [], stranded: [] }
    for (const item of plan.items) {
      try { out.trashed.push({ path: item.rel, ...this.remove(userId, item.rel, turnId, { ai: { item, retentionDays: plan.retentionDays } }) }) }
      catch (e) {
        if (e instanceof AiTrashChanged) out.changed.push(item.rel)
        // moved out of its place, but no trash row could be written: not "not moved" (remove(); the log says where)
        else if (e instanceof TrashStranded) out.stranded.push({ path: item.rel, storage: e.storage })
        else out.failed.push({ path: item.rel, error: aiReason(e) })
      }
    }
    return out
  }

  /** A path an AI turn put in the trash (still there), or one inside such a folder: never a "new" file for a room's
   * grant (chat/turn.ts roomGrantTarget). Rooms do not get delete_files; this keeps it so if that ever changes. */
  aiTrashed(rel: string): boolean {
    const k = (p: string) => volumeKey(p, this.fx.caseInsensitive)
    const me = k(rel)
    const rows = this.ctx.db.query('SELECT original_path FROM trash_items WHERE restored_at IS NULL AND turn_id IS NOT NULL').all() as { original_path: string }[]
    return rows.some((t) => { const p = k(t.original_path); return p === me || me.startsWith(p + '/') })
  }

  // ---------------- history ----------------
  private versionVisible(user: Principal, rules: RuleSet, row: Pick<VersionRow, 'path' | 'folder_id' | 'path_at_save'>): boolean {
    if (!atLeast(rules.access(user, segsOf(row.path)), 'read')) return false
    // the file's folder is in the trash (its rules parked under .system/trash): judge the version as if that folder,
    // and every folder that held it and went to the trash after it, were still in place. The live rules alone no
    // longer have them, so the path fell back to shared/ and every member read old versions of a restricted folder's
    // files (security round 3).
    // the owner and admins: a version saved inside a team project (path_at_save in the members-only zone) only while they
    // read that place, also when the file left it since or its folder row is one above the project's folder (a project
    // folder without rules of its own; docs/DECISIONS.md "Project contents only for members")
    if (isStaff(user) && row.path_at_save && inProjectZone(segsOf(row.path_at_save)) && !atLeast(rules.access(user, segsOf(row.path_at_save)), 'read')) return false
    const parked = row.folder_id ? this.parkedView(row.folder_id) : null
    if (parked === 'unknown') return isStaff(user) && !inProjectZone(segsOf(row.path)) && !(row.path_at_save && inProjectZone(segsOf(row.path_at_save)))
    if (parked) return atLeast(parked.rules.access(user, segsOf(parked.path)), 'read') && atLeast(parked.rules.access(user, segsOf(row.path)), 'read')
    const f = row.folder_id ? this.folderLivePath(row.folder_id) : null
    if (f !== null) return atLeast(rules.access(user, segsOf(f)), 'read')
    return !row.path_at_save || atLeast(rules.access(user, segsOf(row.path_at_save)), 'read')
  }

  /**
   * Versions of one path. An existing entry the caller may read answers 200 with its rows (maybe none). Any other path
   * gets one answer whatever the reason (never existed, deleted, a missing folder above it, an entry hidden from the
   * caller under its exact name, a case variant or a look-alike): the version rows of that path the caller may read,
   * and the plain 404 of content/download when there are none. So the history of a deleted file the caller may read
   * still shows, and a hidden entry cannot be told from a missing one (security r2: 404 for a hidden entry or a
   * hidden look-alike vs 200 {items:[]} for a missing name was an existence oracle).
   * Also: the current file's hash (to tell which versions differ) and whether the caller may restore (write access to
   * the path, the rule restoreVersion checks; false for a path hidden from the caller).
   */
  async history(userId: string, rel: string): Promise<{ path: string; items: FileVersion[]; currentSha256: string | null; canRestore: boolean; restoreBlocked: 'folderInTrash' | null; current: HistoryCurrent | null; events: FileHistoryEvent[] }> {
    const user = this.principal(userId)
    const rules = this.rules()
    let at = parseInput(rel).join('/') // malformed input is refused the same way for everyone
    let exists = false
    let canRestore = false
    let placeTrashed = false
    let currentSha256: string | null = null
    let currentSize = 0
    try {
      const r = authorize(this.fx, rules, user, rel, 'read', { mustExist: false })
      at = r.rel
      exists = r.exists
      // every listed version can be restored by whoever may write the file (restoreVersion checks the same);
      // the newest version is the content before the last change, not the current file
      // (a deleted file's versions too; a path hidden from the caller never gets here and stays false)
      canRestore = atLeast(rules.access(user, r.segs), 'write')
      if (r.exists && r.st!.isFile()) { try { const st = checkRegular(r.abs); currentSha256 = await this.sha(r.abs, st); currentSize = st.size } catch {} }
    } catch (e) {
      if (!(e instanceof Denied) && !(e instanceof ToolError && e.code === 'not_found')) throw e
      // not_found: a folder on the way is gone (the caller may read the place, else Denied); in the trash, the
      // versions wait for it (below), and whoever may write the place is told why
      if (e instanceof ToolError) placeTrashed = this.placeInTrash(segsOf(at)) && atLeast(rules.access(user, segsOf(at)), 'write')
    }
    const db = this.ctx.db
    const rows = (db.query('SELECT id, path, version, sha256, size, author_id, turn_id, saved_by, saved_turn_id, kind, conflict_path, storage_path, created_at, folder_id, path_at_save FROM file_versions WHERE path = ? ORDER BY version DESC LIMIT 500').all(at) as VersionRow[])
      .filter((v) => this.versionVisible(user, rules, v))
    if (!exists && rows.length === 0) throw new HttpError('not_found')
    // versions whose folder is in the trash cannot be restored until the folder is (restoreVersion refuses them); the
    // history says why, to whoever could restore them otherwise
    let restoreBlocked: 'folderInTrash' | null = null
    if (rows.length && (placeTrashed || rows.every((v) => this.versionInTrash(v)))) {
      if (canRestore || placeTrashed) restoreBlocked = 'folderInTrash'
      canRestore = false
    }
    // the changes of the file (moves followed back), each only where the caller may read the path it happened at:
    // a file moved out of a private folder does not show what happened in there, nor that folder's name
    const readable = (p: string) => atLeast(rules.access(user, segsOf(p)), 'read')
    // The live rules are keyed by the live folder paths: a folder above the old path that was renamed or trashed since
    // took its rules along, and the old path string fell back to the folder above (shared/: everyone). So the place is
    // judged where it is now too (placeNow), like versionVisible judges a version by its folder row. Still in the
    // trash (or purged): its rules are not in place, only owner / admin (review round 1).
    const seen = (p: string | null, id: number): boolean => {
      if (!p || !readable(p)) return false
      const now = placeNow(db, p, id)
      if ('at' in now) return now.at === p || readable(now.at)
      // its place is in the trash or purged: the owner and admins, never inside a team project
      return isStaff(user) && !inProjectZone(segsOf(p))
    }
    const timeline = exists ? fileTimeline(db, at).filter((e) => seen(e.path, e.id)) : []
    // who made the content as it is now: the newest content change, when it made exactly this content
    const head = timeline.find((e) => CONTENT_KINDS.has(e.kind))
    const top = (db.query('SELECT MAX(version) AS v FROM file_versions WHERE path = ?').get(at) as { v: number | null }).v ?? 0
    const refs = this.userRefs([...rows.flatMap((v) => [v.author_id, v.saved_by ?? null]), ...timeline.map((e) => e.userId)])
    const ref = (id: string | null | undefined) => (id ? refs.get(id) ?? { id, name: id } : null)
    const headKnown = !!head && !!currentSha256 && head.sha256 === currentSha256
    return {
      path: at,
      currentSha256,
      canRestore,
      restoreBlocked,
      current: exists && currentSha256 ? {
        version: top + 1, sha256: currentSha256, size: currentSize,
        author: headKnown ? ref(head!.userId) : null, turnId: headKnown ? head!.turnId : null, at: headKnown ? normIso(head!.at) : null,
      } : null,
      events: timeline.map((e) => ({
        id: e.id, at: normIso(e.at), kind: e.kind, by: ref(e.userId), turnId: e.turnId, path: e.path,
        from: seen(e.from, e.id) ? e.from : null, size: e.size,
      })),
      items: rows.map((v) => ({
        id: v.id, path: v.path, version: v.version, sha256: v.sha256, size: v.size, author: ref(v.author_id),
        turnId: v.turn_id, kind: v.kind, conflictPath: v.conflict_path, createdAt: normIso(v.created_at),
        savedBy: ref(v.saved_by), savedTurnId: v.saved_by ? v.saved_turn_id ?? null : null,
        restorable: v.kind !== 'conflict_copy' && !!v.storage_path,
      })),
    }
  }

  /** the folder the version was saved under is in the trash (or parked with a trash item that is gone) */
  private versionInTrash(v: Pick<VersionRow, 'folder_id'>): boolean {
    return !!v.folder_id && this.parkedView(v.folder_id) !== null
  }

  /**
   * The file's folder is not there and a folder above it is in the trash: its versions wait for the folder (QA TC-229).
   * A plain folder has no folders row, so versionInTrash does not see it, and restoring a version made the folder
   * again outside the trash (the trash's own restore then became "<name> (restored)"). A folder made again under the
   * same name is there, so a version can go into it.
   */
  private placeInTrash(segs: readonly string[]): boolean {
    try { if (lstatPinned(path.join(this.root, ...segs.slice(0, -1))).isDirectory()) return false } catch {}
    return !!this.ctx.db.query(`SELECT 1 FROM trash_items WHERE kind = 'folder' AND restored_at IS NULL
      AND (original_path = '' OR substr(?1, 1, length(original_path) + 1) = original_path || '/') LIMIT 1`).get(segs.join('/'))
  }

  private versionRow(user: Principal, rules: RuleSet, versionId: string): VersionRow {
    const v = this.ctx.db.query('SELECT id, path, version, sha256, size, author_id, turn_id, kind, conflict_path, storage_path, created_at, folder_id, path_at_save FROM file_versions WHERE id = ?').get(versionId) as VersionRow | null
    if (!v || !this.versionVisible(user, rules, v)) throw new HttpError('not_found')
    return v
  }

  /**
   * Where a version's content was saved, as team paths for a turn's read scope (the AI's read with `versions` shows
   * its text): the path at save time and the live path of the folders row it was judged by (a folder renamed since
   * keeps its rules under the new name; a folder in the trash stands for the path it had). Paths under the system
   * folder are left out. Only for a version the caller may see (versionRow). Throws for a version whose folder is in
   * the trash (fail closed: its audience cannot be named by a live path).
   */
  versionPlaces(userId: string, versionId: string): string[] {
    const user = this.principal(userId)
    const v = this.versionRow(user, this.rules(), versionId)
    // its folder is in the trash: that folder's rules are parked, and the old path would be judged by today's rules
    // (often the folder above, everyone): no place can stand for its audience, so the caller does not compare it
    if (this.versionInTrash(v)) throw new ToolError('the folder of this version is in the trash', 'folder_in_trash')
    const out = new Set<string>()
    if (v.path_at_save) out.add(v.path_at_save)
    const f = v.folder_id ? this.folderLivePath(v.folder_id) : null
    if (f !== null && f !== '') out.add(f)
    return [...out].filter((p) => segsOf(p)[0] !== PRODUCT.systemDir)
  }

  /** For the download endpoint: the stored blob of an old version. */
  versionFile(userId: string, versionId: string): { abs: string; name: string; size: number; st: fs.Stats } {
    const user = this.principal(userId)
    const v = this.versionRow(user, this.rules(), versionId)
    if (!v.storage_path) fileError('not_found', 'noBlob')
    // (a sheet dashboard waiting for its re-seal is sealed before a version's bytes are served: artifacts/sheet-reseal.ts)
    beforeRawRead(this.ctx.db, v.path, { fvId: v.id })
    const abs = path.join(this.root, ...v.storage_path.split('/'))
    const st = checkRegular(abs)
    const [base, x] = splitExt(v.path.split('/').pop()!)
    return { abs, name: `${base} (v${v.version})${x}`, size: st.size, st }
  }

  async restoreVersion(userId: string, rel: string, versionId: string, o: { confirm?: boolean } = {}): Promise<SaveResult> {
    const user = this.principal(userId)
    const rules = this.rules()
    const r = authorize(this.fx, rules, user, rel, 'write', { createDirs: true })
    const v = this.versionRow(user, rules, versionId)
    if (v.path !== r.rel) throw new HttpError('not_found')
    // a save conflict's other text is not a version of this file (it is in its own copy): never put back here, and
    // never a "more people will see it" question first (QA audit 12-02 #26)
    if (v.kind === 'conflict_copy' || !v.storage_path) fileError('not_found', 'noBlob')
    // a file inside a folder the owner shares: a version from before someone got the share (or saved somewhere else
    // before the file came into the folder) is something those people never had. Confirmed first (409 audience_widened)
    const newly = this.sharedSince(r.segs, v.path_at_save === r.rel ? v.created_at : null)
    if (newly > 0 && !o.confirm) fileError('conflict', 'sharedFolderWidened', undefined, { reason: 'audience_widened', viewersAdded: newly })
    // the version's folder is in the trash (its rules parked under .system/trash): the live rules no longer have them,
    // so write access fell back to the folder above (shared/: everyone write) and the restored file came back with no
    // rule at all, readable and writable by the whole team (security round 4). The folder comes back first, with its
    // rules; then the version.
    if (this.versionInTrash(v) || this.placeInTrash(r.segs)) fileError('conflict', 'folderInTrash', { path: r.rel })
    if (!v.storage_path) fileError('not_found', 'noBlob')
    const blob = path.join(this.root, ...v.storage_path.split('/'))
    const size = checkRegular(blob).size
    // the version's bytes are copied next to the file first (off the event loop: place.ts stageInstall keepSource), once
    // it is known they are needed; placed in a synchronous step after a fresh look at the name
    let inc: Staged | null = null
    const stage = async () => (inc ??= await stageInstall(this.root, r.segs.slice(0, -1), blob, { keepSource: true }))
    try {
      if (r.exists) {
        if (r.st!.isDirectory()) throw new ToolError('folder', 'is_folder')
        const res = await this.replacing(r, {
          userId, kind: 'restore', incoming: stage,
          skip: (cur) => {
            if (cur === v.sha256) return true
            if (currentPlan()) assertStorageRoom(size)
            return undefined
          },
        })
        if (!res.replaced) return { path: r.rel, conflict: false, entry: this.entry(user, rules, r.segs) }
      } else {
        if (currentPlan()) assertStorageRoom(size)
        const s = await stage()
        // someone may have put a file there while the version was copied: it is replaced as a version too
        const now = authorize(this.fx, this.rules(), user, r.rel, 'write', { createDirs: true })
        if (now.exists) {
          if (now.st!.isDirectory()) throw new ToolError('folder', 'is_folder')
          const res = await this.replacing(now, { userId, kind: 'restore', incoming: async () => s, skip: (cur) => (cur === v.sha256 ? true : undefined) })
          if (!res.replaced) return { path: r.rel, conflict: false, entry: this.entry(user, rules, r.segs) }
        } else commitStaged(s, now.segs)
      }
    } finally { if (inc) abortStaged(inc) }
    fileEvent(this.ctx.db, { turnId: null, userId, path: r.rel, action: 'restore', size: v.size, sha256: v.sha256, detail: { versionId, version: v.version } })
    this.extractText(r.rel)
    this.publish([{ path: r.rel, action: 'restore', by: this.by(userId), turnId: null }])
    return { path: r.rel, conflict: false, entry: this.entry(user, rules, r.segs) }
  }

  // ---------------- trash ----------------
  /**
   * The path a folders row stands for: its path, or for a folder parked with a trashed folder
   * (.system/trash/<month>/<id>/...) the path it had before it was deleted. null: no such row.
   */
  private folderLivePath(folderId: string): string | null {
    const f = this.ctx.db.query('SELECT path FROM folders WHERE id = ?').get(folderId) as { path: string } | null
    if (!f) return null
    const segs = segsOf(f.path)
    if (segs[0] !== PRODUCT.systemDir) return f.path
    const storage = segs.slice(0, 4).join('/')
    const t = this.ctx.db.query('SELECT original_path FROM trash_items WHERE storage_path = ?').get(storage) as { original_path: string } | null
    return t ? t.original_path + f.path.slice(storage.length) : f.path
  }
  /**
   * For a folders row parked with a trashed folder: the path it stands for and the rules as they would be if that
   * trashed folder were back in place, together with every folder that held it and was trashed after it (the first
   * one trashed after it at each step: the folder it was in then). Live rules at or below those paths belong to
   * folders that took the names since and do not count. null: the row is not parked (the live rules apply as they
   * are). 'unknown': parked, but the trash item holding it is gone; nobody below admin.
   */
  private parkedView(folderId: string): { path: string; rules: RuleSet } | 'unknown' | null {
    const db = this.ctx.db
    const f = db.query('SELECT path FROM folders WHERE id = ?').get(folderId) as { path: string } | null
    if (!f) return null
    const segs = segsOf(f.path)
    if (segs[0] !== PRODUCT.systemDir) return null
    const storage = segs.slice(0, 4).join('/')
    type Held = { id: string; original_path: string; storage_path: string }
    const own = db.query("SELECT id, original_path, storage_path FROM trash_items WHERE storage_path = ? AND kind = 'folder' AND restored_at IS NULL").get(storage) as Held | null
    if (!own) return 'unknown'
    const chain: Held[] = [own]
    for (let cur = own; chain.length < 64;) {
      const up = db.query(`SELECT id, original_path, storage_path FROM trash_items
        WHERE kind = 'folder' AND restored_at IS NULL AND id > ?1 AND (original_path = '' OR substr(?2, 1, length(original_path) + 1) = original_path || '/')
        ORDER BY id ASC LIMIT 1`).get(cur.id, cur.original_path) as Held | null
      if (!up) break
      chain.push(up)
      cur = up
    }
    const at = (p: string, base: string) => base === '' || p === base || p.startsWith(base + '/')
    // (the loader: limits and project exceptions come with the rows)
    const map = (p: string): string | null => {
      const held = chain.find((c) => at(p, c.storage_path))
      if (held) return held.original_path + p.slice(held.storage_path.length)
      return chain.some((c) => at(p, c.original_path)) ? null : p
    }
    return { path: own.original_path + f.path.slice(storage.length), rules: RuleSet.fromDb(db, { mapPath: map }) }
  }
  /**
   * Where a trash item goes back to now: its original path (move() keeps it up to date), held against the folder it
   * was trashed from (folder_id: the nearest folders row when it was trashed, migration 301). null when that folder is
   * itself in the trash (the item comes back with it: restoreTrash moves it along), was purged, or no longer holds that
   * path. The path alone would let whoever owns a folder that took the old name since (another group, a new rule
   * folder) see the item and restore it into their folder (security review r2).
   */
  private trashHome(t: TrashRow): string | null {
    if (!t.folder_id) return t.original_path
    const f = this.ctx.db.query('SELECT path FROM folders WHERE id = ?').get(t.folder_id) as { path: string } | null
    if (!f) return null
    if (t.kind === 'folder' && f.path === t.storage_path) return t.original_path // its own rules, parked with it
    if (segsOf(f.path)[0] === PRODUCT.systemDir) return null
    // A live row is the very folder the item was trashed from (a folder that takes a trashed one's name gets a new
    // row). The item may sit outside it now: an ordinary folder it was in was moved out of it (move() carries the
    // item along). trashVisible then asks for read on that folder as well as write where the item goes back to, so
    // it shows only to people who could see it where it was deleted and can put it where it is now (security
    // review r3: it was nobody's, not even its group's, until it was purged).
    return t.original_path
  }
  /**
   * The path a trash item had when it was deleted, for an item stamped with no folders row (a personal folder, or a
   * team path no folders row covers): the delete's file_events row. Items moved with a folder before security
   * review r3 could have crossed out of a personal folder (move() no longer takes them across); null: not recorded.
   */
  private trashedFrom(t: TrashRow): string | null {
    const ev = this.ctx.db.query("SELECT path FROM file_events WHERE user_id = ? AND action = 'delete' AND json_extract(detail, '$.trashId') = ? LIMIT 1")
      .get(t.deleted_by, t.id) as { path: string } | null
    return ev?.path ?? null
  }
  private trashVisible(user: Principal, rules: RuleSet, t: TrashRow): boolean {
    const home = this.trashHome(t)
    if (home === null) return false
    // a trashed group / project / rule folder went there by an admin or the owner (assertMayChangeManaged) and comes
    // back only the same way: listing it to members, whose restore then failed (they cannot write groups/ or
    // projects/), offered what could not be done (design tab 4 move/delete; security review r2)
    // A team project's own folder (docs/DECISIONS.md "A team project in the trash: its members keep its card"): the owner
    // and admins manage every team project without reading it (chat/projects.ts mayManageProject), so they see and
    // restore it here as on its page (QA TC-1061); so does its creator, while they may write it by its own parked rules,
    // that is while they are one of its members (QA TC-1062)
    const project = t.kind === 'folder' ? this.projectFolderOf(t, home) : null
    if (project && isManager(user)) return true
    if (t.kind === 'folder' && !isManager(user) && this.managedRows(t.storage_path, home, t.id) && project?.created_by !== user.id) return false
    // a trashed folder's own (parked) rules count as if it were still in place; rules of a folder that took its name
    // since belong to that other folder and do not
    const r = t.kind === 'folder' ? RuleSet.fromDb(this.ctx.db, { mapPath: inPlace(t.storage_path, home) }) : rules
    const access = (p: string) => r.access(user, segsOf(p))
    if (access(home) !== 'write') return false
    if (t.folder_id) {
      const f = this.folderLivePath(t.folder_id)
      if (f !== null && !atLeast(access(f), 'read')) return false
    } else if (segsOf(home)[0] !== 'users') {
      // no folder stamp: like a version's path_at_save, the place it was deleted from must be readable too (a file
      // deleted in users/<id>/ and moved into a team folder with its folder by an older build stays its owner's)
      const from = this.trashedFrom(t)
      if (from !== null && from !== home && !atLeast(access(from), 'read')) return false
    }
    return true
  }
  /**
   * A trashed folder that is exactly one team project's own folder (projects/<name>, which went to the trash with that
   * project and nothing else), with no group's folder parked inside it: the project (its creator may see and restore it
   * in Files › Trash, as the owner and admins do; trashVisible).
   */
  private projectFolderOf(t: TrashRow, home: string): { created_by: string | null } | null {
    const segs = segsOf(home)
    if (segs.length !== 2 || !inProjectZone(segs)) return null
    const db = this.ctx.db
    const rows = db.query('SELECT created_by, folder_path FROM projects WHERE trashed_with = ?').all(t.id) as { created_by: string | null; folder_path: string }[]
    if (rows.length !== 1 || rows[0]!.folder_path !== t.original_path) return null
    if (db.query(`SELECT 1 FROM groups g JOIN folders f ON f.id = g.folder_id WHERE f.path = ?1 OR substr(f.path, 1, length(?1) + 1) = ?1 || '/' LIMIT 1`).get(t.storage_path)) return null
    return rows[0]!
  }
  /** May `userId` restore trash item `id` now? The same rule as restoreTrash without `manager` (trashVisible: for a team
   * project's own folder, the owner, admins and its creator while they may write it by its own rules). */
  mayRestoreTrash(userId: string, id: string): boolean {
    const t = this.trashRow(id)
    if (!t) return false
    try { return this.trashVisible(this.principal(userId), this.rules(), t) } catch { return false }
  }
  /** The team project trash item `id` is the own folder of (null: any other item, or gone): Files › Trash's Delete for
   * good on it is the project's own delete (routes/files.ts purgeTrash, chat/project-delete.ts). */
  trashedProjectOf(id: string): { id: string; name: string } | null {
    const t = this.trashRow(id)
    const home = t ? this.trashHome(t) : null
    // a team project in projects/<name> (an older project on another folder keeps the folder-only purge it had)
    if (!t || home === null || t.kind !== 'folder' || !this.projectFolderOf(t, home)) return null
    return this.trashProject(t) ?? null
  }
  /** the project a trashed folder is the own folder of (Files › Trash names it as the project) */
  private trashProject(t: TrashRow): { id: string; name: string } | undefined {
    if (t.kind !== 'folder') return undefined
    const r = this.ctx.db.query('SELECT id, name FROM projects WHERE trashed_with = ? AND folder_path = ? ORDER BY created_at, id LIMIT 1').get(t.id, t.original_path) as { id: string; name: string } | null
    return r ?? undefined
  }
  private trashRow(id: string): TrashRow | null {
    return this.ctx.db.query('SELECT id, original_path, storage_path, size, deleted_by, turn_id, deleted_at, purge_at, kind, folder_id FROM trash_items WHERE id = ? AND restored_at IS NULL').get(id) as TrashRow | null
  }

  trash(userId: string, o: { mine?: boolean; cursor?: string; limit?: number }): Page<TrashItem> {
    const user = this.principal(userId)
    const rules = this.rules()
    const limit = o.limit ?? 50
    const now = new Date().toISOString()
    const out: TrashRow[] = []
    let after = o.cursor && /^[0-9a-f-]{36}$/.test(o.cursor) ? o.cursor : null
    let more = true
    while (out.length < limit && more) {
      const rows = this.ctx.db.query(`SELECT id, original_path, storage_path, size, deleted_by, turn_id, deleted_at, purge_at, kind, folder_id FROM trash_items
        WHERE restored_at IS NULL AND purge_at > ? ${o.mine ? 'AND deleted_by = ?' : ''} ${after ? 'AND id < ?' : ''} ORDER BY id DESC LIMIT 200`)
        .all(...[now, ...(o.mine ? [userId] : []), ...(after ? [after] : [])]) as TrashRow[]
      more = rows.length === 200
      for (const t of rows) {
        after = t.id
        if (this.trashVisible(user, rules, t)) { out.push(t); if (out.length === limit) break }
      }
    }
    const refs = this.userRefs(out.map((t) => t.deleted_by))
    return {
      items: out.map((t) => ({
        id: t.id, originalPath: t.original_path, size: t.size, deletedBy: refs.get(t.deleted_by) ?? { id: t.deleted_by, name: t.deleted_by },
        turnId: t.turn_id, deletedAt: normIso(t.deleted_at), purgeAt: normIso(t.purge_at), type: t.kind,
        ...(() => { const project = this.trashProject(t); return project ? { project } : {} })(),
        ...(this.mayPurge(user, t) ? { canPurge: true as const } : {}),
      })),
      nextCursor: out.length === limit && (more || out[out.length - 1]!.id !== after) ? out[out.length - 1]!.id : null,
    }
  }

  /** A copy that lets more people read what it copies (`added`): confirmed by the person (QA audit 12-02 #65), from any
   * client. 409 audience_widened with how many, worded by where it goes (widenedKey). */
  private assertWidenConfirmed(from: readonly string[], to: readonly string[], added: number, confirm: boolean | undefined): void {
    if (added > 0 && !confirm) fileError('conflict', widenedKey(from, to), undefined, { reason: 'audience_widened', viewersAdded: added })
  }

  /** How many people a folder share at or above `segs` lets in now that no share there let in at `at` (null: anyone it
   * lets in now; the content was somewhere else then). Grants removed and given again count as new. */
  private sharedSince(segs: readonly string[], at: string | null): number {
    const now = shareReaders(this.ctx.db, segs)
    if (!now.size || at === null) return now.size
    const then = shareReaders(this.ctx.db, segs, { upTo: at })
    return [...now].filter((id) => !then.has(id)).length
  }

  restoreTrash(userId: string, id: string, o: { manager?: true; confirm?: boolean } = {}): { entry: FileEntry } {
    const person = this.principal(userId)
    const rules = this.rules()
    const t = this.trashRow(id)
    const home = t ? this.trashHome(t) : null
    // a team project's own folder comes back into projects/, where nobody but the system makes a new entry (the
    // members-only zone has no rule for its name yet): the person may restore it (trashVisible, or `manager`: the owner
    // or an admin restoring a project they manage, routes/chats.ts restoreProject), the system puts it back
    const projectFolder = !!t && t.kind === 'folder' && home !== null && segsOf(home).length === 2 && inProjectZone(segsOf(home))
    // already put back (a second press, the Files screen, another window): said as such, so an Undo counts it as back
    // and a purged item (the trash emptied: no row) as gone (gap QA 2026-12-02: Undo said "Undone" for a purged one).
    // Only to whoever deleted it or may read where it was: anyone else gets the same 404 as for no item at all.
    if (!t) {
      const was = this.ctx.db.query('SELECT original_path, deleted_by FROM trash_items WHERE id = ? AND restored_at IS NOT NULL').get(id) as { original_path: string; deleted_by: string | null } | null
      if (was && (was.deleted_by === person.id || atLeast(rules.access(person, segsOf(was.original_path)), 'read'))) fileError('conflict', 'restoreAlready', undefined, { reason: 'already_restored' })
    }
    if (!t || !(o.manager && projectFolder ? isManager(person) : this.trashVisible(person, rules, t))) throw new HttpError('not_found')
    const user = projectFolder ? SYSTEM_PRINCIPAL : person
    const isDir = t.kind === 'folder'
    const want = segsOf(home!)
    // the original parent may be gone: it is created again (names were valid when the item was deleted).
    // A taken name (exactly or nearly) gets " (restored)" in the team's default language.
    const parentRel = want.slice(0, -1).join('/')
    const pw = authorize(this.fx, rules, user, parentRel, 'write', { mustExist: false, createDirs: true })
    const name = pw.exists && pw.st!.isDirectory() ? restoredName(pw.abs, want[want.length - 1]!, isDir, teamDefaultLocale(this.ctx.db), (n) => siblingVisible(this.fx, rules, user, pw.segs, n)) : want[want.length - 1]!
    // a folder's rules were parked with it (remove) and come back with it, also under a " (복원됨)" name
    const r = authorize(this.fx, rules, user, [...pw.segs, name].join('/'), 'write', { mustExist: false, createDirs: true })
    if (r.exists) fileError('conflict', 'restoreTaken')
    // it lands inside a folder its owner shared after it went to the trash (or with people added since): they would see
    // something they never had. Confirmed first (409 audience_widened with the count). The item's own shares come back
    // with it (its people had it), and are not counted: they are parked with the item until the restore
    // compared with who could see it when it was trashed only when it goes back into the same folder as then: a move of
    // the folder it was in carries its trashed items along (trashHome), so the folder it lands in now may be one a share
    // reached later (another place in time: everyone on the share counts)
    const was = this.ctx.db.query("SELECT path FROM file_events WHERE action = 'delete' AND json_extract(detail, '$.trashId') = ? ORDER BY id LIMIT 1").get(t.id) as { path: string } | null
    const samePlace = !!was && segsOf(was.path).slice(0, -1).join('/') === r.segs.slice(0, -1).join('/')
    const newly = this.sharedSince(r.segs, samePlace ? t.deleted_at : null)
    if (newly > 0 && !o.confirm) fileError('conflict', 'sharedFolderWidened', undefined, { reason: 'audience_widened', viewersAdded: newly })
    if (isDir) {
      const under = "path = ? OR substr(path, 1, length(?) + 1) = ? || '/'"
      const parked = this.ctx.db.query(`SELECT 1 FROM folders WHERE ${under} LIMIT 1`).get(t.storage_path, t.storage_path, t.storage_path)
      // rules already kept for the target path (a folder that is gone from disk): don't mix the two sets
      if (parked && this.ctx.db.query(`SELECT 1 FROM folders WHERE ${under} LIMIT 1`).get(r.rel, r.rel, r.rel)) fileError('conflict', 'restoreTaken')
    }
    const src = path.join(this.root, ...t.storage_path.split('/'))
    let back: string[] = []
    if (isDir) {
      const st = lstatPinned(src)
      if (!st.isDirectory()) throw new Denied('trash item changed')
      // parents made through held folders (policy/pinned.ts); the rename below goes through them as well
      mkdirsFor(this.root, r.segs)
      this.ctx.db.transaction(() => {
        rebaseFolders(this.ctx.db, t.storage_path, r.rel)
        // items trashed from inside this folder before it went to the trash (hidden meanwhile, trashHome) come back
        // into the trash of the folder where it now is, " (restored)" name included. So does a rule folder trashed from
        // inside it before (its folder_id is its own parked row): it was in this folder, the first one above it trashed
        // after it, and is judged under this folder's rules wherever it comes back (security round 3: left at the old
        // path, it fell under whatever took that name, and its versions under shared/)
        this.ctx.db.query(`UPDATE trash_items SET original_path = ?1 || substr(original_path, length(?2) + 1)
          WHERE restored_at IS NULL AND id <> ?3 AND (original_path = ?2 OR substr(original_path, 1, length(?2) + 1) = ?2 || '/')
            AND (folder_id IN (SELECT id FROM folders WHERE path = ?1 OR substr(path, 1, length(?1) + 1) = ?1 || '/')
              OR (kind = 'folder' AND id < ?3 AND folder_id IN (SELECT id FROM folders WHERE path = trash_items.storage_path)
                AND NOT EXISTS (SELECT 1 FROM trash_items p WHERE p.kind = 'folder' AND p.id > trash_items.id AND p.id < ?3
                  AND substr(trash_items.original_path, 1, length(p.original_path) + 1) = p.original_path || '/')))`)
          .run(r.rel, t.original_path, t.id)
        back = this.projectsBack(t, r.rel)
        sharesRestored(this.ctx.db, t.id, t.original_path, r.rel)
        artifactDocsRestored(this.ctx.db, t.id, t.original_path, r.rel)
        teamFs.rename(this.root, src, r.abs)
      })()
    } else {
      checkRegular(src)
      // .system/trash is on the team folder's volume: a rename, never a copy
      installRenamed(this.root, r.segs, src)
      sharesRestored(this.ctx.db, t.id, t.original_path, r.rel)
      artifactDocsRestored(this.ctx.db, t.id, t.original_path, r.rel)
    }
    this.ctx.db.query('UPDATE trash_items SET restored_at = ? WHERE id = ?').run(new Date().toISOString(), id)
    this.hookSafe(userId, r.abs)
    fileEvent(this.ctx.db, { turnId: null, userId, path: r.rel, action: 'restore', size: t.size, detail: { trashId: id, folder: isDir, originalPath: t.original_path } })
    if (!isDir) this.extractText(r.rel)
    this.publish([{ path: r.rel, action: 'restore', by: this.by(userId), turnId: null }])
    // its projects' paused scheduled tasks and shared chats come back to their people (QA TC-1014, TC-1015)
    projectsRestored(this.ctx, back, { by: userId, trashedAt: t.deleted_at })
    // a project back with its folder: audited as its page's Restore audits it, from either place (QA TC-1061)
    for (const id of back) {
      const p = this.ctx.db.query('SELECT name FROM projects WHERE id = ?').get(id) as { name: string } | null
      this.ctx.db.query('INSERT INTO audit_log (actor_id, action, target, detail) VALUES (?,?,?,?)').run(userId, 'project.restore', id, JSON.stringify({ name: p?.name ?? '' }))
    }
    return { entry: this.entry(person, this.rules(), r.segs) }
  }
  /**
   * A folder came back from the trash at `to` (its old path, or a " (restored)" name): the projects that went to the
   * trash with it (`projects.trashed_with`) follow it there and are seen again by its readers, like a move. So do the
   * paths of projects whose folders were trashed from inside it earlier: their items come back into its trash (above),
   * and they follow when those come back. One project per folder: a restored project whose new path a project in place
   * already names stays detached, at its old path and admin-only, for an admin to point at a folder. A purge keeps the
   * mark (purgeRow): the project stays the admins' and the owner's, to delete or point elsewhere.
   */
  private projectsBack(t: TrashRow, to: string): string[] {
    const db = this.ctx.db
    const from = t.original_path
    const under = (col: string, n: number) => `(${col} = ?${n} OR substr(${col}, 1, length(?${n}) + 1) = ?${n} || '/')`
    if (to !== from) {
      db.query(`UPDATE projects SET folder_path = ?1 || substr(folder_path, length(?2) + 1)
        WHERE ${under('folder_path', 2)} AND trashed_with IN (SELECT id FROM trash_items WHERE restored_at IS NULL AND id <> ?3 AND ${under('original_path', 1)})`)
        .run(to, from, t.id)
    }
    const key = (p: string) => volumeKey(p, this.fx.caseInsensitive)
    const inPlace = new Set((db.query('SELECT folder_path FROM projects WHERE trashed_with IS NULL').all() as { folder_path: string }[]).map((r) => key(r.folder_path)))
    const back: string[] = []
    for (const pr of db.query('SELECT id, folder_path FROM projects WHERE trashed_with = ? ORDER BY created_at, id').all(t.id) as { id: string; folder_path: string }[]) {
      if (pr.folder_path !== from && !pr.folder_path.startsWith(from + '/')) continue
      const next = to + pr.folder_path.slice(from.length)
      if (inPlace.has(key(next))) continue
      db.query('UPDATE projects SET folder_path = ?, trashed_with = NULL WHERE id = ?').run(next, pr.id)
      inPlace.add(key(next))
      back.push(pr.id)
    }
    // (a project back in a team folder shares its new chats: chat/team-shares.ts)
    markTeamShares(db, null, 'moved')
    return back
  }

  /** Admin or owner (route auth), and like every trash action only for items the caller could restore: an admin has
   * no access to other people's users/<id>/, so their trashed files stay out of reach too. */
  /** Whoever may delete this trash item for good now: the owner and admins (any item they see), and anyone for an item
   * of their own personal folder (QA audit 12-02 #62: a member waited 30 days to get rid of their own private file;
   * nobody else can see it anyway). A team project's own folder: staff only (routes/files.ts purgeTrash). */
  private mayPurge(user: Principal, t: TrashRow): boolean {
    // deleting anything for good is management: a stepped-up owner or admin (auth/manage-context.ts)
    if (isManager(user)) return true
    const home = this.trashHome(t)
    return !!home && segsOf(home)[0] === 'users' && segsOf(home)[1] === user.id
  }
  purgeTrash(id: string, byUserId: string, o: { manager?: true } = {}) {
    const t = this.trashRow(id)
    const by = this.principal(byUserId)
    // `manager`: a team project's own folder, deleted for good with its project by whoever manages it (routes/chats.ts
    // deleteProject checked mayManageProject and that this is the project's trash item)
    if (!t || !(o.manager ? t.kind === 'folder' : this.trashVisible(by, this.rules(), t) && this.mayPurge(by, t))) throw new HttpError('not_found')
    this.purgeRow(t)
    this.ctx.db.query('INSERT INTO audit_log (actor_id, action, target, detail) VALUES (?,?,?,?)').run(byUserId, 'trash.purge', t.original_path, JSON.stringify({ trashId: id, size: t.size, kind: t.kind }))
  }
  private purgeRow(t: Pick<TrashRow, 'id' | 'storage_path' | 'kind' | 'original_path' | 'folder_id'>) {
    const db = this.ctx.db
    const abs = path.join(this.root, ...t.storage_path.split('/'))
    // deleted for good: a synced folder that held it drops it from its history too, its bytes hashed from the trash
    // copy before it goes (hidden at once; rewritten at night: server/src/sync/purge-due.ts, rewrite.ts)
    markPurge(db, t.original_path, 'deleted', { folderId: t.folder_id, bytesAt: abs })
    if (t.storage_path.startsWith(`${PRODUCT.systemDir}/trash/`)) teamFs.rmTree(this.root, abs)
    if (t.kind === 'folder') {
      // the folder's parked rules and the history kept under them go for good as well
      const ids = (db.query("SELECT id FROM folders WHERE path = ? OR substr(path, 1, length(?) + 1) = ? || '/'").all(t.storage_path, t.storage_path, t.storage_path) as { id: string }[]).map((x) => x.id)
      for (const fid of ids) {
        // what was trashed from inside it earlier goes for good with it (its place is gone; restoring it by its path
        // alone would put it into whatever folder takes the old name)
        for (const inner of db.query('SELECT id, storage_path, kind, original_path, folder_id FROM trash_items WHERE folder_id = ? AND restored_at IS NULL AND id <> ?').all(fid, t.id) as Pick<TrashRow, 'id' | 'storage_path' | 'kind' | 'original_path' | 'folder_id'>[]) this.purgeRow(inner)
        for (const v of db.query('SELECT id, storage_path FROM file_versions WHERE folder_id = ?').all(fid) as { id: string; storage_path: string | null }[]) {
          if (v.storage_path?.startsWith(`${PRODUCT.systemDir}/history/`)) teamFs.unlink(this.root, path.join(this.root, ...v.storage_path.split('/')), { missingOk: true })
          db.query('DELETE FROM file_versions WHERE id = ?').run(v.id)
        }
        db.query('DELETE FROM folders WHERE id = ?').run(fid)
      }
      // a synced subfolder among them: its hidden repo goes too (server/src/sync/cleanup.ts)
      dropPurgedSyncRoots(this.ctx, ids)
    }
    sharesPurged(db, t.id)
    artifactDocsPurged(db, t.id)
    db.query('DELETE FROM trash_items WHERE id = ?').run(t.id)
  }

  /** POST /api/files/names-taken: of `names`, those `folder` (one the person may write) holds already, as the upload's
   * rename would see them (foldKey; a name hidden from the person counts as free), with the name on disk. */
  namesTaken(userId: string, folder: string, names: string[]): NamesTaken {
    const user = this.principal(userId)
    const rules = this.rules()
    const fr = authorize(this.fx, rules, user, folder, 'write', { mustExist: true })
    if (!fr.st!.isDirectory()) throw new ToolError('not a folder', 'not_folder')
    const here = new Map<string, string>()
    for (const n of readdirPinned(fr.abs)) if (siblingVisible(this.fx, rules, user, fr.segs, n)) here.set(foldKey(n), n)
    const taken: NamesTaken['taken'] = []
    for (const name of names) {
      const existing = here.get(foldKey(name.normalize('NFC')))
      if (existing === undefined) continue
      let dir = false
      try { dir = lstatPinned(path.join(fr.abs, existing)).isDirectory() } catch { continue }
      taken.push({ name, existing, type: dir ? 'folder' : 'file' })
    }
    return { taken }
  }

  // ---------------- uploads (small and chunked end here) ----------------
  /**
   * Put an uploaded file (already on disk at `src`, server-owned) into `folder/name`. onExists: fail -> conflict,
   * replace -> the current file becomes a version, rename -> "name (2).ext". `event`: how the file event is recorded
   * when the server made the file for the person (the preview's "PDF로 저장": action create, where it came from), or what
   * an upload's event carries (a computer file attached in a shared chat: its attachment and chat, uploads/shared-chat.ts).
   * `taken` (with rename): names that count as taken though nothing has them (an instruction file's name), so the next
   * free one is used. `keepSame` (with rename; the file screen's uploads): when the name holds this person's own upload
   * of this very file from the last 24 hours (sameFileAt), that file is kept and answered, with no "(2)" copy: a retry
   * whose first answer was lost on the way, or the same photos picked again after a dropped connection (QA TC-223).
   */
  async placeUpload(userId: string, folder: string, name: string, src: string, onExists: 'fail' | 'replace' | 'rename', sha: string, event?: { action: 'create' | 'upload'; detail: Record<string, unknown> }, o: { taken?: (name: string) => boolean; keepSame?: boolean } = {}): Promise<FileEntry> {
    const user = this.principal(userId)
    const rules = this.rules()
    const bad = name.includes('/') ? 'names cannot contain "/"' : badSegment(name.normalize('NFC'))
    if (bad) fileError('validation', 'badName', { name: bad })
    // a kept name is refused, unless the caller counts it as taken (`taken` with rename: a room's upload into its team
    // folder gets "_FILES (2).md", rooms/files.ts takenInTeamPlace)
    if (!(onExists === 'rename' && o.taken?.(name.normalize('NFC')))) refuseKept(name, 'name')
    const fr = authorize(this.fx, rules, user, folder, 'write', { mustExist: true })
    if (!fr.st!.isDirectory()) throw new ToolError('not a folder', 'not_folder')
    let finalName = name.normalize('NFC')
    if (onExists === 'rename' && o.keepSame) {
      const same = await this.sameFileAt(user, rules, fr.segs, finalName, fs.statSync(src).size, sha)
      // said in the answer: the upload made nothing new (Find work files' Undo leaves such a file alone)
      if (same) return { ...same, kept: true }
    }
    const size = fs.statSync(src).size
    let r: Authorized
    let action: FileChange['action'] = 'create'
    // refused before anything is moved (and again after)
    const pre = onExists === 'rename' ? null : authorize(this.fx, rules, user, [...fr.segs, finalName].join('/'), 'write', { mustExist: false })
    if (pre?.exists && (pre.st!.isDirectory() || onExists === 'fail')) fileError('conflict', 'exists', { name: pre.rel })
    // the upload goes next to its place (a rename, or a copy off the event loop when the upload folder is on another
    // volume): for a replace only after the old version was copied (replacing), so a crash meanwhile leaves the upload
    // where it was; else first, and from the free name below to the rename every step is synchronous
    let inc: Staged | null = null
    const stage = async () => (inc ??= await stageInstall(this.root, fr.segs, src))
    try {
      let replacedPre = false
      if (pre?.exists && onExists === 'replace') {
        // (gone meanwhile: placed as a new file below)
        try { await this.replacing(pre, { userId, kind: 'edit', incoming: stage }); replacedPre = true } catch (e) { if (!(e instanceof ToolError && e.code === 'not_found')) throw e }
      }
      if (replacedPre) { r = pre!; action = 'update' } else {
        const s = await stage()
        // the rules and the person as they are now (an upload from another volume was copied, maybe for minutes)
        const nowUser = this.principal(userId), nowRules = this.rules()
        if (onExists === 'rename') finalName = freeName(fr.abs, finalName, false, (n) => siblingVisible(this.fx, nowRules, nowUser, fr.segs, n), o.taken)
        r = authorize(this.fx, nowRules, nowUser, [...fr.segs, finalName].join('/'), 'write', { mustExist: false })
        if (r.exists) {
          if (r.st!.isDirectory() || onExists === 'fail') fileError('conflict', 'exists', { name: r.rel })
          await this.replacing(r, { userId, kind: 'edit', incoming: async () => s })
          action = 'update'
        } else commitStaged(s, r.segs)
      }
    } finally { if (inc) abortStaged(inc) }
    fileEvent(this.ctx.db, { turnId: null, userId, path: r.rel, action: event?.action ?? 'upload', size, sha256: sha, detail: { replaced: action === 'update', ...event?.detail } })
    this.extractText(r.rel)
    this.publish([{ path: r.rel, action, by: this.by(userId), turnId: null }])
    return this.entry(user, rules, r.segs)
  }

  /** The entry of this person's own upload of this very file in the last 24 hours (SAME_UPLOAD_WINDOW_MS: the upload
   * event names them, the path and this sha256, and the file is still that content, `size` bytes) at `name` or at one
   * of the names a rename would have given it then ("name (2).ext", "name (3).ext"…, up to the first free one: a retry
   * whose first answer was lost, where another file already had the name). Null otherwise: another file; the same
   * content uploaded by someone else, made another way, or longer ago (a team template uploaded again to get one's own
   * copy gets its copy, never the shared original); a folder, a link, or a name the person cannot see or read. */
  private async sameFileAt(user: Principal, rules: RuleSet, folder: string[], name: string, size: number, sha: string): Promise<FileEntry | null> {
    const [base, ext] = splitExt(name, false)
    for (let i = 1; i <= SAME_FILE_NAMES; i++) {
      const cand = i === 1 ? name : `${base} (${i})${ext}`
      const segs = [...folder, cand]
      const abs = path.join(this.root, ...segs)
      let st: fs.Stats
      try { st = lstatPinned(abs) } catch { return null } // the first free name: nothing after it is this upload's
      if (!st.isFile() || st.nlink !== 1 || st.size !== size) continue
      if (!siblingVisible(this.fx, rules, user, folder, cand) || !atLeast(rules.access(user, segs), 'read')) continue
      if ((await this.sha(abs, st)) !== sha) continue
      const since = new Date(Date.now() - SAME_UPLOAD_WINDOW_MS).toISOString()
      const mine = this.ctx.db.query("SELECT 1 FROM file_events WHERE path = ? AND user_id = ? AND action = 'upload' AND sha256 = ? AND at >= ? LIMIT 1").get(segs.join('/'), user.id, sha, since)
      if (mine) return this.entry(user, rules, segs, st)
    }
    return null
  }

  // ---------------- a deleted account ----------------
  /** A person who asked for their account to be deleted (admin/users.ts removeAccount): what they had put in the trash
   * from their personal folder goes for good now, before the folder moves to the owner's archive (a trashed item would
   * follow it there). Returns how many trash items went. */
  forgetTrashUnder(prefix: string): number {
    if (!/^users\/[^/]+$/.test(prefix)) throw new Error(`not a personal folder: ${prefix}`)
    const rows = this.ctx.db.query("SELECT id, storage_path, kind, original_path, folder_id FROM trash_items WHERE restored_at IS NULL AND (original_path = ? OR substr(original_path, 1, length(?) + 1) = ? || '/')")
      .all(prefix, prefix, prefix) as Pick<TrashRow, 'id' | 'storage_path' | 'kind' | 'original_path' | 'folder_id'>[]
    let n = 0
    for (const t of rows) {
      // a folder purged earlier in this loop took its inner items with it
      if (!this.ctx.db.query('SELECT 1 FROM trash_items WHERE id = ?').get(t.id)) continue
      this.purgeRow(t); n++
    }
    return n
  }

  /** After the personal folder of a deleted account moved or was removed: file history (with its stored copies) and
   * folder records still under users/<id>/ belong to no file anyone can open, and go now. */
  forgetRecordsUnder(prefix: string): { versions: number; folders: number } {
    if (!/^users\/[^/]+$/.test(prefix)) throw new Error(`not a personal folder: ${prefix}`)
    const db = this.ctx.db
    const under = "(path = ? OR substr(path, 1, length(?) + 1) = ? || '/')"
    sharesForgotten(db, prefix)
    artifactDocsForgotten(db, prefix)
    let versions = 0
    for (const v of db.query(`SELECT id, storage_path FROM file_versions WHERE ${under}`).all(prefix, prefix, prefix) as { id: string; storage_path: string | null }[]) {
      if (v.storage_path?.startsWith(`${PRODUCT.systemDir}/history/`)) teamFs.unlink(this.root, path.join(this.root, ...v.storage_path.split('/')), { missingOk: true })
      db.query('DELETE FROM file_versions WHERE id = ?').run(v.id)
      versions++
    }
    // a folder record still used by a trashed item (someone else's, in theory) stays for that item
    const folders = db.query(`DELETE FROM folders WHERE ${under} AND id NOT IN (SELECT folder_id FROM trash_items WHERE folder_id IS NOT NULL AND restored_at IS NULL) AND id NOT IN (SELECT folder_id FROM file_versions WHERE folder_id IS NOT NULL)`).run(prefix, prefix, prefix).changes
    return { versions, folders }
  }

  // ---------------- retention ----------------
  /** Purge expired trash and old versions (settings trashRetentionDays via purge_at, fileHistoryRetentionDays). */
  sweep(now = Date.now()) {
    const db = this.ctx.db
    let trash = 0, versions = 0
    // one item that cannot be removed is logged and left; it never stops the clean-up of the others
    for (const t of db.query('SELECT id, storage_path, kind, original_path, folder_id FROM trash_items WHERE restored_at IS NULL AND purge_at <= ?').all(iso(now)) as TrashRow[]) {
      try { this.purgeRow(t); trash++ } catch (err) { this.ctx.log.warn('a trash item could not be removed', { id: t.id, err: String((err as Error)?.message ?? err) }) }
    }
    // the value the admin screen shows (stored setting or DEFAULT_SETTINGS): one source, so the two cannot drift
    const keepDays = getTeamSettings(db).fileHistoryRetentionDays
    const cutoff = iso(now - keepDays * DAY)
    for (const v of db.query('SELECT id, storage_path FROM file_versions WHERE created_at < ? LIMIT 5000').all(cutoff) as { id: string; storage_path: string | null }[]) {
      try { if (v.storage_path?.startsWith(`${PRODUCT.systemDir}/history/`)) teamFs.unlink(this.root, path.join(this.root, ...v.storage_path.split('/')), { missingOk: true }) } catch (err) {
        this.ctx.log.warn('a kept version could not be removed', { id: v.id, err: String((err as Error)?.message ?? err) })
        continue
      }
      db.query('DELETE FROM file_versions WHERE id = ?').run(v.id)
      versions++
    }
    return { trash, versions }
  }
}

/** The reason a delete_files path failed, for the AI: the checks' own words; anything else is not shown. */
/** A file event's detail for a write by `o.tool` (the folder sync adds via: 'sync', which the dev environment's change
 * window counts as an edit from outside: devenv/track.ts). */
const eventDetail = (o: By): Record<string, unknown> => ({ tool: o.tool ?? 'file-screen', ...(o.tool === 'sync' ? { via: 'sync' } : {}) })

const aiReason = (e: unknown) => (e instanceof Denied || e instanceof ToolError || e instanceof HttpError || e instanceof FileError ? e.message : internalWhy('delete_files', e))

/** Every active person with their groups (who could be affected by an audience change). */
export function activePeople(db: AppContext['db']): Principal[] {
  const users = db.query("SELECT id, name, CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role FROM users WHERE status = 'active' AND deleted_at IS NULL").all() as { id: string; name: string; role: Principal['role'] }[]
  const groups = new Map<string, string[]>()
  for (const m of db.query('SELECT group_id, user_id FROM group_members').all() as { group_id: string; user_id: string }[]) groups.set(m.user_id, [...(groups.get(m.user_id) ?? []), m.group_id])
  return users.map((u) => ({ ...u, groups: groups.get(u.id) ?? [] }))
}

/** Move the folders rows at `from` and below it to `to` (rules are kept by path). */
/** Whose side of the personal-folder edge a path is on: 'users/<id>' for a personal folder, '' for team folders. */
function personalSide(segs: readonly string[]): string {
  return segs[0] === 'users' ? `users/${segs[1] ?? ''}` : ''
}

function rebaseFolders(db: AppContext['db'], from: string, to: string) {
  db.query("UPDATE folders SET path = ? || substr(path, length(?) + 1) WHERE path = ? OR substr(path, 1, length(?) + 1) = ? || '/'").run(to, from, from, from, from)
}

/** The largest k <= n such that buf[0, k) does not end inside a UTF-8 sequence (looks at most 3 bytes back). */
export function utf8Boundary(buf: Uint8Array, n: number): number {
  let i = n
  let back = 0
  while (i > 0 && back < 3 && (buf[i - 1]! & 0xc0) === 0x80) { i--; back++ }
  if (i === 0) return n
  const lead = buf[i - 1]!
  const len = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1
  // the sequence starting at i-1 needs `len` bytes; cut before it when they are not all there
  return len > 1 && i - 1 + len > n ? i - 1 : n
}

/** SQLite default timestamps ("2026-10-21T03:04:05.678Z") are already ISO; older rows may lack the Z. */
export const normIso = (s: string) => (/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z')
const encodeCursor = (n: number) => Buffer.from(String(n)).toString('base64url')
const decodeCursor = (c: string | undefined) => {
  if (!c) return 0
  const n = Number(Buffer.from(c, 'base64url').toString())
  return Number.isInteger(n) && n >= 0 ? n : 0
}
