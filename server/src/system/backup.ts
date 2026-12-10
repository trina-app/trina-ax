// Backups (design tab 6 "백업·복원", spike B). Component G.
//
// DB:          VACUUM INTO data/backups/<id>.sqlite (bun:sqlite has no backup API; VACUUM INTO is transactionally
//              consistent under writes, 1.1 s for the spike DB). Runs in a child bun process so the server's event
//              loop is never blocked. Session stashes are files in data/sessions/ — not part of the DB copy.
// Team folder: team/.system/backups/<id>/{team.tar.zst, manifest.json, deleted.json, dirs.json, meta.json}. A full
//              archive at most every 7 days, otherwise only the files whose size or mtime changed since the previous
//              backup (and every folder entry), plus the list of deleted paths and the list of folders. .system/backups itself is never archived; .system/history (file versions)
//              and the trash are. Folders a tool makes again (node_modules, .next, a virtual environment: system/regenerable.ts)
//              are left out at any depth: a project's node_modules was most of a 1.8 GB daily archive.
//              Folder sync repos (.system/git/<id>.git) go as one git bundle each into git/ of a backup, taken under
//              the repo's lock (sync/bundle.ts); the bundled repos are then left out of the walk. An incremental
//              bundles only the repos whose refs changed (git/refs.json); a restore takes each repo's newest bundle
//              along the chain. A repo that cannot be bundled, or no usable git: walked file by file as before.
// Metadata:    data/backups/<id>.json (the list the UI shows). Retention 14 days; a backup another kept backup builds
//              on is kept, and so is the newest one. The DB a restore replaced (before-restore-<time>/) goes by the same
//              retention, the newest kept; the migration runner's copies keep the newest 5 and the last 14 days.
// Restore:     POST /api/admin/restore only puts an older DB back (same Mac; tab 6). The copy is integrity-checked and
//              staged; the swap happens at the next start, before the DB is opened (applyPendingRestore), with the
//              folder permissions of the current DB (keepFolderAccess: the team folder stays as it is now). Team-folder
//              restores and moving to another Mac go through scripts/ (admin password) using restoreTeamTo().
import { ERROR_REPORT_SALT_SETTING } from './error-reports'
import { ADMIN_MFA_SETTING } from '../auth/mfa'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Database } from 'bun:sqlite'
import { PRODUCT } from '@mycel/shared'
import { z } from 'zod'
import type { BackupInfo, LastRestore } from '@mycel/shared/api'
import { audit } from '../admin/audit'
import { userRef } from '../auth/users'
import { RestorePending } from '@mycel/shared/install'
import { SCHEMA_READER_LEVEL, checkReadable, migrate, requiredReaderLevelOfFile } from '../db'
import { FOLDER_ACCESS_MODEL, FOLDER_ACCESS_MODEL_KEY } from '../policy/access'
import type { Logger } from '../log'
import { diskSpaceOrUnknown, primeDiskSpace, type InstallLayout } from './layout'
import { diskStat, unknownChanged } from './disk-stat'
import { diffManifest, toManifest, walkTree, type Manifest } from './manifest'
import { backupWalk } from './regenerable'
import { fsyncPath, fsyncTree, readFileChunks, writeAtomic, zstdCompress, zstdDecompress } from './streams'
import { extractTar, tarStream, type TarEntryInput } from './tar'
import { backupRetentionDays } from './limits'
import { getSetting, HOSTED_SPEECH_KEY_SETTING, HOSTED_SPEECH_USAGE_SETTING } from '../admin/settings'
import { GRACE_KEY, GRACE_TOLD_KEY, parseTeamDataMark, planFreeBytes, snapshotOf, TEAM_DATA_KEY, teamDataFrom } from './storage'
import { bundleAll, readRefs, unbundleChain, type Bundled } from '../sync/bundle'

export const BACKUP_RETENTION_DAYS = 14
/** days local backups are kept: the plan's localBackupRetentionDays (the hosted cloud: 3, the off-site copy is the real
 * one), else BACKUP_RETENTION_DAYS (system/limits.ts) */
const retentionDays = () => backupRetentionDays()
export const FULL_EVERY_DAYS = 7
/** the migration runner's copies (data/backups/pre-migrate-*.db): the newest 5 stay, and all of the last 14 days */
export const PRE_MIGRATE_KEEP_NEWEST = 5
export const PRE_MIGRATE_KEEP_DAYS = 14
/** the most free space a backup asks for (tab 7 "디스크 단계"); a smaller backup asks for less (neededBytes) */
export const BACKUP_MIN_FREE_BYTES = 2 * 1024 ** 3
/** left free after a backup: the server, its logs and a turn keep working while the copy is written */
export const BACKUP_RESERVE_BYTES = 512 * 1024 ** 2

export const BackupKind = z.enum(['daily', 'manual', 'pre-update', 'pre-migrate'])
export const BackupMeta = z.object({
  format: z.literal(1),
  id: z.string(),
  kind: BackupKind,
  scope: z.enum(['db', 'full', 'incremental']),
  createdAt: z.string(),
  serverVersion: z.string(),
  schemaVersion: z.number().int(),
  db: z.object({ file: z.string(), size: z.number().int(), sha256: z.string() }),
  team: z.object({
    /** previous backup this incremental builds on (null for a full archive) */
    base: z.string().nullable(),
    archiveSize: z.number().int(),
    files: z.number().int(),
    bytes: z.number().int(),
    deleted: z.number().int(),
    changedWhileReading: z.number().int(),
    /** folder sync repos written as git bundles into git/ (their bytes are in archiveSize); absent: none, or an older
     * backup that copied .system/git file by file */
    gitBundles: z.number().int().optional(),
  }).nullable(),
})
export type BackupMeta = z.infer<typeof BackupMeta>

export class BackupError extends Error {
  name = 'BackupError'
  /** disk_space: not enough room for a backup (the owner can fix it by freeing space). plan_space: the same under a plan
   * smaller than the disk: a normal state of the team, not a fault of the server (diagnostics warn). */
  constructor(message: string, readonly reason: 'disk_space' | 'plan_space' | 'other' = 'other') { super(message) }
  /** a fixed word for the error reports (system/error-reports.ts keeps an error's code, never its message): without it
   * a report said only "daily backup failed" */
  get code(): string { return this.reason === 'disk_space' ? 'DISK_SPACE' : this.reason === 'plan_space' ? 'PLAN_SPACE' : 'BACKUP_FAILED' }
}

export interface BackupProgress { (fraction: number | null, message: string): void }

const ID_RE = /^[0-9]{8}T[0-9]{6}Z-(daily|manual|pre-update)(-[0-9]+)?$/
/** a DB copy in data/backups/: `<id>.sqlite`, `<id>.sqlite.partial` (vacuumInto), either one's -journal; [2] set = partial */
const UNFINISHED_DB_RE = /^(.+)\.sqlite(\.partial)?(-journal)?$/
/** an unfinished backup's files must be this long unchanged before removeUnfinished takes them (a copy being written
 * changes every few seconds; reading it back for the checksum does not, and takes minutes on a slow disk) */
export const UNFINISHED_GRACE_MS = 6 * 3600_000
const PRE_MIGRATE_RE = /^pre-migrate-[A-Za-z0-9._-]+$/
/** data/backups/before-restore-<stamp>/ (applyPendingRestore) */
const BEFORE_RESTORE_RE = /^before-restore-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/

function stamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
}

/** A DB copy is written as `<dst>.partial` and renamed to `<dst>` once complete and on disk, so a crash (power loss,
 * kill) leaves a name that says so (BackupManager.removeUnfinished cleans it up), never a `<dst>` that looks finished. */
export const PARTIAL_SUFFIX = '.partial'

/** Code for `bun -e` that ends with exit code 1 and the error's message on stderr when it throws. Bun 1.3 (the
 * runtime the server ships with, versions.json) exits 0 and prints nothing when code that uses require() throws, so a
 * failed copy looked finished. */
