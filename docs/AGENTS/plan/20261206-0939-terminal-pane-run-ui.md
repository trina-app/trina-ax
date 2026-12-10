# Desktop: no terminal pane; the AI's runs become chat steps, asked inline, in a folder the person chose

- Date (UTC): 2026-12-06 09:39
- Branch: `fix/terminal-pane-run-ui`
- Status: in progress. Direction approved by the owner 2026-12-06 ("괜찮은데?"); plan review passed with 8 blockers,
  folded in below ("Plan review"); where the review and the text above differ, the review wins
- Where: desktop/ (main process, its own trusted views), shared/ (terminal tool input, step words, bridge), server/
  (step label, prompt lines), web/ (steps, folder chip). Why: the run and the folder are the desktop app's; the step
  list and the composer are the web app's, which the phone shell shows too (docs/REPOSITORY-RULES.md)
- Version impact: minor. The terminal pane, its tabs, the View menu item and Ctrl+` go away and the AI's runs and the
  folder controls move into the chat: a visible change of how a feature is used. No protocol break: an older web page
  in a newer app and a newer page in an older app both keep working (Risks).

## Goal

The owner looked at 0.40.0's terminal pane on a Mac and called it a broken UI ("망한 UI"), then decided (2026-12-06):

1. "야 우리 비개발자를 위한 앱이야 터미널을 안보여줘도 됨": the person never sees a terminal.
2. "터미널 다 지우는거 어떄? 비개발자가 주 인데": remove the pane completely, also as an opt-in. No tabs, no +, no
   pane, no window controls, no menu item, no shortcut.
3. "내 맥북에는 이미 해당 폴더가 있는데, 우리는 클로드 코드랑은 다르게 폴더를 안정하고 하잖아. 그래도 괜찮을까?":
   Claude Code always starts in a chosen folder. A Trina chat has none by default, so in the screenshot the AI ran
   `find ~ -maxdepth 5 -type d -name ".git" -path "*trina*" 2>/dev/null | head -20` over the whole home folder to find
   a repository. That is ugly and risky.

What changes for the person:

- The AI's commands show as steps in the chat, like Claude Code desktop and claude.ai show tool steps: one plain line
  ("Finding Trina projects on this computer"), a status, and "자세히" that opens to the exact command and its output.
- A command that needs an OK asks right there, at the bottom of the chat where the composer is, in a compact card:
  what it does in plain words, where (the folder's name; "홈 폴더" for `~`), and the buttons Don't run / Always allow
  (when offered) / Run. The command itself is in the card's "자세히".
- A chat with no folder asks once, in the same place, "어느 폴더에서 할까요?" before the AI's first run, with recent
  and suggested folders, "다른 폴더 고르기" and "새 폴더 만들기". The AI no longer searches the home folder by itself.
- The folder of a chat is one quiet chip in the chat header. It opens a small panel: change or unlink the folder, the
  folder sync's state and its few buttons, and the programs the AI left running, each with Stop.
- Redirects that only throw output away (`2>/dev/null`, `| Out-Null`, …) no longer make a command "asked every time"
  (step 9).

## Scope

In:

- Remove the terminal pane UI: tabs, +, the place menu (bottom/right/window) and the pane window, the drag edge, xterm.js
  in the renderer, the empty state, the auto-open on a question, the rules list in the pane (Settings › Allowed for
  Trina already lists and removes rules: `bridge:terminal-rules`), View › Show/hide terminal and Ctrl+`.
- Keep the engine: `terminal_read / run / stop / files`, the pty helper (mycel-term), the headless screen model
  (main/term-screen.ts), the rules, the guard, the folder sync and GitHub mode. AI tabs keep running headless; "the
  user's own tab" no longer exists, so `terminal_read` reads the AI's tabs of the chat.
- Plain step words for runs (a `description` input, as `box_shell` has), the run step's "자세히" (command + output).
- The inline run card and the folder question, in a trusted view of the desktop app (Decisions 1).
- The folder chip and its panel.
- The discard-redirect change for POSIX and PowerShell (step 9).
- Docs, user guides, i18n (6 desktop locales, 6 web locales), e2e moved to the new places, a decision file.

