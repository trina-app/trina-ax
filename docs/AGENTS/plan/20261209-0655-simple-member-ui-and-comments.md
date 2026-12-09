# Members see "a smart ChatGPT + Google Drive"; team talk moves to comments on answers and files, with @Trina

- Date (UTC): 2026-12-09 06:55
- Branch: `plan/simple-member-ui` (this plan only; each phase is its own branch and PR)
- Status: draft
- Where: web (rail, composer, Settings, Activity, Projects, Files, threads), server (threads, a new thread turn, file
  comments), mobile (the web app at phone width; push paths only). Why: the owner's decision of 2026-12-09, written in
  [20261209-member-ui-chatgpt-plus-drive](../../decisions/20261209-member-ui-chatgpt-plus-drive.md) and
  [20261209-trina-in-answer-threads](../../decisions/20261209-trina-in-answer-threads.md) (see docs/REPOSITORY-RULES.md)
- Version impact: this PR none (plan only). Phases 1–4: each minor (a visible UI/UX change; no setting or API is
  removed, rooms and every old address keep working, older clients keep reading the additive tables)

## Goal

A member opens Trina and sees two things: a chat with a smart AI, and a Drive-like Files. An admin sets up the
connections, the AI and the people. Team chat rooms are hidden (not removed), and talk about work happens where the
work is: a **Comment** on an AI answer or on a file, where `@person` brings a teammate and `@Trina` brings the AI into
the same thread.

Why this shape (short, from the owner's research):

- ChatGPT retired its group chats in July 2026 for Spaces + Pages with comments and `@ChatGPT` in them. Google Docs,
  Notion, Linear and Copilot Pages all attach talk to the object, and the AI reads it there.
- YC companies that built a new team messenger or mixed human + AI feeds stalled or pivoted (Patchwork, Grapevine,
  Mosaic). Onyx: "users just want a chat window".
- In our app today, talk about one project lives in four places: the project room, the AI chat timeline, threads under
  answers and DMs. The AI sees people's talk only when someone asks it to (`answer_comments`,
  `server/src/chat/answer-comments.ts:1-3`); a thread cannot talk to the AI
  ([20261118-thread-no-send-to-trina](../../decisions/20261118-thread-no-send-to-trina.md)); a mention lands in a thread
  where you cannot go on with the AI.

## What a member sees today (verified on dev 580cd0640d)

- Rail: Trina, Chats, Projects, Files, Activity (`web/src/lib/rail.ts:16`, drawn by `web/src/components/rail/Rail.tsx:47-54`);
  phone tabs the same five (`web/src/lib/tabs.ts:15`).
- Settings: 14 sections (`web/src/pages/settingsTabs.ts:35-53`): Profile, Security, Browser, Usage, Memory, Export,
  Allowances, Connectors, AI providers, AI apps, Dev env sites, Notifications, Apps, About.
- Composer: AttachMenu (`chat/Composer.tsx:469`), VoiceBar (`composer/ComposerShell.tsx:155`), ModelPicker with effort
  (`chat/Composer.tsx:490`), AutoModePill (`chat/Composer.tsx:456`), DevModePicker (`pages/Chat.tsx:1010`), FolderChip
  (`pages/Chat.tsx:909`), WhoSees (`chat/NewChatComposer.tsx:98`), skills by "/".
- Answer threads: `chat/ChatThreadPanel.tsx` (opened at `pages/Chat.tsx:1051`), `server/src/chat/threads.ts`
  (one gate `threadAccess`, `:88-104`; shared chats only, `:92-96`), tables of migrations 408/409/412/417. No file
  comments exist anywhere (no table, no route).
- Also on member screens: send to room (`pages/Chat.tsx:916`, `chat/Messages.tsx:1019`), the ✦ side chat
  (`pages/Room.tsx:812`), Scheduled (`App.tsx:477`), Skills (`App.tsx:474`), Sent files (`App.tsx:473`,
  `SearchDialog.tsx:685`), ⌘K tabs incl. Scheduled and MCP (`SearchDialog.tsx:120`), Away (`nav/AccountMenu.tsx:65-81`,
  `components/Presence.tsx`), history sections and filters (`nav/HistorySections.tsx`, `nav/HistoryList.tsx:311`), the
  "every week?" suggestion (`onboarding/ResultSuggestion.tsx:4-6`), Continue from Claude Code on Home
  (`pages/Home.tsx:243`). Home already shows one lead card at a time (`pages/Home.tsx:202`).

