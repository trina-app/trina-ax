# New message can name a group chat while making it

- Date: 2026-12-12
- Status: accepted
- Supersedes: part of [Named group chats are private channels](20261117-named-groups-private-channels.md) (the rule "New message: the same picker with no name field")
- Branch: feat/group-dm-name-on-create (the owner)

- **Ask:** making a group chat (그룹톡) gave no way to name it at once; adding a name meant opening the room's menu
  afterwards. One field, no extra step or dialog.
- **Rule: the field.** New message shows one optional field, **Name (optional)** (ko 이름 (선택)), once two or more
  people are ticked. Its placeholder is the title the room gets without a name (the people's names, "외 N명" past three).
  It sits in the dialog's footer row above the count and the button: ticking the second person does not move the list,
  and on a phone it stays in sight over the keyboard. Enter starts the conversation. A 1:1 never has it (one person
  ticked hides it, and a name typed before is not sent: the DM is opened as before); a guest starts 1:1s only, so never.
- **Rule: what a name does.** The same as naming the group a moment later (Turn into a private channel): the room is a
  private channel with that name, made in one write (POST /api/rooms `kind: 'group'` with `name`, which the API took
  already), so no member ever sees it without its name. The name rules are the rename's (`RoomName`: trimmed, at most
  `ROOM_NAME_MAX`, no control characters or bidi overrides; 400 otherwise). Empty or spaces: today's group DM, titled by
  its people, and the group DM of exactly those people is reopened when there is one.
- **Rule: its lines.** A group room made with a name gets the rename's line right after "invited": "{actor} renamed the
  room to '{name}'", by the maker, in the same write. A group room's rename is not audited (admins must not learn who
  talks to whom), so neither is this. Create a channel makes its room through the same call and gets the same line.
- **Unchanged:** POST /api/rooms `kind: 'dm'` refuses a `name` (strict body); the one-place rule for guests; the hourly
  room limit; Create a channel (its name stays required and first).
- **Tests:** `tests/unit/b-rooms-group.test.ts` (made with a name: one write, the line, no audit, the rules, empty, a
  1:1), `web/test/unit/room-picker.test.tsx` (the field at two people, the placeholder, back to one person),
  `web/test/e2e/group-dm-name.spec.ts` (1440 and 390).
- Version impact: **patch** (one optional field and one more event line; no API, DB or URL change).
