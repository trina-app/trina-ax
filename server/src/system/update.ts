// Updates without root (design tab 6 "업데이트"). Component G.
//
// A release bundle is a .tar.zst of one version folder: bin/bun, server/ (bundled main.js + migrations), native/,
// web/, manifest.json (sha256 of every file) and, for real releases, manifest.sig (Ed25519, offline release key).
// Staging unpacks it into app/versions/.staging-*, verifies it exactly like root/bootstrap will, and renames it to
// app/versions/<version>. Switching writes app/state.json {previous: <running>, pending: <new>}, points app/current
// at the new folder and restarts; the bootstrap starts the new version, waits for /api/health, and rolls back to
// `previous` when the new version does not come up (it also refuses versions whose files changed since release).
// The DB is never rolled back automatically (tab 6): migrations are additive, a release that is not readable by the
// previous version says so (needsBackupRestoreToRollBack) and then roll-back means restoring the pre-update backup.
//
// Release feed: <feed>/server/<channel>.json + .sig (RELEASE_CHANNEL.feed; docs/INSTALL-LINUX.md "업데이트"), signed with
// the release key (system/release-keys.ts, the same key as the office feed). A feed is used only when server.json
// names one (the Mac installer leaves update.feedUrl null, so a Mac never looks online).
//
// Unsigned bundles: allowed when MYCEL_ALLOW_UNSIGNED=1 (the Linux installer's --allow-unsigned, development bundles),
// or when the version running now is itself unsigned (every Mac role-account install so far: its staging and roll-back
// keep working); a signed install refuses unsigned bundles.
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { UpdateStatus } from '@mycel/shared/api'
import { AppState, BundleManifest, BundleSignature, emptyAppState } from '@mycel/shared/install'
import { SCHEMA_READER_LEVEL } from '../db'
import type { Logger } from '../log'
import { fsyncPath, fsyncTree, readFileChunks, writeAtomic, zstdDecompress } from './streams'
import { extractTar } from './tar'
import { RELEASE_KEYS } from './release-keys'
import { changedMs, FeedRollout, newerHeadSeen } from './rollout'
import { DOWNLOAD_IDLE_MS, downloadDeadline, downloadTotalMs } from '../http/download-deadline'

/** Ed25519 release public keys (base64, raw 32 bytes): system/release-keys.ts. */
export const RELEASE_PUBLIC_KEYS: readonly string[] = RELEASE_KEYS

export class UpdateError extends Error { name = 'UpdateError' }

/**
 * Semver order: numbers compare as numbers, a release is newer than its pre-releases, pre-release identifiers
 * compare one by one (numeric ones as numbers, so rc.10 is newer than rc.9; numeric before text; more identifiers
 * newer when the rest is equal), build metadata (+...) is ignored. -1 / 0 / 1.
 */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const core = v.split('+', 1)[0]!
    const dash = core.indexOf('-')
    const main = dash < 0 ? core : core.slice(0, dash)
    return { nums: main.split('.').map((x) => parseInt(x, 10) || 0), pre: dash < 0 ? undefined : core.slice(dash + 1).split('.') }
  }
  const x = split(a), y = split(b)
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0)
    if (d) return d < 0 ? -1 : 1
  }
  if (!x.pre || !y.pre) return x.pre === y.pre ? 0 : x.pre ? -1 : 1
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i]
    if (p === q) continue
    if (p === undefined) return -1
    if (q === undefined) return 1
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q)
    if (pn && qn) { const d = Number(p) - Number(q); if (d) return d < 0 ? -1 : 1; continue }
    if (pn !== qn) return pn ? -1 : 1
    return p < q ? -1 : 1
  }
  return 0
}

export const keyId = (pubRaw: Uint8Array) => crypto.createHash('sha256').update(pubRaw).digest('hex').slice(0, 16)

function ed25519Key(b64: string): crypto.KeyObject {
  const raw = Buffer.from(b64, 'base64')
  if (raw.length !== 32) throw new UpdateError('release key must be 32 bytes')
  return crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]), format: 'der', type: 'spki' })
}