const childCode = (body: string) => `try {
${body}
} catch (e) {
  process.stderr.write(String((e && e.message) || e))
  process.exitCode = 1
}`

/** Copy a live SQLite DB with VACUUM INTO in a child bun process (never blocks the server's event loop). */
export async function vacuumInto(src: string, dst: string): Promise<void> {
  const tmp = dst + PARTIAL_SUFFIX
  const clear = () => Promise.all([tmp, `${tmp}-journal`].map((f) => fsp.rm(f, { force: true })))
  await Promise.all([fsp.rm(dst, { force: true }), clear()])
  const code = childCode(`const { Database } = require('bun:sqlite')
const d = new Database(process.env.MYCEL_VACUUM_SRC)
d.exec('PRAGMA busy_timeout = 15000')
d.query('VACUUM INTO ?').run(process.env.MYCEL_VACUUM_DST)
d.close()`)
  const p = Bun.spawn([process.execPath, '-e', code], {
    env: { MYCEL_VACUUM_SRC: src, MYCEL_VACUUM_DST: tmp, PATH: process.env.PATH ?? '/usr/bin:/bin' },
    stdout: 'ignore', stderr: 'pipe',
  })
  const [err, exit] = await Promise.all([new Response(p.stderr).text(), p.exited])
  if (exit !== 0) {
    await clear()
    throw new BackupError(`database copy failed: ${err.trim().split('\n').slice(-1)[0] || `exited ${exit}`}`)
  }
  try {
    await fsp.chmod(tmp, 0o600)
    // VACUUM INTO does not sync its output: a copy taken just before an update must survive a power loss
    await fsyncPath(tmp)
    await fsp.rename(tmp, dst)
  } catch (e) {
    await clear()
    throw e
  }
  await fsyncPath(path.dirname(dst))
}

/** PRAGMA quick_check of a DB file in a child bun process: it reads the whole file, which takes seconds per GB (minutes
 * on a slow disk), and bun:sqlite is synchronous, so in the server's own process it would stop every request. */
async function quickCheckInChild(file: string): Promise<string | null> {
  const code = childCode(`const { Database } = require('bun:sqlite')
const d = new Database(process.env.MYCEL_CHECK_FILE, { readonly: true })
const r = d.query('PRAGMA quick_check').get()
d.close()
process.stdout.write(JSON.stringify(r ? Object.values(r)[0] : null))`)
  const p = Bun.spawn([process.execPath, '-e', code], {
    env: { MYCEL_CHECK_FILE: file, PATH: process.env.PATH ?? '/usr/bin:/bin' },
    stdout: 'pipe', stderr: 'pipe',
  })
  const [out, err, exit] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  if (exit !== 0) throw new BackupError(`database copy is damaged (${err.trim().split('\n').slice(-1)[0] || `check exited ${exit}`})`)
  try { return JSON.parse(out) as string | null } catch { return null }
}

