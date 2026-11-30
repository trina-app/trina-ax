# A project's chat room shows one number everywhere: the Chats row's

- Date: 2026-11-30
- Status: accepted
- Supersedes: "with the unread count as its hint" in [20261130-project-row-new-chat](20261130-project-row-new-chat.md)
  (the hint is now the room's number as the Chats list shows it)
- Branch: fix/qa1130-unread-sharein-browser (QA TC-9536, TC-9542)

- **Ask:** on qa.trina.app a project row's ⋯ said **Open chat room 2** and the project page's **Chat room** button said
  2, while the Chats list showed the room only in bold with no number and the rail's Chats mark did not count it.
- **Cause:** the list and the rail read the shared rule (`roomCounts`, shared/src/api/attention.ts), where a project's
  room is at **Mentions** by default like a channel: plain messages make the row bold with no number and add to no
  total. The ⋯ item and the button counted every unread message (`unreadCount`, or the server's raw count in
  `Project.room.unread`).
- **Rule:** every surface of a project's room reads `roomCounts`: the ⋯ item's hint and the Chat room button show its
  `number` (none for plain messages at Mentions; every unread one once a message mentions me; at All messages every
  one; grey at Off). The server's `Project.room.unread` is that same number (my level for the room). Reading the room
  sets its unread count to 0 in the rooms store, so every surface clears at once.
- **Unchanged:** project chats (AI chats in a shared project) still show no unread mark and notify only on an
  @mention ([20261126-project-chat-mention-only](20261126-project-chat-mention-only.md)); rooms keep their levels.
- **Tests:** tests/unit/b-project-room.test.ts (the server's number by level), web/test/unit/project-room.test.tsx
  (the button follows the room's row).
- **Version impact:** patch.
