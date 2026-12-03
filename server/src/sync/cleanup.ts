// Folder sync clean-up (no other sync module imported: the project delete calls it). A synced folder's hidden repo
// (<team>/.system/git/<id>.git) and its state cache (data/sync/state/<id>.json) go with its sync_roots row.
import fs from 'node:fs'
import path from 'node:path'
import { PRODUCT } from '@mycel/shared'
import type { AppContext } from '../context'
import { componentC } from '../team-files/component'

/** The repo and state cache of a synced folder (its row is gone or going). */
export function dropSyncFiles(ctx: AppContext, id: string) {
  fs.rmSync(path.join(componentC(ctx).files.root, PRODUCT.systemDir, 'git', `${id}.git`), { recursive: true, force: true })
  fs.rmSync(path.join(ctx.config.dataDir, 'sync', 'state', `${id}.json`), { force: true })
}

/** Repos and state caches with no sync_roots row (a deleted project's: the rows go by cascade; or from an older build).
 * At start-up and after a project is deleted. */
export function sweepSyncOrphans(ctx: AppContext): number {
  const known = new Set((ctx.db.query('SELECT id FROM sync_roots').all() as { id: string }[]).map((r) => r.id))
  const ids = new Set<string>()
  const list = (dir: string, re: RegExp) => { try { for (const n of fs.readdirSync(dir)) { const m = re.exec(n); if (m && !known.has(m[1]!)) ids.add(m[1]!) } } catch { /* none yet */ } }
  list(path.join(componentC(ctx).files.root, PRODUCT.systemDir, 'git'), /^([0-9a-zA-Z-]{8,64})\.git$/)
  list(path.join(ctx.config.dataDir, 'sync', 'state'), /^([0-9a-zA-Z-]{8,64})\.json$/)
  for (const id of ids) dropSyncFiles(ctx, id)
  return ids.size
}
