# Two merge-queue unit failures: a history search that waits past its deadline, and the error it left behind

- Date (UTC): 2026-12-20 08:24
- Branch: `fix/history-wait-early-timer`
- Status: done
- Where: chrome-extension/src/history.ts, tests/unit/chrome-ext-history-consent.test.ts. Why: the merge queue
  (run 50597190135, unit tests 4/6) dropped unrelated PRs on these two tests (see docs/REPOSITORY-RULES.md)
- Version impact: patch (Chrome extension 0.19.3 -> 0.19.4 over dev, `chrome:bump patch`; 0.19.3 was never tagged): a waiting
  history search now always ends at its own deadline

## Goal

Two tests failed in one shard:

1. `history search: one yes for all profiles > the time runs out while another window is open` timed out at 5 s.
2. `the Linux QA of 12-06 > F1 (5b)` failed in 139 ms.

Cause of 1: `askPermission` waits for another open window with `Promise.race([other.answer, setTimeout(untilMs)])`,
then decides by `Date.now() >= untilMs`. On Linux a timer can fire a moment before `Date.now()` reaches its time
(measured with Bun 1.3.12 in `oven/bun:1.3.12`: 1 to 2 of 300 100 ms timers). The search then went on to
`await other.answer`, so it waited for the other window's answer and missed its own deadline. In the test the other
window is answered only after the waiting search returns: a deadlock until the 5 s test timeout.

Cause of 2: the timed-out test never answered its first window, whose own 60 s timer stayed pending. It fired about
60 s later, after the file's `afterAll` had put `globalThis.chrome` back, and threw
`TypeError: ... evaluating 'chrome.windows'` in `history.ts:117`. Bun pins an error thrown outside any test on the test
running at that moment, which was F1 (5b) in `e-folder-sync-edges.test.ts` (the log shows the TypeError at 07:49:53,
about 58.5 s after the first window opened). F1 (5b) itself is not order dependent: on Linux (case-sensitive tmp, its own
`mkdtemp` dir) it passed 30 of 30 runs under CPU load.

## Scope

In: decide by which promise won the race (and clear that timer); the test always answers its first window (`finally`);
a new test where every timer fires at once proves the wait ends with `waited`.
Out: F2 (NFD names) in the same file fails now and then on Linux for another reason (a same-size rewrite in the same
coarse mtime tick is not seen as a change); reported, not changed here.

## Steps

1. `history.ts`: `late = await Promise.race([other.answer.then(() => false), timer.then(() => true)])`; return
   `waited` when `late` or the clock says so.
2. Test: `try/finally` that answers P and awaits it; a new test with `setTimeout` firing at 0 ms.
3. Before/after under load in `oven/bun:1.3.12` (8 parallel loops plus 4 busy loops).

## Decisions

None.

## Risks

Chrome extension only; released with its own `chrome-v` tag. No server, no migration, no words.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/chrome-ext-history-consent.test.ts`,
`tests/unit/e-folder-sync-edges.test.ts`, the chrome-extension unit tests.

## Result

- Before, Linux, Bun 1.3.12, under load: the original test timed out in 1 of 60 runs; the new test fails 80 of 80.
- After: 200 of 200 runs of the file pass under the same load (14 tests each).
