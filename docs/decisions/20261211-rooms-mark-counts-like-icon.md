# The 대화방 number counts what the app icon counts for rooms

- Date: 2026-12-11
- Status: accepted
- Supersedes: the "대화 shows how many conversations count" line of [20261126-one-activity](20261126-one-activity.md)
- Branch: fix/app-badge-count (the owner, 2026-12-11: the iPhone icon showed 14, the app 4 unread, "다른 팀도 세는 거야?";
  plan [docs/AGENTS/plan/20261211-0944-app-badge-count.md](../AGENTS/plan/20261211-0944-app-badge-count.md))

- **Cause:** not other teams. The phone app is in one team at a time and a team it leaves removes its device; each team
  server counts only its own person for `aps.badge` (`server/src/notifications/push-badge.ts`), and the page sets the
  same count while it is open. The icon has counted unread **messages** of DMs and group chats since
  [20261120-push-every-message](20261120-push-every-message.md) (the owner: as Slack and KakaoTalk), but the 대화방 mark
  on the rail and the phone tab still counted **conversations** ("안 읽은 대화 N개"). One DM with ten unread messages
  was 10 on the icon and 1 in the app.
- **Rule:** the 대화방 mark is the rooms' part of the one count n, one shared function `roomsCount` in
  `shared/src/api/attention.ts` that `attentionCount` (the tab title, the Dock, the phone icon, the server's push badge)
  adds up too: each unread message of a room at 모든 메시지 (a DM or group chat by default), 1 for a room at 멘션만
  once a message mentions me; muted and hidden rooms add nothing. As KakaoTalk's 채팅 tab shows its icon's number. The
  mark's words: "안 읽은 메시지 N개" (six languages).
- **Same unit:** a folded room folder's or 대화 section's pill (`NavFolders.tsx` roomFolderPill) counts with
  `roomsCount` too, so every room total on screen is in the icon's unit.
- **Unchanged:** the icon's number and its refresh (a push sets it, a silent sync lowers it after a read elsewhere, the
  open page sets its own); Android (the launcher counts the notifications in the tray).
- **Where the icon and the tabs can still differ** (the tabs do not add up to the icon):
  - 트리나 shows a dot or "?", no number; the icon adds 1 per chat that needs me, and a chat shared with people its
    unread messages.
  - 프로젝트 counts projects; the icon adds each unread thread mention under an AI answer and the unread messages of
    project chats outside my list.
  - 알림's number (rows that call me) is no part of the icon; a mention or DM can show on 알림 and on 대화방 at once.
  - A room at 멘션만 with a mention adds 1 to the icon and 대화방, while its row shows all its unread messages.
  - While the team hides 대화방 (Admin › Team settings, `teamChat`), its general rooms and DMs still count on the icon;
    they are found as one row per room in 알림.
- **Tests:** web/test/unit/rail-badges.test.tsx (대화 and the folder pill equal the icon's rooms part, mixed input),
  nav-folders.test.tsx, room-counts.test.tsx, phone-nav.test.tsx,
  web/test/e2e/rail.spec.ts.
- **Version impact:** patch (a corrected count on an existing mark; no API, data or setting change).
