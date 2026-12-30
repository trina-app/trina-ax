# The app's first screen leads with "Join with an invite link"

- Date: 2026-12-30
- Status: accepted
- Supersedes: none. Changes one point of [20261126-desktop-create-team](20261126-desktop-create-team.md): on the first
  screen "Create a team for free" is no longer the primary row.
- Branch: feat/app-join-first (plan [20261230-0934-app-join-first](../AGENTS/plan/20261230-0934-app-join-first.md))

- **Ask:** invited members said they were confused. A member who installs the app and opens it from Applications or the
  Start menu, not with the invite page's "Open the app", sees nothing about the invite: the app was never given it. The
  screen then led with "Create a team for free", which makes a new team instead of joining theirs.
- **Rule:** with no team saved, the rows are "Join with an invite link" (outlined, the accent tile, "Paste the link your
  team sent you"), "Create a team for free" (with its short line), "Just look around first". The keyboard starts on the
  first row.
- **With saved teams nothing changes:** Create is first and Join second. Those people are in a team already.
- **Cost:** someone who came to make a team sees it second, on the same screen.
- **Left out:** the invite page's own words and a copy-link button, the used-link message, and whether the invite page
  leads with the app ([20261125-invite-open-app-first](20261125-invite-open-app-first.md), unchanged).
- **Tests:** tests/unit/e-desktop-team-list-open.test.ts, desktop/e2e/create-team.spec.ts.
- **Version impact:** minor (a visible change of the first screen, nothing removed).
