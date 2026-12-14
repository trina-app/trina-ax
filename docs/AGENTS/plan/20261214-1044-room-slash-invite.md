# `/invite @name` in a room's message box, as in Slack

- Date (UTC): 2026-12-14 10:44
- Branch: `feat/room-slash-invite`
- Status: done
- Where: web (rooms composer). Why: a web-only shortcut to an existing API (see docs/REPOSITORY-RULES.md)
- Version impact: minor, a new user-facing feature (a slash command in room message boxes); no API or data change

## Goal

The owner (2026-12-14): "여기서 / 명령어로 invite 가 있으면 좋을 듯? 슬랙처럼?". In a room's message box, typing `/`
opens a small command menu with `/invite`; `/invite @name [@name2 …]` adds those team members to the room, and the room
shows the line it already shows for an invite ("dion님이 안승주님을 초대했어요", `rooms.event.invited`).

## Scope

In:
- Rooms have no slash commands yet. A small `/` menu in `RoomComposer` (room box and thread box), one command:
  `/invite`. Picked, the box reads `/invite @` and the `@` list opens.
- After `/invite `, the `@` list lists the team's people who are not in the room (the directory, as Add people's
  list), not the room's members, and no `@전체`.
- Enter (or send) on `/invite …` does not send a message: it calls the existing `POST /api/rooms/:id/members`
  (`useRooms.invite`), the same call Add people makes. The server writes the "invited" line.
- One short line inside the box for each refusal, the text kept for a fix: nobody named, someone already here (the
  others are still added), a name nobody on the team has, not allowed here (a DM, a channel that follows its group or
  the team, a project's room, a guest), a guest whose one group-chat place is taken (Add people's words, 409
  `guest_one_place`), any other server refusal.
- Who may: exactly the rule of the existing Add people row (`RoomMenu.tsx`, `MembersDialog.tsx`): a group chat, not a
  project's room, not gone, not a guest. The server checks again (`rooms/service.ts invite`). No new rule.
- en.ts first, the six languages, Korean 해요체, rooms = 대화.

Out: other commands (`/remove`, `/leave`, `/topic`); `/invite` in the AI side chat; a DM's `/invite` making a new group
chat (Add people does that from the info; the box says where).

## Steps

1. `web/src/lib/roomCommands.ts`: the command list, the `/` query, `isInvite`, and the names after `/invite` → ids
   (picked tokens first, then typed `@names` by the directory, longest name first), unknown words kept.
2. `web/src/components/rooms/useSlashMenu.tsx`: the `/` list (listbox, arrows, Enter/Tab, Esc), the mention list's look.
3. `RoomComposer.tsx`: the menu, the `@` list's people in invite mode, the send path, the inline note, no "typing" for a
   command.
4. i18n keys in en/ko/ja/zh/es/id.
5. Web unit tests (`web/test/unit/room-slash-invite.test.tsx`): parsing, the menu, the call, every refusal.
6. Walk it on a local dev copy: 1440 and 390, light and dark.

## Decisions

`docs/decisions/20261214-room-slash-invite.md`: rooms get Slack's `/invite`, same rule as Add people, no other command.

## Risks

No migration, no permission change (the server's invite rule is unchanged). A message that starts with `/` but is no
command (`/usr/bin`) is sent as before. Phones: the send button runs it; the menu floats like the `@` list.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, web unit tests for rooms.

## Result

Built as planned, web only (no server change: the server already writes the "invited" line). After the independent
review: the `@` list switches to the team only where `/invite` may run; a refusal that comes back after more typing
still shows; a neutral "can't add people here" in place of a wrong reason; `/invite` after a leading space is a
message. Walked on a local dev copy at 1440 and 390, light and dark (slash list, people list, the invited line, already
here, unknown name, a DM's refusal).
