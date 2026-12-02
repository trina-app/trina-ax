# Trina AX in Chrome with Claude Code or Codex is set up from an installer file, on a Mac and on Windows

- Date: 2026-12-02
- Status: accepted
- Supersedes: the **setup** rule and the Windows part of **Left out** of
  [20261201-chrome-standalone-local-mcp](20261201-chrome-standalone-local-mcp.md) (everything else there stands)
- Branch: feat/chrome-local-installer (the owner, 2026-12-03: Windows too, and no terminal for non-developers; plan
  [20261202-2349-chrome-local-installer](../AGENTS/plan/20261202-2349-chrome-local-installer.md))

- **Ask:** the standalone way needed `curl … | sh` in Terminal and worked only on a Mac. Our users are not developers,
  and many are on Windows.
- **Rule, the popup:** one **Download the installer** button for the person's system (Mac, Windows), then "open the
  file you downloaded" and the popup notices the helper by itself (it asks every 2 s while open; the worker asks every
  30 s for 30 minutes after a download), with **Check again** kept. **Install with Terminal instead** (Mac) shows the
  command for developers. Linux and ChromeOS keep "coming soon".
- **Rule, the files:** each `chrome-v<version>` GitHub Release carries `Trina-AX-Chrome-Setup-<version>.dmg` (Mac) and
  `Trina-AX-Chrome-Setup-<version>.exe` (Windows x64) next to `install.sh` and the plain Mac programs, served as
  `trina.app/chrome/<version>/<file>` (the existing redirect). Never replaced once published.
- **Rule, Mac:** the dmg holds one universal app, Developer ID signed with hardened runtime, notarized and stapled. Its
  program is the local program itself; opened from Finder it copies itself to `~/.trina-chrome/bin/trina-chrome`, runs
  the same `install` and shows one dialog with the result (apps set up, files changed); opened when already set up it
  offers **Set up again** and **Remove**. No `.pkg`: we hold no Installer certificate, and a package would ask for an
  administrator password to write into the person's own home.
- **Rule, Windows:** the exe is the local program, signed with SSL.com eSigner (never published unsigned: Smart App
  Control blocks unsigned files). Double-clicked it copies itself to `%LOCALAPPDATA%\trina-chrome\bin`, writes the
  helper manifest there, points Chrome, Edge and Brave at it under `HKCU\Software\…\NativeMessagingHosts` (per user,
  every profile, no administrator), adds the MCP server to Claude Code, Codex and the Claude app, and lists itself in
  Settings › Apps (uninstall removes exactly what it added; a registry key only when it points at our manifest).
  Helpers serve a named pipe with a random name; the pipe's name and a random token are in a file of the person's own
  folder, and a connection gets nothing until it sends the token (named pipes are readable by other users by
  default).
- **Rule, what it says:** the setup names each settings file it changed (Claude Code's, honouring `CLAUDE_CONFIG_DIR`;
  Codex's, honouring `CODEX_HOME`; the Claude app's, a backup first) in its window and in `setup.log`, in the system's
  language (the extension's six).
- **Rule, signing cadence:** a chrome tag signs one Windows file through the `release` environment (its deployment rule
  must list `chrome-v*`). It counts toward the one Windows-signed release a day.
- **Why not keep the command only:** people who are not developers do not open Terminal; Windows has no `sh`.
- **Why the program itself is the installer:** one file to build, sign and test; what the installer does is exactly what
  `install` does, already tested; nothing to keep in step between a wizard and the program.
- **Residual risk:** as in the 12-01 decision (same-user programs can use the helper); a new OV certificate may still
  meet SmartScreen until it has reputation; the programs are large (~115 MB) because they carry their runtime.
- **Left out:** Linux, the side panel's chat engines on Windows (they need the desktop app's helper), automatic updates
  of the program, a Windows terminal script.
- **Tests:** `tests/unit/chrome-local-install.test.ts`, `tests/unit/chrome-local-windows.test.ts`,
  `tests/unit/chrome-local-setup.test.ts`, `tests/unit/chrome-local-host.test.ts`, the popup tests, and
  `tests/e2e/chrome-standalone.test.ts` (Download, then setup mode, then Connected without Check); a real run on a
  Windows PC is recorded in the PR.
- **Version impact:** minor (extension 0.11.0: a new way to set it up and a new system; no new permission).