/** schema facts of a DB copy whose integrity was checked; throws when this server cannot read it */
function dbCopyFacts(file: string): { schemaVersion: number } {
  const d = new Database(file)
  try {
    checkReadable(d, SCHEMA_READER_LEVEL)
    const s = d.query('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as { v: number }
    return { schemaVersion: s.v }
  } finally {
    d.close()
  }
}

/** integrity check + schema facts of a DB copy; throws when it is not usable */
export function inspectDbCopy(file: string): { schemaVersion: number } {
  const d = new Database(file)
  try {
    const r = d.query('PRAGMA quick_check').get() as Record<string, string> | null
    const v = r ? Object.values(r)[0] : null
    if (v !== 'ok') throw new BackupError(`database copy is damaged (${v ?? 'no answer'})`)
  } finally {
    d.close()
  }
  return dbCopyFacts(file)
}

/** inspectDbCopy with the integrity check in a child process (the server's backups: the event loop keeps running) */
export async function inspectDbCopyAsync(file: string): Promise<{ schemaVersion: number }> {
  const v = await quickCheckInChild(file)
  if (v !== 'ok') throw new BackupError(`database copy is damaged (${v ?? 'no answer'})`)
  return dbCopyFacts(file)
}

export interface BackupManagerOptions {
  db: Database
  /** path of the live DB file */
  dbFile: string
  layout: InstallLayout
  log: Logger
  version: string
  now?: () => Date
  /** tests: runs between listing the team folder and archiving it (files can vanish in between) */
  afterWalk?: () => void | Promise<void>
  /** the folder sync repos as git bundles into `dir`, each under its repo's lock (the server: sync/rewrite.ts
   * bundleSyncRepos). Not given (the command line): bundled without the server's lock (sync/bundle.ts). null from it:
   * no usable git, and .system/git is walked file by file as before. */
  syncBundles?: (dir: string, previous: Record<string, string> | undefined) => Promise<Bundled | null>
}

export class BackupManager {
  private running: Promise<BackupMeta> | null = null
  /** a backup runs now (the nightly one too: it does not take the ops lock) */
  get busy(): boolean { return this.running !== null }
  constructor(private o: BackupManagerOptions) {}

  private now() { return this.o.now?.() ?? new Date() }
  private metaFile(id: string) { return path.join(this.o.layout.dbBackupsDir, `${id}.json`) }
  private dbCopy(id: string) { return path.join(this.o.layout.dbBackupsDir, `${id}.sqlite`) }
  teamDir(id: string) { return path.join(this.o.layout.teamBackupsDir, id) }

  /** Metadata of our backups (oldest first). Unreadable files are skipped (and logged). */
  metas(): BackupMeta[] {
    let names: string[] = []
    try { names = fs.readdirSync(this.o.layout.dbBackupsDir) } catch { return [] }
    const out: BackupMeta[] = []
    for (const n of names) {
      if (!n.endsWith('.json') || !ID_RE.test(n.slice(0, -5))) continue
      try { out.push(BackupMeta.parse(JSON.parse(fs.readFileSync(path.join(this.o.layout.dbBackupsDir, n), 'utf8')))) } catch (e) {
        this.o.log.warn('unreadable backup metadata', { file: n, err: e })
      }
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  /** What the UI lists: our backups and the copies the migration runner made (newest first). */
  list(): BackupInfo[] {
    const items: BackupInfo[] = this.metas().map((m) => ({
      id: m.id, kind: m.kind, createdAt: m.createdAt, scope: m.scope,
      size: m.db.size + (m.team?.archiveSize ?? 0),
    }))
    try {
      for (const n of fs.readdirSync(this.o.layout.dbBackupsDir)) {
        if (!n.endsWith('.db') || !PRE_MIGRATE_RE.test(n.slice(0, -3))) continue
        const st = fs.statSync(path.join(this.o.layout.dbBackupsDir, n))
        items.push({ id: n.slice(0, -3), kind: 'pre-migrate', createdAt: st.mtime.toISOString(), scope: 'db', size: st.size })
      }
    } catch {}
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  latest(): BackupMeta | null { return this.metas().at(-1) ?? null }

  lastError(): { at: string; message: string; reason?: BackupError['reason'] } | null {
    try { return JSON.parse(fs.readFileSync(path.join(this.o.layout.dbBackupsDir, 'last-error.json'), 'utf8')) } catch { return null }
  }

  /** One backup at a time; a second call while one runs waits for it and returns its result. */
  run(o: { kind: 'daily' | 'manual' | 'pre-update'; scope: 'db' | 'full'; progress?: BackupProgress }): Promise<BackupMeta> {
    if (this.running) return this.running
    this.running = this.doRun(o).then(
      (m) => { fs.rmSync(path.join(this.o.layout.dbBackupsDir, 'last-error.json'), { force: true }); return m },
      (e) => {
        try {
          fs.mkdirSync(this.o.layout.dbBackupsDir, { recursive: true, mode: 0o700 })
          fs.writeFileSync(path.join(this.o.layout.dbBackupsDir, 'last-error.json'), JSON.stringify({ at: this.now().toISOString(), message: (e as Error).message, reason: e instanceof BackupError ? e.reason : 'other' }), { mode: 0o600 })
        } catch {}
        throw e
      },
    ).finally(() => { this.running = null })
    return this.running
  }

  private async doRun(o: { kind: 'daily' | 'manual' | 'pre-update'; scope: 'db' | 'full'; progress?: BackupProgress }): Promise<BackupMeta> {
    const L = this.o.layout
    const progress = o.progress ?? (() => {})
    // old copies of a DB a restore replaced take room no new backup needs: dropped before the space check, so a disk
    // they filled does not stop every backup (and with it the prune that follows one)
    this.pruneBeforeRestore(this.now().getTime() - retentionDays() * 86400_000)
    // free space that could not be read (statfs and df both failed, QA TC-3099) does not stop the backup: it goes ahead
    // with a warning, and a disk that is really full still fails the copy itself (and removeUnfinished cleans up)
    await Promise.all([primeDiskSpace(L.dataDir), primeDiskSpace(L.teamRoot)])
    const read = (where: string) => {
      let error: unknown = null
      const d = diskSpaceOrUnknown(where, (err) => { error = err })
      // logged once when it becomes unknown and once when it is readable again, not on every backup
      if (unknownChanged(`backup:${where}`, d === null)) {
        if (d === null) this.o.log.warn('could not read the free disk space; backing up anyway', { where, err: error })
        else this.o.log.info('the free disk space can be read again', { where })
      }
      return d
    }
    const spaces = [read(L.dataDir), read(L.teamRoot)].filter((d) => d !== null)
    const free = spaces.length ? Math.min(...spaces.map((d) => d.free)) : Infinity
    const need = this.neededBytes(o.scope)
    if (free < need) throw new BackupError(`not enough free disk space for a backup (${Math.round(free / 1024 ** 2)} MB free, ${Math.round(need / 1024 ** 2)} MB needed)`, 'disk_space')
    const newChain = o.scope === 'full' && this.planGate(need)
    await fsp.mkdir(L.dbBackupsDir, { recursive: true, mode: 0o700 })
    const now = this.now()
    let id = `${stamp(now)}-${o.kind}`
    // a team archive without a marker (data/ restored from an older copy) is kept by removeUnfinished: never write into it
    for (let i = 2; fs.existsSync(this.metaFile(id)) || fs.existsSync(this.teamDir(id)); i++) id = `${stamp(now)}-${o.kind}-${i}`

    progress(0.02, 'database')
    const dbFile = this.dbCopy(id)
    let schemaVersion: number, dbStat: fs.Stats
    const dbSha = crypto.createHash('sha256')
    try {
      await vacuumInto(this.o.dbFile, dbFile)
      schemaVersion = (await inspectDbCopyAsync(dbFile)).schemaVersion
      dbStat = await fsp.stat(dbFile)
      for await (const c of readFileChunks(dbFile)) dbSha.update(c)
    } catch (e) {
      await fsp.rm(dbFile, { force: true })
      throw e
    }
    const meta: BackupMeta = {
      format: 1, id, kind: o.kind, scope: 'db', createdAt: now.toISOString(), serverVersion: this.o.version, schemaVersion,
      db: { file: path.basename(dbFile), size: dbStat.size, sha256: dbSha.digest('hex') }, team: null,
    }
    try {
      if (o.scope === 'full') {
        progress(0.1, 'team folder')
        meta.team = await this.archiveTeam(id, now, newChain, (f) => progress(0.1 + 0.85 * f, 'team folder'))
        meta.scope = meta.team.base ? 'incremental' : 'full'
        await fsp.writeFile(path.join(this.teamDir(id), 'meta.json'), JSON.stringify(meta, null, 1), { mode: 0o600 })
        // its lists on disk before the marker below says the backup is complete
        await fsyncTree(this.teamDir(id))
        await fsyncPath(this.o.layout.teamBackupsDir)
      }
      await writeAtomic([Buffer.from(JSON.stringify(meta, null, 1))], this.metaFile(id))
    } catch (e) {
      await fsp.rm(dbFile, { force: true })
      await fsp.rm(this.teamDir(id), { recursive: true, force: true })
      throw e
    }
    // the marker's name on disk too: a copy whose <id>.json a power loss took would be removed as unfinished. Outside
    // the try above: the backup is complete and listed now, so a failed sync must not remove its files
    try { await fsyncPath(this.o.layout.dbBackupsDir) } catch (err) { this.o.log.warn('could not sync the backups folder after a backup', { id, err }) }
    progress(0.97, 'cleaning up')
    const removed = this.prune()
    this.o.log.info('backup done', { id, scope: meta.scope, dbBytes: meta.db.size, teamBytes: meta.team?.archiveSize ?? 0, removed })
    progress(1, 'done')
    return meta
  }

  /**
   * A plan smaller than the disk (system/storage.ts): a full backup needs the same room as on a real disk of the plan's
   * size, because its bytes count in the plan's use. Without this, backups alone can take a team over the limit. A DB
   * backup has no such check, so that an update does not stop, and neither has a mycel-ctl backup (the control plane's
   * manual and final backups): no guard in that process.
   * One exception: archives past the retention period count as room. Only a new backup lets prune drop them and the team
   * cannot delete them, so an archive from a larger plan could hold the space for ever and stop all backups. Returns
   * true: start a new chain, so that nothing builds on them.
   */
  private planGate(need: number): boolean {
    const free = planFreeBytes()
    if (free === null || free >= need) return false
    const metas = this.metas()
    const keep = this.retained(metas, false)
    const aged = metas.filter((m) => !keep.has(m.id)).reduce((a, m) => a + m.db.size + (m.team?.archiveSize ?? 0), 0)
    if (free + aged >= need) return true
    throw new BackupError(`not enough room under the plan's storage limit for a backup (${Math.round(free / 1024 ** 2)} MB free, ${Math.round(need / 1024 ** 2)} MB needed)`, 'plan_space')
  }

  /**
   * The free space this backup needs: the database copy, for a full scope the team archive (at most the team's data as
   * last measured, storage.ts TEAM_DATA_KEY, plus what the disk's use changed since), and BACKUP_RESERVE_BYTES; at most
   * BACKUP_MIN_FREE_BYTES, and that without a measurement. A fixed 2 GB stopped every backup on the hosting service's
   * 5 GB disks after an update (two app versions on disk until the prune), with a few MB of team data to copy.
   */
  private neededBytes(scope: 'db' | 'full'): number {
    let db = 0
    for (const f of [this.o.dbFile, `${this.o.dbFile}-wal`]) { try { db += fs.statSync(f).size } catch { /* none */ } }
    let team = 0
    if (scope === 'full') {
      let mark: ReturnType<typeof parseTeamDataMark> = null
      try { const v = getSetting<unknown>(this.o.db, TEAM_DATA_KEY); mark = parseTeamDataMark(typeof v === 'string' ? v : null) } catch { /* no settings */ }
      if (!mark) return BACKUP_MIN_FREE_BYTES
      let used: number | null = null
      try { used = snapshotOf(diskStat(this.o.layout.teamRoot)).usedBytes } catch { /* unreadable: the measurement alone */ }
      team = used === null ? mark.teamBytes : teamDataFrom(mark, used)
    }
    return Math.min(BACKUP_MIN_FREE_BYTES, db + team + BACKUP_RESERVE_BYTES)
  }

  /** A full archive when there is none from the last 7 days (or the chain is long, or `newChain`); otherwise an incremental. */
  private async archiveTeam(id: string, now: Date, newChain: boolean, progress: (f: number) => void): Promise<NonNullable<BackupMeta['team']>> {
    const metas = this.metas()
    const prev = [...metas].reverse().find((m) => m.team)
    const lastFull = [...metas].reverse().find((m) => m.team && !m.team.base)
    if (newChain || !prev || !lastFull || now.getTime() - Date.parse(lastFull.createdAt) >= FULL_EVERY_DAYS * 86400_000) return this.writeTeamArchive(id, null, {}, progress)
    let chainLen = 0
    try { chainLen = this.chain(prev.id).length } catch { return this.writeTeamArchive(id, null, {}, progress) }
    if (chainLen >= retentionDays()) return this.writeTeamArchive(id, null, {}, progress)
    let prevManifest: Manifest
    try { prevManifest = JSON.parse(await fsp.readFile(path.join(this.teamDir(prev.id), 'manifest.json'), 'utf8')) } catch {
      return this.writeTeamArchive(id, null, {}, progress) // previous list is gone: start a new chain
    }
    return this.writeTeamArchive(id, prev.id, prevManifest, progress)
  }

  private async writeTeamArchive(id: string, base: string | null, prevManifest: Manifest, progress: (f: number) => void): Promise<NonNullable<BackupMeta['team']>> {
    const L = this.o.layout
    const dir = this.teamDir(id)
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 })
    await fsp.chmod(L.teamBackupsDir, 0o700).catch(() => {})
    // the folder sync repos first, each as one bundle under its lock (docs/decisions/20261205-folder-sync-purge.md): the
    // live .system/git is then left out of the walk, so a repack or a history swap during the walk cannot break a copy
    const gitDir = path.join(dir, 'git')
    // an incremental: only the repos whose refs changed since the backup it builds on
    const previous = base ? readRefs(path.join(this.teamDir(base), 'git')) ?? undefined : undefined
    // the bundles are a better copy of the histories, not a part a backup can fail on: anything the step throws outside
    // one repo (its temp folder, a lock, refs.json) walks .system/git file by file instead, as before bundles
    let bundled: Bundled | null = null
    try {
      bundled = await (this.o.syncBundles ?? ((d: string, prev: Record<string, string> | undefined) => bundleAll(L.teamRoot, d, { log: this.o.log, previous: prev })))(gitDir, previous)
    } catch (err) {
      this.o.log.warn('backup: the folder histories could not be bundled; their files are walked instead', { err })
      await fsp.rm(gitDir, { recursive: true, force: true })
    }
    // the bundled repos (and what a swap may leave next to them) leave the walk; one that could not be bundled is walked
    const out = bundled ? Object.keys(bundled.refs).flatMap((id) => [`${PRODUCT.systemDir}/git/${id}.git`, `${PRODUCT.systemDir}/git/${id}.git.new`, `${PRODUCT.systemDir}/git/${id}.git.old`]) : []
    const tree = await walkTree(L.teamRoot, out.length ? { ...backupWalk, exclude: [...backupWalk.exclude, ...out] } : backupWalk)
    await this.o.afterWalk?.()
    const now = toManifest(tree.files)
    const { changed, deleted } = diffManifest(prevManifest, now)
    const changedSet = new Set(changed)
    const total = tree.files.filter((f) => changedSet.has(f.rel)).reduce((a, f) => a + f.size, 0) || 1
    let done = 0
    let lastReport = 0
    const entries: TarEntryInput[] = []
    // every folder, also in incrementals (headers only): a folder made since the full archive may still be empty
    for (const d of tree.dirs) entries.push({ name: d.rel, type: 'dir', mode: d.mode, mtimeMs: d.mtimeMs })
    for (const f of tree.files) if (changedSet.has(f.rel)) entries.push({ name: f.rel, type: 'file', source: f.abs })
    let changedWhileReading = 0
    let files = 0
    const archived = new Set<string>()
    const written = await writeAtomic(zstdCompress(tarStream(entries, (w) => {
      files++
      archived.add(w.name)
      done += w.size
      if (w.changedWhileReading) { changedWhileReading++; now[w.name] = { s: -1, m: -1 } } // re-archive next time
      else now[w.name] = { s: w.size, m: Math.floor(w.mtimeMs) }
      if (done - lastReport > 8 * 1024 ** 2) { lastReport = done; progress(Math.min(1, done / total)) }
    })), path.join(dir, 'team.tar.zst'))
    // vanished between the walk and the read: not in this archive, so not in its list either (otherwise the restore
    // check would expect it, and the next backup would not notice when it comes back)
    for (const p of changed) {
      if (archived.has(p)) continue
      delete now[p]
      if (p in prevManifest) deleted.push(p) // the older copy in the chain must not come back on restore
    }
    await fsp.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(now), { mode: 0o600 })
    await fsp.writeFile(path.join(dir, 'deleted.json'), JSON.stringify(deleted), { mode: 0o600 })
    // the folders at this point: a restore removes the ones that were deleted since (empty folders leave no file trace)
    await fsp.writeFile(path.join(dir, 'dirs.json'), JSON.stringify(tree.dirs.map((d) => d.rel)), { mode: 0o600 })
    return { base, archiveSize: written.size + (bundled?.bytes ?? 0), files, bytes: done, deleted: deleted.length, changedWhileReading, ...(bundled?.count ? { gitBundles: bundled.count } : {}) }
  }

  /** ids from the full archive up to `id` (inclusive) */
  chain(id: string): string[] {
    const byId = new Map(this.metas().map((m) => [m.id, m]))
    const out: string[] = []
    let cur = byId.get(id)
    while (cur) {
      out.unshift(cur.id)
      if (!cur.team?.base) break
      cur = byId.get(cur.team.base)
      if (out.length > 1000) throw new BackupError('backup chain loops')
    }
    if (!cur) throw new BackupError(`backup ${id} or one it builds on is missing`)
    return out
  }

  /** Backups inside the retention period and what they build on; with `newest`, also the newest ones (see prune). */
  private retained(metas: BackupMeta[], newest: boolean): Set<string> {
    const cutoff = this.now().getTime() - retentionDays() * 86400_000
    const keep = new Set<string>()
    const byId = new Map(metas.map((m) => [m.id, m]))
    for (const m of metas) if (Date.parse(m.createdAt) >= cutoff) keep.add(m.id)
    if (newest) {
      keep.add(metas.at(-1)!.id)
      const lastTeam = [...metas].reverse().find((m) => m.team)
      if (lastTeam) keep.add(lastTeam.id)
    }
    for (const id of [...keep]) {
      let b = byId.get(id)?.team?.base
      while (b && !keep.has(b)) { keep.add(b); b = byId.get(b)?.team?.base }
    }
    return keep
  }

  /** Delete backups older than the retention period that nothing kept builds on; always keeps the newest. */
  prune(): string[] {
    const metas = this.metas()
    const cutoff = this.now().getTime() - retentionDays() * 86400_000
    const keep = metas.length ? this.retained(metas, true) : new Set<string>()
    const removed: string[] = []
    for (const m of metas) {
      if (keep.has(m.id)) continue
      fs.rmSync(this.teamDir(m.id), { recursive: true, force: true })
      fs.rmSync(this.dbCopy(m.id), { force: true })
      fs.rmSync(this.metaFile(m.id), { force: true })
      removed.push(m.id)
    }
    // copies the migration runner made: the newest PRE_MIGRATE_KEEP_NEWEST stay, and every one from the last
    // PRE_MIGRATE_KEEP_DAYS days (whichever keeps more). The newest one is the copy before the latest migration: the
    // roll-back of an update (mycel-bootstrap's "restore the database backup made before the update") needs it, and it
    // is always among the newest.
    try {
      const preCutoff = this.now().getTime() - PRE_MIGRATE_KEEP_DAYS * 86400_000
      const pre = fs.readdirSync(this.o.layout.dbBackupsDir).filter((n) => n.endsWith('.db') && PRE_MIGRATE_RE.test(n.slice(0, -3)))
        .map((n) => ({ n, t: fs.statSync(path.join(this.o.layout.dbBackupsDir, n)).mtimeMs })).sort((a, b) => a.t - b.t)
      // the roll-back picks the newest by name: that one stays whatever its mtime says
      const newestName = pre.reduce((m, x) => (x.n > m ? x.n : m), '')
      for (const p of pre.slice(0, Math.max(0, pre.length - PRE_MIGRATE_KEEP_NEWEST)).filter((x) => x.n !== newestName)) if (p.t < preCutoff) { fs.rmSync(path.join(this.o.layout.dbBackupsDir, p.n), { force: true }); removed.push(p.n.slice(0, -3)) }
    } catch {}
    removed.push(...this.pruneBeforeRestore(cutoff))
    removed.push(...this.removeUnfinished())
    return removed
  }

  /**
   * What a backup that never finished left behind (the server or the host stopped during the copy): a backup is
   * complete once its data/backups/<id>.json exists (written last, atomically), so the DB copy (`<id>.sqlite`, its
   * `.partial` and their -journal), the team-folder archive (team/.system/backups/<id>/) and the metadata's temporary
   * file of an id without that file are removed, never anything of an id that has it. Only what has not changed for
   * UNFINISHED_GRACE_MS: another process (mycel-ctl backup) may be writing one right now. Runs after every backup
   * (prune) and when the server starts.
   * The team archives fail closed, because their marker is in another tree (data/ and the team folder are set apart):
   * one with its own meta.json (written once the archive is complete) always stays, and none goes when data/backups
   * is missing or cannot be listed (a fresh or restored data folder, a volume not mounted yet, the wrong data dir).
   */
  removeUnfinished(): string[] {
    const L = this.o.layout
    const cutoff = this.now().getTime() - UNFINISHED_GRACE_MS
    const done = (id: string) => fs.existsSync(this.metaFile(id))
    const mtime = (p: string) => { try { return fs.lstatSync(p).mtimeMs } catch { return 0 } }
    // id -> paths of the unfinished backup, and the last time any of them changed
    const found = new Map<string, { paths: string[]; t: number }>()
    const add = (id: string, p: string, t: number) => {
      const e = found.get(id) ?? { paths: [], t: 0 }
      e.paths.push(p); e.t = Math.max(e.t, t)
      found.set(id, e)
    }
    let names: string[] | null = null
    try { names = fs.readdirSync(L.dbBackupsDir) } catch {}
    if (!names) return []
    for (const n of names) {
      const db = UNFINISHED_DB_RE.exec(n)
      if (db && ID_RE.test(db[1]!) && (db[2] || !done(db[1]!))) { add(db[1]!, path.join(L.dbBackupsDir, n), mtime(path.join(L.dbBackupsDir, n))); continue }
      // writeAtomic's temporary file of the metadata (streams.ts): the backup it belongs to finished or not, it is not one
      if (n.startsWith(PRODUCT.tmpPrefix) && n.endsWith('.json.partial') && ID_RE.test(n.slice(PRODUCT.tmpPrefix.length, -'.json.partial'.length))) {
        const id = n.slice(PRODUCT.tmpPrefix.length, -'.json.partial'.length)
        add(id, path.join(L.dbBackupsDir, n), mtime(path.join(L.dbBackupsDir, n)))
      }
    }
    let dirs: fs.Dirent[] = []
    try { dirs = fs.readdirSync(L.teamBackupsDir, { withFileTypes: true }) } catch {}
    for (const d of dirs) {
      if (!d.isDirectory() || !ID_RE.test(d.name) || done(d.name)) continue
      const dir = path.join(L.teamBackupsDir, d.name)
      // a complete archive whose marker data/backups lacks (data/ from an older copy): still the team's file history
      if (fs.existsSync(path.join(dir, 'meta.json'))) continue
      let t = mtime(dir)
      try { for (const n of fs.readdirSync(dir)) t = Math.max(t, mtime(path.join(dir, n))) } catch {}
      add(d.name, dir, t)
    }
    const removed: string[] = []
    for (const [id, e] of found) {
      // the copy of an id may finish between the listing and now: check the marker again right before removing
      if (e.t >= cutoff) continue
      const own = e.paths.filter((p) => !p.endsWith(`${id}.sqlite`) && !p.endsWith(`${id}.sqlite-journal`) && path.dirname(p) !== L.teamBackupsDir)
      const all = done(id) ? own : e.paths
      if (!all.length) continue
      try {
        for (const p of all) fs.rmSync(p, { recursive: true, force: true })
        removed.push(`unfinished:${id}`)
      } catch (err) {
        this.o.log.error('could not remove an unfinished backup', { id, err })
      }
    }
    if (removed.length) this.o.log.warn('removed what unfinished backups left behind', { removed })
    return removed
  }

  /**
   * The DB a restore replaced (data/backups/before-restore-<time>/: app.db and the engine session stashes). Same
   * retention as the other copies, by the time in the name; the newest is always kept, and so is the one the last
   * restore names (restore-result.json). Nothing goes while a restore is staged (restore-pending.json): the next start
   * swaps the DB, and the copies stay as they are until it has.
   */
  private pruneBeforeRestore(cutoff: number): string[] {
    const dir = this.o.layout.dbBackupsDir
    const dataDir = this.o.layout.dataDir
    if (fs.existsSync(path.join(dataDir, 'restore-pending.json'))) return []
    let last: string | null = null
    try {
      const rr = JSON.parse(fs.readFileSync(path.join(dataDir, 'restore-result.json'), 'utf8')) as { previousDb?: unknown }
      if (typeof rr.previousDb === 'string') last = path.basename(rr.previousDb)
    } catch {}
    const removed: string[] = []
    try {
      const copies = fs.readdirSync(dir, { withFileTypes: true })
        .map((d) => ({ n: d.name, dir: d.isDirectory(), m: BEFORE_RESTORE_RE.exec(d.name) }))
        .filter((x) => x.dir && x.m)
        .map((x) => ({ n: x.n, t: Date.parse(`${x.m![1]}-${x.m![2]}-${x.m![3]}T${x.m![4]}:${x.m![5]}:${x.m![6]}Z`) }))
        .filter((x) => Number.isFinite(x.t))
        .sort((a, b) => a.t - b.t)
      for (const c of copies.slice(0, -1)) {
        if (c.t >= cutoff || c.n === last) continue
        try { fs.rmSync(path.join(dir, c.n), { recursive: true, force: true }); removed.push(c.n) } catch (e) {
          this.o.log.error('could not remove an old copy of a replaced database', { dir: c.n, err: e })
        }
      }
    } catch {}
    return removed
  }

  /** Path of the DB copy of a backup id (ours or pre-migrate), or null. */
  dbFileOf(id: string): string | null {
    if (ID_RE.test(id)) { const f = this.dbCopy(id); return fs.existsSync(f) ? f : null }
    if (PRE_MIGRATE_RE.test(id)) { const f = path.join(this.o.layout.dbBackupsDir, `${id}.db`); return fs.existsSync(f) ? f : null }
    return null
  }

  createdAtOf(id: string): string | null {
    return this.list().find((b) => b.id === id)?.createdAt ?? null
  }

  /** Check and stage a DB copy; the swap happens at the next server start (applyPendingRestore). */
  async stageDbRestore(id: string, requestedBy: string | null): Promise<RestorePending> {
    const src = this.dbFileOf(id)
    if (!src) throw new BackupError(`backup ${id} not found`)
    const staged = path.join(this.o.layout.dataDir, 'restore-staged.db')
    await fsp.rm(staged, { force: true })
    await fsp.copyFile(src, staged)
    await fsp.chmod(staged, 0o600)
    // the integrity check reads the whole copy: in a child process, so the server keeps answering (and its watchdog
    // never takes a long restore check for a hang)
    try { await inspectDbCopyAsync(staged) } catch (e) { await fsp.rm(staged, { force: true }); throw e }
    const pending: RestorePending = { format: 1, file: staged, backupId: id, requestedAt: this.now().toISOString(), requestedBy, backupCreatedAt: this.createdAtOf(id), readerLevel: requiredReaderLevelOfFile(staged) }
    await fsp.writeFile(path.join(this.o.layout.dataDir, 'restore-pending.json'), JSON.stringify(pending), { mode: 0o600 })
    return pending
  }

  /**
   * Rebuild the team folder as it was at backup `id` into `dest` (must not exist): full archive, then every
   * incremental in order with its deletions, then a check against the backup's file list. Nothing is written
   * outside `dest`; on any error `dest` is removed.
   */
  async restoreTeamTo(id: string, dest: string, progress: BackupProgress = () => {}): Promise<{ files: number }> {
    if (fs.existsSync(dest)) throw new BackupError(`restore target already exists: ${dest}`)
    return restoreTeamChain(this.chain(id).map((b) => this.teamDir(b)), dest, progress)
  }
}

/**
 * Rebuild a team folder from backup folders (team.tar.zst, deleted.json, manifest.json, dirs.json each), the full
 * archive first, then each incremental in order; the last one's file list and folder list are what `dest` must hold.
 * Used for this server's own backups (restoreTeamTo) and for a chain downloaded from off-site storage (admin.js
 * restore-artifacts, control-plane 3.8.5). `dest` must not exist; on any error it is removed.
 */
export async function restoreTeamChain(dirs: string[], dest: string, progress: BackupProgress = () => {}): Promise<{ files: number }> {
  if (!dirs.length) throw new BackupError('no backup to restore')
  if (fs.existsSync(dest)) throw new BackupError(`restore target already exists: ${dest}`)
  await fsp.mkdir(dest, { recursive: true, mode: 0o700 })
  try {
    for (const [i, dir] of dirs.entries()) {
      progress(i / dirs.length, `archive ${i + 1}/${dirs.length}`)
      // deletions first: they are paths of the previous state, and a deleted file may have become a folder (or the
      // other way round) in this archive
      const deleted: string[] = JSON.parse(await fsp.readFile(path.join(dir, 'deleted.json'), 'utf8'))
      for (const p of deleted) {
        const t = path.join(dest, p)
        if (!t.startsWith(dest + path.sep)) throw new BackupError(`unsafe path in deleted.json: ${p}`)
        await fsp.rm(t, { force: true })
      }
      await extractTar(zstdDecompress(readFileChunks(path.join(dir, 'team.tar.zst'))), dest, { replace: i > 0 })
    }
    const last = dirs.at(-1)!
    const want: Manifest = JSON.parse(await fsp.readFile(path.join(last, 'manifest.json'), 'utf8'))
    // folders: as listed at the last backup (backups made before dirs.json existed have no list: folders stay as layered)
    let wantDirs: string[] | null = null
    try { wantDirs = JSON.parse(await fsp.readFile(path.join(last, 'dirs.json'), 'utf8')) } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
    if (wantDirs) {
      const keep = new Set(wantDirs)
      // deepest first; a folder that still holds files is left for the file check below to report
      for (const d of (await walkTree(dest)).dirs.map((x) => x.rel).filter((r) => !keep.has(r)).reverse()) {
        await fsp.rmdir(path.join(dest, d)).catch(() => {})
      }
      const have = new Set((await walkTree(dest)).dirs.map((x) => x.rel))
      for (const d of wantDirs) if (!have.has(d)) throw new BackupError(`restored folder is missing the folder ${d}`)
    }
    const got = toManifest((await walkTree(dest)).files)
    for (const [p, e] of Object.entries(want)) {
      if (e.s < 0) continue // changed while it was being archived: whatever version made it in is fine
      const g = got[p]
      if (!g || g.s !== e.s) throw new BackupError(`restored folder does not match the backup at ${p}`)
    }
    for (const p of Object.keys(got)) if (!(p in want)) throw new BackupError(`restored folder has a file the backup does not: ${p}`)
    // the folder sync repos, each from its newest bundle along the chain (after the check: they are not in the file list)
    await unbundleChain(dirs, dest, (tar, to) => extractTar(readFileChunks(tar), to).then(() => undefined))
    progress(1, 'done')
    return { files: Object.keys(got).length }
  } catch (e) {
    await fsp.rm(dest, { recursive: true, force: true })
    throw e
  }
}

/**
 * End every sign-in in a restored database copy (every restore path calls this: the admin restore at the next start,
 * `admin.js restore-archive` when it unpacks an archive, and the office `teamax restore-archive` swap). Sign-ins come
 * back with an old DB: someone who signed out, was disabled, changed a stolen password or whose device was revoked
 * after the copy was made would be signed in again. Unused password reset links and invites go too: one used or
 * withdrawn after the copy would work again, and so does the team invite link (revoked). Everyone signs in again; an
 * admin makes new links.
 */
export function endSessions(file: string): void {
  const db = new Database(file)
  try {
    const has = (t: string) => !!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)
    db.transaction(() => {
      db.run('DELETE FROM sessions')
      if (has('password_resets')) db.run('DELETE FROM password_resets WHERE used_at IS NULL')
      // the desktop app's one-time sign-in codes (auth/app-signin.ts): 3 minutes anyway, none survives a restore
      if (has('app_signin_codes')) db.run('DELETE FROM app_signin_codes')
      if (has('invites')) db.run('DELETE FROM invites WHERE used_at IS NULL')
      // the team invite link too (auth/team-links.ts): one revoked after the copy was made would open again, with its
      // old count of uses. Revoked rather than deleted: its address then says "ask for a new link".
      if (has('team_links')) db.run("UPDATE team_links SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), token_enc = NULL WHERE revoked_at IS NULL")
    })()
    db.run('PRAGMA wal_checkpoint(TRUNCATE)') // the copy is moved without side files: nothing may stay in a -wal
  } finally { db.close() }
}

