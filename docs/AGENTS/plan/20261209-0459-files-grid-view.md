# Files: a grid view with picture thumbnails

- Date (UTC): 2026-12-09 04:59
- Branch: `feat/files-grid-view`
- Status: done
- Where: web/ (Files, Recent, Shared with me), server/ (one read-only thumbnail route), shared/ (its contract). Why: the
  owner wants a grid of file cards with real previews next to today's list (see docs/REPOSITORY-RULES.md)
- Version impact: minor. It is a new visible view and a new read-only API route (`GET /api/files/thumb`). Nothing
  existing changes.

## Goal

People who keep pictures and documents in Files can see them as cards: a picture shows its thumbnail, and a document
shows a tile with its kind. The list stays the default; a toggle in the header switches each place to the grid. The
owner decides later whether the grid becomes the default.

## Scope

In:
- A list/grid toggle in the folder view's header (Files.tsx), on 최근 파일 and on Shared with me. The choice is kept per
  person and per place (내 파일, team folders, project folders, 최근, Shared with me) in localStorage, inside try/catch.
- Grid cards: a uniform responsive grid (2 columns on a phone, 4–5 at 1440 px), fixed 4:3 preview boxes, a name of at
  most 2 lines, a muted meta line, a hover state, the row's checkbox (bulk select), the same ⋯ menu as the row, and
  opening a card the same way as clicking its row. Arrow keys move between cards, Enter opens, Space selects.
- Previews: a picture (PNG, JPEG, GIF, WebP, BMP, HEIC when the server can convert it) shows the server's thumbnail. A
  PDF, an Office or Hangul document, or any other file shows a type tile (an icon and a coloured extension tag). A
  folder shows a folder tile.
- Server: `GET /api/files/thumb?path=` makes a team picture's thumbnail with the room pictures' code
  (rooms/team-thumbs.ts), after the same read check as a download. A quarantined (download-only) file gets none. A
  request from another site is refused (Fetch Metadata). It is cached per file version under the data folder.
- Lazy loading: `loading="lazy"` images in fixed aspect boxes. A folder still loads one page at a time ("더 보기").

Out:
- First-page previews of PDFs and Office files. The only renderers are LibreOffice (90 s and 1.5 GB per run) and
  pdftoppm through the vision pipeline. Running one per card in a grid costs too much, so these get type tiles.
- Thumbnails on Shared with me: its rows have no team path (docs/decisions/20261116-files-shared-with-me.md "No path,
  ever"), and a file that opens only through its share is not readable by path. They get type tiles.
- ChatGPT-style tabs (Suggested / Favorites / Images). A folder loads in pages, so an "Images" filter would only filter
  the loaded page. That does not fit the places model, so it is left out.
- Grid as the default: the owner decides later.

## Steps

1. Shared: the `thumb` endpoint in shared/src/api/files.ts.
2. Server: let TeamThumbs take a cache folder and an id rule. Add the route in routes/files.ts (read check, quarantine,
   Fetch Metadata, re-check after the wait, a small web image as itself when no thumbnail could be made). Prune cache
   folders unused for 30 days.
3. Web: lib/filesView.ts (the per-place choice), components/files/FileGrid.tsx (the cards, keyboard grid, tiles), and
   the toggle on Files, RecentFiles and SharedFiles. The FileRow menu items are shared with the card.
4. i18n: the toggle's words in all six locales.
5. Mock server: `thumb` for e2e. Add tests: a server route test, web unit tests for the place key and the tiles, and an
   e2e spec for the toggle, cards and keyboard.
6. Docs: a decision file, changes/files-grid-view.md.

## Decisions

docs/decisions/20261209-files-grid-view.md: list/grid per person and place, list stays the default, picture
thumbnails only (no document renders), type tiles otherwise, the thumbnail route's rules.

## Risks

- Security: a thumbnail is a copy of the file's bytes. It is served only after the read check of a download
  (`fileForDownload`), checked again after the conversion wait, and never for a quarantined file. It is never a public
  URL, and a cross-site request is refused. The cache sits outside the team folder (0700/0600), keyed by inode and version.
- Load: at most 2 conversions run at once and 20 wait (the room thumbnails' limits). A card whose thumbnail is not
  ready shows its tile.
- No migration.
- Six locales, phone (390 px) and desktop, dark and light.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`, the new server test, the web
unit tests, and the files e2e specs (files.spec.ts, phone-files.spec.ts, the new files-grid.spec.ts).

## Result

Built as planned: the switch on the folder view, 최근 파일 and Shared with me (kept per person and place), uniform cards
(the list row's FileRow drawn as a card, so opening, the ⋯ menu, the checkbox, drag and drop and long press are the
same), picture thumbnails from `GET /api/files/thumb`, and type tiles for every other file. Differences from the plan:
the cards show the short date (`12월 9일 오후 12:12`), so the size still fits on one line. The new feature is in
docs/features.ts (`files.grid`) and has a line in the AI scenario scope (`reach: none`). Decision:
docs/decisions/20261209-files-grid-view.md. The list stays the default until the owner decides.

Second pass after the owner's review: folders are compact 48 px pills, pictures stay tall cards, and documents get
short cards with the type tile beside the name. Each is its own section (폴더 / 사진 / 문서). Cards are smaller (6 picture
columns at 1440 px with the panels open). The arrow keys move by screen position across sections. See the decision
file's "Sections".
