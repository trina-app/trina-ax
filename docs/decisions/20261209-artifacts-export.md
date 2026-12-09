# An artifact downloads as PowerPoint or PDF built on the server per version, with the requester's own pictures, and kept by what it was built from

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-export (artifacts phase 1, PR 9; design `docs/design/artifacts.md` §8, §9, §7.4, §6.5, §11;
  stacked on PR #1312)
- Plan: [20261209-1713-artifacts-export](../AGENTS/plan/20261209-1713-artifacts-export.md)

- **Ask:** the owner wants artifacts phase 1 fast. PR 9 turns on the viewer's Download menu: editable PowerPoint and
  PDF, and Word for documents once a template has a writer. The open questions take the design's proposals, so Q8
  embeds Pretendard in the PowerPoint file, as the intro deck does (`EMBED_FONTS`).
- **Rule:**
  - **One route**, `GET /api/artifact-docs/:id/export/:format?version=n` (`pptx`, `pdf`, `docx`), opens the artifact
    like the viewer's other routes (`http.ts open` → #1310's `openDoc`). Someone who cannot read the file, and an unknown
    id, get the same 404. A version downloads exactly when the versions list shows it: kept bytes, otherwise 404
    `version_gone`. Fetch Metadata refuses a request that another site starts. The answer is an attachment named
    `<title> v<n>.<ext>`, with the title cleaned by `store.ts fileTitle` (no control, direction or path characters),
    plus `nosniff`, a sandbox CSP, `Cross-Origin-Resource-Policy: same-origin` and `private, no-store`.
  - **Exporters by kind** (`server/src/artifacts/export.ts exportFormats`), never per template:
    - slides on the engine: PowerPoint from `engine/pptx.ts` (native tables and charts from #1314, Pretendard embedded)
      and PDF from `engine/typst.ts`, compiled in `tools/isolate.ts` with no network, only its work folder and the fonts
      readable, 2 minutes and 1 GiB;
    - a template with a `print` renderer (documents and dashboards): PDF from the server's headless print
      (`files/html-pdf.ts`, scripts off);
    - a document template with a `word` writer (`model.ts DocxWriter`): Word. None ships yet; D1 brings the first.

    `meta.exports` lists what this server can build for the artifact (no typst: no PDF of slides), so the menu never
    offers a line that cannot work. D1 and B1 plug in by giving their template `print` or `word`.
  - **Pictures** are read with the requester's own rights (the export is theirs alone), up to 20 MiB, by their full
    signature (`engine/pptx.ts extOf`), and never when the bytes are on the download-only list. A picture the requester
    cannot read is drawn as an empty dashed frame, and a logo they cannot read is left out. A WebP is not used in
    PowerPoint, because Apple's renderers show it as an empty box.
  - **Cache:** `<data>/artifact-exports/<doc id>/<version>-<key>.<ext>` (0700 / 0600, outside the team folder). The key
    is a hash of the version's bytes, the template and its version, the format, the language and each picture the
    content uses with the hash of the bytes the requester could read (or none). So two people with the same view of
    the pictures share one file, and a kept file never carries a picture to someone who cannot read it. A download
    touches the file. `pruneArtifactExports` (at start and daily) removes files not downloaded for 30 days, files of
    versions no longer kept, leftover parts, and the folders of artifacts whose row is dead or gone.
  - **Limits:** a build waits in the print queue (`renderSlot`): one running and one waiting per person, the server's
    print parallelism, and the heavy-job budget. A full queue is 503 `busy`. A person may build 20 files in 10 minutes
    (§7.4); a kept file is free and does not count. A request that the browser cancels leaves the queue, or stops typst
    or the print through the request's signal. After the wait the artifact is opened again as the requester, so a
    permission lost while waiting refuses the build.
  - **Audit:** `artifact.export` with the format, the version and whether the file was kept (§6.5).
  - **The viewer** (`web/src/pages/ArtifactView.tsx DownloadMenu`): Download ▾ lists the offered formats, PowerPoint
    first and marked "editable", each line with the version shown. A line downloads that version; the button shows
    "Preparing PowerPoint…" with a spinner until the file arrives, and leaving the page cancels the request. A failure
    is a toast (busy, too many, or could not make it), in all six languages. With no format offered, the button is
    disabled and its hint says why.
  - **The AI tool is unchanged.** The design does not ask `artifact_doc` for a download link; the chat card opens the
    viewer, which has the menu.
- **Why:**
  - Exports from the content, never from the browser's HTML, keep one renderer per format and the PowerPoint file
    editable (§8). A per-kind seam lets D1 and B1 arrive without touching the route or the viewer.
  - Rights: a shared artifact can name a picture that only some of its readers can open. Building with the requester's
    rights, and putting what they could read into the key, keeps the cache from becoming a way around the folder rules.
  - The print queue already gives fair per-person limits and cancellation for heavy work on small boxes.
- **Left out:** Paged.js running headers for documents and the Word writer (with D1), PNG export, export from the chat
  card, a real-PowerPoint check on Windows and a Mac (manual, before release).
- **Tests:** `tests/unit/artifacts-export-api.test.ts` covers the owner, a project member, a read-only member (can
  download), a non-member and a guest (404), Fetch Metadata, an old version and one no longer kept, a confidential
  chat's version (its words nowhere in the file), the PowerPoint file's slides, native charts and tables and embedded
  fonts (entries hashed), the PDF's page count, pictures (readable, unreadable as a frame, a bad signature, quarantined
  bytes), the cache per version and per picture set, cancel, the per-person cap, the build limit, the audit rows, the
  file name (RLO, `../`) and pruning. tests/security has the route in the matrix. Web unit: `test/unit/artifact-docs.test.ts`;
  e2e: `test/e2e/artifact-viewer.spec.ts` downloads PowerPoint and PDF from the viewer and shows the busy toast.
- **No migration.**
- **Version impact:** minor. A new route and the viewer's Download menu.
