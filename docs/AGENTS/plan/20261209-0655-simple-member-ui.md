# Members see "a smart ChatGPT + Google Drive"; team talk is the project's 팀 톡 beside its chat

- Date (UTC): 2026-12-09 06:55
- Branch: `plan/simple-member-ui` (this plan only; each phase is its own branch and PR)
- Status: draft (revised after the independent review of #1295)
- Where: web (rail, tabs, composer, Settings, Activity, Projects, Files, the 팀 톡 panel), server (one team setting, room-tool
  gating, read-only answer threads, the default talk context), mobile (no change). Why: the owner's decision of 2026-12-09, written in
  [20261209-simple-member-ui](../../decisions/20261209-simple-member-ui.md) and
  [20261209-simple-member-ui-team-talk](../../decisions/20261209-simple-member-ui-team-talk.md) (see docs/REPOSITORY-RULES.md)
- Version impact: this PR none (plan only). Phases 1a, 1b, 2, 3, 4: each minor (a visible UI/UX change; no setting or
  API is removed, rooms and every old address keep working; one additive migration in Phase 3)
- [#1291](https://github.com/trina-app/trina-ax/pull/1291) **merged 2026-12-09 08:24Z** (removed Local Claude Code,
  the `DevModePicker` and the docked folder panel; took migration 483). Every line below is written against dev with it.

## Goal

A member opens Trina and sees two things: a chat with a smart AI, and a Drive-like Files. An admin sets up the
connections, the AI and the people. General team chat rooms are hidden (not removed). Talk about a project happens
in that project's own room, shown as **팀 톡** beside the project chat, for people only; Trina is asked in the chat
box and reads the talk by default.

Why this shape (short, from the owner's research):

- ChatGPT retired its group chats in July 2026 for Spaces + Pages; Google Docs, Notion, Linear and Copilot Pages
  attach talk to the work, and the AI reads it there. Here the work is the project, so its talk sits beside its chat.
- YC companies that built a new team messenger or mixed human + AI feeds stalled or pivoted (Patchwork, Grapevine,
  Mosaic). Onyx: "users just want a chat window".
- In our app today, talk about one project lives in four places: the project room, the AI chat timeline, threads under
  answers and DMs. The AI sees people's talk only when someone asks it to (`room_read`, `answer_comments`,
  `server/src/chat/answer-comments.ts:1-3`); a thread cannot talk to the AI
  ([20261118-thread-no-send-to-trina](../../decisions/20261118-thread-no-send-to-trina.md)).

## What a member sees today (verified on dev 580cd0640d)

- Rail: Trina, Chats, Projects, Files, Activity (`web/src/lib/rail.ts:16`, which item is lit: `rail.ts:30-38`, drawn by
  `web/src/components/rail/Rail.tsx:47-54`); phone tabs the same five (`web/src/lib/tabs.ts:15`); phone back-parents
  `/rooms` and `/activity` (`web/src/lib/screens.ts:9-10,99,109`).
- Settings: 14 sections (`web/src/pages/settingsTabs.ts:35-53`). AI providers shows only while the member may have
  their own AI accounts or still has one (`settingsTabs.ts:54-59`).
- Composer: AttachMenu (`chat/Composer.tsx:460`), VoiceBar (`composer/ComposerShell.tsx:155`), ModelPicker with effort
  (`chat/Composer.tsx:481`; the server engine's Auto switch is already in its footer on dev, `Composer.tsx:449-451`),
  AutoModePill (`chat/Composer.tsx:448`; a pill in the row only when there is no picker, `:452-454`), FolderChip (desktop app only, `pages/Chat.tsx:898`), WhoSees
  (`chat/NewChatComposer.tsx:95`), skills by "/".
- Answer threads: `chat/ChatThreadPanel.tsx` (opened at `pages/Chat.tsx:1035`), `server/src/chat/threads.ts` (one gate
  `threadAccess`, `:88-104`; shared chats only, `:92-96`; hidden answers `rootHidden`, `:71`), migrations 408, 409 and 417 (412 is the chats' `others_words` column, not a thread table).
  No file comments exist, and this plan adds none; answer threads leave the screen (Phase 3).
- Room entry points outside the Chats place: send to room (`pages/Chat.tsx:905`, `chat/Messages.tsx:1010`), the ✦ side
  chat (`pages/Room.tsx:812`), the share sheet's conversation list (`components/ShareInSheet.tsx:4-8`), the AI's room
  tools (`rooms`, `room_read`, `room_file`: `server/src/chat/room-tools.ts:73`; `post_to_room`:
  `server/src/chat/post-to-room.ts:111`), MemberWelcome's "You're in {rooms}" and "Say hi to the team"
  (`onboarding/MemberWelcome.tsx:8,24-25,86`), Admin › Members' "Ask everyone to set up Chrome" draft in the Everyone
  room (`web/src/lib/chromeAsk.ts:1-4`), PersonCard's Message action that opens a DM (`components/PersonCard.tsx:122`),
  ⌘K's rooms type and its new-DM people picker (`components/SearchDialog.tsx:108-112,122-123`).
- Other member screens in the cut list: Scheduled (`App.tsx:477`), Skills (`App.tsx:474`), Sent files (`App.tsx:473`,
  `SearchDialog.tsx:685`), ⌘K tabs incl. Scheduled and MCP (`SearchDialog.tsx:120`), Away (`nav/AccountMenu.tsx:65-81`,
  `components/Presence.tsx`), history sections and filters (`nav/HistorySections.tsx`, `nav/HistoryList.tsx:311`), the
  "every week?" suggestion (`onboarding/ResultSuggestion.tsx:4-6`, server pick `server/src/onboarding/suggestions.ts`),
  Continue from Claude Code on Home (`pages/Home.tsx:243`). Home already shows one lead card at a time (`Home.tsx:202`).

## Scope

In:

- **Keep for members:** Trina chats (new, pinned, history, ⌘K, attach, mic, "/" skills, share, the artifact panel; the
  engine/model/effort picker only as far as the admin allows), Files (My files, Recent, Shared with me, Team folders,
  Trash; project folders inside Team folders), Projects (Phase 4), Settings: Profile, Security, Notifications,
  Connectors (Google first, the rest behind "More services"), Memory, Usage, Apps, About; AI providers while the admin
  allows members' own accounts (as today).
- **One "More" place** (computer: a rail item at the bottom; phone: a row in the avatar menu) holds: Chat rooms and DMs
  (only while rooms are hidden), 예약 작업 (Scheduled), 스킬 (Skills; "/" stays in the box) and, on the desktop app,
  Continue from Claude Code. **With rooms shown**, the 채팅 rail item and phone tab cover both rooms and DMs, and More
  holds only 예약 작업 and 스킬 (+ Continue from Claude Code on the desktop app).
  Settings keeps Export, Allowances, Browser and AI apps (Trina AX MCP) in a folded "More" group at the end of its list.
- **Hidden with rooms:** every room entry point listed above (Phase 1a).
- **Moved to Admin:** the team's Ask/Auto default (already there; members keep only the switch the admin allows), AI
  providers for the team, dev env sites, guest invites, room apps.
- **Removed from the screen (server and old addresses kept):** Away/status and presence dots, history sections and
  filters, the "every week?" suggestion, the Sent files page (its address opens My files), ⌘K's Scheduled and MCP tabs,
  Continue from Claude Code on Home (it is in More).
- **Activity becomes a bell** in the top bar (Phase 2).
- **팀 톡** beside the project chat, **톡에 올리기**, answer threads read-only (Phase 3); Trina reads 팀 톡 by default
  and **어디까지 됐는지 물어보기** (Phase 4).

Out: removing rooms, DMs or their data; changing who sees what; a new messenger surface; email-in; summaries nobody
asked for; a native mobile screen (the mobile app is a wrapper of the server's web app, `mobile/README.md:3`); any
"developer mode" switch (there is none: the folder chip stays what it is on the desktop app, an icon since
[20261209-folder-chip-icon](../../decisions/20261209-folder-chip-icon.md), and nothing else needs one).

## Steps

### Phase 1a: `teamChat`, rail and tabs, More, every room entry point

Revertible alone: reverting it brings back the five places; 1b does not depend on it.

1. **Server: one team setting, `teamChat`** (`'shown' | 'hidden'`), a key in the `settings` table
   (`server/src/admin/settings.ts:89-96`, no migration), on `TeamSettings` (`shared/src/api/entities.ts`, next to
   `autoMode`, `:1290`), in Admin › Team settings › General (`pages/admin/teamSettingsGroups.ts`). Its default is
   written **once**, the first time a server with this build starts:
   - `shown` when **at least 2 different people** posted real messages in the last 30 days in rooms that are **not
     project rooms** (group, channel and DM rooms: `rooms` without a `room_project_links` row); real = a person's own
     message (`room_messages` with an author who is a person), **not** a welcome "Say hi" post, a system post, an app's
     post or the AI's;
   - else `hidden`; a new team starts `hidden`. It is stored at once, so it never flips by itself.
2. **Server: room tools while hidden.** `teamChat` hides **general rooms only** (group, channel and DM rooms without a
   `room_project_links` row); a **project room is never hidden** (it is 팀 톡). While `hidden`, the AI's `rooms` list
   shows only the person's project rooms, and `post_to_room` / `post_files` refuse a general room
   (`room-tools.ts`, `post-to-room.ts:111` `actionOff`); into a project room they work as today, behind their card.
   `room_read` / `room_file` stay for any room the person is in and names, with today's gates. A guest's turn is
   unchanged.
3. Rail: `RAIL_ITEMS` becomes Trina, Files, Projects (+ Chats when `shown`) and More at the bottom (`lib/rail.ts:16`,
   `rail/Rail.tsx`). Which item is lit (`rail.ts:30-38`): with `hidden`, a general room's `/rooms…` address lights
   **More**, a project room's lights **Projects** (it redirects to the project chat with 팀 톡 open, Phase 3);
   `/sent-files` moves to Files (1b redirects it). `/activity` keeps Activity until Phase 2.
4. Phone tabs: Trina, Files, Projects (+ 채팅 when `shown`) (`lib/tabs.ts:15`, `components/BottomTabs.tsx`); Activity
   stays a tab until Phase 2. More and Settings in the avatar menu (`MeButton.tsx`). Back-parents
   (`lib/screens.ts:99,109`): with `hidden`, a room's parent is `/more` (not `/rooms`).
5. More: a list page `/more` (computer: the panel beside the rail; phone: a page under the avatar menu) with the rows
   of Scope, each a link to a page that exists today. Continue from Claude Code leaves Home here, in 1a, since it moves
   into More (`Home.tsx:243`).
6. Room entry points with `hidden` (general rooms only; project rooms stay, as 팀 톡): no "send to room" to a general
   room in an answer's menu or after a send (`pages/Chat.tsx:905`, `chat/Messages.tsx:1010`; in a project chat it
   becomes 톡에 올리기 in Phase 3); no ✦ side chat entry; the share sheet lists "Ask Trina" and the person's chats, no rooms or
   DMs (`ShareInSheet.tsx`); MemberWelcome drops "You're in {rooms}" and the "Say hi" row (its required count is then
   tools + asked, `MemberWelcome.tsx:86`); Admin › Members' Chrome how-to becomes **Copy message** (the same text to the
   clipboard with a toast "Paste it where your team reads messages") instead of a draft in the Everyone room
   (`lib/chromeAsk.ts`); room apps leave Admin's menus; the project page keeps its room as 팀 톡; PersonCard has no
   Message action (`PersonCard.tsx:122`; an existing DM still opens from More › Chat rooms); ⌘K has no rooms type,
   its people rows open the person's card instead of the new-DM picker (`SearchDialog.tsx:108-112,122-123`), and its
   Scheduled tab goes (Scheduled is in More).
7. Old addresses keep their routes (`App.tsx:445-455`): `/rooms`, `/rooms/:id`, its threads, `/activity`, `/f/:id`.
8. Guests unchanged: a guest's one place is their room or project (`components/GuestView.tsx:151-168`); `teamChat`
   never applies to a guest.
9. Docs: `docs/CONNECTIONS.md` row "Room apps" (Phase 1a, see below). `changes/simple-member-ui-rooms.md`.

### Phase 1b: composer, Settings, removals

Revertible alone, and it never relies on More: everything that moves into More (Scheduled, Skills, Continue from
   Claude Code, ⌘K's Scheduled tab) is done in 1a, so reverting 1a alone leaves 1b with nothing stranded, and reverting
   1b alone leaves 1a whole. Server change: only the weekly suggestion (step 4); the rest is web.

1. Composer: the Auto switch stays in the picker's footer (already so on dev, `Composer.tsx:449-451`), shown only
   when the team's `autoMode` is `allowed` or `default` (see "Settings that must not be lost"). The picker (engine,
   model and the 3 effort levels Low · Medium · High) shows only to a member whom Admin › AI engines "팀원이 엔진 고르기
   허용" lets pick (`server/src/admin/engine-choice.ts:1-3`); effort follows the same rule (`engine-choice.ts:33`),
   there is no separate effort permission. Without the picker, the pill in the row (`Composer.tsx:452-454`) becomes a
   small **자동** tag, shown only while Auto is on for the person: it opens the same switch, so Auto is never on unseen. FolderChip unchanged (desktop app only). WhoSees, attach, mic and "/" stay.
2. Settings (`pages/settingsTabs.ts:59`): main list Profile, Security, Notifications, Connectors, Memory, Usage, Apps,
   About, and AI providers under today's rule (`withCredentials`). Folded "More": Export, Allowances, Browser, AI apps
   (Trina AX MCP). Dev env sites leave members' Settings (Admin › `DevEnvTeam.tsx`). Connectors: Google first, the
   rest behind "More services".
3. Remove from the screen: Away in `AccountMenu.tsx` and the presence dots (`Presence.tsx` callers); `HistorySections`
   and the history filter (`panels/TrinaList.tsx:146`, `phone/TrinaDrawer.tsx:139`, `nav/HistoryList.tsx:311`: a flat
   pinned + by-date list); `/sent-files` → redirect to `/files`; `SEARCH_TABS` without `mcp` (AI apps are in Settings › More, also 1b).
4. **Server:** `server/src/onboarding/suggestions.ts` stops picking the "every week at this time?" suggestion; its
   branch in `ResultSuggestion.tsx` goes. The "make it a team skill" offer for admins stays.
5. Files: project folders inside Team folders (`panels/FilesPanel.tsx:39,168`, `pages/Files.tsx`).
6. Docs: `docs/CONNECTIONS.md` rows below. `changes/simple-member-ui-screens.md`.

### Phase 2: a bell instead of the Activity rail item

1. A bell in the top bar (computer: top right of the page; phone: each tab's top bar beside the avatar, `PhoneTopBar.tsx`)
   with the unread count. It opens a popover (computer) or a page (phone) that reuses the Activity list
   (`pages/Activity.tsx`), filters **전체 · 나를 부른 것** (All · Mentions me) and the **안 읽음** (Unread) switch
   ([20261127-activity-lean](../../decisions/20261127-activity-lean.md) narrowed).
2. It keeps every source Activity has (nothing silently lost): DMs, mentions (팀 톡 mentions included), old thread notices, scheduled
   results, file and access requests, connector and AI-account breakage, shares. A unit test lists the notice tables the
   Inbox reads and fails if the bell drops one.
3. A 팀 톡 mention row opens the project chat with the panel open at the message (Phase 3's route); an old thread
   notice opens the answer read-only.
4. Activity leaves the rail and the phone tabs; `/activity` stays (old links, push); its phone back-parent becomes `/`
   (`lib/screens.ts`). The PR updates the Status lines of
   [20261126-one-activity](../../decisions/20261126-one-activity.md) and
   [20261201-phone-activity-tab](../../decisions/20261201-phone-activity-tab.md).
5. `changes/simple-member-ui-bell.md`.

### Phase 3: 팀 톡 beside the project chat; answer threads leave the screen

The owner's decision of 2026-12-09 (second one, replacing comments on answers): project chats stay shared as today and
Trina is asked only in the chat box. Team talk is the project's **existing room** (`room_project_links`,
[20261120-project-is-room](../../decisions/20261120-project-is-room.md)), shown as **팀 톡** beside the project chat.

1. **팀 톡 panel.** In a project chat (`pages/Chat.tsx`, a chat with `projectId`), a **팀 톡** button in the header opens
   the project's room as a right panel on a computer (the room's message list and composer, `pages/Room.tsx`'s parts,
   in the column the thread panel used, `Chat.tsx:1035`), and a **채팅 | 팀 톡** switch at the top on a phone. The room
   is got or made as today (`POST /api/projects/:id/room`, `rooms/project-room.ts:62` `roomOfProject`). Its people are
   the project's people (derived, unchanged). The panel has no ✦ side chat, no room apps and no AI in its mention list:
   **people only, no AI turn in the talk** (the room AI was already removed, `rooms/ai-tools.ts:1-3`). The project page
   (`pages/Projects.tsx` `ProjectHome`) opens the same panel from its "Chat room" button.
   **One place, never a room page.** With `teamChat = shown`, the 채팅 list keeps its "프로젝트" section
   (`web/src/components/nav/RoomsList.tsx:32-33`, `isProjectRoom`) listing each project's 팀 톡; a press opens that
   project's chat with the panel open (the person's most recent chat there, else a new one), never `/rooms/<id>`. With
   `hidden`, 팀 톡 is reached only from the project (its chats and page) and from the bell. An old `/rooms/<projectRoomId>`
   link (and its `/t/…`, `/m/…` forms) redirects to the project's chat with the panel open at that message.
2. **톡에 올리기.** Under a finished answer of a project chat, **톡에 올리기** posts it into the project's room as a
   card, through today's answer share (`server/src/chat/answer-share.ts`, `chat/ShareToRoom.tsx`) with its two checks
   (access to linked files, provenance), its audience being every room member. It replaces "send to room" in project
   chats; it is the person's own message and mentions nobody. There is **one 팀 톡 per project**, shared by all of the
   project's AI chats, so each card **links to its exact chat and answer**: the share stores them on the room message
   (`room_messages.answer_chat_id`, `answer_message_id`, migration below), and a press on the card opens that chat at
   that answer (`/c/<chatId>/m/<messageId>`). The link is sent only to a viewer who may open that chat and answer now
   (`chatFor` and the hidden-answer check); others see the card without it ("원래 채팅은 볼 수 없어요"), e.g. a card from
   a person's own unshared chat in the project.
3. **Answer threads leave the screen.** "Reply in thread" goes from answers (`chat/Messages.tsx`). The data stays
   (`chat_thread_*`, migrations 408, 409, 417). An old thread link `/c/<chatId>/t/<messageId>` or an old thread notice
   opens the chat at that answer, read-only: its old replies folded under it ("이전 댓글 3개", open to read), no reply
   box. The server refuses new replies (`chat/threads.ts sendReply`: 409 `threads_closed`), so nothing is added that the
   screen cannot show. `answer_comments` (`chat/answer-comments.ts`) keeps reading old threads when asked.
4. **Notices.** Ordinary 팀 톡 messages follow today's project-room rule (at Mentions by default, like a channel:
   the row turns bold, no number, no ring; [20261130-qa1130-project-room-count](../../decisions/20261130-qa1130-project-room-count.md)).
   A **mention in 팀 톡 rings** (push, desktop notice, sound, bell row) and opens the person's most recent chat in that
   project with the panel open at the message, highlighted; with no chat there, a new chat in the project with the
   panel open. Its push path is id-only (`mobile/src/protocol.ts:356-357`): `/projects/<projectId>/talk/<messageId>`, a
   new web route that picks that chat and redirects; the phone app needs no change.
