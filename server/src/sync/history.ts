// The whole-folder history of a synced folder for the Files screen (plan "Whole-project history and restore (web)", PR
// 3; docs/decisions/20261203-folder-history.md). Routes: server/src/routes/sync-history.ts. Restore and "Start the
// history again": ./restore.ts.
//
// - The Files screen has no chat, so a call finds the synced folder by its id and checks the folder itself: the person
//   (a guest is refused), read access for the list and the file names, write access for restore and restart.
// - The list follows main's first parents, newest first. A commit holds only user ids (never a name or an e-mail
//   address); the names are read now, so a renamed person shows the new name and a deleted account shows as null
//   ("Former member" on the screen). The sentence ("Dion restored the folder to today 14:02") is made by the screen.
// - Counts and file names leave out the limited subfolders inside (as every sync answer does) and the paths that wait
//   to be removed for good (`sync_roots.purge_due`).
// - What made a point is read from the commit: its parents (two or more: a merge), its trailer `Sync-kind:` (restore,
//   restart: this module writes them; removed: a point whose files were all deleted for good, rewrite.ts), else its
//   fixed message ("... changed on a computer", "... changed on the team"). A computer's point with no parent is the
//   folder's first send (`first`), and so are the parts of a computer's first send that the desktop split by size
//   (trailer `Sync-first-send:`, one id on every part): they are one point, its newest part's commit, all parts' files.
// - After content was deleted for good and left the history (rewrite.ts), the list carries `removedAt` (one plain line).
import type { SyncFolder, SyncHistory, SyncPerson, SyncPoint, SyncPointFiles, SyncPointKind } from '@mycel/shared/api'
import { SYNC_REPO_MAX } from '@mycel/shared/api'
import { HttpError } from '../http/errors'
import { canWrite } from '../chat/projects'
import { Denied, ToolError } from '../policy/errors'
import type { Principal } from '../policy/access'
import type { Root, RootRow, SyncService } from './service'
import { isUnderAny, type GitRepo } from './tree'
import { managingChat } from './chat-folder'
import { tablesOf } from './tables'
import { SyncGitHubService } from './github'
import { purgeItems, purgeTest } from './purge-due'

export const HISTORY_RATE = { listPerMinute: 60, restorePerMinute: 10 }

/** Trailers this version writes (one per line at the end of the message). */
export const TRAILER = { kind: 'Sync-kind', restoredTo: 'Restored-to', restoredToTime: 'Restored-to-time', changedBy: 'Changed-by', firstSend: 'Sync-first-send' } as const

/** May a send by `userId` onto `main` carry the first-send id `id` (service.ts, before it tags a part)? The next part
 * of that send (`main` is one of its parts, by the same person), or the first part: nothing on main yet, or no send
 * from a computer by this person on it. */
export async function firstSendPart(repo: GitRepo, main: string | null, userId: string, id: string): Promise<boolean> {
  if (!main) return true
  const c = (await firstParents(repo, main, 0, 1))[0]
  if (c && c.author === userId && trailers(c.message).get(TRAILER.firstSend) === id) return true
  const mine = (await repo.run(['log', '--first-parent', '-n1', '--format=%H', '-F', `--author=<${userId}@users.invalid>`, '--grep= changed on a computer', '--end-of-options', main])).stdout.toString('utf8').trim()
  return !mine
}


/** The trailers of a commit message (`Key: value` lines). */
export function trailers(message: string): Map<string, string> {
  const m = new Map<string, string>()
  for (const line of message.split('\n')) {
    const x = /^([A-Za-z-]+): (.*)$/.exec(line.trim())
    if (x) m.set(x[1]!, x[2]!.trim())
  }
  return m
}

/** What made a point (see the header). */
export function pointKind(parents: number, message: string): SyncPointKind {
  const k = trailers(message).get(TRAILER.kind)
  if (k === 'restore' || k === 'restart' || k === 'removed') return k
  if (parents > 1) return 'merge'
  if (/ changed on a computer$/m.test(message.split('\n')[0] ?? '')) return 'computer'
  return 'team'
}

