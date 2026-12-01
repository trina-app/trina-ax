# README: shared sessions clip with a visible change, and "learn from teammates" wording

- Date (UTC): 2026-12-01 16:11
- Branch: `docs/readme-v5-sessions`
- Status: in progress
- Where: trina-ax root READMEs and `docs/images/readme/v5/shared-sessions-*.webp`. Why: the repository front page
  (docs only, no product code).
- Version impact: none, README and images only.

## Goal

Owner feedback on README v5 (#916):
1. In the shared-sessions clip, Mina's turn changes the card news too little (a shorter headline and a small tag), so
   before and after look the same in a small clip. Her request should make a big, obvious change.
2. The feature is not only "pick up where a teammate left off": seeing what teammates asked the AI, and how it did it,
   teaches everyone how to use it.

## Scope

In:
- Re-record `shared-sessions-{light,dark}.webp` with the same scripts, demo data copy, framing and 2x scale as #916;
  only Mina's request changes, to one that redesigns the cover visibly. The card before her turn stays on screen long
  enough to compare, and the new card holds for about 2 seconds at the end. Under 5 MB each.
- New `###` heading, 2–3 sentence intro and alt text for the feature in README.md and the five translated READMEs.

Out:
- The other two clips and every other section.

## Steps

1. Plan (this file).
2. Record, frame, encode.
3. Six READMEs.
4. `bun run check:docs`, `bun run check:prepush`, PR to dev (docs only).

## Decisions

## Result

(filled in at the end)
