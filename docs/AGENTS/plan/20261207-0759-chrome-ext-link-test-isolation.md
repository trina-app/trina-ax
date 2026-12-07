# Chrome extension link test: its own chrome, put back after

## Why
The `chrome-v0.13.1` release run failed in "Extension tests": `tests/unit/chrome-ext-link.test.ts` replaced the global
`chrome` at load time with a fake that has no `windows.get`, and never put the earlier one back. When an earlier file in the
same process left a run with a window in `runs.ts` (a cached module), `forgetLocally()` in this file's `beforeEach` closed
that run and called `chrome.windows.get`: TypeError, and every test of the file failed. It depends on order and timing, so
it passed locally and in the sharded PR CI.

## Change
- The fake `chrome` gets `windows.get` (no such window).
- It is set in `beforeAll` and the previous `chrome` is put back in `afterAll`, like the file already does for `WebSocket`.

Tests only. Version impact: none (nothing in the extension zip changes; its fingerprint stays).
