// Health, diagnostics, update, backup / restore / export, connection mode. Owner: G (server/src/routes/system.ts,
// server/src/system/*). Everything but health is owner-only; update and restore ask for the password again (tab 4).
import { z } from 'zod'
import { IsoTime, JobAccepted, ReauthFields } from './common'
import { UserRef } from './entities'
import { empty, endpoint, stream } from './endpoint'
import { SourceCodeOffer } from '../source'

export const Health = z.object({
  ok: z.boolean(),
  /** version, schema and uptime are left out for a signed-out caller from the internet: the office internet address
   * (docs/OFFICE.md "인터넷 주소") or the relay (<team>.<team domain>). The internet does not learn which build runs.
   * Everyone else (this server itself, the office LAN, a signed-in person) gets them. */
  version: z.string().optional(),
  /** Operator metadata for this version; absent for a signed-out caller from the internet (see version) or on older servers. */
  sourceCode: SourceCodeOffer.optional(),
  /** schema version range this build reads */
  schema: z.object({ applied: z.number().int(), readerLevel: z.number().int() }).optional(),
  uptimeSec: z.number().nonnegative().optional(),
  time: IsoTime,
  /** this team has /connect-app: the desktop app's "Sign in" can use the browser (absent on older servers) */
  appConnect: z.boolean().optional(),
})
export type Health = z.infer<typeof Health>

export const CheckStatus = z.enum(['ok', 'warn', 'fail', 'unknown'])
export type CheckStatus = z.infer<typeof CheckStatus>
export const DiagnosticCheck = z.object({
  id: z.string(),
  /** e.g. relay, disk, engines, queue, pf_anchor, sandbox, backups, clock, launcher, tools_gate */
  group: z.string(),
  label: z.string(),
  status: CheckStatus,
  /** what to do about it, in the user's language */
  detail: z.string().nullable(),
  /** Not a problem, a step that is still ahead (status is then `unknown`, so it counts toward no overall status, no
   * "Needs attention" and no "to fix" count). setup: nothing is set up yet and the first step is an admin's (a team
   * that has not connected an AI); scheduled: the server does it by itself soon (the next update brings the system
   * packages to this version's list). Absent: an ordinary check (and on older servers). */
  pending: z.enum(['setup', 'scheduled']).optional(),
})
export type DiagnosticCheck = z.infer<typeof DiagnosticCheck>
export const Diagnostics = z.object({
  version: z.string(),
  host: z.object({ os: z.string(), arch: z.string(), hostname: z.string() }),
  // null: the free space could not be read (server/src/system/disk-stat.ts); the disk checks then warn
  disk: z.object({ teamFolderFreeBytes: z.number().int().nonnegative().nullable(), dataFreeBytes: z.number().int().nonnegative().nullable() }),
  queue: z.object({ running: z.number().int(), queued: z.number().int(), concurrency: z.number().int(),
    queuePolicyVersion: z.number().int().optional(), waitingUsers: z.number().int().optional(), oldestWaitMs: z.number().nonnegative().optional(),
    maxRunningPerUser: z.number().int().optional(), quarantined: z.number().int().optional(), deferredSchedules: z.number().int().optional(),
    deferredOldestWaitMs: z.number().nonnegative().optional(),
    /** queued answers are held back because the machine is short of memory (server/src/system/limits.ts) */
    waitingForMemory: z.boolean().optional(),
    recovery: z.enum(['ready', 'checking_launcher', 'launcher_unreachable', 'launcher_busy', 'launcher_unknown']).optional(),
    rejected: z.object({ queue_full: z.number().int(), queue_full_user: z.number().int(), draining: z.number().int() }).optional(),
  }),
  checks: z.array(DiagnosticCheck),
  /** the operator turned on error reports (MYCEL_ERROR_REPORT_URL): the receiver's host name only, for the line
   * "Error reports are sent to <host>". Absent: off (or an older server) */
  errorReports: z.object({ host: z.string() }).optional(),
  generatedAt: IsoTime,
})
export type Diagnostics = z.infer<typeof Diagnostics>

