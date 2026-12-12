# Catalog pickers: one compact grid of tiles, not a tall column of rows

- Date (UTC): 2026-12-12 02:35
- Branch: `feat/catalog-picker-grid`
- Status: done
- Where: web/src (components/catalog, the pickers). Why: the owner (12-12) about the room's 앱 추가: "야 전체적으로 이런
  세로로 김 ui 가 좋아보이진 않는데.." — app-wide, fix the root (docs/REPOSITORY-RULES.md: shared pieces in components/)
- Version impact: patch: the same choices on a shorter screen; nothing added or removed for the server or the API

## Goal

Every "pick one of many services or templates" screen is the same compact grid: a tile is a mark, a name and at most
one short line; categories are one row of chips; search past 8 items; the dialog keeps one height and only the grid
scrolls; "더 보기" and "다른 방법" are a chip or a tile at the end; what a service needs and footnotes move to the next
step. Plain lists (files, people, rooms) keep their one-line rows (#1425).

## Scope

In:
- `components/catalog/CatalogPicker.tsx`, the one picker; i18n `catalog.all`, `catalog.noMatch`, `roomApps.search`.
- PR 1: the room's 앱 추가 (`rooms/apps/AppsDialog.tsx Picker`). The "필요: …" lines, the "다른 방법" section, the
  "다른 서비스 더 보기" fold, the lead line and the email footnote leave the picker (the lead and "필요" are on the
  guide; the email reason is Email's own screen).
- PR 2: the other catalog pickers the audit found: Admin › Connectors' Add list (IntegrationDialog), Settings and
  Admin › Connectors' Discover (DiscoverCard → DiscoverGrid; "Add to a conversation" moves to the service's page),
  Admin › Plugins' Discover, Team CLI's pick.
- A guard (`web/test/unit/catalog-picker.test.tsx` CATALOG_PICKERS): each listed picker renders `<CatalogPicker` and
  none of the old row markup.

Out: the artifact template ask card (chat/TemplatePicker.tsx: its preview images are the point), the skill catalog
(skills/PackRows.tsx: a multi-select checklist with 예시, not pick-one), the model picker (chat/ModelPicker.tsx: a
listbox with shortcuts and levels), form choices (AI provider kinds, where a program runs, schedule templates).

## Steps

1. Plan, decision `docs/decisions/20261212-catalog-picker-grid.md`, changes file.
2. CatalogPicker + unit tests and the guard.
3. 앱 추가 on it; its unit and e2e tests (room-apps, room-apps-email, shots).
4. Before/after shots at 1440 and 390, light and dark. PR 1 into dev.
5. PR 2: the other pickers, their tests, the guard list grows.

## Decisions

`docs/decisions/20261212-catalog-picker-grid.md` (new).

## Risks

Tests that click rows by test id keep their ids (`apps-pick-<service>`); "Show more services" and "Needs" on the
picker are gone, so their tests change. Phones: 2 columns, chips 44 px tall. Five app languages + English: the three
new keys in all six.

## Tests

`bun run typecheck`, `bun run check:prepush`, `cd web && bun run test`, e2e `room-apps.spec.ts`,
`room-apps-email` unit, `connector-room-apps.spec.ts` at 1440 and 390.

## Result

PR 1 #1427 (CatalogPicker, 앱 추가, decision, guard) and PR 2 #1430 (팀 서비스 추가, Discover in Settings and Admin,
Plugins' Discover, a team CLI tool's choice). Differs from the plan: Discover keeps its one + on each tile (an action
beside the tile) and 대화에 앱 추가 moved to the service's page; 앱 추가 is 560 px wide for three tiles a row.
