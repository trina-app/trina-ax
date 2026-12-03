# A link to a team's room, chat or file opens the phone app

- Date: 2026-12-02
- Status: accepted
- Supersedes: none (extends docs/DECISIONS.md "First run, phase 2": the app opened only invite and team links)
- Branch: fix/phone-page-app-links (gap QA 2026-12-02, P2-1)

- **Ask:** on a phone signed in to the team, a room link someone sent opened Chrome and its sign-in page.
- **Rule:** the team's pages people send each other open in the phone app: a chat (`/c/…`), a room or a message in it
  (`/rooms/…`), a file link (`/f/…`), a project (`/projects/…`), a folder or a file in Files (`/files`, `/files/view`).
  One list, `APP_PAGE_LINKS` in `shared/src/team-link.ts` (its byte-identical copy in `mobile/src/team-link.ts`), makes
  both the Android intent filters (`mobile/app.config.ts`) and the iOS applinks components every team server serves
  (`shared/src/app-links.ts`), so the app never claims a link it does not open. Other pages (settings, admin) stay in
  the browser.
  - The team the phone is in: the page opens there at once, by the page's router, as a tapped notification does.
  - Another team, while the phone is in a team: the browser's in-app tab, as before (the phone never leaves its team
    for a link; ④ could only offer to switch).
  - No team yet: screen ④ offers to connect, as for an invite, and the team opens at the page.
  - A link that started the app waits until the saved team is read, then one of the above. An https link the system
    handed over that is none of these pages (a crafted path its filters matched) opens in the browser, never nothing.
- **Why:** these are the links the web app names as chips (docs/decisions/20261118-named-app-links.md) and that
  notifications and messages carry; a phone with the app should open them where the person is signed in.
- **Left out:** the scheme link (`<scheme>://open?url=…`) still opens the team's start for a page; self-hosted teams
  (the app declares only the hosted domain).
- **Deploy:** the trina.app root Worker serves a copy of the AASA file for `*.trina.app`; it is uploaded again from
  `appleAppSiteAssociation()` after this merges, then a store build of the phone app.
- **Tests:** `tests/unit/team-link.test.ts` (page links, both copies), `tests/unit/app-links.test.ts` (the iOS file and
  the Android filters are one list).
- **Version impact:** minor.
