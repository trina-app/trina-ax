// SQLite database: open, migrate, check that this build can read it.
//
// Migrations are numbered SQL files in server/migrations/, applied once each, in numeric order:
//   NNN_<component>_<name>.sql   e.g. 002_foundation.sql, 101_a_login_attempts.sql, 201_b_message_index.sql
// Number ranges per component (docs/WORKPLAN.md): 001–099 foundation, 100–199 A, 200–299 B, 300–399 C,
// 600–699 F, 700–799 G. B uses 400–499 once 200–299 is full. A file may only depend on tables from 001–099 and its
// own range(s). A number already on dev is never renamed; a clash is fixed by renumbering the newer branch before it
// merges.
//
// Forward compatibility (tab 6 "업데이트": rolling back the app does not roll back the DB):
// - Only additive changes (new tables, new nullable / defaulted columns, indexes). Always named columns in SQL.
//   New tables with FKs use ON DELETE CASCADE. Never rebuild or rename tables.
// - A migration that an older build cannot live with declares `-- min_compatible_reader: N` in its first lines.
//   Every build knows its SCHEMA_READER_LEVEL; at start it refuses a DB whose applied migrations need a newer
//   reader (the owner must restore the pre-update backup instead). Default for a migration: 1.
// - Before applying migrations to a DB that already has data, a copy is made with VACUUM INTO. A new copy replaces
//   older ones of the same schema (a failed try of the same update left them; the new one has the newer data), and
//   half-written copies of processes that are gone (.pending-migration-<pid>-*) are removed. On a large DB the copy and
//   the migrations take minutes: the server answers /api/health "migrating" meanwhile (system/migrate-start.ts).
// - Pending migrations are applied together in one transaction that holds the write lock (BEGIN IMMEDIATE): a
//   process that opens the file at the same moment waits and then finds nothing left to do; a failing migration
//   leaves the DB exactly as it was.
// - Applied migrations are known by number only. When a file is renamed after a DB ran it (moved to another number,
//   or a new file put at its old number), that DB skips the file now at the old number and runs the moved one again.
//   Start-up logs one warning per such entry, naming both (renamedMigrations). It does not refuse to start: dev and
//   customer DBs already hold such entries.
import { Database } from 'bun:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { uuidv7 } from '@mycel/shared'
import type { Logger } from './log'
import { runPostMigrationSteps, stepsPending } from './db-steps'

export const MIGRATIONS_DIR = path.join(import.meta.dir, '..', 'migrations')
/** Raise when this build stops understanding DBs written by older releases' assumptions (see header). 5: group chats
 * and event lines in rooms (250_b_group_rooms.sql). 6: thread replies in rooms (251_b_room_threads.sql). 7: folder
 * access adds up like Google Drive (121_a_folder_limited.sql; an older build reads the converted rules deepest-wins). 8:
 * guests (122_a_guests.sql; an older build reads a guest as a full member; 123_a_guest_place_return.sql, which changes
 * its table, carries the same level). 9: versions of chat files (432_b_chat_file_versions.sql; an older build reads a
 * version as an upload never sent, and its sweep deletes it a day later). */
export const SCHEMA_READER_LEVEL = 9

export class SchemaTooNewError extends Error {
  constructor(public needed: number, public have: number, public migration: string) {
    super(`database needs schema reader level ${needed} (migration ${migration}); this build reads level ${have}. Restore the backup made before the update, or install the newer version again.`)
    this.name = 'SchemaTooNewError'
  }
}

export interface MigrationFile { version: number; name: string; sql: string; minCompatibleReader: number }

/** The file names the runner applies. Any other file in the folder is skipped, yet the builds ship every .sql file:
 * tests/unit/p1-migration-files.test.ts fails on one. */
export const MIGRATION_FILE = /^\d{3}_[a-z0-9_]+\.sql$/

export function readMigrations(dir = MIGRATIONS_DIR): MigrationFile[] {
  const files = fs.readdirSync(dir).filter((f) => MIGRATION_FILE.test(f))
  const out = files.map((f) => {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8')
    const m = /^--\s*min_compatible_reader:\s*(\d+)\s*$/m.exec(sql.split('\n').slice(0, 10).join('\n'))
    return { version: parseInt(f, 10), name: f, sql, minCompatibleReader: m ? parseInt(m[1]!, 10) : 1 }
  }).sort((a, b) => a.version - b.version)
  for (let i = 1; i < out.length; i++) if (out[i]!.version === out[i - 1]!.version) throw new Error(`two migrations with number ${out[i]!.version}: ${out[i - 1]!.name}, ${out[i]!.name}`)
  return out
}

