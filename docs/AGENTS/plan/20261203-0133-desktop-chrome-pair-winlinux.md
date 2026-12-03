# Desktop app links Chrome profiles in 2 clicks on Windows and Linux too

- Date (UTC): 2026-12-03 01:33
- Branch: `feat/desktop-chrome-pair-winlinux`
- Status: done
- Where: `desktop/` (a pairing helper for Windows and Linux, the app's side), `chrome-extension/src/platform.ts`,
  `scripts/release/windows-cadence.ts`, docs. Why: app-led linking ([decision](../../decisions/20261128-chrome-app-led-linking.md))
  works only on a Mac, because its helper is a Swift program; Windows and Linux people need 4 clicks per profile and a
  Chrome permission prompt (stage 2 of [20261202-chrome-local-installer](../../decisions/20261202-chrome-local-installer.md)).
- Version impact: minor (the Windows and Linux desktop app gain Settings › Browser › Connect all).

## Goal

The owner, 2026-12-03: the Trina team way must be as easy as the Claude Code · Codex way on every system. After this,
on Windows and Linux as on a Mac: desktop app › Settings › Browser › **Connect all** (or Connect on one row) → each
profile opens on the extension's pair page and links with no click, no sign-in in the profile, no typed address.
2 clicks.

## Scope

In:
- **A pairing helper for Windows and Linux** (first drafted as `desktop/native/chrome-host-go/`, built as a mode of the
  terminal helper after review; Go, no cgo; built like the terminal
  helper `native/term`: `build.sh win|linux|host`). The same contract as the Swift helper
  (`desktop/native/chrome-host/main.swift`), byte for byte on the wire: each native message becomes one line
  `{"origin","request"}` to the running app; one reply line back; `engine.run` / `engine.setup` stream both ways;
  `app_not_running`, `no_answer`, `refused` as there. Small (~2 MB) instead of shipping the 115 MB bun program
  (the Chrome connector stays separate: it is not the desktop app's).
  - **Where the app listens:**
    - Linux: a Unix socket `<the app's data folder>/chrome/pair.sock` (`$XDG_CONFIG_HOME` or `~/.config`, then
      `Team AX`), folder 0700, socket 0600. The helper checks the peer is this user (`SO_PEERCRED`).
    - Windows: a named pipe `\\.\pipe\team-ax-chrome-pair-<16 hex of the user's domain\name>`. Named pipes are visible
      to every user, so the helper checks the server before it sends anything: the process serving the pipe
      (`GetNamedPipeServerProcessId`) runs as this user (token SID), and in a release build its program is the app
      next to the helper (`<install dir>\Trina AX.exe`).
  - A release build (`-X main.release=1`, dist:win / dist:linux) ignores `MYCEL_CHROME_PAIR_SOCKET`; a development
    build takes it (tests).
- **The app's side** (`desktop/src/main/chrome-profiles.ts`, `common/chrome-pair.ts`, `common/chrome-profiles.ts`):
  - `chromeProfiles` on Windows and Linux too (not the store builds); the socket or pipe per system; `listenForPairs`
    on a pipe on Windows.
  - The helper next to the app's program (`chrome-host.exe`, `chrome-host`; electron-builder `extraFiles`).
  - Registration: Linux, the manifest in each browser's per-user folder (as on a Mac; an AppImage first copies the
    helper into the app's data folder, its own path changes every run). Windows, the manifest in the app's data folder
    and `HKCU\Software\{Google\Chrome, Microsoft\Edge, BraveSoftware\Brave-Browser}\NativeMessagingHosts\com.mycel.chrome_host`
    pointing at it (per user, no administrator), written again at each start.
  - Windows uninstall (`installer.nsh`): those keys removed when they point into the app's data folder, as the link
    handler is today.
- **The extension:** `appLinksOn` takes Windows too (the popup's hint "connect from the desktop app").
- **Release:** the helper exe is signed with the app on Windows. `SIGNINGS_PER_RELEASE` counts what one Windows build
  signs (app, terminal helper, this helper, uninstaller, installer, one retry).
- **Docs:** decision file, CONNECTIONS (the team way per system), the extension README's Limits line, `changes/`.

Out: the side panel's local engines on Windows and Linux (the app's engine side is Mac-only; the helper relays them,
the app answers `refused` as today); the Microsoft Store and Mac App Store builds (no helper there, as today).

## Steps

1. This plan + decision; one fresh review (security of the pipe/socket and registry; the non-developer flow).
2. Go helper + tests (`go test`: framing, relay, stream, peer checks behind small interfaces, pipe name).
3. App side + unit tests (socket/pipe per system, Windows registration through a fake registry, helper paths,
   AppImage copy).
4. Packaging (electron-builder, dist scripts, installer.nsh), extension `appLinksOn`, docs.
5. Real runs: Mac (`tests/e2e/chrome-app-link.test.ts` with the Go helper too), Linux container (the same test, real
   team server, Chromium under Xvfb), Windows QA PC (a compiled runner: the app's pair module with a fake team page and
   a stand-in team server for the code, Chrome for Testing in a throwaway profile; HKCU checked before and after).
6. PR into dev, checks green, independent code review; not enqueued.

## Decisions

New: [docs/decisions/20261203-desktop-chrome-pair-winlinux.md](../../decisions/20261203-desktop-chrome-pair-winlinux.md).

## Risks

- **A named pipe's name is public on Windows:** a program of another user could serve it first. The helper refuses a
  server that is not this user's (and, in a release build, not the app's own program): nothing of the person's (a
  pair nonce, a side-panel prompt) goes to it. Same-user programs: as on a Mac development build (residual, as in the
  12-01 decision).
