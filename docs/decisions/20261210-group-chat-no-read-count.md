# Group chats show no read count

- Date: 2026-12-10
- Status: accepted
- Supersedes: the "읽음 N" line of [20261210-shared-chat-group-chat](20261210-shared-chat-group-chat.md)
- Branch: fix/group-chat-no-read-count (the owner Dion, 2026-12-10, after seeing "읽음 1" on a QA build)

- **Ask:** the owner saw "읽음 1" next to their own message in a shared group chat and does not want it.
- **Rule:** a group chat (a shared chat's people messages) has no read count anywhere: not on a message, not in the
  API (`PeopleMessage` has no `readBy`), not in a realtime event (`chat.people` has no `read` change). Opening the chat
  still reads my own notices (`chat_people_notices.read_at`): my unread number, the bold row and "@" need them. Nobody
  else is told.
- **Why:** rooms dropped the read count on 2026-11-06 (docs/DECISIONS.md "스레드와 반응", as Slack): who has read what
  is pressure people did not ask for. A group chat follows the room rules, so it follows that one too.
- **Left out:** nothing replaces it (no "seen" marks, no per-person list).
- **Tests:** tests/unit/b-chat-people-messages.test.ts (no `readBy` for anyone after a read; the notice is read),
  web/test/unit/group-chat.test.tsx and web/test/e2e/group-chat.spec.ts (no read count on my message).
- **Version impact:** patch: a fix to a feature of this cycle, not released yet.
