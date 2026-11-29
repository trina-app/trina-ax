# Every skipped automatic update leaves one plain, timestamped reason

- Date (UTC): 2026-11-29 18:12
- Branch: `fix/update-skip-reason`
- Status: done
- Where: server/src/system (the app's hourly updater), native/cmd/mycel-ctl (the root update timer), shared/src/api
  (UpdateStatus), web Admin › System. Why: both updaters live there (see docs/REPOSITORY-RULES.md)
- Version impact: patch — a fix to what an admin can see; no setting, API removal or migration

## Goal

A self-installed Linux server has two automatic updaters: the app's own hourly check (app-only releases, inside the
team's update window) and the root timer every 15 minutes (`mycel-ctl update --only-if-needs-root --scheduled`). When
neither installs a newer release, nobody can tell why: the app's check logs nothing for most of its decisions
(outside the window, up to date, needs root, roll-out, held, feed unreachable), and the root timer's reason is only
in the journal. A server stayed on an older version while newer releases existed and we could only guess (it missed
the update window by timing). After this, every check of either updater leaves one plain reason with its time, in the
log and in the update status the app already has (`GET /api/admin/system/update`, Admin › System › Updates).

## Scope

In:
- The app's check (`OpsService.autoUpdateTick`): every outcome (off, no feed, feed unreachable or signature fails, up
  to date, cannot read the data, paused, needs root, roll-out turn, held after a failed try or a roll-back with the
  recorded cause, outside the window, running answers, another operation, installing, install failed) gets one log
  line and is kept in `data/update-auto-check.json` (survives the restart).
- The root timer (`mycel-ctl update`): every run writes its result (ok/skipped/rolled_back/verify_failed/busy/error,
  from, to, detail) to `root/update-last.json` (root 0644, read like `root/update-failed.json`); its "does not change
  root files" detail says the app's own check installs it.
- `UpdateStatus` gets one optional field `lastChecks: { app, root }` (each `{ at, result, reason }`); `mycel-ctl
  status` prints the root's last run; Admin › System's automatic-updates row shows both lines.

Out: no new alerts, no change to when either updater installs.

## Steps

1. Shared: `UpdateStatus.lastChecks` (optional, absent from older servers).
2. Server: a reason for each `autoUpdateTick` outcome; log it; keep it; read root's file; route adds the field.
3. mycel-ctl: write `root/update-last.json` at the end of every run; `status` prints it.
4. Web: one muted line per updater in the automatic-updates row (i18n key in the six languages; reasons are the
   English lines the log has, like `holdReason`).
5. Tests: unit tests for the reasons and the record (server), a Go test for the file.

## Decisions

none

## Risks

No migration. The root file is root's 0644, read by the app the way `update-failed.json` is; a detail is cut to 300
characters. Six app languages for one new label. Phone and desktop: one text line.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, the update unit tests (`tests/unit/g-update-*`),
`go test ./cmd/mycel-ctl/`.

## Result

Built as planned. The app's check keeps `{ at, result, reason, code }` in `data/update-auto-check.json`
(`autoCheckNote` in server/src/system/update-job.ts writes the line; `autoUpdateTick`'s return codes are unchanged).
`mycel-ctl update` writes `root/update-last.json` at the end of every run that found an install (updatelast.go), and
`mycel-ctl status` prints both records. `UpdateStatus.lastChecks` is optional; the hosted cloud has none. A health-check
roll-back shows at the next app check as "on hold" with the bootstrap's recorded cause, and in root's record as
`rolled_back`. Review changes: root's record says whether the timer ran it (`scheduled`) and the UI names it so; its line shows even with the app's own automatic updates off; URL queries and fragments are stripped from every recorded reason (a feed token never reaches the UI); the "does not change root files" reason no longer promises the app installs it. Docs: docs/site/operate/updates-and-releases.md. PR: see the branch's pull request.
