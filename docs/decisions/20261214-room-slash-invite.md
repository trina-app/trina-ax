# Rooms get Slack's `/invite @name`, with Add people's rule and call

- Date: 2026-12-14
- Status: accepted
- Supersedes: none
- Branch: feat/room-slash-invite (the owner, 2026-12-14)
- Plan: [20261214-1044-room-slash-invite](../AGENTS/plan/20261214-1044-room-slash-invite.md)

- **Ask:** "여기서 / 명령어로 invite 가 있으면 좋을 듯? 슬랙처럼?" (a private channel's message box with "/" typed).
- **Rule:**
  - Typing `/` at the start of an empty room or thread box lists the commands the box may run here. There is one:
    `/invite` (Slack's word, never translated). Picked, the box reads `/invite @` and the `@` list offers the team's
    people who are not in the room (no `@everyone`).
  - `/invite @name [@name2 …]` (picked names, or names typed out, commas allowed) sends no message: it calls
    `POST /api/rooms/:id/members`, the call Add people makes. The server writes the room's "invited" line as it does
    for Add people.
  - Who may: exactly where Add people is offered for a group chat (`RoomMenu.tsx`, `MembersDialog.tsx`): a group chat,
    not a project's room, never a guest. The server's rule (`rooms/service.ts invite`) is unchanged and checks again.
    No new permission.
  - Each refusal is one short line inside the box, and the text stays for a fix: nobody named, a name nobody on the team
    has, everyone named is here already (when some are new, they are added and the others are named), a DM, a channel
    that follows its group, the everyone room, a project's room, a guest, a guest whose one group-chat place is taken
    (Add people's words), and any other server refusal.
  - A message that only starts with `/` (`/usr/bin is full`) is sent as a message, and so is `/invite` after a space
    (` /invite is broken?`). Where `/invite` may not run, the `@` list stays the room's. A command tells nobody "typing".
- **Why:** Slack's habit, one line and no dialog. Reusing Add people's call keeps one rule for who may add people.
- **Left out:** other commands (`/remove`, `/leave`, `/topic`), `/invite` in a DM making a new group chat (Add people
  does it from the info), the AI side chat's box.
- **Tests:** `web/test/unit/room-slash-invite.test.tsx`.
- **Version impact:** minor (a new user-facing command).
