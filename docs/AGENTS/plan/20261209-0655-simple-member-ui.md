# Members see "a smart ChatGPT + Google Drive"; team talk moves to comments on answers and files, with @Trina

- Date (UTC): 2026-12-09 06:55
- Branch: `plan/simple-member-ui` (this plan only; each phase is its own branch and PR)
- Status: draft (revised after the independent review of #1295)
- Where: web (rail, tabs, composer, Settings, Activity, Projects, Files, threads), server (one team setting, room-tool
  gating, the thread turn, file comments), mobile (push path only). Why: the owner's decision of 2026-12-09, written in
  [20261209-simple-member-ui](../../decisions/20261209-simple-member-ui.md) and
  [20261209-simple-member-ui-comments](../../decisions/20261209-simple-member-ui-comments.md) (see docs/REPOSITORY-RULES.md)
- Version impact: this PR none (plan only). Phases 1a, 1b, 2, 3, 4: each minor (a visible UI/UX change; no setting or
  API is removed, rooms and every old address keep working, Phase 3's tables are additive)
- **Assumes [#1291](https://github.com/trina-app/trina-ax/pull/1291) lands first** (removes Local Claude Code, the
  `DevModePicker` and the docked folder panel; takes migration 483). Every line below is written against dev + #1291.

## Goal

A member opens Trina and sees two things: a chat with a smart AI, and a Drive-like Files. An admin sets up the
connections, the AI and the people. Team chat rooms are hidden (not removed), and talk about work happens where the
work is: a **Comment** on an AI answer or on a file, where `@person` brings a teammate and `@트리나` / `@Trina` brings
the AI into the same thread.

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

- Rail: Trina, Chats, Projects, Files, Activity (`web/src/lib/rail.ts:16`, which item is lit: `rail.ts:30-38`, drawn by
  `web/src/components/rail/Rail.tsx:47-54`); phone tabs the same five (`web/src/lib/tabs.ts:15`); phone back-parents
  `/rooms` and `/activity` (`web/src/lib/screens.ts:9-10,99,109`).
- Settings: 14 sections (`web/src/pages/settingsTabs.ts:35-53`). AI providers shows only while the member may have
  their own AI accounts or still has one (`settingsTabs.ts:54-59`).
- Composer: AttachMenu (`chat/Composer.tsx:469`), VoiceBar (`composer/ComposerShell.tsx:155`), ModelPicker with effort
  (`chat/Composer.tsx:490`; the server engine's Auto switch is already in its footer on dev, `Composer.tsx:458-460`),
  AutoModePill (`chat/Composer.tsx:456`; a pill in the row only when there is no picker, `:461-462`), FolderChip (desktop app only, `pages/Chat.tsx:909`), WhoSees
  (`chat/NewChatComposer.tsx:98`), skills by "/".
- Answer threads: `chat/ChatThreadPanel.tsx` (opened at `pages/Chat.tsx:1051`), `server/src/chat/threads.ts` (one gate
  `threadAccess`, `:88-104`; shared chats only, `:92-96`; hidden answers `rootHidden`, `:71`), migrations 408, 409 and 417 (412 is the chats' `others_words` column, not a thread table).
  No file comments exist (no table, no route).
- Room entry points outside the Chats place: send to room (`pages/Chat.tsx:916`, `chat/Messages.tsx:1019`), the ✦ side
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
- **Comments with @트리나** on answers and files, 해결하기, and the project's 아직 안 끝난 댓글 + 어디까지 됐는지 물어보기
  (Phases 3–4).

Out: removing rooms, DMs or their data; changing who sees what; a new messenger surface; email-in; summaries nobody
asked for; a native mobile screen (the mobile app is a wrapper of the server's web app, `mobile/README.md:3`); any
"developer mode" switch (there is none: the folder chip stays what it is on the desktop app, an icon since
[20261209-folder-chip-icon](../../decisions/20261209-folder-chip-icon.md), and nothing else needs one).

## Steps

### Phase 1a: `teamChat`, rail and tabs, More, every room entry point

Revertible alone: reverting it brings back the five places; 1b does not depend on it.

1. **Server: one team setting, `teamChat`** (`'shown' | 'hidden'`), a key in the `settings` table
   (`server/src/admin/settings.ts:89-96`, no migration), on `TeamSettings` (`shared/src/api/entities.ts`, next to
   `autoMode`, `:1352`), in Admin › Team settings › General (`pages/admin/teamSettingsGroups.ts`). Its default is
   written **once**, the first time a server with this build starts:
   - `shown` when **at least 2 different people** posted real messages in the last 30 days in rooms that are **not
     project rooms** (group, channel and DM rooms: `rooms` without a `room_project_links` row); real = a person's own
     message (`room_messages` with an author who is a person), **not** a welcome "Say hi" post, a system post, an app's
     post or the AI's;
   - else `hidden`; a new team starts `hidden`. It is stored at once, so it never flips by itself.
2. **Server: room tools while hidden.** The AI's `rooms` list and `post_to_room` / `post_files` are not offered to
   members while `teamChat = hidden` (`room-tools.ts`, `post-to-room.ts:111` `actionOff`); `room_read` / `room_file`
   stay for a room the person is in and names (project rooms, a link they paste), with today's gates. A guest's turn is
   unchanged.
3. Rail: `RAIL_ITEMS` becomes Trina, Files, Projects (+ Chats when `shown`) and More at the bottom (`lib/rail.ts:16`,
   `rail/Rail.tsx`). Which item is lit (`rail.ts:30-38`): with `hidden`, every `/rooms…` address lights **More**;
   `/sent-files` moves to Files (1b redirects it). `/activity` keeps Activity until Phase 2.
4. Phone tabs: Trina, Files, Projects (+ 채팅 when `shown`) (`lib/tabs.ts:15`, `components/BottomTabs.tsx`); Activity
   stays a tab until Phase 2. More and Settings in the avatar menu (`MeButton.tsx`). Back-parents
   (`lib/screens.ts:99,109`): with `hidden`, a room's parent is `/more` (not `/rooms`).
5. More: a list page `/more` (computer: the panel beside the rail; phone: a page under the avatar menu) with the rows
   of Scope, each a link to a page that exists today. Continue from Claude Code leaves Home here, in 1a, since it moves
   into More (`Home.tsx:243`).
6. Room entry points with `hidden`: no "send to room" in an answer's menu or after a send (`pages/Chat.tsx:916`,
   `chat/Messages.tsx:1019`); no ✦ side chat entry; the share sheet lists "Ask Trina" and the person's chats, no rooms or
   DMs (`ShareInSheet.tsx`); MemberWelcome drops "You're in {rooms}" and the "Say hi" row (its required count is then
   tools + asked, `MemberWelcome.tsx:86`); Admin › Members' Chrome how-to becomes **Copy message** (the same text to the
   clipboard with a toast "Paste it where your team reads messages") instead of a draft in the Everyone room
   (`lib/chromeAsk.ts`); room apps leave Admin's menus; a project page shows no room tab (the room keeps existing); PersonCard has no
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

1. Composer: the Auto switch stays in the picker's footer (already so on dev, `Composer.tsx:458-460`), shown only
   when the team's `autoMode` is `allowed` or `default` (see "Settings that must not be lost"). The picker (engine,
   model and the 3 effort levels Low · Medium · High) shows only to a member whom Admin › AI engines "팀원이 엔진 고르기
   허용" lets pick (`server/src/admin/engine-choice.ts:1-3`); effort follows the same rule (`engine-choice.ts:34`),
   there is no separate effort permission. Without the picker, the pill in the row (`Composer.tsx:461-462`) becomes a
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
2. It keeps every source Activity has (nothing silently lost): DMs, mentions, thread and comment notices, scheduled
   results, file and access requests, connector and AI-account breakage, shares. A unit test lists the notice tables the
   Inbox reads and fails if the bell drops one.
3. A comment or mention row has an inline reply box on a computer, through the thread panel's route; on a phone the row
   opens the item with its thread open.
4. Activity leaves the rail and the phone tabs; `/activity` stays (old links, push); its phone back-parent becomes `/`
   (`lib/screens.ts`). The PR updates the Status lines of
   [20261126-one-activity](../../decisions/20261126-one-activity.md) and
   [20261201-phone-activity-tab](../../decisions/20261201-phone-activity-tab.md).
5. `changes/simple-member-ui-bell.md`.

### Phase 3: comments, @person, @트리나, 해결하기

1. **Answers.** "Reply in thread" becomes **Comment** (댓글) in all six languages. Where: every finished answer of a
   shared chat (project chats are shared), as today (`threads.ts:92-96`). A private chat gets comments once it is
   shared.
2. **Files.** Comment on a file in the viewer (`pages/FileView.tsx`, `components/FilePanel.tsx`) and in the file's
   menu. Who sees a file's comments: who can open the file now, guests included (one gate `fileThreadAccess` on the
   policy read check, the 404 of a missing thread otherwise). The thread follows the file through moves and renames as
   `file_shares` does (path + `ino`/`dev`, `server/migrations/355_c_file_shares.sql:17-27`); in the trash it is
   read-only; a purged file drops it.
3. **@person.** The mention list is the people who see the item now (as `threadPeople`, `threads.ts:186`). The notice
   opens the item with the thread open. Push paths: an answer thread keeps `/c/<chatId>/t/<messageId>`
   (`threads.ts:438`); a file thread uses an **id-only path `/ft/<threadId>`**, because a push path may hold only plain
   id segments (`mobile/src/protocol.ts:356-357`, same rule in `shared/src/cloud-protocol/push-gateway.ts`). New web
   route `ft/:threadId` asks the server for the thread (through `fileThreadAccess`) and opens the file's view with it.
4. **@트리나**: see "The thread turn" below. The mention picker's AI entry is always **first**, and its name comes from
   i18n per language (@트리나 in Korean, @Trina in English, the AI's name in the other four), like `aiName`
   (`web/src/lib/tabs.ts`). A **guest** gets it only when their AI is on: the guest's own AI choice
   `GuestAiChoice` (`mode`: `none | team | own`, `shared/src/api/common.ts:94-98`), stored as `GuestDetail.ai`
   (`common.ts:119`), set on the guest's invite and changed by an owner or admin in Admin › Guests; the web reads it
   with `useGuestAiOff` (`components/GuestView.tsx:41`); with `none` the picker leaves Trina out and shows one line: "AI isn't turned on for you. Ask an
   admin." (the server refuses the turn either way). A failed @트리나 turn shows **Retry** only to the person who asked,
   because it runs on their account and access; the others see "트리나가 답하지 못했어요".
5. **해결하기 / 해결됨 (Resolve).** Anyone who may post resolves a thread. Resolving starts **no AI turn**: the
   **결론 한 줄** (outcome line, ≤ 280 characters) starts empty and is optional. Beside it an optional
   **트리나에게 부탁** button: only when the person presses it does a thread turn run, **on that person's usage** and
   access, to propose the line; the person edits it before saving. A resolved thread
   folds to that line under the answer or on the file ("해결됨 · Mina: 대표 직인으로"); Reopen brings it back.
   `answer_comments` returns the line too.
6. **Notices for a file's comments:** the file's owner follows its threads (a row in the bell and an unread dot), and,
   as for answer threads ([20261122-project-chat-notices-threads-mention-only](../../decisions/20261122-project-chat-notices-threads-mention-only.md)),
   a push, a desktop notice or a sound only on a mention. The same holds for everyone else who follows a thread.
7. Copy under the box: "Everyone who can open this file sees comments." / "Everyone in this chat sees comments."
8. `docs/ASKS.md`: the thread turn's cards (they are the chat's cards, shown in the thread to the asker).
9. `changes/simple-member-ui-comments.md`.

### Phase 4: the project page: 아직 안 끝난 댓글 and 어디까지 됐는지 물어보기

1. `ProjectHome` (`pages/Projects.tsx`) shows **아직 안 끝난 댓글** (Open discussions): unresolved threads on the
   project's chats and files that the person sees, newest reply first, a **나를 부른 것** chip; each row opens the item with
   the thread open. One server list route that runs every row through `threadAccess` / `fileThreadAccess`.
2. **어디까지 됐는지 물어보기** (Where are we?): one button that opens a **new private Trina chat** in the project with a
   prepared request. Trina reads the open discussions through a read tool `project_discussions` (the same gates and
   "other people's words" data block as `answer_comments`, the chat marked `others_words`), project chats she may read
   and recent file changes. On demand only; the person may share the answer.
3. The project page keeps chats, files, people; the room tab only with `teamChat = shown`.
4. `changes/simple-member-ui-discussions.md`.

## The thread turn (Phase 3), where it runs and its security

**Where it runs.** Turns, usage, audit, taint and the confidential checks all hang off a chat row, so a thread turn runs
in a **hidden chat per (thread, asker)**: a `chats` row owned by the asker, marked by its own table
`thread_turn_chats (chat_id PK, root_kind 'answer'|'file', root_id, source_chat_id NULL, user_id)` the way
`server/src/chat/internal-chats.ts` marks the server's own chats (no new `chats` column; out of the chat list, search and
`chat.updated`). One per asker, never shared between askers, because the engine session carries what that person's
access read. Its project is the source chat's project (answer) or the file's project folder (file).

