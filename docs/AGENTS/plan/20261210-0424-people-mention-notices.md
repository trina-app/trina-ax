# A people message's @mention is a mention notice, and its notice opens the message

- Date (UTC): 2026-12-10 04:24
- Branch: `fix/people-mention-notices`
- Status: done
- Where: server/src/chat, server/src/notifications, shared/src/api, web/src. Why: two high QA bugs in 3a's people-message notices (QA walk on qa.trina.app, build 1b3997981a)
- Version impact: patch, a bug fix of a feature not yet released, no API removed (one optional field grows)

## Goal

Someone who is @mentioned in a shared chat's people message gets a real mention: listed under 나를 부른 것 with who
wrote it, the chat and the message's first line, counted in the rail's number (`callsUnreadCount`) at once, and its
row opens the chat at that message. Today it is a generic "New message in a shared chat" row under All only, after a
reload, uncounted, whose link (/c/<chat>/m/<people id>) toasts "That message is no longer here".

## Scope

In:
- Server: the 'chat.message' Inbox row (chatMessageNoticeOut) carries `people`, `mention`, who, the chat's title
  and the first line while the reader still sees the chat (nothing once they do not); `activityTabHas` counts a
  mention as a call, never a plain message; `callsUnreadCount` adds them; 나를 부른 것's "Mark all as read" reads
  them; a new mention row sends notifications.changed to the person mentioned; a people message's link and push path
  is /c/<chat>/p/<id>.
- Web: the /c/:chatId/p/:people route; the chat page finds the people message (reading older pages back to it), scrolls
  to it and marks it; a shared chat's mention is a conversation row in Activity and the 알림 panel, with the photo, who,
  the chat and its line; the mock server makes the same rows.
Out: the 프로젝트 panel's per-chat mention counts (store/chatMentions.ts reads thread mentions only); later if asked.

## Steps

1. Server row, rule, counts, read-all, realtime signal, path.
2. Web route, focus, rows, words.
3. Tests: unit (classification, count, read-all, signal), security (lost access: no snippet), e2e (mention → 나를 부른 것 → lands).

## Decisions

None new: follows docs/decisions/20261210-main-box-mentions.md and docs/decisions/20261209-simple-member-ui-2.md.

## Risks

No migration. The row's words are read now with the reader's access (a chat they no longer see: no chat, name, title
or words). Six app languages get one new line ("Mentioned you.").

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run test:web`, engine-prompt-pin, unit shards 2 and 6 as CI runs
them, tests/unit/b-chat-people-messages.test.ts, tests/security/shared-chat-people-messages.test.ts, web e2e
group-chat and activity specs.

## Result

Built as planned; the PR is linked in its description.