Out:

- Auto mode ("run on its own, ask only for risky commands"): its own plan. This plan only keeps the touchpoints
  (Decisions 6).
- A way for the person to type in a shell. Developers use their own terminal; the AI can still run and read.
- A web screen for the GitHub-mode admin reset outside the chip panel.

## Decisions

New decision files:

- `docs/decisions/20261206-terminal-pane-removed.md`: "2026-12-06 terminal pane removed; owner: non-developers are
  the main users". Supersedes the pane parts of 20261130-desktop-terminal.md (where it sits, tabs per chat, place menu,
  Ctrl+`) and the "on the pane's own bar" wording of 20261130-desktop-terminal-ai.md and 20261201-terminal-always-allow.md.
- `docs/decisions/20261206-chat-folder-first.md`: the folder question, the default folder, the chip (Decisions 3–5).
- `docs/decisions/20261206-terminal-discard-redirects.md`: step 9.

The choices, with why:

1. **The run card is the desktop app's own view, shown over the composer.** The team page must never answer a run
   (20261130-desktop-terminal-ai.md: "the team page cannot answer it"; the page is served by the team server and shows
   text others wrote). So the card cannot be React in the chat. It is the existing trusted `term` WebContentsView
   (renamed `runcard`), placed over the composer's box while a question waits, the way Claude Code's permission prompt
   takes the composer's place. The page reports its composer's box through the bridge (`composerBox(rect)`); the app
   clamps it into the page's area. A wrong box can only misplace the card, never answer it; with no box (an older web
   page, a page that is not a chat) the card sits at the bottom centre of the page column, at most 720 px wide. The
   page can still not click it (another view), the 1-second lock against a click meant for something else stays, and
   the answer still carries the exact line shown. The card is sized to its content (it reports its height), nothing
   else of the window moves. The chat step above it says "확인을 기다리는 중" while it waits.
2. **The card's words.** Title: the AI's plain description, else "명령 하나를 실행하려고 해요". Second line, muted: the
   folder's own name ("Trina-ax 폴더에서"; "홈 폴더에서" for the home folder, never `~`), plus "shared chat X에서
   요청" where it applies. "자세히" opens the exact command in one mono block (and the Always rule's exact patterns
   under Always). Buttons on one row next to the text, in Claude Code's order: 실행 안 함 · 항상 허용 (when offered) ·
   실행. The "why no Always" line shows only when it adds something the person can act on (received team code, the
   team's switch off, a path outside the folder); "this kind is asked every time" goes. "It keeps running after the
   answer" shows only for a command the rules know runs on (a dev server, `tail -f`, `watch`, a trailing `&`). Files in
   / out and the folder sync's questions use the same card with their own words. Removed from today's bar: the beige
   full-width box, the right-aligned rule sentence, the "a rule runs in every chat…" note (moves into Always's
   tooltip), the "Folder: ~." line.
3. **The folder comes first.** When `terminal_run` or `terminal_files` arrives in a chat with no linked folder, the app
   does not run it in the home folder. The card asks "어느 폴더에서 할까요?" with up to 4 choices: folders linked
   before on this computer (most recent first) and folders whose name matches the project's or chat's name, found by
   the app itself (never by the AI) in the usual places only (home, Documents, Desktop, Projects/projects, dev, code,
   work, src, GitHub/github; two levels deep; a few hundred folders at most; the same walk on Mac, Windows, Linux),
   then "다른 폴더 고르기" (the system picker), "새 폴더 만들기" (a folder named after the project or chat, in
   Documents, the person can rename it in the picker) and a quiet "홈 폴더에서 실행" for when the person really wants
   that. The answer links the folder to the project (or the chat, 20261205-folder-sync-solo.md) and the run then asks
   as usual (one card after the other, never both at once). No answer in 3 minutes: nothing runs, as today. The AI is
   told (chat/prompt.ts, only where the terminal tools are offered): never search the whole home folder; work in the
   chat's folder; if it needs another place, say so and let the person choose.
4. **Linking a folder that already holds files is safe.** Today's rules stay and the words get plainer:
   - Trina's sync, the team folder empty: "이 폴더의 파일 N개(크기)를 팀의 '…' 폴더로 보낼까요?" (보내기 / 나중에).
   - Both hold files (the owner's Mac case): "이 폴더와 팀 폴더 둘 다 파일이 있어요." **합치기**: nothing is deleted;
     files on both sides stay, and where the same file differs, this computer's becomes the new version (the team's
     stays in Version history). **팀 파일 쓰기**: this computer's files move to a folder "<name> (연결 전)" next to it,
     nothing is thrown away. Both answers say this in one line under the buttons.
   - A folder that is a git repository with a GitHub remote (`.git` with a `github.com` remote, read by the app from
     `.git/config`, no git run): in a project chat the card suggests GitHub mode first ("GitHub 저장소로 연결할까요?
     Trina는 이 폴더를 보내거나 받지 않고, 코드는 git으로 오가요."), the existing repository step
     (20261205-folder-sync-github.md), with "Trina 동기화 쓰기" as the other choice. A reader never decides (as today).
   - The home folder, system folders and cloud folders stay refused for sync, with today's sentences, on the chip.
5. **Once linked, the folder is the default.** Every run starts there (as today for a linked folder). A run whose words
   leave the folder (`~`, `cd ..`, an absolute path outside) is never auto-allowed and its card says the place in plain
   words ("홈 폴더 전체에서"), so the person sees it; the prompt tells the AI to go outside only when the person asked.
6. **The chip.** Shown in the chat header (next to the chat's title, where the project name sits) of the desktop app only, when the chat has a folder, the chat's project can
   link one, or the AI left a program running in this chat. It shows the folder's name and a small dot only when
   something needs the person (sync off with a reason, files waiting, media to get). Clicking opens the app's own
   panel (the same trusted view, anchored to the chip's box the page reports): the folder's name and full path
   (selectable), 바꾸기 / 연결 끊기, the folder sync's line and its Details (today's items: last synced, waiting, media
   with 받기, combine wait, names Windows cannot use, not written, version history link), GitHub mode's line and its
   quiet links, and "실행 중" with each program the AI left running and Stop. Unlink asks once ("이 채팅은 폴더 없이
   돌아가요. 컴퓨터의 파일은 그대로예요."). Escape, a click outside or the chip again closes it. The page learns only
   the folder's name, whether a dot shows and how many programs run, never the path or the sync details.
7. **Steps.** `terminal_run` gets an optional `description` ("what this does, in a few plain words, in the user's
   language"), as `box_shell` has. The step line is "<description> · <command>" (step-labels.ts), which the web app
   already shows as the words alone with the command in the opened step (localizeStep). Its output is never stored on
   the server (20261130-desktop-terminal-ai.md); in the desktop app the opened step asks the app for the output it
   still holds for that call (`terminal.output(callId)`, the text after the typed line, our own setup lines removed:
   history-off and seal lines never show), up to 200 lines with "더 보기". On the web and the phone the step shows the
   words and the command, and one muted line "이 컴퓨터에서 실행됐어요 · 결과는 데스크톱 앱에서 볼 수 있어요" (only the
   desktop has the output). Mac, Windows and Linux render the same step.
8. **Auto mode touchpoints (not built here).** The card is driven by one object the main process builds for every
   question, `RunQuestion { kind, title, where, command, offer, why, longRunning, risk? }`, and the answer is
   `run | always | deny`. Auto mode will plug in where `decide()` returns `ask`: it can answer `run` itself (and the
   step then says "자동으로 실행" with the same "자세히"), or show this card for a risky command. The folder question and
   the discard-redirect rules are shared with it.

## Steps

1. Plan (this file), reviewed, owner OK.
2. shared/: `TerminalRunInput.description`; step-labels `terminal_run` like `box_shell`; desktop-bridge additions
   (`composerBox`, `openFolderPanel`, `folderChip` state, `terminal.output`). Built as its own bridge field
   `terminalChat` with `TERMINAL_CHAT_BRIDGE_VERSION = 1` (not a pane version bump: the server's tool offer stays on
   the pane version), so an older page in a new app falls back (Risks).
3. desktop main: drop the pane (place, drag, window, toggle, menu, Ctrl+`, person tabs, rules panel IPC, replay/
   input/resize IPC), keep headless tabs; `runcard` view: layout over the composer box, height from its content,
   focus rules (never steals the keyboard from typing; window flashes as today).