export interface OpenDbOptions {
  migrationsDir?: string
  readerLevel?: number
  /** where VACUUM INTO copies go before migrating a DB with data (default: <db dir>/backups) */
  backupDir?: string
  /** gets one warning per renamed migration (renamedMigrations); the server passes its log */
  log?: Pick<Logger, 'warn'>
}

/** Open (and migrate) the SQLite database. */
export function openDb(file: string, o: OpenDbOptions = {}): Database {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const db = new Database(file, { create: true, strict: true })
  // busy_timeout first: switching a new file to WAL needs a moment of exclusive access, and another process may be
  // opening the same file right now. SQLite answers that switch "database is locked" at once, without the busy
  // handler, when two connections race for the exclusive lock (it does not wait where waiting could deadlock), so the
  // switch alone is tried again for as long as busy_timeout would have waited
  db.exec('PRAGMA busy_timeout = 5000')
  for (const until = Date.now() + 5000; ;) {
    try { db.exec('PRAGMA journal_mode = WAL'); break } catch (e) {
      if (!/database is locked|SQLITE_BUSY/i.test(String((e as Error)?.message ?? e)) || Date.now() > until) { db.close(); throw e }
      Bun.sleepSync(20 + Math.floor(Math.random() * 30))
    }
  }
  db.exec('PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;')
  if (file !== ':memory:') try { fs.chmodSync(file, 0o600) } catch {}
  try {
    migrate(db, { ...o, backupDir: file === ':memory:' ? undefined : (o.backupDir ?? path.join(path.dirname(file), 'backups')) })
  } catch (e) {
    db.close()
    throw e
  }
  return db
}

export function migrate(db: Database, o: OpenDbOptions = {}) {
  const readerLevel = o.readerLevel ?? SCHEMA_READER_LEVEL
  const all = readMigrations(o.migrationsDir)
  // A first look without the lock: the copy before migrating (VACUUM INTO) cannot run inside a transaction.
  const before = appliedVersions(db)
  // before applying anything: when a pending migration then fails ("duplicate column"), the reason is in the log
  if (before && o.log) for (const r of renamedMigrations(db, all)) o.log.warn(renamedMessage(r, before), { ...r })
  // (a post-migration step with work to do counts as pending too: a restored or hand-copied database that an older
  // build wrote is converted once, and the copy comes first as for a file)
  if (before && before.size && o.backupDir && (all.some((m) => !before.has(m.version)) || stepsPending(db))) {
    checkReadable(db, readerLevel)
    backupBeforeMigrate(db, o.backupDir, before)
  }
  // Then everything under the database write lock: another process may open the same file at the same moment
  // (the admin CLI next to a starting server, a restart racing the old process). Without the lock both saw the
  // same pending list and the second one failed half-way ("duplicate column name") and refused to start.
  withWriteLock(db, () => {
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)')
    const cols = new Set((db.query('PRAGMA table_info(schema_migrations)').all() as { name: string }[]).map((c) => c.name))
    if (!cols.has('min_compatible_reader')) db.exec('ALTER TABLE schema_migrations ADD COLUMN min_compatible_reader INTEGER NOT NULL DEFAULT 1')
    checkReadable(db, readerLevel)
    const done = appliedVersions(db)!
    for (const m of all) {
      if (done.has(m.version)) continue
      db.exec(m.sql)
      db.query('INSERT INTO schema_migrations (version, name, applied_at, min_compatible_reader) VALUES (?, ?, ?, ?)')
        .run(m.version, m.name, new Date().toISOString(), m.minCompatibleReader)
    }
    checkReadable(db, readerLevel)
    // after every pending file, in the same transaction: the steps that read or rewrite tables of several components
    // (db-steps.ts: the one-time folder access conversion). A step that throws rolls the files back with it
    runPostMigrationSteps(db)
  })
}

/** How many migrations a start would apply to a database that already has data (the slow case: the copy first), else
 * 0. A read-only look without the lock; any problem (no file, unreadable) is 0 and left to openDb. */
export function pendingMigrationCount(file: string, migrationsDir?: string): number {
  if (file === ':memory:' || !fs.existsSync(file)) return 0
  let db: Database | null = null
  try {
    db = new Database(file, { readonly: true })
    const before = appliedVersions(db)
    if (!before?.size) return 0
    return readMigrations(migrationsDir).filter((m) => !before.has(m.version)).length
  } catch {
    return 0
  } finally {
    db?.close()
  }
}