/** One automatic-update check: when, what it did, and why (UpdateStatus.lastChecks). */
export const UpdateCheckRecord = z.object({ at: IsoTime, result: z.enum(['installed', 'skipped', 'failed']), reason: z.string().max(300),
  /** root only: the update timer's run (--scheduled); false/absent: an administrator's `sudo mycel-ctl update` or the
   * hosting service's */
  scheduled: z.boolean().optional() })
export type UpdateCheckRecord = z.infer<typeof UpdateCheckRecord>

export const UpdateStatus = z.object({
  current: z.string(),
  channel: z.enum(['stable', 'beta']),
  available: z.object({ version: z.string(), notes: z.string(), publishedAt: IsoTime, needsBackupRestoreToRollBack: z.boolean() }).nullable(),
  lastCheckedAt: IsoTime.nullable(),
  /** previous version kept for roll-back */
  previous: z.string().nullable(),
  /** the previous version cannot open this database (its reader level is below what the database needs since the
   * update migrated it): Go back is not offered; going back means restoring the backup made before the update
   * (docs/BACKUP-RESTORE.md "Going back to the version before an update"). Absent from older servers. */
  previousNeedsRestore: z.boolean().optional(),
  /** false: this server has no release feed (update.feedUrl null) or no release key, so it never looks for new
   * versions online; a new version comes from re-running the installer. Absent from older servers. */
  feed: z.boolean().optional(),
  /** the last look at the release feed failed (offline, bad answer): the page says so instead of "latest version".
   * Absent from older servers and while the last look worked. */
  checkFailed: z.boolean().optional(),
  /** the available version also changes root-owned parts (Linux: launcher, sandbox helper, units): the server does
   * not apply it; `sudo mycel-ctl update` (or the update timer / the hosted cloud) does. Absent from older servers. */
  needsRoot: z.boolean().optional(),
  /** this server applies app-only releases by itself inside the team's update window (Linux self-host update.auto) */
  auto: z.boolean().optional(),
  /** the hosted cloud: the hosting provider installs updates; the in-app update and roll-back are off */
  managed: z.boolean().optional(),
  /** the team's update window ("HH:mm-HH:mm", team time zone; the default when none is set) and the zone. Only on a
   * server with automatic updates; absent from older servers. */
  window: z.string().optional(),
  timeZone: z.string().optional(),
  /** when the window next opens: `now` = inside it, `today` / `tomorrow` = the day (in the team's zone) it starts.
   * null: the window never opens (equal start and end). Absent without `window`. */
  nextWindow: z.object({ at: IsoTime, day: z.enum(['now', 'today', 'tomorrow']) }).nullable().optional(),
  /** why the available release will not install by itself even in the window: paused = the publisher paused its
   * roll-out (a bad release; scripts/release/hold.ts); rollout = not this server's turn yet;
   * failed = a try of it failed or was rolled back here (on hold); root_failed = root's update of it failed;
   * cannot_read = it cannot open this server's data (a newer build, a dev build say, already updated the database to a
   * higher reader level): it waits for a newer release and is not offered. null/absent: nothing holds it. Absent from
   * older servers. */
  hold: z.enum(['paused', 'rollout', 'failed', 'root_failed', 'cannot_read']).nullable().optional(),
  /** with hold failed / root_failed: why the last try of this release failed or was rolled back (what the bootstrap or
   * root recorded, cut to 300 characters); null/absent: not recorded. Absent from older servers. */
  holdReason: z.string().max(300).nullable().optional(),
  /** staged roll-out of a stable release (server/src/system/rollout.ts): the feed's newer release reaches this
   * server's automatic updates at this time ("this server's turn"; it comes with hold 'rollout'); null: this release's
   * roll-out leaves the server out. Absent when nothing waits for it (and from older servers). "Update now" does not wait. */
  turnAt: IsoTime.nullable().optional(),
  /** running tasks now (answers, scheduled runs and the commands in them): an update waits for them before it restarts
   * the server (at most 30 minutes; "Update now anyway" does not). Absent from older servers. */
  running: z.number().int().nonnegative().optional(),
  /** an update waits for running tasks before the server restarts (this server's own run, or root's `mycel-ctl update`):
   * since when and until when at most it waits; skippable: this server's own update, still waiting, which "Update now
   * anyway" (startUpdate force) can end. null/absent: none. Absent from older servers. */
  waiting: z.object({ since: IsoTime, until: IsoTime, skippable: z.boolean().optional(),
    /** what waits: an update, or a restart from Admin › System › Health (its own words; no "Update now anyway").
     * Absent from older servers (an update). */
    kind: z.enum(['update', 'restart']).optional() }).nullable().optional(),
  /** what each automatic updater of a Linux self-install decided at its last check, and why, in one plain English line
   * (the same line its log has): app = this server's hourly check (app-only releases, in the update window); root =
   * root's last `mycel-ctl update` run (root/update-last.json): the update timer's (scheduled) or an administrator's. result: installed =
   * it installed or is installing; skipped = it decided not to (the reason says why); failed = it tried and failed.
   * null: that updater has not checked yet (or has no record here). Absent from older servers and without auto. */
  lastChecks: z.object({ app: UpdateCheckRecord.nullable(), root: UpdateCheckRecord.nullable() }).optional(),
})
export type UpdateStatus = z.infer<typeof UpdateStatus>

