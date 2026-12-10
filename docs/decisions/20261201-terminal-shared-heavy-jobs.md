# The desktop terminal works in shared chats behind the once-per-person notice, and heavy jobs prefer the person's computer

- Date: 2026-12-01
- Status: accepted
- Supersedes: the "only the person's own private AI chat" rule of [20261130-desktop-terminal-ai](20261130-desktop-terminal-ai.md)
- Branch: feat/terminal-always-shared, PR 2 (plan docs/AGENTS/plan/20261201-1543-terminal-always-shared.md; product
  owner Dion, 2026-12-01: "공유세션은 왜 또 안되니? 메일도 보고 다 보는데.")

- **Ask:** the terminal tools work in shared and project chats the same way the person's own connections do. Heavy
  work such as a video render should run on the person's computer when their desktop app is on; the server (2 CPUs,
  no GPU) is the fallback.
- **Rule, where:** `terminal_read`, `terminal_run`, `terminal_stop` and the new `terminal_files` are offered in a turn
  the person sends from their own desktop app: their private chat, a room's side chat, and shared and project-shared
  chats. A shared chat, and `terminal_files` anywhere, need an app of pane version 3
  (`TERMINAL_BRIDGE_VERSION_SHARED`); a private chat still needs 2. Still off: Slack, a guest's own turn, confidential,
  template and restricted runs, sub-agents, scheduled runs, and a turn that the server's start-up recovery started
  (a queued turn put back in line, or an answer to a card given before the restart), which counts as scheduled.
- **Rule, whose computer:** only ever the sender's own. The call goes to the window that sent the turn. Another
  member's message starts that member's own turn. A regenerate is its presser's own turn (in a shared chat only of
  their own message), on their window.
- **Rule, the notice:** the first terminal call of a person in any shared chat shows the existing once-per-person
  notice: "Other people in this chat can also see what the AI reads from and runs in your terminal.", Continue. It is
  kept in `card_always_allow` as `seen:terminal:*`; Settings › Allowed for Trina lists it as "Terminal" and can reset
  it. Nothing reaches the computer before the press. A refusal is audited as `server_rule`, reason `notice declined`.
- **Rule A:** a run that the sender's own rule on their computer covers goes with no click in a shared chat too, even
  after other people's or a guest's words. No card and no "after outside content" check is added for the terminal.
- **Rule, what others see:** the step reads "Running on Dion's computer · npm run build" while it runs and "Ran on
  Dion's computer · …" when done (the command redacted as before). The step never holds output (no detail, and the
  step record keeps no terminal result). The AI's answers may quote the output, so the people in the chat at that
  time see what it quotes. What the terminal brings in joins the answer's read record as the sender's own
  (`{ type: 'user', id, via: 'terminal' }`, a k group): a person added later does not see that answer, nor the
  sender's later answers of the same session. Another member's turn has its own session and never holds it.
- **Rule, the call:** in a shared chat the call carries `shared: { chat: <title> }` (secrets hidden, 120 characters),
  so the desktop's bar names the chat.
- **Rule, the desktop app (pane version 3):** the bar shows "Asked in the shared chat "<title>"" under the question.
  `terminal_files` is asked every time on the pane's own bar, with Copy or Send and no Always (the press settles for a
  second, as every question of the bar). In: each ticket is fetched once through the team page's session and checked
  (size and sha256), the name is its last part only (never hidden, `node_modules`, control or invisible characters) and
  is written with `wx` into the chat's folder (its real path), a taken name gets " (2)". Out: each path must be a plain
  file inside the folder by its real path, with no symlink on the way and no hidden part, `node_modules` or `.git`; it
  is checked again after the answer, read, and sent once with `PUT /api/terminal/files/:ticket` (the CSRF header a
  session's change needs); the server's answer must name the same size and sha256. In a shared chat the bar says that
  everyone in the chat will see the files.
- **Rule, security review of #919 (2026-12-01):** `terminal_files` works only in a folder linked to the chat's
  project: in the home folder (no folder linked) `in` and `out` are refused with "link a folder first" (it could send
  keychains, cookies or keys). The person's app-data folders are refused by their resolved real path, never by a
  folder's name (`~/Library`, `~/.config`, `~/.local/share` on a Mac; `%APPDATA%`, `%LOCALAPPDATA%`, `~/AppData` on
  Windows; the XDG folders on Linux): a linked folder inside one is refused for `in` and `out`, and an `out` file whose
  real path is inside one is refused (a project's `src/library` is fine). `node_modules` and `.git` are refused in any
  case. An `out` file is opened once without following a symlink (O_NOFOLLOW), must be a regular file with one link (no
  hard link to a file elsewhere) on that handle, and is read from it. The audit row of `in` names each file's team
  path, size and sha256, as file_upload's line.
- **What protects an `out` ticket:** the ticket itself: 32 random bytes, single use, the person's own, ending at the
  call's deadline. The team page also puts its own window id on a `terminal_files` call (`BrowserCall.window`), the app
  sends it as `x-mycel-window` and the server compares it with the call's window; the page sets that value, so it can
  be forged and is not counted as a separate security check (it only keeps a mixed-up call of another window apart).
- **Rule, heavy jobs:** when the terminal tools are offered, the instructions say: "For heavy work (rendering video,
  building, long CPU jobs), prefer the user's computer through the terminal tools, in this chat's folder; use the
  server's own tools when the computer is not available, the user declines, or the run fails."
- **Rule, terminal_files:** one tool, exactly one of `in` or `out`, at most 20 files.
  - `in`: team files (or files sent in the chat) read and checked as the person exactly as `file_upload` does, sent as
    its single-use download tickets; the app asks on its bar and writes with `wx`, never over a file.
  - `out`: paths relative to the chat's folder on the computer (never hidden, `node_modules` or `.git`; the server
    checks the path, the app checks the real path). The app gets single-use upload tickets (bound to the person, the
    window and the call, ending at the call's deadline; 100 MB a file, 300 MB waiting on the server), asks on its bar
    and sends each file once with `PUT /api/terminal/files/:ticket`. When the call ends, the server saves each file
    where the chat saves files, with every check a produced file gets: attached to the answer in a chat shared with
    people, the project's folder in a shared project chat (the wider-audience card, the person's Always holds), the
    person's own folder otherwise. A taken name gets " (2)". An answer that already read the terminal in a chat shared
    with people is a k answer and carries no chat file (the existing rule): the AI says so and the next answer can.
  - The audit row `ai.terminal` names the tool, the result, the direction, the file count and the names, never bytes.
- **Left out:** routing from a phone or the web to the desktop, device specs in the prompt, scheduled runs. Folder
  sync for linked project folders moved to docs/decisions/20261202-folder-sync.md (PR 2, the desktop app): the
  heavy-jobs line now says that a synced folder already has the project's files and terminal_files is for other files;
  Rule A is narrowed for received code (decision 12 there).
- **Tests:** tests/unit/b-terminal-shared.test.ts, tests/unit/b-terminal-files.test.ts,
  tests/unit/b-terminal-audit.test.ts, desktop/e2e/terminal-ai.spec.ts (the shared chat label, files in and out).
- **Version impact:** minor (a new place for the terminal tools and a new tool).
