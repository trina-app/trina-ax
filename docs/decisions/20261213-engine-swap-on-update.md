# The AI engines follow the pins of the app that runs; a failed engine never blocks an update

- Date: 2026-12-13
- Status: accepted
- Supersedes: none
- Branch: feat/engine-swap-on-update (plan: [20261213-1502-engine-swap-on-update.md](../AGENTS/plan/20261213-1502-engine-swap-on-update.md),
  part 2 of [20261201-0615-engine-auto-follow.md](../AGENTS/plan/20261201-0615-engine-auto-follow.md))

- **Ask:** a merged and released engine pin must reach the Linux servers that update by themselves. On 2026-12-13 the
  team server and a customer server (automatic updates on) both ran Claude Code 2.1.305 from late October while their
  app's `engines.lock.json` pinned 2.1.333, and every server ran Codex 0.163.0 against a 0.175.0 pin: only
  `install-linux.sh --engine` ever replaced an engine.
- **Rule:**
  - **The engines follow the pins of the app.** For every engine `root/install.json` names, `mycel-ctl update` (root)
    brings the version's pinned program into `app/engines/<name>/<sha12>/` while the server still runs, and flips
    `current` right before the app's switch. At the end of every run the engines are brought to the pins of the version
    `app/current` names (read once from that server-owned folder and checked against its signed manifest). So a roll-back
    puts the previous engine back (its folder is kept), a server whose app updated itself catches up, and a failed fetch
    is tried again.
  - **One fetch and check, shared with the installer.** `scripts/linux/engines.sh` (installed as `root/engines.sh`, in
    every bundle) is the installer's own code: the host's read-only cache `/var/cache/mycel-engines` first, else the
    lock's https address (`^https://[A-Za-z0-9./_+%-]+$`, curl https-only also on redirects), SHA-256 and size against
    the signed lock (`curl --max-filesize`; a size of 0 is refused), Codex's archive member (never read as an option:
    `tar -- member`, no leading `-`), an ELF of this processor, and `--version` as the engine account in bwrap with no
    network. `install-linux.sh` sources it; `mycel-ctl` runs it from the verified bundle (or root's copy), checks
    SHA-256 and size again in Go, and places the file itself. A pin that failed is not fetched twice in one run.
  - **Codex pins two hashes.** Its `sha256`/`size` are the release archive's (GitHub's digest); the program inside has
    other bytes, and every install names its folder after the program. So the lock also carries the program's own
    `memberSha256`/`memberSize` (written by `lock-engines.ts` from the real archive, required by `engine-follow.ts
    verify-lock` and by `mycel-ctl`). `engines.sh` checks the archive against `sha256`, then the unpacked program
    against `memberSha256`; the host's cache is `codex/<memberSha256[:12]>/codex`, checked against `memberSha256`. The
    folder name, the in-place and reuse checks, Go's check after the fetch, status and prune all use the program's hash.
    A lock made before these fields (an older version's, after a roll-back to it) pins no Codex: Codex stays as it is.
  - **Placement.** The same owner and modes as the installer (server account, engine group; folder 750, program 750,
    Codex's `model_catalog.json` 640; there are no ACLs on engine folders). Root opens every step under the base without
    following a link (`app/engines` is the server account's) and writes there only by renames of files it made in its
    own `.install-tmp`; `current` is replaced by a rename of a new link, never missing. A new folder comes in under a
    fixed staging name (`.stage-<sha12>`, root's own, which prune.ts never removes; a run that finds it there with the
    pin's hash uses it again, so a swap that waits is fetched once; staged folders of other pins are put aside, so at
    most one stays per engine; #1476's `.prune-<sha12>` is claimed by a rename before it is read, because prune removes
    its TRASH folders in place), is version-checked there, and only then gets its `<sha12>` name, so a refused
    program never takes a pin's name and the folder `current` names is never moved away (when that folder is the pin's
    name but its program is damaged, the two are exchanged in one rename, with the app's switch or at a quiet moment
    like any flip; when `current` names a missing folder, the new one simply takes that name). Status counts the pin as
    in place only when `current/<name>` is a regular file (`broken` otherwise; not hashed). The new link gets the
    installer's owner through an `O_PATH` descriptor of the checked link, never by name.
  - **Version.** The program must say the pinned version: a hosted tenant refuses another one (check `engine_pin` fail),
    a self-install keeps its engine and says so (warn). The installer still warns and installs for an `--engine NAME=FILE`
    an administrator gives by hand.
  - **When.** A flip with the app's switch is in its quiet moment; a flip when the run restarts nothing waits for no
    turn and no server maintenance (else it is staged and switched at the next check). The update timer treats an engine
    catch-up as root's work like a pending package sync: only inside the update window, without a release to install.
  - **A failure never blocks the app update.** A download, hash, placement or version failure leaves the server on the
    engine it had; the app still updates. Why: an app runs on an older engine (the field showed weeks of it) while a
    blocked update keeps every other fix away, and no app so far needs a newer engine. The failure is recorded in
    `root/engines.json`, shown by `mycel-ctl status` (`engine <name>: NOT THE PIN …`, the detailed JSON's `engines`) and
    in `TenantStatus` as the check `engine_pin` (ok, warn, fail), and tried again: by the timer after an hour, by
    `sudo mycel-ctl update` or the control plane's next update at once. If an app ever needs a newer engine, the lock gets
    a field for it and the update refuses that release; not built now.
  - **A roll-back after `mycel-ctl` exits.** The bootstrap may roll `app/current` back on its own after the run (its
    health check fails later). The new engine then stays `current` until the next timer run inside the update window
    (hosted: the next update command), which brings the engines to the old version's pins (their folder was kept). The
    engines are pinned to tested versions both ways, so the old app runs with the newer engine meanwhile.
  - **The app's own updater cannot swap an engine** (it runs as the server account and must not download a program the
    sandbox runs). An engine-only release stays app-only (`publish-server.ts` unchanged); the timer's next check in the
    window installs the engine, and status shows the mismatch until then. Hosted tenants have no timer: the control
    plane's next `mycel-ctl update` does it.
  - **Kept folders.** The server's prune (`server/src/system/prune.ts`) keeps an engine folder the `engines.lock.json` of
    a kept version (current, running, state's current and previous, available) pins; the others go a day after
    `current` moved, as before.
- **Left out:** the office Mac (part 3 of the earlier plan, the owner's choice), Docker (the entrypoint runs the installer
  with `--engine`), a line in Admin › System (root's status is the source; a line in the app can follow), changing what
  counts as a root release.
- **Transition:** the first release with this code is installed by the old `mycel-ctl`, which does not touch engines;
  the new `mycel-ctl` it put in place catches up at the next check in the window (hosted: the next update command).
- **Tests:** `native/cmd/mycel-ctl/engines_test.go` (same SHA no-op; new pin staged and flipped with the switch, Codex's
  catalog; a failed fetch does not block the app and status warns; roll-back puts the previous back; a failed switch
  flips back; version mismatch self and hosted; catch-up of an app that updated itself, waiting while answers run; a
  changed lock of the running version is not acted on; no link followed; a damaged `current` exchanged; the real
  `engines.sh` with the hosted cache and with a Codex archive and member; bad pins refused, Codex's two hashes),
  `tests/unit/g-prune.test.ts`, `g-scripts`, `system-packages`, `g-bundle-linux`.
- **Version impact:** patch: installed Linux servers get the kit's pinned engines with an app update; nothing to do,
  nothing removed.