## Scope

In:

- **Keep for members:** Trina chats (new, pinned, history, ⌘K, attach, mic, "/" skills, share, the artifact panel; the
  effort choice as 3 levels only when the admin allows it), Files (My files, Recent, Shared with me, Team folders, Trash;
  project folders shown inside Team folders, not as their own section, `panels/FilesPanel.tsx:168`), Projects
  (simplified, Phase 4), Settings: Profile, Security, Notifications, Connectors (Google first, the rest behind "More
  services"), Memory, Usage, Apps (+ About at the bottom, unchanged).
- **One "More" place** (a rail item at the bottom on a computer, a row in the avatar menu on a phone) holds: Chat rooms and
  DMs (while rooms are hidden), Scheduled, Skills ("/" stays in the box), and on the desktop app the developer tools
  (local Claude Code mode, the folder chip and sync, Continue from Claude Code). Settings keeps Export, Allowances and
  Browser in a folded "More" group at the end of its list.
- **Hidden with rooms:** send to room, the ✦ side chat, room apps.
- **Moved to Admin (members do not see them):** Ask/Auto default (the composer pill goes; Auto follows the team's
  `autoMode`), AI providers, AI apps (MCP), dev env sites, guest invites, room apps. A member who already has their own
  AI account keeps seeing it until they remove it (never strand a working setup).
- **Removed from the UI (server and old addresses kept):** Away/status and presence dots, history sections and filters,
  the "every week?" suggestion, the Sent files page (its address opens My files), ⌘K's Scheduled and MCP tabs, extra
  Home cards (one card at most, as now; Continue from Claude Code moves to More).
- **Activity becomes a bell** in the top bar (Phase 2).
- **Comments with @Trina** on answers and files, Resolve, and the project's Open discussions + "Where are we?" (Phases 3–4).

Out: removing rooms, DMs or their data; changing who sees what (every gate stays); a new messenger surface; email-in;
auto-summaries nobody asked for; a native mobile screen (the mobile app is a web wrapper, `mobile/README.md:3`).

## Steps

### Phase 1: hide, remove, move (UI only; one team setting)

1. **One team setting, `teamChat`** (`'shown' | 'hidden'`), a key in the `settings` table
   (`server/src/admin/settings.ts:89-96`, no migration), on the `TeamSettings` entity
   (`shared/src/api/entities.ts`, next to `autoMode`, `:1352`), in Admin › Team settings › General
   (`pages/admin/teamSettingsGroups.ts`). Its default is set **once**, the first time a server with this build starts:
   `shown` when a person (not an app or the AI) posted in a non-project room in the last 30 days, else `hidden`; a new
   team starts `hidden`. Written as a stored value right away so it never flips later.
2. Rail: `RAIL_ITEMS` becomes Trina, Files, Projects (+ Chats when `teamChat = shown`) and More at the bottom
   (`lib/rail.ts:16`, `rail/Rail.tsx`). Phone tabs: Trina, Files, Projects (+ Chats when shown) (`lib/tabs.ts:15`,
   `components/BottomTabs.tsx`). Old addresses (`/rooms`, `/rooms/:id`, `/activity`) keep their routes (`App.tsx:445-455`).
3. More: a small list page `/more` (computer: the panel beside the rail; phone: a page under the avatar menu) with the
   rows of Scope. Each row is a link to the page that exists today; nothing new is built behind it.
4. Composer: hide AutoModePill and DevModePicker for members (DevModePicker stays in More's developer mode on the desktop
   app); ModelPicker shows only the 3 effort levels and only when Admin › AI allows members to choose
   (`teamSettingsGroups.ts` "members"); FolderChip only when developer mode is on (`pages/Chat.tsx:909`). WhoSees,
   attach, mic and "/" stay.
5. Settings: `settingsTabs()` (`pages/settingsTabs.ts:59`) gains a `simple` filter: Profile, Security, Notifications,
   Connectors, Memory, Usage, Apps, About; Export, Allowances, Browser go to a folded "More" group; AI providers, AI apps
   and Dev env sites leave members' Settings (Admin has them: `pages/admin/Credentials.tsx`, `AiApps.tsx`,
   `DevEnvTeam.tsx`). Connectors: Google first, the rest behind "More services" (update `docs/CONNECTIONS.md`).
