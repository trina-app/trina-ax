# A terminal in the desktop app, beside the chat

- Date (UTC): 2026-11-30 10:41
- Branch: `feat/desktop-terminal` (PR 1), `feat/desktop-terminal-ai` (PR 2)
- Status: done
- Where: `desktop/` (E), a small Go helper in `desktop/native/term/`, PR 2 also `shared/` and `server/`. Why: the
  terminal is the person's own computer, so only the desktop app has it (docs/REPOSITORY-RULES.md).
- Version impact: minor. A new feature in the desktop app; nothing changes for the server or the web app in PR 1.

## Goal

The person opens a terminal beside the chat in the desktop app, as in Claude Desktop: their own login shell on their
own computer. In PR 2 the AI can read a tab, run one approved command line in a new tab of its own, and stop its own
tabs. Product owner decision (2026-11-30): option 1, a LOCAL terminal; desktop app only (not web, not phone, not the
team server).

## Scope

In (PR 1, the terminal for the person):

- A terminal pane, as in Claude Desktop: under the team page, on its right, or popped out to its own window (the
  pane's place menu). Ctrl+` (View menu, every platform) opens and closes it. Tabs, a + button, a close button per tab,
  a drag edge for its size, copy and paste, a scrollback limit. Its place, size and open or closed state are kept
  between app starts (owner, 2026-11-30: "the same as Claude Desktop").
- Tabs belong to the open AI chat (the team page's `/c/<id>`). The dock shows the tabs of that chat. On a page that is
  not a chat, the dock keeps the tabs of the last chat. A tab records who opened it (person or AI) and whether the
  person typed in it.
- The working folder of a new tab, as Claude's session folder: a project is linked to one folder on this computer
  (chosen once with the pane's folder button, kept, changeable); every chat of the project opens its tabs there. A chat
  without a project opens in the home folder. In a tab the person can `cd` anywhere.
- The person's login shell (macOS and Linux: `$SHELL -l`, else the account's shell; Windows: PowerShell).
- The pty is a small Go helper program (`mycel-term`), one per tab. Closing a tab ends its whole session (every
  process group of the shell). Quitting the app ends every tab. When the app ends in any other way, the helper sees its
  input close and ends the tab too.
- Switching chats does not stop anything. Tabs are not restored after a restart.
- The desktop's own words in the six app languages (ko, en, id, ja, es, zh).
- e2e: open, type `echo`, read the output, new tab, close tab, quit leaves no child process.
- Packaging: the helper next to the app's program (macOS universal, Windows x64, Linux x64 and arm64).
- Off in the store builds (Mac App Store, Microsoft Store): a sandboxed app cannot give a real login shell.

In (PR 2, AI tools): `terminal_read`, `terminal_run`, `terminal_stop` through the browser tools' channel
(`browser.call` → team page relay → `mycelDesktop.browser.run` → main process), with the `callId` dedupe.

- `terminal_read`: recent lines of a tab of the chat the AI answers in. No approval (as in Claude Desktop). The text
  goes back marked as data, not instructions.
- `terminal_run`: one command line, in a new AI tab of that chat. The person approves the exact line in the dock's own
  bar (never in the team page). The process keeps running after the answer.
- `terminal_stop`: Ctrl-C or close, only for AI tabs of that chat that the person did not type in.
- Only in the person's own private AI chat: never a shared chat, a room or a thread (the server refuses there).
- Injection guard (pure, unit tested): one line only; no control bytes, no here-documents, no line continuation, no
  prompt or hook changes (PS1, PROMPT_COMMAND, precmd, trap, …).
- Desktop apps that do not have the terminal are never offered the tools (the desktop tells its abilities).

Out: tabs restored after restart, dragging the pane itself to a new place (the place menu moves it), the terminal in the web app or phone, a terminal on the team server.

## Steps

1. Plan, decision, changes note (this commit).
2. Go helper `desktop/native/term/` (unix pty from the launcher's know-how, Windows ConPTY and a job object), its
   build script, Go unit test.
3. Main process `desktop/src/main/terminal/`: helper protocol, tabs per chat, environment, kill on close and quit.
4. UI `desktop/src/ui/terminal.{html,ts}` with pinned `@xterm/xterm` 6.0.0 and `@xterm/addon-fit` 0.11.0; IPC with
   its own sender check; layout, keyboard focus and the menu item in `app-window.ts` / `main.ts`.
5. i18n, e2e spec, Linux e2e list, packaging (electron-builder `extraFiles`, dist scripts), desktop.yml Go setup.
6. PR 1. Then PR 2 on top: shared tool schemas, server tool exposure and private-chat check, desktop handlers,
   approval bar, guard tests, e2e.

## Decisions

- [docs/decisions/20261130-desktop-terminal.md](../../decisions/20261130-desktop-terminal.md): pty choice (Go helper,
  not node-pty), where the dock lives, the working folder, Windows and Linux, the security rules.

## Risks

- Security: a pty is full code execution on the person's computer. Only the terminal's own view (a `mycel-ui://` page
  with its own sender check) reaches the pty in PR 1. In PR 2 the team page reaches it only through the three tools,
  and every run waits for the person's click in the app's own bar.
- The terminal page's CSP allows inline styles (xterm.js adds `<style>` elements); scripts stay `'self'` only. The
  shared `UI_CSP` does not change.
- Packaging: a new program in the app. The dist scripts need Go (the hosted runners have it; desktop.yml and the
  release jobs get `setup-go`, which needs the release owner's review).
- No migration. No server change in PR 1.

## Tests

`bun run --cwd desktop typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun test tests/unit/e-terminal-*.test.ts`,
`go test` in `desktop/native/term`, the new `desktop/e2e/terminal.spec.ts`. No full local test suite (CI runs it).

## Result

PR 1: https://github.com/trina-app/trina-ax/pull/847. Built as planned, with the owner's changes of the same day: the
pane sits under the page, on its right or in its own window (place menu), and its place, sizes and open state are kept;
the folder is linked per project (a chat without a project opens in the home folder), not chosen per chat. Found in CI:
on Linux a kill of the app's process group killed the helpers, and a write to the app's closed pipe ended a helper
(SIGPIPE) before it killed a process that ignores SIGHUP. The helper now runs in a session of its own and ignores
SIGPIPE (`TestAppGoneEndsTab`). Windows is compiled and vetted, not run. The AI tools are PR 2 (#850).
