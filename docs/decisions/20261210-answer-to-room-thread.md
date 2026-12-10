# An answer sent to a room starts a thread there; the chat shows it in one line and Trina reads it herself

- Date: 2026-12-10
- Status: accepted
- Supersedes: none (extends [20261210-answer-share-just-sends](20261210-answer-share-just-sends.md); the line follows the
  look of [20261210-group-chat-rooms-look](20261210-group-chat-rooms-look.md))
- Branch: feat/answer-to-room-thread (plan: [docs/AGENTS/plan/20261210-1536-answer-to-room-thread.md](../AGENTS/plan/20261210-1536-answer-to-room-thread.md);
  the owner Dion, UX-reviewed mockup proto-cuts-v3)

- **Ask:** an answer sent to a room should become the place where the team talks about it, and the chat should know.
  The owner turned down a "결론 보내기" button: "AI 시대에 맞지 않음, 지가 봐야지" (Trina reads the thread herself).
- **Rule, the send:** "대화방에 보내기" on an answer still posts the answer card (the note, then the answer as a quote) to
  the room's timeline. That message is the root of a thread: the toast's 열기 opens the thread, and the card has
  "채팅에서 보기 ›" back to the answer. The card is shown only to people who may open that chat; everyone else gets no
  link and no chat id. A project's chat picks its project's room at the start. A room side chat's "send here" into a
  thread starts nothing new. The link is kept on the room message: `room_messages.shared_chat_id` and
  `shared_message_id` (migration 488, additive).
- **Rule, the line under the answer:** "대화방에서 이야기 중 · 답글 N개 ›" (`Message.roomThread`) opens the thread for a
  member of that room now. Someone who sees the chat but is not in the room reads only "대화방에서 이야기 중": the API
  sends an empty object, with no room, no root, no count and no preview. Guests and teams that hide their chat rooms
  (`teamChat` hidden) get no line. The line never notifies anyone. Replies notify by the room's own rules.
- **Rule, Trina:** a turn in that chat gets one `<room_threads>` block. It holds the replies of each thread that an
  answer on the turn's branch started, read through the rooms' own rule (`Rooms.thread`: membership, what the asker sees
  from when, answers hidden from them). It is given only to an asker who is in that room now, never for an answer
  hidden from the asker, never in a confidential chat. The replies are other people's words, given as data: tags are
  neutralized, so a reply cannot close the block, and the chat counts as holding other people's words. She may cite the
  thread with its link ("대화방 스레드에서 B안으로 정했어요"). At most 40 replies per thread and 12,000 characters in all,
  the newest kept.
- **Left out:** a Slack variant, a work-card section, reactions, a "결론 보내기" button, a live count (the line's count
  is read when the chat's messages are read).
- **Tests:** `tests/security/answer-room-thread.test.ts` (member vs non-member through the chat API and the room search,
  the card link per viewer, Trina's turn for each, injection, withheld, team chat hidden, no chat notice),
  `web/test/unit/answer-room-thread.test.tsx`, `web/test/e2e/answer-to-room.spec.ts` at 1440 and 390.
- **Version impact:** minor (a visible new link between an answer and a room thread; additive migration).
