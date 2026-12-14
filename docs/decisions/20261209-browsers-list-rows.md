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
  - **List → detail**, like Chrome's Site settings and macOS System Settings (owner, after three walks: a control in
    each row, a "⋯" menu and an accordion all read oddly). The list: one row per profile, the whole row one button with
    no control in it: a dot for its state (filled: Connected; a ring: Not connected; its words for screen readers), the
    name (the profile part of the label, "Personal" of "Personal (ann@x.com)"), the account and browser small and muted
    under it (the account only when the name is not it; when it was last used, when not connected), its setting in
    muted words on the right ("Ask for each site · 2 allowed", "Allow all sites", "Allow all sites (all profiles)",
    "Only listed sites · 1 site", "No listed sites · all blocked" in the warning colour, or "Not connected"), and one
    "›". English counts take ICU plural forms (`{n, plural, one {# site} other {# sites}}`, web/test/unit/i18n.test.ts).
  - A row opens the profile's **page in place of the list**, inside the same Settings pane: "‹ Connected browsers"
    back, the name with Rename, its state · account · browser, what to do when it is not connected, the site choice
    with its line, the sites with Add site, "Search browsing history" as a labeled switch with its line, and Disconnect
    at the bottom as quiet destructive words. The focus moves to the name on open and back to the row on return (to
    the list's title after a Disconnect). Escape is not a way back: the Settings dialog owns it.
  - While "any profile" is on, a profile's "all" reads "Allow all sites (all profiles)". It is **not** locked: narrowing
    one profile to its list stays possible, as [20261130-browser-all-profiles](20261130-browser-all-profiles.md)
    decided. A note above the rows says so.
  - In a narrow column (container query, below 36rem) a row's setting goes under the name. Phones do not show this
    section at all (computers only, `chromeLinkHere`).
  - Disconnect still asks nothing (Connect again is one click in that profile); it is now on the profile's page.
- **Left out:** the Chrome profile's own display name (Chrome's profile menu shows e.g. a Google given name, while the
  desktop app reads Local State `name`, which for a managed account can be its domain). Storing it apart from the label
  needs desktop, server and extension work; a follow-up.
- **Tests:** `web/test/unit/chrome-link.test.tsx` (name split, explanations once, the row's words for every mode, list →
  detail with the focus, "all profiles" label), `web/test/e2e/chrome-link.spec.ts` (rows in every state, Enter and Space,
  focus on open and back, History saves, Disconnect back to the list, axe on the list and the page).
- **Version impact:** patch (a layout change of one Settings section; no new setting, no API change).
