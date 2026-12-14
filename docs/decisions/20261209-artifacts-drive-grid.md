# Artifacts get their own section in Files' grid, with the first page drawn by typst through the thumb route's checks

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-drive-grid (artifacts phase 1, PR 6; design `docs/design/artifacts.md` §3, §9, §10.3, §11 in
  PR #1300; stacked on PR #1312 and #1310)
- Plan: [20261209-1505-artifacts-drive-grid](../AGENTS/plan/20261209-1505-artifacts-drive-grid.md)

- **Ask:** artifacts in the Drive grid: a section of their own with a first-page thumbnail made on the server, served
  through the same read checks as `/api/files/thumb` ([Files grid](20261209-files-grid-view.md)), one per version,
  pictures sniffed by their bytes, the conversion queue protected. A card opens the viewer `/a/<id>`.
- **Rule (web):** the grid's sections are 폴더 / **아티팩트** / 사진 / 문서. A file is an artifact card when the folder
  listing marks it (`FileEntry.artifact`: viewer id, kind, newest version), never by its extension alone; a
  download-only one stays a document card. The card is tall: a 16:9 box with the thumbnail (`object-cover`, top
  aligned, lazy), the kind's badge in its lower left corner (슬라이드 / 문서 / 대시보드, the slides, documents and sheets
  tones), the title without the extension, and `v3 · <time>`. At least 200 px wide (4 a row at 1440 px with the panels
  open, 2 on a 390 px phone). Documents and dashboards show the kind's placeholder and ask for no thumbnail until their
  renderer lands. Opening the card, or the row in the list (which shows the kind's icon), goes to `/a/<id>`; selection,
  drag, ⋯ and the keyboard are the row's, as for every card. 최근 파일 and Shared with me keep their document cards: their
  rows carry no artifact id yet.
- **Rule (listing):** `GET /api/files/tree` adds `artifact` to a file on the returned page that has a live
  `artifact_docs` row at its path **and** the same inode and device (a file written over the artifact's path is not
  it). Only files the caller may read are listed at all, so the mark says nothing new.
- **Rule (thumbnail):** no new route. `GET /api/files/thumb?path=` runs its checks unchanged (Fetch Metadata, the
  download read check with the in-app preview rule, 503 quarantined), then for an artifact file (`artifacts/thumb.ts`):
  - opens the artifact with the caller's own read check (`openDoc`), and draws only the **newest** version, and only
    while the file's bytes are that version (changed outside the artifact tools: no thumbnail). The route takes a path,
    never a version, so no older version's picture can be asked for; a version that is not the newest is never drawn.
  - checks again after the wait: still readable, the same file version, the same artifact row. Then the download's
    headers (nosniff, the sandbox CSP, `private, no-cache` with an ETag).
- **Why typst, not the HTML page:** the slide's display list already goes to typst for the PDF and the deck's review
  pictures (`engine/raster.ts`). It runs in the converter isolation with no network, reads only the files we hand it,
  and draws one page at 48 ppi (640 × 360) in well under a second. The HTML page would need the headless browser, about a
  second and a few hundred MB a page, already the cost that limits "PDF로 저장". The draw is capped at 20 s and stops when
  the request is cancelled.
- **Pictures in a thumbnail:** each picture the page uses is read as the person asking (folder rules; a download-only
  file refused), at most a room photo's size, and drawn only when (1) its bytes start with the full PNG, JPEG, GIF or
  WebP signature and (2) everyone who can read the artifact can read the picture too (\`embedNarrowerFor\`: the people
  and the reader check loaded once per draw), because one thumbnail per version is kept for all its readers. Anything
  else becomes an empty frame of its size. The engine's \`extOf\` is now that same full-signature sniff, so the
  PowerPoint file and the PDF no longer trust a two-byte prefix either (the #1310 review).
- **A kept thumbnail is checked again on every show (review of #1315):** who reads an artifact can widen without a new
  version (a move into a shared folder, a folder share, someone joining a group that reads it). So each thumbnail keeps
  a note of the pictures drawn into it (`<key>.pics.json`, written before the PNG: each picture's path and the identity
  of the file read, device, inode, size, change and birth times), and every cache hit checks each of them again against
  where the artifact is now: the same file still at that path (another file put there is another picture), still
  readable by the asker, and `embedNarrowerFor` still false. Both files are written to a temporary name and renamed
  into place, so a crash never leaves half a thumbnail. One
  that fails (or no note) makes the thumbnail be drawn again as things are now, with an empty frame where the picture
  was. A draw another request started is checked the same way before it is sent.
- **Cache and queue:** `<data dir>/artifact-thumbs/<artifact id>/v<version>-<sha16>.png` (0700 / 0600, outside the team
  folder); a newer version's entry replaces the older one; a failed draw is remembered for that version; entries go
  30 days after their last draw (the Files grid's prune). `artifact_docs.thumb_version` records the version drawn. One
  `ThumbQueue` serves pictures and artifacts: 2 converters at once and 20 waiting in all, more get no_preview now. A
  request cancelled while it waits leaves the queue; when every request waiting on one draw is cancelled, typst is
  stopped and nothing is remembered as failed; a request that comes after that starts a new draw instead of joining the
  stopping one. One person waits for at most 8 draws at once (a long folder scrolled by), so the rest of the queue stays
  for everyone else. typst runs with a 1 GiB memory cap and the 20 s wall clock even inside background work (never the
  background run's tripled limit).
- **Left out:** a thumbnail for documents and dashboards (with their renderer, PR 10), the ⋯ menu's 공유 and 받기 (PR 7,
  PR 9), artifact cards in 최근 파일 and Shared with me.
- Tests: `tests/unit/artifacts-thumb.test.ts` (slides drawn, documents and dashboards none, one entry per version, only
  the newest drawn, owner / project member / non-member / guest / quarantined, Fetch Metadata, the sniff and the empty
  frame, the queue, cancelled requests and the per-person limit, the listing's mark; a kept picture never reaching a new
  reader after a move into a shared folder, a folder share or a group join); the security matrix case `thumb` (alice's artifact);
  `web/test/unit/files-view.test.ts` (sections); `web/test/e2e/artifacts-grid.spec.ts` (grid, card and row open
  `/a/<id>`, screenshots).
- Version impact: minor (a new grid section and artifact thumbnails through an existing route).
