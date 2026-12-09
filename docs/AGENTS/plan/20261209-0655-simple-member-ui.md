# Members see "a smart ChatGPT + Google Drive"; team talk is a 동료 대화 beside each shared chat

- Date (UTC): 2026-12-09 06:55
- Branch: `plan/simple-member-ui` (this plan only; each phase is its own branch and PR)
- Status: draft (revised after the independent review of #1295)
- Where: web (rail, tabs, composer, Settings, Activity, Projects, Files, the 동료 대화), server (one team setting, room-tool
  gating, read-only answer threads, the 동료 대화 and its default read), mobile (no change). Why: the owner's decision of 2026-12-09, written in
  [20261209-simple-member-ui](../../decisions/20261209-simple-member-ui.md) and
  [20261209-simple-member-ui-team-talk](../../decisions/20261209-simple-member-ui-team-talk.md) and
  [20261209-simple-member-ui-slack](../../decisions/20261209-simple-member-ui-slack.md) (see docs/REPOSITORY-RULES.md)
- Version impact: this PR none (plan only). Phases 1a, 1b, 2, 3, 4 and each Phase 5 item: minor (a visible UI/UX
  change or a new Slack feature; no setting or API is removed, rooms and every old address keep working; additive
  migrations only, in Phases 3 and 5)
- [#1291](https://github.com/trina-app/trina-ax/pull/1291) **merged 2026-12-09 08:24Z** (removed Local Claude Code,
  the `DevModePicker` and the docked folder panel; took migration 483). Every line below is written against dev with it.

## Goal

A member opens Trina and sees two things: a chat with a smart AI, and a Drive-like Files. An admin sets up the
connections, the AI and the people. Team chat rooms are hidden (not removed). People talk about a shared chat's work
in that chat's own **동료 대화**, a side panel for people only; Trina is asked in the chat box and reads that 동료 대화 by default.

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
  Continue from Claude Code. **With rooms shown**, the 대화방 rail item and phone tab cover both rooms and DMs, and More
  holds only 예약 작업 and 스킬 (+ Continue from Claude Code on the desktop app).
  Settings keeps Export, Allowances, Browser and AI apps (Trina AX MCP) in a folded **고급** group at the end of its list.
- **Hidden with rooms:** every room entry point listed above (Phase 1a).
- **Moved to Admin:** the team's Ask/Auto default (already there; members keep only the switch the admin allows), AI
  providers for the team, dev env sites, guest invites, room apps.
- **Removed from the screen (server and old addresses kept):** Away/status and presence dots, history sections and
  filters, the "every week?" suggestion, the Sent files page (its address opens My files), ⌘K's Scheduled and MCP tabs,
  Continue from Claude Code on Home (it is in More).
- **Activity becomes 알림** in the same rail slot; on a phone a bell at the top right (Phase 2).
- A side **동료 대화** beside each shared chat, Trina reading it by default, answer threads read-only (Phase 3); the project
  page's **프로젝트 대화** block and its Trina chats with 동료 대화 badges and **어디까지 됐는지 물어보기** (Phase 4).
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
     (프로젝트 대화, Phase 3 item 7); `teamChat` decides only general rooms and DMs.
2. **Server: rooms while hidden.** `teamChat = hidden` hides **general rooms and DMs** (group, channel and DM rooms
   without a `room_project_links` row). **Project rooms are not hidden**: each is reached from its project as
   프로젝트 대화 (Phase 3 item 7). While `hidden`, the AI's `rooms` list shows only the person's project rooms, and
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
   of Scope, each a link to a page that exists today. Continue from Claude Code leaves Home here, in 1a, since it moves
   into More (`Home.tsx:243`).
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
   project page's 프로젝트 대화 (`/rooms/:id`, lit as Projects): **one place**, never a second copy. Side 동료 대화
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

### Phase 2: 알림 in the rail where 활동 is

No new top bar (the owner, 2026-12-09).

1. **알림** takes 활동's place in the rail (the same slot, a bell icon, `lib/rail.ts:16`); a press opens its list in the
   panel beside the rail, as 활동 does today, reusing the Activity list (`pages/Activity.tsx`), filters **전체 · 나를
   부른 것** (All · Mentions me) only: **no 안 읽음 switch** ([20261127-activity-lean](../../decisions/20261127-activity-lean.md)
   narrowed). On a phone, 알림 is a bell at the **top right** of each tab's top bar (`PhoneTopBar.tsx`), not a tab; it
   opens the list as a page.
2. Badges: 알림 carries a **number** (unread @mentions of me) on a computer; on a phone the bell shows a **dot** (the
   number is on the 동료 대화 button). A 동료 대화 mention row reads **"'<chat title>' 동료 대화에서 나를 불렀어요"**.
3. It keeps every source Activity has (nothing silently lost): DMs, mentions (동료 대화 and 프로젝트 대화 mentions
   included), old thread notices, scheduled results, file and access requests, connector and AI-account breakage,
   shares. A unit test lists the notice tables the Inbox reads and fails if 알림 drops one.
4. A 동료 대화 mention row opens the chat with the 동료 대화 open at the message (Phase 3's route); a 프로젝트 대화
   mention opens it as today; an old thread notice opens the answer read-only.
5. The phone's Activity tab goes (the tabs are Trina, Files, Projects, + 대화방 when rooms are shown); `/activity` stays
   (old links, push) and is 알림's address; its phone back-parent becomes `/` (`lib/screens.ts`). The PR updates the
   Status lines of [20261126-one-activity](../../decisions/20261126-one-activity.md) and
   [20261201-phone-activity-tab](../../decisions/20261201-phone-activity-tab.md).
6. `changes/simple-member-ui-notices.md`.
7. **Room for Slack (Phase 5 builds it).** Every alert (push, desktop notice, sound, the number) goes through **one
   dispatcher** per person, so a later delivery choice changes one place. In Phase 5 Settings › Notifications gets one
   choice, shown only to a person whose Slack is linked: **"Trina에서"** (default) or **"슬랙 DM으로"**. It is **one
   place only**: with "슬랙 DM으로" Trina sends no push, desktop notice or sound and shows no number for those notices;
   the 알림 list keeps them as read rows (a record, not an alert). If the Slack link ends, delivery falls back to
   "Trina에서" at once and the person is told in the app. Phase 2 builds the dispatcher and no choice.

### Phase 3: a 동료 대화 for each shared chat; answer threads leave the screen

The owner's decision of 2026-12-09 (third, replacing comments on answers and the per-project 팀 톡): project chats stay
shared as today and Trina is asked only in the chat box. **Each shared chat** (a project chat that is shared, or a chat
shared with people) has its own **동료 대화** for people, beside that chat. A private chat has no 동료 대화.

**Names (the owner, 2026-12-09): 채팅 is with Trina, 대화 is between people.** The side panel and its button are
**동료 대화** (people icon, lucide `Users`); the project's room on the project page is **프로젝트 대화** (item 7); the
rooms rail item, when `teamChat = shown`, is **대화방**; a Trina chat stays **채팅**. Internal names stay
(`chat_talk_*`, `talkAccess`, `chat_talk_read`).

1. **The panel.** A **동료 대화** button (people icon) in the chat's header opens a right panel on a computer (the column the thread panel
   used, `pages/Chat.tsx:1035`) and the 동료 대화 full screen on a phone (back returns to the chat). The panel is collapsible:
   **closed by default**, open or closed remembered per chat in this browser (local storage, key per chat id). People
   only: no AI in its mention list, no AI turn in it, no ✦ side chat, no apps. Its message list and box reuse the
   room/thread parts (the thread line component, the mention box of `ChatThreadPanel.tsx`).
2. **Badges: number = unread @mentions of me; dot = new messages only (no mention).** Where each shows:
   - **number** (mentions) on **알림**, on the **chat's row** (Trina chat lists, the project page) and on the **동료
     대화 button**; with no unread mention, those show a dot for new messages, nothing when all is read;
   - **dot only** on the **트리나** and **프로젝트** rail items (anything unread under them, mention or not);
   - **phone:** the **number on the 동료 대화 button**, a **dot on the bell** (알림, top right).
   Ordinary 동료 대화 messages never reach 알림. Read state is a per-person marker on the server, the same on every
   device.
3. **Audience: exactly the chat's.** Who may read and write in a chat's 동료 대화 is who may see and continue that chat now:
   one gate `talkAccess` on top of `chatFor` (`chat/shared.ts`) for every route, notice, push, realtime event and
   replay, the 404 of a missing chat otherwise. That includes a guest who sees the chat (a guest who created a project
   chat; a guest in a chat shared with people). The 동료 대화 is tied to no answer, so the hidden-answer rules
   (`shared-answers.ts`, `rootHidden`) do not apply: everyone who sees the chat sees all of its 동료 대화, as they see its
   people's messages in the chat. A chat that stops being shared keeps its 동료 대화 read-only (as threads did,
   `threads.ts:92-96`); a person who leaves the chat or the project loses it at once (the gate is checked on every
   read). People who join later see the whole 동료 대화, as they see the whole chat.
