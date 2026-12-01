# The extension never takes an arbitrary site as the team

- Date: 2026-12-01
- Status: accepted
- Supersedes: "a sign-in gate in front of a team, a redirect, 401 or 403, counts as a team" in
  [20261130-browser-qa-run2](20261130-browser-qa-run2.md)
- Branch: fix/extension-team-address (the owner, store extension 0.9.3: Connect on a non-team tab opened
  `<site>/connect-chrome`, Google's 404, while the popup said to finish in the new tab)

- **Ask:** Connect must never open a tab on a site that is not a team, and a person with no team in front of them gets
  a clear way to type their team address.
- **Root cause:** the popup offered the page in front as the team ("Connect to <site>") for any https page, and the
  check before the tab (`probeTeam`) took any redirect, 401 or 403 as "a team behind a sign-in gate". Most sites redirect
  an unknown path (naver.com → www.naver.com, mail.google.com → www.google.com; measured in Chromium with the 0.9.3
  build), so the tab opened on their 404.
- **Rule:** only a 200 JSON health answer (`ok` boolean, `time` string, shared/src/api/system.ts Health) is a team.
  A redirect, 401, 403 or any other answer is "That address is not a team"; 502, 503, 504 and no answer are "Nothing
  answered". When the address answered as something other than a team, the permission Chrome gave for that Connect is
  given back (`permissions.remove`): only when that Connect asked for it (not allowed before) and it is not the linked
  team's name; a team that did not answer keeps it (review). The popup offers the page in front only when it answered as a team (the server answers
  GET /api/health cross-origin to the extension's own ids, so the popup can ask before Chrome allows the address);
  else it shows "Team address" with the example `yourteam.trina.app` and one line that the desktop app connects a
  browser from Settings › Browser with no typing. The ways to connect are one list in the popup (`teamChoice`), so a way
  that needs no team can go first.
- **Why not keep the sign-in gate:** a redirect cannot be told from an ordinary website's redirect without following it,
  and following it with no cookies ends on a sign-in page either way. A team behind a sign-in proxy that also guards
  `/api/health` connects from the desktop app (app-led linking).
- **Left out:** a popup-started zero-click link through the desktop app (a new native request and a desktop release).
  Older servers do not answer the popup's check cross-origin: their page in front is not offered; the typed address
  still works (checked after Chrome allows it).
- **Tests:** `tests/unit/chrome-ext-connect.test.ts` (redirect, 401, 403, 404, HTML 200 are not a team; no tab; the
  address given back; the linked team kept), `tests/unit/chrome-link.test.ts` (health CORS to our ids only),
  `tests/e2e/chrome-connect-team.test.ts` (the real extension: a non-team tab shows the field and opens nothing; the
  team's tab is offered and opens the team's Connect page).
- **Version impact:** patch (extension 0.9.7).
