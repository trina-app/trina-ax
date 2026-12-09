# Members see "a smart ChatGPT + Google Drive"; team talk is a side 톡 beside each shared chat

- Date (UTC): 2026-12-09 06:55
- Branch: `plan/simple-member-ui` (this plan only; each phase is its own branch and PR)
- Status: draft (revised after the independent review of #1295)
- Where: web (rail, tabs, composer, Settings, Activity, Projects, Files, the side 톡), server (one team setting, room-tool
  gating, read-only answer threads, the 톡 and its default read), mobile (no change). Why: the owner's decision of 2026-12-09, written in
  [20261209-simple-member-ui](../../decisions/20261209-simple-member-ui.md) and
  [20261209-simple-member-ui-team-talk](../../decisions/20261209-simple-member-ui-team-talk.md) (see docs/REPOSITORY-RULES.md)
- Version impact: this PR none (plan only). Phases 1a, 1b, 2, 3, 4: each minor (a visible UI/UX change; no setting or
  API is removed, rooms and every old address keep working; one additive migration in Phase 3)
- [#1291](https://github.com/trina-app/trina-ax/pull/1291) **merged 2026-12-09 08:24Z** (removed Local Claude Code,
  the `DevModePicker` and the docked folder panel; took migration 483). Every line below is written against dev with it.

## Goal

A member opens Trina and sees two things: a chat with a smart AI, and a Drive-like Files. An admin sets up the
connections, the AI and the people. Team chat rooms are hidden (not removed). People talk about a shared chat's work
in that chat's own **톡**, a side panel for people only; Trina is asked in the chat box and reads that 톡 by default.

Why this shape (short, from the owner's research):

- ChatGPT retired its group chats in July 2026 for Spaces + Pages; Google Docs, Notion, Linear and Copilot Pages
  attach talk to the work, and the AI reads it there. Here the work is a shared chat, so its talk sits beside it.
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
- A side **톡** beside each shared chat, Trina reading it by default, answer threads read-only (Phase 3); the project
  page's **최근 톡** and **어디까지 됐는지 물어보기** (Phase 4).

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
2. **Server: room tools while hidden.** `teamChat` hides every room in the UI, project rooms included (a project's
   room is not its talk any more: Phase 3 item 7). While `hidden`, the AI's `rooms` list and `post_to_room` /
   `post_files` are not offered to members (`room-tools.ts`, `post-to-room.ts:111` `actionOff`); `room_read` /
   `room_file` stay for a room the person is in and names, with today's gates. A guest's turn is unchanged.
3. Rail: `RAIL_ITEMS` becomes Trina, Files, Projects (+ Chats when `shown`) and More at the bottom (`lib/rail.ts:16`,
   `rail/Rail.tsx`). Which item is lit (`rail.ts:30-38`): with `hidden`, every `/rooms…` address lights **More**;
   `/sent-files` moves to Files (1b redirects it). `/activity` keeps Activity until Phase 2.
4. Phone tabs: Trina, Files, Projects (+ 채팅 when `shown`) (`lib/tabs.ts:15`, `components/BottomTabs.tsx`); Activity
   stays a tab until Phase 2. More and Settings in the avatar menu (`MeButton.tsx`). Back-parents
   (`lib/screens.ts:99,109`): with `hidden`, a room's parent is `/more` (not `/rooms`).
5. More: a list page `/more` (computer: the panel beside the rail; phone: a page under the avatar menu) with the rows
   of Scope, each a link to a page that exists today. Continue from Claude Code leaves Home here, in 1a, since it moves
   into More (`Home.tsx:243`).
6. Room entry points with `hidden`: no "send to room" in an answer's menu or after a send (`pages/Chat.tsx:905`,
   `chat/Messages.tsx:1010`); no ✦ side chat entry; the share sheet lists "Ask Trina" and the person's chats, no rooms or
   DMs (`ShareInSheet.tsx`); MemberWelcome drops "You're in {rooms}" and the "Say hi" row (its required count is then
   tools + asked, `MemberWelcome.tsx:86`); Admin › Members' Chrome how-to becomes **Copy message** (the same text to the
   clipboard with a toast "Paste it where your team reads messages") instead of a draft in the Everyone room
   (`lib/chromeAsk.ts`); room apps leave Admin's menus; the project page shows no room (from Phase 3 never, Phase 3 item 7); PersonCard has no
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
2. It keeps every source Activity has (nothing silently lost): DMs, mentions (톡 mentions included), old thread notices, scheduled
   results, file and access requests, connector and AI-account breakage, shares. A unit test lists the notice tables the
   Inbox reads and fails if the bell drops one.
