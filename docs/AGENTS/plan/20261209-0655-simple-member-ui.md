# Members see "a smart ChatGPT + Google Drive"; a shared chat is a group chat with Trina in it

- Date (UTC): 2026-12-09 06:55
- Branch: `plan/simple-member-ui` (this plan only; each phase is its own branch and PR)
- Status: in progress (Phase 1a merged as #1303; this revision, 2026-12-10, replaces Phases 3–4 with the owner's
  shared-chat model)
- Where: web (rail, tabs, composer, Settings, Activity, Projects, Files, the shared chat), server (one team setting,
  room-tool gating, people messages, replies, mentions, chat notice levels, read-only answer threads), mobile (no
  change). Why: the owner's decision of 2026-12-09, written in
  [20261209-simple-member-ui](../../decisions/20261209-simple-member-ui.md) and
  [20261210-shared-chat-group-chat](../../decisions/20261210-shared-chat-group-chat.md),
  [20261210-main-box-mentions](../../decisions/20261210-main-box-mentions.md) and
  [20261209-simple-member-ui-slack](../../decisions/20261209-simple-member-ui-slack.md) (see docs/REPOSITORY-RULES.md)
- Version impact: this PR none (plan only). Phases 1a, 1b, 2, 3, 4 and each Phase 5 item: minor (a visible UI/UX
  change or a new Slack feature; no setting or API is removed, rooms and every old address keep working; additive
  migrations only, in Phases 3 and 5)
- [#1291](https://github.com/trina-app/trina-ax/pull/1291) **merged 2026-12-09 08:24Z** (removed Local Claude Code,
  the `DevModePicker` and the docked folder panel; took migration 483). Every line below is written against dev with it.

## Goal

A member opens Trina and sees two things: a chat with a smart AI, and a Drive-like Files. An admin sets up the
connections, the AI and the people. Team chat rooms are hidden (not removed). **One chat is one piece of work**: a
shared chat is a group chat with Trina in it, where people talk to each other and ask Trina in the same place, and she
reads what they wrote.

Why this shape (short, from the owner's research):

- ChatGPT retired its group chats in July 2026 for Spaces + Pages; Google Docs, Notion, Linear and Copilot Pages
  attach talk to the work, and the AI reads it there. Here the work is a shared chat, so its talk is in it.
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
  Home already shows one lead card at a time (`Home.tsx:202`).

## Scope

In:

- **Keep for members:** Trina chats (new, pinned, history, ⌘K, attach, mic, "/" skills, share, the artifact panel; the
  engine/model/effort picker only as far as the admin allows), Files (My files, Recent, Shared with me, Team folders,
  Trash; project folders inside Team folders), Projects (Phase 4), Settings: Profile, Security, Notifications,
  Connectors (Google first, the rest behind "More services"), Memory, Usage, Apps, About; AI providers while the admin
  allows members' own accounts (as today).
- **One "More" place** (computer: a rail item at the bottom; phone: a row in the avatar menu) holds: Chat rooms and DMs
  (only while rooms are hidden), 예약 작업 (Scheduled), 스킬 (Skills; "/" stays in the box) and, on the desktop app,
  (Continue from Claude Code, once listed here, was removed from the app: [20261209-remove-claude-code-sessions](../../decisions/20261209-remove-claude-code-sessions.md)). **With rooms shown**, the 대화방 rail item and phone tab cover both rooms and DMs, and More
  holds only 예약 작업 and 스킬.
  Settings keeps Export, Allowances, Browser and AI apps (Trina AX MCP) in a folded **고급** group at the end of its list.
- **Hidden with rooms:** every room entry point listed above (Phase 1a).
- **Moved to Admin:** the team's Ask/Auto default (already there; members keep only the switch the admin allows), AI
  providers for the team, dev env sites, guest invites, room apps.
- **Removed from the screen (server and old addresses kept):** Away/status and presence dots, history sections and
  filters, the "every week?" suggestion, the Sent files page (its address opens My files), ⌘K's Scheduled and MCP tabs,
  (Continue from Claude Code: removed from the app, see above).
- **Activity becomes 알림** in the same place: the rail slot on a computer, the same bottom tab on a phone (Phase 2).
- **Shared chats as group chats with Trina** (Phase 3): people messages, "✦ 트리나에게 / 사람들에게", replies, @person,
  room notice levels, answer threads read-only, the 작업 카드, 새 채팅으로; the project page's **프로젝트 대화** block,
  its chats and **어디까지 됐는지 물어보기** (Phase 4).
- **Slack-first** (Phase 5): 알림 by Slack DM, 슬랙에 보내기 cards, card buttons in Slack, a project's Slack channel,
  Slack files as context; listing readiness first.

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
   - `shown` when **at least 2 different active members** (not guests, not disabled accounts) posted real messages in
     the last 30 days in rooms that are **not project rooms** (group, channel and DM rooms: `rooms` without a
     `room_project_links` row of mode `room`); real = a person's own
     message (`room_messages` with an author who is a person), **not** a welcome "Say hi" post, a system post, an app's
     post or the AI's;
   - else `hidden`; a new team starts `hidden`. It is stored at once, so it never flips by itself.
   - **A team with Slack connected** (`slack_config` enabled with a workspace) defaults to `hidden` whatever its rooms
     show: its people talk in Slack (Slack-first, Phase 5).
   - The count leaves project rooms out on purpose: **project rooms stay visible from their project either way**
     (프로젝트 대화, Phase 4 item 1); `teamChat` decides only general rooms and DMs.
2. **Server: rooms while hidden.** `teamChat = hidden` hides **general rooms and DMs** (group, channel and DM rooms
   without a `room_project_links` row). **Project rooms are not hidden**: each is reached from its project as
   프로젝트 대화 (Phase 4 item 1). While `hidden`, the AI's `rooms` list shows only the person's project rooms, and
   `post_to_room` / `post_files` refuse a general room or DM (`room-tools.ts`, `post-to-room.ts:111` `actionOff`); into a
   project room they work as today, behind their card. `room_read` / `room_file` stay for any room the person is in and
   names, with today's gates. A guest's turn is unchanged.
3. Rail: `RAIL_ITEMS` becomes Trina, Files, Projects (+ Chats when `shown`) and More at the bottom (`lib/rail.ts:16`,
   `rail/Rail.tsx`). Which item is lit (`rail.ts:30-38`): with `hidden`, a general room's or DM's `/rooms…` address
   lights **More**, a project room's lights **Projects**;
   `/sent-files` moves to Files (1b redirects it). `/activity` keeps Activity until Phase 2.
4. Phone tabs: Trina, Files, Projects (+ 대화방 when `shown`) (`lib/tabs.ts:15`, `components/BottomTabs.tsx`); Activity
   stays a tab until Phase 2. More and Settings in the avatar menu (`MeButton.tsx`). Back-parents
   (`lib/screens.ts:99,109`): with `hidden`, a general room's parent is `/more` (not `/rooms`); a project room's parent
   is its project, either way.
5. More: a list page `/more` (computer: the panel beside the rail; phone: a page under the avatar menu) with the rows
   of Scope, each a link to a page that exists today.
6. Room entry points with `hidden`, **scoped to general rooms and DMs only** (project rooms keep every entry point,
   the same split as `post_to_room` in step 2): "send to room" in an answer's menu and after a send
   (`pages/Chat.tsx:905`, `chat/Messages.tsx:1010`) lists only the person's project rooms (gone when they have none); no
   ✦ side chat entry for a general room; the share sheet lists "Ask Trina", the person's chats and their project rooms,
   no general rooms or DMs (`ShareInSheet.tsx`); MemberWelcome drops "You're in {rooms}" and the "Say hi" row (its required count is then
   tools + asked, `MemberWelcome.tsx:86`); Admin › Members' Chrome how-to becomes **Copy message** (the same text to the
   clipboard with a toast "Paste it where your team reads messages") instead of a draft in the Everyone room
   (`lib/chromeAsk.ts`); general rooms' apps leave Admin's menus; the project page keeps its room (프로젝트 대화); PersonCard has no
   Message action (`PersonCard.tsx:122`; an existing DM still opens from More › Chat rooms); ⌘K's rooms type searches
   **project rooms and their messages only** (general rooms, DMs and their messages are left out); its people rows open
   the person's card instead of the new-DM picker (`SearchDialog.tsx:108-112,122-123`); its Scheduled tab goes
   (Scheduled is in More).
