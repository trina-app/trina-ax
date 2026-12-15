// What waits to leave a synced folder's history (docs/decisions/20261205-folder-sync-purge.md; plan "Purge"). No git
// and no other sync module: the team files' purge, the folder access writer and the account deletion call it inside
// their own work. The rewrite itself runs at night under the repo's lock (./rewrite.ts).
//
// sync_roots.purge_due is a JSON list of items `{ path, why, at, oids?, failed? }`; `path` is relative to the synced
// folder ('' is the whole folder) and covers that path and everything below it:
//   - deleted: deleted for good (the trash purge, the trash's expiry). `oids`: the git blob ids of the bytes that went,
//     hashed from the trash before it is removed (no git needed). At night exactly those blobs leave the history, at
//     every path (a renamed copy too), unless the team folder still holds the same bytes somewhere; at the item's own
//     path they leave even then. A file made again at the path later keeps its history. Without `oids` (too many or too
//     large files to hash, an older item) every blob seen at or under the path that the team folder does not hold
//     there now leaves;
//   - limited: a folder inside became limited. While it is still limited every blob seen under it leaves the history
//     (main's too: the sync leaves limited folders out anyway), at every path unless the team folder holds it outside a
//     limited folder; limited no more by the night: as `deleted` without oids;
//   - account: the synced folder is a deleted account's personal folder (moved to the owner's archive): the history
//     starts again from main's files (nothing is dropped from main);
//   - sealed: a sheet dashboard's file was sealed again in place (artifacts/sheet-reseal.ts): `oids`, the bytes it held
//     before, leave the history at every path unless the team folder still holds them. Only the blobs: the path stays in
//     every list and send (the dashboard itself lives on there).
// From the moment an item is set, the history list, the file names of a point, restores, receives and the 24 h
// conflict copies leave its paths (and its blobs) out (history.ts hidden, restore.ts, service.ts changes, pending.ts).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Database } from 'bun:sqlite'
import { PRODUCT } from '@mycel/shared'
import { hasChatTables, tablesOf } from './tables'

export type PurgeWhy = 'deleted' | 'limited' | 'account' | 'sealed'
export interface PurgeItem { path: string; why: PurgeWhy; at: string; oids?: string[]; failed?: number }

const WHYS: readonly PurgeWhy[] = ['deleted', 'limited', 'account', 'sealed']
/** At most this many items per synced folder; past it the whole folder is one item (the history starts again). */
export const PURGE_ITEMS_MAX = 2000
/** What a trigger hashes at most (files, bytes; a file over 5 MB is never in a repo): past it the item has no oids. */
export const PURGE_HASH_LIMITS = { files: 20_000, bytes: 512 * 1024 * 1024, fileMax: 5 * 1024 * 1024 }

const OID = /^[0-9a-f]{40}$/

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
    const oids = Array.isArray(o.oids) ? o.oids.filter((v): v is string => typeof v === 'string' && OID.test(v)) : undefined
    out.push({ path: o.path, why, at: typeof o.at === 'string' ? o.at : '', ...(oids ? { oids } : {}), ...(typeof o.failed === 'number' ? { failed: o.failed } : {}) })
  }
  return out
}

export function purgeItems(db: Database, rootId: string): PurgeItem[] {
  // a chat's own folder (sync_chat_roots, 705) has the same column: what waits there is left out the same way
  const row = db.query(`SELECT purge_due FROM ${tablesOf(db, rootId).roots} WHERE id = ?`).get(rootId) as { purge_due: string | null } | null
  return parsePurge(row?.purge_due)
}

/** Is `p` at or under the item's path ('' covers everything)? */
export const underItem = (p: string, item: Pick<PurgeItem, 'path'>) => item.path === '' || p === item.path || p.startsWith(item.path + '/')

/** A test for "this path waits to leave the history" (any item but a whole-folder account item covers it). */
export function purgeTest(items: readonly PurgeItem[]): (p: string) => boolean {
  // a sealed item drops blobs only, never its path
  const paths = items.filter((i) => i.why !== 'sealed')
  if (!paths.length) return () => false
  return (p) => paths.some((i) => underItem(p, i))
}

/** The blobs the deleted items named (their bytes must not come back at any path). */
export function purgeOids(items: readonly PurgeItem[]): Set<string> {
  const out = new Set<string>()
  for (const i of items) if (i.why === 'deleted' || i.why === 'sealed') for (const o of i.oids ?? []) out.add(o)
  return out
}

