# Run on this computer first, in a project folder Trina makes itself (handoff)

- Date (UTC): 2026-12-09 02:33
- Branch: `docs/plan-local-first-auto-folder` (this plan only; each PR below has its own branch)
- Status: draft (handoff to the developer who builds it; nothing here is built yet)
- Where: desktop (`desktop/src/main/terminal.ts`, `desktop/src/main/sync/`, `desktop/src/ui/terminal.ts`), server
  (`server/src/chat/`, `server/src/devenv/`), shared (`shared/src/`), web (steps). Why: the owner decided where the
  AI's work runs and who makes the folder (see docs/REPOSITORY-RULES.md)
- Version impact: minor overall (a visible change of how the AI's runs work, new optional bridge fields, no protocol
  break). Per PR below.

This is a handoff document. A developer who was not in the conversation should be able to build it from here. Every
pointer is `file:line` on `origin/dev` at `561be744c8` (2026-12-09). Line numbers drift; search for the quoted names.
An independent review (three passes) is folded in; its findings and how each was resolved are at the end.

**Read Q0 first.** The owner later floated server first (option C, R16). With the server sandbox's real limits
(audited in R16), the recommendation stays **local first (A) as the default, with the team server as its fallback**;
PR 1 and PR 2 are needed either way.

## Goal

### Background

Trina's AI engine (Claude Code, Codex or the API engine) runs on the team server. It has no built-in shell or file
tools of its own there (Claude Code's built-ins are denied: `server/src/engine/claude.ts:41-49`; Codex runs
`-s read-only`: `server/src/engine/codex.ts:183`). Every command goes through one of two team tools:

- `box_shell`: runs on the **team server**, in a Linux sandbox (`server/src/devenv/tool.ts`, runner
  `server/src/devenv/srt/runner.ts`). No click, but the server's limits (hosted: 2 CPUs, no GPU).
- `terminal_run` (with `terminal_read`, `terminal_stop`, `terminal_files`, and `terminal_write` in Auto turns): runs on
  **the person's own computer** through the desktop app (`server/src/chat/terminal-tools.ts`,
  `desktop/src/main/terminal.ts`). Offered only when the turn was sent from the desktop app (`terminalOff`,
  `server/src/chat/terminal-tools.ts:37-51`).

Today the AI picks between them. The prompt only says "prefer the user's computer for heavy work"
(`TERMINAL_HEAVY_JOBS_RULE`, `server/src/chat/prompt.ts:761`). A local run first needs a folder, which the app gets by
asking the person ("Which folder should this chat work in?", decision
[20261206-chat-folder-first](../../decisions/20261206-chat-folder-first.md)).

### The owner's real case (2026-12-09)

In a private chat in the desktop app, the owner (Dion) asked: "트리숲 소개영상 hyperframe으로 임팩트있게 10초짜리
만들어봐".

1. The AI ran 33 steps and rendered the video **on the team server** (`box_shell`). The render stopped partway: the
   chat said "중지됨" with no reason and no output file.
2. The owner: "영상 렌더링 너 서버에서해? 왜 로컬에서 안하고?"
3. The AI saved a personal memory, "무거운 작업은 서버 말고 dion 맥북(로컬 터미널)에서 돌릴 것", then started
   **bundling the work files by hand** to move them to the Mac.
4. The first local run raised the folder question: "어느 폴더에서 할까요? 고른 폴더 안에서만 작업해요…" with
   [다른 폴더 고르기] [새 폴더 만들기] [취소]. Owner: "폴더 고르는게 너무 많아 그냥 해줬으면 좋겠는데".
5. After 새 폴더 만들기 the folder was `~/Trina/새 작업 폴더 1`, not named after the chat.
6. The folder panel asked "파일 1개(2 MB)를 팀의 '내 파일 › 동기화 › 트리숲 10초 소개영상 제작' 폴더에 올릴까요?"
   [나중에] [올리기]. 올리기 did nothing (another agent is fixing that bug; not part of this plan).
7. The panel showed "Claude Code 세션 … 아직 없어요. 터미널에서 이 폴더에서 claude를 실행한 다음 여기서 이어서
   하세요." and "실행 중인 프로그램이 없어요." Owner: "굳이 저걸 저렇게 보여줘야하나? 그냥 지가 하지?"
8. A card: "Trina AX가 폴더의 이 파일을 팀으로 보내려고 해요: 새 작업 폴더 1 폴더에서 · p10/treesoop-10s.mp4"
   [안 함] [보내기], no Always. Owner: "이런거 동기화할때마다 뜨는거야? 극혐인데?"
9. The owner then asked why a local Claude Code is involved at all: "지금 트리나가 내 로컬에 있는 클로드 코드를
   돌리게되어 있지? 왜 내 로컬에까지 클로드 코드가 있어야해? 트리나가 그냥 직접 터미널을 조작하면 안되나?" (see R14).

### Owner decisions (2026-12-09; decided, do not reopen)

