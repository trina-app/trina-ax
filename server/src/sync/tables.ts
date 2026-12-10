// Which tables a synced folder uses (docs/decisions/20261205-folder-sync-solo.md). A project's folder (704:
// sync_roots and its three tables) or a chat's folder with no project (705: sync_chat_roots and its own three tables,
// the same columns: sync_roots keeps project_id NOT NULL and tables are never rebuilt). Root ids are uuidv7 for both, so
// an id names one root in one of the two sets. Every sync statement takes its table names from here.
import type { Database } from 'bun:sqlite'

export interface SyncTables { readonly kind: 'project' | 'chat'; readonly roots: string; readonly journal: string; readonly pending: string; readonly idmap: string }

export const PROJECT_TABLES: SyncTables = Object.freeze({ kind: 'project', roots: 'sync_roots', journal: 'sync_journal', pending: 'sync_pending', idmap: 'sync_idmap' })
export const CHAT_TABLES: SyncTables = Object.freeze({ kind: 'chat', roots: 'sync_chat_roots', journal: 'sync_chat_journal', pending: 'sync_chat_pending', idmap: 'sync_chat_idmap' })
/** Both sets, for the statements that look at every synced folder (start-up recovery, the hourly expiry, clean-up). A
 * database from before 705 has no chat tables: they are left out. */
export function allTables(db: Database): SyncTables[] {
  return hasChatTables(db) ? [PROJECT_TABLES, CHAT_TABLES] : [PROJECT_TABLES]
}

const known = new WeakMap<Database, boolean>()
export function hasChatTables(db: Database): boolean {
  let v = known.get(db)
  if (v === undefined) {
    v = !!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sync_chat_roots'").get()
    // (only a yes is kept: a test database migrated later in the same process is looked at again)
    if (v) known.set(db, v)
  }
  return v
}

/** The tables of the root `rootId` (a project's when it is no chat root, also for an id that is no root at all). */
export function tablesOf(db: Database, rootId: string): SyncTables {
  if (!hasChatTables(db)) return PROJECT_TABLES
  return db.query('SELECT 1 FROM sync_chat_roots WHERE id = ?').get(rootId) ? CHAT_TABLES : PROJECT_TABLES
}
