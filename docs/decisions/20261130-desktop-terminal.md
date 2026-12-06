# The desktop app has a local terminal per AI chat, run by a small Go helper

- Date: 2026-11-30
- Status: superseded by [20261206-terminal-pane-removed](20261206-terminal-pane-removed.md) (the pane); its helper and folders stay
- Supersedes: none
- Branch: feat/desktop-terminal (owner pras, product owner Dion, 2026-11-30)

- **Ask:** a terminal in the desktop app, "the same as Claude Desktop". Option 1: a LOCAL terminal, the person's own
  shell on their own computer, in the desktop app only (not the web app, not the phone, not the team server).
- **Rule, where (as Claude Desktop):** the terminal pane sits under the team page, on its right (left of the in-app
  browser), or in a window of its own; the pane's place menu (⧉) moves it. Ctrl+` (View menu, also on macOS) opens and
  closes it; closing its own window closes the pane. Tabs, +, a close button per tab, a drag edge for its height (under
  the page) or width (on the right). The place, the sizes, the window's bounds and open or closed are kept in
  `<user data>/terminal.json` between app starts; a pane that was open opens again, without tabs.
- **Rule, tabs belong to a chat:** each AI chat (`/c/<id>` in the team page) has its own tabs; the dock shows the tabs
  of the open chat, and keeps the last chat's tabs on a page that is not a chat. Each tab records who opened it (the
  person or the AI) and whether the person typed in it. Switching chats stops nothing (a dev server keeps running).
  Quitting the app ends every process. Tabs are not restored after a restart.
- **Rule, folder (as Claude's session folder):** a project is linked to one folder on this computer, chosen once with
  the pane's folder button in any chat of the project, kept per computer and changeable; every chat of the project
  opens its new tabs there. A chat without a project opens in the person's home folder (a team has no folder on this
  computer, so the home folder is the safe default). The app asks the team server for the chat's project
  (`GET /api/chats/:id`, `GET /api/projects/:id`) with the team page's own session. In a tab the person can `cd`
  anywhere.
- **Rule, shell:** macOS and Linux: `$SHELL` (else the account's shell, else `/bin/zsh` or `/bin/bash`) as a login
  shell (`-l`), so startup files, PATH and aliases are as in the person's own terminal. Windows: Windows PowerShell
  (`powershell.exe -NoLogo`). Nothing is typed into a new tab. The shell's environment is the app's, without
  `MYCEL_*`, `ELECTRON_*`, `NODE_OPTIONS` and Chromium's own variables, plus `TERM=xterm-256color`,
  `COLORTERM=truecolor` and `TERM_PROGRAM`.
- **Rule, pty:** a small Go program, `mycel-term` (`desktop/native/term/`), one per tab, started by the main process
  with pipes. It opens the pty (`/dev/ptmx` on macOS and Linux, from the launcher's `pty.go`; ConPTY on Windows),
  starts the shell in a new session, and moves bytes in length-framed messages (data, resize, signal, close). Closing
  a tab sends SIGHUP and then SIGKILL to every process of the shell's session (macOS and Linux) or closes the tab's job
  object, which ends every process in it (Windows). When its input closes (the app quit or crashed), the helper does
  the same and ends. It goes next to the app's program (macOS `Contents/MacOS`, one universal file; Windows and Linux
  beside the executable) and is signed with the app.
- **Why not node-pty:** node-pty 1.1.0 ships N-API builds for macOS and Windows only. The Linux app is packed for x64
  and arm64 on one x64 runner, so it would need a cross build against Electron's headers. The app ships only the
  bundled `dist/` (Bun bundles everything but Electron), so node-pty would need its own copy rules, `asarUnpack`, and
  per-arch `.node` and `spawn-helper` files merged for the universal Mac app. The Electron fuses forbid running
  Electron as Node, so a helper program is the pattern the app already uses (dictation, chrome-host). Go builds every
  target from one machine with `CGO_ENABLED=0`, has no Electron ABI, and the helper's "input closed: end everything"
  rule holds even when the app crashes.
- **Rule, the page:** the dock is the app's own page (`mycel-ui://app/terminal.html`, its own view and IPC sender
  check), never the team page. xterm.js 6.0.0 and its fit addon are pinned. That page's CSP adds only
  `'unsafe-inline'` to `style-src` (xterm.js writes `<style>` elements); `script-src` stays `'self'` and the shared
  `UI_CSP` does not change. Scrollback is 5000 lines per tab.
- **Rule, security:** no remote page and not the team web app reach the pty in the person's terminal. The AI's
  requests come from the team server, so in the AI tools (PR 2) every `terminal_run` waits for the person's click on
  the exact line in the dock's own bar; `terminal_read` needs no approval (as in Claude Desktop) and its text is marked
  as data, not instructions; `terminal_stop` acts only on the AI's own tabs that the person did not type in. The AI
  acts only on the tabs of the chat it answers in, and only in the person's own private chat (never a shared chat, a
  room or a thread). Multi-line commands, here-documents, line continuations and prompt or hook changes are refused
  before anything is typed.
- **Rule, store builds:** the Mac App Store and Microsoft Store builds have no terminal: a sandboxed app cannot give
  a real login shell.
- **Left out:** tabs kept across restarts, dragging the pane by its bar to another place (the place menu moves it), the terminal in the web app or phone, a terminal on the
  team server.
- **Open for the product owner:** whether a chat that is shared later keeps its tabs readable by the AI (now: the
  server refuses the tools there).
- **Tests:** `desktop/e2e/terminal.spec.ts` (open, type, read, new tab, close tab, quit leaves no process, a project's
  folder, on the right and reopened after a start, its own window and closing it),
  `tests/unit/e-terminal-*.test.ts`, `go test` of the helper.
- **Version impact:** minor (a new desktop feature).
