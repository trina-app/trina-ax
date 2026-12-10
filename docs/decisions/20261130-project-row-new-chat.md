# A project row's hover action starts a new chat in the project; its chat room is in the row's ⋯

- Date: 2026-11-30
- Status: accepted
- Supersedes: none (moves the Projects list's way into a project's room, a small chat icon on the row, made with
  [20261120-project-is-room](20261120-project-is-room.md), into the row's ⋯)
- Branch: feat/project-row-new-chat-button (the owner, looking at the Projects list)

- **Ask:** hovering a project row showed a chat-bubble icon that opened the project's chat room. The owner expected
  "New chat" there: in ChatGPT and Claude Projects the project's quick action starts a new chat inside it, and chats
  are the unit.
- **Rule:** the pencil at a project row's end (on hover and keyboard focus; a touch screen from 768px: always) is
  **New chat / 새 대화**: it opens the project's page with its new-chat box focused, as + on a project's header in Trina
  history does. A phone has no hover: **New chat** is in the row's ⋯ sheet. Not for a project in the trash, one I
  manage without being in it, or a guest with no AI.
- **The room:** **Open chat room / 대화방 열기** is in the row's ⋯ (and its right-click and long press), with the unread
  count as its hint. The project page's **Chat room** button and the one at the top of a project's AI chats stay. The
  room appears in the Chats list once someone writes there, with its unread count, as before. No room or message is
  removed.
- **Why the row lost the room's dot:** one quick action per row (the owner prefers lean rows); unread room messages
  still show in the Chats list, the rail's Chats mark and the ⋯ item's count.
- **Tests:** web/test/unit/project-list-menu.test.tsx (the row's menu), web/test/e2e/projects-panel.spec.ts (hover →
  New chat → the project's page with the box focused; a phone's ⋯).
- **Version impact:** minor (a visible change to a row's quick action).