/**
 * Settings rows that belong to this server and the hosting service, not to the team's data: a restore keeps the
 * current ones (or that there are none), whatever the backup holds. The hosting service's speech-to-text key: an older
 * backup must not bring back a key the hosting service has replaced or taken away since. This month's count of its
 * free hours: restoring a backup must not give the month's hours back (credentials/hosted-speech.ts). The grace state
 * of the plan's storage limit: a restore must not give a new 7 days, and an old state must not cut a new period short
 * (system/storage.ts). The key of the error reports' person stand-ins (system/error-reports.ts): a server's own.
 * Whether owners and admins must use two-step sign-in (auth/mfa.ts): only the owner's own switch changes it, never a
 * restore of an older state.
 */
// TEAM_DATA_KEY: the last measurement of the team's data belongs to this disk; an older copy's would charge the team
// every disk change since that backup (system/storage.ts)
export const SERVER_OWN_SETTINGS = [HOSTED_SPEECH_KEY_SETTING, HOSTED_SPEECH_USAGE_SETTING, GRACE_KEY, GRACE_TOLD_KEY, ERROR_REPORT_SALT_SETTING, ADMIN_MFA_SETTING, TEAM_DATA_KEY] as const
const ownIn = SERVER_OWN_SETTINGS.map(() => '?').join(', ')

