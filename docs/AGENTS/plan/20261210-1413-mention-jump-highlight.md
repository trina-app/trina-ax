# Mention jump highlight on a real server, and four small group chat fixes

- Status: done
- Where: web (Chat page, composer, ChatMentionMenu, work card, the ✦ button). Why: QA of qa.trina.app build
  3f3bd7baa3 (with #1356): item 2 of #1356 failed on the real server; four low findings.
- Version impact: patch: fixes to features of this cycle; no API change.

## Goal

1. A mention opened from 알림 (or its link loaded cold) lights its message, always.
2. The ✦ button and "@트리나" never wrap at 390.
3. The work card's file owner is never cut ("QA Membe…").
4. The chat on screen is read when Trina's answer lands (no dot on its row).
5. Enter in the "@" list picks; a bare "@" never sends.

## Scope

In: Chat.tsx (wait for the chat before looking for the people message; light the row drawn when lit; mark seen by the
page's own copy of the chat), Composer (keep-all, no bare "@"), ChatMentionMenu (Enter as the caret stands), WorkCard
(owner on its own line), the ✦ button (nowrap); group-chat e2e (cold load, Enter after "@", the row's dot, keep-all).
Out: the message markup (feat/group-chat-rooms-look rewrites it).

## Steps

As the scope, then check:prepush, web tests, group-chat / work-card / activity e2e.

## Result

- See the PR.
