# Run on this computer first, in a project folder Trina makes itself (handoff)

- Date (UTC): 2026-12-09 02:33
- Branch: `docs/plan-local-first-auto-folder` (this plan only; each PR below has its own branch)
- Status: draft (handoff to the developer who builds it; nothing here is built yet)
- Where: desktop (`desktop/src/main/terminal.ts`, `desktop/src/main/sync/`, `desktop/src/ui/terminal.ts`), server
  (`server/src/chat/`, `server/src/devenv/`), shared (`shared/src/desktop-bridge.ts`), web (steps). Why: the owner
  decided where the AI's work runs and who makes the folder (see docs/REPOSITORY-RULES.md)
- Version impact: minor overall (a visible change of how the AI's runs work, new optional bridge fields, no protocol
  break). Per PR below.

This is a handoff document. A developer who was not in the conversation should be able to build it from here. Every
pointer is `file:line` on `origin/dev` at `561be744c8` (2026-12-09). Line numbers drift; search for the quoted names.

## Goal

### Background

Trina's AI engine (Claude Code, Codex or the API engine) runs on the team server. It has no built-in shell: every
command goes through one of two team tools.

- `box_shell`: runs on the **team server**, in a Linux sandbox (`server/src/devenv/tool.ts`, runner
  `server/src/devenv/srt/runner.ts`). No click, but it has the server's limits (2 CPUs, no GPU on hosted servers).
- `terminal_run` (with `terminal_read`, `terminal_stop`, `terminal_files`, and `terminal_write` in Auto mode): runs on
  **the person's own computer** through the desktop app (`server/src/chat/terminal-tools.ts`,
  `desktop/src/main/terminal.ts`). Offered only when the turn was sent from the desktop app (`terminalOff`,
  `server/src/chat/terminal-tools.ts:37-51`).

Today the AI picks between the two by itself. The prompt only says "prefer the user's computer for heavy work"
(`TERMINAL_HEAVY_JOBS_RULE`, `server/src/chat/prompt.ts:761`). A local run first needs a folder, which the app gets
by asking the person on a card ("Which folder should this chat work in?", decision
[20261206-chat-folder-first](../../decisions/20261206-chat-folder-first.md)).

### The owner's real case (2026-12-09)

In a private chat in the desktop app, the owner (Dion) asked: "트리숲 소개영상 hyperframe으로 임팩트있게 10초짜리
만들어봐".

1. The AI ran 33 steps and rendered the video **on the team server** (`box_shell`). The render stopped partway: the
   chat said "중지됨" with no reason and no output file.
2. The owner: "영상 렌더링 너 서버에서해? 왜 로컬에서 안하고?"
3. The AI saved a personal memory, "무거운 작업은 서버 말고 dion 맥북(로컬 터미널)에서 돌릴 것", and then started
   **bundling the work files by hand** to move them to the Mac.
4. The first local run raised the folder question: "어느 폴더에서 할까요? 고른 폴더 안에서만 작업해요…" with
   [다른 폴더 고르기] [새 폴더 만들기] [취소]. Owner: "폴더 고르는게 너무 많아 그냥 해줬으면 좋겠는데".
5. After 새 폴더 만들기, the folder was `~/Trina/새 작업 폴더 1`, not named after the chat.
6. The folder panel asked "파일 1개(2 MB)를 팀의 '내 파일 › 동기화 › 트리숲 10초 소개영상 제작' 폴더에 올릴까요?"
   [나중에] [올리기]. 올리기 did nothing (a separate fix is under way by another agent; not part of this plan).
7. The panel showed a "Claude Code 세션" section with "아직 없어요. 터미널에서 이 폴더에서 claude를 실행한 다음 여기서
   이어서 하세요." and "실행 중인 프로그램이 없어요." Owner: "굳이 저걸 저렇게 보여줘야하나? 그냥 지가 하지?"
8. A card appeared: "Trina AX가 폴더의 이 파일을 팀으로 보내려고 해요: 새 작업 폴더 1 폴더에서 · p10/treesoop-10s.mp4"
   [안 함] [보내기], no Always. Owner: "이런거 동기화할때마다 뜨는거야? 극혐인데?"

### Owner decisions (2026-12-09; decided, do not reopen)

1. **No "which folder?" question.** "쓸 수 있으면 로컬을 쓰고 안되면 서버쓰는게 베스트". When the person's computer
   can be used, the AI's runs and file work happen there; when it cannot, on the team server as today.
