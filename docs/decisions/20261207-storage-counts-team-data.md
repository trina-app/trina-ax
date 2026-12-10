# A plan's storage counts the team's data, not the software we install

- Date: 2026-12-07
- Status: accepted
- Supersedes: the "statfs is the truth" part of the 저장 공간(L17, BIZ-03) rule in [the archive](../DECISIONS.md), for teams with a plan
- Branch: fix/storage-counts-team-data (launch-day walk P5)

- **Ask:** a brand-new hosted Free team showed "1.9 of 5 GB used" with no files and no people, and 2.4 GB half an
  hour later.
- **Cause:** the figure was statfs of the data disk, which holds all of /var/lib/mycel: the app version folder (about
  525 MB; the current and the previous one are kept, so an update adds one until the prune removes the older), the
  Claude Code and Codex engines (about 400 and 280 MB), the root binaries (about 190 MB), the engine homes, models and
  local backups. The half-hour growth was an update landing a new version folder, bounded by the prune; no log or
  cache was growing without a limit.
- **Rule:** with a plan, the "used" figure and the plan's limit (grace period, hard cap) count the team's data only:
  the team folder (files, the AI chats' files, files kept 30 days), files in conversations, the folder sync's history,
  file versions, the trash, and the database file. The hourly measurement keeps it with the disk's used bytes at that
  moment; between measurements it moves with the disk's use, and a prune that removed a version measures again. The
  control plane gets it as `resources.diskUsed` (mycel-ctl takes admin.js cloud-status `teamDataBytes`; no new
  TenantStatus field, because ax-hostd parses it strictly). The real disk's reserve still refuses writes near a full
  disk, and the level shown is the worse of the plan's view and the real disk. Without a plan (a Mac, self-hosted):
  unchanged.
- **Why:** customers pay for room for their data; what we install is ours.
- **Left out:** a hosted disk sized as the plan plus room for the software (a Free team's 5 GB disk holds 1.4 to 2.4
  GB of it): a control-plane change with a capacity cost. The control plane's "VM disk 95%" operator warning stays on
  the real disk: disk.team now fails at 95% of the real disk even during a grace period, and the control plane alerts
  on that check (trina-cloud), since TenantStatus has no field for the disk's own use and ax-hostd parses it strictly.
- **Tests:** tests/unit/g-storage.test.ts "a plan counts the team's data", g-cloud-tenant.test.ts, mycel-ctl
  TestTenantStatus / TestDiskUsedOf.
- **Version impact:** patch (a wrong figure fixed).
