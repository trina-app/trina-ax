# Windows (and Linux) get what a Mac gets: inventory and PR list

- Date (UTC): 2026-12-03 07:00
- Branch: `plan/windows-parity` (plan only; each item below is its own small PR off `dev`)
- Status: in progress (reviewed 2026-12-03 by a fresh reviewer: UX + Windows security; changes folded in)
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
| G0 | The app after its window is closed | stays in the Dock: Chrome pairing and the side panel's engines keep answering, one click on the Dock brings the window back | closing the window quits (`window-all-closed`, main.ts; "no tray"); pairing and engines stop | no tray icon off a Mac. (Notifications stop on both: the team page closes with the window on a Mac too) |
| G1 | Unread count on the app icon | Dock shows the count (or a dot) of chats and rooms that want the person | nothing on the taskbar | `bridge:badge` returns early off a Mac (main.ts); Windows needs `setOverlayIcon`, Linux `setBadgeCount` |
| G2 | Claude Code / Codex in the Chrome side panel through the desktop app | panel runs the person's own `claude` / `codex` | "Only on a Mac for now" | `LocalEngines` made on darwin only (main.ts); `look()` answers `unsupported` on win32; the panel refuses any OS but `mac` (panel-local.ts) before asking the app. The CLIs are `claude.exe` / `codex.cmd` there, which `find()` (X_OK, bare name) and `spawn(shell:false)` do not handle; the run is killed by process group (`process.kill(-pid)`), which Windows has no notion of |
| G3 | "Always allow" for the AI's commands in the desktop terminal | rule card with Always allow (Claude Code's command rules) | every AI command asks, no Always allow | `decide()` returns `ask, offer: [], why: 'platform'` for win32 / PowerShell: the rule matcher reads only POSIX shell |
| G4 | Microphone refused → "Open settings" | opens System Settings › Microphone | no button (only words) | `openMicSettings` exposed on darwin only; Windows has `ms-settings:privacy-microphone` |
| G5 | Playwright and Chrome DevTools as "apps on this computer" | listed and run | "Not on Windows yet" | `notOn: ['win32']` because `npx` is `npx.cmd`; programs.ts starts `.cmd` through `cmd.exe /d /s /c` with checked arguments since 12-02, so the reason is gone |
| G6 | Share a file from another app into Trina | Share menu › Trina AX (share extension) | no way except drag or upload | the share extension is Swift / App Group; Windows has no share target for a classic desktop app, but has Explorer's **Send to** menu |
| G7 | "Mark as read" button on a room notification | yes | no | Electron's `actions` are macOS only; Windows needs `toastXml` with an activation the app can read back |
| G8 | Voice input transcribed on the computer | on-device (macOS 26, Apple silicon), also in confidential chats | the same button, words from the team server; in a confidential chat on a team that keeps voice inside, to be checked (may be refused) | Apple's SpeechTranscriber. Verify the confidential-chat case before deciding (review 2026-12-03) |
| G10 | Linux: find work files, download links, "open in the app" | — | Windows has them; Linux: work files off (`workFilesVersion` win32/darwin only), web download list and open-app know mac and windows only | Linux not wired; the words say "Mac and Windows app" |
| G11 | Windows on Arm laptops | Mac build is universal | x64 only, runs emulated | `electron-builder.config.ts` win arch list |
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

## PRs (most people first; re-ranked after the review of 2026-12-03)

