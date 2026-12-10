# Group chats: no read count

- Status: in progress
- Where: web (people message, its store), shared (PeopleMessage, the chat.people event), server (people messages).
  Why: the owner saw "읽음 1" by their own message in a shared group chat and does not want it; rooms have had no read
  count since 2026-11-06 ("스레드와 반응", as Slack).
- Version impact: patch: a fix to a feature of this cycle (3b, not released yet); an optional field and an event kind
  go, nothing reads them but this.

## Goal

No read count anywhere in a group chat: not on my message, not in the API, not in a realtime event.

## Scope

In: "읽음 N" (`chat.group.readBy`, 6 languages); `PeopleMessage.readBy` and `READ_RECEIPTS_MAX`; the `read` change of
`chat.people` and the server's receipts (`tellReceipts`, `readByOf`); the mock; tests; the group chat decision; a
changes file.

Out: `chat_people_notices` and its `read_at`: the unread number, the bold row and "@" read them (message-notices.ts).

## Steps

1. Server: people-messages.ts without receipts; message-notices.ts no longer tells authors.
2. Shared: entities.ts, ws.ts.
3. Web: GroupChat.tsx, Chat.tsx, store/peopleMessages.ts, i18n; the mock.
4. Tests: b-chat-people-messages (no readBy for anyone, no `read` event), web unit, group-chat e2e (no read count shows).
5. Docs: the decision 20261210-shared-chat-group-chat.md, changes/group-chat-no-read-count.md, the 3b note.

## Decisions

- The owner (2026-12-10): no read count in group chats, as in rooms.

## Result

(at the end)
