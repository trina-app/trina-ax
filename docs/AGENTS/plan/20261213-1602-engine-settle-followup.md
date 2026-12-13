# Engine swap follow-up: a dangling current, the link's owner without a race, the damaged-current exchange at a quiet moment

- Date (UTC): 2026-12-13 16:02
- Branch: `fix/engine-settle-followup`
- Status: done (PR open)
- Where: native/cmd/mycel-ctl (engines.go). Why: follow-up of the security review of #1475 (engine swap on update).
- Version impact: patch: fixes in how `mycel-ctl update` places an engine; nothing new to do, nothing removed.

## Goal

Three review findings on #1475 (`docs/decisions/20261213-engine-swap-on-update.md`):
1. `settleEngine`, `sha12 == cur`: when `current` names a `<sha12>` folder that does not exist, RENAME_EXCHANGE fails
   with ENOENT on every run. A plain rename of the staged folder to `<sha12>` is the fix (nothing runs from a missing
   folder).
2. `flipEngine`: the check after `Fchownat` does not stop a chown landing on something swapped in under the link's
   name. Open the new link with `O_PATH|O_NOFOLLOW`, fstat it (a symlink, its target `<sha12>`), chown through that fd
   (`AT_EMPTY_PATH`), then rename it over `current`.
3. The exchange of a damaged `current` folder happens at staging time, while answers may run. It must happen where the
   other flips happen: with the app's switch, or at a quiet moment (no turn, no server maintenance).

## Scope

- In: `native/cmd/mycel-ctl/engines.go`, its tests, one sentence in the placement paragraph of
  `docs/decisions/20261213-engine-swap-on-update.md`.
- Out: the installer, prune.ts (neither reads the link's owner: prune reads its mtime and target, the launcher
  resolves it), the office Mac.

## Steps

1. `settleEngine` returns whether the exchange must wait: `sha12 == cur` and the folder exists -> the stage carries the
   staged name (`swap`); `sha12 == cur` and missing -> a plain rename now; otherwise as before.
2. `flipEngines`: a stage with `swap` exchanges the two folders (and falls back to a plain rename on ENOENT); others flip
   the link as before. Same notes and records.
3. `flipEngine`: O_PATH link, Fstat, Readlinkat(fd, ""), Fchownat(fd, "", AT_EMPTY_PATH), rename.
4. Tests: a dangling `current` is repaired; a damaged `current` is not exchanged while answers run (staged, waiting)
   and is exchanged at the next quiet run; the existing tests stay green.

## Decisions

- Keep the link's owner (the installer's `chown -h`), done through an O_PATH fd, rather than drop it: nothing needs it,
  but the installer and an update then leave the same state.

## Risks

- `AT_EMPTY_PATH` on an O_PATH fd of a symlink needs Linux 2.6.39+ (every supported system).

## Tests

`run-go.sh -run Engine` in the Linux container with zstd, the full `./...`; bun `g-prune`, `g-scripts`,
`system-packages`, `g-bundle-linux`, `engine-follow`; typecheck; check:prepush.

## Result

Built as planned. `settleEngine` reports an exchange that must wait; the stage carries the staged folder (`swap`) and
`flipEngines` exchanges it (`swapEngine`, a plain rename if the damaged folder is gone by then); a roll-back of the
switch leaves a swap alone (the pin is in place, nothing to go back to). A dangling `current` is repaired at once and
counts as in place (no "waiting" record). New tests: `TestEngineDanglingCurrentIsRepaired`,
`TestEngineDamagedCurrentWaitsForQuiet`, `TestFlipEngineOwnsTheLink`.

Review of #1476: a swap waiting for a quiet moment was fetched again at every run. A fetched engine now waits under
the fixed name `.prune-<sha12>`; a later run checks its hash (no link followed), uses it again and touches it (ctime,
prune.ts's age rule), so it is fetched once (`TestEngineDamagedCurrentWaitsForQuiet`: three busy runs, one fetch).
Status: `current/<name>` must be a regular file to count as in place (`broken`, warn).