Each PR: its own short plan file first, `bun run typecheck`, the area's unit tests, `check:prepush`, a real run on
the Windows QA PC (over SSH; a throwaway `MYCEL_DESKTOP_USER_DATA` under `%LOCALAPPDATA%\Temp\TrinaQA-<date>-*`; never
the real `%APPDATA%\Team AX`, never the owner's files or OneDrive; removed afterwards), PR into `dev`, not enqueued.
The QA PC's session has no display over SSH: taskbar and tray looks need a person's eyes once.

1. **PR-A `feat/win-taskbar-badge` (G1)** — small. Windows `setOverlayIcon` with a drawn count/dot (words in six
   languages); Linux `setBadgeCount` (.deb only; the AppImage has no launcher entry); the team switch clears it
   (app-window.ts disposeTeam) and a new window gets it back.
2. **PR-C `feat/mic-settings-windows` (G4)** — small. `openMicSettings` on win32; main opens only the fixed
   `ms-settings:privacy-microphone` (nothing from the page); the words name the switch "Let desktop apps access your
   microphone" (Electron apps are under it, not in the per-app list).
3. **PR-H `feat/win-tray` (G0)** — medium. Windows (and Linux where a tray exists): closing the window hides it to a
   tray icon with Open and Quit; one quiet tray balloon the first time, no dialog; Quit and the installer/updater still
   quit for real. Prerequisite for PR-B to matter after a close.
4. **PR-G (G7)** mark-as-read on Windows toasts — `toastXml` with `activationType="protocol"` and a `trina-ax://` link
   that carries a per-run nonce (a web page cannot fire it), through the existing second-instance link path.
5. **PR-F `feat/send-to-windows` (G6)** — medium. v1: a SendTo shortcut with a fixed `--share-in` marker; argv taken
   only after the marker, dropped whole if it also holds a `trina-ax:` link; drive paths and UNC paths the person
   picked (no confirm, like the Mac), no device paths (`\\?\`, `\\.\`), regular files only (lstat, no reparse
   points, no .lnk/.url); cold start (`process.argv`) and second-instance; the Mac's size limits (share-in.ts); copy
   the `Zone.Identifier` stream so Office keeps Protected View; the uninstaller removes the shortcut. Full parity
   later: a signed sparse package gives the Windows 11 Share sheet and links/text too.
6. **PR-B `feat/local-engines-winlinux` (G2)** — large, security-sensitive.
   - Lookup on win32 through programs.ts `findProgram` (drive-letter paths only, PATHEXT order, no bare or
     extensionless file, no shares, registry Path, no Downloads); never `path.isAbsolute('/usr/bin')`, no POSIX
     folders on Windows.
   - Start only an `.exe` or an npm shim read by `readNpmShim` (node.exe + script, no cmd.exe). A `.cmd` that is not
     an npm shim is refused with words; never `cmdLaunch` (Codex args hold `"`).
   - `envFor`: remove every case-variant of `Path` before setting it; `NoDefaultCurrentDirectoryInExePath=1`.
   - Stop: `detached` off on Windows, `taskkill /T /F` by our own child's pid (System32 path), as local-apps does.
   - Work folders under `%LOCALAPPDATA%` (not Roaming).
   - mycel-term `pair_windows.go`: overlapped pipe I/O so a cancel can be written while a run streams; rebuilt helper.
   - Panel: `noApp()` on win/linux shows the same install/open steps as a Mac; the app's answer decides.
   - Check on the QA PC: Claude Code on native Windows without Git Bash (a `needs_git` state with one link if it
     refuses), Codex `read-only` + `CODEX_OFF` really run no shell or write.
7. **PR-D `feat/npx-presets-windows` (G5)** — small. Drop `notOn: ['win32']`; `npx.cmd` is read as an npm shim and
   node.exe starts directly (test: never the cmdLaunch path); card says it needs Node.js and Chrome.
8. **PR-E `feat/terminal-always-allow-windows` (G3)** — large, security review. Conservative PowerShell reader:
   - the guard refuses typographic dashes/quotes (U+2013-2015, U+2018-201B, U+201C-201E) and Unicode spaces;
   - command names through a fixed table of Windows PowerShell 5.1 aliases (`curl`/`wget`→Invoke-WebRequest, `sc`,
     `r`, `ii`, `iex`, `icm`, `start`, `where`, `diff`…); only listed read-only cmdlets can be Always allowed; never:
     `Invoke-*`, `Start-Process`, `Add-Type`, `Set-*`, `New-*`, `Remove-*`, `cmd`, `powershell`/`pwsh` (any
     `-e*` abbreviation), `wsl`, `bash`, `mshta`, `rundll32`, `regsvr32`, `certutil`, `msiexec`, `wscript`, `cscript`,
     `forfiles`, `explorer`;
   - no Always allow when the line has `--%`, a leading `.`, `@`, `(`, `[`, `::`, `#`, `<#`, `>`, `>>`, `2>`, `*>`,
     `<`, `&`, `&&`, `||`, `,`, `;`, `|` into a script, `$` (also inside "…"), a backtick;
   - paths: case-folded, `\` and `/`; UNC and `\\?\`, drive-relative `C:foo`, rooted `\foo`, provider paths
     (`HKLM:`, `Env:`…), `-Path:value`, 8.3 names (`~1`), trailing dot/space, `:stream`, `~` count as outside;
   - AI-opened tabs start with `-NoProfile` (a profile cannot shadow cmdlets).
9. **G10 (Linux work files, download links, open-in-app)** and **G11 (Windows arm64 build)** — after the above.
10. **G8, G9** — G8 checked first (confidential chat on Windows); G9 goes to the owner as a decision (office PC through
    WSL2 or Docker Desktop, or not at all).

## Decisions

PR-B and PR-E each write a decision file (`docs/decisions/20261203-local-engines-winlinux.md`,
`…-terminal-rules-powershell.md`). Changes docs/decisions/20261129-chrome-local-engines.md ("Mac only first").

## Risks

- Windows `.cmd` shims and argument injection (BatBadBut): only through programs.ts' checked cmd line; prefer `.exe`.
- A program planted earlier in PATH: same lookup rules as apps on this computer (no Downloads, no relative PATH).
- Kill: `taskkill /T` by our own child's pid only, never by name.
- Pipe/ACL: pairing is protected by the pipe server-owner check and the token proof (pair_windows.go), not by
  default pipe permissions; `mkdir 0o700` does nothing on Windows, so engine folders go under `%LOCALAPPDATA%`.
- SmartScreen / UAC: nothing here needs admin; CLIs install per user.
- QA PC is the owner's real PC: throwaway data folders, clean up, no OneDrive.

## Tests

`bun run typecheck`, `bun run test:unit` (desktop, chrome-extension, shared), `bun run check:i18n`,
`bun run check:docs`, `bun run check:prepush`; a real run on the Windows QA PC per PR.

## Result

PRs into dev (2026-12-03, none enqueued; order changed by the coordinator: Claude/Codex/Trina parity first):

| Gap | PR | Branch |
|---|---|---|
| G1 taskbar count | #1010 | feat/win-taskbar-badge |
| G0 tray | #1011 | feat/win-tray |
| G4 mic settings | #1013 | feat/mic-settings-windows |
| G2 side panel engines (Windows, Linux) | #1014 | feat/local-engines-winlinux |
| G5 npx presets | #1015 | feat/npx-presets-windows |
| G7 Mark as read | #1016 | feat/win-notify-mark-read (Electron 38+ has toast buttons: no toastXml needed) |
| G3 terminal Always allow (PowerShell) | #1017 | feat/terminal-always-allow-windows |
| G6 Send to | #1018 | feat/send-to-windows |
| G10 Linux Find work files + words | (see branch) | feat/linux-parity |
| G8 on-device voice (Windows) | in progress | feat/on-device-dictation-windows |

G8 checked: a confidential chat on a team whose voice goes outside refuses the mic on Windows (a Mac transcribes on
the device): a real gap, built separately. G9 (office server on Windows) and G11 (Windows on Arm) wait for the owner.
