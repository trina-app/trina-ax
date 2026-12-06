# Folder sync on a case-sensitive disk: two case-only spellings, NFD names (Linux QA 12-06)

- Date (UTC): 2026-12-06 07:07
- Branch: `fix/folder-sync-linux-casefold`
- Status: in progress
- Where: desktop/src/main/sync, desktop/src/common, desktop/src/ui, server/src/sync. Why: Linux QA of folder sync (F1, F2)
- Version impact: patch, two folder-sync fixes; no new feature

## Goal

1. F1: a folder on a case-sensitive disk (Linux, a case-sensitive APFS volume) holding `dup/Foo.txt` and `dup/foo.txt`
   keeps syncing. Today the team refuses the whole send (pathless `bad_path`), the pane says `left_out`, nothing is sent
   or received, and a teammate's case-only rename never arrives.
2. F2: a file with a decomposed (NFD) name, such as Hangul copied from a macOS zip, is sent once. Today the server
   answers with the NFC name, the computer looks it up by its NFD name, and the file is sent again at every run (a new
   history point each time).

## Scope

In:
1. Desktop scan (read.ts `leaveOutFoldClashes`): names that are one on a Mac or Windows among the local files (case
   and Unicode folding, `foldCollisions`). One name of each group stays: the one the team already knows (a file under
   it in the manifest), else the first by code point. The files under the others are not sent and not taken as
   deleted; they are listed on the pane with their own line in all 6 languages ("differ only in capital letters ...
   rename one to share it").
2. Server: a send whose paths fold onto each other or onto a team path is refused with `params.paths` (the sent paths
   in the clash) and `params.clash: 'case'`, as the bad-names refusal of #1118. The desktop drops them in one more try,
   remembers them until they change, and lists them with the same case line.
3. Receive with both spellings on disk: a received path whose exact name is on this disk is not refused because another
   spelling is there too (the result no longer depends on the disk's listing order); a local edit there keeps the
   team's file beside it as a copy (as any local edit). The respelt guard of #1117 is unchanged.
4. F2: every path the computer gives the team (zip entries, deletes, bases, uploads) is NFC, and every path the team
   answers or lists is mapped back to the file's real name on this disk (same NFC). Files are still read and written
   under their real names.

Out: renaming a person's file for them.

## Steps

1. read.ts helper + engine send side (changes, send retry, report field `caseClash`, state `clashNames`).
2. Server send: named clash paths in `apply` and `mergeApply`.
3. engine receive: exact-name preference in `writable`; NFC maps for send answers and receive lists, uploads, media.
4. Pane line `sync.caseClash` in 6 languages; view field.
5. Tests in tests/unit/e-folder-sync-edges.test.ts on a real case-sensitive disk (Linux temp dir or a Mac disk image):
   send case (5b), receive a team rename with both spellings (5a), NFD once on a Mac-style and a Linux-style disk.

## Decisions

none (folder sync: docs/decisions/20261202-folder-sync.md).

## Risks

No migration. An older desktop gets the named refusal and drops the named paths (listed as bad names); an older server
still refuses without paths (as before). State gains an optional field (old state files read with a default).

## Tests

- `bun run typecheck`, `bun run check:prepush`
- tests/unit: e-folder-sync*, b-sync-*, shared-manifest