2. **Trina makes the folder itself**, one per project, at a visible path `~/Trina/<project name>` (like Orca's
   `~/orca/workspaces`), not a hidden folder. A chat with no project gets its own folder. The person can still change
   or unlink it from the header folder icon (PR #1283 makes the chip icon-only; open at the time of writing).
3. **No setting and no choice for the person** ("비개발자는 그게 뭔지도 모를건데.. 근데 서버에서 돌면 내가 노트북을
   닫아도 도니깐 좋긴해"). Trina decides:
   - **Rule 1.** Work that needs this computer (its files, its apps, its signed-in browser, the person's own tools)
     runs on this computer.
   - **Rule 2.** Everything else runs on this computer while it is usable. If the laptop closes, sleeps or goes offline
     mid-run, the work moves to the team server and goes on there, carried by the synced folder. The step says so in
     one plain line ("노트북이 닫혀서 팀 서버에서 이어서 하고 있어요"). When it finishes, the result syncs back down.
   - **Rule 3.** Long work the person explicitly leaves running ("자기 전에 돌려놔") may start on the server.
   - Server runs never die silently: fix why the render stopped, or say why it stopped.
4. **No folder or sync cards** for work inside the chat's folder. A card stays only for something truly outside the
   folder, and that card has "항상 허용" (Always allow) per Rule A.

### What changes for the person

They ask once ("render a 10 s video"). The work runs on their computer in `~/Trina/<project or chat>`, with zero
folder, sync or send cards. The step says, in one quiet word, where it ran. If the laptop closes, the work moves to the
team server and says so in one line. If the server stops a run, the chat says why in plain words and what happens next.

## Current behaviour (with pointers)

| # | What happens today | Where |
|---|---|---|
| C1 | The first `terminal_run`/`terminal_files` of a chat with no linked folder asks the folder question on the run card (up to 4 suggested folders, Choose another, New folder, Cancel). | `desktop/src/main/terminal.ts:732-806` (`runFolder`; the card at `:762-768`), suggestions `folderChoices` `:700-723` and `desktop/src/main/folder-suggest.ts` |
| C2 | New folder: `~/Trina/<name>`, name from the project, or the chat's title only when the person named it; an auto title gives the numbered "새 작업 폴더 1". | `terminal.ts:808-826` (`newForFolder`), `:2251-2271` (`newFolderName`, `newFolderSource`), `desktop/src/common/i18n.ts:461` (`term.newFolderName`) |
| C3 | Local Claude Code asks the same folder question before it starts. | `terminal.ts:650-656` (`chatFolderAsk`) |
| C4 | A chat with no project links a folder of its own (`chat-<id>` key). Team side: `users/<me>/Synced/<title>/`, the title cleaned by `titleSegment`. A room's side chat has nothing to link. | `desktop/src/main/app-window.ts:2069-2093` (`chatProject`), `server/src/sync/chat-folder.ts:1-60` |
| C5 | First link of a folder: empty → the team's files come down, no question. Local files and an empty team folder → "sync-first" (Send?). Both have files → "sync-both" (Combine / Use the team's files). The question waits in the panel; sync stays paused; the run goes on in the unsynced folder. | `desktop/src/main/sync/engine.ts:390-433` (`firstLink`; asks at `:406`, `:415`), panel wiring `terminal.ts:938-941` |
| C6 | `terminal_files` `in` and `out` ask on the run card **every call**, never covered by a rule, no Always. | `terminal.ts:1791-1866` (`in` card `:1813`, `out` card `:1845`), decision [20261201-terminal-shared-heavy-jobs](../../decisions/20261201-terminal-shared-heavy-jobs.md) |
| C7 | The sync before a run, and the turn-start sync, happen only when the chat is the one **shown** in the window. A run for another chat runs with no sync. | `terminal.ts:1885` (`key === this.key`), `:1169` (`turnSync`: `call.chatId !== this.chat` → "not shown") |
| C8 | After a run: a send-only sync, fire-and-forget, and again when the tab is idle. The server's next tool call does not wait for it. | `terminal.ts:1183-1186` (`sendAfterRun`), `:1188-1207` (`idleSoon`) |
| C9 | Turn start: the server asks the app to sync, waits at most 10 s, else tells the AI "not synced". | `server/src/chat/folder-sync-turn.ts:20-49`, `server/src/chat/prompt.ts:777` |
| C10 | `box_shell` in a chat with no project runs in the chat's private **work folder** (`chat:work/`), not in the synced chat folder; a project chat's runs start in the project folder (= the synced root) with scratch in `chat:work/`. So server work and the local folder of a no-project chat are different places. | `server/src/devenv/srt/runner.ts:517-529` (`workFolderAt`), `:538-541` (`scratchOf`), `:598-620` (`spaceAt`) |
| C11 | `box_shell` limits: foreground default 120 s, at most 1800 s; jobs 6 h; dev servers 8 h; memory/CPU from the team's plan via systemd (`MemoryMax`, `CPUQuota`). | `server/src/devenv/tool.ts:56`, `:368`; `runner.ts:73-74`; `server/src/devenv/srt/config.ts:618-647`; `srt/plan.ts:72-85` |
| C12 | How a server run's end is told: to the AI as "Stopped: the time limit (120 s) was reached." / "…ran out of memory (the team limit)." / bare "Stopped." (the turn's abort). The person sees the step only; a stopped answer shows "중지됨" (`chat.stopped`) and its cut steps "여기서 중지됨" (`steps.stopped`) with no reason. | `server/src/devenv/tool.ts:464-467`; `server/src/chat/turn.ts:7485-7494`; `web/src/components/chat/Messages.tsx:965`, `Steps.tsx:307`; `web/src/i18n/ko.ts:826`, `:1083` |
| C13 | What ends a turn as "stopped": Stop (`server/src/routes/chats.ts:1030-1035`), chat deleted (`:698`), a project left or deleted, an account disabled (`server/src/chat/runtime.ts:728-740`), Local Claude Code switched off (`runtime.ts:758-761`). A server restart or update ends it as interrupted (`turn.ts:7479`; the team server potenlab.trina.app follows `dev` and restarts on every dev build). A 15-minute silence ends it as stalled (`turn.ts:241`, `:7475`). | as listed |
| C14 | The AI saves memories when the person "corrects what you did or chose (a wrong … place …)". That is how "run heavy work on dion's MacBook" was saved. Personal memories go into every turn of that person. | `server/src/chat/prompt.ts:498` (`AUTO_MEMORY_REMINDER`), `:492` (`AUTO_MEMORY_RULE`), `server/src/chat/runtime.ts:1362` (`memoriesForPrompt`) |
| C15 | The prompt's "Where you run" says the AI runs on the team server, never on the user's computer; the terminal rules are added only when the terminal tools are offered. | `server/src/chat/prompt.ts:792-813` (`environmentSection`), `:761-771` |
| C16 | The folder panel shows: This computer (computer name, folder, Open in Finder, Change/Choose, Unlink, sync line, first-link question, GitHub line), Git (only in a repository), Claude Code sessions (always, with a "run claude in the terminal" hint when none), Running (with "실행 중인 프로그램이 없어요" when none). | `desktop/src/ui/terminal.ts:363-400`, `:422-428` (`claudeBlock`), `desktop/src/common/i18n.ts:353-355` |
| C17 | A run returns to the AI about 5 s after it starts; a long run keeps going after the answer and is read with `terminal_read`. Quitting the app ends every run. Nothing keeps the computer awake. | `terminal.ts:2092-2108`; decision 20261130-desktop-terminal "Quitting the app ends every process" |
| C18 | Which window a turn uses: the window that sent it (`spec.windowId`); the call checks `call.user === me` on the desktop. A queued message runs with `ready.window ?? t.window_id`. | `server/src/chat/turn.ts:1341`; `server/src/chat/runtime.ts:1046`; `terminal.ts:1167` |
| C19 | Auto mode for local runs is off by default (매번 묻기); the app offers "자동 모드로 바꿀까요?" once. Auto is Claude Code engine only for now; Codex and the API engine ask per command unless an Always rule covers it. | decision [20261206-terminal-auto-mode](../../decisions/20261206-terminal-auto-mode.md) lines 79, 120, 201-203, 280 |
| C20 | GitHub-mode project: Trina's sync never touches the folder; an empty folder refuses the run and tells the person to clone in their own terminal app. | `terminal.ts:1898-1902` |

## Problems (numbered)

Severity: **S1** blocks the task or loses work, **S2** a card or word a non-developer should never see, **S3** polish.
The walk's screenshots are listed in "Walk" below; each problem names its shot when the walk covered it.

| # | What the person sees | Why it is wrong | Sev | Code | Fix (rule) |
|---|---|---|---|---|---|
| P1 | The render on the team server stops partway: "중지됨", no output, no reason. | Work lost with no reason and no next step. The likely causes in code: a foreground `box_shell` hit its 120 s default (C11) and the AI never saw a plain reason on the step; or the turn ended (Stop, a server restart on a dev build, the stall guard) and every running step became "여기서 중지됨" (C12, C13). | S1 | C11, C12, C13 | R10 |
| P2 | The AI rendered on the server although the desktop app was open. | The choice is left to the AI ("prefer"), and it picked the server. | S1 | `prompt.ts:761`, `tools.ts:391-394`, `:427-451` | R1 |
| P3 | To move the work to the Mac, the AI bundles files by hand. | Server work of a no-project chat lives in `chat:work/`, which is not synced (C10); the AI had no way to hand it over. | S1 | C10 | R4.3, R4.5 |
| P4 | The AI saves "무거운 작업은 서버 말고 dion 맥북(로컬 터미널)에서 돌릴 것" as a memory. | A workaround as a personal memory. It goes into every later turn (phone and web too, where the terminal is not offered), names one Mac, and fights the product rule. | S2 | C14 | R11 |
| P5 | The folder question card "어느 폴더에서 할까요?" with three buttons. | The owner: "그냥 해줬으면". A question a non-developer cannot answer well. | S2 | C1 (`terminal.ts:762-768`) | R3 |
| P6 | The new folder is `~/Trina/새 작업 폴더 1`. | Not the chat's name, while the team side calls the same folder "트리숲 10초 소개영상 제작" (C4). Two names for one thing. | S2 | C2 | R3.2 |
| P7 | The panel asks "파일 1개(2 MB)를 팀의 '…' 폴더에 올릴까요?" | The folder was made by Trina and filled by the AI's own run before the link finished (C5: the run goes on in the unsynced folder). Asking to upload the AI's own output is noise. | S2 | C5 (`engine.ts:406`) | R4.1 |
| P8 | 올리기 does nothing. | Broken button. Fixed separately by another agent (not in this plan); R4.1 removes the question for auto folders anyway. | S1 | `engine.ts:406`, panel `terminal.ts:938-941` | referenced only |
| P9 | "Trina AX가 폴더의 이 파일을 팀으로 보내려고 해요 … p10/treesoop-10s.mp4" [안 함] [보내기], no Always, every call. | Raised by the AI's `terminal_files out` (not by the sync), on every call, with no Always (C6). The file is already in a synced folder: the sync would send it anyway. | S2 | `terminal.ts:1845` | R5.1 |
| P10 | The panel's "Claude Code 세션" with "터미널에서 이 폴더에서 claude를 실행한 다음…" | Developer words for a non-developer; asks them to open a terminal, which the product removed. | S2 | `ui/terminal.ts:422-428`, `i18n.ts:355` | R6.3 |
| P11 | "실행 중인 프로그램이 없어요." | An empty section that says nothing useful. | S3 | `ui/terminal.ts:388` | R6.3 (kept as in PR #1283, the owner's choice) |
| P12 | A run for a chat that is not on screen runs with no sync. | Local and team files differ; the AI may work on stale files. | S1 | C7 | R4.2 |
| P13 | Right after a local run, a server tool (read, box_shell) sees the old team copy. | The send after a run is fire-and-forget (C8). | S1 | C8 | R4.2 |
| P14 | The laptop closes or sleeps mid-run: the turn's calls time out; nothing moves to the server. | Rule 2 of the owner's decision is not built. | S1 | C17, `terminal-tools.ts:235-243` | R9 |
| P15 | Closing the app ends every run with no word in the chat. | The person does not know the work stopped. | S2 | C17 | R9.4 |
| P16 | A local command needs a program the computer lacks (ffmpeg, a headless Chrome for HyperFrames, pandoc, typst, python packages): "command not found". | The server has them (`scripts/system/packages.json`), the laptop may not. | S1 | `scripts/system/packages.json` (ffmpeg `:60`, chromium `:120`, hyperframes `:157`, `:331`) | R8 |
| P17 | Each local command asks Run in 매번 묻기 mode, where the server ran with no click. | Local-first turns more runs into cards for people in Ask mode, and for Codex/API engines (C19). | S2 | C19 | R7.2, open question Q1 |
| P18 | A reader of a project nobody linked yet, a GitHub-mode project, a folder refused by the sync: the local folder is not kept in step. | Running locally there would work on different files than the team. | S1 | `terminal.ts:1172`, C20 | R1.3 |

(The walk adds rows P19 onward; see "Walk".)

## Target behaviour: the rules

### R1. Where a turn's work runs

R1.1 **"This computer is usable"** for a turn when all of these hold, checked by the server at turn start
(`server/src/chat/` new `local-first.ts`, built on `terminalOff`):
- the turn was sent from the desktop app (`clientKind === 'desktop'`) by its person, from a window whose app has the
  terminal (not a store build) and is at least the new `TERMINAL_BRIDGE_VERSION_LOCAL_FIRST` (= 9,
  `shared/src/desktop-bridge.ts:142-170`);
- that window's socket is open now (`relay.socketOpen`, `server/src/realtime/call-relay.ts:85`), not the long-poll
  fallback;
- `terminalOff(exec, 'terminal_run') === null` (not Slack, a schedule, a recovered turn, a guest, confidential,
  template, restricted, a sub-agent);
- the app's turn-start answer says the chat's folder is ready or can be made (R3) and is kept in step (R1.3).
The same check works on macOS, Windows and Linux; nothing in it is per-OS.

R1.2 **Which computer.** Only the window that sent the message (C18). One person with two computers: the one they
typed on. A message from the phone or the web app runs on the server, even if a desktop app is open somewhere (owner
brief). A queued message runs on the window of its own author, never another member's (check `runtime.ts:1046`: the
queued turn's window must belong to `q.user_id`; add a test).

R1.3 **Not local** (the turn runs on the server as today, with no card, and the step says "팀 서버"): a project the
person may only read and nobody linked yet (`editorFirst`, `terminal.ts:1172`); a folder the sync refuses (home, a
drive root, app data, a cloud folder); a disk too full for the first download (R3.5). A **GitHub-mode** project
stays local (its code lives in git on the computer; C20 keeps its clone rule).

R1.4 **Rule 1, work that needs this computer**: its files outside the team, its apps, its signed-in browser, the
person's own tools. These run locally whatever the size (today's tools already do: `terminal_*`, the app's browser,
local-app connectors).

R1.5 **Rule 2, everything else**: in a local-first turn the AI's commands run with `terminal_run` in the chat's
folder. `box_shell` stays in the tool list (so a prompt cache and older paths keep working) but the server refuses a
call with a short redirect ("Run it on the user's computer with terminal_run; it is usable now") unless one of these
**server reasons** holds, which the call names in a new optional field `on_server`:
- `computer_gone` (set by the server itself, R9; the AI cannot claim it);
- `missing_program` (R8: the app reported the program missing, or a `terminal_run` of this turn failed with
  "command not found"; the server checks its own record);
- `left_running` (Rule 3: the person said to leave it running, e.g. "자기 전에 돌려놔"; only with `job: true`);
- `team_files_only` (a command that only reads or converts team files outside this chat's folder, e.g. a skill's
  scripts; see R1.7).
A reason only moves the work; every safety rule of `box_shell` stays.

R1.6 **Rule 3** (`left_running`): the AI may start a `box_shell` job (6 h, C11) when the person asked to leave the
work running, and says in one line that it runs on the team server so the laptop may close.

R1.7 **Skills.** A team skill's scripts live in the team files, not in the chat's folder. Until skills come to the
computer (owner direction of 2026-12-01, later), a skill's scripts run on the server (`team_files_only`). Say so in the
skill section of the prompt (`tools.ts:1410`, `skillTools`).

R1.8 **Mid-turn changes.** The place is decided at turn start. It changes once, one way: local → server when the
computer goes away (R9). It never moves server → local mid-turn; the next turn from the desktop starts local and
picks up the files through the sync (R4.5).

### R2. Shared chats, rooms, schedules

R2.1 A shared chat or a shared project chat runs on **the asker's** computer only (today: `terminal-tools.ts:1-8`,
decision 20261201-terminal-shared-heavy-jobs). Never another member's. The others see "Running on Dion's computer".
R2.2 The asker's first terminal use in a shared space shows the existing once-per-person notice
(`confirmSharedTerminal`, `server/src/chat/turn.ts:5674`), then nothing again (memory "shared connector warn once").
R2.3 Scheduled runs, Slack, room apps, a room's @Trina, a room's side chat, phone and web: server, as today.

