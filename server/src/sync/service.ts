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
//   the repo; the id map of a history rewrite comes in a later version) or null on a folder with files: nothing is
//   written, the answer is needsCombine (the computer receives and sends again).
// - The answer's `own` is the computer's own commit (its files exactly). After a merge `head` holds bytes the computer
//   did not send: the computer receives changes since `own` before it uses `head` as its base, so every byte that came
//   from someone else (a teammate, a merge, the AI's combine) arrives as a received change.
// - Audit rows: counts, sizes, chat, turn. Never a file name or content.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { PRODUCT } from '@mycel/shared'
import { SyncSendMeta, SYNC_NO_HISTORY_FROM, SYNC_REPO_MAX, type SyncChangesList, type SyncLinked, type SyncRefusal, type SyncSent } from '@mycel/shared/api'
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
import { hashFile } from '../team-files/place'
import { uploadTypeProblem } from '../uploads/file-type'
import { assertStorageRoom } from '../system/storage'
import { syncGit, type GitState } from './git'
import { mediaKind, type MediaKind } from './media'
import { frameFolders, inRepo, loadStateCache, readFolderState, readForRepo, saveStateCache, type FileInfo, type FolderState } from './state'
import { blobOid, GitRepo, isUnderAny, type Mode, type TreeEntry } from './tree'
import { BadZip, readSendZip, type SentFile } from './zip'
import { openJournal, closeJournal, recoverJournals, type JournalWrite } from './journal'
import { mergeSend, sorted, type Entries } from './merge'
import { closeRow, combinedRows, expirePending, openPending, openPendingRows } from './pending'
import { conflictCopyName } from '../files/store'
import { teamDefaultLocale, teamTimeZone } from '../admin/settings'

export const SYNC_RATE = { linkPerMinute: 10, sendPerMinute: 30, receivePerMinute: 60 }
/** The clock of the 24 h fallback (tests move it). */
export const syncClock = { now: () => Date.now() }

interface RootRow { id: string; kind: 'project' | 'folder'; project_id: string; folder_id: string | null; head: string | null }

/** A synced folder as it is now: its path read from the project (and folders row) at this call. */
export interface Root { row: RootRow; projectId: string; projectFolder: string; folder: string; limited: string[] }

const refuse = (code: 'forbidden' | 'not_found' | 'unavailable' | 'validation' | 'payload_too_large', reason: SyncRefusal, message?: string): never => {
  throw new HttpError(code, message, { params: { reason } })
}

/** Test seams: called between steps of a send (after the team-side commit; after the journal row, before the writes;
 * after each write) */
