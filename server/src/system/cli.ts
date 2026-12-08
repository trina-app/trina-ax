// Admin command line for the installed server (component G). Bundled as server/src/admin.js next to main.js and run
// as the server account by the admin scripts (scripts/*-macos.sh) and the install test:
//
//   sudo -u _axserver <base>/app/current/bin/bun <base>/app/current/server/src/admin.js <command> ...
//
// Commands (MYCEL_CONFIG / MYCEL_MODE=prod select the installation, like the server itself):
//   backup [--scope db|full] [--kind pre-update] back up now (same as the nightly backup; the office updater marks
//                                                its own as pre-update)
//   list-backups                                 JSON list
//   archive --out <file> [--password-stdin]      DB + team folder in one .tar.zst(.age) stream, for an external disk
//   archive --zip --out <file.zip>               the plain ZIP for people: folders, chats as text and JSON, README.txt
//                                                (system/team-export-zip.ts); not encrypted, not for restore-archive
//   restore-archive --in <file> --to <dir> [--password-stdin]
//                                                decrypt + unpack into a NEW folder; it appears only when the whole
//                                                archive decrypted and unpacked cleanly and the DB passes its check
//   restore-team --backup <id> --to <dir>        rebuild the team folder as it was at a backup (new folder)
//   stage-restore --backup <id>                  check a DB backup and stage it; the server swaps it in at its next
//                                                start (same as POST /api/admin/restore)
//   stage-update <bundle.tar.zst>                verify and unpack a release into app/versions/
//   switch <version> [--restart] | rollback [--restart]
//                                                point app/current at a staged version; --restart stops the running
//                                                server (pid from status/status.json) so root/bootstrap starts it
//   prune-versions [--dry-run]                   remove old version and engine folders now, as the server does hourly
//                                                (system/prune.ts); --dry-run only lists what would go. JSON
//   desktop-refresh [--from <folder>] [--force]  the Windows desktop app of this release into data/downloads now, as a
//                                                Linux server does after each start (system/windows-app.ts); --from: the
//                                                feed's <channel>.json, installer and latest.yml copied into a folder
//                                                (no internet); --force tries a version that failed today again. JSON
//   codex-login | codex-status | codex-logout   the engine account's own Codex (ChatGPT) sign-in, through the launcher:
//                                                codex-login prints a URL and a one-time code (device auth). Older
//                                                setup: in managed mode ChatGPT is connected from Admin > AI connections
//   credentials-rekey                            encrypt every AI connection's secret again under a new key file
//                                                (credentials.key.<N>) and remove the older one; JSON {rekeyed}
//   drive-rekey                                  rotate personal Drive secrets in their dedicated key directory;
//                                                retain older keys for backups/in-flight readers; JSON {rekeyed}
//   google-broker-key [--json]                   for a self-installed server that signs in to Google through the hosting
//                                                service: the relay public key (SPKI base64) and this server's public
//                                                address, to register there (integrations/google-drive/broker.ts).
//                                                Never the private key, and never makes one: exit 1 "start the
//                                                server first" (JSON { error: "no_key" }) before the server made it.
//                                                Plain text, or JSON { publicKey, address }
//
// For the hosted service's root tool (mycel-ctl / mycel-enroll, control-plane 3.5.3, system/cloud-admin.ts):
//   relay-key [--sign-register <slug> <ts>] [--sign-rotate <teamId>] [--sign-reattach <tenantId> <teamId> <ts>]
//   setup-status | setup-token-rotate
//   cloud-backup prepare --kind daily|manual|pre-update|final [--local-id <id>] | cloud-backup upload  (stdin JSON)
//   archive --passphrase-random --upload         the whole team, age with a random passphrase, to presigned URLs (stdin);
//                                                with `zip` in stdin also the plain ZIP, age to the CP's one-time key
//   restore-artifacts --dir <chain> --to <dir>   rebuild db/ + team/ from a downloaded, decrypted off-site chain
//   restore-verify --dir <chain> --expect JSON   the same into a throwaway folder, compared with the backup's totals
//   cloud-status [--onboarding]                  the app's part of TenantStatus (system/cloud-tenant.ts)
//   cloud-idle                                   F2 sleep facts from status.json (system/cloud-tenant.ts)
//   mfa-reset --username U                       remove an owner's or admin's authenticator (lost phone), JSON;
//                                                exit 3 "owner_recovery_locked" like reset-link
//   reset-link [--username U]                    one-time reset link at publicOrigins[0] (the owner by default), JSON;
//                                                exit 3 "owner_recovery_locked" for an owner or admin after a hosted
//                                                handover until owner-recovery-claimed (admin/handover.ts)
//   owner-recovery-claimed                       the new owner claimed recovery: owner and admin links again, JSON
//   credentials-escrow-out --recipient age1…     the AI connections' key age-armored to the CP's escrow recipient
//   hosted-speech-key < { key | null }           the hosting service's speech-to-text key (stdin only), JSON { ok, set }
//
// For the root update timer (`mycel-ctl update --scheduled`, native/cmd/mycel-ctl/schedule.go):
//   update-window                                the team's update window and time zone, one JSON line
//                                                { window, timeZone, custom, installId? } (system/update-job.ts
//                                                updateWindowAnswer; installId for the staged roll-out, system/rollout.ts)
//
// Run by scripts/install-macos.sh as root with the admin.js of the bundle it installs (no config, explicit paths only):
//   lan-cert --cert F --key F [--fingerprint F]  make or keep the office TLS certificate (system/lan-cert.ts); JSON
//   install-state --current V|'' --version V --state F --out F
//                                                plan app/current + state.json for this install (system/install-plan.ts)
//   compare-versions A B                         -1 / 0 / 1 (A older / same / newer than B)
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { loadAppConfig, type AppConfig } from '../app-config'
import { SERVER_VERSION, createContext } from '../context'
import { Database } from 'bun:sqlite'
import { openDb, requiredReaderLevelOfFile } from '../db'
import { createLogger, silentLogger } from '../log'
import { BackupManager, endSessions, inspectDbCopy, vacuumInto, withoutHostingKey } from './backup'
import { planInstallState } from './install-plan'
import { ensureLanCert } from './lan-cert'
import { resolveLayout } from './layout'
import { walkTree } from './manifest'
import { backupWalk } from './regenerable'
import { ageDecrypt, ageEncrypt, isAgeFile, readFileChunks, writeAtomic, zstdCompress, zstdDecompress } from './streams'
import { extractTar, tarStream, type TarEntryInput } from './tar'
import { teamExportEntries } from './team-export-zip'
import { zipOut } from './zip-out'
import { compareVersions, UpdateManager } from './update'
import { updateWindowAnswer } from './update-job'
import { existingInstallId, getTeamSettings, teamTimeZone } from '../admin/settings'
import { pruneVersions } from './prune'
import { feedRootOf, folderFetch, refreshWindowsApp } from './windows-app'
import { DEFAULT_FEED } from '../office/release'
import { codexCommand } from './codex-login'
import { archiveUpload, cloudBackupPrepare, cloudBackupUpload, relayKeyCommand, restoreArtifacts, restoreVerify, rotateSetupToken, setupStatus } from './cloud-admin'
import { makeCredCtx } from '../credentials/store'
import { DriveStore } from '../integrations/google-drive/store'
import { rekeyDrive } from '../integrations/google-drive/rekey'
import { googleBrokerKey } from '../integrations/google-drive/broker'
import { rekeyCredentials } from '../credentials/rekey'
import { cloudIdle, cloudStatus, credentialsEscrowOut, resetLinkBase, setHostedSpeechKey } from './cloud-tenant'
import { configurePlan } from './limits'
import { createResetLink } from '../auth/accounts'
import { clearRecoveryLock, resetLinkRefused } from '../admin/handover'
import { authOf, installAuth } from '../auth/service'
import { resetMfa } from '../auth/mfa'
import { audit } from '../admin/audit'
import { notifyHosting, notifySignInChange, type HostingNoticeEvent } from '../notifications/service'

