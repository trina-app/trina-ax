# Dashboards read their numbers from a sheet in Drive, with each viewer's own rights

- Date: 2026-12-14
- Status: accepted
- Supersedes: none (phase 2 of [docs/design/artifacts.md](../design/artifacts.md), "Dashboard data from a Drive sheet
  (read with the viewer's rights, refresh on open)"; §3.3 "data inline (phase 1)")
- Branch: feat/artifacts-sheet-dashboards (plan [20261214-1348-artifacts-sheet-dashboards](../AGENTS/plan/20261214-1348-artifacts-sheet-dashboards.md))

- **Ask:** a dashboard's KPI tiles, charts and tables can come from a spreadsheet in Drive. Whoever opens it sees the
  sheet's values now, read with their own file rights; a line says "Updated <time> from <file>" and Refresh reads again.
  The saved version keeps the values it was made with.
- **Rule, the binding:** a dashboard tile may carry `bind: { slot?, file, sheet?, range }`: the tile's number, chart or
  table slot (or the one it names) takes the cells of `range` (A1 notation, or a defined name of the workbook) on
  `sheet` (default the first) of an .xlsx, .xls, .ods, .csv or .tsv file. Limits: 20 bound tiles a dashboard, 10,000
  cells a range (real cells: a range is cut to where the sheet ends), 10 MB a file, 10 s for all the reads of one open
  or save. A table shows the header row and the first rows that fit its slot, a chart the last points that fit
  (a series over time grows at its end), a KPI one cell (or two: the value and its change).
- **Rule, formulas:** only a cell's cached value is read; nothing is ever calculated. A formula with no cached value
  (a workbook written by a script and never opened in a spreadsheet app) is an empty cell. A CSV "=SUM(…)" is text.
  The bytes are read only in the office worker (isolated child process, zip checked first), never in the server.
- **Rule, saving:** every save (the AI's create and edit, an edit session, a restore, Make a copy) reads each binding as
  the person saving and writes the values into the slot, so exports, thumbnails and the history draw a version the
  same every time. A new or changed binding must be a file the saver can read (else a problem, nothing saved). A
  binding kept as it was keeps its saved values when the saver cannot read it now, as a picture already in the
  artifact is kept. Make a copy leaves out the bindings the copier cannot open (the values stay).
- **Rule, the pin:** a binding is pinned to its file by the file's link row (`file_shares`, the same row Copy link
  and the artifact's access request make; no grants are added). That row is the pin phase 1 uses for shared files: it
  follows the file's moves and every in-app update (upload, an edit, a restore of a file version), and goes dead when
  a different file takes the path outside the app (inode, size, times, then the content hash). A dead pin shows the
  saved values; someone who can read what is at the path now is told the file was replaced; binding it again (an edit
  that names the file) pins the new one. The link is the server's: one written into the content (by the AI or by
  hand) is dropped and the server pins the file the saver read. (Phase 1 pins artifact files by inode, device and
  birth time, re-pinned on the app's own saves; a sheet is saved by people and other tools, so the link row's
  re-pinning on every in-app write is the one that keeps working.)
- **Rule, opening:** only the newest version is drawn fresh; older versions show their saved values. Each binding is
  read through its link as the viewer (FileShares.open: the folder rules, or a grant on the sheet's own share; never
  the dashboard's share, a folder share or the artifact's keeper; never a guest). A viewer who cannot open the sheet,
  for whatever reason, sees the saved values and the note "Data from a file you can't open; showing the values saved
  on <date>": no file name, no path, no reason. The same for someone who reaches the dashboard by its share and for
  everyone the folder rules let read the dashboard but not the sheet, so a binding never widens the sheet's audience
  (the same rule as pictures through a grant: maskPictures / embedNarrowerFor; the saved values were checked at save
  time with the saver's rights, as pictures are). Values that no longer fit the slot show the saved ones too.
  `refresh=1` reads again even when the file has not changed: 30 a minute a person, after the read check.
- **Rule, cache:** a file's ranges are kept in memory by the file's identity (link, device, inode, size, change
  times), at most 200 files. The access check runs for every viewer on every open; the cache only saves the read.
- **Rule, the AI:** `artifact_doc` describes `bind` (minimal text in the tool description). An edit session shows a
  sheet the editor cannot open as `.artifact-hidden/sheet.xlsx` (no sheet, no range) and keeps it as it was when the
  AI leaves it; team template samples never carry a binding.
- **Google Sheets: left out.** The app has no Drive file for a Google Sheet that the file service reads: Google Sheets
  is only a per-person AI connector (docs/GOOGLE-APPS.md), with the person's own token, not a team file with folder
  rules. Binding to it would need its own reader with each viewer's Google sign-in; a follow-up if asked.
- **No migration.** The binding lives in the artifact's content; the pin is an existing `file_shares` row.
