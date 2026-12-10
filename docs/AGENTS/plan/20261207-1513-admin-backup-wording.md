# Admin › System: backup wording says where the nightly backup is kept

- Date (UTC): 2026-12-07 15:13
- Branch: `fix/admin-backup-wording`
- Status: done
- Where: web/src/i18n (six languages), server/src/system/messages-linux.ts. Why: the screen must say only what is true
  (launch QA, release 0.44.1)
- Version impact: patch: wording only, no behaviour change

## Goal

Launch QA asked whether "backups run automatically every night" is true on hosted teams. It is, but only as a copy on
the team server's own disk:

- Every install, hosted too, runs the in-app nightly backup (`server/src/system/ops.ts` `start()` and
  `shouldRunDailyBackup()`; hosted start time 02:00–04:59 team time, `backupStartMinute()`).
- It writes to the same server: the database to `data/backups/`, the team folder to `team/.system/backups/`
  (`server/src/system/backup.ts` header). On a hosted VM both are on the one data disk (`/var/lib/mycel`,
  `scripts/image/files/var-lib-mycel.mount`).
- It keeps the plan's `localBackupRetentionDays` (hosted: 3) or 14 days (`system/limits.ts` `backupRetentionDays()`).
- No VM snapshots (owner decision 2026-12-06). Off-site copies are the control plane's and not every team gets one
  (Free plan: local only unless a CP flag is on), so the screen must not promise them.

The Backups card ("A backup is made every day and kept for N days") and the hosted/Linux "No backup yet" check do not say
where the copy is. People read "backup" as "safe somewhere else".

## Scope

In: `system.backupsDesc` in en/ko/id/ja/es/zh says "every night, on this server, kept N days"; the Linux/hosted
`backupNone` line says "on this server" too. Test updated.
Out: no off-site wording, no change to what runs. The Mac's own `backupNone` (03:00, on the Mac) stays.

## Steps

1. Change the strings in six web dictionaries and `messages-linux.ts` (six languages each).
2. Update `tests/unit/g-backup-retention-number.test.ts` (the English sentence, "this server" in every language) and
   check `g-linux-diag`.
3. typecheck, check:prepush, the unit tests; walk Admin › System at 1440 and 390.

## Decisions

none

## Risks

Wording only. Six languages each.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/g-backup-retention-number.test.ts
tests/unit/g-linux-diag.test.ts`.

## Result

Built as planned. `system.backupsDesc` (six web dictionaries) now reads "Saved on this server every night and kept for
N days"; the Linux/hosted `backupNone` check says "on this server". The web mock answers `retentionDays` (3 in cloud
mode, else 14) like the real server, so the card's text shows in e2e and walks. Test:
`tests/unit/g-backup-retention-number.test.ts` checks "this server" in every language and no off-site word.
