# Remove 더보기 (More): scheduled tasks and team skills back in the 트리나 list

- Date (UTC): 2026-12-10 04:12
- Branch: `feat/remove-more-menu`
- Status: done
- Where: web/ (rail, tabs, the 트리나 panel and drawer, Settings), server/src/chat/app-map*, docs. Why: the owner wants the 더보기
  place gone; the three rows it held move to where people already look (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a visible navigation change: a place leaves the rail and the phone's 나; no API or setting
  removed)

## Goal

The owner dislikes the 더보기 rail item and page (lean UI). Members see 트리나 · 프로젝트 · 드라이브 · 알림 (+ 대화방 while
team chat is on) and nothing else. What 더보기 held moves:

- 예약 작업 and 팀 스킬: rows of the 트리나 panel and the phone 트리나 tab's drawer again, exactly as before #1303
  (20261209-simple-member-ui), with the waiting-review count on 팀 스킬 and the guest and free-roam conditions. The "/"
  composer menu is unchanged.
- Changed the same day (owner, via the coordinator): the first version put 스킬 in Settings and 예약 작업 in the profile
  menu; both were undone for the rows above.
- 대화방·DM while team chat is off: no entry point. DM and mention notices still come to 알림 and open the room;
  `/rooms/...` keeps working. A general room's page lights 알림 on the rail (its list beside it), and on a phone its
  list's back-parent is 알림.

## Scope

In:
1. Delete `pages/More.tsx`, `panels/MorePanel.tsx`, the `/more` route (old links redirect to `/`), the `more` rail
   item, the `more.*` i18n keys (6 languages).
2. The phone photo (MeButton) opens `/settings` (the 나 list) again, as before 20261209.
3. `/scheduled` and `/skills` light 트리나 again (rail), as before More.
4. `TrinaPanel.tsx` and `TrinaDrawer.tsx`: the 예약 작업 and 팀 스킬 rows as at #1303's parent; `sidebar.skills` back in
   6 languages. Settings: 앱 받기 and 정보 merged into one section, 앱 받기·정보 (`/settings/apps` opens it).
5. Admin › Team settings › Team chat description without 더보기 (6 languages).
6. App map (`server/src/chat/app-map*.ts`): `트리나 › 팀 스킬` in place of `더보기 › 스킬`, 앱 받기·정보 in place of
   앱 받기 and 정보; regenerate labels; re-record engine prompt pins.
7. Docs: `docs/features.ts`, `docs/CONNECTIONS.md` (the docs site already describes the 트리나 list's rows).
8. Tests: unit (rail, rail-badges, team-chat-nav, phone-me-files, screens) and e2e (rail, nav helpers, phone tabs,
   phone back, scheduled page, skills review, trina panel, a11y, demo free-roam) updated; a new small e2e
   `web/test/e2e/no-more-menu.spec.ts`.

Out: re-shooting the docs site's screenshots (`bun run docs:reshoot`), which already show an older rail.

## Steps

1. Plan (this file), decision `docs/decisions/20261210-remove-more-menu.md` (supersedes the More part of
   [20261209-simple-member-ui](../../decisions/20261209-simple-member-ui.md)), `changes/remove-more-menu.md`.
2. Web code, i18n, app map, docs.
3. Tests, screenshots at 1440/390 light and dark.

## Decisions

[docs/decisions/20261210-remove-more-menu.md](../../decisions/20261210-remove-more-menu.md).

## Risks

- Old `/more` bookmarks: redirect to `/`.
- A rail entry state `{ rail: 'more' }` kept in history: no longer a RailItem, ignored.
- Phone back labels that said "‹ 더보기" now name the tab the page was opened from (the 나 list, or 트리나 from the drawer).
- No migration, no API change, no `entities.ts` change.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run test:web`, engine-prompt-pin, the touched e2e specs and the new
one, CI unit shards 2 and 6 (`bun scripts/ci/unit-shard.ts N 6`), all on Bun 1.3.12.

## Result

- 더보기 is gone from the rail, the phone tabs, the routes (`/more` opens Home) and i18n.
- 예약 작업 and 팀 스킬 are rows of the 트리나 panel and the phone's 트리나 drawer again, as before #1303, with the
  waiting-review count; not a guest's, and no 예약 작업 in a free-roam demo. Not in the profile menu or in Settings.
- Settings: 앱 받기 and 정보 are one section (앱 받기·정보); `/settings/apps` opens it.
- Team chat off: a room or DM opened from its notice lights 알림; Admin's description says DMs and mentions come to 알림.
- English 알림 is "Alerts" ("Notifications" broke in two at the rail's width); every language checked by e2e.
- App map, its labels and the engine prompt pins updated; features catalog and AI scenario scope updated.
- New e2e `web/test/e2e/no-more-menu.spec.ts`.
