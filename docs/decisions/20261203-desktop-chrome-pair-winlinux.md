# The desktop app links Chrome profiles with no click on Windows and Linux too, through a small Go helper

- Date: 2026-12-03
- Status: accepted
- Supersedes: "no helper (Windows and Linux for now)" in [20261128-chrome-app-led-linking](20261128-chrome-app-led-linking.md)
- Branch: feat/desktop-chrome-pair-winlinux (the owner, 2026-12-03: the team way as easy as the Claude Code · Codex way
  on every system; plan [20261203-0133-desktop-chrome-pair-winlinux](../AGENTS/plan/20261203-0133-desktop-chrome-pair-winlinux.md))

- **Ask:** Settings › Browser › Connect all linked profiles with no click only on a Mac; Windows and Linux needed the
  in-profile Connect (4 clicks and Chrome's prompt per profile).
- **Rule, the helper:** on Windows and Linux the app ships a small Go program (`desktop/native/chrome-host-go`) with
  the Mac helper's contract unchanged (one line per message to the running app, one line back; local engine runs
  stream). Chrome starts it for our extension ids only (`com.mycel.chrome_host`). The Mac keeps its Swift helper.
- **Rule, where the app listens:** Linux, a Unix socket in the app's data folder (0700/0600; the helper checks the peer
  is this user). Windows, a named pipe named after the app and the user; the helper talks only to a server that runs as
  this user and, in a release build, is the app's own program next to it.
- **Rule, registration:** Linux, the manifest in each browser's per-user folder (an AppImage first copies the helper to
  the app's data folder). Windows, the manifest in the app's data folder and an HKCU key per browser (Chrome, Edge,
  Brave), written at each start; the uninstaller removes the keys that point into that folder.
- **Why Go, not the Chrome connector's bun program:** the desktop installer would grow by ~115 MB for a relay of a few
  lines; the terminal helper already builds the same way.
- **Left out:** the side panel's local engines on Windows and Linux; store builds.
- **Residual risk:** a program of the same user can serve the socket or pipe while the app is not running (as with a Mac
  development build); another user cannot.
- **Version impact:** minor (Windows and Linux desktop app: Connect all for browser profiles).
