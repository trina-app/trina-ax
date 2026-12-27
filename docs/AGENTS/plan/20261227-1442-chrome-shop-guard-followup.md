# Reserve the public shop name and cover the Chrome guard

- Date (UTC): 2026-12-27 14:42
- Branch: `fix/chrome-allow-shop-host-dev`
- Status: done
- Where: shared name validation, Chrome extension unit tests, server team-host comment. Why: protect the public shop name and verify the existing exception's boundaries.
- Version impact: patch, reserves the public shop name against team registration.

## Goal

Reserve `shop` and prove that allowing the shop never allows requests to team pages.

## Scope

In: reserved-name entry and test, HTTP/port cases, direct paused-request and Fetch-pattern tests, accurate team-host comment.
Out: guard behavior changes, full test suite, commits (owner instruction).

## Steps

1. Add the reserved-name test, confirm it fails, then reserve `shop`.
2. Add URL and direct guard tests using a fake Chrome debugger.
3. Correct the server comment and run only changed test files, one at a time.

## Decisions

None. Follows [the public shop exception](../../decisions/20261227-chrome-allow-shop-host.md).

## Risks

The fake debugger and link state must be restored after each test. No runtime guard behavior changes.

## Tests

`bun test tests/unit/f-frames.test.ts`, `bun test tests/unit/chrome-ext-sites.test.ts`, and `bun test tests/unit/chrome-shop-guard.test.ts`, sequentially. No full-suite or broad checks on this Mac.

## Result

Reserved `shop` with a failing-then-passing name test. Added HTTP/port coverage and direct guard tests for main-frame redirects, iframe documents, child sessions and form POSTs, including shop continuations and retained team Fetch patterns. Corrected only the server comment. Added the required changelog fragment. No new design decision, commit or PR.

On Bun 1.3.12, each changed test file ran separately: f-frames 41 passed, chrome-ext-sites 27 passed, chrome-shop-guard 10 passed. No full suite or broad checks ran, per owner instruction.
