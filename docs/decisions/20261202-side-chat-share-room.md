# Share says why it can't share, and a side chat is shared with its room's people

- Date: 2026-12-02
- Status: accepted
- Supersedes: none
- Amends: "Share in the title row" and "Trina side chat" in the archive ([DECISIONS.md](../DECISIONS.md))
- Branch: feat/side-chat-share-room (the owner, after not finding Share on a ✦ side chat)

- **Ask:** the owner opened a room's ✦ side chat and looked for Share: the header showed nothing and said nothing. A
  side chat is a natural thing to show the people of that room.
- **Rule 1, never hidden without a reason.** "Can't share → hidden" (Share in the title row) becomes "can't share → the
  reason in its place". In a chat's header, where my own chat can't be shared, one short muted line with a lock says why:
  every chat in the team is confidential (safe operations), a confidential chat, a scheduled task's chat, a side chat of
  a conversation I left. A phone keeps the Share icon in the top bar and says the reason in a toast. Someone else's chat
  still shows who sees it and no reason (nothing of theirs to explain). `web/src/lib/sharedChat.ts` `shareBlockOf`,
  `components/HeaderShare.tsx` `reason`.
- **Rule 2, a side chat is shared with its room, and only its room.** The header says "Side chat of #room" with
  **Share with the room** ("방 사람에게 공유") and **Send to a conversation** (the newest answer of mine, its room
  picked: the existing ShareToRoom). The share is the existing people-share flow with `room: true` (PUT and preview of
  `/api/chats/:id/audience`): the same check of what the room's people would see that they could not before, its key,
  the first-share steps (session forgotten, earlier answers recorded with who sees them, earlier uploads copied),
  notices and Stop sharing. Names and groups on a side chat stay refused (`side_chat`); `room` on any other chat is
  `room_only_side_chat`.
- **Who sees it** (server-side, `server/src/chat/chat-audience.ts`, the one predicate every list, open, search, live
  answer, file and notice uses): its creator and the room's active members who are not guests, read per request, only
  while the room is not archived and its creator is still in it (migration 477 `chats.room_shared_at`, no
  `chat_audience` rows). A new member sees it at once; someone who leaves or is taken out loses it at once (their
  running turns there stop, their windows drop it, their link says it is no longer shared with them:
  `chat/side-share.ts`); its creator leaving takes it from everyone else. Admins and the owner outside the room never see
  it, as with every chat shared with people. Guests never (a chat shared with people is no place of theirs), though
  they are in the room.
- **Why:** the room's people read the room already, so the chat (which holds the room's words) tells them nothing new
  about the room; the check still covers what the chat read elsewhere (my files, memories, other rooms).
- **Left out:** sharing a side chat with anyone outside its room, or moving it into a project; a reason on the list rows'
  ⋯ menu (the header is where people look).
- Tests: `tests/unit/b-side-chat-share-room.test.ts` (member, non-member, guest, left member, taken out, new member,
  admin and owner outside, creator left, archived room, refusals); e2e `web/test/e2e/share-blocked-reasons.spec.ts`
  (each header case at 1440 and 390, Korean and English, light and dark).
- Version impact: **minor** (a new way to share a chat; one additive migration; optional API fields).