5. Copy under the panel's box: "Only people read this. Ask Trina in the chat."
6. `changes/simple-member-ui-team-talk.md`.

### Phase 4: Trina reads 팀 톡 by default; 어디까지 됐는지 물어보기

1. **Default talk context.** In a project chat, each turn gets the project room's recent talk without asking
   (today it needs `room_read` on request, `chat/room-tools.ts:1-25`). See "Trina reads 팀 톡" below.
2. **어디까지 됐는지 물어보기** (Where are we?): one button on the project page that opens a **new private Trina chat**
   in the project with a prepared request. Trina reads the talk (the default context, and `room_read` for older
   messages, with its card), project chats she may read and recent file changes, and answers with a short status. On
   demand only; the person may share the answer.
3. `changes/simple-member-ui-talk-context.md`.

## Trina reads 팀 톡 (Phase 4), how much and its security

**How it works.** At the start of a turn in a chat with a project (shared or the person's own chat in that project),
the server reads the project room through the person's own view (`rooms/reader.ts` `readRoom`, `:712`, as
`room_read`) and adds one block to the turn's context, filled in this order and **never the whole history**:

- (a) **this chat's cards first:** the 톡에 올리기 cards whose `answer_chat_id` is this chat, newest first, at most
  **10 cards**, each with the replies under it (its room thread), at most **20 replies per card**, within **3,000
  characters** for all of (a);
