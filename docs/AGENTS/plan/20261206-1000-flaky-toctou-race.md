# Make the "race ran" check of the link-swap race tests robust on slow runners

- Date (UTC): 2026-12-06 10:00
- Branch: `fix/flaky-toctou-race`
- Status: done
- Where: tests/security. Why: a fixed iteration count of a 6 s race failed on a busy CI runner (16 uses, wanted > 20) and dropped a PR from the merge queue (see docs/REPOSITORY-RULES.md).
- Version impact: none, tests only.

## Goal

`files-toctou-race.test.ts` asserts `seen.ok > 20` after a fixed 6 s of racing. That only proves the race ran, and on a slow runner
6 s is too short. The security assertions (no leak, finance folder unchanged, no canary in alice's folder) stay as they are.

## Scope

In: the race loop keeps going until both outcomes (use went through while a folder, use refused while a link) were seen a
minimum number of times, after a minimum time, or until a hard time budget ends; then it asserts both minimums. The same for
the counter in `files-search-race.test.ts`. A shared helper `tests/lib/race-budget.ts` holds the loop condition.
Out: any change to product code or to the leak assertions.

## Steps

1. Add the helper. 2. Use it in both tests. 3. Run each 10 times, also under CPU load. 4. `bun run check:prepush`.

## Decisions

none

## Risks

A test that never sees both outcomes still fails (after the budget), so a race that did not run is still caught.

## Tests

The two changed test files, 10 runs each, idle and under load; `bun run check:prepush`.

## Result

Added tests/lib/race-budget.ts and used it in files-toctou-race (min 20 ok, 3 refused) and files-search-race (min 6 ok; Linux only, skipped on macOS). With each use slowed by 300 ms the old check failed (6 uses), the new one passes (35 s).
