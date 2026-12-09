# D1 (report) prints from HTML with Paged.js and writes Word with `docx`; B1 (KPI dashboard) is one display-list page

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-templates-d1-b1 (artifacts phase 1, PR 10; design `docs/design/artifacts.md` §3.3, §4, §5,
  §8, §11)
- Plan: [20261209-1714-artifacts-templates-d1-b1](../AGENTS/plan/20261209-1714-artifacts-templates-d1-b1.md)

- **Ask:** the first document and dashboard templates after S1 and S3: D1 보고서 and B1 KPI 대시보드, in the brand
  kit, with strict checks like the slides.
- **Rule:**
  - **Seam** (`server/src/artifacts/model.ts` `PrintRenderer`): a document or dashboard template gives `html` (the
    preview: static, no script), `problems` (its layout problems; `validate.ts` runs them after the fit step, as it does
    `engine.problems` for slides), and its PDF path: `printHtml` (a page for the headless browser) or `typst`; documents
    also give `docx`. Export routes (PR 9) choose among these; this PR adds no route.
  - **D1** (`templates/d1.ts`, `d1-docx.ts`): one plan measures every heading, table cell, chart label and the cover
    title with the engine's fitter at the page's sizes (A4 in CSS px), numbers the headings (1, 1.1, 1.1.1; a level 2
    needs a level 1 before it, a level 3 a level 2), the tables (표 n.) and figures (그림 n.), and estimates the pages
    (at most 40). Charts are the slides' chart code drawn into a 1200 × 560 box and inlined as SVG. The report is always
    on white paper with the kit's colours, face, logo and footer: it is printed.
  - **D1 PDF:** the same HTML with Paged.js (MIT, v0.4.3, inlined from the package's browser bundle) for page boxes,
    the running header (logo, title) and footer (footer text, 대외비, page number) and the contents' page numbers
    (`target-counter`). Paged.js needs scripts, so the print page is the only artifact page that runs one; it is HTML
    this server made from checked content with every string escaped. The browser must wait for
    `html[data-paged="done"]` before it prints (Chrome's command-line `--print-to-pdf` prints too early).
  - **D1 DOCX:** `docx` (dolanmiu, MIT, 9.16.2): Heading 1–3 styles, a TOC field filled from the headings (Word updates
    its page numbers), fixed-layout tables with a repeated header row, native charts through make_file's chart writer
    (`tools/office-chart.ts`; a stacked bar becomes side-by-side columns, a donut a pie), the cover on a first page
    without header, the header and footer on the rest, East Asian language ko-KR. The core dates are fixed so the same
    content gives the same entries.
  - **B1** (`templates/b1.ts`): one 1920 × 1080 page on the engine's display list, laid out by the template (head,
    rows of a 4-unit grid, footer), so it shares the slides' drawing, typst PDF and thumbnails. Tile widths: kpi 1,
    trend 2–4, breakdown 1–2, table 1–4; a row's tiles share its width by `w`. The trend's line gets a soft area
    (`drawChart` option `area`), the breakdown is horizontal bars (`drawBars`, the same bounds and `niceAxis`), the
    table is `layoutTable`'s `compact` form. B1 follows the kit's look (paper, ink, brand).
  - **Pictures** in these pages are inlined only when their bytes are a PNG, JPEG, GIF or WebP (`extOf`), and in the
    Word file only PNG, JPEG or GIF; anything else is left out.
  - **Language:** the fixed words follow the document's or dashboard's own text (`langOfText`), not table cells, chart
    labels or names.
- **Why:** §8 of the design names a print with Paged.js for documents and dashboards and `docx` for Word. A dashboard
  is a fixed page, which the display list already draws identically in the preview and typst; a flowing report is not.
- **Not done here:** export routes, cache and the Download menu (PR 9), the viewer (#1312), a dashboard as PPTX.