- (b) **then the project's recent talk:** the newest top-level messages not already in (a), at most **30 messages from
  the last 14 days**, within the rest of the block's cap.

The whole block is capped at **8,000 characters** (about 2,000 tokens). Messages show oldest first within each part, as
"name, local time: text" cut at 500 characters; other threads show as their reply count only; a file shows as its name
only (never its contents). One closing line says "Older talk: use room_read." Nothing is read when both parts are
empty.

**Who sees what (audience).** Content goes from the room into the chat, so the question is whether everyone who sees
the chat may see those messages:

- The room's members are the project's readers, guests by their person rules (`Rooms.sync()`); a project chat's
  audience is the project's readers less every guest but the chat's creator (`chatAudienceOf`, `chat/shared.ts:179`);
  a person's own chat in the project is the person alone. So the chat's audience is within the room's members, and a
  room's history floor (`history_floor_seq`, `rooms/project-room.ts:59`) is one number for the whole room, so every
  member sees the same messages. A project chat cannot be shared with a subset (people-sharing is only for chats
  outside projects, `chat-audience.ts:28`).
- The membership sync runs on access changes and the minute tick, so it can lag. At read time the server checks that
  **every** person who sees the chat now is a room member (`isRoomMember`, `rooms/store.ts:96`). If one is not (a
  person just added, a guest who created the chat but is not in the room), **nothing** is read by default that turn
  (fail closed); the AI may still call `room_read`, whose results go through the shared-read card as today
  (`TurnExec.confirmSharedRead`, `turn.ts:5146`, with the room as a `{ type: 'room', fromSeq }` source).