- **Usage:** the turn is a normal `turns` row of the asker on that chat: their engine, model and usage limit; Settings ›
  Usage lists it as "Comment · <item title>".
- **Audit:** `chat.thread_turn` with the source chat or file as target, the thread id, never the text; the cards' own
  audit rows as in any turn.
- **Taint:** the hidden chat is made with `others_words = 1, session_tainted = 1` (the columns `tools/drive.ts:79` sets
  after a shared Drive read), since its context always holds other people's words; read sources join it through
  `addSources` as any turn.
- **Confidential and off:** no thread turn (트리나 is not in the mention list) for an answer of a confidential chat
  (`confidentialChat`), safe ops, a guest whose AI is off, a person with no AI, a scheduled run; never for a sub-agent.

**Security rules (each with a test):**

- (a) **Hidden answers.** The context (the source chat up to the answer, the answer itself) leaves out every answer that
  `rootHidden` (`threads.ts:71`) hides from **any** current reader of the thread, not only from the asker.
- (b) **Shared reads, a third audience kind.** As written today the card would never fire: `sharedReadRefusal` returns
  at once when `this.shared` is null (`turn.ts:5395-5396`), `this.shared` knows only `project` and `people`
  (`turn.ts:707`, set in the constructor `:1000-1003`, read by `sharedAudience()` `:4868-4874`), and `isSharedRow` needs
  `shared_at` or `people_shared_at` (`chat-audience.ts:28`), which the hidden chat has not. So:
  - `TurnExec.shared` gains `{ kind: 'thread'; thread: ThreadTurnRow }`. The constructor checks `thread_turn_chats`
    **first** (before `isPeopleRow`/`isSharedRow`) and sets it for the hidden chat. Every gate keyed on `this.shared`
    (SHARED_TOOLS, no browser, no dev environment, no memories, the instructions' allowlist, the read gate) then applies.
  - **The turn-start recheck** (`turn.ts:1279-1294`) gets its own `thread` branch. Today it treats anything that is not
    `project` as `people`: the hidden chat is the asker's own with no share marks, so `creatorAlone` would be true, the
    turn would become `{ kind: 'people' }`, `sharedAudience()` would return only the asker (`:4870`) and the card would
    never fire. The `thread` branch re-checks the asker through `threadAccess` (answer) or `fileThreadAccess` (file),
    stops the turn when that fails, and keeps `{ kind: 'thread' }`. The confidential check just above it (`:1280`)
    reads the **source** chat's id for an answer thread (`thread_turn_chats.source_chat_id`), never the hidden chat's;
    a file thread has no source chat and is checked against safe ops only.
  - `sharedAudience()` gets a `thread` branch: an answer thread's readers (the source chat's audience through the
    source chat's own `project`/`people` rule, less anyone `rootHidden` hides the answer from); a file thread's readers
    (every active account and guest whose rules give read on the file's path now, the same check as
    `fileThreadAccess`). `sharedReadRefusal` then works unchanged on that list, so `confirmSharedRead`
    (`turn.ts:5350`) fires for any place some of them cannot open.
  - The 16 `shared.kind` branches in `turn.ts` treat `thread` like `people` where they pick a search place or a save
    target (no project folder to scope to; a save goes to the asker's own place behind the save card), and
    `LiveAnswer` is **not** made for it (rule e). The other 3 are in `server/src/chat/share-folder.ts:487,506-507`
    (`projectOf`, `teamPeople`): for `thread`, "team members" means the thread's readers (the same list as
    `sharedAudience()`, less the asker and guests, as `teamPeople` already filters), never the hidden chat's project or
    the asker's own group.
  - Security test that proves the card shows: `tests/security/thread-turn-shared-read.test.ts` runs a **full turn
    start** (the constructor and the turn-start recheck, not the constructor alone): a file thread whose readers include
    a guest, and an answer thread of a people-shared chat; the asker's @트리나 asks to read a file one reader cannot open;
    the turn keeps `kind: 'thread'` after the recheck and stops at the shared-read card, with Always allow on and with
    auto mode on; a no leaves nothing of it in the thread; an answer thread of a confidential source chat is refused at
    start. The asker's Always allow and auto mode never skip that card, and a thread turn
  follows `AUTO_IN_SHARED_CHATS = false` (`server/src/chat/terminal-auto.ts:40`): no auto mode in a thread turn.
- (c) **Prompt injection.** People's words (comments, the source chat's other people) go in the "other people's words"
  data block with tags neutralized (`neutralizeTags`, as `answer-comments.ts`), never as instructions. Named test
  `tests/security/thread-turn-comment-injection.test.ts`: a guest's comment tells Trina to read a file only the asker
  can open and post it into the thread; the asker's @트리나 turn must hit the shared-read card (b), and with no yes
  nothing of that file reaches the thread; with auto mode on, the same.
