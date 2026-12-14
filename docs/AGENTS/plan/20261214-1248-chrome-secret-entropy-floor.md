# Chrome extension: a key with a known prefix is found even when its random part is unlucky

- Date (UTC): 2026-12-14 12:48
- Branch: `fix/chrome-secret-entropy-floor`
- Status: done
- Where: chrome-extension/src/secrets.ts. Why: the secret-taint guard missed about one random key in 285,000 and its
  unit test failed about one CI run in a hundred (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a fix in the extension's secret detection (extension patch bump)

## Goal

`findSecrets` asks a key of a known shape (`sk-…`, `ghp_…`, `<word>_live_…`) for an entropy of 2.8 bits per character.
32 random hex characters measure 2.8 or less about 3.5 times in a million draws (2,000,000 draws: 7 below, lowest
2.45), so a real key was sometimes not recorded, and `tests/unit/chrome-ext-secret-taint.test.ts` ("every random hex
key of the probe shape is found", 3,000 draws) failed the merge queue of #1495 on 2026-12-14.

## Scope

In: the floor for known shapes and for `<word>_<live|test|…>_<random>` goes from 2.8 to 2.2 (the prefix already says
it is a key; letters and digits mixed and 16+ characters are still required). The bare `<word>_<32+>` shape keeps 3.4
and mixed case; labeled values keep 3.2.
Out: anything else in the guard.

## Steps

1. Lower the floor; a test for a low-entropy key of the probe shape (entropy below 2.8) that is found.
2. Extension patch bump (`bun run chrome:bump patch`).

## Decisions

docs/decisions/20261214-chrome-secret-entropy-floor.md

## Risks

More false positives: a value after a key prefix with mixed letters and digits and entropy 2.2-2.8 is now recorded.
Such values are rare and only make a later send to another site stop and ask, the guard's existing path.

## Tests

`bun test tests/unit/chrome-ext-secret-taint.test.ts` (and repeated runs of the random test), `bun run typecheck`,
`bun run chrome:check`, `bun run check:prepush`.

## Result

Floor 2.2 for prefixed keys, a test for an unlucky key and a near-constant one, extension 0.16.31. No change from the plan.
