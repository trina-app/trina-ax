# Comments on AI answers; @트리나 answers inside the thread with the asker's access

- Date: 2026-12-09
- Status: proposed (accepted when Phase 1a of the plan merges; that PR changes this line)
- Supersedes: none yet. When Phase 3 ships, that PR supersedes
  [20261118-thread-no-send-to-trina](20261118-thread-no-send-to-trina.md) and the "the AI never takes part" line of
  [20261116-chat-answer-threads](20261116-chat-answer-threads.md) (the rest of it, the one gate `threadAccess` and its
  404, stands), and updates their Status lines.
- Branch: plan/simple-member-ui (plan: [docs/AGENTS/plan/20261209-0655-simple-member-ui.md](../AGENTS/plan/20261209-0655-simple-member-ui.md), Phases 3–4; the owner Dion, 2026-12-09, "pattern B")

- **Ask:** with rooms hidden ([20261209-simple-member-ui](20261209-simple-member-ui.md)), team talk about work happens
  on the work: a comment on an AI answer, @person to bring a teammate, @트리나 to bring the AI into the same thread.
  Today a thread cannot talk to the AI, and a mention lands where you cannot go on with it.
- **Rule, where:** Comment (댓글; was "Reply in thread") on every finished answer of a shared chat (project chats are
  shared; a private chat gets comments once it is shared). Who sees an answer's comments: who sees the chat and the
  answer now (`threadAccess`, unchanged); everyone else gets the 404 of a missing thread. **Files get no comments**
  (the owner, 2026-12-09: "do we even need comments on files?"): a file is discussed under the answer that made it, or
  attached to a comment.
- **Rule, notices:** as threads today: followers get a bell row and an unread dot; a push, desktop notice or sound only
  on a mention. The notice opens the answer with its thread open (`/c/<chatId>/t/<messageId>`, unchanged).
- **Rule, @트리나 (where it runs):** a reply that mentions 트리나 is saved as the person's reply, then a thread turn runs
  **as that person** (their engine, access, usage, audit) in a hidden chat per thread and asker, marked by its own
  table like the server's internal chats, made with `others_words` and `session_tainted` set. The turn's shared state
  gets a third kind, `thread`, which wraps the source chat's own kind (project or people), so every gate of that shared
  chat applies, the shared-read card first; the turn-start recheck keeps the kind (re-checking the asker through
  `threadAccess`), the confidential check reads the source chat, and searches, saves and "team members" act as in the
  source chat. Trina reads the answer, its source chat up to it, the thread and the project's files, and writes one
  reply into the thread.
- **Rule, @트리나 (security):** (a) the context leaves out every answer hidden from any current reader of the thread;
  (b) every read goes through the shared-read card (`confirmSharedRead`) against the thread's readers (the source chat's
  people, with the source chat's owner as its owner so a guest who made it stays in, less anyone the answer is hidden
  from; the notice place, `chat:` places and the project read the source chat, only the session check stays on the
  hidden chat; security test `thread-turn-shared-read`, a full turn start); the
  asker's Always allow and auto mode never skip it, and no thread turn runs in auto mode (`AUTO_IN_SHARED_CHATS =
  false`); (c) people's words reach Trina in the "other people's words" data block, never as instructions (security test
  `thread-turn-comment-injection`); (d) the owner's "same as today": a Trina reply keeps the hidden-answer record of
  `shared_answer_reads` and is judged as an answer (`lateHides`, through a new caller `threadReplyWithheld`): people
  who see the thread later see it, except a reply built on a connected service's result (`k`), hidden from anyone not in
  `c` who may not read every place `s` now; (e) the reply shows in the thread only when the turn ends; while it runs
  everyone sees "트리나가 답을 만드는 중이에요 · 서연님 부탁", while a card waits only the asker sees it and the others see
  "서연님이 확인 중이에요"; (f) one thread turn per thread at a time, later ones queued in a table (at most 3 waiting,
  counted in the insert's transaction), kept across a restart; a queued row is dropped, with an audit row and one line,
  when its asker left or can no longer see the answer, its reply is deleted, or the thread is resolved.
  The picker's AI entry is always first, named per language from i18n (@트리나, @Trina). Only the asker can retry a
  failed turn (it runs on their account). A guest gets the entry only when their own AI choice (`GuestAiChoice`, stored
  as `GuestDetail.ai`, set on the invite, changed in Admin › Guests) is not `none`; otherwise the picker leaves Trina
  out and says why in one line.
  Off (트리나 is not in the mention list): a confidential chat, safe ops, a guest whose AI is off, a person with no AI,
  a scheduled run; never for a sub-agent.
- **Rule, 해결하기 / 해결됨:** anyone who may post resolves a thread. It starts no AI turn: the 결론 한 줄 (outcome line)
  starts empty and is optional; an optional 트리나에게 부탁 button, only when pressed, runs a turn on the presser's usage
  to propose it. The thread folds to that line under the answer; Reopen brings it back. `answer_comments` returns the
  line too.
- **Rule, the project page:** 아직 안 끝난 댓글 (unresolved threads the person sees on the project's chats, a 나를 부른 것
  chip) and 어디까지 됐는지 물어보기, which opens a private Trina chat that reads them. No summary without a press.
- **Data:** one additive migration (reader 1), `484_b_comments.sql` (after #1291's 483, merged 2026-12-09):
  `chat_thread_replies.ai_turn_id` and `reads`, `chat_thread_state` (resolve), `thread_turn_chats`, `thread_turn_queue`.
- **Why:** Docs, Notion, Linear, Copilot Pages and ChatGPT Pages put talk on the object and let the AI read and answer
  there; our threads under answers already have the gate, follows, mentions and notices (migrations 408, 417), so the
  smallest step is to let Trina take part. The 2026-11-18 rule removed a button that only pasted a quote into the chat's
  box; this answers in place.
- **Left out:** comments on files (only if users ask; the design notes are in git history, commit d43f657595); Trina
  speaking in a thread without @트리나 or a press; comments in private chats nobody else sees.
- **Tests:** in the plan (server gates, rules a–f, `tests/security/thread-turn-shared-read.test.ts`,
  `tests/security/thread-turn-comment-injection.test.ts`, e2e for comment, mention, @트리나 with a card, resolve, at
  1440/390 px on Mac, Windows, Linux and the phone app).
- **Version impact:** minor (new visible feature; additive tables an older build ignores).
