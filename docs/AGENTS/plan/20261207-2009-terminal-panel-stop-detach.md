# The folder panel is not rebuilt for a state it already shows

- Date (UTC): 2026-12-07 20:09
- Branch: `fix/terminal-panel-stop-detach`
- Status: in progress
- Where: desktop/src/ui/terminal.ts. Why: the run card's page draws the card and the folder panel (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a fix in the folder panel (Stop and the scroll place survive a repeated state)

## Goal

`desktop/e2e/terminal.spec.ts:181` ("the folder panel shows the link question and a running program whole, then
scrolls in a short window") fails now and then on CI with "Element is not attached" at the Stop button (dev 12-07
17:15Z, PR #1247, the 0.45.1 main PR).

Cause, measured: the main process sends `term:state` after many operations whether anything changed or not (12
identical sends in one run of the spec: setContext, setPerson, syncRun, runChecked, firstLink …). The card page
rebuilds the whole card or panel with `replaceChildren` on every send. About 200 ms after the panel opens an identical
state arrives and the panel is rebuilt: the Stop button the test is scrolling to is detached. For a person this is the
same bug: a press that lands while the panel is rebuilt is lost, keyboard focus drops, and a panel scrolled down in a
short window jumps back to the top.

The panel is a live surface (the chat's folder chip opens it; the terminal pane is gone, the panel is not), so the
spec stays.

## Scope

In: the card page skips a state it already draws (same state, same language, same minute for the sync line's "n min
ago"); a panel rebuilt for a real change keeps its scroll place.
Out: sending fewer identical states from the main process (the page reloads and pulls; the page is the one place that
knows what it draws).

## Steps

1. `ui/terminal.ts`: remember the drawn state's key; `onState` with the same key does nothing.
2. A rebuilt panel takes the old panel's scrollTop.
3. Spec: the panel is not rebuilt by a repeated state (the Stop element stays the same node); the short-window test
   unchanged.

## Decisions

none

## Risks

The "n min ago" sync line refreshed only on incidental sends before; the key includes the minute so it still moves.
Locale change still redraws (onLocaleChange calls render directly).

## Tests

`bun run typecheck`, the terminal unit tests, `desktop/e2e/terminal.spec.ts` 20+ times in a row, one worker, no
retries.

## Result
