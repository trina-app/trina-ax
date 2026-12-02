# Phone: a link to a team's room, chat or file opens the app, not the browser

- Date (UTC): 2026-12-02 21:28
- Branch: `fix/phone-page-app-links`
- Status: done
- Where: shared/, mobile/, server (the files it serves come from shared/). Why: gap QA 2026-12-02 P2-1 (see
  docs/REPOSITORY-RULES.md)
- Version impact: minor (links to a team's pages now open the phone app; new store build of the phone app)

## Goal

On a phone with the app signed in to the team, a link someone sent (a room or a message in it, an AI chat, a file link,
a file or folder in Files, a project) opened Chrome and its sign-in page. The app declared only `/invite/` and
`/join` (mobile/app.config.ts) and the team servers' AASA file listed only those two.

## Scope

In:
- One list of the team's pages that open the app (`APP_PAGE_LINKS` in shared/src/team-link.ts, byte-identical copy in
  mobile/src/team-link.ts): `/c/`, `/rooms/`, `/f/`, `/projects/`, `/files`, `/files/view`, the pages the web app's
  named links point at (docs/decisions/20261118-named-app-links.md).
- Android intent filters (mobile/app.config.ts) and the iOS applinks components (shared/src/app-links.ts, served by
  every team server) are made from that list, so the app never claims a link it does not open.
- `readAppLink`: a universal link to one of those pages on a hosted team gives that page as its first page.
- mobile/App.tsx: a page link of the team the phone is in opens there at once (as a tapped notification does, by the
  page's router); another team's page link opens in the browser's in-app tab as before (the phone never leaves its team
  for a link); with no team yet, screen ④ offers to connect and opens that page. A link that started the app waits
  until the saved team is read.

Out:
- The scheme link (`trina-ax://open?url=…`) keeps opening the team's start for pages (the desktop has its own reader).
- Self-hosted teams: unchanged (the app declares only the hosted domain).
- **Deploy step, not in this PR:** the trina.app root Cloudflare Worker `trina-app-root-wellknown` serves a copy of the
  AASA file for the wildcard `*.trina.app`; it must be uploaded again with the new components after this merges. Then a
  store build of the phone app (Android filters, iOS entitlements unchanged).

## Steps

1. Plan (this file).
2. APP_PAGE_LINKS, appPagePath, isPageEntry, readAppLink (both copies).
3. app-links.ts components, app.config.ts filters.
4. App.tsx: open same-team page links, ④ for another team, wait for the saved team.
5. Tests: team-link table (both copies), app-links (iOS file and Android filters are one list).
6. Decision file, changes note.

## Decisions

docs/decisions/20261202-phone-page-app-links.md (new).

## Risks

- Android verifies app links per host against assetlinks.json (unchanged); a host that fails verification shows the
  chooser as before.
- A crafted link only opens a same-origin path of a hosted team (`//` paths refused, letter case as the routes).

## Tests

`bun run typecheck`, `npm --prefix mobile run typecheck`, `bun run check:prepush`, tests/unit/team-link, app-links,
mobile-push, brand-light-icons.

## Result

Built as planned. The independent review found one must-fix: a page link of another team sent through ④ could only
offer to switch teams (signing the phone out of its own). It now opens in the browser's in-app tab when the phone is in
a team; ④ stays for a phone with no team. Also from the review: an https link the system hands over that the app does
not open goes to the browser, and an invite that comes after a waiting page link wins.
Not verified on a device yet: it needs a store/feed build of the phone app and the trina.app root Worker re-upload.