/** Put the SERVER_OWN_SETTINGS rows of the database `live` (none when it is missing) into the copy `staged`. */
export function keepServerSettings(live: string, staged: string): void {
  let rows: { key: string; value: string }[] = []
  if (fs.existsSync(live)) {
    const d = new Database(live, { readonly: true })
    try { rows = d.query(`SELECT key, value FROM settings WHERE key IN (${ownIn})`).all(...SERVER_OWN_SETTINGS) as typeof rows } finally { d.close() }
  }
  const d = new Database(staged)
  try {
    d.transaction(() => {
      d.query(`DELETE FROM settings WHERE key IN (${ownIn})`).run(...SERVER_OWN_SETTINGS)
      for (const r of rows) d.query('INSERT INTO settings (key, value) VALUES (?, ?)').run(r.key, r.value)
    })()
    d.run('PRAGMA wal_checkpoint(TRUNCATE)') // the copy is moved without side files
  } finally { d.close() }
}

interface FolderRowCopy { id: string; path: string; created_at: string; limited: number }
interface FolderRuleCopy { id: string; folder_id: string; subject_type: string; subject_id: string | null; access: string; updated_by: string | null; updated_at: string; origin: string | null }

const modelOf = (d: Database): string | null => {
  try { return (d.query('SELECT value FROM settings WHERE key = ?').get(FOLDER_ACCESS_MODEL_KEY) as { value: string } | null)?.value ?? null } catch { return null }
}
/** Migrate a database file in place with this build's migrations and post-migration steps (the folder access
 * conversion among them), without the pre-migration copy: the staged backup before a restore, a copy of the live
 * database. Throws as openDb would (SchemaTooNewError for a newer one). */