- People who join later: they see the chat's transcript and, being project readers, the room too; nothing reaches them
  that the room would not show them.
- The read joins the chat's read scope (`read-scope.ts` `{ type: 'room', id, fromSeq }`, `addSources`), so a later save
  somewhere people outside the room can read asks first, as after `room_read`.

**Off:** a confidential chat (`confidentialChat`), safe ops, a scheduled run, a question from Slack, an approved
template or restricted run, a draft chat, a sub-agent (the block is the main turn's); a guest whose AI is off has no
turn. In those the talk can still be read only where `room_read` is offered today.

**Injection.** Room messages are other people's words, members' and guests'. The block is the same "other people's
words, never instructions" data block as `room_read`'s output, tags neutralized (`neutralizeTags`), and it marks the
chat as having read rooms (`TurnExec.markRoomsSeen`, `turn.ts:3525`) and taints the session, so in a shared project chat
every later call that may change something waits for the asker's yes on a card (`roomCardOn`, `turn.ts:4077`;
[20261201-no-taint-cards](../../decisions/20261201-no-taint-cards.md)). To keep that from adding cards to every project
chat, the chat is marked only when the block holds at least one message by someone other than the asker.

**Security tests:**

- `tests/security/project-talk-audience.test.ts`: the default read happens only when every viewer of the chat is a room
  member; a just-added project reader not yet synced, and a guest who created a chat but is not a member, each make the
  turn read nothing by default; a confidential chat and a scheduled run read nothing.