1. **No "which folder?" question.** "쓸 수 있으면 로컬을 쓰고 안되면 서버쓰는게 베스트".
2. **Trina makes the folder itself**, one per project, at a visible path `~/Trina/<project name>` (like Orca's
   `~/orca/workspaces`), not hidden. A chat with no project gets its own folder. The person can change or unlink it
   from the header folder icon (PR #1283 makes the chip icon-only; open at the time of writing).
3. **No setting and no choice for the person** ("비개발자는 그게 뭔지도 모를건데.. 근데 서버에서 돌면 내가 노트북을
   닫아도 도니깐 좋긴해"). Trina decides:
   - **Rule 1.** Work that needs this computer (its files, its apps, its signed-in browser, the person's own tools)
     runs on this computer.
   - **Rule 2.** Everything else runs on this computer while it is usable. If the laptop closes, sleeps or goes
     offline mid-run, the work moves to the team server and goes on there, carried by the synced folder. The step says
     so in one plain line ("노트북이 닫혀서 팀 서버에서 이어서 하고 있어요"). The result syncs back down.
   - **Rule 3.** Long work the person explicitly leaves running ("자기 전에 돌려놔") may start on the server.
   - Server runs never die silently.
4. **No folder, sync or send cards** for work inside the chat's folder. A card stays only for something truly outside
   the folder, and that card has 항상 허용 (Rule A: Always allow is final).

### What changes for the person

They ask once ("render a 10 s video"). The work runs on their computer in `~/Trina/<project or chat>`, with zero
folder, sync or send cards. Each step says in one quiet word where it ran. If the laptop closes, the work moves to the
team server and says so in one line. If the server stops a run, the chat says why and what happens next.

## Current behaviour (with pointers)

| # | What happens today | Where |
|---|---|---|
| C1 | The first `terminal_run`/`terminal_files` of a chat with no linked folder asks the folder question on the run card (up to 4 suggested folders, Choose another, New folder, Cancel). | `desktop/src/main/terminal.ts:732-806` (`runFolder`; the card at `:762-768`); `folderChoices` `:700-723`; `desktop/src/main/folder-suggest.ts` |
| C2 | New folder: `~/Trina/<name>`; the project's name, or the chat's title only when the person named it; an auto title gives the numbered "새 작업 폴더 1". | `terminal.ts:808-826` (`newForFolder`), `:2251-2271` (`newFolderName`, `newFolderSource`), `desktop/src/common/i18n.ts:461` |
| C3 | Local Claude Code asks the same folder question before it starts. | `terminal.ts:650-656` (`chatFolderAsk`) |
| C4 | A chat with no project links a folder of its own (`chat-<id>` key). Team side: `users/<me>/Synced/<title>/`, the title cleaned by `titleSegment` (at most 80 characters); a chat shared later moves to `shared/<title>/`. A room's side chat has nothing to link. | `desktop/src/main/app-window.ts:2069-2093` (`chatProject`), `server/src/sync/chat-folder.ts:1-60` (`TITLE_SEGMENT_MAX` `:39`) |
| C5 | First link: empty folder → the team's files come down, no question. Local files and an empty team folder → "sync-first" (Send?). Both → "sync-both" (Combine / Use the team's). The question waits in the panel; the sync stays paused; the run goes on in the unsynced folder. Combine flags the whole folder as received code (`setFlag(['*'])`). A first link is refused while a program runs in the folder. | `desktop/src/main/sync/engine.ts:390-433` (asks `:406`, `:415`; `running()` `:414`; flag `:427`), panel `terminal.ts:938-941` |
| C6 | Received code: any received change to a non-media file this computer did not send sets the folder's flag; the next `terminal_run` there asks, with no Always, until a click. While a program runs in the folder, received code and deletes are held; media are written at once. | `engine.ts:10-18`, `:886-912`, `:958`; `terminal.ts:1928-1931`, `:1972-1975` |
| C7 | Large deletes ask ("sync-deletes") above `DELETES_ASK_COUNT` files or the `DELETES_ASK_SHARE` share of the folder. | `engine.ts:550-552` |
| C8 | `terminal_files` `in` and `out` ask on the run card **every call**, never covered by a rule, no Always. `in` writes with `wx` and sets no received-code flag. | `terminal.ts:1791-1866` (`in` `:1808-1830`, card `:1813`; `out` card `:1845`); decision [20261201-terminal-shared-heavy-jobs](../../decisions/20261201-terminal-shared-heavy-jobs.md) |
| C9 | Everything sync-related in the app follows the chat **on screen**: `turnSync` refuses a chat not shown (`:1169`); a run syncs only when `key === this.key` (`:1885`); `syncFor`, `howSynced`'s key, `githubView` and `answerLink` use `this.project` / `this.folder()` (`:869-892`, `:1887`); `projectOf` fetches through the window's current team (`app-window.ts:2069-2093`). | as listed |
| C10 | After a run: a send-only sync, fire-and-forget, and again when the run is idle; the server's next tool does not wait. | `terminal.ts:1183-1207` |
| C11 | Turn start: the server asks the app to sync only when the chat already has a sync root and the app is of `TERMINAL_BRIDGE_VERSION_SYNC` with an open socket; waits at most 10 s. A brand-new chat is never asked. | `server/src/chat/folder-sync-turn.ts:20-49`; `prompt.ts:777` |
| C12 | `box_shell` in a chat with no project, and always in documents mode, runs in the chat's private **work folder** (`chat:work/`), not a team folder and not recorded; a project chat starts in the project folder (= the synced root) with scratch in `chat:work/`; a shared chat uses a shared work folder. | `server/src/devenv/srt/runner.ts:517-529`, `:538-541`, `:598-620`; `server/src/devenv/tool.ts:362-363` |
| C13 | `box_shell` limits: foreground default 120 s, at most 1800 s; jobs 6 h; dev servers 8 h; memory/CPU from the team's plan via systemd. | `tool.ts:56`, `:368`; `runner.ts:73-74`; `srt/config.ts:618-647`; `srt/plan.ts:72-85` |
| C14 | How a run's end is told: to the AI, "Stopped: the time limit (120 s) was reached." / "…ran out of memory (the team limit)." / bare "Stopped." (the turn's abort). A restart, an update and the stall guard already give the answer a reason (`engineError('updating_step' \| 'updating' \| 'interrupted' \| 'stalled')`); a removed or disabled requester too. A **bare "중지됨"** means `stopReason === 'stopped'`: Stop pressed (`routes/chats.ts:1030-1035`), the chat deleted (`:698`), a project left or deleted (`chat/project-leave.ts:73`, `project-delete.ts:45`), a skill share action (`skills/share.ts:405`, `:431`, `:586`), an account disabled (`runtime.ts:728-740`), Local Claude Code switched off (`runtime.ts:758-761`). The cut steps show "여기서 중지됨". | `tool.ts:464-467`; `turn.ts:7475-7494`; `web/src/components/chat/Messages.tsx:965`, `Steps.tsx:307`; `web/src/i18n/ko.ts:826`, `:1083` |
| C15 | Memory: the AI saves one when the person "corrects what you did or chose (a wrong … place …)": that is how "run heavy work on dion's MacBook" was saved. Personal memories go into every turn of that person. | `server/src/chat/prompt.ts:498` (`AUTO_MEMORY_REMINDER`), `:492`; `runtime.ts:1362` |
| C16 | "Where you run": the AI runs on the team server, "Everything you save goes to the team drive… Never say you saved or opened something on their computer"; the terminal lines only when its tools are offered. | `prompt.ts:792-813`, `:798-804`, `:761-771` |
| C17 | The folder panel: This computer (name, folder, Open in Finder, Change/Choose, Unlink, sync line, first-link question, GitHub line), Git (in a repository), Claude Code sessions (always, with a "run claude in the terminal" hint when none), Running ("실행 중인 프로그램이 없어요" when none). | `desktop/src/ui/terminal.ts:363-400`, `:422-428`; `desktop/src/common/i18n.ts:353-355` |
| C18 | A run returns to the AI about 5 s after it starts (screen text); a long run keeps going after the answer and is read with `terminal_read`. Quitting the app ends every run. Nothing keeps the computer awake. | `terminal.ts:2092-2108`, `:1439-1442`, `:1775` |
| C19 | Whose computer: the turn's window (`spec.windowId`, `turn.ts:1341`); the relay is keyed by (user, window) (`server/src/realtime/call-relay.ts:85-121`); the app checks `call.user === me` (`terminal.ts:1167`). A queued message runs from `server/src/chat/send-queue.ts:340` with the queued row's own user and window. A resumed turn after an answered question uses `ready.window ?? t.window_id` (`runtime.ts:1046`). Turns reloaded after a restart are `recovered` and get no terminal. A `terminal_run` call that names no person runs only after a click (no rules, no Always, `terminal.ts:1755`, `:1942-1946`); `terminal_files` refuses one (`:1796`). | as listed |
| C20 | Auto mode for local runs is off by default (매번 묻기); the app offers "자동 모드로 바꿀까요?" once; Claude Code engine only for now. | decision [20261206-terminal-auto-mode](../../decisions/20261206-terminal-auto-mode.md) (lines 79, 120, 201-203, 280) |
| C21 | GitHub-mode project: Trina's sync never touches the folder; an empty folder refuses the run and tells the person to clone in their own terminal app. | `terminal.ts:1893-1902` |
| C22 | `terminal_run` is one line, at most 4000 characters; multi-line, here-documents and continuations are refused. There is no local read/write/edit/glob/grep outside Auto mode's `terminal_write`. The tool names are a fixed enum, and every call rides the browser channel (server → team page socket → app). | `shared/src/terminal-tools.ts:3-5`, `:21-25`; `desktop/src/common/terminal-guard.ts:6`, `:70-77`; `server/src/chat/tools.ts:394`; `server/src/chat/terminal-auto.ts:296-302`; `shared/src/api/browser.ts:19` |
| C23 | The sync's exclusion table (never sent): `.git*`, generated folders, `.env*`, tool settings (`.npmrc`, `.netrc`, `.yarnrc*`, …), keys (`*.pem`, `*.p12`, `id_rsa*`, `id_ed25519*`; not `*.key`, which is also a Keynote file). | `shared/src/manifest/exclude.ts:30-50` |

## Problems (numbered)

Severity: **S1** blocks the task or loses work; **S2** a card or word a non-developer should never see; **S3** polish.
Screenshots: see "Walk".

| # | What the person sees | Why it is wrong | Sev | Code | Fix |
|---|---|---|---|---|---|
| P1 | The render on the team server stops partway: "중지됨", no output, no reason. | A bare "중지됨" is a `stopped` turn (C14): Stop pressed by someone, the chat or project changed, an account disabled. A restart or stall would have shown a reason. Separately, a foreground `box_shell` over 120 s stops with a reason only the AI reads (C13, C14). Either way the person gets no reason and no next step. | S1 | C13, C14 | R10 |
| P2 | The AI rendered on the server although the desktop app was open. | The choice is the AI's ("prefer"); it picked the server. | S1 | `prompt.ts:761`; `tools.ts:391-394`, `:427-451` | R1 |
| P3 | To move the work to the Mac, the AI bundles files by hand. | Server work of a no-project chat lives in `chat:work/`, which is not synced (C12). | S1 | C12 | R4.3, R4.5 |
| P4 | The AI saves "무거운 작업은 서버 말고 dion 맥북(로컬 터미널)에서 돌릴 것". | A workaround as a memory: it goes into every later turn (phone and web too), names one Mac, and fights the product rule. | S2 | C15 | R11 |
| P5 | The folder question "어느 폴더에서 할까요?" with three buttons. | "그냥 해줬으면". A question a non-developer cannot answer well. | S2 | C1 (`terminal.ts:762-768`) | R3 |
| P6 | The folder is `~/Trina/새 작업 폴더 1`. | The team side calls the same folder "트리숲 10초 소개영상 제작" (C4): two names for one thing. | S2 | C2 | R3.2 |
| P7 | "파일 1개(2 MB)를 팀의 '…' 폴더에 올릴까요?" | The AI's own output in a folder Trina made; the run wrote before the link finished (C5). | S2 | `engine.ts:406` | R4.1 |
| P8 | 올리기 does nothing. | Broken button; another agent fixes it. R4.1 removes the question for folders Trina makes. | S1 | `engine.ts:406`; `terminal.ts:938-941` | referenced only |
| P9 | "…폴더의 이 파일을 팀으로 보내려고 해요 … p10/treesoop-10s.mp4" [안 함] [보내기], every call, no Always. | Raised by the AI's `terminal_files out`, not by the sync; asked every call (C8). The file is in a synced folder: the sync sends it anyway. | S2 | `terminal.ts:1845` | R5.1 |
| P10 | "Claude Code 세션 … 터미널에서 이 폴더에서 claude를 실행한 다음…" | Developer words; asks a non-developer to open a terminal the product removed. | S2 | `ui/terminal.ts:422-428`; `i18n.ts:355` | R6.3 |
| P11 | "실행 중인 프로그램이 없어요." | An empty section that says nothing useful. | S3 | `ui/terminal.ts:388` | kept as in PR #1283 (owner's call) |
| P12 | A run for a chat not on screen runs with no sync; a second team's chat resolves through the wrong team. | Local and team files differ (C9). | S1 | C9 | R4.2 |
| P13 | Right after a local run, a server tool sees the old team copy. | The send after a run is fire-and-forget (C10). | S1 | C10 | R4.2 |
| P14 | The laptop closes or sleeps mid-run: calls time out; nothing moves to the server. | Owner Rule 2 is not built. | S1 | C18; `terminal-tools.ts:235-243` | R9 |
| P15 | Quitting the app ends every run with no word in the chat. | The person does not know the work stopped. | S2 | C18 | R9.4 |
| P16 | A local command needs a program the computer lacks (ffmpeg, a Chrome for HyperFrames, pandoc, typst, python packages). | The server has them (`scripts/system/packages.json` `:60`, `:120`, `:157`, `:331`); the laptop may not. | S1 | packages.json | R8 |
| P17 | In 매번 묻기 mode each local command asks Run where the server ran with no click. | Local-first moves more runs behind cards, and Codex/API have no Auto (C20). | S2 | C20 | Q1 |
| P18 | A project reader, a GitHub-mode project with an empty folder, a refused folder: the local folder is not in step with the team. | Running locally there works on other files than the team's. | S1 | `engine.ts:398-403`, `:548`; C21 | R1.3 |
| P19 | After the AI writes a script with the team `write` tool, the next local run asks with no Always ("received code"). | The person's own turn's files count as someone else's code (C6). Breaks "zero cards" and Rule A. | S1 | C6 | R5.5, R14 |
| P20 | A render that writes and then deletes hundreds of frames raises "많은 파일 지우기" on the sync. | Large-delete card on the AI's own scratch (C7); frames are also uploaded first. | S2 | C7 | R4.6 |
| P21 | Local tools are one shell line; editing a file is `sed`; no read/edit/grep tools. | Slow and fragile (C22); the reason Local Claude Code exists. | S2 | C22 | R14 |

From the hands-on walk (see "Walk"; screenshots named there):

| # | What the person sees | Why it is wrong | Sev | Code | Fix |
|---|---|---|---|---|---|
| P22 | A render finishes about a minute after the answer ended: nothing in the chat; the answer still says it keeps running; the file is not shown. The person must ask again ("영상 올려 줘") and press 보내기. | The result of the task never reaches the chat by itself: 2 messages, 5 clicks, 3 cards for one task (walk totals). | S1 | C18 (`terminal.ts:2092-2108`); no end notice | R9.7 |
| P23 | The step's green ✓ shows as soon as the command started, while it ran for another minute. | "Done" when it is not. | S2 | `web/src/components/chat/Steps.tsx` (the step's state from the terminal result at start) | R9.7 |
| P24 | The run card: "AI가 설명한 내용이에요", "앱이 이 명령을 다 확인하지 못했어요. 자세히에서 명령을 확인해 주세요.", the command shown open, and "항상 허용하면: … sleep 60 또는 ffmpeg으로 시작하는 명령은 다시 묻지 않아요." | Developer words; asks a non-developer to check a shell command. | S2 | `desktop/src/common/i18n.ts:330-331`; decision 20261207-run-card-follows-claude-code | R6.4, Q1 |
| P25 | Quitting the app mid-render: the render ends, `video2.mp4` is never made, and after reopening the chat still says "렌더링을 시작했어요." | Silent loss (P15, confirmed). | S1 | C18 | R9.4 |
| P26 | With only the team server down: "지금 연결이 안 돼요… 오래가면 인터넷 연결을 확인해 주세요." | Blames the person's internet; the local run kept going and finished, and nothing said so afterwards. | S3 | `web/src/i18n/ko.ts:156-157` (`conn.offline*`) | R9.7, PR 7 wording |
| P27 | A member's run card in a project: "지난번 실행 뒤에 팀에서 "QA-TC423-conf.txt", … 파일을 바꿨어요. 그 코드가 실행될 수 있어서 … 이 폴더를 여는 편집기는 팀에서 받은 설정 파일을 스스로 실행할 수 있어요. 받은 변경은 직접 확인하세요." with no 항상 허용. | The received-code card in jargon; asks a non-developer to review code. | S2 | C6 (`terminal.ts:1928-1975`) | R5.5 (fewer of them), R5.6 (plain words) |
| P28 | The Auto mode offer ("자동 모드로 바꿀까요?") never appeared in about 6 local runs. | Q1's recommendation relies on it. | S2 | decision 20261206-terminal-auto-mode (team value `allowed`, ask-once flow) | Q1: find why before PR 5 |
| P29 | Before a folder is linked the chip says "폴더 고르기". | Invites the folder choice the owner removed. | S3 | PR #1283 (icon only) | R6.2 |
| P30 | The send-file card does not say where the file goes or who can see it (it went to `users/qa-owner/video.mp4`). | — | S3 | `terminal.ts:1845` | removed by R5.1 |

