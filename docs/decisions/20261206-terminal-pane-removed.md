# The desktop terminal pane is removed; the AI's runs are chat steps, asked on the app's own run card

- Date: 2026-12-06
- Status: accepted
- Supersedes: [20261130-desktop-terminal](20261130-desktop-terminal.md) (the pane, its tabs, place menu, window and
  Ctrl+`); the "pane's own bar" wording of [20261130-desktop-terminal-ai](20261130-desktop-terminal-ai.md) and
  [20261201-terminal-always-allow](20261201-terminal-always-allow.md) (the bar is now the run card)
- Branch: fix/terminal-pane-run-ui (plan `docs/AGENTS/plan/20261206-0939-terminal-pane-run-ui.md`, PR 3 of 4; the owner
  Dion, 2026-12-06)
- Changed 2026-12-07: the run card's headline and line ("Rule, the card's words") are replaced by
  [20261207-run-card-follows-claude-code](20261207-run-card-follows-claude-code.md)

- **Ask:** the owner saw 0.40.0's terminal pane on a Mac and called it a broken UI ("망한 UI"), then: "야 우리 비개발자를
  위한 앱이야 터미널을 안보여줘도 됨" and "터미널 다 지우는거 어떄? 비개발자가 주 인데 이런거 보여주면 참도 좋아할듯!".
  Non-developers are the main users: no terminal, also not as an opt-in.
- **Rule, what is gone:** the terminal pane and everything of it: tabs, +, the person's own shell, the place menu (under,
  right, own window), the drag edge, xterm.js in the renderer (and its inline-style CSP exception), the empty state, the
  pane opening by itself for a question, the pane's rules list (Settings › Allowed for Trina keeps list and remove), View
  › Show/hide terminal and Ctrl+`. The pane's saved settings (open, place, sizes, window bounds) are dropped from
  `terminal.json` when it is read; project links and rules stay.
- **Rule, what stays:** the engine: `terminal_run`, `terminal_read`, `terminal_stop`, `terminal_files`, the mycel-term
  helper, the headless screen model, the rules and the guard, the folder sync and GitHub mode. Each run is a headless
  shell of its chat; the last few idle runs of a chat are kept for `terminal_read`, older ones are closed.
- **Rule, the run as a step:** the chat shows each run as a step in plain words (the AI's `description`, else the words for
  the command's kind; PR 2), with the exact command and, in the desktop app, its output under Details (PR 4; the output
  never goes to the server).
- **Rule, the run card:** a run that needs an OK asks on the app's own view (`terminal.html`; only it answers:
  `fromTerm`), placed just above the team page's composer (the page says where its composer is; the app takes only its
  left edge and width, and its top within a narrow band above the bottom: `common/run-card-place.ts`). Its place is
  frozen while a question shows (only a window resize or its own content moves it), every move restarts the one-second
  moment before a press counts, and its buttons are off for 0.7 s after a new question (the keyboard too). The first
  focus is Don't run; Escape is Don't run; the keyboard goes back to the page after the answer. The card is the top view
  and reloads if its page crashes (the question waits in the main process).
- **Rule, the card's words (plan review B1):** the title is the app's own words for the line (`runWords`: what kind of
  work it is, or "Look through your whole home folder"), never the AI's description, which the server or text the AI
  read controls; the AI's note is a muted second line (`shellDescription`). The folder by its own name ("In the Site
  folder", "In your home folder", never `~`). The line in one mono row, cut in the middle; the whole line and the rule
  Always allow keeps under Details. One seal-coloured risk line from the app's reading only (`runRisk`: the whole home
  folder, sudo, deletes, sends over the network, installs, outside the folder, changes files). "It keeps running after
  the answer" only for a line that does (`longRunning`). Why there is no Always only where the person can act on it (the
  team's switch, received team code, GitHub mode). Buttons in Claude Code's order: Don't run · Always allow (when
  offered) · Run. Several questions queue ("1 more question"), each with its own 3 minutes.
- **Rule, the folder panel:** the chat's folder chip (the team page, PR 4) and View › Folder and Running Programs… (every
  chat's programs; also for a team server too old for the chip: plan review B6) open the app's own panel: the folder
  (Change, Unlink), the folder sync's line and its buttons, the first link's question, GitHub mode's line, and the
  programs the AI left running, each with Stop (Ctrl-C, and the run ends with what it started when it still runs 2 s
  later; Windows: its job object).
- **Rule, nobody can type into a run (plan review B5):** the AI's shell gets `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`,
  `npm_config_yes=true`, `PIP_NO_INPUT=1`, `DEBIAN_FRONTEND=noninteractive` (`CI` is not set: it changes how many tools
  behave and print). A run that is quiet and ends in a prompt (a password, a yes/no, "press any key", a question) is
  "waiting for input" in `terminal_read`, in the folder panel and on the chip's dot. No card ever asks for a password.
- **Rule, a run's output for its step (plan review B8):** `terminalChat.output(callId)` gives the page only a run this app
  ran for the person signed in to the team shown, the text after its line (our own setup lines and the echoed line out),
  secrets masked, plain text, at most 16,000 characters.
- **Why:** the people who use the app are not developers; a terminal, its startup noise and a half-window pane told them
  nothing and contradicted the question above it. Claude Code desktop shows runs as compact steps with an inline prompt.
  The run must still be answered only on the app's own view, never the team page (20261130-desktop-terminal-ai.md).
- **Left out:** typing into a shell; Auto mode (its own plan, PR #1159, reuses `RunQuestion` and its required `risk`).
- **Tests:** `tests/unit/e-run-card.test.ts`, `tests/unit/e-terminal*.test.ts`, `tests/unit/e-folder-sync*.test.ts`,
  `desktop/e2e/terminal-ai.spec.ts`, `desktop/e2e/terminal.spec.ts`, `desktop/e2e/folder-sync.spec.ts`.
- **Version impact:** minor. A visible change of how a feature is used; no protocol break (an older page in this app gets
  the card at the bottom centre and no chip; an older app keeps its pane).
