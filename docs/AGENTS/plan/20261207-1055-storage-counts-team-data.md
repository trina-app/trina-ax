# A plan's storage counts the team's data, not the installed software

- Date (UTC): 2026-12-07 10:55
- Branch: `fix/storage-counts-team-data`
- Status: done
- Where: server/src/system (storage.ts, ops.ts, cloud-tenant.ts, cli.ts), native/cmd/mycel-ctl. Why: the plan's
  "used" figure is statfs of the whole data disk (see docs/REPOSITORY-RULES.md)
- Version impact: patch. A wrong figure is fixed; no API, schema or setting is added that a client must know.

## Goal

A brand-new hosted Free team showed "1.9 of 5 GB used" with no files and no people, and 2.4 GB half an hour later.
The figure is statfs of the data disk (all of /var/lib/mycel), so it counts what we install, not what the team keeps:
the app version folder (about 525 MB each; the current and the previous one are kept, so an update adds 525 MB until
the prune removes the older one), the Claude Code and Codex engines (about 400 and 280 MB), the root binaries (about
190 MB), the engine homes, models and local backups. The growth is an update landing (a new version folder), bounded by
the prune (system/prune.ts), not a log or a cache without a limit.

After this change a team with a plan sees, and is charged for, only its own data.

## Scope

In:
- "Team data" = the team folder (files, AI chats' files, files kept 30 days), files in conversations, the folder sync's
  history, file versions, the trash, and the database file (data/app.db).
- The hourly measurement (StorageMonitor.measure) keeps team data and the disk's used bytes at that moment in the
  settings table; between measurements team data = that value + what the disk's use changed since.
- With a plan: the storage card, the 80/95 % notices' plan side, the plan's limit and grace period, and the figure the
  control plane gets (mycel-ctl status resources.diskUsed, through admin.js cloud-status `teamDataBytes`) use team data.
- The real disk's reserve (writes refused near a full disk) is unchanged, and the level shown is the worse of the plan
  view and the real disk, so a physically full disk still warns.
- A new measurement after the prune removed a version, so a removed version leaves the figure soon.
- Without a plan (Mac, self-hosted): unchanged.

Out:
- The hosted VM's disk size (a Free team's disk is 5 GB, of which ~1.4–2.4 GB is software): sizing the disk as plan +
  software allowance is a control-plane change (placement capacity), left to trina-cloud.
- The post-payment disk warning (another session's work).

## Steps

1. storage.ts: team data from the measurement, kept in settings; teamUsed() used by planView, the grace state and
   the hard cap; shownView() for the card and the control plane.
2. ops.ts: re-measure after a prune that removed something.
3. cloud-tenant.ts / cli.ts: `teamDataBytes` in cloud-status. mycel-ctl puts it into resources.diskUsed when present.
4. Unit tests: tests/unit/g-storage.test.ts (team-data figure), g-cloud-tenant, mycel-ctl Go test.

## Decisions

docs/decisions/20261207-storage-counts-team-data.md: the plan's storage counts the team's data only.

## Risks

- TenantStatus is strict on ax-hostd: no new field; diskUsed keeps its name and its meaning becomes the team's data.
  The control plane's "VM disk 95%" operator warning then reads team data / disk; the team server's disk.team check
  still fails on a full real disk.
- Until the first measurement after the upgrade (5 minutes after start) the old statfs figure is used.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit g-storage, g-cloud-tenant, cloud-protocol; go test for mycel-ctl.

## Result

Built as planned. Review follow-ups: a restore keeps the live measurement (SERVER_OWN_SETTINGS), and the daily backup measures again. Disk sizing (plan + software allowance) left to trina-cloud.
