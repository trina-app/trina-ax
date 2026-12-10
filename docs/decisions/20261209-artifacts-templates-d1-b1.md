# D1 (report) and B1 (KPI dashboard) print through typst; D1 writes Word with `docx`

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-templates-d1-b1 (artifacts phase 1, PR 10; design `docs/design/artifacts.md` §3.3, §4, §5,
  §8, §11)
- Plan: [20261209-1714-artifacts-templates-d1-b1](../AGENTS/plan/20261209-1714-artifacts-templates-d1-b1.md)

- **Ask:** the first document and dashboard templates after S1 and S3: D1 보고서 and B1 KPI 대시보드, in the brand
  kit, with strict checks like the slides.
- **Rule:**
  - **Seam** (`server/src/artifacts/model.ts`): `PrintRenderer` gives `html` (the preview: static, no script), an
    optional `problems` (its layout problems; `validate.ts` runs them after the fit step, as it does `engine.problems`
    for slides) and `typst` (the PDF: source and files, compiled by the export in its isolation). The Word writer is
    `ArtifactTemplate.word` (`DocxWriter`, as #1317 expects: the export offers Word only when a template has one), and
    takes `created`, the version's date. All three take `tokens` and `read` as S1/S3 do. This PR adds no route.
  - **D1** (`templates/d1.ts`): one plan measures every heading, table cell, chart label and the cover title with the
    engine's fitter at the page's sizes (A4 in CSS px), numbers the headings (1, 1.1, 1.1.1; a level 2 needs a level 1
    before it, a level 3 a level 2), the tables (표 n.) and figures (그림 n.), and estimates the pages (at most 40).
    Charts are the slides' chart code drawn into a 1200 × 560 box and inlined as SVG. The report is always on white
    paper with the kit's colours, face, logo and footer: it is printed.
  - **D1 PDF: typst, not Paged.js** (`templates/d1-typst.ts`, review of #1318). The server's HTML print
    (`files/html-pdf.ts`) turns JavaScript off for every page on purpose, so a Paged.js page could never run there, and
    a print mode with scripts on would put V8 on the print path. typst already has what a report needs: the running
    header (logo, title) and footer (footer text, 대외비, page counter) on every page after the cover, `outline()` for
    the contents with page numbers, tables that break over pages with their header repeated, figures, callouts, the
    signature row and A4 pages. Every content string is a typst string literal in code mode (`engine/typst.ts` `lit`),
    colours are checked `#rrggbb`, charts are the preview's SVG as image files (their texts drawn with typst's fonts),
    and Hangul words are boxed so a line never breaks inside one (the preview's keep-all).
  - **D1 DOCX:** `docx` (dolanmiu, MIT, 9.16.2): Heading 1–3 styles, a TOC field filled from the headings (Word updates
    its page numbers), fixed-layout tables with a repeated header row, native charts through make_file's chart writer
    (`tools/office-chart.ts`; a stacked bar becomes side-by-side columns, a donut a pie), the cover on a first page
    without header, the header and footer on the rest, East Asian language ko-KR, `pageBreakBefore` for the contents
    and the body. A chart's place is a marker paragraph with a random nonce per file (make_file's rule): content equal
    to a marker stays text. The core dates are the version's (`created`; else a fixed date).
  - **B1** (`templates/b1.ts`): one 1920 × 1080 page on the engine's display list, laid out by the template (head,
    rows of a 4-unit grid, footer), so it shares the slides' drawing, typst PDF and thumbnails. Tile widths: kpi 1,
    trend 2–4, breakdown 1–2, table 1–4; a row's tiles share its width by `w`. The trend's line gets a soft area
    (`drawChart` option `area`), the breakdown is horizontal bars (`drawBars`, the same bounds and `niceAxis`), the
    table is `layoutTable`'s `compact` form. B1 follows the kit's look (paper, ink, brand).
  - **Pictures** in these pages are inlined only when their bytes are a PNG, JPEG, GIF or WebP (`extOf`), and in the
    Word file only PNG, JPEG or GIF; anything else is left out.
  - **Language:** the fixed words follow the document's or dashboard's own text (`langOfText`), not table cells, chart
    labels or names.
- **Why:** §8 of the design named a headless print with Paged.js for documents; the print path stays script-free
  instead (see above), and typst, which the slides' PDF already uses, lays out a flowing report too. A dashboard is a
  fixed page, which the display list already draws identically in the preview and typst. `docx` for Word, as §8 says.
- **Not done here:** export routes, cache and the Download menu (#1317), the viewer (#1312), a dashboard as PPTX.
