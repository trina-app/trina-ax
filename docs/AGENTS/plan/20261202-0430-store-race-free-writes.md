# Team-file writes through a held parent folder (security plan item 2)

- Date (UTC): 2026-12-02 04:30
- Branch: `fix/store-race-free-writes`
- Status: in progress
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
