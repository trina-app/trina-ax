// The folder sync on the team server (docs/decisions/20261202-folder-sync.md; plan docs/AGENTS/plan/20261202-0756-
// terminal-project-git.md, "Server", PR 1a). Routes: server/src/routes/sync.ts. One hidden bare repo per synced folder
// at <team>/.system/git/<syncId>.git, branch main; the team folder stays what people see.
//
// - Link: a project chat's folder (or a subfolder). The chat must be one the person sees, with a project; a guest is
//   refused; read access. The synced folder is kept by id (the project, and a folders row for a subfolder), so a move
//   or a trash restore needs no follow-up. Link makes the repo and its first point from the team folder.
// - Every call: the chat again, the folder access again (read for changes, write for send), the limited subfolders
//   again (left out of everything), a rate limit per person and folder.
// - Under the folder's lock (the project's queue, shared with the dev environment's box commands: devenv/track.ts):
//   first the team folder's own changes since main become one commit ("team-side commit"), with the same filters as a
//   send. Then the call.
// - Send, the fast path only in this version: `base` == main. The computer's files are one commit on main, authored as
//   the person (`<userId> <userId@users.invalid>`, a plain message). Journal first (sync_journal), then each file is one
//   conditional write through TeamFiles as the person (text: save() with the sha256 from main; bytes:
//   writeIfUnchanged()): written only if the team file still has that content, else both are kept (conflictCopyName).
//   Then main moves (compare-and-swap). A delete and a new file with the same sha256 in one send are one Files move.
// - Send, `base` a commit of the repo that is not main: a merge (mergeApply; server/src/sync/merge.ts): clean files
//   are written as above and main gets a merge commit (parents: main and the computer's commit). Text conflicts wait for
//   the AI (server/src/sync/pending.ts); the next sync records the combined files as the merge. `base` unknown (not in
//   the repo, also after the id map of a history rewrite: rewrite.ts) or null on a folder with files: nothing is
//   written, the answer is needsCombine (the computer receives and sends again).
// - The answer's `own` is the computer's own commit (its files exactly). After a merge `head` holds bytes the computer
//   did not send: the computer receives changes since `own` before it uses `head` as its base, so every byte that came
//   from someone else (a teammate, a merge, the AI's combine) arrives as a received change.
// - Audit rows: counts, sizes, chat, turn. Never a file name or content.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { PRODUCT } from '@mycel/shared'
import { SyncSendMeta, SYNC_NO_HISTORY_FROM, SYNC_REPO_MAX, SYNC_ROOTS_MAX, type SyncChangesList, type SyncLinked, type SyncRefusal, type SyncSent } from '@mycel/shared/api'
import { foldCollisions, judgePath } from '@mycel/shared/manifest/exclude'
import type { AppContext } from '../context'
import { newId } from '../db'
import { HttpError } from '../http/errors'
import { audit } from '../admin/audit'
import { ensureFolderRow } from '../admin/folders'
import { getChatRuntime } from '../chat/runtime'
import { chatFor } from '../chat/shared'
import { tr } from '../chat/i18n'
import { personLocale } from '../files/media-text'
import { canWrite } from '../chat/projects'
import { inProjectQueue } from '../devenv/track'
import { atLeast, loadPrincipal, type Principal } from '../policy/access'
import { authorize } from '../policy/authorize'
import { Denied, ToolError } from '../policy/errors'
import { componentC } from '../team-files/component'
import { savableAsText, type TeamFiles } from '../team-files/service'
import { hashFile, sameFile } from '../team-files/place'
import { uploadTypeProblem } from '../uploads/file-type'
import { assertStorageRoom, simpleRoom, storageRoom, storageSnapshot, storageState } from '../system/storage'
import { syncGit, type GitState } from './git'
import { mediaKind, type MediaKind } from './media'
import { frameFolders, inRepo, loadStateCache, readFolderState, readForRepo, saveStateCache, type FileInfo, type FolderState } from './state'
import { blobOid, GitRepo, isUnderAny, type Mode, type TreeEntry } from './tree'
import { BadZip, readSendZip, type SentFile } from './zip'
import { openJournal, closeJournal, recoverJournals, type JournalWrite } from './journal'
import { mergeSend, sorted, type Entries } from './merge'
import { closePendingAsCopy, closeRow, combinedRows, conflictsOf, expirePending, openPending, openPendingRows } from './pending'
import { conflictCopyName } from '../files/store'
import { teamDefaultLocale, teamTimeZone } from '../admin/settings'
import { firstSendPart, restoresBetween, TRAILER } from './history'
import { deadSyncRoots, dropDeadSyncRoots, dropSyncFiles, markMissing } from './cleanup'
import { allTables, CHAT_TABLES, hasChatTables, PROJECT_TABLES, tablesOf, type SyncTables } from './tables'
import { isPeopleRow } from '../chat/chat-audience'
import { isInternalChat } from '../chat/internal-chats'
import { dropFolderRow, ensureFolderRow as folderRowFor, getFolder, getFolderByPath, resolveFolderPath, writeFolderAccess } from '../admin/folders'
import { chatFolderRules, chatRootOf, inPersonalFiles, SYNCED_DIR_NAMES, syncedDirName, titleSegment, writeChatFolderRules } from './chat-folder'
import { foldKey } from '../policy/names'
import { newNameProblem } from '@mycel/shared/manifest/names'
import { rmdirPinned } from '../policy/pinned'
import { purgedPaths, purgeItems, purgeOids, purgeTest, underItem } from './purge-due'

export const SYNC_RATE = { linkPerMinute: 10, sendPerMinute: 30, receivePerMinute: 60 }
/** The clock of the 24 h fallback (tests move it). */
export const syncClock = { now: () => Date.now() }
/** The repo cap and the synced folders of one project at most (tests lower them). */
export const syncLimits = { repoMax: SYNC_REPO_MAX, rootsMax: SYNC_ROOTS_MAX, compactEveryMs: 10 * 60_000 }

/** A synced folder's row: a project's folder or a folder in it (sync_roots), or a chat's folder with no project
 * (kind 'chat', sync_chat_roots: `chat_id`, no project). */
export interface RootRow { id: string; kind: 'project' | 'folder' | 'chat'; project_id: string | null; folder_id: string | null; head: string | null; chat_id?: string | null }

/** A synced folder as it is now: its path read from the project (and folders row) at this call. `t`: its tables.
 * A chat's folder has no project (projectId and projectFolder null). */
export interface Root { row: RootRow; t: SyncTables; projectId: string | null; projectFolder: string | null; folder: string; limited: string[] }

const PROJECT_ROW = 'SELECT id, kind, project_id, folder_id, head FROM sync_roots'
const CHAT_ROW = "SELECT id, 'chat' AS kind, NULL AS project_id, folder_id, head, chat_id FROM sync_chat_roots"

/** Where a chat keeps its synced folder: its project's folder, or (no project) a folder of its own (sync/chat-folder.ts). */
export type ChatPlace = { kind: 'project'; projectId: string; folder: string } | { kind: 'chat'; chatId: string; creator: string; title: string; people: boolean; mine: boolean }

const refuse = (code: 'forbidden' | 'not_found' | 'unavailable' | 'validation' | 'payload_too_large', reason: SyncRefusal, message?: string): never => {
  throw new HttpError(code, message, { params: { reason } })
}

/** The sent paths that make names one on a Mac or Windows (foldCollisions `groups`, Linux QA F1): in each group the
 * names the team has (a path of `teamPaths` under them) stay, or the first by code point when the team has none; every
 * sent path under another name of the group is named. */
export function foldClashPaths(groups: string[][], teamPaths: Iterable<string>, mine: readonly string[]): string[] {
  const prefixes = (p: string) => p.split('/').map((_, i, a) => a.slice(0, i + 1).join('/'))
  const teamPre = new Set<string>()
  for (const p of teamPaths) for (const x of prefixes(p)) teamPre.add(x)
  const losing = new Set<string>()
  for (const g of groups) {
    const theirs = g.filter((x) => teamPre.has(x))
    const keep = new Set(theirs.length ? theirs : [[...g].sort()[0]!])
    for (const x of g) if (!keep.has(x)) losing.add(x)
  }
  return [...new Set(mine)].filter((p) => prefixes(p).some((x) => losing.has(x)))
}

/** A send refused for names that are one on a Mac or Windows: the sent paths of the clash are named (params.paths, as
 * bad names are, with params.clash 'case'), so a computer on a case-sensitive disk leaves them out and sends the rest
 * in one more try. None named (two team names clash): refused as a whole, as before. */
const refuseFoldClash = (groups: string[][], teamPaths: Iterable<string>, mine: readonly string[]): never => {
  const named = foldClashPaths(groups, teamPaths, mine)
  throw new HttpError('validation', undefined, { params: { reason: 'bad_path', ...(named.length ? { clash: 'case', path: named[0]!, paths: JSON.stringify(named) } : {}) } })
}

/** Test seams: called between steps of a send (after the team-side commit; after the journal row, before the writes;
 * after each write) */
export const syncHooks: { afterTeamCommit?: () => void | Promise<void>; afterJournal?: () => void | Promise<void>; afterWrite?: (n: number) => void | Promise<void>; afterHash?: (path: string) => void } = {}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const who = (userId: string) => ({ name: userId, email: `${userId}@users.invalid` })

export class SyncService {
  private recent = new Map<string, number[]>()
  constructor(readonly ctx: AppContext) {}

  get files(): TeamFiles { return componentC(this.ctx).files }
  get teamRoot() { return this.files.root }
  private get dataDir() { return path.join(this.ctx.config.dataDir, 'sync') }

  /** The repo of a synced folder. */
  repo(syncId: string): GitRepo {
    const home = path.join(this.dataDir, 'home')
    fs.mkdirSync(home, { recursive: true, mode: 0o700 })
    return new GitRepo(path.join(this.teamRoot, PRODUCT.systemDir, 'git', `${syncId}.git`), home, path.join(this.dataDir, 'tmp'))
  }
  private cacheFile(syncId: string) { return path.join(this.dataDir, 'state', `${syncId}.json`) }

  /** Is git there (and new enough)? */
  git(): GitState { return syncGit() }
  needGit() { if (this.git().state !== 'ok') refuse('unavailable', 'git_missing') }

