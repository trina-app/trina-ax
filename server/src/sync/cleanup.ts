// Folder sync clean-up (no other sync or team-files module imported: the project delete and the trash purge call it). A
// synced folder's hidden repo (<team>/.system/git/<id>.git) and its state cache (data/sync/state/<id>.json) go with its
// sync_roots row.
import fs from 'node:fs'
import path from 'node:path'
import { PRODUCT } from '@mycel/shared'
import type { AppContext } from '../context'
import { hasChatTables } from './tables'

/** The repo and state cache of a synced folder (its row is gone or going). */
export function dropSyncFiles(ctx: AppContext, id: string) {
  // with what a history swap may have left next to it (rewrite.ts)
  for (const n of [`${id}.git`, `${id}.git.new`, `${id}.git.old`]) fs.rmSync(path.join(ctx.files.fx.root, PRODUCT.systemDir, 'git', n), { recursive: true, force: true })
  fs.rmSync(path.join(ctx.config.dataDir, 'sync', 'state', `${id}.json`), { force: true })
  markMissing(ctx, id, false)
}

/** How long a linked subfolder may be missing from the disk before it is dropped (tests shorten it). */
export const cleanupLimits = { missingGraceMs: 7 * 24 * 3600_000 }

// ---------------- missing from the disk: first seen (data/sync/missing.json, id -> ISO time) ----------------
const missingFile = (ctx: AppContext) => path.join(ctx.config.dataDir, 'sync', 'missing.json')
// read once per file, then kept in memory and written through
const missingCache = new Map<string, Record<string, string>>()
function readMissing(ctx: AppContext): Record<string, string> {
  const f = missingFile(ctx)
  let m = missingCache.get(f)
  if (!m) {
    try { const v = JSON.parse(fs.readFileSync(f, 'utf8')); m = v && typeof v === 'object' ? v as Record<string, string> : {} } catch { m = {} }
    missingCache.set(f, m)
  }
  return m
}
/** Mark (first time seen missing) or clear a linked subfolder's missing mark. */
export function markMissing(ctx: AppContext, id: string, missing: boolean): void {
  const m = readMissing(ctx)
  if (missing ? id in m : !(id in m)) return
  if (missing) m[id] = new Date().toISOString(); else delete m[id]
  // a mark that cannot be written only delays a clean-up: never a failed sync call
  try {
    fs.mkdirSync(path.dirname(missingFile(ctx)), { recursive: true, mode: 0o700 })
    fs.writeFileSync(missingFile(ctx) + '.tmp', JSON.stringify(m), { mode: 0o600 })
    fs.renameSync(missingFile(ctx) + '.tmp', missingFile(ctx))
  } catch (e) { ctx.log.warn('folder sync: the missing-folder marks could not be saved', { err: e }) }
}

/** Repos and state caches with no sync_roots row (a deleted project's: the rows go by cascade; or from an older build).
 * At start-up and after a project is deleted. */
export function sweepSyncOrphans(ctx: AppContext): number {
  const known = new Set((ctx.db.query('SELECT id FROM sync_roots').all() as { id: string }[]).map((r) => r.id))
  // and the chats' synced folders (705)
  if (hasChatTables(ctx.db)) for (const r of ctx.db.query('SELECT id FROM sync_chat_roots').all() as { id: string }[]) known.add(r.id)
  const ids = new Set<string>()
  const list = (dir: string, re: RegExp) => { try { for (const n of fs.readdirSync(dir)) { const m = re.exec(n); if (m && !known.has(m[1]!)) ids.add(m[1]!) } } catch { /* none yet */ } }
  list(path.join(ctx.files.fx.root, PRODUCT.systemDir, 'git'), /^([0-9a-zA-Z-]{8,64})\.git$/)
  list(path.join(ctx.config.dataDir, 'sync', 'state'), /^([0-9a-zA-Z-]{8,64})\.json$/)
  for (const id of ids) dropSyncFiles(ctx, id)
  return ids.size
}

