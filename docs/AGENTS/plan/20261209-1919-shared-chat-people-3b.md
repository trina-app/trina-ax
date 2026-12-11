# A shared chat is a group chat with Trina in it: the web half (Phase 3b)

- Date (UTC): 2026-12-09 19:19
- Branch: `feat/shared-chat-people-3b` (on top of `feat/shared-chat-people-3a`, #1321; merges after it)
- Status: done (PR open; merges after #1321)
- Where: web (the chat page, its messages, the composer, the chat's menu, the old thread panel), the web mock server
  and e2e, AI-scenario cases. Why: Phase 3b of [20261209-0655-simple-member-ui](20261209-0655-simple-member-ui.md),
  the owner's decisions [20261210-shared-chat-group-chat](../../decisions/20261210-shared-chat-group-chat.md) and
  [20261210-main-box-mentions](../../decisions/20261210-main-box-mentions.md) (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a visible new way to use shared chats; no setting, route or field is removed)

## Goal

People who share a Trina chat see it as a group chat: they talk to each other there and ask Trina there. The server
half (3a) is in #1321; this PR draws it. A private chat looks as today.

## Scope

In (the plan's Phase 3b items 1–9):

- **Layout** in shared chats: my messages on the right, others' on the left with avatar, name and time, Trina's answers
  wide on the left with "트리나 · ○○에게"; a message to Trina has a ✦ "트리나에게" tag; people messages
  (`GET /api/chats/:id/people-messages`) merged with the conversation by time. Trina's answer stays where it started.
- **The switch** "✦ 트리나에게 / 👥 사람들에게" in the composer of a shared chat only: remembered per chat (this
  browser, per person), starts on 트리나에게, Tab toggles it when no menu is open; "@트리나" at the start and a reply to
  one of her answers ask her (the shared `sendRoute`). People sends go to `POST …/people-messages` at once, even while
  Trina works.
- **트리나에게 묻기** under my newest people message until someone else writes or 1 minute passes: sends my text to her
  with the message quoted.
- **답장** on every message (people's, a question, an answer): a quote chip above the box, then the quote in the
  message, rendered from the server's `ReplyQuote` (withheld: "볼 수 없는 답변", deleted: "삭제된 메시지"). A tapped quote
  jumps to the original (reading older pages if needed), lights it and shows a "최신으로" chip.
- **Mentions** in the main box of a shared chat: "@" lists Trina first, then `GET …/mention-people`; an "@name" of a
  teammate outside the chat stays plain text and the sender alone gets a hint.
- **While Trina works**: people sends post at once; a Trina-addressed send waits in the per-person queue ("대기 중 · N",
  cancel), others see "N명 대기 중"; a "트리나가 답했어요 ↑" chip when her answer ends out of view.
- **Actions**: under an answer 복사 · 답장 · ⋯ (싫어요, 새 채팅으로 and what the answer already had); people messages
  답장 · ⋯ (복사, 수정, 삭제 as the server allows); "(수정됨)", "삭제된 메시지" stub, "읽음 N" on my newest people message
  (the server sends `readBy` only in chats of 20 people or fewer).
- **Notification level** 모든 메시지 / 멘션만 / 끄기 in the chat's menu in place of Mute (`PUT …/notify-level`).
- **Old threads** read-only: no "Reply in thread"; an old thread opens with its replies and a read-only line.
- Phone (390): the same switch inside the box, the long-press sheet with 답장 · 새 채팅으로 · 복사 (and the rest).
- Realtime: `chat.people` updates the chat's people messages in every window.
- AI-scenario cases CHT-13 and CHT-14 (they still asked for "Reply in thread").
- Six languages (Korean in 해요체), `changes/shared-chat-people-3b.md`.

Out: the 작업 카드 (3c), the project page (Phase 4), Slack (Phase 5). 좋아요 has no server route yet (only 👎's report
exists): left out, listed under Result.

## Steps

1. Store `store/peopleMessages.ts` (list, older pages, send with clientId and retry, edit, delete, `chat.people`
   events) and pure helpers `lib/groupChat.ts` (timeline merge, the switch's memory, the "@" hint, the ask chip's rule).
2. Messages: `PeopleMessageView`, the quote block, the group layout of `UserMessage`/`AssistantMessage`, the actions.
3. Composer: the switch, Tab, the reply chip, "@" menu (rooms' `useMentionMenu`), placeholder per side.
4. Chat page: the merge, routing a send, the ask chip, jump to a quote + 최신으로, the answered chip, the level menu.
5. Thread panel read-only; remove "Reply in thread".
6. i18n (6 languages), mock server routes, unit tests and e2e, AI-scenario cases, changes file.
7. A UI walk on a local dev server (fictional team: two members and a guest) at 1440 and 390, light and dark.

## Decisions

None new: the owner's decisions above.

## Risks

- The page holds two lists (conversation and people messages) with their own older pages: the merge shows only what
  both reached, so nothing appears out of order while older pages load.
- Queued Trina-addressed sends: the queue body (`chat_queued_messages`) has no `replyTo`/`mentions` in 3a, so a reply
  that has to wait loses its quote (listed as a gap for 3a).
- Tab in the box: only toggles with no menu open and nothing selected for completion; Shift+Tab and focus moves stay.

## Tests

`bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`; web unit tests for the merge, the switch, routing,
replies and mentions; web e2e (mock server) for two people plus Trina, sending while Trina works, reply-to-Trina, a
guest, the level menu, private chats unchanged, at 1440 and 390.

## Result

- Built as scoped: people messages on each side, the ✦ tag, the switch (Tab, per chat; the mark alone at phone
  width; none in a chat only I see), Ask Trina, 답장 with jump and 최신으로, the mention list, Trina answered ↑, 대기 중
  · N, 복사 · 답장 · ⋯, edit/delete, 읽음 N, the notice level menu, read-only threads, CHT-13/14.
- Found on the way: a people-message page read while a send was on its way dropped it; a scroll of the messages
  closed menus of the box (MenuButton now closes only for a list that holds its button); a menu with no button was
  closed by any scroll.
- 3a after its security fixes (269d35d830) merged in: regenerate, edit and card answers show the server's guest-AI-off
  line through the same error text as a send; a withheld quote reads with the withheld-answer wording; a fork's frozen
  quote stays a static copy with no jump.
- Gaps left for 3a: a queued Trina send keeps no quote or mentions; there is no 좋아요 API (싫어요 is the problem
  report, shown where the team allows it); `notifyLevel` is the level in force, not my own choice versus the default;
  `share-words.ts` still describes comments under answers.
- Guests see only their own chat in their project (server/src/chat/shared.ts), so the guest flow is a guest's own
  project chat that its members see.
- Review of #1326 (approve with fixes), all done: older people messages are read only on the way up (one page on
  opening; the timeline starts at the later of the two lists' oldest, lib/groupChat.ts mergeTimeline/olderToLoad);
  알림 in the title menu only for a group chat; 답장 off in a read-only or deleted chat; no + and no "to Trina" look
  in people mode (also a guest without AI); Tab while replying turns the reply's way and the switch shows it; the Ask
  chip comes back when its send fails; an edit keeps new mentions; the mention list is read again on every change of
  the chat; text to people goes as the box shows it (no room token, a skill by its title); a room's side chat keeps
  its old view and Mute.
