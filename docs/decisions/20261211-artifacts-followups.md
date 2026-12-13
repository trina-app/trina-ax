# A dashboard has a narrow page for phones; an artifact in a shared folder opens in its viewer, never a confidential one; Word charts take the brand colours

- Date: 2026-12-11
- Status: accepted
- Supersedes: none (extends [20261209-artifacts-share](20261209-artifacts-share.md): "Someone a shared folder lets in
  has no viewer yet" and its L5 follow-up)
- Branch: t3/artifact-followups (follow-ups to artifacts phase 1, batch PR #1332; design `docs/design/artifacts.md`
  §6.3, §9, §10.5)
- Plan: [20261211-0225-artifacts-followups](../AGENTS/plan/20261211-0225-artifacts-followups.md)

- **Ask:** after phase 1: B1/B2 dashboards must reflow on a phone (they were a 1920 × 1080 board kept at 1040 px that
  scrolled sideways), with wide screens and the PowerPoint and PDF files unchanged; fix the B2 KPI unit spacing; give an
  artifact inside a shared folder (`/f/`) its viewer; decide L5 (a confidential artifact reachable through a folder
  share); Word charts in the brand colours.
- **Rule:**
  - **A narrow pass, not a CSS grid.** `templates/b1.ts layoutBoardNarrow` lays the same dashboard out a second time on
    a page 720 px wide and as tall as it needs: the title on up to two lines, the filters wrapping, then every tile one
    a row at the full width (a KPI 212 px as on the board, a chart 470 px, a table or milestone list as tall as its
    rows), then the footer's words. Each tile is drawn by the very code the board uses (`drawTile`, and a template's own
    `BoardSpec.tile`), so a chart, a table or a B2 milestone list looks the same, only placed differently. The static
    page (`boardHtml`) carries both pages; a media query under 760 px shows the narrow one. `Page.size` marks a page off
    the 1920 × 1080 grid; only the preview's markup (`html.ts slideMarkup`) reads it (its unit and SVG box). PowerPoint,
    the PDF, thumbnails and the wide page never see the narrow page, and the board's display list is unchanged by it.
    The narrow pass reports no problems: the content was checked on the board.
    - Why not a CSS grid in the html renderer: every text on these pages is placed and broken by the layout (text.ts),
      never by the browser, and the charts and tables are drawn as placed items. A reflowing grid would need a second
      renderer for charts, tables and the B2 tiles, which drifts from PowerPoint and the PDF. A second layout pass reuses
      all of it and keeps the "the browser never re-wraps a line" rule.
    - At 390 px the narrow page is drawn at about 0.54: a KPI value about 37 px, a chart's ticks about 12 px.
  - **The KPI unit is a run of the value's line** (a space at the number's size, then the unit at 30 px, muted, bold).
    It used to be its own text item placed after the number's *measured* width, and the width table runs 15–30 % wide
    for figures (Pretendard ExtraBold "23": measured 81 px, drawn 63), so the gap grew with the number. As a run, every
    output (the preview, typst, PowerPoint) sets the unit right after the number as drawn, on its baseline.
  - **An artifact in a shared folder opens in its viewer** (`store.ts grantOf` → `folderShareOpens`): on the viewer's
    routes (`{ grants: true }`), when the folder rules refuse and the file's own share does not open by a grant, a live,
    unpaused folder share at or above the file must open that very file for the caller through
    `FolderShares.openChild` (the `/f/` page's own checks: never a guest, the owner still has the folder, the folder is
    the one shared, the path stays inside, receiverSees). The file is then read as its keeper (the folder's owner) and
    the caller is a grant reader like a file share's: `via: 'grant'`, no path, pictures they cannot open masked
    (`maskPictures`, `pageForReader`), the raw JSON never served.
    - **Read only.** A folder share is view only and never takes the edit level (400 `edit_artifact_only`, as before),
      so it never writes. An edit grant on the artifact's own file still lets the person change it.
    - The folder's listing gives each artifact's viewer id (`SharedFolderItem.artifact`), its entry too
      (`SharedFolderEntry.artifact`), and the raw download's 409 `artifact_use_viewer` now names it; the folder page
      links and redirects to `/a/<id>`. Optional fields: an older web ignores them and keeps the 409.
    - The AI's `artifact_doc` tool stays on the folder rules and an edit session needs edit, so a folder share gives the
      AI nothing new; the AI inside a shared folder keeps refusing the raw file (`artifact_use_viewer`).
  - **L5: a confidential artifact never reaches a folder share's readers.** `FolderShares.openChild` answers a
    confidential artifact's file as missing to everyone but the folder's owner, so its entry, download and the AI's
    read inside the folder are the 404 of a missing file; the listing leaves it out for them (not shown as locked: a
    locked row would still tell its name, and a confidential chat's file names are part of that chat); and
    `folderShareOpens` never opens it. Its owner still sees it in their own folder and in the viewer. A file share of it
    was already refused (409 `artifact_confidential`, decision 20261209-artifacts-share).
    - **Found by its identity, not only its name** (review of #1386). `artifact_docs.path` follows moves made through
      the Files service only; a rename outside it (the AI's shell, Finder, a sync service) keeps the file's inode and
      leaves the row's path stale. So the share checks (`shares.ts artifactOfFile`: `openChild`, the listing, the
      entry, the download, the AI's read inside the folder) match a file to an artifact by its `(ino, dev)` as well as
      by its path (case-insensitive), the way `thumb.ts artifactAt` pins a thumbnail. A reader's listing hides a file
      whose inode is a live confidential artifact's (one lstat per file, only while a confidential artifact exists).
    - **Not caught: a copy.** `cp` (or Duplicate) makes a new inode with no artifact row: a plain JSON file the folder
      share serves like any other file. Whoever can copy it already reads the original; the rule keeps the artifact
      itself out of the share, not every file its owner makes from it.
  - **Word charts in the brand colours.** `DocChart.colors` (`tools/office-chart.ts`) carries the series fills, or a
    pie's slice fills; `xlsx-chart.ts chartXml` writes them as `c:spPr` (a line: its stroke and markers) and `c:dPt`, in
    the schema's order. The D1 Word writer passes the document palette's `series` colours, and for a donut
    `donutColorOf` (`templates/chart.ts`), the same colours the preview, the PDF and PowerPoint draw. make_file's charts
    pass none and are unchanged.
- **Why:** the narrow pass is the smaller design that keeps one layout engine; the folder share is reused exactly as the
  `/f/` page checks it, so the viewer never opens more than the folder page already shows; hiding a confidential
  artifact is the only rule that tells a folder reader nothing about it.
- **Left out:** a phone layout for slides and documents (they already fit their pages), edit through a folder share,
  thumbnails of artifacts in a shared folder's listing.
- **Goldens re-recorded on purpose:** B1 and B2 `html` (the page now carries the narrow page as well); B1 and B2
  boards with a KPI unit `list` and `typst` too (the unit run: the wide page and the dashboard's PDF show the unit
  closer to its number); D1 `docx` (chart colours). A dashboard has no PowerPoint download (`export.ts exportFormats`:
  PowerPoint is for slides), so no dashboard PPTX golden exists. Slides and their PowerPoint files, the other
  documents, and the unit-less boards' `list` and `typst` are unchanged.
- **Tests:** `tests/unit/artifacts-board-narrow.test.ts` (one column, the board unchanged, both pages in the static
  page, the unit run, Word chart colours); `tests/unit/artifacts-folder-share.test.ts` and
  `tests/security/artifact-folder-shares.test.ts` (a folder-share reader views; edit only by a file grant; masked
  pictures; no raw download; everyone else 404; a confidential artifact hidden and refused everywhere).
- **Version impact:** minor. New behaviour (a phone layout, a viewer through folder shares) and two optional API
  fields; nothing removed, no migration.
