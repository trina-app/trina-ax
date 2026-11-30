# Trina AX is in the Mac's share menu, with the phone's share sheet

- Date: 2026-11-30
- Status: accepted
- Supersedes: none (does the "Left out: the Mac app's share menu" of 20261130-share-into-trina.md)
- Branch: feat/mac-share-extension (the owner: Trina AX in the share menu everywhere, like Slack)

- **Ask:** after the phone (#849), the Mac: Share → Trina AX in Finder, Photos, Safari, then the same choices (ask
  Trina, or send to a conversation).
- **Rule, the extension:** a macOS Share extension (`<app id>.share`, desktop/native/share-extension) inside the dmg's
  app, Contents/PlugIns. It draws nothing: it copies what came (files, a photo's export, links and text) into the App
  Group container it shares with the app, under `share-in/<id>/` with the files named 0, 1, 2… (never the sharing app's
  name on disk) and `share.json` written last, and opens `trina-ax://share-in?id=<uuid>`. Limits as the phone's (20
  files, 50 MiB a file, 200 MiB together, 4000 characters of text); a folder or what does not fit is named as left out.
  Shares nobody took go after 30 minutes.
- **Rule, the app:** the link names only an id. The app moves that folder into its own data folder (the sandboxed
  extension cannot reach it there), reads the manifest and only regular files (no links, sizes as on disk, the limits
  again), makes the names safe itself, keeps one share (a newer one replaces it) for 30 minutes, and gives it only to
  the team page's top frame (`mycelDesktop.shareIn`: take, done, onShare). It brings the window to the front (opens one
  if it was closed). The page's ShareInSheet is the phone's, unchanged but for its source; "Switch team" opens the app's
  team list and the share waits for the team chosen. Signed out: it waits for the sign-in, as on the phone.
- **Rule, signing:** the App Group is `<team id>.<app id>` (`YWW96288YY.com.treesoop.mycel`): a team-prefixed group
  needs no provisioning profile and no developer.apple.com step on macOS, for the extension (sandboxed) and the app
  (not sandboxed, so it reads the group without the "access data from other apps" prompt). electron-builder does not
  sign Contents/PlugIns, @electron/universal rewrites every Info.plist and the fuses step's ad-hoc reset re-signs the
  app with --deep; so the dmg build turns that reset off (the app is signed for real right after) and signs the
  extension in afterPack with the Developer ID (hardened runtime, timestamp). The app's signature seals it and
  notarization covers it; scripts/release/mac-app.ts checks it (team, runtime, sandbox, group).
- **Why an App Group and a link, not only a link:** a link carries no files, and a non-sandboxed app reading the
  extension's own container would ask the person. **Why numbered names:** the name the sharing app gives never becomes
  a path.
- **Left out:** the unsigned dmg (office kits, the PR's dmg check) and the Mac App Store build have no extension.
  Windows (a share target needs an MSIX package identity) and Linux. Posting straight from the menu without opening
  the app.
- **Tests:** tests/unit/desktop-share-in.test.ts (the link, the move, the re-checks, links and folders refused, limits,
  one share, expiry, the start's clean-up, the build and signing settings), web/test/unit/desktop-share-in.test.ts (the
  page's adapter and store). By hand on a Mac (Apple silicon, macOS 26): the Developer ID signed and notarized build,
  the extension enabled, a PNG, a PDF and a link shared through the system's share service, the sheet on the team page.
- **Version impact:** minor (a new feature; an older page ignores the bridge, an older app has no extension).
