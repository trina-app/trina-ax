# Claude Code and Codex answer in the Chrome side panel on Windows and Linux as on a Mac

- Date: 2026-12-03
- Status: accepted
- Supersedes: "Left out: Windows and Linux" and "Windows or Linux (no helper yet)" in
  [20261129-chrome-local-engines](20261129-chrome-local-engines.md)
- Branch: feat/local-engines-winlinux (the owner: a Windows user gets everything a Mac user gets, same flow, same
  clicks; Linux too; plan [20261203-0714-local-engines-winlinux](../AGENTS/plan/20261203-0714-local-engines-winlinux.md))

- **Ask:** the side panel's Claude Code and Codex said "Only on a Mac for now" on Windows and Linux. The pairing helper
  is there since [20261203-desktop-chrome-pair-winlinux](20261203-desktop-chrome-pair-winlinux.md); the app made its
  local engines on a Mac only, answered `unsupported` on Windows, looked for the CLIs as POSIX files (X_OK, a bare
  name) and stopped them by process group.
- **Rule, where:** the desktop app (not a store build) runs the local engines on a Mac, Windows and Linux. Linux is the
  Mac's code (POSIX). Everything in the 2026-11-29 decision (fixed argv, words on stdin, the deny lists, the limits,
  Set up) is the same on every system.
- **Rule, finding the CLI on Windows:** common/programs.ts' rules for apps on this computer: `findProgram` with PATHEXT's
  order, never a bare or extensionless file (npm's sh script beside its .cmd), never a `\\` share or device path, only
  folders that are full paths with a drive letter (a POSIX folder such as `/usr/bin` means `C:\usr\bin` there and is
  dropped, as is a relative one), the registry's Path read again at most every minute (async). After PATH, the CLIs'
  own folders: `%USERPROFILE%\.local\bin` (Claude Code's installer), `%LOCALAPPDATA%\Microsoft\WinGet\Links` (WinGet),
  `%APPDATA%\npm` (npm), `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin` (Codex's install.ps1), `%USERPROFILE%\.bun\bin`. On
  every system no folder inside the person's Downloads.
- **Rule, starting it on Windows:** only an `.exe`, or an npm shim read by programs.ts `readNpmShim` (node.exe and the
  script, or the .exe the shim names beside itself: Claude Code's npm package), started directly: no cmd.exe ever reads
  the arguments (Codex's hold `"`, BatBadBut). A `.cmd`/`.bat` npm did not make, a `.ps1` or anything else is not
  started: the status says so in plain words (`detail`, an optional field; a panel older than it shows the install
  steps). `cmdLaunch` is never used for engines.
- **Rule, the environment:** `envFor` removes every spelling of `Path` before it sets PATH (Windows reads names without
  case; a child got both `Path` and `PATH` before, for apps on this computer too); on Windows a setting value named so
  replaces it. Engine children on Windows get `NoDefaultCurrentDirectoryInExePath=1` and no POSIX folders in PATH.
- **Rule, stopping:** on Windows the CLI is not detached (no process groups) and Stop, the run's time limit, a status
  check's time limit, a setup step's limit and the app quitting run `taskkill.exe /pid <our child> /T /F` from
  System32 by its full path: the tree under the PID this app started, never a name. A Mac and Linux keep the process
  group.
- **Rule, folders:** on Windows the CLIs work in `%LOCALAPPDATA%\<app data folder>\local-engine\<engine>` (and the
  sessions list sits there) when the app's data is in `%APPDATA%`: Roaming is copied to other computers and a mode such
  as 0o700 means nothing there; a data folder given by MYCEL_DESKTOP_USER_DATA keeps them inside it.
- **Rule, the pipe:** mycel-term opens the Windows pipe with `FILE_FLAG_OVERLAPPED` and makes each read and write its
  own overlapped call, so the extension's `engine.cancel` goes to the app while the helper waits for the app's next
  line (opened without it, Windows ran one call at a time: Stop waited until the CLI printed something). Close cancels
  the calls in progress and waits for them before closing the handle. A Unix socket already reads and writes at once.
- **Rule, the panel:** with no app answering, Windows and Linux get the Mac's steps (install or open the desktop app,
  Retry) with no system named; the app's own status decides the rest. ChromeOS (no desktop app) says it does not run
  there; the popup's "coming soon" line is for ChromeOS only.
- **Why not cmd.exe for a .cmd:** cmd.exe reads `"`, `%`, `!`, `^` even inside quotes; Codex's fixed `-c` values hold
  `"` and Claude Code's MCP server names may hold any printable character, so programs.ts' cmd line would refuse them
  or (escaped) be unreliable. npm's shims are the only .cmd the CLIs ship, and they are read, not run.
- **Checked on a Windows PC (2026-12-03):** Claude Code 2.1.335 from its installer (`.local\bin\claude.exe`) and from
  npm (the shim's `claude.exe`), Codex 0.173.0 from npm (node.exe + codex.js): found, `--version`, `auth status` /
  `login status` run, both answer signed out; Claude Code's print mode runs on native Windows (Git for Windows is not
  needed: its setup docs say it falls back to PowerShell, and the panel's runs use no shell tool); a planted
  non-npm `claude.cmd` was refused and did not run; a run through a cross-built mycel-term over the real pipe, then
  engine.cancel while the CLI printed nothing: the CLI and its child both ended (taskkill /T); the Go pipe tests pass
  on Windows.
- **Left out:** a CLI inside WSL (a Linux program, not found from Windows); Windows on Arm builds; pictures and files
  to the local engines.
- **Tests:** `tests/unit/e-desktop-local-engine-winlinux.test.ts` (Windows lookup on a fake computer, the shim launch,
  the refused .cmd, one PATH, taskkill on Stop and quit, folders), `tests/unit/chrome-ext-winlinux-qa.test.ts` (the
  panel per system), `desktop/native/term/pair_windows_test.go` (real pipe; run on Windows),
  `desktop/native/term/pair_unix_test.go`.
- **Version impact:** desktop minor (the feature on two more systems); Chrome extension minor (0.12.0: the panel's
  screen off a Mac, the status `detail` field).
