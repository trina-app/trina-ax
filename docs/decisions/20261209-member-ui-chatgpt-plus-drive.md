# Members see a smart AI chat and a Drive; admins do the setup; team chat rooms are hidden, not removed

- Date: 2026-12-09
- Status: accepted
- Supersedes: none yet. When its Phase 2 (the bell) ships, that PR changes the rail and phone-tab place of Activity in
  [20261126-one-activity](20261126-one-activity.md) and [20261201-phone-activity-tab](20261201-phone-activity-tab.md)
  and updates their Status lines.
- Branch: plan/simple-member-ui (plan: [docs/AGENTS/plan/20261209-0655-simple-member-ui-and-comments.md](../AGENTS/plan/20261209-0655-simple-member-ui-and-comments.md); the owner Dion, 2026-12-09)

- **Ask:** members should experience Trina as "a smart ChatGPT + Google Drive"; admins handle connections and setup.
  Team chat rooms are hidden. Team talk about work moves to comments on AI answers and files, with @Trina in the
  comment thread ([20261209-trina-in-answer-threads](20261209-trina-in-answer-threads.md)).
- **Rule, what a member sees:**
  - Places: Trina (chats), Files, Projects, and one **More** place; Chats only while the team shows rooms. Activity is a
    **bell** in the top bar with every notice it has today (DMs, mentions, comments, scheduled results, file requests,
    connector and AI-account breakage).
  - The box: attach, mic, "/" skills, who sees it, and the effort choice (3 levels) only when the admin lets members
    choose. No Ask/Auto pill (Auto follows the team's `autoMode`), no developer mode picker, no folder chip outside
    developer mode.
  - Settings: Profile, Security, Notifications, Connectors (Google first, the rest behind "More services"), Memory,
    Usage, Apps, About; Export, Allowances and Browser in a folded "More" group.
  - More: Chat rooms and DMs (while hidden), Scheduled, Skills, and on the desktop app the developer tools (local
    Claude Code mode, folder link and sync, Continue from Claude Code), the same on Mac, Windows and Linux.
- **Rule, moved to Admin:** the Ask/Auto default, AI providers, AI apps (MCP), dev env sites, guest invites, room apps.
  A member who already has their own AI account keeps it visible until they remove it.
- **Rule, removed from the screen (the server and every old address stay):** Away and presence dots, history sections
  and filters, the "every week at this time?" suggestion, the Sent files page (its address opens My files), the
  Scheduled and MCP tabs of ⌘K, more than one Home card.
- **Rule, rooms:** hidden in the UI only. The server keeps rooms, because a project is a room
  ([20261120-project-is-room](20261120-project-is-room.md)), a guest's place is a room or project, and file links and
  allowances ride on rooms. Every `/rooms/…`, `/activity` and `/f/:id` address keeps opening. A guest always sees their
  own place.
- **Rule, one team setting:** `teamChat` (`shown` | `hidden`) in Admin › Team settings › General, a `settings` key (no
  migration). Its default is written once, the first time a server with this build starts: `shown` when a person posted
  in a non-project room in the last 30 days, else `hidden`; a new team starts `hidden`. It never flips by itself.
- **Why:** in our app the talk about one project lived in four places (project room, AI chat, threads under answers,
  DMs), and the AI saw people's talk only when asked. ChatGPT retired group chats (July 2026) for Spaces + Pages with
  comments and @ChatGPT; Docs, Notion, Linear and Copilot Pages attach talk to the object; YC teams that built a new
  messenger or mixed human + AI feeds stalled or pivoted (Patchwork, Grapevine, Mosaic); Onyx: "users just want a chat
  window". Our users are not developers: fewer places, plain words.
- **Left out:** removing rooms, DMs or their data; any change to who can see what; a native mobile screen (the mobile
  app is the web app).
- **Tests:** per phase in the plan (1440/390 px, Mac, Windows, Linux, the phone app, every exit path).
- **Version impact:** minor per phase (a visible UI change; no setting or API removed).
