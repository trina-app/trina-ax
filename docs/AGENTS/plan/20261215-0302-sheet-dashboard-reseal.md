# A sheet dashboard's file and history are sealed again when its audience may widen

- Date (UTC): 2026-12-15 03:02
- Branch: `feat/artifacts-sheet-dashboards-reseal` (on top of #1501, `feat/artifacts-sheet-dashboards`)
- Status: done
- Where: public repo, `server/src/artifacts/` (sheet-bind.ts, a hook in files/shares.ts) and the B1/B2 dashboard
  templates. Why: it closes a trade-off of the sheet-bound dashboards of #1501, which live there.
- Version impact: patch. It fixes how an unreleased feature keeps a sheet's values and how its page is drawn; no API
  or setting change. One additive migration (380, reader 1: the re-seal's tables and triggers).

## Goal

#1501 accepted one trade-off (its decision, "Rule, the raw file"): the `.tboard` file and its file history keep the
values saved at the last save. When the dashboard later moves into a wider folder, or it (or a folder above it) is
shared, people who can read the raw file or its history may see sheet values they could not open. Every app surface
already shows stand-ins there; the raw bytes did not. The owner wants that closed.

Three rough edges of the same page go with it: a hidden chart draws a 0–1 axis with a flat line; the dashboard page is
cut off at the bottom (desktop and phone); a stray line runs through a table row.

## Scope

In:
1. Re-seal: when a dashboard may have more readers (a move or rename, a trash restore, a file share or folder share
   made, widened or resumed, any share or access change), the server rewrites the current `.tboard` and every kept
   file version of it so a bound slot whose sheet someone who reads the dashboard cannot open holds its stand-in
   (hideNarrower). The version bytes are rewritten in place (same history rows, new hashes), so history stays.
2. A hidden chart: an empty chart box with "—", no axis or line (page and PDF).
3. The dashboard page scrolls to its end (desktop and phone).
4. The table seam on a row ("베이직 요금제").

Out: copies outside the server (a synced or downloaded copy made before the change), the trash's own copy of a
trashed dashboard (it is sealed when it comes back), a .tboard copied to another extension. (Conflict copies, Files
copies and uploads are in: the review of #1509 asked for them; the decision file lists what stays out and why.)

## Steps

1. sheet-bind.ts `resealDashboards`: live dashboards (all, or at or under a path), each kept version (file_versions
   of its path, plus the file) parsed, sealed with hideNarrower against where it is now (an error: every bound slot a
   stand-in), and rewritten only when the bytes change. The file is written in place without a new history row; the
   artifact rows (artifact_docs pin, artifact_doc_versions hashes) and file_versions hashes follow; a file event
   'update' re-pins the dashboard's own share. No share audit, no notice. Idempotent.
2. Triggers: a file event of a move or a trash restore (the path), and every share change (FileShares.changedSoon:
   grants added, rows moved or restored, folder shares, access changes). Debounced, after the change's step.
3. Unit tests: each trigger; the raw file and every history version hold no hidden value afterwards; idempotent; an
   error fails closed; values come back on the next open by someone who can read the sheet.
4. chart.ts: a stand-in chart draws a box with a dash. table seam and page clipping: find and fix in the board HTML.
5. Decision file (replaces #1501's raw-file trade-off), changes file, screenshots.

## Decisions

`docs/decisions/20261215-sheet-dashboard-reseal.md` (updates "Rule, the raw file" of
[20261214-artifacts-sheet-dashboards](../../decisions/20261214-artifacts-sheet-dashboards.md)).

## Risks

- Rewriting history bytes changes their hashes: artifact_doc_versions and file_versions are updated together in one
  transaction so a version still opens by its hash (a journal finishes a run that stopped in between).
- A save racing a run goes through; its write starts another run.
- Migration 380 (component C's next number on dev): two tables and triggers, additive, reader 1.

## Tests

`bun run typecheck`, `bun test tests/unit/artifacts-sheet-bind.test.ts` and the new reseal tests, the security tests of
#1501, `bun run check:prepush`, screenshots with the web mock (desktop, phone; fresh, no access).

## Result

Built as planned: `server/src/artifacts/sheet-reseal.ts` (in-place re-seal of the file and its kept versions, hashes
following in one transaction; triggers from `onFileEvent` and the new `files/shares.ts onSharesChanged`), the dashboard
share re-pinned through `FileShares.rewritten`. The clipped page and the table seam had one cause: rows taller than the
board's 16:9 grid ran past the page, and the footer's rule (y 988) ran through the table row under them. The board now
grows its page and puts the footer under the rows (static page and PDF). A hidden chart is an empty box with a dash.
Tests: `tests/unit/artifacts-sheet-reseal.test.ts` (12) and two in `tests/unit/artifacts-sheet-bind.test.ts`.

After the security review of #1509: durable triggers (migration 380) and a poll, pins checked before deciding, no
adopting of files replaced outside the app, a journal, `.tboard` files without an artifact row, the folder sync's
history ('sealed' purge items), retries with a closed fallback, scoped runs; the decision file lists each and what is
left out. Third review: a save seals its file and newest version only, path-scope runs keep a 50 ms budget and seal
a file's versions in slices, the extension in any letter case, a walk of the team folder at every start, copied
folders walked in their own step, tries and links kept in the database. `tests/unit/artifacts-sheet-reseal.test.ts`
now has 37 tests.