4. desktop main: folder-first question (recent + suggested folders, picker, new folder, home), GitHub-remote detection,
   unlink; output per call for steps.
5. desktop ui: rewrite ui/terminal.ts → ui/runcard.ts (card + folder panel), CSS with the existing tokens, 6 locales;
   remove xterm.js from the renderer bundle and the page's inline-style CSP exception.
6. server: prompt lines (folder first, no home roaming, description), step label; audit unchanged.
7. web: run step's "자세히" (command, output from the app, the web/phone note, "확인을 기다리는 중"); the folder chip
   in the chat header (on a narrow window folded into the header's menu); report the composer box; 6 locales.
8. Docs: decision files, docs/CONNECTIONS.md (no mode change, checked), user guides that mention the pane, ASKS rows,
   changes/terminal-pane-removed.md.
9. Discard redirects (being built, first after the plan): POSIX `2>/dev/null`, `>/dev/null`, `&>/dev/null`, `>/dev/null 2>&1`;
   PowerShell `2>$null`, `>$null`, `| Out-Null`. Only discards; the rest of the line must qualify on its own; every
   other redirect stays always-ask; tests include `>/dev/null/../x`, `2>/dev/nullx`, `>/dev/tcp/…`, `> file`,
   `>> file`, `2> file` and quoting tricks.
10. Tests and screenshots (below), PR into dev, not enqueued.

## Risks

- **Security (review needed):** the run card moves from a bar the person opened to a view over the page. It stays the
  app's own page (`fromTerm` checks the sender), the team page cannot reach its IPC, and the answer is bound to the
  line shown. New: the page tells the app where to put it. Clamped to the page's area, at least 360 px wide and fully
  inside the window; a box that would put it off screen is ignored. Clickjacking: the 1-second lock after a card
  appears or moves stays, and the card does not move while it is under the pointer. Step 9 changes what is offered
  Always: security review of the redirect parser before the queue.
- **Old and new together:** an older app (pane version 4) keeps its pane; a newer app with an older web page (no
  `composerBox`) puts the card at the bottom centre and has no chip; the chip and the step output appear only when the
  page sees pane version 5.
- **No visible shell:** a program the AI left running is only visible in the chip's "실행 중" list (and Stop there).
  Quit still stops all tabs, as today.
- **Folder suggestions read folder names only** in a fixed list of places, two levels deep, never file contents, never
  sent to the server; the AI never sees the list until the person picks.
- **Migrations:** none. **i18n:** desktop 6 locales (`desktop/src/common/i18n.ts`), web 6 (`web/src/i18n`).
- **Phone and web:** read-only steps; no card, no chip.
- **Mac, Windows, Linux:** one view and one CSS; the picker is each system's own; the folder walk uses the same list
  with each system's home; PowerShell redirect rules for Windows.

## Tests

- `bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, `bun run test:unit`
  (e-terminal*, b-terminal*, step labels), web e2e for Steps and the composer, desktop e2e (one worker):
  `terminal-ai.spec.ts` rewritten for the card and the folder question, `folder-sync.spec.ts` and `terminal.spec.ts`
  moved to the chip panel (the pane-only cases removed), `menu.spec.ts` without the terminal item.
- QA rows (QA sheet, every row ends Pass). Each in ko and en, 1440×900 and 390-wide (web/phone) / 900-wide (desktop
  minimum window), dark and light; Mac, Windows (gram over SSH) and Linux (Docker e2e):

  | # | State | Expect |
  |---|---|---|
  | 1 | Chat, no folder, AI not running | No chip, no pane, nothing at the bottom |
  | 2 | AI wants to run, no folder linked | Folder question over the composer; recent/suggested, 다른 폴더, 새 폴더, 홈 폴더 |
  | 3 | Folder picked, both sides hold files | 합치기 / 팀 파일 쓰기 with the one-line explanation |
  | 4 | Folder is a GitHub clone | GitHub mode offered first |
  | 5 | Run waiting, Always offered | Title, folder name, buttons in order, 자세히 shows the command |
  | 6 | Run waiting, no Always | No "asked every time" line |
  | 7 | Running | Step spinner, "실행 중"; chip shows the program |
  | 8 | Done | Step ✓, 자세히 shows command and output, no setup lines |
  | 9 | Error / declined / timeout | Step says so in plain words; nothing ran |
  | 10 | Shared chat | Card says which shared chat asked |
  | 11 | Files in / out, sync questions | Same card, their words |
  | 12 | Chip panel | Change, unlink, sync line, 받기, combine wait, GitHub line, Stop |
  | 13 | Same chat on web and phone | Steps read-only, the desktop note, no card, no chip |
  | 14 | Menu and keys | No terminal item, Ctrl+` does nothing |

- Screenshots before (0.40.0 pane) and after, every row above, into the PR.

## Plan review (2026-12-06): what changes

An independent review passed the direction with eight blockers. They are part of the plan; where they differ from the
Decisions above, they win.

- **B1. The card's headline is the app's own words, never the AI's.** The server, or text the AI read, controls the
  description. Title: the app's words for the command (`shellWorkWords` / `SHELL_KIND_WORDS` and the rules'
  classification), e.g. "파일 이름을 찾아요", "패키지를 설치해요". The command is always visible as one mono line, cut in
  the middle when long, the whole line under 자세히. The AI's note is a muted second line through `shellDescription()`.
  A risky kind (deletes, installs, network uploads, sudo, writes outside the folder, whole-home walks) gets one
  seal-coloured line from the app's own classification. `RunQuestion.risk` is required and set by the app only.