/** Does `a` make `b` unnecessary (b's work is part of a's)? */
function covers(a: PurgeItem, b: Omit<PurgeItem, 'at'>): boolean {
  // a sealed item covers nothing (its blobs only); an account item or a limited folder covers it
  if (a.why === 'sealed') return false
  if (!underItem(b.path, a)) return false
  if (b.why === 'sealed') return a.why === 'account' || a.why === 'limited'
  if (a.why === 'account') return true
  if (a.why === 'limited') return b.why !== 'account'
  return a.why === b.why && !a.oids
}

/** Add an item to a synced folder's list: one already covering it wins; the same path and reason with blob lists join;
 * the ones it covers go. Over PURGE_ITEMS_MAX the whole folder becomes one `deleted` item (no oids). */
export function addPurgeItem(db: Database, rootId: string, item: Omit<PurgeItem, 'at'> & { at?: string }): void {
  const at = item.at ?? new Date().toISOString()
  const list = purgeItems(db, rootId)
  const same = list.find((i) => i.path === item.path && i.why === item.why && (i.why === 'deleted' || i.why === 'sealed') && i.oids && item.oids)
  let next: PurgeItem[]
  if (same) {
    next = list.map((i) => (i === same ? { ...i, oids: [...new Set([...(i.oids ?? []), ...(item.oids ?? [])])] } : i))
  } else {
    if (list.some((i) => covers(i, item))) return
    next = list.filter((i) => !covers({ ...item, at }, i))
    next.push({ path: item.path, why: item.why, at, ...(item.oids ? { oids: item.oids } : {}) })
  }
  if (next.length > PURGE_ITEMS_MAX) next = [{ path: '', why: next.some((i) => i.why === 'account') ? 'account' : 'deleted', at }]
  db.query(`UPDATE ${tablesOf(db, rootId).roots} SET purge_due = ? WHERE id = ?`).run(JSON.stringify(next), rootId)
}

/** Write the list back without these items (matched by path, reason and time), with the failures counted on the rest
 * when `failed` is given. */
export function settlePurgeItems(db: Database, rootId: string, done: readonly PurgeItem[], o: { failed?: readonly PurgeItem[] } = {}): void {
  const same = (a: PurgeItem, b: PurgeItem) => a.path === b.path && a.why === b.why && a.at === b.at
  const next = purgeItems(db, rootId).filter((i) => !done.some((d) => same(d, i))).map((i) => (o.failed?.some((f) => same(f, i)) ? { ...i, failed: (i.failed ?? 0) + 1 } : i))
  db.query(`UPDATE ${tablesOf(db, rootId).roots} SET purge_due = ? WHERE id = ?`).run(next.length ? JSON.stringify(next) : null, rootId)
}

interface RootPlace { id: string; folder: string; folderId: string | null }

/** Every synced folder with its folder path now (the project's folder, or the linked subfolder's folders row). */
function rootPlaces(db: Database): RootPlace[] {
  let rows: { id: string; kind: string; folder_path: string; path: string | null; folder_id: string | null; pf: string | null }[]
  // a database before the sync tables (an old copy in a restore check): nothing is synced
  try {
    rows = db.query(`SELECT s.id, s.kind, p.folder_path, f.path, s.folder_id, (SELECT id FROM folders WHERE path = p.folder_path) AS pf
      FROM sync_roots s JOIN projects p ON p.id = s.project_id LEFT JOIN folders f ON f.id = s.folder_id`).all() as typeof rows
  } catch { return [] }
  const out = rows.flatMap((r) => (r.kind === 'folder' ? (r.path ? [{ id: r.id, folder: r.path, folderId: r.folder_id }] : []) : [{ id: r.id, folder: r.folder_path, folderId: r.pf }]))
  // a chat's own synced folder (no project; sync_chat_roots, 705): wherever its folders row is now
  if (hasChatTables(db)) {
    try {
      for (const r of db.query('SELECT c.id, c.folder_id, f.path FROM sync_chat_roots c JOIN folders f ON f.id = c.folder_id').all() as { id: string; folder_id: string; path: string }[]) {
        if (r.path && r.path.split('/')[0] !== PRODUCT.systemDir) out.push({ id: r.id, folder: r.path, folderId: r.folder_id })
      }
    } catch { /* an older copy without the table */ }
  }
  return out
}

/** The git blob id of bytes (what `git hash-object` gives; SHA-1 repos). */
export const gitBlobOid = (b: Uint8Array) => crypto.createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex')