/** What a restart restarts (docs/decisions/20261127-restart.md): the AI launcher only, or the whole app (the server). */
export const RestartWhat = z.enum(['ai', 'server'])
export type RestartWhat = z.infer<typeof RestartWhat>
/** Admin › System › Health "Restart…": what this server offers, whether one waits, the last one. */
export const RestartStatus = z.object({
  /** server: a supervisor starts the server again (the bootstrap, office mode); ai: an installed launcher that knows the
   * restart request */
  options: z.object({ server: z.boolean(), ai: z.boolean() }),
  /** the caller may restart at once, cutting running answers (the owner; an admin only "when answers finish") */
  now: z.boolean(),
  /** answers running now (a count only, never whose) */
  running: z.number().int().nonnegative(),
  /** a restart that waits for running answers: what, since when, at the latest until when; going: the wait is over and
   * it restarts now (no "now" or "don't restart" any more) */
  waiting: z.object({ what: RestartWhat, since: IsoTime, until: IsoTime, going: z.boolean().optional(),
    /** the caller may call it off: the owner, or the admin who asked for it (never whose it is) */
    mayCancel: z.boolean().optional() }).nullable(),
  /** the last restart in the last 24 hours */
  last: z.object({ what: RestartWhat, at: IsoTime }).nullable(),
  /** the last "AI only" restart got no answer from the launcher (in the last 24 hours, newer than `last`) */
  failed: z.object({ what: RestartWhat, at: IsoTime }).nullable(),
  /** why a restart cannot start now, in the caller's language; null: it can */
  blocked: z.string().nullable(),
  /** the supervisor's watchdog stopped restarting a server that keeps hanging (until it answers again) */
  watchdogGaveUp: z.object({ since: IsoTime }).nullable(),
})
export type RestartStatus = z.infer<typeof RestartStatus>
/** After-update to-dos (server/src/system/after-update.ts): something a release leaves for an admin to do, shown on Admin
 * Home with a button until it is done or dismissed. `id` is stable; clients show only the ids they know. */
