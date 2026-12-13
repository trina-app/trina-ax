# Members see a smart AI chat and a Drive; admins do the setup; team chat rooms are hidden, not removed

- Date: 2026-12-09
- Status: accepted (Phase 1a: `teamChat`, the rail and tabs, More and the room entry points); its More part is superseded by [20261210-remove-more-menu](20261210-remove-more-menu.md), the order of its places by [20261210-rail-order](20261210-rail-order.md); a new team's `hidden` is superseded by [20261213-team-chat-switch](20261213-team-chat-switch.md) (a new team starts `shown`; a third value `off` is enforced by the server, `hidden` stays as here)
- Supersedes: none yet. The Phase 2 PR, [20261209-simple-member-ui-2](20261209-simple-member-ui-2.md), supersedes the
  name and count of Activity in [20261126-one-activity](20261126-one-activity.md) and
  [20261201-phone-activity-tab](20261201-phone-activity-tab.md) and updates their Status lines (on a phone 알림 stays a
  bottom tab in 활동's place).
- Branch: plan/simple-member-ui (plan: [docs/AGENTS/plan/20261209-0655-simple-member-ui.md](../AGENTS/plan/20261209-0655-simple-member-ui.md); the owner Dion, 2026-12-09). #1291 (Local Claude Code removed) merged 2026-12-09.

- **Ask:** members should experience Trina as "a smart ChatGPT + Google Drive"; admins handle connections and setup.
  General team chat rooms and DMs are hidden; each project keeps its room as 프로젝트 대화. People talk about a shared
  chat's work in that chat itself, a group chat with Trina in it
  ([20261210-shared-chat-group-chat](20261210-shared-chat-group-chat.md), which replaced the 동료 대화 of
  [20261209-simple-member-ui-team-talk](20261209-simple-member-ui-team-talk.md)).
- **Rule, places:** Trina (chats), Files, Projects, and one **More** place (computer: the rail's last item; phone: the
  avatar menu, with Settings). 대화방 (Chats) only while the team shows rooms. Phone: three bottom tabs, plus 대화방 only when
  rooms are shown. Activity becomes **알림** in the same rail slot (its list in the panel beside the rail; on a phone a
  bell at the top right of each tab's top bar, no new top bar), with every notice it has today, filters 전체 · 나를 부른
  것 (no 안 읽음 switch). Badges: number = unread @mentions of me (on 알림 and chat rows), dot = new
  things without a mention (and always a dot on the 트리나 and 프로젝트 rail items); on a phone the number on the
  button and a dot on the bell.
- **Rule, the box:** attach, mic, "/" skills, who sees it. The engine/model/effort picker only for a member whom Admin ›
  AI engines "팀원이 엔진 고르기 허용" lets pick (effort follows the same rule); the Auto switch in the picker's footer and only when the team's `autoMode` is `allowed` (each
  person may turn it on, it starts off) or `default`. A person with Auto already on turns it off there; without the picker a small
  **자동** tag in the box shows while Auto is on and opens the same switch. The folder chip stays as it is on the desktop app; there is no
  "developer mode".
- **Rule, Settings:** Profile, Security, Notifications, Connectors (Google first, the rest behind "More services"),
  Memory, Usage, Apps, About, and AI providers while the team allows members' own accounts (as today). A folded **고급**
  group: Export, Allowances, Browser, AI apps (Trina AX MCP).
- **Rule, More:** Chat rooms and DMs (only while hidden), 예약 작업 (Scheduled), 스킬 (Skills), and on the desktop app
  Continue from Claude Code, the same on Mac, Windows and Linux. With rooms shown, the 대화방 rail item and phone tab
  cover rooms and DMs in this order: a "프로젝트" section of the person's project rooms (each opens the same
  프로젝트 대화 view as the project page: one place), then general 대화방, then DMs; shared Trina chats never appear there; and More holds only 예약 작업 and 스킬 (+ Continue from Claude Code on the desktop app).
  (Continue from Claude Code was removed from the app the same day, [20261209-remove-claude-code-sessions](20261209-remove-claude-code-sessions.md): More holds
  Chat rooms and DMs while hidden, 예약 작업 and 스킬.)
- **Rule, moved to Admin:** dev env sites, guest invites, room apps; the team's Ask/Auto default and AI providers stay
  there. (Phase 1b: dev env sites are each person's own with no Admin counterpart, so they stay in Settings › 고급.)
  Guest invites are the owner's and admins' on the server too: `POST /api/guest-invites` (and `POST /api/admin/invites`
  with role guest) answers a member 403, reason `staff_only`. A link a member made before keeps working: an accept
  still checks only that its maker may invite into that place (`inviteMakerOk`), so guests already on their way are
  not cut off; a member can still see, renew or cancel such a link.
- **Rule, removed from the screen (the server and every old address stay):** Away and presence dots, history sections
  and filters, the "every week at this time?" suggestion (the server stops picking it), the Sent files page's place in
  the nav and menus (Phase 1b, after review: the page stays at `/sent-files`, opened from the admin's clean-up notice,
  the storage-full message and Settings › Usage › 저장 공간 "보낸 파일 정리"), the Scheduled and MCP tabs of ⌘K, Continue from Claude Code on Home.
- **Rule, rooms:** general rooms and DMs are hidden in the UI only. **Project rooms are not hidden**: each shows on its
  project page as 프로젝트 대화 (people only) whatever `teamChat` says. The server keeps rooms, because a project is a room
  ([20261120-project-is-room](20261120-project-is-room.md)), a guest's place is a room or project, and file links and
  allowances ride on rooms. With rooms hidden (general rooms and DMs only; project rooms keep every entry point, as `post_to_room` does): send to
  room and the share sheet offer only project rooms, no ✦ side chat for a general room, no "You're
  in {rooms}" or "Say hi" in the member's welcome card, Admin › Members' Chrome how-to is copied instead of drafted in
  the Everyone room, the AI's `rooms` lists only project rooms and `post_to_room` refuses a general room or DM (it may still read a room
  the person is in and names), a person's card has no Message action, and ⌘K searches only project rooms and their messages (its people open the person's card). Every `/rooms/…`, `/activity` and `/f/:id` address keeps opening; a general room's page lights More and its phone back-parent is More; a project room's lights Projects and its
  back-parent is the project. A guest always sees their own place.
