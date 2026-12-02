# Team-file writes through a held parent folder (security plan item 2)

- Date (UTC): 2026-12-02 04:30
- Branch: `fix/store-race-free-writes`
- Status: done (PR open)
- Where: `server/src/files/`, `server/src/team-files/`, `server/src/devenv/track.ts`, `server/src/chat/projects.ts`,
  `server/src/uploads/attachments.ts`, `tests/unit/`. Why: item 2 of the security plan
  `docs/AGENTS/plan/20261202-0352-security-hardening.md` (draft PR #936, branch `plan/security-hardening-1202`),
  copied below with the review findings that apply to it (7, 8, 9).
- Version impact: patch (a security fix; nothing visible changes and nothing for an admin to do).

This branch builds item 2 only. The build branch name in the security plan was `fix/files-dirfd-writes`; this is it.

## Item 2 (copied from the security plan). Team-file writes through a held parent folder (`openat` / `renameat`)

Build branch: `fix/files-dirfd-writes`. Size: **L** after the review (findings 7-9), about 3-4 days, ~700 lines with
tests.

### Today

Reads are safe: `O_NOFOLLOW`, then the opened file's device, inode and kernel path must match the check
(`server/src/files/store.ts:41-54`, `server/src/team-files/place.ts:52-77`). Writes are path-based
(`server/src/files/store.ts:193-218`): `mkdirSync` each parent, `verifyChain` (lstat each name), open a temp name with
`O_EXCL|O_NOFOLLOW`, `verifyChain` again, `lstat` the target, `renameSync(tmp, target)`. Only the last name is
protected by `O_NOFOLLOW`; every folder on the way is resolved again by each call. A person's `box_shell` writes into
her own folder and her project folder, so it can replace `users/alice/a` with a link to `../../projects/b` (or, before
item 1, anywhere the server account can write) between the second `verifyChain` and the rename. The same holds for
`commitStaged`, `installRenamed`, `moveIntoTrash`, `moveToTrash`, `ensureParents` and the delete paths.

### Approach

A small module `server/src/files/dirfd.ts` (new) that walks a path one name at a time from the team root and keeps
the last folder open:

- `openDir(root, segs, { create })`: `open(root, O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)`, then for each name
  `openat(dirfd, name, same flags)` (with `mkdirat(dirfd, name, 0o770)` first when `create` and EEXIST is fine), closing
  the previous descriptor. A link anywhere is ELOOP or ENOTDIR: refused as "path changed while writing", the same
  error text as today.
- `writeAt(dir, name, bytes)`: `openat(dir, tmp, O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW, 0o660)`, write, `fsync`,
  `fstatat(dir, name, AT_SYMLINK_NOFOLLOW)` (target must be a regular file with one link, or absent), `renameat(dir,
  tmp, dir, name)`. Create-only callers use `renameat2(RENAME_NOREPLACE)` on Linux and `renameatx_np(RENAME_EXCL)` on
  macOS.
- `moveAt(srcDir, srcName, dstDir, dstName)`: `renameat` between two held folders (file and folder moves, move to
  trash).
- `removeAt(dir, name, { folder })`: `unlinkat(dir, name, 0 | AT_REMOVEDIR)`.
- After each rename or create, the held folder's kernel path (`openedPath(dirfd)`, the same helper reads already use)
  must still be the folder that was authorized. If the folder itself was moved meanwhile, the bytes landed in that
  moved folder: they are removed through the descriptor and the call fails with "path changed while writing". The
  person sees what a lost race shows today.

**How, in Bun.** Node's `fs` has no `*at` calls. Options, checked on this Mac (Bun 1.4.4, macOS 26):
1. **`bun:ffi` to libc** (`openat`, `mkdirat`, `renameat`, `renameat2`/`renameatx_np`, `unlinkat`, `fstatat`, errno
   via `__errno_location` / `__error`). Measured: 1000 × (openat + write + renameat) in 199 ms, about 0.2 ms per write.
   **Recommended.** One code path on Linux and macOS.
2. Linux only: `/proc/self/fd/<dirfd>/<name>` paths to the plain `fs` calls. The kernel resolves the magic link to the
   held folder, which is what `renameat` does. No FFI, but no macOS equivalent (`/dev/fd/N/name` does not work), and the
   office Mac's box_shell can race the same way.
3. A Go helper (the repo builds `native/`): a process per write is 2-5 ms and one more binary to ship and pin. Not
   chosen.
4. A final dev/inode check of the parent around the rename: narrows the window, does not close it. Used only as the
   fallback below.

Fallback: at startup the server loads the FFI symbols once and runs a self-test (create, rename, unlink in its own
`data/` folder). If that fails (a libc the server has not seen), it logs one warning, reports it in the admin health
check, and uses today's path code plus a parent dev/inode check before and after the rename. Writes never stop.
Bun 1.3.12 is the CI pin (`ci.yml:46`): the self-test and the unit tests run on it before the PR merges.

### Every write path (each moves to `dirfd.ts`)

| Operation | Today | File:line |
|---|---|---|
| create / overwrite (AI write, edit, make_file) | `atomicWrite` | `server/src/files/store.ts:193-218`, `server/src/tools/make-file.ts` |
| history / trash blobs | `storeBlob` (`mkdirSync` recursive, `writeFileSync wx`) | `server/src/files/store.ts:220-226` (inside `.system`, server-only; moved for one code path) |
| delete (to trash) | `moveToTrash` (`unlinkSync` by path) | `server/src/files/store.ts:299-311` |
| uploads, file screen saves | `stageInstall`, `commitStaged`, `installRenamed`, `onTeamVolume` | `server/src/team-files/place.ts` (lines 137-220) |
| replace keeping history | `replaceKeeping`, `commitVersion` | `server/src/team-files/place.ts` (lines 271-337) |
| move / rename / delete folder, trash | `moveIntoTrash`, the moves in `service.ts` (70 call sites) | `server/src/team-files/place.ts:338-343`, `server/src/team-files/service.ts` |
| mkdir | `ensureParents`, the mkdir route | `server/src/team-files/place.ts:101-108`, `server/src/team-files/service.ts` |
| other writers into run-writable folders | `devenv/track.ts`, `devenv/work-write.ts`, `skills/versions.ts`, `chat/projects.ts`, `uploads/attachments.ts`, `team-files/ai-trash.ts`, `files/service.ts` | same names |

`verifyChain` (`server/src/policy/resolve.ts:88-100`) stays for reads that the authorization step does, and for the
fallback.

### Rollout

Code only; no migration and no file on disk changes. Ships in a normal update. The admin health check gains one line
only when the fallback is in use (not shown to members).

### Risk of breaking existing installs

- Medium: 12 files and about 100 call sites. A missed error mapping turns a normal "file exists" into a refusal.
  Guard: every existing team-files and files unit test runs unchanged, plus the new tests below.
- FFI on a libc other than glibc (musl, Alpine): not a supported server OS; the fallback covers it.
- Case-insensitive volumes (macOS): `openat` by the name on disk, as today's `authorize` gives it. No change.

### Tests

- `tests/unit/files-dirfd.test.ts` (new): each primitive on Linux and macOS: refuses a link at every depth, creates
  folders with 0o770 under a default ACL (Linux only), `RENAME_NOREPLACE` refuses an existing target, errno mapping.
- `tests/unit/files-dirfd-race.test.ts` (new), **the race test**, two parts:
  1. Deterministic: a test seam in `dirfd.ts` calls a hook between the temp write and the rename; the hook swaps the
     parent for a link to a folder outside the team root (and, second case, moves the parent elsewhere inside it).
     Expect: nothing is written outside the team root, the call fails with "path changed while writing", and no temp
     file is left.
  2. Stress: a child process swaps `users/alice/a` and a link to `../../outside` in a tight loop for 3 seconds while the
     server writes, moves, deletes and makes folders there 2000 times. Expect: `outside/` stays empty and every call
     either succeeded in the authorized folder or was refused. Runs on Linux in the unit job and on macOS in the desktop
     job.
- `tests/unit/c-files-replace-race.test.ts`: still green (the existing replace race).
- `tests/linux/srt-attack.ts`: probe `R1`: a real `box_shell` run swaps its own folder for a link while the AI saves
  into it in a loop; the target outside stays untouched.
- The full `tests/unit` and `tests/security` before the batch (house rule).

---


## Review findings that apply to item 2 (copied from the security plan)

| # | Sev. | Finding | Response |
|---|---|---|---|
| 7 | high | Missing from the write-path list: `copyOffLoop` opens its source by path; the folder copy (`team-files/service.ts:1340-1362`) reads by path, `chmodSync(dst)` follows a link, `rmSync(tmp, {recursive})` runs in a run-writable folder; the EXDEV copy in `renameOrCopy` too. A run can make the server copy `data/app.db` into the person's folder or delete server data. | Accepted. Sources open through the held-folder walk and copy from the descriptor; modes via `fchmod`; folder trees removed by an `unlinkat` walk on held descriptors. All added to the table and to both race tests. This is the most urgent part of item 2. |
| 8 | medium | `bun:ffi` errno after the call is unreliable; 0.2 ms was measured on Bun 1.4.4/macOS; the temp `openat` lacks `O_CLOEXEC`; the fallback quietly reopens the race. | Accepted. A `bun:ffi` `cc` shim returns `-errno`; benchmark on Bun 1.3.12 and the shipped Bun, Linux x64 and arm64, before the PR; `O_CLOEXEC` on every open; the Linux fallback is `/proc/self/fd/<dirfd>/name` (no race), the path + dev/inode check is macOS-only fallback. |
| 9 | medium | The moved-parent check runs after `renameat` has already replaced a file in an unauthorized folder. | Accepted. Check the held folder's path before the rename too; overwrite with `RENAME_EXCHANGE` (Linux) / `renameatx_np(RENAME_SWAP)` (macOS) so a failed post-check swaps the old file back; EINVAL from `RENAME_NOREPLACE` falls back to link+unlink on that file system. |

## Changes to the approach while building

Filled in as the build finds them (Bun 1.3.12, the CI pin, and the shipped Bun).

1. **Linux does not use `cc`.** `bun:ffi` `cc` (TinyCC) links the shim against `libc.so`, which only the C development
   package (`libc6-dev`) installs; in the `oven/bun:1.3.12` image (Debian, glibc 2.41, amd64 and arm64) it fails with
   "library 'c' not found", and `-nostdlib` leaves `openat` undefined. Linux calls glibc through `bun:ffi` `dlopen`
   instead: the Linux ABIs (x86_64, arm64) pass a variadic `int` like a named one, so `openat(dirfd, name, flags, mode)`
   gets its mode (checked: files made 0640 / 0600 as asked), and errno is read right after a failed call from
   `__errno_location()` of the calling thread with `read.i32` (no allocation in between; per call, so a worker thread
   reads its own). `renameat2` (glibc 2.28+) gives exchange and no-replace. macOS keeps the `cc` shim (returns
   `-errno`); a plain `dlopen` call there gave new files a random mode (Apple arm64 passes variadic arguments on the
   stack), which is why the shim calls `openat` as variadic. The shim declares its functions itself, no system
   headers, so it builds on an office Mac without Xcode's tools.
2. **Folder listings** (the recursive delete) on Linux read `/proc/self/fd/<fd>`; on macOS `/dev/fd/<fd>` cannot be
   listed (ENOTDIR), so the listing reads the path the open folder reports (F_GETPATH). A listing only names entries;
   every removal is by name in the held folder, so a listing of the wrong folder can only leave the folder not empty
   (the delete then fails), never remove something elsewhere.
3. **lstat by name** opens the entry (Linux `O_PATH|O_NOFOLLOW`, macOS `O_SYMLINK|O_NONBLOCK`) and `fstat`s it, rather
   than parsing `struct stat` from `fstatat` (its layout differs per OS and architecture).
4. **Copies** (copy a file, copy a folder, a version kept before a replace, an upload from another volume) read the
   source through its held folder and copy descriptor to descriptor on Bun's file threads (4 MiB pieces, then fsync).
   APFS clones are no longer used for these copies.
5. **Self-test** runs at the first write (not at start-up), in a private folder under the system temp folder (the
   module does not know the data folder). On failure it logs one warning and the next backend is tried (Linux `procfd`,
   then path calls); Admin › Diagnostics shows "Team file saves" only while a fallback is in use.
6. **Not changed:** the office text cache and the dev environment's stage folders (in the server's data folder, which
   no run can write); the Windows-only branch of a move onto an empty folder (the server does not run on Windows).
