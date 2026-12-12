# The AI just does it: no folder or sync cards, this computer first, the server when it is not usable (handoff)

- Date (UTC): 2026-12-09 02:33
- Branch: `docs/plan-local-first-auto-folder` (this plan only; each PR below has its own branch)
- Status: draft (handoff to the developer who builds it; nothing here is built yet)
- Where: desktop (`desktop/src/main/terminal.ts`, `desktop/src/main/sync/`, `desktop/src/ui/terminal.ts`), server
  (`server/src/chat/`, `server/src/devenv/`), web (steps). Why: the owner decided how the AI's work on a computer
  should feel for non-developers (see docs/REPOSITORY-RULES.md)
- Version impact: minor overall (visible changes, optional bridge fields, no protocol break). Per PR below.

A developer who was not in the conversation builds from this. Pointers are `file:line` on `origin/dev` `561be744c8`
(2026-12-09); search for the quoted names if lines drift. Scope is for non-developers only (owner: "비개발자를
위한걸로 가자. 너무 많이 간거 같아"); developer topics are in the appendix.

## Goal

### The owner's real case (2026-12-09)

In a private desktop chat the owner (Dion) asked "트리숲 소개영상 hyperframe으로 임팩트있게 10초짜리 만들어봐".

1. The AI rendered on the **team server**; the answer ended "중지됨" with no reason and no file.
2. "영상 렌더링 너 서버에서해? 왜 로컬에서 안하고?" The AI saved a memory ("무거운 작업은 서버 말고 dion
   맥북(로컬 터미널)에서 돌릴 것") and started bundling the work files by hand to move them.
3. The first local run asked "어느 폴더에서 할까요?" [다른 폴더 고르기] [새 폴더 만들기] [취소]. Owner: "폴더
   고르는게 너무 많아 그냥 해줬으면 좋겠는데".
4. The new folder was `~/Trina/새 작업 폴더 1`, not the chat's name.
5. The panel asked "파일 1개(2 MB)를 팀의 '내 파일 › 동기화 › 트리숲 10초 소개영상 제작' 폴더에 올릴까요?"; 올리기
   did nothing (another agent fixes that bug).
6. The panel showed "Claude Code 세션 … 터미널에서 이 폴더에서 claude를 실행한 다음…" and "실행 중인 프로그램이
   없어요". Owner: "굳이 저걸 저렇게 보여줘야하나? 그냥 지가 하지?"
7. A card: "Trina AX가 폴더의 이 파일을 팀으로 보내려고 해요 … p10/treesoop-10s.mp4" [안 함] [보내기], no Always.
   Owner: "이런거 동기화할때마다 뜨는거야? 극혐인데?"

### Owner decisions (2026-12-09; decided)

1. No "which folder?" question. Trina makes `~/Trina/<project name>` or `~/Trina/Chats/<chat name>` itself (visible, like Orca's
   `~/orca/workspaces`); the person can change or unlink it from the header folder icon (PR #1283).
2. No cards for work inside that folder. Only out-of-folder work asks, and that card has 항상 허용 (Always allow is
   final, Rule A). Exceptions kept: a teammate's changed code (R3.5), runs in 매번 묻기 mode (Q1), and the
   whole-home-folder walk (Q2).
3. The folder panel shows the folder name, Open in Finder / Explorer, Change, Unlink; running programs only when
   something runs.
4. Renders run as background jobs; any stop says why in plain words; a finished render is attached to the chat.
5. Where it runs: "쓸 수 있으면 로컬을 쓰고 안되면 서버쓰는게 베스트", by product rule, with no setting
   ("비개발자는 그게 뭔지도 모를건데") and no memories about it. Laptop closed: the server carries on where possible,
   with one line.

### Target

One message ("10초 영상 만들어줘"); zero folder, sync and send cards; the result arrives as a file card by itself.
Today the walk counted 2 messages, 5 clicks and 3 cards (see "Walk").

## Current behaviour (with pointers)

| # | Today | Where |
|---|---|---|
| C1 | The first `terminal_run`/`terminal_files` of a chat with no folder asks the folder question. | `desktop/src/main/terminal.ts:732-806` (`runFolder`, card `:762-768`) |
| C2 | "New folder": `~/Trina/<name>`; a chat's title only when the person named it, else "새 작업 폴더 1". The team side names the same chat folder `users/<me>/Synced/<title>/` (`titleSegment`, 80 characters). | `terminal.ts:808-826`, `:2251-2271`; `desktop/src/common/i18n.ts:461`; `server/src/sync/chat-folder.ts:39-60` |
| C3 | First link: empty folder → no question; local files + empty team folder → "Send?"; both → Combine / Use the team's (Combine flags the whole folder as received code). | `desktop/src/main/sync/engine.ts:390-433` (asks `:406`, `:415`; flag `:427`) |
| C4 | Received code: a received change to a non-media file this computer did not send flags the folder; the next run asks with no Always. | `engine.ts:10-18`; `terminal.ts:1928-1975` |
| C5 | Large deletes ask above a count or share. | `engine.ts:550-552` |
| C6 | `terminal_files` `in` / `out` ask on every call, no Always. | `terminal.ts:1791-1866` (`:1813`, `:1845`) |
| C7 | Syncs follow the chat on screen only (a run for another chat is not synced). | `terminal.ts:1169`, `:1885`, `:869-892` |
| C8 | `box_shell` (the server) in a chat with no project works in `chat:work/`, not the synced chat folder. | `server/src/devenv/srt/runner.ts:517-541`, `:598-620` |
| C9 | Server limits: a command 120 s by default (max 1800 s); a job 6 h; Team plan 3 GiB with no swap (OOM kill). | `server/src/devenv/tool.ts:56`, `:58`, `:368`; `runner.ts:73`; `scripts/image/files/mycel-devenv-boot:15-22` |
| C10 | A time or memory stop fails the step with a reason only the AI reads ("Stopped: the time limit (120 s)…"); disk and other stops say only "Stopped.". A bare "중지됨" on the answer means the turn was stopped (Stop, chat or project changed, account disabled). | `tool.ts:464-467`; `runner.ts:1302`; `server/src/chat/turn.ts:7475-7494`; `web/src/i18n/ko.ts:826`, `:1083` |
| C11 | A local run returns about 5 s after it starts; when it ends later, nothing reaches the chat. Quitting the app ends it silently. | `terminal.ts:2092-2108`; `web/src/components/chat/Steps.tsx` |
| C12 | The AI picks server or computer itself ("prefer the user's computer for heavy work"). | `server/src/chat/prompt.ts:761`, `:792-813` |
| C13 | Memories: the AI saves one when the person "corrects … a place"; memories go into every turn. | `prompt.ts:498`; `server/src/chat/runtime.ts:1362` |
| C14 | The panel: computer name, folder, Open, Change, Unlink, sync line, first-link question, GitHub line, Git, Claude Code sessions with a "run claude in the terminal" hint, Running with "실행 중인 프로그램이 없어요". | `desktop/src/ui/terminal.ts:363-400`, `:422-428`; `i18n.ts:353-355` |
| C15 | Whose computer: only the sending window; the relay is keyed by person and window; the app checks the person. | `turn.ts:1341`; `server/src/realtime/call-relay.ts:85-121`; `terminal.ts:1167` |
| C16 | The sync never sends `.env*`, `.git*`, keys (`*.pem`, `*.p12`, `id_rsa*`, `id_ed25519*`), `.npmrc`, `.netrc` (not `*.key`: Keynote). | `shared/src/manifest/exclude.ts:30-50` |

## Problems

S1 blocks the task or loses work; S2 a card or word a non-developer should not see; S3 polish. Screenshots: "Walk".

| # | What the person sees | Why | Sev | Fix |
|---|---|---|---|---|
| P1 | Server render ends "중지됨", no reason, no file. | Step stops (2-min cap or 3 GiB OOM) are told only to the AI; the bare "중지됨" means the turn was stopped. | S1 | R6 |
| P2 | The AI rendered on the server with the desktop app open. | The AI chooses (C12). | S1 | R1 |
| P3 | The AI bundles files by hand to move work. | Server work of a no-project chat is not in the synced folder (C8). | S1 | R4 |
| P4 | A memory "run heavy work on dion's MacBook". | A workaround memory in every later turn (C13). | S2 | R1.5 |
| P5 | "어느 폴더에서 할까요?" | C1. | S2 | R2 |
| P6 | `~/Trina/새 작업 폴더 1`. | Two names for one folder (C2). | S2 | R2 |
| P7 | "파일 1개(2 MB)를 … 올릴까요?" | The AI's own output in a folder Trina made (C3). | S2 | R4.1 |
| P8 | 올리기 does nothing. | Another agent's fix; R4.1 removes the question. | S1 | — |
| P9 | The send-file card on every call, no Always. | C6; the sync sends the file anyway. | S2 | R3.1 |
| P10 | "Claude Code 세션 … claude를 실행한 다음…" | Developer words (C14). | S2 | R5 |
| P11 | "실행 중인 프로그램이 없어요." | Empty section (C14). | S3 | R5 |
| P12 | A render finishes; nothing in the chat; the person must ask again and press 보내기. | C11. | S1 | R6.3 |
| P13 | The step shows ✓ while the render still runs. | C11. | S2 | R6.3 |
| P14 | The app quit mid-render: the file is never made; the chat still says it is rendering. | C11. | S1 | R7 |
| P15 | Laptop closed mid-run: nothing moves to the server. | Not built. | S1 | R7 |
| P16 | Run card words: "앱이 이 명령을 다 확인하지 못했어요. 자세히에서 명령을 확인해 주세요.", the command open. | Asks a non-developer to check a command. | S2 | R3.4 |
| P17 | A member's card: "지난번 실행 뒤에 팀에서 … 파일을 바꿨어요. … 편집기는 팀에서 받은 설정 파일을…" | The received-code card in jargon (C4). | S2 | R3.5 |
| P18 | The AI's own team-tool writes come down as "received code" and the next run asks. | C4. | S1 | R3.3 |
| P19 | A render that makes and deletes frames raises the large-delete card. | C5. | S2 | R4.3 |
| P20 | With only the team server down: "…인터넷 연결을 확인해 주세요". | Blames the person's internet (`web/src/i18n/ko.ts:156-157`). | S3 | R7 |
| P21 | A run for a chat not on screen is not synced. | C7. | S1 | R4.2 |

## Rules

### R1. Where the work runs

R1.1 **This computer, when it is usable**: the message was sent from the desktop app (not a store build) by its
person, the window is connected, the chat is not Slack, scheduled, a guest's, confidential or a room's side chat
(today's `terminalOff`, `server/src/chat/terminal-tools.ts:37-51`), and the app answers a new turn-start call
(`LOCAL_READY_CALL`, at most 5 s, sent even for a chat with no folder yet) that the chat's folder exists or can be made
and is kept in step. Else **the team server**, as today. Same rule on macOS, Windows and Linux.
R1.2 Not local: a project the person may only read; a GitHub-mode project whose folder is empty; not enough disk or a
first download over 2 GB (the folder fills in the background; later turns are local).
R1.3 Only the sending window, never another member's computer (C15). Phone and web: the server.
R1.4 In a local turn, `box_shell` (the server) is refused with "the user's computer is usable" unless the server
itself sees a reason: the computer went away (checked at every call), a local run failed to start or went unanswered
for 3 minutes (never a run the person declined), a program the computer lacks (`ffmpeg`, a Chrome, `pandoc`, …: the
turn-start call reports them, checked in the run's login shell; on Windows `where.exe` without the Store stubs; or a
run ended "command not found"), or the person asked to leave it running ("자기 전에 돌려놔": a server job). A team
skill's scripts run on the server. The reason shows on the step.
R1.5 "Where you run" in the prompt says which place does the work this answer; it adds: "Where your commands run is
decided by the app for each answer. A memory about where to run work does not apply." `AUTO_MEMORY_REMINDER`
(`prompt.ts:498`) adds: "Never save where work runs (a computer, the team server, a terminal)." The owner's existing
memory is deleted with the owner's OK.
R1.6 Each run step ends with one quiet word: "이 컴퓨터" or "팀 서버". No card, no banner.

### R2. The folder Trina makes

R2.1 At the first local action of a chat with no folder linked on this computer, `runFolder` makes and links the
folder with no card (what "새 폴더 만들기" does today, `terminal.ts:808-826`), **before** the run writes anything.
Local Claude Code's start (`chatFolderAsk`, `:650-656`) does the same. A linked folder that is gone is made again and
the team's files come down.
R2.2 **Name**: a project chat: `~/Trina/<project name>`; a chat with no project: `~/Trina/Chats/<name>` where
`<name>` is the name the server gives the team folder (`users/<me>/Synced/<title>/`), returned with the link, so both
sides say "트리숲 10초 소개영상 제작". Cleaned by the server's `titleSegment` and `badSegment` moved to `shared/src/`
(no `<>:"/\|?*`, no control characters, no Windows device names, at most 80 characters; on Windows a path over 240
characters is cut at a word). A chat with no title yet: "Chat <date time>", renamed once while still empty. Windows:
`%USERPROFILE%\Trina`; Linux `$HOME/Trina`.
R2.3 The app records the folders it made (`terminal.json`, `saved.made`); a name taken by a folder not ours gets
" (2)"; two people signed in on one computer get their own (`projectKey` gains the person, `terminal.ts:200`).
R2.4 Never inside a cloud folder (extend `cloudFolder`, `terminal.ts:2216`, for OneDrive on Windows); if `~/Trina`
itself is a link or a cloud folder, the app does not make the folder there and the step says so once; from PR 5,
local is off for this computer (R1.1).
R2.5 A renamed project keeps its folder name. Removed from the project or the chat deleted: the sync stops, the files
stay, and the panel says so once.

### R3. Cards

R3.1 **Nothing asks inside the folder.** `terminal_files` in a private chat or the person's own project: no card for
`out` (the sync table C16 applies) or `in`; remove the asks at `terminal.ts:1813`, `:1845` there; the server's checks
stay. (Once R4.2 syncs every chat, PR 4 also tells the AI not to send files with `terminal_files` in a synced folder,
since the sync does, and to give the team path.) Shared chats keep today's once-per-person notice (`server/src/chat/turn.ts:5674`), then nothing per file.
R3.2 **Outside the folder** a run keeps its card, now with 항상 허용 scoped to that outside folder. The whole-home-folder
walk keeps its card without Always (Q2).
R3.3 **The person's own edits are not "received code".** A file this person's own turn changed in this chat with the
team `write` / `edit` tools comes down without the flag only when the edit was based on the copy this computer holds
(the receive carries author, chat and base hash). A stale base, other people's changes, and code written by
`box_shell` or `copy_files` keep the flag. `terminal_files in` sets the flag on what it writes.
R3.4 Run card words (P16): no "앱이 이 명령을 다 확인하지 못했어요…" for an ordinary run; the command folded under
자세히; the Always line in plain words ("항상 허용하면 이 폴더에서 영상 만들기 같은 실행은 다시 묻지 않아요").
R3.5 The received-code card, when it still shows, in plain words: "팀원이 바꾼 파일이 있어요(… 외 N개). 이번 실행은
한 번 확인할게요." with the list under 자세히; it keeps no Always (it guards against a teammate's code running here).
R3.6 The approval rules otherwise stay (Always rules, the read-only set, Auto mode). In 매번 묻기 a local run asks
where a server run did not (Q1).

### R4. One set of files on both sides

R4.1 **First link of a folder Trina made is silent**: empty → the team's files come down; files only here → sent; both
→ Combine, flagging only the team-only paths that came down. A first link is not refused while the AI's own run works
in a folder that was empty at the link (`engine.ts:413`).
R4.2 **Sync moments**: at turn start and before each local run, for **the chat of the call, not the chat on screen**
(refactor C7: `syncFor` per chat, `projectOf` per team); after each local run a send, and the folder counts as
"unsent" until it finishes; before a server tool reads or writes the synced folder, the server asks the app to send
first (up to 10 s); after the server wrote there, the app receives before the next local run and at the answer's end.
R4.3 Local runs get a scratch folder outside the synced folder (per chat, under the app's data, cleaned after 7 days)
for frames and caches. In a folder Trina made, deletes of files **created during this chat's runs** are sent with no
large-delete card; deletes of older files keep it (C5).
R4.4 Server runs work in the synced folder: in a chat with a synced root, `box_shell` starts there for a no-project
chat too (`spaceAt`, `runner.ts:598-620`), with the same access checks and versions a project folder has. Moving work
between the server and the computer is the sync, never a zip (the prompt says so).
R4.5 Secrets: add `*.pfx` and `.pypirc` to `exclude.ts` before folders sync silently (keep `*.key` out: Keynote).

### R5. The folder panel

The folder name (path in mono), Open in Finder / Explorer / Files, Change, Unlink. Running programs only while
something runs (no "실행 중인 프로그램이 없어요"). The sync line only when something needs the person. Git only in a
git repository (today). Claude Code sessions only when the folder has one; the "run claude in the terminal" hint is
removed. The chip shows nothing to choose before a folder exists.

### R6. Server runs never stop silently

R6.1 Renders and builds run as **jobs** by default (`job: true`, 6 h, `tool.ts:58`): the tool description and the
prompt say so; a command that hits the 120 s limit is rerun as a job.
R6.2 Every stop shows its reason on the step in plain words: "2분 제한에 걸려 멈췄어요. 백그라운드 작업으로 다시
시작해요"; "팀 서버의 메모리 한도(<the plan's GB>)를 넘어서 멈췄어요" (Starter 1.5, Team 3, Business 6 GiB); disk full and the other stops that say only
"Stopped." today (`runner.ts:1302`); a job that hit a blocked site; a job lost to a server restart
(`server/src/devenv/request-outcome.ts:35`). A stopped answer says who or what stopped it where the server knows
("중지를 눌러서", "대화가 삭제되어서", "프로젝트에서 빠져서"). The plan's memory for video is raised (Team 3 GiB is tight
for Chrome and ffmpeg).
R6.3 **A finished run attaches its file.** A local run shows "실행 중" (not ✓) while it works; when it ends, the app
sends its exit code after the send of R4.2; the server marks the step done or failed and adds, as file cards under
that answer, the team paths it received in that send inside the chat's folder (checked against the chat's audience;
never names the app reports). A new step-update path is needed (a finished step is patched once today). One app
notification when the window is not in front. A server job's end does the same.
R6.4 Confirm the owner's case before building: on that team server, read-only, the turn's status and stop reason and
the `dev_env.command` audit row's `result.signal` (`tool.ts:418-421`).

### R7. Laptop closed, offline, app quit

R7.1 While an AI run works the app keeps the computer from idle sleep (`powerSaveBlocker`, all three OSes) and answers
a heartbeat.
R7.2 The computer goes away mid-answer (socket closed 30 s, or no heartbeat 60 s): the server goes on with its own
tools from the synced folder; a half-done process restarts there from the last saved files, writing a new output name;
the step says "노트북이 닫혀서 팀 서버에서 이어서 하고 있어요" (app quit: "앱이 닫혀서 …").
R7.3 The computer comes back: the app asks which runs were taken over and stops them; changes made since its last
send are moved aside into "<folder> (이 컴퓨터에 남은 것)", out of the sync; if the local run had already finished, its
result is kept and the server's run is cancelled.
R7.4 A run that outlived its answer when the laptop closes: the step says it stopped and that the next message goes on
on the team server (an automatic follow-up is in the appendix).
R7.5 The connection banner blames the internet only when the person's own connection is down.

### R8. Migration

Folders linked today keep their link and today's first-link questions (only folders in `saved.made` are silent).
An older app keeps the folder question; an older server keeps the AI's own choice of place. Folder questions are never
stored in chat history. No database migration (highest on dev: 708). Each feature gets its own bridge version
(`shared/src/desktop-bridge.ts:142-170`).

## Steps (PR split, smallest first)

Each PR: plan link, `changes/<topic>.md`, its decision file, version impact (a visible change is minor).

1. **PR 1: server stops say why, renders as jobs** (server + web). R6.1, R6.2, R6.4 first. Minor.
2. **PR 2: lean folder panel and plain card words** (desktop). R5, R3.4, R3.5. Decision changes "Rule, the sections" of
   20261208-folder-side-panel. Minor.
3. **PR 3: no folder question, the right name, no cards inside the folder** (desktop + one server field). R2, R3.1,
   R3.2, R4.1, R4.3, R4.5. Decision `<date>-auto-project-folder.md` superseding
   [20261206-chat-folder-first](../../decisions/20261206-chat-folder-first.md) and the `terminal_files` card rule of
   20261201-terminal-shared-heavy-jobs (change both Status lines). Minor.
4. **PR 4: one set of files and the finished-run file card** (desktop + server). R3.3, R4.2, R4.4, R6.3. Minor.
5. **PR 5: this computer first, by rule** (server + desktop). R1, R3.6 (the 자동 모드 offer, Q1) (turn-start call, program check, `box_shell` gate,
   prompt and memory lines, step word). Updates docs/CONNECTIONS.md (the desktop terminal bullet, line 91). Decision
   `<date>-local-first-runs.md`. Minor.
6. **PR 6: laptop closed, app quit** (desktop + server). R7. Decision `<date>-run-handover.md`. Minor.

R8 (migration) is part of each PR: PR 3 keeps today's questions for folders not in `saved.made`; PR 3, 4, 5 and 6 each
add their own bridge version and keep the old-app and old-server behaviour.

## Tests

Every PR: `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, the area's unit
tests; UI changes in the desktop e2e on macOS, Windows (the Windows QA PC, with clearance) and Linux.

- PR 1: each stop's words (120 s, memory, disk, blocked site, restart, Stop by me or another member, chat deleted,
  project left), five app languages; a render command becomes a job.
- PR 2: `desktop/e2e/folder-side-panel.spec.ts` (only name, Open, Change, Unlink; Running only while running; the sync
  line only when needed; no Claude hint; the chip offers nothing to choose before a folder exists);
  `tests/unit/e-run-card.test.ts` (run card words and received-code card words).
- PR 3: `e-run-card.test.ts` (no folder question; names: project, the server's chat name, Korean, device names, 80 and
  240 characters, " (2)", `~/Trina` as a link, OneDrive, two people; a gone folder made again; "Chat <date time>"
  renamed once; a renamed project keeps its folder; removed from the project → sync stops, files stay; a folder linked
  before PR 3 still asks; an old app keeps the folder question); `e-folder-sync*.test.ts` (made folder: no
  question; picked folder still asks; team-only paths flagged; created-file deletes without a card, older ones with;
  `.pfx` never sent, a Keynote `.key` sent); `e-terminal*.test.ts` (no `terminal_files` card; outside card with Always;
  home walk without); `desktop/e2e/terminal-ai.spec.ts` (a new chat's first run: zero cards).
- PR 4: a chat not on screen syncs; the server reads a file right after a local run; `box_shell` in a no-project chat
  works in the synced folder; the AI's own `write` then a local run → no card; a stale base, `box_shell` code and
  `terminal_files in` → card; a 60 s local render after its answer → the step turns done with the mp4 as a file card.
- PR 5: each condition of R1.1-R1.4 (phone, Slack, schedule, store build, side chat, reader, GitHub, old app, missing
  `ffmpeg`, declined run not moved to the server, a run unanswered for 3 minutes moved, a skill's scripts on the
  server, low disk, a first download over 2 GB); the step word; the first local run in 매번 묻기 offers 자동 모드; a queued message in a shared chat never reaches another member's
  window; prompt and memory lines; Codex and API engines routed the same.
- PR 6: idle sleep held and released; socket closed mid-render → server goes on with the line and a new file name;
  heartbeat lost with the socket open; the app returns → run stopped, leftovers moved aside; a local run that
  finished first is kept and the server's run cancelled; a run that outlived its answer → the step's line; app quit
  mid-render; the banner blames the internet only when the person's connection is down.
- The owner's case end to end: "트리숲 소개영상 hyperframe으로 10초짜리 만들어봐" → one message, zero folder, sync and
  send cards, the mp4 in `~/Trina/Chats/<title>/` and as a file card, no memory about where to run.

## Open questions

- **Q0. 내 컴퓨터 먼저, 안 되면 팀 서버 — 추천: 네.** Owner decision 5 says so; the owner confirms it once more after
  floating server-only. The server is capped (C9; Team 1.5 CPU / 3 GiB / 2 shared runs) and lacks several tools
  (appendix). PR 1 and PR 2 are needed either way.
- **Q1. Run cards in 매번 묻기.** A local run asks where a server run did not. Recommendation: keep the rules; offer
  "자동 모드로 바꿀까요?" at the first local run (the walk never saw that offer: find out why in PR 5).
- **Q2. The whole-home-folder walk card has no Always.** Recommendation: keep it so (it reads every file the person
  has); every other outside card gets 항상 허용.

## Walk

A separate agent walked the flow on 2026-12-09 in the desktop dev build (`561be744c8`) against a **copy** of the local
QA team, the scripted engine, the Korean UI, two app instances, and a stand-in home folder; all removed afterwards.
Screenshots are on the plan's published page (not committed). One "render a 10 s video" task: **2 messages, 5 clicks,
3 cards** in a private chat (send, 새 폴더 만들기, 실행, ask again, 보내기); 6 clicks and 4 cards in a shared project
chat. Confirmed P5-P7, P9-P14, P16, P17, P20; shared chats run on the sender's computer. Not covered: Windows (needs
clearance), a real Cmd+Q, the real AI's words, the server's 120 s limit, one person on two computers.

## Review

Independent reviews (separate agent, read the plan and the code) found 41 issues over three passes on the longer
draft; the ones in this scope are built into the rules: the AI's own writes not flagged only with a matching base
(R3.3), `terminal_files in` keeps the flag (R3.3), team-only paths flagged on Combine (R4.1), large deletes only for
files the runs created (R4.3), secrets before silent sync (R4.5), the turn-start call for new chats (R1.1), sync by
chat (R4.2), declined runs never moved to the server (R1.4), file cards only from received paths (R6.3), moving local
leftovers aside after a take-over (R7.3), readers and GitHub mode (R1.2), the stop-reason facts (C10). A consistency
pass on this trimmed version: see the PR.

## Appendix: later, for developers

- Server sandbox (srt) audit: ~60% of local dev; no apt, Docker, Unix sockets, stdin, push credentials, secrets, Preview.
- Engines: A (server engine + local read/edit/grep/bash tools) over B (local Claude Code/Codex CLI) and C (server only).
- Local Claude Code (decision 20261208-dev-mode-local-claude) stays an off-by-default developer engine.
- Later: an automatic follow-up that moves a run which outlived its answer to the server when the laptop closes.
- Full analysis, tables and file:line evidence: this file at commit `898b658c3a` on this branch.

## Result

Filled in at the end of each PR.
