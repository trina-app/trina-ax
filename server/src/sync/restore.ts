// Restore a whole synced folder to a point, and "Start the history again" (plan "Whole-project history and restore
// (web)" and "Size cap", PR 3; docs/decisions/20261203-folder-history.md). Routes: server/src/routes/sync-history.ts.
//
// Restore, under the folder's lock (the project's queue, as every sync call):
//   1. the team folder's own changes first become a point (so nothing unrecorded is lost, and the restore can be
//      restored back);
//   2. every open sync_pending row of the folder is closed: each waiting file of that computer's commit is kept as a
//      conflict copy next to the file, the refs are deleted (closePending; the rows and refs of the merge, pending.ts);
//   3. the point's tree, without the paths that wait to be removed for good; the limited subfolders and those paths
//      stay as main has them; validTree;
//   4. only files the repo keeps change: a file the point has is written back, a file main has and the point has not
//      goes to the team trash, unless it changed after step 1 (the Files screen does not take the lock): an edit wins
//      over the delete, as in a send (service.ts deleteOne), and the file is listed in `skipped`. Media, large files and excluded names are not in the repo and stay as they are ("Videos
//      and pictures stay as they are"). A path that is a large file or a folder now is left as it is (skipped);
//   5. journal first, then each write through TeamFiles as the person (each replaced file keeps its version; text:
//      save() with the team file's sha256; bytes: writeIfUnchanged()), then one new commit authored by the person
//      with the trailer `Sync-kind: restore` (the screen says "Dion restored the folder to today 14:02"). main moves by
//      compare-and-swap. The restore is authoritative for deletes: a computer still on an older point gets
//      needsCombine for a removed file, never the file back.
// Start the history again: the folder now becomes the only point (no parents, `Sync-kind: restart`); the pending refs
// and every earlier point are removed and the repo is packed again, so its size goes down. Old main maps to the new
// point in sync_idmap, so a computer that was up to date does not need a combine.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import type { SyncRestarted, SyncRestored } from '@mycel/shared/api'
import { teamDefaultLocale, teamTimeZone } from '../admin/settings'
import { audit } from '../admin/audit'
import { publishChatChanged } from '../chat/runtime'
import { conflictCopyName } from '../files/store'
import { closeRow, openPendingRows } from './pending'
import { HttpError } from '../http/errors'
import { Denied, ToolError } from '../policy/errors'
import { hashFile, sameFile } from '../team-files/place'
import { savableAsText } from '../team-files/service'
import { closeJournal, openJournal, type JournalWrite } from './journal'
import { HISTORY_RATE, pointChanges, purgeDue, TRAILER, type SyncHistoryService } from './history'
import { assertSyncRoom, lstatOrNull, type Root, type SyncService } from './service'
import { frameFolders, inRepo } from './state'
import { isUnderAny, type GitRepo, type TreeEntry } from './tree'
import { purgeItems, purgeOids } from './purge-due'

/** Test seams: after the journal row, before the writes; after a delete's hash, before its second lstat. */
export const restoreHooks: { afterJournal?: () => void | Promise<void>; afterHash?: (path: string) => void } = {}

