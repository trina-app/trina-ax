# The setup asks whether the team talks in Trina; team chat OFF is enforced by the server

- Date: 2026-12-13
- Status: accepted
- Supersedes: in [20261209-simple-member-ui](20261209-simple-member-ui.md) "A new team starts `hidden`" in "Rule, one
  team setting" (and adds a third value beside its `hidden`); [20261210-remove-more-menu](20261210-remove-more-menu.md)
  "Rule, rooms while hidden" holds for `hidden` only (under `off` a general room or DM has no notices and does not
  open). It narrows the 2026-12-04 call (owner, recorded in the team's notes, no file here)
  that an admin switch to turn team chat off was not built ("only a small member-chat switch if a customer asks").
- Branch: feat/team-chat-switch (plan: [docs/AGENTS/plan/20261213-0235-team-chat-switch.md](../AGENTS/plan/20261213-0235-team-chat-switch.md);
  the owner Dion, 2026-12-13)

- **Ask:** many companies already talk in Slack or KakaoTalk, so Trina's 대화 (rooms and DMs) duplicates them. The admin
  setup asks once whether the team talks person to person in Trina, and OFF must really be off, not only out of the
  menus.
- **Rule, one setting, three values:** `teamChat` (a `settings` key, no migration) is `shown`, `hidden` or `off`.
  `hidden` is what the 12-09 one-time default wrote for a quiet team: out of the menus only, everything else as before
  (DMs, guests, links, apps, notices). `off` is new and only the switch writes it (Admin › Team settings › General ›
  팀 대화, owners and admins; the setup question): OFF writes `off`, ON writes `shown`. The switch shows OFF only for
  `off`: a `hidden` team has not chosen, so its switch reads ON (its rooms tucked away). No stored `hidden` ever becomes
  `off` by itself (review of #1448: that would lock out guests, break their links and drop app deliveries for teams
  that never chose it). Each change writes an audit row `admin.team_chat` (from, to) and tells every window
  (`team_chat_changed`): they read Me (`team.teamChat`: `hidden` or `off`) and the rooms list again. The menus treat
  `hidden` and `off` alike.
- **Rule, the setup question:** on the setup steps' invite step (on a computer and a phone; a phone walks past 도구 연결,
  so not there), one row: **팀원끼리 대화도 Trina에서 할까요?** with **슬랙이나 카톡을 이미 쓰면 꺼도 돼요. 나중에 관리 ›
  팀 설정에서 바꿀 수 있어요.** and a switch, ON by default. A press saves at once (`off` or `shown`); skipping the step,
  or the steps, keeps ON. A team where nobody ever wrote in a room starts `shown` (`teamChatDefault`); the 12-09 one-time
  default stays for a team that has talk already.
- **Rule, `off` on the server (every person, guests too):** for a general room (channels, the everyone room, group chats)
  or a DM — a project's own room (`room_project_links.mode = 'room'`) is never off:
  - `POST /api/rooms` (a DM, new or existing; a group chat; a private channel): 403 `team_chat_off`.
  - every per-room route goes through `Rooms.mine`, which answers 403 `team_chat_off` after the membership check (someone
    not in the room still gets 404): read, messages, send, edit, delete, react, threads and their read marks, read
    marks, members, invite, remove, leave, hide, pin, mute, files (also `rooms/files.ts` and save-to-team, which check
    on their own), file access asks, link audiences, make-project, the room's apps (list, add, change), the ✦ side chat
    of the room (its turn names no room: `sideRoomOf`), the AI's `post_to_room` and the MCP `room_send`.
  - lists and search leave them out: `GET /api/rooms`, message and file search, recent files, Sent files, the AI's
    `rooms`, `room_read`, `room_file` (`rooms/reader.ts myRooms`), link names, a file's room copies, the counts of my
    sidebar sections.
  - 알림: their room notices are not listed or counted; a "added to" line reads as gone. Pushes come only from new
    messages, and none can be posted.
  - realtime: no room event (`Rooms.fanout`) and no typing frame for them.
  - a guest link into such a room: 403 `team_chat_off` when made; one made before does not open it.
  - Ask an admin about a folder (files/share-fixes.ts) went over a 1:1 chat: off, so it is not offered.
  - The refusal's message is plain words in the team's language: "이 팀은 대화를 쓰지 않아요. 관리자가 팀 설정에서 다시
    켤 수 있어요." (`teamChatOff`, server/src/chat/i18n.ts), with `params.reason = team_chat_off`.
- **Rule, room apps:** an app's delivery (`POST /in/<token>`, and email into a room) into a general room while OFF is
  answered 200 and counted skipped, as a switched-off event is: the vendor neither retries nor disables the hook, and
  nothing is posted or kept. In a project's own room apps post as before. When the team turns chat ON again the app
  posts again from then on. Slack in Trina is not a room app: the Slack app (docs/SLACK.md: asking Trina from Slack,
  notices in Slack DMs, a project's channel) keeps working; a reply in Slack to a 프로젝트 대화 mention still posts there.
- **Rule, the apps (web, desktop, phone: one web app):** no 대화 rail item or tab (as before), no rooms list, no 새
  메시지, no room notices, no room hints in onboarding (as before while hidden). The rooms list (`/rooms`) and a general
  room's page say **이 팀은 대화를 쓰지 않아요** with one line that Trina chats, projects and Drive work as usual and an
  admin can turn it back on; a guest reads a line of their own (the team turned chat off; ask who invited them). An
  older app that does not know the reason shows its "not found" page (it treated every
  403 so) and the request's message carries the words; nothing crashes.
- **Rule, nothing is deleted:** rooms, messages, files, members, apps and notices stay. ON brings every room back as it
  was, with its history; a member who joined meanwhile is put in the everyone room and team rooms by the sync as before.
- **Kept working while OFF:** Trina chats (private, shared, project, confidential), comments under answers and their
  notices and mentions, the work card, Drive, Projects and a project's own room, notifications that are not room
  notices, invites, Slack in Trina.
- **Why:** the 12-04 worry was silent breakage (rooms carry projects, guests, file links and the side chat). Projects are
  never off, so a project and its room, its guests and files keep working; only person-to-person 대화 stops, which is
  what the team chose. A screen-only switch let an old app, a link or the AI keep using what the team turned off.
- **Left out:** removing rooms or their data; a separate switch per room kind; telling a vendor that its hook stopped.
- **Tests:** `tests/unit/b-team-chat-off.test.ts` (under `off`: every refused route, the 404 for a non-member, a
  project's room, the lists, 알림, realtime, an app's delivery, a guest link, the side chat; the switch writes `off` and
  `shown` with an audit row; ON again restores; a stored `hidden` keeps DMs, guests, guest links, apps and 알림; a new
  team starts ON),
  `tests/unit/b-team-chat.test.ts`, `web/test/unit/team-chat-off.test.tsx` (the question, `hidden` reading ON, the off pages, a
  guest's line, the error text), `web/test/e2e/team-chat-switch.spec.ts` (the setup question, the Admin row off and on again, 1440 and 390).
- **Version impact:** minor (a new setup question and a stronger team setting; no API removed).