/** Verify an Ed25519 signature file ({keyId, sig}) over `data` against the given keys. */
export function verifySignature(data: Uint8Array, sigJson: string, keys: readonly string[]): boolean {
  const s = BundleSignature.parse(JSON.parse(sigJson))
  for (const k of keys) {
    if (keyId(Buffer.from(k, 'base64')) !== s.keyId) continue
    return crypto.verify(null, data, ed25519Key(k), Buffer.from(s.sig, 'base64'))
  }
  return false
}

/**
 * Give a version folder the modes mycel-ctl's copyTree / repairTree give it (native/cmd/mycel-ctl/update.go), whatever
 * the umask and the archive's modes: folders 0755, files 0755 when the owner can execute them and 0644 otherwise.
 * Symbolic links are left alone (and never followed). Only what differs is changed; returns how many entries changed.
 * Synchronous: start-up runs it before the server listens (repairVersionModes); a version is a few thousand entries.
 */
export function setVersionModes(root: string): number {
  let changed = 0
  let failed: unknown = null
  const fix = (p: string, st: fs.Stats) => {
    const want = st.isDirectory() ? 0o755 : (st.mode & 0o111 ? 0o755 : 0o644)
    if ((st.mode & 0o7777) === want) return
    // one entry this account cannot change (root-owned) must not leave the rest of the tree as it was
    try { fs.chmodSync(p, want); changed++ } catch (e) { failed ??= e }
  }
  const walk = (dir: string) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!d.isDirectory() && !d.isFile()) continue
      const p = path.join(dir, d.name)
      const st = fs.lstatSync(p)
      if (st.isDirectory()) { fix(p, st); walk(p) } else if (st.isFile()) fix(p, st)
    }
  }
  const st = fs.lstatSync(root)
  if (!st.isDirectory()) return 0
  fix(root, st)
  walk(root)
  if (failed) throw failed
  return changed
}

/**
 * Heal the version folders in `<appDir>/versions` an earlier app-only update left unreadable to the engine account
 * (0.5.6/0.5.7 staged them under the server's umask 027: 0750 folder, 0640/0750 files, so no AI turn could start).
 * main.ts runs it first thing on a Linux install, before migrations and before anything listens, so the bootstrap's
 * health check never sees a version the launcher cannot read: the version that runs now was staged by the previous
 * version's code. Versions kept for Go back are healed too. Only folders this account owns; staging and .partial
 * folders and links are skipped; a failure is logged, never fatal.
 */
export function repairVersionModes(appDir: string | null | undefined, log: Logger): number {
  if (!appDir) return 0
  const versions = path.join(appDir, 'versions')
  let names: string[]
  try { names = fs.readdirSync(versions) } catch { return 0 }
  const uid = process.getuid?.()
  let changed = 0
  // the launcher passes through app/versions too (stage() would make a missing one 0750 under the umask)
  try {
    const st = fs.lstatSync(versions)
    if (st.isDirectory() && (uid === undefined || st.uid === uid) && (st.mode & 0o7777) !== 0o755) { fs.chmodSync(versions, 0o755); changed++ }
  } catch (e) { log.warn('could not repair the modes of app/versions', { err: e }) }
  for (const n of names) {
    if (n.startsWith('.') || n.endsWith('.partial')) continue
    const dir = path.join(versions, n)
    try {
      const st = fs.lstatSync(dir)
      if (!st.isDirectory() || (uid !== undefined && st.uid !== uid)) continue
      const c = setVersionModes(dir)
      if (c > 0) log.warn('version folder modes repaired', { version: n, entries: c })
      changed += c
    } catch (e) {
      log.warn('could not repair the modes of a version folder', { version: n, err: e })
    }
  }
  return changed
}

export interface VerifyOptions { keys: readonly string[]; allowUnsigned: boolean }

