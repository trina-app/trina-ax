# S1 and S3 are the first built-in slide templates, with native tables and charts in our own PowerPoint writer

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-templates-s1-s3 (artifacts phase 1, PR 4; design `docs/design/artifacts.md` §3.3, §5, §8,
  §11; stacked on PR #1310)
- Plan: [20261209-1224-artifacts-templates-s1-s3](../AGENTS/plan/20261209-1224-artifacts-templates-s1-s3.md)

- **Ask:** the owner wants artifacts fast. PR 4 adds the first two templates: S1 보고·발표 (report or pitch deck) and
  S3 주간 보고 (weekly status). Each is an original design on the brand kit, and it renders to the preview, the
  PowerPoint file and the PDF. The PowerPoint file has native, editable tables and charts.
- **Rule:**
  - **Templates** (`server/src/artifacts/templates/`): S1 has the layouts cover, agenda, section, bullets, two-column,
    chart (a chart with its takeaway), table and closing. S3 has cover, update (done / next / risks), status (a RAG
    table), timeline and closing. Each layout lays its slots out once on the engine's display list.
    `templates/index.ts` registers both with the `artifact_doc` tool, so production offers the tool and the app map
    names artifacts. The T0 test template stays in tests only.
  - **Brand**: `paletteOf` takes the engine's `BrandTokens` and calls the brand kit's own `brandTokens()` (#1307), so
    every colour follows its contrast rules: text at 4.5:1 and marks at 3:1. `engineTokens` maps a kit to the
    engine's tokens. The tokens carry the logo's size (`logoInfo`), because a layout reads no files. On the ink look,
    and on a cover or section ground, the logo is drawn in the text colour. With no kit, the deck uses Trina's neutral
    ink on the paper look.
  - **Fixed words** (목차, 핵심, 대외비, the status words) are Korean when any text in the deck is Hangul, and English
    otherwise. A status always shows its word, never only a colour.
  - **Display list**: two new items. `table` holds cells already laid out: each cell's box, fill and fitted text, plus
    the row rules. `chart` holds its drawn marks (`draw`) and its data (`data`: series colours, the axis scale). The
    preview and the PDF draw their parts (`flat`). PowerPoint writes one native table (`a:tbl`, no table style, every
    look in the cells, `eaLnBrk="0"` and the east-Asian face on every run). Each chart is a native chart part
    (`engine/chart-xml.ts`) with its own workbook (`tools/office-chart.ts chartWorkbook`), so Edit Data works. The
    chart uses the drawn axis scale, the theme's series colours, dashed light gridlines and no axis lines. Kinds:
    bar, line, donut and stacked bar.
  - **Charts in the preview** follow shadcn/ui's Recharts pattern in look: rounded bar ends, dashed horizontal grid,
    muted ticks, a legend of small rounded squares, and a donut with its total in the middle. The server draws them as
    display list items, not with Recharts in the frame, so the preview, the PDF and the slide thumbnail draw the same
    geometry, and a no-script view (§9) shows them too.
  - **Deck face** (`Rendered.font`): the brand kit's font names every run in the three outputs: CSS stack, typst font
    list, and PowerPoint latin/ea/cs plus the theme's font scheme. Only Pretendard is embedded. Noto Serif KR is not
    bundled yet, so it is named but not embedded. Lines are still measured with Pretendard and keep 10 % room. Without
    `font`, every output is byte for byte the same as before, and the intro deck's goldens still pass.
  - **Overflow**: text in a fixed box is fitted by the engine's fitter. A text that does not fit is still drawn, so
    the preview shows it, and the layout reports a problem with its exact path: a table cell
    (`slides[6].slots.table.rows[2][0]`), a chart label, a takeaway, a timeline label, points that run below the
    slide's area, or a status table with no status. `validateArtifact` stops the save on these, as on any layout
    problem.
  - **Free-roam demo**: `artifact_doc` stays on the refused list (`demo/guard.ts`, put there by #1310) at least until
    the viewer (PR 5) can show a visitor the result. The app map already names no artifacts in a demo.
- **Left out:** §4.2's safe auto-fixes (split a list onto a new slide, cut a table into "계속" pages); a font file for
  Noto Serif KR; the visual diff test against a LibreOffice render in CI (the PNGs are made by hand for review here).
- **Tests:** `tests/unit/artifacts-templates-s1s3.test.ts` covers every layout in Korean and English, with hashes of
  the display list, HTML, PowerPoint entries and typst source; overflow paths; the native table and charts with
  their workbooks; and `artifact_doc` create → read on S1. `b-intro-deck-golden` is unchanged.
- **Version impact:** minor. The AI can make decks from templates.
