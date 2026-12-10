# The phone's people-mark button only where the who-sees dialog offers something

- Date (UTC): 2026-12-10 14:10
- Branch: `fix/shared-mark-button-scope` (stacked on #1360's reviewed head d1b851710c)
- Status: done
- Where: web/src/pages/Chat.tsx (the header's SharedChatMark), web/test/e2e/group-chat.spec.ts. Why: review of #1360
- Version impact: patch (a phone's header mark is a button in fewer chats)

## Goal

#1360 made a phone's header people mark a button for whoever has no Share in a group chat. Keep that button only where
it opens the Share dialog of a chat shared with people and groups (`openChatShare`: its list and 나가기). A shared
project chat's member who can't edit would get the read-only members dialog with no 나가기: there the mark stays a
plain mark, as before #1360. A guest in their own project chat: a plain mark too.

## Steps

1. Chat.tsx: `onOpen` on the mark only for a chat shared with people (`people`), not deleted.
2. e2e group-chat at 390: Bob's mark is a button named "공유 채팅 · 2명이 볼 수 있어요", at least 44 × 44 px, opening the
   dialog with 나가기; a guest's own project chat: her 공유 icon and no people-mark button.

## Tests

`bun run check:prepush`, `bun run test:web`, e2e group-chat (Bun 1.3.12).

## Result

- The phone's people mark is a button only in a chat shared with people and groups, for someone with no Share; a shared
  project chat's members and a guest keep the plain mark (a guest in her own chat has her 공유 icon instead).
- e2e group-chat: Bob's mark at 390 (name, ≥ 44 × 44 px, opens the dialog with 나가기); the guest's header has no
  people-mark button. Decision 20261210-group-chat-no-who-sees-line's text follows.