/** The same checks root/bootstrap makes before it starts a version (native/cmd/mycel-bootstrap). */
export async function verifyBundleDir(dir: string, o: VerifyOptions): Promise<BundleManifest> {
  const raw = await fsp.readFile(path.join(dir, 'manifest.json'))
  const m = BundleManifest.parse(JSON.parse(raw.toString('utf8')))
  const sigFile = path.join(dir, 'manifest.sig')
  if (fs.existsSync(sigFile)) {
    if (o.keys.length || !o.allowUnsigned) {
      if (!verifySignature(raw, await fsp.readFile(sigFile, 'utf8'), o.keys)) throw new UpdateError('release signature does not verify')
    }
  } else if (!o.allowUnsigned) {
    throw new UpdateError('bundle is not signed')
  }
  const seen = new Set<string>()
  async function walk(rel: string) {
    for (const d of await fsp.readdir(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name
      if (r === 'manifest.json' || r === 'manifest.sig') continue
      if (d.isSymbolicLink()) throw new UpdateError(`symlink in bundle: ${r}`)
      if (d.isDirectory()) { await walk(r); continue }
      if (!d.isFile()) throw new UpdateError(`not a regular file: ${r}`)
      const want = m.files[r]
      if (!want) throw new UpdateError(`file not in manifest: ${r}`)
      const h = crypto.createHash('sha256')
      let n = 0
      for await (const c of readFileChunks(path.join(dir, r))) { h.update(c); n += c.byteLength }
      if (n !== want.size || h.digest('hex') !== want.sha256) throw new UpdateError(`file changed since release: ${r}`)
      seen.add(r)
    }
  }
  await walk('')
  for (const r of Object.keys(m.files)) if (!seen.has(r)) throw new UpdateError(`file missing: ${r}`)
  return m
}

/** Highest min_compatible_reader among a bundle's migrations (a roll-back below it needs the DB backup). */
export function bundleReaderLevel(dir: string): number {
  let lvl = 1
  try {
    for (const n of fs.readdirSync(path.join(dir, 'server', 'migrations'))) {
      if (!n.endsWith('.sql')) continue
      const head = fs.readFileSync(path.join(dir, 'server', 'migrations', n), 'utf8').slice(0, 400)
      const m = /--\s*min_compatible_reader:\s*(\d+)/.exec(head)
      if (m) lvl = Math.max(lvl, parseInt(m[1]!, 10))
    }
  } catch {}
  return lvl
}

export const ReleaseFeed = z.object({
  version: z.string(),
  minFrom: z.string().nullable().default(null),
  urgent: z.boolean().default(false),
  needsRoot: z.boolean().default(false),
  notes: z.string().default(''),
  publishedAt: z.string(),
  bundles: z.array(z.object({ os: z.string(), arch: z.string(), url: z.url(), sha256: z.string(), size: z.number().int() })),
  /** staged roll-out for self-installed servers (absent = everyone): an install takes the release automatically when
   * sha256(salt + install id)'s first two bytes % 100 < percent, the percent moving over time with `ramp`
   * (system/rollout.ts). Read leniently: one that does not read is none, never a reason to refuse the feed. the hosted
   * cloud ignores it (the control plane picks). */
  rollout: FeedRollout,
  /** the oldest release with this release's root files (scripts/release/publish-server.ts, feeds from 0.2.19 on):
   * root/VERSION older than it needs the root update, one at it or newer does not, whatever needsRoot says (that is
   * for the updaters of 0.2.18 and older then; releaseNeedsRoot) */
  rootSince: z.string().optional(),
  /** the reader level of this release's build (scripts/release/publish-server.ts: the highest min_compatible_reader
   * among its migrations, which is its SCHEMA_READER_LEVEL, db.ts): it opens a database that needs that level or less.
   * A server whose database needs more never takes it (releaseCanRead). Read leniently: absent or unreadable = unknown */
  minReaderRequired: z.number().int().min(1).optional().catch(undefined),
})
export type ReleaseFeed = z.infer<typeof ReleaseFeed>

const VERSION_NAME = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,49}$/

