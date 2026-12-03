# Chrome "use with Claude Code · Codex": an installer file on Mac, Windows and Linux, no Terminal

- Date (UTC): 2026-12-02 23:49 (revised 2026-12-03 after two reviews and the owner's scope)
- Branch: `feat/chrome-local-installer`
- Status: done
- Where: `chrome-extension/` (popup, a new guide page, worker, the local program and its build),
  `.github/workflows/chrome-extension.yml`, `scripts/system/packages.json` (nfpm), docs.
  Why: the standalone way ([decision](../../decisions/20261201-chrome-standalone-local-mcp.md)) is set up today only by
  pasting `curl … | sh` into Terminal on a Mac; our users are not developers, and Windows and Linux have nothing.
- Version impact: minor (extension 0.11.0: a new way to set it up, two new systems; new release assets; no new
  permission).

## Goal

The owner, 2026-12-03: people on **Windows, Mac and Linux** add the extension from the store, install with **no
terminal**, and use it right away from **Claude Code, Codex and the Claude app**; the **Trina AX team** way must be just
as easy. The terminal command stays only as the developers' link.

## The first run, per path (what the person sees and clicks)

### A. With their own AI app (this PR)

| # | Mac | Windows | Linux (Ubuntu/Debian, Fedora) |
|---|---|---|---|
| 1 | Store › **Add to Chrome** › Add extension (Chrome's 2 clicks) | same | same |
| 2 | Toolbar › extension icon (the popup) | same | same |
| 3 | **Download the installer (45 MB)** — opens the guide page `setup.html`, which starts the download and stays open | **(115 MB)** | **(.deb 40 MB)**, Fedora gets the `.rpm` (picked from the browser's user agent; the other is a link) |
| 4 | Chrome's download bubble › click the file: the disk image opens | click the file (Chrome may say "not commonly downloaded" › **Keep**; the guide shows the exact buttons) | click the file: the Software app (App Center / GNOME Software) opens it › **Install** › the person's password |
| 5 | double-click **Trina AX Setup** › macOS "downloaded from the internet" › **Open** | Windows may say "protected your PC" › More info › **Run anyway** (until the certificate has reputation) | — |
| 6 | a small "Setting up…" window, then the result: what was set up, "Details" opens the log | the same (no console window) | — (the packages cannot reach the person's own settings: step 7 does it) |
| 7 | the guide page sees the connector by itself (it asks every 2 s) and says **"Almost done: quit Claude completely and open it again"** with the key per app (⌘Q; tray › Quit; a new Claude Code / Codex session) | same | the guide page sees the connector, the connector adds itself to Claude Code and Codex for this person (once; the files named on the page), then the same "Almost done" |
| 8 | the AI app starts its session: the guide page and the popup say **"Claude Code is using this Chrome"** and give a first thing to ask ("Open example.com in my Chrome and sum it up") | same | same |
| 9 | the first site the AI opens asks in a small window (Allow once · Always allow · Don't allow), as today | same | same |

Clicks after the store: Mac 5, Windows 4–6 (the warnings), Linux 4 plus the password. Nothing to type except Linux's
password. Removed against today: Terminal, the copied command, **Done — check**.

Every exit:
- **No AI app found:** the connector is installed anyway; the result and the guide say "No Claude app, Claude Code or
  Codex found yet" with **Get the Claude app** and **Set up again** (the guide asks the running connector to redo only
  the AI-app step: no new download, nothing opened again).
- **Popup closed, file opened later:** the worker asks every 30 s for 30 minutes after the download; the setup opens the
  guide page in each profile with the extension (today's `pair.html#local`, now `setup.html#done`).
- **Opened twice:** one copy at a time (a lock); the second brings the first one's window forward.
- **Work PC that blocks it** (policy, AppLocker): "Your company's settings block this. Ask your IT team" + a link to the
  IT page (README section: the `NativeMessagingAllowlist` / `NativeMessagingUserLevelHosts` policies, the paths).
- **Snap Chromium on Ubuntu** cannot start helpers: the guide says to use Google Chrome (or Chromium from a .deb).
- **Update:** a newer extension that needs a newer connector shows the same **Download the installer**; running a newer
  installer over an older one replaces it (Windows: the running exe is renamed to `.old` first, removed later).
- **Remove:** popup › Stop using › "Also remove from this computer" (runs `uninstall` through the connector); Windows
  also from Settings › Apps; Linux from the Software app (removes the package) — the per-person entries are removed by
  the connector's uninstall; removing the extension opens `trina.app/chrome/uninstall` with non-developer steps.

### B. With a Trina AX team (today's ways; what this PR changes and what it does not)

| # | Mac with the desktop app | Windows / Linux with the desktop app | no desktop app |
|---|---|---|---|
| 1 | Store › Add to Chrome | same | same |
| 2 | desktop app › Settings › Browser › **Connect all** (or Connect on one row) | (no helper yet) | open the team page in Chrome |
| 3 | done: "Chrome profile 'Work' connected" — 2 clicks, nothing in Chrome | popup › **Connect to your Trina AX team** › **Connect to <team>** › Chrome's permission prompt › Allow (4 clicks) | popup › Connect to your team › Connect to <team> › Allow (4 clicks; when the team page is not the open tab, type the address) |
| 4 | first task from a Trina chat: "open our site in my Chrome" | same | same |

Windows and Linux miss the 2-click path because the desktop app registers its pairing helper only on a Mac (a Swift
program). **Proposal (phase 2, its own PR, desktop app):** the desktop app on Windows and Linux ships this PR's
program as its helper (the same binary: a `pair` mode that relays the one pairing line to the running app), registers
it (HKCU / `~/.config/...`), so Settings › Browser › Connect all works there too — 2 clicks on every system. It rides
the desktop app's Windows signing cadence (one signed file more per Windows release). Not in this PR: it changes the
desktop installer and its release; it starts right after this one with its own plan.

## Scope

In:
- **Mac:** `Trina-AX-Chrome-Setup-<v>.dmg`: notarized, stapled; one app `Trina AX Setup.app` (no Applications
  shortcut, a background "Double-click to set up"). The app's main program is a tiny signed launcher (C, built on
  the runner) that runs `Contents/Helpers/trina-chrome-<arch>` (two separately signed bun programs: a fat bun binary
  does not take a signature) in setup mode. Setup copies that helper file (it carries its own Developer ID signature)
  to `~/.trina-chrome/bin/trina-chrome`, removes only the quarantine mark, checks `codesign --verify --strict`, runs
  `install`, shows "Setting up…" at once and the result (`/usr/bin/osascript`, text as arguments). Opened again when set
  up: **Set up again** · **Remove**. Entitlements exactly `cs.allow-jit` and `cs.allow-unsigned-executable-memory`
  (fewer if it runs without them); CI fails on any other.
- **Windows:** `Trina-AX-Chrome-Setup-<v>.exe` (x64, also on Windows on Arm through emulation), built with the console
  hidden in setup mode (only windows: "Setting up…" and the result box with Details). Copies itself to
  `%LOCALAPPDATA%\trina-chrome\bin\trina-chrome.exe` (an older running copy is renamed `.old` first; the Downloads
  mark `Zone.Identifier` is removed), writes `host\com.mycel.chrome_local.json`, points Chrome, Edge and Brave at it
  under `HKCU\Software\{Google\Chrome, Microsoft\Edge, BraveSoftware\Brave-Browser}\NativeMessagingHosts` (per user,
  every profile, no administrator), adds the MCP server to Claude Code, Codex and the Claude app, and lists itself in
  Settings › Apps (`UninstallString` quoted, `DisplayVersion`, `NoModify`, `NoRepair`). Uninstall deletes the registry
  keys first (only keys that point at our manifest), then the files from a `%TEMP%` copy (or "removed after restart"),
  never following a junction. Signed with SSL.com eSigner.
- **Linux:** `trina-chrome_<v>_amd64.deb` / `_arm64.deb` and `trina-chrome-<v>.x86_64.rpm` / `.aarch64.rpm`, built with
  nfpm (pinned in `scripts/system/packages.json`). The package puts the program in `/opt/trina-chrome/` and the
  helper manifest into the system folders Chrome, Chromium, Edge and Brave read (`/etc/opt/chrome/native-messaging-hosts`,
  `/etc/chromium/…`, `/etc/opt/edge/…`, Brave's). It writes nothing in anybody's home. The per-person step (Claude Code,
  Codex) happens when that person's Chrome first starts the connector (below). Not signed with a repository key (a
  downloaded package is checked by the person's click; apt repository signing is a later step).
- **The per-person AI-app step from the connector:** the helper answers the extension's `local.setupApps` (sent by the
  guide page automatically when the helper's hello says this person was not set up yet, and by **Set up again**) by
  running the AI-app part of `install` for its own user, and answers with the list of apps and files. Kept once per
  person in `~/.trina-chrome/state.json` (so an app the person removed it from is not re-added on every start).
- **The program on all systems:**
  - Windows transport: one named pipe per helper, `\\.\pipe\trina-chrome-<32 hex>`, created with an owner-only DACL and
    remote clients rejected; the client opens it with `SECURITY_IDENTIFICATION` and checks the server process's owner is
    this user (through `bun:ffi`; if Bun's pipes cannot take it, the risk is written down instead). The helper writes
    `run\<8 hex>.json` = `{ pipe, token }` with exclusive create, removed when it ends. A session must send the 32-byte
    token as its first line within 2 s (at most 128 bytes, compared in constant time) before anything else.
  - Every external program by absolute path on Windows (`%SystemRoot%\System32\reg.exe`, `cmd.exe`); `findProgram`
    never uses empty or relative PATH entries or the working folder.
  - `.cmd` shims (npm's `claude.cmd`, `codex.cmd`) run through `cmd.exe /d /s /c` only when every argument matches
    `[A-Za-z0-9 _.:\\/-]`; otherwise the line to type is shown.
  - Claude app settings: Mac `~/Library/Application Support/Claude/`, Windows `%APPDATA%\Claude\` and the Store copy's
    `%LOCALAPPDATA%\Packages\Claude_<publisher hash>\LocalCache\Roaming\Claude\`; backup
    `claude_desktop_config.json.trina-chrome.bak` (0600), temp files with exclusive create, `command` compared without
    case on Windows. (Linux: Anthropic ships no Claude app; nothing there.)
  - Texts of setup in the extension's six languages; paths only behind Details / in `setup.log`.
- **Extension:**
  - Popup, nothing set up: title, **Download the installer (size)**, one line ("Open it once. It sets up Claude Code,
    Codex and the Claude app."), **Connect to your Trina AX team**. Removed: the Terminal command, Copy, Done — check, the
    separate desktop-app line (folded into the guide).
  - Guide page `setup.html` (opened by the button; also what the setup opens in each profile): the steps for this
    system with the exact buttons to press, a live status line (waiting → almost done → in use), **Download again**,
    **Set up again** when no app was found, footer **Install with Terminal instead** (Mac, Linux; shows the command).
  - Popup, set up but no app connected yet: "Almost done: restart your AI app" + what to ask first; then today's
    in-use block. Stop using asks "Also remove from this computer?".
  - Update needed: "Update the Trina AX connector" with the same Download button. "Helper/도우미" wording goes: "the
    Trina AX connector on this computer" / "이 컴퓨터의 Trina AX 연결 프로그램".
  - Downloads through `trina.app/chrome/<version>/<file>` (existing redirect, only to the `chrome-v<version>` release).
- **Release workflow:** build and test in jobs **without secrets**; signing in separate jobs that only download the
  built files and run pinned tools: `sign-mac` (Developer ID + notarize + staple; environment `chrome-sign-mac`),
  `sign-windows` (SSL.com; environment `chrome-sign-windows`); the owner creates both once. A Windows job on
  `windows-2025` installs the unsigned build for real (register, token handshake, uninstall, no keys left) before
  signing. Linux packages built and installed in an Ubuntu container (dpkg) in CI. `spctl`, `stapler validate`,
  `signtool verify /pa` checks.
- **Docs:** decision, RELEASE-CI (assets, environments, the daily Windows signing rule), CONNECTIONS, READMEs (+ IT
  page, uninstall for non-developers), store listings, `changes/`.

Out (in the decision): the desktop app's pairing helper on Windows and Linux (phase 2 above); automatic updates of the
program; an apt/dnf repository; a Windows terminal script; snap/flatpak browsers.

## Test matrix (each verified for real before the PR is called done)

| | Claude Code | Codex | Claude app | Trina team |
|---|---|---|---|---|
| **Mac** (this Mac, throwaway HOME and profiles) | real `claude -p` reads a page through the MCP | real `codex exec` | MCP entry written; the app's session joins (the connector lists "Claude") | in-profile Connect + desktop Connect all (existing e2e) |
| **Windows** (QA PC over SSH; throwaway Chrome for Testing profile and settings folders, HKCU keys exported and restored) | real `claude` if installed and signed in there, else the MCP session the app would start (the program's `mcp` mode) doing a browser call | same with `codex` | config entry in a throwaway `APPDATA`; session via `mcp` mode | in-profile Connect against qa.trina.app (test team) |
| **Linux** (Ubuntu 24.04 container on this Mac: dpkg install, Playwright Chromium, a throwaway user) | real `claude` only if a login can be given without reading this Mac's credentials, else `mcp` mode | same | n/a (no Linux Claude app) | in-profile Connect against qa.trina.app |

Where a real app's sign-in is not available on that machine, the report says so and which part was emulated.

## Steps

1. This plan + the decision (first commit, revised after the reviews).
2. Program: paths per system, Windows pipe + token transport, `reg`/`cmd` by absolute path, registry registration and
   uninstall, Settings › Apps entry, Claude app paths, setup mode (Mac launcher, Windows windows, single instance, the
   result), `local.setupApps`, state.json, Linux `/opt` layout.
3. Build: Windows exe, Mac app + dmg (launcher, two signed helpers), Linux deb/rpm (nfpm in packages.json); names in
   `shared/src/chrome-local.ts`.
4. Extension: popup states, `setup.html`, worker alarm, wording, six languages; `chrome:bump minor`.
5. Workflow: secret-less build jobs, signing jobs, the Windows install test, Linux container test.
6. Tests + UI shots (popup and guide, 1440, ko/en, light/dark, per system) + the matrix runs.
7. Docs, changes, PR into dev, independent code review; not enqueued.

## Decisions

[docs/decisions/20261202-chrome-local-installer.md](../../decisions/20261202-chrome-local-installer.md) (changes the
setup and Left-out rules of the 12-01 decision).

## Risks

- **Signing setup needs the owner once:** two GitHub environments, `chrome-sign-mac` (the five Apple secrets, copied)
  and `chrome-sign-windows` (the four `SSLCOM_*` secrets), each allowing `chrome-v*` tags. Until then the signing jobs fail and nothing is
  published (never an unsigned exe or app). SSL.com: one signing per chrome release, inside the one-Windows-signed-
  release-a-day rule; a paid plan after the free period is the owner's call.
- **SmartScreen / Chrome download warnings / Defender** on a new certificate and a large bun exe: the guide shows the
  buttons; each exe is submitted to Microsoft's malware analysis before release (a release-doc step).
- **Linux needs the person's password** (installing a package); a PC without admin rights uses the developer command
  (per user, no password).
- **Size:** ~115 MB (Windows), dmg ~45 MB, deb ~40 MB: the runtime is inside. A smaller program is a rewrite.
- **Residual (as 12-01):** a program running as the same user can use the connector; on Windows it can read the token
  file as it can open the socket on a Mac.
- **Store review:** no new permission; listing and privacy texts change in this PR.

## Tests

- Unit: Windows paths, registry through a fake runner (only our keys removed), absolute program paths and PATH
  filtering, the `.cmd` allowlist, Claude app paths (both Windows places), backup name, the token handshake (wrong,
  missing, slow, long first line), setup-mode choice per system, Windows `.old` rename, `local.setupApps` once per
  person, Linux package contents (manifest paths), file names, six-language texts.
- Extension: popup and guide states per system, messages complete.
- E2E on this Mac: Download → guide page → setup mode with no dialog into a throwaway HOME → the guide turns to "Almost
  done" without a click → an MCP session → "in use".
- The matrix above; `bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`, chrome unit tests on Bun 1.3.12.

## Result

Built as planned, with these differences:
- **Mac app:** a small C launcher runs one of two separately signed helpers (a fat bun program takes no signature, seen
  with Bun 1.3.12 and 1.4). The dmg is ~60 MB.
- **Windows console:** the exe is a console program (Chrome and the AI apps talk to it over stdin/stdout; bun's
  `--windows-hide-console` is only for programs built on Windows and changes that), so setup mode lets go of its console
  at once (FreeConsole) and shows its own windows. The icon and file details need a build on Windows: the release builds
  the exe on `windows-2025`.
- **Owner-only pipe DACL / SECURITY_IDENTIFICATION:** not set (Bun's named pipes take no security descriptor); the
  random name, the token file in the person's folder and the 2-s first-line token keep other users out. Written as a
  residual risk in the decision.
- **Removal on Windows:** Chrome runs the helper through `cmd.exe` whose working folder is `bin`, and a running exe
  cannot be deleted: the program is moved to `%TEMP%` and a hidden `cmd.exe` removes it and the folder once nothing
  runs from them (seen working on the QA PC).
- **Linux per-person step:** the guide page asks the connector to add the MCP server to that person's Claude Code and
  Codex as soon as it answers (`local.setupApps`), once per person.

Test matrix as run (2026-12-03):

| | Claude Code | Codex | Claude app | Trina team |
|---|---|---|---|---|
| Mac (this Mac) | real `claude -p` read a local page through the installed program (e2e) | real `codex exec`, same | settings entry written and merged (e2e, unit); the app itself not started (it would use this Mac's real settings) | in-profile Connect against a real team server (e2e `chrome-connect-team`, 2/2) |
| Windows 11 (QA PC, Chrome for Testing 158, throwaway folders) | npm `claude.cmd` stand-in got `mcp add`; an MCP session as Claude Code starts it read a local page over the named pipe (no Claude Code sign-in on that PC) | not installed there | settings entry (throwaway `APPDATA`) | not run (code unchanged; phase 2 PR) |
| Linux (Debian container, Chromium 1248) | stand-in `claude` got `mcp add` from the connector; MCP session read a local page | same path as Claude Code | n/a (no Linux Claude app) | not run (code unchanged; phase 2 PR) |

PR: https://github.com/trina-app/trina-ax/pull/989