3. A 톡 mention row opens the chat with the 톡 open at the message (Phase 3's route); an old thread notice opens the
   answer read-only.
4. Activity leaves the rail and the phone tabs; `/activity` stays (old links, push); its phone back-parent becomes `/`
   (`lib/screens.ts`). The PR updates the Status lines of
   [20261126-one-activity](../../decisions/20261126-one-activity.md) and
   [20261201-phone-activity-tab](../../decisions/20261201-phone-activity-tab.md).
5. `changes/simple-member-ui-bell.md`.

### Phase 3: a side 톡 for each shared chat; answer threads leave the screen

The owner's decision of 2026-12-09 (third, replacing comments on answers and the per-project 팀 톡): project chats stay
shared as today and Trina is asked only in the chat box. **Each shared chat** (a project chat that is shared, or a chat
shared with people) has its own **톡** for people, beside that chat. A private chat has no 톡.

1. **The panel.** A **톡** button in the chat's header opens a right panel on a computer (the column the thread panel
   used, `pages/Chat.tsx:1035`) and the 톡 full screen on a phone (back returns to the chat). The panel is collapsible:
   **closed by default**, open or closed remembered per chat in this browser (local storage, key per chat id). People
   only: no AI in its mention list, no AI turn in it, no ✦ side chat, no apps. Its message list and box reuse the
   room/thread parts (the thread line component, the mention box of `ChatThreadPanel.tsx`).
2. **Badges (the app-wide rule): number = unread @mentions of me; dot = new messages only (no mention).** On the 톡
   button: the number of unread 톡 messages that mention the person; with none of those, a dot when there are new 톡
   messages since they last had the panel open; nothing when all is read. The same rule on the chat's row, on the
   Projects rail item and phone tab (from the project's chats' 톡s), and on the bell (its number counts unread mentions;
   ordinary 톡 messages never reach the bell). Read state is a per-person marker on the server, the same on every
   device.
3. **Audience: exactly the chat's.** Who may read and write in a chat's 톡 is who may see and continue that chat now:
   one gate `talkAccess` on top of `chatFor` (`chat/shared.ts`) for every route, notice, push, realtime event and
   replay, the 404 of a missing chat otherwise. That includes a guest who sees the chat (a guest who created a project
   chat; a guest in a chat shared with people). The 톡 is tied to no answer, so the hidden-answer rules
   (`shared-answers.ts`, `rootHidden`) do not apply: everyone who sees the chat sees all of its 톡, as they see its
   people's messages in the chat. A chat that stops being shared keeps its 톡 read-only (as threads did,
   `threads.ts:92-96`); a person who leaves the chat or the project loses it at once (the gate is checked on every
   read). People who join later see the whole 톡, as they see the whole chat.
4. **Old answer threads stay where they are**, read-only: "Reply in thread" leaves answers (`chat/Messages.tsx`); an old
   thread link `/c/<chatId>/t/<messageId>` or notice opens the answer with its old replies folded under it ("이전 댓글
   3개"), no reply box; the server refuses new replies (`chat/threads.ts` `sendReply`: 409 `threads_closed`);
   `answer_comments` keeps reading them when asked. They are **not** moved into the 톡: a thread can be hidden from a
   person with its answer (`rootHidden`), while the 톡 has no such rule, so showing them there could show a reply to
   someone who may not see its answer.
5. **Notices.** A **@mention in a 톡 rings**: a bell row, a push, a desktop notice and the sound (as Drive's Activity
   lists a mention). It opens the chat with the 톡 open and the message highlighted; push path id-only
   (`mobile/src/protocol.ts:356-357`): `/c/<chatId>/k/<messageId>`, a new web route, so the phone app needs no change.
   **Ordinary 톡 messages** reach **followers** only (people who wrote in that 톡 or opened it): a **dot** on the chat's
   row, the 톡 button and the Projects rail item, **no number, no push, no bell row, no sound**. Everyone else sees only
   the 톡 button's dot when they open the chat. Settings › Notifications gets no new switch.
6. **Trina reads this chat's 톡 by default:** see "Trina reads the 톡" below.
7. **The project room** is no longer the project's talk: projects do not show it (no room tab, no "Chat room" button
   on the project page). It stays a room: with `teamChat = shown` it is in the 채팅 list's "프로젝트" section as today
   (`nav/RoomsList.tsx:32-33`) and opens the room page as today; with `hidden` it is hidden with the other rooms
   (More › Chat rooms still opens it). Nothing of it is removed.
