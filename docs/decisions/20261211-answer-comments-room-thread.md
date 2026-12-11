# An answer's comments are its project room's thread: one store, the comment rows (option D, step 2)

- Date: 2026-12-11
- Status: accepted
- Supersedes: in [20261210-answer-to-room-thread](20261210-answer-to-room-thread.md) the line under the answer
  ("대화방에서 이야기 중 · 답글 N개"); in [20261211-comments-under-answers](20261211-comments-under-answers.md) "Left out
  (step 2)". Kept from them: the send, the card's "채팅에서 보기", Trina's `<room_threads>` for any other link, the
  comment rules.
- Branch: feat/answer-to-room-thread (PR #1368; plan: docs/AGENTS/plan/20261210-2356-answer-comments-room-thread.md)

- **Ask (the owner, Dion):** in a project chat whose project has a room, an answer's comments ARE that room's thread: one
  conversation shown in the chat's comment panel and under the answer card in the room. "It shouldn't matter whether it's
  a project, shared or private chat": people do the same thing everywhere.
- **Rule, one store:** the comment rows (`chat_people_messages`, `answer_id`) are the store. They already carry the
  harder audience: who sees the chat, answers withheld per viewer, Trina's shared-audience rule, notices, edits, deletes,
  forks. A room thread has none of the withheld-answer rule and a second set of read and notice rules; keeping both in
  step would be a two-way sync. So the room's thread of such a card is a view of the comment rows, and the room keeps
  no replies of its own there.
- **Rule, which cards:** a timeline message sent with "대화방에 보내기" from an answer of a chat shared with its
  project, to that project's room (`commentLinks`, read at every use: a chat no longer shared, or moved, stops at once).
  Any other link (a private chat, a plain shared chat, another room) keeps its own room thread as before. So does a card
  that has room replies of its own (sent while its chat was not yet shared with the project): the panel, the room search,
  the export and room_read all show those replies, never half of each (security review of #1368).
- **Rule, the link is written with the card:** the send writes `shared_chat_id` / `shared_message_id` in the card's own
  insert (Rooms.send, `SharedAnswerMark.from`), so the room's event already says its thread is the comments and no room
  reply can come before the link (review of #1368: the link used to be written after the send).
- **Rule, who sees what (the stricter of the two, per viewer):**
  - In the room, every viewer of the card gets `answerComments`. Only a viewer who may also read the comments in the
    chat (opens the chat, the answer not withheld from them) gets `sharedFrom.comments` (`write` while they may comment)
    and the comments' count as the card's thread line. They read and write through the chat's own comment API.
  - A room member who does not see the chat, or from whom the answer is withheld: the card alone, a line that the talk is
    in the chat, no box, no count, no chat id.
  - A chat viewer who is not in the room: the comments as in step 1. No room, no root (no chip).
  - A reply to such a card through the rooms API is refused (409 `answer_comments`, in words: "this answer's talk is in its
    comments"), so no room-only replies exist.
  - The card's count follows the comments live: a comment added or deleted sends `room.thread` with the new count to each
    room member who may read them, nobody else.
  - room_read (the AI reading the room) gives no count for such a card, only that its talk is in the chat's comments.
- **Rule, Trina:** she reads these as comments (`peopleForPrompt`: in a shared chat only comments under answers every
  viewer sees), never as a `<room_threads>` block. #1368's audience rule stays for every other link.
- **Rule, the chat:** no line of its own under the answer: "댓글 N개" covers it. The comment panel's head has a
  "# <room>" chip to the room's thread, for a member of that room who sees the card (`Message.roomThread`: room, root,
  name).
- **Rule, "대화방에 보내기" stays; no automatic card:** sending is the step that puts the answer itself in front of the
  room, with the share's own checks (files some members cannot open, a withheld answer) and a person's choice. A card
  for every answer someone comments on would fill the project's room with cards nobody chose to post. Comments work the
  same with or without the card; once someone sends it, the room shows the same conversation.
- **Rule, cleanup:** a deleted comment is a stub in both places (one row). A deleted card takes the chip away. A chat or
  an answer deleted for good clears the link (migration 490's triggers), and the card is a plain card. Someone taken out of
  the project leaves both the chat and the room.
- **Left out:** room notices for comments (they notify by the chat's rules); the room search and the room side chat's reading of a thread (they do not
  see comments: stricter).
- **Tests:** `tests/security/answer-comments-room-thread.test.ts` (per viewer, withheld, Trina, the 409, deletes and
  removals), `tests/security/answer-room-thread.test.ts`, `web/test/unit/answer-room-thread.test.tsx`,
  `web/test/e2e/answer-to-room.spec.ts` at 1440 and 390.
- **Version impact:** minor (one conversation in two places; additive migration 490).
