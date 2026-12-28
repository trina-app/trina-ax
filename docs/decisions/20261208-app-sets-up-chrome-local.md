# Installing the desktop app also sets up Trina AX in Chrome for Claude Code, Codex and the Claude app

- Date: 2026-12-08
- Status: accepted
- Supersedes: none. Amends the **setup** rule of [20261202-chrome-local-installer](20261202-chrome-local-installer.md)
  (the desktop app is one more way in; the separate installer and the command stay)
- Branch: feat/app-sets-up-chrome-local (the owner, 2026-12-08: "트리나 앱 깔면 같이 되게 해줘", comparing with Aside: one
  install, and it works from everywhere; then, on PR #1266, "do not bundle the helper, download it on first run"; plan
  [20261208-1048-app-sets-up-chrome-local](../AGENTS/plan/20261208-1048-app-sets-up-chrome-local.md))

- **Ask:** a person who installs the Trina AX desktop app should not need the second installer for their own Claude
  Code, Codex or Claude app to use their Chrome. Install or update the app, and it is there.
- **Rule, the pin, not the program:** the app carries no helper. Its code holds the pin
  `desktop/native/chrome-local/helper.json` (read by `desktop/src/common/chrome-local-pin.ts`): one published
  `chrome-v<version>` GitHub Release of this repository and, per system and processor (Mac arm64 and x64, Windows x64,
  Linux x64 and arm64), the release file's name, size and sha256. Windows' file is the signed
  `Trina-AX-Chrome-Setup-<version>.exe` the separate installer is; the Mac and Linux files are the plain programs
  `trina-chrome-<system>-<processor>`. Moving to a newer helper is a change of that file.
- **Rule, the download:** when the installed program is missing or older than the pin, the app downloads only this
  computer's file from the release, into a new folder in the system's temporary folder, counting its size and sha256
  while it writes. A wrong size, a wrong sha256, an HTTP error or no network: the file goes and nothing runs. The
  download is tried again at the next start or the hourly check. The app keeps which kind of failure it was: no
  network, a timeout or a server error (5xx, 408, 429) and Settings says "Sets itself up once you're online"
  ("인터넷 연결 후 자동으로 설정돼요"); a file that is not the pinned one (wrong size or sha256, or a 4xx) and it says
  "The downloaded file didn't match, so it isn't set up" ("받은 파일이 맞지 않아 설정하지 못했어요"), since being online does
  not fix that. A matching file runs the helper's own `install --profiles=check` (the
  double-click installer's: no browser window opens; every profile with the extension turns itself on), which copies
  itself to its folder; the temporary folder goes after.
- **Rule, what runs and when:** the app writes nothing of the setup itself; the helper's own `install` and `uninstall`
  do everything, so the app and the separate installer never drift apart. It runs in the background 5 s after the
  window opens and on an hourly check, acting only when the switch is on and: it never ran, the app or the helper
  changed version, the program is gone, the last download failed, the last setup found nothing yet, or a day passed (an
  AI app installed since). The CLIs get the side panel's search folders (`engineSearchDirs`) as PATH, never Electron's
  variables.
- **Rule, one copy:** the program stays where the separate installer puts it (`~/.trina-chrome/bin/trina-chrome`,
  `%LOCALAPPDATA%\trina-chrome\bin\trina-chrome.exe`), and the AI apps' MCP entries point there. An installed program as
  new as the pin or newer runs as it is (no download); an older one is replaced by the pinned file. An older separate
  installer run later puts its own program back, which still works (each side accepts the other one protocol step
  older), and the app's next start brings the pinned one back. A Linux package's `/opt/trina-chrome` is not used by the
  app: the install puts the person's own copy in `~/.trina-chrome`, whose manifests Chrome reads before the system's.
