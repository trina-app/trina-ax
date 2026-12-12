# Artifacts from templates, saved in Drive: design document

- Date (UTC): 2026-12-09 09:15
- Branch: `docs/artifacts-design`
- Status: done
- Where: `docs/design/artifacts.md` and `docs/decisions/`. Why: the owner wants the direction written down and reviewed
  before any code (see docs/REPOSITORY-RULES.md).
- Version impact: none. Docs only, no product code.

## Goal

Write down how Trina AX makes slides, documents and dashboards from templates with the team's brand kit, saves them
in Drive with a link, shares them with view or edit, lets editors change them through the AI with version history,
and exports them to PPTX, PDF and DOCX. The owner (Dion) reads it on GitHub and decides the open questions.

## Scope

In: one design document (`docs/design/artifacts.md`) and one decision file with `Status: proposed`.
Out: all product code, migrations and changes/ notes. The phases in the doc are built in later PRs, each with its own
plan.

## Steps

1. Read the code that exists: the artifact tool and routes, the panel and sandbox, the intro deck engine, file
   sharing, the Drive grid and thumbnails, and file versions. Cite file:line.
2. Write the design doc: goals, existing vs new, data model, the AI contract, the brand kit, sharing, editing,
   export, security, UX flows (ASCII), phases and open questions.
3. Write the decision file (proposed) that links the doc.
4. Run `bun run check:docs` and `bun run check:prepush`, then open the PR into `dev`. Do not enqueue it.

## Decisions

- `docs/decisions/20261209-artifacts-direction.md` (Status: proposed).

## Risks

None for the product (docs only). The doc's own risks (PPTX fidelity, Korean line breaks, a new edit role on shares)
are listed in it.

## Tests

`bun run check:docs`, `bun run check:prepush`.

## Result

The design doc `docs/design/artifacts.md` and the proposed decision
`docs/decisions/20261209-artifacts-direction.md`. One change from the brief: PPTX stays on our own writer
(`server/src/intro-deck/pptx.ts`), not PptxGenJS, because the repo already rejected PptxGenJS for Hangul (doc §8).
The PR link is in the PR itself.
