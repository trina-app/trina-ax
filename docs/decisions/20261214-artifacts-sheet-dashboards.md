# Dashboards read their numbers from a sheet in Drive, with each viewer's own rights

- Date: 2026-12-14
- Status: accepted
- Supersedes: none (phase 2 of [docs/design/artifacts.md](../design/artifacts.md), "Dashboard data from a Drive sheet
  (read with the viewer's rights, refresh on open)"; §3.3 "data inline (phase 1)")
- Branch: feat/artifacts-sheet-dashboards (plan
  [20261214-1348-artifacts-sheet-dashboards](../AGENTS/plan/20261214-1348-artifacts-sheet-dashboards.md))

- **Ask:** a dashboard's KPI tiles, charts and tables can come from a spreadsheet in Drive. Whoever opens it sees the
  sheet's values now, read with their own file rights; a line says "Updated <time> from <file>" and Refresh reads again.
  The saved version keeps the values it was made with, never where they would reach someone who cannot open the sheet.
- **Rule, the binding:** a dashboard tile may carry `bind: { slot?, file, sheet?, range }`: the tile's number, chart or
  table slot (or the one it names) takes the cells of `range` (A1 notation, or a defined name of the workbook) on
  `sheet` (default the first) of an .xlsx, .xls, .ods, .csv or .tsv file. Limits: 20 bound tiles a dashboard, 10,000
  cells a range (real cells: a range is cut to where the sheet ends), 10 MB a file, 10 s for all the reads of one open
  or save. A table shows the header row and the first rows that fit its slot, a chart the last points that fit
  (a series over time grows at its end), a KPI one cell (or two: the value and its change).
- **Rule, formulas:** only a cell's cached value is read; nothing is ever calculated. A formula with no cached value
  (a workbook written by a script and never opened in a spreadsheet app) is an empty cell. A CSV "=SUM(…)" is text.
  The bytes are read only in the office worker (isolated child process, zip checked first), never in the server.
- **Rule, saving:** every save (the AI's create and edit, an edit session, a restore, Make a copy) first checks the
  content's shape and counts (24 tiles, 20 bindings, the binding's form); content they refuse never makes the server
  read a file. Then it reads each binding as the person saving and writes the values into the slot, so exports and the
  history draw a version the same every time. A new or changed binding must be a file of at most 10 MB the saver can
  read (else a problem, nothing saved). A binding kept as it was (the same file, sheet, range and slot as in the newest
  version, or the placeholder an edit session shows for it) keeps its saved values when the saver cannot read it now,
  as a picture already in the artifact is kept. Make a copy leaves out the bindings the copier cannot open by the
  folder rules or that cannot be read now (failed, replaced): their slots become stand-ins, never values without a
  binding. An edit's patch, an edit session's and a restore apply to the content as the dashboard's readers may see it
  where it is now (the stand-ins below), never the raw file: a patch that removes a tile's `bind` or moves a bound
  slot's cells into another tile moves a stand-in. A binding kept as it was is read again for a saver who can open
  the sheet.
- **Rule, never wider than the sheet:** saved values are the sheet's data. A version keeps them only where everyone who
  reads the dashboard reads the sheet too. The dashboard's readers: its folder-rule readers, a folder share's people
  above it (a paused one too: more readers is the safe side) and the people of the dashboard's own share (the rule of
  pictures in thumbnails, team-files/embed.ts embedNarrowerFor, plus the dashboard's grantees). The sheet's readers are
  who may open it (as on opening, below): its folder-rule readers, a live, unpaused folder share's people above it (a
  paused share opens nothing) and the people of the sheet's own share while its owner still edits it. Where someone
  would read them who cannot open the sheet, the slot is a stand-in: the tile's own words (a KPI's label and unit, a
  chart's type and title, a table's caption) and a dash for every value (a chart's points 0). A KPI label the save took
  from the sheet's first cell (the slot had none) is the sheet's too: the binding is marked `labelFromSheet` and its
  stand-in label is a dash. The mark is the server's, like the pin: set at the save when the slot has no label (or a
  binding kept as it was keeps the label it had, or its stand-in's dash), never taken from what the AI or a person sent;
  only a restore and Make a copy, whose content is a saved version's own, keep the mark that version has. A label the
  AI or a person wrote stays in the stand-in. Who can open the sheet sees the label taken from it again on open; no
  reader (the AI included) sees the mark. This is decided at every
  save against the dashboard's place (a new one's once its place is known) and again on every page, export, copy,
  comment anchor and AI read against where the dashboard is now and who it is shared with now: a dashboard moved to a
  wider folder or shared later shows the stand-ins, in every version. A team template made from it always shows
  stand-ins for bound tiles (the whole team sees a sample), and so does a comment's block label (it is kept with the
  comment and outlives today's readers). The saver loses nothing: whoever can open the sheet sees it fresh on open.
  Thumbnails: dashboards have none.
