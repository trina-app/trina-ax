# Windows: Explorer's Send to › Trina AX feeds the same share sheet as the Mac's share menu

- Date: 2026-12-03
- Status: accepted
- Supersedes: none (extends [20261130-mac-share-extension](20261130-mac-share-extension.md) to Windows)
- Branch: feat/send-to-windows (parity plan 20261203-0700-windows-parity, G6)

- **Ask:** the owner (2026-12-03): what a Mac person gets, a Windows person gets. The Mac has Share › Trina AX.
- **Rule:** the Windows app (not the Microsoft Store build) keeps a Send to shortcut whose target is its own program with
  `--share-in`; Explorer adds the picked files. Only what follows the marker is read, only drive and network-share
  paths, and a command line that also holds a link of the app's scheme is refused whole. The files are copied into the
  app's own data folder with the Mac's checks (regular files, never a link, junction or shortcut) and the phone's
  limits, and wait 30 minutes for the team page, as the Mac's do. The installed app writes the person's SendTo folder;
  a copy with its own data folder never does. The uninstaller removes the shortcut.
- **Why Send to, not the Share sheet:** Windows 11's Share sheet and the top-level Explorer menu need package identity
  (a signed sparse package). Send to works for every install today; the sparse package is the later route to the same
  place in the menu as the Mac (and to links and text).
