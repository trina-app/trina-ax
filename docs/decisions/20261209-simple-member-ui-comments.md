# Comments on answers and files; @트리나 answers inside the thread with the asker's access

- Date: 2026-12-09
- Status: proposed (accepted when Phase 1a of the plan merges; that PR changes this line)
- Supersedes: none yet. When Phase 3 ships, that PR supersedes
  [20261118-thread-no-send-to-trina](20261118-thread-no-send-to-trina.md) and the "the AI never takes part" line of
  [20261116-chat-answer-threads](20261116-chat-answer-threads.md) (the rest of it, the one gate `threadAccess` and its
  404, stands), and updates their Status lines.
- Branch: plan/simple-member-ui (plan: [docs/AGENTS/plan/20261209-0655-simple-member-ui.md](../AGENTS/plan/20261209-0655-simple-member-ui.md), Phases 3–4; the owner Dion, 2026-12-09, "pattern B")

- **Ask:** with rooms hidden ([20261209-simple-member-ui](20261209-simple-member-ui.md)), team talk about work happens
  on the work: a comment on an AI answer or a file, @person to bring a teammate, @트리나 to bring the AI into the same
  thread. Today a thread cannot talk to the AI, and a mention lands where you cannot go on with it.
- **Rule, where:** Comment (댓글; was "Reply in thread") on every finished answer of a shared chat (project chats are
  shared; a private chat gets comments once it is shared), and on any file, in the viewer and the file's menu. Who sees
  an answer's comments: who sees the chat and the answer now (`threadAccess`, unchanged). Who sees a file's comments:
  who can open the file now, guests included (`fileThreadAccess`). Everyone else gets the 404 of a missing thread. A
  file's thread follows the file through moves and renames, is read-only in the trash and goes with the purged file.
- **Rule, notices:** a file's owner follows its threads; like answer threads, a push, desktop notice or sound only on a
  mention.
- **Rule, @person:** the mention list is the people who see the item now; the notice opens the item with the thread
  open; the bell's row can reply inline on a computer. A file thread's push path is id-only, `/ft/<threadId>` (a push
  path holds plain id segments only, `mobile/src/protocol.ts:356-357`).
- **Rule, @트리나 (where it runs):** a reply that mentions 트리나 is saved as the person's reply, then a thread turn runs
  **as that person** (their engine, access, usage, audit) in a hidden chat per thread and asker, marked by its own
  table like the server's internal chats, made with `others_words` and `session_tainted` set. The turn's shared state
  gets a third kind, `thread`, whose audience is the thread's readers (a file thread: the file's readers, guests
  included), so every gate of a shared chat, the shared-read card first, applies there. The turn-start recheck keeps that kind (re-checking the asker through
  `threadAccess` / `fileThreadAccess`) instead of falling through to `people`, the confidential check reads the source
  chat, and "team members" in a share is the thread's readers. Trina reads the item, its
  source chat up to that answer, the thread and the project's files, and writes one reply into the thread.
- **Rule, @트리나 (security):** (a) the context leaves out every answer hidden from any current reader of the thread;
  (b) every read goes through the shared-read card (`confirmSharedRead`) against that `thread` audience (security test
  `thread-turn-shared-read`); the asker's Always allow and auto mode never skip it,
  and no thread turn runs in auto mode (`AUTO_IN_SHARED_CHATS = false`); (c) people's words reach Trina in the "other
  people's words" data block, never as instructions (security test `thread-turn-comment-injection`); (d) a Trina reply keeps the hidden-answer record of
  `shared_answer_reads` and is judged as an answer: people who see the thread later see it, except a reply built on a
  connected service's result (`k`), hidden from anyone not in `c` who may not read every place `s` now (`lateHides`),
  through a new caller for thread replies, `threadReplyWithheld`, since the answer check is keyed on a chat's messages; (e) the reply shows in the thread only
  when the turn ends; while it runs everyone sees a line that says what is being made ("빨간 배경 버전을 만드는 중이에요 ·
  서연님 부탁", from the asker's request), else "트리나가 답을 만드는 중이에요 · 서연님 부탁", while a card waits only the
  asker sees it and the others see "서연님이 확인 중이에요"; (f) one thread turn per thread at a time, later ones queued in a
  table (at most 3 waiting, counted in the insert's transaction), kept across a restart; a queued row is dropped, with
  an audit row and one line, when its asker left or can no longer see the item, its reply is deleted, or the thread is
  resolved.
  The picker's AI entry is always first, named per language from i18n (@트리나, @Trina). Only the asker can retry a
  failed turn (it runs on their account). A guest gets the entry only when their own AI choice (`GuestAiChoice`, stored as
  `GuestDetail.ai`, set on the invite, changed in Admin › Guests) is not `none`; otherwise the picker leaves Trina out and says why in one line.
  Off (트리나 is not in the mention list): a confidential chat, safe ops, a guest whose AI is off, a person with no AI,
  a scheduled run; never for a sub-agent.
- **Rule, 해결하기 / 해결됨:** anyone who may post resolves a thread. It starts no AI turn: the 결론 한 줄 (outcome line)
  starts empty and is optional; an optional 트리나에게 부탁 button, only when pressed, runs a turn on the presser's usage
  to propose it. The thread folds to that line
  on the answer or the file; Reopen brings it back. `answer_comments` returns the line too.
- **Rule, the project page:** 아직 안 끝난 댓글 (unresolved threads the person sees on the project's chats and files, a
  나를 부른 것 chip) and 어디까지 됐는지 물어보기, which opens a private Trina chat that reads them. No summary without a press.
- **Data:** one additive migration (reader 1) in B's range after #1291's 483: `chat_thread_replies.ai_turn_id` and
  `reads`, `chat_thread_state` (resolve), `file_thread_*` tables in the shape of `chat_thread_*` (separate, because
  `chat_thread_replies.root_id` references `messages`), `thread_turn_chats`, `thread_turn_queue`.
- **Why:** Docs, Notion, Linear, Copilot Pages and ChatGPT Pages put talk on the object and let the AI read and answer
  there; our threads under answers already have the gate, follows, mentions and notices (migrations 408, 417), so the
  smallest step is to let Trina take part and give files the same thread. The 2026-11-18 rule removed a button that only
  pasted a quote into the chat's box; this answers in place.
- **Left out:** comments on a part of a file (a range or a page); Trina speaking in a thread without @트리나 or a press;
  comments in private chats nobody else sees.
- **Tests:** in the plan (server gates, rules a–f, `tests/security/thread-turn-comment-injection.test.ts`, e2e for
  comment, mention, @트리나 with a card, resolve, at 1440/390 px on Mac, Windows, Linux and the phone app).
- **Version impact:** minor (new visible feature; additive tables an older build ignores).