- **Rule, the raw file:** the artifact's file keeps, per binding, the sheet's path, sheet, range and its pin (`link`).
  Who reads the raw file are its folder's readers (a share's people only ever reach the viewer, never the bytes:
  files/shares.ts artifactViewerOnly), so they may see the sheet's path even when they cannot open the sheet; its values
  never (the rule above, at every save). A version saved before the dashboard moved to a wider folder keeps what it
  saved in the file versions (the move is the mover's: the app's move confirm counts the folder's people as for any
  file); every surface of the app shows its stand-ins. Likewise when the SHEET becomes narrower (its share taken back, a
  folder rule changed, the sheet moved to a narrower folder): the raw file keeps the values saved before, every surface
  shows stand-ins, and the next save seals the file again. The pin opens nothing by itself (FileShares.open checks the
  reader every time).
- **Rule, the pin:** a binding is pinned to its file by the file's link row (`file_shares`, the same row Copy link
  and the artifact's access request make; no grants are added), made only after the saver's read check and the size
  check passed. A row with no grants counts nowhere (the "people with a link" counts, the folder save's and the move's
  confirms, the folder-share lists all count grants). That row follows the file's moves and every in-app update
  (upload, an edit, a restore of a file version), and goes dead when a different file takes the path outside the app
  (inode, size, times, then the content hash). A dead pin shows stand-ins (nobody is known to read it; see the final
  review below), and the next save of a binding kept as it was with a dead pin writes stand-ins into the version;
  someone who can read what is at the path now is told the file was replaced; binding it again (an edit that writes the binding again, rather than leaving
  it as it was) pins the new one. After an in-app rename or move of the sheet, or its restore from the trash, the row
  needs its hash checked again (pinCheck `unsure`), so until someone who opens the sheet opens the newest version
  (which re-checks and re-pins it) the sheet's readers count by the folder rules alone: a folder share's people see
  stand-ins on the surfaces that show saved values (an older version, a save, an export). It heals itself at that open.
  The link is the server's: one written into the content (by the AI or by hand) is
  never taken, and no reader or AI is ever shown one.
