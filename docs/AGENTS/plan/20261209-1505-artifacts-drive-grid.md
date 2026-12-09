# Artifacts phase 1, PR 6: artifacts in the Drive grid, with server thumbnails

- Date (UTC): 2026-12-09 15:05
- Branch: `feat/artifacts-drive-grid` (stacked on `feat/artifacts-viewer` #1312, which is stacked on
  `feat/artifacts-content-model` #1310)
- Status: in progress
- Where: server/src/artifacts/thumb.ts (new), server/src/rooms/team-thumbs.ts (one queue for both kinds of thumbnail),
  server/src/routes/files.ts (`GET /api/files/thumb`), server/src/team-files/service.ts (tree entries),
  server/src/artifacts/engine/{raster,pptx}.ts (timeout and signal, a strict picture sniff), shared/src/api (FileEntry),
  web/src/components/files/FileGrid.tsx, web/src/lib/filesView.ts, web/src/pages/Files.tsx, i18n, the mock server.
  Why: the artifacts design (`docs/design/artifacts.md` §3, §9 "Thumbnails", §10.3, §11 PR 6)
- Version impact: minor. A new grid section and artifact thumbnails through an existing route; nothing shows until
  templates exist (PR 4).

## Goal

In Files' grid an artifact (`.tslides`, `.tdoc`, `.tboard`) gets its own section, 아티팩트, between folders and pictures:
a tall card with the first page as a thumbnail, a kind badge, the title, the version and the modified time. A card opens
the viewer `/a/<id>`. In the list an artifact row gets its kind icon and opens the viewer too.

## Scope

In:

- **Tree entries** (`GET /api/files/tree`): a file with an artifact extension and a live `artifact_docs` row pinned to
  it (path, inode, device) carries `artifact: { id, kind, version }`. Only on files the caller may already read (the
  listing's own rule), so it says nothing new.
- **Thumbnails through `GET /api/files/thumb?path=`** (extended; no new route). The artifact branch runs after the very
  same checks: Fetch Metadata (403 cross_site), the download read check with the in-app preview rule (404 for someone
  who cannot read the file, 503 quarantined), the check again after the wait, and the download's headers. Only the
  **newest** version is ever drawn: the route takes a path, never a version, so an older version's thumbnail cannot be
  asked for at all. A file changed outside the artifact tools (its bytes are no version): no thumbnail.
- **The render**: the template lays out the newest version (as the viewer's pages do) and typst draws its first page as
  a 640 × 360 PNG (`renderSlidePngs`, ppi 48), in the converter isolation, with a 20 s timeout and the request's abort
  signal. Why typst and not the HTML page: typst is already the server's slide rasteriser (the deck's review pictures
  and PDF), runs isolated with no network, reads only files we hand it, and takes ~0.3 s a page. The HTML page would
  need the headless browser (about a second and 300 MB each, already the bottleneck of "PDF로 저장"). Documents and
  dashboards have no renderer yet: 503 no_preview, and the card shows the kind's placeholder.
- **Pictures in an artifact**: each image item is read as the person asking (folder rules, quarantine refused), at most
  the room thumbnail's input limit, **sniffed by its magic bytes** (PNG, JPEG, GIF, WebP signatures; never the
  extension), and drawn only when everyone who can read the artifact can read the picture too (`embedNarrower`), since
  one thumbnail is kept per version for all its readers. Anything else is drawn as an empty frame (a placeholder rect).
  `extOf` in the engine becomes the same strict sniff, so the PPTX and PDF also never trust a two-byte prefix.
- **Cache**: `<data dir>/artifact-thumbs/<doc id>/v<version>-<sha16>.png` (0700 / 0600, outside the team folder), one
  per version; a new version replaces the old entry; entries not remade for 30 days go (the files grid's prune).
  `artifact_docs.thumb_version` records the version drawn.
- **Queue**: the files grid's queue (`TeamThumbs`: 2 at once, 20 waiting, more get no_preview now) is shared; a request
  the browser cancels while it waits leaves the queue, and one cancelled while drawing stops typst.
- **Web**: `cardKind` → 'artifact'; sections 폴더 / 아티팩트 / 사진 / 문서; the artifact card (16:9 box, `object-cover`,
  lazy), kind badge (슬라이드 / 문서 / 대시보드), title without the extension, `v3 · 12/08 14:00`; a failed or missing
  thumbnail shows the kind placeholder. Open → `/a/<id>`. List rows: kind icon, open → `/a/<id>`. Labels in 6 locales.
- **Security**: the matrix case `thumb` targets alice's artifact (only alice gets anything, never her canary), the
  route's API summary updated, `bun run docs:api` regenerated.

Out: sharing (PR 7), the ⋯ menu's 공유 / 받기 entries (PR 7, PR 9), artifact cards in 최근 파일 and Shared with me (their
rows carry no artifact id yet; they keep their document cards), document and dashboard thumbnails (with their renderer,
PR 10).

## Steps

1. Plan (this file).
2. Server: strict sniff, TeamThumbs `makeWith` with abort, `artifacts/thumb.ts`, the route branch, tree entries.
3. Web: section, card, list icon, i18n, mock server.
4. Tests: unit (render per kind, cache per version, access, sniff, queue), security matrix, web unit, web e2e.
5. Decision file, changes file, API docs, screenshots, PR (not enqueued: UI, the owner looks first).

## Tests

- `tests/unit/artifacts-thumb.test.ts`: slides render (typst stubbed, and real typst when present), document and
  dashboard → no_preview; one entry per version, a new version replaces it; owner, project member, non-member, guest,
  quarantined; an old version never drawn; magic-bytes sniff and the placeholder; cancelled waiters leave the queue.
- `tests/security` matrix `thumb`.
- `web/test/unit/files-view.test.ts` (sections), `web/test/e2e/artifacts-grid.spec.ts` (grid, card opens `/a/<id>`,
  screenshots).