  // ---------------- limits ----------------
  /** At most `max` calls a minute per key (429 with retryAfter). */
  limit(key: string, max: number, at = Date.now()) {
    const list = (this.recent.get(key) ?? []).filter((x) => at - x < 60_000)
    if (list.length >= max) { this.recent.set(key, list); throw new HttpError('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((60_000 - (at - list[0]!)) / 1000)) }) }
    list.push(at)
    this.recent.set(key, list)
    if (this.recent.size > 10_000) {
      for (const [k, ts] of this.recent) if (!ts.some((x) => at - x < 60_000)) this.recent.delete(k)
      // still over: the oldest keys go (a backstop; every key is a person and a project or synced folder that exists)
      for (const k of this.recent.keys()) { if (this.recent.size <= 10_000) break; this.recent.delete(k) }
    }
  }

  // ---------------- who and where ----------------
  person(userId: string): Principal {
    const p = loadPrincipal(this.ctx.db, userId)
    if (!p) refuse('forbidden', 'no_access')
    if (p!.role === 'guest') refuse('forbidden', 'guest')
    return p!
  }

  /** The chat as the person sees it now, and its project; a chat with no project (its creator's alone, or shared by
   * name) has a synced folder of its own (sync/chat-folder.ts). Never a room's side chat or the server's own chat. */
  chatPlace(userId: string, chatId: string): ChatPlace {
    const rt = getChatRuntime(this.ctx)
    const locale = personLocale(this.ctx.db, userId)
    let chat: ReturnType<typeof chatFor>
    try { chat = chatFor(rt, userId, chatId, 'view', { locale }) } catch (e) {
      // a chat the person cannot open: never the bare 404 an older server gives for a missing route (the app would read
      // it as "no folder sync here" and say nothing). Taken out of the chat (its people changed, or made private again):
      // the chat's own reason with the folder's sentence; any other chat it cannot see (never in it, deleted, missing):
      // one reason and one sentence for all of them, so the answer never tells whether a chat exists. A project's own
      // reasons (no longer a member, in the trash) pass as they are.
      if (e instanceof HttpError && e.code === 'not_found') {
        const reason = e.extra.params?.reason
        if (reason === 'no_longer_shared') throw new HttpError('not_found', tr('syncNoLongerInChat', locale), { params: { reason } })
        if (reason === undefined) refuse('not_found', 'not_in_chat', tr('syncNotInChat', locale))
      }
      throw e
    }
    if (!chat.row.project_id) {
      if (chat.row.side_room_id || chat.row.deleted_at || isInternalChat(this.ctx.db, chat.row.id) || !hasChatTables(this.ctx.db)) refuse('forbidden', 'no_project')
      return { kind: 'chat', chatId: chat.row.id, creator: chat.row.user_id, title: chat.row.title, people: isPeopleRow(chat.row), mine: chat.row.user_id === userId }
    }
    if (chat.kind === 'people') refuse('forbidden', 'no_project')
    const p = rt.store.projectRow(chat.row.project_id!)
    if (!p || p.trashed_with !== null) refuse('not_found', 'no_access')
    return { kind: 'project', projectId: p!.id, folder: p!.folder_path }
  }

  /** The chat's project only (GitHub mode, ./github.ts, is a project's choice): a chat with no project is refused. */
  chatProject(userId: string, chatId: string): { projectId: string; folder: string } {
    const cp = this.chatPlace(userId, chatId)
    if (cp.kind !== 'project') return refuse('forbidden', 'no_project')
    return cp
  }

  /** Limited subfolders strictly inside `folder`, relative to it. */
  private limitedIn(folder: string): string[] {
    const rules = this.files.rules()
    return rules.boundaryFolders().filter((f) => rules.limitedAt(f) && f.startsWith(folder + '/')).map((f) => f.slice(folder.length + 1)).sort()
  }

  /** A synced folder's row by its id, of either kind (null: none). */
  rowById(syncId: string): RootRow | null {
    const row = this.ctx.db.query(`${PROJECT_ROW} WHERE id = ?`).get(syncId) as RootRow | null
    if (row || !hasChatTables(this.ctx.db)) return row
    return this.ctx.db.query(`${CHAT_ROW} WHERE id = ?`).get(syncId) as RootRow | null
  }

  /** Every synced folder's row, of both kinds. */
  allRows(): (RootRow & { mode: string })[] {
    const rows = this.ctx.db.query('SELECT id, kind, project_id, folder_id, head, mode FROM sync_roots').all() as (RootRow & { mode: string })[]
    if (hasChatTables(this.ctx.db)) rows.push(...(this.ctx.db.query("SELECT id, 'chat' AS kind, NULL AS project_id, folder_id, head, chat_id, mode FROM sync_chat_roots").all() as (RootRow & { mode: string })[]))
    return rows
  }

  /** The root row's folder now; refused when it is gone, in the trash, or out of its project. A chat's folder: wherever
   * its folders row is now (it follows moves), never in the trash. */
  where(row: RootRow): Root {
    if (row.kind === 'chat') {
      const f = row.folder_id ? getFolder(this.ctx.db, row.folder_id) : null
      if (!f || f.path === '' || f.path.split('/')[0] === PRODUCT.systemDir) refuse('not_found', 'no_access')
      return { row, t: CHAT_TABLES, projectId: null, projectFolder: null, folder: f!.path, limited: this.limitedIn(f!.path) }
    }
    const p = getChatRuntime(this.ctx).store.projectRow(row.project_id!)
    if (!p || p.trashed_with !== null) refuse('not_found', 'no_access')
    let folder = p!.folder_path
    if (row.kind === 'folder') {
      const f = this.ctx.db.query('SELECT path FROM folders WHERE id = ?').get(row.folder_id) as { path: string } | null
      // gone, parked in the trash (.system/...), or moved out of the project
      if (!f || !f.path.startsWith(folder + '/')) refuse('not_found', 'no_access')
      folder = f!.path
    }
    if (folder.split('/')[0] === PRODUCT.systemDir) refuse('not_found', 'no_access')
    return { row, t: PROJECT_TABLES, projectId: p!.id, projectFolder: p!.folder_path, folder, limited: this.limitedIn(folder) }
  }

  /** A root by id with its folder now, with no person's check (start-up recovery); null when its folder is gone. */
  rootById(syncId: string): Root | null {
    const row = this.rowById(syncId)
    if (!row) return null
    try { return this.where(row) } catch { return null }
  }

  /** The root of `rootId` when `userId` may read its folder now (chat:sync/: server/src/sync/place.ts), else null. */
  readableRoot(userId: string, rootId: string): Root | null {
    try {
      const user = this.person(userId)
      const root = this.rootById(rootId)
      if (!root) return null
      this.access(user, root.folder, 'read')
      return root
    } catch { return null }
  }

  /** Close the waiting conflicts older than 24 h of every synced folder (the hourly timer of routes/sync.ts; each call
   * under a folder's lock does it for that folder too). */
  async expireAll(now = Date.now()): Promise<void> {
    if (this.git().state !== 'ok') return
    const ids = allTables(this.ctx.db).flatMap((t) => this.ctx.db.query(`SELECT DISTINCT root_id FROM ${t.pending} WHERE done_at IS NULL AND created_at < ?`).all(new Date(now - 24 * 3600_000).toISOString()) as { root_id: string }[])
    for (const { root_id } of ids) {
      const root = this.rootById(root_id)
      if (!root) continue
      try { await this.locked(root, async () => { await expirePending(this, root, this.repo(root_id), now) }) } catch (e) { this.ctx.log.warn('folder sync: closing old conflicts failed', { err: e, root: root_id }) }
    }
  }

  /** The person may read (or write) the folder now; it is a folder. */
  access(user: Principal, folder: string, op: 'read' | 'write') {
    let r
    try { r = authorize(this.files.fx, this.files.rules(), user, folder, 'read', { mustExist: true }) } catch (e) {
      if (e instanceof Denied || e instanceof ToolError) refuse('not_found', 'no_access')
      throw e
    }
    if (!r!.st!.isDirectory()) refuse('not_found', 'no_access')
    if (op === 'write' && !canWrite(this.ctx.files, user, folder)) refuse('forbidden', 'read_only')
  }

  /** The root of `syncId` for this person and chat, checked again (see the header). */
  private rootFor(userId: string, syncId: string, chatId: string, op: 'read' | 'write'): { root: Root; user: Principal } {
    const user = this.person(userId)
    const row = this.rowById(syncId)
    if (!row) refuse('not_found', 'no_access')
    const cp = this.chatPlace(userId, chatId)
    if (cp.kind === 'project' ? cp.projectId !== row!.project_id : row!.kind !== 'chat' || row!.chat_id !== cp.chatId) refuse('not_found', 'no_access')
    const root = this.where(row!)
    this.access(user, root.folder, op)
    this.withinCap(root.row)
    return { root, user }
  }

  /** The live linked subfolders of a project (folder in the project and on disk), oldest first. The project folder's
   * own root is not one of them: it is always allowed. */
  private liveFolderRoots(projectId: string): Root[] {
    const rows = this.ctx.db.query(`${PROJECT_ROW} WHERE project_id = ? AND kind = 'folder' ORDER BY created_at, id`).all(projectId) as RootRow[]
    return rows.flatMap((r) => {
      let root: Root
      try { root = this.where(r) } catch { return [] }
      // missing from the disk: not live; marked, and dropped once missing longer than the grace (cleanup.ts)
      const here = isDir(path.join(this.teamRoot, root.folder))
      // missing only while its project folder is there (a whole mount away is not a missing subfolder)
      if (here || isDir(path.join(this.teamRoot, root.projectFolder!))) markMissing(this.ctx, r.id, !here)
      return here ? [root] : []
    })
  }

  /** At use: a linked subfolder past the first `rootsMax` live ones (one came back from the trash, say), or one that
   * was moved into another linked subfolder (its files would be copied twice), is refused (also for Files › Version history). */
  withinCap(row: RootRow) {
    if (row.kind !== 'folder') return
    const allowed = this.liveFolderRoots(row.project_id!).slice(0, syncLimits.rootsMax)
    const me = allowed.find((r) => r.row.id === row.id)
    if (!me) refuse('validation', 'too_many_roots')
    if (allowed.some((r) => r.row.id !== row.id && me!.folder.startsWith(r.folder + '/'))) refuse('validation', 'nested_root')
  }

  /** The project's linked subfolders that are gone for good (deadSyncRoots), dropped under the project's lock. One
   * missing from the disk (a rename outside the app, a mount that is not there) only stops counting as live. */
  private async dropDead(projectId: string, projectFolder: string) {
    if (!deadSyncRoots(this.ctx, projectId).length) return
    await inProjectQueue(this.ctx, { id: projectId, folderPath: projectFolder }, async () => { dropDeadSyncRoots(this.ctx, projectId) })
  }

  /** The limited subfolders the person can see (the others are left out without a name). */
  private leftOutFor(user: Principal, root: Root): string[] {
    const rules = this.files.rules()
    return root.limited.filter((l) => atLeast(rules.access(user, `${root.folder}/${l}`.split('/')), 'read'))
  }

  /** A chat folder's own chain (its path changes when the chat is shared: a queue keyed by path would start afresh). */
  private chatChains = new Map<string, Promise<unknown>>()

  /** One writer per repo: the project's queue (devenv/track.ts). A chat's folder: its own chain, and inside it the
   * queue of its folder as it is when the call starts (in users/<id>/: the person's own-folder queue too, the order of
   * the box commands there). The move on sharing takes the same chain (moveChatFolder). */
  locked<T>(root: Root, fn: () => Promise<T>): Promise<T> {
    // a send that stopped half way (an error, not only a crash) is finished or rolled back before the next call
    // and the text conflicts no one combined in 24 h are kept as conflict copies (pending.ts)
    const run = async () => {
      await recoverJournals(this.ctx, root.row.id)
      if (this.git().state === 'ok' && openPendingRows(this.ctx, root.row.id).length) await expirePending(this, root, this.repo(root.row.id), syncClock.now())
      return fn()
    }
    if (root.row.kind !== 'chat') return inProjectQueue(this.ctx, { id: root.projectId!, folderPath: root.projectFolder! }, run)
    return this.chatChain(root.row.id, async () => {
      // the folder as it is now (a move may have run while this call waited)
      const now = this.where(root.row)
      root.folder = now.folder
      root.limited = now.limited
      return inProjectQueue(this.ctx, { id: `sync-chat-${root.row.id}`, folderPath: root.folder }, run)
    })
  }

  /** Run `fn` after every earlier call of this chat folder's chain. */
  chatChain<T>(rootId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chatChains.get(rootId) ?? Promise.resolve()
    const p = prev.then(fn, fn)
    const tail = p.catch(() => {})
    this.chatChains.set(rootId, tail)
    void tail.then(() => { if (this.chatChains.get(rootId) === tail) this.chatChains.delete(rootId) })
    return p
  }

  // ---------------- link ----------------
  async link(userId: string, chatId: string, subfolder?: string): Promise<SyncLinked> {
    const user = this.person(userId)
    const cp = this.chatPlace(userId, chatId)
    // a chat with no project: its own folder (sync/chat-folder.ts)
    if (cp.kind === 'chat') return this.linkChat(user, cp, subfolder)
    // after the chat: someone who cannot see it learns nothing of the server
    this.needGit()
    let folder = cp.folder
    if (subfolder) {
      // a name the sync never takes (an excluded or refused name) is not a folder it can link
      if (judgePath(subfolder).kind !== 'ok') refuse('validation', 'bad_subfolder')
      let r
      try { r = authorize(this.files.fx, this.files.rules(), user, `${cp.folder}/${subfolder}`, 'read', { mustExist: true }) } catch (e) {
        if (e instanceof Denied || e instanceof ToolError) refuse('not_found', 'no_access')
        throw e
      }
      if (!r!.st!.isDirectory()) refuse('validation', 'bad_subfolder')
      folder = r!.rel
      if (isUnderAny(subfolder, this.limitedIn(cp.folder))) refuse('validation', 'bad_subfolder')
    }
    // a subfolder (a repo of its own) needs write access; a reader links the project folder only
    this.access(user, folder, subfolder ? 'write' : 'read')
    // after the checks, per person and project: another subfolder name is not another allowance
    this.limit(`link:${userId}:${cp.projectId}`, SYNC_RATE.linkPerMinute)
    // the missing marks brought up to date first (liveFolderRoots), then what is gone for good is dropped
    this.liveFolderRoots(cp.projectId)
    await this.dropDead(cp.projectId, cp.folder)
    // a project whose folder uses a GitHub repository (server/src/sync/github.ts) is never kept by Trina's sync. Checked
    // with no await before the insert below, as setGitHub checks for a sync_roots row before its own insert.
    if (this.ctx.db.query('SELECT 1 FROM sync_github WHERE project_id = ?').get(cp.projectId)) refuse('validation', 'github_mode')
    const folderId = subfolder ? ensureFolderRow(this.ctx.db, folder).id : null
    let row = this.ctx.db.query("SELECT id, kind, project_id, folder_id, head FROM sync_roots WHERE project_id = ? AND COALESCE(folder_id, '') = ?").get(cp.projectId, folderId ?? '') as RootRow | null
    if (!row) {
      // a new linked subfolder is a new repo with its own copy of its files: a few live ones per project (one that
      // comes back from the trash past the cap is refused at use: withinCap), none inside or around another (the same
      // files again), and room on the team's disk before it is made. The project folder's own root is always allowed.
      if (folderId) {
        const live = this.liveFolderRoots(cp.projectId)
        // every row counts against twice the cap (missing or in the trash), so a rename-and-link loop stops early
        const all = (this.ctx.db.query("SELECT COUNT(*) AS n FROM sync_roots WHERE project_id = ? AND kind = 'folder'").get(cp.projectId) as { n: number }).n
        if (live.length >= syncLimits.rootsMax) refuse('validation', 'too_many_roots')
        if (all >= 2 * syncLimits.rootsMax) {
          // says how many of them wait in the trash (emptying it frees them)
          const trashed = (this.ctx.db.query("SELECT COUNT(*) AS n FROM sync_roots s JOIN folders f ON f.id = s.folder_id WHERE s.project_id = ? AND s.kind = 'folder' AND f.path LIKE ?").get(cp.projectId, `${PRODUCT.systemDir}/%`) as { n: number }).n
          throw new HttpError('validation', undefined, { params: { reason: 'too_many_roots', ...(trashed ? { trashed } : {}) } })
        }
        for (const r of live) if (isUnderAny(folder, [r.folder]) || isUnderAny(r.folder, [folder])) refuse('validation', 'nested_root')
      }
      // the first link of a project decides how its folder is kept in step (Trina's sync or a GitHub repository,
      // ./github.ts): an editor's choice, never a reader's
      if (!canWrite(this.ctx.files, user, cp.folder) && !this.ctx.db.query('SELECT 1 FROM sync_roots WHERE project_id = ? LIMIT 1').get(cp.projectId)) refuse('forbidden', 'read_only')
      assertSyncRoom(0)
      const id = newId()
      this.ctx.db.query('INSERT INTO sync_roots (id, kind, project_id, folder_id, mode, linked_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, folderId ? 'folder' : 'project', cp.projectId, folderId, 'trina', userId, new Date().toISOString())
      row = { id, kind: folderId ? 'folder' : 'project', project_id: cp.projectId, folder_id: folderId, head: null }
    } else this.withinCap(row)
    const root = this.where(row)
    const head = await this.locked(root, async () => {
      const repo = this.repo(row!.id)
      await repo.init()
      return (await this.teamCommit(root, repo, userId, { stale: true })).head
    })
    audit(this.ctx.db, { actor: userId, action: 'sync.link', target: row.id, detail: { chatId, subfolder: !!subfolder } })
    return { syncId: row.id, mode: 'trina', folder: root.folder, head, canSend: canWrite(this.ctx.files, user, root.folder), leftOut: this.leftOutFor(user, root) }
  }

  // ---------------- a chat's own folder (sync/chat-folder.ts) ----------------
  /** The chat root of a chat (null: none yet). */
  chatRow(chatId: string): RootRow | null {
    if (!hasChatTables(this.ctx.db)) return null
    return this.ctx.db.query(`${CHAT_ROW} WHERE chat_id = ?`).get(chatId) as RootRow | null
  }

  /**
   * Link a chat with no project. Its folder is made at the first link: users/<creator>/Synced/<title>/ for a chat that
   * is its creator's alone (only its creator sees it), shared/<title>/ with the chat's rules for a chat shared by name
   * (anyone in it may link first). A subfolder is not offered: the chat's folder is linked whole.
   */
  private async linkChat(user: Principal, cp: Extract<ChatPlace, { kind: 'chat' }>, subfolder?: string): Promise<SyncLinked> {
    if (subfolder) refuse('validation', 'bad_subfolder')
    this.needGit()
    this.limit(`link:${user.id}:chat:${cp.chatId}`, SYNC_RATE.linkPerMinute)
    // one first link at a time per chat (two computers of one person, or two people of a shared chat, at once)
    let row = await this.chatChain(`link:${cp.chatId}`, async () => {
      const had = this.chatRow(cp.chatId)
      if (had) return had
      assertSyncRoom(0)
      return this.makeChatRoot(user, cp)
    })
    // shared by name while its folder is still in its creator's files (the move after the share did not finish): its
    // creator's link moves it now; anyone else cannot open it until then
    if (cp.people && inPersonalFiles(this.where(row).folder)) {
      if (!cp.mine) refuse('not_found', 'no_access')
      await this.moveChatFolder(cp.chatId, user.id)
      row = this.chatRow(cp.chatId) ?? row
    }
    const root = this.where(row)
    this.access(user, root.folder, 'read')
    const head = await this.locked(root, async () => {
      const repo = this.repo(row.id)
      await repo.init()
      return (await this.teamCommit(root, repo, user.id, { stale: true })).head
    })
    audit(this.ctx.db, { actor: user.id, action: 'sync.link', target: row.id, detail: { chatId: cp.chatId, chat: cp.people ? 'people' : 'solo' } })
    return { syncId: row.id, mode: 'trina', folder: root.folder, head, canSend: canWrite(this.ctx.files, user, root.folder), leftOut: this.leftOutFor(user, root) }
  }

  /** A free folder name in `parentAbs` from `base` ("Promo", "Promo (2)", …), compared as the team folder folds names.
   * `taken`: names that count as taken though nothing is on disk (folders rows kept for a folder of that name). */
  private freeName(parentAbs: string, base: string, taken: readonly string[] = []): string {
    const used = new Set<string>(taken.map((n) => foldKey(n)))
    try { for (const e of fs.readdirSync(parentAbs)) used.add(foldKey(e)) } catch { /* not there yet */ }
    let out = base
    for (let i = 2; used.has(foldKey(out)); i++) out = `${base} (${i})`
    return out
  }

  /** The folder in a person's own files for their solo chats' synced folders: one already there under any language's
   * name (the first version made "Synced" for everyone: those paths stay), else the name in their language. */
  private syncedDirFor(userId: string): string {
    const home = path.join(this.teamRoot, 'users', userId)
    const names = new Set(Object.values(SYNCED_DIR_NAMES).map((n) => foldKey(n)))
    try { for (const e of fs.readdirSync(home)) if (names.has(foldKey(e)) && isDir(path.join(home, e))) return e } catch { /* not there yet */ }
    return syncedDirName(this.ctx.db, userId)
  }

  /** The chat's folder name (its title as one checked segment). */
  private chatFolderName(cp: { chatId: string; title: string }): string {
    return titleSegment(cp.title, `Chat ${cp.chatId.slice(-6)}`)
  }

  /** Make a chat's folder and its root row (see linkChat). */
  private makeChatRoot(user: Principal, cp: Extract<ChatPlace, { kind: 'chat' }>): RootRow {
    const db = this.ctx.db
    const at = new Date().toISOString()
    const id = newId()
    const base = this.chatFolderName(cp)
    if (!cp.people) {
      // the creator's own chat: in their own files (only they see the chat, so the person linking is its creator)
      if (!cp.mine) refuse('not_found', 'no_access')
      // its folder named in the person's language ("동기화", "Synced"); one made before under any of the names is kept
      const dir = this.syncedDirFor(user.id)
      const parent = `users/${user.id}/${dir}`
      const parentAbs = path.join(this.teamRoot, 'users', user.id, dir)
      if (!isDir(parentAbs)) this.files.mkdir(user.id, parent)
      const made = this.files.mkdir(user.id, `${parent}/${this.freeName(parentAbs, base)}`)
      return db.transaction(() => {
        const f = folderRowFor(db, made.path)
        db.query(`INSERT INTO ${CHAT_TABLES.roots} (id, chat_id, folder_id, mode, linked_by, created_at) VALUES (?, ?, ?, 'trina', ?, ?)`).run(id, cp.chatId, f.id, user.id, at)
        return { id, kind: 'chat' as const, project_id: null, folder_id: f.id, head: null, chat_id: cp.chatId }
      })()
    }
    // shared by name: shared/<title>, limited, with the chat's rules before anything is in it
    const made = this.makeSharedFolder(base)
    try {
      return db.transaction(() => {
        const f = folderRowFor(db, made)
        db.query(`INSERT INTO ${CHAT_TABLES.roots} (id, chat_id, folder_id, mode, linked_by, created_at) VALUES (?, ?, ?, 'trina', ?, ?)`).run(id, cp.chatId, f.id, user.id, at)
        writeChatFolderRules(db, cp.chatId, user.id)
        return { id, kind: 'chat' as const, project_id: null, folder_id: f.id, head: null, chat_id: cp.chatId }
      })()
    } catch (e) { this.unmakeSharedFolder(made); throw e }
  }

  /**
   * shared/<a free name from base>, made now (by the server: a member may not make folders at the top of shared/). The
   * name is the chat's title as one checked segment (titleSegment). It never takes the name of a folder that is there
   * (on disk, folded as the team folder folds names) or of a folders row kept for one (an admin's folder with rules, a
   * folder in the trash, a group's folder): " (2)", " (3)" and so on instead, so a member's chat never lands in, or
   * takes the place of, a folder an admin set up.
   */
  private makeSharedFolder(base: string): string {
    const locale = teamDefaultLocale(this.ctx.db)
    const taken = (this.ctx.db.query("SELECT path FROM folders WHERE lower(substr(path, 1, 7)) = 'shared/'").all() as { path: string }[])
      .map((r) => r.path.split('/')[1] ?? '').filter(Boolean)
    for (let n = 0; n < 5; n++) {
      const name = this.freeName(path.join(this.teamRoot, 'shared'), base, taken)
      const want = `shared/${name}`
      // a folders row kept there under another form of the name: another name
      if (getFolderByPath(this.ctx.db, want)) { taken.push(name); continue }
      const made = resolveFolderPath(this.ctx, want, { create: true, locale })
      if (made.created) return made.path
      taken.push(name)
    }
    throw new HttpError('conflict')
  }

  /** Take a folder made by makeSharedFolder away again, only while it is empty (its row and rules too). */
  private unmakeSharedFolder(rel: string) {
    try { rmdirPinned(path.join(this.teamRoot, ...rel.split('/'))) } catch { return }
    const f = getFolderByPath(this.ctx.db, rel)
    // (its rules go with the row)
    if (f) this.ctx.db.transaction(() => { dropFolderRow(this.ctx.db, f.id) })()
  }

  /**
   * A chat was shared by name, or its people changed (chat/people-share.ts, after the save). Its folder still in its
   * creator's own files moves onto a new shared/<title>/ made with the chat's rules first (TeamFiles.moveFolderOnto),
   * under the folder's chain, so no sync runs during the move; the repo (keyed by the root's id), its history and every
   * computer's link stay. A folder already outside users/ only gets the chat's rules again (the save wrote them in its
   * own transaction already; this catches a chat whose folder was moved elsewhere meanwhile). Returns where it went.
   */
  /**
   * A chat with no project was moved into a project (routes/chats.ts updateChat): from then on it syncs its project's
   * folder, so its own synced folder is let go. The root row, the repo and its state go; the team folder and its files
   * stay where they are (a solo chat's in its creator's own files, a folder in shared/ with the rules it had, now
   * editable like any folder's), and each file keeps its own version history in Files. A computer linked to the old
   * folder is told it is gone at its next sync and links the project's folder from the same chat.
   */
  async dropChatRoot(chatId: string, actorId: string): Promise<boolean> {
    const first = this.chatRow(chatId)
    if (!first) return false
    return this.chatChain(first.id, async () => {
      const row = this.chatRow(chatId)
      if (!row) return false
      // still a chat with no project (moved back out meanwhile): it keeps its folder
      const chat = this.ctx.db.query('SELECT project_id FROM chats WHERE id = ?').get(chatId) as { project_id: string | null } | null
      if (chat && !chat.project_id) return false
      let folder: string | null = null
      try { folder = this.where(row).folder } catch { /* gone or in the trash */ }
      const run = async () => {
        this.ctx.db.query(`DELETE FROM ${CHAT_TABLES.roots} WHERE id = ?`).run(row.id)
        dropSyncFiles(this.ctx, row.id)
      }
      // under the folder's queue, as every sync call on it (a send that started finishes first)
      if (folder) await inProjectQueue(this.ctx, { id: `sync-chat-${row.id}`, folderPath: folder }, run)
      else await run()
      audit(this.ctx.db, { actor: actorId, action: 'sync.unlink', target: row.id, detail: { chatId, why: 'chat_into_project' } })
      return true
    })
  }

  async moveChatFolder(chatId: string, actorId: string): Promise<{ moved: boolean; folder: string } | null> {
    const first = this.chatRow(chatId)
    if (!first) return null
    const db = this.ctx.db
    return this.chatChain(first.id, async () => {
      const row = this.chatRow(chatId)
      if (!row) return null
      const chat = db.query('SELECT id, user_id, title, deleted_at, people_shared_at, project_id, room_id, room_shared_at FROM chats WHERE id = ?').get(chatId) as { id: string; user_id: string; title: string; deleted_at: string | null; people_shared_at: string | null; project_id: string | null; room_id: string | null; room_shared_at: string | null } | null
      if (!chat || chat.deleted_at || !isPeopleRow(chat as never)) return null
      let root: Root
      try { root = this.where(row) } catch { return null }
      if (!inPersonalFiles(root.folder)) {
        db.transaction(() => { writeChatFolderRules(db, chatId, actorId) })()
        return { moved: false, folder: root.folder }
      }
      // only out of its creator's own files (a folder an admin cannot see: nobody else's)
      if (root.folder.split('/')[1] !== chat.user_id) return null
      return inProjectQueue(this.ctx, { id: `sync-chat-${row.id}`, folderPath: root.folder }, async () => {
        // a send cut off half way is finished or rolled back first, at the old place
        await recoverJournals(this.ctx, row.id)
        const made = this.makeSharedFolder(this.chatFolderName({ chatId, title: chat.title }))
        let target: { id: string } | null = null
        try {
          db.transaction(() => {
            target = folderRowFor(db, made)
            writeFolderAccess(db, target.id, { rules: chatFolderRules(db, chat), limited: true }, actorId)
          })()
          const at = new Date().toISOString()
          this.files.moveFolderOnto(chat.user_id, root.folder, made, () => {
            // (the moved folder's own row gives way to the target's: the root follows the target's row)
            db.query(`UPDATE ${CHAT_TABLES.roots} SET folder_id = ? WHERE id = ?`).run(target!.id, row.id)
            db.query('INSERT INTO chat_folder_events (chat_id, at, actor_id, kind, folder_id) VALUES (?, ?, ?, ?, ?)').run(chatId, at, actorId, 'moved', target!.id)
          }, { into: 'shared' })
        } catch (e) {
          if (getFolder(db, row.folder_id!)) this.unmakeSharedFolder(made)
          throw e
        }
        audit(db, { actor: actorId, action: 'sync.move', target: row.id, detail: { chatId, to: 'shared' } })
        return { moved: true, folder: made }
      })
    })
  }

  // ---------------- the repo's main and the team-side commit ----------------
  /** main from the ref (the truth), and the head cache set from it. */
  async main(root: Root, repo: GitRepo): Promise<string | null> {
    const head = await repo.ref('refs/heads/main')
    if (head !== root.row.head) {
      this.ctx.db.query(`UPDATE ${root.t.roots} SET head = ? WHERE id = ?`).run(head, root.row.id)
      root.row.head = head
    }
    return head
  }

  /** main's entries by path (empty when there is no main). */
  async entriesOf(repo: GitRepo, commit: string | null): Promise<Map<string, TreeEntry>> {
    const m = new Map<string, TreeEntry>()
    if (!commit) return m
    for (const e of await repo.lsTree(await repo.treeOf(commit))) m.set(e.path, { path: e.path, mode: e.mode as Mode, oid: e.oid })
    return m
  }

  /** The folder now (cached by stat). */
  private async state(root: Root): Promise<FolderState> {
    const st = await readFolderState(this.teamRoot, root.folder, root.limited, loadStateCache(this.cacheFile(root.row.id)))
    if (st.truncated) refuse('payload_too_large', 'too_many_files')
    saveStateCache(this.cacheFile(root.row.id), st.files)
    return st
  }

  /**
   * The team folder's own changes since main as one commit (plan "Applying a send" step 1). Entries under a limited
   * subfolder stay as main has them (a purge removes them later). Returns main after it, the state and main's entries.
   */
  async teamCommit(root: Root, repo: GitRepo, actorId: string, o: { stale?: boolean } = {}): Promise<{ head: string | null; state: FolderState; entries: Map<string, TreeEntry>; full?: 'repo_full' | 'storage_full' }> {
    let before = await this.main(root, repo)
    const mainEntries = await this.entriesOf(repo, before)
    const state = await this.state(root)
    const frames = frameFolders(state.files)
    const want = new Map<string, TreeEntry>()
    for (const [p, f] of state.files) {
      if (!f.oid || !inRepo(p, f, frames)) continue
      want.set(p, { path: p, mode: mainEntries.get(p)?.mode ?? '100644', oid: f.oid })
    }
    for (const [p, e] of mainEntries) if (isUnderAny(p, root.limited)) want.set(p, e)
    // text conflicts the AI combined in the team folder since (pending.ts): this commit is their merge
    const waiting = before ? openPendingRows(this.ctx, root.row.id) : []
    const looked = waiting.length ? await combinedRows(repo, waiting, (p) => { const f = state.files.get(p); return f ? (f.oid ?? 'not-in-repo') : null }, (p) => readForRepo(this.teamRoot, root.folder, p)) : { combined: [], edited: [] }
    const combined = looked.combined
    // a team file changed with no read of chat:sync/ by the chat's turn (someone edited it in Files, another chat's AI):
    // not a combine; the computer's version is kept as a conflict copy, with the step line (the copy is recorded at the
    // next sync)
    for (const row of looked.edited) await closePendingAsCopy(this, root, repo, row, 'edited')
    const merging = combined.flatMap((c) => (c.commit ? [c.commit] : []))
    for (const c of combined) if (!c.commit) await closeRow(this.ctx, repo, c.row)
    const same = want.size === mainEntries.size && [...want].every(([p, e]) => { const m = mainEntries.get(p); return !!m && m.oid === e.oid && m.mode === e.mode })
    if (same && before && !merging.length) return { head: before, state, entries: mainEntries }
    // an empty folder and no point yet: nothing to record
    if (!before && !want.size) return { head: null, state, entries: mainEntries }
    // the blobs the repo does not have yet (their size from the state, before any is read), read again from the team folder
    const estimate = async () => {
      const missing = await repo.missing([...want.values()].map((e) => e.oid))
      let n = 0
      for (const e of want.values()) if (missing.has(e.oid)) n += state.files.get(e.path)?.size ?? 0
      return n
    }
    const collect = async () => {
      const missing = await repo.missing([...want.values()].map((e) => e.oid))
      const out: Uint8Array[] = []
      for (const e of want.values()) {
        if (!missing.has(e.oid)) continue
        const b = readForRepo(this.teamRoot, root.folder, e.path)
        if (!b) { want.delete(e.path); continue }
        const oid = blobOid(b)
        if (oid !== e.oid) e.oid = oid
        out.push(b)
      }
      return out
    }
    // the same caps as a send (any reader's receive runs this): the repo's size and the team's storage, decided from
    // the sizes before anything is read. `stale` (a receive, a link): the team's changes are not recorded, the answer
    // is main as it is and says why, so receiving keeps working; a send is refused
    // the caps on `n` bytes more: undefined = room, else the answer (a receive) or a refusal (a send)
    const capped = (n: number): 'repo_full' | 'storage_full' | undefined => {
      if (this.repoSize(root, repo) + n > syncLimits.repoMax) { if (o.stale) return 'repo_full'; refuse('payload_too_large', 'repo_full') }
      // a receive only reads the storage state (no grace period starts from a read)
      if (o.stale) return syncRoomNow(n) ? undefined : 'storage_full'
      assertSyncRoom(n)
      return undefined
    }
    let adding = await estimate()
    if (adding) {
      const r = await this.makeRoom(root, repo, before, adding)
      // the earlier points left the disk: what is missing is counted again
      if (r.compacted) { before = r.head; adding = await estimate() }
      // still over after starting again on main's files, which may hold files the team has deleted or rewritten since:
      // when the team's own files fit, the history starts again from them (the old points map to nothing: a computer on
      // one is on an unknown base, needsCombine)
      // (independent of makeRoom's shortcuts; spaced out by the same interval unless makeRoom just ran)
      if (before && this.repoSize(root, repo) + adding > syncLimits.repoMax && [...mainEntries].some(([p, e]) => want.get(p)?.oid !== e.oid) && (r.compacted || this.mayCompact(root.row.id))) {
        // the team's files: from the state, the limited subfolders' entries (kept as main has them) by their blob sizes
        let teamBytes = 0
        for (const p of want.keys()) teamBytes += state.files.get(p)?.size ?? 0
        teamBytes += await this.blobSizes(repo, [...want.values()].filter((e) => isUnderAny(e.path, root.limited)).map((e) => e.oid))
        // room on the team's disk first (from the sizes, before anything is read), then the real bytes. A start that is
        // considered but not done (no room, too large) is noted like a clean-up, so it is not tried again on every call
        const room = (n: number) => {
          if (o.stale) return syncRoomNow(n)
          try { assertSyncRoom(n); return true } catch (e) { this.noteTried(root, repo); throw e }
        }
        if (teamBytes > syncLimits.repoMax) this.noteTried(root, repo)
        else if (!room(adding)) { this.noteTried(root, repo); return { head: before, state, entries: mainEntries, full: 'storage_full' } }
        else {
          const blobs = await collect()
          // a file that grew since the state was read: counted on the real bytes
          const real = blobs.reduce((n, b) => n + b.length, 0)
          if (teamBytes - adding + real > syncLimits.repoMax) this.noteTried(root, repo)
          else if (real > adding && !room(real)) { this.noteTried(root, repo); return { head: before, state, entries: mainEntries, full: 'storage_full' } }
          else return this.startAgainFromTeam(root, repo, before, state, want, blobs)
        }
      }
      // still over: the folder itself is larger than the cap (or the last clean-up was a moment ago)
      const full = capped(adding)
      if (full) return { head: before, state, entries: mainEntries, full }
    }
    const blobs = await collect()
    // a file that grew since the state was read: the caps again on the real bytes, before anything is written
    const real = blobs.reduce((n, b) => n + b.length, 0)
    if (real > adding) { const full = capped(real); if (full) return { head: before, state, entries: mainEntries, full } }
    adding = real
    await repo.writeBlobs(blobs)
    // the size cached: no walk of the repo on every receive (a send measures it again)
    if (adding) this.ctx.db.query(`UPDATE ${root.t.roots} SET bytes = ? WHERE id = ?`).run(this.repoSize(root, repo) + adding, root.row.id)
    const entries = [...want.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
    const tree = await repo.buildTree(entries)
    const v = await repo.validTree(tree, [])
    if (!v.ok) {
      audit(this.ctx.db, { actor: actorId, action: 'sync.refused', target: root.row.id, detail: { step: 'team', reason: v.reason } })
      throw new HttpError('validation', undefined, { params: { reason: 'bad_path' } })
    }
    if (before && !merging.length && tree === await repo.treeOf(before)) return { head: before, state, entries: mainEntries }
    const changed = entries.filter((e) => mainEntries.get(e.path)?.oid !== e.oid).length + [...mainEntries.keys()].filter((p) => !want.has(p)).length
    const since = before ? new Date(Number((await repo.run(['log', '-1', '--format=%ct', before])).stdout.toString().trim()) * 1000).toISOString() : ''
    const by = this.teamAuthors(root, since, [...new Set([...want.keys(), ...mainEntries.keys()])].filter((p) => mainEntries.get(p)?.oid !== want.get(p)?.oid))
    const what = merging.length ? `Changes from a computer combined (${plural(changed, 'file', 'files')})` : `${plural(changed, 'file', 'files')} changed on the team`
    const msg = `${what}${by.length > 1 ? `\n\nChanged-by: ${by.join(', ')}` : ''}`
    const commit = await repo.commit(tree, before ? [before, ...merging] : [], by.length ? who(by[0]!) : { name: 'team', email: 'team@users.invalid' }, msg)
    if (!(await repo.casRef('refs/heads/main', commit, before))) throw new HttpError('conflict')
    for (const c of combined) if (c.commit) await closeRow(this.ctx, repo, c.row)
    await this.main(root, repo)
    return { head: commit, state, entries: new Map(entries.map((e) => [e.path, e])) }
  }

  /** The repo's size: the cached value (sync_roots.bytes; team-side commits add the raw bytes, an over-count), measured
   * when there is none (0, the column's default). */
  private repoSize(root: Root, repo: GitRepo): number {
    const v = (this.ctx.db.query(`SELECT bytes FROM ${root.t.roots} WHERE id = ?`).get(root.row.id) as { bytes: number | null } | null)?.bytes
    return v ? v : this.measure(root, repo)
  }
  private measure(root: Root, repo: GitRepo): number {
    const b = repo.bytes()
    this.ctx.db.query(`UPDATE ${root.t.roots} SET bytes = ? WHERE id = ?`).run(b, root.row.id)
    return b
  }

  /** When each repo was last cleaned up (at most once per syncLimits.compactEveryMs: a gc can take minutes). */
  private compacted = new Map<string, { at: number; after: number; freed: number }>()

  /**
   * Room in the repo for `adding` more bytes (the caller holds the lock). Over the cap by the cached size: measured;
   * still over: the history starts again (when main has earlier points) and unreachable objects leave the disk
   * (gc --prune=now, also on a one-point repo: objects of a refused or crashed write), then measured again. A failed gc
   * leaves nothing stuck: the next call after the interval tries again. `compacted`: the repo was cleaned up (main may
   * be a new point with the same files; blobs the caller counted as present may be gone).
   */
  private async makeRoom(root: Root, repo: GitRepo, head: string | null, adding: number): Promise<{ head: string | null; compacted: boolean }> {
    const max = syncLimits.repoMax
    if (this.repoSize(root, repo) + adding <= max || this.measure(root, repo) + adding <= max) return { head, compacted: false }
    const id = root.row.id
    const last = this.compacted.get(id)
    // the last clean-up freed little (under a fifth of the cap): wait six times as long before the next
    if (!this.mayCompact(id)) return { head, compacted: false }
    const history = !!head && await this.hasHistory(repo, head)
    // one point and nothing written since the last clean-up: a gc would free nothing
    if (!history && last && this.measure(root, repo) <= last.after) return { head, compacted: false }
    const size = this.measure(root, repo)
    if (history) head = await this.startAgain(root, repo, head!)
    try { await repo.run(['gc', '--prune=now', '--quiet'], { timeoutMs: 10 * 60_000 }) } catch (e) { this.ctx.log.warn('folder sync: clean-up of a full history failed', { err: e, root: id }) }
    const after = this.measure(root, repo)
    this.compacted.delete(id)
    this.compacted.set(id, { at: Date.now(), after, freed: size - after })
    if (this.compacted.size > 10_000) for (const k of this.compacted.keys()) { this.compacted.delete(k); if (this.compacted.size <= 10_000) break }
    return { head, compacted: true }
  }

  /** A clean-up considered and not done: noted as one (nothing freed, the normal interval), so it waits for the interval. */
  private noteTried(root: Root, repo: GitRepo) {
    this.compacted.delete(root.row.id)
    this.compacted.set(root.row.id, { at: Date.now(), after: this.repoSize(root, repo), freed: syncLimits.repoMax })
  }

  /** May the repo be cleaned up now (the interval since the last clean-up; six times as long after a low-yield one)? */
  private mayCompact(id: string): boolean {
    const last = this.compacted.get(id)
    const wait = syncLimits.compactEveryMs * (last && last.freed < syncLimits.repoMax / 5 ? 6 : 1)
    return !last || Date.now() - last.at >= wait
  }

  /** The total size of these blobs (git cat-file --batch-check). */
  private async blobSizes(repo: GitRepo, oids: string[]): Promise<number> {
    if (!oids.length) return 0
    const out = (await repo.run(['cat-file', '--batch-check=%(objectsize)'], { input: oids.join('\n') + '\n' })).stdout.toString()
    return out.split('\n').reduce((n, l) => n + (Number(l) || 0), 0)
  }

  /** Has main earlier points (starting again can free something)? */
  private async hasHistory(repo: GitRepo, main: string): Promise<boolean> {
    return (await repo.run(['rev-list', '--max-count=2', main])).stdout.toString().trim().split('\n').length > 1
  }

  /**
   * Start the history again (the repo is over SYNC_REPO_MAX; the caller holds the lock): main's tree becomes the only
   * point (no parents; the caller, makeRoom, removes the earlier points with gc), and the old main maps to the new point (sync_idmap), so
   * a computer that was up to date keeps going. A computer on an older point is on an unknown base: nothing it sends
   * is written (needsCombine) and it receives everything. The same as Files › Version history › Start again (#1012).
   */
  private async startAgain(root: Root, repo: GitRepo, main: string): Promise<string> {
    const head = await repo.commit(await repo.treeOf(main), [], { name: 'team', email: 'team@users.invalid' }, `History started again (it was full)\n\n${TRAILER.kind}: restart`)
    if (!(await repo.casRef('refs/heads/main', head, main))) throw new HttpError('conflict')
    this.ctx.db.query(`DELETE FROM ${root.t.idmap} WHERE root_id = ?`).run(root.row.id)
    this.ctx.db.query(`INSERT INTO ${root.t.idmap} (root_id, old_commit, new_commit) VALUES (?, ?, ?)`).run(root.row.id, main, head)
    await this.main(root, repo)
    audit(this.ctx.db, { actor: null, action: 'sync.reroot', target: root.row.id, detail: { reason: 'full' } })
    return head
  }

  /** Start the history again from the team folder's own files (main's tree is over the cap, the team's is not): one
   * point with no parents, no id map (its files are not main's), the rest pruned. The caller holds the lock. */
  private async startAgainFromTeam(root: Root, repo: GitRepo, main: string, state: FolderState, want: Map<string, TreeEntry>, blobs: Uint8Array[]): Promise<{ head: string; state: FolderState; entries: Map<string, TreeEntry> }> {
    await repo.writeBlobs(blobs)
    const entries = [...want.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
    const tree = await repo.buildTree(entries)
    const v = await repo.validTree(tree, [])
    if (!v.ok) throw new HttpError('validation', undefined, { params: { reason: 'bad_path' } })
    const head = await repo.commit(tree, [], { name: 'team', email: 'team@users.invalid' }, 'History started again from the team folder (it was full)')
    if (!(await repo.casRef('refs/heads/main', head, main))) throw new HttpError('conflict')
    this.ctx.db.query(`DELETE FROM ${root.t.idmap} WHERE root_id = ?`).run(root.row.id)
    const size = this.measure(root, repo)
    try { await repo.run(['gc', '--prune=now', '--quiet'], { timeoutMs: 10 * 60_000 }) } catch (e) { this.ctx.log.warn('folder sync: clean-up of a full history failed', { err: e, root: root.row.id }) }
    const after = this.measure(root, repo)
    this.compacted.delete(root.row.id)
    this.compacted.set(root.row.id, { at: Date.now(), after, freed: size - after })
    await this.main(root, repo)
    audit(this.ctx.db, { actor: null, action: 'sync.reroot', target: root.row.id, detail: { reason: 'full', from: 'team' } })
    return { head, state, entries: new Map(entries.map((e) => [e.path, e])) }
  }

  /** Who changed these team paths since `since` (main's time; file events, newest first; at most 20 people). */
  private teamAuthors(root: Root, since: string, rels: string[]): string[] {
    const out: string[] = []
    for (let i = 0; i < rels.length && out.length < 20; i += 200) {
      const full = rels.slice(i, i + 200).map((r) => `${root.folder}/${r}`)
      const rows = this.ctx.db.query(`SELECT user_id, MAX(id) AS last FROM file_events WHERE path IN (${full.map(() => '?').join(',')}) AND at >= ? GROUP BY user_id ORDER BY last DESC LIMIT 20`).all(...full, since) as { user_id: string }[]
      for (const r of rows) if (!out.includes(r.user_id)) out.push(r.user_id)
    }
    return out
  }

  /** A commit id as the repo has it now: translated through the id map of a history rewrite (an id the Files screen
   * held from before it). */
  mapCommit(rootId: string, commit: string): string {
    return (this.ctx.db.query(`SELECT new_commit FROM ${tablesOf(this.ctx.db, rootId).idmap} WHERE root_id = ? AND old_commit = ?`).get(rootId, commit) as { new_commit: string } | null)?.new_commit ?? commit
  }

  /** A computer's base in this repo: translated through the id map of a history rewrite (rewrite.ts, a start again). */
  private async baseOf(root: Root, repo: GitRepo, base: string | null): Promise<string | null | 'unknown'> {
    if (base === null) return null
    const mapped = (this.ctx.db.query(`SELECT new_commit FROM ${root.t.idmap} WHERE root_id = ? AND old_commit = ?`).get(root.row.id, base) as { new_commit: string } | null)?.new_commit ?? base
    return (await repo.hasCommit(mapped)) ? mapped : 'unknown'
  }

  // ---------------- changes (receive) ----------------
  /** The changes since `since` (see SyncChangesList) and a reader for each file's bytes. */
  async changes(userId: string, syncId: string, chatId: string, since: string | null): Promise<{ list: SyncChangesList; read: (oid: string) => Promise<Buffer>; oids: Map<string, string> }> {
    const { root, user } = this.rootFor(userId, syncId, chatId, 'read')
    this.needGit()
    this.limit(`receive:${userId}:${syncId}`, SYNC_RATE.receivePerMinute)
    const repo = this.repo(syncId)
    const r = await this.locked(root, async () => {
      await repo.init()
      const t = await this.teamCommit(root, repo, userId, { stale: true })
      const from = await this.baseOf(root, repo, since)
      const sinceOk = from === 'unknown' ? null : from
      const d = t.head ? await repo.diff(sinceOk, t.head) : { changed: [], deleted: [] }
      // a point from before a history rewrite (rewrite.ts): the paths that left the history in a rewrite after that point
      // are deletes for it too (the rewritten points no longer show them going). The app keeps a locally changed file
      // it is told to delete as a copy and moves the rest to its trash (desktop sync engine, PR 2)
      if (since && sinceOk && sinceOk !== since && t.head) {
        const baseAt = Number((await repo.run(['log', '-1', '--format=%ct', '--end-of-options', sinceOk])).stdout.toString().trim()) * 1000
        const gone = purgedPaths(this.ctx, root.row.id).filter((x) => (!x.at || Date.parse(x.at) > baseAt) && !t.entries.has(x.p) && !d.deleted.includes(x.p)).map((x) => x.p)
        d.deleted.push(...gone)
      }
      return { head: t.head, since: sinceOk, d, t }
    })
    // limited subfolders, and a folder that became limited before the nightly rewrite (purge-due.ts)
    const limitedDue = purgeTest(purgeItems(this.ctx.db, root.row.id).filter((i) => i.why === 'limited'))
    const keep = (p: string) => !isUnderAny(p, root.limited) && !limitedDue(p)
    const oids = new Map<string, string>()
    const files: SyncChangesList['files'] = []
    for (const p of r.d.changed.filter(keep)) {
      const e = r.t.entries.get(p)
      if (!e) continue
      const info = r.t.state.files.get(p)
      oids.set(p, e.oid)
      // main and the team file differ only after a kept-both send, until the next team-side commit: hash the blob
      const own = info?.oid === e.oid ? { size: info.size, sha256: info.sha256 } : await repo.blob(e.oid).then((b) => ({ size: b.length, sha256: sha256(b) }))
      files.push({ path: p, ...own, exec: e.mode === '100755' })
    }
    const frames = frameFolders(r.t.state.files)
    const media: SyncChangesList['media'] = []
    for (const [p, f] of r.t.state.files) {
      if (f.oid && inRepo(p, f, frames)) continue
      const v = this.ctx.db.query('SELECT COALESCE(MAX(version), 0) AS v FROM file_versions WHERE path = ?').get(`${root.folder}/${p}`) as { v: number }
      media.push({ path: p, size: f.size, sha256: f.sha256, version: v.v })
    }
    // the text conflicts of this chat that still wait for the AI's combine (the team-side commit above closed the rows
    // that were combined or edited): every sync names them, not only the send that made them (Linux app QA item 6: a
    // conflict made by the turn-start sync was not held at the run right after it)
    const waiting = [...new Set(openPendingRows(this.ctx, root.row.id).filter((x) => x.chat_id === chatId).flatMap((x) => conflictsOf(x).map((c) => c.path)))].filter(keep).sort()
    const list: SyncChangesList = { head: r.head, since: r.since, files, deletes: r.d.deleted.filter(keep), media, leftOut: this.leftOutFor(user, root), restores: r.head ? await restoresBetween(repo, r.since, r.head) : [], waiting, ...(r.t.full ? { full: r.t.full } : {}) }
    audit(this.ctx.db, { actor: userId, action: 'sync.receive', target: syncId, detail: { chatId, files: files.length, deletes: list.deletes.length, media: media.length, bytes: files.reduce((n, f) => n + f.size, 0) } })
    return { list, read: (oid) => repo.blob(oid), oids }
  }

  // ---------------- send ----------------
  async send(userId: string, syncId: string, metaIn: unknown, zip: Uint8Array, o: { sendId?: string } = {}): Promise<SyncSent> {
    const parsed = SyncSendMeta.safeParse(metaIn)
    if (!parsed.success) throw new HttpError('validation', undefined, { fields: { 'body.meta': parsed.error.issues[0]?.message ?? 'invalid' } })
    const meta = parsed.data
    const { root } = this.rootFor(userId, syncId, meta.chatId, 'write')
    this.needGit()
    this.limit(`send:${userId}:${syncId}`, SYNC_RATE.sendPerMinute)
    const turnId = this.turnOf(userId, meta.chatId, meta.turnId)
    let sent: SentFile[]
    try { sent = readSendZip(zip) } catch (e) { if (e instanceof BadZip) refuse('validation', 'bad_zip', e.message); throw e }
    // every path: the exclusion table and the bad-path rules (refused, not left out: the computer must not send them),
    // no limited subfolder, no path twice
    const paths = [...sent.map((f) => f.path), ...meta.deletes, ...meta.media.map((m) => m.path)]
    if (new Set(paths).size !== paths.length) refuse('validation', 'bad_path', 'a path is in the send twice')
    if (new Set(meta.bases.map((b) => b.path)).size !== meta.bases.length) refuse('validation', 'bad_path', 'a path is in bases twice')
    // Paths refused by their names are all named at once (params.paths: a JSON list; params.path: the first): the
    // computer leaves them out, lists them and sends the rest in one more try (Windows QA W4). A path the send writes
    // also gets the rules for a new name (shared/src/manifest/names.ts, the team files' own rules) here, before anything
    // is committed or written: such a name failed in the write step, after the commit, and stopped the whole send. Not
    // for deletes: a name already in the team's history may be deleted.
    const written = new Set([...sent.map((f) => f.path), ...meta.media.map((m) => m.path)])
    const badNames: { path: string; why: string }[] = []
    for (const p of paths) {
      const v = judgePath(p)
      if (v.kind !== 'ok') { badNames.push({ path: p, why: v.kind === 'refuse' ? v.reason : `left out by the sync (${v.rule})` }); continue }
      const n = written.has(p) ? newNameProblem(p, PRODUCT.tmpPrefix) : null
      if (n) badNames.push({ path: p, why: n.reason })
    }
    if (badNames.length) throw new HttpError('validation', badNames[0]!.why, { params: { reason: 'bad_path', path: badNames[0]!.path, paths: JSON.stringify(badNames.map((b) => b.path)) } })
    for (const p of paths) if (isUnderAny(p, root.limited)) refuse('forbidden', 'left_out', 'a folder with its own access')
    // the file type check of every upload (uploads/file-type.ts, CASA 5.2.1): a program or a disguised page is left out
    // and listed (the team-side walk leaves the same files out: state.ts), so one such file never stops the folder's sync
    const refused: SyncSent['refused'] = []
    sent = sent.filter((f) => {
      const tp = uploadTypeProblem(f.path.slice(f.path.lastIndexOf('/') + 1), f.bytes.subarray(0, 4096))
      if (tp) refused.push({ path: f.path, reason: tp })
      return !tp
    })
    const media = (await this.heldUploads(userId, root, meta.media)).filter((m) => {
      const tp = uploadTypeProblem(m.path.slice(m.path.lastIndexOf('/') + 1), readHead(m.file, 4096))
      if (tp) { refused.push({ path: m.path, reason: tp }); fs.rmSync(m.file, { force: true }) }
      return !tp
    })
    const repo = this.repo(syncId)
    try {
      return { ...(await this.locked(root, () => this.apply(userId, root, repo, meta, turnId, sent, media, o.sendId))), refused }
    } finally { for (const m of media) fs.rmSync(m.file, { force: true }) }
  }

  /** The turn of this send: only the person's own turn in this chat counts. */
  private turnOf(userId: string, chatId: string, turnId: string | undefined): string | null {
    if (!turnId) return null
    const t = this.ctx.db.query('SELECT 1 FROM turns WHERE id = ? AND chat_id = ? AND user_id = ?').get(turnId, chatId, userId)
    return t ? turnId : null
  }

  /** The media uploads of a send: each a finished upload session of this person for exactly that path. */
  private async heldUploads(userId: string, root: Root, list: SyncSendMeta['media']): Promise<{ path: string; file: string; sha256: string; size: number; baseSha256: string | null }[]> {
    const out: { path: string; file: string; sha256: string; size: number; baseSha256: string | null }[] = []
    try {
      for (const m of list) {
        const held = await componentC(this.ctx).uploads.takeHeld(userId, m.uploadId, `${root.folder}/${m.path}`)
        if (!held) refuse('validation', 'bad_upload')
        out.push({ path: m.path, ...held!, baseSha256: m.baseSha256 })
      }
    } catch (e) { for (const m of out) fs.rmSync(m.file, { force: true }); throw e }
    return out
  }

  private async apply(userId: string, root: Root, repo: GitRepo, meta: SyncSendMeta, turnId: string | null, sent: SentFile[], media: { path: string; file: string; sha256: string; size: number; baseSha256: string | null }[], sendId?: string): Promise<Omit<SyncSent, 'refused'>> {
    await repo.init()
    // 1. the team folder's own changes first
    const team = await this.teamCommit(root, repo, userId)
    await syncHooks.afterTeamCommit?.()
    let main = team.head
    const base = await this.baseOf(root, repo, meta.base)
    // a computer with nothing yet sends onto an empty folder only
    const fast = base === main || (base === null && team.entries.size === 0)
    // a known base that is not main (after the id map of a history rewrite: baseOf): the merge (merge.ts). An unknown
    // base gets the answer below (needsCombine)
    if (!fast && base !== null && base !== 'unknown' && main) return this.mergeApply(userId, root, repo, meta, turnId, sent, media, team, base, main)
    if (!fast) {
      const d = main && base !== 'unknown' ? await repo.diff(base, main) : null
      const onTeam = new Set(d ? [...d.changed, ...d.deleted] : team.entries.keys())
      const mine = [...sent.map((f) => f.path), ...meta.deletes, ...media.map((m) => m.path)]
      return { head: main, applied: [], conflicts: [], keptBoth: [], needsCombine: { head: main, paths: mine.filter((p) => onTeam.has(p)) } }
    }
    // nothing to send: no point is made
    if (!sent.length && !meta.deletes.length && !media.length) return { head: main, applied: [], conflicts: [], keptBoth: [] }
    const written = new Set([...sent.map((f) => f.path), ...media.map((m) => m.path)])
    // 2. the computer's commit on main: the folder as it will be (the state with the send in it), the repo's filters
    const next = new Map<string, { size: number; kind: MediaKind | null; oid: string | null; exec: boolean | null; sha256: string }>()
    for (const [p, f] of team.state.files) next.set(p, { size: f.size, kind: f.kind, oid: f.oid, exec: null, sha256: f.sha256 })
    for (const p of meta.deletes) next.delete(p)
    for (const f of sent) next.set(f.path, { size: f.bytes.length, kind: mediaKind(f.path, f.bytes.subarray(0, 64)), oid: blobOid(f.bytes), exec: f.exec, sha256: sha256(f.bytes) })
    const mediaBytes = new Map<string, Buffer>()
    for (const m of media) {
      const head = readHead(m.file)
      const small = m.size <= 5 * 1024 * 1024 ? fs.readFileSync(m.file) : null
      if (small) mediaBytes.set(m.path, small)
      next.set(m.path, { size: m.size, kind: mediaKind(m.path, head), oid: small ? blobOid(small) : null, exec: false, sha256: m.sha256 })
    }
    const collisions = foldCollisions(next.keys())
    if (collisions.length) refuseFoldClash(collisions, [...next.keys()].filter((p) => team.state.files.has(p) && !written.has(p)), [...written])
    const frames = frameFolders(next)
    const entries: TreeEntry[] = []
    for (const [p, f] of next) {
      if (!f.oid || !inRepo(p, f, frames)) continue
      const mode: Mode = f.exec === null ? (team.entries.get(p)?.mode ?? '100644') : f.exec ? '100755' : '100644'
      entries.push({ path: p, mode, oid: f.oid })
    }
    for (const [p, e] of team.entries) if (isUnderAny(p, root.limited)) entries.push(e)
    entries.sort((a, b) => (a.path < b.path ? -1 : 1))
    const bySent = new Map(sent.map((f) => [f.path, f.bytes]))
    const collect = async () => {
      const missing = await repo.missing(entries.map((e) => e.oid))
      const out: Uint8Array[] = []
      for (const e of entries) if (missing.has(e.oid)) {
        const b = bySent.get(e.path) ?? mediaBytes.get(e.path) ?? readForRepo(this.teamRoot, root.folder, e.path)
        if (b && blobOid(b) === e.oid) { out.push(b); missing.delete(e.oid) }
      }
      if (missing.size) throw new HttpError('conflict')
      return out
    }
    let blobs = await collect()
    // the repo's cap before anything is written (a refused send leaves nothing behind): over it, the history starts
    // again first (main's tree, the same files: this send goes on on the new point), then counted again
    const r = await this.makeRoom(root, repo, main, blobs.reduce((n, b) => n + b.length, 0))
    if (r.compacted) { main = r.head; blobs = await collect() }
    const adding = blobs.reduce((n, b) => n + b.length, 0)
    if (this.repoSize(root, repo) + adding > syncLimits.repoMax) refuse('payload_too_large', 'repo_full')
    // the plan's storage: the repo's new objects and the team files the send writes
    assertSyncRoom(adding + sent.reduce((n, f) => n + f.bytes.length, 0) + media.reduce((n, m) => n + m.size, 0))
    await repo.writeBlobs(blobs)
    const tree = await repo.buildTree(entries)
    const v = await repo.validTree(tree, [])
    if (!v.ok) {
      audit(this.ctx.db, { actor: userId, action: 'sync.refused', target: root.row.id, detail: { step: 'send', reason: v.reason, chatId: meta.chatId, turnId } })
      refuse('validation', 'bad_path')
    }
    const changedCount = sent.length + meta.deletes.length + media.length
    // a part of a person's first send (the desktop splits a large one by size): its id as a trailer, so the history shows
    // the parts as one first send (history.ts). Only on the first part (no earlier send by this person) or right after
    // a part of the same send by the same person
    const part = sendId && await firstSendPart(repo, main, userId, sendId) ? `\n\n${TRAILER.firstSend}: ${sendId}` : ''
    const commit = await repo.commit(tree, main ? [main] : [], who(userId), `${plural(changedCount, 'file', 'files')} changed on a computer${part}`)
    // 3. journal first: the commit and every write it needs
    const writes: JournalWrite[] = [
      ...sent.map((f) => ({ path: f.path, sha256: next.get(f.path)!.sha256 })),
      ...media.map((m) => ({ path: m.path, sha256: m.sha256 })),
      ...meta.deletes.map((p) => ({ path: p, sha256: null })),
    ]
    const journalId = openJournal(this.ctx.db, { rootId: root.row.id, kind: 'send', from: main, intended: commit, writes })
    await syncHooks.afterJournal?.()
    // 4. one conditional write per file, as the person, else keep both. The content a write or delete is based on: for a
    // path main tracks, main's (= the team file after the team-side commit; main is the computer's base). For a path the
    // repo does not keep (media over 1 MB, frames, over 5 MB) main says nothing, and the team file now is not what the
    // computer had: the computer's own base sha256 (`bases`; unknown = null: a write is kept both unless the bytes are
    // the same, a delete is not done)
    const bases = new Map(meta.bases.map((b) => [b.path, b.baseSha256]))
    const baseOfPath = (p: string): string | null => (team.entries.has(p) ? (team.state.files.get(p)?.sha256 ?? null) : (bases.get(p) ?? null))
    const applied: string[] = []
    const keptBoth: SyncSent['keptBoth'] = []
    const notDeleted: string[] = []
    const by = { turnId, tool: 'sync' }
    const rel = (p: string) => `${root.folder}/${p}`
    const tmp = path.join(this.dataDir, 'tmp')
    fs.mkdirSync(tmp, { recursive: true, mode: 0o700 })
    let n = 0
    // a delete and a new file with the same bytes: one Files move (plan "Applying a send" step 6). A move removes the old
    // path, so it has the delete's checks: a known base, and the file moved is the file hashed (else a write and a
    // delete, which the loops below check)
    const moved = new Set<string>()
    const deleteOne = async (p: string): Promise<void> => {
      const was = team.state.files.get(p)
      if (!was) { applied.push(p); return }
      // an edit on the team meanwhile wins over the delete (plan "Edit against delete"); a delete with no known base
      // never removes a file
      const based = baseOfPath(p)
      if (based === null) { notDeleted.push(p); return }
      // the file hashed is the file removed: a stat before the (yielding) read and again, in the same synchronous step
      // as the remove, after it. Gone = done; a folder, a link, a read error or a change meanwhile = not done
      const abs = path.join(this.teamRoot, root.folder, p)
      const before = lstatOrNull(abs)
      if (before === 'gone') { applied.push(p); return }
      if (!before?.isFile()) { notDeleted.push(p); return }
      const now = await hashFile(abs).catch(() => null)
      syncHooks.afterHash?.(p)
      const after = lstatOrNull(abs)
      if (after === 'gone') { applied.push(p); return }
      if (now !== based || !after?.isFile() || !sameFile(before, after) || before.ctimeMs !== after.ctimeMs) { notDeleted.push(p); return }
      try { this.files.remove(userId, rel(p), null); applied.push(p) } catch (e) { if (!(e instanceof Denied || e instanceof ToolError || e instanceof HttpError)) throw e; notDeleted.push(p) }
      await syncHooks.afterWrite?.(++n)
    }
    for (const [to, from] of pairMoves(meta.deletes.flatMap((p) => { const b = team.state.files.has(p) ? baseOfPath(p) : null; return b ? [{ path: p, sha256: b }] : [] }), sent.filter((f) => !team.state.files.has(f.path)).map((f) => ({ path: f.path, sha256: next.get(f.path)!.sha256 })))) {
      if (await whenUnchanged(path.join(this.teamRoot, root.folder, from), baseOfPath(from)!, from, () => this.moveFile(userId, root, from, to, by)) === true) { moved.add(from); moved.add(to); applied.push(to, from); await syncHooks.afterWrite?.(++n) }
    }
    // a delete that frees a name the send writes in another spelling (a case-only rename with new bytes): first
    const early = foldRenamed(meta.deletes.filter((p) => !moved.has(p)), [...sent, ...media].map((f) => f.path))
    for (const p of early) await deleteOne(p)
    for (const f of sent) {
      if (moved.has(f.path)) continue
      const baseSha = baseOfPath(f.path)
      const text = savableAsText(f.path) ? utf8(f.bytes) : null
      let res
      if (text !== null) res = this.files.save(userId, rel(f.path), text, baseSha, by)
      else {
        const file = path.join(tmp, crypto.randomUUID())
        fs.writeFileSync(file, f.bytes, { mode: 0o600 })
        try { res = await this.files.writeIfUnchanged(userId, rel(f.path), { file, sha256: next.get(f.path)!.sha256 }, baseSha, by) } finally { fs.rmSync(file, { force: true }) }
      }
      if (res.conflict) keptBoth.push({ path: f.path, copy: res.path.slice(root.folder.length + 1) })
      else applied.push(f.path)
      await syncHooks.afterWrite?.(++n)
    }
    for (const m of media) {
      const res = await this.files.writeIfUnchanged(userId, rel(m.path), { file: m.file, sha256: m.sha256 }, m.baseSha256, { ...by, noVersion: m.size > SYNC_NO_HISTORY_FROM })
      if (res.conflict) keptBoth.push({ path: m.path, copy: res.path.slice(root.folder.length + 1) })
      else applied.push(m.path)
      await syncHooks.afterWrite?.(++n)
    }
    for (const p of meta.deletes) {
      if (moved.has(p) || early.has(p)) continue
      await deleteOne(p)
    }
    // 5. main moves to the computer's commit (compare-and-swap). A kept-both file shows on the team in the next
    // team-side commit, so the computer receives it.
    if (!(await repo.casRef('refs/heads/main', commit, main))) throw new HttpError('conflict')
    closeJournal(this.ctx.db, journalId, 'done')
    await this.main(root, repo)
    this.ctx.db.query(`UPDATE ${root.t.roots} SET bytes = ? WHERE id = ?`).run(repo.bytes(), root.row.id)
    audit(this.ctx.db, { actor: userId, action: 'sync.send', target: root.row.id, detail: { chatId: meta.chatId, turnId, files: sent.length, media: media.length, deletes: meta.deletes.length, bytes: sent.reduce((s, f) => s + f.bytes.length, 0) + media.reduce((s, m) => s + m.size, 0), keptBoth: keptBoth.length } })
    return { head: commit, own: commit, applied, conflicts: [], keptBoth, ...(notDeleted.length ? { notDeleted } : {}) }
  }

  /** Move a team file as the person (one Files move; synchronous, so it runs in the same step as the caller's last
   * check). false: refused (a skill folder, a narrower audience ...): the caller writes and deletes instead. */
  private moveFile(userId: string, root: Root, from: string, to: string, by: { turnId: string | null; tool: string }): boolean {
    let made: string[] = []
    try {
      // the new path's folders first (a move does not make them)
      if (to.includes('/')) made = this.files.ensureFolder(userId, `${root.folder}/${to.slice(0, to.lastIndexOf('/'))}`).created
      this.files.move(userId, `${root.folder}/${from}`, `${root.folder}/${to}`, 'fail', by)
      this.files.recordFolders(userId, made, by)
      return true
    } catch (e) {
      this.files.dropFolders(made)
      if (e instanceof Denied || e instanceof ToolError || e instanceof HttpError) return false
      throw e
    }
  }

  /** One file written as the person, only if the team file still has `baseSha` (null: no file there), else kept both. */
  private async writeOne(userId: string, root: Root, rel: string, bytes: Uint8Array, baseSha: string | null, by: { turnId: string | null; tool: string }) {
    const text = savableAsText(rel) ? utf8(bytes) : null
    if (text !== null) return this.files.save(userId, `${root.folder}/${rel}`, text, baseSha, by)
    const tmp = path.join(this.dataDir, 'tmp')
    fs.mkdirSync(tmp, { recursive: true, mode: 0o700 })
    const file = path.join(tmp, crypto.randomUUID())
    fs.writeFileSync(file, bytes, { mode: 0o600 })
    try { return await this.files.writeIfUnchanged(userId, `${root.folder}/${rel}`, { file, sha256: sha256(bytes) }, baseSha, by) } finally { fs.rmSync(file, { force: true }) }
  }

  /** The paths deleted for good after the computer's `base` (waiting items, and paths a rewrite or a start again
   * already removed: purged_paths), and the blobs the waiting items name. */
  private async purgedSince(root: Root, repo: GitRepo, base: string): Promise<{ path: (p: string) => boolean; oids: Set<string> }> {
    const items = purgeItems(this.ctx.db, root.row.id).filter((i) => i.why === 'deleted')
    const done = purgedPaths(this.ctx, root.row.id)
    if (!items.length && !done.length) return { path: () => false, oids: new Set() }
    const baseAt = Number((await repo.run(['log', '-1', '--format=%ct', '--end-of-options', base])).stdout.toString().trim()) * 1000
    // `at` is to the millisecond, a commit's time to the second: the same second counts as after the base
    const after = (at: string) => !at || Date.parse(at) >= baseAt
    const live = items.filter((i) => after(i.at))
    const gone = done.filter((x) => after(x.at))
    return {
      path: (p) => live.some((i) => underItem(p, i)) || gone.some((x) => p === x.p || p.startsWith(`${x.p}/`)),
      oids: purgeOids(items),
    }
  }

  /**
   * A send on a base that is not main (plan "Applying a send" steps 5-7; see the header): the computer's commit on its
   * base, the merge (merge.ts), the folder written to the merge result as the person, a merge commit (or, with text
   * conflicts, a commit on main and a pending row).
   */
  private async mergeApply(userId: string, root: Root, repo: GitRepo, meta: SyncSendMeta, turnId: string | null, sent: SentFile[], media: { path: string; file: string; sha256: string; size: number; baseSha256: string | null }[], team: { head: string | null; state: FolderState; entries: Map<string, TreeEntry> }, base: string, main: string): Promise<Omit<SyncSent, 'refused'>> {
    const O: Entries = team.entries
    const B = await this.entriesOf(repo, base)
    // the computer's commit: base with the send in it (its files exactly). A file the repo does not keep (large, frames)
    // is written directly and kept both if the team has another version.
    const T: Entries = new Map(B)
    for (const p of meta.deletes) T.delete(p)
    const frames = frameFolders(team.state.files)
    const direct: SentFile[] = []
    for (const f of sent) {
      const kind = mediaKind(f.path, f.bytes.subarray(0, 64))
      if (!inRepo(f.path, { size: f.bytes.length, kind }, frames)) { direct.push(f); T.delete(f.path); continue }
      T.set(f.path, { path: f.path, mode: f.exec ? '100755' : '100644', oid: blobOid(f.bytes) })
    }
    const collisions = foldCollisions(T.keys())
    if (collisions.length) {
      const written = new Set([...sent.map((f) => f.path), ...media.map((m) => m.path)])
      refuseFoldClash(collisions, [...T.keys()].filter((p) => B.has(p) && !written.has(p)), [...written])
    }
    // a name of the computer's that is another name of the team's on a Mac or Windows (Logo.txt and logo.txt): nothing
    // is written; the computer receives the team's name and reports the clash there (the merge never makes both)
    // (a team name the computer deleted, unchanged on the team since its base, is not kept: its other spelling in T is a
    // case-only rename, not a clash)
    const kept = [...O.keys()].filter((p) => T.has(p) || O.get(p)?.oid !== B.get(p)?.oid)
    const folded = new Set(foldCollisions([...kept, ...T.keys()]).flat())
    const clash = [...T.keys()].filter((p) => { const parts = p.split('/'); return parts.some((_, i) => folded.has(parts.slice(0, i + 1).join('/'))) })
    if (clash.length) return { head: main, applied: [], conflicts: [], keptBoth: [], needsCombine: { head: main, paths: clash } }
    const bySent = new Map(sent.map((f) => [blobOid(f.bytes), f.bytes]))
    const missing = await repo.missing([...T.values()].map((e) => e.oid))
    const blobs = [...missing].flatMap((oid) => (bySent.has(oid) ? [bySent.get(oid)!] : []))
    if (blobs.length !== missing.size) throw new HttpError('conflict')
    // the repo's cap before anything is written (as apply). A clean-up starts the history again: the computer's base is
    // gone with it, so the computer is on an unknown base (nothing written, needsCombine; see startAgain)
    const adding = blobs.reduce((n, b) => n + b.length, 0)
    const r = await this.makeRoom(root, repo, main, adding)
    if (r.compacted) {
      const mine = [...sent.map((f) => f.path), ...meta.deletes, ...media.map((m) => m.path)]
      const onTeam = new Set((await this.entriesOf(repo, r.head)).keys())
      return { head: r.head, applied: [], conflicts: [], keptBoth: [], needsCombine: { head: r.head, paths: mine.filter((p) => onTeam.has(p)) } }
    }
    if (this.repoSize(root, repo) + adding > syncLimits.repoMax) refuse('payload_too_large', 'repo_full')
    // the plan's storage: the repo's new objects and the team files the send writes
    assertSyncRoom(adding + sent.reduce((n, f) => n + f.bytes.length, 0) + media.reduce((n, m) => n + m.size, 0))
    await repo.writeBlobs(blobs)
    const refused = async (step: string, reason: string) => {
      audit(this.ctx.db, { actor: userId, action: 'sync.refused', target: root.row.id, detail: { step, reason, chatId: meta.chatId, turnId } })
      refuse('validation', 'bad_path')
    }
    const treeT = await repo.buildTree(sorted(T))
    const vt = await repo.validTree(treeT, [])
    if (!vt.ok) await refused('send', vt.reason)
    const changedCount = sent.length + meta.deletes.length + media.length
    const msg = `${plural(changedCount, 'file', 'files')} changed on a computer`
    const theirs = await repo.commit(treeT, [base], who(userId), msg)
    // the merge; the names of copies are the sender's conflict-copy names
    const person = loadPrincipal(this.ctx.db, userId)?.name ?? userId
    const at = new Date(), locale = teamDefaultLocale(this.ctx.db), tz = teamTimeZone(this.ctx.db)
    // a file a folder restore deleted between base and main comes back only as a conflict copy (plan "The restore is
    // authoritative for deletes"); every other edit against a delete wins (plan "Edit against delete")
    const byRestore = await restoreDeletes(repo, base, main)
    // content deleted for good after the computer's base is as authoritative as a restore's delete: an offline edit of
    // it becomes a conflict copy and the purged file does not come back (also when a rewrite already left it out of
    // the base); the purged bytes themselves never come back, not even as a copy
    const purged = await this.purgedSince(root, repo, base)
    const m = await mergeSend(repo, { main, base, theirs, B, O, T, who: who(userId), name: (seg) => conflictCopyName(seg, person, at, locale, tz), deletedByRestore: (p) => byRestore.has(p) || purged.path(p), goneBytes: purged.oids })
    const finalTree = await repo.buildTree(sorted(m.final))
    const vf = await repo.validTree(finalTree, [])
    if (!vf.ok) await refused('merge', vf.reason)
    const commit = await repo.commit(finalTree, m.conflicts.length ? [main] : [main, theirs], who(userId), msg)
    // the writes: the merge result against main (the team folder now), the moves among them
    const changed = sorted(m.final).filter((e) => O.get(e.path)?.oid !== e.oid)
    const removed = [...O.keys()].filter((p) => !m.final.has(p) && !isUnderAny(p, root.limited))
    const shaOf = new Map<string, string>()
    const bytesOf = new Map<string, Buffer>()
    for (const e of [...changed, ...m.keepBoth.map((k) => k.entry)]) if (!bytesOf.has(e.oid)) { const b = await repo.blob(e.oid); bytesOf.set(e.oid, b); shaOf.set(e.oid, sha256(b)) }
    const moves = pairMoves(removed.map((p) => ({ path: p, sha256: team.state.files.get(p)?.sha256 ?? null })), changed.filter((e) => !team.state.files.has(e.path)).map((e) => ({ path: e.path, sha256: shaOf.get(e.oid)! })))
    const writes: JournalWrite[] = [
      ...changed.map((e) => ({ path: e.path, sha256: shaOf.get(e.oid)! })),
      ...media.map((mm) => ({ path: mm.path, sha256: mm.sha256 })),
      ...removed.map((p) => ({ path: p, sha256: null })),
    ]
    const journalId = openJournal(this.ctx.db, { rootId: root.row.id, kind: 'merge', from: main, intended: commit, writes })
    await syncHooks.afterJournal?.()
    const applied: string[] = []
    const keptBoth: SyncSent['keptBoth'] = []
    const by = { turnId, tool: 'sync' }
    const relOf = (p: string) => p.slice(root.folder.length + 1)
    let n = 0
    const moved = new Set<string>()
    const notDeleted: string[] = []
    // a move removes the old path: the file moved is the file hashed (else a write and a delete, checked below)
    for (const [to, from] of moves) if (await whenUnchanged(path.join(this.teamRoot, root.folder, from), team.state.files.get(from)!.sha256, from, () => this.moveFile(userId, root, from, to, by)) === true) { moved.add(from); moved.add(to); applied.push(to, from); await syncHooks.afterWrite?.(++n) }
    const removeOne = async (p: string): Promise<void> => {
      const was = team.state.files.get(p)
      if (!was) { applied.push(p); return }
      // an edit on the team meanwhile wins over the delete (plan "Edit against delete"); the file hashed is the file
      // removed (apply's checks): gone = done; a change, a folder, a link or a read error = not done
      const r = await whenUnchanged(path.join(this.teamRoot, root.folder, p), was.sha256, p, () => {
        try { this.files.remove(userId, `${root.folder}/${p}`, null); return true } catch (e) { if (!(e instanceof Denied || e instanceof ToolError || e instanceof HttpError)) throw e; return false }
      })
      if (r === false) { notDeleted.push(p); return }
      applied.push(p)
      if (r === true) await syncHooks.afterWrite?.(++n)
    }
    // a removal that frees a name written in another spelling (a case-only rename with new bytes): first
    const early = foldRenamed(removed.filter((p) => !moved.has(p)), changed.map((e) => e.path))
    for (const p of early) await removeOne(p)
    for (const e of changed) {
      if (moved.has(e.path)) continue
      const res = await this.writeOne(userId, root, e.path, bytesOf.get(e.oid)!, team.state.files.get(e.path)?.sha256 ?? null, by)
      if (res.conflict) keptBoth.push({ path: e.path, copy: relOf(res.path) })
      else applied.push(e.path)
      await syncHooks.afterWrite?.(++n)
    }
    for (const p of removed) {
      if (moved.has(p) || early.has(p)) continue
      await removeOne(p)
    }
    // kept both: the team file stays; the computer's version next to it (TeamFiles names it), or at its copy path
    for (const k of m.keepBoth) {
      const res = await this.writeOne(userId, root, k.copyAt ?? k.at, bytesOf.get(k.entry.oid)!, null, by)
      keptBoth.push({ path: k.at, copy: relOf(res.path) })
    }
    for (const f of direct) {
      const res = await this.writeOne(userId, root, f.path, f.bytes, null, by)
      if (res.conflict) keptBoth.push({ path: f.path, copy: relOf(res.path) }); else applied.push(f.path)
    }
    for (const mm of media) {
      const res = await this.files.writeIfUnchanged(userId, `${root.folder}/${mm.path}`, { file: mm.file, sha256: mm.sha256 }, mm.baseSha256, { ...by, noVersion: mm.size > SYNC_NO_HISTORY_FROM })
      if (res.conflict) keptBoth.push({ path: mm.path, copy: relOf(res.path) }); else applied.push(mm.path)
    }
    if (!(await repo.casRef('refs/heads/main', commit, main))) throw new HttpError('conflict')
    closeJournal(this.ctx.db, journalId, 'done')
    await this.main(root, repo)
    const pendingId = m.conflicts.length && m.markersTree
      ? await openPending(this.ctx, repo, { rootId: root.row.id, userId, chatId: meta.chatId, turnId, theirs, markersTree: m.markersTree, conflicts: m.conflicts })
      : undefined
    this.ctx.db.query(`UPDATE ${root.t.roots} SET bytes = ? WHERE id = ?`).run(repo.bytes(), root.row.id)
    audit(this.ctx.db, { actor: userId, action: 'sync.send', target: root.row.id, detail: { chatId: meta.chatId, turnId, files: sent.length, media: media.length, deletes: meta.deletes.length, bytes: sent.reduce((s, f) => s + f.bytes.length, 0) + media.reduce((s, x) => s + x.size, 0), keptBoth: keptBoth.length, merged: true, conflicts: m.conflicts.length, timedOut: m.timedOut } })
    return { head: commit, own: theirs, applied, conflicts: m.conflicts.map((c) => c.path), keptBoth, ...(pendingId ? { pendingId } : {}), ...(notDeleted.length ? { notDeleted } : {}) }
  }
}

/** Pairs of a delete and a new file with the same sha256 (each used once): new path -> deleted path. */
/** The deletes of a change whose path is another spelling of a path it writes (Readme.md deleted, README.md written: a
 * case-only rename the computer sent as a delete and a new file). They go before the writes, so the new spelling never
 * meets the old one in the team folder (a look-alike name is refused there). */
export function foldRenamed(deletes: readonly string[], writes: readonly string[]): Set<string> {
  const fold = (p: string) => p.split('/').map(foldKey).join('/')
  const written = new Map(writes.map((w) => [fold(w), w]))
  return new Set(deletes.filter((d) => { const w = written.get(fold(d)); return w !== undefined && w !== d }))
}

export function pairMoves(deletes: readonly { path: string; sha256: string | null }[], added: readonly { path: string; sha256: string }[]): Map<string, string> {
  const free = new Map<string, string[]>()
  for (const d of deletes) if (d.sha256) free.set(d.sha256, [...(free.get(d.sha256) ?? []), d.path])
  const out = new Map<string, string>()
  for (const a of added) { const list = free.get(a.sha256); if (list?.length) out.set(a.path, list.shift()!) }
  return out
}

/** Room for `bytes` more on the team's disk: the plan's guard (assertStorageRoom); where it does not run (a Mac without
 * a plan) the free-disk floor the AI's writes keep (simpleRoom). */
export function assertSyncRoom(bytes: number): void {
  const r = storageRoom(bytes)
  if (r === null) {
    if (simpleRoom(bytes) === false) throw new HttpError('storage_full', undefined, { params: { reason: 'storage_full', freeBytes: storageSnapshot()?.freeBytes ?? 0 } })
    return
  }
  if (!r.ok) assertStorageRoom(bytes)
}

/** Room for `bytes` more, read only (storageState: starts no grace period): the plan's guard, else the free-disk floor. */
function syncRoomNow(bytes: number): boolean {
  return !storageState().writesRefused && simpleRoom(bytes) !== false
}

const isDir = (abs: string) => { try { return fs.statSync(abs).isDirectory() } catch { return false } }

/**
 * Run `act` (a synchronous remove or move of the team file at `abs`) only when that file is the one with sha256 `based`:
 * a stat before the (yielding) read and again, in the same synchronous step as `act`, after it (apply's delete checks).
 * 'gone': nothing there (act not run); false: a change meanwhile, a folder, a link or a read error (act not run) or act
 * refused; true: done.
 */
export async function whenUnchanged(abs: string, based: string, rel: string, act: () => boolean): Promise<'gone' | boolean> {
  const before = lstatOrNull(abs)
  if (before === 'gone') return 'gone'
  if (!before?.isFile()) return false
  const now = await hashFile(abs).catch(() => null)
  syncHooks.afterHash?.(rel)
  const after = lstatOrNull(abs)
  if (after === 'gone') return 'gone'
  if (now !== based || !after?.isFile() || !sameFile(before, after) || before.ctimeMs !== after.ctimeMs) return false
  return act()
}

/** The paths the folder restores between `base` and `main` deleted (Files › Version history; history.ts). */
async function restoreDeletes(repo: GitRepo, base: string, main: string): Promise<Set<string>> {
  const out = new Set<string>()
  for (const r of await restoresBetween(repo, base, main)) {
    const parent = (await repo.run(['rev-parse', '--verify', '--end-of-options', `${r.commit}^1`])).stdout.toString().trim()
    for (const p of (await repo.diff(parent, r.commit)).deleted) out.add(p)
  }
  return out
}

/** lstat, 'gone' when nothing is there, null when it cannot be read. */
function lstatOrNull(abs: string): fs.Stats | 'gone' | null {
  try { return fs.lstatSync(abs) } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'gone' : null }
}

const sha256 = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex')
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
/** The text of bytes that are UTF-8 with no NUL (else null: written as bytes). */
function utf8(b: Uint8Array): string | null {
  if (b.includes(0)) return null
  try { return UTF8.decode(b) } catch { return null }
}
function readHead(file: string, n = 64): Uint8Array {
  const fd = fs.openSync(file, 'r')
  try { const b = Buffer.alloc(n); const got = fs.readSync(fd, b, 0, n, 0); return b.subarray(0, got) } finally { fs.closeSync(fd) }
}

const services = new WeakMap<AppContext, SyncService>()
export function syncOf(ctx: AppContext): SyncService {
  let s = services.get(ctx)
  if (!s) services.set(ctx, (s = new SyncService(ctx)))
  return s
}

/** For the file system walk of the files hidden from people: FileInfo is the state type (re-exported for tests). */
export type { FileInfo }