7. Old addresses keep their routes (`App.tsx:445-455`): `/rooms`, `/rooms/:id`, its threads, `/activity`, `/f/:id`.
7b. **The 대화방 list while `teamChat = shown`** (the owner, 2026-12-09; as Slack and Google Chat order it): a
   **"프로젝트"** section first, listing the person's project rooms (each is that project's 프로젝트 대화), then the
   general 대화방 (channels and group rooms), then DMs. Opening a project room there opens the same view as the
   project page's 프로젝트 대화 (`/rooms/:id`, lit as Projects): **one place**, never a second copy. Shared Trina chats
   (Phase 3) never appear in this list. With `hidden`, nothing changes (the rail has no 대화방; project rooms are
   reached from their project). Today's list already has the section (`nav/RoomsList.tsx:27-33`, `isProjectRoom`) but
   second: `ROOM_SECTIONS = ['team', 'project', 'dm']`. **What 1a (#1303) must change:** #1303 does not touch
   `RoomsList.tsx` and does not hide that section when rooms are shown (checked on its head 1036e95017), so the only
   change is the order, `ROOM_SECTIONS = ['project', 'team', 'dm']` (`RoomsList.tsx:27`, and its comment at `:23`),
   with the section title "프로젝트" (`rooms.section.project`), the phone's 대화방 tab (the same list) following, and a
   unit test for the order.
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
   About, and AI providers under today's rule (`withCredentials`). Folded **고급**: Export, Allowances, Browser, AI apps
   (Trina AX MCP). Dev env sites leave members' Settings (Admin › `DevEnvTeam.tsx`). Connectors: Google first, the
   rest behind "More services".
3. Remove from the screen: Away in `AccountMenu.tsx` and the presence dots (`Presence.tsx` callers); `HistorySections`
   and the history filter (`panels/TrinaList.tsx:146`, `phone/TrinaDrawer.tsx:139`, `nav/HistoryList.tsx:311`: a flat
   pinned + by-date list); `/sent-files` → redirect to `/files`; `SEARCH_TABS` without `mcp` (AI apps are in Settings › 고급, also 1b).
4. **Server:** `server/src/onboarding/suggestions.ts` stops picking the "every week at this time?" suggestion; its
   branch in `ResultSuggestion.tsx` goes. The "make it a team skill" offer for admins stays.
5. Files: project folders inside Team folders (`panels/FilesPanel.tsx:39,168`, `pages/Files.tsx`). This changes only
   where project folders are listed in the Files panel; the list/grid view of #1292 (merged; **the list stays the default**, per that PR, the
   choice kept per place, a project's folder shown with the project mark) works the same in Team folders and inside a
   project folder, and nothing in this plan changes the grid.
6. Docs: `docs/CONNECTIONS.md` rows below. `changes/simple-member-ui-screens.md`.

### Phase 2: 알림 where 활동 is (built: #1319)

As built in #1319 (its plan `docs/AGENTS/plan/20261209-1743-simple-member-ui-2.md`, decision
`docs/decisions/20261209-simple-member-ui-2.md`), which differs from this plan's first draft in three places, now
written here as decided:

1. **알림** takes 활동's place: the rail slot on a computer (a press opens its list in the panel beside the rail), and
   **on a phone it stays a bottom tab in 활동's slot**, not a top-right bell; the photo at the top right still opens 나
   ([20261201-phone-activity-tab](../../decisions/20261201-phone-activity-tab.md)). No new top bar. The list reads like
   Drive's Activity page (오늘, 어제, each date) with two filters, **전체** and **나를 부른 것**, and no 안 읽음 switch
   ([20261127-activity-lean](../../decisions/20261127-activity-lean.md) narrowed); every notice is still under 전체, and
   old links to a filter open the nearest one.