/** A user id from a commit author (`<userId>`; 'team' is no person). */
const personId = (s: string) => (s && s !== 'team' && /^[A-Za-z0-9_.-]{1,128}$/.test(s) ? s : null)

/** The paths that wait to be removed for good (purge_due; purge-due.ts): a test, by prefix. Left out of every list
 * and of restores at once, before the nightly rewrite (rewrite.ts). */
export function purgeDue(sync: SyncService, rootId: string): (p: string) => boolean {
  return purgeTest(purgeItems(sync.ctx.db, rootId))
}

/** Names as they are now: null for an account that is gone or deleted. */
export function namesNow(sync: SyncService, ids: Iterable<string>): Map<string, string | null> {
  const list = [...new Set(ids)]
  const out = new Map<string, string | null>(list.map((id) => [id, null]))
  for (let i = 0; i < list.length; i += 200) {
    const part = list.slice(i, i + 200)
    const rows = sync.ctx.db.query(`SELECT id, name FROM users WHERE id IN (${part.map(() => '?').join(',')}) AND deleted_at IS NULL`).all(...part) as { id: string; name: string }[]
    for (const r of rows) out.set(r.id, r.name)
  }
  return out
}

interface Commit { commit: string; parents: string[]; author: string; at: number; message: string }

/** main's first-parent line from `skip`, at most `n` commits. */
async function firstParents(repo: GitRepo, head: string, skip: number, n: number): Promise<Commit[]> {
  const out = (await repo.run(['log', '--first-parent', `--skip=${skip}`, `-n${n}`, '--format=%H%x1f%P%x1f%an%x1f%ct%x1f%B%x1e', '--end-of-options', head])).stdout.toString('utf8')
  return out.split('\x1e').map((r) => r.replace(/^\n/, '')).filter(Boolean).map((r) => {
    const [commit, parents, author, at, ...msg] = r.split('\x1f')
    return { commit: commit!, parents: parents ? parents.split(' ').filter(Boolean) : [], author: author!, at: Number(at) * 1000, message: msg.join('\x1f').trim() }
  })
}

/** The parts of one first send (TRAILER.firstSend), newest first, are one point; any other commit is a point alone. */
const sameSend = (newer: Commit, older: Commit) => {
  const id = trailers(newer.message).get(TRAILER.firstSend)
  return !!id && newer.parents[0] === older.commit && older.author === newer.author && trailers(older.message).get(TRAILER.firstSend) === id
}

/** main's first-parent line from `from` as points (each a list of commits, newest first), until `want` points are
 * complete or the line ends. The last one may be cut short: the caller only counts it (`more`). */
async function pointsFrom(repo: GitRepo, from: string, want: number): Promise<Commit[][]> {
  const out: Commit[][] = []
  for (let skip = 0; ; skip += 200) {
    const batch = await firstParents(repo, from, skip, 200)
    for (const c of batch) {
      const last = out.at(-1)
      if (last && sameSend(last.at(-1)!, c)) last.push(c)
      else { if (out.length >= want) return out; out.push([c]) }
    }
    if (batch.length < 200) return out
  }
}

/** Paths changed between a commit and its first parent, with A / M / D. */
export async function pointChanges(repo: GitRepo, c: { commit: string; parents: string[] }): Promise<{ path: string; change: 'added' | 'changed' | 'deleted' }[]> {
  const from = c.parents[0] ?? '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
  const out = (await repo.run(['diff-tree', '-r', '-z', '--no-renames', '--name-status', '--no-commit-id', from, c.commit])).stdout.toString('utf8').split('\0')
  const files: { path: string; change: 'added' | 'changed' | 'deleted' }[] = []
  for (let i = 0; i + 1 < out.length; i += 2) {
    const st = out[i]!, p = out[i + 1]!
    if (!st) break
    files.push({ path: p, change: st === 'A' ? 'added' : st === 'D' ? 'deleted' : 'changed' })
  }
  return files
}

/** The restores between two points (since excluded; null: from the start), oldest first: what the app counts as
 * received code (SyncChangesList.restores). */
