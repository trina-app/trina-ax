# Adding a Chrome profile takes zero or one click

- Date (UTC): 2026-12-04 00:44
- Branch: `feat/chrome-profile-ux`
- Status: done
- Where: `chrome-extension/` (popup, guide, worker, local program), `web/src/components/settings/ChromeLink.tsx`,
  `.github/workflows/chrome-extension.yml`, docs. Why: the owner's bar for profiles is "dead easy for non-developers".
- Version impact: extension patch, 0.12.4 (the owner's release number for this work, 2026-12-04; new frames are
  optional both ways and no permission is added). App patch (Settings › AI browser behaviour and words).

## Goal

A real walk on dev e23a44c77e (three Chrome for Testing profiles added over time, team and standalone) found that a
profile added later behaves like a first install: it offers the 60 MB installer again, says "restart your AI app", and
the AI sees it as "not connected". The desktop app's "Connect all" skips profiles without the extension and never
connects them after the extension is added. After this change a profile added later is in use with no click (standalone)
or one click (team), and nothing says something that is not true for that person.

## Scope

In (numbers from the walk report):

1. **Standalone, profile added later.** The worker checks, at start, install and on its 1-minute alarm, whether the
   local program is on this computer (a native connect, no hello). A profile where standalone was never turned on or off
   turns itself on when it is: zero clicks, and the AI sees it. A profile whose person pressed "Stop using" stays off;
   its popup shows one button "Turn on in this profile" instead of the installer. The popup does the same check when it
   opens. A profile the person skipped in "Connect all" stays off (the program keeps the skip list in its folder).
2. **Installer download failure.** The guide asks GitHub's API for the release asset first (CORS-open, no new
   permission). Missing or unreachable: at once "Could not download it · Try again · Install with Terminal" instead of
   "waiting". Found: the download starts from the asset's own address. A release-time step checks that every file the
   popup can offer (Mac, Windows, deb/rpm x64/arm64) is on the GitHub Release of that tag, and that the trina.app
   redirect reaches it.
3. **Desktop "Connect all"** (Settings › AI browser) includes profiles without the extension: their store page opens,
   one toast says why, and the app watches them (every 3 s for 10 minutes): as soon as the extension is in, it connects
   by itself. The same for a single profile's "Add to Chrome" button.
4. **Names.** The profile's Google account shows next to its name everywhere standalone shows a profile (popup, ask
   window, profiles page, the AI's list). The popup gets "Rename" for standalone; the local program uses that name, and
   the AI matches a person's words against the name, the browser's own name and the account.
5. The ask window for this computer's addresses, office and banking sites names the profile too.
6. Settings button "Install" becomes "Add to Chrome"; the row says why ("No extension yet, so not connected").
7. The Mac/Windows installer no longer opens each profile's window: each profile turns itself on (1). The result
   dialog and guide step 3 use the same words.
8. Korean "이 설정을 다른 프로필에도" → "이 사이트 설정을 내 다른 프로필에도 쓰기" (and the other languages read as a full action).
9. "Quit your AI app and open it again" shows only when no AI app is connected 6 s after the profile is ready. The local
   MCP server looks for new profiles every 5 s, so a running AI app joins a new profile by itself (no restart).
10. Standalone gets "Allow all sites in every profile": this profile allows all sites, and every other connected profile
    gets one window "Allow all sites here too?" (one click each, never per site). Profiles that connect later get the
    same window. Banking and payment sites still ask.
11. The first check right after install retries quietly (no "missing" note in the first 60 s).
13. Guide step 3 matches the installer's dialog words.

Docs: `chrome-extension/README.md` (install, "Connect all", Quick start), `docs/CONNECTIONS.md` ("about 2 more in the
store"), a decision file, `changes/chrome-profile-ux.md`.

Out: the trina.app website redirect (other repo; reported); Chrome Web Store listing text.

## Steps

1. Plan (this file); one UX review on it.
2. Extension: `local.ts` probe + auto-on + skip + label + offer-all; `popup.ts`, `setup-page.ts`, `ask-page.ts`,
   `profiles-page.ts`, messages in six languages.
3. Local program: skip file, label in hello, `matchProfile` on name/account/browser name, MCP refresh timer, setup
   without opening profiles.
4. Desktop/web: Connect all with store pages + watcher, words in six languages.
5. Release check script + workflow step; docs; `chrome:bump patch` (0.12.4).
6. Tests: unit (popup/guide states, probe/auto-on, skip, offer-all, matchProfile, connect-all watcher), extension e2e on
   Chrome for Testing, web e2e for Settings. Re-walk the three flows in throwaway folders; count clicks; screenshots.
7. Independent review of the diff; one PR into dev, not enqueued.

## Decisions

`docs/decisions/20261204-chrome-profile-auto-on.md`: a profile turns standalone on by itself when the program is on the
computer and its person never turned it off; an offer may carry "all sites" as its own explicit question (same reach as
the ask window's "Allow all sites in this profile", which any AI call can already bring up). Changes
`20261201-chrome-standalone-local-mcp.md` ("all sites is never copied") and `20261202-chrome-local-installer.md`
(installer opens profiles).

## Risks

- Auto-on runs the native host in every profile with the extension on a computer that has the program: the same as
  pressing the button; sites still ask. A turned-off or skipped profile is never turned on.
- No new permission (GitHub API is CORS-open). No migration. Windows/Linux same as Mac (native probe is the same API).
- Six languages in the extension and the app.

## Tests

`bun run typecheck`, `bun run check:prepush`, touched unit tests (`tests/unit/chrome-*`, `e-desktop-chrome-*`), the
extension e2e for popup/guide, the web e2e spec for Settings › AI browser.

## Result

Built as planned, with these changes from the reviews and the re-walk:

- Item 10 stays one click per other profile, on that profile's first question ("Allow all sites in this profile too"
  in place of Always allow, no emphasis): a silent cross-profile switch would let any program of the user grant
  all sites (decision file).
- Pages any program can open (`pair.html#local`, the guide) never turn on a profile its person turned off; a profile's
  own first choice makes it the person's, so a later skip never turns it off.
- The re-walk found a running AI app listing a new profile as "Chrome profile" (the program found the profile after
  the app joined): the program now tells joined apps the name, and the app keeps that profile under its key.
- The popup's Stop question shows alone, Remove in the warning style; "Connect all profiles" is a link; one banking
  note; Rename has Cancel. The guide's failed download hides its steps and Check again.
- `https://trina.app/chrome/<version>/<file>` answers 404 today (the website's locale redirect): the popup downloads
  from the GitHub Release instead; the Terminal command needs the website fixed (warning in the release check).
- Extension 0.12.4 (the owner's release number).

Re-walk (Chrome for Testing 156, throwaway folders): a first profile 6 clicks (as before, no profile windows from the
installer now); a profile added later 2+ clicks and a 60 MB download before → 0 clicks, connected within 9 s, a
running AI app joined it with no restart; a turned-off profile → 2 clicks (icon, Turn on); team Connect all with a
profile without the extension 5 clicks → 3 (Connect all, Add to Chrome, Add extension).
