# A browser profile has one site choice in Settings and one name on every way of linking

- Date: 2026-11-29
- Status: accepted
- Supersedes: the Settings lines of [20261129-chrome-profile-allow-all](20261129-chrome-profile-allow-all.md) ("Ask for
  each site" switch, not shown with "Only these sites"); the naming lines of
  [20261128-chrome-app-led-linking](20261128-chrome-app-led-linking.md) ("never its email") and
  [20261128-chrome-default-browser-name](20261128-chrome-default-browser-name.md) for the desktop-app path
- Branch: ux/browser-settings (final QA 11-29: A-01, A-03, A-07, A-46)

- **Ask:** Settings › Browser showed three controls for one thing per profile (a "Sites (n)" fold, "Ask for each site",
  "Only these sites") under an account-wide radio that looked like a fourth. A profile linked from the desktop app was
  "Your Chrome" (Chrome's made-up name) and the notice said '"Your Chrome" Chrome on Mac 프로필이 연결됐어요'. The
  in-profile Connect closed its tab with no word, and Chrome's own prompts came in the browser's language unannounced.
- **Rule, Settings:** each linked profile has one choice, "Sites": Ask for each site (default) · Allow all sites · Only
  listed sites (the same server state: `all_sites`, `only_listed`, never both). Under it, unless all sites are allowed,
  its sites as chips with "Add site". While the team does not allow it, "Allow all sites" is not offered and one line
  says so. The account-wide choice above ("AI가 열 수 있는 사이트": the app's own browser and the AI's web reads) stays,
  with one line that the profiles have their own choice below.
- **Rule, the name:** one function (`shared/src/chrome-native.ts` chromeProfileLabel) for the desktop app's Connect,
  `connect_browser_profile` and `list_browser_profiles`: the profile's own name with its Google account ("Work
  (ann@acme.com)"); a name the browser made up (Local State `is_using_default_name`, or "Your Chrome", "Person N") gives
  way to the account alone when there is one; no name: "Chrome on Mac". The in-profile Connect cannot read the profile's name (no API), so
  it is the account (or what the person typed), which is what a made-up-name profile gets from the app too. The server
  numbers a name the person already uses ("Chrome on Mac 2"). A shared chat shows "Work (ann@…)" (sharedChatLabel). The
  notice after an app link: "'<name>' 프로필을 연결했어요" with Undo.
- **Rule, Connect in the profile:** the tab with the code closes as before and the extension's own page (pair.html
  `#linked` / `#full` / `#failed`) opens in its place and stays with "Close this tab". Before Connect the popup says in
  the team's language what Chrome asks next (the address; with an empty name also the profile's email) and that its
  window is in the browser's language; nothing when the address is allowed already and no email is asked. The history
  permission already had its own line ("Chrome asks once more").
- **Left out:** reading the profile's own name in the in-profile Connect through the desktop app's helper.
- **Tests:** `web/test/unit/chrome-link.test.tsx`, `tests/unit/e-desktop-chrome-pair.test.ts`,
  `tests/unit/e-desktop-chrome-profiles.test.ts`, `tests/unit/chrome-link.test.ts`.
- **Version impact:** patch (the same settings and server state, new wording; extension strings for the lead's next
  extension release).
