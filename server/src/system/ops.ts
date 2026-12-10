// Operations service of component G: diagnostics (tab 7 "진단 화면"), the menubar status file (tab 6 "상태 읽기"),
// the nightly backup schedule, and the managers for backups and updates. One instance per server (routes/system.ts).
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CheckStatus, ConnectionStatus, DiagnosticCheck, Diagnostics, Locale } from '@mycel/shared/api'
import { UpdateCheckRecord } from '@mycel/shared/api'
import { FirewallStatus, PfStatus, type StatusFile } from '@mycel/shared/install'
import { PRODUCT, type LauncherStatus } from '@mycel/shared'
import { getSetting, getTeamSettings, installId, setSetting, teamDefaultLocale, teamTimeZone } from '../admin/settings'
import type { AppContext } from '../context'
import { allowedCredentialKinds, DEFAULT_PROXY_PORT, isManaged } from '../app-config'
import { teamCredentialSummary } from '../credentials/resolve'
import { Vault } from '../credentials/vault'
import { engineSandboxProfile, findCodexBin } from '../config'
import { safeOpsReadiness } from '../safe-ops/ready'
import { safeOpsEnabled } from '../safe-ops/runner'
import { REJECTED_KEY, tokenFile } from '../proxy/subscription'
import { BackupManager } from './backup'
import { checkEngines, type EngineLogin } from './engines'
import { codexLoginState, launcherStatus } from '../native'
import { connectionStatus } from './connection'
import { diskSpaceOrUnknown, primeDiskSpace, resolveLayout, type InstallLayout } from './layout'
import { M as MAC_M, tr, uptimeText } from './messages'
import { engineSockets, maxSocketPathBytes, probeSocket, tooLongSockets, underSandboxDeniedTmp } from './sockets'
import { compareVersions, UpdateManager, type ReleaseFeed } from './update'
import { requiredReaderLevel } from '../db'
import { rolloutTurn } from './rollout'
import { lastPrune, PRUNE_FIRST_MS, pruneVersions, PRUNE_TEXT, type PruneResult } from './prune'
import { SYSTEM_PACKAGES_TEXT, systemPackagesDiagnostic } from './system-packages'
import { TEAM_WRITES_TEXT, teamWritesMode } from '../policy/pinned'
import { diskPlanCheck } from './disk-plan'
import { configurePlan, currentPlan, effectiveConcurrency, planDiskBytes, planFileProblem } from './limits'
import { configureNotices, currentNotices, noticesFileProblem } from './managed'
import { feature, hostKind, isHosted } from './deployment'
import { pruneOld } from './retention'
import { errorReports } from './error-reports'
import { cleanDevenv } from './devenv-clean'
import { busyOwners, srtConfig } from '../devenv/srt/runner'
import { activityFacts, configureActivityStore } from './activity'
import { absoluteFloor, cappedSnapshot, configureStorageGuard, levelOf, planView, reserveBytes, snapshotOf, storageState, StorageMonitor, timeIn } from './storage'
import { hostMessages, ML } from './messages-linux'
import { runsOnWsl } from './wsl'
import { audit } from '../admin/audit'
import { autoCheckNote, withoutUrlQueries, autoUpdateDecision, DEFAULT_UPDATE_WINDOW, nextWindow, runUpdate, settleUpdateJob, updateWindowAnswer, type AutoCheckCode, type AutoCheckFacts } from './update-job'
import { zonedParts } from './time-zone'
import { refreshWindowsApp, WINDOWS_EVERY_MS, WINDOWS_FIRST_MS, WINDOWS_TEXT, windowsAppFeedOf, windowsDiagnostic, type WindowsAppResult } from './windows-app'
import { getChatRuntime } from '../chat/runtime'
import { egressSettled, egressStatus, EXIT_ADDRESS_URL, exitAddressCheckOff } from '../tools/egress'
import { diskStat, unknownChanged } from './disk-stat'
import { notifyStorageFilling } from '../notifications/service'
import { PUSH_SECRETS_TEXT, pushSecretsProblem } from '../notifications/push-secrets'
import { syncGit } from '../sync/git'
import { bundleSyncRepos, syncUpkeep } from '../sync/rewrite'
import { SYNC_TEXT } from '../sync/messages'

/** the bootstrap's history detail of a version kept although the AI engine could not start on this server
 * (native/cmd/mycel-bootstrap/enginecheck.go engineHostDetail; the same words) */
export const ENGINE_HOST_DETAIL = 'kept, but the AI engine could not start on this server: '

/** after a failed nightly backup, the next try waits this long */
export const DAILY_BACKUP_RETRY_MS = 60 * 60_000

const RANK: Record<CheckStatus, number> = { ok: 0, unknown: 1, warn: 2, fail: 3 }
export const worst = (xs: CheckStatus[]): CheckStatus => xs.reduce<CheckStatus>((a, b) => (RANK[b] > RANK[a] ? b : a), 'ok')

export interface OpsOptions {
  /** override for tests */
  layout?: InstallLayout
  engines?: () => Promise<EngineLogin[]>
  /** run `tmutil isexcluded` (prod only) */
  tmutil?: (p: string) => Promise<boolean | null>
  now?: () => Date
  allowUnsignedUpdates?: boolean
  /** folder with cron.deny / at.deny (tests; macOS /var/at, Linux /etc) */
  atDir?: string
  /** which diagnostics an installed server shows (tests; default process.platform): darwin = pf, LaunchDaemons, Time
   * Machine; linux = nftables, systemd, the launcher's sandbox report */
  platform?: NodeJS.Platform
  /** the launcher's status report (tests) */
  launcherStatus?: (sock: string) => Promise<LauncherStatus | null>
  /** /proc/sys (tests): kernel.yama.ptrace_scope, user.max_user_namespaces */
  procSysDir?: string
  /** planned restart after an automatic update (tests; default: SIGTERM to this process, the bootstrap starts it again) */
  restart?: (why: string) => void
}

/** Reported failures of the desktop app's office-network direct connection (POST /api/connect-info/lan-failure). */
export type LanFailureCode = 'unreachable' | 'cert_mismatch' | 'timeout'
/** A firewall reason as one plain line for the Health line: an older `mycel-ctl` wrote nft's whole answer (the echoed
 * command and its "^^^^^" marker, QA TC-310) into the status file. The full text stays in the firewall timer's journal. */
export const oneLineReason = (why: string): string => {
  const line = (why.split('\n')[0] ?? '').replace(/\s*\(nft list: [^)]*$/, '').replace(/\bError:\s*/g, '').trim()
  return line || 'not loaded'
}

const LAN_FAILURE_WINDOW_MS = 24 * 3600_000
const LAN_FAILURE_PER_SESSION_MS = 3600_000

export class OpsService {
  readonly layout: InstallLayout
  /** sessionId -> last counted failure time; failures in the last 24 h (memory only: a restart starts over) */
  private lanBySession = new Map<string, number>()
  private lanFailures: { at: number; code: LanFailureCode }[] = []
  readonly backups: BackupManager
  readonly updates: UpdateManager
  readonly storage: StorageMonitor
  private engineCache: { at: number; v: EngineLogin[]; stamp: string } | null = null
  private timers: ReturnType<typeof setInterval>[] = []
  /** the one maintenance operation running now (backup / restore / update / export), routes/system.ts and autoUpdateTick */
  private busy: string | null = null

  constructor(private ctx: AppContext, private o: OpsOptions = {}) {
    this.layout = o.layout ?? resolveLayout(ctx.config)
    // F2 / trial auto-stop: the idle clock survives a restart and an instance stop (system/activity.ts)
    configureActivityStore(this.layout.statusDir)
    // the root-owned plan file of an installed server (system/limits.ts); $MYCEL_PLAN_FILE wins
    configurePlan({ file: this.layout.planFile, log: ctx.log.child({ c: 'plan' }) })
    // the operator's notices for the web banner (system/managed.ts); $MYCEL_NOTICES_FILE wins
    configureNotices({ file: this.layout.noticesFile, log: ctx.log.child({ c: 'notices' }) })
    // folder sync repos go as bundles, each under its repo's lock (sync/rewrite.ts)
    this.backups = new BackupManager({ db: ctx.db, dbFile: path.join(ctx.config.dataDir, 'app.db'), layout: this.layout, log: ctx.log.child({ c: 'backup' }), version: ctx.version, now: o.now, syncBundles: (dir, previous) => bundleSyncRepos(ctx, dir, previous) })
    this.updates = new UpdateManager({
      appDir: this.layout.appDir, dataDir: ctx.config.dataDir, version: ctx.version, channel: ctx.config.update.channel,
      feedUrl: ctx.config.update.feedUrl, log: ctx.log.child({ c: 'update' }), allowUnsigned: o.allowUnsignedUpdates, rootDir: this.layout.rootDir,
      dbReaderLevel: () => requiredReaderLevel(ctx.db),
    })
    // the team disk (system/storage.ts): writes are refused near full where the resource limits apply; the grace state
    // of a team over its plan's limit is kept in the settings table
    // where statfs cannot be believed (an Intel Mac, disk-stat.ts), df runs once now in the background, so the first
    // upload or chat turn after a start already has a free-space answer
    void primeDiskSpace(this.layout.dataDir)
    void primeDiskSpace(this.layout.teamRoot)
    configureStorageGuard({
      root: this.layout.teamRoot, now: o.now ? () => this.now().getTime() : undefined,
      store: { get: (k) => getSetting<string | null>(ctx.db, k) ?? null, set: (k, v) => setSetting(ctx.db, k, v) },
    })
    this.storage = new StorageMonitor({
      db: ctx.db, teamRoot: this.layout.teamRoot, dataDir: this.layout.dataDir, appDir: this.layout.appDir, now: o.now ? () => this.now().getTime() : undefined,
      absoluteRule: () => !(this.platform() === 'linux' && ctx.config.mode === 'prod'),
      audit: (detail, action = 'storage.warn') => audit(ctx.db, { actor: null, action, target: null, detail }),
      record: (threshold, percent, roomsBytes, at) => notifyStorageFilling(ctx, threshold, percent, roomsBytes, at),
      notify: (m) => {
        try {
          const admins = ctx.db.query("SELECT id, locale FROM users WHERE role IN ('owner','admin') AND status = 'active' AND deleted_at IS NULL").all() as { id: string; locale: Locale | null }[]
          for (const u of admins) ctx.services.realtime.publish(u.id, { type: 'notice', data: { level: 'warn', code: 'storage_warn', message: m[u.locale ?? 'en'] ?? m.en } })
        } catch (e) { ctx.log.warn('could not tell the admins about the storage', { err: e }) }
      },
    })
  }

