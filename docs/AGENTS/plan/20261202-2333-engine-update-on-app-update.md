# A Linux server's update also installs the kit's pinned engines (engine auto-follow, part 2)

- Date (UTC): 2026-12-02 23:33
- Branch: `plan/engine-update-on-app-update` (this plan); build on `feat/engine-update-on-app-update`
- Status: draft (owner OK for part 2 on 2026-12-02; this plan replaces "Part 2" of
  [20261201-0615-engine-auto-follow.md](20261201-0615-engine-auto-follow.md))
- Where: `native/cmd/mycel-ctl/` (update, status), `native/cmd/mycel-bootstrap/` (roll-back),
  `native/cmd/mycel-launcher/enginecheck.go`, `scripts/build-bundle.ts`, `scripts/release/publish-server.ts`,
  `server/src/system/{ops,prune}.ts`, `shared/src/api/system.ts`, docs. Why: a merged engine pin reaches only new
  installs and Docker images today, never a server that updates itself (see docs/REPOSITORY-RULES.md).
- Version impact: minor. Installed Linux servers change their Claude Code / Codex by themselves, and Admin › System
  gets a new "AI engine update" row. The 12-01 plan said patch. It is a new behaviour that people can see, so the
  rule in docs/RELEASE-CI.md "Version numbers" makes it minor.

## Goal

When a Linux server runs `mycel-ctl update` (the update timer, an administrator, or the hosting service's `update`
command), it also installs the engine versions pinned in the new kit's `engines.lock.json`. It is safe: verified
before anything switches, switched only at a quiet moment, and put back when the new version is rolled back. Every
step is written where operators already look.

## What the code does today (checked on dev 8afab4acc, 2026-12-02)

- `mycel-ctl update` (`native/cmd/mycel-ctl/update.go`):
  - `cmdUpdate` → `run` → `fetchFeed`/`download` → `bundle.VerifyDir` → `updateRoot` → `updateApp`.
  - `updateApp` copies the version to `app/versions/<v>`, waits for a quiet moment (`waitForTurns`), and then runs
    `admin.js switch <v>` **as the server account** (`runAsSrv`). Root does not rename `app/current` itself.
  - The bootstrap starts `<v>` and keeps it or rolls it back (`app/state.json`). `updateApp` only watches
    `state.json` for that.
  - No code touches `app/engines/`.
- **The 12-01 plan missed this: app-only releases never reach `mycel-ctl`.**
  - The update timer runs `update --only-if-needs-root --scheduled` (`scripts/linux/systemd/update.service.in`).
    A release whose root files did not change (`rootNeeded`: `root/VERSION` ≥ the feed's `rootSince`) is skipped there.
  - The server installs that release itself, as the server account, with no root step.
  - `engines.lock.json` sits at the top of the version folder, not in `root/`. `publish-server.ts` `rootManaged` only
    counts `root/` plus `LINUX_ROOT_COPIES`.
  - So a release that only moves the pin is an app-only release, and the plan as written would never run on a
    self-installed server.
- The first update to a release is run by the **older** `mycel-ctl` (see the `retireNow` comment in update.go).
  - Any new engine step runs from the update *after* the one that brings it.
  - So a server also needs a catch-up path when it already runs the version but its engines are behind.
- The bootstrap's engine check (`native/cmd/mycel-bootstrap/enginecheck.go`, launcher
  `native/cmd/mycel-launcher/enginecheck.go`) starts **the bridge with `-h`** in the turn sandbox. It never runs
  `claude` or `codex`.
  - So it does not prove a new engine works.
  - The 12-01 plan's fail-safe ("the engine check already decides") would not catch a broken engine.
- Engines on disk (`scripts/install-linux.sh` step 8):
  - Each engine is `app/engines/<n>/<sha12>/<n>`, owned by the server account, group of the engine account, 750.
  - `current` points to `<sha12>`; it is changed by making a `.current-install` link and renaming it over `current`.
  - `<sha12>` is the hash of the **installed program**. For Claude Code that equals the lock's sha256. For Codex the
    lock's sha256 is the `.tar.gz`, so the two never match.
  - The 12-01 rule "compare the lock's sha256 with the installed file" would reinstall Codex on every update.