/** Linked subfolders gone for good: purged (no folders row), moved out of their project (not into the trash: a
 * restore brings that back), or missing from the disk longer than cleanupLimits.missingGraceMs (a rename outside the
 * app or a mount that is not there comes back within it). `purgedOnly`: only the purged ones (the lock-free callers). */
export function deadSyncRoots(ctx: AppContext, projectId?: string, o: { purgedOnly?: boolean } = {}): string[] {
  const rows = ctx.db.query(`SELECT s.id, f.path, p.folder_path FROM sync_roots s LEFT JOIN folders f ON f.id = s.folder_id JOIN projects p ON p.id = s.project_id WHERE s.kind = 'folder'${projectId ? ' AND s.project_id = ?' : ''}`).all(...(projectId ? [projectId] : [])) as { id: string; path: string | null; folder_path: string }[]
  const missing = readMissing(ctx)
  // expired only while it is still missing: a folder in its project and not on the disk now (one in the trash, or back
  // on the disk, is not; a stale mark is cleared)
  const expired = (r: { id: string; path: string | null; folder_path: string }) => {
    // missing: in its project, not on the disk, while the project folder itself is (a whole mount away is not)
    const away = !!r.path && r.path.startsWith(r.folder_path + '/') && !isDir(path.join(ctx.files.fx.root, r.path)) && isDir(path.join(ctx.files.fx.root, r.folder_path))
    // first seen missing here: marked now (the grace starts)
    if (!missing[r.id]) { if (away) markMissing(ctx, r.id, true); return false }
    if (!away) { markMissing(ctx, r.id, false); return false }
    return Date.now() - Date.parse(missing[r.id]!) >= cleanupLimits.missingGraceMs
  }
  return rows.filter((r) => r.path === null || (!o.purgedOnly && ((!r.path.startsWith(r.folder_path + '/') && r.path.split('/')[0] !== PRODUCT.systemDir) || expired(r)))).map((r) => r.id)
}

/** Drop them (`only`: just these ids): the row (the cascade takes its journal, pending and id map rows), the repo and
 * the state cache. Callers hold the project's lock, or drop only purged ones (`purgedOnly`: start-up, a project delete;
 * the folder is gone, so every call on it is refused). A folder moved out of its project, or missing past its grace,
 * is not dropped without the lock: a send may be running on it (batch 20261204a review of #1036). */
export function dropDeadSyncRoots(ctx: AppContext, projectId?: string, o: { purgedOnly?: boolean; only?: readonly string[] } = {}): number {
  const ids = deadSyncRoots(ctx, projectId, o).filter((id) => !o.only || o.only.includes(id))
  for (const id of ids) { ctx.db.query('DELETE FROM sync_roots WHERE id = ?').run(id); dropSyncFiles(ctx, id) }
  // a chat's synced folder purged for good (its folders row gone: emptied from the trash), with no project to scope by
  // (every call on it is refused: its folder is gone)
  const chats = projectId ? [] : deadChatRoots(ctx).filter((id) => !o.only || o.only.includes(id))
  for (const id of chats) { ctx.db.query('DELETE FROM sync_chat_roots WHERE id = ?').run(id); dropSyncFiles(ctx, id) }
  return ids.length + chats.length
}

/** Chats' synced folders whose folders row is gone (purged from the trash). A folder in the trash keeps its row (a
 * restore brings it back), and so does one whose chat is gone (the folder stays with the team). */
export function deadChatRoots(ctx: AppContext, folderIds?: readonly string[]): string[] {
  if (!hasChatTables(ctx.db)) return []
  const rows = ctx.db.query('SELECT s.id, s.folder_id FROM sync_chat_roots s LEFT JOIN folders f ON f.id = s.folder_id WHERE f.id IS NULL').all() as { id: string; folder_id: string }[]
  return rows.filter((r) => !folderIds || folderIds.includes(r.folder_id)).map((r) => r.id)
}

/** After a purge removed folders rows: the linked subfolders among them are dropped, each under its project's lock
 * (the project's queue, devenv/track.ts; imported when needed, as it imports the team files). */
