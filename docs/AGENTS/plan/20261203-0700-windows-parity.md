# Windows (and Linux) get what a Mac gets: inventory and PR list

- Date (UTC): 2026-12-03 07:00
- Branch: `plan/windows-parity` (plan only; each item below is its own small PR off `dev`)
- Status: in progress
- Where: desktop/, chrome-extension/, shared/. Why: a Windows person must get the same flows, the same clicks and no
  terminal as a Mac person; a Mac-only branch is a bug, not a scope (owner, 2026-12-03). Linux the same where the
  platform allows.
- Version impact: none for this plan; each PR states its own (most are minor: something new works on Windows).

## Goal

Find every place where a Mac person gets something a Windows (or Linux) person does not, and close the gaps in the
order of how many people hit them, each as a small PR tested on a real Windows 11 PC.

## Inventory (origin/dev 931ce5481, 2026-12-03)

Read: every `darwin` / `win32` / `platform ===` branch in desktop/src, chrome-extension/src, chrome-extension/local,
web/src, shared/src; "Mac only", "coming soon", "Not on Windows" strings in the six languages and docs.

### Gaps (Mac gets it, Windows does not)

| # | Feature | Mac today | Windows today | Root cause |
|---|---|---|---|---|
| G1 | Unread count on the app icon | Dock shows the count (or a dot) of chats and rooms that want the person | nothing on the taskbar | `bridge:badge` returns early off a Mac (main.ts); Windows needs `setOverlayIcon`, Linux `setBadgeCount` |
| G2 | Claude Code / Codex in the Chrome side panel through the desktop app | panel runs the person's own `claude` / `codex` | "Only on a Mac for now" | `LocalEngines` made on darwin only (main.ts); `look()` answers `unsupported` on win32; the panel refuses any OS but `mac` (panel-local.ts) before asking the app. The CLIs are `claude.exe` / `codex.cmd` there, which `find()` (X_OK, bare name) and `spawn(shell:false)` do not handle; the run is killed by process group (`process.kill(-pid)`), which Windows has no notion of |
| G3 | "Always allow" for the AI's commands in the desktop terminal | rule card with Always allow (Claude Code's command rules) | every AI command asks, no Always allow | `decide()` returns `ask, offer: [], why: 'platform'` for win32 / PowerShell: the rule matcher reads only POSIX shell |
| G4 | Microphone refused → "Open settings" | opens System Settings › Microphone | no button (only words) | `openMicSettings` exposed on darwin only; Windows has `ms-settings:privacy-microphone` |
| G5 | Playwright and Chrome DevTools as "apps on this computer" | listed and run | "Not on Windows yet" | `notOn: ['win32']` because `npx` is `npx.cmd`; programs.ts starts `.cmd` through `cmd.exe /d /s /c` with checked arguments since 12-02, so the reason is gone |
| G6 | Share a file from another app into Trina | Share menu › Trina AX (share extension) | no way except drag or upload | the share extension is Swift / App Group; Windows has no share target for a classic desktop app, but has Explorer's **Send to** menu |
| G7 | "Mark as read" button on a room notification | yes | no | Electron's `actions` are macOS only; Windows needs `toastXml` with an activation the app can read back |
| G8 | Voice input transcribed on the computer | on-device (macOS 26, Apple silicon) | the same button works, words come from the team server | Apple's SpeechTranscriber; same flow and clicks for the person, so not a visible gap. Defer |
| G9 | Run the team server on an office computer ("office Mac", menu bar app, one CLI login for the team) | ZIP install, menu bar status | no office-PC install; hosted or Docker only | server needs a POSIX box (Bun + Go helpers, bwrap/sandbox-exec). A product decision, not a branch to fix: ask the owner (WSL2 / Docker Desktop route) |

### Already the same on Windows (checked, no work)

