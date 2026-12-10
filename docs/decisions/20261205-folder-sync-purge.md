# Content deleted for good leaves a synced folder's history; every other restore point stays

- Date: 2026-12-05
- Status: accepted
- Supersedes: none (adds to [20261202-folder-sync](20261202-folder-sync.md) and
  [20261204-r2-sync-followup](20261204-r2-sync-followup.md))
- Branch: feat/folder-sync-purge (PR 1c of the plan `docs/AGENTS/plan/20261202-0756-terminal-project-git.md` on
  `plan/terminal-project-git`, "Purge", "Nightly upkeep", "Backup", H2; owner decision of 2026-12-05 after a
  conformance review)

- **Ask:** a file deleted for good could still come back with "Restore the folder to this point": nothing set
  `purge_due`, and the trash purge only dropped linked subfolders. The owner: when content is permanently deleted
  (Files purge, trash expiry, account deletion) or a folder inside becomes limited, remove only that content from the
  history and keep every other restore point.
- **Rule:**
  - **Triggers set `sync_roots.purge_due` at once** (no git, `server/src/sync/purge-due.ts`): the trash purge and the
    trash's expiry (`TeamFiles.purgeRow`, `deleted`), a folder inside a synced folder becoming limited
    (`writeFolderAccess`, `limited`), a deleted account's personal folder moved to the owner's archive (`account`). An
    item is a folder-relative path and covers everything under it. A `deleted` item also carries the git blob ids of
    the bytes that went, hashed from the trash copy before it is removed (at most 20,000 files and 512 MB; past that,
    the path rule alone). The synced folder is found through the trashed item's folder row (`trash_items.folder_id`),
    which follows moves, so a renamed project or folder still gets the item and another folder now at the old path
    does not.
  - **Hidden at once:** from that moment the history list and a point's file names leave those paths out, a restore
    keeps them as main has them and never writes a purged blob at any path (so it never brings purged bytes back),
    receives leave a newly limited folder out, and a waiting conflict closed after 24 h writes no copy of them.
  - **The rewrite, nightly, under the repo's lock** (`server/src/sync/rewrite.ts`), after the nightly backup: the team
    folder's changes first become a point, and the team folder's state says which bytes are still live. A point that
    cannot be made (an error, a full history) or a synced folder that is not there fails the night: the items stay and
    are counted. Then every commit of every ref is rebuilt oldest first with the same author, committer, dates and
    message. What goes, by `(path, blob)`: an item's blobs at every path (a renamed copy too) unless the team folder
    holds the same bytes now, and at the item's own path even then; a file made again at the path later keeps its own
    history. An item without blobs (a limited folder, too much to hash) drops every blob seen under its path that the
    team does not hold there now, at every path; a folder still limited loses every entry under it, main's too. A
    commit whose own changes were all purged reads "Files removed for good" (trailer `Sync-kind: removed`); a
    restore's `Restored-to:` names the new id. Every tree is read once (`cat-file --batch`), only trees on a changed
    path are written again (an untouched subtree keeps its id), and a commit whose tree and parents stay the same keeps
    its id. A rewrite that takes longer than 20 minutes fails the night.
  - **Crash-safe swap:** one pack of what the new refs reach goes into `<id>.git.new`, its refs are set, `git fsck` and
    `validTree` on main must pass, then a finished marker with the old → new map is written. `<id>.git` →
    `<id>.git.old`, `<id>.git.new` → `<id>.git`, the map goes into `sync_idmap` (older rows that pointed at a rewritten
    commit follow it), the handled items leave `purge_due`, `.old` is deleted. Start-up (before any route) deletes a
    `.new` without the marker or next to an untouched repo, rolls a marked `.new` forward when `<id>.git` is gone,
    applies a marker still in the repo, deletes an `.old` only next to a repo with refs (an empty repo made in its
    place gives way to it) and renames an `.old` alone back. A failure in the running server is put right the same way
    at once, and the nightly job applies a marker it finds before anything else.
  - **Computers:** a base or `since` from before the rewrite is translated through `sync_idmap`, so no combine is
    forced, and `changes` then lists as deletes the paths that left the history in a rewrite after that point
    (`sync_roots.purged_paths`, each with its time). The desktop app keeps a locally changed file it is told to delete
    as a copy and moves the rest to its trash (PR 2's engine). A computer on a point the repo no longer has is on an
    unknown base and combines by each file's sha256 (decision 20261204). The Files screen's point ids from before a
    rewrite are translated the same way for a restore or a point's files. A delete for good is as authoritative as a
    restore's delete: a computer's edit of a path deleted for good after its base (a waiting item, or a path a rewrite
    or a start again already removed) becomes a conflict copy and the file does not come back, and bytes a waiting
    item names never come back from a computer at any path (`mergeSend` step 0, `purgedSince` in `service.ts`).
  - **Fallback only when the rewrite fails:** a limited folder starts the history again at once; deleted files wait and
    start again after 7 failed nights. Starting again: main's tree without the purged entries as the only point
    ("History restarted because files were permanently deleted", `Sync-kind: restart`), old main maps to it,
    `gc --prune=now`, audit `sync.reroot`. A waiting text conflict on a path that stays keeps the computer's version
    as a conflict copy first (as after 24 h); only those on a purged path or blob close with no copy. A deleted account's personal folder always starts again with main's files
    (moved to the archive) or is dropped with its repo (removed).
  - **History list:** one plain line once content was removed ("Files deleted for good were also removed from this
    history.", `SyncHistory.removedAt` from `sync_roots.purged_at`), and the point kind `removed` reads "Files removed
    for good". No git words.
  - **Backups:** each repo goes into a team backup as `git bundle create --all`, taken under its lock, into the
    backup's `git/` with `refs.json` (each repo's refs fingerprint); the bundled repos are left out of the file walk,
    so a repack, prune or swap cannot give a broken copy. A full backup bundles every repo, an incremental only those
    whose refs changed since the backup it builds on. A repo that cannot be bundled is logged and walked file by file;
    an empty one is logged and skipped; with no usable git the folder is walked as before. `mycel-ctl` backups have no
    server lock: they wait for a swap in flight and otherwise bundle the copy from before it (logged). The off-site copy
    (`cloud-backup prepare`) carries `git/` as one `git.tar`. A restore (`restoreTeamChain`, also of an off-site chain)
    takes each repo's newest bundle along the chain into `.system/git/<id>.git`.
  - **Backups keep purged bytes until their retention ends.** A purge does not reach into backups already made: local
    backups keep them 14 days (`BACKUP_RETENTION_DAYS`; the hosted cloud keeps local copies for its shorter plan
    setting); the off-site copy keeps them for its own retention (trina-cloud `src/backups/model.ts`: daily 14 days,
    weekly full 56 days, pre-update, final and manual 30 days), so on hosted servers purged content can stay in a
    backup up to 8 weeks.
  - **Nightly upkeep:** after the purges, `git repack --geometric=2 -d` per repo under its lock. Unreachable objects
    are pruned only on a night with a purge for that repo (the rewrite's fresh repo, or the gc of a start again). A
    server whose nightly backup does not run still gets the upkeep once a day.
  - **Audit:** `sync.rewrite` (commits, rewritten, paths count, bytes before), `sync.reroot` (reason `purge` or
    `account`); never a file name.
  - **Unsharing is not a purge** (QA 2026-12-06): a chat's synced folder stays where it is when the chat is unshared
    (made private again, or someone taken out), so nothing disappears from the team folder or from anyone's computer;
    only who can open it changes ([20261205-folder-sync-solo](20261205-folder-sync-solo.md) "Afterwards").
- **Why:** the owner wants deleted content to leave history while every other restore point keeps working. A tree
  rewrite with `commit-tree` keeps binary data exactly (a line filter over `fast-export` does not), and the id map lets
  computers go on without a combine.
- **Left out:** purges from project deletion (the repo goes with the project), skills sharing and the server's dev
  environment jobs; the version retention sweep (the file itself is still there).
- **Migration:** `707_g_folder_sync_purge.sql` adds `sync_roots.purged_at` and `sync_roots.purged_paths`.
- **Tests:** `tests/unit/b-sync-purge.test.ts` (trash purge hides at once and restore cannot bring the file back; the
  rewrite removes it from every commit and its blob from the repo; other points and their ids survive; shared blob;
  file made again; trash expiry; limited folder; fallback; each crash point of the swap; account deletion, transfer and
  delete; bundle round trip; team backup with bundles; nightly upkeep; and from the review: main behind the team
  folder, a failed team-side point, the off-site git.tar restore, a broken repo walked, untouched subtrees and the time
  limit, a renamed copy and a moved folder, a file made again keeping its history, an empty repo in place of `.old`,
  an account's folder keeping its files).
- **Version impact:** minor: new server behaviour, a migration and two optional API fields.
