# One chat stream: a private, shared and project chat draw questions and answers the same way

- Date: 2026-12-11
- Status: accepted
- Supersedes: for the chat stream only, [20261210-group-chat-rooms-look](20261210-group-chat-rooms-look.md) (a group
  chat's timeline in the rooms' runs, its answer as a row of Trina's run, the hover bar and ⋯ with the model line, the
  question as a run row). Its rules stay for the places where people talk: a room's timeline, a room's thread and the
  comments panel under an answer.
- Branch: fix/one-chat-stream (plan: [docs/AGENTS/plan/20261211-0751-one-chat-stream.md](../AGENTS/plan/20261211-0751-one-chat-stream.md))

- **Ask:** the owner Dion saw his own questions on the left in a shared chat and on the right in a private one: "UI
  컴포넌트화 또 풀렸지". A private, a shared and a project chat should look and behave the same.
- **Why it drifted:** the rooms' runs came to the shared stream (#1361) while people's messages were still in it. Since
  option D ([20261211-comments-under-answers](20261211-comments-under-answers.md)) the stream holds only questions to
  Trina and her answers, so a rooms layout there has nothing left to group.
- **Rule, one stream:** every chat draws its stream with the same `UserMessage` and `AssistantMessage` and no
  chat-type branch in `pages/Chat.tsx`: my question on the right in the bubble, Trina's answer full width with the same
  action row (copy, send, retry, suggest, 👎, the model), the same long-press sheet.
- **Rule, someone else's question:** the same bubble on the right, with their name and face above it (`MessageAuthor`).
  That is the rule the private renderer already had for a question that is not mine (a fork of a shared chat keeps the
  others' names, [20261126-chat-fork](20261126-chat-fork.md)), so nothing new is drawn. My own
  question never shows an author row, in any chat, so it reads the same in a private and a shared chat.
- **Rule, what a shared chat adds on top:** under each answer "댓글 N개" or "댓글 달기" (and 댓글 달기 first in a phone's
  long press), "새 채팅으로" as one more item of the answer's row, the presence faces in the header and "이 채팅의
  댓글" in ⋯. Who-sees lines stay as event lines between messages, as before.
- **Removed:** the group-chat-only stream branches: `MessageRuns` in the chat page, `groupRunItems`, the question's and
  answer's run rows, their hover bar and ⋯ with the model line, the "싫어요" label (it is 👎 as in any chat).
- **Guard:** `web/test/unit/one-chat-stream.test.tsx` (the same classes for my question and an answer in a private and
  a shared chat; no runs in the chat page) and class checks in `web/test/e2e/group-chat.spec.ts`,
  `shared-project-chats.spec.ts` and `share-chat-people.spec.ts`.
- **Version impact:** patch (a look fix; no data, API or setting change).
