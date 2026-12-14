# Name Trina as the company everywhere that still said Potenlab

- Date (UTC): 2026-12-14 01:35
- Branch: `chore/company-name-trina`
- Status: done
- Where: licence and notice files, publication note. Why: owner decision 2026-12-14, Potenlab is an unrelated company, we are Trina (see docs/REPOSITORY-RULES.md)
- Version impact: none, licence and doc text only

## Goal

No file that names the owner, licensor or copyright holder says Potenlab. PR #1457 did the app strings; this is the rest.

## Scope

In: `NOTICE` (Saram/chat-proto line), `shared/src/cloud-protocol/LICENSE` (MIT copyright line), `docs/PUBLICATION.md`.
Out: hostnames (`potenlab.trina.app`, `potenlab.dev`), GitHub org and repo paths (`potenlab/team-ax`), git history and mailmap,
`docs/DECISIONS.md` and old plans (history), terminal prompt fixtures, third-party notices. No legal suffix is added.

## Steps

1. Replace the three company-name lines with "Trina".
2. `bun run check:docs`.

## Decisions

none

## Risks

None for the build. The MIT copyright line now reads "Trina".

## Tests

`bun run check:docs`.

## Result

Three lines changed; check:docs passes.
