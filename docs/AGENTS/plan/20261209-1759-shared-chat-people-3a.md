# A shared chat is a group chat with Trina in it: the server half (Phase 3a)

- Date (UTC): 2026-12-09 17:59
- Branch: `feat/shared-chat-people-3a`
- Status: in progress
- Where: server (chat, notifications, accounts), shared API contract. Why: Phase 3a of
  [20261209-0655-simple-member-ui](20261209-0655-simple-member-ui.md), the owner's decisions
  [20261210-shared-chat-group-chat](../../decisions/20261210-shared-chat-group-chat.md) and
  [20261210-main-box-mentions](../../decisions/20261210-main-box-mentions.md) (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a new way to use shared chats through the API; an additive migration; no route or field is
  removed)

## Goal

People who share a Trina chat talk to each other in it and ask Trina there. This PR builds what the web app (3b, the
next PR) needs from the server: people messages that start no turn, quote-replies rendered per viewer, @person mentions
in the main box, room-style notice levels per chat, and Trina reading people's words as data only. The answer tree
(`messages`) keeps meaning "the conversation with Trina".

## Scope

In (the plan's Phase 3a items 1–15, as written there):

- Migration `484_b_chat_people_messages.sql` (re-checked against origin/dev: highest B is 483): `chat_people_messages`,
  `messages.reply_kind` / `reply_id` / `mentions`, `chat_notify_levels` (filled from `chat_mutes` as 'off'),
  `chat_people_notices` + `chat_people_push_deliveries`, the view `chat_notices_all`.
- The people-only send path `POST /api/chats/:id/people-messages` (no turn, no busy or next check, no budget, no queue,
  never a "no" to a waiting card; `touchChat`), list, edit (author, any time, "(edited)") and delete (author or the
  chat's moderator, a stub stays).
- Trina-addressed sends keep today's path and queue; they now carry `replyTo` and `mentions`.
- Trina reads people messages only through the time merge (after this person's last answer, before the turn was asked)
  into `<since_your_last_answer>` (and the fresh-session history), labelled as other people's words, the chat marked
  `others_words`; a quote reaches her as data in its own block, never in the asker's typed content.
- Quotes rendered at read time with each viewer's withheld-answer check (page, API, realtime, export, notice and push
  previews, Trina's input); a deleted original reads as deleted.
- @person mentions kept only for people who see the chat now; they never start Trina. `GET …/mention-people`.
- Notice levels (all / mentions / off per person and chat; own → room default → kind default: people-shared chat 'all',
  project chat 'mentions'; a stored mute is 'off'); `chatMessageWanted` follows the level, so project-chat mentions
  ring; every notice reader goes through `chat_notices_all`.
- Read receipts ("read by N") on my latest people message in chats of 20 people or fewer.
- Fork (새 채팅으로): the people messages up to that answer as that person sees them, quotes made static, mentions that
  never ring.
- Export, ⌘K search, past chats (search_chats) include people messages, gated per viewer.
- Account cleanup and removal cover the new tables and the mention ids.
- Guests write people messages where they see the chat; to Trina only while their AI is on.
- Old answer threads become read-only (409 `threads_closed`).
- docs/CONNECTIONS.md (the shared-chat line), docs/ASKS.md ("typing is a no" is for Trina-addressed sends),
  decisions superseded by this phase, `changes/shared-chat-people-3a.md`.

Out: the web UI (3b), the 작업 카드 (3c), the project page (Phase 4), Slack (Phase 5).

## Steps

1. Migration 484 and its migration test (an older build's queries over `messages` return the same rows).
2. Shared contract: `PeopleMessage`, `ReplyQuote`, `ChatNotifyLevel`, `Message.replyTo` / `mentions`,
   `Chat.notifyLevel`; bodies and endpoints; the `chat.people` event; a pure `sendRoute` (who a send goes to).
3. `server/src/chat/people-messages.ts`: the gate, send, list, edit, delete, quotes, mentions, receipts, the realtime
   fan-out, and the prompt merge.
4. Notices: levels, people notices, the view for every reader, push sources, mark read, cleanup.
5. Turn: the time merge and the quote block; `others_words`.
6. Routes, threads read-only, guests, fork, export, search, past chats, accounts.
7. Tests (below), docs, changes file.

## Decisions

None new: the owner's [20261210-shared-chat-group-chat](../../decisions/20261210-shared-chat-group-chat.md) and
[20261210-main-box-mentions](../../decisions/20261210-main-box-mentions.md). This PR sets
[20261116-chat-answer-threads](../../decisions/20261116-chat-answer-threads.md) and
[20261118-chat-thread-mentions](../../decisions/20261118-chat-thread-mentions.md) to superseded.

## Risks

- Security: people messages are untrusted input for every other person's Trina (data only, never typed content, the
  chat marked `others_words`, they start nothing, only the asker answers their cards). Security review (Opus) before
  merge.
- Migration 484 is additive (reader 1). An older build ignores the new tables and columns.
- No new screen strings in the web app (3b adds them); server strings through `chat/i18n.ts` in six languages.

## Tests

`bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`, the chat unit shards and `tests/security` on
Bun 1.3.12. New: `tests/unit/b-chat-people-tree.test.ts`, `b-chat-people-messages.test.ts`,
`b-chat-people-messages-migration.test.ts`, `b-chat-notify-levels.test.ts`, `shared/chat-send-route` unit,
`tests/security/shared-chat-people-messages.test.ts`, `shared-chat-card-owner.test.ts`,
`shared-chat-reply-withheld.test.ts`, and the permission-matrix cases of the new routes.

## Result

Filled in at the end.
