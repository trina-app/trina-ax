# Trina AX in Chrome with Claude Code or Codex is set up from an installer file, on Mac, Windows and Linux

- Date: 2026-12-02
- Status: accepted
- Supersedes: the **setup** rule and the Windows part of **Left out** of
  [20261201-chrome-standalone-local-mcp](20261201-chrome-standalone-local-mcp.md) (everything else there stands)
- Branch: feat/chrome-local-installer (the owner, 2026-12-03: Windows too, and no terminal for non-developers; plan
  [20261202-2349-chrome-local-installer](../AGENTS/plan/20261202-2349-chrome-local-installer.md))

- **Ask:** the standalone way needed `curl … | sh` in Terminal and worked only on a Mac. Our users are not developers,
  and many are on Windows.
- **Rule, the popup and the guide:** one **Download the installer** button for the person's system (Mac, Windows,
  Linux), which opens the guide page `setup.html`: it starts the download, shows the exact buttons to press on that
  system, and notices the connector by itself (every 2 s while open; the worker every 30 s for 30 minutes after a
  download). Its status goes waiting → "almost done: restart your AI app" → "Claude Code is using this Chrome" (an AI
  app's session connected). **Install with Terminal instead** sits in the guide's footer (Mac, Linux). ChromeOS keeps
  "coming soon".
- **Rule, the files:** each `chrome-v<version>` GitHub Release carries `Trina-AX-Chrome-Setup-<version>.dmg` (Mac),
  `Trina-AX-Chrome-Setup-<version>.exe` (Windows x64) and the Linux packages (`.deb`, `.rpm`; x64 and arm64) next to `install.sh` and the plain Mac programs, served as
  `trina.app/chrome/<version>/<file>` (the existing redirect). Never replaced once published.
- **Rule, Mac:** the dmg holds one app, notarized and stapled; a small launcher runs one of two separately Developer ID
  signed programs (arm64, x64; hardened runtime with only `allow-jit` and `allow-unsigned-executable-memory`). Opened
  from Finder it copies that program to `~/.trina-chrome/bin/trina-chrome`, runs
  the same `install` and shows one dialog with the result (apps set up, files changed); opened when already set up it
  offers **Set up again** and **Remove**. No `.pkg`: we hold no Installer certificate, and a package would ask for an
  administrator password to write into the person's own home.
- **Rule, Windows:** the exe is the local program, signed with SSL.com eSigner (never published unsigned: Smart App
  Control blocks unsigned files). Double-clicked it copies itself to `%LOCALAPPDATA%\trina-chrome\bin`, writes the
  helper manifest there, points Chrome, Edge and Brave at it under `HKCU\Software\…\NativeMessagingHosts` (per user,
  every profile, no administrator), adds the MCP server to Claude Code, Codex and the Claude app, and lists itself in
  Settings › Apps (uninstall removes exactly what it added; a registry key only when it points at our manifest).
  Helpers serve a named pipe with a random name; the pipe's name and a random token are in a file of the person's own
  folder, and a connection gets nothing until it sends the token in its first line within 2 s (named pipes are readable by
  other users by default). Every system program by its absolute path; npm `.cmd` shims only with allowlisted
  arguments.
- **Rule, Linux:** a `.deb`/`.rpm` the Software app installs (the person's password): the program in
  `/opt/trina-chrome`, the helper manifest in the browsers' system folders, nothing in anyone's home. The per-person
  step (adding the MCP server to Claude Code and Codex) runs from the connector when that person's Chrome first starts
  it and the guide page asks (`local.setupApps`), once per person (`~/.trina-chrome/state.json`); **Set up again** on
  any system asks the same.
- **Rule, what it says:** the setup names each settings file it changed (Claude Code's, honouring `CLAUDE_CONFIG_DIR`;
  Codex's, honouring `CODEX_HOME`; the Claude app's, a backup first) in its window and in `setup.log`, in the system's
  language (the extension's six).
- **Rule, signing:** files are built and tested in jobs with no secrets; separate jobs sign what they download, with
  pinned tools, from the environments `chrome-sign-mac` (the five Apple secrets) and `chrome-sign-windows` (the four
  SSL.com secrets), each allowing `chrome-v*` tags only. A chrome tag
  signs one Windows file; it counts toward the one Windows-signed release a day. Never published unsigned.
- **Why not keep the command only:** people who are not developers do not open Terminal; Windows has no `sh`.
- **Why the program itself is the installer:** one file to build, sign and test; what the installer does is exactly what
  `install` does, already tested; nothing to keep in step between a wizard and the program.
- **Residual risk:** as in the 12-01 decision (same-user programs can use the helper); a new OV certificate may still
  meet SmartScreen until it has reputation; the programs are large (~115 MB) because they carry their runtime. The
  named pipe keeps Windows' default security (Bun's pipes take no security descriptor, and the client does not check
  the server's owner): another user of the computer could open it for reading but gets nothing before the token, which
  only this person's folder holds; one who squats a dead helper's pipe name would get an MCP session's calls (no token
  is useful to it), never this person's browser.
- **Left out:** the desktop app's pairing helper on Windows and Linux (the team way's 2-click Connect all; phase 2, its
  own PR), the side panel's chat engines on Windows, automatic updates of the program, an apt/dnf repository, a Windows
  terminal script, snap/flatpak browsers (they cannot start helpers: the guide says so).
- **Tests:** `tests/unit/chrome-local-install.test.ts`, `tests/unit/chrome-local-windows.test.ts`,
  `tests/unit/chrome-local-setup.test.ts`, `tests/unit/chrome-local-host.test.ts`, `tests/e2e/chrome-standalone.test.ts`
  (Mac: Download, the installer in setup mode, the guide notices with no click, real `claude -p` and `codex exec`),
  `tests/e2e/chrome-standalone-installer.ts` (run by hand on a real Windows PC and in a Linux container: the same path
  through the exe or the package, an MCP session reading a page, Remove from this computer leaving nothing).
- **Version impact:** minor (extension 0.11.0: a new way to set it up and a new system; no new permission).