/** The blob ids of every file at `abs` (a file or a folder; links are not followed), or null past PURGE_HASH_LIMITS. */
export function blobOidsAt(abs: string): string[] | null {
  const out = new Set<string>()
  let files = 0, bytes = 0
  const visit = (p: string): boolean => {
    let st: fs.Stats
    try { st = fs.lstatSync(p) } catch { return true }
    if (st.isDirectory()) {
      let names: string[] = []
      try { names = fs.readdirSync(p) } catch { return true }
      for (const n of names) if (!visit(path.join(p, n))) return false
      return true
    }
    if (!st.isFile() || st.size > PURGE_HASH_LIMITS.fileMax) return true
    if (++files > PURGE_HASH_LIMITS.files || (bytes += st.size) > PURGE_HASH_LIMITS.bytes) return false
    try { out.add(gitBlobOid(fs.readFileSync(p))) } catch { /* unreadable: the path rule covers it */ }
    return true
  }
  return visit(abs) ? [...out] : null
}

/**
 * Content at the team path `teamPath` (a file or a folder) left the team for good, or (`limited`) the folder at
 * `teamPath` became limited. Each synced folder that holds it strictly inside gets an item. Which synced folders: by
 * `folderId` (the nearest folders row when it was trashed, trash_items.folder_id: rows follow moves, so a renamed
 * project or folder is still found, and another folder now at the old path is not), else by the path. `bytesAt`: where
 * the bytes still are now (the trash copy), hashed only when a synced folder takes the item. A synced folder at or under
 * the path is not touched here: a purged folder takes its linked subfolders with it (cleanup.ts), and a synced folder
 * that is itself limited is still checked on every call. Returns how many synced folders got an item.
 */
export function markPurge(db: Database, teamPath: string, why: 'deleted' | 'limited' | 'sealed', o: { folderId?: string | null; bytesAt?: string; /** the blob ids, when the caller has them (a sheet dashboard's sealed bytes: artifacts/sheet-reseal.ts) */ oids?: string[] } = {}): number {
  if (!teamPath || teamPath.split('/')[0] === PRODUCT.systemDir) return 0
  // the item's folder row now (a row parked in the trash with a trashed folder is no help: the path decides then)
  const f = o.folderId ? db.query('SELECT path FROM folders WHERE id = ?').get(o.folderId) as { path: string } | null : null
  const row = f && f.path.split('/')[0] !== PRODUCT.systemDir && f.path !== teamPath ? f.path : null
  const takers: { id: string; rel: string }[] = []
  for (const r of rootPlaces(db)) {
    if (row !== null && (row === r.folder || row.startsWith(r.folder + '/'))) {
      // held by the synced folder through its row. Not moved since: the path as it was; moved or renamed: under the
      // row's path now (best effort for the name; the blob ids do the real work at night)
      const rel = teamPath.startsWith(r.folder + '/') ? teamPath.slice(r.folder.length + 1)
        : [row.slice(r.folder.length + 1), teamPath.slice(teamPath.lastIndexOf('/') + 1)].filter(Boolean).join('/')
      takers.push({ id: r.id, rel })
    } else if ((row === null || r.folder.startsWith(row + '/')) && teamPath.startsWith(r.folder + '/')) takers.push({ id: r.id, rel: teamPath.slice(r.folder.length + 1) })
  }
  if (!takers.length) return 0
  const oids = why === 'limited' ? null : o.oids ?? (why === 'deleted' && o.bytesAt ? blobOidsAt(o.bytesAt) : null)
  if (why === 'sealed' && !oids?.length) return 0
  for (const t of takers) addPurgeItem(db, t.id, { path: t.rel, why, ...(oids ? { oids } : {}) })
  return takers.length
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
    const t = tablesOf(db, id).roots
    if (!db.query(`SELECT 1 FROM ${t} WHERE id = ?`).get(id)) continue
    db.query(`UPDATE ${t} SET purge_due = ? WHERE id = ?`).run(JSON.stringify([{ path: '', why: 'account', at: new Date().toISOString() }]), id)
  }
}

/** One path that left a history at a rewrite (sync_roots.purged_paths; older rows hold bare strings). */
export interface PurgedPath { p: string; at: string }

/** The paths that left a synced folder's history, with when (rewrite.ts). */
export function purgedPaths(ctx: { db: Database }, rootId: string): PurgedPath[] {
  const row = ctx.db.query(`SELECT purged_paths FROM ${tablesOf(ctx.db, rootId).roots} WHERE id = ?`).get(rootId) as { purged_paths: string | null } | null
  return parsePurgedPaths(row?.purged_paths ?? null)
}
export function parsePurgedPaths(raw: string | null): PurgedPath[] {
  try {
    const v = JSON.parse(raw ?? '[]') as unknown
    if (!Array.isArray(v)) return []
    return v.flatMap((x) => (typeof x === 'string' ? [{ p: x, at: '' }] : x && typeof (x as PurgedPath).p === 'string' ? [{ p: (x as PurgedPath).p, at: typeof (x as PurgedPath).at === 'string' ? (x as PurgedPath).at : '' }] : []))
  } catch { return [] }
}
