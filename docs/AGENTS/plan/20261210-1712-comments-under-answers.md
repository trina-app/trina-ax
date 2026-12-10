# Comments under Trina's answers (option D, step 1)

- Date (UTC): 2026-12-11
- Branch: `feat/comments-under-answers`
- Status: done
- Where: server/ + shared/ + web/ (Trina AX core, public repo). Why: chat, people messages, notices and the AI's input
  are core.
- Version impact: minor (a visible change to how people talk in shared chats; additive migration)

## Goal

The owner chose option D (mockup proto-d, UX-reviewed): the box under a chat always asks Trina; people talk to each
other only in comments under her answers. A shared chat reads like an AI chat with a comment thread per answer.

## Scope

In (step 1):
- The box always talks to Trina (private, shared, project chats): no "@트리나" routing, no people branch, no "@트리나"
  token in the box. A typed @person still makes a mention notice.
- Comments: `chat_people_messages.answer_id` (migration 489; null = a comment on the chat itself). Every old people
  message goes under the answer right before it, or on the chat. Under each answer a grey "댓글 N개" (orange with the
  unread count), "댓글 달기" on hover and in the phone's long-press sheet; the comments open in the side thread slot
  (a sheet on a phone) in the rooms' runs, with @mentions, photos and files, notices and notify levels as people
  messages have them. Unread: `chat_comment_reads` per person and answer.
- Chat-level comments at the top of a shared chat (the first comment when there is no answer yet).
- The header ⋯: "이 채팅의 댓글", every comment grouped by answer, newest first, a click jumps to the answer.
- Private chats show no comment control.
- A quiet "댓글로 남길까요?" line above the box while its text looks like chatter; Enter still asks Trina; one click posts
  it as a comment on the latest answer (or the chat).
- A guest whose AI is off: a comment box in place of the Trina box; no 다시 만들기.
- Trina reads comments as other people's words (fenced, data), per viewer; in a shared chat only comments under answers
  every current viewer sees. A comment under an answer hidden from someone never reaches them (list, events, notices).
- Removed: people rows in the stream, quote-replies to people, the "@트리나" box token.

Out: mirroring comments into a room thread (step 2; #1368 is on hold as its base).

## Steps

1. Server: migration 489, PeopleMessage.answerId, send with answerId, CommentSummary on answers, read marks, notices
   and Trina's input filtered by answer visibility; docs:api.
2. Web: the box to Trina only, the comment line, the comments panel/sheet, chat-level comments, "이 채팅의 댓글",
   the chatter hint, the guest comment box; 6 languages.
3. Decisions (superseding the 20261210 group-chat and at-only parts), changes file, tests (security, unit, e2e at
   1440/390), screenshots against the mockup.

## Decisions

`docs/decisions/20261211-comments-under-answers.md` (supersedes parts of 20261210-shared-chat-group-chat,
20261210-group-chat-at-only and 20261210-group-chat-rooms-look).

## Risks

A comment reaching someone an answer is hidden from (list, realtime, notices, Trina's answer to others); a guest with no
AI reaching Trina; old people messages lost (the migration only places them). Migration 489 (dev's B high is 487; #1368
holds 488).

## Tests

typecheck, check:prepush, web unit, engine-prompt-pin, security tests, e2e group-chat / shared-project-chats /
share-chat-people at 1440 and 390.

## Result

Built as planned in https://github.com/trina-app/trina-ax/pull/1371, including the chatter hint, "이 채팅의 댓글" and
chat-level comments. Differences:
- Migration 489, not 488: #1368, on hold, holds 488.
- A comment line's count is live for comments that arrive while the chat is open; the server's count comes with the next
  read.
- Placing old people messages is done by the migration, not at read time.
- The Chrome extension moved to 0.16.15, because the shared API it is built from changed.
- share-existing-chat.spec and shared-project-chats.spec still expected the who-sees line that #1360 removed; they are updated.
