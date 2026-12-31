# Right after joining: one page with Download the app, then Home

- Date: 2026-12-31
- Status: accepted
- Supersedes: none. Changes one point of [20261230-invite-browser-first](20261230-invite-browser-first.md): after joining, a
  member sees this page before Home.
- Branch: feat/after-join-page (plan [20261231-0727-after-join-page](../AGENTS/plan/20261231-0727-after-join-page.md))

- **Ask:** members who joined did not find the app: Home shows it as one line in a card among other things.
- **Rule, a computer's browser:** a member who joined (invite link, team link or Google) lands on `/joined`: "You're in {team},
  {name}!", one main button "Download the app" (a new tab), and two small links, "Already installed? Open app" (the app
  opens signed in) and "Continue in the browser" (Home).
- **Rule, a phone's browser:** the same page with the phone app's store as the button, and the team's address for their
  computer.
- **No page:** guests, inside our apps, a team at this computer's own address, a build without downloads. Those go Home.
- **Home's card:** Download the app is its main button now; the rest of the card is as it was.
- **Left out:** showing it again later (the card on Home does that), and remembering that someone skipped it.
- **Easy to undo:** the design is a first version. Without it, the three landings go back to `/` and the route goes.
- **Tests:** web/test/e2e/joined.spec.ts, web/test/e2e/invite-browser-first.spec.ts, tests/unit/a-google-signup.test.ts.
- **Version impact:** minor (a new page after joining, nothing removed).
