# Files' list/grid toggle takes taps from 44 px on a phone

- Date (UTC): 2026-12-09 14:34
- Branch: `fix/files-view-toggle-tap`
- Status: done
- Where: web (components/files/FileGrid.tsx). Why: a web UI fix (see docs/REPOSITORY-RULES.md)
- Version impact: patch (a phone tap area; nothing else changes)

## Goal

The Files view toggle (List view / Grid view, #1292) is 40 × 40 px on a phone, under the 44 px every other phone
target has. `phone-targets.spec.ts` "a touch phone › Files: … each file's ⋯" fails on dev for it, which fails the web
e2e guard of every queue run.

## Scope

In: the two toggle buttons take taps from a 44 px box (the `touch-hit` utility, index.css), as other small phone
controls do; they look the same.
Out: anything else in Files.

## Steps

1. Add `touch-hit` to the toggle's buttons, and 4 px between them on a phone (with 2 px the grid button's box
   covered the list button's edge: 42 px measured).
2. Run `phone-targets.spec.ts` and `bun run check:prepush`.

## Decisions

None.

## Risks

None: phones only (below 768 px), a hit area, no layout change.

## Tests

`phone-targets.spec.ts` (chromium), `bun run check:prepush`.

## Result

The toggle's buttons carry `touch-hit`, 4 px apart on a phone; phone-targets.spec.ts passes (38). PR: see the
branch's pull request.
