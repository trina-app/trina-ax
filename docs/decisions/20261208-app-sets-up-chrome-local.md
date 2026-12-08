# Installing the desktop app also sets up Trina AX in Chrome for Claude Code, Codex and the Claude app

- Date: 2026-12-08
- Status: accepted
- Supersedes: none. Amends the **setup** rule of [20261202-chrome-local-installer](20261202-chrome-local-installer.md)
  (the desktop app is one more way in; the separate installer and the command stay)
- Branch: feat/app-sets-up-chrome-local (the owner, 2026-12-08: "트리나 앱 깔면 같이 되게 해줘", comparing with Aside: one
  install, and it works from everywhere; plan [20261208-1048-app-sets-up-chrome-local](../AGENTS/plan/20261208-1048-app-sets-up-chrome-local.md))

- **Ask:** a person who installs the Trina AX desktop app should not need the second installer for their own Claude
  Code, Codex or Claude app to use their Chrome. Install or update the app, and it is there.
- **Rule, the program:** the app carries the local helper (`chrome-extension/local`), the very files a `chrome-v<version>`
  GitHub Release published: a Mac app both Mac programs (`Contents/MacOS/trina-chrome-arm64`, `-x64`; a bun program
  cannot be one universal file), the Windows app the signed exe (`trina-chrome.exe`), a Linux package its processor's
  program (`trina-chrome`). `desktop/native/chrome-local/helper.json` pins the version, size and sha256 of each;
  `desktop/scripts/chrome-local-fetch.ts`, run by every `dist:*` script, downloads them and stops the build on any
  difference. No new build and no workflow change. Moving to a newer helper is a change of that file.
- **Rule, what runs:** the app runs the helper's own `install --profiles=check` (the double-click installer's: no browser
  window opens; every profile with the extension turns itself on) and, for the switch off, its own `uninstall`. Nothing
  of the setup is written by the app, so the two ways never drift apart. It runs in the background 5 s after the window
  opens, when the switch is on and: it never ran, the app or a helper version changed, the program is gone, the last
  setup found nothing yet, or a day passed (an AI app installed since). The CLIs get the side panel's search folders
  (`engineSearchDirs`) as PATH, never Electron's variables.
- **Rule, one copy:** the program stays where the separate installer puts it (`~/.trina-chrome/bin/trina-chrome`,
  `%LOCALAPPDATA%\trina-chrome\bin\trina-chrome.exe`), and the AI apps' MCP entries point there. The newer of the app's
  copy and the installed one runs (`version`); on a tie the installed one, so nothing is copied. The app's copy, when it
  runs, copies itself there (the helper's install does). An older separate installer run later replaces the program
  with its own, which still works (each side accepts the other one protocol step older), and the app's next start
  brings the newer one back. A Linux package's `/opt/trina-chrome` is not used by the app: its install puts the
  person's own copy in `~/.trina-chrome`, whose manifests Chrome reads before the system's.
- **Rule, undo:** the switch off runs `uninstall` of the newer program: the host manifests (Windows: the HKCU keys that
  point at our manifest), our MCP entries (only an entry that is ours), our unchanged skill, the folder. It stays off
  over restarts and updates (`chrome-local.json` in the app's data folder). Turning it on sets it up at once. When the
  app made the setup (no program was there before), it leaves the mark file `by-desktop-app` in the helper's folder;
  the Windows uninstaller (not an update) then runs the helper's own uninstall. A setup the separate installer made
  first is left to that installer's Remove. Mac and Linux have no uninstall step for an app: the setup stays and keeps
  working.
- **Rule, Settings › AI browser:** one row at the top, **Also use in Claude Code · Codex · the Claude app** (ko "Claude
  Code · Codex · Claude 앱에서도 쓰기"), a switch, on by default; one line under it: "Added to Claude Code, Codex", or
  "No AI apps found", or "Setting up…" while it runs (and "Couldn't add to …" for an app that has another server of our
  name). Desktop app only (bridge `chromeLocal`); shown also when the team server has no browser links.
- **Rule, signing:** Mac: the Developer ID build signs the two programs itself in `afterPack` (hardened runtime, a
  timestamp, identifier `app.trina.chrome-local`, only `allow-jit` and `allow-unsigned-executable-memory`:
  `build-resources/entitlements.mac.chrome-local.plist`), and electron-builder leaves them alone (`signIgnore`), so the
  Electron helpers' inherit entitlements do not grow; the app's signature seals them and notarization checks them with
  the app. The release's plain Mac programs are signed ad hoc only, so they are always signed here. Windows: the exe is
  the chrome release's, signed there with the same certificate; `win-sign.ts` does not sign a `trina-chrome.exe` that
  already has a valid timestamped signature.
- **Rule, team and local in one profile:** nothing changes in the extension. A team-linked profile keeps its team
  connection (WebSocket and the app's `com.mycel.chrome_host`) and also turns standalone on by itself once the helper is
  there (`local.ts` `autoLocal` does not look at the team link); the transport decides which settings a call uses, and
  the helper strips team fields and refuses team run ids.
- **Privacy:** unchanged: in local mode page content goes from the extension to the helper to the person's own AI app
  on this computer; nothing goes through a Trina server.
- **Why the app does not copy the install code:** the helper's install is tested on three systems and knows every
  browser, registry key and AI app setting; a second copy would drift.
- **Why not download the helper on first run:** it would need the network at first start and a second trust path. The
  cost of carrying it: each download grows (a Mac app by both programs, about 190 MB unpacked; Windows and Linux about
  110 MB unpacked, less compressed).
- **Why not in scripts/system/packages.json:** that list is what the server, office Mac and dev environment install;
  its Linux copy ships in every server bundle (a change there is a root update for every server) and it has no Windows
  platform. The helper is an input of the desktop build only, pinned the same way (version, size, sha256).
- **Left out:** removing the setup when the app is deleted on a Mac or Linux; the store builds (Mac App Store,
  Microsoft Store).
- **Tests:** `tests/unit/e-desktop-chrome-local.test.ts` (which program runs and when, one copy, the switch, the mark,
  the pin, the packaging and signing rules, the NSIS step), `web/test/unit/chrome-link.test.tsx` (the row). By hand on
  a Mac: a packaged app with `MYCEL_DESKTOP_USER_DATA` and a made-up HOME (PR).
- **Version impact:** minor (the desktop app sets up a new connection by itself and Settings gets a new row).
