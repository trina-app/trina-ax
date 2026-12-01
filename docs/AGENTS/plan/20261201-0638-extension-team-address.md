# The extension never takes an arbitrary site as the team

- Date (UTC): 2026-12-01 06:38
- Branch: `fix/extension-team-address`
- Status: done
- Where: chrome-extension/ (popup, pairing), server/src/http/middleware.ts (CORS for /api/health). Why: the owner's
  Connect on a non-team tab opened `<that site>/connect-chrome`, a 404 page (store extension 0.9.3).
- Version impact: patch (a fix; the extension goes 0.9.7 → 0.9.8, the server answers one more CORS read)

## Goal

Pressing the Trina AX icon on any site (google.com, naver.com, mail.google.com) and Connect must never open a tab on
that site. Only an address that answers as a team (`/api/health` with the team's JSON) is used.

Root cause: (1) the popup offered the page in front as the team ("Connect to <site>") for any https page, without
checking it; (2) the check before the tab (`probeTeam`) counted any redirect, 401 or 403 as "a team behind a sign-in
gate", and many sites redirect `/api/health` (naver.com → www, mail.google.com → www.google.com): the tab opened on a
404. Measured in Chromium with the 0.9.3 build: google.com 404 (refused), naver.com and mail.google.com
`opaqueredirect` (taken as a team).

## Scope

In:
- `probeTeam` is strict: only a 200 JSON health answer (`ok` boolean, `time` string) is a team. A redirect, 401, 403
  or any other answer is "not a team"; 502/503/504 and no answer stay "did not answer".
- After a "not a team" answer the address Chrome just allowed for that Connect is given back (`permissions.remove`),
  unless it was allowed before or is the linked team's name.
- The popup offers the page in front only when it answers as a team (checked from the popup; the server now answers
  GET /api/health cross-origin to the extension's own ids). Otherwise it shows the "팀 주소" field with the example
  `yourteam.trina.app`, and one line that the desktop app connects a browser from its Settings › Browser.
- The not-linked screen is built from a list of choices so another first choice (a standalone mode) slots in above.

Out: a popup-started zero-click link through the desktop app (needs a new native request and a desktop release; the
app's own Settings › Browser › Connect stays the zero-click path). A team behind a sign-in proxy that redirects
`/api/health` can no longer connect from the popup; it connects from the desktop app.

## Steps

1. Plan (this commit).
2. pairing.ts strict probe + give back the permission; popup choices; messages in every language; server CORS.
3. Unit tests (chrome-ext-connect, middleware), real-extension e2e: google.com tab → no tab, field shown; team tab →
   connects. Extension version 0.9.8, `changes/` note, docs/CONNECTIONS.md line.

## Decisions

docs/decisions/20261201-extension-team-address.md (a redirect is not a team; reverses "a sign-in gate counts as a team").

## Risks

Older servers do not answer the popup's check: the page in front is then not offered, and the typed field still works
(checked after Chrome allows it). No migration.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/chrome-ext-*.test.ts, tests/e2e/chrome-connect-team.test.ts.

## Result

Built as planned in https://github.com/trina-app/trina-ax/pull/890. Root cause measured in Chromium with the 0.9.3
build (naver.com, mail.google.com `/api/health` → `opaqueredirect` → taken as a team). Review changes: the permission
is given back only on "not a team", only when that Connect asked for it, matched by host name; a slow team check no
longer swaps the field away once the person typed. The popup renders after at most 1.5 s and offers a team that
answers later. Also fixed the stale expectation in `tests/e2e/chrome-app-link.test.ts` (rows carry a `key` since
20261130-browser-qa-run2), so the app-led path's e2e passes again. Extension 0.9.8 (dev took 0.9.7; not submitted to the store).
