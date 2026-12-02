# Chrome "use with Claude Code · Codex": an installer file on Mac and Windows, no Terminal

- Date (UTC): 2026-12-02 23:49
- Branch: `feat/chrome-local-installer`
- Status: in progress
- Where: `chrome-extension/` (popup, worker, local program, its build), `.github/workflows/chrome-extension.yml`, docs.
  Why: the standalone way of the extension ([decision](../../decisions/20261201-chrome-standalone-local-mcp.md)) is set
  up today only by pasting `curl … | sh` into Terminal on a Mac; our users are not developers, and Windows has nothing.
- Version impact: minor (extension 0.11.0: a new way to set it up and Windows support; new release assets, no new
  permission).

## Goal

The owner, 2026-12-03: make the standalone mode work on Windows too, and people should not have to paste a command.

After this, a person who installed the extension from the store and wants their own Claude Code, Codex or Claude app
to use Chrome:

1. opens the popup and presses **Download the installer** (one button, for their system);
2. opens the downloaded file (Mac: a `.dmg` with one app in it; Windows: one `.exe`) and confirms the system's
   "downloaded from the internet" question;
3. sees one short result window that says which apps were set up and which settings files were changed;
4. is back in Chrome: the popup (and the page the setup opens in each profile) turns to "Connected" by itself. A
   **Check again** link stays for the rare case it does not.

The terminal command stays as a small **Install with Terminal instead** link on a Mac (developers, IT).

## Scope

