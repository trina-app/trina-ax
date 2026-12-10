# Rail order: 트리나 · 대화방 · 프로젝트 · 드라이브 · 알림

- Date: 2026-12-10
- Status: accepted
- Supersedes: the order of the places in [20261209-simple-member-ui](20261209-simple-member-ui.md) ("Rule, places") and
  [20261210-remove-more-menu](20261210-remove-more-menu.md) ("Rule, places")
- Branch: fix/rail-order (plan: [docs/AGENTS/plan/20261210-1009-rail-order.md](../AGENTS/plan/20261210-1009-rail-order.md); the owner Dion, 2026-12-10)

- **Rule:** the computer's rail and the phone's bottom tabs list the places as 트리나 · 대화방 · 프로젝트 · 드라이브 ·
  알림. While the team hides its chat rooms there is no 대화방: 트리나 · 프로젝트 · 드라이브 · 알림. One list sets both
  (`RAIL_ITEMS` in `web/src/lib/rail.ts`, `PHONE_TABS` in `web/src/lib/tabs.ts`).
- **Names:** unchanged (대화방 stays 대화방; English 알림 stays "Alerts").
- **Why:** the owner's order: talking (the AI, then people) first, then the work (projects, files), then what came in.
- **Tests:** web unit (rail, rail badges, phone tabs, team chat nav), e2e rail, phone tabs and no-more-menu (the rail
  labels at the rail's width in all six languages).
- **Version impact:** patch (the same places in another order).
