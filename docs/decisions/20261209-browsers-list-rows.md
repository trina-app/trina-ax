# Settings › AI browser: one compact row per linked browser profile

- Date: 2026-12-09
- Status: accepted
- Supersedes: none. Amends the row layout of [20261129-browser-settings](20261129-browser-settings.md) and the place of
  the switch in [20261130-browser-all-profiles](20261130-browser-all-profiles.md)
- Branch: feat/browsers-list-rows (the owner, 12-09: "review the UI, and if it holds up, do it")

- **Ask:** the owner has about ten linked Chrome profiles. Each one was a tall card that repeated the same two
  descriptions, showed the name twice ("lab.example.edu (mina@lab.example.edu)"), had a big "Disconnect" button,
  and did not show how "Don't ask for sites in any profile" relates to each profile's choice. Two profiles filled a
  screen.
- **Rule:**
  - "Connected browsers" has its explanations once, above the rows, and the "any profile" switch beside its title.
  - One row per profile: a dot for its state (filled: Connected, its word for screen readers and on hover; a ring and
    the words when Not connected, with the one thing to do under the row), the name (the profile part of the label,
    "Personal" of "Personal (ann@x.com)"), the account and browser small and muted (the account only when the name is
    not it), the site choice and a More button. Nothing else on the closed row (owner, after the first walk: History
    search is not important enough for every row).
  - More opens the rest **under the row** (a disclosure, `aria-expanded`), not a floating menu: the choice's one line,
    the sites with Add site, "Search browsing history" as a labeled switch with its line, Rename, and Disconnect as a
    quiet destructive button. A menu cannot hold the site field and its chips, and a list hidden in a menu is worse
    than today.
  - One row is open at a time, none at first (owner, after the walk: two open rows read oddly). An "Only listed
    sites" row does not open by itself; its closed line says how many sites it allows ("1 site only"), and with none
    "No sites yet · all blocked" in the warning colour.
  - While "any profile" is on, a row's "all" reads "Allow all sites (all profiles)". It is **not** locked: narrowing one
    profile to its list stays possible, as [20261130-browser-all-profiles](20261130-browser-all-profiles.md) decided.
    A note above the rows says so.
  - In a narrow column (container query, below 42rem) the choice and the switch go to a second line under the name.
    Phones do not show this section at all (computers only, `chromeLinkHere`).
  - Disconnect still asks nothing (Connect again is one click in that profile); it is now one click further away.
- **Left out:** the Chrome profile's own display name (Chrome's profile menu shows e.g. a Google given name, while the
  desktop app reads Local State `name`, which for a managed account can be its domain). Storing it apart from the label
  needs desktop, server and extension work; a follow-up.
- **Tests:** `web/test/unit/chrome-link.test.tsx` (name split, explanations once, More, "all profiles" label, listed
  opens), `web/test/e2e/chrome-link.spec.ts` (four rows in different states, More by keyboard, History saves, axe).
- **Version impact:** patch (a layout change of one Settings section; no new setting, no API change).
