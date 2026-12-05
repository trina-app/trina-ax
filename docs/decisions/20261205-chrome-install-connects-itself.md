# A browser profile connects by itself when the extension is added, and the app knows which profile holds each link

- Date: 2026-12-05
- Status: accepted
- Supersedes: "Desktop app" in [20261204-chrome-profile-auto-on](20261204-chrome-profile-auto-on.md) (the page connects
  each profile as soon as its extension is in); amends [20261128-chrome-app-led-linking](20261128-chrome-app-led-linking.md)
  ("Rule, pairing": the extension may speak first)
- Branch: fix/chrome-autoconnect-profile (the owner on the Mac app 0.38.1, 12-05: "설치" → Add to Chrome → back in the
  app the row says "연결"; a profile connected from the icon also shows "연결")

- **Ask:** after "Add to Chrome" from Settings › AI browser, the profile connects in the background, with no second
  click and without coming back to the app; coming back, the row already says connected. A profile connected by any
  path never shows "Connect" again. Mac, Windows and Linux the same.
- **Root cause:** the connect after an install was driven by the Settings page in the app's window: the "store page
  opened" list lived in that page's React state and a 3 s poll of the profiles' Preferences ran only while the page was
  mounted; then it opened the profile again on the pair page. Leaving Settings (or any remount) while adding the
  extension in Chrome lost it, and the row stayed "Connect" for good (reproduced with the dev build on a Mac); a Connect
  that could not run ended silently. The extension did nothing on install. And the app only knew the profile of links
  whose code it had asked for, so an icon-made link matched no row unless its name happened to.
- **Rule, install:** at `onInstalled` with reason `install` the extension asks the desktop app itself, through the same
  native helper as the pair page (`com.mycel.chrome_host`), message `hello` with a one-time random mark it has just
  written to its own storage and a PKCE challenge. The app finds the profile holding the mark (the icon relink's
  `findMark`, read a few times for a moment), asks the team page on its screen for a code bound to the challenge and
  that profile's key, and answers `code` with a nonce for the `linked` that follows (the notice with Undo); only for a
  profile the app opened on the store page in the last 30 minutes (Add to Chrome, Connect all, an AI's
  connect_browser_profile): an install from anywhere else (Chrome Sync on another computer, another person of a shared
  OS account) is not linked by itself and shows Connect as before (independent review). The
  extension spends the code with its verifier as every Connect, connects, and opens one tab "Connected to <team>
  (<address>)" where the person is. No click anywhere, no window of the app needed. The app closed or signed out: the
  1-minute alarm asks again for 30 minutes after the install; once linked by any path (any saved link ends the ask)
  it never asks again, and a Disconnect ends it too.
- **Rule, which profile holds which link:** a linked extension sends `hello` with its link id and team address after
  any link (icon, pair page, install), after an update, at the browser's start, and when its worker starts again if the
  app was not told in the last 6 hours. The app remembers profile → link for the run (Settings matches a profile by it
  first: `linkOfProfile`) and tells the team page on screen, which saves the profile's key on that link (`PATCH
  /api/chrome/links/:id` `appProfile`, only the person's own link; the key leaves their other links), so the AI's list
  and every window agree after a restart.
- **Rule, the page:** Settings reads the profiles and the links every 3 s while a store page it opened is waiting,
  whether or not the window is in front. It connects a waiting profile itself only for an older extension that did not
  ask (20 s after its extension arrived with no link), and a Connect that cannot run says why.
- **Residual risk:** a program of the same OS user can send `hello` to the app's socket (or pipe, with the per-run key
  it can read) and get a pair code of the team on screen. This is the open finding 1 of 20261128-chrome-app-led-linking
  in a simpler form (that path needed the nonce from the browser's command line); such a program can already read the
  app's own files. Kept: the owner chose no click (Rule A); the app vouches for its own team. Every link shows in
  Settings with Disconnect and the notice with Undo.
- **Tests:** `tests/unit/chrome-install-connects.test.ts`, `web/test/unit/chrome-link.test.tsx`,
  `tests/e2e/chrome-app-autoconnect.test.ts` (real server, real helper, Chromium; Mac and Linux),
  `tests/e2e/chrome-app-autoconnect-windows.ts` (Windows QA PC, real `mycel-term.exe` and named pipe).
- **Version impact:** patch (the shipped promise "added, it connects by itself" kept; one optional native message, one
  optional PATCH field; extension 0.12.8, no new permission).