export const syncHooks: { afterTeamCommit?: () => void | Promise<void>; afterJournal?: () => void | Promise<void>; afterWrite?: (n: number) => void | Promise<void> } = {}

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
  private needGit() { if (this.git().state !== 'ok') refuse('unavailable', 'git_missing') }

  // ---------------- limits ----------------
  /** At most `max` calls a minute per key (429 with retryAfter). */
  private limit(key: string, max: number, at = Date.now()) {
    const list = (this.recent.get(key) ?? []).filter((x) => at - x < 60_000)
    if (list.length >= max) { this.recent.set(key, list); throw new HttpError('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((60_000 - (at - list[0]!)) / 1000)) }) }
    list.push(at)
    this.recent.set(key, list)
    if (this.recent.size > 10_000) for (const [k, ts] of this.recent) if (!ts.some((x) => at - x < 60_000)) this.recent.delete(k)
  }

  // ---------------- who and where ----------------
  private person(userId: string): Principal {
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
  private where(row: RootRow): Root {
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
    const ids = this.ctx.db.query('SELECT DISTINCT root_id FROM sync_pending WHERE done_at IS NULL AND created_at < ?').all(new Date(now - 24 * 3600_000).toISOString()) as { root_id: string }[]
    for (const { root_id } of ids) {
      const root = this.rootById(root_id)
      if (!root) continue
      try { await this.locked(root, async () => { await expirePending(this, root, this.repo(root_id), now) }) } catch (e) { this.ctx.log.warn('folder sync: closing old conflicts failed', { err: e, root: root_id }) }
    }
  }

  /** The person may read (or write) the folder now; it is a folder. */
  private access(user: Principal, folder: string, op: 'read' | 'write') {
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
    return { root, user }
  }

  /** The limited subfolders the person can see (the others are left out without a name). */
  private leftOutFor(user: Principal, root: Root): string[] {
    const rules = this.files.rules()
    return root.limited.filter((l) => atLeast(rules.access(user, `${root.folder}/${l}`.split('/')), 'read'))
  }

  /** One writer per repo: the project's queue (devenv/track.ts). */
  locked<T>(root: Root, fn: () => Promise<T>): Promise<T> {
    // a send that stopped half way (an error, not only a crash) is finished or rolled back before the next call
    // and the text conflicts no one combined in 24 h are kept as conflict copies (pending.ts)
    return inProjectQueue(this.ctx, { id: root.projectId, folderPath: root.projectFolder }, async () => {
      await recoverJournals(this.ctx, root.row.id)
      if (this.git().state === 'ok' && openPendingRows(this.ctx, root.row.id).length) await expirePending(this, root, this.repo(root.row.id), syncClock.now())
      return fn()
    })
  }

  // ---------------- link ----------------
  async link(userId: string, chatId: string, subfolder?: string): Promise<SyncLinked> {
    const user = this.person(userId)
    const cp = this.chatProject(userId, chatId)
    // after the chat: someone who cannot see it learns nothing of the server
    this.needGit()
    this.limit(`link:${userId}:${cp.projectId}:${subfolder ?? ''}`, SYNC_RATE.linkPerMinute)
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
    this.access(user, folder, 'read')
    const folderId = subfolder ? ensureFolderRow(this.ctx.db, folder).id : null
    let row = this.ctx.db.query("SELECT id, kind, project_id, folder_id, head FROM sync_roots WHERE project_id = ? AND COALESCE(folder_id, '') = ?").get(cp.projectId, folderId ?? '') as RootRow | null
    if (!row) {
      const id = newId()
      this.ctx.db.query('INSERT INTO sync_roots (id, kind, project_id, folder_id, mode, linked_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, folderId ? 'folder' : 'project', cp.projectId, folderId, 'trina', userId, new Date().toISOString())
      row = { id, kind: folderId ? 'folder' : 'project', project_id: cp.projectId, folder_id: folderId, head: null }
    }
    const root = this.where(row)
    const head = await this.locked(root, async () => {
      const repo = this.repo(row!.id)
      await repo.init()
      return (await this.teamCommit(root, repo, userId)).head
    })
    audit(this.ctx.db, { actor: userId, action: 'sync.link', target: row.id, detail: { chatId, subfolder: !!subfolder } })
    return { syncId: row.id, mode: 'trina', folder: root.folder, head, canSend: canWrite(this.ctx.files, user, root.folder), leftOut: this.leftOutFor(user, root) }
  }

  // ---------------- the repo's main and the team-side commit ----------------
  /** main from the ref (the truth), and the head cache set from it. */
  private async main(root: Root, repo: GitRepo): Promise<string | null> {
    const head = await repo.ref('refs/heads/main')
    if (head !== root.row.head) {
      this.ctx.db.query('UPDATE sync_roots SET head = ? WHERE id = ?').run(head, root.row.id)
      root.row.head = head
    }
    return head
  }

  /** main's entries by path (empty when there is no main). */
  private async entriesOf(repo: GitRepo, commit: string | null): Promise<Map<string, TreeEntry>> {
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
  async teamCommit(root: Root, repo: GitRepo, actorId: string): Promise<{ head: string | null; state: FolderState; entries: Map<string, TreeEntry> }> {
    const before = await this.main(root, repo)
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
    const combined = waiting.length ? await combinedRows(repo, waiting, (p) => { const f = state.files.get(p); return f ? (f.oid ?? 'not-in-repo') : null }, (p) => readForRepo(this.teamRoot, root.folder, p)) : []
    const merging = combined.flatMap((c) => (c.commit ? [c.commit] : []))
    for (const c of combined) if (!c.commit) await closeRow(this.ctx, repo, c.row)
    const same = want.size === mainEntries.size && [...want].every(([p, e]) => { const m = mainEntries.get(p); return !!m && m.oid === e.oid && m.mode === e.mode })
    if (same && before && !merging.length) return { head: before, state, entries: mainEntries }
    // an empty folder and no point yet: nothing to record
    if (!before && !want.size) return { head: null, state, entries: mainEntries }
    // the blobs the repo does not have yet, read again from the team folder
    const missing = await repo.missing([...want.values()].map((e) => e.oid))
    const blobs: Uint8Array[] = []
    for (const e of want.values()) {
      if (!missing.has(e.oid)) continue
      const b = readForRepo(this.teamRoot, root.folder, e.path)
      if (!b) { want.delete(e.path); continue }
      const oid = blobOid(b)
      if (oid !== e.oid) e.oid = oid
      blobs.push(b)
    }
    await repo.writeBlobs(blobs)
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
      const t = await this.teamCommit(root, repo, userId)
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
    const list: SyncChangesList = { head: r.head, since: r.since, files, deletes: r.d.deleted.filter(keep), media, leftOut: this.leftOutFor(user, root) }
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
    const main = team.head
    const base = await this.baseOf(root, repo, meta.base)
    // a computer with nothing yet sends onto an empty folder only
    const fast = base === main || (base === null && team.entries.size === 0)
    // a known base that is not main: the merge (merge.ts). An unknown base keeps the answer below until the id map
    // translation of a history rewrite (a later version)
    if (!fast && base !== null && base !== 'unknown' && main) return this.mergeApply(userId, root, repo, meta, turnId, sent, media, team, base, main)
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
    const missing = await repo.missing(entries.map((e) => e.oid))
    const blobs: Uint8Array[] = []
    for (const e of entries) if (missing.has(e.oid)) {
      const b = bySent.get(e.path) ?? mediaBytes.get(e.path) ?? readForRepo(this.teamRoot, root.folder, e.path)
      if (b && blobOid(b) === e.oid) { blobs.push(b); missing.delete(e.oid) }
    }
    if (missing.size) throw new HttpError('conflict')
    // the plan's storage: the repo's new objects and the team files the send writes
    assertStorageRoom(blobs.reduce((n, b) => n + b.length, 0) + sent.reduce((n, f) => n + f.bytes.length, 0))
    await repo.writeBlobs(blobs)
    if (repo.bytes() > SYNC_REPO_MAX) {
      this.ctx.db.query('UPDATE sync_roots SET bytes = ? WHERE id = ?').run(repo.bytes(), root.row.id)
      refuse('payload_too_large', 'repo_full')
    }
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
    // 4. one conditional write per file, as the person; the hash from main, else keep both
    const applied: string[] = []
    const keptBoth: SyncSent['keptBoth'] = []
    const by = { turnId, tool: 'sync' }
    const rel = (p: string) => `${root.folder}/${p}`
    const tmp = path.join(this.dataDir, 'tmp')
    fs.mkdirSync(tmp, { recursive: true, mode: 0o700 })
    let n = 0
    // a delete and a new file with the same bytes: one Files move (plan "Applying a send" step 6)
    const moved = new Set<string>()
    for (const [to, from] of pairMoves(meta.deletes.map((p) => ({ path: p, sha256: team.state.files.get(p)?.sha256 ?? null })), sent.filter((f) => !team.state.files.has(f.path)).map((f) => ({ path: f.path, sha256: next.get(f.path)!.sha256 })))) {
      if (await this.moveFile(userId, root, from, to, by)) { moved.add(from); moved.add(to); applied.push(to, from); await syncHooks.afterWrite?.(++n) }
    }
    for (const f of sent) {
      if (moved.has(f.path)) continue
      const baseSha = team.state.files.get(f.path)?.sha256 ?? null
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
      if (moved.has(p)) continue
      const was = team.state.files.get(p)
      if (!was) { applied.push(p); continue }
      // an edit on the team meanwhile wins over the delete (plan "Edit against delete")
      const now = await hashFile(path.join(this.teamRoot, root.folder, p)).catch(() => null)
      if (now !== null && now !== was.sha256) continue
      try { this.files.remove(userId, rel(p), null); applied.push(p) } catch (e) { if (!(e instanceof Denied || e instanceof ToolError || e instanceof HttpError)) throw e }
      await syncHooks.afterWrite?.(++n)
    }
    // 5. main moves to the computer's commit (compare-and-swap). A kept-both file shows on the team in the next
    // team-side commit, so the computer receives it.
    if (!(await repo.casRef('refs/heads/main', commit, main))) throw new HttpError('conflict')
    closeJournal(this.ctx.db, journalId, 'done')
    await this.main(root, repo)
    this.ctx.db.query('UPDATE sync_roots SET bytes = ? WHERE id = ?').run(repo.bytes(), root.row.id)
    audit(this.ctx.db, { actor: userId, action: 'sync.send', target: root.row.id, detail: { chatId: meta.chatId, turnId, files: sent.length, media: media.length, deletes: meta.deletes.length, bytes: sent.reduce((s, f) => s + f.bytes.length, 0) + media.reduce((s, m) => s + m.size, 0), keptBoth: keptBoth.length } })
    return { head: commit, own: commit, applied, conflicts: [], keptBoth }
  }

  /** Move a team file as the person (one Files move). false: refused (a skill folder, a narrower audience ...) or the
   * file changed: the caller writes and deletes instead. */
  private async moveFile(userId: string, root: Root, from: string, to: string, by: { turnId: string | null; tool: string }): Promise<boolean> {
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
    if (foldCollisions(T.keys()).length) refuse('validation', 'bad_path', 'two names that are one on a Mac or Windows')
    const bySent = new Map(sent.map((f) => [blobOid(f.bytes), f.bytes]))
    const missing = await repo.missing([...T.values()].map((e) => e.oid))
    const blobs = [...missing].flatMap((oid) => (bySent.has(oid) ? [bySent.get(oid)!] : []))
    if (blobs.length !== missing.size) throw new HttpError('conflict')
    assertStorageRoom(blobs.reduce((n, b) => n + b.length, 0) + sent.reduce((n, f) => n + f.bytes.length, 0))
    await repo.writeBlobs(blobs)
    if (repo.bytes() > SYNC_REPO_MAX) {
      this.ctx.db.query('UPDATE sync_roots SET bytes = ? WHERE id = ?').run(repo.bytes(), root.row.id)
      refuse('payload_too_large', 'repo_full')
    }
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
    // TODO(PR 3, #1012): pass `deletedByRestore` from the restore points between base and main (its restoresBetween()),
    // so a file a restore deleted comes back only as a conflict copy (plan "The restore is authoritative for deletes").
    // Until then every edit against a delete wins (plan "Edit against delete").
    const m = await mergeSend(repo, { main, base, theirs, B, O, T, who: who(userId), name: (seg) => conflictCopyName(seg, person, at, locale, tz) })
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
    for (const [to, from] of moves) if (await this.moveFile(userId, root, from, to, by)) { moved.add(from); moved.add(to); applied.push(to, from); await syncHooks.afterWrite?.(++n) }
    for (const e of changed) {
      if (moved.has(e.path)) continue
      const res = await this.writeOne(userId, root, e.path, bytesOf.get(e.oid)!, team.state.files.get(e.path)?.sha256 ?? null, by)
      if (res.conflict) keptBoth.push({ path: e.path, copy: relOf(res.path) })
      else applied.push(e.path)
      await syncHooks.afterWrite?.(++n)
    }
    for (const p of removed) {
      if (moved.has(p)) continue
      const was = team.state.files.get(p)
      if (!was) { applied.push(p); continue }
      // an edit on the team meanwhile wins over the delete (plan "Edit against delete")
      const now = await hashFile(path.join(this.teamRoot, root.folder, p)).catch(() => null)
      if (now !== null && now !== was.sha256) continue
      try { this.files.remove(userId, `${root.folder}/${p}`, null); applied.push(p) } catch (e) { if (!(e instanceof Denied || e instanceof ToolError || e instanceof HttpError)) throw e }
      await syncHooks.afterWrite?.(++n)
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
    this.ctx.db.query('UPDATE sync_roots SET bytes = ? WHERE id = ?').run(repo.bytes(), root.row.id)
    audit(this.ctx.db, { actor: userId, action: 'sync.send', target: root.row.id, detail: { chatId: meta.chatId, turnId, files: sent.length, media: media.length, deletes: meta.deletes.length, bytes: sent.reduce((s, f) => s + f.bytes.length, 0) + media.reduce((s, x) => s + x.size, 0), keptBoth: keptBoth.length, merged: true, conflicts: m.conflicts.length, timedOut: m.timedOut } })
    return { head: commit, own: theirs, applied, conflicts: m.conflicts.map((c) => c.path), keptBoth, ...(pendingId ? { pendingId } : {}) }
  }
}

/** Pairs of a delete and a new file with the same sha256 (each used once): new path -> deleted path. */
export function pairMoves(deletes: readonly { path: string; sha256: string | null }[], added: readonly { path: string; sha256: string }[]): Map<string, string> {
  const free = new Map<string, string[]>()
  for (const d of deletes) if (d.sha256) free.set(d.sha256, [...(free.get(d.sha256) ?? []), d.path])
  const out = new Map<string, string>()
  for (const a of added) { const list = free.get(a.sha256); if (list?.length) out.set(a.path, list.shift()!) }
  return out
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
