# "Sign in" on the desktop app's first screen, with the team known from the installer

- Date: 2026-12-31
- Status: accepted
- Supersedes: none. Changes one point of [20261230-app-join-first](20261230-app-join-first.md): on the first screen "Sign in"
  comes before "Join with an invite link" and has the outline.
- Branch: feat/app-sign-in (plan [20261231-0658-app-sign-in](../AGENTS/plan/20261231-0658-app-sign-in.md))

- **Ask:** a member who joined in the browser and then opens the new app has to find the invite link or the team address
  again. They should press "Sign in" and be in, like Slack; the team name typed at most once.
- **Rule, the team:** the team's own pages add their host name to the download link (`?team=acme.trina.app`). The website
  names the downloaded file `Trina-AX-…--acme.trina.app.dmg` / `.exe`; the bytes are the same for every team, so the
  signature is too. The app reads the name of its mounted disk image (Mac) or the name the installer wrote next to the app
  (Windows), and keeps it. Two images of two teams, a port, an IP address or a single name: no team.
- **Rule, not known** (ejected image, Linux, an older download): the browser opens `<website>/connect`, which asks for the
  team's name, with the one from the download in that browser filled in, and tells the app.
- **Rule, the sign-in:** the app checks the team as it checks a typed address, then the system browser opens
  `<team>/connect-app`: who and which team, one "Continue". The app gets a one-time code on 127.0.0.1 and goes straight in.
  A team server older than this (no `appConnect` in GET /api/health) opens its own sign-in page in the app.
- **Where the row is:** first run only. Not with saved teams, and not in the Mac App Store build, whose first screen stays
  the box for a link or an address (it has no installer to read).
- **Safety:**
  - The name is a suggestion, never proof: anyone can rename a file or write a `?team=` link. The address is on the first
    screen before the press and on the browser's page; one the hosted service does not run is asked about first.
  - It carries only a host name: no invite, code or person.
  - The code goes through a loopback address, which other programs on the computer can reach, so it is bound to the app that
    asked (PKCE S256): made with the app's challenge, spent only with its secret. A try without it spends the code for
    nobody. `state` ties the answer to the request; the listener takes one answer, from a page load at its own address.
  - The answer names the team whose page made the code, and the app takes it only from the team it asked. Without this
    another server could send the browser on to the person's own team and have that team's code opened on its own page.
    So a team whose `/connect-app` redirects to another host cannot be signed in to this way.
  - `/connect` fills in the remembered team and never sends it by itself: any link can set it.
  - What stays: someone talked into pressing Continue and then sending the address of the next page gives their sign-in away
    (the page warns), and a program already on the computer can ask for a sign-in too (one press is still needed).
  - Nothing is signed in without a press on `/connect-app`; that page sends the code only to 127.0.0.1.
- **Left out:** phones, an installer per team (a build and a signature each), typing the team in the app (the first screen's
  invite box still takes a link or an address).
- **Tests:** tests/unit/a-app-signin.test.ts, tests/unit/e-desktop-team-signin.test.ts, web/test/unit/open-app.test.ts,
  web/test/e2e/connect-app.spec.ts, desktop/e2e/team-signin.spec.ts. The Windows installer's name:
  scripts/ci/windows-install-check.ps1; the browser's part on Windows needs one try on a PC.
- **Version impact:** minor (a new way to sign in, an additive migration, nothing removed).
