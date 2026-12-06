# Folder restore: a delete keeps a file changed meanwhile; restore checks room like sync

- Date (UTC): 2026-12-06 08:58
- Branch: `fix/restore-delete-guard`
- Status: done
- Where: server/src/sync (folder sync, public). Why: a follow-up of the folder history PR (#1012) (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a bug fix in an existing feature with no new API

## Goal

A folder restore (Files › Version history) moves the team folder back to a point. For a file the point does not have,
it calls `files.remove(user, path, null)` with no check. The Files screen does not take the folder's lock, so a person
who saves that file between the restore's first step and its deletes loses the edit to the trash. A send from a
computer (service.ts `deleteOne`) already hashes the file before a delete and keeps it when it changed. A restore must
do the same: an edit made meanwhile wins over the restore's delete.

The restore also checks room with `assertStorageRoom` only. Every other sync write uses `assertSyncRoom`, which also
keeps the free-disk floor on a computer with no plan (a Mac). The restore uses the same check.

## Scope

In:
- restore.ts step 5: each delete is based on main's file (the team file after step 1). The file is hashed between two
  lstat calls, as in `deleteOne`. A file that changed, or became a folder or a link, is not removed. It keeps main's
  entry in the commit and is listed in `skipped`. A file that is already gone counts as done.
- restore.ts step 4: `assertSyncRoom` instead of `assertStorageRoom`. service.ts exports `assertSyncRoom` and
  `whenUnchanged` (the send's own lstat, hash, lstat check), so the restore uses the same code.

Out: no change to restore writes (already `save` / `writeIfUnchanged` with the base sha256), to "Start the history
again", or to the screen.

## Steps

1. A unit test in tests/unit/b-sync-history.test.ts: a file the restore removes is edited after the journal row (the
   restore seam). The edit stays, the file is in `skipped`, and the next point records the edit. Make sure it fails on
   dev.
2. The guarded delete (through `whenUnchanged`) and the room check in restore.ts. Export the two helpers from
   service.ts.
3. The restore header comment says what a delete checks.

## Decisions

None. This follows docs/decisions/20261202-folder-sync.md ("Edit against delete": an edit on the team wins over a
delete) for restores too.

## Risks

No migration, no permission change, no new text in the five languages. The Files screen (FolderHistory.tsx) does
not show `skipped` today; the kept file is the newer edit, it stays in the folder and the next point records it, so
the screen needs no change in this PR. Server only: phone and desktop do not change.

## Tests

`bun run typecheck`, `bun test tests/unit/b-sync-history.test.ts tests/unit/c-history-restore.test.ts`,
`bun run check:docs`. The full suite runs in CI.

## Result

Built as planned. restore.ts step 5 removes each file through `whenUnchanged` (service.ts, the check a send uses):
a file that changed, became a folder or a link, could not be read or was refused is kept, listed in `skipped`, and
keeps main's entry in the restore's commit, so the next sync call records the edit. A file already gone counts as done.
Step 4 uses `assertSyncRoom`. service.ts exports `assertSyncRoom` and `whenUnchanged`. After an independent review, the
first version's own copy of the check was replaced by `whenUnchanged`, and the tests check the restore's commit and an
edit between the hash and the remove (`syncHooks.afterHash`). The first test failed on dev (the edit went to the
trash) and passes now. PR: see the branch
`fix/restore-delete-guard`.
