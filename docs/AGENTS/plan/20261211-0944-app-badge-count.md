# The app icon's number and the 대화방 number count the same thing

- Date (UTC): 2026-12-11 09:44
- Branch: `fix/app-badge-count`
- Status: done
- Where: `shared/src/api/attention.ts`, `web/src/components/rail/`. Why: the icon's count and the in-app marks are one
  shared rule (see docs/REPOSITORY-RULES.md)
- Version impact: patch. A counting fix on existing marks; no API, data or setting changes.

## Goal

The owner's iPhone icon showed **14** while the app showed **4** unread, and they asked whether other teams are counted.

What the investigation found:

- **Not other teams.** The phone app is in one team at a time (`mobile/App.tsx`: "the phone is in one team at a
  time"); leaving a team removes this phone's device from it (`mobile/src/device.ts` `leaveTeam`, retried at every start
  for 30 days). Each team server counts only its own person (`server/src/notifications/push-badge.ts`), and the push
  gateway passes the number through untouched (`push-gateway/src/apns.ts`). So there is no team switcher count to add.
- **Who sets the number.** While the app is closed: the team server's count in each push (`aps.badge`), and a silent sync
  push lowers it after a read on another device (`push-service.ts` phone read sync, every 15 s while the stored number is
  above 0). While the app is open: the page sends its own count (badge-v1) on every change and every foreground. Both
  use the one count n (`shared/src/api/attention.ts` `attentionCount`), so the server and the page agree.
- **The root cause: two units.** Since 2026-11-20 (owner, QA TC-5585: "after five messages the icon shows 1, not 5;
  like Slack and KakaoTalk") n counts unread **messages** of a DM or group chat (a 멘션만 room adds 1). The 대화방 mark
  on the rail and the phone tab was left counting **conversations** (`railBadges.ts` `unreadRooms`, "안 읽은 대화 N개").
  One DM with 10 unread messages plus three other rooms: icon 13+, 대화방 4.

## Scope

In:
- `attentionCount` returns its rooms part (`rooms`) beside `chats`, through one exported function `roomsCount`, so the
  parts that make n are named.
- The 대화방 mark on the computer's rail and the phone's tab shows `roomsCount` (the rooms' part of the icon number), as
  KakaoTalk's 채팅 tab shows the same number as its app icon. Its words: "안 읽은 메시지 N개" in all six languages.
- Tests: the rooms part of n equals the 대화방 mark; updated unit and e2e expectations.

Out:
- 트리나 (a dot or "?" per chat, each counted once on the icon) and 프로젝트 (thread mentions) keep their marks; their
  rows show what n adds for them.
- 알림's number (rows that call me) stays a feed count of its own (20261209-simple-member-ui-2).
- No server, gateway or phone app change: the server already counts n per team and refreshes it on reads elsewhere.

## Steps

1. `shared/src/api/attention.ts`: `roomsCount(rooms)`; `attentionCount` uses it and returns `rooms`.
2. `web/src/components/rail/railBadges.ts` `chatsMark`: `roomsCount`.
3. i18n `rail.unreadRooms` in ko, en, ja, zh, es, id.
4. Tests: `web/test/unit/rail-badges.test.tsx`, `phone-nav.test.tsx`, `web/test/e2e/rail.spec.ts`,
   `mentions-only-count.spec.ts` where the number changes.
5. Decision file, `changes/app-badge-count.md`.

## Decisions

`docs/decisions/20261211-rooms-mark-counts-like-icon.md`; changes the "대화 shows how many conversations count" line of
[20261126-one-activity](../../decisions/20261126-one-activity.md).

## Risks

The 대화방 number goes up for people with busy DMs (it was conversations). Phone and computer show the same number
(one function). No migration.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, web unit tests for the rail,
phone tabs and session markers, `tests/unit/push-badge.test.ts`.

## Result

Built as planned. `roomsCount` in `shared/src/api/attention.ts` is the rooms' part of n; `attentionCount` returns it as
`rooms`; `chatsMark` shows it. The 대화방 mark and the icon now agree for rooms (unit test: a DM with 10, a group chat
with 3 and a channel that mentions me give 14 on both). The decision file is
[20261211-rooms-mark-counts-like-icon](../../decisions/20261211-rooms-mark-counts-like-icon.md).