/**
 * Does this server need root for the release (`sudo mycel-ctl update`, the root update timer)? rootSince names the
 * oldest release with this release's root files, so root/VERSION (`rootVersion`, null when unknown) older than it
 * needs root and one at it or newer has them. needsRoot only compared with the channel heads it was published over,
 * which a server that skipped a release can miss (update audit 2026-11-01 P4: root files of 0.2.17, a 0.2.18 that
 * changed them, a 0.2.19 that did not), and in a feed with rootSince it is kept true for the updaters of 0.2.18 and
 * older, which read nothing else (scripts/release/publish-server.ts, 0.2.19 review S3): it is not read then. A feed
 * without rootSince keeps the old meaning. The same rule as native/cmd/mycel-ctl/update.go rootNeeded.
 */
export function releaseNeedsRoot(feed: Pick<ReleaseFeed, 'needsRoot' | 'rootSince'>, rootVersion: string | null): boolean {
  if (!feed.rootSince) return feed.needsRoot
  if (!VERSION_NAME.test(feed.rootSince) || !rootVersion || !VERSION_NAME.test(rootVersion)) return true
  return compareVersions(rootVersion, feed.rootSince) < 0
}

/** Is this install in the release's roll-out? (system/rollout.ts, the rule every updater shares) */
export { inRollout } from './rollout'

export interface UpdateManagerOptions {
  appDir: string | null
  dataDir: string
  version: string
  channel: 'stable' | 'beta'
  feedUrl: string | null
  log: Logger
  keys?: readonly string[]
  /** test installs and development bundles have no release signature. Absent: MYCEL_ALLOW_UNSIGNED=1, or the running
   * version is itself unsigned (see the header) */
  allowUnsigned?: boolean
  env?: Record<string, string | undefined>
  fetch?: typeof fetch
  /** how long one feed request may take (default 10 s); a host that drops packets must not hang the check */
  feedTimeoutMs?: number
  /** tests: shorter bundle download deadlines (default http/download-deadline.ts: 120 s without data, 10 min + 250 KB/s) */
  downloadIdleMs?: number
  downloadTotalMs?: number
  /** the root-owned folder of the install (root/VERSION: the root files' version, releaseNeedsRoot); null in dev */
  rootDir?: string | null
  /** the reader level the database needs now (db.ts requiredReaderLevel); absent: not checked (a Go back is offered) */
  dbReaderLevel?: () => number
}

interface CheckRecord { at: string; feed: ReleaseFeed | null; error: string | null }

export class UpdateManager {
  constructor(private o: UpdateManagerOptions) {}

  get installed() { return this.o.appDir !== null }
  /** a release feed is configured and this build can verify it (else checkFeed() only records why not) */
  get feedUsable() { return !!this.o.feedUrl && this.keys.length > 0 }
  private get keys() { return this.o.keys ?? RELEASE_PUBLIC_KEYS }
  private get allowUnsigned() {
    if (this.o.allowUnsigned !== undefined) return this.o.allowUnsigned
    if (this.keys.length === 0 || (this.o.env ?? process.env).MYCEL_ALLOW_UNSIGNED === '1') return true
    return !this.runningSigned()
  }
  /** the version folder that runs now carries a release signature */
  runningSigned(): boolean {
    if (!this.o.appDir) return false
    const cur = this.currentLinkTarget() ?? this.o.version
    return fs.existsSync(path.join(this.versionsDir(), cur, 'manifest.sig'))
  }
  private versionsDir() { return path.join(this.o.appDir!, 'versions') }
  /** root/VERSION (the version the root files came from), null when there is none or it cannot be read */
  rootVersion(): string | null {
    if (!this.o.rootDir) return null
    try { const v = fs.readFileSync(path.join(this.o.rootDir, 'VERSION'), 'utf8').trim(); return VERSION_NAME.test(v) ? v : null } catch { return null }
  }
  /** the release needs root on this server (releaseNeedsRoot with this install's root/VERSION) */
  needsRoot(feed: Pick<ReleaseFeed, 'needsRoot' | 'rootSince'>): boolean { return releaseNeedsRoot(feed, this.rootVersion()) }
  private stateFile() { return path.join(this.o.appDir!, 'state.json') }
  private checkFile() { return path.join(this.o.dataDir, 'update-check.json') }
  /** the newest head a hold or resume changed (system/rollout.ts changedAt) seen on this feed: kept apart from the last
   * check, so heads of other versions in between cannot make an older copy of it count again */
  private seenFile() { return path.join(this.o.dataDir, 'update-seen-head.json') }

