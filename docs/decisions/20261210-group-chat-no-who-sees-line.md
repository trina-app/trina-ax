# Group chat: no who-sees line under the box

- Date: 2026-12-10
- Status: accepted
- Supersedes: "Who sees it, always" in [docs/DECISIONS.md](../DECISIONS.md) (2026-11-10), for group chats only
- Branch: fix/group-chat-no-who-sees-line (plan: [docs/AGENTS/plan/20261210-1351-group-chat-no-who-sees-line.md](../AGENTS/plan/20261210-1351-group-chat-no-who-sees-line.md); the owner Dion, 2026-12-10)

- **Owner's call:** in a group chat (a chat shared with someone else) the line under the box, "멤버 N명이 이 채팅을 볼 수
  있어요" ("Shared with …"), goes. The header's faces and its 공유 button already show who sees the chat.
- **Rule:** a group chat (`groupView` in `web/src/pages/Chat.tsx`: shared, someone else in it, not a room's side chat)
  has no who-sees line under its box, on a computer or a phone. Who sees it is in the header: the faces and 공유 open the
  same dialog as the line did (the Share dialog of a chat shared with people and groups; the members of a shared project
  chat). On a phone, where the header has only the Share icon, someone with no Share in a chat shared with people and
  groups (not its creator) gets the header's people mark as a 44 px button that opens its Share dialog, so its 나가기
  stays reachable. In a shared project chat (its members' read-only dialog has nothing to do) and for a guest, the mark
  stays a plain mark.
- **Unchanged:** a chat only I see keeps its line ("나만 보는 채팅", "나와 관리자만 봐요", the line of a chat made with
  "Continue in a new chat"); a project's new-chat box keeps "새 채팅은 멤버 N명이 볼 수 있어요"; "AI는 실수할 수 있어요…"
  stays on a computer, alone on its line.
- **Tests:** e2e share-chat-people, shared-project-chats and group-chat open the header's dialog instead of the line;
  a 390 px check that the footer has no who-sees line in a group chat.
- **Version impact:** patch.
