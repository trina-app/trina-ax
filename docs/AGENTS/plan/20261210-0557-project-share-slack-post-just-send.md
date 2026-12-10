# Project-chat share and Slack "Post to channel" just go on the press

- Date (UTC): 2026-12-10 05:57
- Branch: `feat/share-project-slack-just-sends`
- Status: in progress
- Where: server/src/chat (share-chat, i18n), server/src/integrations/slack (service, post-check, text), web (ShareChat).
  Why: the owner's press is the approval (docs/decisions/20261210-answer-share-just-sends.md, PR #1330)
- Version impact: patch: two share paths stop refusing and warning; no migration, no API shape change beyond an
  optional field no longer sent

## Goal

PR #1330 made "send this answer to a room" go on one press. The owner OK'd the same for the two paths that still ran
the hidden-answers check (with its broad 'unseen' rule) and the sources confirm: sharing my private chat with its
project's members, and Slack's "Post to channel".

## Scope

In:
- Project share (POST /api/chats/:id/share): no hard stop for old room answers hidden from a member (`share_hidden`),
  no sources warning or sources-triggered confirm. The title menu's one plain question stays (sharing a chat cannot
  be undone, and there is no Undo): "Share this chat so N people can see it?" without the warning box. What the share
  records for later members (shared_answer_reads) is still worked out.
- Slack "Post to channel": posts on the press. No "places not everyone can see" notice, no "Post anyway"/"Cancel", no
  `postHidden` refusal. Old notices' buttons still work (Post anyway posts, Cancel shows the answer again).
- Kept: secret redaction, permission/membership checks, the room-send budget (project share), the confidential-chat
  stop, Slack Connect refusal, audit rows.
- Dead code, i18n keys (server and 6 web locales where any), tests, docs; the 20261210 decision gets the two paths.

Out: the Share dialog with people and groups (people-share.ts) keeps its check (not part of the owner's OK);
post_to_room unchanged (done in #1330).

## Steps

1. share-chat.ts: drop the hidden refusal and the atStake confirm; key binds project + audience only; ShareChat.tsx
   drops ShareWarning.
2. Slack: delete post-check.ts, post at once; keep confidential refusal; legacy buttons handled.
3. Tests, docs, decision, changes/ note.

## Decisions

docs/decisions/20261210-answer-share-just-sends.md (appended)

## Result

(filled at the end)
