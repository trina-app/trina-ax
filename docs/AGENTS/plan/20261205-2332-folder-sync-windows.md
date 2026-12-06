# Folder sync: Windows fixes from the Windows QA (W1, W2, W4, W5)

- Date (UTC): 2026-12-05 23:32
- Branch: `fix/folder-sync-windows-1206`
- Status: done
- Where: desktop/src/main/sync, shared/src/manifest/exclude.ts, server/src/sync/service.ts. Why: folder sync (#1105)
  must behave on Windows as on a Mac (Mac-only behaviour is a bug).
- Version impact: patch (bug fixes of a shipped feature; no new API, the send refusal only gains a `path` param)

## Goal

The Windows QA of folder sync (2026-12-06) found four problems this branch fixes:

- W1 (high): a file under about 600 bytes never syncs on Windows. NTFS keeps tiny files inside the MFT, so they report
  no allocated blocks, and `onlineOnly()` took "size > 0, blocks 0" as a cloud placeholder.
- W2 (medium): `parsePs` returns nothing for PowerShell's CRLF output, so "a process runs in this folder" is always
  false on Windows and received code is never held.
- W4 (medium): one name the server refuses (`what"ever.txt`, `q?.txt`, `trail.`) stops the whole send.
- W5 (low): a send skipped because the file is locked is not in problems nor in the unsent count.

## Scope

In:
1. W1: "size > 0, blocks 0" is only a candidate. On Windows the candidates' real file attributes
   (RECALL_ON_DATA_ACCESS 0x400000, RECALL_ON_OPEN 0x40000, OFFLINE 0x1000) decide, read with one PowerShell process
   per scan for all candidates (paths in and answers out through UTF-8 temp files: no per-file process, no console
   code page). A file read as "not a placeholder" is remembered by its stat (inode, size, mtime, ctime: an attribute
   change moves ctime on NTFS), so later scans do not ask again. Attributes that cannot be read: the candidate counts
   as online-only for this scan (never read, so never downloaded) and is asked again next scan. macOS and Linux
   unchanged (no candidates there). The decision is a pure function, unit-tested with injected stat and attribute data.
2. W2: `parsePs` splits on `\r?\n` and tolerates extra whitespace; a Windows name keeps only its last path part.
3. W4: `judgeName` refuses, on every computer and on the server, names that are invalid on any OS: `< > : " | ? *`,
   a trailing dot or space, and the device names (already there). The desktop lists such files by name with one plain
   sentence ("These names can't be used on Windows, so they aren't shared. Rename them to share them: …"), and
   everything else syncs. The server checks each sent path against the team files' own name rules (`badSegment`)
   before anything is written and names the refused path (`params.path`) in its `bad_path` refusal; the desktop then
   leaves that path out (listed the same way) and sends the rest. Before, such a path failed in the write step.
4. W5: a changed file that cannot be read for the send (locked: EBUSY / EPERM / EACCES) is counted in unsent and listed
   in problems, as a receive into a locked file is.

Out: case-only renames and the `refusal()` reason mapping in engine.ts (W3, W6): another branch
(`fix/folder-sync-qa-1206`). macOS dataless files outside refused cloud folders keep today's behaviour.

## Steps

1. read.ts: candidate + decision functions, Windows attribute reader; the engine's scan resolves candidates (async).
2. running.ts: CRLF-safe parsePs.
3. exclude.ts: the new refusals; the engine lists refused names (`badNames`) and the pane shows them (6 languages).
4. service.ts: badSegment check with the path named; the engine skips a named refused path and carries on.
5. engine.ts: a locked send in problems and unsent.
6. Unit tests for each.

## Decisions

none (follows docs/decisions/20261202-folder-sync.md).

## Risks

- A name like `notes.` or `a"b.txt` that synced Mac to Mac before is now left out and listed (it was never writable on
  Windows nor storable in the team files). No migration.
- The PowerShell call costs about half a second on a scan with new tiny files; later scans use the remembered result.

## Tests

`bun run typecheck`, `bun run check:prepush`, the folder-sync unit tests (`tests/unit/e-folder-sync*.test.ts`,
`tests/unit/b-sync-*.test.ts`, `tests/unit/shared-manifest.test.ts`).

## Result

Built as planned, then changed after the review of #1118 and the Windows QA of its first head (both 12-06):

- W1: read.ts `placeholderCandidate` / `onlineOnly(st, attrs, platform)` / `parseWinAttributes` / `winAttributes`
  (`powershellArgs`, paths in their `\\?\` form) / `PlaceholderCheck`; the engine's scan is async and resolves
  candidates (seam `attributes` for tests). Changed: both answers (plain and online-only) are remembered by stat, so a
  big OneDrive folder costs one PowerShell call, not one per scan; and attributes that cannot be read no longer count as
  online-only (that skipped received updates while the head moved on, and moved team deletes into "local only"): the
  run stops with off `cloud_check` and a plain line (`sync.offCloudCheck`), before it reads, skips or records anything.
- W2: `parsePs` takes CRLF, CR, tabs and extra spaces; names keep their last `/` or `\` part.
- W4: changed. The first head put the new rules in `judgePath`, which also checks the team's history (state.ts,
  tree.ts validTree, restore, the merge): a team file named before them (`What is RAG?.md`) dropped out of main and a
  merge send then failed with a pathless `bad_path` forever. Now the exclusion table is unchanged, and the server's name
  rules (`badSegment`: `< > : " | ? * \ /`, a trailing dot or space, a leading space, more than 255 bytes, look-alike
  slashes, invisible fillers, all-fullwidth names, the temp prefix) moved to `shared/src/manifest/names.ts`
  (`badSegment`, `newNameProblem`; server/src/policy/names.ts uses it). They apply only where a name comes in: the
  desktop's walk (left out, listed in `badNames`), the desktop's receive (a team file with such a name is not written
  here, listed), and the server's check of the paths a send writes (before the commit). The server names every refused
  path at once (`params.paths`, a JSON list; `params.path` the first); the engine drops them all in one more try, keeps
  them in the saved state (`refusedNames`, by hash: not sent again until changed) and sends the rest.
- W5: `changes()` returns `unreadable` (EBUSY / EPERM / EACCES …, not ENOENT); counted in unsent and listed in problems,
  once per sync (the send runs twice when the team moved on).
- F1 (Windows QA of #1118): a first send of about 2000 small files got 413: one `bases` entry per file in the `meta`
  field passed the server's 64 KB of multipart text. Sends are now split by the meta's size too (at most 40 KB, an
  estimate per path), uploads and deletes included; a 413 that still comes says so (off `too_large`, `sync.offTooLarge`)
  instead of "other". The server cap stays (it bounds every multipart route; the app no longer comes near it).
