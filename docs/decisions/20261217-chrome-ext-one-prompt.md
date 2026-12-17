# Chrome asks once, at install, in each profile; Trina asks once, for sites and history in every profile

- Date: 2026-12-17
- Status: accepted
- Supersedes: "Rule, the permission" and "Why not ask at install" of [20261129-browser-history-search](20261129-browser-history-search.md);
  "Rule, profiles without Chrome's permission" of [20261215-history-one-ask-all-profiles](20261215-history-one-ask-all-profiles.md);
  the optional host permission and the give-back of [20261201-extension-team-address](20261201-extension-team-address.md);
  the site card's buttons of [20261129-chrome-profile-allow-all](20261129-chrome-profile-allow-all.md) and
  [20261130-browser-all-profiles](20261130-browser-all-profiles.md) where the card offers all sites (Trina's own AI only)
- Branch: fix/chrome-ext-one-prompt (the owner, 2026-12-17: "프로필이 여러개라 그런가? 너무 허용해줘야할게 많아. aside에서는
  한번 해주면 끝이었는데. 그리고 히스토리 보는것도 프로필마다 해줘야하고." and "한번이라도 모든 프로필에서 모든 사이트 허용 /
  모든 프로필에서 모든 히스토리 허용 … 버튼도 너무 많아질거 같기도 하네"; plan
  [20261217-1133-chrome-ext-one-prompt](../AGENTS/plan/20261217-1133-chrome-ext-one-prompt.md))

- **Ask:** a person with several Chrome profiles answered Chrome again after install in every profile (the team
  address and the email at Connect, the history at the first search) and Trina's own windows and cards on top. Aside
  asks once at install and is done.
- **Measured (0.17.1, Chrome for Testing 156, throwaway profiles; native prompts counted from the code):** with the
  desktop app on the computer, first profile: Chrome's install dialog (4 lines), the "Connected" tab, Trina's site card
  (4 buttons and a link) for each new site until an "all sites" answer, Trina's history window, then Chrome's history
  prompt. Each further profile: the install dialog again, and for history Trina's "Chrome needs your OK in this profile
  too" window and Chrome's history prompt again; a per-profile "all sites" answer asked again too. Without the app,
  also Chrome's prompt at Connect (team address and "Know your email address") in each profile. These are the "about
  4" the owner saw per added profile: install dialog, Connect prompt (or the welcome tab), Trina's Chrome-only history
  window, Chrome's history prompt; and the site card's four buttons.
- **Rule, Chrome:** every permission is required: `history`, `sessions`, `identity.email` join the permissions and
  `https://*/*`, `http://localhost/*`, `http://127.0.0.1/*` are `host_permissions` (a team can live at any https
  address). Nothing is optional and the extension never calls `chrome.permissions.request` or `remove` (a unit test
  checks). Chrome asks once per profile, in its install dialog (6 lines: the 4 before, plus "Read and change your
  browsing history on all your signed-in devices" and "Know your email address"; the hosts add none, `debugger`
  already shows "all websites"), and never again. Connect asks Chrome nothing; the history window has no Chrome step and
  its Chrome-only mode is gone.
- **Rule, Trina's one question:** for Trina's own AI, the first time it needs either, ONE question covers every site
  in all the person's profiles, now and later, and the browsing history of those where history search is on (a profile
  turned off in Settings stays off): the chat's site card shows Allow once / Always allow / Don't allow (card field
  `everything`, decision `everything`) with one line saying what Always allow covers; the address card of a call in a
  profile (rare: a plain address the site card does not take) shows the same three, Open / Always allow / Don't open;
  or, when history comes first, the history window says sites and history (search field `sites`, only to an extension
  that says `history-sites`) with Don't allow / Always allow. Either Always allow keeps both rows
  (`user_chrome_all_profiles`, `user_chrome_history_yes`), audited. A profile added later asks nothing. Offered only
  where all sites could be offered before (the team's Always allow and Allow all websites switches, not confidential,
  not a scheduled run, a profile not limited to its list); else the old card and the history-only window. Banking,
  payment and crypto sites still get their own card. Settings › AI browser turns each off as before.
- **Why Trina still asks once:** Chrome's install dialog is consent to the extension, not to the team's AI reading a
  person's history or using every signed-in site on their behalf; that yes belongs to the person, once, in words they
  read. Holding `history` reads nothing until then; a team link's own yes never comes from Chrome's permission any more
  (0.17's migration that counted it is gone: every profile holds it now).
- **Why Connect stays where there is no desktop app:** with the desktop app on the computer a profile already links
  itself after install (20261205-chrome-install-connects-itself), now with no Chrome prompt either. Without it, nothing
  on the computer can vouch that a new profile belongs to the same person: Chrome gives profiles no shared storage or
  messaging, and the first linked profile cannot hand its link over without such a channel. Linking without the
  person's own Connect on the team page would let any program or page that starts the flow tie a profile (and its
  `debugger`) to an account. Left as is.
- **Trade-offs:** (1) Update: Chrome turns 0.18.0 off in every profile whose granted permissions do not already cover
  the two new lines, until the person presses Accept permissions (a profile that allowed history and the email at run
  time keeps running). (2) The install dialog grows from 4 to 6 lines. (3) The store reviews the new required
  permissions again (justifications: `chrome-extension/store/privacy-practices.md`, `history-permission.md`). (4) The
  one-question card has no "this site only, always" answer: Allow once holds for the chat; a person who wants less
  narrows it in Settings. (5) A person who switches the extension's Site access to "On click" in Chrome withholds the
  team address at Connect; they turn it back on.
- **Left out:** the person's MCP apps and the AI apps on the computer (standalone) keep their per-profile asks; the
  desktop app's own browser.
- **Tests:** `tests/unit/chrome-ext-ids.test.ts` (manifest, no runtime request), `chrome-ext-connect.test.ts`,
  `chrome-ext-history-consent.test.ts`, `chrome-ext-popup-status.test.ts`, `chrome-all-profiles.test.ts`
  (`everything`), `chrome-qa-run3.test.ts` (`sites`), `web/test/unit/chrome-link.test.tsx`; e2e
  `tests/e2e/chrome-connect-team.test.ts`, `chrome-history.test.ts`, `chrome-extension.test.ts` with the build as shipped.
- **Version impact:** extension minor, 0.17.1 → 0.18.0 (new required permissions; new optional protocol fields that
  older servers and extensions ignore); server minor (a new card answer and search field).