  readState(): AppState {
    if (!this.o.appDir) return emptyAppState()
    try { return AppState.parse(JSON.parse(fs.readFileSync(this.stateFile(), 'utf8'))) } catch { return emptyAppState() }
  }

  private writeState(s: AppState) {
    const tmp = this.stateFile() + '.tmp'
    const fd = fs.openSync(tmp, 'w', 0o640)
    try {
      fs.writeSync(fd, JSON.stringify(s, null, 2) + '\n')
      fs.fsyncSync(fd)
    } finally { fs.closeSync(fd) }
    fs.renameSync(tmp, this.stateFile())
  }

  /** The version app/current points to (null in dev). */
  currentLinkTarget(): string | null {
    if (!this.o.appDir) return null
    try { return path.basename(fs.readlinkSync(path.join(this.o.appDir, 'current'))) } catch { return null }
  }

  stagedVersions(): string[] {
    if (!this.o.appDir) return []
    try { return fs.readdirSync(this.versionsDir()).filter((n) => !n.startsWith('.') && fs.existsSync(path.join(this.versionsDir(), n, 'manifest.json'))) } catch { return [] }
  }

  private lastCheck(): CheckRecord | null {
    try { return JSON.parse(fs.readFileSync(this.checkFile(), 'utf8')) } catch { return null }
  }