6. Remove from the UI: Away in `AccountMenu.tsx`, presence dots (`Presence.tsx` callers), `HistorySections` and the
   history filter (`panels/TrinaList.tsx:146`, `phone/TrinaDrawer.tsx:139`, `nav/HistoryList.tsx:311`; a flat
   pinned + date list), the "every week?" branch of `ResultSuggestion` (and its server pick in
   `server/src/onboarding/suggestions.ts`), `/sent-files` → redirect to `/files`, `SEARCH_TABS` without `scheduled` and
   `mcp`, `ClaudeSessionsHome` off Home.
7. With `teamChat = hidden`: no send-to-room in an answer's menu, no ✦ side chat entry, no room apps in Admin's menus;
   project pages show no room tab (the room keeps existing, Risks 1).
8. Files: project folders inside Team folders (`panels/FilesPanel.tsx:39,168`, `pages/Files.tsx`).
9. Guests unchanged: a guest's one place is still their room or project (`components/GuestView.tsx:151-168`).

### Phase 2: a bell instead of the Activity rail item

1. A bell in the top bar (computer: top right of the page; phone: each tab's top bar next to the avatar,
   `PhoneTopBar.tsx`) with the unread count. It opens a popover (computer) or a full page (phone) that is the Activity
   list reused (`pages/Activity.tsx`), filters cut to All · Mentions and the Unread switch
   ([20261127-activity-lean](../../decisions/20261127-activity-lean.md)).
2. It keeps every source Activity has today (nothing silently lost): DMs, mentions, thread and comment notices, scheduled
   results, file requests and access requests, connector and AI-account breakage, shares. A test lists the notice
   tables the Inbox reads and fails if the bell drops one.
3. A comment or mention row has an inline reply box (computer), sending through the same route as the thread panel;
   on a phone the row opens the item with its thread open. Push paths unchanged (`threads.ts:438` `chatThreadPath`).
4. Remove Activity from the rail and the phone tabs; `/activity` stays (old links, push).

### Phase 3: Comments, @person, @Trina, Resolve

1. **Answers.** "Reply in thread" becomes "Comment" (all languages). Where: every finished answer of a shared chat
   (project chats are shared), as today (`threads.ts:92-96`). A private chat has no comment until it is shared (the chat
   itself is the person's talk with Trina).
2. **Files.** "Comment" on a file in the viewer (`pages/FileView.tsx`, `components/FilePanel.tsx`) and in the file's
   menu. Who sees a file's comments is who can open the file now (one gate `fileThreadAccess` on the policy read check,
   404 otherwise, like `threadAccess`). A thread follows its file through moves and renames the way `file_shares` does
   (path + `ino`/`dev`, `server/migrations/355_c_file_shares.sql:17-27`); a file in the trash keeps its threads
   read-only; a purged file drops them.
3. **@person.** The mention list is the people who see the item now (as `threadPeople`, `threads.ts:186`). The notice
   opens the item with the thread open (answers: `/c/:chatId/t/:messageId`; files: `/files/view?path=…&thread=<id>`).
4. **@Trina.** "Trina" is a fixed first entry of the mention list. A reply that mentions Trina is saved as the person's
   reply, then the server starts a **thread turn** for that person: their engine, their access, their usage, their
   Always allow (Rule A unchanged). Trina reads the item (the answer or the file), the source chat up to that answer,
   the thread, and the project's files through her normal file tools, and writes her reply into the thread, streaming.
   Confirmation cards show in the thread to the asker only; the others see "Waiting for <name>". Details and the gates
   (confidential chats, safe ops, guests with AI off, no AI, sub-agents): the decision file.
5. **Resolve.** Anyone who may post in a thread resolves it with an optional one-line outcome (≤ 280 characters; Trina
   can suggest it). A resolved thread folds to one line under the answer or on the file ("Resolved by Mina: CEO line");
   Reopen brings it back. `answer_comments` returns the outcome line too.
6. Copy: "Everyone who can open this file sees comments." / "Everyone in this chat sees comments." under the box,
   replacing today's note.

