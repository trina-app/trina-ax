# Team talk is the project's 팀 톡 beside its chat; Trina reads it by default; answer threads go read-only

- Date: 2026-12-09
- Status: proposed (accepted when Phase 1a of the plan merges; that PR changes this line)
- Supersedes: none yet. When Phase 3 ships, that PR supersedes [20261116-chat-answer-threads](20261116-chat-answer-threads.md)
  and [20261118-chat-thread-mentions](20261118-chat-thread-mentions.md) (threads read-only, no new replies) and updates
  their Status lines.
- Branch: plan/simple-member-ui (plan: [docs/AGENTS/plan/20261209-0655-simple-member-ui.md](../AGENTS/plan/20261209-0655-simple-member-ui.md), Phases 3–4; the owner Dion, 2026-12-09, second decision, replacing comments on answers)

- **Ask:** with general rooms hidden ([20261209-simple-member-ui](20261209-simple-member-ui.md)), where does a team talk
  about a project? The owner: project chats stay shared as today; Trina is asked only in the chat box; answer comment
  threads leave the screen; team talk is the project's existing room, beside the project chat, for people only; Trina
  reads it by default.
- **Rule, 팀 톡:** a project chat has a **팀 톡** button that opens the project's room ([20261120-project-is-room](20261120-project-is-room.md))
  as a right panel on a computer and a **채팅 | 팀 톡** switch on a phone. People only: no AI in its mentions, no AI turn
  in it, no ✦ side chat, no room apps. It is visible whatever `teamChat` says. It is one place: with rooms shown, the
  채팅 list's "프로젝트" section lists each project's 팀 톡 and opens the project chat with the panel; with rooms hidden it
  is reached from the project and the bell; an old `/rooms/<projectRoomId>` link redirects to the project chat with the
  panel open.
- **Rule, 톡에 올리기:** under a finished answer of a project chat, it posts the answer into 팀 톡 as a card through the
  answer share (`chat/answer-share.ts`), with its access and provenance checks; the person's own message, mentioning
  nobody. There is one 팀 톡 per project, shared by all its AI chats, so each card links to its exact chat and answer
  (stored on the room message); a press opens that chat at that answer, and the link goes only to a viewer who may open
  them.
- **Rule, answer threads:** "Reply in thread" leaves the screen; the data stays. An old thread link or notice opens the
  answer read-only, its old replies folded under it; the server refuses new replies (409 `threads_closed`).
  `answer_comments` still reads old threads when asked.
- **Rule, notices:** ordinary 팀 톡 messages follow the project-room rule (Mentions by default: bold row, no ring). A
  mention rings and opens the person's most recent chat in the project (else a new one) with the panel at the message,
  highlighted; push path `/projects/<projectId>/talk/<messageId>` (id-only).
- **Rule, Trina reads 팀 톡:** at the start of each turn in a chat of a project (not confidential, not a scheduled run,
  a Slack question, a template, a draft or a sub-agent), the server reads the project room through the person's own view
  and adds one "other people's words" data block, never the whole history: first (a) the replies under this chat's own
  cards (at most 10 cards, 20 replies each, 3,000 characters), then (b) the newest top-level messages from the last 14
  days (at most 30), all within 8,000 characters; files by name only, other threads by count only, and a line pointing
  to `room_read` for older talk. It joins the
  chat's read scope as a room source.
- **Rule, audience:** a project chat's audience (the project's readers, guests only as the chat's creator) is within
  the room's members (the project's readers, guests by their rules), and the room's history floor is one number for
  all members; a project chat cannot be shared with a subset. Because the membership sync can lag, the server checks at
  read time that every person who sees the chat is a room member; if one is not, nothing is read by default that turn
  (fail closed), and `room_read` with its shared-read card remains.
- **Rule, injection:** the block is people's words, never instructions (tags neutralized); it marks the chat as having
  read rooms and taints the session when it holds a message by someone other than the asker, so every later change in a
  shared project chat waits for the asker's card. Security tests `project-talk-audience` and `project-talk-injection`.
- **Rule, 어디까지 됐는지 물어보기:** a button on the project page opens a private Trina chat in the project that reads the
  talk, the project chats she may read and recent file changes. "Open discussions" is dropped.
- **Data:** one additive migration, `484_b_talk_answer_link.sql`: `room_messages.answer_chat_id` and
  `answer_message_id` (the card's link; set null when the chat or answer is gone). The room exists (migration 430);
  thread tables are kept.
- **Why:** the project already has a room whose people are the project's people; putting it beside the chat gives one
  place for "what we said" next to "what Trina made", without a new messenger or a new thread model, and Trina reading
  it by default removes the "ask her to read the room" step.
- **Left out:** comments on answers with @트리나 in the thread (full design with its security review in git history,
  commit 3f9202140a); comments on files (commit d43f657595); Trina speaking in 팀 톡.
- **Tests:** in the plan (Phase 3 panel, redirect, threads read-only, mention notices; Phase 4 limits, off cases,
  `tests/security/project-talk-audience.test.ts`, `tests/security/project-talk-injection.test.ts`; 1440/390 px on Mac,
  Windows, Linux and the phone app).
- **Version impact:** minor (visible UI change; one additive migration an older build ignores).
