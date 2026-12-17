# Chrome asks at install and once per profile for history, never off on update; Trina asks once for every AI and profile

- Date: 2026-12-17
- Status: accepted
- Supersedes: the optional host permission and its give-back in [20261201-extension-team-address](20261201-extension-team-address.md)
  (Connect asks Chrome nothing); the optional `identity.email` of [20261128-trina-in-chrome](20261128-trina-in-chrome.md)
  (removed); the site card's buttons in [20261129-chrome-profile-allow-all](20261129-chrome-profile-allow-all.md) and
  [20261130-browser-all-profiles](20261130-browser-all-profiles.md) where the card offers all sites; "Rule, who" in
  [20261215-history-one-ask-all-profiles](20261215-history-one-ask-all-profiles.md) (the person's MCP apps and the AI apps on
  the computer now use the person's one yes too)
- Branch: fix/chrome-ext-one-prompt (the owner, 2026-12-17: "프로필이 여러개라 그런가? 너무 허용해줘야할게 많아. aside에서는
  한번 해주면 끝이었는데. 그리고 히스토리 보는것도 프로필마다 해줘야하고."; "한번이라도 모든 프로필에서 모든 사이트 허용 /
  모든 프로필에서 모든 히스토리 허용 … 버튼도 너무 많아질거"; on the update turning the extension off: "왜 끊겨야해?" →
  "끊기지 않게"; "Always allow" covers Trina's AI and the AI apps connected to Trina AX; plan
  [20261217-1133-chrome-ext-one-prompt](../AGENTS/plan/20261217-1133-chrome-ext-one-prompt.md))

- **Ask:** a person with several Chrome profiles answered Chrome again after install in every profile (the team
  address and the email at Connect, the history at the first search) and Trina's own windows and cards on top. Aside
  asks once at install and is done. The update must turn nobody's extension off.
- **Measured (0.17.1, Chrome for Testing 156, throwaway profiles; Chrome's own prompts counted from the code):** with the
  desktop app, first profile: Chrome's install dialog (4 lines), the "Connected" tab, Trina's site card (4 buttons and a
  link) for each new site until an "all sites" answer, Trina's history window, Chrome's history prompt. Each further
  profile: the install dialog, and for history Trina's "Chrome needs your OK in this profile too" window and Chrome's
  history prompt; a per-profile "all sites" answer asked again. Without the app, also Chrome's prompt at Connect (team
  address and "Know your email address") in each profile. These are the "about 4" per added profile.
- **Rule, Chrome:** the required permissions show exactly the install lines of 0.17.1 (Chrome's own
  `management.getPermissionWarningsByManifest`, 0.17.1 and 0.18.0: "Access the page debugger backend", "Read and change
  all your data on all websites", "Communicate with cooperating native applications", "View and manage your tab
  groups"), so an update turns nobody's extension off. New among them: `host_permissions` `https://*/*`,
  `http://localhost/*`, `http://127.0.0.1/*` (a team can live at any https address; no line of their own, `debugger`
  already shows "all websites"): Connect asks Chrome nothing. Removed: `identity` and `identity.email`: the extension
  never reads the profile's Google account; a profile is named by the person at Connect, else "Chrome on Mac" (the team
  numbers a second one), and a profile the desktop app links is named after the browser's own profile name and account
  from Local State as before. `history` and `sessions` stay optional (required, they would add an install line and
  turn the extension off on update): Chrome asks once per profile, in the same click as Trina's one question when that
  is the history window or the side panel's card; else, at the first history search in a profile that has not given
  it, a small window with one button leads to Chrome's prompt (Chrome asks for an optional permission only inside a
  click in that profile; nothing can skip it). The only `chrome.permissions.request` in the extension is the history's
  (a unit test checks).
