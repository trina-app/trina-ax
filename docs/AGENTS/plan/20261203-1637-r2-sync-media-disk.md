# Folder sync: no silent overwrite of files outside the repo; bounded repos and links

- Date (UTC): 2026-12-03 16:37
- Branch: `fix/r2-sync-media-disk`
- Status: done
- Where: server/src/sync/service.ts, shared/src/api/sync.ts. Why: security re-audit 12-03b P2-6 and P2-7.
- Version impact: patch. Fixes in an unreleased-to-desktop server feature; one optional new send field, old clients
  keep working (fail closed).

## Goal

1. P2-6 (class: "a send overwrites or deletes a teammate's newer file with no conflict copy"). Root cause: on the
   fast path (`base == main`) every write and delete was checked against the team file's sha256 *now*. That is right
   only for paths main tracks (main == the team folder after the team-side commit). Files kept out of the repo (media
   over 1 MB, pictures of a frames folder, files over 5 MB) never move main, so a teammate's change to one of them is
   invisible and the check always passed. Fix: every write and delete of a path that main does not track is checked
   against the computer's own base sha256 (new optional `bases` list in SyncSendMeta; media uploads already carry
   `baseSha256`). No base given (an old client) = unknown base: a write is kept both (conflict copy) unless the bytes
   are the same, a delete is not done. Covers the fresh computer case (`base == null`, folder of media only).
2. P2-7 (class: "a reader multiplies disk use through the sync repos"). Rate limit link per (person, project), not per
   subfolder string, after validation; the limiter map is bounded. At most 5 live synced folders per project (refused
   with `too_many_roots`). The team-side commit checks the repo cap (SYNC_REPO_MAX) and the team's storage room (the
   plan guard, and the free-disk floor where no plan guard runs) before it writes blobs; a new synced folder checks
   room before its repo is made. Refusals: `repo_full`, `storage_full`.

## Scope

In: the fast path writes/deletes, link, teamCommit, the limiter. Regression tests with variants.
Out (P3, not done): repos are never deleted with their project; the darwin `ps` poll; media uploads discarded on
needsCombine. The merge path of #1019 (open) gets the same rule there (told on the PR).

## Steps

1. `bases` in SyncSendMeta (optional, default []); apply(): base sha per path = main's (tracked) or the computer's.
2. Deletes of untracked paths: done only when the team file still has the computer's base sha.
3. link: limit key, roots cap, room check; limiter bound; teamCommit: repo cap + room check before writing blobs.
4. Tests: tests/unit/b-sync-guards.test.ts; adjust the link rate test in b-sync-routes.

## Decisions

none (applies docs/decisions/20261202-folder-sync.md "Edit against delete" and kept-both to every path).

## Risks

Old desktop clients without `bases`: an edit to a large media file sent in the zip becomes a conflict copy, a delete of
one is not done (fail closed). #1028 sends large files as uploads with baseSha256 already; it must add `bases` for
deletes. No migration.

## Tests

`bun run typecheck`, `bun run check:docs`, `bun run check:prepush`, tests/unit/b-sync-*.test.ts (Bun 1.3.12 too).

## Result

Built as planned. Review round (12-04): deletes re-stat the file in the same step as the remove (a change during the hash, a folder in its place = not done, gone = done) and are listed in `notDeleted`; the root cap counts every row (trashed ones too) and nested subfolder links are refused (`nested_root`); a full repo or storage no longer blocks receiving (`full` in the changes list, sends refused). Regression set tests/unit/b-sync-guards.test.ts (10 of 12 fail on origin/dev). PR: see the branch fix/r2-sync-media-disk. Second review (12-04): the cap counts live linked subfolders only and never the project folder's root; a subfolder
that comes back from the trash past the cap is refused at use (oldest first win); a purged subfolder's row, repo and
state cache are removed at the next link; linking a subfolder needs write access; a new file written by sync never
replaces a file made while it was staged (both kept); the >20 MB write re-stats after its hash; a receive reads the
storage state only. repo_full stays until an admin resets the repo (no history clean-up yet: follow-up). Third review (12-04): one clean-up (sync/cleanup.ts dropSyncFiles; service dropRoot/dropDead under the project's
lock) removes the row, repo and state cache of a linked subfolder purged, moved out of the project or gone from disk;
a project delete and start-up sweep repos and caches with no row. A repo over the cap starts its history again by
itself (main's tree as the only point, old main mapped in sync_idmap, gc), only while it has history; the repo size is
cached in sync_roots.bytes. A linked subfolder moved into another is refused at use (nested_root). Fourth review (12-04): the repo cap is checked before any blob is written (a send that would cross it starts the
history again and goes on; refused leaves nothing); clean-up (start again when there is history, gc --prune=now always,
measured after) at most once per 10 minutes per repo; a folder missing from disk is not live but kept; dead roots
(purged, moved out) dropped by the trash purge, at link and at start-up (sync/cleanup.ts).
