# Security hardening: box_shell account, dirfd writes, Codex tool names, attack suite in the queue

- Date (UTC): 2026-12-02 03:52
- Branch: `plan/security-hardening-1202` (this plan); one build branch per item, named below
- Status: draft
- Where: `scripts/dev-env/srt/`, `scripts/install-linux.sh`, `server/src/devenv/`, `server/src/files/`,
  `server/src/team-files/`, `server/src/proxy/`, `server/src/chat/turn.ts`, `.github/workflows/ci.yml`, `tests/`.
  Why: the four gaps named in [how-permissions-work.md](../../how-permissions-work.md) sections 2 and 5 and found in
  the review of that document (see docs/REPOSITORY-RULES.md).
- Version impact: items 1-3 patch each (security fixes, nothing visible changes and nothing for an admin to do);
  item 4 none (CI only).

## Goal

Close four gaps without changing what anyone sees: no new prompt, no new setting, no answer that is noticeably slower.

1. A `box_shell` run on Linux runs as the server account, which owns the database and the secrets. An escape from srt
   (bubblewrap) is then an escape to everything. It should run as an account that can reach only team files.
2. Team-file writes re-check the path and then rename by path. A person's own `box_shell` can swap a folder for a
   symlink between the check and the rename and redirect the server's write.
3. The model proxy checks Codex requests by tool type only. It should check exact tool names, as it already does for
   Claude.
4. The Linux attack suite does not run in the merge queue, so a sandbox regression reaches `dev` before CI sees it.

## Scope

In: the four items, their tests, their migrations, and the doc lines in `docs/how-permissions-work.md` that describe
them. One PR per item.

