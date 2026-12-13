# Engine staging: root claims its staged folder under a name prune never removes

- Date (UTC): 2026-12-13 17:26
- Branch: `fix/engine-stage-claim`
- Status: done (PR open)
- Where: native/cmd/mycel-ctl (engines.go). Why: a race between prune.ts and `mycel-ctl update` found in the review of #1476.
- Version impact: patch: a fix in how `mycel-ctl update` reuses a staged engine; nothing new to do, nothing removed.

## Goal

Since #1476, a fetched engine waits under `.prune-<sha12>` (prune.ts's TRASH pattern) and a later run reuses it.
prune.ts removes TRASH folders in place by path. If prune's last check runs before root's touch, it can unlink the
program after root hashed it, and root then promotes an empty folder to `<sha12>` and into `current`.

## Scope

- In: `native/cmd/mycel-ctl/engines.go`, its tests, one sentence in `docs/decisions/20261213-engine-swap-on-update.md`.
- Out: prune.ts (unchanged: it lists `.stage-<sha12>` as "not an engine folder" and never removes it, see its engine
  loop), the installer.

## Steps

1. Staged engines live under `.stage-<sha12>`. Root claims a `.prune-<sha12>` from an earlier version of this code by
   renaming it to `.stage-<sha12>` first, then hashes it (no link followed); only a folder whose program is the pin
   after the claim is used. The touch for prune goes away.
2. `.stage-*` never piles up: at the start of each engine's staging, every `.stage-*` that is not this pin's is renamed
   aside (`.prune-<hex>`, prune removes it a day later); a `.stage-<sha12>` whose program is not the pin is renamed
   aside too; an engine in place puts its own `.stage-` aside; after an exchange the damaged folder (now under the
   stage name) is renamed aside.
3. Tests: the interleaving (prune empties the folder after the claim's rename would have been too late: the claimed
   folder's program is gone, so it is not promoted and the engine is fetched); `.stage-` of an old pin is put aside;
   the existing reuse test (busy runs fetch once) stays.

## Decisions

- Root's own name rather than a prune change: prune keeps deleting trash in place (it is trash by then), and no prune
  rule can see whether root is reading a folder at the same moment.

## Risks

- A `.prune-<sha12>` that prune is removing while root renames it: root's rename either fails (prune moved or removed it
  first: fetched again) or wins, and the hash after the claim catches a half-removed folder.

## Tests

`run-go.sh -run Engine` in the Linux container with zstd, the full `./...`; bun `g-prune`; typecheck; check:prepush.

## Result

Built as planned. `stagedName` is `.stage-<sha12>`; `claimStaged` renames an old `.prune-<sha12>` to it
(RENAME_NOREPLACE) and only then hashes it, putting aside one whose program is not the pin; `tidyStaged` puts aside the
staged folders of other pins (and the pin's own once it is in place); `swapEngine` puts the damaged folder aside after
the exchange. The touch is gone. prune.ts is unchanged (a g-prune test pins that it leaves `.stage-<sha12>`). Tests:
`TestEngineStagedClaimBeforePrune` (prune removes by the old path after the claim: nothing lost, no second fetch),
`TestEngineStagedEmptiedByPruneIsNotPromoted`, `TestEngineStagedFoldersAreTidied`.
