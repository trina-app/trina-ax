# Linux servers install the kit's pinned AI engines on every update

- Date: 2026-12-03
- Status: accepted
- Supersedes: none
- Branch: feat/engine-update-on-app-update (the owner, 2026-12-02; independent review and owner answers 2026-12-03;
  plan [20261202-2333-engine-update-on-app-update.md](../AGENTS/plan/20261202-2333-engine-update-on-app-update.md))

- **Ask:** a merged engine pin reached only new installs and Docker images, never a Linux server that updates itself.
- **Rule:**
  - Every `mycel-ctl update` installs the engine versions `root/engines.lock.json` pins (root's copy of the kit's
    lock; root never reads `app/` for it). A pin change is a root change, so the update timer takes such a release
    (`needsRoot`/`rootSince`), and the server's own updater leaves it to root.
  - Order per engine: official https address only (`downloads.claude.ai`, `github.com/openai/codex/releases/`) or the
    host's read-only cache → sha256 + size + ELF of this arch in `.install-tmp` → owned by the server account (group:
    the engine account's) and 0750 while still there → `renameat` into `app/engines/<n>/<sha12>/` through held folder
    fds (`O_NOFOLLOW`) → `--version` as the engine account in bwrap without network must say the pin → switch.
  - The switch happens at the app's quiet moment, right before the app's switch; the record (`root/engines.json`
    `switch`, with `done`/`result`) is written first; the placed file is hashed again right before `current` moves
    (placed again when a prune took it). The launcher restarts a second time only when an engine's `PT_INTERP`
    changed.
  - An engine failure never blocks the app update and never switches anything. The timer retries the pin after 20 h;
    `sudo mycel-ctl update` at once.
  - The launcher's `sandbox-check` starts every engine with `--version` beside the bridge (in parallel). The bootstrap
    rolls a version back only for an engine root switched for that version; any other engine failure is a warning.
  - The bootstrap points `app/engines/<n>/current` where the version it starts belongs: `to` for the switch's version,
    `from` for an older one while its folder is kept (prune keeps the last switch's folders while `state.json` has a
    `previous`), else the newer engine stays and Admin › System warns.
  - A run with nothing for root to install catches the engines up when the app runs the root files' version or a newer
    one (never an older one: that is a roll-back), then asks the launcher's engine check (asked again for 30 s while
    it does not answer); a switched engine that fails it, or that it did not start, goes back at once (only a failure
    holds the pin for 20 h). A verified download that waited for its switch is kept in `.install-tmp/engine-downloads`
    and not fetched again.
  - An unfinished switch at the start of the next run: an app older than its version, or rolled back from it, puts the
    engines back to `from` (no hold); an app at it or newer keeps them (an unchecked catch-up is checked first).
  - An engine installed from the person's own file (`--engine X=FILE`) on a self-install stays and is said so.
    Adoption of an install from before the record: the program's sha256 equals a lock's → follows the pin, else the
    person's own (hosted: always the pin).
  - The host cache holds the lock's download as published (`<n>/<lockSha12>/<the URL's file name>`; Codex: the
    archive). Neither trina-cloud nor ax-hostd writes the cache today (checked 2026-12-03), so this defines it.
  - `engine_update` (Admin › System "AI engine update", the hosting service's checks) is `warn` at most, never `fail`:
    `fail` makes the hosting service roll updates back, and the app works with the engines it has.
  - App update failures and roll-backs, and engine update failures, go to error reports where they are on, once each,
    fixed text and codes only (owner 2026-12-03).
  - An engine pin bump keeps app N−1 working with pin N and app N with pin N−1 (docs/REPOSITORY-RULES.md).
- **Why:** engines are pinned because the lockdown tests ran with them; a server left on old engines drifts from what
  was tested, and one that switches to an engine nobody checked can break every answer. Checks before the switch and
  the bootstrap's check after it keep both from happening, and the app never waits on an engine.
- **Left out:** the office Mac and dev (part 3), Docker (its entrypoint already installs the image's pins), an
  engine-only release channel, any change to the hosting service beyond reading the new check id.
- **Tests:** `native/cmd/mycel-ctl/engines_test.go`, `native/cmd/mycel-bootstrap/engines_test.go`,
  `native/cmd/mycel-launcher/enginecheck_linux_test.go` (engines), `tests/unit/{engine-update-diagnostic,
  update-error-reports,install-linux-engines,g-prune,g-bundle-linux,publish-server}.test.ts`.
- **Version impact:** minor (installed Linux servers change their engines by themselves; a new Admin › System row).
