# Share never hides without a reason; a side chat can be shared with its room's members

- Date (UTC): 2026-12-02 09:59
- Branch: `feat/side-chat-share-room`
- Status: in progress
- Where: web (chat header), server/src/chat (who sees a chat), shared/src/api. Why: the owner could not find Share on a
  room's ✦ side chat: the header hid it with no reason (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a new way to share a chat; one additive migration and optional API fields)

## Goal

1. Where a chat can't be shared, the header says why in Share's place, in plain words (a side chat, a confidential
   chat, a scheduled task's chat, a team where every chat is confidential), never an empty spot.
2. A side chat's creator can share it with the people of its room ("방 사람에게 공유"). They already read the room, so
   the audience never goes past it. A side chat also offers "대화에 보내기" (send the latest answer to the room).

## Scope

In:
- Migration 477: `chats.room_shared_at` (set while a side chat is shared with its room's members).
- Who sees such a chat (chat/chat-audience.ts, the one predicate every place uses): its creator, and the active
  non-guest members of its room, read per request, only while the room is open and its creator is still in it. Leaving
  the room (or being taken out) loses it at once; a new member sees it. Guests never (as with every chat shared with
  people). Admins outside the room never (as with every chat shared with people).
- `PUT /api/chats/:id/audience` and its preview take `room: true` for a side chat (subjects must be []): the same check
  (what the room's people would see that they could not before), key, first-share steps, notices and stop-sharing
  (`room` false/absent with []). Names or groups on a side chat stay refused (`side_chat`).
- People who leave the room: their running/queued turns in such chats stop and their windows drop them (rooms
  `afterDrop`).
- ChatAudience.room `{ id, name, members, shared }` (Chat itself unchanged: a side chat shared with people is shared with its room; the extension contract in shared/src/api/entities.ts stays as it is).
- Web: header reason line (HeaderShare `reason`), a small room-share dialog (reuses ShareWarning and the server's
  confirm), "대화에 보내기" in the side chat header, who-sees words "#room 사람들", all six locales.

Out: sharing a side chat with anyone outside its room; moving it into a project; a phone reason line (the phone's icon
opens the same dialog / says the reason in a toast).

## Steps

1. Plan (this commit).
2. Migration, chat-audience predicates, people-guard, people-share room mode, sharedOf/audience view, rooms afterDrop.
3. API types and docs:api.
4. Web: sharedChat `shareBlockOf`, HeaderShare reason, SideChatShareDialog, Chat.tsx wiring, i18n.
5. Unit tests (member, non-member, guest, left member, admin, archived room, creator left), web unit, e2e header cases.
6. Decision file amending "Share in the title row", changes note, ui-polish at 1440/390 ko/en light/dark.

## Decisions

`docs/decisions/20261202-side-chat-share-room.md`: amends
"Share in the title row" in [the archive](../../DECISIONS.md)
("can't share → hidden" becomes "can't share → the reason in its place") and the side-chat rule that a side chat is
never shared.

## Risks

Security: the audience must never exceed the room's members (server-side predicate, tests). Older build: sees a
people-shared chat with no entries (its creator's alone): safe. Migration number 477 (component B; highest B on dev 476).

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, server unit tests for the
audience rule, web unit for the reasons, e2e for the header in each case.

## Result

(at the end)