  private now() { return this.o.now?.() ?? new Date() }

  /** the language of the person who started a job (job-runner.ts) */
  private jobLocale(userId: string | null): Locale {
    const u = userId ? (this.ctx.db.query('SELECT locale FROM users WHERE id = ?').get(userId) as { locale: Locale | null } | null) : null
    return u?.locale ?? teamDefaultLocale(this.ctx.db)
  }

  /** Take the maintenance lock (false: another operation runs). */
  tryLock(name: string): boolean { if (this.busy) return false; this.busy = name; return true }
  unlock() { this.busy = null }
  get busyWith() { return this.busy }

  /** This server applies app-only releases by itself (Linux self-host: server.json update.auto, never the hosted cloud). */
  get autoUpdates(): boolean { return !!this.ctx.config.update.auto && feature(this.ctx.config, 'selfUpdate') && this.updates.installed }

  /** The team's update window and when it next opens, for the update status (Admin Home says when an automatic update
   * will install). Only while automatic updates are on. */
  updateWindowStatus(): { window: string; timeZone: string; nextWindow: { at: string; day: 'now' | 'today' | 'tomorrow' } | null } | null {
    if (!this.autoUpdates) return null
    const tz = teamTimeZone(this.ctx.db)
    const a = updateWindowAnswer(getTeamSettings(this.ctx.db), tz)
    const n = nextWindow(a.window, this.now(), tz)
    return { window: a.window, timeZone: tz, nextWindow: n ? { at: n.at.toISOString(), day: n.day } : null }
  }

  /** What holds the available release back from installing by itself, from the very decision the automatic update makes
   * (autoUpdateDecision), the window and running answers aside. null: nothing (or nothing to install). */
  updateHold(): 'cannot_read' | 'paused' | 'rollout' | 'failed' | 'root_failed' | null {
    try {
      const feed = this.updates.lastFeed()
      if (!feed || !this.updates.installed) return null
      // a release that cannot open this database says so before any failure it caused (root's tries of it, before
      // mycel-ctl checked the reader level, ended in a roll-back and a hold)
      const canRead = this.updates.releaseCanRead(feed)
      if (!canRead && compareVersions(feed.version, this.ctx.version) > 0) return 'cannot_read'
      const rootHold = this.rootUpdateFailure()?.version ?? null
      if (rootHold && rootHold === feed.version) return 'root_failed'
      let last: { version: string; at: string } | null = null
      try { last = JSON.parse(fs.readFileSync(this.autoFile(), 'utf8')) } catch {}
      const d = autoUpdateDecision({ feed, current: this.ctx.version, installId: installId(this.ctx.db), now: this.now(), tz: teamTimeZone(this.ctx.db),
        window: null, running: 0, history: this.updates.history(), lastAttempt: last, rootVersion: this.updates.rootVersion(), rootHold, ignoreWindow: true,
        channel: this.ctx.config.update.channel, canRead })
      return d.go ? null : d.why === 'cannot_read' ? 'cannot_read' : d.why === 'paused' ? 'paused' : d.why === 'rollout' ? 'rollout' : d.why === 'held' ? 'failed' : null
    } catch { return null }
  }

  /** Why the available release is on hold after a failed try (hold failed / root_failed): the detail the bootstrap
   * recorded for its last failed try, else root's. null: none recorded. (QA TC-3843) */
  updateHoldReason(): string | null {
    try {
      const feed = this.updates.lastFeed()
      if (!feed) return null
      const v = feed.version
      const rootFail = this.rootUpdateFailure()
      const within = (at: string) => this.now().getTime() - Date.parse(at) < 7 * 86_400_000
      const h = [...this.updates.history()].reverse().find((x) => within(x.at) && x.result !== 'ok' && (x.to === v || (x.result === 'rolled_back' && x.from === v)) && x.detail)
      let detail = h?.detail ?? null
      if (!detail && rootFail?.version === v) {
        try { const j = JSON.parse(fs.readFileSync(path.join(this.layout.rootDir!, 'update-failed.json'), 'utf8')) as { detail?: unknown }; detail = typeof j.detail === 'string' && j.detail ? j.detail : null } catch {}
      }
      return detail ? (detail.length > 300 ? `${detail.slice(0, 299)}…` : detail) : null
    } catch { return null }
  }

  private pausedLogged: string | null = null
  private autoFile() { return path.join(this.ctx.config.dataDir, 'update-auto.json') }

  /** One automatic-update check (hourly): the feed, the roll-out, the team's update window, no running answer; then the
   * same run as "update now". Returns what it decided (tests, the log). Every outcome leaves one plain reason with its
   * time in the log and in data/update-auto-check.json (UpdateStatus.lastChecks.app), so an admin can tell why a newer
   * release did not install (autoCheckNote). */
  async autoUpdateTick(): Promise<string> {
    let feed: ReleaseFeed | null = null
    const note = (code: AutoCheckCode, extra: Partial<AutoCheckFacts> = {}): string => {
      this.noteAutoCheck(code, feed, extra)
      return code
    }
    if (!this.autoUpdates) return note('off')
    if (!this.updates.feedUsable) return note('no_feed')
    feed = await this.updates.checkFeed()
    if (!feed) return note('no_feed', { feedError: this.updates.lastCheckError() })
    const decide = () => {
      let last: { version: string; at: string } | null = null
      try { last = JSON.parse(fs.readFileSync(this.autoFile(), 'utf8')) } catch {}
      const s = getTeamSettings(this.ctx.db)
      return autoUpdateDecision({ feed, current: this.ctx.version, installId: installId(this.ctx.db), now: this.now(), tz: teamTimeZone(this.ctx.db),
        window: s.updateWindow, running: this.queue().running, history: this.updates.history(), lastAttempt: last, rootVersion: this.updates.rootVersion(),
        rootHold: this.rootUpdateFailure()?.version ?? null, channel: this.ctx.config.update.channel, canRead: !feed || this.updates.releaseCanRead(feed) })
    }
    const first = decide()
    const log = this.ctx.log.child({ c: 'update' })
    // said once per hold, not at every hourly check
    const pausedKey = feed?.rollout?.hold ? `${feed.version} ${feed.rollout.hold.at}` : null
    if (!first.go && first.why === 'paused' && feed?.rollout?.hold && this.pausedLogged !== pausedKey) {
      this.pausedLogged = pausedKey
      log.info('automatic update: the publisher paused this release; not installing it', { version: feed.version, since: feed.rollout.hold.at, reason: feed.rollout.hold.reason })
    }
    if (!first.go) return note(first.why)
    if (!await this.lockAfterPrune('update')) {
      log.info('automatic update: another operation runs, trying again in an hour', { to: first.version, holder: this.busy })
      note('locked', { holder: this.busy })
      return 'busy'
    }
    // decided again with the lock held: waiting for a prune may have taken the clock past the team's window, or answers
    // may have started meanwhile (an update now would interrupt them)
    const d = decide()
    if (!d.go) {
      this.unlock()
      log.info('automatic update: not now after all', { to: first.version, why: d.why })
      return note(d.why)
    }
    log.info('automatic update', { to: d.version })
    try {
      await runUpdate({ updates: this.updates, backups: this.backups, running: () => this.queue().running, locale: teamDefaultLocale(this.ctx.db),
        restart: (why) => {
          // remembered before the restart: when the bootstrap rolls it back, this version waits 7 days (update-job.ts)
          fs.writeFileSync(this.autoFile(), JSON.stringify({ version: d.version, at: this.now().toISOString() }), { mode: 0o600 })
          // the check's record too, before the restart (after it, the bootstrap's health check decides; a roll-back
          // shows at the next check as held, with the bootstrap's reason)
          note('updated')
          if (this.o.restart) this.o.restart(why)
          else setTimeout(() => process.kill(process.pid, 'SIGTERM'), 1500)
        } }, d.version, { staged: false, rollback: false })
      return 'updated'
    } catch (e) {
      log.warn('automatic update failed', { to: d.version, err: String(e).slice(0, 300) })
      return note('failed', { error: e instanceof Error ? e.message : String(e) })
    } finally { this.unlock() }
  }

  private autoCheckFile() { return path.join(this.ctx.config.dataDir, 'update-auto-check.json') }

  /** Keep and log one automatic check's reason (autoUpdateTick). A record that cannot be written loses the status
   * line only, never the check. */
  private noteAutoCheck(code: AutoCheckCode, feed: ReleaseFeed | null, extra: Partial<AutoCheckFacts>) {
    const facts: AutoCheckFacts = { current: this.ctx.version, version: feed?.version ?? null, ...extra }
    try {
      if (code === 'outside_window' || code === 'busy') {
        const w = this.updateWindowStatus()
        facts.window = w?.window ?? null
        facts.timeZone = w?.timeZone
        facts.nextWindowAt = w ? w.nextWindow?.at ?? null : undefined
        facts.running = this.queue().running
      }
      if (code === 'rollout') facts.turnAt = this.rolloutTurnAt()
      if (code === 'held') {
        facts.rootHold = !!feed && this.rootUpdateFailure()?.version === feed.version
        facts.holdReason = this.updateHoldReason()
      }
    } catch {}
    const n = autoCheckNote(code, facts)
    const rec: UpdateCheckRecord = { at: this.now().toISOString(), result: n.result, reason: n.reason }
    const log = this.ctx.log.child({ c: 'update' })
    if (n.result === 'failed') log.warn(`automatic update check: ${n.reason}`, { result: code })
    else log.info(`automatic update check: ${n.reason}`, { result: code })
    const tmp = `${this.autoCheckFile()}.tmp-${process.pid}`
    try {
      fs.mkdirSync(this.ctx.config.dataDir, { recursive: true, mode: 0o700 })
      fs.writeFileSync(tmp, JSON.stringify({ ...rec, code }), { mode: 0o600 })
      fs.renameSync(tmp, this.autoCheckFile())
    } catch (e) { fs.rmSync(tmp, { force: true }); log.warn('automatic update check: its record could not be kept', { err: String(e).slice(0, 200) }) }
  }

