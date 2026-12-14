# Projects page: no "pick from the list" while the list is hidden

- Date (UTC): 2026-12-11 19:04
- Branch: `fix/projects-hint-no-list`
- Status: done
- Where: web/src/pages/Projects.tsx (and RailColumns.tsx exports its panel-state hook). Why: review of #1419.
- Version impact: patch (UI only)

## Goal

The computer's Projects index says "목록에서 프로젝트를 고르거나 새 프로젝트를 만드세요" even when the list beside it is hidden
(below 1052 px, the panel's own hide button) or folded away. Then there is no list to pick from.

## Scope

In: while the list is not on screen the page shows 목록 보기 (when the person hid it) and 새 프로젝트 (not for a guest) in
place of the hint; the stale header comment about the removed cards is replaced. Out: anything else on the page.

## Steps

1. Export `useRailPanelShown` from components/rail/RailColumns.tsx; use its state on the page.
2. e2e at 1000 px: hide the list, see both buttons, open the new-project dialog, show the list, the hint is back.

## Decisions

none (follows docs/decisions/20261212-ux-cuts-places.md)

## Risks

None: the page only reads the panel state.

## Tests

typecheck, check:prepush, the full web unit suite, ux-cuts-places.spec.ts.

## Result

Built as planned.
