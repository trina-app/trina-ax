// Folder sync clean-up (no other sync or team-files module imported: the project delete and the trash purge call it). A
// synced folder's hidden repo (<team>/.system/git/<id>.git) and its state cache (data/sync/state/<id>.json) go with its
// sync_roots row.
import fs from 'node:fs'
import path from 'node:path'
import { PRODUCT } from '@mycel/shared'
import type { AppContext } from '../context'

/** The repo and state cache of a synced folder (its row is gone or going). */
export function dropSyncFiles(ctx: AppContext, id: string) {
  fs.rmSync(path.join(ctx.files.fx.root, PRODUCT.systemDir, 'git', `${id}.git`), { recursive: true, force: true })
  fs.rmSync(path.join(ctx.config.dataDir, 'sync', 'state', `${id}.json`), { force: true })
}

/** Repos and state caches with no sync_roots row (a deleted project's: the rows go by cascade; or from an older build).
 * At start-up and after a project is deleted. */
export function sweepSyncOrphans(ctx: AppContext): number {
  // (only purged ones: a folder moved out of its project is dropped under that project's lock, sync/service.ts dropDead)
  dropDeadSyncRoots(ctx, undefined, { purgedOnly: true })
  const known = new Set((ctx.db.query('SELECT id FROM sync_roots').all() as { id: string }[]).map((r) => r.id))
  const ids = new Set<string>()
  const list = (dir: string, re: RegExp) => { try { for (const n of fs.readdirSync(dir)) { const m = re.exec(n); if (m && !known.has(m[1]!)) ids.add(m[1]!) } } catch { /* none yet */ } }
  list(path.join(ctx.files.fx.root, PRODUCT.systemDir, 'git'), /^([0-9a-zA-Z-]{8,64})\.git$/)
  list(path.join(ctx.config.dataDir, 'sync', 'state'), /^([0-9a-zA-Z-]{8,64})\.json$/)
  for (const id of ids) dropSyncFiles(ctx, id)
  return ids.size
}

/** Linked subfolders gone for good: purged (no folders row) or moved out of their project (not into the trash: a
 * restore brings that back). One missing from the disk is not: it may come back (a rename outside the app, a mount). */
export function deadSyncRoots(ctx: AppContext, projectId?: string, o: { purgedOnly?: boolean } = {}): string[] {
  const rows = ctx.db.query(`SELECT s.id, f.path, p.folder_path FROM sync_roots s LEFT JOIN folders f ON f.id = s.folder_id JOIN projects p ON p.id = s.project_id WHERE s.kind = 'folder'${projectId ? ' AND s.project_id = ?' : ''}`).all(...(projectId ? [projectId] : [])) as { id: string; path: string | null; folder_path: string }[]
  return rows.filter((r) => r.path === null || (!o.purgedOnly && !r.path.startsWith(r.folder_path + '/') && r.path.split('/')[0] !== PRODUCT.systemDir)).map((r) => r.id)
}

/** Drop them: the row (the cascade takes its journal, pending and id map rows), the repo and the state cache. Callers
 * hold the project's lock, or drop only purged ones (`purgedOnly`: start-up, a trash purge, a project delete; the folder
 * is gone, so every call on it is refused). A folder moved out of its project, without the lock, is not dropped there:
 * a send may be running on it (batch 20261204a review of #1036). */
export function dropDeadSyncRoots(ctx: AppContext, projectId?: string, o: { purgedOnly?: boolean } = {}): number {
  const ids = deadSyncRoots(ctx, projectId, o)
  for (const id of ids) { ctx.db.query('DELETE FROM sync_roots WHERE id = ?').run(id); dropSyncFiles(ctx, id) }
  return ids.length
}
