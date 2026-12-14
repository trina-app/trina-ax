# One chat stream: a shared or project chat draws its questions and answers as a private chat does

- Date (UTC): 2026-12-11 07:51
- Branch: `fix/one-chat-stream`
- Status: done
- Where: `web/src/pages/Chat.tsx`, `web/src/components/chat/Messages.tsx`, `web/src/lib/groupChat.ts`, their tests.
  Decision: [docs/decisions/20261211-one-chat-stream.md](../../decisions/20261211-one-chat-stream.md)
- Version impact: patch (a look fix of the shared chat stream; no data, API or setting change)

## Goal

The owner: "왜 지금 또 공유 세션에서 내 채팅도 왼쪽에 나오냐 ;; UI 컴포넌트화 또 풀렸지". In a shared chat my own questions
sat on the left inside the rooms' runs (#1361), while a private chat puts them on the right. Since option D (#1371) the
stream holds only questions to Trina and her answers (people talk in comments), so it is the private chat's stream.

## Scope

In:
1. `Chat.tsx`: one `timeline.map` for every chat; no `MessageRuns`, no `groupRunItems`.
2. `UserMessage`: the `group` branch and its `onReply` go; someone else's question shows `MessageAuthor` above the
   same right-hand bubble (the rule the private renderer already had for a question that is not mine); my own shows no
   author row in any chat.
3. `AssistantMessage`: `group` is replaced by `comments` (the D comment line and 댓글 달기 in the long press) and
   `onNewChat` (one more item of the same action row). Same box, row, model line, sheet title as a private chat.
4. Guard: `web/test/unit/one-chat-stream.test.tsx`; e2e class checks in group-chat, shared-project-chats,
   share-chat-people.

Out: the rooms' runs in rooms, room threads and the comments panel (unchanged); the header faces and "이 채팅의 댓글".

## Steps

1. Plan, then the code, then the unit and e2e tests, the decision and changes file.
2. `bun run typecheck`, `bun run check:prepush`, web unit, the three e2e specs at 1440 and 390.
3. Screenshots of a private and a shared chat side by side, 1440 and 390, light and dark.