/** Versions recorded in schema_migrations, or null when the table does not exist yet. */
function appliedVersions(db: Database): Set<number> | null {
  if (!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get()) return null
  return new Set((db.query('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version))
}

export interface RenamedMigration {
  version: number
  /** the name this DB recorded when it ran that number */
  recorded: string
  /** the file with that number now (it never runs on this DB), or null */
  file: string | null
  /** the file that has the recorded name under another number now, or null */
  movedTo: string | null
}

/** Recorded migrations whose file was renamed after this DB ran them. A recorded number with no file and no file of the
 * same name is left out: that is a newer build's migration after a downgrade. */
export function renamedMigrations(db: Database, files: MigrationFile[]): RenamedMigration[] {
  if (!appliedVersions(db)) return []
  const byVersion = new Map(files.map((f) => [f.version, f.name]))
  const label = (name: string) => name.replace(/^\d+_/, '')
  const out: RenamedMigration[] = []
  for (const r of db.query('SELECT version, name FROM schema_migrations ORDER BY version').all() as { version: number; name: string }[]) {
    const file = byVersion.get(r.version) ?? null
    if (file === r.name) continue
    const movedTo = files.find((f) => f.version !== r.version && label(f.name) === label(r.name))?.name ?? null
    if (file || movedTo) out.push({ version: r.version, recorded: r.name, file, movedTo })
  }
  return out
}

function renamedMessage(r: RenamedMigration, applied: Set<number>): string {
  const now = r.file ? `the file with that number is now ${r.file}, which never runs on this database` : 'no file has that number now'
  const moved = !r.movedTo ? ''
    : applied.has(parseInt(r.movedTo, 10)) ? `; ${r.recorded} is now ${r.movedTo}, whose number this database has recorded too, so it does not run`
    : `; ${r.recorded} is now ${r.movedTo}, which runs on this database again`
  return `migration ${r.version} on this database was ${r.recorded}, but ${now}${moved}`
}

/** How long a process waits for another one that is migrating the same database. */
export const MIGRATION_LOCK_WAIT_MS = 120_000

/** Run `fn` in a BEGIN IMMEDIATE transaction (the write lock), waiting while another connection holds it. */
function withWriteLock(db: Database, fn: () => void, waitMs = MIGRATION_LOCK_WAIT_MS) {
  const until = Date.now() + waitMs
  for (;;) {
    try { db.exec('BEGIN IMMEDIATE'); break } catch (e) {
      if (!/SQLITE_BUSY|database is locked/i.test(`${(e as { code?: string }).code ?? ''} ${(e as Error).message}`) || Date.now() > until) throw e
      Bun.sleepSync(50)
    }
  }
  try {
    fn()
    db.exec('COMMIT')
  } catch (e) {
    try { db.exec('ROLLBACK') } catch { /* already rolled back */ }
    throw e
  }
}

/** Throw SchemaTooNewError when an applied migration needs a newer reader than this build. */
export function checkReadable(db: Database, readerLevel: number) {
  const row = db.query('SELECT name, min_compatible_reader AS r FROM schema_migrations ORDER BY min_compatible_reader DESC, version DESC LIMIT 1').get() as { name: string; r: number } | null
  if (row && row.r > readerLevel) throw new SchemaTooNewError(row.r, readerLevel, row.name)
}

/** The reader level this database needs: the highest min_compatible_reader of its applied migrations (1 when none
 * says more). A build whose SCHEMA_READER_LEVEL is below it refuses to start on it (exit 75). */
export function requiredReaderLevel(db: Database): number {
  try {
    const r = db.query('SELECT MAX(min_compatible_reader) AS r FROM schema_migrations').get() as { r: number | null } | null
    return Math.max(1, r?.r ?? 1)
  } catch { return 1 }
}

/** requiredReaderLevel of a database file, opened read-only (admin.js rollback beside the running server: no
 * migration, no write). 1 when it cannot be read. */
export function requiredReaderLevelOfFile(file: string): number {
  let db: Database | null = null
  try {
    db = new Database(file, { readonly: true })
    return requiredReaderLevel(db)
  } catch { return 1 } finally { db?.close() }
}

export function schemaInfo(db: Database): { applied: number; maxVersion: number } {
  const r = db.query('SELECT COUNT(*) AS n, COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as { n: number; v: number }
  return { applied: r.n, maxVersion: r.v }
}

function backupBeforeMigrate(db: Database, dir: string, expectedVersions: Set<number>) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  // unique per process: two processes starting together must not write into one file
  const suffix = uuidv7()
  const out = path.join(dir, `pre-migrate-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}-${suffix}.db`)
  // SQLite requires a nonexistent VACUUM target. A private staging directory protects the
  // copy until its permissions and schema have been checked, without precreating that file.
  removeStaleStaging(dir)
  // the pid in the name: a later start removes it when this process was killed during the copy (removeStaleStaging)
  const staging = fs.mkdtempSync(path.join(dir, `${STAGING_PREFIX}${process.pid}-`))
  const partial = path.join(staging, 'snapshot.db')
  try {
    db.query('VACUUM INTO ?').run(partial)
    // VACUUM cannot share the later write transaction. A competing opener can migrate after our initial
    // check and before this consistent snapshot. Keep only a copy of the schema we intended to protect;
    // otherwise the newest "pre-migrate" file would misleadingly contain the already upgraded schema.
    // The competing migrator made its own old-schema backup before committing.
    const copy = new Database(partial, { readonly: true })
    let matches = false
    try {
      const actual = appliedVersions(copy)
      matches = !!actual && actual.size === expectedVersions.size && [...expectedVersions].every(version => actual.has(version))
    } finally { copy.close() }
    if (!matches) return
    fs.chmodSync(partial, 0o600)
    fs.renameSync(partial, out)
    removeSameSchemaCopies(dir, out, expectedVersions, path.dirname(db.filename))
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

const STAGING_PREFIX = '.pending-migration-'
const PRE_MIGRATE_FILE = /^pre-migrate-[A-Za-z0-9._-]+\.db$/
/** a staging folder without a pid in its name (older builds) is left this long: its process may still be copying */
const STAGING_UNNAMED_GRACE_MS = 6 * 3600_000

function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

/** Staging folders of copies whose process is gone (killed during the copy: a roll-back after a health timeout). Each
 * holds a partial copy as large as the database. */
function removeStaleStaging(dir: string) {
  let names: string[] = []
  try { names = fs.readdirSync(dir) } catch { return }
  for (const n of names) {
    if (!n.startsWith(STAGING_PREFIX)) continue
    const m = /^(\d+)-/.exec(n.slice(STAGING_PREFIX.length))
    const f = path.join(dir, n)
    // this process's own pid: a killed earlier start that had it too (pids repeat in a container); ours comes next
    const pid = m ? Number(m[1]) : 0
    try {
      if (m ? pid !== process.pid && processAlive(pid) : Date.now() - fs.statSync(f).mtimeMs < STAGING_UNNAMED_GRACE_MS) continue
      fs.rmSync(f, { recursive: true, force: true })
    } catch { /* another process removed it first */ }
  }
}

/** The copy just made replaces older copies of the same schema (the same applied migrations): earlier tries of this
 * update that did not finish (the newest copy has the newer data). Only copies whose name sorts before this one's (the
 * name starts with the time): processes copying at the same moment never remove each other's, the last one stays.
 * A copy made before the last restore (<data>/restore-result.json, system/backup.ts) stays: the database went back to
 * older data since, so that copy may hold data the new one lacks. Copies of other schemas go by the backup retention
 * (system/backup.ts prune). */
function removeSameSchemaCopies(dir: string, keep: string, versions: Set<number>, dataDir: string) {
  let names: string[] = []
  try { names = fs.readdirSync(dir) } catch { return }
  const mine = path.basename(keep)
  let restoredAt = 0
  try { restoredAt = fs.statSync(path.join(dataDir, 'restore-result.json')).mtimeMs } catch {}
  for (const n of names) {
    const f = path.join(dir, n)
    if (!PRE_MIGRATE_FILE.test(n) || n >= mine) continue
    try { if (fs.statSync(f).mtimeMs <= restoredAt) continue } catch { continue }
    let same = false
    try {
      const copy = new Database(f, { readonly: true })
      try {
        const v = appliedVersions(copy)
        same = !!v && v.size === versions.size && [...versions].every((x) => v.has(x))
      } finally { copy.close() }
    } catch { continue } // unreadable: not ours to judge
    if (same) for (const x of [f, `${f}-wal`, `${f}-shm`]) fs.rmSync(x, { force: true })
  }
}

/** New row id (UUIDv7). users.id is the exception (a slug). */
export const newId = (): string => uuidv7()
export const nowIso = () => new Date().toISOString()