- **Signing quota:** one more signed file per Windows release (SSL.com tier: 20 a month).
- **AppImage:** the helper is copied out of the mounted image at each start; an old copy is replaced.
- **Removing the app on Linux** (deb, AppImage) leaves the manifest pointing at a missing helper (as on a Mac):
  Chrome then says the app is not installed, which is true.

## Tests

`go test ./...` in the helper, `tests/unit/e-chrome-*` and the new unit tests, `bun run typecheck`, `check:prepush`,
the e2e runs above.

## Result

Built after one review (GO with changes, all must-fix taken). Differences from the first draft:
- **No new program:** the pairing helper is a second mode of the terminal helper `mycel-term` (`desktop/native/term/pair*.go`;
  Chrome starts it with `chrome-extension://…/` first), already shipped beside the app on Windows and Linux and signed
  with it: no new file and no extra signing. (`SIGNINGS_PER_RELEASE` already undercounts `mycel-term.exe`; left for
  the release owner, not changed here.)
- **Windows pipe:** the app writes a per-run key into the person's `%LOCALAPPDATA%` and takes nothing on the pipe before
  that key; the helper opens the pipe with identification only, checks the pipe's owner and the serving process's user
  (and, in a release build, that it is the app's program next to it), and waits for a busy pipe. The pipe is per user
  and Windows session.
- **Windows manifest** next to `mycel-term.exe` in the install folder; the uninstaller removes the keys that point there.
- **A closed browser on Windows** is started first (its `lockfile`), as on a Mac.
- **Linux:** a development run's socket in `$XDG_RUNTIME_DIR` when set; a browser started from an AppImage does not get
  its mount's environment; an AppImage's helper is copied to a 0700 folder of the app's by a rename.
- Not done (review SHOULDs, written down): system-wide manifests from the .deb; an Authenticode check of the pipe's
  server instead of its path.

Test runs (2026-12-03):
- **Mac:** the real app-link e2e passes with the Swift helper and with the Go helper.
- **Linux** (Debian container, Chromium 1248 under Xvfb, a normal user): the same e2e passes. A real team server linked two
  profiles with no click through `mycel-term` and the app's socket.
- **Windows 11 QA PC** (Chrome for Testing 158, throwaway profile, `tests/e2e/chrome-app-link-windows.ts`): all passed,
  with a development helper and with the release helper (`build.sh win`) next to the runner copied as `Trina AX.exe`:
  the fixed pipe and key file both sides work out by themselves, and the helper's "the server is the app next to me"
  check.
  - Registration: the manifest and the HKCU keys.
  - Linking: the app opened the profile on the pair page, and the extension paired through `mycel-term.exe` over the
    pipe with the key and got the app's linked notice.
  - Refusal: a wrong key got nothing.
  - Clean-up: no keys were left.

PR: https://github.com/trina-app/trina-ax/pull/992
