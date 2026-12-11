# Option D step 2: an answer's comments are its project room's thread

- Date (UTC): 2026-12-10 23:56
- Branch: `feat/answer-to-room-thread` (PR #1368, on top of step 1 #1371)
- Status: done
- Where: server/ + shared/ + web/ (Trina AX core, public repo). Why: chat, rooms and the AI's context are core.
- Version impact: minor (a visible change in how an answer sent to a project's room is talked about; additive migration)

## Goal

The owner's decision: in a project chat whose project has a room, an answer's comments ARE that room's thread. One
conversation, two places: the chat's "댓글 N개" panel (with a "# <room>" chip) and the room's answer card with its
thread. A comment written in either place shows in both. Plain shared chats: no change from step 1.

## Design (one store)

- The store is the comment rows (`chat_people_messages`, `answer_id`): they already carry the chat's audience rules
  (who sees the chat, answers withheld per viewer), Trina's shared-audience rule, notices, edits, deletes and forks.
- The room's thread of such a card is a view of those rows. A room member sees them only when they may also see them in
  the chat (open the chat, the answer not withheld from them): the stricter of the two audiences, per viewer. Everyone
  else in the room sees the card and one line saying the talk is in the chat; nothing else.
- A room-thread reply to such a card is refused (409 `answer_comments`): no room-only replies, so nothing needs a sync.
  The room's thread box writes a comment through the chat's own comment API.
- "대화방에 보내기" stays: it is the step that puts the answer itself in front of the room, with the share's own checks.
  No automatic card on the first comment.
- #1368's line "대화방에서 이야기 중 · 답글 N개" is removed; `Message.roomThread` now feeds the panel's chip only.

## Steps

1. Server: `commentsLinkOf` (a card in its chat's project room, the chat shared); the room send refuses thread replies
   to it; `RoomMessage.answerComments` for every viewer, `sharedFrom.comments` (read/write) and a comment-count thread
   summary for a viewer who may read them; `Message.roomThread` only for such links, with the room's name.
2. Web: the room's thread panel renders the answer's comments (step 1's panel) for such a card; the chat panel's chip.
3. Decision file, changes file, Chrome extension re-bump, docs:api.
4. Tests: security (per viewer, withheld, Trina, deletes/removals), web unit, e2e at 1440 and 390.

## Risks

A comment reaching a room member who may not see the chat or the answer; room-only replies split the store; the
migration number (dev has 489: this takes 490).

## Tests

typecheck, check:prepush, chrome:check, security + unit tests, permission-matrix, web fast, e2e answer-to-room.

## Result

Built as planned on PR #1368 (decision: docs/decisions/20261211-answer-comments-room-thread.md). Differences:
- The room's thread panel draws step 1's own CommentsPanel (its head and the card given), so the room shows exactly what
  the chat's panel shows, live by the chat's events.
- On a phone, step 1's long-press sheet in a shared chat has no "대화방에 보내기" (its mockup); the phone e2e sends by API.
- The Chrome extension moved to 0.16.16 (dev took 0.16.15). The migration is now 490: check:migrations needs a number above dev's 489 (step 1), so 488 could not stay.
