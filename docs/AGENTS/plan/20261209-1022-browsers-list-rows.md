# Settings › AI browser: one compact row per linked browser profile

- Date (UTC): 2026-12-09 10:22
- Branch: `feat/browsers-list-rows`
- Status: done
- Where: web/src/components/settings/ChromeLink.tsx (+ i18n, tests). Why: the screen is the web client's (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch (a layout change of one Settings section; no new setting, no API change)

## Goal

The owner has about ten linked Chrome profiles. Today each one is a tall card that repeats the same two descriptions,
shows a doubled name ("lab.example.edu (mina@lab.example.edu)"), a big Disconnect button, and does not show how the
"Don't ask for sites in any profile" switch relates to each profile's site choice. Two profiles fill a screen.

## Scope

In:
- "Connected browsers" header with the explanations once, the "any profile" switch beside it.
- One row per profile: status dot, the name (the profile part of the label, the account apart and muted when it
  differs), the site choice, and a disclosure button that opens the rest inline: the mode's one-line hint, the site
  list with Add site, the history search switch with its line, Rename and Disconnect (owner, after the first walk: the
  history switch is not on the closed row).
- While the "any profile" switch is on, the row's choice reads "All sites (all profiles)" (narrowing to listed sites
  stays possible, as today).
- Rows wrap to two lines in a narrow column (container query).
- Unit and e2e tests updated for the new disclosure.

Out:
- Storing the Chrome profile's own display name (the one in Chrome's profile menu, e.g. a GAIA given name) apart from
  the label: server + desktop + extension plumbing, a follow-up.

## Steps

1. Review the target against ui-polish / impeccable and the house rules; adjust where it would be worse than today.
2. Rewrite `LinkRow` and the section header in `ChromeLink.tsx`; new i18n keys in all six languages.
3. Update `web/test/unit/chrome-link.test.tsx` and `web/test/e2e/chrome-link.spec.ts`.
4. Walk the real app on the mock server with 3+ links in different states: 1440 and 390, dark and light, ko and en.
5. `changes/browsers-list-rows.md`, decision file.

## Decisions

`docs/decisions/20261209-browsers-list-rows.md`. Amends the row layout of
[20261129-browser-settings](../../decisions/20261129-browser-settings.md) and
[20261130-browser-all-profiles](../../decisions/20261130-browser-all-profiles.md) (the switch's place and how a row shows it).

## Risks

No server, permission or migration change. Six languages need the new keys. Disconnect moves behind the disclosure: it
must stay keyboard- and screen-reader reachable with its profile's name.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`,
`bun test web/test/unit/chrome-link.test.tsx`, `bunx playwright test chrome-link chrome-connect-all a11y` in `web/`.

## Result

Built as planned, with three changes after the review against the house rules:
- More opens the rest **under the row** (a disclosure) instead of a floating "⋯" menu: the site list has a text field
  and chips, which do not belong in a menu. One row open at a time; an "Only listed sites" row says on its closed line how many sites (none: all blocked).
- While "any profile" is on, the row's choice reads "Allow all sites (all profiles)" but is **not locked**: narrowing one
  profile to its list is a decided feature (20261130-browser-all-profiles).
- Connected is a filled dot (its word for screen readers and on hover); Not connected keeps its words, so the state is
  not colour alone.

Phones (under 768 px) do not show this section at all (`chromeLinkHere`); the two-line wrap is for narrow windows
(container query) and was checked at 820 px. Follow-up: store the Chrome profile's own display name apart from the label.
