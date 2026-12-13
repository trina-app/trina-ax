# The normal update installs the kit's pinned engines (engine auto-follow, part 2)

- Date (UTC): 2026-12-13 15:02
- Branch: `feat/engine-swap-on-update`
- Status: done (PR open; root update code: needs a security review before the queue)
- Where: `native/cmd/mycel-ctl/` (root side of the update), `scripts/linux/engines.sh` (new: the installer's engine
  download and checks, shared), `scripts/install-linux.sh`, `scripts/build-bundle.ts`, `server/src/system/prune.ts`.
  Why: a merged and released engine pin never reached a server that updates by itself (see docs/REPOSITORY-RULES.md).
- Version impact: patch. Installed Linux servers get the kit's pinned engines with an app update; nothing to do for an
  administrator, no setting, API or format removed.
- Builds on: [20261201-0615-engine-auto-follow.md](20261201-0615-engine-auto-follow.md), section "Part 2: a pin must
  reach the servers".

## Goal

`mycel-ctl update` (the update timer, the hosted control plane, an administrator) switches the app and the root files,
but never `app/engines/<name>/current`. Only `install-linux.sh install|update|repair --engine X` replaces an engine.

Seen on 2026-12-13: the team server (app 0.49.1-dev) and a customer server (0.50.0, automatic updates on) both ran
Claude Code 2.1.305 from late October while `app/<v>/engines.lock.json` said 2.1.333; every server runs Codex 0.163.0
against a 0.175.0 pin. Fixed by hand with `install-linux.sh repair --from <kit> --engine claude`.

After this change the engines named in `root/install.json` follow the lock of the app that runs, on every Linux server
that updates by itself, with the installer's checks, and `mycel-ctl status` says so when they do not.

## Scope

In:
- Stage a changed engine before the app switch, flip `current` with the switch, put the previous one back when the
  version is rolled back, keep the previous folder, report a failure.
- The timer and a plain `mycel-ctl update` catch up the engines of the app that runs (a server whose app updated
  itself, a roll-back that came after the update command gave up, a failed download).
