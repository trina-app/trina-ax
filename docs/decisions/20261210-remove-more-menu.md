# No 더보기 (More): scheduled tasks and team skills back in the 트리나 list, hidden rooms open from their notices

- Date: 2026-12-10
- Status: accepted (the order of the places is superseded by [20261210-rail-order](20261210-rail-order.md); "Rule, rooms while hidden" holds for `hidden`; under the new `off` of [20261213-team-chat-switch](20261213-team-chat-switch.md) a general room or DM has no notices and does not open)
- Supersedes: the More part of [20261209-simple-member-ui](20261209-simple-member-ui.md) ("Rule, places": "one **More**
  place"; "Rule, More"; and "a general room's page lights More and its phone back-parent is More" under "Rule, rooms")
- Branch: feat/remove-more-menu (plan: [docs/AGENTS/plan/20261210-0412-remove-more-menu.md](../AGENTS/plan/20261210-0412-remove-more-menu.md); the owner Dion, 2026-12-10)

- **Ask:** the owner does not want a 더보기 (More) rail item or page. Lean UI: no catch-all place. A first version moved
  스킬 into Settings and 예약 작업 into the profile menu; the owner turned that down the same day: put both back where
  they were before 20261209-simple-member-ui.
- **Rule, places:** the rail has 트리나 · 드라이브 · 프로젝트 · 알림, plus 대화방 while the team shows its rooms. The phone's
  bottom tabs are the same places. There is no More item, panel, page or route; `/more` opens Home.
- **Rule, 예약 작업 and 팀 스킬:** rows of the 트리나 panel again, under 트리나에게 묻기 and 검색, and of the phone 트리나
  tab's drawer (☰) under 검색, exactly as before 20261209-simple-member-ui (`TrinaPanel.tsx`, `TrinaDrawer.tsx` at
  #1303's parent). 팀 스킬 carries how many things wait for my review (`useSkillsWaiting`). Neither is a guest's;
  예약 작업 is not in a free-roam demo. Their pages light 트리나. Not in the profile menu, not in Settings. The "/" skills
  menu in the message box is unchanged. The photo on a phone opens 나's list (`/settings`) again, as before 20261209.
- **Rule, one 앱 받기·정보 section:** "앱 받기" (Get the apps) and "정보" (About) are one section, "앱 받기·정보"
  (`/settings/about`: the apps first, then the version and Report a problem; a free-roam demo shows only the version).
  `/settings/apps` opens it. Settings' main list is one row shorter.
- **Rule, rooms while hidden:** no entry point in the rail, tabs or menus. DM and mention notices still come to 알림 and
  open their room; every `/rooms/…` address keeps working. A general room's or DM's page lights 알림 on the rail (its
  list beside the room); on a phone the rooms' list (an old link) goes back to 알림. Admin › Team settings › 팀 대화방 says:
  "끄면 메뉴에 안 보여요. DM과 멘션은 알림으로 와요. 아무것도 지워지지 않아요."
- **Rule, English name of 알림:** "Alerts" (was "Notifications", which wrapped to two broken lines at the rail's width
  and shared its name with Settings › Notifications). The other languages keep theirs.
- **Why:** a "More" place is where rarely used things go to be forgotten; members looked there for nothing. 예약 작업
  and 팀 스킬 are the AI's things, so they sit in the AI's list, where people found them before; hidden rooms are
  reached the way they start: a notice.
- **Left out:** re-shooting the docs site's screenshots of the rail.
- **Tests:** web unit (rail, rail badges, team chat nav, phone 나, Settings tabs), e2e `web/test/e2e/no-more-menu.spec.ts`
  (1440 and 390 px) and the specs that walked More or the 트리나 list's rows.
- **Version impact:** minor (a visible navigation change; no API or setting removed).