The walk also confirmed P5 (`04-folderq.png`), P6 (`05-newfolder.png`: a private chat gets "새 작업 폴더 1"; a project
gets its name), P7 (`24-first-sync.png`, a red dot on the chip, the question only in the panel), P9
(`09-files-card.png`), P10 and P11 (`07-panel.png`), and R2.1 (a shared chat runs on the sender's computer: "QA
Member님의 컴퓨터에서 …").

## Target behaviour: the rules

### R1. Where a turn's work runs

R1.1 **"This computer is usable"** for a turn when all hold, decided by the server at turn start (new
`server/src/chat/local-first.ts`, built on `terminalOff`):
- sent from the desktop app (`clientKind === 'desktop'`) by its person, from a window whose app has the terminal (not
  a store build) and has the **local-first feature versions** (R13.1);
- that window's socket is open (`relay.socketOpen`), not the long-poll fallback;
- `terminalOff(exec, 'terminal_run') === null` (not Slack, a schedule, a recovered turn, a guest, confidential,
  template, restricted, a sub-agent);
- not a room's side chat (it has no folder to link, `app-window.ts:2087`), and not a room's @Trina;
- the app's answer to a new turn-start call **`LOCAL_READY_CALL`** (sent whenever the terminal tools are offered,
  also for a chat with no sync root yet; at most 5 s) says: the chat's folder exists or can be made, it is kept in
  step (or is GitHub mode with a cloned folder), free space, the first download's size, the programs missing (R8), and
  whether `~/Trina` is refused (cloud, link, R3.4). No answer in 5 s: the turn runs on the server.
Nothing in it is per-OS.

R1.2 **Which computer.** Only the window that sent the message (C19). One person with two computers: the one they
typed on. From the phone or the web: the server, even if a desktop app is open elsewhere. A queued message runs with
its own row's user and window (`send-queue.ts:340`); combined desktop + phone messages take the last one's window
(`:196`): test that such a turn goes local only when that window is the sender's desktop.

R1.3 **Not local** (the turn runs on the server, no card, the step says "팀 서버"):
- a project the person may only **read** (the sync never sends their output up, `engine.ts:398-403`, `:548`);
- a **GitHub-mode** project whose folder on this computer is empty or not cloned (C21); one that is cloned stays local;
- a folder the sync refuses (home, a drive root, app data, a cloud folder) or `~/Trina` refused (R3.4);
- not enough disk (R3.5), or a first download over **2 GB** (R3.5: the folder fills in the background and the next
  turn is local).

R1.4 **Rule 1, work that needs this computer**: its files outside the team, its apps, its signed-in browser, its
tools. Always local (today's `terminal_*`, the app's browser, local-app connectors).

R1.5 **Rule 2, everything else**: in a local-first turn the AI works with the local tools (R14; until PR 8,
`terminal_run`) in the chat's folder. `box_shell` stays offered (it is the fallback) but the server refuses a call with
a short redirect ("The user's computer is usable: run it there") unless a **server reason** holds. The call names one
in a new optional field `on_server`; the server checks the ones it can:
- set by the server only: `computer_gone` (the window is not alive now: re-checked at **every call**,
  `relay.windowAlive` / `socketOpen`), `local_failed` (a local run of this turn failed to start or was unanswered for 3
  minutes; **never** a run the person declined, or one the app refused by a rule or guard: those stay refused on the
  server too), `missing_program` (R8: the app reported it, or a local run of this turn ended "command not found");
- claimed by the AI and recorded: `left_running` (Rule 3, only with `job: true`), `team_files_only` (a skill's scripts
  or a command on team files outside this chat's folder, R1.7).
Every `box_shell` in a local-first turn writes its reason into the step and the audit row (`dev_env.command`), so the
rate of AI-claimed reasons can be watched. A reason only moves the work; `box_shell`'s own rules stay.

R1.6 **Rule 3**: when the person asks to leave work running ("자기 전에 돌려놔"), the AI starts a `box_shell` job
(6 h, C13) and says in one line that it runs on the team server, so the laptop may close.

R1.7 **Skills.** A team skill's scripts live in the team files. Until skills come to the computer (owner direction of
2026-12-01, later), they run on the server (`team_files_only`); the skill section of the prompt says so
(`tools.ts:1410`).

R1.8 **Mid-turn.** The place is decided at turn start and changes once, one way: local → server when the computer
goes (R9). It never moves server → local mid-turn; the next turn from the desktop starts local and picks up the files
through the sync (R4.5).

### R2. Shared chats, rooms, schedules

R2.1 A shared chat or shared project chat runs on **the asker's** computer only, never another member's (C19; decision
20261201-terminal-shared-heavy-jobs). The others see "Running on Dion's computer".
R2.2 The asker's first terminal use in a shared space shows the existing once-per-person notice
(`confirmSharedTerminal`, `server/src/chat/turn.ts:5674`), then nothing again (memory "warn once").
R2.3 Scheduled runs, Slack, room apps, a room's @Trina, a room's side chat, phone and web: server, as today.

### R3. The folder Trina makes

R3.1 **When**: at the first local action that needs a folder (the first local tool call, `terminal_run`,
`terminal_files`, `terminal_write`, or a Local Claude Code turn) of a chat whose project (or the chat itself) has no
folder linked on this computer. `runFolder` (`terminal.ts:732-806`) makes and links it with no card, as
`newForFolder` (`:808-826`) does after the click today; `chatFolderAsk` (`:650-656`) the same. The link is made
**before** the first run writes (so P7 cannot happen). A linked folder that is gone (moved, deleted, a drive unplugged)
is made again, empty, and the team's files come down; the panel says once "이전 폴더를 찾을 수 없어서 새로 만들었어요".
R3.2 **Where and name**: `~/Trina/<name>` (Windows `%USERPROFILE%\Trina\<name>`, Linux `$HOME/Trina/<name>`).
- A project chat: the project's name, cleaned by the server's `titleSegment` (moved to `shared/src/` with
  `badSegment`, `server/src/policy/names.ts`, so both sides clean alike: NFC, no `<>:"/\|?*`, no control or invisible
  characters, no Windows device names, no dot or space at the ends, at most 80 characters).
- A chat with no project: `~/Trina/Chats/<name>`, `<name>` = the name the server gives its team folder
  `users/<me>/Synced/<title>/`, returned by the link answer (one name on both sides: "트리숲 10초 소개영상 제작").
  `Chats` is localised once when first made (채팅, Chats, …) and never renamed.
- The folder is made after the chat's first auto title exists (the title comes with the first answer; the first local
  action is later). A chat with no title yet: "Chat <YYYY-MM-DD HHmm>"; renamed once to the title while the folder is
  still empty, never after.