- **B2. The page cannot move the card freely.** The card is pinned to the bottom of the page column, just above the
  composer; it takes only x and width from `composerBox` (clamped, at least 360 px). Its place is frozen while a
  question shows; only a window resize moves it. `shownAt` is set when main has actually placed the view and reset on
  every move, resize, focus or visibility change; the 1-second lock covers the keyboard too. First focus is on 실행 안 함;
  Esc = 실행 안 함; after it the keyboard goes back to the composer. The card stays the top view.
- **B3. A question for another chat uses that chat's folder.** `aiCall` uses `homedir()` when the asking chat is not the
  shown one (main/terminal.ts around 1071 and 1143). The folder comes from the asking chat's own link; with none, the
  folder question. Never the home folder as a fallback.
- **B4. A linked folder that is gone is "folder missing", not home.** `folder()` falls back to `homedir()` (around 346).
  Instead: a dot on the chip, and the next run shows the folder question with the old name. "or their home folder" goes
  out of the `terminal_run` description.
- **B5. Commands that wait for input.** The AI's shell gets `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`,
  `npm_config_yes=true`, `PIP_NO_INPUT=1`, `DEBIAN_FRONTEND=noninteractive`; `CI` is not set (it changes how many tools
  behave and print, more than it helps). A prompt line: use `--yes`/`-y`, never `sudo` without `-n`. A run that is idle
  and ends in a prompt pattern ("password:", "[y/N]", "(yes/no)", "Press any key", "?" at the end of the last line) is
  "waiting for input": the step says so and `terminal_read` says so. Stop: Ctrl-C, then after 2 s the whole process
  group is killed (Windows: `taskkill /T /F`). No card ever asks for a password.
