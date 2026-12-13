# Desktop HWP e2e: Download is in the file panel's ⋯

- Date (UTC): 2026-12-13 02:26
- Branch: `fix/desktop-hwp-e2e-download-menu`
- Status: done
- Where: `desktop/e2e/hwp.spec.ts` (test only)
- Version impact: none (test only)

## Goal

#1419 moved the file preview's Download into its ⋯ menu. `web/test/e2e/hwp.spec.ts` was updated, the desktop copy
was not, so "HWP pages render in Electron and the original downloads unchanged" timed out on its Download click
(found on the 0.50.0 main PR #1439, Desktop e2e (macOS), twice in a row).

## Scope

In: the desktop spec opens `file-panel-more` and clicks the **Download** menu item, as the web spec does.
Out: everything else.

## Tests

`bun run build:web && bun run prepare:hwp`, then `cd desktop && bun run test:e2e -- e2e/hwp.spec.ts` on this Mac: passes.

## Result

Done as planned. The same commit is on `release/0.50.0-main` (#1439).