- **Rule, opening:** only the newest version is drawn fresh; older versions show their saved values (or stand-ins). Each
  binding is read as the viewer: first whether they may open the sheet themselves (the folder rules, a grant on the
  sheet's own share, or a live, unpaused folder share above the sheet; never the dashboard's share or the artifact's
  keeper; never a guest), and only then is the link opened (FileShares.openPinned: the share's own checks, or the folder
  share's FolderShares.openChild, for the very file the pin names; so a viewer who may not never makes the server hash
  the file or mark a pin dead). A viewer who cannot open the sheet, for whatever reason, sees the saved values or their
  stand-ins and a quiet note ("Data from a file you can't open isn't shown here", or "showing the values saved on
  <date>"): no file name, no path, no reason. Fresh values must fit the slot: its schema, the fitter and the template's
  layout (a cell too long for its box, a sheet grown past it): else that tile shows the saved value. `refresh=1` reads
  again even when the file has not changed: 30 a minute a person, after the read check.
- **Rule, reading and cache:** files are read one after another (the whole open or save within 10 s), inside the office
  worker's slot: a read waiting for a worker holds no bytes, and the bytes go straight into the worker's request. A
  file's ranges are kept in memory by the file's identity (link, device, inode, size, change times), at most 200 files,
  for opens and saves alike; viewers opening the same file at once share one read, which has its own 10 s limit (a
  viewer whose own time runs out stops waiting; the others still get it); a person's opens make at most 60 reads a
  minute that miss the cache (past that, the saved values with the "couldn't read" note), and their saves another 60 of
  their own (past that, a kept binding keeps its values, a new one is a problem). The access check runs for every viewer
  on every open; the cache only saves the read.
- **Rule, defined names:** a name must be one area on one sheet of the workbook ("Data!$A$1:$C$10"); several areas,
  another workbook or a formula are refused with the name alone, never what it refers to.
- **Rule, the AI:** `artifact_doc` describes `bind` (minimal text in the tool description). Every read (the normal
  `read` and an edit session) shows a sheet the reader can open as its path, sheet and range, any other as
  `.artifact-hidden/sheet-<n>.xlsx` (no sheet, no range), never the link, and the values as the rule above allows; a
  placeholder left as it was keeps its binding. An older version's placeholders are `.artifact-hidden/sheet.xlsx`, with
  no number (their bindings are not the newest version's, which the number names); an edit refuses them.
- **Google Sheets: left out.** The app has no Drive file for a Google Sheet that the file service reads: Google Sheets
  is only a per-person AI connector (docs/GOOGLE-APPS.md), with the person's own token, not a team file with folder
  rules. Binding to it would need its own reader with each viewer's Google sign-in; a follow-up if asked.
- **No migration.** The binding lives in the artifact's content; the pin is an existing `file_shares` row.

Final review (before merge): fixed. Blocker: a binding whose pin row is not live was checked against the path of the
last save, so a sheet saved in a wide folder, moved into a private one and then trashed (or its pin dead, or its row
purged) showed its saved values to a reader who cannot open it. Now (sheet-bind.ts sheetWhere, bindNarrower) a
trashed row is checked where it last was and where it was saved, the narrowest of both, by the folder rules alone (a
trashed file opens through no share); no row (purged, no link) or a dead pin: nobody is known to read it, stand-ins.
Security test 10 (trashed, dead, purged; pages, refresh, older version, copy, the AI read; each fails without the fix).
L1: the AI read and an edit session name a sheet where it is now (and only to a reader of that path), never the path of
the last save; security test 11. L2: once an open's or save's 10 s are over, no further file is read or counted
against the person's reads. L3: the sheet's own share's people and a folder share's count as its readers only while
its row is live and still its file by identity (FileShares.pinCheck: a regular, singly linked file, pinState `same`;
it hashes nothing and changes no row, since every viewer's page asks it) and the folder share would open that very file
(FolderShares.openChild as its owner, the same inode and device); a pin that needs its hash checked counts the folder
rules alone until someone who opens the sheet re-checks it; a missing, replaced or hard-linked file: stand-ins. Nit: a
binding kept as it was that cannot be read now keeps the newest version's values (the tile's own words as sent), never
what an edit put in the slot; a restore keeps its version's own values. Unit tests for L2, L3 and the nit.

Follow-up review: the folder share check above ran FolderShares.openChild as the folder's owner on every viewer's page,
export, AI read and save, and openChild pauses a share whose folder pin differs (audit, a notice to the owner; a
project folder ends it), while a transient error (EMFILE, EIO) reads as "differs": a busy page could pause someone's
share. Now (sheet-bind.ts folderReaders) the check only looks: no update, no pause, no audit, no notice, and any error
counts nobody (FolderShares.pinHolds). It also checks every live, unpaused folder share row above the sheet, not only
the nearest: a row counts its own people only while its folder is still the one shared (an outer folder swapped counts
nobody), and none counts unless the nearest one would open that very file (its owner, a place a receiver sees, a
regular singly linked file of the pin's inode and device, not a confidential artifact). Unit tests: a transient error
never pauses a share; a swapped outer folder does not count its people.