export const AfterUpdateAction = z.object({
  id: z.string(),
  /** the version it came with */
  since: z.string(),
  /** where its button goes (an admin path) */
  to: z.string(),
})
export type AfterUpdateAction = z.infer<typeof AfterUpdateAction>
export const ReauthBody = z.object({ ...ReauthFields })
export const StartUpdateBody = ReauthBody.extend({
  /** default: the available version; 'rollback' = switch back to the previous version */
  version: z.string().max(50).optional(),
  rollback: z.boolean().optional(),
  /** "Update now anyway": do not wait for running tasks (they stop and say so, with Try again). Default: wait for them,
   * at most 30 minutes */
  force: z.boolean().optional(),
})

export const BackupInfo = z.object({
  id: z.string(),
  kind: z.enum(['daily', 'manual', 'pre-update', 'pre-migrate']),
  createdAt: IsoTime,
  size: z.number().int().nonnegative(),
  /** includes the team folder (full or incremental) or only the DB */
  scope: z.enum(['db', 'full', 'incremental']),
})
export type BackupInfo = z.infer<typeof BackupInfo>
/** The last restore (the activity log's `backup.restore`): which backup, made when, put back when, by whom, and whether
 * it worked (a failed one kept the data as it was). */
export const LastRestore = z.object({
  backupId: z.string(),
  backupCreatedAt: IsoTime.nullable(),
  at: IsoTime,
  by: UserRef.nullable(),
  ok: z.boolean(),
})
export type LastRestore = z.infer<typeof LastRestore>
export const StartBackupBody = z.object({ scope: z.enum(['db', 'full']).default('full') })
export const StartRestoreBody = ReauthBody.extend({ backupId: z.string().min(1).max(200) })
export const StartRestartBody = ReauthBody.extend({
  what: RestartWhat,
  /** idle: when the running answers finish (at most 10 minutes); now: at once (the owner only) */
  when: z.enum(['idle', 'now']),
})
/** Export (tab 6): chats as Markdown, memories as CSV, the team folder as is. Written to users/<owner>/exports/. */
export const StartExportBody = z.object({ what: z.array(z.enum(['chats', 'memories', 'files'])).min(1), password: z.string().min(8).max(256).optional() })
export type StartExportBody = z.infer<typeof StartExportBody>

export const ConnectionMode = z.enum(['relay', 'self-relay', 'cloudflare', 'tailscale', 'direct-only'])
export type ConnectionMode = z.infer<typeof ConnectionMode>
export const ConnectionStatus = z.object({
  mode: ConnectionMode,
  /** team address, e.g. https://acme.treesoop.com (dev: http://acme.localhost:19100) */
  address: z.string().nullable(),
  state: z.enum(['connected', 'connecting', 'offline', 'replaced', 'not_registered', 'disabled']),
  /** replaced = another server with the same key took over (relay close 4009); it must not reconnect */
  detail: z.string().nullable(),
  connectedSince: IsoTime.nullable(),
  /** office-network direct connection (TLS 8443): cert fingerprint for desktop pinning */
  direct: z.object({ enabled: z.boolean(), port: z.number().int(), fingerprintSha256: z.string().nullable() }),
  /** the team name registered at the relay (relay.teamName in config/server.json; self-relay needs one) */
  teamName: z.string().nullable().optional(),
  /** the modes this server offers in Admin > System > Change connection; "relay" (the official relay) only while it runs */
  availableModes: z.array(ConnectionMode).optional(),
  /** the address the team reaches this server at without the relay, as far as it knows (host only, e.g.
   * team.example.com: tunnel.host or an https origin with an internet name, server/src/system/connection.ts
   * publicAddress); null = none, so without the relay only the office network */
  publicAddress: z.string().nullable().optional(),
  /** the server's own public address has a country or network list, and the team has an app posting in a room: apps
   * reach it anyway at its /in/ addresses (docs/DECISIONS.md "Apps posting in rooms", owner decision 8). Older servers
   * omit it */
  appsAnywhere: z.boolean().optional(),
  /** a Linux server inside WSL on a Windows PC (server/src/system/wsl.ts): no office network reaches it, so without the
   * relay or a public address only this PC opens the team ("This PC only", not "Office network only"). Older servers
   * omit it */
  wsl: z.boolean().optional(),
})
export type ConnectionStatus = z.infer<typeof ConnectionStatus>
/** Team name at a relay: becomes <name>.<relay domain>. ASCII lowercase letters, digits and inner hyphens (tab 6). */
export const RelayTeamName = z.string().trim().toLowerCase().min(2).max(40).regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/)
export const UpdateConnectionBody = z.object({
  mode: ConnectionMode,
  /** self-relay URL */
  relayUrl: z.url().optional(),
  /** team name at the relay (self-relay: required unless one is set already) */
  teamName: RelayTeamName.optional(),
  /** claim code from the account console (the official relay add-on, control-plane 3.13): registers the address
   * without proof of work at a relay with closed registration. Used once, at the next start. */
  claimCode: z.string().trim().min(16).max(64).regex(/^[A-Za-z0-9 -]+$/).optional(),
  ...ReauthFields,
})