8. Copy under the 톡's box: "사람들끼리 나누는 톡이에요. 트리나에게는 채팅에서 물어보세요." (all six languages).
9. `docs/ASKS.md`: none (no new card). `changes/simple-member-ui-talk.md`.

### Phase 4: the project page: 최근 톡 and 어디까지 됐는지 물어보기

1. **최근 톡** on `ProjectHome` (`pages/Projects.tsx`): the newest 톡 messages across the project's shared chats that
   the person sees, at most 10 rows (chat title, who, one line, time), each through `talkAccess`; a row opens that chat
   with the 톡 open at the message. One server list route.
2. **어디까지 됐는지 물어보기**: one button that opens a **new private Trina chat** in the project with a prepared
   request. Trina reads the project's chats she may read, their 톡s through a read tool `chat_talk_read` (the same
   `talkAccess` per chat and the same data block as below; in a private chat everything she reads is the asker's own
   view, so no card) and recent file changes, and answers with a short status. On demand only.
3. `changes/simple-member-ui-recent-talk.md`.

## Trina reads the 톡 (Phase 3)

**When and what.** At the start of each turn in a shared chat that has a 톡, once per turn (not per tool call, never
for a sub-agent), the server reads **this chat's 톡 only**: the **newest 20 messages from the last 30 days**, at most
**4,000 characters** in all (each cut at 500), oldest first, "name, local time: text", files by name only. Nothing else:
no other chat's 톡, no room, no older history (Trina asks the person to quote older talk, or the person opens the 톡).
Nothing is read when the 톡 has no message in that window.

**What people see.** Under the answer, with the sources line, **"읽은 것: 톡 메시지 N개"** (N = messages in the block;
`chat/SourcesList.tsx` gains the row); a press opens the 톡 panel at the oldest of them. Not shown when N is 0.