7. **Decision file** named after the branch (`docs/decisions/20261202-store-race-free-writes.md`, the folder's rule)
   instead of `20261202-files-dirfd-writes.md`.
8. **Linux attack probe R1** is in `tests/linux/srt-attack.ts` (her run swaps `users/alice/r1` for a link to
   `data/r1-outside` for 5 s while the server saves there in a loop). It runs with the Linux suite (the queue job of
   item 4, or by hand before the batch); the unit race test covers the same swap and was run in the `oven/bun:1.3.12`
   arm64 image.
9. **Speed** (1000 writes of 1.2 KB with fsync, `writeAt` vs a path-only temp+fsync+rename; measured while other test
   runs shared the machine, so rough): macOS arm64, Bun 1.3.12: 1.00 ms vs 0.43 ms; Bun 1.4.4: 1.06 ms vs 0.72 ms.
   Linux in Docker Desktop (VM disk, fsync dominates), Bun 1.3.12: arm64 3.99 ms vs 4.42 ms; x64 (emulated) 4.40 ms
   vs 1.57 ms. The extra cost is the walk (one `openat` per folder), the before/after path check and, on overwrite, the
   exchange plus the old file's unlink: well under a person's notice per save.
10. **Failure tests** that patched `fs.renameSync`, `fs.chmodSync` or `fs.promises.copyFile` to make a team-file step
    fail (`b-room-file-moves`, `g-copy-off-loop`, `security/project-share-move`) now throw from the held-folder hooks
    (`__setRaceHook` ops `move`, `place`, `chmod`; `__setCopyGate` for copies): those steps no longer call `fs`.

## Review

Security review of the diff by a separate reviewer (Opus, 2026-12-02). 7 findings, all fixed in this branch:

| # | Sev. | Finding | Fix |
|---|---|---|---|
| 1 | medium | `unlinkAt(missingOk)` threw Denied when a parent was gone: one version row whose month folder was gone stopped the history clean-up for good; `mkdirAt` said Denied instead of ENOENT | a gone parent (ENOENT on the walk) is missing for `missingOk`; `mkdirAt` / `rmdirAt` say ENOENT; a link or file on the way stays Denied; unit test |
| 2 | medium | `routes/chats.ts` `removeMade` removed a new project folder with `rmSync(recursive)` by path under `users/<me>/projects`, which her run can swap for a link to `projects/` | `teamFs.rmTree` |
| 3 | low-med | other check-then-act writers: `devenv/srt/placeholders.ts` (placeholders, skill folders), `skills/move.ts` mkdir, `freshTree` listing by path | through held folders (walked from the run's folder / the team root, real paths); `chat/project-access.ts` left (members cannot write in `projects/`) |
| 4 | low | `abortStaged` re-walked and acted on whatever was at the temp name | only the staged inode is removed or renamed back |
| 5 | low | a create-only write fell back to a plain replace on a file system without no-replace | refused instead (ENOTSUP since the second pass, 11; folder moves keep look-then-rename there: rename(2) refuses a non-empty folder) |
| 6 | low | a very deep tree held one descriptor per level while removed | refused past 256 levels; replaced in the second pass (9) |
| 7 | low | the forced swap only hit after the walk; R1 could pass without overlap | a `walk` hook point and a second set of forced cases during the walk; R1 requires both landed and refused writes |

Second pass (same reviewer, on the fixes): 1, 2 and 7 confirmed fixed; four more, all fixed:

| # | Sev. | Finding | Fix |
|---|---|---|---|
| 8 | medium | `placeholders.ts` release resolved the run folder again with `realpath`: a folder above it swapped for a link made the release remove empty names in the folder it points at | the real folder and each made entry's inode are recorded at make time; the release removes only entries with that inode; unit test (fails on the earlier code) |
| 9 | medium | the 256-level cap (6) made a deeper trashed folder throw on every `sweep`, which had no per-item catch: one item stopped trash and history clean-up | no cap: a removal walks at most 64 levels at once and moves a deeper folder up next to the tree under a temp name, removed afterwards (any depth, bounded descriptors); `sweep` logs and skips an item that fails; unit test (300 levels) |
| 10 | low | `abortStaged`'s inode check was skipped when the inode was not yet recorded; the upload finish step (`onTeamVolume`) had no check | the inode is recorded as soon as the temp exists (also for a copy); `onTeamVolume` removes or puts back only that inode |
| 11 | low | 5's EEXIST on a file system without no-replace makes "next free name" retries loop and reads as a conflict | ENOTSUP ("this disk cannot refuse an existing name safely"); `moveIn` / `renameInto` keep look-then-rename there, documented: the gap can only replace a name made in that instant inside the same held folder |

## Update 2026-12-02: one helper

`policy/pinned.ts` (#947/#953, link-safe single operations on team paths) reached dev first. `files/dirfd.ts` is folded
into it: pinned.ts keeps its path calls and gains the held-folder section (walk, `placeIn`, `moveIn`, `writeAt`,
`removeTreeIn`, `copyFd`, the backends and their self-test). Every call site this branch changed uses the held-folder
calls; reads keep pinned's calls. The `pinnedSeam` test replacements reach the held-folder calls too, so the fault
tests of both branches run unchanged. Tests renamed: `files-pinned-writes(.race).test.ts`.