Out: one uid per run on Linux (the Mac team server's slot pool, `_axdev1..N`; see Decisions D3); the Docker image's
runs under their own account (D1, follow-up); a log-only phase for item 3 (D4).

Landing order: **4, 3, 2, 1**. Item 4 first so the queue tests items 2 and 1. Item 2 before item 1, because item 1
changes the modes the new dirfd module creates files with. Per the batch rule, reviewed PRs go to `dev` in one batch.

---

## Item 1. `box_shell` under its own account (`axrun`)

Build branch: `fix/devenv-run-account`. Size: **XL** after the review (findings 1-6, 12), about 5-6 days, ~1000
lines with tests. **The review changes this item's design; where this section and "Review" below differ, "Review"
wins.**

### Today

`trina-dev@.service` runs `User=@SRV@ Group=@SRV@` (`scripts/dev-env/srt/devenv-run.service.in:15-16`). The server
account owns `data/` (the database), `secrets/`, `config/`, `setup/` and `team/`, all mode 700
(`scripts/install-linux.sh:1031-1036`). srt hides `<base>` and binds back only the person's folders
(`server/src/devenv/srt/config.ts:281-324`), so srt's mounts are the only thing between a run and the database.
The Mac team server already does better: each run is a dev slot account `_axdev<n>`, never the server account
(docs/DECISIONS.md "Dev environment on a Mac team server").

### Recommendation: a new account `axrun`, not `axagent`

Do not reuse `axagent`:
- nftables sends every packet of the engine uid to `engine_out`, which accepts only the model proxy port
  (`native/cmd/mycel-ctl/firewall.go:106-115`). srt's network proxy runs outside bwrap as the run's uid, so npm, PyPI
  and GitHub would stop working.
- `axagent` owns `agent/codex-auth` (the Codex login) and every chat's engine folder. A run that escaped srt as
  `axagent` would read them.
- The installer requires `axagent` to be in no other group (`install-linux.sh:910`), and the launcher's checks assume
  only the engine runs as it.

`axrun` is created by `ensure_account` with the same rules as the other two (system uid, nologin, locked, its own
primary group, in no other group). Its home is `/nonexistent`: a run's HOME is set per run by the runner.
Docker gets a fixed uid/gid 982 next to 980/981 (`docker/Dockerfile:106-112`).

### Who may touch what (POSIX ACLs, as the Mac does with inherited ACLs)

The Mac solved file ownership with an inherited ACL on `team/` and `devenv/` (DECISIONS.md, "Files"). Linux does the
same with POSIX default ACLs:

| Folder | Owner, mode | ACL (access + default) | Why |
|---|---|---|---|
| `team/` and below | `axserver`, 700/600 as now | `u:axrun:rwX`, `u:axserver:rwX`, `m::rwX` | runs read and write team files; srt still decides which |
| `team/.system/` (history, trash) | `axserver` | **no ACL** (`setfacl -b -k`) | runs never need it; srt hides it, and now the uid cannot read it either |
| `devenv/home`, `devenv/logs`, work folders, `runTmp` | `axserver` | `u:axrun:rwX` (logs: `r-X`), default the same | a run's HOME, TMPDIR and work folder |
| `devenv/run/` (args, exit, output files) | `axserver`, 700 | `u:axrun:rwx`, default `u:axserver:rw,u:axrun:rw` | run-wrap reads the args file and writes the exit file; the server reads them |
| `devenv/stage`, `devenv/bin`, guard folder | `axserver` | `u:axrun:r-X` | read-only in a run, as srt already says |
| `data/`, `secrets/`, `config/`, `setup/`, `status/`, `root/`, `agent/`, `run/` | unchanged | **none** | the point of the change: `axrun` gets EACCES |

Why ACLs and not a shared group: the server unit has `UMask=0027` (`scripts/linux/systemd/server.service.in:18`),
which strips group write from every file the server makes. With a default ACL on the folder the umask is not applied;
the mode passed to `open`/`mkdir` caps the ACL mask instead. So the server's team-file writes change from `0o600` to
`0o660` and its folders from `0o700` to `0o770`. Outside an ACL folder the umask still makes them 640/750 inside 700
parents, so nothing is exposed. A group would also need `SupplementaryGroups=` on the server and a setgid bit on every
folder, and `run-launcher/` already relies on group ownership (`install-linux.sh:1055-1057`), which a new group must
not reach.

What stays the same: srt is still the boundary between people. At the uid level `axrun` can reach every team file,
as the server account can today. The gain is that an escape no longer reaches the database, the secrets, the config,
the engine's folders or the Codex login.

### Changes, file by file

- `scripts/dev-env/srt/devenv-run.service.in`: `User=@RUN@`, `Group=@RUN@`, `UMask=0007` (so the server, through the
  ACL, can read and replace what a run makes); remove `data`, `config`, `secrets`, `setup`, `status`, `run/tools` from
  `ReadWritePaths=`, add `InaccessiblePaths=-@BASE@/data -@BASE@/secrets -@BASE@/config -@BASE@/root -@BASE@/agent`
  (a second layer, cheap). The "same values as the server unit" block and its test
  (`tests/unit/dev-env-srt.test.ts`) get an allowed-difference list for these lines.
- `scripts/dev-env/srt/run-wrap`: the args file check `[ -O "$ARGS" ]` becomes "owned by the server uid, not a link,
  mode 0640 or 0600" (the server's uid comes from the template, `@SRV_UID@`). The exit file stays tmp + `mv` in the
  run folder.
- `scripts/dev-env/srt/install-srt.sh`: make `axrun` (`ensure_account`, sourced from `scripts/linux/account.sh` so the
  two installers share it); check `setfacl`/`getfacl` and that the team volume takes ACLs (a probe file); set the ACLs
  in the table above (directories first, `find -type d`, then files, so a file made in between inherits); substitute
  `@RUN@` and `@SRV_UID@` in the template; write `MYCEL_DEV_ENV_RUN_USER=axrun` into the server drop-in; extend the
  probe run (`install-srt.sh` "check" block) to read a team file and fail to read `data/` as `axrun`. Any failure
  before the template is written leaves the old template (server account) in place: the dev environment keeps working
  as today, with a note. `--image-mode` makes the account only (fixed uid in the image, so a hosted VM made from it has
  the same uid).
- `scripts/install-linux.sh`: `--run-user NAME` (default `axrun`, required with a non-default `--id`, like
  `--agent-user`); `ensure_account`; `kill_accounts` and uninstall include it; the "server and engine accounts must
  differ" check covers all three.
- `scripts/system/packages.json`: the `acl` package in the `devenv` group (the one list; the test in
  `tests/unit/system-packages.test.ts` covers it).
- `server/src/devenv/srt/runner.ts`, `config.ts`: the run folders it makes (`runner.ts:505-663`, today 0o700/0o750) get
  0o770/0o750 under the drop-in's `MYCEL_DEV_ENV_RUN_USER`, and the settings file (0o600, `runner.ts:824`) 0o640 with
  the ACL so srt can read it. Without the variable (an older install) nothing changes.
- `server/src/files/store.ts`, `server/src/team-files/place.ts`, `server/src/tools/make-file.ts` and the other writers
  of item 2's list: file mode 0o660, folder mode 0o770 (one constant in the new dirfd module).
- `server/src/devenv/srt/hook-sweep.ts`: `setMode` fails with EPERM on a file `axrun` owns (POSIX ACLs give no chmod
  right; the Mac's `writesecurity` does). The sweep fails closed today, so every run would be refused. Fallback: when
  the file is not the server's, replace it with a server-owned copy without the exec bit through the held parent
  folder (the same path the hard-link case already takes). Needs only write on the folder.
- `server/src/devenv/track.ts`, `server/src/devenv/work-write.ts`, `server/src/devenv/snapshot.ts`: audit every chmod,
  utimes and in-place write on a file a run may own; replace with copy + rename where it is one.
- `server/src/devenv/srt/system.ts`: no change for systemd. `directSystem` (Docker) keeps the server account (D1).
- `native/cmd/mycel-ctl/devenv.go`: nothing new. An update that brings a new `root/dev-env-srt/` already runs
  `install-srt.sh` (`devEnvAfter`), which does the migration.
- Docs: `docs/how-permissions-work.md` section 5, `docs/INSTALL-LINUX.md` / `.en.md` (a third system account), a
  decision file `docs/decisions/20261202-devenv-run-account.md`.

### Rollout and migration

1. New install: the installer makes `axrun`, `install-srt.sh` sets the ACLs and writes the template with `axrun`.
2. Existing Linux server (self-hosted or hosted VM): the next app update brings the new `root/dev-env-srt/`;
   `mycel-ctl update` runs `install-srt.sh` once. It makes the account, sets the ACLs while the server still runs
   (a large team folder takes tens of seconds; it is idempotent and incremental on a re-run), then switches the
   template and restarts the server (it already restarts only when something changed). Runs that are going on keep the
   old uid until they end; their files get the ACL in the post-run pass.
3. The server code ships one release ahead of the template switch in the same update: it reads
   `MYCEL_DEV_ENV_RUN_USER` and uses the new modes only when it is set, so an old server never meets the new template,
   and a server whose `install-srt.sh` failed keeps today's behaviour.
4. Docker: the image makes `axrun` (uid 982) so a later step can use it; runs stay on the server account for now (D1).
   The Docker runs are offline document builds of the chat's work folder only (`docker/entrypoint.sh:77-80`).
5. Office Mac: unchanged. It has no sudo; a run is the signed-in user's process inside srt's Seatbelt profile
   (`server/src/devenv/srt/system-office.ts:1-5`), and the user owns everything anyway. Mac team server: unchanged,
   it already uses slot accounts.
6. Way back: `uninstall-srt.sh` removes the ACLs and the account's drop-in line; re-running an older
   `install-srt.sh` writes the old template. Files a run made stay owned by `axrun`: the installer's step that gives
   kept folders back (`install-linux.sh:1022-1028`) gets `-user axrun` added so a rollback never leaves files the
   server cannot rename.

### Risk of breaking existing installs

- **High if the ACL step is wrong**: the server cannot read what a run wrote, or a run cannot write its folder. Guard:
  the probe run as `axrun` before the switch, and the switch is the last step.
- Team folders on a file system without POSIX ACLs (NFS without ACL support, some FUSE mounts): the probe fails and
  the dev environment stays on the server account, with a note in `mycel-ctl status`. Never a stopped server.
- The hook sweep (above): fail-closed today, so a missed EPERM path refuses every run. Covered by a test.
- A self-hoster's own scripts that read team files as `axserver` keep working (the server still owns its files; runs'
  files carry the ACL entry for `axserver`).
- Connected folders (`connected/<name>`, sources under `/mnt`, `/srv`): a run reads them as `axrun` now. The installer
  adds `u:axrun:r-X` only where the server account can read today; a source it cannot change is listed in the note.

### Tests

- `tests/unit/dev-env-srt.test.ts`: the template has `User=axrun`, `UMask=0007`, the `InaccessiblePaths` line, and the
  copied sandbox block matches the server unit except the listed lines.
- `tests/unit/dev-env-hook-sweep.test.ts`: a hook owned by another uid (run as root in the Docker job, or a fake
  `setMode` that returns EPERM in the unit job) loses its exec bit through the copy fallback; the sweep still fails
  closed when the copy fails.
- `tests/unit/dev-env-run-modes.test.ts` (new): with `MYCEL_DEV_ENV_RUN_USER` set, the run folders and settings file
  get the new modes; without it, today's modes.
- `tests/unit/system-packages.test.ts`: `acl` is in the list (existing test, new entry).
- `native/cmd/mycel-ctl/install_test.go`: `--run-user`, the three-accounts-differ check, uninstall.
- **Attack suite probe** (`tests/linux/srt-attack.ts`, in the `linux-docker` job): the suite's runs switch from
  `setpriv --reuid=axserver` (`srt-attack.ts:188,243`) to `axrun`, with the ACLs as `install-srt.sh` sets them.
  New probes:
  - `U1` "a run without srt's mounts": run-wrap starts a command as `axrun` with a deliberately empty `denyRead`
    (a broken srt config) and tries `data/app.db`, `secrets/master.key`, `config/server.json`,
    `agent/codex-auth/auth.json`, `devenv/run/*.args` of another run: every one must be EACCES and no canary returns.
  - `U2` a file a run writes in the person's own folder is read, replaced and deleted by the server (Files API path).
  - `U3` a server-made file is appended to in place by a run (`echo >> f`).
  - `U4` `team/.system/` is EACCES for `axrun` even with srt's deny removed.
- `tests/install/g-linux-install.ts`: fresh install and update from the previous release on Debian 13 and Ubuntu 24.04;
  after the update a run writes a file, the Files API reads it, and the run's uid is `axrun`.

---

## Item 2. Team-file writes through a held parent folder (`openat` / `renameat`)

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

## Item 3. Codex proxy checks exact tool names

Build branch: `fix/codex-proxy-tool-names`. Size: **S**, about 1 day, ~200 lines with tests.

### Today

`checkTools` (`server/src/proxy/codex-path.ts:81-96`) allows any `function` or `web_search` entry, and any name inside
a `namespace`. The Codex token carries `{ agent: false, webSearch }` and no team tool list (`server/src/chat/turn.ts:2247`,
`server/src/file-list/engine-reader.ts:188`). The Claude path refuses names outside the turn's set
(`checkToolNames`, `server/src/proxy/model-proxy.ts:149-169`). So Codex's lockdown rests on the locked catalog and the
feature flags (`server/src/engine/codex.ts:16-20, 57-71`); a Codex release that adds a built-in tool would pass the
proxy.

### Approach

- Give the Codex token the same policy as Claude's: `tools: { agent: false, webSearch, team: turnTools }` at
  `turn.ts:2247` and `engine-reader.ts:188` (the list the turn already builds for its MCP config).
- New `checkCodexToolNames(body, policy)` in `codex-path.ts`, called after `checkResponsesRequest` on `/responses`:
  - walks the top-level `tools` and every `additional_tools` input item (Codex 0.163's "responses lite" form, already
    handled by `checkContent`);
  - full name = a flat function's `name`, or `<namespace>__<name>` for a function inside a namespace (Codex sends our
    tools as namespace `mcp__team` with `list`, `read`, ...: `tests/unit/proxy-codex.test.ts:200, 368`);
  - allowed: `mcp__team__<name>` for a name in `policy.team` or `BOOKKEEPING_TOOLS` (the same `ours()` rule as Claude);
    the `web` namespace's `run` and a `web_search` entry only when `policy.webSearch`; plus `CODEX_BUILTIN_TOOLS`, an
    exact list of the function tools the pinned Codex still sends with every feature in `CODEX_DISABLED_FEATURES` off
    (captured, see below; expected to be empty or `update_plan`-like planning tools that touch nothing);
  - anything else: 403 "tools outside the lockdown: <names>", logged through `d.refused` like every other refusal.