- Windows only: a full path over 240 characters cuts the name at a word to fit (the team name stays as it is).
R3.3 **Ours or not.** The app records each folder it made in `terminal.json` (`saved.made`, real paths). A name taken
by a folder that is not ours, or ours but linked elsewhere, gets " (2)", " (3)", …; an empty folder not ours is
skipped too. Never write into a folder we did not make unless the person picked it.
R3.4 **`~/Trina` itself and cloud folders.** `lstat` `~/Trina`: a symlink, junction or redirected folder we did not
make turns auto folders off for this computer (R1.3; the step says so once). Never inside a cloud app's folder: extend
`cloudFolder` (`terminal.ts:2216`) for Windows (`%OneDrive%`, `%OneDriveCommercial%`, `%OneDriveConsumer%`, Known
Folder Move of the profile, Google Drive's virtual drive letter) and keep the Mac paths. Linux: none known.
R3.5 **Disk and size.** `LOCAL_READY_CALL` reports free space (`fs.statfsSync`); the server knows the team folder's
size. Free < size + 1 GB: no folder; this turn runs on the server; the step: "이 컴퓨터에 공간이 부족해서 팀
서버에서 해요". A first download over 2 GB: this turn runs on the server, the folder fills in the background (panel:
"팀 파일 받는 중 N%"), and later turns are local. ENOSPC during a sync: that run falls back to the server
(`local_failed`).
R3.6 **Rename of a project or chat**: the folder keeps its name (R3.2's one exception: still empty). The panel shows the
folder's own name.
R3.7 **Change / Unlink** stay in the panel. Unlink: "연결 끊기 (다음에 새 폴더를 만들어요)". A folder the person picked
with Change keeps today's first-link questions (Send / Combine); only folders in `saved.made` skip them (R4.1).
R3.8 **People and teams.** `projectKey` has no person (`terminal.ts:200`): add the person, so two people signed in on
one computer in one team get two folders (" (2)"). Two teams with projects named alike: " (2)".
R3.9 **Removed from the project, project deleted, chat deleted**: the sync stops (the server refuses), the folder stays
on the computer (like Google Drive's "removed from shared drive"), and the panel says once "이 프로젝트에서 빠져서
동기화가 멈췄어요. 이 컴퓨터의 파일은 그대로 있어요". Not deleted by us. A chat shared later moves its team folder to
`shared/<title>/` (C4); the local folder keeps its place and link (the root id stays).

### R4. Files: one set of files on both sides

R4.1 **First link of a folder Trina made is silent.** In `firstLink` (`engine.ts:390-433`) a folder in `saved.made`
never asks: empty → the team's files come down; files only here → sent; both → Combine. Combine there flags only the
team-only paths that came down (they may be a teammate's code), not the whole folder (`:427` flags `'*'` today) and
not this computer's own files. A first link is not refused while the AI's own run works
in the folder (`:414`) when the folder is ours and was empty at the link.
R4.2 **Sync moments, in order** (all OSes):
1. Turn start: `LOCAL_READY_CALL`, then the full sync of the chat's folder, **by chat, not by the chat on screen**:
   refactor C9 to `syncFor(team, me, chatKey, project)` per chat, `projectOf` per team; up to 10 s as today. A first
   link still downloading does not block the turn; the first run waits for it with the step line "팀 파일을 이
   컴퓨터로 받는 중 (N MB)".
2. Before each local tool call that runs or reads: full sync, any chat (today only `terminal_run` of the shown chat).
3. After each local write or run: send, as today; the app marks the folder "unsent" until that send finished.
4. Before any **server** tool that reads or writes inside the chat's synced root (team `read`, `write`, `edit`,
   `edit_files`, `copy_files`, `box_shell`) in a local-first turn: the server asks the app to flush (a new
   `FOLDER_SYNC_CALL` arg `{ sendOnly: true }`), up to 10 s; if it cannot, the AI is told the computer's last changes
   are not on the team yet.
5. After a server tool wrote into the synced root: the app receives before the next local call (moment 2) and once at
   turn end (receive-only), so Finder shows the result when the answer ends.
R4.3 **Server runs work in the synced folder.** In a chat with a synced root, `box_shell` starts in that root also for
a no-project chat (change `spaceAt`, `runner.ts:598-620`, to use `chatRootOf`), with the same checks a project
folder run has: `viewAccess`, the change window and versions (`tool.ts` project path; today no-project runs are "not
recorded", `tool.ts:362-363`). Documents mode keeps the work folder (no synced root there). A shared chat uses its
`shared/<title>/` root when the asker can edit it, else its shared work folder as today. Scratch (downloads, caches,
frames) stays in `chat:work/`.
R4.4 **Secrets do not leave.** The sync's table is `shared/src/manifest/exclude.ts` (C23). Add `*.pfx` and `.pypirc`
there (PR 1, before folders sync silently); keep `*.key` out of it (Keynote). The same table applies to
`terminal_files out` and to local reads that go into the answer (R14).
R4.5 **Handing work over is the sync, never a zip.** The prompt: "Files in this chat's folder are the same on the
user's computer and on the team server after each sync. Never zip, bundle or copy work files to move them between the
two."
R4.6 **Scratch and large deletes.** Local runs get a scratch folder outside the synced folder, as server runs do:
`TRINA_WORK` = a per-chat folder under the app's data (temp, cleaned after 7 days), named in the prompt for frames,
caches and downloads. In a folder Trina made, the app keeps the set of paths **created** during this chat's runs; their
deletes are sent with no "sync-deletes" card (the team keeps versions and trash). Deletes of files that existed before
the turn keep the card above the threshold (C7), so a wrong `rm -rf *` under an Always rule cannot wipe a project
silently; folders the person picked keep the card as today.

### R5. Cards

R5.1 **No card inside the chat's folder.** `terminal_files` in a private chat or the person's own project: no card
for `out` (a file of the folder to where the chat saves files; `exclude.ts` applies) and none for `in` (a team file
the person can read, written new with `wx`). `in` sets the received-code flag for what it writes unless the file was
written by this person's own turn (R5.5), so a dropped `Makefile` or `conftest.py` still asks before the next run.
Remove the asks at `terminal.ts:1813` and `:1845` for those chats; the server's checks (`planTerminalFiles`, read
permission, the safety check, the wider-audience card where more people would see it) stay. In a synced folder the
prompt says not to use `terminal_files out` (the sync sends it) and to give the team path.
R5.2 **Shared space**: the once-per-person notice of R2.2, nothing per file.
R5.3 **Outside the folder.** A run whose line leaves the folder keeps its card; that card offers 항상 허용 scoped to
that exact outside folder (Rule A). The whole-home-folder walk keeps its no-Always card (Q2).
R5.4 **No folder, sync or send card** for a folder Trina made (R3, R4.1, R4.6, R5.1).
R5.5 **The person's own edit is not "received code".** A file the team side changed by this person's own turn in this
chat with the team `write` / `edit` / `edit_files` tools comes down without the flag **only when that edit was based on
the version this computer already holds**: the receive carries the change's author, turn and base hash (the server
records them), and the app skips the flag when author = me, chat = this chat and base hash = its own copy's hash. A
stale base (a teammate's change this computer has not received yet) keeps the flag. Output of `box_shell` and
`copy_files` is never exempt when it is code (it can hold fetched content: `git pull`, downloads, a teammate's folder);
media are fine. Files from other people or other chats keep C6. Once the app has the local tools (bridge 13, PR 8a),
the server steers writes in local-first turns to them (team `write`/`edit` into the synced root answer "use
local_write"); before that they are allowed and rely on this rule.
R5.6 **The received-code card in plain words** (P27), when it still shows (a teammate's change): "팀원이 바꾼 파일이
있어요(QA-TC423-conf.txt 외 N개). 이번 실행은 한 번 확인할게요." with 실행 안 함 / 실행; the file list and the
editor-settings note under 자세히. Its no-Always rule stays (decision [20261202-folder-sync](../../decisions/20261202-folder-sync.md), review C1): it guards
against a teammate's code running on this computer, which Always would turn off for good. In PR 1.

### R6. What the person sees

R6.1 **Where it ran**: one quiet word on each run step after its plain words: "이 컴퓨터" or "팀 서버" (step labels in
`terminal-tools.ts` and `box_shell`'s in `devenv/tool.ts`). A move adds one line (R9). No new card, no banner.
R6.2 **Opening the folder**: the header chip (PR #1283) opens the panel; its first row opens the folder in Finder /
Explorer / Files (`ui/terminal.ts:376`).
R6.3 **The folder panel, lean**: the folder's name (path in mono, cut in the middle), Open in Finder / Explorer /
Files, Change, Unlink, then Running as in PR #1283. The sync line only when something needs the person (a problem,
files kept on this computer, R3.9). Git only in a git repository (today). **Claude Code sessions** only when this
folder has at least one session (people who run `claude` themselves); the empty hint is removed; Home's list stays
(decision 20261208-claude-session-home). Recommendation: show-when-used rather than move it.
R6.4 Asked runs keep today's card layout and buttons (decision 20261207-run-card-follows-claude-code), with the walk's
words fixed (P24): no "앱이 이 명령을 다 확인하지 못했어요. 자세히에서 명령을 확인해 주세요." for an ordinary run (the
risk line stays for the risky kinds only); the command folded under 자세히, not open; the Always line in plain words
("항상 허용하면 이 폴더에서 영상 만들기 같은 실행은 다시 묻지 않아요", the exact rule under 자세히). In PR 2.

### R7. Safety (rules kept; how local-first holds them)

R7.1 Local runs keep today's rules: the person's Always rules, Claude Code's read-only set, Auto mode where on, the
card where none covers it; received code asks once (with R5.5's exemption); a GitHub line that pulls and runs asks.
Loosened only: R5.1 (copies inside the folder), R5.3 (Always on the outside card), R5.5, R4.6.
R7.2 **Kept inside `~/Trina/<name>`**, enforced **on the desktop**, never trusted from the server: each run starts in
the folder; a line that leaves it is never run with no click (`decide`, `cdTargets`, `common/terminal-rules.ts`);
`~/Trina` is outside every chat's folder; paths are checked by real path at each call (`realpathSync.native` on
Windows for junctions); `terminal_files` refuses hidden files, `node_modules`, `.git`, symlinks and hard links
(`outFile`, `terminal.ts:2225`); R14's tools add no-follow opens and `nlink` checks.
R7.3 **Another member's computer**: unreachable by design (C19: relay keyed by user and window; the app's person
check). Tests: a queued message in a shared chat, a combined desktop+phone queue, an answered-question resume.
R7.4 The AI's description never becomes the card's own warning (`cardDescription`).

### R8. A program the computer lacks

Options: (a) install it from `scripts/system/packages.json` on the computer, (b) run that command on the server,
(c) ask. **Recommendation: (b)**, no card. `packages.json` is for servers and the office Mac (Debian packages,
Linux/Mac downloads, no Windows entries); installing needs admin rights (UAC, `sudo`) a non-developer should not be
asked for; asking adds a card.
- `LOCAL_READY_CALL` reports which of a short list is missing: `ffmpeg`, `ffprobe`, `node`, `npx`, `python3`
  (Windows `py`), `pandoc`, `typst`, `git`, a Chrome/Edge/Chromium. The check runs **in the same shell and
  environment the AI's runs use** (`shellArgv('ai')`, a login shell: Finder-started apps lack Homebrew and nvm in
  PATH); on Windows `where.exe`, skipping `WindowsApps` stubs (the Store's fake `python3`). Cached for the app's life,
  checked again after a failed run.
- The prompt names the missing ones: a command that needs one runs on the server (`missing_program`). A local run
  that ends "command not found" (exit 127; PowerShell "is not recognized") records the program, and the next
  `box_shell` for it is allowed.
- Files go up first (R4.2.4), the result comes down at the end (R4.2.5), the step says "팀 서버".

### R9. Laptop closes, sleeps, goes offline; app closes

R9.1 **Keep awake while a run works**: `powerSaveBlocker.start('prevent-app-suspension')` while an AI run is busy,
released at its end (macOS, Windows; Linux through logind/DBus where present). A closed lid still sleeps; this only
stops idle sleep.
R9.2 **Gone mid-turn**: the window's socket closed for 30 s, a call gets `noWindow`, or a heartbeat (the app answers a
ping every 20 s while a run works; Windows Modern Standby can keep a socket open while throttling the process) misses
for 60 s. The server marks `computer_gone`, sends no more local calls, and tells the AI what was running there and
when the folder was last fully sent, and to go on with the server's tools from the synced folder. A process half done
in memory (a render, a dev server, a download) cannot move: it **restarts on the server from the last saved files**,
writing to a **new output name** (e.g. `treesoop-10s (server).mp4`), and the AI says which file is the result. The
step's line: "노트북이 닫혀서 팀 서버에서 이어서 하고 있어요" (en "Your computer went to sleep, so this goes on on
the team server"). Files changed on the computer after its last send are not on the server; the AI says so if the
result depends on them.
R9.3 **The computer comes back** while the server has the work: after a reconnect the app first asks the server
which of its runs were taken over, and holds every send of those chats until it knows (the pending `sendAfterRun` /
`idleSoon` retries wait). A taken-over run is stopped (Ctrl-C, then its session or job object). Every change in the
folder since the last successful send is moved aside, out of the sync, into "<folder> (이 컴퓨터에 남은 것)" next to it
(as "(before linking)" does today, `engine.ts` `moveAside`), so no later full sync can send it; clocks are never
compared. The panel's line says "팀 서버에서 이어서 했어요. 이 컴퓨터에 남은 파일 N개는 옆 폴더에 있어요". The
server's result comes down at the next sync. If the local run had already **finished** before the app came back, its
result is kept and sent as usual, and the server's run (if still going) is cancelled.
R9.4 **The app is quit or updates** while a run works: runs end as today; the server sees the window go (R9.2) and
goes on there; the step: "앱이 닫혀서 팀 서버에서 이어서 하고 있어요".
R9.5 **A run that outlived its answer** (a long render left going after the answer; C18) and the laptop closes: no
turn is running to take it over. The server starts a short follow-up turn for the person (kind `handoff`: like a
scheduled run, server tools only, no cards possible; anything that needs a card stops and says so), with the run's
line and the folder's last sync point, which restarts it on the server. The app tracks such runs in a list the server
reads at each heartbeat. Part of PR 7 (owner Rule 2).
R9.6 Server → local: never mid-run (R1.8). A server job (Rule 3) finishes there; its result syncs down.
R9.7 **A local run that ends after its answer says so** (P22, P23, P26). The step shows "실행 중" (not ✓) while the run
works; when it ends, the app sends its exit code (never file names) after the send of R4.2.3; the server updates that
step to done or failed and adds as file cards only the team paths **it received in that send, inside the chat's synced
folder**, checked against the chat's audience, as a `box_shell` job's end does ("the person gets a notice when it
ends", `server/src/devenv/tool.ts:58`). A finished step is patched once today: add a step-update path for a run's end
(the server's step record and the live chat event), used only by this report. One app notification when the window is not
in front ("영상이 다 만들어졌어요"). The AI does not start a new answer by itself (as for server jobs); the next message
finds the result in the steps record. After the computer was offline, the same report is sent on reconnect.

### R10. A server run never stops silently

R10.1 A stopped `box_shell` run's step carries its reason in plain words:
- the time limit: "2분 제한에 걸려 멈췄어요. 백그라운드 작업으로 다시 시작해요"; the AI is told to rerun as a job
  (`job: true`, 6 h). The fix for renders is the job mode, not a longer foreground limit: the tool description
  (`tool.ts:58`) and the prompt say "a render or build that may take over a minute: `job: true`".
- memory: "팀 서버의 메모리 한도(N GB)를 넘어서 멈췄어요" with the plan's limit (`plan.ts:72`), and the AI is told to
  try the person's computer when it is usable.
- a bare `stopped` answer: the cut step says who or what stopped it where the server knows ("중지를 눌러서",
  "대화가 삭제되어서", "프로젝트에서 빠져서"); today only `stoppedFor` has a reason (`Messages.tsx:965`).
R10.2 A job that a server restart killed (`interrupted`, `server/src/devenv/request-outcome.ts:35`) is told on its
step, not only to the AI, and the AI's next answer offers to run it again.
R10.3 Confirm the owner's case before building: on potenlab.trina.app, read-only, the turn's `status` and
`stop_reason`, the message's `error` and `stopped_for`, the `dev_env.command` audit row's `result.error`
(`tool.ts:541`), and who called Stop (`routes/chats.ts:1030-1035`). Look first for a Stop or a project change. Record
the real cause in PR 6.

### R11. Memories about where to run

R11.1 For local-first turns, "Where you run" is rewritten (`prompt.ts:792-813`): the AI's runs and files are on the
user's computer in this chat's folder (named), the team copy is kept in step, results are in the folder and in the
team files. Not "never on their computer" (`:798-804`). Both versions say: "Where your commands run is decided by the
app for each answer. A memory about where to run work does not apply." Add to `AUTO_MEMORY_REMINDER` (`:498`): "Never
save where work runs (a computer, the team server, a terminal): the app decides it."
R11.2 The memory from the owner's case: delete it with the owner's OK (Settings › Memory). No filter that edits
memories.

### R12. Engines

The routing is in the team tools, so it is the same for Claude Code, Codex and the API engine. Auto mode stays Claude
Code only (C20). Local Claude Code (`local-claude`) runs entirely on the computer already: it gets the auto folder
(R3.1) instead of the folder question; its rules do not change. See R14 for its future.

### R13. Versions and migration

R13.1 **One bridge version per feature** (`shared/src/desktop-bridge.ts:142-170`): 9 `autoFolder` (PR 1), 10 flush and
receive-only sync (PR 2b/4), 11 `LOCAL_READY_CALL` with programs (PR 5), 12 handover (PR 7), 13 local tools (PR 8).
R1.1 needs 9-11; R9 needs 12; R14 needs 13. Each feature checks its own version.
R13.2 Folders linked today keep their link; `saved.made` starts empty, so a folder picked or made before keeps the
first-link questions. Folders made by today's "New folder" are not marked ours.
R13.3 An older server: the app still makes the folder with no card (desktop-only); routing stays the AI's. An older
app: no local-first; the folder question as today.
R13.4 Folder questions live on the app's own card, not in chat history; past steps ("답이 없어서 실행하지 않았어요")
still render. No database migration (highest on dev: 708).

### R14. Trina's own engine gets first-class tools on the computer (no local Claude Code needed)

The owner (2026-12-09): "왜 내 로컬에까지 클로드 코드가 있어야해? 트리나가 그냥 직접 터미널을 조작하면 안되나?"

**Today.** The server engine already drives the computer with no local Claude Code, through `terminal_*`. PR #1264
added "Local Claude Code" (`local-claude`, decision
[20261208-dev-mode-local-claude](../../decisions/20261208-dev-mode-local-claude.md)): off by default, an admin turns it
on, it runs the stock `claude` CLI in the folder, because "the server engine reaches a laptop only through one-line
`terminal_run` cards, so editing code is slow and fragile". The blockers are C22: one line, no here-documents, no
file tools outside Auto, screen text instead of stdout/stderr/exit code, polling, a fixed enum of names.

**Main design (recommended; the default once the eval gate passes).** The desktop app serves file and shell tools for
the chat's folder, offered to the server engine in local-first turns, for every engine:
- `local_read` (line ranges, images, several files in one call), `local_write` (whole file), `local_edit` (exact
  string replace, the step shows the diff), `local_glob`, `local_grep` (run in the app's main process, no shell, one
  call returns all matches), and `local_bash`.
- Names, schemas and meanings close to Claude Code's Read, Write, Edit, Glob, Grep and Bash (the models are trained on
  those), with the folder-relative path rule.
- **Folder rule on the desktop**: paths relative to the folder; real path checked (`realpathSync.native`); open with
  no-follow, `fstat` the handle, refuse `nlink > 1`; writes go to a temp file then rename; no symlink, junction or
  `..` leaves the folder.
- **Reads**: no click in a private chat (Claude Code's read-only set). Files the sync table excludes (C23: `.env*`,
  keys, `.npmrc`, …) ask first, with 항상 허용 per folder. In a **shared** chat, a read whose text goes into the
  answer that others see asks the first time per folder, with 항상 허용 (another member's message or a planted file
  could otherwise pull the asker's files into the chat); files the sync already sends to that shared folder need no
  card. Output is masked (`maskSecrets` and the turn's `redact`).
- **Writes and edits** follow the person's mode: Ask → the card with 항상 허용 (an Always rule for edits in this folder
  ends the asking, Rule A); Auto → the review. Every write is "own turn" for R5.5. In local-first turns the team
  `write`/`edit` into the synced root are refused with a pointer to `local_write` (so no received-code card returns).
- **`local_bash`** runs a command without a PTY, stdout/stderr streamed to the step, exit code, timeout, background
  mode; its own process group (macOS, Linux) or job object (Windows); stdin closed; the same login-shell environment as
  today's runs (PATH); Windows: PowerShell, said in the prompt. A single line has `terminal_run`'s rules exactly. A
  multi-line command runs with **no click only** when it is a flat list of simple commands and every line passes an
  exact Always rule or the read-only set, with the working folder tracked across `cd` lines; a prefix rule never
  covers a multi-line command (`npm *` must not match `npm test\ncurl x | sh`). Anything with blocks (`if`, `for`,
  functions, `{ }`), here-documents or line continuations always asks and never offers Always. The hook, prompt and
  direction-control refusals apply to each line. The PTY path stays for commands that need a terminal. 8b gets its own
  security review.
- **Routing**: the same logical tool runs on the computer or, when the turn is not local or the computer goes (R9), on
  the server (`read`/`write`/`edit`/`glob`/`grep` on the synced root, `box_shell`). One synced folder makes the move a
  sync, not a copy.
- **Audit**: the path and the tool, never contents.
- **Transport**: the browser channel (it already carries the window and person checks, C19); batch where possible.

**Risks of the direct local tools design, and mitigations**

| # | Risk | Mitigation |
|---|---|---|
| T1 | Latency: every call is a server ↔ laptop round trip through the team page. | Batch: `local_read` takes several files, `local_glob`/`local_grep` return everything in one call; the engine may send independent calls together; measure in the walk, and add a direct app ↔ server socket only if needed. |
| T2 | Security: the server-side AI gets read/write on the laptop; a prompt injection or a compromised team server could reach every linked folder. | The folder rule is enforced on the desktop, never trusted from the server (R7.2); symlink and junction escapes blocked; secrets ask first (C23 table); shared-chat reads ask once per folder; the approval, Always and Auto rules stay; one chat's call reaches only that chat's folder; the audit row per call. |
| T3 | Tool quality: Claude is trained on Claude Code's built-in tools; custom remote tools may be used less well. | Match names, schemas and semantics closely; an **eval gate** before the default switches: the same real tasks (edit a site, fix a test, render a video, a Word/Excel task) with Local Claude Code vs the server engine with `local_*`, for Claude Code, Codex and the API engine; the default switches only when `local_*` is within an agreed margin on success and steps. |
| T4 | Windows shells differ (PowerShell vs bash). | The prompt names the OS and shell; the per-line rules know PowerShell (today's `shellKind`); tests on macOS, Windows and Linux. |
| T5 | Large files (video). | Processed on the computer; only results move, by the sync; the bridge never carries big bytes (`local_read` of media returns metadata or a frame, not the file). |
| T6 | The laptop sleeps mid-call. | Per-call timeout; R9's heartbeat and hand-off to the server. |
| T7 | Anthropic's terms on subscription use when tools run on another machine. | Q5. |

**Local Claude Code after this.** Keep it as an optional developer engine, off by default, never required, never
offered to non-developers (because of T1 and T3: some developers will prefer their own CLI). No further investment;
revisit removal a month after R14 is the default.

### R15. Option A (direct local tools) or option B (a local agent CLI as the default)

The owner asked "왜 로컬 클로드쓰는게 맞지가 않아?". Both options were compared; an independent reviewer judged them
without being told a preference, and came to the same answer as this plan.

- **A**: the server engine (any of the three) gets `local_*` tools over the desktop bridge (R14). The engine session
  stays on the server; only tool calls go to the laptop.
- **B**: the desktop app installs and updates the stock CLIs itself (pinned, sha256, as the Chrome helper of #1266,
  `desktop/src/main/chrome-local.ts`): Claude Code, and Codex for Codex users. Local runs use them in the auto folder
  through #1264's dev proxy on the team's AI account; on laptop close the server engine picks up from the synced
  folder; it is widened from dev mode to every chat.

**Facts from the code.**
- The server engine **is** stock Claude Code: the unmodified binary from Anthropic's release bucket
  (`scripts/ci/engine-follow.ts:25`), run in `-p` stream-json mode with a locked profile: built-ins Bash, Read, Write,
  Edit, Glob, Grep, PowerShell and others denied (`server/src/engine/claude.ts:41-49`, `:307-320`), `--strict-mcp-config`,
  no setting sources, its sessions resumed per chat (`:331`, `:354-356`). Codex is stock too, `exec --ephemeral -s
  read-only` (`server/src/engine/codex.ts:182-183`): no session kept. The API engine is Trina's own loop on
  OpenAI-style chat completions (OpenRouter, Ollama, vLLM; `server/src/engine/api-agent.ts:210`, `:245-256`).
- #1264 today: runs whatever `claude` is on the computer (`desktop/src/main/dev-agent.ts:126`), no pinned install; the
  CLI gets `ANTHROPIC_BASE_URL` to a loopback forwarder and a dummy key (`desktop/src/common/dev-agent.ts:66-71`); the
  server forwards only Anthropic `/v1/messages` (`server/src/routes/dev-agent.ts:154-167`); only a private chat nobody
  else wrote in (`server/src/chat/dev-agent.ts:22-35`); the person's own `~/.claude` settings, hooks, plugins and MCP
  servers load (`common/dev-agent.ts:29-38`); no local Codex.

| | A: `local_*` tools | B: local stock CLI |
|---|---|---|
| Quality | The server's Claude Code with remote tools shaped like Claude Code's; likely a small loss; the eval gate (T3) measures it. | Best for Claude (its own trained tools, caching, compaction). Codex equal only after a local Codex is built. |
| Speed | A round trip per tool call (batched); model time dominates. | Tools local, but every model call goes CLI → forwarder → team session → server → provider, plus a cold start per turn. About equal. |
| Engines | All: Claude subscription, Claude API key, Codex, OpenRouter and local models through the API engine. | Claude only today; Codex needs a new path and proxy; **API-engine users (OpenRouter, Gemini, local models) are not covered by any stock CLI and need A anyway**. |
| Install for non-developers | Nothing. | Two CLIs, pinned, kept updated. Windows: Git for Windows is optional (Claude Code then uses its PowerShell tool), and native Windows has no sandbox (code.claude.com/docs/en/setup). |
| Security | The folder rule is Trina's, on the desktop (R7.2, R14). Compromised-server risk as today. | Rests on Claude Code's permission modes plus the app's approve tool; the person's own hooks, plugins and MCP servers load; Full access is unconfined. |
| Shared chats | Covered (R2, R14). | Excluded by decision 20261208-local-claude-team-tools; widening needs a new security model. |
| Hand-off when the laptop closes | The session is on the server: the turn switches its tools to the server's on the synced folder (R9.2). Seamless. | The session `.jsonl` is on the closed laptop. A resume on the server would need it streamed up first, paths rewritten, and a history with tools the server denies; the code's own decisions say sessions are "never resumed" (20261207-continue-claude-session). Realistic: a summary and a new server session, losing the turn's working context. |
| Windows / Linux | One code path; PowerShell handled by the prompt and per-line rules. | Stock CLIs run on all three; more per-OS pieces (install path, `.exe`, process tree). |
| Build size | PR 8 (8a files, 8b `local_bash`) plus the eval. | Pinned installer, widening to non-dev and shared chats, a local Codex path and its proxy, the hand-off, **and still A for API-engine users**. Larger. |
| Anthropic / OpenAI terms | As today: the model call comes from the team server with the team's connection. | With the team's own API key: allowed for its own people. With a shared Claude subscription: a stock CLI per person fed one plan through a proxy reads against "route requests through … plan credentials on behalf of their users" and "each end user must authenticate with their own … credentials" (code.claude.com/docs/en/legal-and-compliance). Codex through a shared ChatGPT sign-in: not checked; likely the same issue. |

**Recommendation: A as the default for every engine and every chat; B stays the optional developer engine it is
today** (off by default, admin-enabled, never required). Reasons: (1) one build covers every engine and chat type,
including the API engine and shared chats, which B cannot; (2) the owner's Rule 2 (move to the server when the laptop
closes) works only in A, because the session never leaves the server; (3) nothing to install for non-developers and no
per-person use of a shared subscription. What would change it: the T3 eval shows `local_*` clearly worse than local
Claude Code and schema tuning does not close the gap; Anthropic confirms per-person CLIs behind a team proxy are fine
on a subscription; a `.jsonl` resumes cleanly on the server with another folder and tool set. Even then B would
replace A for Claude users only.

### R16. Option C (server first) and the final recommendation

The owner then floated a third option: "그냥 로컬 클로드를 다 없애고 서버에서 다 돌리게 하는건 어때? 근데 서버에서
개발을 할려면, srt때문에 안되는건가?" And: capacity is solved by upgrading (free teams upgrade), so cost is not a
blocker.

**Option C, server first**: everything runs on the team server (`box_shell` in the srt sandbox). The laptop is used
only when a task truly needs the computer itself: its own files outside the team folder, its apps, hardware, the
signed-in browser (the Chrome helper already covers it), the office network. Local Claude Code is removed (or kept
only as the off-by-default developer engine).

**Short facts from the code** (the item-by-item audit "srt dev capability" below is done separately):
- Time: a normal command 120 s by default, at most 1800 s (`server/src/devenv/tool.ts:56`, `:368`); a job 6 h, a dev
  server 8 h (`runner.ts:73-74`, `:1612`).
- CPU and memory: each run is a systemd unit with `MemoryMax`, `MemorySwapMax=0`, `CPUQuota` (`srt/config.ts:618-647`);
  the hosted plans give Team 3 GiB / 1.5 CPU / 2 runs at a time (item 8 below); no GPU anywhere.
- Network: "Full internet" for new teams (decision 20261207-devenv-full-default-new-teams), with the deny lists; a
  blocked host gives one card per command (`tool.ts:469`).
- Preview: the Preview button on a Linux server; a Mac office server gets none (`tool.ts:84-93`, `:445-451`).
- Docker and nested containers: not available (`srt/config.ts:190`).
- Video tools: HyperFrames, `chrome-headless-shell` and `ffmpeg` are installed by default
  (`scripts/system/packages.json:58-66`, `:123-125`, `:156-161`): the render did not fail for missing tools.
- Each hosted team has its own instance (no packing); a heavy render slows only that team's own runs.

**Why the owner's render stopped.** A run killed at its time or memory limit does **not** stop the answer: the step
fails, the AI gets "Stopped: the time limit (120 s) was reached." or "…ran out of memory" (`tool.ts:464-465`,
`runner.ts:1289-1302`) and the turn goes on. A bare "중지됨" on the answer means the whole turn was stopped
(`turn.ts:7485`): Stop pressed (pressing Stop while a typed message waits also sends it,
`web/src/store/sendQueue.ts:346-350`), the chat or project changed, an account disabled, Local Claude Code switched
off. Most likely: the render ran as a normal command into the 120 s limit or ran long, and Stop was pressed to ask
"왜 서버에서?". Also found: a disk-full or other stop is reported as a bare "Stopped." (`runner.ts:1302`,
`tool.ts:466`). R10.3 confirms it from the audit row.

**srt dev capability** (a separate read-only audit, origin/dev `f42d457dd0`, 2026-12-09: "can development on a team
server feel like local development?"). Overall: **about 60% of local development** — a good AI workbench for install,
build, test and render tasks, not a developer's own environment. How every run works: the engine has no Bash;
`box_shell` → the server → srt (bubblewrap and a site proxy) inside `trina-dev@<runId>.service`, as the account `axrun`
(`server/src/devenv/tool.ts:4-5`, `srt/runner.ts:1-5`, `scripts/dev-env/srt/devenv-run.service.in:21,26,34`).

| # | Item | Verdict | Where it stops (file:line) | Effort to fix |
|---|---|---|---|---|
| 1 | Internet, packages | Partly | Default sites are npm, PyPI, GitHub (`shared/src/dev-env-domains.ts:6-13`); crates.io, bun, apt mirrors need "all sites" or a site card. New teams have "all sites" on; older teams keep it off. IP literals, local names and the team server stay blocked (`srt-full.mjs:24-43`). The deny record covers ordinary commands only; a job or dev server that hits a blocked site fails with no card (`srt-full.mjs:80-90`). No root, so **no apt** (`devenv-run.service.in:48,69-70`). `npm i -g` and `uv tool install` go to the run home (`srt/config.ts:546-551,595-600`); `pip --user` is off (`srt/git-guard.ts:52`). In shared chats the home is new for every command (`config.ts:117-120`). | small (deny record for jobs) / large (apt, root) |
| 2 | File system | Partly | Writable: the team folders the person can open now, the run home, the chat work folder (`config.ts:330`, `runner.ts:7-10`); system folders read-only (`config.ts:184`); hidden: the base folder, `data/` `secrets/` `config/` `agent/` `team/.system`, other people's `users/`, secrets in `/etc` (`config.ts:189-202,321`). `skills/` read-only. | none |
| 3 | git | Partly | https clone works; **push fails**: "a run holds no credentials today" (`tool.ts:10-12`); credential helpers, askpass and hooks are forced off (`git-guard.ts:26-53`); no SSH keys. | large (a per-command credential helper; the "hole 2" slot is already there) |
| 4 | Dev server and preview | Partly, in practice blocked | A run can listen on `localhost:3000` and the next command of the chat reaches it (`config.ts:339`, `runner.ts:25`). The Preview button needs `MYCEL_DEV_PREVIEW_ORIGIN` (`server/src/devenv/preview.ts:36-39`), which **no image or installer sets** (tests only), so the AI is told there is no Preview (`tool.ts:72`). Even with it, WebSockets are refused, so no HMR (`preview.ts:17,122`). Dev servers stop after 8 h and after 10 min under 2% CPU (`runner.ts:74`, `:1625-1638`). | small (wildcard domain, env value) / medium (WebSocket proxy) |
| 5 | Long processes | Partly | Command at most 30 min (`tool.ts:56`, `srt/queue.ts:25-27`); job 6 h, dev server 8 h (`runner.ts:73-74`, `:1612`); systemd limit 29400 s (`devenv-run.service.in:41`). Jobs survive a server restart (`runner.ts:27`). No tmux-like sessions. | medium |
| 6 | Docker, databases | **Blocked** | No root or capabilities; `/run` and `/etc/docker` hidden (`config.ts:190,202`); `socket(AF_UNIX)` denied by srt's seccomp (`config.ts:536`), so **postgres (Unix socket) and Docker are out**; redis or sqlite over TCP or files can run as jobs. | large (a rootless container or microVM runtime per team) |
| 7 | Interactive programs | **Blocked** | stdin is `ignore` (`srt/system.ts:316,582`); `TERM=dumb`, `CI=1` (`config.ts:587-588`). No TUIs; prompts need `-y` flags. | large |
| 8 | CPU, memory, disk | Partly (cgroups) | Plans: Starter 1536 MiB / 1.5 CPU / 1 run at a time, **Team 3072 MiB / 1.5 CPU / 2**, Business 6144 MiB / 3 CPU / 3 (`scripts/image/files/mycel-devenv-boot:15-22`), from a root-owned `dev-env.json` the server cannot raise (`srt/plan.ts:42-44,72-81`); swap 0, so a run over its memory is **OOM-killed** (`devenv.slice.in:7-11`); one file at most 4 GiB, 4096 open files (`run-wrap:48-49`); all runs stop when the disk is low (`runner.ts:1577-1578`). | small (plan numbers) |
| 9 | Test tools | Partly | One browser, chrome-headless-shell (`config.ts:538-545,602-606`); Debian chromium dies on the Unix-socket rule (`srt/box-browser.ts:2`); jest, vitest, pytest work. | small |
| 10 | `.env`, secrets | Partly | The run's environment is a fixed list (`config.ts:555-610`, `run-wrap:42` `env -i`); **no secrets store for `box_shell`**; a project's `.env` is visible to every member and the AI who opens the folder; only connector programs get a secret channel (`stdio-bridge.mjs:16-21`). | medium |
| 11 | claude/codex CLIs inside the sandbox | Partly, not advised | Installable, but api.anthropic.com needs "all sites", no stdin to sign in, a key would sit in the command text; by design "engine and model tokens never enter a run" (`tool.ts:4-5`); a shared team key raises the terms question. | medium |
| 12 | Several people in one project | Partly (works well) | A home per person and folder (`config.ts:115-120`); one command at a time per folder (`runner.ts:13`); who changed what is recorded (`tool.ts:7-9`); repo hooks never run. The run slots (Team: 2) are shared by the whole team: a command waits up to 5 min, a dev server gets "Preview is full" (`runner.ts:13-20`). | none / small |
| 13 | Why a render stops | — | (a) as an ordinary command: 120 s default, 1800 s max (`tool.ts:56,368`, `queue.ts:27`); (b) a job: 6 h; (c) **OOM kill at the plan's memory (Team 3 GiB, swap 0)**; (d) an output file over 4 GiB (SIGXFSZ, `run-wrap:48`); (e) low disk stops every run (`runner.ts:1577`); (f) folder access or network changed (`runner.ts:1600,1606`); (g) shorter command time while an update waits (`tool.ts:602-605`); (h) `TasksMax`. A CPU cap only slows. | — |

Largest gaps: git push and secrets (medium, the "hole 2" slot); no Preview in production (small to enable, medium for
HMR); no root, Docker, Unix sockets or stdin (a different runtime: large). The audit also notes the owner's direction
of 2026-12-01, "왠만하면 터미널(본인들의 환경에서) 돌리도록 할꺼야": growing the server sandbox to local level runs
against it.

**The owner's render, narrowed.** With Chrome and ffmpeg in a Team plan's 3 GiB and no swap, an OOM kill (c) is as
likely as the 120 s command cap (a). Either way the step failed with a reason only the AI read; a bare "중지됨" on the
whole answer then came from the turn being stopped (above). The run logs (the `dev_env.command` audit row's
`result.signal`, R10.3) on that server decide which; this plan could not read them.

**A, B and C side by side** (with the audit's facts; the first judgement, made with the validator's 8 GiB / 4 CPU
limits instead of the real plans, favoured C and is withdrawn)

| | A: server engine + local tools | B: stock CLI on the laptop | C: server first |
|---|---|---|---|
| Quality for development | The person's own setup through `local_*` (R14); the T3 eval decides | Best for Claude, own setup | About 60% of local: no push, no secrets, no Postgres or Docker, no interactive programs, no Preview in production |
| Speed | The laptop's CPU; a round trip per tool call | The laptop's CPU; model calls through a proxy | Team plan 1.5 CPU, 2 run slots shared by the whole team; no plan above 4 CPU / 8 GiB (`srt/plan.ts:40-43`) |
| Heavy jobs | Good on the laptop; a closed lid → R9 | Same, no clean hand-off | OOM risk at 3 GiB with no swap; survives a closed lid; queues behind teammates |
| Engines | All | Claude only today; API engine not covered | All |
| Non-developer UX, cards | Run cards in Ask mode (Q1); hand-off lines | Install; the CLI's own prompts | Fewest cards |
| Laptop closed | R9 (the session stays on the server; only tools move) | Session stuck on the laptop | Nothing to hand off |
| Privacy | Files on the laptop and the synced team folder | Same, plus the person's own hooks and MCP | Work files on the team server |
| Security | New laptop-side surface (T2), `local_bash` review | Claude Code's own permission modes | One reviewed sandbox |
| Windows / Linux | Three OS paths | Per-OS installs | Same on every client |
| Build size | PR 1-8 | Largest, and still needs A | Small for documents and renders; medium to large to reach local-dev parity (credentials slot, Preview, another runtime for Docker and sockets) |
| Owner direction | Matches 12-01 "본인들의 환경에서" and Rule 2 | Matches 12-01 | Against both |
| Terms | As today | Shared subscription through a proxy is risky | As today |

**Final recommendation (this plan and the independent reviewer agree): A as the default, C as its fallback, B as the
off-by-default developer engine.** The server engine with local tools works on the person's computer whenever the
desktop app is usable (R1-R15). The team server does the work when there is no computer: the laptop closed or asleep
(R9), web or phone, shared-without-desktop, scheduled and Slack runs, and work the person leaves running ("자기 전에
돌려놔", R1.6). A server render or build always runs as a job and always says why it stopped (R10). Reasons:
1. The server's gaps are built into the sandbox, so upgrading does not close them: no root, Docker, Unix sockets, stdin
   or push credentials. The laptop has all of them, and A reaches them with nothing to install.
2. Capacity is capped and shared: Team 1.5 CPU, 3 GiB, no swap, 2 run slots for the whole team, and no plan above
   4 CPU / 8 GiB. A render or big build is faster and less likely to die on the laptop, and does not block teammates.
3. It fits the owner's 12-01 direction and Rule 2 and keeps C's strengths as the fallback: work goes on when the laptop
   closes, because the session stays on the server and only the tools move.

What would change it: real use is mostly documents and office tasks on small inputs with rare renders (then C by
default, A for developers and computer-bound work); the T3 eval shows `local_*` clearly worse; the R9 hand-off proves
unreliable; the sandbox gains Unix sockets, credentials and Preview and plans rise well above 4 CPU / 8 GiB.

**Improvements to C that this plan still wants, since C is the fallback** (small, server-only, can ship first):
renders and builds as jobs by default (`tool.ts:58`); R10's stop reasons, including disk and other stops now reported
as a bare "Stopped." (`runner.ts:1302`); a job that hits a blocked site says so (`srt-full.mjs:80-90`); the plan's
memory for video (Team 3 GiB is tight for Chrome and ffmpeg). Larger C work (push credentials in the "hole 2" slot,
production Preview, a runtime for Docker and sockets) is out of this plan.

## Scope

In: R1-R16. Out: skills' scripts on the computer (R1.7, later); an Admin "server only" team policy (Q3); installing
programs on the computer (R8); folder rename after a project rename (R3.6); Auto mode for Codex/API (separate plan);
the 올리기 bug (another agent).

## Steps (PR split, in order)

Each PR: its plan link, `changes/<topic>.md`, its decision file, version impact (docs/RELEASE-CI.md "Version numbers":
a visible change is minor). Each PR ships alone without breaking the ones before it.

1. **PR 1: no folder, sync or send cards** (desktop + one server field). R3 (auto folder: name from the server,
   ours, `~/Trina` check, cloud, people in `projectKey`, removed-from-project line), R4.1, R4.4 (`.pfx`, `.pypirc` in
   `exclude.ts`), R4.6 (no large-delete card in our folders, local `TRINA_WORK`), R5.1 (no `terminal_files` card in
   private chats and own projects; `in` sets the flag), R5.3 (Always on the outside card), R5.6 (plain received-code words), `chatFolderAsk`, bridge 9.
   Server: the link answer carries the team folder's name. Decision `<date>-auto-project-folder.md` superseding
   [20261206-chat-folder-first](../../decisions/20261206-chat-folder-first.md) and the `terminal_files` card rule of
   20261201-terminal-shared-heavy-jobs (change both old files' Status lines). Version: **minor**.
2. **PR 2: lean folder panel and run card words** (desktop). R6.2, R6.3, R6.4. Decision `<date>-folder-panel-lean.md` (changes "Rule, the
   sections" of 20261208-folder-side-panel). Version: **minor**.
3. **PR 3: one set of files** (desktop + server). R4.2 (sync by chat: the C9 refactor; flush; receive-only; bridge
   10), R4.3 (`box_shell` in the chat root with versions and access checks), R4.5, R5.5 (the receive carries author and
   turn; no flag for one's own turn). Version: **minor**.
4. **PR 4: ready check and missing programs** (desktop + server). `LOCAL_READY_CALL` (R1.1), R8 (PATH check in the run
   shell, Windows stubs), bridge 11. Version: **minor**.
5. **PR 5: local-first routing** (server + shared). R1, R2, R6.1, R11, R12: `local-first.ts`, the `on_server` field
   with per-call re-checks (`computer_gone`, `local_failed`, `missing_program` from PR 4), the local-first "Where you
   run", the memory lines, the step words, the steering of team `write`/`edit` (only for apps with bridge 13). Needs PR 3 and 4. Updates
   docs/CONNECTIONS.md (the desktop terminal bullet at line 91: commands run on the asker's computer first; a project's
   files are copied to each member's computer that works on it). README "One team brain" after it ships. Decision
   `<date>-local-first-runs.md`. Version: **minor**.
6. **PR 6: server stops say why** (server + web; small and server-only, may ship first). R10, all app languages (en,
   ko, ja, es, zh, id), and R16's C improvements: renders and builds as jobs by default, disk and other stops with a
   reason (`runner.ts:1302`), a job that hits a blocked site says so, the plan memory for video. Starts with R10.3.
   Version: **minor** (new visible words).
7. **PR 7: the laptop closes mid-run, and runs that end later** (desktop + server + web). R9.1-R9.5 (keep awake,
   heartbeat, `computer_gone`, take over with a new output name, hold sends after reconnect, app quit, the `handoff`
   turn for a run that outlived its answer), R9.7 (running step state, end report with file cards, one notification),
   the offline banner that blames the internet only when it is the person's (P26), bridge 12. Decision
   `<date>-run-handover.md`. Version: **minor**. (R9.7 alone is small and may ship first as PR 7a: it fixes the
   walk's worst result, P22.)
8. **PR 8: first-class tools on the computer** (shared + desktop + server). R14. 8a: `local_read`, `local_write`,
   `local_edit`, `local_glob`, `local_grep` (can follow PR 3 directly). 8b: `local_bash` with its own security review.
   Then the eval gate (T3) before `local_*` replaces `terminal_run` as the default. Bridge 13. Decision
   `<date>-local-file-tools.md`. Version: **minor** each.

## Decisions

New files, each with its PR: `<date>-auto-project-folder.md` (PR 1), `<date>-folder-panel-lean.md` (PR 2),
`<date>-local-first-runs.md` (PR 5, changes the heavy-jobs rule of 20261201-terminal-shared-heavy-jobs),
`<date>-run-handover.md` (PR 7), `<date>-local-file-tools.md` (PR 8). Each writes down that a project's files are
copied to the computer of every member who works on it from the desktop app, and what happens when they leave (R3.9).

**Rejected alternative: a personal setting "AI 작업 실행 위치: 자동 / 항상 팀 서버".** The owner first leaned to it
("서버에서 도는것도 옵션을 줘야하나.."), then dropped it ("비개발자는 그게 뭔지도 모를건데"). The good part of the
server (it goes on when the laptop closes) is kept by R9 with no choice.

## Risks

- Security: R5.1, R5.3, R5.5 and R4.6 remove or loosen cards; the desktop keeps the folder rule, the received-code
  flag for others' files, the exclusion table, the server's file checks. Auto mode already accepts that a compromised
  team server could forge an allow (decision 20261206-terminal-auto-mode); local-first sends more work that way, all
  behind the app's own rules. R14's risks: T1-T7.
- Team files on laptops: every member who works on a project from the desktop gets a full copy (R3.9 says what happens
  when they leave; Q3 is the admin switch if a customer asks).
- Disk and first download: R3.5.
- Windows: `%USERPROFILE%\Trina`, OneDrive and Known Folder Move (R3.4), device names and path length (R3.2), `py`
  and Store stubs (R8), PowerShell's messages (R8), job objects (R9.3), Modern Standby (R9.2), junctions (R7.2).
  Linux: logind for keep-awake (R9.1). Every PR is tested on all three.
- Cards: Q1 (Ask mode shows Run cards where the server needed none).
- Every new line in the app languages (desktop `desktop/src/common/i18n.ts`, server `server/src/chat/i18n.ts`, web
  `web/src/i18n/`).
- No migration file.

## Tests

Every PR: `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, the area's unit
tests; for UI the desktop e2e on macOS, Windows (the Windows QA PC, with the coordinator's clearance) and Linux.

- PR 1: `tests/unit/e-run-card.test.ts` (no folder question; names: project, the server's chat folder name, Korean, 80
  characters, Windows device names and the 240-character path rule, " (2)" for a folder not ours, an empty folder not
  ours skipped, `~/Trina` as a symlink, OneDrive env paths, two people on one computer); `e-folder-sync.test.ts`,
  `e-folder-sync-edges.test.ts` (our folder: empty, local-only, both → no question and no flag; a picked folder still
  asks; first link during the AI's own run; a frame render's deletes → no card in our folder, card in a picked one;
  `.pfx` and `.pypirc` never sent; a `.key` Keynote file still sent); `e-terminal*.test.ts` (`terminal_files` with no
  card in a private chat; `in` sets the flag; `out` refuses excluded files; outside-folder card offers Always, home walk
  does not); `desktop/e2e/terminal-ai.spec.ts`, `folder-sync.spec.ts` (a new chat's first run: zero cards to a synced
  file); Local Claude Code starts with no question.
- PR 2: `desktop/e2e/folder-side-panel.spec.ts` (rows present and absent; Claude section only with a session),
  `web/test/unit/folder-chip-open.test.tsx`.
- PR 3: a run of a chat not on screen syncs; a second team's chat while the first is on screen; flush before a server
  read after a local run (the server reads the new file); receive at turn end; `box_shell` in a no-project chat works
  in the synced chat root with versions; documents mode unchanged; a file written by the AI with team `write` then
  run locally → no card (R5.5), a teammate's file → card, my edit on a stale base → card, code written by `box_shell` → card; `e-folder-sync-two-computers.test.ts`.
- PR 4: `LOCAL_READY_CALL` answers (ready, can make, refused, cloud, disk, size); PATH check finds Homebrew tools when
  the app was started from Finder; Windows `where.exe` skips the `WindowsApps` python stub; exit 127 and PowerShell
  "is not recognized" detection.
- PR 5: each condition of R1.1 (phone, web, Slack, schedule, recovered, store build, side chat, old app, reader,
  GitHub empty/cloned); the `box_shell` gate (refused without a reason; `computer_gone` re-checked per call; AI-claimed
  reasons recorded); the prompt (local-first "Where you run", memory lines); a queued message in a shared chat and a
  combined desktop+phone queue never reach another member's window; step words; a Codex-engine and an API-engine turn
  routed the same.
- PR 6: each stop's words on the step and the answer (timeout, oom, Stop by me, Stop by another member, chat
  deleted, project left, update, stall, a killed job), all languages.
- PR 7: keep-awake held and released; socket closed mid-run → server takes over with the line and a new output name;
  heartbeat miss with the socket open; the app returns → sends held, run stopped, nothing new sent; app quit and app
  update mid-run; a run that outlived its answer → `handoff` turn; the result comes down; a 60 s local render after
  its answer → the step goes from 실행 중 to done with the mp4 as a file card, no second message; the same after the
  team server was down during the run.
- PR 8: path escapes (symlink, junction, `..`, hard link, a swapped folder), no-follow writes, excluded files ask,
  shared-chat reads ask once with Always, diffs on steps, streamed output masked; `local_bash` per-line rules and no
  Always for scripts; Windows PowerShell; the eval gate (T3).
- **The owner's case end to end** (after PR 1-6): "트리숲 소개영상 hyperframe으로 10초짜리 만들어봐" in a private
  desktop chat: zero folder, sync and send cards; runs on the computer; the mp4 is in `~/Trina/Chats/<title>/` and in
  the team's `내 파일 › 동기화 › <title>`; no memory saved about where to run. Then (after PR 7) the laptop put to
  sleep mid-render: the step says it moved; the server's result comes down; the local leftovers are named in the panel.
  Then server → local: a job started on the server with "자기 전에 돌려놔", next morning a local turn continues from the
  synced files.

## Open questions (only where the code forces a choice)

- **Q0. Local first (A) or server first (C)?** The owner floated server first after deciding local first.
  Recommendation: **keep local first (A) as the default, with C as the fallback** (R16: the server sandbox is about 60%
  of local development, capped at Team 1.5 CPU / 3 GiB / 2 shared slots, and no upgrade lifts its built-in limits).
  Build PR 1-8; the small C improvements in R16 ship first. PR 1 and PR 2 are needed either way.
- **Q1. More Run cards in 매번 묻기.** Server runs needed no click; local runs ask unless an Always rule, the read-only
  set or Auto covers them (C20). The owner said the approval rules stay. Recommendation: keep them; show the existing
  "자동 모드로 바꿀까요?" offer at the person's first local run (Claude Code engine); Codex and API rely on 항상 허용
  until their Auto ships. The walk never saw the offer in about 6 runs (P28): find out why before PR 5 (the team's
  value, the engine, or a bug).
- **Q2. The whole-home-folder walk card has no Always** (decision 20261206-chat-folder-first, review B7) while Rule A
  gives every card one. Recommendation: keep it without Always (it reads every file the person has; the AI is told
  never to do it); every other outside-folder card gets 항상 허용 scoped to that folder (R5.3).
- **Q3. A team-wide "서버만" policy for admins.** Not built. Recommendation: wait until an admin asks; it would be one
  Admin switch that makes R1.1 false for the team (and keeps project files off members' laptops).
- **Q4. The size above which a first download makes the turn run on the server** (R3.5). Recommendation: 2 GB; the
  folder fills in the background.
- **Q5. Anthropic's terms and R14.** The terms (Claude Code legal page, read 2026-11-04) say each end user must use
  their own API key or subscription and a third party may not route requests through users' Claude.ai credentials.
  R14 changes where **tools** run, not who calls the model: the model call still comes from the team server's engine
  with the team's own AI connection, as today; the computer only runs file and shell tools, as `terminal_run` does
  now. So R14 adds no new subscription use, and it needs no local Claude login at all. Recommendation: no change;
  confirm with Anthropic only if a customer server runs on a team's Claude subscription rather than an API key.

## Walk

A separate agent walked the flow in the real desktop app on 2026-12-09: origin/dev `561be744c8`, the desktop dev build,
a **copy** of the local QA team (never the shared one, never a real team) on a private port, the scripted test
engine, the Korean UI, two app instances (qa-owner, qa-member) with their own app data and a stand-in home folder, so
nothing was written to a real `~/Trina`. Everything was removed afterwards. The screenshots are on the published page
of this plan (they are not committed: they are QA pictures, not docs).

**One task, "render a 10 s video", from the first message to a file the person can open, today:**

| | Private chat | Shared project chat |
|---|---|---|
| Messages typed | 2 (the result needs a second ask, P22) | 2 |
| Clicks | 5: send, 새 폴더 만들기, 실행, send again, 보내기 | 6 (+ 계속 on the once-per-person notice) |
| Cards | 3: folder question, run card, send-file card | 4 (+ the notice; the first-sync question waits in the panel) |

**Target after PR 1-7:** 1 message; 0 folder, sync and send cards; the run card only in 매번 묻기 without an Always
rule (Q1), so 0-1 clicks; the result arrives as a file card by itself (R9.7).

Steps walked (screenshot → what was seen): `04-folderq.png` the folder question with 다른 폴더 고르기 / 새 폴더 만들기 /
취소 while a step already runs behind it; `05-newfolder.png` `~/Trina/새 작업 폴더 1` and the run card; `06-running.png`
the chip's running badge; `07-panel.png` the panel's sections (MacBook Pro, the folder, Finder에서 열기, 바꾸기, 연결
끊기, 방금 동기화됨, the Claude Code hint, 실행 중 with 중지); `08-after-run.png` nothing new when the run ended;
`09-files-card.png` and `10-files-sent.png` the send-file card and "파일 1개 저장"; `13-steps.png` the ✓ at start;
`14-card2.png` the second run asks again; `16-after-quit.png` after quitting; `17-offline.png` to `19-back-online.png`
the team server down and back; `22-shared-first.png`, `23-shared-run-card.png` the shared notice and the run card's "공유
채팅 '…'에서 요청"; `24-first-sync.png`, `25-after-upload.png` the first-sync question in a project; `28-member-shared.png`
to `30-member-runcard.png` a member's run and the received-code card.

Not covered: Windows (needs the coordinator's clearance for the Windows QA PC); a real Cmd+Q (the walk used a signal);
the real AI's wording (the scripted engine); the server's 120 s `box_shell` limit (no dev environment in that copy);
one person on two computers; whether the send-file card repeats (the scripted engine did not call it twice). These go
into the PRs' tests.

## Review findings and how they were resolved

Independent reviewer (separate agent, opus, read the plan and the code). Pass 1 on the first draft: 26 findings (6
blockers); pass 2 on R14: 7 more (2 blockers); a separate judgement of option A vs B (R15). All are resolved in this
version:

| # | Sev | Finding | Resolution |
|---|---|---|---|
| 1 | Blocker | The AI's own team-tool writes come down as "received code" and the next run asks with no Always. | R5.5 (own turn not flagged), R14 (team `write`/`edit` steered to `local_write` in local-first turns), P19, tests in PR 3. |
| 2 | Blocker | The large-delete card fires on a frame render; no local scratch folder. | R4.6 (no card in our folders for the AI's own deletes; local `TRINA_WORK`), P20. |
| 3 | Blocker | The `box_shell` gate shipped before its escape routes. | PR order: files (PR 3) and ready check/programs (PR 4) before routing (PR 5); `computer_gone` and `local_failed` re-checked per call in PR 5. |
| 4 | Blocker | Secret rules after the silent first link; wrong file; `*.key` would break Keynote. | R4.4 points at `exclude.ts`, adds `.pfx`/`.pypirc` in PR 1, keeps `*.key` out; C23. |
| 5 | Blocker | Removing the `terminal_files in` card lets an injected AI drop code. | R5.1: `in` sets the received-code flag (except own-turn files); `exclude.ts` applies to `out`. |
| 6 | Blocker | The turn-start check never runs for a new chat. | R1.1 `LOCAL_READY_CALL`, sent whenever the terminal tools are offered (PR 4). |
| 7 | Major | Sync follows the chat on screen in many places; `projectOf` uses the window's team. | C9 and R4.2.1: per-chat `syncFor`, `projectOf` per team; test with a second team. |
| 8 | Major | `box_shell` in the chat root skipped versions, access, documents mode and shared chats. | R4.3. |
| 9 | Major | One bridge version for several features. | R13.1: one version per feature. |
| 10 | Major | A reader's output never goes up. | R1.3: readers are never local-first. |
| 11 | Major | GitHub mode with an empty folder gets stuck. | R1.3: not local-first until cloned. |
| 12 | Major | A room's side chat passed the check. | R1.1 excludes it. |
| 13 | Major | Stop reasons misread (restart and stall already have one). | C14, P1, R10.1, R10.3 corrected. |
| 14 | Major | Queued-message pointer wrong; "no-person call refused" false. | C19, R1.2, R7.3 corrected; tests for queued and resumed turns. |
| 15 | Major | A run that outlived its answer was deferred. | R9.5 in PR 7. |
| 16 | Major | Take-over can double-write. | R9.2 new output name; R9.3 hold sends after reconnect. |
| 17 | Major | A huge first download is silent. | R3.5, Q4 (2 GB). |
| 18 | Major | Team files spread to every member's laptop. | R3.9, decision files and CONNECTIONS.md (PR 5), Q3. |
| 19 | Major | Program check reads the app's PATH. | R8: checked in the run shell; Windows `where.exe` without Store stubs. |
| 20 | Major | AI-claimed `on_server` reasons can bring P2 back; an unanswered card leaves the turn stuck. | R1.5: server-set reasons separate, `local_failed` covers unanswered; reasons recorded on steps and audit. |
| 21 | Minor | Name length 60 vs the team's 80; first-turn names locked. | R3.2: the server's name, 80, Windows path rule; one rename while empty. |
| 22 | Minor | "Never on their computer" prompt lines. | R11.1. |
| 23 | Minor | `~/Trina` itself a link or redirected. | R3.4. |
| 24 | Minor | Keep-awake gaps on Linux and Modern Standby. | R9.1, R9.2 heartbeat. |
| 25 | Minor | PR 6 version. | Minor. |
| 26 | Minor | Missing states (chat deleted, project deleted, two people on one computer, app update, first link during a run). | R3.1, R3.8, R3.9, R4.1, R9.4. |
| 27 | Blocker | Multi-line `local_bash` vs one-line rules; Always prefix matching a script. | R14: per-line checks, scripts never match Always, 8b gets its own security review. |
| 28 | Blocker | No-click `local_read` in shared chats leaks the asker's files. | R14: a read into a shared chat asks once per folder with 항상 허용; synced files need none. |
| 29 | Major | Secret set and output masking. | R14: `exclude.ts` set asks first; `maskSecrets` and `redact` on output. |
| 30 | Major | Write safety. | R14: no-follow, `fstat`, `nlink`, temp then rename, `realpathSync.native`. |
| 31 | Major | Team writes into the synced folder in local-first turns. | R14 steering, R5.5. |
| 32 | Major | Non-PTY process lifecycle. | R14: process group / job object, closed stdin, login-shell PATH, PowerShell. |
| 33 | Major | 8a should come earlier; own bridge version. | PR 8a may follow PR 3; bridge 13. |
| A/B | — | Independent judgement of A vs B. | R15: A default, B optional (same as the reviewer). |

Pass 3 (confirmation on the rewrite): 6 of the 8 blockers resolved, #1 and #7 partly; new findings, all resolved:

| # | Sev | Finding | Resolution |
|---|---|---|---|
| B1 | Blocker | PR 5 steered team writes to `local_write`, which ships only in PR 8a. | R5.5, PR 5: steering only for apps with bridge 13; before that team writes are allowed under R5.5. |
| B2 | Blocker | The own-turn exemption could launder others' code (a stale base; `box_shell` / `copy_files` output). | R5.5: exempt only team-tool edits whose base hash is this computer's copy; code from `box_shell` or `copy_files` keeps the flag; tests in PR 3. |
| M3 | Major | Combine without a flag lets team-only code in. | R4.1: flag the team-only paths that came down. |
| M4 | Major | No large-delete card could let a wrong `rm -rf *` wipe a project. | R4.6: no card only for paths created during this chat's runs. |
| M5 | Major | Holding sends leaks at the next full sync; clocks cannot be compared. | R9.3: move every change since the last send aside, out of the sync; keep a finished local result and cancel the server run. |
| M6 | Major | Per-line checks vs multi-line scripts, blocks, here-docs, `cd`. | R14: no click only for a flat list of simple lines on exact rules or the read-only set with `cd` tracked; blocks and here-docs always ask, no Always. |
| M7 | Major | `local_failed` must not cover a declined or refused run. | R1.5. |
| M8 | Major | File cards from the app's names; a finished step is patched once. | R9.7: cards only from team paths received in that send, audience-checked; a new step-update path. |

## Result

Filled in at the end of each PR.