/**
 * Office-network direct connection info (design tab 4 / 6). The desktop app asks the team address (real TLS) and
 * then accepts only this certificate on the LAN addresses (no trust on first use). Signed-in users only.
 */
export const ConnectInfo = z.object({
  /** stable id of this team server (the same in every answer; Bonjour TXT later) */
  teamId: z.string().min(1).max(200),
  /** SHA-256 of the LAN certificate (DER), hex, with or without colons; null when the office connection is off */
  lanCertSha256: z.string().regex(/^([0-9A-Fa-f]{2}:?){31}[0-9A-Fa-f]{2}$/).nullable(),
  lanPort: z.number().int().min(1).max(65535),
  /** e.g. ["acme-mac.local", "192.168.0.20"] */
  lanHosts: z.array(z.string().min(1).max(253)).max(8),
  /** the team address apps should use (the relay address); null when there is none */
  canonicalOrigin: z.string().nullable().optional(),
})
export type ConnectInfo = z.infer<typeof ConnectInfo>
/** Why the desktop app could not use the office address it found (counted once per session per hour). */
export const LanFailureCode = z.enum(['unreachable', 'cert_mismatch', 'timeout'])
export type LanFailureCode = z.infer<typeof LanFailureCode>
export const LanFailureBody = z.object({ code: LanFailureCode })

// ---------------- storage (server/src/system/storage.ts) ----------------
export const StorageLevel = z.enum(['ok', 'warn', 'high', 'full'])
export type StorageLevel = z.infer<typeof StorageLevel>
const Bytes = z.number().nonnegative()
export const StorageBreakdown = z.object({
  /** of team: files of deleted chats and rooms, kept 30 days before they are removed (absent from an older server) */
  kept: Bytes.optional(),
  /** files sent in conversations (<team>/.system/rooms; not in `team`). One number for the whole team, never split by
   * person or conversation (docs/decisions/20261116-room-files-storage-line.md). Absent from an older server */
  rooms: Bytes.optional(),
  /** the folder sync's hidden history repos (<team>/.system/git; not in `team`). Absent from an older server */
  projectHistory: Bytes.optional(),
  team: Bytes, history: Bytes, trash: Bytes, backups: Bytes, models: Bytes, data: Bytes, app: Bytes, other: Bytes })