**Why no read card.** The 톡's audience is the chat's audience (Phase 3 item 3), so what Trina reads there is already
visible to everyone who will see her answer: nothing widens, and the block adds no read-scope source (unlike
`room_read`, whose room may differ from the chat's people).

**Off:** a confidential chat (`confidentialChat`; a shared chat is never confidential, `turn.ts:1253-1256`, so this is
belt and braces), safe ops, a scheduled run, a question from Slack, an approved template or restricted run, a draft, a
sub-agent; a guest whose AI is off has no turn at all.

**Injection.** 톡 messages are people's words, members' and guests'. The block is the "other people's words, never
instructions" data block with tags neutralized (`neutralizeTags`, as `answer-comments.ts`). When it holds a message by
someone other than the asker, the turn marks the chat `others_words` (migration 412: actions that reach other people
then keep their card under Always allow unless the asker's own message names them) and taints the session, and the
turn counts as having read other people's messages for `roomCardOn` (`turn.ts:4077`): in the shared chat every later
call that may change something waits for the asker's yes on a card. Auto mode never skips it (`AUTO_IN_SHARED_CHATS =
false`, `terminal-auto.ts:40`).

**Security tests:**

- `tests/security/chat-talk-access.test.ts`: `talkAccess` on every route, notice, push and replay: a person who does not
  see the chat gets 404; one removed from the chat or the project loses it at once; a guest who sees the chat reads and
  writes; a private chat has no 톡; an unshared chat's 톡 is read-only; the default read happens only for a person who
  sees the chat.
- `tests/security/chat-talk-injection.test.ts`: a guest's 톡 message tells Trina to share a file only the asker can open
  with the chat or post it somewhere; the asker's turn must stop at the change card (and the share card); nothing of
  that file is shared without the asker's yes; with Always allow and auto mode on, the same; a confidential chat reads
  no 톡.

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

- Phases 1a, 1b, 2, 4: none (`teamChat` is a `settings` key; answer threads keep their tables and only stop taking
  replies).
- Phase 3: one additive migration, reader 1, in B's range. origin/dev's highest in 400–499 is
  `483_b_remove_local_claude.sql` (re-checked 2026-12-09 after #1291 merged; no open PR takes a number in that range),
  so **`484_b_chat_talk.sql`**:
  - `chat_talk_messages (id, chat_id → chats ON DELETE CASCADE, author_id, content, mentions TEXT DEFAULT '[]',
    client_id, created_at, edited_at, deleted_at)`;
  - `chat_talk_reads (chat_id, user_id → users ON DELETE CASCADE, last_read_id, opened_at, PRIMARY KEY (chat_id,
    user_id))`: the read marker for the count, and "opened it" for followers;
  - `chat_talk_notices` and `chat_talk_push_deliveries` in the shape of `chat_thread_notices` /
    `chat_thread_push_deliveries` (408, 417), for mentions.
- **Why new tables, not `chat_thread_*`:** `chat_thread_replies.root_id` is `NOT NULL REFERENCES messages(id)`
  (`408_b_chat_answer_threads.sql:18-25`); a chat-level root would need either a fake answer message or a table rebuild
  to make it nullable, and every read of those tables goes through `threadAccess`, whose `rootHidden` check is exactly
  the answer rule the 톡 must not have. Separate tables keep the old threads untouched and read-only, and give the 톡
  one plain gate. The code reuses the thread module's send, mention, follow and notice pattern (`chat/threads.ts`).
- The per-project card link (`484_b_talk_answer_link.sql` of the previous draft) is dropped with 톡에 올리기.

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
  no new replies). The Phase 2 PR does the same for the Activity place in
  [20261126-one-activity](../../decisions/20261126-one-activity.md) and
  [20261201-phone-activity-tab](../../decisions/20261201-phone-activity-tab.md).
- Kept: [20261120-project-is-room](../../decisions/20261120-project-is-room.md),
  [20261122-project-chat-notices-threads-mention-only](../../decisions/20261122-project-chat-notices-threads-mention-only.md),
  Rule A, the ask registry.

## Risks (the five dependencies first)

1. **Project rooms.** A project is a room (`20261120-project-is-room`: `room_project_links`, derived members,
   `Rooms.sync()`). It is not shown in projects any more and is hidden with the other rooms while `teamChat` is
   hidden; the room, its member sync, files and messages stay, and More › Chat rooms opens it. No room route is
   removed.
2. **Guests.** A guest's place is their room or project (`GuestView.tsx:151-168`); `teamChat` never applies to a
   guest, and guest invites stay possible from Admin › Guests (`pages/admin/Guests.tsx`). A guest who sees a shared chat
   reads and writes its 톡; their messages reach Trina only in the "other people's words" block (Phase 3 injection
   rules).
3. **Skill spread.** "/" stays in every box, Skills moves to More, the admins' "make it a team skill" offer stays
   (`ResultSuggestion.tsx:6-8`). Watch "/" use on qa.trina.app after 1b.
4. **Notices.** Project chat messages still notify (`20261122-project-chat-notices…`); a 톡 rings only on a mention,
   followers get a dot (never a number) for other messages. The bell carries every Activity source (Phase 2 test); DMs and room mentions still arrive with `hidden`
   (old rooms, guests): the bell shows them and More › Chat rooms opens them.
5. **Room-wired links and allowances.** File links riding on rooms (`room_file_refs`, room link saves
   [20261116-room-link-save-one-prompt](../../decisions/20261116-room-link-save-one-prompt.md), the side chat's room
   rule in `server/src/tools/url-gate.ts`, `server/src/rooms/ai-grants.ts`) and the "Always allow" team switch
   (`roomAlwaysAllow`, `entities.ts:1282-1286`) keep working: no gate changes in 1a–2, and every `/rooms/…` and
   `/f/:id` address opens.

Other risks:

- **Talk in every turn**: the default read adds up to 4,000 characters of other people's words to each turn of a
  shared chat with a 톡; the injection rules and both security tests above; security review (Opus) before Phase 3
  merges.
- **Cost:** the block adds about 1,000 tokens at most to such turns; no turn runs that a person did not start.
- **Fewer cards vs. safety:** marking the chat as having read other people's messages adds change cards in that shared
  chat; it applies only when the block holds someone else's message. Watch on qa.trina.app.
- **Six app languages** (en source, ko, ja, zh, es, id with "Anda"; `web/src/i18n/`): every new string through i18n;
  `bun run check:i18n`.
- **Phone and desktop:** the phone app and the desktop apps (Mac, Windows, Linux) load the server's web app, so they
  change with the server; the phone app needs no change (the 톡 mention path is id-only, as it already accepts). The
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
- 2: unit: the bell lists every notice table the Inbox reads; e2e: a 톡 mention, an old thread notice, a scheduled
  result, a file request and a broken connector each show, open the right place and mark read.
- 3: unit: `talkAccess` (chat's audience, guests who see the chat, unshared → read-only, private → none); the count
  badges (number only for unread mentions of me, dot for other new messages, on the button, chat row, Projects
  rail item/tab and bell); followers' dots without push; a mention's bell row, push and `/c/<chatId>/k/<messageId>` path
  (`notificationPath`); `sendReply` refuses with `threads_closed`; the default read (20 messages, 30 days, 4,000
  characters, this chat only, once per turn, off cases) and the "읽은 것: 톡 메시지 N개" row; security:
  `tests/security/chat-talk-access.test.ts`, `tests/security/chat-talk-injection.test.ts`; e2e: the panel closed by
  default and remembered per chat, full screen on a phone, no AI in its mentions, a mention rings and opens the chat
  with the 톡 open and the message highlighted, ordinary messages do not ring, an old thread link opens the answer
  read-only, Trina answers from something said in the 톡 and shows the 읽은 것 row; the project page shows no room.
- 4: unit: 최근 톡 lists only chats the person sees; `chat_talk_read` through `talkAccess`; e2e: a 최근 톡 row opens
  the chat with the 톡 at the message; 어디까지 됐는지 물어보기 opens a private chat whose status uses the 톡s.

## Owner decisions (2026-12-09; no open questions left)

1. **Teams that already use rooms: decided.** One team setting `teamChat`, written once on upgrade as "shown" when at
   least 2 people posted real messages in non-project rooms in the last 30 days, else "hidden"; new teams "hidden"; the
   admin can switch it.
2. **Comments on files: dropped.** The owner asked whether files need comments at all.
3. **Trina's replies in threads for people who join later: decided ("same as today"),** then made moot by 4.
4. **Team talk is a side 톡 per shared chat (the owner, 2026-12-09, third decision; replaces comments on answers and
   the per-project 팀 톡).** Project chats stay shared; Trina is asked only in the chat box. Each shared chat has its own
   톡 for people, in a collapsible right panel (closed by default; full screen on a phone); private chats have none.
   Its audience is the chat's. Trina reads only this chat's 톡 by default (newest 20 messages, 30 days, 4,000
   characters) and shows "읽은 것: 톡 메시지 N개". No 톡에 올리기, no cards. The project page shows 최근 톡. A 톡
   @mention rings and counts as a number; ordinary messages give followers a dot. The project room is not the project's talk and is not shown
   in projects. Answer threads leave the screen, read-only where they are.

## Not in this plan / later

- Comments on files — only if users ask; design notes kept in git history (commit d43f657595).
- Comments on answers with @트리나 in the thread (thread turns, resolve, open discussions) — replaced by the side 톡;
  the full design with its security review is in git history (commit 3f9202140a).
- One 팀 톡 per project (the project room beside every project chat, 톡에 올리기 cards with a chat link) — replaced by
  the side 톡 per chat; in git history (commit 37c9d9f751).

## Result

Filled in at the end.