- `mycel-ctl status` (the install's report and the hosted `TenantStatus` checks) shows a mismatch.
- The server's prune keeps the engine folders that a kept version's lock names (the roll-back target).

Out:
- The office Mac (`install-macos.sh`, `office-install.sh`): part 3 of the earlier plan, an owner's decision.
- Docker: unchanged (the entrypoint runs the installer with `--engine` on a new image).
- Admin › System in the app: the root-side status is enough for this PR; a line there can follow.
- `publish-server.ts` is not changed: an engine-only release stays an app-only release (see Steps 5).

## Steps

1. `scripts/linux/engines.sh` (new, a root file `root/engines.sh` in every bundle): the installer's `download`,
   `from_cache`, the per-engine fetch (cache or download, Codex member out of the archive, ELF of this arch) and
   `engine_version` (as the engine account in bwrap, no network, `DISABLE_AUTOUPDATER=1`), moved out of
   `install-linux.sh` unchanged. `install-linux.sh` sources it; `mycel-ctl update` runs it (`fetch`, `version`) from the
   verified bundle (or from `root/`). One copy of the address rule, the SHA-256 and size checks, the cache path.
2. `native/cmd/mycel-ctl/engines.go` (new):
   - Read the lock: from the verified bundle; for the app that runs, from `app/versions/<v>` read once into memory and
     checked against its signed manifest (that folder is the server account's).
   - For each engine in `install.json` `engines` with a lock entry for this arch: `current/<name>` has the lock's
     SHA-256: nothing. Else stage: a `<sha12>` folder already there whose file has that SHA-256 is used again (the kept
     previous one); otherwise `engines.sh fetch` into root's own `.install-tmp`, the SHA-256 and size checked again in Go,
     moved into `app/engines/<name>/<sha12>/<name>` (server account, engine group, 750; folder 750; fsync), with every
     path step opened without following links. Codex gets the bundle's `model_catalog.json` (640) next to it.
   - `engines.sh version` on the placed file. The version must be the lock's: a hosted tenant refuses, a self-install
     keeps its old engine; both say so (status), and the folder is removed again.
   - Flip: a new link `.current-update` -> `<sha12>`, owned like the installer's, renamed over `current` (never missing).
3. `update.go`:
   - After the bundle verifies and before the root files: stage the bundle's engines (when the app will switch).
   - `updateApp`: flip the staged engines right before `admin.js switch`; a failed switch flips them back at once.
   - At the end of every run (deferred, like the package sync): the engines follow the verified lock of `app/current`.
     After a roll-back that is the old version's lock, whose folder was kept: the previous engine is back, no
     download. A flip outside an app switch waits for a quiet moment (no turn, no server maintenance); a download that
     failed is tried again by the timer after an hour, by an administrator's run at once.
   - The timer's gate: an engine catch-up is root's work even when there is no release to install (like a pending
     package sync), inside the update window only.
4. Failures (decision): an engine that cannot be fetched or checked never blocks the app update. The app runs with the
   engine it had (the field shows apps run fine on an older engine for weeks); the next check tries again;
   `mycel-ctl status` shows the mismatch and the last failure. No app today needs a newer engine; if one ever does, the
   lock gets a field for it and the update refuses that release instead.
5. The app's own updater (server account) cannot swap an engine (no root, and it must not download a program the
   sandbox runs). An engine-only release stays app-only (no change to `publish-server.ts`), so the app may take it by
   itself; the timer's next check in the window then installs the engine (step 3), and until then status shows the
   mismatch. Hosted tenants have no timer: the control plane's next `mycel-ctl update` does it.
6. `prune.ts`: an engine folder named by the lock of a kept version (current, running, previous, available) stays.
7. `mycel-ctl status`: an `engines` block (installed vs the app's pin, last failure) and its line; `TenantStatus`
   gets a check `engine_pin` (ok, warn while it waits or failed, fail when a hosted tenant refused a version).
8. Docs: INSTALL-LINUX (ko, en) "update", for-admins, the CLI reference; a decision file; `changes/engine-swap-on-update.md`.

The first release with this code: the old `mycel-ctl` installs it (root files and app) and does not touch engines; the
new `mycel-ctl` it installed catches up at the next check in the window (step 3).

## Decisions

- New: `docs/decisions/20261213-engine-swap-on-update.md` (engines follow the lock of the app that runs; a failure
  never blocks the app; one engine fetch shared by the installer and the update; the app-only path cannot swap).
- Builds on the earlier plan's "engines follow the kit on update" (its decision file was never written; this one is it)
  and `docs/decisions/20261205-image-without-engines.md` (first boot fetches through the same code).

## Risks

- Root update code that replaces a program the sandbox runs: security review before merge. Every check of the installer
  stays (signed manifest over the lock, https address rule, SHA-256 and size, ELF arch, `--version` in bwrap as the
  engine account, hosted strictness). Root never follows a link in `app/engines` (owned by the server account).
- The installer's textual tests (`g-scripts`, `system-packages`) read functions that moved to `engines.sh`: updated.
- A 400 MB download inside the update window: done before the stop, never while the server is stopped.
- No migration. No i18n strings (root side only). No UI.

## Tests

`go test ./...` in `native/cmd/mycel-ctl` (same SHA: no-op; different: stage and flip with the switch; download
failure: app still updates, status warns; hosted cache through the real `engines.sh`; roll-back restores the old
engine; the kept folder is used again; version mismatch self vs hosted), `tests/unit/g-prune.test.ts`,
`g-scripts`, `system-packages`, `g-bundle-linux`, `bun run typecheck`, `bun run check:prepush`.

## Result

Built as planned, with these details:
- `engines.sh` moved the installer's `elf_arch`, `download`, `from_cache` and `engine_version` unchanged (the size check
  reads `wc -c` instead of GNU `stat -c %s`, so the Go test runs the real script on any host), plus `engine_fetch` (the
  body of `fetch_engines`). `install-linux.sh` sources the kit's copy (a repair from an installed version older than
  it takes the copy of its own kit) and installs it as `root/engines.sh`.
- Root reads the lock of the version that runs (and its catalog and `manifest.sig`) without following a link, into
  memory or root's folder, and checks the bytes against the signed manifest; a changed or unsigned lock is a note, never
  acted on.
- A self-install that gets another `--version` keeps its engine (the plan's choice; the installer still warns and
  installs an `--engine NAME=FILE` given by hand). A new folder comes in as `.prune-<hex>` and gets its `<sha12>`
  name only after the version check (prune.ts removes one that never does); the folder `current` names is never moved.
- Security review of the PR: Codex's lock `sha256` is its archive's, not the program's that every install keeps and
  names its folder after. The lock now also pins `memberSha256`/`memberSize` (lock-engines.ts, from the real archive;
  required by `verify-lock`); engines.sh checks both, the cache is keyed by the program, and mycel-ctl, status and prune
  use the program's hash. Also: `tar -- member`, `curl --max-filesize`, size > 0, one try per pin and run, the new link
  re-checked before it replaces `current`.
- The fetch is bounded: 30 minutes, 8 on a hosted tenant (the control plane gives the whole command 1800 s).
- `mycel-ctl status` prints `engine <name> …` lines and `--detail --json` has `engines`; `TenantStatus` gets the check
  `engine_pin`. Admin › System shows nothing new yet.
- Not done here: the `tests/install/linux` run (install with an old lock, update to a kit with a new lock, roll back)
  needs a VM; the Go tests cover the same steps with fakes for the download and `--version`. The office Mac (part 3).
- Two Go tests (`TestUpdateSyncDeadlineStopsTheGroup`, `TestUpdateSyncWithoutARecord`) fail in the Docker container
  used here on `origin/dev` too (unrelated to this change).
