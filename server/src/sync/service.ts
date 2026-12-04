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
//   Then main moves (compare-and-swap). `base` != main: nothing is written, the answer is needsCombine (the computer
//   receives and sends again; merging comes in a later version).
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
import { restoresBetween, TRAILER } from './history'
import { deadSyncRoots, dropDeadSyncRoots, markMissing } from './cleanup'

export const SYNC_RATE = { linkPerMinute: 10, sendPerMinute: 30, receivePerMinute: 60 }
/** The repo cap and the synced folders of one project at most (tests lower them). */
export const syncLimits = { repoMax: SYNC_REPO_MAX, rootsMax: SYNC_ROOTS_MAX, compactEveryMs: 10 * 60_000 }

export interface RootRow { id: string; kind: 'project' | 'folder'; project_id: string; folder_id: string | null; head: string | null }

/** A synced folder as it is now: its path read from the project (and folders row) at this call. */
export interface Root { row: RootRow; projectId: string; projectFolder: string; folder: string; limited: string[] }

const refuse = (code: 'forbidden' | 'not_found' | 'unavailable' | 'validation' | 'payload_too_large', reason: SyncRefusal, message?: string): never => {
  throw new HttpError(code, message, { params: { reason } })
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

  /** The chat as the person sees it now, and its project (a chat with no project is not synced in this version). */
  private chatProject(userId: string, chatId: string): { projectId: string; folder: string } {
    const rt = getChatRuntime(this.ctx)
    const chat = chatFor(rt, userId, chatId, 'view')
    if (chat.kind === 'people' || !chat.row.project_id) refuse('forbidden', 'no_project')
    const p = rt.store.projectRow(chat.row.project_id!)
    if (!p || p.trashed_with !== null) refuse('not_found', 'no_access')
    return { projectId: p!.id, folder: p!.folder_path }
  }

  /** Limited subfolders strictly inside `folder`, relative to it. */
  private limitedIn(folder: string): string[] {
    const rules = this.files.rules()
    return rules.boundaryFolders().filter((f) => rules.limitedAt(f) && f.startsWith(folder + '/')).map((f) => f.slice(folder.length + 1)).sort()
  }

  /** The root row's folder now; refused when it is gone, in the trash, or out of its project. */
  where(row: RootRow): Root {
    const p = getChatRuntime(this.ctx).store.projectRow(row.project_id)
    if (!p || p.trashed_with !== null) refuse('not_found', 'no_access')
    let folder = p!.folder_path
    if (row.kind === 'folder') {
      const f = this.ctx.db.query('SELECT path FROM folders WHERE id = ?').get(row.folder_id) as { path: string } | null
      // gone, parked in the trash (.system/...), or moved out of the project
      if (!f || !f.path.startsWith(folder + '/')) refuse('not_found', 'no_access')
      folder = f!.path
    }
    if (folder.split('/')[0] === PRODUCT.systemDir) refuse('not_found', 'no_access')
    return { row, projectId: p!.id, projectFolder: p!.folder_path, folder, limited: this.limitedIn(folder) }
  }

  /** A root by id with its folder now, with no person's check (start-up recovery); null when its folder is gone. */
  rootById(syncId: string): Root | null {
    const row = this.ctx.db.query('SELECT id, kind, project_id, folder_id, head FROM sync_roots WHERE id = ?').get(syncId) as RootRow | null
    if (!row) return null
    try { return this.where(row) } catch { return null }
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
    const row = this.ctx.db.query('SELECT id, kind, project_id, folder_id, head FROM sync_roots WHERE id = ?').get(syncId) as RootRow | null
    if (!row) refuse('not_found', 'no_access')
    const cp = this.chatProject(userId, chatId)
    if (cp.projectId !== row!.project_id) refuse('not_found', 'no_access')
    const root = this.where(row!)
    this.access(user, root.folder, op)
    this.withinCap(root.row)
    return { root, user }
  }

  /** The live linked subfolders of a project (folder in the project and on disk), oldest first. The project folder's
   * own root is not one of them: it is always allowed. */
  private liveFolderRoots(projectId: string): Root[] {
    const rows = this.ctx.db.query("SELECT id, kind, project_id, folder_id, head FROM sync_roots WHERE project_id = ? AND kind = 'folder' ORDER BY created_at, id").all(projectId) as RootRow[]
    return rows.flatMap((r) => {
      let root: Root
      try { root = this.where(r) } catch { return [] }
      // missing from the disk: not live; marked, and dropped once missing longer than the grace (cleanup.ts)
      const here = isDir(path.join(this.teamRoot, root.folder))
      // missing only while its project folder is there (a whole mount away is not a missing subfolder)
      if (here || isDir(path.join(this.teamRoot, root.projectFolder))) markMissing(this.ctx, r.id, !here)
      return here ? [root] : []
    })
  }

  /** At use: a linked subfolder past the first `rootsMax` live ones (one came back from the trash, say), or one that
   * was moved into another linked subfolder (its files would be copied twice), is refused (also for Files › Version history). */
  withinCap(row: RootRow) {
    if (row.kind !== 'folder') return
    const allowed = this.liveFolderRoots(row.project_id).slice(0, syncLimits.rootsMax)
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

  /** One writer per repo: the project's queue (devenv/track.ts). */
  locked<T>(root: Root, fn: () => Promise<T>): Promise<T> {
    // a send that stopped half way (an error, not only a crash) is finished or rolled back before the next call
    return inProjectQueue(this.ctx, { id: root.projectId, folderPath: root.projectFolder }, async () => { await recoverJournals(this.ctx, root.row.id); return fn() })
  }

  // ---------------- link ----------------
  async link(userId: string, chatId: string, subfolder?: string): Promise<SyncLinked> {
    const user = this.person(userId)
    const cp = this.chatProject(userId, chatId)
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

  // ---------------- the repo's main and the team-side commit ----------------
  /** main from the ref (the truth), and the head cache set from it. */
  async main(root: Root, repo: GitRepo): Promise<string | null> {
    const head = await repo.ref('refs/heads/main')
    if (head !== root.row.head) {
      this.ctx.db.query('UPDATE sync_roots SET head = ? WHERE id = ?').run(head, root.row.id)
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
    const same = want.size === mainEntries.size && [...want].every(([p, e]) => { const m = mainEntries.get(p); return !!m && m.oid === e.oid && m.mode === e.mode })
    if (same && before) return { head: before, state, entries: mainEntries }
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
    if (adding) this.ctx.db.query('UPDATE sync_roots SET bytes = ? WHERE id = ?').run(this.repoSize(root, repo) + adding, root.row.id)
    const entries = [...want.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
    const tree = await repo.buildTree(entries)
    const v = await repo.validTree(tree, [])
    if (!v.ok) {
      audit(this.ctx.db, { actor: actorId, action: 'sync.refused', target: root.row.id, detail: { step: 'team', reason: v.reason } })
      throw new HttpError('validation', undefined, { params: { reason: 'bad_path' } })
    }
    if (before && tree === await repo.treeOf(before)) return { head: before, state, entries: mainEntries }
    const changed = entries.filter((e) => mainEntries.get(e.path)?.oid !== e.oid).length + [...mainEntries.keys()].filter((p) => !want.has(p)).length
    const since = before ? new Date(Number((await repo.run(['log', '-1', '--format=%ct', before])).stdout.toString().trim()) * 1000).toISOString() : ''
    const by = this.teamAuthors(root, since, [...new Set([...want.keys(), ...mainEntries.keys()])].filter((p) => mainEntries.get(p)?.oid !== want.get(p)?.oid))
    const msg = `${plural(changed, 'file', 'files')} changed on the team${by.length > 1 ? `\n\nChanged-by: ${by.join(', ')}` : ''}`
    const commit = await repo.commit(tree, before ? [before] : [], by.length ? who(by[0]!) : { name: 'team', email: 'team@users.invalid' }, msg)
    if (!(await repo.casRef('refs/heads/main', commit, before))) throw new HttpError('conflict')
    await this.main(root, repo)
    return { head: commit, state, entries: new Map(entries.map((e) => [e.path, e])) }
  }

  /** The repo's size: the cached value (sync_roots.bytes; team-side commits add the raw bytes, an over-count), measured
   * when there is none (0, the column's default). */
  private repoSize(root: Root, repo: GitRepo): number {
    const v = (this.ctx.db.query('SELECT bytes FROM sync_roots WHERE id = ?').get(root.row.id) as { bytes: number | null } | null)?.bytes
    return v ? v : this.measure(root, repo)
  }
  private measure(root: Root, repo: GitRepo): number {
    const b = repo.bytes()
    this.ctx.db.query('UPDATE sync_roots SET bytes = ? WHERE id = ?').run(b, root.row.id)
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
    this.ctx.db.query('DELETE FROM sync_idmap WHERE root_id = ?').run(root.row.id)
    this.ctx.db.query('INSERT INTO sync_idmap (root_id, old_commit, new_commit) VALUES (?, ?, ?)').run(root.row.id, main, head)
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
    this.ctx.db.query('DELETE FROM sync_idmap WHERE root_id = ?').run(root.row.id)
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

  /** A computer's base in this repo: translated through the id map of a history rewrite (a later version). */
  private async baseOf(root: Root, repo: GitRepo, base: string | null): Promise<string | null | 'unknown'> {
    if (base === null) return null
    const mapped = (this.ctx.db.query('SELECT new_commit FROM sync_idmap WHERE root_id = ? AND old_commit = ?').get(root.row.id, base) as { new_commit: string } | null)?.new_commit ?? base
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
      return { head: t.head, since: sinceOk, d, t }
    })
    const keep = (p: string) => !isUnderAny(p, root.limited)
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
    const list: SyncChangesList = { head: r.head, since: r.since, files, deletes: r.d.deleted.filter(keep), media, leftOut: this.leftOutFor(user, root), restores: r.head ? await restoresBetween(repo, r.since, r.head) : [], ...(r.t.full ? { full: r.t.full } : {}) }
    audit(this.ctx.db, { actor: userId, action: 'sync.receive', target: syncId, detail: { chatId, files: files.length, deletes: list.deletes.length, media: media.length, bytes: files.reduce((n, f) => n + f.size, 0) } })
    return { list, read: (oid) => repo.blob(oid), oids }
  }

  // ---------------- send ----------------
  async send(userId: string, syncId: string, metaIn: unknown, zip: Uint8Array): Promise<SyncSent> {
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
    for (const p of paths) {
      const v = judgePath(p)
      if (v.kind !== 'ok') refuse('validation', 'bad_path', v.kind === 'refuse' ? v.reason : `left out by the sync (${v.rule})`)
      if (isUnderAny(p, root.limited)) refuse('forbidden', 'bad_path', 'a folder with its own access')
    }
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
      return { ...(await this.locked(root, () => this.apply(userId, root, repo, meta, turnId, sent, media))), refused }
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

  private async apply(userId: string, root: Root, repo: GitRepo, meta: SyncSendMeta, turnId: string | null, sent: SentFile[], media: { path: string; file: string; sha256: string; size: number; baseSha256: string | null }[]): Promise<Omit<SyncSent, 'refused'>> {
    await repo.init()
    // 1. the team folder's own changes first
    const team = await this.teamCommit(root, repo, userId)
    await syncHooks.afterTeamCommit?.()
    let main = team.head
    const base = await this.baseOf(root, repo, meta.base)
    // a computer with nothing yet sends onto an empty folder only
    const fast = base === main || (base === null && team.entries.size === 0)
    if (!fast) {
      const d = main && base !== 'unknown' ? await repo.diff(base, main) : null
      const onTeam = new Set(d ? [...d.changed, ...d.deleted] : team.entries.keys())
      const mine = [...sent.map((f) => f.path), ...meta.deletes, ...media.map((m) => m.path)]
      return { head: main, applied: [], conflicts: [], keptBoth: [], needsCombine: { head: main, paths: mine.filter((p) => onTeam.has(p)) } }
    }
    // nothing to send: no point is made
    if (!sent.length && !meta.deletes.length && !media.length) return { head: main, applied: [], conflicts: [], keptBoth: [] }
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
    if (collisions.length) refuse('validation', 'bad_path', 'two names that are one on a Mac or Windows')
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
    const commit = await repo.commit(tree, main ? [main] : [], who(userId), `${plural(changedCount, 'file', 'files')} changed on a computer`)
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
    for (const f of sent) {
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
      const was = team.state.files.get(p)
      if (!was) { applied.push(p); continue }
      // an edit on the team meanwhile wins over the delete (plan "Edit against delete"); a delete with no known base
      // never removes a file
      const based = baseOfPath(p)
      if (based === null) { notDeleted.push(p); continue }
      // the file hashed is the file removed: a stat before the (yielding) read and again, in the same synchronous step
      // as the remove, after it. Gone = done; a folder, a link, a read error or a change meanwhile = not done
      const abs = path.join(this.teamRoot, root.folder, p)
      const before = lstatOrNull(abs)
      if (before === 'gone') { applied.push(p); continue }
      if (!before?.isFile()) { notDeleted.push(p); continue }
      const now = await hashFile(abs).catch(() => null)
      syncHooks.afterHash?.(p)
      const after = lstatOrNull(abs)
      if (after === 'gone') { applied.push(p); continue }
      if (now !== based || !after?.isFile() || !sameFile(before, after) || before.ctimeMs !== after.ctimeMs) { notDeleted.push(p); continue }
      try { this.files.remove(userId, rel(p), null); applied.push(p) } catch (e) { if (!(e instanceof Denied || e instanceof ToolError || e instanceof HttpError)) throw e; notDeleted.push(p) }
      await syncHooks.afterWrite?.(++n)
    }
    // 5. main moves to the computer's commit (compare-and-swap). A kept-both file shows on the team in the next
    // team-side commit, so the computer receives it.
    if (!(await repo.casRef('refs/heads/main', commit, main))) throw new HttpError('conflict')
    closeJournal(this.ctx.db, journalId, 'done')
    await this.main(root, repo)
    this.ctx.db.query('UPDATE sync_roots SET bytes = ? WHERE id = ?').run(repo.bytes(), root.row.id)
    audit(this.ctx.db, { actor: userId, action: 'sync.send', target: root.row.id, detail: { chatId: meta.chatId, turnId, files: sent.length, media: media.length, deletes: meta.deletes.length, bytes: sent.reduce((s, f) => s + f.bytes.length, 0) + media.reduce((s, m) => s + m.size, 0), keptBoth: keptBoth.length } })
    return { head: commit, applied, conflicts: [], keptBoth, ...(notDeleted.length ? { notDeleted } : {}) }
  }
}

/** Room for `bytes` more on the team's disk: the plan's guard (assertStorageRoom); where it does not run (a Mac without
 * a plan) the free-disk floor the AI's writes keep (simpleRoom). */
function assertSyncRoom(bytes: number): void {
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
