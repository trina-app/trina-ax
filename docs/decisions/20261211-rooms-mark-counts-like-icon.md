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
- **Unchanged:** the icon's number and its refresh (a push sets it, a silent sync lowers it after a read elsewhere, the
  open page sets its own); 트리나's mark (a dot or "?" per chat, each a marked row); 프로젝트's and 알림's numbers;
  Android (the launcher counts the notifications in the tray).
- **Tests:** web/test/unit/rail-badges.test.tsx (대화 equals the icon's rooms part), phone-nav.test.tsx,
  web/test/e2e/rail.spec.ts.
- **Version impact:** patch (a corrected count on an existing mark; no API, data or setting change).
