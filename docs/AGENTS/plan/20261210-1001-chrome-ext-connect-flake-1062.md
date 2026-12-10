# chrome-ext-connect "the real order" flake: no real socket from an earlier test file (#1062)

- Date (UTC): 2026-12-10 10:01
- Branch: `fix/chrome-ext-connect-flake-1062`
- Status: done
- Where: tests/unit (chrome extension tests). Why: a test failed on CI because of another file's leftover (see docs/REPOSITORY-RULES.md)
- Version impact: none (tests only; the extension's code and fingerprint do not change)

## Goal

Issue #1062: "the real order" in tests/unit/chrome-ext-connect.test.ts failed once on CI. The CI log shows why: a
TypeError from `refreshBadge` (state.ts) called by the link socket's `onclose` (link.ts) landed in that test, and the
test's own body went on in the background, so its `removed` check ran during the next test (tab 104 is that test's).

Cause, reproduced here: chrome-ext-stop.test.ts (and chrome-final-qa.test.ts) leave `live.link` set to
https://acme.test in the shared module state. chrome-ext-popup-status.test.ts imports the worker, whose start-up
`connect()` reads that link and opens a real WebSocket to wss://acme.test; the test clears the link only after the
import. The socket's failure (a DNS lookup, slow on a CI runner) closes it seconds later, inside whichever file runs
then, with that file's chrome stand-in.

## Scope

In: the files that set `live.link` put it back in afterAll; popup-status clears it before importing the worker.
The `action` stand-in added to chrome-ext-connect in cb656a5b60 stays.
Out: product code (the worker connecting at start with a link in memory is correct).

## Steps

1. chrome-ext-stop.test.ts, chrome-final-qa.test.ts: afterAll sets `state.live.link = null`.
2. chrome-ext-popup-status.test.ts: `live.link = null` before `import('…/worker')`.

## Decisions

none

## Risks

none (tests only)

## Tests

A temporary WebSocket probe in popup-status showed "wss://acme.test/api/chrome/ws" opened when run after
chrome-ext-stop; with the change no socket opens. `bun test tests/unit/chrome-ext-*.test.ts` and the whole
chrome-* set pass.

## Result

Fixes #1062.
