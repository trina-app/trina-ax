# A cut-first header for shared and project chats: faces, one ⋯

- Date (UTC): 2026-12-11 00:03
- Branch: `fix/chat-header-faces`
- Status: in progress
- Where: web/ (chat header). Why: the header of a group chat shows the same things twice (a count and a people icon, a
  "Shared by" line, icons that are also in the menu); the approved mockup (proto-d) cuts it to faces and one ⋯.
- Version impact: patch. A smaller header in the web app; no API, data or setting changes.

## Goal

In a shared chat or a shared project chat (a group chat), the header says who is in it with their faces, green rings
for who has it open now, and nothing twice. A phone shows the title, one face stack and one ⋯.

## Scope

In:
- Computer: the face stack of who sees the chat (photos where people have one), rings for who is here, next to 공유,
  in place of "N명" and the people icon. Clicking the faces opens who sees it (the Share dialog, or a project's
  members).
- Phone: title, faces, ⋯. The ⋯ holds 이 채팅의 댓글, the notify level, who sees it (and its 나가기), the project's
  room, with the menu's other items (no work card on a phone's group chat: its rings say who is here). The bell-off mark stays only when notifications are off.
- The "~님이 공유" line on a phone: removed by fix/comments-polish (#1375), merged into this branch; the computer's
  line after the title stays.
- The faces use the people directory's photos (never letters for someone with a photo).

Out: private chats (unchanged), a room's side chat, the notify levels drawn inline in the sheet (the ⋯'s "알림" still
opens the level menu).

## Steps

1. Chat.tsx: one face list for a group chat (a project's people, or the chat's people from GET …/mention-people plus
   me), photos from the people directory; the header's who-sees is that stack on a computer and a phone.
2. Drop SharedChatMark from a group chat's header; on a phone drop Share, the room icon and the work
   card button there (Share and the room in the ⋯) (TitleMenu gets a ⋯ trigger).
3. e2e: share-chat-people, shared-project-chats, group-chat updated; a 390 check of the ⋯ and 나가기.

## Decisions

none (follows docs/decisions/20261210-group-chat-no-who-sees-line.md: the header's faces open who sees it).

## Risks

Reach on a phone: everything the row had must still be reachable from the ⋯ (tested). The five app languages get the
one new menu label.

## Tests

typecheck, check:prepush, web unit, the touched e2e at 1440 and 390, screenshots light and dark.

## Result

