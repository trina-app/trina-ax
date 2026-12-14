# Artifacts templates, the rest of the starter set: S2, D2, D3, D4, B2

- Date (UTC): 2026-12-09 19:56
- Branch: `feat/artifacts-templates-rest` (stacked on #1318 `feat/artifacts-templates-d1-b1`)
- Status: done
- Where: `server/src/artifacts/` (templates, the document block model, the catalogue). Why: the artifacts design's
  phase 1 PR 12 ([docs/design/artifacts.md](../../design/artifacts.md) §3.3, §4, §5, §8, §11)
- Version impact: minor. The AI can make five more kinds of artifact from new built-in templates.

## Goal

After S1, S3, D1 and B1, people can ask for the other common business artifacts and get a branded one: a KPI deck, a
proposal, meeting notes, an SOP / work manual and a project tracker dashboard. The AI writes checked content, never
markup; the server draws it with the renderers #1314 and #1318 already have.

## Scope

In:
- **S2 KPI·데이터 deck** (slides, engine display list → preview, PPTX with native tables and charts, PDF): cover,
  big-number, chart + takeaway, table, comparison (two numbers side by side, with the difference), closing. Its own
  look: a cover with rising bars instead of S1's rings, numbers set large in the brand colour.
- **Documents share D1's renderer** (`planDoc` → HTML preview, typst PDF, DOCX through `t.word.docx`), made general
  with a per-template **style** (cover kind, contents on or off, heading numbers) so D1's output stays byte-identical
  (its golden hashes must not move).
- **New document blocks**, each allowed only by the templates that name it (`ArtifactTemplate.blocks`: allowed and
  required block types; D1 keeps exactly its eight and its catalogue line):
  - `facts` (label / value rows: a proposal's client and period, a meeting's date, place and attendees, an SOP's
    owner and effective date),
  - `timeline` (when / what / status?), `budget` (a table whose number columns get a computed total row),
  - `decisions` (numbered decisions), `actions` (task, owner, due date, status chip),
  - `steps` (numbered steps with an optional note and warning), `raci` (tasks × roles, R/A/C/I, exactly one A a task),
    `revisions` (version, date, author, change).
- **D2 제안서**: proposal cover; blocks + facts, timeline, budget (required), signature (required).
- **D3 회의록**: no cover and no contents: a memo head (title, facts block of date / place / attendees) on page 1;
  blocks + facts (required, first), decisions, actions (required).
- **D4 SOP / 업무 매뉴얼**: a document-control cover (doc no., version, effective date); blocks + facts, steps
  (required), raci, revisions (required).
- **B2 project tracker** (dashboard on B1's layout code): kpi, status (a donut in the status colours), burndown (a line
  chart with the plan dashed), tasks (a table with status chips), milestones (a vertical timeline with status dots).
- Every template validates strictly with exact problem paths (schema, fit, layout), follows `langOf` (visible text
  only, > 30 % Hangul), the bounded charts and `niceAxis`, `extOf` for pictures.
- Security: content reaches typst only as string literals (`lit`), DOCX chart markers keep the random nonce, no field
  codes from content; #1318's every-field hostile test extended to every new block and tile.
- Catalogue registration and the prompt pins re-recorded (only the catalogue text changes).

Out: export routes and the Download menu (#1317), a dashboard as PPTX (phase 1b), team templates (phase 2).

## Steps

1. Plan (this file).
2. Model: the new block types in the document shape, `ArtifactTemplate.blocks`, the check in validate.ts, the
   catalogue line per document template.
3. Generalise d1.ts / d1-typst.ts / d1-docx.ts with a style and the new blocks; D1 hashes unchanged.
4. D2, D3, D4 (style + allowed blocks + their own checks); S2 (s2.ts); B2 (b2.ts on b1.ts's layout).
5. Register, catalogue, prompt pins.
6. Tests: golden per template in Korean and English, overflow cases, hostile text in every field, create and read
   through `artifact_doc`, an end-to-end typst compile per document and dashboard; on `bunx bun@1.3.12` and local Bun.
7. Screenshots for the owner in /tmp/artifacts-rest/: HTML preview, PDF pages, DOCX through LibreOffice.
8. Decision file, `changes/artifacts-templates-rest.md`, PR into `dev` stacked on #1318 (not enqueued: owner's
   visual review first).

## Decisions

- Documents keep one block model (§3.3) and grow block types; a template says which it allows and needs, so the AI
  gets a clear catalogue line and a strict problem ("blocks[4]: D3 has no budget block").
- Budget totals are computed by the server from number cells, never written by the AI, so they always add up.

## Result

- S2, D2, D3, D4 and B2 registered; D1's and B1's golden hashes unchanged; the prompt pins changed only in the
  catalogue text.
- Tests: `tests/unit/artifacts-templates-rest.test.ts` (golden ko/en per template, rules, overflow, budget totals,
  hostile text in HTML, typst and Word, create/read through `artifact_doc`, a real typst compile per document and the
  dashboard), on Bun 1.3.12 and local Bun.
- Screenshots: `bun tests/demo/artifacts-rest-shots.ts` → /tmp/artifacts-rest/.
- Known and left: B1's KPI tile draws a unit close to a wide tabular number ("15주"); it is B1's code, unchanged here
  so B1's hashes stay.
