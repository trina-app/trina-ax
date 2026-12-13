# Name a group chat while making it (New message)

- Date (UTC): 2026-12-12 05:13
- Branch: `feat/group-dm-name-on-create`
- Status: done
- Where: Team AX core (`web/src/components/rooms/PeoplePicker.tsx`, `server/src/rooms/service.ts`, the six
  `web/src/i18n/*.ts`). Why: the Chats list, its words and making a group room are core (docs/REPOSITORY-RULES.md).
- Version impact: patch. One optional field in an existing dialog; no API, DB or URL change (POST /api/rooms already takes `name` for `kind: 'group'`).

## Goal

The owner: making a group chat (그룹톡) gives no way to name it at once; adding a name means opening the room's menu
afterwards. New message gets one optional field, "Name (optional)", once two or more people are ticked, with the
members' names (the title the room would get) as its placeholder.

## Scope

In:
- New message: the field shows only with two or more people picked (never for a 1:1, never for a guest, who starts 1:1s
  only). It sits in the dialog's footer row, above the count and the button, so ticking the second person does not move
  the list, and it stays in sight over the phone keyboard. Enter starts the conversation.
- Empty (or spaces): today's group DM, titled by its people, and the existing group DM of exactly those people is
  reopened. A name: the room is made with that name in the same insert (POST /api/rooms `kind: 'group'`, `name`): no
  moment where it shows without it, for every member at once (the room.added event carries it).
- Rules as a rename: `RoomName` (shared/src/api/rooms.ts: trim, ROOM_NAME_MAX, forbidden characters), the same 400 for a
  bad one. A named group room is a private channel (docs/decisions/20261117-named-groups-private-channels.md), as the
  group DM's "Turn into a private channel" makes it today: same result, one step fewer.
- The six languages; web, phone width (390) and the desktop app (the same web UI).

Out: a name for a 1:1 DM (none; POST /api/rooms `kind: 'dm'` keeps refusing a `name`). A name field when adding people
to an existing room.

## Steps

1. Server: no change (`createGroup` already makes a named group room in one insert).
2. Web: PeoplePicker `new` mode shows the optional field at two or more people, placeholder = the room title the people
   would give (lib/rooms.ts roomTitle); sends `createGroup(picked, name)`; one person still opens the DM, the name unused.
3. i18n: `rooms.picker.nameOptional` in en, ko, ja, zh, es, id.
4. Decision file updating the 2026-11-17 rule "New message: no name field".
5. Tests, screenshots, changes/group-dm-name-on-create.md.

## Decisions

`docs/decisions/20261212-group-dm-name-on-create.md` (changes the "two ways in" rule of
`20261117-named-groups-private-channels.md`: New message may name a group).

## Risks

No migration, no server change. The name rules and the guest one-place rule are the server's as before.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `tests/unit/b-rooms-group.test.ts` (made with a name:
one line, validation, empty, too long, a 1:1 refusing a name), `web/test/unit/room-picker.test.tsx`, web e2e
`web/test/e2e/group-dm-name.spec.ts` at 1440 and 390, `bun run check:prepush`.

## Result

Built as planned, except that a review dropped the "renamed" line first planned at creation (it read "renamed" on a
brand-new room and gave every new channel two lines): a room made with a name has only its "invited" line. Also: the six `docs/site` pages "Chats and projects" mention the optional name; the mock server's
createRoom writes the room's "invited" line; `web/test/e2e/private-channels.spec.ts` now expects New message's optional field.
Screenshots (Korean, 1440 and 390, light and dark) taken by `web/test/e2e/group-dm-name.spec.ts` with `SHOTS_DIR`.
