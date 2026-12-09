# Files has a grid view with picture thumbnails; the list stays the default

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/files-grid-view (the owner, 2026-12-09)

- **Ask:** "Bring a grid view to Files", like a library of file cards with real previews, a list/grid switch and a
  search box. Use Trina's own design and words.
- **Rule:** the folder view (Files.tsx), 최근 파일 and Shared with me each have a list/grid switch in their header. Each
  person's choice is kept per place (내 파일, the team's folders, project folders, 최근 파일, Shared with me) in this
  browser's localStorage, read and written inside try/catch (blocked storage: the list). **The list stays the
  default**; the owner decides later whether the grid becomes it.
- **Sections, after the owner's look at the first version (2026-12-09):** the grid is three sections, each its own
  grid with a small muted label (폴더 / 사진 / 문서), keeping the listing's order inside each:
  - **folders** are compact 48 px pills: the folder or project mark, the name on one line, and ⋯ under the pointer.
    Folders get no big card.
  - **pictures** are tall cards: a fixed 4:3 box with the thumbnail (object-cover; nothing jumps while it loads), the
    name on at most two lines, and the meta line.
  - **documents** (everything without a picture: PDF, Office, Hangul, text, archives, a download-only picture) are
    short cards of about 80 px: the 40 px type tile on the left, the name (2 lines) and the meta line beside it. There
    is no big empty box.

  Three grids rather than one: in a single grid a tall picture card beside a short document card leaves a ragged hole in
  every mixed row, and sorting by kind inside one grid still breaks where one kind ends mid-row. Folders and pictures are
  at least 156 px wide, so 6 fit at 1440 px with the panels open and 2 on a 390 px phone. Documents are at least 232 px,
  because their name sits beside the tile. That gives 4 a row at 1440 px and one a row on a phone, where 2 would leave
  their names about 90 px.
- **Cards:** names 14 px, meta 13 px (modified time and size; 최근 파일 the folder, Shared with me who shared it and when),
  12 px corners (8 px on a pill), a hairline border and ink at 6 % on hover. A card is the row: the same open (a folder
  opens, a file opens in the panel), the same ⋯ menu, the same checkbox and bulk bar, drag and drop, and long-press
  selection on phones. Arrow keys move by where the cards are on screen, across the sections in reading order: left and
  right to the card before and after, up and down to the nearest card in the row above or below. Home and End go to the
  first and last card, Enter opens, Space selects (Shift+Space a range), and focus rings stay visible.
- **Previews:** a raster picture (PNG, JPEG, GIF, WebP, BMP; HEIC where the server converts it) shows the server's
  thumbnail. A picture the server could not make one of shows its tile in the tall card. Every other file shows the
  type tile: the kind's icon and its extension, in the app's existing tones (PDF danger, sheets ok, slides warn,
  documents accent). Shared with me shows pills and short cards only, because its rows carry no path
  ([No path, ever](20261116-files-shared-with-me.md)) and a file that opens only through its share is not readable by
  path.
- **No first-page renders of PDFs and Office files.** The only renderers on the server are LibreOffice (isolated, up to
  90 s and 1.5 GB per document: files/office-view.ts) and the vision pipeline's page drawing. One per card in a grid
  costs too much for what it shows. A tile says what the file is; the preview panel still shows the pages.
- **`GET /api/files/thumb?path=`** (routes/files.ts) makes the thumbnail with the room pictures' code
  (rooms/team-thumbs.ts: 640 px, at most 2 converters at once and 20 waiting, from a copy read through the descriptor
  the check saw). It runs:
  - only after the read check of a download with the in-app preview rule (`fileForDownload(…, false)`). Someone who
    may not read the file gets the 404 of a missing one. A file on the download-only list gets 503 quarantined and
    never a thumbnail.
  - the check again after the wait: still readable, the same version. Otherwise nothing is sent.
  - never for a request another site starts (Fetch Metadata `Sec-Fetch-Site` other than same-origin: 403 cross_site).
    This app's own `<img>` is same-origin. A client that sends no such header is not a page.
  - with the download's headers (nosniff, a sandbox CSP, `private, no-cache` with an ETag). Never a public address.

  Thumbnails are kept under `<data dir>/file-thumbs/<dev>-<ino>/<version key>.<jpg|png>` (0700 / 0600, outside the team
  folder). A new version replaces the old one. An entry not made again for 30 days goes (checked at start and daily).
  A picture with no converter, another kind, or a full queue gets 503 no_preview, and the card shows its tile. A small
  web image (2 MB or less) is then sent as it is, as a room picture's would be.
- **Left out:** tabs like Suggested / Favorites / Images. A folder loads in pages, so an "Images" filter would filter
  only the loaded page. It does not fit the places model. Virtualisation: the list does not virtualise either. The grid
  uses the same pages ("더 보기"), and thumbnails load lazily.
- Tests: `tests/unit/c-files-thumb.test.ts` (read check, quarantine, Fetch Metadata, versions, prune), the security
  matrix case `thumb` (tests/security/lib/cases.ts), `web/test/unit/files-view.test.ts` (places, the kept choice,
  arrow keys), `web/test/e2e/files-grid.spec.ts`.
- Version impact: minor (a new visible view and a new read-only API route).