- `function_call` items in the input (replayed history) are not offered tools and are not checked by name, as on the
  Claude path.
- A token issued before the update has no `team` list; `toolPolicyOf` then allows any `mcp__team__` name, as for
  Claude. Turns running during the update keep working.

**Capturing the built-in list.** `tests/engine/managed-real.ts` runs the real pinned Codex against a fake Responses
service with no login. It gets a mode that records every tool name the binary offers on a plain turn, a turn with web
search, a confidential turn and a resumed turn, and fails when a name is not in `CODEX_BUILTIN_TOOLS` or our set. The
engine-follow job (`docs/AGENTS/plan/20261201-0615-engine-auto-follow.md`) runs it on every Codex bump, so a new
built-in tool stops the bump PR instead of breaking answers.

### Rollout

Code only. Ships with a normal update. Codex turns that are not managed (the engine's own login) do not go through
the proxy and are not affected.

### Risk of breaking existing installs

- Medium-low, but the failure mode is visible: a name we did not capture makes every managed Codex answer fail.
  Guards: the capture test on the exact pinned binary; the engine-follow gate; and the pinned Codex reaches servers
  only with an app update, so the list and the binary always ship together.
- Codex web search must keep working: `web.run` and `web_search` are covered by name and by the existing tests.

### Tests

- `tests/unit/proxy-codex.test.ts`: a namespace `mcp__team` with an allowed name passes; with a name outside the
  turn's list is refused; a flat `mcp__team__x` outside the list is refused; `web.run` and `web_search` pass with
  `webSearch` and are refused without; an unknown flat function (`shell`, `exec_command`, `apply_patch`) is refused,
  top-level and in `additional_tools`; a bookkeeping tool passes; a token without a `team` list allows any team name.
- `tests/unit/proxy-attack.test.ts`: one case per smuggling shape (nested namespace, namespace named `mcp__team__`
  with a `__` suffix, a name with a NUL or unicode lookalike).
- `tests/engine/managed-real.ts`: the capture mode above (runs in the engine-follow job and by hand).
- `tests/unit/codex-prod.test.ts`: the managed path's existing cases still pass with the token's new policy.

---

## Item 4. The Linux attack suite in the merge queue

Build branch: `ci/attack-suite-in-queue`. Size: **XS**, about an hour.

`linux-docker` runs on a push to `dev`, on `main` and in a release, not on a pull request or a queued entry
(`.github/workflows/ci.yml:659-663`). The required check `typecheck, native, unit, fast fuzz, web, relay` does not
need it (`ci.yml:597-604`).

**Time.** The last five pushes to `dev` (2026-12-01/02): amd64 7.4-8.0 min, arm64 7.1-8.9 min, start to end. In the
queue it starts with the unit shards, which take 14-20 min, and the whole queued run is 33-36 min. On amd64 alone it
adds **about 0 min** to a queued run when a runner is free. Under the org's 20-jobs-at-once limit (`ci.yml:10-12`) it
can wait for a runner: arm64 waited up to 18 min on 2026-12-02 01:38 vs 01:56. Expected: +0-2 min on amd64; +0-18 min
if arm64 were added.

**Proposal: required, amd64 only.**
- In `ci.yml`, let `linux-docker` run on `merge_group` with a matrix of amd64 only on that event (arm64 stays on the
  push to `dev`, `main` and releases), and only when `needs.scope.outputs.docs_only != 'true'`.
- Add it to `check`'s `needs` and to the `full` case (success required; skipped allowed only for docs-only).
- Required, because items 1 and 2 put their main proofs in this suite, and an advisory red that merges anyway is what
  the queue exists to stop. Advisory would add the runner minutes and catch nothing before `dev`.
- Docs: the comments at `ci.yml:9-17` and `ci.yml:597-602`, `docs/how-permissions-work.md` "What CI shows",
  `docs/decisions/20261202-attack-suite-in-queue.md`.

Risk: a flaky attack-suite run now blocks the queue. Last 5 pushes were green on both arches; the suite already
refuses to run on a broken host (`ci.yml:701-707`). If it flakes, the fix is the test, not a retry loop.

Tests: one queued batch with the change; `bun run check:docs`.

---

## Decisions

New decision files, written in the build PRs:
- `docs/decisions/20261202-devenv-run-account.md` (item 1): runs as `axrun`; ACLs as the Mac; Docker later.
- `docs/decisions/20261202-files-dirfd-writes.md` (item 2): writes through a held folder via `bun:ffi`; fallback.
- `docs/decisions/20261202-attack-suite-in-queue.md` (item 4).
Changes: docs/DECISIONS.md "Dev environment on srt: runs as template units" (`User=` of the template) and "Codex web
search" (names checked, not types only).

For the owner (one recommendation each):
- **D1. Docker runs under `axrun` now or later?** Docker has no systemd and the server account cannot change uid; it
  needs a small root helper started by `mycel-ctl supervise`. Recommendation: **later**, a follow-up PR. Docker runs
  are offline document builds of the chat's work folder only.
- **D2. Attack suite in the queue: required or advisory?** Recommendation: **required, amd64 only** (+0-2 min).
- **D3. One `axrun` for all runs, or one uid per run like the Mac's slot pool?** Recommendation: **one account now**.
  One per run also stops an escaped run from killing another person's concurrent run or reading its environment and
srt proxy token through `/proc` (same uid), but
  needs a slot pool, polkit per slot and per-slot ACLs. Revisit after item 1 ships.
- **D4. Item 3 enforced at once, or one release log-only?** Recommendation: **enforce at once**, with the capture test
  on the pinned binary. Log-only leaves the gap open for a release and still needs the same list.

## Risks

- Migrations: none of the four adds a database migration (highest on `dev`: `703_g_problem_reports.sql`).
- Permissions: item 1 changes file ownership on every Linux server with the dev environment. The probe-before-switch
  and the "old template stays on failure" rule are the guard.
- Languages, phone and desktop: nothing visible changes; no new strings.
- Speed: item 2 adds about 0.2 ms per write; item 1 adds nothing per run; item 3 is one walk over the tool list.
- Other areas: the hook sweep (item 1), the Files API and every AI write (item 2), managed Codex turns (item 3), the
  queue (item 4).

## Tests

Per item above. For every build PR: `bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, the area's unit
tests; before the batch: full `tests/unit` and `tests/security` (house rule). Items 1 and 2 also run the Linux attack
suite and `tests/install/g-linux-install.ts`.

## Review

Security review by a separate reviewer (Opus, 2026-12-02), on this plan and the code it cites. 12 findings: 1
critical, 6 high, 4 medium, 1 low. All are accepted; the responses below are part of the plan and win over the item
sections above where they differ.

| # | Sev. | Finding | Response |
|---|---|---|---|
| 1 | critical | Root's `find` + `setfacl -R` over `team/` follows links a live run (still the server account) can plant: a swapped folder gives `axrun` an ACL on `data/`, `secrets/` or any host path, no escape needed. Same for the post-run pass. | Accepted. The ACL pass moves into `mycel-ctl devenv-acl` (Go, root): `openat(O_NOFOLLOW\|O_DIRECTORY)` per name, ACLs set through `/proc/self/fd/N`, links and `nlink>1` files skipped. `trina-dev@*` units are stopped first (the update window already restarts the server); it runs once, recorded by a marker file in `root/`. No shell `setfacl -R` anywhere. |
| 2 | high | With a default ACL the create mode sets the mask: `mktemp`, `mkdir -m 700`, `chmod`, `tar`, `cp -p` give `m::---`, so `axserver` loses access; the hook sweep then hits EPERM on an `axrun` folder and fails closed for everyone in a shared project. macOS ACLs are not masked, so "as the Mac" does not carry over. | Accepted; design change. After each run, `ExecStopPost=+mycel-ctl devenv-giveback <runId>` (root, the same no-follow walk) gives every `axrun`-owned entry in that run's writable folders back to `axserver` and resets the mask. The walk is limited to the run's writable folders and runs after the answer's command result is already returned, so the person waits no longer. Idmapped bind of `team/` is studied in the build PR as the alternative. Known limit, written in the decision: while a run is still going, the server cannot read a file the run made 0600. |
| 3 | high | `axrun` has no nftables chain: runs and srt's proxy are the server uid today and get `server_out` (no 169.254/16, no private ranges); `axrun` would fall through to accept. | Accepted. `FirewallConf` gets the run uid; `meta skuid <run> jump server_out`; the `matchSkuid` self-check covers it (`native/cmd/mycel-ctl/firewall.go`). Attack probe U5: metadata and private ranges unreachable as `axrun` outside srt. |
| 4 | high | Write on `team/` itself lets `axrun` rename `.system` and make its own; a later `.system` inherits the default ACL. | Accepted. `axrun` gets `r-X` on `team/`, `users/`, `projects/`, `groups/`; write only on the area folders below. The server strips ACLs when it makes `.system` and checks owner + no ACL before every blob write. Probe U4 extended. |
| 5 | high | The ACL table does not match the code: exit/stdout/stderr files live in `devenv/logs` (made read-only), `devenv/run` `rwx` contradicts probe U1 and lets a run rewrite other runs' settings, `hp`, `chat-home`, `chat-logs`, `work-shared` are missing. | Accepted. `devenv/run`: `r-X` for `axrun`, args 0640, the server removes the args file (it already does), run-wrap no longer `rm`s it; `devenv/logs` per-run output files writable; the table is generated from `devenvPaths` and a unit test compares the installer's list with it. |
| 6 | high | Order of the switch: the template changes before the probe and drop-in; between daemon-reload and restart the server writes 0600 args and every `axrun` run fails. Step 3 says both "one release ahead" and "same update". | Accepted. The probe runs first through a separate probe unit as `axrun`. The server picks the modes from the installed template's `User=` at each run start (`templateInstalled` already reads the file), not from an env var read at start-up. Template and drop-in change in one daemon-reload, then an immediate restart. Rollout step 3 is replaced by this. |
| 7 | high | Missing from the write-path list: `copyOffLoop` opens its source by path; the folder copy (`team-files/service.ts:1340-1362`) reads by path, `chmodSync(dst)` follows a link, `rmSync(tmp, {recursive})` runs in a run-writable folder; the EXDEV copy in `renameOrCopy` too. A run can make the server copy `data/app.db` into the person's folder or delete server data. | Accepted. Sources open through the held-folder walk and copy from the descriptor; modes via `fchmod`; folder trees removed by an `unlinkat` walk on held descriptors. All added to the table and to both race tests. This is the most urgent part of item 2. |
| 8 | medium | `bun:ffi` errno after the call is unreliable; 0.2 ms was measured on Bun 1.4.4/macOS; the temp `openat` lacks `O_CLOEXEC`; the fallback quietly reopens the race. | Accepted. A `bun:ffi` `cc` shim returns `-errno`; benchmark on Bun 1.3.12 and the shipped Bun, Linux x64 and arm64, before the PR; `O_CLOEXEC` on every open; the Linux fallback is `/proc/self/fd/<dirfd>/name` (no race), the path + dev/inode check is macOS-only fallback. |
| 9 | medium | The moved-parent check runs after `renameat` has already replaced a file in an unauthorized folder. | Accepted. Check the held folder's path before the rename too; overwrite with `RENAME_EXCHANGE` (Linux) / `renameatx_np(RENAME_SWAP)` (macOS) so a failed post-check swaps the old file back; EINVAL from `RENAME_NOREPLACE` falls back to link+unlink on that file system. |
| 10 | medium | Item 3: a separate walker misses shapes `checkTools` reaches (a `tools` key on any input object, nested lists to depth 4); joined names collide (`mcp` + `team__list`); fixtures are hand-written; the capture misses the file-list reader and Codex's background, compaction and sub-agent requests; `toolPolicyOf` fails open on bad JSON. | Accepted. The name check lives inside `checkTools`; (namespace, name) compared as a pair, nested namespaces refused; the namespace string comes from the capture; capture modes add the reader turn, compaction and background requests; `toolPolicyOf` fails closed on unparsable JSON (no web search, no team tools) while a missing column (old token) keeps today's default. |
| 11 | medium | Item 4: `needs` waits for every matrix leg (arm64 would gate push/main/release too); `linux-docker` has no `needs: scope`; probes A12b and BR1 reach registry.npmjs.org, so an npm outage blocks the queue; item 1's migration proof is `linux-install`, outside the queue. | Accepted. A separate job `linux-attack-queue` (amd64, `merge_group` only, `needs: scope`, skipped for docs-only) goes into `check`; `linux-docker` stays as it is. Network probes are advisory in that job (reported, not failing). Before the item-1 batch, `linux-install` is run by hand (`workflow_dispatch`). |
| 12 | low | The rollback give-back at `install-linux.sh:1022-1028` only runs when the folder is not the server's, so `-user axrun` there never runs. D3 should name kill and proxy-token reading between runs on one uid. | Accepted. The give-back walk goes into `uninstall-srt.sh` (via `mycel-ctl devenv-giveback --all`). D3 now names both. |

Not changed by the review: not reusing `axagent`; `InaccessiblePaths` as a second layer; Docker later (D1); landing
order 4, 3, 2, 1; enforcing item 3 at once (D4).

## Result

Filled in at the end.