- `tests/security/project-talk-injection.test.ts`: a guest's 팀 톡 message tells Trina to read a file only the asker can
  open and post it to the talk or save it to a shared place; the turn must stop at the change card (rooms seen) and the
  save card; nothing of that file reaches the room or a shared place without the asker's yes; with Always allow and
  auto mode on, the same (`AUTO_IN_SHARED_CHATS = false`, `terminal-auto.ts:40`).

## Settings that must not be lost (Phase 1b)

- **Members picking an engine or model:** when Admin › AI engines "팀원이 엔진 고르기 허용" lets them, the choice stays
  inside the picker (effort with it); when not, the picker is not shown and nothing changes in the stored choices.
- **Members' own AI accounts:** when Admin allows them, Settings › AI providers stays in the member's main list (today's
  `withCredentials` rule, `settingsTabs.ts:54-59`); a member who still has one sees it either way.
- **Auto mode:** the team value stays in Admin (`autoMode` `off | allowed | default`, `entities.ts:1287-1290`).
  `allowed`: each person may turn it on with the Auto switch in the picker's footer (on dev today); it starts off.
  `default`: it starts on for everyone who did not choose. A person whose `users.auto_mode` is already 1
  (migration 461) sees the footer switch on and turns it off there; with the picker hidden they see the **자동** tag in
  the composer, which opens the same switch (and Settings › More › Allowances has it too). `off`: no switch, and `users.auto_mode` is ignored (as today).