- **Rule, Trina's one question:** the first time it needs a new site or the history, ONE question covers every site in
  all the person's profiles, now and later, and the history of those where history search is on (a profile turned off
  in Settings stays off), for Trina's AI and the AI apps the person connected to Trina AX (Claude Code, Codex: over
  Trina AX MCP, and through the helper program on the computer). The chat's site card shows Allow once / Always allow /
  Don't allow (card field `everything`, decision `everything`) with one line saying what Always allow covers; the
  address card of a call in a profile (an address the site card does not take: a long fragment, a random-looking
  part) shows Open / Always allow / Don't open; when history comes first, the
  history window says sites and history (`sites` on the search, only to an extension with `history-sites`). Either
  Always allow keeps both person rows (`user_chrome_all_profiles`, `user_chrome_history_yes`) and its own record
  `user_chrome_everything` (migration 493), audited. Only that record covers the AI apps connected to Trina AX: the older
  answers (11-29 "all sites in this profile", 11-30 "all profiles", the 12-15 history yes) named Trina's AI alone and
  keep covering exactly that, with no backfill (review of #1530). Settings › AI browser (all sites in every profile off,
  or history off for a profile) and the last unlink clear it. A profile added
  later asks nothing of Trina. Offered only where all sites could be offered before (the team's Always allow and Allow
  all websites switches, not confidential, not a scheduled run, a profile not limited to its list); else the old card
  and the history-only window. Banking, payment and crypto sites still get their own card. Settings › AI browser turns
  each off as before.
- **Rule, the apps connected to Trina AX:** sites: the all-profiles row already held for MCP calls
  (`linkAllowsAll`). History over MCP: with `user_chrome_everything` kept, the search goes with `all: 'yes'` (no window asks for
  the app's own yes; only Chrome's, in a profile that has not given it); without it, each profile's own yes as before.
  The helper program (AI apps on the computer, `chrome-extension/local/`): the team tells a linked profile whether the
  one yes holds for that profile (`user_chrome_everything` and the profile's own `linkAllowsAll`; `everything` in `hello`, and a `consent` frame when it changes, checked at each ping;
  only to an extension that says `consent`): per link, never wider than the profile's own choice, so a profile limited
  to its own list is never told so (`linkAllowsAll`). The extension then runs those apps' calls as "all sites" and lets
  them search the history without their own question (in a profile without Chrome's history permission, only the
  one-button window that leads to Chrome's prompt). Kept in memory only while the team's socket is open, never copied
  into the profile's own settings: offline, after the worker restarts, after turning it off at the team, or after
  unlinking, the profile's own choices are all that counts.
- **Why Trina still asks once:** Chrome's install dialog is consent to the extension, not to an AI using every
  signed-in site or reading the history on the person's behalf; that yes belongs to the person, once, in words they
  read.
- **Why Connect stays where there is no desktop app:** with the app a profile links itself after install
  (20261205-chrome-install-connects-itself), now with no Chrome prompt. Without it nothing on the computer can vouch that
  a new profile belongs to the same person: Chrome gives profiles no shared storage or messaging, and the first linked
  profile cannot hand its link over without such a channel. Linking without the person's own Connect on the team page
  would let any program or page that starts the flow tie a profile (and its `debugger`) to an account.
- **Trade-offs:** history still needs Chrome's OK once in each profile (not at install, so the update stays quiet). A
  profile linked in the profile itself is no longer named after its Google account. The one-question card has no "this
  site only, always" answer (Allow once holds for the chat; narrow it in Settings). A person who switches the
  extension's Site access to "On click" withholds the team address at Connect; they turn it back on.
- **Tests:** `tests/unit/chrome-ext-ids.test.ts` (manifest; the only permission request is the history's),
  `chrome-ext-connect.test.ts`, `chrome-ext-history-consent.test.ts` (`sites`), `chrome-ext-local-rules.test.ts`
  (consent), `chrome-all-profiles.test.ts` (`everything`, `consent`), `chrome-qa-run3.test.ts` (`sites`),
  `remote-mcp-browser.test.ts` (MCP uses the kept yes), `web-allow-all.test.ts` (address card),
  `web/test/unit/chrome-link.test.tsx`, `design-contrast.test.ts`; e2e `tests/e2e/chrome-connect-team.test.ts`,
  `chrome-history.test.ts`, `chrome-extension.test.ts`.
- **Migration:** 493_b_chrome_everything (additive, reader 1).
- **Version impact:** extension minor, 0.17.1 → 0.18.0 (Connect without Chrome's prompt, the one question, new optional
  protocol fields; no new install line); server minor (a new card answer, search field and frame).