async function stdinJson(): Promise<unknown> {
  const text = await new Response(Bun.stdin.stream()).text()
  try { return JSON.parse(text) } catch { throw new Error('stdin must be one JSON object') }
}

function arg(args: string[], name: string): string | null {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] ?? null : null
}

async function readPassword(args: string[]): Promise<string | null> {
  if (!args.includes('--password-stdin')) return null
  const text = await new Response(Bun.stdin.stream()).text()
  const pw = text.replace(/\r?\n$/, '')
  if (pw.length < 8) throw new Error('password must be at least 8 characters')
  return pw
}

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...args] = argv
  if (cmd === 'lan-cert') {
    const cert = arg(args, '--cert'), key = arg(args, '--key')
    if (!cert || !key) throw new Error('lan-cert needs --cert <file> --key <file>')
    const r = ensureLanCert({ certFile: path.resolve(cert), keyFile: path.resolve(key), fingerprintFile: arg(args, '--fingerprint') })
    console.log(JSON.stringify(r))
    return 0
  }
  if (cmd === 'compare-versions') {
    // -1 / 0 / 1 as `a` is older than / the same as / newer than `b` (the installer's root/VERSION check)
    const [a, b] = args
    if (!a || !b) throw new Error('compare-versions needs two versions')
    console.log(String(compareVersions(a, b)))
    return 0
  }
  if (cmd === 'install-state') {
    const version = arg(args, '--version'), stateFile = arg(args, '--state'), outFile = arg(args, '--out')
    if (!version || !stateFile || !outFile || !args.includes('--current')) throw new Error('install-state needs --current V --version V --state F --out F')
    let state: unknown = null
    try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch {}
    const plan = planInstallState({ current: arg(args, '--current') || null, version, state })
    fs.writeFileSync(outFile, JSON.stringify(plan.state, null, 2) + '\n', { mode: 0o640 })
    console.log(plan.action)
    return 0
  }
  const cfg = loadAppConfig({ argv: [] })
  const log = createLogger({ level: 'warn' })
  const layout = resolveLayout(cfg)
  const out = (v: unknown) => console.log(JSON.stringify(v, null, 1))
  const dbFile = path.join(cfg.dataDir, 'app.db')
  const updates = () => new UpdateManager({ appDir: layout.appDir, dataDir: cfg.dataDir, version: SERVER_VERSION, channel: cfg.update.channel, feedUrl: cfg.update.feedUrl, log,
    // `rollback` refuses a version that cannot read the database (QA TC-336); `switch` stays the administrator's choice
    dbReaderLevel: () => requiredReaderLevelOfFile(dbFile) })
  const backups = () => {
    const db = openDb(dbFile)
    return { db, mgr: new BackupManager({ db, dbFile, layout, log, version: SERVER_VERSION }) }
  }

  switch (cmd) {
    case 'backup': {
      const { db, mgr } = backups()
      try { out(await mgr.run({ kind: arg(args, '--kind') === 'pre-update' ? 'pre-update' : 'manual', scope: arg(args, '--scope') === 'db' ? 'db' : 'full' })) } finally { db.close() }
      return 0
    }
    case 'list-backups': {
      const { db, mgr } = backups()
      try { out(mgr.list()) } finally { db.close() }
      return 0
    }
    case 'archive': {
      if (args.includes('--upload')) {
        if (!args.includes('--passphrase-random')) throw new Error('archive --upload needs --passphrase-random (the passphrase is printed once)')
        const r = await archiveUpload({ dbFile, teamRoot: cfg.teamRoot, dataDir: cfg.dataDir }, await stdinJson())
        await hostingCopied(cfg, dbFile, 'hosting.export', { size: r.size, sha256: r.sha256 }, { event: 'hosting.exported' })
        out(r)
        return 0
      }
      const dest = arg(args, '--out')
      if (!dest) throw new Error('archive needs --out <file>')
      if (args.includes('--zip')) {
        // the plain ZIP for people (folders, chats as text and JSON, README.txt): not encrypted, not for restoring
        const tmpDb = path.join(cfg.dataDir, `archive-${process.pid}.sqlite`)
        await vacuumInto(dbFile, tmpDb)
        try {
          withoutHostingKey(tmpDb)
          const w = await writeAtomic(zipOut(teamExportEntries({ dbFile: tmpDb, teamRoot: cfg.teamRoot })), path.resolve(dest), 0o600)
          out({ file: path.resolve(dest), size: w.size, sha256: w.sha256, encrypted: false })
        } finally {
          await fsp.rm(tmpDb, { force: true })
        }
        return 0
      }
      const pw = await readPassword(args)
      const tmpDb = path.join(cfg.dataDir, `archive-${process.pid}.sqlite`)
      await vacuumInto(dbFile, tmpDb)
      try {
        // an archive leaves the server: the hosting service's key does not go with it
        withoutHostingKey(tmpDb)
        const tree = await walkTree(cfg.teamRoot, backupWalk)
        const entries: TarEntryInput[] = [
          { name: 'db', type: 'dir' }, { name: 'db/app.sqlite', type: 'file', source: tmpDb },
          { name: 'team', type: 'dir' },
          ...tree.dirs.map((d) => ({ name: `team/${d.rel}`, type: 'dir' as const, mode: d.mode, mtimeMs: d.mtimeMs })),
          ...tree.files.map((f) => ({ name: `team/${f.rel}`, type: 'file' as const, source: f.abs })),
        ]
        const z = zstdCompress(tarStream(entries))
        const w = await writeAtomic(pw ? ageEncrypt(z, pw) : z, path.resolve(dest), 0o600)
        out({ file: path.resolve(dest), size: w.size, sha256: w.sha256, encrypted: !!pw, files: tree.files.length })
      } finally {
        await fsp.rm(tmpDb, { force: true })
      }
      return 0
    }
    case 'restore-archive': {
      const src = arg(args, '--in'), to = arg(args, '--to')
      if (!src || !to) throw new Error('restore-archive needs --in <file> --to <new folder>')
      const target = path.resolve(to)
      if (fs.existsSync(target)) throw new Error(`${target} already exists`)
      const encrypted = await isAgeFile(src)
      const pw = await readPassword(args)
      if (encrypted && !pw) throw new Error('this archive is encrypted: pass the password on stdin with --password-stdin')
      const tmp = `${target}.partial-${process.pid}`
      await fsp.mkdir(tmp, { recursive: true, mode: 0o700 })
      try {
        const raw = readFileChunks(src)
        const n = await extractTar(zstdDecompress(encrypted ? ageDecrypt(raw, pw!) : raw), tmp)
        inspectDbCopy(path.join(tmp, 'db', 'app.sqlite'))
        // every consumer of the restored folder gets a database without sign-ins (endSessions says why)
        endSessions(path.join(tmp, 'db', 'app.sqlite'))
        if (!fs.existsSync(path.join(tmp, 'team'))) throw new Error('archive has no team folder')
        await fsp.rename(tmp, target)
        out({ restoredTo: target, entries: n })
      } catch (e) {
        await fsp.rm(tmp, { recursive: true, force: true })
        throw e
      }
      return 0
    }
    case 'restore-team': {
      const id = arg(args, '--backup'), to = arg(args, '--to')
      if (!id || !to) throw new Error('restore-team needs --backup <id> --to <new folder>')
      const { db, mgr } = backups()
      try { out(await mgr.restoreTeamTo(id, path.resolve(to))) } finally { db.close() }
      return 0
    }
    case 'stage-restore': {
      const id = arg(args, '--backup')
      if (!id) throw new Error('stage-restore needs --backup <id>')
      const { db, mgr } = backups()
      try { out(await mgr.stageDbRestore(id, null)) } finally { db.close() }
      return 0
    }
    case 'stage-update': {
      if (!args[0]) throw new Error('stage-update needs a bundle file')
      out(await updates().stage(path.resolve(args[0])))
      return 0
    }
    case 'switch':
    case 'rollback': {
      if (cmd === 'switch' && !args[0]) throw new Error('switch needs a version')
      out(cmd === 'switch' ? await updates().switchTo(args[0]!) : await updates().rollBack())
      if (args.includes('--restart')) {
        const pid = (JSON.parse(fs.readFileSync(path.join(layout.statusDir, 'status.json'), 'utf8')) as { pid: number }).pid
        process.kill(pid, 'SIGTERM')
      }
      return 0
    }
    case 'prune-versions': {
      if (!layout.appDir) throw new Error('prune-versions is only for an installed server (no app/ folder here)')
      if (cfg.office) throw new Error('office mode keeps app, app.previous and app.failed only; there is nothing to prune')
      const dryRun = args.includes('--dry-run')
      // the folders are the server account's: a real run as root would leave its record root's (a dry run only reads)
      if (!dryRun && process.getuid?.() === 0) throw new Error('run prune-versions as the server account (trina_admin in docs/BACKUP-RESTORE.md), not as root; --dry-run works as root')
      const r = await pruneVersions({ appDir: layout.appDir, running: SERVER_VERSION, dataDir: dryRun ? null : cfg.dataDir, dryRun })
      out(r)
      return r.errors.length ? 1 : 0
    }
    case 'desktop-refresh': {
      // the Windows desktop app of this server's release into data/downloads now, as the server does after each start
      // (system/windows-app.ts); --from <folder>: from <channel>.json, the installer and latest.yml copied there
      if (cfg.office) throw new Error('office mode offers the Windows app with its own updater (teamax update now; teamax desktop add)')
      if (process.getuid?.() === 0) throw new Error('run desktop-refresh as the server account (trina_admin in docs/BACKUP-RESTORE.md), not as root')
      const from = arg(args, '--from')
      const feed = feedRootOf(cfg.update.feedUrl) ?? (from ? DEFAULT_FEED : null)
      if (!feed) throw new Error('this server names no release feed (server.json update.feedUrl); copy the feed files into a folder and use --from <folder> (docs/INSTALL-LINUX.en.md "Windows app")')
      if (from !== null) {
        // trina_admin runs from / (docs/BACKUP-RESTORE.md): a relative folder would be looked for there
        if (!path.isAbsolute(from)) throw new Error(`--from needs the folder's full path (got ${from})`)
        const manifest = path.join(from, `${cfg.update.channel}.json`)
        try { fs.accessSync(manifest, fs.constants.R_OK) } catch {
          throw new Error(`${manifest} is missing or not readable by this account: copy office/${cfg.update.channel}.json of the feed (this server's channel) and the files it names into ${from}`)
        }
      }
      const r = await refreshWindowsApp({ dataDir: cfg.dataDir, version: SERVER_VERSION, channel: cfg.update.channel, feed, force: args.includes('--force'),
        ...(from ? { fetch: folderFetch(path.resolve(from), feed) } : {}) })
      out(r)
      // 0 only when the folder offers this release's app (or a newer one put there by hand); 'ahead': update the server first
      return ['offered', 'current', 'newer'].includes(r.kind) ? 0 : 1
    }
    case 'relay-key':
      out(relayKeyCommand(cfg.dataDir, args))
      return 0
    case 'setup-status':
    case 'setup-token-rotate': {
      const { db } = backups()
      try { out(cmd === 'setup-status' ? setupStatus(db, cfg.dataDir) : rotateSetupToken(db, cfg.dataDir)) } finally { db.close() }
      return 0
    }
    case 'cloud-backup': {
      if (args[0] === 'upload') {
        const input = await stdinJson()
        const r = await cloudBackupUpload(cfg.dataDir, input)
        // the daily offsite backup: one activity-log line per upload run, no notice (it would bury the Inbox every day)
        await hostingCopied(cfg, dbFile, 'hosting.offsite_backup', { backup: (input as { localId?: unknown }).localId ?? null, files: r.files.length }, null)
        out(r)
        return 0
      }
      if (args[0] !== 'prepare') throw new Error('cloud-backup prepare --kind K [--local-id ID] | cloud-backup upload < plan.json')
      const kind = arg(args, '--kind')
      if (kind !== 'daily' && kind !== 'manual' && kind !== 'pre-update' && kind !== 'final') throw new Error('--kind daily|manual|pre-update|final')
      const db = openDb(dbFile)
      try { out(await cloudBackupPrepare({ db, dbFile, layout, dataDir: cfg.dataDir, version: SERVER_VERSION, log }, kind, arg(args, '--local-id'))) } finally { db.close() }
      return 0
    }
    case 'restore-artifacts': {
      const dir = arg(args, '--dir'), to = arg(args, '--to')
      if (!dir || !to) throw new Error('restore-artifacts needs --dir <downloaded chain> --to <new folder> [--keep-sign-ins]')
      // --keep-sign-ins: only mycel-enroll, when the hosting service's answer says the restore is a server move
      out(await restoreArtifacts(path.resolve(dir), path.resolve(to), { keepSignIns: args.includes('--keep-sign-ins') }))
      return 0
    }
    case 'restore-verify': {
      const dir = arg(args, '--dir'), expect = arg(args, '--expect')
      if (!dir || !expect) throw new Error('restore-verify needs --dir <downloaded chain> --expect JSON')
      const r = await restoreVerify(path.resolve(dir), expect, cfg.dataDir)
      out(r)
      return r.ok ? 0 : 4
    }
    // the hosted service's tenant commands that need the app (system/cloud-tenant.ts, run by mycel-ctl)
    case 'cloud-status': {
      const { db, mgr } = backups()
      // the plan decides whether the team's data or statfs is reported (system/storage.ts teamDataBytesNow)
      configurePlan({ file: layout.planFile })
      // --onboarding: add the team's first days (mycel-ctl status --json --onboarding; counted only when asked)
      try { out(cloudStatus({ db, config: cfg, dataDir: cfg.dataDir, statusDir: layout.statusDir, secretsDir: layout.secretsDir, backups: mgr.metas(), onboarding: args.includes('--onboarding') })) } finally { db.close() }
      return 0
    }
    case 'cloud-idle': {
      out(cloudIdle({ statusDir: layout.statusDir }))
      return 0
    }
    case 'reset-link': {
      const base = resetLinkBase(cfg)
      // the same context as the account CLI (auth/cli.ts openCliContext; not imported: that file runs itself as main)
      const ctx = createContext({ config: cfg, db: openDb(dbFile), log: silentLogger })
      ctx.onClose(() => ctx.db.close())
      installAuth(ctx)
      try {
        const u = arg(args, '--username')
        const row = (u
          ? ctx.db.query("SELECT id, status, CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role FROM users WHERE username = ? AND deleted_at IS NULL").get(u)
          : ctx.db.query("SELECT id, status, CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role FROM users WHERE role = 'owner' AND deleted_at IS NULL ORDER BY (status = 'active') DESC, created_at LIMIT 1").get()) as { id: string; status: string; role: string } | null
        if (!row) throw new Error(u ? `no account "${u}"` : 'no owner yet')
        if (row.status !== 'active') throw new Error('that account is disabled')
        // 팀장 넘기기 (admin/handover.ts): after a transfer on a hosted team with handoverSafe, no link for an owner or an
        // admin, by either form, until the control plane reports the new owner's claim (owner-recovery-claimed). The
        // role is the account's now, so {owner:true} (the new owner) and {username} (anyone who runs the team) are refused
        // alike; members stay reachable. Exit 3, the code first, so mycel-ctl can tell it from a failure.
        if (resetLinkRefused(ctx.db, row)) {
          console.error('error: owner_recovery_locked: the team changed hands; owners and admins get no reset link until the new owner claims recovery')
          return 3
        }
        const link = createResetLink(ctx, row.id, null, base)
        out({ url: link.url, expiresAt: link.expiresAt })
      } finally { await ctx.close() }
      return 0
    }
    // the control plane (tenant command mfa-reset, shared/src/cloud-protocol/tenant-commands.ts) and the operator: an owner
    // or admin lost the authenticator and its recovery codes (auth/mfa.ts). JSON { ok, removed }
    case 'mfa-reset': {
      const u = arg(args, '--username')
      if (!u) throw new Error('mfa-reset needs --username U')
      const ctx = createContext({ config: cfg, db: openDb(dbFile), log: silentLogger })
      ctx.onClose(() => ctx.db.close())
      installAuth(ctx)
      try {
        const row = ctx.db.query("SELECT id, CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role FROM users WHERE username = ? AND deleted_at IS NULL").get(u) as { id: string; role: string } | null
        if (!row) throw new Error(`no account "${u}"`)
        // the same lock as reset-link (admin/handover.ts): after a hosted handover, removing an owner's or admin's
        // authenticator is a second way back into the team, so it waits for owner-recovery-claimed too. Exit 3.
        if (resetLinkRefused(ctx.db, row)) {
          console.error('error: owner_recovery_locked: the team changed hands; owners and admins get no reset link or authenticator reset until the new owner claims recovery')
          return 3
        }
        const removed = resetMfa(ctx.db, row.id)
        authOf(ctx).endUserSessions(row.id, 'logout')
        audit(ctx.db, { actor: null, action: 'auth.mfa_reset', target: row.id, detail: { via: 'ctl', had: removed } })
        notifySignInChange(ctx, row.id, null, 'signin_mfa_reset', { alsoTarget: true, owners: true })
        out({ ok: true, removed })
      } finally { await ctx.close() }
      return 0
    }
    // the control plane: the new owner confirmed a recovery and billing contact in the product (its claim link), so
    // owner and admin reset links may go out again (to that contact). JSON { ok, cleared }
    case 'owner-recovery-claimed': {
      const db = openDb(dbFile)
      try { out({ ok: true, cleared: clearRecoveryLock(db) }) } finally { db.close() }
      return 0
    }
    case 'credentials-escrow-out': {
      const r = arg(args, '--recipient')
      if (!r) throw new Error('credentials-escrow-out needs --recipient age1…')
      const res = await credentialsEscrowOut(layout.secretsDir, r)
      // no key yet: nothing was copied. The control plane takes this copy of every hosted team on day one (and after a
      // rekey), so it is routine setup: an activity-log line only, no Inbox notice (launch QA 2026-12-07,
      // docs/decisions/20261207-key-escrow-no-bell.md)
      if (!('absent' in res)) await hostingCopied(cfg, dbFile, 'hosting.key_escrow', { keyVersion: res.keyVersion }, null)
      out(res)
      return 0
    }
    case 'hosted-speech-key': {
      const input = await stdinJson()
      const db = openDb(dbFile)
      try { out(setHostedSpeechKey({ db, secretsDir: layout.secretsDir, config: cfg, log }, input)) } finally { db.close() }
      return 0
    }
    // the root update timer's window (mycel-ctl update --scheduled): the same window and zone the app's own updater keeps
    case 'update-window': {
      // read only, no migration: root asks every 15 minutes, also right after a switch while the old server still runs
      const db = new Database(dbFile, { readonly: true, strict: true })
      try { console.log(JSON.stringify(updateWindowAnswer(getTeamSettings(db), teamTimeZone(db), existingInstallId(db)))) } finally { db.close() }
      return 0
    }
    // the engine account's Codex login (server/src/system/codex-login.ts)
    case 'codex-login':
    case 'codex-status':
    case 'codex-logout':
      return codexCommand(cmd, cfg)
    // Personal Drive uses its own keys, separate from AI credential rotation.
    case 'drive-rekey': {
      const db = openDb(dbFile)
      try { out({ rekeyed: rekeyDrive(new DriveStore(db, path.join(layout.secretsDir, 'integrations', 'google-drive'))) }) }
      finally { db.close() }
      return 0
    }
    // the key and address the hosting service's operator registers for a self-installed server's Google sign-in
    case 'google-broker-key': {
      const r = googleBrokerKey(cfg.dataDir, cfg.tunnel?.host)
      // read only: the server makes the key as its own account; a root run must not leave one it cannot read
      if (!r.publicKey) {
        const message = 'no relay key yet: start the server first (it makes the key), then run this again'
        if (args.includes('--json')) out({ error: 'no_key', message, address: r.address })
        else console.error(`error: ${message}`)
        return 1
      }
      if (args.includes('--json')) { out(r); return 0 }
      console.log(`public key: ${r.publicKey}`)
      console.log(`address:    ${r.address ?? 'not set (set tunnel.host first: the hosting service sends people back only to this address)'}`)
      return 0
    }
    // AI connections: a new key for their secrets (credentials/rekey.ts)
    case 'credentials-rekey': {
      const db = openDb(dbFile)
      try {
        const cc = makeCredCtx({ db, secretsDir: layout.secretsDir, config: cfg, log })
        out({ rekeyed: rekeyCredentials(cc) })
      } finally { db.close() }
      return 0
    }
    default:
      console.error('usage: admin.js backup|list-backups|archive|restore-archive|restore-team|stage-restore|stage-update|switch|rollback|prune-versions|desktop-refresh|codex-login|codex-status|codex-logout|credentials-rekey|drive-rekey|google-broker-key|lan-cert|install-state|compare-versions|relay-key|setup-status|setup-token-rotate|cloud-backup|restore-artifacts|restore-verify|cloud-status|cloud-idle|reset-link|mfa-reset|credentials-escrow-out|hosted-speech-key|update-window (see server/src/system/cli.ts)')
      return 2
  }
}

/**
 * The hosting service took a copy of something that is the team's (QA TC-348): the AI connections' key, a full export
 * or an offsite backup. One activity-log line (actor none = the hosting service, like reset-link) and, for the export
 * only, a notice to the owners (Inbox, shown always; its source is the audit row). The key copy and the daily backup
 * are routine hosting work and give no notice. Called after the copy was made, and never fails the command: the
 * export's passphrase is printed only once, after this.
 */
async function hostingCopied(cfg: AppConfig, dbFile: string, action: 'hosting.key_escrow' | 'hosting.export' | 'hosting.offsite_backup', detail: Record<string, unknown>, notice: { event: HostingNoticeEvent; source?: string } | null): Promise<void> {
  try {
    const ctx = createContext({ config: cfg, db: openDb(dbFile), log: silentLogger })
    ctx.onClose(() => ctx.db.close())
    try {
      const id = audit(ctx.db, { actor: null, action, detail })
      if (notice) notifyHosting(ctx, notice.event, notice.source ?? String(id), { admins: false })
    } finally { await ctx.close() }
  } catch (e) {
    console.error(`warning: the activity log line for ${action} could not be written: ${(e as Error).message}`)
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(`error: ${(e as Error).message}`)
    process.exit(1)
  })
}