export function migrateFile(file: string): void {
  const d = new Database(file, { strict: true })
  try {
    d.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;')
    migrate(d, {})
    d.run('PRAGMA wal_checkpoint(TRUNCATE)')
  } finally { d.close() }
}
/** Person rules the folder access conversion wrote (`origin`, C1-A) whose recorded group memberships are not those of
 * this database's people now: after a restore the groups are the backup's. Listed in the restore result (an admin may
 * want to remove such a rule: Admin › Groups warns about the same after a group change). */
export function originMismatches(file: string): { userId: string; path: string }[] {
  const d = new Database(file, { readonly: true })
  try {
    const rows = d.query("SELECT f.path, r.subject_id, r.origin FROM folder_rules r JOIN folders f ON f.id = r.folder_id WHERE r.origin IS NOT NULL AND r.subject_type = 'user'").all() as { path: string; subject_id: string; origin: string }[]
    const out: { userId: string; path: string }[] = []
    for (const r of rows) {
      let groups: { id: string; member: boolean }[] = []
      try { groups = (JSON.parse(r.origin) as { groups?: { id: string; member: boolean }[] }).groups ?? [] } catch { continue }
      if (groups.some((g) => !!d.query('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(g.id, r.subject_id) !== g.member)) out.push({ userId: r.subject_id, path: r.path })
    }
    return out
  } finally { d.close() }
}
/** The name of the converted copy of an unconverted live database, made for the restore and removed after it. */
export const LIVE_CONVERTED_COPY = 'restore-live-converted.db'

/**
 * A database-only restore leaves the team folder as it is now, so the folder permissions stay as they are now too
 * (docs/DECISIONS.md "A database-only restore keeps the folder permissions"): the staged copy gets the current
 * `folders` rows and every rule of the current database, and so the same rules at every path as just before the
 * restore. With the backup's rules a folder made and closed after the backup had no rules and inherited the folder
 * above it (shared/: everyone), and a folder closed after the backup opened again: every member read files that were
 * never theirs (QA TC-195).
 * The backup's folders rows that today's database does not have (by id or by path) stay, without rules, so trash items,
 * versions and groups that point at them keep pointing at something; a row parked with a trashed folder
 * (.system/trash/…) keeps its backup rules, which only decide who sees that trash item and its versions, as at the
 * backup. A group whose folder row goes gets no folder. Call before the swap; throws on any failure (the restore stops).
 * Returns false, changing nothing, when the current database is missing or cannot be read (the restore is the way back
 * from a broken database): then the backup's rules apply and the restore result says so.
 */
export function keepFolderAccess(live: string, staged: string, log?: Pick<Logger, 'error'>): boolean {
  let rows: FolderRowCopy[]
  let rules: FolderRuleCopy[]
  if (!fs.existsSync(live)) return false
  // (docs/DECISIONS.md "Folder access adds up like Google Drive (P2)": both databases are in the additive model before
  // anything is copied. The live one may still be unconverted: a restore staged on an older build, applied at the first
  // start of this one. Then a copy of it is converted and read, never the backup's rules while a live database exists)
  let source = live
  let copy: string | null = null
  let model: string | null
  try {
    const d = new Database(live, { readonly: true })
    try { d.query('SELECT 1 FROM folders LIMIT 1').all(); model = modelOf(d) } finally { d.close() }
  } catch (e) {
    // a broken current database: the restore is the way back from it, with the backup's rules (said in the result)
    log?.error('could not read the folder permissions of the current database; the restored database keeps the backup\'s', { err: e })
    return false
  }
  if (model !== FOLDER_ACCESS_MODEL) {
    // a readable but unconverted current database: its rules must be kept, so a copy that cannot be made stops the
    // restore (the throw), never the backup's rules (review of #787)
    copy = path.join(path.dirname(live), LIVE_CONVERTED_COPY)
    try {
      fs.rmSync(copy, { force: true })
      const w = new Database(live, { readonly: true })
      try { w.query('VACUUM INTO ?').run(copy) } finally { w.close() }
    } catch (e) {
      for (const s of ['', '-wal', '-shm']) try { fs.rmSync(copy + s, { force: true }) } catch { /* the throw below says it */ }
      throw new Error('could not copy the current database to convert its folder permissions; the restore stops', { cause: e })
    }
    source = copy
  }
  try {
    // a converted copy that fails to convert stops the restore (the throw): never the backup's rules here
    if (copy) migrateFile(copy)
    try {
      const d = new Database(source, { readonly: true })
      try {
        if (modelOf(d) !== FOLDER_ACCESS_MODEL) throw new Error('the current database\'s folder permissions are not converted')
        rows = d.query('SELECT id, path, created_at, limited FROM folders').all() as FolderRowCopy[]
        rules = d.query('SELECT id, folder_id, subject_type, subject_id, access, updated_by, updated_at, origin FROM folder_rules').all() as FolderRuleCopy[]
      } finally { d.close() }
    } catch (e) {
      if (copy) throw e
      log?.error('could not read the folder permissions of the current database; the restored database keeps the backup\'s', { err: e })
      return false
    }
  } finally {
    if (copy) for (const s of ['', '-wal', '-shm']) fs.rmSync(copy + s, { force: true })
  }
  const d = new Database(staged)
  try {
    if (modelOf(d) !== FOLDER_ACCESS_MODEL) throw new Error('the restored database\'s folder permissions are not converted')
    d.transaction(() => {
      const ids = new Set(rows.map((r) => r.id))
      const paths = new Set(rows.map((r) => r.path))
      const isParked = (p: string) => p === PRODUCT.systemDir || p.startsWith(`${PRODUCT.systemDir}/`)
      const old = d.query('SELECT id, path FROM folders').all() as { id: string; path: string }[]
      // the backup's rows today's database has no row for (by id or by path) stay; of their rules only a parked row's
      const stays = old.filter((r) => !ids.has(r.id) && !paths.has(r.path))
      const keepRules = new Set(stays.filter((r) => isParked(r.path)).map((r) => r.id))
      for (const r of d.query('SELECT id, folder_id FROM folder_rules').all() as { id: string; folder_id: string }[]) {
        if (!keepRules.has(r.folder_id)) d.query('DELETE FROM folder_rules WHERE id = ?').run(r.id)
      }
      for (const r of old) {
        if (!ids.has(r.id) && !paths.has(r.path)) continue
        // today's row of this id comes back below; a row of another id at one of today's paths goes, and a group that
        // had it as its folder has none (another folder took the path since)
        if (!ids.has(r.id)) d.query('UPDATE groups SET folder_id = NULL WHERE folder_id = ?').run(r.id)
        d.query('DELETE FROM folders WHERE id = ?').run(r.id)
      }
      // the backup's rows that stay without rules and are not parked: not limited either (the same access at every path
      // as just before the restore; a parked one keeps its converted rules and flags)
      for (const r of stays) if (!isParked(r.path)) d.query('UPDATE folders SET limited = 0 WHERE id = ?').run(r.id)
      const insRow = d.query('INSERT INTO folders (id, path, created_at, limited) VALUES (?, ?, ?, ?)')
      for (const r of rows) insRow.run(r.id, r.path, r.created_at, r.limited)
      const insRule = d.query('INSERT OR REPLACE INTO folder_rules (id, folder_id, subject_type, subject_id, access, updated_by, updated_at, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      for (const r of rules) insRule.run(r.id, r.folder_id, r.subject_type, r.subject_id, r.access, r.updated_by, r.updated_at, r.origin)
    })()
    d.run('PRAGMA wal_checkpoint(TRUNCATE)') // the copy is moved without side files
  } finally { d.close() }
  return true
}

/** A copy of the database that leaves the server for the team (archive, archiveUpload: the export) holds no key of the
 * hosting service's: its row goes and its bytes are overwritten (secure_delete). The team's own keys stay (encrypted). */
export function withoutHostingKey(file: string): void {
  const d = new Database(file)
  try {
    d.run('PRAGMA secure_delete = ON')
    d.query('DELETE FROM settings WHERE key = ?').run(HOSTED_SPEECH_KEY_SETTING)
    d.run('PRAGMA wal_checkpoint(TRUNCATE)')
  } finally { d.close() }
}

/**
 * Called by the server at start, BEFORE the DB is opened: if a restore was staged, keep the current DB files in
 * data/backups/before-restore-<time>/ and put the staged copy in place. Failures leave the current DB untouched.
 */

/** What the start that met a staged restore did: put it in place (`applied`), or kept the current database (`error`). */
export interface RestoreOutcome {
  applied: boolean
  backupId?: string
  error?: string
  /** from the staged request: who asked, when, and when the backup was made */
  requestedBy?: string | null
  requestedAt?: string
  backupCreatedAt?: string | null
  /** an applied restore: the folder permissions kept as they were ('kept', keepFolderAccess) or the backup's ('backup':
   * the current database could not be read) */
  folderRules?: 'kept' | 'backup'
}

export function applyPendingRestore(dataDir: string, log: Pick<Logger, 'info' | 'error'>, o: { rename?: (a: string, b: string) => void } = {}): RestoreOutcome {
  const rename = o.rename ?? fs.renameSync
  const pf = path.join(dataDir, 'restore-pending.json')
  if (!fs.existsSync(pf)) return { applied: false }
  let p: RestorePending
  try { p = RestorePending.parse(JSON.parse(fs.readFileSync(pf, 'utf8'))) } catch (e) {
    fs.rmSync(pf, { force: true })
    log.error('restore-pending.json unreadable; restore skipped', { err: e })
    return { applied: false, error: 'unreadable' }
  }
  const result = path.join(dataDir, 'restore-result.json')
  try {
    if (path.dirname(path.resolve(p.file)) !== path.resolve(dataDir) || !fs.existsSync(p.file)) throw new Error('staged copy missing')
    inspectDbCopy(p.file)
    // Sign-ins come back with the old DB: someone who signed out, was disabled or whose device was revoked after the
    // backup would be signed in again. The restore screen says everyone signs in again (design tab 5), so it is so.
    endSessions(p.file)
    const live = path.join(dataDir, 'app.db')
    // the backup in this build's schema first: its own folder rules converted once, with its own people and groups,
    // under the rules they were written in (a backup newer than this build: SchemaTooNewError, the restore stops)
    migrateFile(p.file)
    // the hosting service's key and this month's free hours stay as they are now (SERVER_OWN_SETTINGS)
    try { keepServerSettings(live, p.file) } catch (e) { log.error('could not keep this server\'s own settings in the restored database', { err: e }) }
    // the team folder stays as it is now, so who may open its folders does too (QA TC-195). A failure here stops the
    // restore; only a current database that is missing or cannot be read leaves the backup's rules (said in the result)
    const folderRules: 'kept' | 'backup' = keepFolderAccess(live, p.file, log) ? 'kept' : 'backup'
    let originChanged = 0
    try { originChanged = originMismatches(p.file).length } catch (e) { log.error('could not compare the named folder rules with the restored groups', { err: e }) }
    const keep = path.join(dataDir, 'backups', `before-restore-${stamp(new Date())}`)
    fs.mkdirSync(keep, { recursive: true, mode: 0o700 })
    const moved: string[] = []
    try {
      for (const s of ['', '-wal', '-shm']) if (fs.existsSync(live + s)) { rename(live + s, path.join(keep, 'app.db' + s)); moved.push(s) }
      rename(p.file, live)
    } catch (e) {
      // put the current DB back exactly as it was (never start with no DB, or with a DB and someone else's WAL)
      for (const s of moved.reverse()) {
        try { fs.renameSync(path.join(keep, 'app.db' + s), live + s) } catch (e2) { log.error('could not put the database back after a failed restore', { file: live + s, kept: keep, err: e2 }) }
      }
      // an empty folder left here would be the newest copy and leave the previous real one to the prune
      try { fs.rmdirSync(keep) } catch {}
      throw e
    }
    // engine session stashes belong to the replaced DB: a chat keeps its session id across turns and the stash is
    // overwritten after each one, so a stash could hold turns the restored DB does not have. Kept aside with the old
    // DB; every chat starts its next turn on a fresh session from the restored history.
    const sessions = path.join(dataDir, 'sessions')
    if (fs.existsSync(sessions)) {
      try { rename(sessions, path.join(keep, 'sessions')) } catch (e) {
        log.error('could not move the engine session stashes aside; removing them', { err: e })
        fs.rmSync(sessions, { recursive: true, force: true })
      }
    }
    fs.writeFileSync(result, JSON.stringify({ ok: true, backupId: p.backupId, at: new Date().toISOString(), previousDb: keep, folderRules, ...(originChanged ? { originChanged } : {}) }), { mode: 0o600 })
    log.info('database restored from backup', { backupId: p.backupId, previousDb: keep, folderRules, originChanged })
    return { applied: true, backupId: p.backupId, requestedBy: p.requestedBy, requestedAt: p.requestedAt, backupCreatedAt: p.backupCreatedAt ?? null, folderRules }
  } catch (e) {
    fs.writeFileSync(result, JSON.stringify({ ok: false, backupId: p.backupId, at: new Date().toISOString(), error: (e as Error).message }), { mode: 0o600 })
    log.error('restore failed; the current database was kept', { backupId: p.backupId, err: e })
    return { applied: false, backupId: p.backupId, error: (e as Error).message, requestedBy: p.requestedBy, requestedAt: p.requestedAt, backupCreatedAt: p.backupCreatedAt ?? null }
  } finally {
    fs.rmSync(pf, { force: true })
  }
}

/**
 * The activity log row of a restore the start just applied or failed to apply (`backup.restore`, by the person who asked
 * for it): after the restart Admin › System and the activity log say which backup, made when, put back when and by whom,
 * and whether it worked (QA TC-208: only the toast before the restart said anything). Written into the database the
 * server opened: the restored one, or the kept one when the restore failed. Nothing for a start without a restore.
 */
export function recordRestore(db: Database, r: RestoreOutcome): void {
  if (!r.backupId) return
  const by = r.requestedBy && db.query('SELECT 1 FROM users WHERE id = ?').get(r.requestedBy) ? r.requestedBy : null
  audit(db, {
    actor: by, action: 'backup.restore', target: r.backupId,
    detail: { ok: r.applied, backupCreatedAt: r.backupCreatedAt ?? null, requestedAt: r.requestedAt ?? null, ...(r.applied ? {} : { error: r.error ?? null }) },
  })
}

/** The last restore as the activity log has it (Admin › System › Backups), or null. */
export function lastRestore(db: Database): LastRestore | null {
  const row = db.query("SELECT actor_id, target, detail, at FROM audit_log WHERE action = 'backup.restore' ORDER BY id DESC LIMIT 1").get() as { actor_id: string | null; target: string | null; detail: string | null; at: string } | null
  if (!row || !row.target) return null
  let d: { ok?: unknown; backupCreatedAt?: unknown } = {}
  try { d = JSON.parse(row.detail ?? '{}') } catch {}
  return { backupId: row.target, backupCreatedAt: typeof d.backupCreatedAt === 'string' ? d.backupCreatedAt : null, at: row.at, by: userRef(db, row.actor_id), ok: d.ok !== false }
}
