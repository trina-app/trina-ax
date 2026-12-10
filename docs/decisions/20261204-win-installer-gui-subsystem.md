# The Windows trina-chrome program is a GUI program: no console window when it is double-clicked or uninstalled

- Date: 2026-12-04
- Status: accepted
- Supersedes: "a double-click opens a console window, which setup lets go of at once (FreeConsole)" in
  chrome-extension/local/src/console.ts, as decided with
  [20261202-chrome-local-installer](20261202-chrome-local-installer.md)
- Branch: fix/win-installer-dialogs (found in the Windows end-to-end run of the released chrome-v0.12.5;
  plan [20261204-0909-win-installer-dialogs](../AGENTS/plan/20261204-0909-win-installer-dialogs.md))

- **Ask:** the signed installer showed an empty console window for the whole setup (and Settings › Apps' uninstall
  did too); its own dialog was hidden besides (fixed in the same PR).
- **Why FreeConsole did not do it:** checked on the QA PC. FreeConsole returns 1 and the program has no console after
  it, but a program built with Bun 1.3.12 (the release's version) keeps the window open until it ends: the runtime
  holds its own handles to that console. Built with Bun 1.4.4 the window closes. Classic conhost, not Windows
  Terminal, on that PC.
- **Rule:** build.ts sets the Windows exe's PE Subsystem to 2 (IMAGE_SUBSYSTEM_WINDOWS_GUI) on its bytes after
  `bun build --compile` (any Bun, any build host; `--windows-hide-console` exists only when compiling on Windows).
  Signing happens after, in its own job, so the signature covers the patched file.
  - A double-click, Settings › Apps' `uninstall --gui` and Chrome's start of the helper open no console window.
  - Chrome (`cmd.exe /c` with pipes) waits for it and talks over its pipes; the AI apps start `mcp` with pipes;
    output redirected to a file or a pipe works as before.
  - Typed in a terminal without a redirect it attaches to that terminal's console (AttachConsole) and writes there.
    `cmd.exe` and PowerShell do not wait for a GUI program typed at their prompt (a batch file does), so the prompt
    can come back before the text. PowerShell reads a GUI program's output only in a pipeline (`… | Out-String`); the
    CI smoke step does so.
  - Its console children (claude, codex, reg.exe…) start with windowsHide and open no window. The uninstall's
    after-exit delete loop was one detached `cmd.exe`, which has no console, so each `ping` it ran opened a visible
    console window for 11 s. It now hands the loop with `start "" /b` to a second `cmd.exe`, which shares a hidden
    console and is outside the program's job (it outlives the uninstall).
- **Also:** setup.log and the uninstall's output name each Claude app settings file really written (the Microsoft
  Store copy's under Packages, not `%APPDATA%\Claude` when that does not exist).
- **Why not a separate GUI launcher:** one file to build, sign and test (the program is its own installer).
- **Tests:** `tests/unit/chrome-local-windows.test.ts` (the PE patch changes only that field and refuses anything
  else; the after-exit command line; the Store copy's path in the result), and the CI's Windows smoke step.
  On the QA PC: double-click → dialog shows, no console in the process tree, taskbar clean, the popup "Ready" with
  connector 0.12.6; Settings › Apps' uninstall → dialog shows, no console or ping window, everything removed
  (the folder within 5 s of Chrome ending the helper); in a terminal `version` and `status` print.
- **Version impact:** patch (Chrome extension 0.12.7: bumped to 0.12.6 in this PR, to 0.12.7 in batch 20261204e because #1019 took 0.12.6 on dev).
