# Windows and Linux keep the desktop app in the tray after its window closes

- Date: 2026-12-03
- Status: accepted
- Supersedes: "there is no tray on any system (closing the last window quits on Windows and Linux)" in
  [20261119-desktop-nits-linux-qa](20261119-desktop-nits-linux-qa.md)
- Branch: feat/win-tray (plan [20261203-0721-win-tray](../AGENTS/plan/20261203-0721-win-tray.md) and the parity plan 20261203-0700-windows-parity, G0)

- **Ask:** the owner (2026-12-03): a Windows person gets everything a Mac person gets. On a Mac, closing the window
  leaves the app in the Dock: Chrome pairing, the side panel's own Claude Code and Codex, and the updater keep going,
  and one click brings the window back. On Windows and Linux one click on X ended all of that.
- **Rule:** on Windows and Linux the app keeps running after its last window closes, with an icon in the
  notification area: click → the window; right-click → Open / Quit. Starting the app again or a `trina-ax://` link
  also opens the window. Quit stays in the Window menu (Ctrl+Q) on both. The first close on a computer shows one
  balloon that says where it went (Windows; a flag file in the app's data folder); never a dialog.
- **Same as a Mac:** the team page closes with the window (no notifications while closed, as on a Mac).
- **Not done:** starting at sign-in; GNOME without an AppIndicator extension shows no icon (starting the app again
  opens it). `MYCEL_DESKTOP_NO_TRAY=1` keeps "closing quits" for tests.