export type StorageBreakdown = z.infer<typeof StorageBreakdown>
export const StorageStatus = z.object({
  /** With a plan: total = the plan's bytes, used = the team's data (not the software on the disk, server/src/system/
   * storage.ts; statfs until the first measurement), free = what is left of it, at most the real disk's free space.
   * Without a plan: statfs of the team folder's disk */
  totalBytes: Bytes, usedBytes: Bytes, freeBytes: Bytes,
  /** used / (used + available), or used / the plan's bytes (100 at most), 0–100 */
  percent: z.number().min(0).max(100),
  /** ok < 80% <= warn < 90% <= high < 95% <= full */
  level: StorageLevel,
  /** writes are refused when the free space would drop under this */
  reserveBytes: Bytes,
  /** saves, uploads and the AI's writes are refused now (507 storage_full) */
  writesRefused: z.boolean(),
  /** over the plan's limit on a larger disk: when the grace period ends (in the past = it ended), else null. After it,
   * writes are refused until the use is under the limit */
  graceEndsAt: IsoTime.nullable(),
  /** what uses the space (measured hourly; null until the first measurement) */
  breakdown: StorageBreakdown.nullable(),
  measuredAt: IsoTime.nullable(),
  /** the plan's disk (the hosted cloud), else null. The rest of the plan: GET /api/admin/plan */
  planDiskGiB: z.number().nullable(),
  /** when an owner or admin last pressed "Ask people to clean up", while it is still that day in the team's time zone
   * (the button then reads "Asked today"); null otherwise; absent from an older server. Never who was asked. */
  cleanupAskedAt: IsoTime.nullable().optional(),
})
export type StorageStatus = z.infer<typeof StorageStatus>

// ---------------- the plan and the operator's notices (server/src/system/limits.ts, managed.ts; control-plane 3.5.6) ----------------
/** Admin > System > Plan: what plan.json allows and what the team uses of it. null plan = no plan file (self-hosted,
 * no limits beyond the admin's settings). */
export const PlanStatus = z.object({
  plan: z.object({
    /** plan id (basic, team, pro, ...) */
    id: z.string(),
    /** the plan's display name in the caller's language (plan.json display.name), else the id */
    name: z.string(),
    maxConcurrency: z.number().int(),
    /** answers at the same time now: min(the admin's setting, maxConcurrency) */
    concurrency: z.number().int(),
    /** active accounts allowed (owner included, disabled ones not); null = no limit */
    maxActiveMembers: z.number().int().nullable(),
    activeMembers: z.number().int(),
    diskGiB: z.number(),
    memoryMiB: z.number().int(),
    cpuCores: z.number().int(),
    /** local backups are kept this many days (the hosted cloud: 3, the off-site copy is the long one) */
    localBackupRetentionDays: z.number().int(),
    /** account = where the owner changes the plan; status page; support (a mail address or a URL) */
    links: z.object({ account: z.string(), status: z.string(), support: z.string() }).nullable(),
    updatedAt: IsoTime.nullable(),
  }).nullable(),
})
export type PlanStatus = z.infer<typeof PlanStatus>

export const NoticeLevel = z.enum(['info', 'warn', 'critical'])
export type NoticeLevel = z.infer<typeof NoticeLevel>
/** One notice of the operator (<base>/root/notices.json, written by `mycel-ctl notices-set`), already in the caller's
 * language and only when it is meant for the caller's role. */
export const ManagedNotice = z.object({
  id: z.string(),
  level: NoticeLevel,
  text: z.string(),
  /** https link to more (status page, billing, changelog) */
  link: z.string().nullable(),
  /** shown until then; null = until the operator removes it */
  until: IsoTime.nullable(),
  /** info and warn: the person may hide it on this browser; critical stays */
  dismissible: z.boolean(),
})
export type ManagedNotice = z.infer<typeof ManagedNotice>
/** The hosting service is moving the team server to a bigger one (notices.json `serverMove`, written by the control
 * plane; shared/src/cloud-protocol/files.ts ServerMove). The apps use it to say why the connection drops during the move
 * (web/src/lib/serverMove.ts), the server to leave out the "disk smaller than the plan" warning
 * (server/src/system/disk-plan.ts). */