2. **The number on 알림 counts unread 나를 부른 것**: mentions of me **and** Trina's listed answers to what I asked
   (a scheduled task's run, a finished request). Other unread notices show a dot instead of adding to the number.
   Answers in my own AI chats stay push-only (not listed). A shared-chat mention row (Phase 3) reads
   **"'<chat title>'에서 나를 불렀어요"**.
3. It keeps every source Activity has (nothing silently lost): DMs, mentions (shared-chat and 프로젝트 대화 mentions
   included, once Phase 3 adds them), old thread notices, scheduled results, file and access requests, connector and
   AI-account breakage, shares.
4. A shared-chat mention row opens the chat at the message, highlighted (`/c/<chatId>/m/<messageId>`, today's route); a
   프로젝트 대화 mention opens it as today; an old thread notice opens the answer read-only.
5. `/activity` stays 알림's address (old links, push). The PR updates the Status lines of
   [20261126-one-activity](../../decisions/20261126-one-activity.md) and
   [20261201-phone-activity-tab](../../decisions/20261201-phone-activity-tab.md).
6. `changes/simple-member-ui-2.md`.
7. **No delivery dispatcher in Phase 2.** The per-person delivery choice ("Trina에서" / "슬랙 DM으로", one place only)
   and whatever routes alerts by it are built in Phase 5 (b).

### Phase 3: a shared chat is a group chat with Trina in it

The owner's model (2026-12-10; it replaces every comment, 동료 대화 and 톡 design of earlier drafts, which are in git
history): **one chat is one piece of work** ("채팅 하나 = 작업 하나"). A **shared** Trina chat (a shared project chat,
or a chat shared with people) is a group chat that has Trina in it: people talk to each other there, and ask Trina
there. A private chat stays a chat with Trina only. The engine session stays **per person**
([20261123-shared-chat-own-session](../../decisions/20261123-shared-chat-own-session.md)). Mockup: the artifact
"simple member UI" (https://claude.ai/artifact/VAq2hPKpTvztVUMeQ6jW5e), chat states a–g.

**Today (verified on dev 8d99bc7186):** every message in a chat starts a turn: `messages.role` is `user` or
`assistant` only (`001_init.sql:61`); a send runs `busyCheck` and `nextCheck` (`routes/chats.ts:283-299`, called at
`:917` and `:1133`), so a second person gets 409 `shared_chat_busy` / `shared_chat_next` while a turn runs and their
browser puts the message in the per-person send queue (`482_b_chat_send_queue.sql`, `chat/send-queue.ts`). A card is
answered only by the person whose turn it is (`routes/chats.ts:1108-1116` lists cards to the runner only,
`:1128-1133` takes a later answer only with that chat's checks; stop is the runner's, `:1033`); typing while my own card
waits counts as "no" (`:1000` `askerTyped`). The main box sends no mentions
([20261122-ai-session-no-main-mention](../../decisions/20261122-ai-session-no-main-mention.md)); mentions exist only
in answer threads and rooms (`rooms/useMentionMenu.tsx:45`, `rooms/RoomComposer.tsx`). There is no reply-to. Trina
reads others' messages since her last answer for this person in `<since_your_last_answer>` (`chat/prompt.ts:737-751`),
and that marks the chat `others_words`.

**3a. Server: people messages, replies, mentions, notices (one PR).**

1. **Where people messages live: their own table, not `messages`.** The answer tree reads `messages` everywhere:
   `store.ts:410-419` (`children`, `siblingIds`) and `typed-text.ts:217-219` treat `parent_id IS NULL` as versions of
   the first message, `routes/chats.ts:920-925` takes a parent from the active leaf, `rt.history` / `pathTo` build what
   the engine gets (`turn.ts:1426-1442`), and open questions, export, search and `past-chats.ts` read `role = 'user'`
   rows. A people message in `messages` would have to be filtered out of every one of them (and of each new query
   later). So people messages go in **`chat_people_messages`** (migration below), and `messages` keeps meaning "the
   conversation with Trina": every message there is addressed to her, and no tree query changes. A test pins it: people
   messages never appear in `children`, `siblingIds`, versions, Edit siblings or `pathTo`.
2. **Every reader of user rows, decided** (each keeps reading `messages` only, unless listed as adding people
   messages):
   - the tree and versions (`store.ts:410-419`), typed text and its backfill (`typed-text.ts:217-219`), the parent of a
     send (`routes/chats.ts:920-925`), open questions (`chat/open-questions.ts`): unchanged, never people messages;
   - **what Trina reads** (`turn.ts:1426-1442`, `rt.history`, `sinceOwnBlock` in `chat/prompt.ts:737-751`): **adds**
     the people messages by time (below);
   - **export** (`system/my-export.ts`): adds the chat's people messages the person can see, by time, marked as
     people's words;
   - **search** (`chat/chat-search.ts:119-184`): adds people messages of chats the person sees, as their own hit kind;
   - **`past-chats.ts`** (and 어디까지 됐는지 물어보기, Phase 4): adds them, with the same per-chat gate.
3. **The time merge into `<since_your_last_answer>`.** A turn takes the people messages of its chat with
   `created_at` after this person's last answer in the chat and **before the turn started** (its `turns.started_at`),
   oldest first, interleaved with the branch's messages by time, inside the same block, word for word, with author
   and local time, tags neutralized. A people message posted **while a turn runs goes to the next turn** (of whoever
   asks next), never into the running one. The fresh-session history (when the window overflows) uses the same merge.
4. **A people-only send path.** `POST /api/chats/:id/people-messages` saves a people message **without a turn**: no
   `busyCheck`, no `nextCheck`, no budget, no queue; it posts at once, even while Trina works, and reaches everyone who
   sees the chat by a realtime event. It needs `chatFor(..., 'continue')` like any send (read-only, trashed, lost
   access, safe ops: refused). It is **not** "typing instead" of a waiting card (`askerTyped`, `routes/chats.ts:1000`).
5. **To Trina** (switch on 트리나에게, "@트리나", or a reply to one of her answers): today's send path (`messages`, busy and
   next checks, the per-person queue, a turn as the sender). A reply to a person never asks Trina.
6. **Replies** (`reply_to` on both tables: the quoted message's kind and id). Allowed on any message of the chat the
   sender sees now (a people message or a message of the conversation, Trina's answers included); another chat's or a
   hidden one: refused. **The quote is never copied:** each viewer's page, API answer, search hit, export, notice and
   push preview render it at read time from the quoted row with **that viewer's** hidden-answer check
   (`chat/shared-answers.ts`, `Message.withheld`): a withheld answer reads "볼 수 없는 답변", a deleted message
   "삭제된 메시지". A reply to Trina's answer, an older one or someone else's, is **a new message on the active leaf**
   with the quote: no branch switch. In Trina's input a quoted teammate message is **data** (in the people-words block,
   as `<since_your_last_answer>` carries it), never part of the asker's typed content.
7. **"트리나에게 묻기"** sends my own people message to Trina: my text is **copied into the new message's `content`**
   (so `askerText`, `shared-actions.ts:217`, keeps my own words for every check that reads them) and `reply_to` is a
   link only.
8. **Edit and delete.** A people message is edited by its author **any time**, shown "(수정됨)" (`edited_at`); an edit
   after Trina read it does not change what she was given (her turn's record stays). Its author deletes it any time, as
   does the chat's moderator (the creator, or a project editor: the thread rule); a "삭제된 메시지" stub stays in place.
9. **@person in the main box** (owner decision 1, superseding 20261122-ai-session-no-main-mention): on people messages
   and Trina-addressed messages alike; kept only for people who see the chat now and pass its gate for themselves
   (`threads.ts sendReply`'s rule), never the sender. **An @person never starts Trina.** "@someone" for anyone else
   stays plain text, with a hint to the sender only ("○○ can't see this chat"); nothing is shared by itself.
10. **Notices: the 대화방 room rules** (owner decision 3). A per-person level 모든 메시지 / 멘션만 / 끄기 per chat
    (`chat_notify_levels`). The level is: my own for the chat, else **my room default** (`RoomNotifyDefault`
    'direct' / 'all' / 'none', `shared/src/api/room-alerts.ts:20,47-51`: 'none' → 끄기, 'all' → 모든 메시지), else
    the kind's default: a **chat shared with people** = 모든 메시지 (a group chat); a **project's chat** = 멘션만 (the
    project's room). So project chats keep their mention-only rule because rooms do the same, now with the bold row a
    project room has; 끄기 is `quiet` (grey, no totals, `shared/src/api/attention.ts:64`); a stored mute is 끄기.
    Trina's answers never ring anyone but the asker ("answer ready"). A people message rings at 모든 메시지; a mention
    at 모든 메시지 and 멘션만, as in rooms (`chat_message_notices` already has `mention`, migration 436).
    - **Project chats ring again by level.** `chatMessageWanted` refuses every project chat today
      (`chat/message-notices.ts:170-174`, `isConversationRow`, since 20261126-project-chat-mention-only); 3a changes
      it to the level rule, so in a project chat a **mention rings at 멘션만** (and a plain message only for someone who
      chose 모든 메시지). `isConversationRow` callers that only decide the unread number keep the bold-row rule.
    - **Notices for people messages.** `chat_message_notices.source_id` is `NOT NULL REFERENCES messages(id) ON DELETE
      CASCADE` (`436_b:17`), so it cannot point at a people message. Both single-table fixes (a `source_kind` beside
      that foreign key, or a nullable `people_source_id` with a CHECK) need a rebuild of a live table and of
      `chat_message_push_deliveries`, which references it (SQLite cannot drop an FK or a NOT NULL in place). 484
      instead adds a sibling table **`chat_people_notices`** (the same columns, `source_id → chat_people_messages(id) ON
      DELETE CASCADE`, so a deleted people message takes its notices with it) with **`chat_people_push_deliveries`**,
      and a view **`chat_notices_all`** (`UNION ALL` of both, with `source_kind` 'answer' | 'people') that every reader
      uses. No rebuild, no change for an older build (it reads only the old table). The readers move to the view:
      `unreadOf` (`message-notices.ts:67`), `chatMessageWanted` (`:170`), `chatMessageLabel` (`:197`, the preview
      from the people message, with the reply quote rendered per reader), `chatMessagePath` / `chatMessageLink`
      (`:178-189`; the link `/c/<chat>/m/<id>` and the chat page's jump resolve a people message id as well as an
      answer's), the Inbox (`notifications/service.ts`), push (`notifications/push-service.ts` SOURCES gets the new
      deliveries table, `push-events.ts`), `routes/chats.ts` (mark read), and account cleanup and removal.
11. **Read receipts:** "읽음 N" under my latest people message, from the notices' `read_at` (the people who opened
    it), only in chats seen by 20 people or fewer, as Teams and KakaoTalk do.
12. **Accounts.** `chat_notify_levels.user_id` joins `account-cleanup.ts:24-32`'s list;
    `chat_people_messages.author_id` joins `USER_COLUMNS_WITHOUT_FK` (`auth/account-removal.ts:78`), and the ids in
    `chat_people_messages.mentions` and `messages.mentions` are scrubbed with it (the thread replies' rule).
13. **Guests:** people messages where they see the chat; to Trina only while their AI is on (`GuestDetail.ai.mode`
    not `none`; refused otherwise). **Confidential chats** are never shared (`turn.ts:1253-1256`): no switch, no people
    messages; safe ops make people messages read-only too. **Run chats** of scheduled tasks are never shared
    (`fork.ts:58`), so they have none. **Turns from Slack** stay Trina-addressed until Phase 5 (a Slack question is a
    `messages` row as today).
14. **Chat order.** A people message calls `touchChat` (`chat/store.ts:404`) like any send, so the chat moves to the
    top of everyone's list who sees it.
14b. **Old answer threads** stay readable, read-only (`chat/threads.ts sendReply`: 409 `threads_closed`); no new threads.
15. Docs: `docs/ASKS.md` ("typing is a no" is for Trina-addressed sends); `docs/CONNECTIONS.md` (the shared-chat line).
    `changes/simple-member-ui-shared-chat.md`.

**3b. Web: the group chat (one PR, after 3a).**

1. **Layout** (mockup a–c): my messages on the **right**, others' on the **left** with avatar and name, Trina's
   answers **wide on the left**; a message to Trina has a **✦** tag; people messages and the conversation merged by
   time. Private chats look as today.
2. **"✦ 트리나에게 / 사람들에게"** in shared chats only: remembered per chat, starts on 트리나에게, **Tab** toggles it
   (no menu open); "@트리나" at the start asks Trina; replying to one of her answers asks her.
3. **"트리나에게 묻기"** under my own fresh people message: shown **until someone else writes or 1 minute passes**,
   whichever comes first.
4. **Mention menu** (`rooms/useMentionMenu.tsx:45`): only the people who see the chat now, Trina first ("@트리나", its
   name from i18n per language); the sender-only hint for any other "@name".
5. **Replies:** 답장 on any message; the quote above the box, then in the message. **Tapping a quote jumps to the
   original and highlights it**, and a **"최신으로"** chip brings me back.
6. **Actions:** under an answer 복사 · 답장 · ⋯ (좋아요, 싫어요, 새 채팅으로); people messages 답장 · ⋯ (복사, 수정,
   삭제 as allowed); "(수정됨)", "삭제된 메시지", "읽음 N" (item 11 of 3a).
7. **While Trina works:** the box stays open for people messages; a Trina-addressed send goes to the queue ("N명 대기
   중"); the chip **"트리나가 답했어요 ↑"** when her answer lands out of view.
8. **Notification level** in the chat's ⋯ (replacing Mute).
9. Phone and the desktop apps the same; the switch is a pill above the box on a phone; Tab only with a keyboard.
10. `changes/simple-member-ui-shared-chat-web.md`.

**3c. 작업 카드 and 새 채팅으로 (one PR).**

1. **작업 카드** (mockup d–e): floating, **read-only**, **only when the chat column has margin** (never on a phone):
   **폴더** (the chat's files, newest first, "폴더에서 보기 ›" into Files) and **지금 보고 있는 사람** (who has this
   chat open now, from the existing window report, `components/LookingReporter.tsx`, the chat's audience only; live
   presence, not the removed Away status).
2. **새 채팅으로** (owner decision 2): forks into a **private** chat (`chat/fork.ts`). The fork copies the branch up to
   that answer (`fork.ts:74-80` `finishedPath`) **plus the people messages up to that answer's time, as that person
   sees them**; each `reply_to` becomes a **static quote** (the text as that person sees it at fork time, a withheld one
   as "볼 수 없는 답변"); copied mentions **never ring**; the marks (`others_words`, read scope, provenance) are kept as
   a fork keeps them today. It can be shared afterwards.
3. `changes/simple-member-ui-work-card.md`.

### Phase 4: the project page: 프로젝트 대화 and 어디까지 됐는지 물어보기

1. `ProjectHome` (`pages/Projects.tsx`) has two separate parts, no merged list:
   - **프로젝트 대화** (the project's room, [20261120-project-is-room](../../decisions/20261120-project-is-room.md)):
     its own block with a **short preview** (the newest 3 messages) and a **full view** (`/rooms/:id`, lit as
     Projects), people only, shown **whatever `teamChat` says**, its notices the project-room rule (멘션만 by default).
     With `teamChat = shown` it is also the first section, "프로젝트", of the 대화방 list (Phase 1a item 7b), opening the
     same view. When the project is linked to a Slack channel (Phase 5 (e)), the block shows one row instead:
     **"연결된 슬랙 채널 · 열기"**. Its apps: see the CONNECTIONS row below. Trina does not read it by default
     (`room_read` on request, with its card).
   - **The project's Trina chats** (as today), each row with its badge by the chat's level (Phase 3a item 9).
   - **Guests get the project page**: a guest in a project (their place, `GuestView.tsx:151-168`) sees it with
     프로젝트 대화 and the project's chats they can see; a guest whose place is a room has no project.
2. **어디까지 됐는지 물어보기**: one button that opens a **new private Trina chat** in the project with a prepared
   request. Trina reads the project's chats she may read (the existing past-chats reading, `chat/past-chats.ts`, which
   now includes their people messages, each read recorded with `addSources` as `{ type: 'chat', id }` so the widening
   list sees it if this chat is shared later) and recent file changes, and answers with a short status ending with
   **"프로젝트 대화는 읽지 않았어요."** On demand only.
3. `changes/simple-member-ui-project-page.md`.

### Phase 5: Slack-first

The owner, 2026-12-09: **"슬랙이 훨씬 많아"**. Teams work in Slack, so Trina meets them there. Microsoft Teams comes later
and is out of scope. Every item builds on what exists (verified on dev in `server/src/integrations/slack/` and
[docs/SLACK.md](../../SLACK.md)):

- asking in Slack runs a normal chat **as the linked asker** (`service.ts` `question`, their access, engine, budget);
  answers are private in a channel, with **Post to channel** behind the pre-post check (`post-check.ts`, the
  `chat/answer-share.ts` check against every active member); follow-ups in the same thread continue the chat;
- accounts link by **Sign in with Slack** or by the matching e-mail link (`slack_links`, one Slack account per person);
- install through the hosting service ("Add to Slack", `broker.ts`) or the team's own app over Socket Mode
  (`socket.ts`); a Home tab (`home.ts`); removing the app deletes the workspace's Slack data at once
  ([20261127-slack-marketplace-gaps](../../decisions/20261127-slack-marketplace-gaps.md));
- reading with the **bot token only**, a conversation the bot and the linked asker are both in (`read.ts`,
  `slack_read_thread` / `slack_read_channel`); **Slack Connect** channels get no Post to channel (`ext_shared`,
  `service.ts:1391`); no files, no user token, no search;
- **not built yet:** notices in Slack, file scopes, a project ↔ channel link, and confirmation cards (a turn that waits
  for a card tells the asker "answer it in the app", docs/SLACK.md "Limits").

In this order:

**(a) Marketplace listing readiness.** *Today:* the official app (A0CGU1CK47M) is prepared (HTTP events through the
hosting service, Home tab, data deletion on removal, ten bot scopes each traced to a feature, no user scopes), but the
submission is not confirmed. While unlisted, Slack limits `conversations.history` / `.replies` to **1 request a minute
and 15 messages** for the official app; `MYCEL_SLACK_OFFICIAL_LISTED=1` (`service.ts:274-276`) is the operator's switch
that lifts the server's own 15-message reads once Slack lists the app (a team's own app is internal and never
limited). *Missing:* (1) the scopes items (b)–(f) need (`files:write`, `files:read`; `im:write` and `chat:write` exist)
added to the official app's manifest (trina-cloud `deploy/slack-app-manifest.json`) **before** submission, each with a
reviewer test in docs/SLACK.md "Scopes", because a scope added after listing is reviewed again; (2) the privacy texts
(console legal §10 Slack item, the website section; owner-approved, see the 2026-11-27 decision); (3) the owner's
submission and Slack's answer; (4) after listing, the operator sets `MYCEL_SLACK_OFFICIAL_LISTED=1`; Slack's real-time
search (`assistant.search.context`, listed apps only) stays a later phase. *Security:* nothing new; the review is
Slack's. *Reuse:* the 2026-11-27 work. *Size:* S (docs, manifest, owner steps). *Tests:* `tests/unit/c-slack-read.test.ts`
gains "scopes listed = scopes used" for the new scopes; the listed switch reads 50 messages, unlisted 15.

**(b) Notices in a Slack DM, reply from Slack as the linked person.** *What:* a person whose 알림 delivery is
"슬랙 DM으로" gets each notice that would push as a DM from the app (`conversations.open`, `im:write`,
`chat:write`): the notice's line ("'<chat>'에서 나를 불렀어요") and an "Open in Trina" link. A **reply in that DM's thread** to a
shared-chat mention posts there **as a people message** (`chat_people_messages`, Phase 3a) **as the linked person**, and to a
프로젝트 대화 mention as a room message; other notices
take no reply (the DM says so). *Security:* delivery and reply only while the Slack account is still linked to that
person (as answers today); who replied comes from Slack's event (workspace, user ids), never the text; the reply goes
through the same send route and gate as in the app (the people-only send path with `chatFor`, or the room's
membership) as that person, so a person
who lost access gets "you can't post there any more"; a notice from a **confidential chat** sends only "알림이 있어요"
and the link, no title or text; nothing of a notice is kept in Slack-side tables beyond ids (`slack_requests` style,
removed with the app). *Reuse:* `SlackConnector`'s DM helper (`service.ts:770`), the event path for DM replies
(`message.im`), `slack_threads` to map a DM thread to the notice, and a per-person delivery choice built here: Settings › Notifications, shown only with a linked Slack account,
**"Trina에서"** (default) or **"슬랙 DM으로"**, **one place only** (with 슬랙 DM으로 Trina sends no push, desktop
notice or sound and shows no number for those notices; 알림 keeps them as read rows; if the Slack link ends, delivery
falls back to Trina at once and the person is told in the app); one routing point in the push path decides it.
*Size:* M.
*Tests:* unit (one place only: "슬랙 DM으로" sends no push or desktop notice; unlinked → back to "Trina에서" and told
in the app), security `tests/security/slack-notice-reply.test.ts` (reply as the linked person through the people-only send path;
an unlinked or other-workspace user, a forged text "as" someone, a removed member are refused; a confidential notice
carries no text).

**(c) Share an answer or a file to a channel as a rich card.** *What:* under an answer and in a file's menu,
"슬랙에 보내기" lists the channels the bot and the person share (`users.conversations` with `user=`, as `read.ts`), and
posts a card: the answer as rich text (as Post to channel), or a file uploaded to that channel
(`files.getUploadURLExternal` / `files.completeUploadExternal`, scope **`files:write`**) with its name and an "Open in
Trina" link. *Security:* the **pre-post check stays**: what the answer used, or the file itself, must be readable by
every active member, else the notice "names those places" with Post anyway / Cancel, the keyed hash and the audit as
today (`post-check.ts`, docs/SLACK.md "Security"); **Slack Connect channels are refused** (asked again at the press);
**sharing in Slack never changes who can open the file in Trina**: the "Open in Trina" link opens only for people who
can open it here (`/f/:id` as today), no share, grant or folder rule is made; a confidential chat's answer is never
posted. *Reuse:* `post-check.ts`, the rich-text writer (`rich-text.ts`), Post to channel's audit `slack.posted`.
*Size:* M. *Tests:* unit (channel list = shared with the bot and the person; card shape; file upload calls with the
fake Slack), security `tests/security/slack-share-card.test.ts` (a file some members cannot open shows the notice; Post
anyway without the hash is refused; Slack Connect refused; after posting, a member who could not open the file still
gets 404 on `/f/:id`).

**(d) Confirmation cards as Slack buttons, to the asker only.** *What:* a turn asked from Slack that waits for a card
(confirm, save, share, shared read) posts the card as an **ephemeral** message to the asker (in a channel) or in the
DM thread, with the card's own buttons (이번만 허용, 항상 허용 where the card offers it, 허용 안 함) and "Open in Trina"
for a card that needs more than text (a diff, a file preview). *Security:* the button's value is the card id with a
keyed hash bound to the request and the asker (the Post anyway pattern), so it is refused for anyone else, for another
request and after a restart; the press is checked against `slack_links` (the same person, still linked) and then
answers the card through the same card route as in the app, so Rule A (Always allow is final) and every card rule are
unchanged; a card in a shared chat stays the asker's only, as in the app; `docs/ASKS.md` gets the Slack surface for
each card. *Reuse:* the interactive event path (`block_actions`, as Post to channel), the cards' own answer API.
*Size:* M. *Tests:* unit (each card kind renders; the press answers the card; a stale press says so), security
`tests/security/slack-card-buttons.test.ts` (another user's press, a replayed value, a value from another request, an
unlinked asker are refused; Always allow from Slack equals Always allow in the app).

**(e) Link a project to a Slack channel.** *What:* on the project page, a project editor who is in the channel links
it ("슬랙 채널 연결"), choosing among channels the bot and they share; Phase 4's 프로젝트 대화 block then shows one row
"연결된 슬랙 채널 · 열기" (opens the channel in Slack) in place of the room preview. *Security:* **members are never
synced** either way: the project's people stay the project's (folder rules), the channel's stay Slack's; the page
shows the **drift** as counts among linked people ("채널에만 있는 사람 3명 · 프로젝트에만 있는 사람 1명", from
`conversations.members`, names only to project editors); **Slack Connect channels are refused** (and the link is
paused if a channel becomes shared later); Trina **reads the channel only when someone asks** (`slack_read_channel`
with today's rule: the bot and the asker are both in it) and **never posts on its own**; unlinking deletes the row.
*Reuse:* `read.ts` membership checks, `channels:read` / `groups:read` (existing scopes). *Size:* M. *Data:* a table
`slack_project_channels (project_id PK → projects, channel_id, linked_by, linked_at, paused)`, deleted with the app's
other Slack data on removal. *Tests:* unit (only an editor who is in the channel links; drift counts; Slack Connect
refused and pause), security `tests/security/slack-project-channel.test.ts` (linking adds and removes no project member
and no channel member; a person not in the channel gets no read; no message is posted without a person's press).

**(f) Slack files as context.** *What:* Trina can read a file shared in a thread or channel she may read today, by a
tool `slack_read_file` (scope **`files:read`**): text extracted (`files/extract.ts`), pictures through the existing
vision path, a size cap like room files. *Security:* only a file in a conversation that passes `read.ts`'s rule (bot
and asker both in it) at the moment of the read; the bytes are read in real time and not stored outside the turn's
session (Marketplace: AI apps keep metadata only); the read marks the chat `others_words` and adds a `slack` read
source (as Slack messages today), so saving it where more people can see asks first; never in shared, confidential or
draft chats (as the other Slack tools). *Reuse:* `read.ts`, `files/extract.ts`, the vision path. *Size:* S–M.
*Tests:* unit (a file in a shared conversation reads; one elsewhere is "not found"; the cap), security
`tests/security/slack-file-read.test.ts` (a file from a channel the asker is not in is refused; nothing of it lands in a
shared place without the card).

**Cut:** mirroring a shared chat to a Slack thread (two copies of one talk, two audiences to keep equal).

`changes/simple-member-ui-slack.md` for each Slack PR; `docs/SLACK.md` and `docs/CONNECTIONS.md` (the Slack row:
notices, sharing, project link, files) updated in the PR that changes each.

## Settings that must not be lost (Phase 1b)

- **Members picking an engine or model:** when Admin › AI engines "팀원이 엔진 고르기 허용" lets them, the choice stays
  inside the picker (effort with it); when not, the picker is not shown and nothing changes in the stored choices.
- **Members' own AI accounts:** when Admin allows them, Settings › AI providers stays in the member's main list (today's
  `withCredentials` rule, `settingsTabs.ts:54-59`); a member who still has one sees it either way.
- **Auto mode:** the team value stays in Admin (`autoMode` `off | allowed | default`, `entities.ts:1287-1290`).
  `allowed`: each person may turn it on with the Auto switch in the picker's footer (on dev today); it starts off.
  `default`: it starts on for everyone who did not choose. A person whose `users.auto_mode` is already 1
  (migration 461) sees the footer switch on and turns it off there; with the picker hidden they see the **자동** tag in
  the composer, which opens the same switch (and Settings › 고급 › Allowances has it too). `off`: no switch, and `users.auto_mode` is ignored (as today).

## Data and migrations

- Phases 1a, 1b, 2, 4: none (`teamChat` is a `settings` key).
- Phase 3a: one additive migration, reader 1, in B's range. origin/dev's highest in 400–499 is
  `483_b_remove_local_claude.sql` (re-checked 2026-12-10; no open PR takes a number in that range), so
  **`484_b_chat_people_messages.sql`**:
  - `chat_people_messages (id, chat_id → chats ON DELETE CASCADE, author_id, content, mentions TEXT NOT NULL DEFAULT
    '[]', reply_kind CHECK IN ('message','people') NULL, reply_id NULL, client_id, created_at, edited_at, deleted_at)`,
    index `(chat_id, created_at)` and unique `(author_id, client_id)`; `author_id` without a foreign key, as thread
    replies (a removed account's name stays);
  - `messages.reply_kind`, `messages.reply_id` (a Trina-addressed message quoting a people message or an answer) and
    `messages.mentions TEXT NOT NULL DEFAULT '[]'`;
  - `chat_notify_levels (chat_id → chats ON DELETE CASCADE, user_id → users ON DELETE CASCADE, level CHECK IN
    ('all','mentions','off'), PRIMARY KEY (chat_id, user_id))`, filled from `chat_mutes` as 'off' (436; that table stays
    for an older build). `chat_message_notices.mention` exists already (436) and is reused.
  - `chat_people_notices` (the columns of `chat_message_notices`, `source_id → chat_people_messages(id) ON DELETE
    CASCADE`), `chat_people_push_deliveries` (those of `chat_message_push_deliveries`), and the view
    `chat_notices_all` (both, with `source_kind`); why a sibling table and not a rebuilt one: Phase 3a item 10.
  After a rollback an older build does not read `chat_people_messages` or the new columns: people messages are not shown
  there and start nothing, and the conversation is as before; `tests/unit/b-chat-people-messages-migration.test.ts`
  checks that an older reader's queries over `messages` return the same rows before and after the migration.
- The comment, 동료 대화 and 톡 tables of earlier drafts (`chat_talk_*`, file threads, thread turns) are not built.
- Phase 5: two additive migrations (reader 1), numbers re-checked on origin/dev when each PR is opened:
  - B's range: **`485_b_notice_delivery.sql`**, `notification_preferences.delivery TEXT NOT NULL DEFAULT 'app'
    CHECK (delivery IN ('app','slack_dm'))` (the table is B's, migration 207);
  - C's range (Slack is C: 335, 345, 348, 350): origin/dev's highest C is `370_c_artifact_docs.sql`; open #681 takes
    367 and 371 (#1312, #1315), so **`372_c_slack_first.sql`** (370 is taken since: re-check at the PR): `slack_notice_threads (dm_ts PK, notice_id, user_id, created_at)` (a notice's DM
    thread, for replies; ids only) and `slack_project_channels (project_id PK → projects ON DELETE CASCADE, channel_id,
    linked_by, linked_at, paused)`; both deleted with the workspace's other Slack data when the app is removed.

## docs/CONNECTIONS.md rows that change

| Row | Change | Phase |
|---|---|---|
| Room apps ("Per project, by its members", `:31`) | Rewritten for the restored project room: a project's room is shown on the project page as 프로젝트 대화 whatever `teamChat` says, and its apps are managed there by **any non-guest member of the project** (the room is a `group` room: `mayManageApps`, `server/src/rooms/store.ts:613-616`, unchanged); a team room's apps by its owners and admins who are in it, offered only while `teamChat = shown` | 1a |
| AI providers, Personal column (`:28`) | Offered where: member Settings › AI providers only while the team allows own accounts (unchanged rule, new place in the shorter list) | 1b |
| AI apps using this server (`:30`) | Offered where: Settings › 고급 › Trina AX MCP | 1b |
| Every other listed service (`:23`) and Google rows (`:15-16`) | Settings › Connectors: Google first, the rest behind "More services" | 1b |
| Local Claude Code engine | already removed by #1291 (merged), nothing here | — |
| Shared chats (no row today: a new line under "Where the surfaces are") | A shared chat is a group chat with Trina: people messages, @person mentions in the main box, replies; nothing about connections changes (each Trina turn uses the asker's connections, as today) | 3a |
| Slack (`:18`) | Offered where and what it does: notices by Slack DM (a person's choice), 슬랙에 보내기 cards (answers and files), card buttons in Slack, a project's linked channel, Slack files as context; members never synced, Slack Connect refused | 5 (each item's PR) |

## Decisions

- [20261209-simple-member-ui](../../decisions/20261209-simple-member-ui.md) (accepted with Phase 1a, #1303) and
  [20261209-simple-member-ui-slack](../../decisions/20261209-simple-member-ui-slack.md) (proposed until Phase 5).
- New (2026-12-10, accepted, the owner's): [20261210-shared-chat-group-chat](../../decisions/20261210-shared-chat-group-chat.md)
  (the group chat, replies, notices, fork) and [20261210-main-box-mentions](../../decisions/20261210-main-box-mentions.md)
  (@person in the main box). They set [20261209-simple-member-ui-team-talk](../../decisions/20261209-simple-member-ui-team-talk.md)
  and [20261122-ai-session-no-main-mention](../../decisions/20261122-ai-session-no-main-mention.md) to superseded, and
  note on [20261126-project-chat-mention-only](../../decisions/20261126-project-chat-mention-only.md) that its "no mark"
  line is replaced by the room rule (a bold row).
- The Phase 3a PR sets [20261116-chat-answer-threads](../../decisions/20261116-chat-answer-threads.md) and
  [20261118-chat-thread-mentions](../../decisions/20261118-chat-thread-mentions.md) to superseded (threads read-only,
  no new replies). The Phase 2 PR does the same for the Activity place in
  [20261126-one-activity](../../decisions/20261126-one-activity.md) and
  [20261201-phone-activity-tab](../../decisions/20261201-phone-activity-tab.md).
- Kept: [20261120-project-is-room](../../decisions/20261120-project-is-room.md),
  [20261122-project-chat-notices-threads-mention-only](../../decisions/20261122-project-chat-notices-threads-mention-only.md),
  Rule A, the ask registry.

## Risks (the five dependencies first)

1. **Project rooms.** A project is a room (`20261120-project-is-room`: `room_project_links`, derived members,
   `Rooms.sync()`). It stays visible on the project page as 프로젝트 대화 whatever `teamChat` says; Trina does not read
   it by default. General rooms and DMs are hidden in the UI only (More › Chat rooms opens them). No room route is
   removed.
2. **Guests.** A guest's place is their room or project (`GuestView.tsx:151-168`); `teamChat` never applies to a
   guest, and guest invites stay possible from Admin › Guests (`pages/admin/Guests.tsx`). A guest who sees a shared chat
   writes people messages there (to Trina only while their AI is on); their words reach Trina only in
   `<since_your_last_answer>` as other people's words (Phase 3a).
3. **Skill spread.** "/" stays in every box, Skills moves to More, the admins' "make it a team skill" offer stays
   (`ResultSuggestion.tsx:6-8`). Watch "/" use on qa.trina.app after 1b.
4. **Notices.** Shared chats take the room levels (Phase 3a item 9): a chat shared with people at 모든 메시지, a project
   chat at 멘션만 (its mention-only rule kept, with a bold row). 알림 carries every Activity source (Phase 2 test); DMs and room mentions still arrive with `hidden`
   (old rooms, guests): 알림 shows them and More › Chat rooms opens them.
5. **Room-wired links and allowances.** File links riding on rooms (`room_file_refs`, room link saves
   [20261116-room-link-save-one-prompt](../../decisions/20261116-room-link-save-one-prompt.md), the side chat's room
   rule in `server/src/tools/url-gate.ts`, `server/src/rooms/ai-grants.ts`) and the "Always allow" team switch
   (`roomAlwaysAllow`, `entities.ts:1282-1286`) keep working: no gate changes in 1a–2, and every `/rooms/…` and
   `/f/:id` address opens.

Other risks:

- **People messages are untrusted input** for every other person's Trina: they reach her only in
  `<since_your_last_answer>` (marking `others_words`, as today), a people message starts nothing, and only the asker
  answers their own cards. Security review (Opus) before 3a merges.
- **More talk in each turn:** people messages add to what Trina reads since her last answer; the existing window
  (`historyWindow`, `HISTORY_MAX_TOKENS`) starts a fresh session with a summary when it overflows, as today.
- **Branches:** people messages sit outside the answer tree; a regenerate or an edit never hides them (Phase 3a item 4).
- **Six app languages** (en source, ko, ja, zh, es, id with "Anda"; `web/src/i18n/`): every new string through i18n;
  `bun run check:i18n`.
- **Phone and desktop:** the phone app and the desktop apps (Mac, Windows, Linux) load the server's web app, so they
  change with the server; the phone app needs no change (mention pushes use today's `/c/<chatId>/m/<messageId>`). The
  desktop's FolderChip shows the same on all three.

## Tests

Every phase: `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, the area's unit
tests, and the full web e2e for UI changes. Walk each changed flow on qa.trina.app (QA-Acme, test data only) as an
owner, an admin, a member and a guest, at **1440 and 390 px**, light and dark, on the **Mac, Windows and Linux** desktop
apps and the **phone app**, and click **every exit** (back, close, Esc, the phone's ‹, a notice, a push, an old link).

- 1a: unit: the one-time `teamChat` default (2 people in a group/channel/DM in 30 days → shown; 1 person, only "Say hi",
  only system/app/AI posts, or only project rooms → hidden; stored once); `RAIL_ITEMS`/tabs per `teamChat`; which item
  is lit for `/rooms/:id`; back-parents; with `shown`, the 대화방 list's sections in the order 프로젝트, general, DMs
  and a project room from there opening the same 프로젝트 대화 view; room tools offered per `teamChat`; e2e: a member's rail and tabs, More, the
  share sheet (project rooms in, general rooms and DMs out), "send to room" offering project rooms only, MemberWelcome,
  Admin › Members' Copy message, PersonCard without Message, ⌘K finding project-room messages but no general room or
  DM and no Scheduled tab; `/rooms/:id`, `/activity`, a room's `/f/:id` open; a room
  guest lands in their room.
- 1b: unit: `settingsTabs` (main, 고급, a member with an own AI account, guests); the picker per admin rule; the Auto
  switch per `autoMode` and `users.auto_mode`; the **자동** tag shows when the picker is hidden and Auto is on; the weekly suggestion never picked; e2e: composer, Settings, `/sent-files`
  redirect, ⌘K without the MCP tab; reverting 1a alone (1b kept) leaves no page unreachable.
- 2 (as #1319 tests it): unit: 알림 lists every notice table the Inbox reads; it sits in 활동's rail slot and phone tab; its number counts unread 나를 부른 것 only; e2e: a shared-chat mention, an old thread notice, a scheduled
  result, a file request and a broken connector each show, open the right place and mark read.
- 3a: unit: a people message makes no turn and passes no busy/next check while a turn runs; it **never appears in
  `children`, `siblingIds`, versions, Edit siblings or `pathTo`** (`tests/unit/b-chat-people-tree.test.ts`); the time
  merge (people messages before the turn's start go in, one posted mid-turn goes to the next turn); export, search and
  `past-chats` include them by the viewer's gate; "@트리나" and a reply to Trina go to Trina, a reply to a person does
  not; a reply to an older or someone else's answer lands on the active leaf with no branch switch; "트리나에게 묻기"
  copies my text into `content` (`askerText` returns my words); edit "(수정됨)" and delete stub, and their rights; the
  queue only for Trina-addressed sends and "N명 대기 중"; mentions kept only for people who see the chat, the sender
  hint for others; levels (my room default first, then the kind's; mute → 끄기; `quiet`) and which ring; "읽음 N" only
  in chats of 20 or fewer; account cleanup and removal cover the new table and mention ids; a guest's Trina send
  refused with AI off; old threads 409 `threads_closed`; a people message moves the chat to the top (`touchChat`);
  `chat_notices_all` feeds `unreadOf`, `chatMessageWanted`, `chatMessageLabel` and the `/c/<chat>/m/<id>` link for a
  people message as for an answer, and deleting a people message deletes its notices; in a project chat a mention
  rings at 멘션만 and a plain message does not (모든 메시지 rings it). Security:
  `tests/security/shared-chat-people-messages.test.ts` (a member's or guest's people message, or a quoted one, telling
  Trina to share a file or change something reaches the next asker's turn only as data in the people-words block,
  never as typed content; the chat is `others_words`; the share keeps its card under Always allow unless the asker's
  own words name it; the people message starts no turn);
  `tests/security/shared-chat-card-owner.test.ts` (nobody but the asker answers a card: the card routes
  `routes/chats.ts:1108-1133`, a people message, a reply, a Slack button; a people message while my card waits is not
  a "no"); `tests/security/shared-chat-reply-withheld.test.ts` (a reply quoting an answer withheld from a viewer shows
  "볼 수 없는 답변" to them in the page, the API, search, export, the 알림 row, the **push and desktop notice preview**
  and their Trina history; a deleted original shows "삭제된 메시지"; a reply to another chat's message or one the
  sender cannot see is refused).
- 3b: e2e at 1440/390: right/left layout, ✦ tag, the switch remembered per chat and Tab, "@트리나", 트리나에게 묻기
  (gone after someone else writes or 1 minute), 답장 on people and Trina messages, a tapped quote jumping to the
  original with "최신으로", the mention menu, a people message posted while Trina works, the queue line, the
  "트리나가 답했어요 ↑" chip, the level menu; private chats unchanged.
- 3c: unit: the 작업 카드 shows only with margin and only the chat's audience as viewers; 새 채팅으로 makes a private
  fork with the branch and the people messages up to that answer as that person sees them, static quotes, copied
  mentions that never ring, marks kept; e2e: 폴더에서 보기 opens Files at the folder.
- 4: unit: 프로젝트 대화 is its own block with a short preview and a full view (one "연결된 슬랙 채널 · 열기" row
  when the project is linked to a channel); the project's chat rows carry their level's badge and only chats the
  person sees; a guest in a project gets the page; the summary ends with "프로젝트 대화는 읽지 않았어요." and its chat
  reads are recorded as `{ type: 'chat', id }` sources (seen by `widening.ts` if it is shared later); e2e: a chat row
  opens the chat; 어디까지 됐는지 물어보기 opens a private chat whose status uses the project's chats and their people
  messages.
- 5: per item, as listed under each of (a)–(f) above; plus e2e on the fake Slack (`tests/lib/fake-slack.ts`) for
  notice → DM → reply (posted as a people message), 슬랙에 보내기, a card answered by button, a project linked to a
  channel, a file read; and the 1a test that a team with Slack connected defaults to `teamChat = hidden`.

## Owner decisions (2026-12-09 and 2026-12-10; no open questions left)

1. **Teams that already use rooms: decided.** One team setting `teamChat`, written once on upgrade as "shown" when at
   least 2 people posted real messages in non-project rooms in the last 30 days, else "hidden"; new teams "hidden"; the
   admin can switch it.
2. **Comments on files: dropped.** The owner asked whether files need comments at all.
3. **Trina's replies in threads for people who join later: decided ("same as today"),** then made moot by 4.
4. **(superseded by 8)** A side 동료 대화 per shared chat (the owner, 2026-12-09, third decision); design in git
   history (commit 713fad6bcb).
5. **Names, 알림, 프로젝트 대화 (the owner, 2026-12-09, fourth).** 알림 goes back in the rail where 활동 is, its list
   in the side panel; no new top bar (as built in #1319, on a phone it stays the bottom tab in 활동's slot). The project room stays on the project page
   as **프로젝트 대화**, people only, shown even with `teamChat` hidden; Trina does not read it by default. Files' grid
   view (#1292) stands.
6. **Naming and UX review (the owner, 2026-12-09, fifth).** 채팅 is with Trina, 대화 is between people: 프로젝트 대화
   (project room), 대화방 (rooms rail item when shown). The project page shows 프로젝트 대화 as its own block with a
   full view (no merged list); numbers on 알림 (unread 나를 부른 것, as built in #1319) and chat rows, dots on the 트리나 and 프로젝트
   rail items; no 안 읽음 switch; Settings' group is 고급; Files' list stays the default; the 어디까지 summary
   says "프로젝트 대화는 읽지 않았어요."; guests get the project page.
7. **Slack-first (the owner, 2026-12-09: "슬랙이 훨씬 많아").** Trina meets teams in Slack: 알림 can go to a Slack DM
   (one place only, the person's choice), `teamChat` defaults to hidden where Slack is connected, a project can link a
   Slack channel (shown in place of 프로젝트 대화's preview), and Phase 5 builds, in order, listing readiness, notices in
   Slack with reply as the linked person, 슬랙에 보내기 cards, card buttons, the project ↔ channel link and Slack files
   as context. Microsoft Teams later, out of scope. Mirroring a shared chat to Slack threads is cut.
8. **A shared chat is a group chat with Trina in it (the owner, 2026-12-10; replaces 4 and every comment / 톡 /
   동료 대화 design).** One chat is one piece of work. My messages on the right, others' on the left with avatar and
   name, Trina's answers wide on the left. The box has "✦ 트리나에게 / 사람들에게" (remembered per chat, starts on
   트리나에게, Tab toggles; "@트리나" or a reply to her answer asks her; private chats have no switch). "트리나에게 묻기"
   under my fresh people message. People messages post at once even while Trina works; Trina-addressed ones wait in the
   per-person queue ("N명 대기 중"); her answer stays where it started, with a "트리나가 답했어요 ↑" chip. She reads
   what people wrote in `<since_your_last_answer>` as other people's words. Answer actions 복사 · 답장 · ⋯ (좋아요,
   싫어요, 새 채팅으로). A floating, read-only 작업 카드 (폴더, 지금 보고 있는 사람) when there is margin. The engine
   session stays per person. Dropped: comments panel, 동료 대화, comment tables, quote-to-comment.
9. **@person in the main box (2026-12-10)** comes back (superseding 20261122-ai-session-no-main-mention); it never
   starts Trina and rings like a room mention.
10. **새 채팅으로 (2026-12-10)** forks into a private chat by default (`chat/fork.ts`); it can be shared afterwards.
11. **Notices (2026-12-10):** the same rules as 대화방 rooms; project chats keep 멘션만 because a project's room does
    the same.
12. **Replies (2026-12-10):** quote-reply (답장) on any message, as in other apps; to Trina asks her, to a person does
    not; no new threads under answers; old threads readable, read-only.
13. **Decided by reference to other apps (2026-12-10):** a tapped quote jumps to the original, highlighted, with a
    "최신으로" chip; a deleted original renders "삭제된 메시지" at read time; the mention menu offers only people who see
    the chat ("@someone" else is plain text with a hint to the sender, nothing is shared by itself); levels 모든 메시지 /
    멘션만 / 끄기, my room default first, then the kind's; editing any time, "(수정됨)", an edit after Trina read it does
    not change what she was given; deleting any time by the author or the moderator, a "삭제된 메시지" stub stays;
    "읽음 N" on my latest people message in chats of 20 people or fewer (as Teams and KakaoTalk); "트리나에게 묻기" shows
    until someone else writes or 1 minute passes.

## Not in this plan / later

- Microsoft Teams (the same shape as Phase 5) — later, after Slack.
- Mirroring a shared chat to a Slack thread — cut (two copies of one talk with two audiences).
- Slack real-time search (`assistant.search.context`) — after the Marketplace listing.
- Comments on files — only if users ask; design notes kept in git history (commit d43f657595).
- Comments on answers with @트리나 in the thread (thread turns, resolve, open discussions) — replaced by the group
  chat; the full design with its security review is in git history (commit 3f9202140a).
- One 팀 톡 per project (commit 37c9d9f751) and a side 동료 대화 per chat (commit 713fad6bcb) — replaced by the group
  chat.

## Result

Filled in at the end.
