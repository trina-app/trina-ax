# On a computer, an invited member joins in the browser first; the app comes after

- Date: 2026-12-30
- Status: accepted
- Supersedes: [20261125-invite-open-app-first](20261125-invite-open-app-first.md)
- Branch: feat/invite-browser-first
- Plan: [docs/AGENTS/plan/20261230-0951-invite-browser-first.md](../AGENTS/plan/20261230-0951-invite-browser-first.md)

- **Ask:** invited members got lost between the invite link and the desktop app. The page led with Open the app. Someone
  without the app downloaded it and opened it from Applications or the Start menu, and that new app knew nothing about
  the invite. They had to find the mail again, or paste the link.
- **Rule:** in a computer's web browser, a member invite and the team link show the join form at once. Under it, quietly:
  "Already joined? Sign in" and "Already have the app? Open in the app" (the same link as before).
- **No try by itself:** the page never opens the app on its own. Only a press does, so the Safari and Firefox handling,
  the "tried" line and the remembered browser choice (`mycel.joinInBrowser`) are gone.
- **The app comes after joining:** the "My setup" card on Home of a member or an admin has a line over its rows, "Get the
  app on this computer", with Download the app and Open app. Open app is `/open-app`, which opens the app already signed
  in with a one-time code, so nobody pastes a link or signs in twice. It replaces the card's last optional row for them.
  It is not a counted row: a browser cannot tell whether the app is installed.
- **The owner's card** keeps its optional row: a new owner was offered the app right after making the team.
- **Unchanged:** guests (the form, no app offer), phones (get the app first), the pages inside our apps, a page at this
  computer's own address ([20261128-loopback-no-open-in-app](20261128-loopback-no-open-in-app.md)), and what the link carries.
- Tests: web/test/e2e/invite-browser-first.spec.ts, web/test/unit/open-app.test.ts.
- Version impact: minor (the default flow of the join pages changes; no API or data change).