### R3. The folder Trina makes

R3.1 **When**: lazily, at the first local action that needs a folder (the first `terminal_run`, `terminal_files`,
`terminal_write`, or a Local Claude Code turn) of a chat whose project (or the chat itself) has no folder linked on
this computer. The folder question is removed: `runFolder` (`terminal.ts:732-806`) makes and links the folder with no
card, as `newForFolder` (`:808-826`) does today after the click. `chatFolderAsk` (`:650-656`) does the same. A
linked folder that is gone (moved, deleted, drive unplugged) is made again empty under the same rule and the team's
files come down (no question; the person's moved folder is not searched for).
R3.2 **Where and name**: `~/Trina/<name>` (Windows `%USERPROFILE%\Trina\<name>`, Linux `$HOME/Trina/<name>`).
- A project chat: the project's name.
- A chat with no project: `~/Trina/Chats/<name>`, where `<name>` is the **same title segment the team side uses** for
  `users/<me>/Synced/<title>/` (`titleSegment`, `server/src/sync/chat-folder.ts`), so the two places carry one name
  ("트리숲 10초 소개영상 제작"). The server returns that name with the link answer; the app uses it. A chat whose title is
  not set yet uses the chat's first-message auto title; with none, "Chat <YYYY-MM-DD HHmm>" in the person's language.
  `Chats` keeps many small chat folders out of the project list; its name is localised once (`채팅`, `Chats`, …) and
  never renamed after it exists.
- One cleaning rule on both sides: move `titleSegment` and the device-name check (`badSegment`,
  `server/src/policy/names.ts`) into `shared/src/` and use it in the desktop instead of `safeFolderName`
  (`terminal.ts:2294`): NFC, no `<>:"/\|?*`, no control or invisible characters, no Windows device names (CON, NUL,
  COM1, …), no dot or space at the ends, at most 60 characters (Windows path length).
R3.3 **Ours or not.** The app records each folder it made in `terminal.json` (`saved.made: string[]`, real paths).
A name already taken by a folder that is **not** ours, or ours but linked to another project or team, gets " (2)",
" (3)", … An empty folder that is not ours is also skipped (it may be the person's). Never write into a folder we did
not make unless the person picked it.
R3.4 **Cloud folders.** Never make it inside a folder a cloud app syncs. Extend `cloudFolder` (`terminal.ts:2216`)
for Windows: the real paths in `%OneDrive%`, `%OneDriveCommercial%`, `%OneDriveConsumer%`, and a home folder that is
itself redirected there; Mac: `~/Library/Mobile Documents`, `~/Library/CloudStorage` (today); Linux: none known. If
`~/Trina` itself is a cloud folder or a link into one, local-first is off for that computer (R1.3) and the step says
so once in plain words.
R3.5 **Disk space.** Before the first link the app checks free space (`fs.statfsSync`) against the team folder's size
(the link answer gives it) plus 1 GB. Not enough: no folder is made; this turn runs on the server; the step's line says
"이 컴퓨터에 공간이 부족해서 팀 서버에서 해요". A sync that hits ENOSPC later stops with the existing `Off` reason and
the turn falls back to the server for that run.
R3.6 **Rename of a project or chat**: the folder keeps its name (moving a folder under a running program breaks it).
The panel shows the folder's own name. Not renamed later either (Orca does the same).
R3.7 **Change / Unlink** in the folder panel stay. Unlink: the next local action makes a new folder (R3.1), so
"Unlink" reads "이 폴더 연결 끊기 (다음에 새 폴더를 만들어요)". A folder the person picked with Change keeps today's
first-link questions (Send / Combine); only folders in `saved.made` skip them (R4.1).
R3.8 **Two teams, one person**: two projects named alike get " (2)". The team's name is not in the path (owner:
`~/Trina/<project name>`).

### R4. Files: one set of files on both sides

R4.1 **First link of an auto-made folder is silent.** In `firstLink` (`engine.ts:390-433`) a folder in `saved.made`
never asks: empty → the team's files come down; files only here and an empty team folder → sent; both → Combine
(nothing deleted; a differing file keeps this computer's as the new version and the team's in version history). The
link is made **before** the first run writes anything (R3.1 links right after the folder is made), so the case in P7
cannot happen; Combine covers a crash in between.
R4.2 **Sync moments, in order** (the same on every OS):
1. Turn start: full sync of the chat's folder, by the **chat's key, not the shown chat** (fix C7 at `terminal.ts:1169`
   and `:1885`), waiting up to 10 s as today. A first link that is still downloading does not block the turn: the AI
   is told which files are not here yet, and the first `terminal_run` waits for them (step line "팀 파일을 이 컴퓨터로
   받는 중 (N MB)").
2. Before each `terminal_run` / `terminal_files` / `terminal_write`: full sync (today, `:1905`), any chat.
3. After each local run: send, as today (`sendAfterRun`), and the app marks the folder "unsent" until that send
   finished.
4. Before any **server** tool that reads or writes inside the chat's synced root (team `read`, `write`, `edit`,
   `edit_files`, `copy_files`, `box_shell` with a server reason) in a local-first turn: the server asks the app to
   flush (a `FOLDER_SYNC_CALL` with `{ sendOnly: true }`), waiting up to 10 s. If it cannot, the AI is told the
   computer's last changes are not on the team yet.
5. After a server tool wrote into the synced root: the app receives at the next moment 2, and once at turn end (a
   receive-only `FOLDER_SYNC_CALL`), so Finder shows the result when the answer ends.
R4.3 **Server runs work in the synced folder.** In a chat with a synced root, `box_shell` starts in that root for a
no-project chat too (today it uses `chat:work/`, C10; change `spaceAt`, `runner.ts:598-620`, to use the chat root from
`chatRootOf` when one exists). Scratch (downloads, caches) stays in `chat:work/`. So a run that moves between the
server and the computer finds the same files.
R4.4 **Secrets do not leave.** The sync already skips `.env*`, `.git`, `node_modules` and other build folders
(`shared/src/manifest/walk.ts:13-17`). Add to the send side only: private keys and key stores (`id_rsa*`,
`id_ed25519*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `.npmrc`, `.netrc`, `.pypirc`). They stay on the computer and the
panel's sync line names them once ("이 컴퓨터에만 둔 파일 2개"). Test with a `.pem` in an auto folder.
R4.5 **Handing work over.** Moving between the server and the computer is the sync, never a zip. The prompt says:
"Files in this chat's folder are the same on the user's computer and on the team server after each sync. Never zip,
bundle or copy work files to move them between the two." (P3)

### R5. Cards

R5.1 **No card inside the chat's folder.** `terminal_files` in a private chat or the person's own project: no card for
`in` (team files the person can read, written new with `wx` into the folder) and none for `out` (a file of the folder
to where the chat saves files). Remove the asks at `terminal.ts:1813` and `:1845` for those chats; the server's checks
(`planTerminalFiles`, read permission, safety check, the wider-audience card where more people would see it) stay. In
a folder that is synced, the prompt tells the AI not to use `terminal_files out` at all (the sync sends it) and gives
the team path instead.
R5.2 **Shared space**: the once-per-person notice of R2.2, nothing per file.
R5.3 **Outside the folder.** A run whose line leaves the folder (`cdTargets`, `common/terminal-rules.ts`) keeps its
card. That card offers 항상 허용 scoped to that exact outside folder (Rule A: "Always allow is final", owner
2026-11-11..23). The whole-home-folder walk keeps its no-Always card (decision 20261206-chat-folder-first, review B7);
see open question Q2.
R5.4 **No folder card, no sync card, no send card** for an auto folder (R3, R4.1, R5.1). The sync's "large delete"
question stays (it protects the team's files from a local mistake).

### R6. What the person sees

R6.1 **Where it ran**: one quiet word on each run step, after the plain words: "이 컴퓨터" or "팀 서버"
(`terminal-tools.ts` step label; `box_shell`'s step in `server/src/devenv/tool.ts`). No new card, no banner.
R6.2 **Opening the folder**: the header folder chip (PR #1283) opens the panel; its first row opens the folder in
Finder / Explorer / Files (today's `Open in …`, `ui/terminal.ts:376`).
R6.3 **The folder panel, lean**: the folder's name (and path, mono, cut in the middle), Open in Finder / Explorer /
Files, Change, Unlink, then Running as in PR #1283. The sync line only when something needs the person (a problem,
files kept on this computer). Git only in a git repository (as today). **Claude Code sessions**: shown only when this
folder has at least one session (the person runs `claude` themselves); the empty hint "터미널에서 … claude를 실행한
다음…" is removed; Home's list stays (decision 20261208-claude-session-home). Recommendation: show-when-used, not move.
R6.4 The run card for an asked run keeps today's look (decision 20261207-run-card-follows-claude-code).

### R7. Safety (unchanged rules, stated for local-first)

R7.1 Every local run keeps the approval rules of today: the person's Always rules, Claude Code's read-only set, Auto
mode where it is on, the run card where neither covers it; received code asks once; a GitHub line that pulls and runs
asks. Nothing here loosens a rule except R5.1 (file copies inside the folder) and R5.3 (Always on the outside-folder
card).
R7.2 **Kept inside `~/Trina/<name>`**: each run starts in the folder (`runFolder`); a line that leaves it (`cd`, `..`,
an absolute path outside, `~`) is never run with no click (`decide`, `cdTargets`); `~/Trina` itself is outside every
chat's folder, so one project's run cannot read another's without a card; the folder is checked by real path at each
run (a symlink swap is caught: `realFolder`); `terminal_files` refuses hidden files, `node_modules`, `.git`, symlinks
and hard links (`outFile`, `terminal.ts:2225`).
R7.3 **Another member's computer**: a call goes only to the sending window (`spec.windowId`), the app checks
`call.user === me` (`terminal.ts:1167`), and a call without a person is refused. A test covers a queued message in a
shared chat (R1.2).
R7.4 The AI's description never becomes the card's own warning (today, `cardDescription`).

### R8. A program the computer lacks

Options: (a) install it from `scripts/system/packages.json` on the person's computer, (b) run that one command on the
server, (c) ask.
**Recommendation: (b)**, no card. `packages.json` lists Debian packages and Linux/Mac downloads for servers and the
office Mac; it has no Windows entries, and installing needs admin rights (Windows UAC, `sudo` on Linux) a
non-developer should not be asked for. Asking adds a card the owner does not want.
- The app checks at turn start which of a short list is on PATH (absolute PATH entries only, as git is found,
  decision 20261208-folder-side-panel): `ffmpeg`, `ffprobe`, `node`, `npx`, `python3` (Windows `py`), `pandoc`,
  `typst`, `git`, and a Chrome/Edge/Chromium the person has. It sends the missing names in the turn-start answer.
- The prompt says which are missing and that a command needing one runs on the team server (`on_server:
  'missing_program'`). A `terminal_run` that ends with "command not found" (exit 127; Windows "is not recognized")
  records the program; the next `box_shell` for it is allowed.
- The files go up first (R4.2 step 4) and the result comes down at the end (step 5). The step says "팀 서버" (R6.1).

### R9. Laptop closes, sleeps, goes offline, app closes

R9.1 **Keep awake while a run works.** While an AI run is busy the app holds `powerSaveBlocker.start('prevent-app-suspension')`
(Electron, all three OSes) and releases it when the run ends. A closed lid still sleeps on most laptops; this only
stops idle sleep.
R9.2 **The computer goes away mid-turn** (socket closed for 30 s, or a call gets `noWindow`): the server marks the turn
`computer_gone`, stops sending terminal calls, and tells the AI: what was running there, when the folder was last
fully sent, and to continue on the team server from the synced folder. A process half done in memory (a render in
progress, a dev server, a download) cannot move: it **restarts on the server from the last saved files**. The step
says one line: "노트북이 닫혀서 팀 서버에서 이어서 하고 있어요" (en "Your computer went to sleep, so this goes on on
the team server"). Files changed on the computer after its last send are not on the server; the AI is told which run
may have left some, and says so plainly if the result depends on them.
R9.3 **The computer comes back** while the server is doing the work: the app is told the run was taken over (call id)
and stops it (Ctrl-C, then the run's job object / session) before its next sync, so it sends nothing new; a file both
sides changed follows the sync's existing conflict rule (both versions kept; verify for binary files in
`engine.ts` `send`/`receive` and add a test). When the server's run ends, the result syncs down (R4.2 step 5, or the
next sync).
R9.4 **The app is closed** (quit) while a run works: runs end as today (no orphan processes). The server sees the
window go (R9.2) and continues on the server; the step says "앱이 닫혀서 팀 서버에서 이어서 하고 있어요".
R9.5 **The run outlived its turn** (a long local run left going after the answer) and then the laptop closes: no turn
is running to take it over. The server starts a short follow-up turn for the person (kind `handoff`, like a scheduled
run: server tools only, no cards possible; anything needing a card stops and says so) with the run's line and the
folder's last sync point, which restarts it on the server. Recommendation: build this in its own PR (PR 7) after the
rest; until then, the step says "이 컴퓨터가 꺼져서 멈췄어요. 다시 켜면 이어서 해요" and the run goes on when the
computer wakes (a sleeping process resumes).
R9.6 Server → local: never mid-run (R1.8). A server job (Rule 3) finishes on the server; its result syncs down.

### R10. A server run never stops silently

R10.1 The step of a stopped `box_shell` run carries its reason and the person sees it in plain words:
- time limit: "2분 제한에 걸려 멈췄어요. 백그라운드 작업으로 다시 시작해요" (and the AI is told to rerun it as a job,
  `job: true`, 6 h). Raise the foreground default for media and build lines? No: the right fix is the job mode, which
  has no 30-minute cap and notifies at the end; the tool's description and the prompt say "a render or build over a
  minute or two: always `job: true`" (`tool.ts:58`).
- memory: "팀 서버의 메모리 한도(N GB)를 넘어서 멈췄어요" with the limit from the plan (`plan.ts:72`).
- the answer stopped (Stop, a server restart or update, the stall guard): the cut step says why instead of "여기서
  중지됨": "중지를 눌러서", "서버가 업데이트되어서", "15분 동안 응답이 없어서", and a server restart says that a job
  that was running is lost and offers "다시 하기" through the AI's next answer (no new card).
R10.2 A job that a server restart killed (`interrupted`, `server/src/devenv/request-outcome.ts:35`) is told to the
person on its step, not only to the AI.
R10.3 Confirm the owner's case: on potenlab.trina.app read (read-only) the turn's `turns.status`, `turns.stop_reason`,
the message's `error`, and the `dev_env.command` audit row's `result.error` for that chat (`tool.ts:541`). Record the
real cause in the PR. (This plan could not read that server.)

### R11. Memories about where to run

R11.1 The prompt's "Where you run" says: "Where your commands run is decided by the app for each answer. A memory
about where to run work (a computer, the server) does not apply." Add to `AUTO_MEMORY_REMINDER` (`prompt.ts:498`):
"Never save where work runs (a computer, the team server, a terminal): the app decides it."
R11.2 The saved memory of the owner's case: ask the owner, then delete it in Settings › Memory (or the developer does
it with the owner's OK). Recommendation: ignore such memories by the prompt rule (R11.1) and delete this one; do not
build a filter that edits memories.

### R12. Engines

The routing is in the team tools, so it is the same for Claude Code, Codex and the API engine on the server. Codex
runs `-s read-only` with the team MCP (`server/src/engine/codex.ts:183-209`): no change. Auto mode stays Claude Code
only (C19). Local Claude Code (`local-claude`, decision 20261208-dev-mode-local-claude) already runs entirely on the
computer: it gets the auto folder (R3.1) instead of the folder question; its rules do not change.

### R13. Migration

- Folders linked today keep their link; nothing moves. `saved.made` starts empty, so a folder picked or made before
  keeps the first-link questions (Send / Combine) until linked.
- Folders made by today's "New folder" under `~/Trina` are not marked as ours (we cannot tell): they behave as picked.
- An older team server (no `on_server`, no local-first): the app still makes the folder with no card (R3 is desktop
  only); routing stays the AI's choice. An older app (bridge < 9): the server does not run local-first; the app asks
  the folder question as today.
- Folder questions are never stored in chat history (they live on the app's own card); a past step "답이 없어서 실행하지
  않았어요" still renders. Nothing to migrate in the database. No migration file (highest on dev: 708).

## Scope

In: R1-R13. Out: skills' scripts on the computer (R1.7, later); an Admin "server only" team policy (Q3); installing
programs on the person's computer (R8); renaming folders after a project rename (R3.6); Auto mode for Codex/API
(separate plan); the 올리기 bug (another agent).

## Steps (PR split, in order)

Each PR: plan link, `changes/<topic>.md`, its decision file, version impact. PR 1 and 2 are desktop-only and can ship
before the server PRs; the rest follow in order.

1. **PR 1: no folder, sync or send cards** (desktop + one server line). R3 (auto folder, name, ours, cloud, disk), R4.1
   (silent first link for auto folders), R5.1-R5.4 (no `terminal_files` card in private chats and own projects; Always
   on the outside-folder card), C7 fix (sync by chat key), `chatFolderAsk` (C3), bridge version 9 (`autoFolder`). The
   server sends the chat folder's team name with the link answer (R3.2). Decision file
   `docs/decisions/<date>-auto-project-folder.md` superseding
   [20261206-chat-folder-first](../../decisions/20261206-chat-folder-first.md) (and the "asked every time" part of
   20261201-terminal-shared-heavy-jobs for `terminal_files`); change the old file's Status line. Version: **minor**
   (a visible change; no protocol break).
2. **PR 2: lean folder panel** (desktop). R6.2, R6.3: name, Open, Change, Unlink, Running (as #1283); sync line only
   on a problem; Claude Code sessions only when the folder has one; the empty hint removed. Updates decision
   20261208-folder-side-panel ("Rule, the sections") by a new file. Version: **minor** (visible).
3. **PR 3: local-first routing** (server + shared). R1, R2, R6.1, R11, R12: `local-first.ts`, the `on_server` field and
   gate in `box_shell`, the new "Where you run" for local-first turns (replacing `TERMINAL_HEAVY_JOBS_RULE`), the
   memory lines, the step's "이 컴퓨터 / 팀 서버" word, the queued-message window check. Decision file
   `<date>-local-first-runs.md`. Update docs/CONNECTIONS.md "Where the surfaces are" (the desktop terminal bullet at
   line 91: commands run on the asker's computer first). README "One team brain" only after it ships (memory
   skills-run-in-own-terminal). Version: **minor**.
4. **PR 4: one set of files** (desktop + server). R4.2 steps 1-5 (flush before server tools, receive at turn end, first
   link that keeps downloading), R4.3 (`box_shell` in the chat root), R4.4 (secrets kept local), R4.5 (no-bundling
   line). Version: **minor** (new optional call args).
5. **PR 5: missing programs** (desktop + server). R8: the PATH check, the turn-start report, exit-127 detection, the
   `missing_program` gate. Version: **minor**.
6. **PR 6: server stops say why** (server + web). R10.1-R10.2: reasons on steps and on the stopped answer, the job-mode
   rule in the tool description and prompt, i18n in the five app languages (en, ko, ja, es, zh; and id where the web
   has it). Version: **patch** (a fix of what is shown).
7. **PR 7: laptop closes mid-run** (desktop + server). R9.1-R9.4 (keep awake, `computer_gone`, take over, stop on
   return, app closed), then R9.5 (the follow-up `handoff` turn) as a second commit or PR 7b. Decision file
   `<date>-run-handover.md`. Version: **minor**.

## Decisions

New files (each with its PR): `<date>-auto-project-folder.md` (PR 1, supersedes 20261206-chat-folder-first and the
`terminal_files` card rule of 20261201-terminal-shared-heavy-jobs), `<date>-folder-panel-lean.md` (PR 2, changes
"Rule, the sections" of 20261208-folder-side-panel), `<date>-local-first-runs.md` (PR 3, changes the heavy-jobs rule
of 20261201-terminal-shared-heavy-jobs), `<date>-run-handover.md` (PR 7).

**Rejected alternative: a personal setting "AI 작업 실행 위치: 자동 / 항상 팀 서버".** The owner first leaned to it
("서버에서 도는것도 옵션을 줘야하나.."), then dropped it: "비개발자는 그게 뭔지도 모를건데". The good part of the
server (it keeps going when the laptop closes) is kept by R9 without a choice.

## Risks

- Security: R5.1 removes a card on file copies inside the folder; the server's own checks stay (read permission,
  safety check, wider-audience card). R5.3 adds an Always on the outside-folder card; the home-folder walk keeps its
  floor. A compromised team server could already ask the app for runs (accepted in Auto mode, decision
  20261206-terminal-auto-mode); local-first sends more runs that way, all still behind the app's own rules.
- Secrets: R4.4 narrows what the sync sends; files with other names that hold secrets still sync, as today.
- Disk: a big project comes down whole on the first local run (R3.5 checks space; the sync's large-file rules stay).
- Windows: `%USERPROFILE%\Trina`, OneDrive redirection (R3.4), device names and path length (R3.2), `py` vs `python3`,
  PowerShell's "is not recognized" (R8), job objects for stopping (R9.3). Linux: `$HOME/Trina`, no cloud check needed.
- Cards: P17 / Q1, Ask mode may show more Run cards than server runs did.
- Five app languages for every new line (desktop `desktop/src/common/i18n.ts`, server `server/src/chat/i18n.ts`, web
  `web/src/i18n/`).
- No migration file.

## Tests

Checks for every PR: `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, the
area's unit tests, and for UI changes the desktop e2e on macOS and Windows (memory windows-qa-pc, with the
coordinator's clearance) and Linux.

- PR 1: `tests/unit/e-run-card.test.ts` (no folder question; names: project, chat title as the team's, Korean,
  device names, 60 characters, " (2)" for a folder not ours, empty folder not ours skipped, cloud folder refused,
  OneDrive env paths on Windows), `tests/unit/e-folder-sync.test.ts` and `e-folder-sync-edges.test.ts` (auto folder:
  empty, local-only, both → no question; a picked folder still asks), `tests/unit/e-terminal*.test.ts` (sync of an
  unshown chat; `terminal_files` with no card in a private chat; the outside-folder card offers Always; home walk
  does not), `desktop/e2e/terminal-ai.spec.ts` and `folder-sync.spec.ts` (first run in a new chat: zero cards to a
  synced file), Local Claude Code start with no question.
- PR 2: `desktop/e2e/folder-side-panel.spec.ts` (rows present and absent; Claude section only with a session),
  `web/test/unit/folder-chip-open.test.tsx`.
- PR 3: server unit tests for `local-first.ts` (each condition of R1.1; phone; Slack; schedule; store build; old
  app), the `box_shell` gate (refused without a reason; each reason; `computer_gone` only from the server), the prompt
  (local-first "Where you run"; memory lines), a queued message in a shared chat never reaches another member's
  window, step words "이 컴퓨터 / 팀 서버", a Codex-engine and an API-engine turn routed the same.
- PR 4: flush before a server read after a local run (the server reads the new file), receive at turn end, `box_shell`
  in a no-project chat works in the synced chat root, `.pem` and `id_rsa` stay local, two computers of one person
  (`tests/unit/e-folder-sync-two-computers.test.ts`).
- PR 5: missing `ffmpeg` → the command runs on the server with no card; exit 127 / Windows "is not recognized"
  detection; the step says "팀 서버".
- PR 6: each stop reason's words on the step and the answer (timeout, oom, Stop, update, stall, a killed job), all
  five languages.
- PR 7: keep-awake held and released; socket closed mid-run → server takes over with the line; the app returns → the
  local run is stopped and sends nothing new; app quit mid-run; a run that outlived its turn (7b); binary file changed
  on both sides keeps both.
- The owner's case end to end (after PR 1-6): "트리숲 소개영상 hyperframe으로 10초짜리 만들어봐" in a private desktop
  chat: zero folder, sync and send cards; runs on the computer; the mp4 is in `~/Trina/Chats/<title>/` and in the
  team's `내 파일 › 동기화 › <title>`; no memory saved about where to run. Then the same with the laptop put to sleep
  mid-render (after PR 7).

## Open questions (only where the code forces a choice)

- **Q1. More Run cards in 매번 묻기 mode.** Server runs needed no click; local runs ask unless an Always rule, the
  read-only set or Auto mode covers them (C19). The owner said the approval rules stay. Recommendation: keep the rules;
  show the existing "자동 모드로 바꿀까요?" offer at the person's first local run (Claude Code engine), and for Codex
  and the API engine rely on 항상 허용 until their Auto mode ships.
- **Q2. The whole-home-folder walk card has no Always** (decision 20261206-chat-folder-first, review B7), while Rule A
  says every card gets one. Recommendation: keep it without Always (it reads every file the person has; the AI is told
  never to do it), and give every other outside-folder card 항상 허용 scoped to that folder (R5.3).
- **Q3. A team-wide "서버만" policy for admins.** Not built. Recommendation: wait until an admin asks; it would be one
  switch in Admin that makes R1.1 false for the team.
- **Q4. A long local run that outlived its answer when the laptop closes (R9.5).** Recommendation: build the follow-up
  `handoff` turn in PR 7b; until then the step says it stopped and resumes when the computer wakes.

## Walk

(Filled in from the hands-on walk of the desktop app against a QA copy; see below.)

## Result

Filled in at the end of each PR.
