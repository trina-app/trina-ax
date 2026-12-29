# Chrome popup: "Connect to your team" stays open while Claude Code or Codex is connected

- Date (UTC): 2026-12-29 05:57
- Branch: `fix/chrome-popup-team-connect`
- Status: done
- Where: chrome-extension. Why: the popup is the extension's own screen (see docs/REPOSITORY-RULES.md)
- Version impact: patch (extension only), a bug fix with no new setting

## Goal

A person whose profile works with Claude Code or Codex, and is not linked to a team, presses "Connect to your team" at
the bottom of the popup. The team screen shows for under a second and the popup goes back to "Ready for Claude Code ·
Codex", every time. Connecting to a team from there should work.

Cause: the popup draws itself again every second from the worker's status. With the local connection on, `render`
always picks the local screen and does not look at `teamOpen`; the button only hid the local state for one draw.

## Scope

In: the team screen stays until the person connects or presses Cancel, which goes back to the local screen.
Out: the first screen, the linked screen, site permissions, new words (Cancel is there in all six languages).

## Steps

1. `popup.ts`: the local screen only when the team screen is not open; Cancel on the team screen while local is on.
2. An e2e test in Chromium that waits past several redraws, then goes back.
3. `bun run chrome:bump patch`, a note in `changes/`.

## Decisions

none

## Risks

Only the popup's choice of screen. No permission, protocol or migration change.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/chrome-*.test.ts`, the new e2e.

## Result

Built as planned (extension 0.20.8). The new e2e test fails on the 0.20.7 popup (back on the local screen) and passes
with the fix. The four older tests in `tests/e2e/chrome-connect-errors.test.ts` fail before and after this change: they
wait for the address field on the first screen, which has been the Claude Code · Codex choice since standalone mode. Not
touched here.
