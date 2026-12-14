# 알림 in 활동's place: by day, 전체 · 나를 부른 것, and a number only for what calls me

- Date: 2026-12-09
- Status: accepted
- Supersedes: the counts of [Every notice is in one 활동](20261126-one-activity.md) (활동's number = every unread notice);
  the filter line, its "⋯" menu and the 안 읽음 switch of [20261127-activity-lean](20261127-activity-lean.md); the name of
  the 활동 tab and its count in [20261201-phone-activity-tab](20261201-phone-activity-tab.md)
- Branch: feat/simple-member-ui-2 (the owner Dion, 2026-12-09; Phase 2 of
  [docs/AGENTS/plan/20261209-0655-simple-member-ui.md](../AGENTS/plan/20261209-0655-simple-member-ui.md), branch plan
  [20261209-1743-simple-member-ui-2.md](../AGENTS/plan/20261209-1743-simple-member-ui-2.md))

- **Ask:** members should see "a smart ChatGPT + Google Drive" ([20261209-simple-member-ui](20261209-simple-member-ui.md)).
  활동 becomes **알림** in the same place, with no new top bar; its list reads like Drive's Activity page; the number
  says "someone needs you", not "something happened".
- **Rule:**
  - **Place.** The rail item and the phone's bottom tab keep their slot, bell and address (`/activity`, `/activity/<id>`);
    only the name changes: 알림 (en Notifications, ja/zh 通知, es Avisos, id Notifikasi). The phone keeps the layout of
    20261201: the photo at the top right opens 나. Lines that sent people to "활동" (push setup, "the answer comes in …")
    say 알림.
  - **List.** One list with every notice (nothing dropped: `tests/unit/b-notice-sources.test.ts` pins the notice tables
    the Inbox lists), newest first, under day headings 오늘 / 어제 / a date, on the computer's panel as on the phone's
    page. A row opens its place, as before. Same words on the same day still fold into one row.
  - **Filters: 전체 · 나를 부른 것**, nothing else (no "⋯", no 안 읽음 switch). 나를 부른 것 (`calls`) = a mention of me
    (an @mention or @everyone in a room, a mention in a thread under a shared chat's answer) + a direct or group DM's
    row (as Slack counts DMs with mentions; the coordinator's review, 2026-12-10) + Trina's answer to my own
    ask (`ANSWER_CODES`: a scheduled task's run, success or failure; a request whose jobs ended while its answer ran).
    One rule, `activityTabHas(item, 'calls')` in `shared/src/api/notifications.ts`, for the list, the server's count
    and "Mark all as read". Old links: `?tab=mentions` opens 나를 부른 것; `dms`, `threads`, `trina`, `requests` open
    전체.
  - **Mark all as read** stays, under either filter (`POST /api/notifications/read` `{ tab: 'calls' }` reads those rows,
    the answers included).
  - **Number and dot.** 알림's number (rail, phone tab) = unread rows of 나를 부른 것 (`callsUnreadCount`, a new optional
    field of `GET /api/notifications`). With none of those but other unread notices, a dot. A conversation's own number
    stays on 대화방 as before.
- **Note on DMs:** a plain DM message is still not an 알림 row (server `rooms/inbox.ts`; it counts on the DM's own
  row in 대화방 / More). What 알림 lists from a DM (a mention, a reply in a thread I follow there) now calls me.
- **Why:** a member's notices are mostly "something happened" (a share, someone joined, a reply in a thread they
  follow). Counting them all made the number noise; Drive, Notion and ChatGPT count only what is for you and keep the
  rest in a feed by day. Six filters and a switch were more than members use.
- **Left out:** Trina's answers in my own AI chats (`chat.answer_done`) stay push-only, shown by the chat list's
  markers (listing them needs a read-on-seen rule of their own); shared-chat people-message notices (Phase 3) and the
  delivery choice / Slack DM delivery (Phase 5) are their own PRs. The app icon's badge number (push) is unchanged.
- **Tests:** server `tests/unit/b-rooms-inbox.test.ts` (calls count, Mark all as read of calls),
  `tests/unit/b-notice-sources.test.ts` (every source listed; the calls rule); web unit `rail-panels-p3.test.ts`
  (filters, old links, day grouping), `rail-badges.test.tsx` (number or dot), `optimistic-rooms.test.ts` (counts on
  read), `activity-panel-one.test.tsx`; e2e `activity-panel.spec.ts`, `activity-tabs.spec.ts`,
  `activity-mark-all-read.spec.ts`.
- **Version impact:** minor. A visible change to a main navigation place, its filters and its number; the API gains an
  optional count and a tab value (nothing removed).