export const ServerMoveInfo = z.object({
  state: z.enum(['waiting', 'moving', 'failed']),
  since: IsoTime,
  expectedBy: IsoTime.nullable(),
})
export type ServerMoveInfo = z.infer<typeof ServerMoveInfo>
/** a move past its expected end by this much is late */
export const SERVER_MOVE_LATE_MS = 2 * 3_600_000
/** a move with no expected end (waiting for room, a move by hand) is late this long after it was asked */
export const SERVER_MOVE_NO_ETA_LATE_MS = 24 * 3_600_000
/** The move is still on its way (waiting or moving, not late): the one rule of the server and the apps. */
export function serverMoveUnderway(m: ServerMoveInfo | null | undefined, now: number): boolean {
  if (!m || m.state === 'failed') return false
  const by = m.expectedBy === null ? NaN : Date.parse(m.expectedBy)
  const lateAt = Number.isFinite(by) ? by + SERVER_MOVE_LATE_MS : Date.parse(m.since) + SERVER_MOVE_NO_ETA_LATE_MS
  return !(Number.isFinite(lateAt) && now > lateAt)
}
/** serverMove: absent on a self-hosted server and on servers before 2026-12-07; null when no move is known */
export const ManagedNotices = z.object({ items: z.array(ManagedNotice), serverMove: ServerMoveInfo.nullable().optional() })
export type ManagedNotices = z.infer<typeof ManagedNotices>

