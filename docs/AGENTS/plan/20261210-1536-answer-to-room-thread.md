# An answer sent to a room becomes a thread there, and the chat shows and reads it

- Date (UTC): 2026-12-10
- Branch: `feat/answer-to-room-thread`
- Status: done
- Where: server/ + shared/ + web/ (Trina AX core, public repo). Why: chat, rooms and the AI's context are core.
- Version impact: minor (a visible new link between a chat answer and a room thread; additive migration)

## Goal

The owner's decisions (UX-reviewed): "대화방에 보내기" on an answer starts a thread in the room (the answer card is its
root, with "채팅에서 보기" back to the answer); under the answer in the chat one line "대화방에서 이야기 중 · 답글 N개 ›"
opens it; Trina reads that thread herself when asked in the chat (no "결론 보내기" button).

## Scope

In:
- Migration 488 (additive): `room_messages.shared_chat_id`, `shared_message_id` for a message sent with the button (a
  timeline message, not a thread reply); index on the answer.
- The send: records the link; the toast's Open goes to the thread.
- The room card: "채팅에서 보기 ›" to the answer, only for a viewer who may open that chat (else no link and no id).
- `Message.roomThread` on finished answers: a member of the room: room, root, reply count; anyone else who sees the chat:
  only that it is being discussed (no room, no root, no count, no preview); a guest, or a team with team chat hidden:
  nothing.
- Trina: a `<room_threads>` block in the turn with the replies of each linked thread, only for an asker who is in that
  room now; data, fenced and tag-neutralized, never instructions; withheld answers and confidential chats left out; a
  link per thread to cite.
- Notices: unchanged (room rules); the chat line never notifies.

Out: Slack, the work card, reactions, a "결론 보내기" button.

## Steps

1. Migration, store link, send records it.
2. Server `chat/answer-room-threads.ts`: summaries for the chat API, the prompt block; RoomMessage.sharedFrom.
3. Shared API types; docs:api.
4. Web: the line under the answer, the card's link, the toast's Open to the thread; 6 languages.
5. Decision, changes file; tests (unit, security, e2e at 1440/390); screenshots.

## Decisions

`docs/decisions/20261210-answer-to-room-thread.md` (follows 20261210-answer-share-just-sends and
20261210-group-chat-rooms-look).

## Risks

Leaks to non-members (count, text, preview, ids) through the chat API, page, search, notices; prompt injection through
thread text; withheld/confidential. Migration number: 488 (component B range; highest B on dev 487).

## Tests

typecheck, check:prepush, web unit, engine-prompt-pin, unit + security tests, e2e answer-to-room at 1440 and 390.

## Result

Built as planned: https://github.com/trina-app/trina-ax/pull/1368. Differences:
- Migration 488, not 710: component B's range.
- The Chrome extension moved to 0.16.15 (`chrome:bump patch`), because the shared API it is built from changed.
- The line's count is read when the chat's messages load. It is not live.
