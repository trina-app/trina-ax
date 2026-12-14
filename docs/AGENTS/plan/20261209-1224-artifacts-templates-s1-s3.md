# Artifacts templates S1 (보고·발표) and S3 (주간 보고), with native tables and charts in our PPTX writer

- Date (UTC): 2026-12-09 12:24
- Branch: `feat/artifacts-templates-s1-s3` (stacked on #1310 `feat/artifacts-content-model`; merges after it)
- Status: done
- Where: `server/src/artifacts/` (templates, engine). Why: the artifacts design's phase 1 PR 4
  ([docs/design/artifacts.md](../../design/artifacts.md) §3.3, §4, §5, §8, §11)
- Version impact: minor. The AI can now make decks from two built-in templates, which turns the `artifact_doc` tool
  on in production.

## Goal

People ask in chat for a report deck or a weekly status deck and get a branded, editable deck. The AI fills named
slots, and the server lays them out once on the engine's display list. The same list is drawn as the HTML preview,
the PowerPoint file (with native, editable tables and charts) and the PDF (typst).

## Scope

In:
- S1 보고·발표: cover, agenda, section, bullets (title + bullets), two-column, chart (chart + takeaway), table,
  closing.
- S3 주간 보고: cover, done/next/risks, status (a RAG table), timeline, closing.
- Brand tokens through the engine: primary and secondary colours, font family, logo, footer (text, page numbers,
  "대외비"), and the paper/ink/brand look. One adapter from `brandTokens()` (#1307) to the engine's `BrandTokens`.
- Display list: a `table` item (cells already laid out) and a `chart` item (the drawn marks plus the chart's data).
  HTML and typst draw their expansion into rects, lines, paths and text. PPTX writes a native `a:tbl` and a native
  chart part (`c:chartSpace` + its own workbook for Edit Data).
- Charts: bar, line, donut, stacked bar. They follow shadcn/Recharts patterns: dashed horizontal grid, no axis lines,
  muted tick labels, rounded bar ends, a legend of small squares, and series colours from the brand.
- Korean: our line breaks (`keep-all`), `eaLnBrk="0"` in table cells, and the east-Asian font on every run.
  Overflow in fixed boxes (table cells, takeaway, timeline labels) becomes a layout problem with a path and a reason.
- Register S1 and S3 at start, so the catalogue has templates and the tool and app-map line turn on. The T0 test
  template stays test-only.

Out: the viewer, `/a/<id>`, thumbnails and exports (PRs 5, 6, 9); D1 and B1 (PR 10); safe auto-fixes (§4.2 split or
shrink); embedding a font other than Pretendard (Noto Serif KR is named, not embedded, until it is bundled).

## Steps

1. Engine: `table` and `chart` items in `display.ts`, `expand()` for html/typst/vector, native table + chart in
   `pptx.ts` (chart XML in `engine/chart-xml.ts`, the workbook from `tools/office-chart.ts chartWorkbook`).
   An optional deck font (`Rendered.font`) in the three renderers. Without it, output is as before, so the intro-deck
   goldens stay unchanged.
2. `server/src/artifacts/templates/`: `theme.ts` (tokens → palette), `chrome.ts` (title, footer, logo, page number),
   `chart.ts` (chart geometry), `table.ts` (table geometry with the fitter), `s1.ts`, `s3.ts`, `index.ts` (register).
3. Register them at server start (where the tools are registered), so `hasArtifactTemplates()` is true.
4. Tests: per-layout display-list, HTML and PPTX-entry hashes (Korean and English fixtures), overflow problems, a
   native table and chart in the PPTX, an `artifact_doc` create → read round trip on S1, intro-deck golden unchanged.
5. Screenshots for the owner in `/tmp/artifacts-s1s3/` (HTML, PDF pages, and LibreOffice render of the PPTX).

## Decisions

- New: `docs/decisions/20261209-artifacts-templates-s1-s3.md` covers native charts (our XML plus an embedded
  workbook), the table and chart display items, server-drawn shadcn-style charts in the preview instead of Recharts
  in the frame, and the deck font.

## Risks

- PowerPoint is strict about chart and table XML. Check it with LibreOffice here. Real PowerPoint on Windows and Mac
  is the §8 manual pass (PR 9).
- Display-list changes must leave the intro deck's hashes as they are (`b-intro-deck-golden`).
- No migration. No UI change in the web app. The tool becomes visible to the AI in production.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`, the artifacts unit tests,
`b-intro-deck-golden`, and tests/security.

## Result

Built as planned. S1 has eight layouts and S3 has five, in `server/src/artifacts/templates/`. They are registered
with the `artifact_doc` tool, so production offers it. The display list gains `table` and `chart` items. The
PowerPoint writer writes native tables and native charts (bar, line, donut, stacked bar), each chart with its own
workbook. The deck font reaches all three outputs. Without the font, the intro deck's golden hashes are unchanged.

Differences from the plan:
- The chart XML lives in `engine/chart-xml.ts`, not `office-chart.ts`'s `docChartXml`. It needs the theme's colours,
  the drawn axis scale and the deck's face. The workbook still comes from `chartWorkbook`.
- The tool registers the built-in templates when it is registered (`registerArtifactDoc`), so the server's start
  path does not change.
- The fixed words (목차, 대외비, status words) follow the deck's own language: Korean when any text in the deck is
  Hangul. The layout has no locale input.

Screenshots for the owner's review (HTML, PDF pages, and LibreOffice renders of the PPTX) were made outside the repo.