export const SYSTEM = {
  health: endpoint({ method: 'GET', path: '/api/health', auth: 'public', owner: 'G', response: Health, summary: 'Liveness for the menubar app, relay and update check. No private data.' }),
  diagnostics: endpoint({ method: 'GET', path: '/api/admin/diagnostics', auth: 'owner', owner: 'G', response: Diagnostics, summary: 'Relay, disk, engine keys, queue, pf anchor, sandbox, backups.' }),
  updateStatus: endpoint({ method: 'GET', path: '/api/admin/update', auth: 'owner', owner: 'G', response: UpdateStatus, summary: 'Current / available version.' }),
  startUpdate: endpoint({ method: 'POST', path: '/api/admin/update', auth: 'owner-reauth', owner: 'G', status: 202, body: StartUpdateBody, response: JobAccepted, summary: 'Back up the DB, switch app/current, restart; roll back if the health check fails.' }),
  restartStatus: endpoint({ method: 'GET', path: '/api/admin/restart', auth: 'admin', owner: 'G', response: RestartStatus, summary: 'What Restart offers on this server (the AI only, the whole app), the restart waiting for running answers (a count, no names), the last one, and why one cannot start now.' }),
  startRestart: endpoint({ method: 'POST', path: '/api/admin/restart', auth: 'admin-reauth', owner: 'G', status: 202, body: StartRestartBody, response: RestartStatus, summary: 'Restart the AI or the whole app when running answers finish (at most 10 minutes) or at once (owner only). Refused during maintenance, an update, a prepared restore, and past 5 an hour (2 minutes apart). Audited.' }),
  restartNow: endpoint({ method: 'POST', path: '/api/admin/restart/now', auth: 'owner-reauth', owner: 'G', body: ReauthBody, response: RestartStatus, summary: 'The waiting restart goes at once (running answers end and say so, with Try again).' }),
  cancelRestart: endpoint({ method: 'DELETE', path: '/api/admin/restart', auth: 'admin', owner: 'G', response: RestartStatus, summary: 'The waiting restart is called off (the owner, or the admin who asked for it).' }),
  afterUpdateActions: endpoint({ method: 'GET', path: '/api/admin/after-update', auth: 'admin', owner: 'G', response: z.object({ items: z.array(AfterUpdateAction) }), summary: 'What a release left for an admin to do and that still applies to this team (not dismissed).' }),
  dismissAfterUpdate: endpoint({ method: 'POST', path: '/api/admin/after-update/:id/dismiss', auth: 'admin', owner: 'G', status: 204, body: z.object({}), response: empty, summary: 'Remember for the team that one after-update to-do is not needed.' }),
  listBackups: endpoint({ method: 'GET', path: '/api/admin/backups', auth: 'owner', owner: 'G', response: z.object({ items: z.array(BackupInfo), lastRestore: LastRestore.nullable().optional(), retentionDays: z.number().int().positive().optional() }), summary: 'Backups in .system/backups/, the last restore (which backup, when, by whom, ok), and how many days this server keeps its backups (retentionDays: the plan\'s localBackupRetentionDays, else 14).' }),
  startBackup: endpoint({ method: 'POST', path: '/api/admin/backup', auth: 'owner', owner: 'G', status: 202, body: StartBackupBody, response: JobAccepted, summary: 'Back up now (VACUUM INTO + team folder manifest diff).' }),
  startRestore: endpoint({ method: 'POST', path: '/api/admin/restore', auth: 'owner-reauth', owner: 'G', status: 202, body: StartRestoreBody, response: JobAccepted, summary: 'Restore a backup (everything after it is lost; the UI shows how much).' }),
  startExport: endpoint({ method: 'POST', path: '/api/admin/export', auth: 'owner', owner: 'G', status: 202, body: StartExportBody, response: JobAccepted, summary: 'Export chats / memories / files (optionally password-encrypted with age).' }),
  // Settings › Export (QA AP-038): every member, their own chats only (docs/decisions/20261120-export-my-chats.md)
  startMyExport: endpoint({ method: 'POST', path: '/api/me/export', auth: 'user', owner: 'G', status: 202, response: JobAccepted, summary: "A ZIP of the caller's own AI chats (Markdown + JSON per chat, attachments as links), built on the server. Never a chat of somebody else, also not one shared with the caller. One at a time per person (409 busy). Result: MyExportResult." }),
  myExportDownload: endpoint({ method: 'GET', path: '/api/me/export/:jobId/download', auth: 'user', owner: 'G', response: stream(false), summary: "The ZIP of the caller's own export job, for 24 hours after it is made (404 for anyone else's job and after that)." }),
  connection: endpoint({ method: 'GET', path: '/api/admin/connection', auth: 'owner', owner: 'G', response: ConnectionStatus, summary: 'Relay / direct connection state (from the relay client, component F).' }),
  connectInfo: endpoint({ method: 'GET', path: '/api/connect-info', auth: 'user', owner: 'G', response: ConnectInfo, summary: 'Office-network address and certificate fingerprint for the desktop app (pinning).' }),
  lanFailure: endpoint({ method: 'POST', path: '/api/connect-info/lan-failure', auth: 'user', owner: 'G', status: 204, body: LanFailureBody, response: empty, summary: 'The desktop app could not use the office address (shown in Diagnostics).' }),
  updateConnection: endpoint({ method: 'PUT', path: '/api/admin/connection', auth: 'owner-reauth', owner: 'G', body: UpdateConnectionBody, response: ConnectionStatus, summary: 'Change the connection mode.' }),
  askStorageCleanup: endpoint({ method: 'POST', path: '/api/admin/storage/ask-cleanup', auth: 'admin', owner: 'G', response: z.object({ askedAt: IsoTime }), summary: 'Ask the people whose files in conversations take the most space (over 1 GB each, else over 100 MB) to delete what they no longer need: an Activity notice each. Once a day for the team (a second press that day sends nothing). The answer and the audit row never say who or how many.' }),
  storage: endpoint({ method: 'GET', path: '/api/admin/storage', auth: 'admin', owner: 'G', response: StorageStatus, summary: 'Storage use of the team disk (statfs), what uses it, the plan\'s disk when there is one.' }),
  plan: endpoint({ method: 'GET', path: '/api/admin/plan', auth: 'admin', owner: 'G', response: PlanStatus, summary: 'The plan (plan.json): limits, what the team uses of them, where to change it. null without a plan file.' }),
  managedNotices: endpoint({ method: 'GET', path: '/api/managed/notices', auth: 'user', owner: 'G', response: ManagedNotices, summary: 'The operator\'s notices (notices.json) meant for the caller\'s role, in the caller\'s language.' }),
} as const