export function dropPurgedSyncRoots(ctx: AppContext, folderIds: readonly string[]): void {
  if (!folderIds.length) return
  // a chat's synced folder purged: its row, repo and state go (its folder is gone, every call on it is refused)
  for (const id of deadChatRoots(ctx, folderIds)) { ctx.db.query('DELETE FROM sync_chat_roots WHERE id = ?').run(id); dropSyncFiles(ctx, id) }
  const rows = ctx.db.query(`SELECT s.id, s.project_id, p.folder_path FROM sync_roots s JOIN projects p ON p.id = s.project_id WHERE s.folder_id IN (${folderIds.map(() => '?').join(',')})`).all(...folderIds) as { id: string; project_id: string; folder_path: string }[]
  if (!rows.length) return
  void import('../devenv/track').then(({ inProjectQueue }) => Promise.all(rows.map((r) =>
    inProjectQueue(ctx, { id: r.project_id, folderPath: r.folder_path }, async () => { dropDeadSyncRoots(ctx, r.project_id, { purgedOnly: true, only: [r.id] }) }),
  ))).catch((e) => ctx.log.warn('folder sync: clean-up after a purge failed', { err: e }))
}

const isDir = (abs: string) => { try { return fs.statSync(abs).isDirectory() } catch { return false } }

/** The full rule (moved out, missing past the grace, purged) for every project with linked subfolders (or the given
 * ones), each under its project's lock: at start-up, once a day (routes/sync.ts) and after a project delete, so a
 * project with no further link does not keep dead repos. */
export function dropDeadSyncRootsLocked(ctx: AppContext, projectIds?: readonly string[]): Promise<void> {
  let rows: { id: string; folder_path: string }[]
  // never a throw (a timer, or after a project delete that already succeeded)
  try { rows = ctx.db.query("SELECT DISTINCT p.id, p.folder_path FROM sync_roots s JOIN projects p ON p.id = s.project_id WHERE s.kind = 'folder'").all() as { id: string; folder_path: string }[] } catch (e) {
    ctx.log.warn('folder sync: clean-up of dead synced folders failed', { err: e })
    return Promise.resolve()
  }
  const todo = rows.filter((r) => !projectIds || projectIds.includes(r.id))
  if (!todo.length) return Promise.resolve()
  return import('../devenv/track').then(({ inProjectQueue }) => Promise.all(todo.map((r) =>
    inProjectQueue(ctx, { id: r.id, folderPath: r.folder_path }, async () => { dropDeadSyncRoots(ctx, r.id) }),
  ))).then(() => undefined).catch((e) => ctx.log.warn('folder sync: clean-up of dead synced folders failed', { err: e }))
}

/** Drop these synced folders (row, repo, state cache), each under its project's lock: a deleted account's personal
 * folder that was removed (its content is gone for good, so is its history). Never throws. */
export function dropSyncRootsLocked(ctx: AppContext, ids: readonly string[]): Promise<void> {
  if (!ids.length) return Promise.resolve()
  let rows: { id: string; project_id: string; folder_path: string }[]
  try { rows = ctx.db.query(`SELECT s.id, s.project_id, p.folder_path FROM sync_roots s JOIN projects p ON p.id = s.project_id WHERE s.id IN (${ids.map(() => '?').join(',')})`).all(...ids) as typeof rows } catch (e) {
    ctx.log.warn('folder sync: dropping the synced folders of a deleted account failed', { err: e })
    return Promise.resolve()
  }
  return import('../devenv/track').then(({ inProjectQueue }) => Promise.all(rows.map((r) =>
    inProjectQueue(ctx, { id: r.project_id, folderPath: r.folder_path }, async () => { ctx.db.query('DELETE FROM sync_roots WHERE id = ?').run(r.id); dropSyncFiles(ctx, r.id) }),
  ))).then(() => undefined).catch((e) => ctx.log.warn('folder sync: dropping the synced folders of a deleted account failed', { err: e }))
}
