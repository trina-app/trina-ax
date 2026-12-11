# Artifacts phase 1 follow-ups: dashboards on a phone, artifacts in shared folders, brand-coloured Word charts

- Date (UTC): 2026-12-11 02:25
- Branch: `t3/artifact-followups`
- Status: done
- Where: server/src/artifacts, server/src/files, web/src/pages. Why: three gaps left after artifacts phase 1 (#1332)
  (see docs/REPOSITORY-RULES.md)
- Version impact: minor. Dashboards get a phone layout in the viewer, an artifact inside a shared folder opens in its
  viewer, and two optional fields are added to the shared-folder API; nothing is removed.

## Goal

1. A B1 or B2 dashboard opened on a phone is readable without sideways scrolling: tiles in one column.
2. Someone who reaches an artifact file (`.tslides`, `.tdoc`, `.tboard`, `.tpage`) through a shared folder (`/f/<id>`)
   opens it in the artifact viewer, read-only, with masked pictures and no raw download. A confidential artifact is
   never reachable through a folder share (review of #1323, L5).
3. Charts in a Word export use the brand kit's colours, as in the preview, the PDF and PowerPoint.

## Scope

In:
- A narrow pass for dashboards (`layoutBoardNarrow` in `templates/b1.ts`): the same tiles drawn by the same code on a
  720-unit-wide page, one tile a row, as tall as its content needs. The static page (`boardHtml`) carries the wide and
  the narrow page; a CSS media query shows one. PPTX, PDF, thumbnails and the wide page use the 1920 × 1080 list
  unchanged.
- The KPI tile's unit: the gap between the number and its unit measured from the drawn size.
- `store.ts grantOf`: a live folder share above the artifact's file that opens for the caller (FolderShares.openChild)
  opens it as a grant, read as the folder's owner; never write (folder shares are view only), unless the caller also
  has an edit grant on the file's own share.
- A confidential artifact: never opened through a folder share; hidden from the folder's listing for grant readers;
  its entry, download and AI read answer as missing.
- `SharedFolderItem.artifact` and `SharedFolderEntry.artifact` (the `/a/<id>` id) so the folder page links to the
  viewer; the web's folder page opens the viewer for them.
- DOCX charts: `DocChart.colors` (series or slice colours), written as `c:spPr` / `c:dPt` fills.

Out: a phone layout for slides and documents (they already fit), edit through a folder share (folder shares stay view
only), team templates.

## Steps

1. Plan (this commit).
2. Narrow dashboard pass + page CSS; re-record only the `html` hashes of B1/B2 boards.
3. KPI unit spacing; re-record the hashes of boards with units.
4. Folder-share opening in `grantOf`; confidential rule in `openChild` and the listing; API fields; web links.
5. DOCX chart colours; re-record the DOCX hashes of documents with charts.
6. Tests: unit (narrow layout, folder-share viewer, confidential, masked pictures, no raw download, docx colours),
   security cases, web e2e. Screenshots.
7. Decision file, `changes/` note, PR.

## Decisions

- `docs/decisions/20261211-artifacts-followups.md`: the narrow dashboard pass (why a second display-list pass rather than
  a CSS grid), the folder-share opening rule, and the confidential rule (L5).
- Changes [20261209-artifacts-share](../../decisions/20261209-artifacts-share.md) "Someone a shared folder lets in has
  no viewer yet" and its L5 follow-up.

## Risks

- No migration.
- Permissions: the folder-share opening goes through `FolderShares.openChild` (the same checks as the `/f/` page), so it
  never opens more than the folder page already shows; the AI's artifact tool stays on the folder rules.
- Goldens: html hashes of dashboards change on purpose (both pages in one document); list/typst/pptx change only for
  boards with a KPI unit; docx changes only for documents with charts.
- Phone and desktop, dark mode, the five app languages (no new UI strings expected).

## Tests

`bun run typecheck`, `check:prepush`, `check:docs`, `check:i18n`, `check:migrations`; every `artifacts-*` unit test
and the share tests under `bunx bun@1.3.12`; `no-english-server-messages`, `i18n-*`; every `tests/security` suite one
at a time from `/tmp/afu`; the web e2e artifact specs.

## Result

Built as planned; decision [20261211-artifacts-followups](../../decisions/20261211-artifacts-followups.md).

- Dashboards: `layoutBoardNarrow` (one tile a row, 720 px wide, drawn by the board's own tile code) and a static page
  that carries both pages. The KPI unit became a run of the number's line instead of a "fix the gap" tweak: the width
  table runs 15–30 % wide for figures, so any fixed gap after the measured width drifts.
- Folder shares: `grantOf` → `folderShareOpens` (through `FolderShares.openChild`), read only; confidential artifacts
  hidden from the listing and answered as missing (L5). Listing and entry carry the viewer id; the web links to `/a/<id>`.
- Word charts: `DocChart.colors` → `c:spPr` / `c:dPt`.
- Differs from the plan: the reader-counter guard (`tests/unit/c-reader-counters.test.ts`) reviews the new `users/`
  check in `store.ts`; the web mock learned folder-share artifacts and server-drawn pages for the e2e spec and
  screenshots.
