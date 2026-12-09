# Artifacts templates D1 (보고서) and B1 (KPI 대시보드)

- Date (UTC): 2026-12-09 17:14
- Branch: `feat/artifacts-templates-d1-b1`
- Status: done
- Where: `server/src/artifacts/` (templates, validate, model's print seam). Why: the artifacts design's phase 1 PR 10
  ([docs/design/artifacts.md](../../design/artifacts.md) §3.3, §4, §5, §8, §11)
- Version impact: minor. The AI can make a report document and a KPI dashboard from two new built-in templates.

## Goal

People ask in chat for a report or a KPI dashboard and get a branded one, the same way S1 and S3 give decks. The AI
writes checked content (blocks for the report, tiles for the dashboard), never markup, and the server draws it.

## Scope

In:
- **D1 보고서** (document): a cover (logo, title, date, author, document number), a table of contents, numbered
  headings (1, 1.1, 1.1.1), paragraphs, bullet lists, tables ("표 n."), charts as figures ("그림 n."), callouts,
  a signature row, page breaks; a running header with the logo and the title, and a footer with the brand footer
  text, "대외비" and page numbers. A4 portrait.
  - HTML preview: static, no script, a column of A4 sheets for the screen.
  - PDF: typst (changed in review: the server's HTML print runs no script, so Paged.js could not run there): the
    running header and footer, page numbers, and the contents with page numbers through `outline()`.
  - DOCX: `docx` (dolanmiu, MIT): Word heading styles, a TOC field, real tables with a header row, native charts
    (the existing `tools/office-chart.ts` writer, editable data), the logo in the header and the footer with page
    numbers. Fixed dates and part names, so the same content gives the same entries.
- **B1 KPI 대시보드** (dashboard): one 16:9 page on the engine's display list (1920 × 1080) laid out by the template:
  a head (title, filters as chips, logo), KPI tiles (value, delta with its direction, label), a trend chart (line with
  an area under it, or bars), a breakdown (horizontal bars, or a donut) and a top-N table, packed on a 4-unit grid
  (`w` 1–4). HTML preview: the page's static markup (no pager script). PDF: typst from the same list (§8 allows print
  or typst; typst is already the deck's and is deterministic). Light and dark follow the brand kit's look.
- Charts and tables reuse #1314's code (`templates/chart.ts`, `templates/table.ts`): the same bounds, `niceAxis`
  guards and fitted labels. New: horizontal bars and an area under a line, both optional, so S1 and S3 stay as they
  are (their golden hashes do not move).
- Validation as strict as S1/S3: the print templates report layout problems with exact paths (`blocks[3].rows[2][1]`,
  `tiles[4].slots.chart.labels[0]`, `tiles[2].w`), the page budget (D1 ≤ 40 pages, B1 one page), and pictures by
  their magic bytes (`extOf`) when they are inlined or written to DOCX.
- The fixed words follow the visible language (`langOf` over the document's or dashboard's own text, not table
  cells, chart labels or names).
- Register D1 and B1 in the catalogue; re-record the prompt pins (`PIN_RECORD=1`): only the catalogue text changes.
- New dependency: `docx` (MIT; fflate and nanoid at run time), in server/package.json, NOTICE and docs/THIRD-PARTY-NOTICES.md.

Out: export routes, caching and the Download menu (#1317 wires these renderers); the viewer (#1312 is not on dev); a
dashboard as PPTX (phase 1b); Noto Serif KR embedded anywhere (named, as in S1/S3).

## Steps

1. Plan (this file).
2. Model seam: `PrintRenderer` gets `problems()` (layout problems for validate.ts) and the print outputs; validate.ts
   calls it after the fit step, as it does `engine.problems` for slides.
3. `templates/print.ts`: shared print helpers (A4 grid in px, CSS tokens from the palette, chart items to inline SVG,
   pictures inlined by sniffed type), and `langOf` per kind on one `langOfText`.
4. `templates/d1.ts` (layout check, HTML), `templates/d1-typst.ts` (PDF) and `templates/d1-docx.ts` (DOCX).
5. `templates/b1.ts` (layout on the display list, HTML, typst PDF source).
6. Register, catalogue, prompt pins.
7. Tests: golden hashes per layout in Korean and English (HTML strings, display list, typst source, DOCX entries),
   overflow and bounds cases, `langOf`, the DOCX's headings / tables / footer, create and read through `artifact_doc`;
   on `bunx bun@1.3.12` and local Bun.
8. Screenshots for the owner in /tmp/artifacts-d1b1/ (`tests/demo/artifacts-d1b1-shots.ts`): the HTML preview, every
   PDF page, the DOCX through LibreOffice.
9. Decision file, `changes/artifacts-templates-d1-b1.md`, NOTICE and third-party notices.

## Decisions

- `docs/decisions/20261209-artifacts-templates-d1-b1.md`: both PDFs are typst (D1 laid out by typst from the plan; the
  server's HTML print runs no script, so not Paged.js); B1 is laid out on the display list; D1 is always on paper (it
  prints), B1 follows the kit's look; the Word writer is `ArtifactTemplate.word`; DOCX charts are native through the
  make_file chart writer.

## Risks

- No migration. No new tool (the tool lists stay). Server code keeps Korean only in allow-listed word tables.
- No script anywhere: the preview is static and both PDFs are typst, compiled in the export's isolation.
- The DOCX is checked by reading it back (headings, tables, footer) and by a LibreOffice render for the owner; Word on
  Windows and a Mac is PR 9's manual check.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`,
`tests/unit/artifacts-templates-d1b1.test.ts`, the S1/S3 and tool tests, the prompt pin test, on Bun 1.3.12 and local.

## Result

Built as planned. Differences and findings:
- B1's table uses a new `compact` form of `layoutTable` (smaller type and rows): the slides' table did not fit a
  one-unit tile. The breakdown is horizontal bars (`drawBars`); the trend line gets an `area`. Both are options, so the
  S1/S3 golden hashes did not move.
- Review of #1318: Paged.js is gone. D1's PDF is typst (`templates/d1-typst.ts`): the server's HTML print runs no
  script by design. The Word writer moved to `ArtifactTemplate.word` (`DocxWriter`, as #1317 expects) and takes the
  version's `created`; the DOCX chart marker has a random nonce per file, so content cannot forge it.
- Word charts come from make_file's chart writer, in Office's default colours, not the brand's; a stacked bar is
  written as side-by-side columns and a donut as a pie (that writer has no stacked or doughnut type).
- A page break in a paragraph of its own left an empty page in LibreOffice; the contents and the body start with
  `pageBreakBefore` instead.
- Golden hashes of the pages are taken with pictures by team path (an inlined PNG's deflate bytes differ between Bun
  1.3.12 and 1.4); the DOCX entries are hashed by pixels.

