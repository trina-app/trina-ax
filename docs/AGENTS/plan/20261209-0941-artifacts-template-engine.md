# Artifacts phase 1, PR 2: the template engine, with the intro deck moved onto it

- Date (UTC): 2026-12-09 09:41
- Branch: `feat/artifacts-template-engine`
- Status: done
- Where: server/src/artifacts/engine/ (new) and server/src/intro-deck/. Why: the artifacts design (PR #1300,
  `docs/design/artifacts.md` §2, §3.3, §8, §11 PR 2) builds every template on the deck's display list and renderers
- Version impact: none. A refactor: no route, tool, file or output changes for anyone

## Goal

The intro deck already does what artifacts need: checked slots become one display list, and that one list is drawn
as the HTML preview, the PowerPoint file and the PDF. This PR takes the parts that do not depend on the deck (the
display list, the text fitter, the three renderers and what they use) out of `server/src/intro-deck/` into a reusable
engine at `server/src/artifacts/engine/`, so the next templates (S1, S3, D1, B1) reuse them. The intro deck then runs
on the engine with **no visible change**: the same HTML, the same PowerPoint bytes and the same PDF.

## Scope

In:

- `server/src/artifacts/engine/`: the display list types (`display.ts`), the fitter (`text.ts`), the HTML, PPTX and
  typst renderers, the typst picture renderer (`raster.ts`), and their helpers (PNG, grounds, vector paths, EOT fonts,
  icons, the bundled Pretendard folder).
- A small template contract (`template.ts`): a template lays its document out into a display list; the engine draws
  that list. It takes a `tokens` input, the seam where the brand kit (parallel PR `feat/artifacts-brand-kit`) plugs in.
  No caller passes tokens yet.
- The intro deck as the first template (`server/src/intro-deck/template.ts`); `build.ts`, `files.ts` and the review
  draw through the engine.
- Golden tests first, in their own commit before the move: hashes of the HTML preview, each slide page, the PPTX (with
  and without embedded Pretendard), and the typst source and files of fixed v1 and v2 decks in all three themes.

Out: new templates, the content model and the `artifact_doc` tool (PR 3), brand kit wiring (parallel PR), native
tables and charts in the PPTX writer (PR 4), any route, tool or web change.

## Steps

1. This plan.
2. Golden test `tests/unit/b-intro-deck-golden.test.ts` with its snapshot, on the code as it is.
3. `git mv` the generic modules into `server/src/artifacts/engine/`, split the display list types out of
   `intro-deck/layout.ts`, make the renderers take any display list (`{ slides }`), add `template.ts` and the deck's
   template, and point every import (server and tests) at the new places.
4. The golden test passes with its snapshot unchanged (only its import lines change); the PDF bytes compared before and
   after with the local typst.
5. Decision file, PR.

## Decisions

`docs/decisions/20261209-artifacts-template-engine.md`: engine extracted, deck unchanged; what is engine and what stays
deck.

## Risks

- A byte changes in an output: the golden test catches the HTML, PPTX and typst source; the PDF is compared by hand
  before and after (typst versions differ between machines, so its hash is not in the snapshot).
- Imports from other areas (`chat/forget.ts`, `routes/intro-deck.ts`, `tools/index.ts`, security cases): they keep
  importing the deck's own modules, which stay.
- No migration, no permission, no i18n change.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, every `tests/unit/b-intro-deck*.test.ts`, the
golden test, `tests/unit/b-shared-chat-intro-deck.test.ts` and the intro deck security cases. There are no web tests
for DeckProgress, and this PR changes nothing in web/.

## Result

Built as planned. The engine is at `server/src/artifacts/engine/` (display, text, html, pptx, typst, raster, vector,
grounds, png, eot, fonts, template). The deck's template is `server/src/intro-deck/template.ts`. What differs from the
plan: `icons.ts` stayed in the deck, because the Lucide notices and `scripts/gen-deck-icons.ts` name its path.
`RenderOptions.look` in raster.ts was dropped: no caller passed it, and typst never read it. The golden snapshot is
unchanged after the move. The 14 PDFs compiled with the local typst 0.15.1 are identical before and after. PR: see the
branch's pull request into `dev`.
