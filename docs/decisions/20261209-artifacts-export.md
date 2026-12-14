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
    plus `nosniff`, a sandbox CSP, `Cross-Origin-Resource-Policy: same-origin` and `private, no-store`. The cut is by
    code point (never half an emoji: a lone surrogate made the header throw after the build), and the name also loses
    U+061C, the zero-width characters, U+2028/9 and U+FEFF, a trailing dot or space, and gets a `_` before a Windows
    device name (CON, PRN, AUX, NUL, COM1–9, LPT1–9). HEAD is 405: it would build the file only for its headers.
  - **Exporters by kind** (`server/src/artifacts/export.ts exportFormats`), never per template:
    - slides on the engine: PowerPoint from `engine/pptx.ts` (native tables and charts from #1314, Pretendard embedded)
      and PDF from `engine/typst.ts`, compiled in `tools/isolate.ts` with no network, only its work folder and the fonts
      readable, 2 minutes and 1 GiB;
    - a template whose `print` renderer has a `typst` source (documents and dashboards): PDF from that source,
      compiled by the same runner and limits as the slides' (`compileTypst`). **Every artifact PDF is typst's.** The
      server's headless-browser print runs with scripts off and stays so; no artifact kind uses it (D1 in #1318 moves
      its PDF to typst for that reason);
    - a document template with a `word` writer (`model.ts DocxWriter`): Word. None ships yet; D1 brings the first.

    Every renderer gets the same inputs: `tokens` (the brand; none until the brand kit is wired in, as for the viewer's
    pages), `read` (the pictures as the requester may use them), the title and the language, and the Word writer also
    `created` (the version's date, so the same version gives the same file).

    `meta.exports` lists what this server can build for the artifact (no typst: no PDF), so the menu never offers a line
    that cannot work. D1 and B1 plug in by giving their template `print.typst` or `word`.
  - **Pictures** are looked at with the requester's own rights (the export is theirs alone): the read check, a plain file
    up to 20 MiB, not on the download-only list. They are read only inside the build, by their full signature
    (`engine/pptx.ts extOf`), and only while they are still the file that was looked at. A picture the requester
    cannot read is drawn as an empty dashed frame, and a logo they cannot read is left out. Before any renderer sees the
    content, such a picture loses its path (`maskContentPictures`; its alt text stays), so no path, folder or file name
    of it can reach the PowerPoint file, the PDF or a Word writer's file, and no error body names a picture. Grant readers
    of the share PR (#1323, `openDoc` via `'grant'`) get exactly this, as the viewer's `maskPictures` does for `/pages`;
    their own test comes with #1323 (TODO in `export.ts` and the export test). A WebP is not used in
    PowerPoint, because Apple's renderers show it as an empty box.
  - **Cache:** `<data>/artifact-exports/<doc id>/<version>-<key>.<ext>` (0700 / 0600, outside the team folder). The key
    is a hash of the version's bytes, the template and its version, the format, the language and, for each picture
    the content uses, its identity as the requester may use it (device, inode, size, mtime and ctime in ns, or none).
    No picture is read or hashed to find a kept file. Two people with the same view of the pictures share one file,
    and a kept file never carries a picture to someone who cannot read it. A download touches the file.
    - **Bounds:** each artifact keeps its newest 8 files, and all together stay under 2 GiB (`MYCEL_ARTIFACT_EXPORT_CACHE_MB`),
      the least recently downloaded going first (checked after each build).
    - `pruneArtifactExports` (at start and daily) also removes files not downloaded for 30 days, files of versions no
      longer kept, leftover parts, and the folders of artifacts whose row is dead or gone.
  - **Limits:** a person makes at most 60 download requests a minute, kept files included. A build waits in the print
    queue (`renderSlot`): one running and one waiting per person, the server's print parallelism, and the heavy-job
    budget. A full queue is 503 `busy`. A person may start 20 builds in 10 minutes (§7.4): checked before the queue,
    counted only when a build starts in its slot, so a busy, cancelled or second-tab request is not counted. A request
    that the browser cancels leaves the queue, or stops typst or the print through the request's signal. Inside the
    slot the artifact is opened again and its pictures looked at again as the requester, so access lost while waiting
    refuses the build or draws that picture as an empty frame.
  - **Audit:** `artifact.export` with the format, the version and whether the file was kept (§6.5), on every download,
    a file another tab built while this one waited included. The audit screen has its words in all six languages.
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
- **Left out:** the documents' and dashboards' typst sources and the Word writer (with D1 and B1, which only fill
  `print.typst` and `word`), PNG export, export from the chat
  card, a real-PowerPoint check on Windows and a Mac (manual, before release).
- **Tests:** `tests/unit/artifacts-export-api.test.ts` covers the owner, a project member, a read-only member (can
  download), a non-member and a guest (404), Fetch Metadata, an old version and one no longer kept, a confidential
  chat's version (its words nowhere in the file), the PowerPoint file's slides, native charts and tables and embedded
  fonts (entries hashed), the PDF's page count, pictures (readable, unreadable as a frame, a bad signature, quarantined
  bytes, a picture lost during the wait), the cache per version and per picture set, cancel, the per-person cap, the
  build limit (busy and cancel not counted), the request limit, two tabs (one build, two audit rows), HEAD, the file
  name (RLO, `../`, zero-width, device names, an emoji at the cut), the per-artifact and byte bounds, and pruning.
  A test dashboard's PDF comes from its typst source (2 pages); a test document's Word writer gets the version's date,
  the title, the language and the picture reader, and the document gets no PDF without a typst source. tests/security has the route in the matrix. Web unit: `test/unit/artifact-docs.test.ts`;
  e2e: `test/e2e/artifact-viewer.spec.ts` downloads PowerPoint and PDF from the viewer and shows the busy toast.
- **No migration.**
- **Version impact:** minor. A new route and the viewer's Download menu.
