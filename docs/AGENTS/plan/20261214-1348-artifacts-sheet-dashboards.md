# Dashboard artifacts read their numbers from a sheet in Drive

- Date (UTC): 2026-12-14 13:48
- Branch: `feat/artifacts-sheet-dashboards`
- Status: done
- Where: server/src/artifacts (C), server/src/files (the office worker's new mode), shared/src/api/artifact-docs.ts,
  web/src/pages/ArtifactView.tsx, web/src/i18n. Why: phase 2 of docs/design/artifacts.md (§11 phase 2 table, "Dashboard
  data from a Drive sheet (read with the viewer's rights, refresh on open)").
- Version impact: minor. A new feature (bound dashboards, an optional `data` field on the pages answer and an optional
  `refresh` query); nothing old changes shape.

## Goal

A dashboard (B1, B2) holds its numbers in its content, typed by the AI. People keep the numbers in a spreadsheet. With
this change a dashboard's KPI tiles, charts and tables can be bound to a range of an .xlsx, .csv or .tsv file in the
team drive: whoever opens the dashboard sees the sheet's values as they are now, read with their own file rights, with
a line "Updated <time> from <file>" and a Refresh button. Someone who cannot open the sheet sees the values saved with
the version and a quiet note, never the file's name.

## Scope

In:
1. Content: a dashboard tile may carry `bind: { slot, file, sheet?, range }` (A1 range or a defined name). Limits: 20
   bindings a dashboard, 10,000 cells a binding, 16 MiB a file, 10 s a read. The server adds `link`, the file's
   `file_shares` id: the pin (it follows moves, takes in-app updates, and goes dead when another file takes the path).
2. Reading: a new office worker mode `sheet-range` (isolated child process, SheetJS on the zip-checked bytes, cached
   values only, formulas never calculated). Cells map to a table (header row + rows), a chart (first column labels,
   other columns series) or a number (one cell, or two: value and change).
3. Saving (create, edit, restore, an edit session, Make a copy): the server reads every binding as the person saving
   and writes the values into the slots, so each version keeps the numbers it was made with (exports, thumbnails and
   history stay reproducible). A binding the saver cannot read is a problem, except one kept unchanged from the
   version before (as kept pictures). Make a copy drops bindings the copier cannot read.
4. Opening: the newest version of a bound dashboard is drawn with fresh values per viewer (folder rules as the viewer,
   never the artifact's keeper, never a grant); the pages answer says `data` (read time, the files read, how many
   bindings kept their saved values, files replaced). `?refresh=1` reads again (30 a minute a person). Older versions
   show their saved values.
5. The AI: `artifact_doc` takes `bind` on dashboard tiles; description and the templates listing say how.
6. Edit sessions mask a binding's path the editor cannot read; team template samples drop bindings.
7. Web: the line, the Refresh button and the note above the dashboard; five app languages (+ English).

Out: Google Sheets (only a per-person AI connector exists, no Drive file the file service reads; a follow-up), Excel
tables by name (SheetJS reads defined names only), reading a sheet shared to the viewer by a grant (folder rules only).

## Steps

1. Plan (this file), decision, changes file.
2. `server/src/files/sheet-range.ts` worker mode + registration; `server/src/artifacts/sheet-bind.ts` (schema, mapping,
   reads, cache, fill at save, fresh at open).
3. model.ts / validate.ts: `bind` in the dashboard shape and checks; tool.ts, http.ts, team-templates.ts wiring.
4. Contract (`data`, `refresh`), route, `bun run docs:api`.
5. Web viewer line + i18n.
6. Tests: unit (mapping, limits, formulas, swapped file, no-access, share link), security (alice-only canary sheet),
   AI scenarios (next CHT ids).
7. Screenshots with the web mock server.

## Decisions

- New: [docs/decisions/20261214-artifacts-sheet-dashboards.md](../../decisions/20261214-artifacts-sheet-dashboards.md).

## Risks

- No migration (the pin is a `file_shares` row, like the artifact's own access request makes one).
- Security: fresh values only with the viewer's own folder rules; no name or path to someone who cannot read the
  sheet; untrusted spreadsheet bytes only in the isolated worker.
- Five languages for the new strings; phone width for the line.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, the artifacts unit tests,
the new security test, the matrix route coverage.

## Result

Built as planned: `bind` on dashboard tiles (model.ts, validate.ts), the office worker's `sheet-range` mode
(files/sheet-range.ts, files/a1.ts), artifacts/sheet-bind.ts (fill at save, fresh at open, cache, masking), the pages
route's `data` and `refresh=1`, the viewer's line (ArtifactView.tsx, six languages), the tool description, CHT-32 and
CHT-33, unit, security and e2e tests. No migration. Differences: no new route (the pages route takes `refresh`), so the
matrix keeps its getArtifactDocPages case and the new security test covers the bound sheet; the AI cases map to the
existing feature `chat.artifact-docs`. A guest never gets fresh values (a link never opens for a guest). PR: see the
branch's pull request.

Security review (before merge): fixed. B1 saved values never widen the sheet's audience: sheet-bind.ts hideNarrower
keeps them only where every reader of the dashboard (folder rules, folder shares, the dashboard's own share) reads
the sheet, at every save and again on every page, export, copy, comment anchor and AI read; otherwise stand-ins (the
tile's own words, a dash per value), with `data.hidden` and a new viewer note. H1 team template samples blank bound
slots to stand-ins. H2 the shape and counts are checked before any read; the size before the pin; files are read one
by one inside the office worker's slot, straight into its request; one read per file shared by viewers; 60
cache-missing reads a minute a person. M1 no reader or AI sees a binding's link; the normal `read` masks sheets the
reader cannot open (`.artifact-hidden/sheet-<n>.xlsx`, kept by index); the raw file's path and pin stated in the
decision. M2 the pin is made after the read and size checks; rows without grants count nowhere (stated). L1 multi-area,
external and formula names are refused without naming what they refer to. L2 the viewer's right is checked before the
link is opened. L3 fresh values go through the schema, the fitter and the template's layout, tile by tile.

Second review (before merge): fixed. Blocker: an AI edit (plain and in an edit session) and a restore apply their
patch to the content as the dashboard's readers may see it now (tool.ts patchBase: hideNarrower's stand-ins), never
the raw file, so removing a tile's `bind` or moving a bound slot's cells into an unbound tile moves a stand-in; security
tests 8a/8b (after a move to shared/, and in an edit session through a later "Can edit" share; each fails without the
fix) and 8c (restore). Medium: a paused folder share counts as the dashboard's readers but never the sheet's
(readerCheck `unpaused`, embedNarrowerFor's file side); saves read through the identity cache on their own budget
(BIND_SAVE_READS_PER_MINUTE, 60); the sheet's own share's people count as its readers, and a live, unpaused folder
share above the sheet lets its people open it (mayOpen, FileShares.openPinned through FolderShares.openChild).
Low: comment block labels come from the stand-ins (sheet-bind.ts standInAll: a KPI written value first was labelled
by the sheet's number); the raw file after the sheet becomes narrower is stated in the decision; a copy that drops a
binding keeps a stand-in (dropBind). Nits: an older version's placeholders carry no index (an edit refuses them); the
shared read has its own 10 s limit and one viewer's abort stops only that viewer; security tests 2b and 5 have 60 s
timeouts. Unit tests for each.

## Final review fixes (2026-12-15)

- Blocker: a trashed, dead or purged sheet pin is never checked against the path of the last save (trashed: its last
  path and the saved one, rules only; dead or purged: stand-ins). Security test 10.
- L1: maskBindings names the sheet's current path. Security test 11.
- L2: readAll stops reading once its time limit has passed. Unit test.
- L3: share-based sheet readers count only while the pin is intact (read-only pinCheck) and a folder share would open
  that very file. Unit test (a hard-linked sheet).
- Nit: a kept binding that cannot be read keeps the newest version's values. Unit test.