Installer + quiet auto-update (NSIS, `auto-install`); single instance and `trina-ax://` links (second-instance); Chrome
app-led linking (mycel-term pairing on a named pipe, 12-03); Chrome standalone installers (exe, ACL'd folders); find
work files (Windows SystemIndex, Recent, Office MRU, OneDrive placeholders); apps on this computer (Start Menu, registry
PATH, `windowsProduct` check, cmd.exe for .cmd/.bat); desktop terminal (ConPTY); downloads folder, device name;
notifications (show, click, test); menus (Help › About and update check off a Mac); keyboard hints (Ctrl vs ⌘);
Claude app config paths incl. the Store copy. Full Disk Access is a Mac idea with no Windows step: none needed.

Linux: G1 (count via `setBadgeCount` on GNOME/KDE launchers that read it), G2 (posix, only the darwin gate), G4 (no
standard settings page: words only, as today) apply.

## PRs (most people first)

Each PR: plan file first, `bun run typecheck`, the area's unit tests, `check:prepush`, a real run on the Windows QA PC
(over SSH; a throwaway `MYCEL_DESKTOP_USER_DATA` folder and a throwaway Windows profile folder only; never the real
`%APPDATA%\Team AX`, never the owner's files or OneDrive; everything removed afterwards), PR into `dev`, not enqueued.

1. **PR-A `feat/win-taskbar-badge` (G1)** — small, low risk. Windows: `win.setOverlayIcon(image, "N unread")` with a
   drawn count (1–9, 9+) or a dot, cleared at 0; Linux: `app.setBadgeCount`. Unit test of the overlay choice
   (pure function); QA PC: scheduled task in the logged-in session, screenshot of the taskbar. Patch→minor.
2. **PR-B `feat/local-engines-winlinux` (G2)** — medium, security-sensitive. Desktop: make `LocalEngines` on win32
   and linux; find `claude.exe` / `claude.cmd` / `codex.exe` / `codex.cmd` through programs.ts' resolver (PATHEXT
   order, registry PATH, `%USERPROFILE%\.local\bin`, `%APPDATA%\npm`; never a Downloads folder, existing rule);
   start `.cmd` only through programs.ts' checked `cmd.exe` line (arguments are fixed flags, a UUID and a
   `[A-Za-z0-9_-]` name, so the batch-argument guard passes; words stay on stdin); stop a run with `taskkill /T /F`
   on its pid; PATH joined with `;`. Extension: the panel asks the app instead of refusing by OS; "needs the desktop
   app" words without "Mac"; `localSoon` stays for ChromeOS only. Unit tests with a fake spawn on win32 paths; QA
   PC: install Claude Code into a throwaway profile folder (`USERPROFILE` override), sign-in check, one run from the
   panel through the pairing pipe. Minor (desktop) + minor (extension).
3. **PR-C `feat/mic-settings-windows` (G4)** — small. Expose `openMicSettings` on win32 too; main opens the fixed
   `ms-settings:privacy-microphone`; the page's refused-mic words name Windows Settings. Patch.
4. **PR-D `feat/npx-presets-windows` (G5)** — small. Drop `notOn: ['win32']`; programs.ts resolves `npx.cmd` and runs
   it through cmd.exe; card text without "Not on Windows yet" in six languages. QA PC: Node installed? if not, the
   card's "Needs Node.js" path; with Node, one Playwright `browser_navigate` to a local test page. Minor.
5. **PR-E `feat/terminal-always-allow-windows` (G3)** — large, security review. A conservative PowerShell reader:
   only a single pipeline of plain commands and literal arguments counts (no `;`, `&`, `|`-to-script, `$`, backtick,
   `@(`, `{`, redirection, `-EncodedCommand`, call operator); anything else asks without Always allow, as today.
   Same rule store and card. Fuzz tests from the POSIX set translated to PowerShell. Minor.
6. **PR-F `feat/send-to-windows` (G6)** — medium. Installer adds `Trina AX` to the person's SendTo folder; the second
   start's argv files go to the running app (second-instance) into the same share inbox as the Mac. Only regular
   files under 100 MB, no folders, no UNC without a confirm. Minor.
7. **PR-G (G7)** mark-as-read on Windows toasts — later, after A–F.
8. **G8, G9** — not built here: G8 is the same flow; G9 goes to the owner as a decision (office PC through WSL2 or
   Docker Desktop, or not at all).

## Decisions

PR-B and PR-E each write a decision file (`docs/decisions/20261203-local-engines-winlinux.md`,
`…-terminal-rules-powershell.md`). Changes docs/decisions/20261129-chrome-local-engines.md ("Mac only first").

## Risks

- Windows `.cmd` shims and argument injection (BatBadBut): only through programs.ts' checked cmd line; prefer `.exe`.
- A program planted earlier in PATH: same lookup rules as apps on this computer (no Downloads, no relative PATH).
- Kill: `taskkill /T` by our own child's pid only, never by name.
- Pipe/ACL: the pairing pipe and key file are already per-user (12-03); local-engine work folders sit under
  `%APPDATA%\<app>` (per-user ACL).
- SmartScreen / UAC: nothing here needs admin; CLIs install per user.
- QA PC is the owner's real PC: throwaway data folders, clean up, no OneDrive.

## Tests

`bun run typecheck`, `bun run test:unit` (desktop, chrome-extension, shared), `bun run check:i18n`,
`bun run check:docs`, `bun run check:prepush`; a real run on the Windows QA PC per PR.

## Result

(filled in at the end)
