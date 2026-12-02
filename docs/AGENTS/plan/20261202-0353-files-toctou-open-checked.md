# Team files: open what was checked (no link swap between the check and the open)

- Date (UTC): 2026-12-02 03:53
- Branch: `fix/files-toctou-open-checked`
- Status: done
- Where: Trina-ax `server/src/policy/`, `server/src/files/`, `server/src/team-files/` and the callers that open team
  paths. Why: the permission check is core (docs/REPOSITORY-RULES.md: files and permissions go into the core first).
- Version impact: patch. A security fix: allowed and denied paths give the same results and errors as before; only a
  path that changes into a link (or a moved folder) between the check and the open is refused now.

## Goal

`authorize()` walks a team path name by name with lstat and refuses links. The code that then uses the path opens,
lists, creates, renames or deletes it again **by name**. A person whose dev environment can write one folder (their own
folder, a project they write) can swap a folder on the checked path for a link to another group's or person's folder
between the check and the use. Then a write lands in the other folder, a listing shows its names, a delete or a move
takes its file.

Proof first (a test that races the swap with an atomic exchange, before any fix): on dev at f960db8bc4, in 8 seconds,
`list` showed `groups/finance` names to alice 57 times and `writeBytes` planted 12 files in `groups/finance`.
Reads with the check's lstat (`readRegular(…, r.st)`) were already safe (fd inode + path check).

## Scope

In:
- One helper `server/src/policy/pinned.ts`: every operation on a path below a team root is made from the root's open
  folder one name at a time, never following a link at any step (Linux: `/proc/self/fd/<dir>/<name>`, so each step is
  an `*at` call on the folder held open; macOS: `O_NOFOLLOW_ANY`, and `openat`/`mkdirat`/`renameatx_np`/`unlinkat`/
  `fdopendir` through `bun:ffi`). Open, lstat, readdir, mkdir, rename, unlink, rmdir, and a copy from an open file.
  A path outside every team root goes to `node:fs` unchanged.
- The team root is registered once (FileService); nothing else changes in how callers name paths.
- The shared primitives use it: `openToRead`/`openChecked`/`openSame` (every read, download, file link, document tool),
  `checkRegular`, `atomicWrite`, `ensureParents`, staging and commit of uploads and copies, versions, trash,
  `renameOrCopy`, and the read/write/edit/list/move/delete/mkdir paths of the file screen and the AI tools that call
  `fs` on an authorized path directly.
- The product supports no link inside the team folder (`authorize` refuses one anywhere), so none is kept.

Out: server-owned folders outside the team root (uploads, caches, work folders) keep plain `fs`; the dev environment's
own mounts (srt) already pin their entries.

## Steps

1. Race test that proves the gap (list, write, read; atomic exchange of a folder and a link).
2. `pinned.ts` with Linux and macOS paths, and a fallback (open + verify the opened path) elsewhere.
3. Route the primitives and the direct call sites through it.
4. Regression tests: helper unit tests (a link at any step is refused, results unchanged otherwise), the race test for
   read, list, write, mkdir, move and delete asserting nothing leaks or lands outside.
5. `bun run typecheck`, `bun run check:prepush`, files unit tests, `tests/security`, on Linux (Docker, Bun 1.3.12) and
   macOS.

## Decisions

none (applies the existing rule "links are not followed", docs/decisions/20261116-folder-share-server.md, to every use).

## Risks

- Behaviour must not change for allowed and denied paths: same messages; ENOENT/EEXIST/ENOTEMPTY keep their codes.
- `bun:ffi` on macOS: loaded lazily; if it cannot load, the macOS path falls back to opens with `O_NOFOLLOW_ANY` and
  verified path operations.
- No migration, no i18n, no UI.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit` for files/policy/team-files, `tests/security`, new
`tests/unit/files-pinned.test.ts` and `tests/security/files-toctou-race.test.ts`.

## Result

- The gap was real. `tests/security/files-toctou-race.test.ts` on dev f960db8bc4 (unfixed), 6 s of atomic swaps of
  `users/alice/d` with a link to `../../groups/finance`: macOS 105 leaks (file screen tree 64, AI list 41) and 14 entries
  added to `groups/finance`; Linux (Docker, Bun 1.3.12) 101 leaks (tree 51, AI list 50) and 129 entries added
  (`.mycel-tmp-*` from writes, folders from mkdir). Reads that pass the check's lstat were already safe.
- Fixed: `server/src/policy/pinned.ts` (walk from the team root's real path; Linux `/proc/self/fd/<dirfd>/<name>`, macOS
  `O_NOFOLLOW_ANY` + `*at` calls via `bun:ffi`). The race test passes on both, 0 leaks, `groups/finance` unchanged.
- Call sites: store.ts, team-files/place.ts, stream-checked.ts, copy-off-loop.ts, team-files/service.ts, authorize.ts
  (clash list, visible names), files/service.ts (AI list), shares.ts, folder-shares.ts, uploads/attachments.ts and
  the direct `fs` uses in admin, chat, rooms, skills, onboarding, connectors upload, find, make-zip, routes/chats.
- Tests that injected faults with `fs.renameSync`/`chmodSync`/`fs.promises.copyFile` replacements now set them through
  `tests/lib/fs-faults.ts` (also the team-path seam `pinnedSeam`).
- Not in this PR (follow-ups): ripgrep content search (rg reads by path; names are now filtered pinned), devenv
  work-write (own realpath checks), `.system` blob removals, the authorize walk itself (lstat only; uses are pinned).
- Review round 1: a name with NUL is refused (ERR_INVALID_ARG_VALUE, as node:fs) instead of being cut at the C call;
  Linux refuses to start without /proc/self/fd and macOS logs once without bun:ffi; make_file pictures are read through
  a pinned open with the checked inode; file-list readSafe opens pinned; settleAside and version removals unlink one
  file (never a tree); FFI calls keep their buffers alive and read errno before close; listings (tree, AI list) and the
  name search open each folder once (statsInPinned / visiblePaths): 5,000 files 18.5 ms vs 14.1 ms plain on macOS,
  15.5 ms vs 15.8 ms on Linux (per-entry walks were 108.7 / 63.9 ms).
