# Artifacts: download as PowerPoint and PDF (exports, PR 9)

- Date (UTC): 2026-12-09 17:13
- Branch: `feat/artifacts-export` (stacked on #1312, `feat/artifacts-viewer`)
- Status: done
- Where: server/src/artifacts, shared/src/api/artifact-docs.ts, web/src/pages/ArtifactView.tsx. Why: the design's
  phase 1 PR 9 (docs/design/artifacts.md §8, §9, §11).
- Version impact: minor, a new feature (downloads of artifacts) with a new route.

## Goal

A person who can open an artifact at `/a/<id>` downloads the version they look at (or the newest) as an editable
PowerPoint file or a PDF, built on the server from the artifact's checked content, never from the browser's HTML.

## Scope

In:
- `GET /api/artifact-docs/:id/export/:format?version=n` (`pptx`, `pdf`, `docx`): the viewer's read check on the file
  (store.ts openDoc, the same 404 as a missing artifact), a version only as the versions list shows it (kept bytes, else
  404 version_gone), Fetch Metadata refusal, attachment with `<title> v<n>.<ext>` (title cleaned by store.ts
  `fileTitle`: no control or direction characters, no path characters), nosniff, sandbox CSP, `private, no-store`.
- Exporters per template, generic per kind (artifacts/export.ts): slides on the engine → PPTX (engine/pptx.ts:
  native tables and charts, Pretendard embedded, `EMBED_FONTS`, Q8) and PDF (engine/typst.ts in tools/isolate.ts,
  no network, time and memory caps); documents and dashboards with a `print` renderer → PDF from the server's
  headless print (files/html-pdf.ts); DOCX only for a template that brings a `docx` writer (none yet: D1 adds one).
  `meta.exports` lists what this server can build for the artifact.
- Pictures read with the requester's own rights, strict signature check (engine/pptx.ts extOf), quarantined bytes
  left out; a picture they cannot read is drawn as an empty frame.
- Cache per version under `<data>/artifact-exports/<doc id>/`, keyed by the version's bytes, format, language and
  the pictures used (so one person's picture never reaches another); unused for 30 days, or the artifact gone: removed.
- Limits: builds share the print queue (files/html-pdf.ts renderSlot: one build per person running and one waiting,
  2 on the server, the heavy-job budget); 20 builds per person per 10 minutes (§7.4; cached downloads are free); a
  request the browser cancels leaves the queue and stops typst or the print; typst 2 min / 1 GiB.
- Audit `artifact.export` (§6.5).
- Viewer: Download ▾ menu with PowerPoint and PDF (Word for document kinds with a writer), a "preparing" state on the
  button, an error toast, all 6 languages.
- Security matrix entry, route coverage, API docs.

Out: Paged.js running headers for documents (with D1), the DOCX writer (with D1), PNG export, the `artifact_doc` tool
(the design does not ask it for a download link, so it stays as it is).

## Steps

1. Plan (this commit).
2. shared: the route, `ArtifactDocExport` filled.
3. server: artifacts/export.ts (formats, builders, cache, limits), the route, meta.exports, audit.
4. web: Download menu, progress, toast, i18n.
5. Tests: API (roles, versions, cache, cancel, names), PPTX contents, PDF pages, web unit + e2e, security case.
6. Decision file, changes/artifacts-export.md, `bun run docs:api`, screenshots.

## Decisions

`docs/decisions/20261209-artifacts-export.md`: exports are built per version and requester-visible pictures, cached
by content key outside the team folder, and share the print queue.

## Risks

- No migration. Permissions: every build opens the artifact as the requester; the cache key includes the picture
  bytes they could read, so a cached file never carries a picture to someone who cannot read it.
- typst missing (a Mac without Homebrew typst): PDF is not offered for slides; PPTX always is.
- Big PPTX (embedded fonts, about 8 MB): streamed from the cache file.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`,
tests/unit/artifacts-export*.test.ts, web unit and e2e for the viewer, tests/security one suite at a time.

## Result

Done as planned. One route (`GET /api/artifact-docs/:id/export/:format`) instead of one per format; the formats are
a path parameter checked against the template's exporters. No Paged.js and no Word writer yet (no document template
ships). The PowerPoint file opened in LibreOffice shows the native chart and table; the PDF has one page per slide.
