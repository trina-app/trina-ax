# The box always asks Trina; people talk in comments under her answers (option D, step 1)

- Date: 2026-12-11
- Status: accepted
- Supersedes: in [20261210-shared-chat-group-chat](20261210-shared-chat-group-chat.md) the "people messages in the
  stream", "replies (답장)" and "the box" parts; [20261210-group-chat-at-only](20261210-group-chat-at-only.md) ("@트리나"
  is the one way to ask her; the ✦ button, the token in the box); in [20261210-group-chat-rooms-look](20261210-group-chat-rooms-look.md)
  the people rows of the runs and the 답장 hover action. Kept from them: people messages in their own table, the notice
  levels, the per-viewer rules, the runs' look for questions and answers.
- Branch: feat/comments-under-answers (plan: docs/AGENTS/plan/*-comments-under-answers.md; the owner Dion chose option D,
  mockup proto-d, UX-reviewed; https://claude.ai/artifact/TPcQHQ6pjHfZeGJLBTQ5me)

- **Ask:** a shared chat read as a group chat where every line could be for people or for Trina, with "@트리나" deciding.
  People missed it both ways. The owner picked option D: the box asks Trina, always; people talk beside her answers.
- **Rule, the box:** in every chat (private, shared, project) the box sends to Trina. No "@트리나" routing, no ✦ button,
  no "@트리나" token, no quote chip. A typed "@person" (someone who sees the chat) still makes their mention notice;
  "@someone" who does not see it is a hint to the sender alone.
- **Rule, comments:** people talk only in comments, kept as people messages (`chat_people_messages`) with `answer_id`,
  the answer they are under (migration 489). `null` is a comment on the chat itself, which is how the first word goes
  in a shared chat with no answer yet; such comments show as one line at the top of the chat.
  - Under each answer a grey "댓글 N개" with the faces of who commented. It turns orange with "새 댓글 N" only while some
    are unread (`chat_comment_reads` per person and answer; others' comments after their last look).
  - "댓글 달기" is on the answer's hover bar and in a phone's long-press sheet.
  - A click opens that answer's comments in the thread column beside the chat (the whole screen on a phone), in the
    rooms' runs, with @mentions, photos and files, edit and delete, notices and notify levels as people messages had.
  - The title menu has "이 채팅의 댓글": every comment I see grouped by answer, newest first; a click goes to the answer.
  - Private chats show none of it.
- **Rule, the chatter hint:** while the box's words look like talk to people (a short line with words such as 언제,
  어디서, 점심, 회의, ㅋㅋ, 고마워요), one quiet line above the box: "사람들에게 하는 말인가요? 댓글로 남기기 · Enter는 트리나에게".
  Enter still asks Trina; the click posts the words as a comment on the newest answer (or the chat).
- **Rule, a guest whose AI is off:** a comment box in place of the Trina box (the newest answer, else the chat), and no
  다시 만들기. The server already refuses them a turn.
- **Rule, who sees what:** a comment under an answer hidden from someone (the shared-answer record) never reaches them:
  not in the list, not in a realtime event, no notice (even when it mentions them), no summary; they cannot comment on
  it (404). Trina reads comments as other people's words (labelled with the answer they are under, fenced, data, never
  instructions), by the people-message rules: written before the turn was asked, for the asker; in a shared chat only
  comments under answers every current viewer sees (her answer reaches all of them).
- **Rule, old people messages:** migration 489 places each one under the answer made right before it in its chat, or on
  the chat when there was none. Nothing is deleted or rewritten.
- **Removed:** people rows in the stream, quote-replies to people and their chip, the box's "@트리나" token, its ✦ button
  and its cue, the "to people" send of the main box. Old threads under answers stay read-only as before.
- **Left out (step 2):** mirroring comments into the project's room thread ([#1368](https://github.com/trina-app/trina-ax/pull/1368)
  on hold as its base).
- **Tests:** `tests/security/comments-under-answers.test.ts`, `web/test/unit/comments-under-answers.test.tsx`,
  `web/test/e2e/group-chat.spec.ts` at 1440 and 390.
- **Version impact:** minor (a visible new way to talk in shared chats; additive migration).
