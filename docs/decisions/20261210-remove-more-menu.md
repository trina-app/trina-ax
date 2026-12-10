# No 더보기 (More): skills in Settings, scheduled tasks in the profile menu, hidden rooms open from their notices

- Date: 2026-12-10
- Status: accepted
- Supersedes: the More part of [20261209-simple-member-ui](20261209-simple-member-ui.md) ("Rule, places": "one **More**
  place"; "Rule, More"; and "a general room's page lights More and its phone back-parent is More" under "Rule, rooms")
- Branch: feat/remove-more-menu (plan: [docs/AGENTS/plan/20261210-0412-remove-more-menu.md](../AGENTS/plan/20261210-0412-remove-more-menu.md); the owner Dion, 2026-12-10)

- **Ask:** the owner does not want a 더보기 (More) rail item or page. Lean UI: no catch-all place.
- **Rule, places:** the rail has 트리나 · 드라이브 · 프로젝트 · 알림, plus 대화방 while the team shows its rooms. The phone's
  bottom tabs are the same places. There is no More item, panel, page or route; `/more` opens Home.
- **Rule, 스킬:** a row of Settings' main list ("스킬", between 기억 and 사용량). It opens the Skills page (`/skills`),
  which stays its own page and lights 트리나 as it did before More. The row carries how many things wait for my review
  (`useSkillsWaiting`); the account menu's Settings item carries the same count. A guest has no row. The "/" skills menu
  in the message box is unchanged.
- **Rule, 예약 작업:** a row of the profile (avatar) menu at the bottom of the rail, after the status, and of the phone's
  나 list (the photo in each tab's top bar opens `/settings` again, as before 20261209), after the status. It opens
  `/scheduled`, which lights 트리나. Not for a guest, not in a free-roam demo.
- **Rule, Settings stays nine rows:** with 스킬 added, "앱 받기" (Get the apps) and "정보" (About) are one section, "앱
  받기·정보" (`/settings/about`: the apps first, then the version and Report a problem). `/settings/apps` opens it.
- **Rule, rooms while hidden:** no entry point in the rail, tabs or menus. DM and mention notices still come to 알림 and
  open their room; every `/rooms/…` address keeps working. A general room's or DM's page lights 알림 on the rail (its
  list beside the room); on a phone the rooms' list (an old link) goes back to 알림. Admin › Team settings › 팀 대화방 says:
  "끄면 메뉴에 안 보여요. DM과 멘션은 알림으로 와요. 아무것도 지워지지 않아요."
- **Rule, English name of 알림:** "Alerts" (was "Notifications", which wrapped to two broken lines at the rail's width
  and shared its name with Settings › Notifications). The other languages keep theirs.
- **Why:** a "More" place is where rarely used things go to be forgotten; members looked there for nothing. Skills are
  managed things (Settings), scheduled tasks are mine (my menu), and hidden rooms are reached the way they start: a
  notice.
- **Left out:** re-shooting the docs site's screenshots of the rail.
- **Tests:** web unit (rail, rail badges, team chat nav, phone 나, Settings tabs), e2e `web/test/e2e/no-more-menu.spec.ts`
  (1440 and 390 px) and the specs that walked More.
- **Version impact:** minor (a visible navigation change; no API or setting removed).
