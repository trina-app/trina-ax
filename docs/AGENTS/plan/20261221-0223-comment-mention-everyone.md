# "@전체" (@everyone) in a shared chat's comment box

- Date (UTC): 2026-12-21 02:23
- Branch: `feat/comment-mention-everyone`
- Status: done
- Where: server/src/chat (people messages), shared/src/api, web/src/components/chat. Why: comments are B's chat area
  (docs/WORKPLAN.md); the "@" list and "@전체" come from rooms and are reused, not copied.
- Version impact: minor — a new user-visible feature (an "@전체" row and its notices), additive API fields and an
  additive migration.

## Goal

Owner (12-21): in a shared chat's "댓글" panel the "@" list shows only people ("여기에 all 이 없는게 아쉬운데?"). Add the
rooms' "@전체" / "@everyone" there, so a comment can tell everyone who sees the chat at once.

## Scope

In:
- The comment box's "@" list (chat/ChatMentionMenu.tsx, used by every Composer with `group.comment`): an "@전체" row
  first for a bare "@" (after the people once something is typed), drawn as the rooms' row (Users icon, the language's
  rooms.mentionAll word, rooms.mentionAllHint "이 대화의 다른 {n}명에게 알림"). Shown only with 2+ other people and when the
  server says this person may use it here (GET …/mention-people `everyone`).
- Send: `mentionsAll: true` on POST …/people-messages when the text has "@<word>" (the rooms' roomMentionAllIn, the
  same six words). The server notifies everyone a single mention may notify (the people who see the chat now and pass
  its gate, never the writer, nobody the answer is hidden from) with the same mention notice. Stored as
  chat_people_messages.mentions_all (migration 494, B's range; 493 is dev's highest there).
- Shown: PeopleMessage.mentionsAll; "@전체" in the comment and its previews in the mention colour (on the soft
  background for everyone but its writer), as rooms draw it.
- Edit: a comment keeps mentionsAll only while its text still has the word; an edit never adds it (rooms' rule).
- Rule: like the rooms' everyone room (owner and admins only), a chat that every active member of the team sees
  (a team-wide project's chat) takes "@전체" only from an owner or admin (403 chat_mention_all, a plain sentence in
  every language); elsewhere anyone who may comment may use it.

Out:
- The shared chat's main box: it always asks Trina (docs/decisions/20261211-comments-under-answers.md); its "@name"s go
  on the Trina message (messages.mentions), a second path with its own column. Not added; reported.
- The rooms' "N people, send?" confirm card: not added (no extra UI).

## Steps

1. Migration 494, server send/edit/out/fork, mention-people `everyone`, i18n string.
2. shared API fields.
3. Web: ChatMentionMenu row, Composer/Comments send flag, peopleMessages store, MentionedText/CommentPreview chip.
4. Tests: server unit (permission, notices, edit), web unit (menu row, chip).
5. changes/comment-mention-everyone.md, decision file.

## Decisions

docs/decisions/20261221-comment-mention-everyone.md (the team-wide rule). Builds on docs/DECISIONS.md "@전체".

## Risks

Migration number (B's range, 494). Notifying a whole project: limited by the team-wide rule. Five app languages +
zh: reuse rooms' strings; one new server sentence.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, tests/unit for people
messages and the new tests.

## Result

Built as planned. The "@전체" row lives in the shared ChatMentionMenu (only a comment box gets it: everyoneCount needs
`group.comment`), so the room thread's copy of an answer's comments (rooms/ThreadPanel.tsx) has it too. The server keeps
the picked people in `mentions` and adds everyone only to the notices, so a big chat's comments do not carry hundreds
of ids. Also: the web mock and an e2e step in web/test/e2e/group-chat.spec.ts; chrome extension 0.19.4, because
PeopleMessage (shared/src/api/entities.ts) is in the extension's bundle (chrome:check).