- The hosted cache: `from_cache codex` compares the cached `codex` program with the lock's sha256 of the **archive**.
  So Codex can never come from the cache, and it is always downloaded. This looks like a bug. We need to check it
  against the hosting service's cache layout (open question 4).
- The launcher:
  - It resolves `…/current/<n>` again at every turn (`engineCommandWith`: `EvalSymlinks`), so a flip reaches the next
    turn without a restart.
  - It reads each engine's ELF interpreter once, when it starts (`sandbox_linux.go` `lx.ldso`). A new build with
    another loader would then run with the old one.
- Prune (`server/src/system/prune.ts`): removes `app/engines/<n>/<sha12>` once `current` has pointed elsewhere for
  24 h. A roll-back within a day finds the old folder. A manual "Go back" days later does not.
- Admin › AI engines runs `<bin> --version` at every check (`server/src/admin/engines.ts`), so it shows the new
  version by itself.

### Do update problems reach Sentry or an alert today? No.

- `mycel-ctl` (Go, root) reports nothing outside the machine. A run leaves:
  - its stdout in the journal (`<id>-update.service`);
  - `root/update-last.json` (`updatelast.go noteLast`, cut to 300 characters, URL queries removed);
  - `root/update-failed.json` (`noteFailed`);
  - `app/state.json` history (the bootstrap).
- The app shows these in Admin › System (`ops.ts` `lastAutoChecks`, the `update` check) and `mycel-ctl status`.
- Sentry (`server/src/system/error-reports.ts`):
  - It is off unless `MYCEL_ERROR_REPORT_URL` is set, which only the hosting service does.
  - It sends server crashes, `log.error` lines (`createLogger onError: reportLogLine`) and failed turns
    (`reportTurnEnd`).
  - Update failures are logged with `log.warn` (`ops.ts` "automatic update failed", "automatic update check"), so
    **none reach Sentry**.
- The hosting service:
  - It gets the JSON result of its `update` command.
  - Every 60 s it gets `status --json` with the app's `checks` (`{id, status}`; the contract allows any id
    `^[a-z0-9_.-]{1,64}$`).
  - A check with `fail` makes the hosting service roll updates back (`ops.ts` comment at the backups check).
  - Whether it alerts on a failed `update` result is outside this repository and not checked.

## Scope

In:
1. An engine step in `mycel-ctl update`: decide, stage, verify, switch, roll back, record.
2. Make a pin change reach root: the timer must run for it, and catch up when the version already runs.
3. The bootstrap keeps `app/engines/<n>/current` in step with the version it starts (roll-back and forward).
4. The launcher's `sandbox-check` also runs each engine's `--version` inside the turn sandbox, so a broken engine
   rolls back like a broken version.
5. Logging: the update record, `mycel-ctl status`, Admin › System, the hosting service's status checks, and one
   Sentry line where reports are on.
6. Docs: INSTALL-LINUX (en, ko), one decision file, `changes/engine-update-on-app-update.md`.

Out:
- The office Mac and dev (part 3).
- Docker: unchanged; its entrypoint already runs the installer with `--engine` on a new image.
- An engine-only release channel.
- Any change to the hosting service (trina-cloud) beyond reading the new check id.

## Design

### A. A pin change makes the release a root release

- `scripts/build-bundle.ts`: also write the lock to **`root/engines.lock.json`** and the Codex catalog to
  **`root/codex.model_catalog.json`**. Keep the copies at the top level, because the installer's `lockget` and older
  updaters read them there.
  - The existing `rootDiff` machinery copies both into `<base>/root/`, root-owned, from a verified bundle.
  - `publish-server.ts` `rootChanged` sees them because they are under `root/`. So a pin bump sets
    `needsRoot`/`rootSince`, and the timer takes the release.
  - The server's own updater leaves it to root (`releaseNeedsRoot`).
- `mycel-ctl` reads the pin **only** from `root/engines.lock.json`, never from `app/` (that folder belongs to the
  server account).
