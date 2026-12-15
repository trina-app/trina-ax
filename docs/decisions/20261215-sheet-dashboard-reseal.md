# A sheet dashboard's file and its history are sealed again when its audience may widen

- Date: 2026-12-15
- Status: accepted
- Supersedes: the trade-off in "Rule, the raw file" of
  [20261214-artifacts-sheet-dashboards](20261214-artifacts-sheet-dashboards.md) (a version saved before the dashboard
  moved to a wider folder, or before the sheet became narrower, kept its values in the file versions)
- Branch: feat/artifacts-sheet-dashboards-reseal (plan
  [20261215-0302-sheet-dashboard-reseal](../AGENTS/plan/20261215-0302-sheet-dashboard-reseal.md))

- **Ask:** the raw `.tboard` and its file history never hold a sheet value that someone who can read them could not
  open, also after the dashboard is moved or shared, or the sheet's readers narrow. The owner closed the accepted
  trade-off.
- **Rule, when:** one run soon after (300 ms, coalesced) any change that may widen who reads a dashboard or narrow who
  opens a sheet: a file event of a move or rename (a dashboard, a sheet, or a folder holding either) and of a trash
  restore, and every share or access change (files/shares.ts `onSharesChanged`, called from `changedSoon`: a file
  share made, widened, narrowed, stopped or resumed, a folder share made or resumed at any level above, a share row
  moved, trashed, restored or dead, a folder-rule or group change). A run looks at every live dashboard: a team has
  few, and a version blob known (by its hash) to hold no binding is never read again.
- **Rule, what:** the file and every kept file version of it (`file_versions` of its path with a blob in
  `.system/history/`) that hold a binding are sealed with `hideNarrower` against where the dashboard is now and who it
  is shared with now: a slot it hides becomes its stand-in (the KPI's own label and unit, a dash; the chart's type and
  title; the table's caption), everything else stays as it was. A blob is written only when its bytes change, so a
  second run writes nothing (idempotent).
- **Rule, how (the smallest safe design):** in place, not as new versions. The file is written over without a history
  row (the sealed bytes are the same version, less what must not be kept); each version's blob is written over at its
  own place. In one transaction the hashes follow: `file_versions.sha256` and `size`, `artifact_doc_versions.sha256`
  and `size` (each version still opens by its hash; the "changed outside" check still holds), the artifact's pin
  (`artifact_docs` inode). The dashboard's own share is re-pinned to the rewritten file (`FileShares.rewritten`), so
  its link keeps working. Version numbers, authors, times, requests and comments are unchanged. Rejected: deleting the
  history (loses the dashboard's own words and layout) and adding sealed copies as new versions (the old blobs would
  still be there).
- **Rule, no side effects:** like `folderReaders`, a run only looks at shares: no audit row, no notice, no file event,
  no share made, paused, ended or changed. Tests compare all of those before and after.
- **Rule, failing closed:** an error deciding a version's readers (hideNarrower throwing) seals every bound slot of
  that version (`standInAll`). A blob that cannot be read or is not an artifact is left alone (not written by
  artifact_doc). A save that races a run is refused as stale by its own check, never lost.
- **Rule, the values come back:** whoever can open the sheet sees it fresh on open (unchanged), and their next save
  keeps the values in the new version where all the dashboard's readers open the sheet then. The sealed older versions
  stay sealed.
- **Left out:** copies outside the server (a download, a synced copy made before the change), a conflict copy, and the
  trash's copy of a trashed dashboard (sealed when it is restored; a trashed file is read by nobody).
- **Also in this change:** a hidden chart (its stand-in) is an empty box with a dash, not a 0–1 axis with a flat line
  (templates/chart.ts, the page, the phone page and the PDF); a board whose rows outgrow the 16:9 grid grows its page
  and puts the footer under the rows (it was cut at the bottom, and the footer's rule at y 988 ran through a table
  row).
- **Tests:** tests/unit/artifacts-sheet-reseal.test.ts: a move to a wider folder, a move into a shared folder of
  one's own, a file share made, a file share widened, a folder share resumed, a folder share up the tree, a trash
  restore, the sheet moved somewhere narrower; for each, the file and every kept version hold no hidden value and
  every version still opens; idempotent; no audit, notice, event or share change; an error fails closed; the values
  come back; a dashboard without bindings is never rewritten.
- **Version impact:** patch (it fixes how an unreleased feature keeps a sheet's values and how its page is drawn).