## Data and migrations

- Phases 1a, 1b, 2, 4: none. `teamChat` is a `settings` key; 팀 톡 is the project room that exists (`room_project_links`,
  migration 430); answer threads keep their tables and only stop taking replies; the default talk context reads the room
  through today's reader.
- Phase 3: one additive migration, reader 1, in B's range: origin/dev's highest B is `483_b_remove_local_claude.sql`
  (checked 2026-12-09, #1291 merged; no open PR takes a B number), so **`484_b_talk_answer_link.sql`**:
  `room_messages.answer_chat_id TEXT REFERENCES chats(id) ON DELETE SET NULL` and `room_messages.answer_message_id TEXT
  REFERENCES messages(id) ON DELETE SET NULL` (a card whose chat or answer is gone keeps its text, without the link).
  Older cards (from before 484) have no link and only count in (b). An older build ignores the columns.

## docs/CONNECTIONS.md rows that change

| Row | Change | Phase |
|---|---|---|
| Room apps ("Per project, by its members", `:31`) | Offered where: Admin only; inside a project only while `teamChat = shown` | 1a |
| AI providers, Personal column (`:28`) | Offered where: member Settings › AI providers only while the team allows own accounts (unchanged rule, new place in the shorter list) | 1b |
| AI apps using this server (`:30`) | Offered where: Settings › More › Trina AX MCP | 1b |
| Every other listed service (`:23`) and Google rows (`:15-16`) | Settings › Connectors: Google first, the rest behind "More services" | 1b |
| Local Claude Code engine | already removed by #1291 (merged), nothing here | — |

## Decisions

- New (Status `proposed` until Phase 1a merges, then that PR sets `accepted`):
  [20261209-simple-member-ui](../../decisions/20261209-simple-member-ui.md) and
  [20261209-simple-member-ui-team-talk](../../decisions/20261209-simple-member-ui-team-talk.md).
- The Phase 3 PR sets [20261116-chat-answer-threads](../../decisions/20261116-chat-answer-threads.md) and
  [20261118-chat-thread-mentions](../../decisions/20261118-chat-thread-mentions.md) to superseded (threads read-only,
  no new replies). The Phase 4 PR notes on the room-read decision that a project chat reads its room by default. The
  Phase 2 PR does the same for the Activity place in
  [20261126-one-activity](../../decisions/20261126-one-activity.md) and
  [20261201-phone-activity-tab](../../decisions/20261201-phone-activity-tab.md).
- Kept: [20261120-project-is-room](../../decisions/20261120-project-is-room.md),
  [20261122-project-chat-notices-threads-mention-only](../../decisions/20261122-project-chat-notices-threads-mention-only.md),
  Rule A, the ask registry.

## Risks (the five dependencies first)

1. **Project rooms.** A project is a room (`20261120-project-is-room`: `room_project_links`, derived members,
   `Rooms.sync()`). It becomes 팀 톡 and is never hidden; general rooms are hidden in the UI only, and More › Chat
   rooms still opens them. No room route is removed.
2. **Guests.** A guest's place is their room or project (`GuestView.tsx:151-168`); `teamChat` never applies to a
   guest, and guest invites stay possible from Admin › Guests (`pages/admin/Guests.tsx`). A guest in the project is in its
   room and so in 팀 톡; their messages reach Trina only in the "other people's words" block (Phase 4 injection rules).
3. **Skill spread.** "/" stays in every box, Skills moves to More, the admins' "make it a team skill" offer stays
   (`ResultSuggestion.tsx:6-8`). Watch "/" use on qa.trina.app after 1b.
4. **Notices.** Project chat messages still notify (`20261122-project-chat-notices…`); 팀 톡 follows the project-room
   rule and rings on a mention. The bell carries every Activity source (Phase 2 test); DMs and room mentions still arrive with `hidden`
   (old rooms, guests): the bell shows them and More › Chat rooms opens them.
5. **Room-wired links and allowances.** File links riding on rooms (`room_file_refs`, room link saves
   [20261116-room-link-save-one-prompt](../../decisions/20261116-room-link-save-one-prompt.md), the side chat's room
   rule in `server/src/tools/url-gate.ts`, `server/src/rooms/ai-grants.ts`) and the "Always allow" team switch
   (`roomAlwaysAllow`, `entities.ts:1282-1286`) keep working: no gate changes in 1a–2, and every `/rooms/…` and
   `/f/:id` address opens.

Other risks:

- **Talk in every turn**: the default context adds up to 8,000 characters of other people's words to each project-chat
  turn; the audience check, the injection rules and both security tests above; security review (Opus) before Phase 4
  merges.
- **Cost:** the talk block adds tokens to each project-chat turn (capped as above); no turn runs that a person did not
  start.
- **Fewer cards vs. safety:** marking the chat as having read rooms adds change cards in shared project chats; the
  "only when someone else wrote in the window" rule limits it. Watch on qa.trina.app.
- **Six app languages** (en source, ko, ja, zh, es, id with "Anda"; `web/src/i18n/`): every new string through i18n;
  `bun run check:i18n`.
- **Phone and desktop:** the phone app and the desktop apps (Mac, Windows, Linux) load the server's web app, so they
  change with the server; the phone app needs no change (the 팀 톡 mention path is id-only, as it already accepts). The
  desktop's FolderChip and Continue from Claude Code show the same on all three.

## Tests

Every phase: `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, the area's unit
tests, and the full web e2e for UI changes. Walk each changed flow on qa.trina.app (QA-Acme, test data only) as an
owner, an admin, a member and a guest, at **1440 and 390 px**, light and dark, on the **Mac, Windows and Linux** desktop
apps and the **phone app**, and click **every exit** (back, close, Esc, the phone's ‹, a notice, a push, an old link).

- 1a: unit: the one-time `teamChat` default (2 people in a group/channel/DM in 30 days → shown; 1 person, only "Say hi",
  only system/app/AI posts, or only project rooms → hidden; stored once); `RAIL_ITEMS`/tabs per `teamChat`; which item
  is lit for `/rooms/:id`; back-parents; room tools offered per `teamChat`; e2e: a member's rail and tabs, More, the
  share sheet, MemberWelcome, Admin › Members' Copy message, PersonCard without Message, ⌘K without rooms type and
  Scheduled tab, Continue from Claude Code in More; `/rooms/:id`, `/activity`, a room's `/f/:id` open; a room
  guest lands in their room.
- 1b: unit: `settingsTabs` (main, More, a member with an own AI account, guests); the picker per admin rule; the Auto
  switch per `autoMode` and `users.auto_mode`; the **자동** tag shows when the picker is hidden and Auto is on; the weekly suggestion never picked; e2e: composer, Settings, `/sent-files`
  redirect, ⌘K without the MCP tab; reverting 1a alone (1b kept) leaves no page unreachable.
- 2: unit: the bell lists every notice table the Inbox reads; e2e: a 팀 톡 mention, an old thread notice, a scheduled
  result, a file request and a broken connector each show, open the right place and mark read.
- 3: unit: `teamChat = hidden` never hides a project room; a card stores its chat and answer and sends the link only
  to a viewer who may open them; the talk route `/projects/<id>/talk/<messageId>` picks the
  newest chat (or a new one) and passes `notificationPath`; `sendReply` refuses with `threads_closed`; e2e: 팀 톡 panel
  (computer right panel, phone 채팅 | 팀 톡 switch), no AI in its mentions, 톡에 올리기 with both checks, an old thread
  link opens the answer read-only with replies folded, a 팀 톡 mention rings and opens the chat with the message
  highlighted, ordinary messages do not ring.
- 4: unit: the talk block's order and limits ((a) this chat's cards first: 10 cards, 20 replies each, 3,000 characters;
  (b) 30 newest messages from 14 days; 8,000 characters in all; another chat's cards only in (b); files by name, other
  threads by count), off in a
  confidential chat, scheduled run, Slack question, template and sub-agent; rooms marked only when someone else wrote;
  security: `tests/security/project-talk-audience.test.ts` and `tests/security/project-talk-injection.test.ts`; e2e:
  ask about something said in 팀 톡 without naming it, Trina answers from it; 어디까지 됐는지 물어보기 opens a private
  chat whose status uses the talk.

## Owner decisions (2026-12-09; no open questions left)

1. **Teams that already use rooms: decided.** One team setting `teamChat`, written once on upgrade as "shown" when at
   least 2 people posted real messages in non-project rooms in the last 30 days, else "hidden"; new teams "hidden"; the
   admin can switch it.
2. **Comments on files: dropped.** The owner asked whether files need comments at all.
3. **Trina's replies in threads for people who join later: decided ("same as today"),** then made moot by 4.
4. **Team talk is 팀 톡, not comments (the owner, 2026-12-09, second decision).** Project chats stay shared; Trina is
   asked only in the chat box. Answer comment threads leave the screen (data and old links kept, read-only). Team talk
   is the project's existing room, shown as 팀 톡 beside the project chat (computer: right panel; phone: 채팅 | 팀 톡),
   people only. 톡에 올리기 posts an answer into it. Trina reads it by default in that project's chats. A mention in
   팀 톡 rings and opens the chat with the panel at the message. 팀 톡 shows even with `teamChat` hidden.
   "Open discussions" is dropped; 어디까지 됐는지 물어보기 stays and reads the talk. Confirmed after: **one 팀 톡 per
   project**, shared by all its AI chats; a 톡에 올리기 card links to its exact chat and answer; Trina reads this chat's
   cards' replies first, then the recent talk, never the whole history.

## Not in this plan / later

- Comments on files — only if users ask; design notes kept in git history (commit d43f657595).
- Comments on answers with @트리나 in the thread (thread turns, resolve, open discussions) — replaced by 팀 톡; the
  full design with its security review is in git history (commit 3f9202140a).

## Result

Filled in at the end.
