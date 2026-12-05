// What waits to leave a synced folder's history (docs/decisions/20261205-folder-sync-purge.md; plan "Purge"). Database
// only, no git and no other sync module: the team files' purge, the folder access writer and the account deletion call
// it inside their own work. The rewrite itself runs at night under the repo's lock (./rewrite.ts).
//
// sync_roots.purge_due is a JSON list of items `{ path, why, at, failed? }`; `path` is relative to the synced folder
// ('' is the whole folder) and covers that path and everything below it:
//   - deleted: deleted for good (the trash purge, the trash's expiry). The rewrite drops every entry at or under the
//     path whose bytes are not what main has there now (a file made again at the same path stays);
//   - limited: a folder inside became limited. While it is still limited every entry under it leaves the history,
//     main's too (the sync leaves limited folders out anyway); limited no more by the night: as `deleted`;
//   - account: the synced folder is a deleted account's personal folder (moved to the owner's archive): the history
//     starts again from main's files.
// From the moment an item is set, the history list, the file names of a point, restores and receives leave its paths
// out (history.ts hidden, restore.ts, service.ts changes).
import type { Database } from 'bun:sqlite'
import { PRODUCT } from '@mycel/shared'

export type PurgeWhy = 'deleted' | 'limited' | 'account'
export interface PurgeItem { path: string; why: PurgeWhy; at: string; failed?: number }

const WHYS: readonly PurgeWhy[] = ['deleted', 'limited', 'account']
/** At most this many items per synced folder; past it the whole folder is one item (the history starts again). */
export const PURGE_ITEMS_MAX = 2000

/** The items of a purge_due value (unreadable or older shapes: none of them, or bare paths as `deleted`). */
export function parsePurge(raw: string | null | undefined): PurgeItem[] {
  if (!raw) return []
  let list: unknown
  try { list = JSON.parse(raw) } catch { return [] }
  if (!Array.isArray(list)) return []
  const out: PurgeItem[] = []
  for (const x of list) {
    if (typeof x === 'string') { out.push({ path: x, why: 'deleted', at: '' }); continue }
    const o = x as Partial<PurgeItem> | null
    if (!o || typeof o.path !== 'string') continue
    const why = WHYS.includes(o.why as PurgeWhy) ? o.why as PurgeWhy : 'deleted'
    out.push({ path: o.path, why, at: typeof o.at === 'string' ? o.at : '', ...(typeof o.failed === 'number' ? { failed: o.failed } : {}) })
  }
  return out
}

export function purgeItems(db: Database, rootId: string): PurgeItem[] {
  const row = db.query('SELECT purge_due FROM sync_roots WHERE id = ?').get(rootId) as { purge_due: string | null } | null
  return parsePurge(row?.purge_due)
}

/** Is `p` at or under the item's path ('' covers everything)? */
export const underItem = (p: string, item: Pick<PurgeItem, 'path'>) => item.path === '' || p === item.path || p.startsWith(item.path + '/')

/** A test for "this path waits to leave the history" (any item covers it). */
export function purgeTest(items: readonly PurgeItem[]): (p: string) => boolean {
  if (!items.length) return () => false
  return (p) => items.some((i) => underItem(p, i))
}

/** Add an item to a synced folder's list: one already covering it with the same reason (or the whole folder) wins; the
 * ones it covers go. Over PURGE_ITEMS_MAX the whole folder becomes one `deleted` item. */
export function addPurgeItem(db: Database, rootId: string, item: Omit<PurgeItem, 'at'> & { at?: string }): void {
  const at = item.at ?? new Date().toISOString()
  const list = purgeItems(db, rootId)
  if (list.some((i) => underItem(item.path, i) && (i.why === item.why || i.why === 'account' || (i.why === 'limited' && item.why === 'deleted')))) return
  let next = list.filter((i) => !(underItem(i.path, item) && (i.why === item.why || item.why === 'account' || (item.why === 'limited' && i.why === 'deleted'))))
  next.push({ path: item.path, why: item.why, at })
  if (next.length > PURGE_ITEMS_MAX) next = [{ path: '', why: next.some((i) => i.why === 'account') ? 'account' : 'deleted', at }]
  db.query('UPDATE sync_roots SET purge_due = ? WHERE id = ?').run(JSON.stringify(next), rootId)
}

