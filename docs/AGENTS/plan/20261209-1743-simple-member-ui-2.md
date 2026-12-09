# Simple member UI, Phase 2: 활동 becomes 알림; its number counts only what calls me

- Date (UTC): 2026-12-09 17:43
- Branch: `feat/simple-member-ui-2`
- Status: done
- Where: web (rail, phone tabs, the 알림 list beside the rail and its phone page), shared (the Activity tab rule and the
  list's counts), server (the count of unread rows that call me, "Mark all as read" for that filter). Why: Phase 2 of
  [20261209-0655-simple-member-ui](20261209-0655-simple-member-ui.md) (see docs/REPOSITORY-RULES.md)
- Version impact: minor. A visible change to a main navigation place, its filters and its count; the API only gains an
  optional count and one more tab value (no field removed, every old address and `?tab=` keeps opening).

## Goal

A member sees one 알림 place that reads like Drive's Activity page: what happened, by day. The number on it means
"someone needs me": unread rows that mention me, and Trina's answers to what I asked her (a scheduled task's run, a
request's end). Everything else unread shows a dot and does not count.

## Scope

In:

- **Computer:** the rail's 활동 is **알림** in the same slot (bell icon, as today). No top bar. A press opens its list in
  the panel beside the rail, as today.
- **Phone:** the 활동 bottom tab is **알림** in the same place. The layout of
  [20261201-phone-activity-tab](../../decisions/20261201-phone-activity-tab.md) stays: the photo at the top right opens 나.
- **The list (both):** grouped under 오늘 / 어제 / a date; filters **전체 · 나를 부른 것** only (no "⋯" menu, no
  안 읽음 switch); a row opens its place, as today; "모두 읽음" kept, for either filter.
- **Count:** the rail item and the phone tab show a number = unread rows of 나를 부른 것; with none of those but other
  unread rows, a dot. 나를 부른 것 = a mention of me (a room @mention or @everyone, a mention in a shared chat's answer
  thread) + a direct or group DM's row (as Slack counts DMs; review 2026-12-10) + Trina's answer to my own ask (`schedule.success`, `schedule.failure`, `dev_env.job`, `dev_env.box`: the old
  "트리나가 한 일" filter). One rule in `shared/src/api/notifications.ts` (`activityTabHas(item, 'calls')`), used by
  the list, by the server's count (`callsUnreadCount`) and by "Mark all as read" (`tab: 'calls'`).
- **Old links:** `/activity` stays the route; `?tab=mentions` opens 나를 부른 것, any other old `?tab=` opens 전체.
- **Words:** 활동 → 알림 wherever the app points people to that place (push setup lines, "the answer comes in …"), in
  all six languages (Korean in 해요체).
- **Notice sources:** a unit test pins every notice table the Inbox reads and lists, so dropping one fails.
- **Decision:** a new file supersedes the count rule of [20261126-one-activity](../../decisions/20261126-one-activity.md)
  and the filters and 안 읽음 switch of [20261127-activity-lean](../../decisions/20261127-activity-lean.md), and renames
  the tab of 20261201-phone-activity-tab; their Status lines are updated.

Out (other phases): the delivery choice and Slack DM delivery (Phase 5); shared-chat people-message notices (Phase 3,
built in parallel: this PR touches only the list UI, its counting and the rail). Trina's answers in my own AI chats
(`chat.answer_done`) stay push-only, shown by the chat list's markers, as today.

## Steps

1. shared: `ActivityTab` gains `calls`; `ANSWER_CODES`; `activityTabHas(item, 'calls')`; `callsUnreadCount` (optional)
   in the list response.
2. server: `list()` counts unread rows of `calls`; `readAll({ tab: 'calls' })` also reads the answer notices.
3. web: `lib/activityKinds.ts` two filters; `ActivityPanel` and `pages/Activity.tsx` with day groups, two filters, no
   switch; `store/inbox.ts` keeps both counts; `railBadges.activityMark(calls, unread)`; Rail and BottomTabs.
4. i18n (6 languages), decision file, `changes/simple-member-ui-2.md`.
5. Tests: unit for the rule, counting and day grouping (shared, server, web), the notice-sources test; update the
   unit tests and e2e specs that named the old chips, switch and words.

## Tests

`bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`; the touched server tests under Bun 1.3.12; web unit;
the activity/rail/phone e2e specs; a walk on a local dev server with a fictional team at 1440 and 390 px.

## Result

Built as planned. 나를 부른 것 = mentions of me + DM rows + Trina's answers to my asks (`ANSWER_CODES`); the number counts those
only, any other unread notice makes a dot. Phone: 알림 stays a bottom tab in 활동's place (the brief for this phase; the
umbrella plan's "bell at the top right" is not built). No delivery dispatcher (Phase 5). Walked on a local dev server
with a fictional team at 1440 and 390, light and dark.
