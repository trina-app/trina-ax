# A thread beside a file preview stops flipping while the window is resized

- Date (UTC): 2026-12-22 10:20
- Branch: `fix/panel-resize-flicker`
- Status: done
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
3. useElementWidth: no window resize listener where ResizeObserver exists; a reader for the row and the preview watched too.
4. Room header: @container; the member count truncates instead of overflowing.
5. Unit tests in web/test/unit/room-columns.test.ts; sweep again; screenshots before/after.

## Decisions

none

## Risks

Desktop only (md and up). Phones are untouched. The five languages: no new strings.

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit room-columns, e2e thread-resize + thread-plus-trina specs.

## Result

Root cause: beside a thread, the file preview (SIDE_PANEL_BESIDE_THREAD) narrows itself until the room page keeps
exactly 740 px, which is the sheet line itself (roomSqueezed: row < 740). The page's width was read on the window's
`resize` event, before the preview had fitted, so a window 3 px narrower read 737 → sheet; the preview then put the page
back to 740, which equals the size the ResizeObserver last reported, so no read followed and the sheet stayed. Growing
the window flipped it back. Sweeping 1400–1720 px at DPR 1, 1.25 and 1.5: before, 1440–1720 was a column on the way up
and a sheet on the way down; after, one change each way at the line (1448 up, 1438 down with the 8 px hysteresis) and the
same layout both ways everywhere else.

Built as planned: lib/roomColumns.ts (yieldingRow, roomSqueezed hysteresis + rounding, useElementWidth on
ResizeObserver only), pages/Room.tsx (the thread-alone decision by yieldingRow, the header container query). Unit tests
in web/test/unit/room-columns.test.ts.

Review fix: with the thread, the side chat and a preview all open, the row above stays the same while the preview's
divider is dragged, so the page did not draw again and 'pair'/'three' (rowForBoth, read while drawing) stayed stale.
The page's own width is observed too, only to draw again; the preview a row watched is let go when it closes or is
replaced. web/test/e2e/room-resize-stable.spec.ts: the window swept both ways at DPR 1, 1.25, 1.5 (one change each
way), and the preview dragged with both panels open switching pair ↔ three (fails without the fix).