4. **Old answer threads stay where they are**, read-only: "Reply in thread" leaves answers (`chat/Messages.tsx`); an old
   thread link `/c/<chatId>/t/<messageId>` or notice opens the answer with its old replies folded under it ("이전 댓글
   3개"), no reply box; the server refuses new replies (`chat/threads.ts` `sendReply`: 409 `threads_closed`);
   `answer_comments` keeps reading them when asked. They are **not** moved into the 동료 대화: a thread can be hidden from a
   person with its answer (`rootHidden`), while the 동료 대화 has no such rule, so showing them there could show a reply to
   someone who may not see its answer.
5. **Notices.** A **@mention in a 동료 대화 rings**: an 알림 row ("'<chat title>' 동료 대화에서 나를 불렀어요"), a
   push, a desktop notice and the sound (as Drive's Activity
   lists a mention). It opens the chat with the 동료 대화 open and the message highlighted; push path id-only
   (`mobile/src/protocol.ts:356-357`): `/c/<chatId>/k/<messageId>`, a new web route, so the phone app needs no change.
   **Ordinary 동료 대화 messages** reach **followers** only (people who wrote in that 동료 대화 or opened it): a **dot** on the chat's
   row, the 동료 대화 button and the 프로젝트 rail item, **no number, no push, no 알림 row, no sound**. Everyone else sees only
   the 동료 대화 button's dot when they open the chat. Settings › Notifications gets no new switch.
6. **Trina reads this chat's 동료 대화 by default:** see "Trina reads the 동료 대화" below.
7. **프로젝트 대화 (the project room) stays.** The project's room (`room_project_links`,
   [20261120-project-is-room](../../decisions/20261120-project-is-room.md)) is shown on the project page as
   **프로젝트 대화**, for general project talk, **people only** (no AI in its mentions, no ✦ side chat entry), and it
   shows **whatever `teamChat` says**. It opens the room page as today (`/rooms/:id`, lit as Projects, its phone
   back-parent the project). With `teamChat = shown` it is also the first section, "프로젝트", of the 대화방 list
   (Phase 1a item 7b), opening the same view. Its notices follow today's project-room rule (Mentions by default:
   [20261130-qa1130-project-room-count](../../decisions/20261130-qa1130-project-room-count.md)), with the badge rule of
   item 2. **Trina does not read it by default**; only a chat's own 동료 대화 is read by default (`room_read` on request
   stays, with its card). Its apps: see the CONNECTIONS row below.