- **B6. A newer app with an older server has no chip.** The app menu gets "폴더와 실행 중인 프로그램…", which opens the
  same trusted panel, listing the running programs of every chat.
- **B7. No "홈 폴더에서 실행" button.** The home folder is reachable only through the system picker, for that one run,
  never saved. A whole-home walk (`find ~`, `du ~`, `grep -r ~`, `ls -R ~`) is never auto-allowed and its card title is
  "홈 폴더 전체를 살펴봐요".
- **B8. Output to the page is limited.** `terminal.output(callId)` answers only calls this window relayed, for the
  current team; the same size cap the AI got; seal and setup lines out; secrets masked (`maskSecrets`); plain text only.

Should-fix, also in:

- The card sits above the composer, not over it.
- A question for another chat says "다른 채팅 '…'에서 요청" with a link to that chat.
- Several questions queue: the card says "질문 1개 더 있어요"; each has its own 3-minute timeout.
- From the folder question straight to the run question. "Both sides hold files" is no longer a card in the way of the
  run: it becomes the chip's dot and its panel question, and the folder's sync waits until it is answered (the run
  goes on in the folder as it is).
- Folder suggestions scan only places that need no permission: ~/Projects, ~/projects, ~/dev, ~/code, ~/work, ~/src,
  ~/GitHub, ~/github, ~/source/repos, and Desktop and Documents only where access already exists (macOS). readdir with
  file types, no links or junctions followed, same device only, hidden folders, node_modules, Library and AppData
  skipped, about 300 ms at most, cached. On Linux the localized names come from `~/.config/user-dirs.dirs`.
