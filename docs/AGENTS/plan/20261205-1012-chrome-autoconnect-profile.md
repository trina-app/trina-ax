# A browser profile connects by itself when its extension is added, and the app knows every profile's link

- Date (UTC): 2026-12-05 10:12
- Branch: `fix/chrome-autoconnect-profile`
- Status: done
- Where: chrome-extension/, desktop/src/, shared/src/, web/src/, server/src/chrome/. Why: the owner's report on the Mac
  app (Settings › AI browser): after "Add to Chrome" the row stays "Connect"; a profile linked from the icon also shows
  "Connect" (see docs/REPOSITORY-RULES.md)
- Version impact: patch (a shipped promise, "added → connects by itself", now kept; one optional native message and
  one optional PATCH field, older apps, servers and extensions ignore or refuse them harmlessly)

## Goal

"Add to Chrome" from the desktop app's Settings › AI browser connects that profile in the background, without going
back to the app and without a second click. A profile already connected by any path (app, icon, MCP) never shows
"Connect" in the app again. Mac, Windows and Linux the same.

## Root cause (to confirm by a real run first)

The connect after an install is driven by the Settings page in the app's window: a 3 s poll of the profiles' Preferences
that only runs while that page is mounted and visible (`document.visibilityState`), with the "store page opened" set in
React state. While the person is in Chrome (the window covered, or another page), nothing runs; coming back, the page
must still be mounted and then opens Chrome again with the pair page. The extension itself does nothing on install.
And the app cannot tell which profile an icon-made link is (only links whose code the app asked for carry the key).

## Steps

1. Extension: on a fresh install (`onInstalled` reason `install`) it asks the app itself through the native helper
   (`com.mycel.chrome_host`, message `hello`) with a one-time mark written to its own storage and a PKCE challenge;
   retried by the 1-minute alarm for 30 minutes after install while not linked (app closed, signed out), one-shot
   (gone after any link and after Disconnect). On link (any path), browser start and update it sends `hello` with its
   link id and team address (no challenge) so the app learns which profile holds which link. After the background link
   it opens one tab "Connected to <team>" (pair.html#linked).
2. App (desktop/src/common/chrome-pair.ts, main/chrome-profiles.ts): `hello` → find the profile holding the mark
   (findMark, as for the icon relink), remember profile → link id; with a challenge and a signed-in team page, ask the
   page for a code bound to the challenge and that profile's key, answer `code` + a nonce for the `linked` notice.
   `list()` gives each profile its known `linkId`; the page is told (`bridge:chrome-profile-known`).
3. Web: `linkOfProfile` matches a profile's `linkId`; the page saves the key on the link (PATCH `appProfile`) so the
   server, the AI's list and other windows agree; the renderer's own auto-connect stays only as a late fallback for an
   older extension.
4. Server: PATCH /api/chrome/links/:id takes `appProfile` (the person's own link; the key moves off their other links).
5. Tests and real runs on Mac, Windows (QA PC) and Linux (Xvfb); decision file; changes/ note; `chrome:bump patch`.

## Decisions

docs/decisions/20261205-chrome-install-connects-itself.md (amends 20261128-chrome-app-led-linking.md,
20261204-chrome-profile-auto-on.md "Desktop app").

## Risks

Security: a program of the same OS user could send `hello` to the app's socket and get a pair code for the team on
screen (it could already read the app's own session files; the decision's residual risk grows by this path, written
down). No migration (the column exists). No new extension permission. Five languages for one new line.

## Tests

`bun run typecheck`, `bun run check:prepush`, unit: e-desktop-chrome-pair, e-desktop-chrome-profiles, chrome-link,
chrome extension units, web chrome-link; e2e `tests/e2e/chrome-app-autoconnect.test.ts` (real server, real helper,
Chromium profile installs the extension with no click from the app → linked) on Mac, Linux, Windows.

## Result

Built as planned, with one change from the independent review: the app links an install by itself only for a profile
whose store page it opened in the last 30 minutes (Add to Chrome, Connect all, connect_browser_profile); an install from
anywhere else (Chrome Sync, another person of a shared OS account) shows Connect as before. Root cause confirmed with
the dev build on a Mac: leaving Settings while adding the extension left the row on "Connect" for good. Real runs:
Mac (dev desktop app GUI + e2e), Windows QA PC (real mycel-term.exe, named pipe, Chrome for Testing), Linux
(ubuntu-24.04 runner: e2e and the desktop app GUI under Xvfb). The Linux e2e also showed that CHROME_BIN must not be
Google Chrome (it ignores --load-extension), written in the test.