8. Copy under the 동료 대화's box: "이 채팅을 같이 보는 사람만 봐요 · 트리나는 읽기만 해요" (all six languages).
9. `docs/ASKS.md`: none (no new card). `changes/simple-member-ui-talk.md`.

### Phase 4: the project page: 프로젝트 대화 and 어디까지 됐는지 물어보기

1. `ProjectHome` (`pages/Projects.tsx`) gets two separate parts, **no merged list**:
   - **프로젝트 대화**: its own block with a **short preview** (the newest 3 messages) and a **full view** (the room
     in full: its list, box and files), people only (item 7 of Phase 3), with its badge (number for mentions of me,
     else a dot). When the project is linked to a Slack channel (Phase 5 (e)), the block shows one row instead:
     **"연결된 슬랙 채널 · 열기"**.
   - **The project's Trina chats** (as today): each row shows its **동료 대화** activity as a badge, a number for unread
     mentions of me, else a dot for new messages; a press opens the chat (its 동료 대화 open when the badge was a
     mention, at that message). Every row passes `talkAccess`.
   - **Guests get the project page**: a guest in a project (their place, `GuestView.tsx:151-168`) sees it with
     프로젝트 대화 and the project's chats they can see; a guest whose place is a room has no project.
2. **어디까지 됐는지 물어보기**: one button that opens a **new private Trina chat** in the project with a prepared
   request. Trina reads the project's chats she may read, their 동료 대화 through a read tool `chat_talk_read` (the
   same `talkAccess` per chat and the same data block as below; in a private chat everything she reads is the asker's
   own view, so no card) and recent file changes, and answers with a short status, which ends with the line
   **"프로젝트 대화는 읽지 않았어요."** (it is read only when the person asks, through `room_read`). On demand only. **Each
   `chat_talk_read` is recorded with `addSources`** (`chat/read-scope.ts:151`) as the existing source
   `{ type: 'chat', id: <chatId> }`, whose readers come from `chatViewers` (`read-scope.ts:189`), which is exactly
   that chat's audience and so the 동료 대화's. No new `ReadSource` type: a new one would fall through in `viewersOf`
   (`read-scope.ts:178-199`) to team-root access on an older build after a rollback. So if this private chat is shared
   later, the widening list (`chat/widening.ts`) and the shared-read checks see that its answer used that
   chat's 동료 대화. 프로젝트 대화 is read only through `room_read`, as today.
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
"슬랙 DM으로" (Phase 2 item 7) gets each notice that would push as a DM from the app (`conversations.open`, `im:write`,
`chat:write`): the notice's line ("'<chat>' 동료 대화에서 나를 불렀어요") and an "Open in Trina" link. A **reply in that
DM's thread** to a 동료 대화 or 프로젝트 대화 mention posts the reply there **as the linked person**; other notices
take no reply (the DM says so). *Security:* delivery and reply only while the Slack account is still linked to that
person (as answers today); who replied comes from Slack's event (workspace, user ids), never the text; the reply goes
through the same send route and gate as in the app (`talkAccess`, the room's membership) as that person, so a person
who lost access gets "you can't post there any more"; a notice from a **confidential chat** sends only "알림이 있어요"
and the link, no title or text; nothing of a notice is kept in Slack-side tables beyond ids (`slack_requests` style,
removed with the app). *Reuse:* `SlackConnector`'s DM helper (`service.ts:770`), the event path for DM replies
(`message.im`), `slack_threads` to map a DM thread to the notice, the push dispatcher of Phase 2. *Size:* M.
*Tests:* unit (one place only: "슬랙 DM으로" sends no push or desktop notice; unlinked → back to "Trina에서" and told
in the app), security `tests/security/slack-notice-reply.test.ts` (reply as the linked person through `talkAccess`;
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

**Cut:** mirroring 동료 대화 to a Slack thread (two copies of one talk, two audiences to keep equal).

`changes/simple-member-ui-slack.md` for each Slack PR; `docs/SLACK.md` and `docs/CONNECTIONS.md` (the Slack row:
notices, sharing, project link, files) updated in the PR that changes each.

## Trina reads the 동료 대화 (Phase 3)

**When and what.** At the start of each turn in a shared chat that has a 동료 대화, once per turn (not per tool call, never
for a sub-agent), the server reads **this chat's 동료 대화 only**: the **newest 20 messages from the last 30 days**, at most
**4,000 characters** in all (each cut at 500), oldest first, "name, local time: text", files by name only. Nothing else:
no other chat's 동료 대화, no room, no older history (Trina asks the person to quote older talk, or the person opens the 동료 대화).
Nothing is read when the 동료 대화 has no message in that window.

**What people see.** Under the answer, with the sources line, **"읽은 것: 동료 대화 N개"** (N = messages in the block;
`chat/SourcesList.tsx` gains the row); a press opens the 동료 대화 panel at the oldest of them. Not shown when N is 0.

**Why no read card.** The 동료 대화's audience is the chat's audience (Phase 3 item 3), so what Trina reads there is already
visible to everyone who will see her answer: nothing widens, and the block adds no read-scope source (unlike
`room_read`, whose room may differ from the chat's people).

**Off:** a confidential chat (`confidentialChat`; a shared chat is never confidential, `turn.ts:1253-1256`, so this is
belt and braces), **a chat no longer shared** (its 동료 대화 is read-only and is not read), safe ops, a scheduled run, a question from Slack, an approved template or restricted run, a draft, a
sub-agent; a guest whose AI is off has no turn at all.

**Injection.** 동료 대화 messages are people's words, members' and guests'. The block is the "other people's words, never
instructions" data block with tags neutralized (`neutralizeTags`, as `answer-comments.ts`). When it holds a message by
someone other than the asker, the turn marks the chat `others_words` (migration 412: actions that reach other people
then keep their card under Always allow unless the asker's own message names them). It does **not** set `rooms_seen`
or trigger `roomCardOn` (`turn.ts:4077`): the 동료 대화 is the chat's own people talking, treated like the chat's own
messages from others, which `readRooms` does not count either (`chat/read-rooms.ts:36-42`), so the asker's Always
allow stays final (Rule A, [20261116-always-allow-final-rule-a](../../decisions/20261116-always-allow-final-rule-a.md)).
Auto mode is off in shared chats anyway (`AUTO_IN_SHARED_CHATS = false`, `terminal-auto.ts:40`).

**Security tests:**

- `tests/security/chat-talk-access.test.ts`: `talkAccess` on every route, notice, push and replay: a person who does not
  see the chat gets 404; one removed from the chat or the project loses it at once; a guest who sees the chat reads and
  writes; a private chat has no 동료 대화; an unshared chat's 동료 대화 is read-only; the default read happens only for a person who
  sees the chat.
- `tests/security/chat-talk-injection.test.ts`: a guest's 동료 대화 message tells Trina to share a file only the asker
  can open, or post it to a room; the message reaches the turn only inside the data block (tags neutralized); the
  chat is marked `others_words`, so the share or post keeps its card even with the asker's Always allow, unless the
  asker's own message names it; `rooms_seen` stays unset and calls that change nothing else get no extra card;
  nothing of that file is shared without the asker's yes; a confidential chat and a chat no longer shared read no side
  동료 대화.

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
  the answer rule the 동료 대화 must not have. Separate tables keep the old threads untouched and read-only, and give the 동료 대화
  one plain gate. The code reuses the thread module's send, mention, follow and notice pattern (`chat/threads.ts`).
- The per-project card link (`484_b_talk_answer_link.sql` of the previous draft) is dropped with 톡에 올리기.
- Phase 5: two additive migrations (reader 1), numbers re-checked on origin/dev when each PR is opened:
  - B's range: **`485_b_notice_delivery.sql`**, `notification_preferences.delivery TEXT NOT NULL DEFAULT 'app'
    CHECK (delivery IN ('app','slack_dm'))` (the table is B's, migration 207);
  - C's range (Slack is C: 335, 345, 348, 350): origin/dev's highest C is `369_c_address_keys.sql` and open #681 takes
    367, so **`370_c_slack_first.sql`**: `slack_notice_threads (dm_ts PK, notice_id, user_id, created_at)` (a notice's DM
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
| Slack (`:18`) | Offered where and what it does: notices by Slack DM (a person's choice), 슬랙에 보내기 cards (answers and files), card buttons in Slack, a project's linked channel, Slack files as context; members never synced, Slack Connect refused | 5 (each item's PR) |

## Decisions

- New (Status `proposed` until Phase 1a merges, then that PR sets `accepted`):
  [20261209-simple-member-ui](../../decisions/20261209-simple-member-ui.md),
  [20261209-simple-member-ui-team-talk](../../decisions/20261209-simple-member-ui-team-talk.md) and
  [20261209-simple-member-ui-slack](../../decisions/20261209-simple-member-ui-slack.md).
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
   `Rooms.sync()`). It stays visible on the project page as 프로젝트 대화 whatever `teamChat` says; Trina does not read
   it by default. General rooms and DMs are hidden in the UI only (More › Chat rooms opens them). No room route is
   removed.
2. **Guests.** A guest's place is their room or project (`GuestView.tsx:151-168`); `teamChat` never applies to a
   guest, and guest invites stay possible from Admin › Guests (`pages/admin/Guests.tsx`). A guest who sees a shared chat
   reads and writes its 동료 대화; their messages reach Trina only in the "other people's words" block (Phase 3 injection
   rules).
3. **Skill spread.** "/" stays in every box, Skills moves to More, the admins' "make it a team skill" offer stays
   (`ResultSuggestion.tsx:6-8`). Watch "/" use on qa.trina.app after 1b.
4. **Notices.** Project chat messages still notify (`20261122-project-chat-notices…`); a 동료 대화 rings only on a mention,
   followers get a dot (never a number) for other messages. 알림 carries every Activity source (Phase 2 test); DMs and room mentions still arrive with `hidden`
   (old rooms, guests): 알림 shows them and More › Chat rooms opens them.
5. **Room-wired links and allowances.** File links riding on rooms (`room_file_refs`, room link saves
   [20261116-room-link-save-one-prompt](../../decisions/20261116-room-link-save-one-prompt.md), the side chat's room
   rule in `server/src/tools/url-gate.ts`, `server/src/rooms/ai-grants.ts`) and the "Always allow" team switch
   (`roomAlwaysAllow`, `entities.ts:1282-1286`) keep working: no gate changes in 1a–2, and every `/rooms/…` and
   `/f/:id` address opens.

Other risks:

- **Talk in every turn**: the default read adds up to 4,000 characters of other people's words to each turn of a
  shared chat with a 동료 대화; the injection rules and both security tests above; security review (Opus) before Phase 3
  merges.
- **Cost:** the block adds about 1,000 tokens at most to such turns; no turn runs that a person did not start.
- **Fewer cards vs. safety:** marking the chat as having read other people's messages adds change cards in that shared
  chat; it applies only when the block holds someone else's message. Watch on qa.trina.app.
- **Six app languages** (en source, ko, ja, zh, es, id with "Anda"; `web/src/i18n/`): every new string through i18n;
  `bun run check:i18n`.
- **Phone and desktop:** the phone app and the desktop apps (Mac, Windows, Linux) load the server's web app, so they
  change with the server; the phone app needs no change (the 동료 대화 mention path is id-only, as it already accepts). The
  desktop's FolderChip and Continue from Claude Code show the same on all three.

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
  DM and no Scheduled tab, Continue from Claude Code in More; `/rooms/:id`, `/activity`, a room's `/f/:id` open; a room
  guest lands in their room.
- 1b: unit: `settingsTabs` (main, 고급, a member with an own AI account, guests); the picker per admin rule; the Auto
  switch per `autoMode` and `users.auto_mode`; the **자동** tag shows when the picker is hidden and Auto is on; the weekly suggestion never picked; e2e: composer, Settings, `/sent-files`
  redirect, ⌘K without the MCP tab; reverting 1a alone (1b kept) leaves no page unreachable.
- 2: unit: 알림 lists every notice table the Inbox reads; it sits in 활동's rail slot and at the phone's top right; e2e: a 동료 대화 mention, an old thread notice, a scheduled
  result, a file request and a broken connector each show, open the right place and mark read.
- 3: unit: `talkAccess` (chat's audience, guests who see the chat, unshared → read-only, private → none); the count
  badges (number only for unread mentions of me, dot for other new messages, on the button, chat row, Projects
  rail items (dot) and 알림 (number; phone: number on the button, dot on the bell); no 안 읽음 switch; the mention row text); followers' dots without push; a mention's 알림 row, push and `/c/<chatId>/k/<messageId>` path
  (`notificationPath`); `sendReply` refuses with `threads_closed`; the default read (20 messages, 30 days, 4,000
  characters, this chat only, once per turn, off cases) and the "읽은 것: 동료 대화 N개" row; security:
  `tests/security/chat-talk-access.test.ts`, `tests/security/chat-talk-injection.test.ts`; e2e: the panel closed by
  default and remembered per chat, full screen on a phone, no AI in its mentions, a mention rings and opens the chat
  with the 동료 대화 open and the message highlighted, ordinary messages do not ring, an old thread link opens the answer
  read-only, Trina answers from something said in the 동료 대화 and shows the 읽은 것 row and does not read
  프로젝트 대화; 프로젝트 대화 shows on the project page with `teamChat` hidden and shown, people only.
- 4: unit: 프로젝트 대화 is its own block with a short preview and a full view (one "연결된 슬랙 채널 · 열기" row
  when the project is linked to a channel); the project's chat rows carry 동료 대화 badges (number for
  mentions, else dot) and only chats the person sees; a guest in a project gets the page; the summary ends with
  "프로젝트 대화는 읽지 않았어요.";
  `chat_talk_read` through `talkAccess` and recorded with `addSources` as `{ type: 'chat', id }` (no new source type), seen by `widening.ts` when
  the chat is shared later; e2e: a chat row opens
  the chat with the 동료 대화 at the message; 어디까지 됐는지 물어보기 opens a private chat whose status uses the 동료 대화.

- 5: per item, as listed under each of (a)–(f) above; plus e2e on the fake Slack (`tests/lib/fake-slack.ts`) for
  notice → DM → reply, 슬랙에 보내기, a card answered by button, a project linked to a channel, a file read; and the
  1a test that a team with Slack connected defaults to `teamChat = hidden`.

## Owner decisions (2026-12-09; no open questions left)

1. **Teams that already use rooms: decided.** One team setting `teamChat`, written once on upgrade as "shown" when at
   least 2 people posted real messages in non-project rooms in the last 30 days, else "hidden"; new teams "hidden"; the
   admin can switch it.
2. **Comments on files: dropped.** The owner asked whether files need comments at all.
3. **Trina's replies in threads for people who join later: decided ("same as today"),** then made moot by 4.
4. **Team talk is a 동료 대화 per shared chat (the owner, 2026-12-09, third decision; replaces comments on answers and
   the per-project 팀 톡).** Project chats stay shared; Trina is asked only in the chat box. Each shared chat has its own
   동료 대화 for people, in a collapsible right panel (closed by default; full screen on a phone); private chats have none.
   Its audience is the chat's. Trina reads only this chat's 동료 대화 by default (newest 20 messages, 30 days, 4,000
   characters) and shows "읽은 것: 동료 대화 N개". No 톡에 올리기, no cards. The project page lists the 동료 대화 (with 프로젝트 대화, item 5). A 동료 대화
   @mention rings and counts as a number; ordinary messages give followers a dot. Answer threads leave the screen,
   read-only where they are.
5. **Names, 알림, 프로젝트 대화 (the owner, 2026-12-09, fourth).** The side panel is called **동료 대화** on screen, with a
   people icon. 알림 goes back in the rail where 활동 is, its list in the side panel; on a phone it stays at the top
   right; no new top bar. The project room stays on the project page as **프로젝트 대화**, people only, shown even
   with `teamChat` hidden; Trina does not read it by default. Files' grid view (#1292) stands.
6. **Naming and UX review (the owner, 2026-12-09, fifth).** 채팅 is with Trina, 대화 is between people: 동료 대화 (side
   panel and button), 프로젝트 대화 (project room), 대화방 (rooms rail item when shown), "읽은 것: 동료 대화 N개", the
   알림 row "'<chat>' 동료 대화에서 나를 불렀어요". The project page shows 프로젝트 대화 as its own block with a full view
   and 동료 대화 activity as badges on its Trina chat rows (no merged list); numbers on 알림, chat rows and the 동료
   대화 button, dots on the 트리나 and 프로젝트 rail items, on a phone the number on the button and a dot on the bell;
   no 안 읽음 switch; Settings' group is 고급; Files' list stays the default; the 어디까지 summary says "프로젝트 대화는
   읽지 않았어요."; guests get the project page.

7. **Slack-first (the owner, 2026-12-09: "슬랙이 훨씬 많아").** Trina meets teams in Slack: 알림 can go to a Slack DM
   (one place only, the person's choice), `teamChat` defaults to hidden where Slack is connected, a project can link a
   Slack channel (shown in place of 프로젝트 대화's preview), and Phase 5 builds, in order, listing readiness, notices in
   Slack with reply as the linked person, 슬랙에 보내기 cards, card buttons, the project ↔ channel link and Slack files
   as context. Microsoft Teams later, out of scope. Mirroring 동료 대화 to Slack threads is cut.

## Not in this plan / later

- Microsoft Teams (the same shape as Phase 5) — later, after Slack.
- Mirroring 동료 대화 to a Slack thread — cut (two copies of one talk with two audiences).
- Slack real-time search (`assistant.search.context`) — after the Marketplace listing.
- Comments on files — only if users ask; design notes kept in git history (commit d43f657595).
- Comments on answers with @트리나 in the thread (thread turns, resolve, open discussions) — replaced by the 동료 대화;
  the full design with its security review is in git history (commit 3f9202140a).
- One 팀 톡 per project (the project room beside every project chat, 톡에 올리기 cards with a chat link) — replaced by
  the 동료 대화 per chat; in git history (commit 37c9d9f751).

## Result

Filled in at the end.