  /** What each automatic updater decided at its last check, and why (UpdateStatus.lastChecks): this server's own hourly
   * check (data/update-auto-check.json) and the root update timer's last run (root/update-last.json, root's file 0644,
   * native/cmd/mycel-ctl update.go noteLast). undefined without automatic updates. */
  lastAutoChecks(): { app: UpdateCheckRecord | null; root: UpdateCheckRecord | null } | undefined {
    if (!feature(this.ctx.config, 'selfUpdate') || (!this.autoUpdates && !this.rootUpdateSettings())) return undefined
    const read = (file: string | null): UpdateCheckRecord | null => {
      if (!file) return null
      try {
        const st = fs.lstatSync(file)
        if (!st.isFile() || st.size > 16 << 10) return null
        const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
        const reason = typeof j.reason === 'string' ? j.reason : typeof j.detail === 'string' ? j.detail : ''
        const clean = withoutUrlQueries(reason)
        const r = UpdateCheckRecord.safeParse({ at: j.at, result: j.result, reason: clean.length > 300 ? `${clean.slice(0, 299)}…` : clean, ...(j.scheduled === true ? { scheduled: true } : {}) })
        return r.success ? r.data : null
      } catch { return null }
    }
    return { app: this.autoUpdates ? read(this.autoCheckFile()) : null, root: read(this.layout.rootDir ? path.join(this.layout.rootDir, 'update-last.json') : null) }
  }

  /** When the feed's newer release reaches this server's automatic updates in its staged roll-out (system/rollout.ts),
   * while it waits for that: an ISO time, or null when this feed's roll-out leaves the server out. undefined when nothing
   * waits (no newer release, already this server's turn, no roll-out, the hosted cloud). Only shown (UpdateStatus
   * turnAt); autoUpdateDecision and the root update timer decide, and "update now" does not wait. */
  rolloutTurnAt(): string | null | undefined {
    if (!feature(this.ctx.config, 'selfUpdate')) return undefined
    const f = this.updates.lastFeed()
    if (!f || compareVersions(f.version, this.ctx.version) <= 0) return undefined
    const t = rolloutTurn(f, installId(this.ctx.db), { now: this.now(), channel: this.ctx.config.update.channel })
    return t.wait ? t.at?.toISOString() ?? null : undefined
  }

  /** A Linux server (self-installed or a hosted tenant): the feed this server takes its Windows desktop app from
   * (system/windows-app.ts), else null */
  windowsAppFeed(): string | null {
    if (!this.layout.appDir) return null
    return windowsAppFeedOf(this.ctx.config, this.platform())
  }

  /** The Windows app of this server's release into data/downloads, for the desks' app (system/windows-app.ts); null
   * where this server does not do that. */
  async refreshWindowsApp(o: { force?: boolean } = {}): Promise<WindowsAppResult | null> {
    const feed = this.windowsAppFeed()
    if (!feed) return null
    const log = this.ctx.log.child({ c: 'update' })
    return refreshWindowsApp({ dataDir: this.ctx.config.dataDir, version: this.ctx.version, channel: this.ctx.config.update.channel, feed, force: o.force, log: (line) => log.info(line) })
  }

  /** the prune that holds the lock now (seconds): lockAfterPrune waits for it */
  private pruning: Promise<PruneResult | null> | null = null

  /** Remove old version and engine folders (system/prune.ts) under the maintenance lock; null when another operation
   * runs or there is nothing to prune here (dev, office mode). */
  async pruneOldVersions(): Promise<PruneResult | null> {
    if (!this.layout.appDir || this.ctx.config.office) return null
    if (!this.tryLock('prune')) return null
    const run = (async () => {
      try {
        return await pruneVersions({ appDir: this.layout.appDir!, running: this.ctx.version, dataDir: this.ctx.config.dataDir, now: () => this.now(), log: this.ctx.log.child({ c: 'update' }) })
      } finally { this.unlock() }
    })()
    this.pruning = run
    let r: PruneResult | null = null
    try { return (r = await run) } finally {
      if (this.pruning === run) this.pruning = null
      // a removed version leaves the plan's figure now, not at the next hourly measurement (system/storage.ts)
      if (r?.removed.length) void this.storage.measure().catch((e) => this.ctx.log.warn('storage measurement failed', { err: e }))
    }
  }

  /** The lock for `name`, after a prune that holds it now has finished (it takes seconds; an automatic update that found
   * it busy would wait an hour for its next try). false: another operation holds it. */
  async lockAfterPrune(name: string): Promise<boolean> {
    if (this.busy === 'prune' && this.pruning) await this.pruning.catch(() => null)
    return this.tryLock(name)
  }

  /** A Linux self-install's update switches (root/install.json, root 0644: autoUpdate, allowUnsigned) and whether the root
   * update timer is enabled (systemd's link timers.target.wants/<id>-update.timer; null without systemd). null when
   * there is no install.json (dev, the Mac). Only shown; the root tool decides (`mycel-ctl auto-update`, `allow-unsigned`). */
  rootUpdateSettings(): { autoUpdate: boolean; allowUnsigned: boolean; timerEnabled: boolean | null } | null {
    const L = this.layout
    if (!L.rootDir) return null
    let j: unknown
    try { j = JSON.parse(fs.readFileSync(path.join(L.rootDir, 'install.json'), 'utf8')) } catch { return null }
    if (!j || typeof j !== 'object' || Array.isArray(j)) return null
    const o = j as Record<string, unknown>
    const id = typeof o.id === 'string' && /^[a-z][a-z0-9-]{0,30}$/.test(o.id) ? o.id : null
    const timerEnabled = o.systemd === false || !id ? null : fs.existsSync(path.join(L.unitDir, 'timers.target.wants', `${id}-update.timer`))
    return { autoUpdate: o.autoUpdate === true, allowUnsigned: o.allowUnsigned === true, timerEnabled }
  }