export async function restoresBetween(repo: GitRepo, since: string | null, head: string): Promise<{ commit: string; by: string | null; at: string; to: string }[]> {
  const range = since ? `${since}..${head}` : head
  const out = (await repo.run(['log', '--reverse', `--grep=^${TRAILER.kind}: restore$`, '--format=%H%x1f%an%x1f%ct%x1f%B%x1e', '--end-of-options', range])).stdout.toString('utf8')
  return out.split('\x1e').map((r) => r.replace(/^\n/, '')).filter(Boolean).map((r) => {
    const [commit, author, at, ...msg] = r.split('\x1f')
    const t = trailers(msg.join('\x1f'))
    return { commit: commit!, by: personId(author!), at: new Date(Number(at) * 1000).toISOString(), to: t.get(TRAILER.restoredToTime) ?? '', kind: t.get(TRAILER.kind) }
  }).filter((r) => r.kind === 'restore').map(({ kind: _k, ...r }) => r)
}

export class SyncHistoryService {
  constructor(readonly sync: SyncService) {}
  private get db() { return this.sync.ctx.db }

  /** The synced folder of `syncId` for this person, checked again: a guest is refused, the folder must be one the
   * person can read (write for a change). */
  rootOf(userId: string, syncId: string, op: 'read' | 'write'): { root: Root; user: Principal } {
    const user = this.sync.person(userId)
    const row = this.sync.rowById(syncId)
    if (!row) throw new HttpError('not_found', undefined, { params: { reason: 'no_access' } })
    const root = this.sync.where(row)
    this.sync.access(user, root.folder, op)
    // a linked subfolder past the cap or inside another one is refused at use (as every sync call)
    this.sync.withinCap(root.row)
    return { root, user }
  }

  /** The synced folders the person can read now (a guest: none). */
  folders(userId: string): SyncFolder[] {
    let user: Principal
    try { user = this.sync.person(userId) } catch { return [] }
    // (a project whose folder uses a GitHub repository shows no Version history: GitHub keeps it; server/src/sync/github.ts)
    const github = new Set((this.db.query('SELECT project_id FROM sync_github').all() as { project_id: string }[]).map((r) => r.project_id))
    const rows = this.sync.allRows().filter((r) => !r.project_id || !github.has(r.project_id))
    const out: SyncFolder[] = []
    for (const row of rows) {
      let root: Root
      try { root = this.sync.where(row); this.sync.access(user, root.folder, 'read'); this.sync.withinCap(root.row) } catch (e) {
        if (e instanceof HttpError || e instanceof Denied || e instanceof ToolError) continue
        throw e
      }
      // a chat's folder whose access the chat manages: the Files screen says so inside it
      const chat = row.kind === 'chat' && row.folder_id ? managingChat(this.db, row.folder_id) : null
      out.push({ syncId: row.id, folder: root.folder, mode: row.mode, canRestore: canWrite(this.sync.ctx.files, user, root.folder), ...(chat ? { chat } : {}) })
    }
    // GitHub-mode project folders: listed with mode 'github' (Files says so inside; no Version history)
    for (const g of new SyncGitHubService(this.sync).folders(userId)) out.push({ syncId: g.projectId, folder: g.folder, mode: 'github', canRestore: false, github: { repo: g.repo, linker: g.linker } })
    return out.sort((a, b) => (a.folder < b.folder ? -1 : 1))
  }

