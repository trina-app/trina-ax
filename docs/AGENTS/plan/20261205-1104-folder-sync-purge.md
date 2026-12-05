# Folder sync PR 1c: content deleted for good leaves the folder's history too

- Date (UTC): 2026-12-05 11:04
- Branch: `feat/folder-sync-purge`
- Status: done
- Where: server/src/sync/, server/src/system/backup.ts, small hooks in team-files, admin/folders, admin/users; the
  Version history dialog. Why: a conformance review of PR 1a/1b/3 found that a file deleted for good stays restorable
  through "Restore the folder to this point" (see docs/REPOSITORY-RULES.md).
- Version impact: minor: new server behaviour (history rewrite, bundle backups, nightly upkeep), one new migration and
  two optional API fields.

## Goal

The whole plan is `docs/AGENTS/plan/20261202-0756-terminal-project-git.md` on `plan/terminal-project-git` ("Purge",
"Nightly upkeep", "Backup", H2). This PR is its PR 1c. Today nothing sets `sync_roots.purge_due` (history.ts reads it),
and the trash purge drops only linked subfolders (cleanup.ts), so bytes deleted for good can come back with a folder
restore. Owner decision (2026-12-05): when content is permanently deleted (Files purge, trash expiry, account deletion)
or a folder inside becomes limited, remove only that content from the history and keep every other restore point.

## Scope

In:
- Triggers set `purge_due` at once (DB only, no git): the trash purge and trash expiry (`TeamFiles.purgeRow`), a folder
  becoming limited (`writeFolderAccess`), account deletion (`removeAccount`, `finishRemovals`).
- From the moment it is set, restore, changes and the history list leave those paths out.
- Nightly, under the repo's lock: rewrite every commit without the purged entries (`ls-tree` → `buildTree` →
  `commit-tree`, author, committer, dates and message kept; a commit that only touched purged files reads "Files
  removed for good"), into `<id>.git.new` (one pack of what the new refs reach), `fsck` and `validTree`, a finished
  marker holding the old → new map, swap via `<id>.git.old`, then the map goes into `sync_idmap` (old rows chained) and
  the handled items leave `purge_due`. Start-up recovery for every crash point.
- Fallback: the rewrite fails → for a limited folder at once, for deleted files after 7 failed nights, the history
  starts again from main's tree without the purged content ("History restarted because files were permanently
  deleted"). A deleted account's personal folder always starts again (transfer) or is dropped (delete).
- Computers whose base was rewritten keep working through `sync_idmap`; a computer on a point the server no longer has
  is on an unknown base and combines by per-file sha256 (the app's first-sync rules, decision 20261204).
- `changes` with a `since` from before a rewrite also lists the purged paths as deletes.
- Version history: one plain line when content was removed ("Files deleted for good were also removed from this
  history."), and the kind `removed` for a point that only held such files.
- Backups: each repo as `git bundle create --all` under the repo's lock into the backup's `git/` folder; the live
  `.system/git/` is left out of the file walk; restore unbundles into `.system/git/<id>.git`. Backups keep purged bytes
  until their retention ends (decision file).
- Nightly upkeep after the nightly backup: purge rewrites, then `git repack --geometric=2 -d` per repo; unreachable
  objects pruned only on a night with a purge for that repo.
- The dev test bug: `tests/unit/b-sync-routes.test.ts` expected no diagnostics line also on git below 2.43.

Out: purge triggers of project deletion (the repo goes with the project already), skills/share.ts, devenv/jobs.ts and
the version retention sweep (old versions are not content deleted for good: the file is still there).

## Steps

1. Migration `707_g_folder_sync_purge.sql`: `sync_roots.purged_at`, `sync_roots.purged_paths`.
2. `server/src/sync/purge-due.ts` (DB-only triggers and readers), `server/src/sync/rewrite.ts` (rewrite, swap,
   recovery, re-root, nightly upkeep), `server/src/sync/bundle.ts` (bundle and unbundle).
3. Hooks: team-files purgeRow, admin/folders writeFolderAccess, admin/users removeAccount and finishRemovals, routes
   start-up recovery, ops nightly backup → upkeep, BackupManager bundles.
4. history.ts / restore.ts / service.ts read purge items by prefix; `SyncHistory.removedAt`, kind `removed`; web line.
5. Tests, decision file, changes file.

## Decisions

Adds to `docs/decisions/20261202-folder-sync.md`: a new file `docs/decisions/20261205-folder-sync-purge.md`.

## Risks

- Migration number: dev's highest is 704; open PRs #1092 (705) and #1093 (706) → 707.
- A rewrite swaps the repo folder: every step is under the project's queue, and start-up recovery runs before any
  route can `init` an empty repo in its place.
- Five app languages for two new strings.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/b-sync-*.test.ts`, a new `tests/unit/b-sync-purge.test.ts`
(purge removes content from every commit and restore cannot bring it back; other points survive; shared blob; crash
recovery at each point; account deletion; limited subfolder; bundle backup round trip), the relevant `tests/security`.

## Result

Built as planned: `server/src/sync/purge-due.ts` (triggers and readers), `rewrite.ts` (rewrite by `ls-tree` →
`buildTree` → `commit-tree`, pack into `<id>.git.new`, marker, swap, start-up recovery, start again, nightly upkeep,
locked bundles), `bundle.ts` (bundle and unbundle), migration 707, the hooks, `SyncHistory.removedAt` and the kind
`removed` with one line in the Version history dialog (six languages). Differences: a purge item is a folder-relative
path with a reason, and the `(path, blob)` decision is made at night from main (a file made again at the path, or
another path with the same bytes, stays), so a trigger never runs git. No prune step is needed after a rewrite: the new
repo holds only what its refs reach. Decision: `docs/decisions/20261205-folder-sync-purge.md`.
