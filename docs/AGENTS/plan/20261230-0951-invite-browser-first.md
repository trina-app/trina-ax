# An invited member joins in the browser first; the app comes after

- Date (UTC): 2026-12-30 09:51
- Branch: `feat/invite-browser-first`
- Status: done
- Where: `web/src`. Why: the join pages and the "My setup" card are the web app's (see docs/REPOSITORY-RULES.md)
- Version impact: minor, the default flow of the join pages changes; no API or data change

## Goal

On a computer, a member invite and the team link lead with "Open the app". Someone without the app downloads it, opens
it from Applications or the Start menu, and the new app knows nothing about the invite, so they are stuck. Joining in
the browser first has no such gap: the account exists, and `/open-app` then opens the app already signed in.

## Scope

In: a computer's join pages show the form at once, with a quiet "Already have the app? Open in the app" under it; no
automatic try of the app; the member's "My setup" card has a line at its top with Download the app and Open app.
Out: phones, guests, the pages inside our apps, `/open-app` itself, the desktop app's first screen (another PR), and
the used-link message.

## Steps

1. `pages/Auth.tsx`: remove `AppFirst`; `lib/join-open-app.ts` goes, its download link moves to `lib/open-app.ts`.
2. `MemberWelcome.tsx`: the app line for a member or an admin in a computer's browser, in place of the last optional row.
3. Words in the six languages.
4. Tests, a decision file, a changelog note.

## Decisions

`docs/decisions/20261230-invite-browser-first.md`, which replaces
[20261125-invite-open-app-first](../../decisions/20261125-invite-open-app-first.md).

## Risks

A member who has the app already needs one more look to find "Open in the app". The Nov 25 choice was the owner's, so
the owner should agree before this is merged. No migration, permission or server change.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, the web unit tests, and the web e2e specs for the join
pages, the card and `/open-app`.

## Result

Built as planned. The web unit tests, the typecheck, the i18n and docs checks and the web e2e specs for the join pages,
the card, `/open-app`, the first run and guests pass. Not tried: a real install from the download page, and Windows.