  /** The points, newest first (see the header). */
  async list(userId: string, syncId: string, q: { offset: number; limit: number }): Promise<SyncHistory> {
    const { root, user } = this.rootOf(userId, syncId, 'read')
    this.sync.needGit()
    this.sync.limit(`history:${userId}:${syncId}`, HISTORY_RATE.listPerMinute)
    const repo = this.sync.repo(syncId)
    const head = await repo.ref('refs/heads/main')
    // a first send in parts is one point (pointsFrom): `offset` counts points, as the screen does
    const all = head ? await pointsFrom(repo, head, q.offset + q.limit + 1) : []
    const more = all.length > q.offset + q.limit
    const groups = all.slice(q.offset, q.offset + q.limit)
    // a point's commit is its newest (a restore goes back to the folder after the whole send); its changes run from
    // the oldest part's parent
    const page = groups.map((g) => ({ ...g[0]!, parents: [...g.at(-1)!.parents.slice(0, 1), ...g[0]!.parents.slice(1)], parts: g }))
    const hide = this.hidden(root)
    // the people of each point: its author, the Changed-by list, and for a merge the authors of the other parents
    const ids: string[][] = []
    for (const c of page) {
      const set = new Set<string>()
      const a = personId(c.author); if (a) set.add(a)
      for (const p of c.parts) for (const x of (trailers(p.message).get(TRAILER.changedBy) ?? '').split(',')) { const id = personId(x.trim()); if (id) set.add(id) }
      if (c.parents.length > 1) {
        for (const p of c.parents.slice(1)) {
          const an = (await repo.run(['log', '-1', '--format=%an', '--end-of-options', p])).stdout.toString('utf8').trim()
          const id = personId(an); if (id) set.add(id)
        }
      }
      ids.push([...set])
    }
    const names = namesNow(this.sync, ids.flat())
    const points: SyncPoint[] = []
    for (const [i, c] of page.entries()) {
      const files = (await pointChanges(repo, c)).filter((f) => !hide(f.path)).length
      const kind = pointKind(c.parents.length, c.message)
      const people: SyncPerson[] = ids[i]!.map((id) => ({ id, name: names.get(id) ?? null }))
      const restoredTo = kind === 'restore' ? trailers(c.message).get(TRAILER.restoredToTime) : undefined
      // a computer's send with no point before it, or the parts of a computer's first send: the folder's first send
      const first = kind === 'computer' && (c.parents.length === 0 || trailers(c.message).has(TRAILER.firstSend))
      points.push({ commit: c.commit, kind, people, files, at: new Date(c.at).toISOString(), ...(restoredTo ? { restoredTo } : {}), ...(first ? { first: true as const } : {}) })
    }
    const bytes = repo.bytes()
    // content deleted for good left this history (rewrite.ts): the dialog says so in one line
    const removedAt = (this.db.query(`SELECT purged_at FROM ${tablesOf(this.db, syncId).roots} WHERE id = ?`).get(syncId) as { purged_at: string | null } | null)?.purged_at ?? null
    return { syncId, folder: root.folder, mode: 'trina', canRestore: canWrite(this.sync.ctx.files, user, root.folder), bytes, maxBytes: SYNC_REPO_MAX, points, more, ...(removedAt ? { removedAt } : {}) }
  }

  /** The file names of one point of main's line (another commit is not found). */
  async point(userId: string, syncId: string, commit: string): Promise<SyncPointFiles> {
    const { root } = this.rootOf(userId, syncId, 'read')
    this.sync.needGit()
    this.sync.limit(`history:${userId}:${syncId}`, HISTORY_RATE.listPerMinute)
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new HttpError('not_found')
    const repo = this.sync.repo(syncId)
    const c = await this.onMain(repo, this.sync.mapCommit(syncId, commit))
    if (!c) throw new HttpError('not_found')
    const hide = this.hidden(root)
    // a first send in parts: the files of every part (the list shows them as one point)
    const parts = trailers(c.message).has(TRAILER.firstSend) ? (await pointsFrom(repo, c.commit, 1))[0]! : [c]
    return { files: (await pointChanges(repo, { commit: c.commit, parents: parts.at(-1)!.parents.slice(0, 1) })).filter((f) => !hide(f.path)) }
  }

  /** A commit of main's first-parent line, or null (a pending ref, another repo's id, a gone point). */
  async onMain(repo: GitRepo, commit: string): Promise<Commit | null> {
    const head = await repo.ref('refs/heads/main')
    if (!head || !(await repo.hasCommit(commit))) return null
    const line = (await repo.run(['rev-list', '--first-parent', '--end-of-options', head])).stdout.toString('utf8').split('\n')
    if (!line.includes(commit)) return null
    return (await firstParents(repo, commit, 0, 1))[0] ?? null
  }

  /** Paths never shown: under a limited subfolder, or waiting to be removed for good. */
  hidden(root: Root): (p: string) => boolean {
    const purge = purgeDue(this.sync, root.row.id)
    return (p) => isUnderAny(p, root.limited) || purge(p)
  }
}