In:
- **Mac installer:** `Trina-AX-Chrome-Setup-<v>.dmg`, a Developer ID signed, notarized and stapled disk image with one
  app, `Trina AX Setup.app`, universal (arm64 + x64 in one, `lipo`). The app's program is the same local program
  (`trina-chrome`, bun-compiled). Opened from Finder it runs **setup mode**: it copies itself to
  `~/.trina-chrome/bin/trina-chrome` (what `install.sh` does today), runs the same `install`, and shows the result in
  one system dialog (`osascript` `display dialog`, text passed as arguments, never put in the script). Opened again
  when it is already set up, the dialog offers **Set up again** and **Remove** (uninstall), so a non-developer can
  remove it without Terminal.
  - Why not a `.pkg`: our Apple account has a Developer ID Application certificate only (no Installer certificate),
    and a `.pkg` installs as root by default (an administrator password, then a script that must write into the
    person's home). The app needs no password, the same as the `curl` script.
- **Windows installer:** `Trina-AX-Chrome-Setup-<v>.exe`, the same program compiled for Windows x64 (runs on
  Windows on Arm through emulation), signed with SSL.com eSigner (the path the desktop app uses; one signing a
  release). Double-clicked (no arguments) it runs setup mode: copies itself to
  `%LOCALAPPDATA%\trina-chrome\bin\trina-chrome.exe`, writes the helper's manifest
  `%LOCALAPPDATA%\trina-chrome\host\com.mycel.chrome_local.json`, points Chrome, Edge and Brave at it in the registry
  (`HKCU\Software\Google\Chrome\NativeMessagingHosts\com.mycel.chrome_local`, `…\Microsoft\Edge\…`,
  `…\BraveSoftware\Brave-Browser\…`: per user, every profile, no administrator), adds the MCP server to Claude Code,
  Codex and the Claude app, and adds itself to **Settings › Apps › Installed apps** (`HKCU\…\Uninstall\TrinaAXChrome`,
  uninstall = `trina-chrome.exe uninstall`). Its console window shows the lines as they happen; a message box says
  the result at the end. No administrator rights anywhere.
- **The local program on Windows:**
  - one **named pipe** per profile's helper (`\\.\pipe\trina-chrome-<32 hex>`) instead of a Unix socket; the helper
    writes `run\<8 hex>.json` = `{ pipe, token }` in its own folder (`%LOCALAPPDATA%` is this user's only). An MCP
    session reads that file and sends the token as its first line; the helper says hello only after a matching token
    and closes any other connection. (A named pipe's default security lets other users of the computer open it for
    reading; the random name plus the token keeps them out. On a Mac the 0600 socket in a 0700 folder already does.)
  - the same `install`, `uninstall`, `status`, `connect --all`, `mcp` and helper modes; `--dry-run` says what it
    would change.
  - `claude` and `codex` found on `PATH` (`.exe` or the npm `.cmd`), in `%USERPROFILE%\.local\bin` (Claude Code's own
    installer) and `%APPDATA%\npm`; a `.cmd` runs through `cmd.exe /d /s /c` with arguments checked to hold no
    `" % ^ & | < >` (else the line to type is printed instead). `CLAUDE_CONFIG_DIR` and `CODEX_HOME` are named in the
    result as on a Mac (#965).
  - Claude app settings: `%APPDATA%\Claude\claude_desktop_config.json` and, when the Microsoft Store copy is there,
    `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude\claude_desktop_config.json`; merged, a backup first,
    only our entry touched (as on a Mac).
- **Setup-mode texts** in the six extension languages (a small table in the program), chosen from the system's
  language (Mac `AppleLanguages`, Windows `LocaleName` of the user), English otherwise. Each changed file is named in
  the result window and in `setup.log` in the program's folder.
- **Popup** (Mac and Windows; six languages):
  - Nothing linked: title "Use with Claude Code or Codex", one primary **Download the installer** button, one line under
    it ("Open it once. It sets up Claude Code, Codex and the Claude app on this computer."), and two small links:
    **Install with Terminal instead** (Mac only: shows today's command with Copy) and **Connect to your Trina AX team**
    (as today). The line about the desktop app stays.
  - After Download: "Open the file you just downloaded ({file}) and follow it. This window notices by itself." with
    a waiting line, **Download again**, and **Check again**. The popup asks the helper every 2 s while open; the worker
    keeps asking every 30 s (an alarm) for 30 minutes after the download, so a popup opened later shows "Connected"
    at once. The setup also opens `pair.html#local` in each profile with the extension, as it does today, which turns
    the profile on and says so.
  - The download goes through `trina.app/chrome/<version>/<file>` (the existing redirect to the GitHub Release's
    immutable assets), opened in a new tab (no `downloads` permission: Chrome turns the tab into the download).
  - Linux and ChromeOS: as today ("coming soon" and the team's Connect).
- **Release workflow** (`chrome-extension.yml`):
  - `local-program` (macos): builds the two Mac programs, `lipo` into one, makes the app (Info.plist, icon), signs it
    with the Developer ID certificate (hardened runtime, the entitlements bun needs), builds the dmg, notarizes and
    staples it (the Mac app's secrets, repository level: MAC_DEVELOPER_ID_P12_*, APPLE_API_*); `install.sh` and the
    two plain programs as today.
  - `local-program-windows` (windows-2025, environment `release`): compiles the exe, signs it with CodeSignTool (pinned,
    sha256 checked: the same steps and secrets as `release.yml`'s Windows job), checks the signature, runs
    `--version` and a `install --dry-run` in a throwaway profile folder.
  - `github-release` attaches the dmg and the exe; SHA256SUMS lists them.
- **Docs:** decision file, `docs/RELEASE-CI.md` (the new assets, the Windows signing step and its daily limit),
  `docs/CONNECTIONS.md` (the setup way per system), both READMEs of the extension, store listings, `changes/`.

Out (said in the decision):
- **Linux.** It keeps "coming soon": no Linux program exists yet; it needs its own e2e in CI first (the 12-01 decision).
- The side panel's chat with Claude Code or Codex on Windows (`panel-local.ts` "not on this system"): that runs through
  the **desktop app's** helper, which the Windows desktop app does not register yet; a desktop-app change with its own
  release and signing. This PR changes nothing there.
- An automatic update of the installed program (as before: the next setup file replaces it).
- A Windows terminal command (`irm … | iex`): the exe takes `install --dry-run`, `status` and `uninstall` in a terminal;
  a separate script would be one more thing to sign and keep in step.

## Steps

1. This plan + the decision file (first commit). Two independent reviews (security; non-developer UX on Mac and
   Windows, every exit), findings folded in.
2. Program: platform paths (`paths.ts`), endpoint discovery and the token handshake (`peers.ts`, `host.ts`), Windows
   registration and uninstall through an injected `reg` runner (`install.ts`), `.cmd` runner, Claude app paths,
   setup mode + result window (`setup.ts`, `setup-text.ts`), `main.ts` modes.
3. Build: `build.ts` builds `trina-chrome-windows-x64.exe` and, on a Mac, the universal app + dmg (`--app`); file names
   in one place (`shared/src/chrome-local.ts`, used by the popup too).
4. Extension: popup setup block (download, waiting, auto-detect, Terminal link), worker alarm, messages in six
   languages; version bump to 0.11.0 (`bun run chrome:bump minor`).
5. Workflow: the Mac app/dmg signing + notarization, the Windows job, release assets.
6. Tests (below), UI shots (popup, 1440 wide, ko/en, light/dark: download, waiting, connected; Mac and Windows), a real
   run on the Windows QA PC (throwaway Chrome profile and throwaway settings folders; any key or file touched backed
   up first and restored).
7. Docs, changes file, PR into dev; independent code review; do not enqueue.

## Decisions

New: [docs/decisions/20261202-chrome-local-installer.md](../../decisions/20261202-chrome-local-installer.md). It
changes the **setup** and **Left out** rules of
[20261201-chrome-standalone-local-mcp](../../decisions/20261201-chrome-standalone-local-mcp.md) (the command becomes the
developer's way; Windows is in).

## Risks

- **Windows signing (SSL.com eSigner):** the secrets live in the GitHub environment `release`, whose deployment rule
  allows `v*` tags and `main` only; a `chrome-v*` tag cannot use it until the owner adds the tag pattern `chrome-v*` to
  that environment (Settings › Environments › release › Deployment branches and tags). Without it the Windows job
  fails and the release stops before anything is published (never an unsigned exe for non-developers). Each chrome
  release signs one file; the one-Windows-signed-release-a-day rule (memory of 11-26/11-28) covers chrome tags too:
  a chrome tag is not pushed on a day the app's release signed Windows. If the SSL.com plan needs a paid signing quota,
  that is the owner's call; this PR adds no spend.
- **SmartScreen:** a new OV certificate builds reputation over downloads; the first people may still see "Windows
  protected your PC" (More info › Run anyway). Chrome may call a new exe "not commonly downloaded". The popup's waiting
  text says what to press; the decision says it honestly. (Smart App Control blocks unsigned files outright: the exe is
  never shipped unsigned.)
- **Size:** a bun-compiled program is ~115 MB on Windows, the universal Mac app ~120 MB (dmg compressed ~45 MB). The
  popup names the size. A smaller runtime would be a rewrite (Go/Rust): not in this PR.
- **Gatekeeper on a Mac:** the app is notarized and stapled: one "downloaded from the internet — Open?" question. The
  program copied out of it to `~/.trina-chrome/bin` carries the same Developer ID signature and no quarantine mark.
- **Same-user programs** can still use a profile's helper (the 12-01 residual risk, unchanged); on Windows they read the
  token file as they can read the socket on a Mac. Other users of the computer cannot (folder rights, token).
- **Registry and settings files:** only our own keys and our own entry in each settings file; the uninstall removes a
  registry key only when it points at our manifest. Tests run on throwaway folders and a fake `reg`; the real run on the
  QA PC backs up and restores what it touches.
- **Store review:** no new permission; texts that describe the setup change (listing, privacy practices) in the same PR.

## Tests

- Unit (`tests/unit/chrome-local-install.test.ts`, `chrome-local-windows.test.ts`, `chrome-local-host.test.ts`,
  `chrome-local-setup.test.ts`): Windows paths from `LOCALAPPDATA`, registry writes per present browser through a fake
  runner (and the uninstall only of keys pointing at us), the `.cmd` quoting refusal, Claude app config paths (both
  Windows places), CLAUDE_CONFIG_DIR / CODEX_HOME lines, the endpoint file + token handshake (a wrong or missing token
  gets nothing), setup-mode decisions (no args on Windows, inside an `.app` on a Mac, already set up), setup texts in six
  languages, release file names.
- Extension: popup states per system (`chrome-ext-popup-*.test.ts`), messages complete in six languages.
- E2E on this Mac (`tests/e2e/chrome-standalone.test.ts`, extended): the popup's **Download** opens the release URL; the
  setup program in setup mode (no dialog: `TRINA_CHROME_NO_DIALOG=1`) into a throwaway HOME; the popup turns to
  Connected **without** pressing Check.
- Real Windows run on the QA PC (Chrome for Testing in a throwaway user data folder, the dev extension, throwaway
  `LOCALAPPDATA`/`APPDATA`/`USERPROFILE` for the program and AI app settings; the HKCU keys exported first and restored).
- `bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`, the chrome unit tests under Bun 1.3.12.

## Result

(filled in at the end)
