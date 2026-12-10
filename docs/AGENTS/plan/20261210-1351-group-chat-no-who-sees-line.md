# Group chat: no "N명이 이 채팅을 볼 수 있어요" line under the box

- Date (UTC): 2026-12-10 13:51
- Branch: `fix/group-chat-no-who-sees-line`
- Status: in progress
- Where: web/ (pages/Chat.tsx `who`, components/chat/WhoSees.tsx comment), docs, tests. Why: the owner's call; the
  header already says who sees a group chat (see docs/REPOSITORY-RULES.md)
- Version impact: patch (one line less in a group chat; the dialog stays)

## Goal

In a group chat (shared with someone else: Chat.tsx `groupView`) the line under the box ("멤버 N명이 이 채팅을 볼 수
있어요", "Shared with …") goes. The header's faces and its 공유 button show who sees it and open the same dialog. A chat
only I see keeps its line ("나만 보는 채팅", the fork line), and a project's new-chat box keeps "새 채팅은 멤버 N명이 …".
"AI는 실수할 수 있어요…" stays, alone on its line.

## Scope

In: `who` in pages/Chat.tsx not set for a group chat; comments; a follow-up decision that supersedes "Who sees it,
always" (docs/DECISIONS.md) for group chats only; `changes/group-chat-no-who-sees-line.md`; e2e that read `who-sees`
under a group chat's box open the header's dialog instead (share-chat-people, shared-project-chats, group-chat), with a
390 check of the footer.

Out: GroupChat.tsx and Composer.tsx (another branch changes them); the dialog itself.

## Tests

`bun run check:prepush`, `bun run test:web`, the three e2e specs at 1440 and 390 (Bun 1.3.12).

## Result

(filled in at the end)