- A unit test in `tests/unit/g-bundle-linux.test.ts` checks that the two copies are the same bytes.

### B. The engine step (`native/cmd/mycel-ctl/engines.go`, new; called from update.go)

`root/engines.json` (root's file, 0644) is the one record. It replaces the 12-01 plan's `root/engines-previous.json`:

```json
{ "format": 1,
  "engines": { "claude": { "version": "2.1.340", "sha12": "…", "lockSha256": "…", "source": "lock" } },
  "switch": { "app": "0.35.0", "at": "…", "engines": { "claude": { "from": "<sha12>", "fromVersion": "2.1.333",
              "to": "<sha12>", "toVersion": "2.1.340" } } },
  "last":   { "at": "…", "app": "0.35.0", "steps": [ { "engine": "claude", "from": "2.1.333", "to": "2.1.340",
              "step": "switched", "result": "ok", "source": "download", "reason": "" } ] },
  "failed": null }
```

- `source`:
  - `lock`: installed from a lock entry.
  - `file`: `install-linux.sh --engine X=FILE`; the installer writes this. Then the engine does not follow the pin
    (open question 1).
- An install from before this record has no entry. It is adopted:
  - Claude Code: `lock` when the binary's sha256 equals some lock's sha256.
  - Codex: `--version` in bwrap equals the pin.
  - Anything else counts as `file` for a self-install and `lock` for a hosted one.

Steps, per engine in `root/install.json` `engines`:
1. **Decide** (`planEngines`):
   - Same `lockSha256` as the record, and `current` names that `sha12` → `none`.
   - Source `file` on a self-install → `skipped` ("installed from a file; `install-linux.sh update --engine X`
     follows the pin").
   - No lock entry for this arch → `skipped`.
2. **Stage** (before any wait, while the server runs; `stageEngine`):
   - Source: the hosted cache `/var/cache/mycel-engines/<n>/<lockSha12>/…` (the layout to match is open question 4),
     else a download of the lock's https URL.
   - The download uses `httpClient` and `allowedURL` as the feed does, with redirects https only, written to
     `.install-tmp/update-*/engine-<n>` (root-only 700, `O_EXCL|O_NOFOLLOW`).
   - `checkSpace` adds the lock sizes, plus the unpacked Codex.
3. **Verify** (`verifyEngine`):
   - SHA-256 and size equal the lock's. For Codex the archive is checked first. Only the lock's `member` is unpacked,
     with Go `archive/tar` + `compress/gzip`: the name must match `^[A-Za-z0-9._-]+$`, a regular file, a size cap, and
     no path parts.
   - ELF of this machine's arch (reuse the logic of `scripts/build-bundle.ts` `elfArch`, ported).
   - The PT_INTERP is noted, for step 5.
   - `--version` is run as the engine account: `runuser -u <agent> -- env -i PATH=/usr/bin:/bin bwrap --unshare-all …`
     with `DISABLE_AUTOUPDATER=1`, no network and a 20 s limit. This is `engine_version` in install-linux.sh ported
     as is. Root never runs an engine.
     - Only the first `x.y.z` is kept, never the raw output.
     - The version must equal the pin. Otherwise `failed` for a hosted server; a self-install also keeps the old
       engine. This changes the installer's self-install "warn and go on", because an automatic step should not switch
       to an engine nobody tested.
4. **Place** (`placeEngine`):
   - Open `app/engines` and `app/engines/<n>` with `O_DIRECTORY|O_NOFOLLOW` (the held-fd pattern of
     `devenvacl_linux.go`). Each must be a folder owned by the server account and not a link.
   - Make `<sha12>` with `mkdirat` 750 server:agent-group, then `renameat` the verified file in from `.install-tmp`
     (same file system), `fchown` and `fchmod` 750, `fsync` the file and the folders.
   - Codex also gets `model_catalog.json` (640) from `root/codex.model_catalog.json`.
   - Nothing is followed. A server account that swaps in a link makes the step fail; it never makes root write
     elsewhere.
5. **Switch** (`switchEngines`):
   - In `updateApp`, after `waitForTurns()` succeeded, immediately before `runAsSrv(switch v)`.
   - The switch record goes to `root/engines.json` **first**.
   - Then, per engine: a `.current-install` link `-> <sha12>` and `renameat` over `current`, as the installer does.
   - Then the launcher restarts once (`prepareLauncher("update")` + `systemctl restart <id>-launcher`), so its
     ELF-loader cache and allow-list are fresh. Restart only when an interpreter changed? No: always, because the
     moment is already quiet and one rule is simpler.
   - When the `switch` command itself fails, the links go back at once (`unswitchEngines`).
   - On a run that only catches up (C below), the same thing without an app switch.
6. **Watch**:
   - `updateApp`'s existing loop sees `rolled_back` from `state.json`. The bootstrap has flipped the engines back by
     then (D).
   - `mycel-ctl` checks the links match `switch.from`, flips any that do not, and records `rolled_back` per engine.
7. **Record**: every step adds an `UpdateResult.Engines` entry and a journal line, and rewrites `root/engines.json`
   `last` (and `failed`) (logging, below).

A failure in steps 1–4 never switches anything. The app update goes on with the old engines. The app must work with
the previous pin; this becomes a line in docs/REPOSITORY-RULES.md for engine bumps. The run's result stays `ok`, its
detail says `engine_update_failed: <engine> <step>`, and `failed` is kept for the retry and the warning.

### C. Catch-up when the version already runs

- In `run`:
  - in the `already at <v>` branch (an administrator's run, the hosting service's `update`);
  - and in the scheduled `gate`, through a new `engineOnly(why)` next to `syncOnly` (`sync.go`);
  - the run does steps 1–7 without an app switch when the engines are behind `root/engines.lock.json`.
- This covers:
  - the first release with this code (run by the older `mycel-ctl`, see above);
  - a server updated with `install-linux.sh update` without `--engine`;
  - a retry after a failure.
- Retry: inside the update window, at most once per 20 h after a failure (the same hold idea as
  `root/update-failed.json`). An administrator's `sudo mycel-ctl update` tries at once.

### D. The bootstrap keeps the engines in step (`native/cmd/mycel-bootstrap/main.go`)

- `switchTo(v)` (used by `rollBack` and by going forward) calls a new `alignEngines(v)`.
  - When `root/engines.json` `switch.app` names the version being left or started, it points each engine's `current`
    at `from` (starting the older one) or `to` (starting `switch.app` again).
  - It only does this when that `<sha12>/<n>` is a regular file and not a link. Otherwise it leaves the link and says
    why in the history detail.
- The bootstrap runs as the server account, which owns `app/engines`. It gains no right it does not have today.
  `root/engines.json` is root's, so the server account cannot invent a switch for it to follow.
- The history detail gets ` (engines back to: claude 2.1.333)`, so Admin › System and `status` say it.

### E. The engine check runs the engines (`native/cmd/mycel-launcher/enginecheck.go`)

- `sandbox-check` also starts each `--allow-cmd` engine with `--version` through `engineCommandWith` (the turn's
  sandbox, `DISABLE_AUTOUPDATER=1`, 15 s each).
- A failure is an `engineError` and the bootstrap rolls back, as for `versionError`. `alignEngines` then also puts the
  engines back.
- A failure of the machine (bwrap, Landlock) stays `hostProblem`.
- A launcher older than the bootstrap does not run the engines. That launcher is still running only on a server that
  has not taken the root update with the new launcher.
- Prune (`prune.ts`) also keeps the `from` folder named in `root/engines.json` `switch` while `app/state.json` has a
  `previous`. So Admin › System › Roll back days later still finds the old engine. Whether to flip it back then is
  open question 3.

## Logging (first-class)

Every engine step writes one line to the journal (stdout of `mycel-ctl update`):

`engine claude: 2.1.333 -> 2.1.340: staged from download (sha256 ok, size ok, ELF amd64, --version 2.1.340) | switched | engine check ok | rolled back with 0.35.0 | skipped: installed from a file | failed at verify: sha256 does not match the lock`

The same goes to:

| Where | What | Change |
|---|---|---|
| `mycel-ctl update --json` | `UpdateResult.engines[]`: `{engine, from, to, step, result, source, reason}` | new optional field |
| `root/update-last.json` | `engines` (the same list, short) | `updatelast.go` `lastOf`; the 300-character reason cut stays |
| `root/engines.json` | installed record, switch, `last`, sticky `failed` (survives the next skipped run, which rewrites `update-last.json`) | new |
| `app/state.json` history | the bootstrap's roll-back detail names the engines it put back | `main.go` |
| `sudo mycel-ctl status` (text and `--detail --json`) | `engines: claude 2.1.340 (pin 2.1.340), codex 0.163.0 (pin 0.172.0: failed at verify 12-03 04:10, retry after 12-04 00:10)` | `status.go` `collectStatus` |
| `mycel-ctl status --json` (the hosting service, strict) | nothing new in the shape; the app's checks carry `engine_update` | none |
| Admin › System | a row "AI engine update": `ok` "Claude Code 2.1.340 with 0.35.0"; `warn` on `failed` or an engine roll-back in the last 7 days, with the reason and "sudo mycel-ctl update tries again" | `ops.ts` (read `root/engines.json`), `UpdateCheckRecord.engines` in `shared/src/api/system.ts`, five app languages |
| Hosting service | the `engine_update` check id with `warn`, **never `fail`**: `fail` makes it roll updates back, and the app is fine | none on its side |
| Sentry (where `MYCEL_ERROR_REPORT_URL` is set) | once per new `failed.at` or engine roll-back, `log.error('engine update failed', { err })`. The error is fixed text: `EngineUpdateError: <engine> <step>` (step from a fixed list: download, verify, version, place, switch, check, rolled_back). No versions, URLs or paths | `ops.ts`, sent once by keeping the last `at` in `data/` |

- This is the smallest step for alerting. Self-installs send nothing (reports are opt-in).
- The same one-line hook could also report app update failures and roll-backs, which go nowhere today (open
  question 2).

No secrets in any log:
- Lock URLs are public. They still go through `withoutURLQueries`.
- Engine output is never logged, only the parsed `x.y.z`.
- The bwrap environment is `env -i` (no tokens, no proxy credentials).
- Proxy URLs from the environment are never printed (`syncEnv` precedent).
- A test plants `?token=`, `sk-ant-`, a `user:pass@` proxy and engine stderr, and checks that `update-last.json`,
  `engines.json`, the journal output and the Sentry body hold none of them.

## Steps

1. `build-bundle.ts`: the root copies of the lock and catalog. `publish-server.ts` needs nothing new; a test that a
   pin change sets `needsRoot`. Installer: write `root/engines.json` (`source` lock/file) in step 8.
2. `engines.go`: `planEngines`, `stageEngine`, `verifyEngine`, `placeEngine`, `switchEngines`/`unswitchEngines`,
   `readEnginesRecord`/`writeEnginesRecord`. Wire them into `run`, `updateApp`, `checkSpace`, `syncOnly`→`engineOnly`.
3. `UpdateResult.Engines`, `lastOf`, `status.go`.
4. The bootstrap's `alignEngines` in `switchTo`.
5. The launcher's `sandbox-check` with engines; the bootstrap reads `engineError`.
6. `ops.ts` row, the Sentry line, `prune.ts` keep rule, `shared/src/api/system.ts`, i18n.
7. Docs: INSTALL-LINUX.en/ko "Upgrade and rollback" and "Kept versions"; `docs/decisions/20261203-engines-follow-the-kit.md`;
   the engine-bump line in docs/REPOSITORY-RULES.md; `changes/engine-update-on-app-update.md`.
8. Security review (root update code) before the batch.

## Decisions

- New `docs/decisions/20261203-engines-follow-the-kit.md`. It records:
  - engines follow the kit on every Linux update;
  - an engine failure never blocks the app update or switches;
  - an engine installed from a file is left alone on a self-install;
  - `engine_update` is `warn`, never `fail`;
  - the bootstrap moves the engine links with the version.

## Risks

- **Root writing into the server account's folder while the server runs.** Steps 4–5 must use held folder fds with
  `O_NOFOLLOW` and `renameat`, not paths. (`copyTree` for `app/versions` today uses paths. That is not changed here,
  but it is noted for the review.)
- **Download size and time:** about 400 MB for Claude Code and 110 MB for Codex. The hosting service gives `update`
  1800 s and waits 600 s for answers. Staging runs before the wait, so it does not eat the quiet moment. A slow
  download fails the engine step, not the update.
- **Rolling back a broken engine needs the launcher's engine run (E).** Without it, a new engine that cannot start
  stays until someone sees failed answers. Failed turns do reach Sentry on hosted servers (`reportTurnEnd`).
- **An old app with a newer engine** (manual Go back later): see open question 3.
- **A self-install's own engine:** never replaced (`source: file`). The adoption rule for old installs must not take a
  hand-installed Claude for a pinned one: the binary's sha256 must equal a lock's.
- **Codex from the hosting service's cache** may never have worked (above). Fix it in both the installer and Go, or
  match the real layout.
- No migration. No change to `tenant-commands.ts`.

## Tests

- Go, `native/cmd/mycel-ctl/engines_test.go` (fake engine from `tests/install/linux/fake-engine`, a local https feed
  from `httptest`):
  - same pin → no-op, no download;
  - Codex uses the record, not the archive's sha;
  - bad sha256, bad size, wrong ELF arch, Codex member missing or a link, or a path in the name → `failed`, nothing
    switched;
  - `--version` mismatch → hosted failed, self kept;
  - `source: file` → skipped;
  - adoption of an install without a record;
  - a link planted at `app/engines/<n>` or `<sha12>` → refused, nothing written outside;
  - `switch` command fails → links back;
  - roll-back seen → links back and recorded;
  - catch-up when already at the version;
  - retry hold;
  - `checkSpace` counts engines;
  - no secrets in `update-last.json`, `engines.json` or stdout.
- `update_test.go`: an app update with a pin change switches the engines right before `switch` and only after
  `waitForTurns`; a deferred run switches nothing.
- `mycel-bootstrap`: `rollback_test.go` (roll-back flips engines to `from`; going forward (exit 75) flips them to
  `to`; a missing folder leaves the link and says so) and `enginecheck_test.go` (`engineError` rolls back).
- `mycel-launcher`: the engine check runs `--version` per allowed engine; a failing engine gives `ok:false`.
- TS:
  - `tests/unit/g-bundle-linux.test.ts`: root copies are identical.
  - `tests/unit/publish-server.test.ts`: a pin change sets `needsRoot`.
  - `tests/unit/g-prune.test.ts`: keeps `switch.from`.
  - `tests/unit/g-update-skip-reason.test.ts` / ops: the `engine_update` row: ok, warn, never fail.
  - `hosted-error-reports.test.ts`: the one Sentry line, without versions or paths.
- Install test (`tests/install/g-linux-install.ts`): install with lock A, `mycel-ctl update --bundle` to a kit with
  lock B → engines switched; a kit whose new version fails health → app and engines back to A; a bad engine
  (the fake engine exits 1 on `--version`) → engine check rolls back.
- `bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, `go test ./native/...`.

## Open questions for the owner

1. An engine installed from a file (`--engine claude=FILE`) on a self-install: keep it, or replace it with the pin?
   Recommendation: keep it, and say so in status (the person chose that build).
2. Send app update failures and roll-backs to Sentry too (same one-line hook, hosted only)? Recommendation: yes, in
   the same PR; today they reach no alert.
3. A manual Admin › Roll back days later: should it put the older engine back too? Recommendation: yes, while its
   folder is kept (prune keeps it, D). Otherwise keep the newer engine and show a warning.
4. The hosting service's engine cache: what does it store for Codex (the archive or the program, under which
   sha12)? Recommendation: check ax-hostd before step 2, and fix `from_cache` in the installer to match.

## Result

Filled in at the end.