- **Rule, project rooms (owner, 2026-12-09, with Phase 1a):** a project's own room (`room_project_links.mode = 'room'`)
  is never hidden. It opens from its project's page as before, its address lights 프로젝트, it keeps its ✦ side chat, and
  the AI reads it, lists it and posts to it (behind its card) as today. `hidden` covers only general rooms (channels,
  groups, the everyone room) and DMs. While hidden, "send to room" (under an answer, a side chat's send), the share
  sheet and ⌘K (its rooms type, messages and room files) offer project rooms only; a person in ⌘K opens their card.
- **Rule, one team setting (the owner decided its default rule, 2026-12-09):** `teamChat` (`shown` | `hidden`) in Admin › Team settings › General, a `settings` key (no
  migration). Its default is written once, the first time a server with this build starts: `shown` when at least 2
  different active members (not guests) posted real messages (not a welcome "Say hi", a system, app or AI post) in the last 30 days in
  group, channel or DM rooms that are not project rooms; else `hidden`. A new team starts `hidden`. It never flips by
  itself. Project rooms are left out of the count because they stay visible from their project either way. A team with Slack connected
  defaults to `hidden` whatever its rooms show (Slack-first, [20261209-simple-member-ui-slack](20261209-simple-member-ui-slack.md)).
- **Why:** in our app the talk about one project lived in four places (project room, AI chat, threads under answers,
  DMs), and the AI saw people's talk only when asked. ChatGPT retired group chats (July 2026) for Spaces + Pages with
  comments and @ChatGPT; Docs, Notion, Linear and Copilot Pages attach talk to the object; YC teams that built a new
  messenger or mixed human + AI feeds stalled or pivoted (Patchwork, Grapevine, Mosaic); Onyx: "users just want a chat
  window". Our users are not developers: fewer places, plain words.
- **Left out:** removing rooms, DMs or their data; any change to who can see what; a native mobile screen.
- **Tests:** per phase in the plan (1440/390 px, Mac, Windows, Linux, the phone app, every exit path).
- **Version impact:** minor per phase (a visible UI change; no setting or API removed).
