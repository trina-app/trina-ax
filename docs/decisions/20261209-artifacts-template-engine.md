# The artifacts engine is the intro deck's display list and renderers, moved out; the deck draws the same bytes

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-template-engine (artifacts phase 1, PR 2; design `docs/design/artifacts.md` §2, §3.3, §8,
  §11 in PR #1300)
- Plan: [20261209-0941-artifacts-template-engine](../AGENTS/plan/20261209-0941-artifacts-template-engine.md)

- **Ask:** the owner started artifacts phase 1. Its templates (slides, documents, dashboards) reuse what the intro deck
  already does: checked slots laid out once into a display list, and that one list drawn as the preview, the
  PowerPoint file and the PDF.
- **Rule:** `server/src/artifacts/engine/` holds the parts that do not depend on the deck:
  - `display.ts`: the display list (items, `Page`, `Rendered`, the 1920 × 1080 grid, `cropFor`).
  - `text.ts`: the fitter.
  - `html.ts`, `pptx.ts`, `typst.ts`: the three renderers. They take any `Rendered`, not the deck's `DeckOut`.
  - `raster.ts`: pages and pictures through typst (was `intro-deck/render.ts`).
  - `vector.ts`, `grounds.ts`, `png.ts`, `eot.ts`, `fonts.ts`: what the renderers use.
  - `template.ts`: the contract. A template has an id, a version and a kind, and `layout(doc, { tokens? })` gives
    the pages.

  The deck keeps its slots, checks, themes, figures, icons, review, build steps and routes, and becomes the first
  template (`intro-deck/template.ts`). The code moved without changes. Only imports changed, and the renderers'
  parameter types became the engine's.
- **Brand seam:** `BrandTokens` (`--brand`, `--brand-2`, `--ink`, `--paper`, `--line`, `--font`) is an optional input
  of `layout`. No caller passes it yet. The brand kit PR (`feat/artifacts-brand-kit`) makes the tokens, and the new
  templates read them. The deck keeps its colours from its own document.
- **Why byte-for-byte:** a deck's PPTX and PDF hashes are stored in `intro_decks` and recognise a deck put back as a
  source (`files.ts`, `spec.ts`). Any change to the bytes would also be a visible change. So a golden test came first,
  in its own commit: `tests/unit/b-intro-deck-golden.test.ts` with 14 fixed decks (v1 and v2, all three themes, a grey
  brand, Japanese). For each deck it hashes the display list, the HTML preview, each slide page, the PPTX (one deck
  with the embedded Pretendard), and the typst source and its files. The snapshot did not change in the move. The
  PDFs of all 14 were compiled with the same local typst before and after, and were identical.
- **Left out:** `icons.ts` stays in the deck, because the Lucide notices and the generator name its path. The deck's
  drawing helpers (`draw.ts`, `figures.ts`) also stay. The design's templates will share them only once a second
  template needs them.
- **Version impact:** none. Nothing changes for users or for the API.
- **Golden hashes (review of #1305):** the golden test hashes a PPTX's entries (name and uncompressed bytes, a PNG by
  its inflated picture), not the zip, because deflate output differs between Bun versions. For the same reason a Bun
  upgrade changes a built PPTX's bytes, so a stored PPTX hash from before the upgrade no longer matches a rebuilt deck.
