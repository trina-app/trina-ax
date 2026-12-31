# Open app on the member's card opens the app at the first press

- Date: 2026-12-31
- Status: accepted
- Supersedes: none. Amends [20261230-invite-browser-first](20261230-invite-browser-first.md): the card's Open app no longer
  goes through `/open-app`
- Branch: feat/open-app-one-press

- **Ask:** after Open app on Home, `/open-app` asked for a second press ("Continue in the Mac app") that said the same thing.
- **Rule:** Open app on a member's or an admin's card makes the one-time code and opens the app itself, the same work as the
  page's button (web/src/lib/useOpenApp.ts). A browser does not tell whether an app opened, so after a press the line
  says "Didn't open? Install the app, then press the button again." Download the app is next to it.
- **What stays, on purpose:** the app's question before it connects, because any page or message can open such a link and
  only the person can say they meant it; and the app's "Signed in to (team) as (name)" page with "This isn't me", because
  a link from someone else would otherwise sign the app in as that person unnoticed.
- **`/open-app` stays** for a new owner after setup, the owner's row, and the files lines, where it says why the app helps.
- Tests: web/test/e2e/invite-browser-first.spec.ts.
- Version impact: patch (one press less; no API or data change).