- **Rule, Mac:** the release's Mac programs are signed ad hoc (Apple silicon runs nothing unsigned). A file the app
  writes itself carries no quarantine mark, so Gatekeeper does not assess it: it runs from the temporary folder and,
  copied, from `~/.trina-chrome/bin`, started by the app, by Chrome or by Claude Code, as the setup command's download
  with curl does. Checked on a Mac with a packaged build (PR #1266).
- **Rule, undo:** the switch off runs the installed program's `uninstall`: the host manifests (Windows: the HKCU keys
  that point at our manifest), our MCP entries (only an entry that is ours), our unchanged skill, the folder. Just
  before it, the app copies the program into its own data folder (`chrome-local-kept`); on again runs that copy (when
  it is as new as the pin) instead of downloading the same 90 to 120 MB again, and removes it once the program is back
  in place. The helper's folder and the AI apps' entries still go exactly as before: only the app's own data folder
  keeps the file while the switch is off (walk of PR #1266: off then on downloaded the whole file again). It stays
  off over restarts and updates (`chrome-local.json` in the app's data folder); turning it on sets it up at once. When
  the app made the setup (no program was there before) it leaves the mark file `by-desktop-app` in the helper's
  folder; the Windows uninstaller (not an update) then runs the helper's own uninstall. A setup the separate installer
  made first is left to that installer's Remove. Mac and Linux have no uninstall step for an app: the setup stays and
  keeps working.
- **Rule, Settings › AI browser:** one row of its own below the browsers and the linked profiles, after a hairline,
  **Also use in Claude Code, Codex and Claude** (ko "Claude Code · Codex · Claude 앱에서도 쓰기"), a switch, on by
  default; always one line under it, so the row never changes height: "Added to Claude Code and Codex" (the list in
  each language's own way; with no Chrome, Edge or Brave on the computer: "… Works once you install Chrome, Edge or
  Brave", so it agrees with the note above), "No AI apps found", "Sets itself up once you're online" (no network or a
  server error), "The downloaded file didn't match, so it isn't set up" (a wrong size or sha256, or no such file),
  "Couldn't add to …" (an app that has another server of our name), "Setting up…" or "Turning off…" while a step runs,
  and "Off". Every failed line ends with one small text button, **Try again**, which is the switch's on again: it runs
  the installed (or kept) program when it is as new as the pin, else downloads. Desktop app only (bridge
  `chromeLocal`), at any window width: below 768 px, where Settings › AI browser folds into 트리나에게 허용한 것 and "Your
  browsers" is not shown, the row is there alone; shown also when the team server has no browser links (walk of PR
  #1266, 2026-12-08).
- **Rule, team and local in one profile:** nothing changes in the extension. A team-linked profile keeps its team
  connection (WebSocket and the app's `com.mycel.chrome_host`) and also turns standalone on by itself once the helper is
  there (`local.ts` `autoLocal` does not look at the team link); the transport decides which settings a call uses, and
  the helper strips team fields and refuses team run ids.
- **Privacy:** unchanged: in local mode page content goes from the extension to the helper to the person's own AI app
  on this computer; nothing goes through a Trina server. The download is the only network use, from GitHub's release.
- **Why a download, not a bundled copy (the owner's choice on PR #1266):** bundling made every app download and update
  about 190 MB bigger on a Mac (both processors' programs) and about 110 MB on Windows and Linux, for a part not
  everyone uses. The app needs the network anyway (Trina needs its team server), and the sha256 pin inside the signed
  app keeps one trust path: the app's signature vouches for the pin, the pin for the file. No build, signing or
  workflow change is needed.
- **Why the app does not copy the install code:** the helper's install is tested on three systems and knows every
  browser, registry key and AI app setting; a second copy would drift.
- **Why not in scripts/system/packages.json:** that list is what the server, office Mac and dev environment install;
  its Linux copy ships in every server bundle (a change there is a root update for every server) and it has no Windows
  platform. The pin is read by the desktop app only, pinned the same way (version, size, sha256).
- **Left out:** removing the setup when the app is deleted on a Mac or Linux; the store builds (Mac App Store,
  Microsoft Store); a proxy setting for the download (it uses the system's network as the app does).
- **Tests:** `tests/unit/e-desktop-chrome-local.test.ts` (the pin, only this computer's file, size and sha256 checked
  before anything runs, offline and retry, the failure kind, the kept copy on again, which program runs and when, one copy, the switch, the mark, no helper in
  the packages, the NSIS step), `web/test/unit/chrome-link.test.tsx` (the row: every line, Try again, the place, no browser),
  `web/test/unit/browser-settings.test.tsx` (the row in a narrow window). By hand (PR #1266): a
  packaged Mac build and a Windows build, each with `MYCEL_DESKTOP_USER_DATA` and a made-up HOME, downloading from the
  real release. Since 2026-12-16 (#1522) that start no longer runs the setup: a copy with its own data folder never does.
  To repeat the check, install the app in a virtual machine or a test account and start it without the variable, never in
  your own account.
- **Version impact:** minor (the desktop app sets up a new connection by itself and Settings gets a new row).