### Phase 4: the project page: Open discussions and "Where are we?"

1. `ProjectHome` (`pages/Projects.tsx`) shows **Open discussions**: unresolved threads on the project's chats and files
   that the person sees, newest reply first, with a "Mentions me" chip; each row opens the item with the thread open.
   One server list route that runs every row through `threadAccess` / `fileThreadAccess`.
2. **Where are we?** One button: opens a new private Trina chat in the project with a prepared request; Trina reads the
   open discussions (a read tool `project_discussions`, the same gates and the same "other people's words" data block as
   `answer_comments`), recent project chats she may read and recent file changes, and answers with a short status. On
   demand only; the person can share the answer.
3. The project page keeps: chats, files, people. The room tab only with `teamChat = shown`.

## Data and migrations

- Phase 1, 2: none (the team setting is a `settings` key).
- Phase 3: one additive migration, reader 1, in B's range: the highest on dev now is **482**
  (`482_b_chat_send_queue.sql`; overall highest 708, G's range), so `483_b_comments.sql` unless an open PR took it
  (`bun run check:prepush` warns):
  - `chat_thread_replies.ai_turn_id TEXT` (NULL: a person; set: Trina's reply, `author_id` NULL).
  - `chat_thread_state (root_id PK → messages ON DELETE CASCADE, resolved_at, resolved_by, outcome)`.
  - `file_threads (id, path, ino, dev, created_by, created_at, resolved_at, resolved_by, outcome)`,
    `file_thread_replies`, `file_thread_follows`, `file_thread_notices`, `file_thread_push_deliveries`, the same shape as
    the `chat_thread_*` tables (408, 417). Separate tables because `chat_thread_replies.root_id` references `messages`
    and `chat_id` is NOT NULL (`408_b_chat_answer_threads.sql:18-25`).
- Phase 4: none (a read route and a tool).

## Decisions

- New: [20261209-member-ui-chatgpt-plus-drive](../../decisions/20261209-member-ui-chatgpt-plus-drive.md) (the member
  UI, rooms hidden, the `teamChat` setting, the bell).
- New: [20261209-trina-in-answer-threads](../../decisions/20261209-trina-in-answer-threads.md) (comments, @Trina,
  Resolve); supersedes [20261118-thread-no-send-to-trina](../../decisions/20261118-thread-no-send-to-trina.md) and the
  "AI never takes part" line of [20261116-chat-answer-threads](../../decisions/20261116-chat-answer-threads.md).
- Changed at Phase 2 (that PR updates their Status lines): the rail/tab place of Activity in
  [20261126-one-activity](../../decisions/20261126-one-activity.md) and
  [20261201-phone-activity-tab](../../decisions/20261201-phone-activity-tab.md).
- Kept: [20261120-project-is-room](../../decisions/20261120-project-is-room.md),
  [20261122-project-chat-notices-threads-mention-only](../../decisions/20261122-project-chat-notices-threads-mention-only.md),
  Rule A, the ask registry (a thread turn's cards get an entry in `docs/ASKS.md` in Phase 3).

## Risks (the five dependencies first)

1. **Project rooms.** A project is a room (`20261120-project-is-room`: `room_project_links`, derived members,
   `Rooms.sync()`). Hiding is UI only: the room, its members sync, its files (`room_file_refs`) and its messages stay;
   with `teamChat = hidden` the project page drops the room tab and More › Chat rooms still opens it. Never call the
   room routes' delete or leave from this work.
2. **Guests.** A guest's one place is their room or project (`GuestView.tsx:151-168`); the hide never applies to a
   guest's place, and guest invites stay possible from Admin › Guests (`pages/admin/Guests.tsx`). A room guest whose
   team hides rooms still lands in their room. A guest sees a file's comments only when they can open the file.
3. **Skill spread.** Members found team skills by seeing them used in rooms and on the Skills page. "/" stays in every
   box, Skills moves to More, and the admin's "make it a team skill" offer stays (`ResultSuggestion.tsx:6-8`). Measure
   "/" use after Phase 1 on qa.trina.app.
4. **Notices.** Project chat messages still notify (`20261122-project-chat-notices…`); thread replies ring only on a
   mention. The bell must carry every source Activity has (Phase 2 test); DMs and room mentions still arrive in a team
   with rooms hidden (old rooms, guests), so the bell shows them and More › Chat rooms opens them.
5. **Room-wired links and allowances.** File links that ride on rooms (`room_file_refs`, room link saves
   [20261116-room-link-save-one-prompt](../../decisions/20261116-room-link-save-one-prompt.md), `server/src/tools/url-gate.ts` rule ①
   for a side chat's room, `server/src/rooms/ai-grants.ts`) and the "Always allow" team switch
   (`roomAlwaysAllow`, `entities.ts:1344-1348`) keep working: no route or gate changes in Phase 1–2. Every `/rooms/…`
   and `/f/:id` address still opens.

Other risks:

- **@Trina in a shared place.** Trina's thread reply is seen by everyone who sees the thread, but she acts with the
  asker's access: the answer may hold what others cannot open. The thread turn uses the shared-chat audience checks
  (`chat/audience-check.ts`, `chat/members-only-once.ts`) and the shared-connector "warn once" rule, and is marked as
  having read other people's words (`markOthersWords`) like `answer_comments`. Security review (Opus) before Phase 3
  merges.
- **Prompt injection through comments.** People's words go in a data block, tags neutralized (`neutralizeTags`, as
  `answer-comments.ts`), never as instructions.
- **Cost.** Each @Trina is a turn on the asker's usage; no turn without an explicit @Trina.
- **Five app languages** (en source, ko, ja, zh-CN, id "Anda"): every new string through i18n; `bun run check:i18n`.
- **Phone and desktop.** The mobile app is the web app (`mobile/README.md:3`): no native screen to change, only push
  paths. The desktop app on Mac, Windows and Linux loads the same web app; developer tools in More must show the same on
  all three (Windows = Mac parity).
- **Old clients.** An older desktop/mobile build still shows rooms and Activity; it reads nothing new (additive tables).

## Tests

Every phase: `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, the area's unit
tests, and the full web e2e for UI changes. Walk each changed flow on qa.trina.app (QA-Acme, test data only) as an owner,
an admin, a member and a guest, at **1440 and 390 px**, light and dark, on the **Mac, Windows and Linux** desktop apps
and the **phone app**, and click **every exit** (back, close, Esc, the phone's ‹, a notice, a push, an old link).

- Phase 1: unit tests for `settingsTabs` (simple filter, guests, a member with an own AI account), `RAIL_ITEMS`/tabs per
  `teamChat`, the one-time default (recent room message → shown; none → hidden; stored once); e2e: a member's rail,
  Settings and composer; `/rooms/:id`, `/activity`, `/sent-files` and a room's `/f/:id` still open; a room guest lands in
  their room.
- Phase 2: unit: the bell lists every notice table the Inbox reads; e2e: a mention, a comment, a scheduled result, a file
  request and a broken connector each show in the bell, open the right place and mark read; inline reply posts once.
- Phase 3: server unit tests for `fileThreadAccess` (no access → 404; moved file keeps its thread; trashed → read-only),
  `ai_turn_id` replies, resolve/reopen, the thread turn's gates (confidential, safe ops, guest AI off, sub-agent
  refused); `tests/security` for a thread turn that reads a file the other viewers cannot open; e2e: comment on an answer
  and on a file, @person notice → item with thread open, @Trina answers in the thread with a card for the asker only,
  resolve folds to the outcome line.
- Phase 4: unit: the open-discussions route returns only threads the person sees; e2e: "Mentions me" chip; "Where are
  we?" opens a private chat with a status answer that cites only items the person can open.

## Open questions for the owner (each with a recommendation)

1. **Teams that already use rooms.** Recommendation: one team setting `teamChat`, set once on upgrade to "shown" when a
   person posted in a non-project room in the last 30 days, else "hidden"; new teams "hidden"; the admin can switch it.
2. **Who sees a file's comments.** Recommendation: everyone who can open the file now (like Google Docs), with the one
   line under the box saying so; no separate comment permission.
3. **Phone layout.** Recommendation: three bottom tabs, Trina · Files · Projects (+ Chats only when rooms are shown),
   the bell and the avatar in each tab's top bar, More in the avatar menu.

## Result

Filled in at the end.
