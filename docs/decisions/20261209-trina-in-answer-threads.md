# Comments on answers and files; @Trina answers inside the thread with the asker's access

- Date: 2026-12-09
- Status: accepted
- Supersedes: [20261118-thread-no-send-to-trina](20261118-thread-no-send-to-trina.md); the "the AI never takes part"
  line of [20261116-chat-answer-threads](20261116-chat-answer-threads.md) (the rest of it, the one gate `threadAccess`
  and its 404, stands)
- Branch: plan/simple-member-ui (plan: [docs/AGENTS/plan/20261209-0655-simple-member-ui-and-comments.md](../AGENTS/plan/20261209-0655-simple-member-ui-and-comments.md), Phases 3–4; the owner Dion, 2026-12-09, "pattern B")

- **Ask:** with rooms hidden ([20261209-member-ui-chatgpt-plus-drive](20261209-member-ui-chatgpt-plus-drive.md)), team
  talk about work happens on the work: a comment on an AI answer or a file, @person to bring a teammate, @Trina to bring
  the AI into the same thread. Today a thread cannot talk to the AI, and a mention lands where you cannot go on with it.
- **Rule, where:** "Comment" (was "Reply in thread") on every finished answer of a shared chat (project chats are
  shared; a private chat gets comments once it is shared), and on any file, in the viewer and the file's menu. Who sees
  an answer's comments is who sees the chat and the answer now (`threadAccess`, unchanged); who sees a file's comments
  is who can open the file now (`fileThreadAccess`); everyone else gets the 404 of a missing thread. A file's thread
  follows the file through moves and renames, is read-only in the trash and goes with the purged file.
- **Rule, @person:** the mention list is the people who see the item now; the notice opens the item with the thread
  open, and the bell's row can reply inline on a computer.
- **Rule, @Trina:** a reply that mentions Trina is saved as the person's reply, then a thread turn runs **as that
  person**: their engine, access, usage and Always allow (Rule A unchanged). Trina reads the item, its source chat up to
  that answer, the thread and the project's files (her normal tools, the asker's access), and writes her reply into the
  thread. Confirmation cards show to the asker only; the others see that Trina waits for them. People's words reach her
  in a data block marked as other people's words (as `answer_comments`), and the chat is marked as holding other
  people's words. The shared-chat audience checks apply, since everyone in the thread reads her reply.
  Off (Trina is not in the mention list): a confidential chat, safe ops, a guest whose AI is off, a person with no AI,
  a scheduled run; never for a sub-agent.
- **Rule, Resolve:** anyone who may post resolves a thread with an optional one-line outcome; it folds to that line on
  the answer or the file; Reopen brings it back. `answer_comments` returns the outcome too.
- **Rule, the project page:** "Open discussions" (unresolved threads the person sees on the project's chats and files,
  "Mentions me" chip) and a "Where are we?" button that opens a private Trina chat that reads them on demand. No
  summary is made without a press.
- **Data:** additive migration (reader 1) in B's range, the next free number after 482 on dev:
  `chat_thread_replies.ai_turn_id`, `chat_thread_state` (resolve), and `file_thread_*` tables in the shape of
  `chat_thread_*` (separate, because `chat_thread_replies.root_id` references `messages`).
- **Why:** Docs, Notion, Linear, Copilot Pages and ChatGPT Pages put talk on the object and let the AI read and answer
  there; our threads under answers already have the gate, follows, mentions and notices (migrations 408, 417), so the
  smallest step is to let Trina take part and to give files the same thread. The 2026-11-18 rule removed a button that
  only pasted a quote into the chat's box; this replaces it with an answer in place.
- **Left out:** comments on a part of a file (a range or a page); Trina speaking in a thread without an @Trina; comments
  in private chats that nobody else sees.
- **Tests:** in the plan (server gates, a security test for a thread turn that reads what other viewers cannot open,
  e2e for comment, mention, @Trina with a card, resolve, at 1440/390 px on Mac, Windows, Linux and the phone app).
- **Version impact:** minor (new visible feature; additive tables an older build ignores).