  status(): UpdateStatus {
    const st = this.readState()
    let available: UpdateStatus['available'] = null
    // a staged copy that cannot open the database (a try that rolled back left it) is not offered: its button would only
    // be refused; the feed's release says what waits (hold cannot_read)
    const newer = this.stagedVersions().filter((v) => compareVersions(v, this.o.version) > 0 && this.canRead(v)).sort(compareVersions).at(-1)
    if (newer) {
      const dir = path.join(this.versionsDir(), newer)
      let notes = ''
      try { notes = fs.readFileSync(path.join(dir, 'RELEASE_NOTES.md'), 'utf8').slice(0, 20_000) } catch {}
      let publishedAt = new Date(0).toISOString()
      try { publishedAt = BundleManifest.parse(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))).createdAt } catch {}
      available = { version: newer, notes, publishedAt, needsBackupRestoreToRollBack: bundleReaderLevel(dir) > SCHEMA_READER_LEVEL }
    }
    const chk = this.lastCheck()
    if (!available && chk?.feed && compareVersions(chk.feed.version, this.o.version) > 0) {
      available = { version: chk.feed.version, notes: chk.feed.notes, publishedAt: chk.feed.publishedAt, needsBackupRestoreToRollBack: false }
    }
    const prev = st.previous && st.previous !== this.o.version && this.stagedVersions().includes(st.previous) ? st.previous : null
    const needsRoot = !!(available && chk?.feed && chk.feed.version === available.version && this.needsRoot(chk.feed))
    return { current: this.o.version, channel: this.o.channel, available, lastCheckedAt: chk?.at ?? null, previous: prev, ...(prev ? { previousNeedsRestore: !this.canRead(prev) } : {}), feed: this.feedUsable, needsRoot, ...(this.feedUsable && chk?.error ? { checkFailed: true } : {}) }
  }

  /** Can this staged version open the database as it is now? Its bundle's highest min_compatible_reader is its reader
   * level (each raise of SCHEMA_READER_LEVEL comes with a migration that declares it, db.ts); the database needs the
   * highest of its applied migrations. Unknown (no check given): yes. QA TC-336: 0.4.0 (level 4) was offered after
   * 0.5.0 had migrated to level 6, and only bounced back. */
  canRead(version: string): boolean {
    if (!this.o.appDir || !this.o.dbReaderLevel) return true
    return bundleReaderLevel(path.join(this.versionsDir(), version)) >= this.o.dbReaderLevel()
  }

  /** Can this release open the database as it is now? A database migrated by a build of a higher reader level (a dev
   * build, 0.5.3-dev.x at level 7, under a stable 0.5.3 at level 6 that sorts after it) is refused by it at start
   * (exit 75), and the bootstrap rolls back: installing it only restarts the server for nothing. The feed's
   * minReaderRequired says the release's level; a copy staged here says it too (canRead). Unknown: yes. */
  releaseCanRead(f: Pick<ReleaseFeed, 'version' | 'minReaderRequired'>): boolean {
    if (!this.o.dbReaderLevel) return true
    if (f.minReaderRequired !== undefined && f.minReaderRequired < this.o.dbReaderLevel()) return false
    return !this.stagedVersions().includes(f.version) || this.canRead(f.version)
  }

  /** The last verified feed check (null = never checked or it failed). */
  lastFeed(): ReleaseFeed | null { return this.lastCheck()?.feed ?? null }
  /** why the last look at the feed failed (offline, HTTP error, a signature that does not verify); null: it worked */
  lastCheckError(): string | null { return this.lastCheck()?.error ?? null }

  /** Unpack a bundle archive (.tar.zst) into app/versions/<version> after verifying it. */
  async stage(archive: string): Promise<BundleManifest> {
    if (!this.o.appDir) throw new UpdateError('updates are only possible on an installed server')
    const staging = path.join(this.versionsDir(), `.staging-${crypto.randomBytes(6).toString('hex')}`)
    await fsp.mkdir(staging, { recursive: true, mode: 0o755 })
    try {
      await extractTar(zstdDecompress(readFileChunks(archive)), staging)
      // the server runs with umask 027 (native/cmd/mycel-ctl/supervise_linux.go, server.service.in): mkdir and the
      // unpacked files took it, so the folder came out 0750 and its files 0640/0750 (0.5.7 on potenlab). The launcher and
      // the engine sandbox run as another account and bind app/current/native/mycel-bridge: every AI turn failed.
      setVersionModes(staging)
      const m = await verifyBundleDir(staging, { keys: this.keys, allowUnsigned: this.allowUnsigned })
      const dest = path.join(this.versionsDir(), m.version)
      if (fs.existsSync(dest)) {
        await verifyBundleDir(dest, { keys: this.keys, allowUnsigned: this.allowUnsigned }) // already there and intact
        setVersionModes(dest) // staged by an older version under the umask
        await fsp.rm(staging, { recursive: true, force: true })
        return m
      }
      // versions/ is the server's, but the launcher and the engine sandbox (another account) read app/current/native:
      // setVersionModes above, as mycel-ctl's copyTree does on the root path
      // on disk before it gets its name: after a power loss, a version folder whose files never reached the disk fails
      // the bootstrap's check and the server rolls back to a version that may not read the migrated DB (QA TC-279)
      await fsyncTree(staging)
      await fsp.rename(staging, dest)
      await fsyncPath(this.versionsDir())
      this.o.log.info('update staged', { version: m.version })
      return m
    } catch (e) {
      await fsp.rm(staging, { recursive: true, force: true })
      throw e
    }
  }

  /**
   * Point app/current at `version` and record it as pending; the caller restarts the server afterwards (the bootstrap
   * then health-checks the new version and rolls back if needed).
   */
  async switchTo(version: string): Promise<{ from: string; to: string }> {
    if (!this.o.appDir) throw new UpdateError('updates are only possible on an installed server')
    // a version is a folder name in app/versions/: never a path ("../x", "a/b")
    if (!BundleManifest.shape.version.safeParse(version).success) throw new UpdateError(`not a version name: ${JSON.stringify(version)}`)
    if (version === this.o.version) throw new UpdateError(`version ${version} is already running`)
    const dir = path.join(this.versionsDir(), version)
    if (!fs.existsSync(dir)) throw new UpdateError(`version ${version} is not staged`)
    // touched first (its ctime moves to now): the old-version prune (system/prune.ts) leaves a folder changed in the last
    // hour (an older version; a newer one: 24 hours), so a staged version switched to again (Roll back, `admin.js switch
    // <older>`) is not removed meanwhile
    try { const t = new Date(); fs.lutimesSync(dir, t, t) } catch {}
    await verifyBundleDir(dir, { keys: this.keys, allowUnsigned: this.allowUnsigned })
    const st = this.readState()
    const from = this.currentLinkTarget() ?? this.o.version
    st.previous = from
    st.current = from
    st.pending = version
    st.pendingSince = new Date().toISOString()
    st.attempts = 0
    this.writeState(st)
    const tmp = path.join(this.o.appDir, `.current-${process.pid}`)
    fs.rmSync(tmp, { force: true })
    fs.symlinkSync(path.join('versions', version), tmp)
    fs.renameSync(tmp, path.join(this.o.appDir, 'current'))
    await fsyncPath(this.o.appDir) // state.json and app/current: the restart that follows must find both after a power loss
    this.o.log.info('update switched', { from, to: version })
    return { from, to: version }
  }

  /** Roll back to the version kept in state.previous. */
  async rollBack(): Promise<{ from: string; to: string }> {
    const prev = this.status().previous
    if (!prev) throw new UpdateError('there is no previous version to go back to')
    if (!this.canRead(prev)) throw new UpdateError(`version ${prev} cannot read the database ${this.o.version} has updated; going back to it needs the backup made before the update (docs/BACKUP-RESTORE.md#going-back-to-the-version-before-an-update-linux)`)
    return this.switchTo(prev)
  }

  /** Fetch and verify the release feed; records the result for status(). */
  async checkFeed(): Promise<ReleaseFeed | null> {
    const rec: CheckRecord = { at: new Date().toISOString(), feed: null, error: null }
    try {
      if (!this.o.feedUrl) throw new UpdateError('no release feed configured')
      if (!this.keys.length) throw new UpdateError('no release signing key in this build; remote updates are disabled')
      const f = this.o.fetch ?? fetch
      const signal = AbortSignal.timeout(this.o.feedTimeoutMs ?? 10_000)
      const [body, sig] = await Promise.all([
        f(this.o.feedUrl, { redirect: 'error', signal }).then(async (r) => { if (!r.ok) throw new UpdateError(`feed: HTTP ${r.status}`); return new Uint8Array(await r.arrayBuffer()) }),
        f(this.o.feedUrl + '.sig', { redirect: 'error', signal }).then(async (r) => { if (!r.ok) throw new UpdateError(`feed signature: HTTP ${r.status}`); return r.text() }),
      ])
      if (!verifySignature(body, sig, this.keys)) throw new UpdateError('release feed signature does not verify')
      const got = ReleaseFeed.parse(JSON.parse(Buffer.from(body).toString('utf8')))
      // an older copy of a head this server has already seen changed (a hold or resume, system/rollout.ts changedAt):
      // not taken, so a copy served again cannot lift a hold (the last verified feed stands)
      let seen: { url?: string; version?: string; changedAt?: string } | null = null
      try { seen = JSON.parse(fs.readFileSync(this.seenFile(), 'utf8')) } catch {}
      const seenHere = seen && seen.url === this.o.feedUrl && typeof seen.version === 'string' ? { version: seen.version, rollout: { changedAt: seen.changedAt } } : null
      if (seenHere && newerHeadSeen(seenHere, got)) {
        this.o.log.warn('update check: the feed answered with an older copy of this release; not taken', { version: got.version, changedAt: got.rollout?.changedAt ?? null, seen: seen!.changedAt ?? null })
        throw new UpdateError(`the feed answered with an older copy of release ${got.version} (a newer one, changed ${seen!.changedAt}, was seen)`)
      }
      // kept until a newer version's changed head: an older version's head served in between does not reset it
      if (got.rollout?.changedAt && (!seenHere || compareVersions(got.version, seenHere.version) > 0 || (got.version === seenHere.version && changedMs(got.rollout) > changedMs(seenHere.rollout)))) {
        // a record that cannot be written loses the protection only, never the check
        const tmp = `${this.seenFile()}.tmp-${process.pid}`
        try {
          fs.mkdirSync(this.o.dataDir, { recursive: true, mode: 0o700 })
          fs.writeFileSync(tmp, JSON.stringify({ url: this.o.feedUrl, version: got.version, changedAt: got.rollout.changedAt }), { mode: 0o600 })
          fs.renameSync(tmp, this.seenFile())
        } catch (e) { fs.rmSync(tmp, { force: true }); this.o.log.warn('update check: the seen head could not be kept', { error: String(e).slice(0, 200) }) }
      }
      rec.feed = got
    } catch (e) {
      rec.error = (e as Error).message
      // a failed look is not news that the release is gone: the record keeps the last verified feed (the return value stays null)
      rec.feed = this.lastCheck()?.feed ?? null
    }
    fs.mkdirSync(this.o.dataDir, { recursive: true, mode: 0o700 })
    fs.writeFileSync(this.checkFile(), JSON.stringify(rec), { mode: 0o600 })
    if (rec.error) this.o.log.warn('update check failed', { error: rec.error })
    return rec.error ? null : rec.feed
  }

  /** Download the bundle of a verified feed entry for this machine and stage it. */
  async download(feed: ReleaseFeed, progress: (f: number) => void = () => {}): Promise<BundleManifest> {
    const os = process.platform === 'darwin' ? 'darwin' : process.platform
    const arch = process.arch === 'arm64' ? 'arm64' : 'amd64'
    const b = feed.bundles.find((x) => x.os === os && x.arch === arch)
    if (!b) throw new UpdateError(`release ${feed.version} has no bundle for ${os}-${arch}`)
    if (!b.url.startsWith('https://')) throw new UpdateError('bundle URL must be https')
    // a connection that stops sending would hold the update job, and with it the system operations lock (backup,
    // restore, export, update), until a restart: it throws DownloadStalled after DOWNLOAD_IDLE_MS without data or
    // downloadTotalMs in all (writeAtomic removes the partial file)
    const dl = downloadDeadline({ idleMs: this.o.downloadIdleMs ?? DOWNLOAD_IDLE_MS, totalMs: this.o.downloadTotalMs ?? downloadTotalMs(b.size) })
    const file = path.join(this.o.dataDir, 'updates', `${feed.version}.tar.zst`)
    let w: { size: number; sha256: string }
    try {
      const r = await (this.o.fetch ?? fetch)(b.url, { redirect: 'follow', signal: dl.signal })
      if (!r.ok || !r.body) throw new UpdateError(`download: HTTP ${r.status}`)
      let n = 0
      const body = r.body as unknown as AsyncIterable<Uint8Array>
      w = await writeAtomic((async function* () { for await (const c of body) { dl.tick(); n += c.byteLength; if (n > b.size) throw new UpdateError('download larger than announced'); progress(n / b.size); yield c } })(), file)
    } catch (e) {
      throw dl.stalled() ?? e
    } finally { dl.done() }
    if (w.sha256 !== b.sha256) { await fsp.rm(file, { force: true }); throw new UpdateError('download does not match the release hash') }
    try { return await this.stage(file) } finally { await fsp.rm(file, { force: true }) }
  }

  /** Last update outcomes recorded by the bootstrap (newest last). */
  history() { return this.readState().history }
}