/** Write the list back without these items (matched by path, reason and time), with the failures counted on the rest
 * when `failed` is given. */
export function settlePurgeItems(db: Database, rootId: string, done: readonly PurgeItem[], o: { failed?: readonly PurgeItem[] } = {}): void {
  const same = (a: PurgeItem, b: PurgeItem) => a.path === b.path && a.why === b.why && a.at === b.at
  const next = purgeItems(db, rootId).filter((i) => !done.some((d) => same(d, i))).map((i) => (o.failed?.some((f) => same(f, i)) ? { ...i, failed: (i.failed ?? 0) + 1 } : i))
  db.query('UPDATE sync_roots SET purge_due = ? WHERE id = ?').run(next.length ? JSON.stringify(next) : null, rootId)
}

interface RootPlace { id: string; folder: string }

/** Every synced folder with its folder path now (the project's folder, or the linked subfolder's folders row). */
function rootPlaces(db: Database): RootPlace[] {
  let rows: { id: string; kind: string; folder_path: string; path: string | null }[]
  // a database before the sync tables (an old copy in a restore check): nothing is synced
  try { rows = db.query('SELECT s.id, s.kind, p.folder_path, f.path FROM sync_roots s JOIN projects p ON p.id = s.project_id LEFT JOIN folders f ON f.id = s.folder_id').all() as typeof rows } catch { return [] }
  return rows.flatMap((r) => (r.kind === 'folder' ? (r.path ? [{ id: r.id, folder: r.path }] : []) : [{ id: r.id, folder: r.folder_path }]))
}

/**
 * Content at the team path `teamPath` (a file or a folder) left the team for good, or (`limited`) the folder at
 * `teamPath` became limited. Each synced folder that holds it strictly inside gets an item. A synced folder at or under
 * the path is not touched here: a purged folder takes its linked subfolders with it (cleanup.ts), and a synced folder
 * that is itself limited is still checked on every call. Returns how many synced folders got an item.
 */
export function markPurge(db: Database, teamPath: string, why: 'deleted' | 'limited'): number {
  if (!teamPath || teamPath.split('/')[0] === PRODUCT.systemDir) return 0
  let n = 0
  for (const r of rootPlaces(db)) {
    if (!teamPath.startsWith(r.folder + '/')) continue
    addPurgeItem(db, r.id, { path: teamPath.slice(r.folder.length + 1), why })
    n++
  }
  return n
}

/** The synced folders at or under a deleted account's personal folder (`users/<id>`), read before the folder moves. */
export function personalRoots(db: Database, userId: string): string[] {
  const home = `users/${userId}`
  return rootPlaces(db).filter((r) => r.folder === home || r.folder.startsWith(home + '/')).map((r) => r.id)
}

/** A deleted account's personal folder that moved to the owner's archive: each of these synced folders starts its
 * history again at night (the folder is the only item). */
export function markAccountPurge(db: Database, rootIds: readonly string[]): void {
  for (const id of rootIds) {
    if (!db.query('SELECT 1 FROM sync_roots WHERE id = ?').get(id)) continue
    db.query('UPDATE sync_roots SET purge_due = ? WHERE id = ?').run(JSON.stringify([{ path: '', why: 'account', at: new Date().toISOString() }]), id)
  }
}

/** The paths that last left a synced folder's history (sync_roots.purged_paths; rewrite.ts). */
export function purgedPaths(ctx: { db: Database }, rootId: string): string[] {
  const row = ctx.db.query('SELECT purged_paths FROM sync_roots WHERE id = ?').get(rootId) as { purged_paths: string | null } | null
  try { const v = JSON.parse(row?.purged_paths ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] }
}
