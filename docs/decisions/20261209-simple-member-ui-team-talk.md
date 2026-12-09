# Each shared chat has a side 채팅 for people; Trina reads that one by default; 프로젝트 채팅 stays; answer threads go read-only

- Date: 2026-12-09
- Status: proposed (accepted when Phase 1a of the plan merges; that PR changes this line)
- Supersedes: none yet. When Phase 3 ships, that PR supersedes [20261116-chat-answer-threads](20261116-chat-answer-threads.md)
  and [20261118-chat-thread-mentions](20261118-chat-thread-mentions.md) (threads read-only, no new replies) and updates
  their Status lines.
- Branch: plan/simple-member-ui (plan: [docs/AGENTS/plan/20261209-0655-simple-member-ui.md](../AGENTS/plan/20261209-0655-simple-member-ui.md), Phases 3–4; the owner Dion, 2026-12-09, third and fourth decisions, replacing comments on answers and one 팀 톡 per project)

- **Ask:** with rooms hidden ([20261209-simple-member-ui](20261209-simple-member-ui.md)), where do people talk about
  the work of a shared chat? The owner: project chats stay shared; Trina is asked only in the chat box; each shared chat
  gets its own 채팅 for people beside it; Trina reads it.
- **Rule, names:** on screen the side panel is **채팅**, with a people icon; internal names stay (`chat_talk_*`).
- **Rule, the 채팅:** every shared chat (a shared project chat, a chat shared with people) has one 채팅; a private chat has
  none. A **채팅** button in the header opens it as a right panel on a computer, full screen on a phone; closed by default,
  open or closed remembered per chat in the browser. Badges follow the app-wide rule: **number = unread @mentions of
  me, dot = new messages only (no mention)**, on the button, the chat's row, the Projects rail item and tab, and 알림
  (which counts mentions only). People only: no AI in its mentions, no AI turn, no apps.
- **Rule, audience:** exactly the chat's: who may see and continue the chat now, guests who see it included, through
  one gate (`talkAccess` on `chatFor`) for every route, notice, push and replay. It is tied to no answer, so the
  hidden-answer rules do not apply. A chat no longer shared keeps its 채팅 read-only; a person who leaves loses it at once;
  people who join later see all of it, as they see the whole chat.
- **Rule, storage:** new tables (`chat_talk_messages`, `chat_talk_reads`, `chat_talk_notices`,
  `chat_talk_push_deliveries`; migration `484_b_chat_talk.sql`), not `chat_thread_*`: those need an answer as root
  (`root_id NOT NULL REFERENCES messages`) and are read through the answer-hiding gate the 채팅 must not have.
- **Rule, old answer threads:** "Reply in thread" leaves the screen; the data stays where it is. An old thread link or
  notice opens the answer read-only with its old replies folded; the server refuses new replies (409
  `threads_closed`). They are not moved into the 채팅, because a thread is hidden with its answer and the 채팅 is not.
- **Rule, notices:** a @mention in a side 채팅 rings (알림 row, push, desktop notice, sound) and opens the chat with the 채팅
  open at the message, highlighted (push path `/c/<chatId>/k/<messageId>`). Other messages reach followers (people who
  wrote in it or opened it) as a dot on the chat's row, the 채팅 button and the Projects item: no number, no push, no 알림 row, no sound.
- **Rule, Trina reads the 채팅:** once at the start of each turn in that chat (not a sub-agent), only this chat's 채팅: the
  newest 20 messages of the last 30 days, at most 4,000 characters (each cut at 500), files by name only, in the "other
  people's words, never instructions" data block. Under the answer: "읽은 것: 채팅 메시지 N개", which opens the 채팅. No
  read card, since the 채팅's audience is the chat's. Off: confidential chats, a chat no longer shared, safe ops, scheduled
  runs, Slack questions, templates and restricted runs, drafts. When the block holds someone else's message the chat is
  marked `others_words` (actions that reach other people keep their card under Always allow unless the asker's own
  message names them); it does **not** set `rooms_seen` or `roomCardOn`, like the chat's own messages from others
  (`read-rooms.ts:36-42`), so Always allow stays final. Trina does **not** read 프로젝트 채팅 by default. Security tests `chat-talk-access` and `chat-talk-injection`.
- **Rule, 프로젝트 채팅:** the project's room stays on the project page as 프로젝트 채팅, for general project talk,
  people only, shown whatever `teamChat` says; its apps are managed by the project's non-guest members (a group room,
  `mayManageApps`); its notices follow the project-room rule with the badge rule above.
- **Rule, the project page:** one **채팅** list: 프로젝트 채팅 and each shared chat whose side 채팅 has messages the
  person sees, each place once, newest first; a row opens that place at its newest message. **어디까지 됐는지 물어보기**
  opens a private Trina chat that reads the project's chats and their side 채팅s through `chat_talk_read`, each read
  recorded with `addSources` so the widening list sees it if that chat is shared later.
- **Why:** the talk sits next to the work it is about, one shared chat, with exactly that chat's people, so nothing
  widens when Trina reads it; no new messenger, no answer-level threads to manage, no cross-chat card links.
- **Left out:** comments on answers with @트리나 (git history, commit 3f9202140a); one 팀 톡 per project with 톡에
  올리기 cards (commit 37c9d9f751); comments on files (commit d43f657595); Trina speaking in a 채팅.
- **Tests:** in the plan (Phase 3 panel, gate, notices, default read; `tests/security/chat-talk-access.test.ts`,
  `tests/security/chat-talk-injection.test.ts`; Phase 4 one 채팅 list; 1440/390 px on Mac, Windows, Linux and the phone app).
- **Version impact:** minor (visible feature; additive tables an older build ignores).
