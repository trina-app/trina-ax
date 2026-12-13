# Team chat switch: the setup asks, and OFF is enforced by the server

- Date (UTC): 2026-12-13 02:35
- Branch: `feat/team-chat-switch`
- Status: done
- Where: server (rooms, notifications, room apps, settings), web (setup steps, Admin › Team settings, rooms pages),
  shared (the refusal reason). Why: one team setting read on both sides (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a new question in the setup steps and a stronger team setting; no API removed)

## Goal

The owner (Dion, 2026-12-13): many companies already talk in Slack or KakaoTalk, so Trina's 대화 (rooms and DMs)
duplicates them. The admin setup asks once whether the team talks person to person in Trina, and the answer is a real
switch: OFF hides 대화 everywhere and the server refuses it, so no app (old or new) can keep using it. Turning it back ON
brings every room back as it was.

## Scope

In:

- The existing team setting `teamChat` (`shown` | `hidden`, Admin › Team settings › General, a `settings` key, no
  migration) becomes the switch. `hidden` now means OFF: hidden in every app and refused by the server.
- Setup steps: one switch row on the invite step ("팀원끼리 대화도 Trina에서 할까요?"), on a computer and a phone, default
  ON; skipping keeps ON. A brand-new team (no people yet at the server's first start) now starts `shown`.
- Server, while OFF, for general rooms (channels, the everyone room, group chats) and DMs, for everyone including
  guests (a project's own room is untouched, as in 20261209-simple-member-ui):
  - creating a DM or a group chat: 403 `team_chat_off`;
  - every per-room route (read, send, edit, react, threads, files, members, apps, side chat): 403 `team_chat_off`
    (one check in `Rooms.mine` plus the room-file and typing paths that do not go through it);
  - lists, search, recent files: general rooms left out; realtime room events and typing for them not sent;
  - 알림: room notices and "added to" lines of general rooms left out; Ask an admin over DM off;
  - room apps posting into a general room: answered 200 and counted skipped (the vendor does not retry or disable the
    hook); nothing is posted. Email into rooms the same.
- Web: the room page and the rooms list show "이 팀은 대화를 쓰지 않아요" while OFF; the phone top bar has no new-message
  button; rooms reload when the switch changes. Admin row text says what OFF does.
- Decision file, CONNECTIONS.md (room apps line), changes note.

Out: deleting anything; a native mobile screen (the phone app is the web app); Slack/Teams changes (Slack-in-Trina via
the Slack app is a connector and keeps working; its project-room replies keep working).

## Steps

1. `admin/team-chat.ts`: `teamChatOff`, `roomOff(db, roomId)`, `assertRoomOn`; new-team default `shown`.
2. Server checks (rooms service, files, typing, inbox, notifications, room apps inbound, guest invites, share-fixes).
3. Web: wizard row, admin row text, room/rooms off state, top bar, live reload; en.ts then every locale.
4. Tests: `tests/unit/b-team-chat-off.test.ts` (every refused route, lists, events, apps, ON again restores), web unit
   tests, e2e `web/test/e2e/team-chat-switch.spec.ts` (wizard question, admin on/off round trip).
5. Screenshots 1440 and 390, light and dark: the wizard question, the admin row, the rail with it OFF.

## Decisions

- New: `docs/decisions/20261213-team-chat-switch.md`. It narrows the 2026-12-04 call (a team-chat off switch deferred;
  "only a small member-chat switch if a customer asks"), supersedes "a new team starts hidden" and "hidden is the screen
  only" in [20261209-simple-member-ui](../../decisions/20261209-simple-member-ui.md) and "DM and mention notices still
  come to 알림" in [20261210-remove-more-menu](../../decisions/20261210-remove-more-menu.md).

## Risks

- Teams that the 12-09 one-time rule set to `hidden` (fewer than 2 people talking in 30 days) lose DMs at once. They
  already had no entry point; the admin turns it ON in one click and everything is back.
- A guest whose place is a general group chat is refused while OFF (the team chose no person-to-person chat).
- No migration. Six languages for the new strings.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, the rooms/notifications
server unit tests, the web unit tests of the touched components, the new e2e spec at 1440 and 390.

## Result

Built as planned; the rules are in [docs/decisions/20261213-team-chat-switch.md](../../decisions/20261213-team-chat-switch.md).
Review of #1448 (grade B, one blocker): a stored `hidden` (the 12-09 default, shipped in 0.48–0.50) must not become a
hard OFF. `teamChat` got a third value `off`, written only by the switch; every server refusal checks `off`; `hidden`
keeps today's behaviour; Admin shows OFF only for `off`; an `admin.team_chat` audit row; shorter Admin copy naming
guests and room apps; the hint points to 관리 › 팀 설정; a guest's own line on the off page; `sideRoomOf` and the
sidebar section counts leave off rooms out; the setup-window step-up exemption for `teamChat` was dropped. The shared
enum change needed the Chrome extension's patch bump (0.16.26).
Other differences: the refusal's reason `team_chat_off` is kept as a constant in `server/src/admin/team-chat.ts` and
`web/src/lib/teamChat.ts`, not in `@mycel/shared/api` (a change there changes the Chrome extension's inputs and would
need an extension version bump). The room page also reads the refusal of `GET /api/rooms/:id` (store/rooms.ts
fetchRoom rethrows it), so a window whose Me is older says "이 팀은 대화를 쓰지 않아요" too. MCP `room_send` and the AI's `post_to_room` keep their
plain "turned off" words.