- "새 폴더 만들기" makes `~/Trina/<name>`. `cloudFolder()` is checked before any folder is offered.
- A folder with `.git` (a folder or a file, as worktrees have) suggests GitHub mode instead of Trina's sync by default;
  SSH alias remotes (`git@github-x:owner/repo`) count when the alias's host is github.com in `~/.ssh/config`, else the
  person picks.
- Shared chats: the step words merge with `SHARED_LABEL`; on web and phone the step says "<이름>님의 컴퓨터에서
  실행됐어요". The one-time shared notice stays.
- While a program runs, 자세히 shows its last lines live. A localhost address in the output gets 열기, on that computer
  only. Team switch, sign-out and chat delete: the person's programs stop as tabs do today (setPerson / closeAll); a
  deleted chat's programs stop.
- A prompt line for a turn sent from the phone or the web: runs happen only in the desktop app; if it is not open, say so.
  The app quitting mid-run: the step says "앱이 닫혀서 멈췄어요".
- The card's view reloads if its renderer crashes (the question shows again).
- Plain error words everywhere (no "pty", "exit code 127": "이 컴퓨터에 'x' 프로그램이 없어요").
- Accessibility: a shortcut to the card (Cmd/Ctrl+Shift+Enter focuses it), Tab order, Enter = the focused button,
  Esc = 실행 안 함, a live region on the waiting step.
- Migration: the pane's saved settings (open, place, size, window bounds) are dropped; links and rules stay. Settings ›
  Allowed renames its section to "이 컴퓨터에서 실행하는 명령". terminal_read / run / stop descriptions are rewritten (no
  tabs the user sees). Docs: tests/ai-scenarios/feature-scope.ts, docs/OFFICE.md, docs/install/guide.html,
  desktop/README.md, docs/ASKS.md, docs/CONNECTIONS.md, the folder-sync decisions.
- Reuse: `localizeStep` (the box_shell path), `steps.cardWaiting`, the existing expandable step row.
- Auto mode: a separate plan (PR #1159) builds on `RunQuestion`; `risk` and the question object stay reusable, and the
  card never decides anything itself.

**Split into four PRs**, each with this plan linked, each queued when it is ready (after review):

1. Discard redirects (step 9): `desktop/src/common/terminal-rules*.ts`, tests, decision. Note for the security
   review: the owner's line got Always through `find *` (its quoted `*` could not be an exact rule), not through the
   redirect, which POSIX already read as no write. Also in it: a redirect to or from a file is asked every time, with
   no Always and no rule covering it (the owner's brief: "every other redirect stays always-ask"), and descriptors
   above 2 are refused.
2. shared/ and server/: `description`, the step label merge, prompt lines, tool descriptions.
3. desktop main and the trusted view: B1–B7, the pane's removal, the migration, e2e.
4. web with bridge version 5: the chip, `composerBox`, step output (B8), locales.

## Result

- PR 1 #1161: discard redirects; the security review added "a star rule never covers an unquoted glob" and exact rules
  for in-folder file redirects.
- PR 2, 3, 4: filled in as they open. As built: the bridge field is `terminalChat` (version 1), the card's shortcut is
  Cmd/Ctrl+Shift+Enter from the team page, the app-closed step line is `terminalAppClosed` (server, PR 3).
