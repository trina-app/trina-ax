# A thread beside a file preview stops flipping while the window is resized

- Date (UTC): 2026-12-22 10:20
- Branch: `fix/panel-resize-flicker`
- Status: in progress
- Where: web/ (lib/roomColumns.ts, pages/Room.tsx). Why: the room page's layout is web code (docs/REPOSITORY-RULES.md)
- Version impact: patch — a layout bug fix, nothing new to use

## Goal

The owner resized the Windows app with a room, its thread and a file preview open: the layout flipped back and forth
between "thread beside the room" and "thread as a sheet over the room" every few hundred ms, and the room's header
crowded ("5 members" over the folder chip). The layout must be one answer per window width, Windows like Mac.

## Scope

In:
- the thread-alone sheet decision (lib/roomColumns.ts roomSqueezed) reads a width that does not depend on the decision
  or on the moment it is read, with a few px of hysteresis;
- useElementWidth reads on ResizeObserver only (the window `resize` event read a half-laid-out row);
- the room header hides the member count and shortens the folder chip and Files to their icons when it is narrow
  (a container query), so nothing overlaps.
Out: the side chat + thread three/pair/one columns (their own rule, rowForBoth), the floating panels' 20 px margins.

## Steps

1. Reproduce in a browser (mock server, DPR 1, 1.25, 1.5) by sweeping the width up and down across 1440–1720 px.
2. roomSqueezed: hysteresis; a pure `yieldingRow(page, panel)`: the page plus what a file preview beside a thread gives
   up for it (SIDE_PANEL_BESIDE_THREAD keeps the page at exactly 740 px, the threshold itself).
3. useElementWidth: no window resize listener where ResizeObserver exists; a reader for the row.
4. Room header: @container, narrow-width variants.
5. Unit tests in web/test/unit/room-columns.test.ts; sweep again; screenshots before/after.

## Decisions

none

## Risks

Desktop only (md and up). Phones are untouched. The five languages: no new strings.

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit room-columns, e2e thread-resize + thread-plus-trina specs.

## Result

(at the end)
