# One chat stream, follow-up: a guard test with real props, the phone sheet at 390, two dead i18n keys

- Date (UTC): 2026-12-11 08:31
- Branch: `fix/one-stream-followup`
- Status: done
- Where: `web/src/lib/chatStream.ts` (new), `web/src/pages/Chat.tsx`, `web/test/unit/one-chat-stream.test.tsx`,
  `web/test/e2e/group-chat.spec.ts`, `web/src/i18n/*.ts`. Decision: [20261211-one-chat-stream](../../decisions/20261211-one-chat-stream.md)
- Version impact: none (tests, a moved rule with the same result, unused strings removed; nothing a user sees changes)

## Goal

Review of #1397: its first guard test rendered the same props twice, so it proved nothing.

## Scope

1. The question's props (who asked, edit, side chat) move from Chat.tsx to `lib/chatStream.ts` `questionRowProps`, which
   Chat.tsx calls. The guard renders the props a private and a shared chat really get and compares their classes.
2. A 390 e2e: the long-press sheet on an answer to my question has 대화방에 보내기, 새 채팅으로 and 다시 생성 (the private
   chat's regenerate; the group-only "다시 만들기" wording went with #1397).
3. Remove `chat.group.dislike` and `chat.comments.regenerate` from the 6 locales (unused since #1397).

## Steps

typecheck, check:prepush, one-chat-stream and group-chat unit, group-chat e2e at 390.