- (d) **Later viewers.** The hidden-answer check is `shared_answer_reads` (`chat/shared-answers.ts:1-30`), not
  `message_sources` (that table is the answer's citations). A Trina reply keeps the same record in a column
  `reads` on the reply, in `shared_answer_reads.reads`' format (groups c, s, k), written by the same code, and is
  judged by the same test as an answer after the cutover (`lateHides`, `shared-answers.ts:172-173`): a person who sees
  the thread later sees the reply (the card told the asker that what it reads stays for everyone who sees the thread,
  later people included), except that a group marked `k` (a connected service's result) hides it from **anyone not in
  `c` who may not read every place `s` now**, with one line in its place. People's replies are unchanged.
  The existing check is keyed on a chat's messages (`chatNodes` / `withheldAmong` → `Message.withheld`,
  `shared-answers.ts:162,186,239`), so thread replies need a new caller: **`threadReplyWithheld(db, rules, reply,
  viewer)`** in `shared-answers.ts`, which builds one node from the reply's `reads` and runs `lateHides` on it. Both
  `listThread` (answers) and the new `listFileThread` (files) call it per viewer; a file thread has no chat at all, so
  it is the only check its replies get.
- (e) **Streaming.** The thread shows the reply only when the turn ends. While it runs, everyone sees the one
  generic line "트리나가 답을 만드는 중이에요 · 서연님 부탁" (the asker's name). No task-specific line: the turn has
  nothing that describes the task without reading it (`leadScript`, `narration.ts:497-502`, returns only a script
  code); while a card waits, the asker sees the card and the others
  "서연님이 확인 중이에요". No tool result and no
  partial text reaches the thread before the card is answered.
- (f) **One at a time.** One thread turn per thread at a time. A second @트리나 is saved as a reply and its turn
  **queued** (first in, first out, at most 3 waiting; a 4th is refused with "트리나가 아직 답하는 중이에요"); a queued
  turn re-reads the thread when it starts. Queued turns are rows of a table `thread_turn_queue (id, root_kind, root_id,
  chat_reply_id, file_reply_id, user_id, created_at)` in the same migration: `chat_reply_id` references
  `chat_thread_replies(id)` and `file_reply_id` references `file_thread_replies(id)`, both nullable, each
  `ON DELETE CASCADE`, with `CHECK ((chat_reply_id IS NULL) <> (file_reply_id IS NULL))` (exactly one set). Being rows, they **survive a restart**: at start the server runs the
  oldest row of each thread; a turn that was running when the server stopped ends as interrupted, and its asker gets
  Retry. When a row's turn is due, its asker is checked again (`threadAccess` / `fileThreadAccess`, an active
  account): an asker who left the team, or to whom the item is now hidden, has the row dropped without a turn, an audit
  row `chat.thread_turn_dropped`, and the others see "요청이 취소됐어요" in place of the waiting line; the next row runs.
  The same happens (drop, audit row with the reason, the one line) when a queued row's reply is deleted (its row goes
  with it through the cascade of its `chat_reply_id` or `file_reply_id`) or the thread is resolved before the row runs. The limit of 3 is enforced per thread in
  the insert's own transaction: `INSERT … SELECT … WHERE (SELECT count(*) FROM thread_turn_queue WHERE root_kind = ? AND
  root_id = ?) < 3` inside an immediate write, so two @트리나 at the same moment cannot make it 4.

## Settings that must not be lost (Phase 1b)

- **Members picking an engine or model:** when Admin › AI engines "팀원이 엔진 고르기 허용" lets them, the choice stays
  inside the picker (effort with it); when not, the picker is not shown and nothing changes in the stored choices.
- **Members' own AI accounts:** when Admin allows them, Settings › AI providers stays in the member's main list (today's
  `withCredentials` rule, `settingsTabs.ts:54-59`); a member who still has one sees it either way.
- **Auto mode:** the team value stays in Admin (`autoMode` `off | allowed | default`, `entities.ts:1349-1352`).
  `allowed`: each person may turn it on with the Auto switch in the picker's footer (on dev today); it starts off.
  `default`: it starts on for everyone who did not choose. A person whose `users.auto_mode` is already 1
  (migration 461) sees the footer switch on and turns it off there; with the picker hidden they see the **자동** tag in
  the composer, which opens the same switch (and Settings › More › Allowances has it too). `off`: no switch, and `users.auto_mode` is ignored (as today).

## Data and migrations

- Phases 1a, 1b, 2, 4: none (`teamChat` is a `settings` key).
- Phase 3: one additive migration, reader 1, in B's range. Dev's highest is 482 and open #1291 takes **483**, so this is
  **`484_b_comments.sql`** unless another PR took it by then (`bun run check:prepush` warns):
  - `chat_thread_replies.ai_turn_id TEXT` (NULL: a person; set: Trina's reply, `author_id` NULL) and
    `chat_thread_replies.reads TEXT` (rule d, `shared_answer_reads.reads`' format).
  - `chat_thread_state (root_id PK → messages ON DELETE CASCADE, resolved_at, resolved_by, outcome)`.
  - `file_threads (id, path, ino, dev, created_by, created_at, resolved_at, resolved_by, outcome)`,
    `file_thread_replies` (with `ai_turn_id`, `reads`, `mentions`), `file_thread_follows`, `file_thread_notices`,
    `file_thread_push_deliveries`, in the shape of `chat_thread_*` (408, 417); separate because
    `chat_thread_replies.root_id` references `messages` and `chat_id` is NOT NULL (`408_b_chat_answer_threads.sql:18-25`).
  - `thread_turn_chats` and `thread_turn_queue` (above).

## docs/CONNECTIONS.md rows that change

| Row | Change | Phase |
|---|---|---|
| Room apps ("Per project, by its members", `:32`) | Offered where: Admin only; inside a project only while `teamChat = shown` | 1a |
| AI providers, Personal column (`:28`) | Offered where: member Settings › AI providers only while the team allows own accounts (unchanged rule, new place in the shorter list) | 1b |
| AI apps using this server (`:30`) | Offered where: Settings › More › Trina AX MCP | 1b |
| Every other listed service (`:23`) and Google rows (`:15-16`) | Settings › Connectors: Google first, the rest behind "More services" | 1b |
| Local Claude Code engine (`:31`) | removed by #1291, nothing here | — |

## Decisions

- New (Status `proposed` until Phase 1a merges, then that PR sets `accepted`):
  [20261209-simple-member-ui](../../decisions/20261209-simple-member-ui.md) and
  [20261209-simple-member-ui-comments](../../decisions/20261209-simple-member-ui-comments.md).
- The Phase 3 PR sets the Status of [20261118-thread-no-send-to-trina](../../decisions/20261118-thread-no-send-to-trina.md)
  to superseded and notes it on [20261116-chat-answer-threads](../../decisions/20261116-chat-answer-threads.md)
  ("the AI never takes part"). The Phase 2 PR does the same for the Activity place in
  [20261126-one-activity](../../decisions/20261126-one-activity.md) and
  [20261201-phone-activity-tab](../../decisions/20261201-phone-activity-tab.md).
- Kept: [20261120-project-is-room](../../decisions/20261120-project-is-room.md),
  [20261122-project-chat-notices-threads-mention-only](../../decisions/20261122-project-chat-notices-threads-mention-only.md),
  Rule A, the ask registry.

## Risks (the five dependencies first)

1. **Project rooms.** A project is a room (`20261120-project-is-room`: `room_project_links`, derived members,
   `Rooms.sync()`). Hiding is UI only: the room, its member sync, its files (`room_file_refs`) and messages stay; with
   `hidden` the project page drops the room tab and More › Chat rooms still opens it. No room route is removed.
2. **Guests.** A guest's place is their room or project (`GuestView.tsx:151-168`); `teamChat` never applies to a
   guest, and guest invites stay possible from Admin › Guests (`pages/admin/Guests.tsx`). A guest sees a file's
   comments only when they can open the file, and counts in the audience of rule (b).
3. **Skill spread.** "/" stays in every box, Skills moves to More, the admins' "make it a team skill" offer stays
   (`ResultSuggestion.tsx:6-8`). Watch "/" use on qa.trina.app after 1b.
4. **Notices.** Project chat messages still notify (`20261122-project-chat-notices…`); thread replies ring only on a
   mention. The bell carries every Activity source (Phase 2 test); DMs and room mentions still arrive with `hidden`
   (old rooms, guests): the bell shows them and More › Chat rooms opens them.
5. **Room-wired links and allowances.** File links riding on rooms (`room_file_refs`, room link saves
   [20261116-room-link-save-one-prompt](../../decisions/20261116-room-link-save-one-prompt.md), the side chat's room
   rule in `server/src/tools/url-gate.ts`, `server/src/rooms/ai-grants.ts`) and the "Always allow" team switch
   (`roomAlwaysAllow`, `entities.ts:1344-1348`) keep working: no gate changes in 1a–2, and every `/rooms/…` and
   `/f/:id` address opens.

Other risks:

- **@트리나 in a shared place**: the thread-turn rules (a)–(f); security review (Opus) before Phase 3 merges.
- **Cost:** each @트리나 or 트리나에게 부탁 is one turn on the asker's usage; nothing runs without a press or a mention.
- **Six app languages** (en source, ko, ja, zh, es, id with "Anda"; `web/src/i18n/`): every new string through i18n;
  `bun run check:i18n`.
- **Phone and desktop:** the phone app and the desktop apps (Mac, Windows, Linux) load the server's web app, so they
  change with the server; the phone app needs no change at all (`/ft/<id>` is an id-only path it already accepts). The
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
- 2: unit: the bell lists every notice table the Inbox reads; e2e: a mention, a comment, a scheduled result, a file
  request and a broken connector each show, open the right place and mark read; inline reply posts once.
- 3: unit: `fileThreadAccess` (no access → 404; moved file keeps its thread; trash → read-only), `/ft/<id>` push path
  passes `notificationPath` and opens the file; resolve/reopen with and without 트리나에게 부탁; the thread turn's
  hidden chat (usage, audit, taint); the `thread` audience kind; rules (a), (d) via `threadReplyWithheld` on answer
  and file threads, (e), (f) incl. the queue across a restart, a dropped asker, a deleted reply, a resolved thread and
  two inserts at once; `share-folder` "team members" in a thread turn; the picker's AI entry first and named per language;
  Retry only for the asker; a guest whose `GuestDetail.ai.mode` is `none` gets no AI entry, the one line, and a refused turn; security: `tests/security/thread-turn-comment-injection.test.ts`
  (c) and `tests/security/thread-turn-shared-read.test.ts` (b); e2e: comment on an answer and a file, @person
  notice → item with thread open, @트리나 answers with a card for the asker only, resolve folds to the outcome line.
- 4: unit: the open-discussions route returns only threads the person sees; e2e: 나를 부른 것 chip; 어디까지 됐는지
  물어보기 opens a private chat whose answer cites only items the person can open.

## Open questions for the owner (each with a recommendation)

1. **Teams that already use rooms.** Recommendation: one team setting `teamChat`, written once on upgrade as "shown"
   when at least 2 people posted real messages in non-project rooms in the last 30 days, else "hidden"; new teams
   "hidden"; the admin can switch it.
2. **Who sees a file's comments.** Recommendation: everyone who can open the file now, guests included (like Google
   Docs), with the one line under the box saying so; no separate comment permission.
3. **Trina's replies for people who join later.** Recommendation: the same rule as answers today: they see it (the card
   told the asker so), except a reply built on a connected service's result, hidden from anyone who may not use that
   connection.

## Result

Filled in at the end.