const who = (userId: string) => ({ name: userId, email: `${userId}@users.invalid` })
const sha256 = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex')
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
function utf8(b: Uint8Array): string | null {
  if (b.includes(0)) return null
  try { return UTF8.decode(b) } catch { return null }
}
const sorted = (m: Map<string, TreeEntry>) => [...m.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
const notFound = (): never => { throw new HttpError('not_found') }

/** Write bytes as a team file through TeamFiles as `userId` (text with save(), else writeIfUnchanged()). */
async function writeTeamFile(sync: SyncService, userId: string, rel: string, bytes: Buffer, baseSha: string | null): Promise<{ conflict: boolean; path: string }> {
  const by = { turnId: null, tool: 'sync' }
  const text = savableAsText(rel) ? utf8(bytes) : null
  if (text !== null) return sync.files.save(userId, rel, text, baseSha, by)
  const tmp = path.join(sync.ctx.config.dataDir, 'sync', 'tmp')
  fs.mkdirSync(tmp, { recursive: true, mode: 0o700 })
  const file = path.join(tmp, crypto.randomUUID())
  fs.writeFileSync(file, bytes, { mode: 0o600 })
  try { return await sync.files.writeIfUnchanged(userId, rel, { file, sha256: sha256(bytes) }, baseSha, by) } finally { fs.rmSync(file, { force: true }) }
}

/** A refusal of TeamFiles for one file (a folder in its place, no access): that file is left out, the rest goes on. */
const fileRefusal = (e: unknown) => e instanceof Denied || e instanceof ToolError || e instanceof HttpError

/**
 * Close every open sync_pending row of a folder: each waiting file of the computer's commit is kept as a conflict copy
 * ("index (Conflict copy - Raka 2026-12-02 14.05).html") next to the file, written as `actorId`; the ref is deleted and
 * the row gets done_at. Call under the folder's lock. Returns the number of rows closed.
 */
export async function closePending(sync: SyncService, root: Root, repo: GitRepo, actorId: string, hide: (p: string) => boolean): Promise<number> {
  const rows = openPendingRows(sync.ctx, root.row.id)
  const locale = teamDefaultLocale(sync.ctx.db), tz = teamTimeZone(sync.ctx.db)
  for (const r of rows) {
    const commit = r.ref.startsWith('refs/pending/') ? await repo.ref(r.ref) : null
    if (commit) {
      let paths: string[] = []
      try { paths = (JSON.parse(r.conflicts_json) as unknown[]).map((x) => (typeof x === 'string' ? x : (x as { path?: string })?.path)).filter((x): x is string => typeof x === 'string') } catch { /* none listed */ }
      if (!paths.length) paths = (await pointChanges(repo, { commit, parents: (await repo.run(['log', '-1', '--format=%P', '--end-of-options', commit])).stdout.toString('utf8').trim().split(' ').filter(Boolean) })).filter((f) => f.change !== 'deleted').map((f) => f.path)
      const entries = await sync.entriesOf(repo, commit)
      const person = r.user_id ? (sync.ctx.db.query('SELECT name FROM users WHERE id = ?').get(r.user_id) as { name: string } | null)?.name ?? 'unknown' : 'unknown'
      for (const p of paths) {
        const e = entries.get(p)
        if (!e || hide(p)) continue
        const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : ''
        const copy = dir + conflictCopyName(p.slice(dir.length), person, new Date(), locale, tz)
        try { await writeTeamFile(sync, actorId, `${root.folder}/${copy}`, await repo.blob(e.oid), null) } catch (err) { if (!fileRefusal(err)) throw err }
      }
    }
    // the refs (refs/pending/<id> and the merge's refs/pending-markers/<id>) are deleted, then done_at is set
    await closeRow(sync.ctx, repo, r)
  }
  return rows.length
}

/** Delete every refs/pending/* and refs/pending-markers/* ref (none of them is waiting after closePending). */
async function dropPendingRefs(repo: GitRepo): Promise<void> {
  const refs = (await repo.run(['for-each-ref', '--format=%(refname)', 'refs/pending/', 'refs/pending-markers/'])).stdout.toString('utf8').split('\n').filter(Boolean)
  for (const r of refs) await repo.run(['update-ref', '-d', r])
}

export class SyncRestoreService {
  constructor(readonly sync: SyncService, readonly history: SyncHistoryService) {}

  async restore(userId: string, syncId: string, asked: string): Promise<SyncRestored> {
    const { root } = this.history.rootOf(userId, syncId, 'write')
    // an id the screen held from before a history rewrite: the point's id now (sync_idmap)
    const commit = this.sync.mapCommit(syncId, asked)
    this.sync.needGit()
    this.sync.limit(`restore:${userId}:${syncId}`, HISTORY_RATE.restorePerMinute)
    const repo = this.sync.repo(syncId)
    return this.sync.locked(root, async () => {
      await repo.init()
      // 1. the team folder's own changes first
      const team = await this.sync.teamCommit(root, repo, userId)
      const main = team.head
      const point = await this.history.onMain(repo, commit)
      if (!main || !point) notFound()
      // 2. computers' changes that wait to be combined: kept as conflict copies
      const hide = this.history.hidden(root)
      const closed = await closePending(this.sync, root, repo, userId, hide)
      // 3. the target tree
      const purge = purgeDue(this.sync, root.row.id)
      const keepAsMain = (p: string) => isUnderAny(p, root.limited) || purge(p)
      // bytes deleted for good never come back, at any path (a renamed copy), unless main holds them there now
      const gone = purgeOids(purgeItems(this.sync.ctx.db, root.row.id))
      const target = new Map<string, TreeEntry>()
      for (const [p, e] of await this.sync.entriesOf(repo, commit)) if (!keepAsMain(p) && (!gone.has(e.oid) || team.entries.get(p)?.oid === e.oid)) target.set(p, e)
      for (const [p, e] of team.entries) if (keepAsMain(p)) target.set(p, e)
      // a path that is out of the repo now (a large file, a picture of a frames folder) is left as it is
      const frames = frameFolders(team.state.files)
      const skipped: string[] = []
      for (const p of [...target.keys()]) {
        const f = team.state.files.get(p)
        if (f && !inRepo(p, f, frames) && !team.entries.has(p)) { target.delete(p); skipped.push(p) }
      }
      const tree = await repo.buildTree(sorted(target))
      const v = await repo.validTree(tree, [])
      if (!v.ok) {
        audit(this.sync.ctx.db, { actor: userId, action: 'sync.refused', target: syncId, detail: { step: 'restore', reason: v.reason } })
        throw new HttpError('validation', undefined, { params: { reason: 'bad_path' } })
      }
      if (tree === await repo.treeOf(main!)) return { head: main!, written: 0, removed: 0, skipped, closed }
      // 4. the writes: changed or new files of the point, and main's files the point has not
      const writes = [...target.values()].filter((e) => team.entries.get(e.path)?.oid !== e.oid)
      const deletes = [...team.entries.keys()].filter((p) => !target.has(p))
      const bytes = new Map<string, Buffer>()
      for (const e of writes) bytes.set(e.path, await repo.blob(e.oid))
      assertSyncRoom([...bytes.values()].reduce((n, b) => n + b.length, 0))
      const when = new Date(point!.at).toISOString()
      const message = `Folder restored to an earlier point\n\n${TRAILER.kind}: restore\n${TRAILER.restoredTo}: ${commit}\n${TRAILER.restoredToTime}: ${when}`
      const intended = await repo.commit(tree, [main!], who(userId), message)
      // 5. journal first, then the writes as the person
      const plan: JournalWrite[] = [...writes.map((e) => ({ path: e.path, sha256: sha256(bytes.get(e.path)!) })), ...deletes.map((p) => ({ path: p, sha256: null }))]
      const journalId = openJournal(this.sync.ctx.db, { rootId: root.row.id, kind: 'restore', from: main, intended, writes: plan })
      await restoreHooks.afterJournal?.()
      const rel = (p: string) => `${root.folder}/${p}`
      const failed = new Set<string>()
      let written = 0, removed = 0
      for (const e of writes) {
        try {
          const res = await writeTeamFile(this.sync, userId, rel(e.path), bytes.get(e.path)!, team.state.files.get(e.path)?.sha256 ?? null)
          // changed by someone meanwhile (the Files screen does not take this lock): their file stays, the point's
          // version is a conflict copy next to it
          if (res.conflict) failed.add(e.path)
          else written++
        } catch (err) { if (!fileRefusal(err)) throw err; failed.add(e.path); skipped.push(e.path) }
      }
      for (const p of deletes) {
        // based on main's file (the team file after step 1). The file hashed is the file removed: an lstat before the
        // (yielding) hash and again, in the same synchronous step as the remove, after it. Gone = nothing to remove; a
        // change meanwhile, a folder, a link or a read error = left as it is (service.ts deleteOne)
        const keep = () => { failed.add(p); skipped.push(p) }
        const based = team.state.files.get(p)?.sha256 ?? null
        const abs = path.join(this.sync.teamRoot, root.folder, p)
        const before = lstatOrNull(abs)
        if (before === 'gone') continue
        if (based === null || !before?.isFile()) { keep(); continue }
        const now = await hashFile(abs).catch(() => null)
        restoreHooks.afterHash?.(p)
        const after = lstatOrNull(abs)
        if (after === 'gone') continue
        if (now !== based || !after?.isFile() || !sameFile(before, after) || before.ctimeMs !== after.ctimeMs) { keep(); continue }
        try { this.sync.files.remove(userId, rel(p), null); removed++ } catch (err) { if (!fileRefusal(err)) throw err; keep() }
      }
      // a file that could not be written keeps main's entry; the commit says what the folder holds
      let next = intended
      if (failed.size) {
        const actual = new Map(target)
        for (const p of failed) { const m = team.entries.get(p); if (m) actual.set(p, m); else actual.delete(p) }
        next = await repo.commit(await repo.buildTree(sorted(actual)), [main!], who(userId), message)
      }
      if (!(await repo.casRef('refs/heads/main', next, main))) throw new HttpError('conflict')
      closeJournal(this.sync.ctx.db, journalId, 'done')
      await this.sync.main(root, repo)
      this.sync.ctx.db.query(`UPDATE ${root.t.roots} SET bytes = ? WHERE id = ?`).run(repo.bytes(), root.row.id)
      audit(this.sync.ctx.db, { actor: userId, action: 'sync.restore', target: syncId, detail: { written, removed, skipped: skipped.length, closed } })
      // a chat's synced folder: one line in that chat, "{name} restored the folder to {time}" (chat/people-share.ts
      // folderEventsOf; shown to whoever can open the folder). A project's folder has no one chat to say it in
      if (root.row.kind === 'chat' && root.row.chat_id && root.row.folder_id) {
        try {
          this.sync.ctx.db.query('INSERT INTO chat_folder_events (chat_id, at, actor_id, kind, folder_id, detail) VALUES (?, ?, ?, ?, ?, ?)').run(root.row.chat_id, new Date().toISOString(), userId, 'restored', root.row.folder_id, when)
          // its open windows read the chat's lines again
          publishChatChanged(this.sync.ctx, userId, root.row.chat_id)
        } catch (e) { this.sync.ctx.log.warn('the restore line of a chat\'s synced folder was not written', { err: String((e as Error)?.message ?? e) }) }
      }
      return { head: next, written, removed, skipped, closed }
    })
  }

  async restart(userId: string, syncId: string): Promise<SyncRestarted> {
    const { root } = this.history.rootOf(userId, syncId, 'write')
    this.sync.needGit()
    this.sync.limit(`restore:${userId}:${syncId}`, HISTORY_RATE.restorePerMinute)
    const repo = this.sync.repo(syncId)
    return this.sync.locked(root, async () => {
      await repo.init()
      // the way out of a full history: a team change that cannot be recorded now (full) is recorded at the next call
      const team = await this.sync.teamCommit(root, repo, userId, { stale: true })
      const main = team.head
      const closed = await closePending(this.sync, root, repo, userId, this.history.hidden(root))
      await dropPendingRefs(repo)
      if (!main) return { head: null, bytes: repo.bytes() }
      const head = await repo.commit(await repo.treeOf(main), [], who(userId), `History started again\n\n${TRAILER.kind}: restart`)
      if (!(await repo.casRef('refs/heads/main', head, main))) throw new HttpError('conflict')
      // a computer that was up to date keeps its base; ids that pointed at old points now point at nothing
      this.sync.ctx.db.query(`DELETE FROM ${root.t.idmap} WHERE root_id = ?`).run(root.row.id)
      this.sync.ctx.db.query(`INSERT INTO ${root.t.idmap} (root_id, old_commit, new_commit) VALUES (?, ?, ?)`).run(root.row.id, main, head)
      // the earlier points leave the disk now (a bare repo keeps no reflog)
      await repo.run(['gc', '--prune=now', '--quiet'], { timeoutMs: 10 * 60_000 })
      await this.sync.main(root, repo)
      const bytes = repo.bytes()
      this.sync.ctx.db.query(`UPDATE ${root.t.roots} SET bytes = ? WHERE id = ?`).run(bytes, root.row.id)
      audit(this.sync.ctx.db, { actor: userId, action: 'sync.reroot', target: syncId, detail: { reason: 'restart', closed } })
      return { head, bytes }
    })
  }
}