  /** The release whose update by root failed or was rolled back here (root/update-failed.json, root's file 0644,
   * native/cmd/mycel-ctl/schedule.go; 0.2.19 review S1), its hold over or not: the root update timer tries it again
   * itself, so the app's own updater leaves it (autoUpdateDecision rootHold). null when there is none. */
  rootUpdateFailure(): { version: string; rolledBack: boolean; until: Date } | null {
    const L = this.layout
    if (!L.rootDir) return null
    let j: unknown
    try { j = JSON.parse(fs.readFileSync(path.join(L.rootDir, 'update-failed.json'), 'utf8')) } catch { return null }
    if (!j || typeof j !== 'object' || Array.isArray(j)) return null
    const o = j as Record<string, unknown>
    const until = typeof o.until === 'string' ? new Date(o.until) : null
    if (typeof o.version !== 'string' || !/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,49}$/.test(o.version) || !until || Number.isNaN(until.getTime())) return null
    // this server runs that version (or a newer one) with root files of it or newer: that update went through, whatever
    // the file says (QA TC-334: 0.4.0's updater reported a roll-back while the bootstrap went forward to 0.5.0 again).
    // mycel-ctl removes such a file at its next run (schedule.go readHold).
    const root = this.updates.rootVersion()
    if (compareVersions(this.ctx.version, o.version) >= 0 && root && compareVersions(root, o.version) >= 0) return null
    return { version: o.version, rolledBack: o.result === 'rolled_back', until }
  }

  /** rootUpdateFailure while its hold lasts (one that ends more than a week and an hour ahead does not count, like
   * mycel-ctl: the clock went back a long way). Only shown; mycel-ctl decides. */
  rootUpdateHold(): { version: string; rolledBack: boolean; until: Date } | null {
    const h = this.rootUpdateFailure()
    if (!h) return null
    const left = h.until.getTime() - this.now().getTime()
    return left > 0 && left <= 7 * 86_400_000 + 3600_000 ? h : null
  }

  /** role-account install: the engine runs as another account (launcher LaunchDaemon) */
  get roleAccount() { return this.ctx.config.mode === 'prod' && this.ctx.config.engine.agentUid !== undefined && this.ctx.config.engine.agentUid !== process.getuid?.() }

  async engines(): Promise<EngineLogin[]> {
    if (this.o.engines) return this.o.engines()
    // the subscription token's state changes without a restart (stored again, refused by the upstream): part of the key
    const stamp = this.tokenStamp()
    if (this.engineCache && Date.now() - this.engineCache.at < 5 * 60_000 && this.engineCache.stamp === stamp) return this.engineCache.v
    const cfg = this.ctx.config.engine
    const which = (n: string) => { for (const d of (process.env.PATH ?? '').split(':').concat(['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local', 'bin')])) { const p = path.join(d, n); if (fs.existsSync(p)) return p } return null }
    const allowed = allowedCredentialKinds(this.ctx.config)
    const v = await checkEngines({
      authMode: cfg.authMode, roleAccount: this.roleAccount,
      ...(isManaged(this.ctx.config) ? { managed: { 'claude-code': teamCredentialSummary(this.ctx.db, 'anthropic', allowed), codex: teamCredentialSummary(this.ctx.db, 'openai', allowed) } } : {}),
      claudeBin: cfg.claudeBin ?? this.ctx.engineConfig.claudeBin ?? which('claude'),
      // Every production install uses only its configured executable; dev shares the runtime/admin resolver.
      codexBin: this.ctx.config.mode === 'prod' ? cfg.codexBin ?? null : findCodexBin(cfg.codexBin),
      secretsDir: this.layout.secretsDir,
      db: this.ctx.db,
      ...(this.roleAccount ? { codexLogin: () => codexLoginState(cfg.launcherSock ?? path.join(this.ctx.engineConfig.runDir, 'launcher.sock')) } : {}),
    })
    this.engineCache = { at: Date.now(), v, stamp }
    return v
  }

  private tokenStamp(): string {
    let f = 'none', r = 'none'
    try { const st = fs.lstatSync(tokenFile(this.layout.secretsDir)); f = `${st.ino}:${st.size}:${st.mtimeMs}` } catch {}
    try { r = (this.ctx.db.query('SELECT value FROM settings WHERE key = ?').get(REJECTED_KEY) as { value: string } | null)?.value ?? 'none' } catch {}
    // managed: any change of an AI connection (added, refused, limited, removed)
    let c = 'none'
    try { const x = this.ctx.db.query('SELECT COUNT(*) AS n, MAX(updated_at) AS u, MAX(COALESCE(limited_until, \'\')) AS l FROM engine_credentials').get() as { n: number; u: string | null; l: string }; c = `${x.n}:${x.u}:${x.l}` } catch {}
    return `${f}|${r}|${c}`
  }

  queue(): Diagnostics['queue'] {
    let running = 0, queued = 0, concurrency = 3
    try {
      for (const r of this.ctx.db.query("SELECT status, COUNT(*) AS n FROM turns WHERE status IN ('running','queued') GROUP BY status").all() as { status: string; n: number }[]) {
        if (r.status === 'running') running = r.n
        else queued = r.n
      }
      // the same number the queue uses: min(admin setting, plan), system/limits.ts
      concurrency = effectiveConcurrency(this.ctx.db)
    } catch {}
    try {
      const rt = getChatRuntime(this.ctx)
      return { running: rt.runningCount(), queued: rt.queuedCount(), concurrency, ...rt.queueDiagnostics() }
    } catch { return { running, queued, concurrency } }
  }

  connection(): ConnectionStatus { return connectionStatus(this.ctx) }

  private pfStatus(): PfStatus | null {
    try { return PfStatus.parse(JSON.parse(fs.readFileSync(this.layout.pfStatusFile, 'utf8'))) } catch { return null }
  }

  private launcherPlist(): string | null {
    if (!this.layout.label) return null
    try { return fs.readFileSync(path.join(this.layout.launchDaemonsDir, `${this.layout.label}.launcher.plist`), 'utf8') } catch { return null }
  }

  /**
   * A desktop app found the office address but could not use it (design tab 4 / 6 "응용 프로그램 방화벽"). Counted
   * once per session per hour, so one laptop retrying every minute is one failure. Returns whether it was counted.
   */
  recordLanFailure(sessionId: string, code: LanFailureCode): boolean {
    const now = this.now().getTime()
    const last = this.lanBySession.get(sessionId)
    if (last !== undefined && now - last < LAN_FAILURE_PER_SESSION_MS) return false
    this.lanBySession.set(sessionId, now)
    this.lanFailures.push({ at: now, code })
    this.pruneLan(now)
    return true
  }
  private pruneLan(now: number) {
    this.lanFailures = this.lanFailures.filter((f) => now - f.at < LAN_FAILURE_WINDOW_MS).slice(-1000)
    for (const [k, at] of this.lanBySession) if (now - at >= LAN_FAILURE_PER_SESSION_MS) this.lanBySession.delete(k)
  }
  lanFailureSummary(): { total: number; byCode: Record<LanFailureCode, number> } {
    this.pruneLan(this.now().getTime())
    const byCode: Record<LanFailureCode, number> = { unreachable: 0, cert_mismatch: 0, timeout: 0 }
    for (const f of this.lanFailures) byCode[f.code]++
    return { total: this.lanFailures.length, byCode }
  }

  private async tmExcluded(p: string): Promise<boolean | null> {
    if (this.o.tmutil) return this.o.tmutil(p)
    if (process.platform !== 'darwin' || !fs.existsSync('/usr/bin/tmutil')) return null
    try {
      const pr = Bun.spawn(['/usr/bin/tmutil', 'isexcluded', p], { stdout: 'pipe', stderr: 'ignore' })
      const out = await new Response(pr.stdout).text()
      await pr.exited
      return /\[Excluded\]/.test(out)
    } catch { return null }
  }

  private platform(): NodeJS.Platform { return this.o.platform ?? process.platform }

  async diagnostics(locale: Locale): Promise<Diagnostics> {
    const L = this.layout
    // the Mac's wording as it always was; a Linux server and the hosted cloud get theirs (system/messages-linux.ts)
    const host = hostKind(this.ctx.config, this.platform())
    // a Linux server inside WSL on a Windows PC: no office network reaches it (system/wsl.ts)
    const M = hostMessages(host, { id: L.label ?? path.basename(L.base), base: L.base, wsl: host === 'linux' && runsOnWsl(this.platform()) })
    const t = (x: Parameters<typeof tr>[1]) => tr(locale, x)
    const checks: DiagnosticCheck[] = []
    const add = (id: string, group: string, label: string, status: CheckStatus, detail: string | null) => checks.push({ id, group, label, status, detail })
    // a step still ahead, not a problem (DiagnosticCheck.pending): `unknown`, so it counts toward no overall status (a
    // brand-new team that has not connected an AI is in setup, not failing: QA 0.38.3 on new hosted teams)
    const ahead = (id: string, group: string, label: string, pending: 'setup' | 'scheduled', detail: string) => checks.push({ id, group, label, status: 'unknown', detail, pending })
    const prod = this.ctx.config.mode === 'prod'

    add('server', 'server', t(M.server), 'ok', t(M.serverDetail(this.ctx.version, uptimeText((Date.now() - this.ctx.startedAt) / 1000, locale))))
    // plan.json / notices.json that did not parse: the previous values stay in force (system/limits.ts, managed.ts)
    const managedBad = [['plan.json', planFileProblem()], ['notices.json', noticesFileProblem()]] as const
    for (const [file, p] of managedBad) if (p) add(`managed.${file.split('.')[0]}`, 'server', t(ML.managedFiles), 'warn', t(ML.managedFileBad(file, p.error.slice(0, 120), host === 'hosted')))
    // the push secrets' folder (notifications/push-secrets.ts): open to other accounts, no phone or browser can register
    // for notifications, and a member's phone says only that the server is unavailable (QA TC-6929). Shown when wrong
    const pushDir = pushSecretsProblem({ dataDir: this.ctx.config.dataDir, teamRoot: this.ctx.config.teamRoot, secrets: path.join(this.ctx.config.dataDir, 'secrets', 'push') })
    if (pushDir) add('push_secrets', 'server', t(PUSH_SECRETS_TEXT.label), 'warn', t(PUSH_SECRETS_TEXT.problem(pushDir, host === 'hosted')))
    // team-file writes on a fallback (policy/pinned.ts: no held-folder calls on this system): shown only then
    try { const df = teamWritesMode(); if (df.kind !== 'ffi') add('file_writes', 'server', t(TEAM_WRITES_TEXT.label), 'warn', t(TEAM_WRITES_TEXT.fallback(df.kind))) } catch (e) { add('file_writes', 'server', t(TEAM_WRITES_TEXT.label), 'fail', t(TEAM_WRITES_TEXT.fallback(String((e as Error)?.message ?? e).slice(0, 160)))) }
    // the folder sync (server/src/sync/git.ts): no usable git turns it off; a git below 2.43 is said with its version
    const sg = syncGit()
    if (sg.state === 'missing') add('folder_sync', 'server', t(SYNC_TEXT.label), 'warn', t(SYNC_TEXT.missing))
    else if (sg.state === 'old') add('folder_sync', 'server', t(SYNC_TEXT.label), 'warn', t(SYNC_TEXT.old(sg.version)))
    else if (!sg.attrTree) add('folder_sync', 'server', t(SYNC_TEXT.label), 'ok', t(SYNC_TEXT.version(sg.version)))

    // connection. Without the relay the line says what the server knows: a public address set up (tunnel.host, the
    // server's own domain; never the relay's team address) or the office network only (QA: a Linux server behind a
    // Cloudflare tunnel said "office only")
    const c = this.connection()
    const pub = c.publicAddress ?? null
    const relay = this.ctx.config.office ? { s: 'ok' as const, d: t(pub ? M.relayOfficePublic(pub) : M.relayOffice) }
      : c.mode === 'direct-only' || c.state === 'not_registered' || c.state === 'disabled'
      ? pub ? { s: 'ok' as const, d: t(M.relayPublic(pub)) } : { s: 'warn' as const, d: t(M.relayOff) }
      : c.state === 'connected' ? { s: 'ok' as const, d: c.address }
      : c.state === 'connecting' ? { s: 'warn' as const, d: t(M.relayConnecting) }
      : c.state === 'replaced' ? { s: 'fail' as const, d: t(M.relayReplaced) }
      : { s: 'fail' as const, d: t(M.relayOffline) }
    add('relay', 'relay', t(M.relay), relay.s, relay.d)

    // this server's public exit address (tools/egress.ts), where it is learned (installed servers, office Macs): known or
    // not and from where, never the address itself. Unknown: every web address the AI opens asks, and scheduled tasks
    // open none (QA 0.2.12 N5). Right after a start the first check gets its moment.
    if (prod || this.ctx.config.office) {
      await egressSettled(this.ctx)
      const ex = egressStatus(this.ctx)
      const families = [ex.ipv4 ? 'IPv4' : '', ex.ipv6 ? 'IPv6' : ''].filter(Boolean).join(', ')
      if (ex.known) add('exit_address', 'connection', t(M.exitAddress), 'ok', t(families ? M.exitAddressKnown(families) : M.exitAddressKnownRelay))
      else if (exitAddressCheckOff()) add('exit_address', 'connection', t(M.exitAddress), 'warn', t(M.exitAddressOff(`${PRODUCT.envPrefix}EXIT_ADDRESS_CHECK=off`)))
      else add('exit_address', 'connection', t(M.exitAddress), 'warn', t(M.exitAddressUnknown(EXIT_ADDRESS_URL)))
    }

    // disk (tab 7 "디스크 단계")
    // null: the free space could not be read (system/disk-stat.ts): a warning, not an error that stops the whole report
    // (and with it the menubar status file)
    await Promise.all([primeDiskSpace(L.teamRoot), primeDiskSpace(L.dataDir)])
    const read = (where: string) => {
      let error: unknown = null
      const d = diskSpaceOrUnknown(where, (err) => { error = err })
      // once per change, not on every diagnostics or menubar status run
      if (unknownChanged(`ops:${where}`, d === null)) {
        if (d === null) this.ctx.log.warn('could not read the free disk space', { where, err: error })
        else this.ctx.log.info('the free disk space can be read again', { where })
      }
      return d
    }
    const team = read(L.teamRoot), data = read(L.dataDir)
    const diskCheck = (id: string, label: string, d: { free: number; total: number } | null) => {
      if (!d) return add(id, 'disk', label, 'warn', t(M.diskUnknown))
      const pct = d.total ? Math.round((d.free / d.total) * 100) : 0
      const ro = absoluteFloor(d.total)
      if (d.free < ro) add(id, 'disk', label, 'fail', t(M.diskReadOnly(d.free)))
      else if (pct < 15) add(id, 'disk', label, 'warn', t(M.diskLow(d.free, pct)))
      else add(id, 'disk', label, 'ok', t(M.diskOk(d.free, pct)))
    }
    // Linux: each readable disk by its levels (the team disk by the plan's view), even when the other cannot be read
    if (this.platform() === 'linux' && prod) this.linuxStorage(add, ahead, t, team, data, t(M.diskUnknown))
    else {
      diskCheck('disk.team', t(M.diskTeam), team)
      diskCheck('disk.data', t(M.diskData), data)
    }

    // engines
    const engines = (await this.engines()).filter((e) => !(this.ctx.config.office && e.engine === 'codex')) // office mode: Claude only (engine.codexBin '')
    // an engine that works: another one with no AI connection yet is optional, not a step to start (the console's
    // "AI connection" is the same fact summed up, cloud-tenant.ts)
    const working = engines.find((e) => e.loggedIn)
    const engineName = (x: EngineLogin['engine']) => x === 'claude-code' ? 'Claude Code' : 'Codex'
    for (const e of engines) {
      const label = t(e.engine === 'claude-code' ? M.engineClaude : M.engineCodex)
      const id = `engine.${e.engine}`
      if (e.loggedIn && e.reason === 'setup_token_expiring' && e.expiresAt) add(id, 'engines', label, 'warn', t(M.engineSetupTokenExpiring(new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : locale, { dateStyle: 'medium' }).format(new Date(e.expiresAt)))))
      else if (e.loggedIn && e.reason === 'credential_expiring') add(id, 'engines', label, 'warn', t(M.engineCredentialExpiring))
      else if (e.loggedIn && e.method?.startsWith('AI connections: ')) add(id, 'engines', label, 'ok', t(M.engineCredentials(Number(e.method.slice(16)))))
      else if (e.loggedIn) add(id, 'engines', label, 'ok', t(M.engineOk(e.method)))
      else if (e.reason === 'setup_token_expired') add(id, 'engines', label, 'fail', t(M.engineSetupTokenExpired))
      else if (e.reason === 'setup_token_invalid') add(id, 'engines', label, 'fail', t(M.engineSetupTokenInvalid))
      else if (e.reason === 'not_installed') add(id, 'engines', label, e.engine === 'codex' ? 'warn' : 'fail', t(M.engineNotInstalled))
      // a lost token file or engine login stays a problem: it cannot tell "never set up" from "gone"
      else if (e.reason === 'setup_token_missing') add(id, 'engines', label, 'fail', t(M.engineSetupToken))
      else if (e.reason === 'engine_login_missing') add(id, 'engines', label, 'warn', t(M.engineCodexLogin))
      // no AI connection in Admin > AI providers (managed): a setup step an admin takes there, not a failure
      else if (e.reason === 'credential_none') ahead(id, 'engines', label, 'setup', t(working ? M.engineCredentialOptional(engineName(working.engine)) : M.engineCredentialNone))
      else if (e.reason === 'credential_limited') add(id, 'engines', label, 'warn', t(M.engineCredentialLimited))
      else if (e.reason === 'credential_unusable') add(id, 'engines', label, 'fail', t(M.engineCredentialUnusable))
      else if (e.reason === 'check_failed') add(id, 'engines', label, 'unknown', t(M.engineCheckFailed))
      else add(id, 'engines', label, 'fail', t(M.engineNotLoggedIn))
    }

    // model proxy (subscription mode; production always runs it for Codex too): listening, or its port taken by
    // another program (design tab 1 "리슨")
    if (isManaged(this.ctx.config) || prod) {
      const port = this.ctx.config.engine.proxyPort ?? DEFAULT_PROXY_PORT
      const st = this.ctx.services.modelProxy?.state ?? null
      if (st === 'listening') add('model_proxy', 'engines', t(M.modelProxy), 'ok', t(M.modelProxyOk(port)))
      else if (st === 'port_in_use') add('model_proxy', 'engines', t(M.modelProxy), 'fail', t(M.modelProxyPortInUse(port)))
      else add('model_proxy', 'engines', t(M.modelProxy), 'unknown', t(M.modelProxyNotStarted))
    }

    // the key of the AI connections' secrets (managed): a regular 0600 file of the server account, or not made yet
    if (isManaged(this.ctx.config)) {
      const v = new Vault(this.layout.secretsDir).check()
      const n = (this.ctx.db.query('SELECT COUNT(*) AS n FROM engine_credentials').get() as { n: number }).n
      if (v.state === 'ok') add('credentials_key', 'engines', t(M.credentialsKey), 'ok', t(M.credentialsKeyOk))
      else if (v.state === 'missing') add('credentials_key', 'engines', t(M.credentialsKey), n ? 'fail' : 'ok', t(n ? M.credentialsKeyMissing : M.credentialsKeyNone))
      else add('credentials_key', 'engines', t(M.credentialsKey), 'fail', t(M.credentialsKeyUnsafe(v.detail ?? '')))
    }

    // engine sockets: a path that does not fit in a Unix socket address (long data folder) stops every engine turn
    const runDir = this.ctx.engineConfig.runDir
    const long = tooLongSockets(engineSockets(runDir, prod ? this.ctx.config.engine.launcherSock ?? path.join(runDir, 'launcher.sock') : null))
    if (long.length) add('sockets', 'engines', t(M.sockets), 'fail', t(M.socketsTooLong(long.map((x) => `${x.path} (${x.bytes})`).join(', '), long[0]!.max, !prod)))
    else if (process.platform === 'darwin' && !prod && underSandboxDeniedTmp(runDir)) add('sockets', 'engines', t(M.sockets), 'warn', t(M.socketsTmp(L.dataDir)))
    else if (host !== 'hosted') add('sockets', 'engines', t(M.sockets), 'ok', t(M.socketsOk(maxSocketPathBytes())))

    // office-network direct connection (TLS): failures the desktop apps reported
    const tls = this.ctx.config.tls
    if (tls) {
      const lan = this.lanFailureSummary()
      if (lan.total) add('lan_direct', 'connection', t(M.lan), 'warn', t(M.lanFailed(lan.total, lan.byCode.cert_mismatch, tls.port)))
      else add('lan_direct', 'connection', t(M.lan), 'ok', t(M.lanOk(tls.port)))
    }

    // queue
    const q = this.queue()
    add('queue', 'queue', t(M.queue), q.queued > 3 * q.concurrency ? 'warn' : 'ok', q.queued > 3 * q.concurrency ? t(M.queueLong(q.queued)) : t(M.queueDetail(q.running, q.queued, q.concurrency)))

    // OS controls (tab 2 "기본 ① 방화벽 ② 샌드박스")
    if (this.ctx.config.office) {
      // office mode runs every engine turn under engine.sb (context.ts devEngineSandbox refuses to start without it)
      const sb = fs.existsSync(engineSandboxProfile()) && fs.existsSync('/usr/bin/sandbox-exec')
      add('pf_anchor', 'pf_anchor', t(M.firewall), 'unknown', t(M.firewallOffice))
      add('sandbox', 'sandbox', t(M.sandbox), sb ? 'ok' : 'fail', t(sb ? M.sandboxOffice : M.sandboxMissingOffice))
    } else if (!prod || !L.rootDir) {
      add('pf_anchor', 'pf_anchor', t(M.firewall), 'unknown', t(M.firewallDev))
      add('sandbox', 'sandbox', t(M.sandbox), 'unknown', t(M.sandboxDev))
    } else if (this.platform() === 'linux') {
      await this.linuxChecks(add, t, M, host === 'hosted')
    } else {
      const pf = this.pfStatus()
      if (!fs.existsSync(path.join(L.rootDir, 'pf.anchor'))) add('pf_anchor', 'pf_anchor', t(M.firewall), 'fail', t(M.firewallMissing))
      else if (!pf || this.now().getTime() - Date.parse(pf.at) > 15 * 60_000) add('pf_anchor', 'pf_anchor', t(M.firewall), 'fail', t(M.firewallStale))
      else if (!pf.enabled || !pf.referenced || pf.rules === 0) add('pf_anchor', 'pf_anchor', t(M.firewall), 'fail', t(M.firewallOff(!pf.enabled ? 'pf disabled' : !pf.referenced ? 'anchor not referenced' : 'no rules')))
      else add('pf_anchor', 'pf_anchor', t(M.firewall), 'ok', t(M.firewallOk(pf.rules)))
      const plist = this.launcherPlist()
      const sbOk = fs.existsSync(path.join(L.rootDir, 'engine.sb')) && !!plist && plist.includes('--sandbox-profile')
      add('sandbox', 'sandbox', t(M.sandbox), sbOk ? 'ok' : 'fail', t(sbOk ? M.sandboxOk : M.sandboxMissing))
      const sock = this.ctx.config.engine.launcherSock
      if (sock) {
        // never throws (a failed connect used to end the whole server here, see system/sockets.ts)
        const r = await probeSocket(sock).catch(() => 'error' as const)
        // the installer logs the server to /Library/Logs/<id>/server and launchd's launcher output to .../crash
        const logsRoot = L.logDir ? (path.basename(L.logDir) === 'server' ? path.dirname(L.logDir) : L.logDir) : null
        // one check per outcome: a running launcher used to get both "Connected" and "Cannot reach" (the else below)
        if (r === 'ok') add('launcher', 'launcher', t(M.launcher), 'ok', t(M.launcherOk))
        else if (r === 'missing' || r === 'refused') add('launcher', 'launcher', t(M.launcher), 'fail', t(M.launcherNotRunning(L.label, logsRoot, L.launchDaemonsDir)))
        else if (r === 'denied') add('launcher', 'launcher', t(M.launcher), 'fail', t(M.launcherDenied))
        else if (r === 'timeout') add('launcher', 'launcher', t(M.launcher), 'warn', t(M.launcherTimeout))
        else if (r !== 'too_long') add('launcher', 'launcher', t(M.launcher), 'fail', t(M.launcherDown)) // too_long: the sockets check says it
      }
      const agentUid = this.ctx.config.engine.agentUid
      if (agentUid !== undefined) {
        const name = Bun.spawnSync(['/usr/bin/id', '-nu', String(agentUid)], { stdout: 'pipe', stderr: 'ignore' }).stdout.toString().trim()
        const listed = (f: string) => { try { return fs.readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).includes(name) } catch { return false } }
        const ok = !!name && [path.join(this.o.atDir ?? '/var/at', 'cron.deny'), path.join(this.o.atDir ?? '/var/at', 'at.deny')].every(listed)
        add('cron_deny', 'sandbox', t(M.cronDeny), ok ? 'ok' : 'warn', t(ok ? M.cronDenyOk : M.cronDenyMissing))
      }
      const tm = await Promise.all([L.secretsDir, path.join(L.base, 'agent')].filter((p) => fs.existsSync(p)).map((p) => this.tmExcluded(p)))
      if (tm.length && tm.every((x) => x !== null)) add('time_machine', 'backups', t(M.timeMachine), tm.every(Boolean) ? 'ok' : 'warn', t(tm.every(Boolean) ? M.timeMachineOk : M.timeMachineMissing))
    }

    // backups
    const lastB = this.backups.latest()
    const err = this.backups.lastError()
    // no room under the plan's limit is a state of the team: `fail` makes the control plane roll updates back
    // a refusal for room says so in the person's language (QA TC-209: the English reason sat inside the Korean line)
    if (err && (!lastB || err.at > lastB.createdAt)) add('backups', 'backups', t(M.backups), err.reason === 'plan_space' ? 'warn' : 'fail',
      t(err.reason === 'disk_space' ? M.backupFailedNoSpace : err.reason === 'plan_space' ? M.backupFailedPlanSpace : M.backupFailed(err.message)))
    else if (!lastB) add('backups', 'backups', t(M.backups), 'warn', t(M.backupNone))
    else {
      const h = Math.floor((this.now().getTime() - Date.parse(lastB.createdAt)) / 3600_000)
      add('backups', 'backups', t(M.backups), h > 48 ? 'warn' : 'ok', h > 48 ? t(M.backupOld(h)) : t(M.backupOk(new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(lastB.createdAt)), lastB.scope)))
    }
    try {
      const rr = JSON.parse(fs.readFileSync(path.join(L.dataDir, 'restore-result.json'), 'utf8')) as { ok: boolean; at: string; error?: string; folderRules?: 'kept' | 'backup' }
      if (!rr.ok && this.now().getTime() - Date.parse(rr.at) < 7 * 86400_000) add('restore', 'backups', t(M.backups), 'fail', t(M.restoreFailed(rr.error ?? '')))
      // the current folder permissions could not be kept (backup.ts keepFolderAccess): someone checks them
      else if (rr.ok && rr.folderRules === 'backup' && this.now().getTime() - Date.parse(rr.at) < 7 * 86400_000) add('restore', 'backups', t(M.backups), 'warn', t(M.restoreFolderRules))
    } catch {}

    // updates
    if (this.ctx.config.office) add('update', 'update', t(M.update), 'ok', t(M.updateOffice(this.ctx.version)))
    else if (host === 'hosted') {
      add('update', 'update', t(M.update), 'ok', t(ML.updateManaged(this.ctx.version)))
      const win = this.windowsAppFeed() ? windowsDiagnostic(this.ctx.config.dataDir, this.ctx.version, undefined, true) : null
      if (win) add('windows_app', 'update', t(WINDOWS_TEXT.label), win.status, t(win.text))
    }
    else if (!this.updates.installed) add('update', 'update', t(M.update), 'ok', t(M.updateDev))
    else {
      const h = this.updates.history().at(-1)
      const recent = !!h && this.now().getTime() - Date.parse(h.at) < 7 * 86400_000
      // the bootstrap records its stop as a roll-back "stopped: …" (native/cmd/mycel-bootstrap block()); this server
      // runs, so it was started again since: say what happened in plain words, not the bootstrap's instructions
      if (h && recent && h.result === 'rolled_back' && h.detail?.startsWith('stopped: ')) add('update', 'update', t(M.update), 'ok', t(M.updateStopped(h.to, this.ctx.version)))
      // a Go back to an older version that came back to this one (rolled_back <older> -> <this>, QA TC-336): it runs
      // fine, only the way back did not happen
      else if (h && recent && h.result === 'rolled_back' && h.from && h.to === this.ctx.version && compareVersions(h.from, h.to) < 0) add('update', 'update', t(M.update), 'ok', t(M.goBackBounced(h.from, h.to, !this.updates.canRead(h.from), h.detail ?? '')))
      else if (h && recent && h.result !== 'ok') add('update', 'update', t(M.update), 'warn', t(M.updateRolledBack(h.to, h.detail ?? '')))
      // went forward again after a failed start (detail "started again after …"): the version plus that it recovered
      // kept although the AI engine could not start, for a reason of this server (native/cmd/mycel-bootstrap engineHostDetail)
      else if (h && recent && h.result === 'ok' && h.detail?.startsWith(ENGINE_HOST_DETAIL)) add('update', 'update', t(M.update), 'warn', t(M.updateEngineHost(this.ctx.version, h.detail.slice(ENGINE_HOST_DETAIL.length))))
      else if (h && recent && h.result === 'ok' && h.detail?.startsWith('started again')) add('update', 'update', t(M.update), 'ok', `${t(M.updateOk(this.ctx.version))}. ${t(h.detail === 'started again after it was stopped' ? M.updateRestarted : M.updateRecovered)}`)
      else add('update', 'update', t(M.update), 'ok', t(M.updateOk(this.ctx.version)))
      const us = this.updates.status()
      // a Linux self-install: whether it updates by itself, and whether it takes unsigned versions (root/install.json
      // and the root update timer; update audit P3: both were invisible here)
      const rs = this.platform() === 'linux' ? this.rootUpdateSettings() : null
      const autoOn = !rs || (rs.autoUpdate && rs.timerEnabled !== false && !!this.ctx.config.update.auto)
      if (rs) {
        const s = getTeamSettings(this.ctx.db)
        const w = s.updateWindow ?? DEFAULT_UPDATE_WINDOW
        // a window that never opens, or is too short for the 15-minute checks: the app's own updates never run, and
        // the root update timer uses 03:00-05:00 instead (native/cmd/mycel-ctl/schedule.go)
        const [from, to] = w.split('-').map((x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5))) as [number, number]
        const long = (((to - from) % 1440) + 1440) % 1440 >= 30
        add('auto_update', 'update', t(ML.autoUpdate), autoOn && long ? 'ok' : 'warn', t(!autoOn ? ML.autoUpdateOff : long ? ML.autoUpdateOn(w, teamTimeZone(this.ctx.db)) : ML.autoUpdateWindowShort(w)))
        if (rs.allowUnsigned || process.env.MYCEL_ALLOW_UNSIGNED === '1') add('unsigned_updates', 'update', t(ML.unsignedUpdates), 'warn', t(ML.unsignedAllowed))
      }
      // a release that failed or was rolled back here: the update timer leaves it for a while (mycel-ctl), said instead
      // of "the update timer installs it"
      const held = rs && autoOn ? this.rootUpdateHold() : null
      const heldNow = held && compareVersions(held.version, this.ctx.version) > 0 ? held : null
      if (us.needsRoot && us.available && heldNow?.version !== us.available.version) add('update_root', 'update', t(M.update), 'warn', t(ML.updateNeedsRoot(us.available.version, autoOn)))
      if (heldNow) {
        const tz = teamTimeZone(this.ctx.db), p = zonedParts(heldNow.until, tz), z = (n: number) => String(n).padStart(2, '0')
        add('update_held', 'update', t(M.update), 'warn', t(ML.updateHeld(heldNow.version, heldNow.rolledBack, `${p.y}-${z(p.m)}-${z(p.d)} ${z(p.h)}:${z(p.min)} (${tz})`)))
      }
      const cur = this.updates.currentLinkTarget()
      const signed = !!cur && fs.existsSync(path.join(this.layout.appDir!, 'versions', cur, 'manifest.sig'))
      add('release_signature', 'update', t(M.releaseSig), signed ? 'ok' : 'warn', t(signed ? M.releaseSigned : M.releaseUnsigned))
      // the Windows desktop app this server offers its desks (system/windows-app.ts): what its last run did
      const win = this.windowsAppFeed() ? windowsDiagnostic(this.ctx.config.dataDir, this.ctx.version) : null
      if (win) add('windows_app', 'update', t(WINDOWS_TEXT.label), win.status, t(win.text))
      // the version folders kept after the last clean-up (system/prune.ts); none recorded yet in the first minutes
      const pr = lastPrune(this.ctx.config.dataDir)
      if (pr && !pr.dryRun && pr.kept.length) {
        const list = pr.kept.map((k) => k.version).join(', ')
        add('versions_kept', 'update', t(PRUNE_TEXT.label), pr.errors.length ? 'warn' : 'ok', t(pr.errors.length ? PRUNE_TEXT.failed(list, pr.keptBytes, `${pr.errors[0]!.path}: ${pr.errors[0]!.error}`) : PRUNE_TEXT.ok(list, pr.keptBytes)))
      }
    }
    // the one list of system packages (Linux, root/packages.synced against root/packages.json; system/system-packages.ts)
    if (this.layout.rootDir) {
      const rs = host === 'hosted' || this.platform() !== 'linux' ? null : this.rootUpdateSettings()
      const by = host === 'hosted' ? 'hosted' : !rs || (rs.autoUpdate && rs.timerEnabled !== false) ? 'timer' : 'admin'
      const tz = teamTimeZone(this.ctx.db), z = (n: number) => String(n).padStart(2, '0')
      const when = (iso: string) => {
        const d = new Date(iso)
        if (Number.isNaN(d.getTime())) return iso
        const p = zonedParts(d, tz)
        return `${p.y}-${z(p.m)}-${z(p.d)} ${z(p.h)}:${z(p.min)} (${tz})`
      }
      const sp = systemPackagesDiagnostic(this.layout.rootDir, { by, when })
      // waiting for the next update that does it by itself (the timer, the hosting service): a step ahead, not a warning
      if (sp?.status === 'scheduled') ahead('system_packages', 'update', t(SYSTEM_PACKAGES_TEXT.label), 'scheduled', t(sp.text))
      else if (sp) add('system_packages', 'update', t(SYSTEM_PACKAGES_TEXT.label), sp.status, t(sp.text))
    }

    const bytesOrNull = (v: number | undefined) => (v === undefined ? null : Math.max(0, Math.floor(v)))
    return {
      version: this.ctx.version,
      host: { os: `${process.platform} ${os.release()}`, arch: process.arch, hostname: os.hostname() },
      disk: { teamFolderFreeBytes: bytesOrNull(cappedSnapshot()?.freeBytes ?? team?.free), dataFreeBytes: bytesOrNull(data?.free) },
      queue: q,
      checks,
      ...(errorReports() ? { errorReports: { host: errorReports()!.host } } : {}),
      generatedAt: this.now().toISOString(),
    }
  }

  private firewallStatus(): FirewallStatus | null {
    try { return FirewallStatus.parse(JSON.parse(fs.readFileSync(this.layout.firewallStatusFile, 'utf8'))) } catch { return null }
  }

  private readProcSys(rel: string): string | null {
    try { return fs.readFileSync(path.join(this.o.procSysDir ?? '/proc/sys', rel), 'utf8').trim() } catch { return null }
  }

  /** Linux: the team disk by its levels (system/storage.ts) instead of the Mac's absolute 10 GB rule. */
  private linuxStorage(add: (id: string, group: string, label: string, status: CheckStatus, detail: string | null) => void,
    ahead: (id: string, group: string, label: string, pending: 'setup' | 'scheduled', detail: string) => void, t: (x: Parameters<typeof tr>[1]) => string,
    team: { free: number; total: number } | null, data: { free: number; total: number } | null, unknownText: string) {
    const one = (id: string, d: { free: number; total: number }) => {
      let real
      try { real = snapshotOf(diskStat(id === 'disk.team' ? this.layout.teamRoot : this.layout.dataDir)) } catch { real = { totalBytes: d.total, freeBytes: d.free, usedBytes: d.total - d.free, percent: d.total ? Math.round(((d.total - d.free) / d.total) * 1000) / 10 : 0 } }
      // the team disk by the view the writes are judged by (the plan's bytes on a larger disk), or Admin shows ok while
      // writes are refused
      const s = id === 'disk.team' ? planView(real) : real
      const lvl = levelOf(s.percent)
      const pct = Math.round(s.percent)
      const state = id === 'disk.team' ? storageState() : null
      // `fail` only for the real disk. The control plane rolls an update back on `fail`, and a team over its plan's limit
      // is a normal state of the team that can last a long time.
      const realFull = levelOf(real.percent) === 'full'
      if (state?.writesRefused) {
        const realRefused = realFull || real.freeBytes < reserveBytes(real.totalBytes)
        add(id, 'disk', t(ML.storage), realRefused ? 'fail' : 'warn', t(realRefused ? ML.storageFull(s.freeBytes, pct) : ML.storageOverPlan(s.freeBytes, pct)))
      }
      // a real disk at 95% fails before a grace period's warning: `fail` of disk.team is the one signal of a physically
      // full disk the control plane gets (its "VM disk 95%" operator alert), since resources.diskUsed is the team's data
      // with a plan (system/storage.ts) and TenantStatus has no field for the disk's own use
      else if (realFull) add(id, 'disk', t(ML.storage), 'fail', t(ML.storageFull(s.freeBytes, pct)))
      // writes still work in the grace period, so the "refused" line of a full disk does not apply
      else if (state?.graceEndsAt) add(id, 'disk', t(ML.storage), 'warn', t(ML.storageGrace(s.freeBytes, pct, timeIn(state.graceEndsAt, teamTimeZone(this.ctx.db)))))
      else if (lvl === 'high' || lvl === 'full') add(id, 'disk', t(ML.storage), 'warn', t(ML.storageHigh(s.freeBytes, pct)))
      else add(id, 'disk', t(ML.storage), 'ok', t(ML.storageOk(s.freeBytes, pct)))
      return real
    }
    if (!team) add('disk.team', 'disk', t(ML.storage), 'warn', unknownText)
    const real = team ? one('disk.team', team) : null
    // the data folder is on the same disk in every Linux install; a separate one gets its own line
    if (!data) add('disk.data', 'disk', t(ML.storage), 'warn', unknownText)
    else if (!team || data.total !== team.total || data.free !== team.free) one('disk.data', data)
    if (!real) return
    const plan = planDiskBytes()
    // A disk smaller than the plan: the hosting service has not grown or moved the server yet (a team that paid on the
    // small shared server gets its plan file at once and moves a little later), or a grow failed. A larger one is normal
    // after a move to a smaller plan (a Proxmox disk cannot shrink), and the plan's bytes are enforced in software
    // (system/storage.ts). diskPlanCheck says which, from the control plane's own move state (notices.json).
    if (!plan) return
    const v = diskPlanCheck({ diskBytes: real.totalBytes, planBytes: plan, move: currentNotices()?.serverMove ?? null, planUpdatedAt: currentPlan()?.updatedAt ?? null, now: this.now().getTime() })
    const diskGiB = real.totalBytes / 1024 ** 3, planGiB = plan / 1024 ** 3
    if (v.kind === 'moving') ahead('disk.plan', 'disk', t(ML.storage), 'scheduled', t(ML.storageMoving(planGiB, v.minutesLeft)))
    else if (v.kind === 'late') add('disk.plan', 'disk', t(ML.storage), 'warn', t(ML.storageMoveLate(diskGiB, planGiB)))
    else if (v.kind === 'mismatch') add('disk.plan', 'disk', t(ML.storage), 'warn', t(ML.storagePlanMismatch(diskGiB, planGiB)))
  }

  /** Linux install: nftables, the launcher (systemd) and its sandbox report, kernel isolation, cron/at. */
  private async linuxChecks(add: (id: string, group: string, label: string, status: CheckStatus, detail: string | null) => void, t: (x: Parameters<typeof tr>[1]) => string,
    M: typeof MAC_M, hosted: boolean) {
    const L = this.layout
    // the launcher first: its report says whether the rules are in effect right now (it tests them as the engine
    // account), which the status file cannot tell after another tool flushed the table (QA TC-310)
    let st: LauncherStatus | null = null
    const sock = this.ctx.config.engine.launcherSock
    const probe = sock ? await probeSocket(sock).catch(() => 'error' as const) : null
    if (sock && probe === 'ok') st = await (this.o.launcherStatus ?? launcherStatus)(sock).catch(() => null)

    const fw = this.firewallStatus()
    if (!fs.existsSync(L.firewallStatusFile)) add('pf_anchor', 'pf_anchor', t(M.firewall), 'fail', t(M.firewallMissing))
    else if (!fw || this.now().getTime() - Date.parse(fw.at) > 15 * 60_000) add('pf_anchor', 'pf_anchor', t(M.firewall), 'fail', t(M.firewallStale))
    else if (!fw.loaded || fw.rules === 0) add('pf_anchor', 'pf_anchor', t(M.firewall), 'fail', t(M.firewallOff(oneLineReason(fw.error ?? (fw.loaded ? 'no rules' : 'not loaded')))))
    else if (st?.firewall?.live === false) add('pf_anchor', 'pf_anchor', t(M.firewall), 'fail', t(ML.firewallNotLive(oneLineReason(st.firewall.liveProblem ?? 'not in effect'), hosted)))
    else add('pf_anchor', 'pf_anchor', t(M.firewall), 'ok', t(ML.firewallOkLinux(fw.rules, fw.proxyPort)))

    if (sock) {
      const r = probe
      if (r === 'ok') add('launcher', 'launcher', t(M.launcher), 'ok', t(M.launcherOk))
      else if (r === 'missing' || r === 'refused') add('launcher', 'launcher', t(M.launcher), 'fail', t(M.launcherNotRunning(L.label, null, L.unitDir)))
      else if (r === 'denied') add('launcher', 'launcher', t(M.launcher), 'fail', t(M.launcherDenied))
      else if (r === 'timeout') add('launcher', 'launcher', t(M.launcher), 'warn', t(M.launcherTimeout))
      else if (r !== 'too_long') add('launcher', 'launcher', t(M.launcher), 'fail', t(M.launcherDown))
    }
    const bad: CheckStatus = hosted ? 'fail' : 'warn'
    if (!st) add('sandbox', 'sandbox', t(M.sandbox), 'unknown', t(ML.sandboxUnknown))
    else if (st.sandbox !== 'bwrap' || st.seccomp === false) add('sandbox', 'sandbox', t(M.sandbox), 'fail', t(ML.sandboxNone(hosted)))
    else if (!st.landlockAbi) add('sandbox', 'sandbox', t(M.sandbox), bad, t(ML.kernelMissing(['Landlock'], hosted)))
    else if (st.scoped === false) add('sandbox', 'sandbox', t(M.sandbox), bad, t(ML.sandboxNotScoped(hosted)))
    else add('sandbox', 'sandbox', t(M.sandbox), 'ok', t(ML.sandboxLinuxOk(st.bwrapVersion ?? null, st.landlockAbi ?? null, true)))

    // kernel: Yama ptrace_scope >= 1, cgroup delegation (the launcher's report), unprivileged user namespaces (bwrap)
    const missing: string[] = []
    const ptrace = Number(this.readProcSys('kernel/yama/ptrace_scope') ?? 'NaN')
    if (!(ptrace >= 1)) missing.push('kernel.yama.ptrace_scope >= 1')
    if (st && st.cgroup !== undefined && st.cgroup !== 'delegated') missing.push('cgroup v2 delegation')
    const userns = this.readProcSys('user/max_user_namespaces')
    if (userns !== null && Number(userns) === 0) missing.push('user namespaces')
    if (missing.length) add('kernel_isolation', 'sandbox', t(ML.kernel), bad, t(ML.kernelMissing(missing, hosted)))
    else add('kernel_isolation', 'sandbox', t(ML.kernel), 'ok', t(ML.kernelOk))

    // safe operations 1A (only when the flag is on): what is missing, in words the administrator can act on
    const so = safeOpsReadiness(safeOpsEnabled())
    if (so.state === 'ready') add('safe_ops', 'sandbox', t(ML.safeOps), 'ok', t(ML.safeOpsReady(so.memory, so.pids, so.cpus)))
    else if (so.state === 'not_ready') add('safe_ops', 'sandbox', t(ML.safeOps), 'warn', t(ML.safeOpsNotReady(so.reason, so.detail, hosted)))

    const agentUid = this.ctx.config.engine.agentUid
    if (agentUid !== undefined) {
      const dir = this.o.atDir ?? '/etc'
      const files = [path.join(dir, 'cron.deny'), path.join(dir, 'at.deny')].filter((f) => fs.existsSync(f))
      if (!files.length) add('cron_deny', 'sandbox', t(M.cronDeny), 'ok', t(ML.cronAbsent))
      else {
        const name = Bun.spawnSync(['id', '-nu', String(agentUid)], { stdout: 'pipe', stderr: 'ignore' }).stdout.toString().trim()
        const listed = (f: string) => { try { return fs.readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).includes(name) } catch { return false } }
        const ok = !!name && files.every(listed)
        add('cron_deny', 'sandbox', t(M.cronDeny), ok ? 'ok' : 'warn', t(ok ? M.cronDenyOk : M.cronDenyMissing))
      }
    }
  }

  /** Status for the menubar app: problems in the team's default language, which the menubar app's own words follow. */
  async statusFile(): Promise<StatusFile> {
    const locale = teamDefaultLocale(this.ctx.db)
    const d = await this.diagnostics(locale)
    const c = this.connection()
    const get = (id: string) => d.checks.find((x) => x.id === id)?.status ?? 'unknown'
    const port = this.ctx.config.listen.port
    return {
      format: 1,
      writtenAt: this.now().toISOString(),
      version: this.ctx.version,
      pid: process.pid,
      webUrl: c.address ?? `http://127.0.0.1:${port}`,
      localUrl: `http://127.0.0.1:${port}`,
      label: this.layout.label,
      logsDir: this.layout.logDir,
      connection: { mode: c.mode, state: c.state, address: c.address, detail: c.detail },
      queue: { running: d.queue.running, queued: d.queue.queued },
      maintenance: this.busy ?? (this.backups.busy ? 'backup' : null),
      firewall: get('pf_anchor'),
      sandbox: get('sandbox'),
      lastBackupAt: this.backups.latest()?.createdAt ?? null,
      overall: worst(d.checks.filter((x) => x.status !== 'unknown').map((x) => x.status)),
      problems: d.checks.filter((x) => x.status === 'fail' || x.status === 'warn').map((x) => `${x.label}: ${x.detail ?? x.status}`).slice(0, 20),
      checks: d.checks.map((x) => ({ id: x.id.slice(0, 64), status: x.status })).slice(0, 100),
      activity: activityFacts({ db: this.ctx.db, connections: this.ctx.services.realtime.openSockets?.() ?? 0, busy: d.queue.running + d.queue.queued > 0 || this.backups.busy }),
      locale,
    }
  }

  async writeStatusFile(): Promise<void> {
    const s = await this.statusFile()
    fs.mkdirSync(this.layout.statusDir, { recursive: true, mode: 0o750 })
    const f = path.join(this.layout.statusDir, 'status.json')
    const tmp = f + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(s, null, 1), { mode: 0o640 })
    fs.chmodSync(tmp, 0o640)
    fs.renameSync(tmp, f)
  }

  /** Minutes after midnight (team time) the nightly backup may start: 03:00 as before; on the hosted cloud (or any install
   * with a plan file: many teams per host) the window ax-hostd gave this tenant (MYCEL_BACKUP_WINDOW_START_MIN, which
   * mycel-enroll writes to /etc/default/mycel from enroll.json: the host spreads its tenants), else 02:00 plus 0–179
   * minutes from the install id, so the teams on one host do not all compress their folders at the same moment. */
  backupStartMinute(env: Record<string, string | undefined> = process.env): number {
    if (!isHosted(this.ctx.config) && !currentPlan()) return 180
    const w = env.MYCEL_BACKUP_WINDOW_START_MIN
    if (w !== undefined && /^\d{1,4}$/.test(w.trim()) && Number(w) <= 1439) return Number(w)
    return 120 + (crypto.createHash('sha256').update(installId(this.ctx.db)).digest().readUInt16BE(0) % 180)
  }

  /** Nightly backup (QA TC-4755): the first one right after install (no daily backup yet); after that once a night: when
   * the last daily backup was in an earlier night than now. The night of an instant is the team-local date of (wall
   * time - start), so a server that is on runs at the start time (03:00, or the hosted tenant's window start) every
   * night, and one that was off at the start time runs at the first check after it is back. A start near midnight is one
   * night across the date change; a DST night that repeats an hour does not run twice, and one that skips the start
   * hour runs at the first check after it. The night of the last one must be earlier than tonight (not only differ). Backups dated after now (a clock that ran ahead and was set back) do not
   * count. The old rule ("20 h since the last one and after the start time") was true until midnight, and the backup
   * time walked 4 h earlier every day into working hours. */
  shouldRunDailyBackup(): boolean {
    const now = this.now()
    const last = this.backups.metas().filter((m) => m.kind === 'daily' && Date.parse(m.createdAt) <= now.getTime()).at(-1)
    // a failed attempt waits an hour (this check runs every 10 minutes; without the wait a backup that keeps failing
    // read and compressed the whole team folder six times an hour); an error dated after now does not block
    const err = this.backups.lastError()
    const errAt = err ? Date.parse(err.at) : NaN
    if (Number.isFinite(errAt) && errAt <= now.getTime() && now.getTime() - errAt < DAILY_BACKUP_RETRY_MS && (!last || errAt > Date.parse(last.createdAt))) return false
    if (!last) return true
    const tz = teamTimeZone(this.ctx.db), start = this.backupStartMinute()
    const night = (t: Date) => { const q = zonedParts(t, tz); return new Date(Date.UTC(q.y, q.m - 1, q.d, q.h, q.min) - start * 60_000).toISOString().slice(0, 10) }
    // later, not only different: on the night clocks go back, a start inside the repeated hour (02:30) sees the date
    // before for the next half hour (02:00–02:29 the second time); that must not count as a new night
    return night(now) > night(new Date(last.createdAt))
  }

  start() {
    const log = this.ctx.log.child({ c: 'ops' })
    const status = () => this.writeStatusFile().catch((e) => log.warn('status file not written', { err: e }))
    void status()
    this.timers.push(setInterval(status, 30_000))
    // what a backup the last stop (or a power loss) interrupted left behind; the next backup's prune does the same
    try { this.backups.removeUnfinished() } catch (e) { log.warn('unfinished backups not removed', { err: e }) }
    // an update job whose version did not stay (a Go back that bounced, a version the bootstrap sent back): failed, with
    // what happened (update-job.ts settleUpdateJob, QA TC-336)
    if (this.updates.installed) {
      try {
        const id = settleUpdateJob({ db: this.ctx.db, running: this.ctx.version, history: this.updates.history(), now: this.now(), canRead: (v) => this.updates.canRead(v), locale: (u) => this.jobLocale(u) })
        if (id) log.warn('the last update job did not stay: marked failed', { job: id, running: this.ctx.version })
      } catch (e) { log.warn('update job not checked', { err: e }) }
    }
    this.timers.push(setInterval(() => {
      if (!this.shouldRunDailyBackup()) return
      this.backups.run({ kind: 'daily', scope: 'full' }).catch((e) => log.error('daily backup failed', { err: e }))
        // then the folder sync's nightly upkeep: purges from history, repack (sync/rewrite.ts; never throws)
        .finally(() => syncUpkeep(this.ctx))
        // a new backup (and the old ones it dropped) leaves the plan's figure now, not at the next hourly measurement
        .finally(() => this.storage.measure().catch((e) => log.warn('storage measurement failed', { err: e })))
    }, 10 * 60_000))
    // storage: what uses the space 5 minutes after start, then hourly; the 80% notice and the grace state of a team over
    // its plan's limit are checked every 10 minutes
    const measure = () => this.storage.measure().catch((e) => log.warn('storage measurement failed', { err: e }))
    const firstMeasure = setTimeout(measure, 5 * 60_000)
    ;(firstMeasure as unknown as { unref?: () => void }).unref?.()
    this.timers.push(firstMeasure as unknown as ReturnType<typeof setInterval>)
    this.timers.push(setInterval(measure, 60 * 60_000))
    this.timers.push(setInterval(() => { try { this.storage.checkAlert() } catch (e) { log.warn('storage check failed', { err: e }) } }, 10 * 60_000))
    // Linux self-host: app-only releases from the feed, inside the team's update window (system/update-job.ts)
    if (this.autoUpdates) this.timers.push(setInterval(() => { void this.autoUpdateTick().catch((e) => log.warn('automatic update check failed', { err: e })) }, 60 * 60_000))
    // old version and engine folders (system/prune.ts): 10 minutes after start, when the bootstrap has confirmed this
    // version (or rolled it back), then hourly from there; never while an update is pending or another operation holds
    // the lock. Hourly from the first run, not from the start, so it does not tick with the automatic update; and the
    // automatic update waits for a prune that holds the lock anyway (lockAfterPrune) rather than skip that hour.
    if (this.layout.appDir && !this.ctx.config.office) {
      const prune = () => { void this.pruneOldVersions().catch((e) => log.warn('old versions not removed', { err: e })) }
      const firstPrune = setTimeout(() => {
        prune()
        const hourly = setInterval(prune, 60 * 60_000)
        ;(hourly as unknown as { unref?: () => void }).unref?.()
        this.timers.push(hourly)
      }, PRUNE_FIRST_MS)
      this.timers.push(firstPrune as unknown as ReturnType<typeof setInterval>)
    }
    // Linux server: the Windows desktop app of the release this server runs, for the desks' app (system/windows-app.ts):
    // 15 minutes after start (an update restarts the server; the bootstrap has decided by then), then every 6 hours. A
    // server whose automatic updates are off (update.auto false, --no-auto-update) asks the feed only after a start,
    // that is after its owner updated it, and never on its own between starts; so does a hosted tenant (the control
    // plane's `mycel-ctl update` restarts it; its health gate may still be open at the 15th minute, which is harmless:
    // a failed gate restores the tenant's whole snapshot, the downloads folder with it).
    if (this.windowsAppFeed()) {
      const offer = () => { void this.refreshWindowsApp().catch((e) => log.warn('Windows app not offered', { err: e })) }
      const firstOffer = setTimeout(() => {
        offer()
        if (!this.ctx.config.update.auto || isHosted(this.ctx.config)) return
        const every = setInterval(offer, WINDOWS_EVERY_MS)
        ;(every as unknown as { unref?: () => void }).unref?.()
        this.timers.push(every)
      }, WINDOWS_FIRST_MS)
      this.timers.push(firstOffer as unknown as ReturnType<typeof setInterval>)
    }
    // the dev environment's caches and the build folders of idle chats (system/devenv-clean.ts): 20 minutes after start,
    // then hourly
    let cleaning = false
    const clean = () => {
      if (cleaning) return
      cleaning = true
      void cleanDevenv({
        base: srtConfig().base, now: () => this.now().getTime(), log: log,
        busy: () => busyOwners(this.ctx),
        chatActivity: (id) => {
          const r = this.ctx.db.query('SELECT c.updated_at AS u, (SELECT MAX(started_at) FROM turns WHERE chat_id = c.id) AS t FROM chats c WHERE c.id = ?').get(id) as { u: string | null; t: string | null } | null
          return r ? Math.max(Date.parse(r.u ?? '') || 0, Date.parse(r.t ?? '') || 0) : null
        },
      }).catch((e) => log.warn('dev environment clean-up failed', { err: e })).finally(() => { cleaning = false })
    }
    const firstClean = setTimeout(() => {
      clean()
      const hourly = setInterval(clean, 60 * 60_000)
      ;(hourly as unknown as { unref?: () => void }).unref?.()
      this.timers.push(hourly)
    }, 20 * 60_000)
    this.timers.push(firstClean as unknown as ReturnType<typeof setInterval>)
    // retention: old audit / tool / turn / token / job rows (system/retention.ts), hourly
    this.timers.push(setInterval(() => {
      try { const r = pruneOld(this.ctx.db); if (Object.values(r).some((n) => n > 0)) log.info('retention sweep', { ...r }) } catch (e) { log.warn('retention sweep failed', { err: e }) }
    }, 60 * 60_000))
    for (const t of this.timers) (t as unknown as { unref?: () => void }).unref?.()
  }

  stop() { for (const t of this.timers.splice(0)) clearInterval(t) }
}
