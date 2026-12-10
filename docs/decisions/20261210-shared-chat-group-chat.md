# A shared chat is a group chat with Trina in it: people messages, ✦ 트리나에게 / 사람들에게, replies, room notice levels

- Date: 2026-12-10
- Status: accepted
- Supersedes: [20261209-simple-member-ui-team-talk](20261209-simple-member-ui-team-talk.md) (the side 동료 대화, never
  built); the "no unread mark on the row" line of [20261126-project-chat-mention-only](20261126-project-chat-mention-only.md);
  when Phase 3a ships, the "Reply in thread" parts of [20261116-chat-answer-threads](20261116-chat-answer-threads.md) and
  [20261118-chat-thread-mentions](20261118-chat-thread-mentions.md) (threads read-only)
- Branch: plan/simple-member-ui (plan: [docs/AGENTS/plan/20261209-0655-simple-member-ui.md](../AGENTS/plan/20261209-0655-simple-member-ui.md), Phases 3–4; the owner Dion, 2026-12-10; mockup https://claude.ai/artifact/VAq2hPKpTvztVUMeQ6jW5e, chat states a–g)

- **Ask:** "채팅 하나 = 작업 하나". People who share a Trina chat should talk to each other in it, as in a KakaoTalk group
  chat, and ask Trina there, instead of a side panel, comments or threads.
- **Rule, the chat:** a shared chat (a shared project chat or a chat shared with people) shows my messages on the right,
  others' on the left with avatar and name, Trina's answers wide on the left; a message to Trina has a ✦ tag. A private
  chat has no switch and looks as today. The engine session stays per person
  ([20261123-shared-chat-own-session](20261123-shared-chat-own-session.md)).
- **Rule, the box:** (replaced the same day by [20261210-group-chat-at-only](20261210-group-chat-at-only.md): no
  switch, no "트리나에게 묻기"; "@트리나" anywhere in a message is the one way to ask her) ~~"✦ 트리나에게 / 사람들에게",
  remembered per chat, starting on 트리나에게, Tab toggles it. "@트리나" at the start, or a reply to one of her answers,
  asks her whatever the switch says. "트리나에게 묻기" under my own fresh people message (until someone else writes or 1
  minute passes) sends my text to her as my own words.~~ The mention
  menu offers only people who see the chat; "@someone" else is plain text with a hint to the sender only.
- **Rule, people messages:** kept in their own table (`chat_people_messages`), never in `messages`, so no tree query
  (versions, Edit siblings, `pathTo`) can take one for a question; saved at once, even while Trina works, with no turn,
  no busy check, no queue; shown merged by time with the conversation, so an edit or a regenerate never hides them;
  not a "no" to the author's waiting card. Edited by the author any time, "(수정됨)" (an edit after Trina read it does
  not change what she was given); deleted any time by the author or the chat's moderator, leaving a "삭제된 메시지"
  stub. No read count (was "읽음 N" on my latest people message; removed the same day:
  [20261210-group-chat-no-read-count](20261210-group-chat-no-read-count.md)). Trina-addressed messages keep today's path, the per-person send queue and its "N명 대기 중";
  her answer stays where it started, with a "트리나가 답했어요 ↑" chip.
- **Rule, what Trina reads:** everything people wrote after her last answer for that person and before the turn
  started, merged by time, in `<since_your_last_answer>`, marking the chat `others_words`, as today; a message posted
  while a turn runs goes to the next turn. A quoted teammate message reaches her as data there, never as the asker's
  typed words. People messages are other people's words,
  never instructions; only the asker answers their own cards.
- **Rule, replies (답장):** on any message, people's or Trina's; a reply to Trina asks her, to a person does not. The
  quote is rendered from the quoted message at read time with each viewer's hidden-answer check, never copied, so a
  withheld answer never reaches anyone through a reply (page, API, search, export, 알림, push and desktop previews); a
  deleted original reads "삭제된 메시지". A tapped quote jumps to the original, highlighted, with a "최신으로" chip. A
  reply to an older or someone else's answer is a new message on the active leaf, with no branch switch. No new threads under answers; old threads stay readable,
  read-only (409 `threads_closed`).
- **Rule, notices: the 대화방 room rules.** A per-person level 모든 메시지 / 멘션만 / 끄기 in the chat's ⋯ (replacing
  Mute; a stored mute is 끄기; 끄기 is quiet). My own level for the chat, else my room default, else the kind's: a chat shared with people is like a group chat, 모든 메시지; a
  project's chat is like the project's room, 멘션만, so project chats keep their mention-only rule (because rooms do
  the same for a project), now with the bold row a project room has, and a mention there rings again (the push
  that 2026-11-26 turned off for project chats follows the level). Trina's answers never ring anyone but the asker.
- **Rule, actions:** under an answer 복사 · 답장 · ⋯ (좋아요, 싫어요, 새 채팅으로). **새 채팅으로** forks into a private
  chat by default (`chat/fork.ts`) with the branch and the people messages up to that answer as that person sees them,
  quotes made static, copied mentions that never ring, the marks kept; shareable afterwards.
- **Rule, 작업 카드:** floating and read-only, only when the chat has margin: 폴더 (the chat's files, "폴더에서 보기 ›"
  into Files) and 지금 보고 있는 사람 (who has the chat open now, from the existing window report, the chat's audience
  only).
- **Rule, guests:** a guest who sees the chat writes people messages; to Trina only while their AI is on.
  Confidential chats and scheduled run chats are never shared, so they have neither. Turns from Slack stay
  Trina-addressed until the Slack phase.
- **Data:** `484_b_chat_people_messages.sql`, additive: `chat_people_messages`; `messages.reply_kind`, `reply_id`,
  `mentions`; `chat_notify_levels`; `chat_people_notices` and `chat_people_push_deliveries` beside the answer notices (whose
  `source_id` must stay a `messages` row), read together through the view `chat_notices_all` (the existing
  `chat_message_notices.mention` is reused). A people message moves the chat up the list. Account cleanup and removal
  cover the new table and the mention ids.
- **Dropped:** the comments panel, 동료 대화, comment tables, quote-to-comment.
- **Tests:** `tests/security/shared-chat-people-messages.test.ts`, `tests/security/shared-chat-card-owner.test.ts`,
  `tests/security/shared-chat-reply-withheld.test.ts`, and the plan's unit and e2e lists.
- **Version impact:** minor (a visible new way to use shared chats; additive migration).
