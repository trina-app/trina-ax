# The rest of the starter templates: S2, D2, D3, D4, B2 on D1's and B1's renderers; per-template document blocks

- Date: 2026-12-10
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-templates-rest (artifacts phase 1, PR 12; design `docs/design/artifacts.md` §3.3, §4, §5,
  §8, §11; stacked on #1318)
- Plan: [20261209-1956-artifacts-templates-rest](../AGENTS/plan/20261209-1956-artifacts-templates-rest.md)

- **Ask:** the rest of phase 1's starter set: S2 KPI·데이터, D2 제안서, D3 회의록, D4 SOP / 업무 매뉴얼 and B2 프로젝트
  트래커, each an original design on the brand kit, as strict as S1, S3, D1 and B1.
- **Rule:**
  - **Documents keep one block model** (§3.3) and it grows eight block types: `facts`, `timeline`, `budget`,
    `decisions`, `actions`, `steps`, `raci`, `revisions`. A template says which it takes, which it needs and which one
    comes first (`ArtifactTemplate.blocks`; absent: D1's eight, so D1 refuses the new ones and its catalogue line does
    not change). `validate.ts` reports a block a template does not take at `blocks[i].t`, a missing one at `blocks`.
    - D2: + facts, timeline, budget; needs budget and signature.
    - D3: + facts, decisions, actions; needs facts (first) and actions.
    - D4: + facts, steps, raci, revisions; needs steps and revisions.
  - **One renderer for all documents:** D1's plan and its three outputs (`planDoc`, the static preview, the typst PDF,
    the Word file) take a `DocStyle`: the first page (D1's cover sheet, D2's sheet with a band in the cover colour, D4's
    document-control sheet with the newest revision, D3's memo head with no cover sheet), contents on or off (off for
    D3), and the page-limit wording. D1's outputs are byte-identical (its golden hashes did not move).
  - **A budget's total row is the server's sum** of its number columns. A number written as text in a column of
    numbers is a problem at that cell, so a total always adds up what the table shows.
  - **RACI** is checked in the schema: one cell per role, only R, A, C, I (joined by "/"), exactly one A and at least
    one R a row.
  - **Action items** have four states (todo, doing, done, late) shown as chips in the status colours (todo neutral).
  - **S2** is a slide template on the engine (preview, PPTX with native tables and charts, typst PDF): cover,
    big-number, chart, table, comparison (the difference shown only when both are numbers in one unit), closing.
  - **B2** runs on B1's `layoutBoard` through a `BoardSpec` (tile widths, its own tiles, a top stripe): kpi (B1's),
    a status donut in the state colours, a burndown with the plan series dashed, a task table with state chips
    (`layoutTable`'s new `chip` option), and a vertical milestone timeline. B1's output is byte-identical.
  - **Security:** every content string reaches typst as a string literal (`lit`), colours as checked `#rrggbb`;
    DOCX keeps the per-file chart-marker nonce; no Word field is built from content (only the contents' TOC field and
    its page references). The hostile-text test covers every field of every new block, slide and tile in HTML, typst
    and Word.
- **Why:** one block model keeps `read` and `edit` (JSON patches) the same for every document; per-template allow
  lists give the AI a short, exact catalogue line and exact problems. Reusing #1318's renderers keeps one typst and
  one Word path to review.
- **Not done here:** export routes and the Download menu (#1317), a dashboard as PPTX (phase 1b), team templates
  (phase 2).
