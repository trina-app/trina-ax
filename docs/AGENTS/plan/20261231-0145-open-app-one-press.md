# Open app on the member's card opens the app at once

- Date (UTC): 2026-12-31 01:45
- Branch: `feat/open-app-one-press`
- Status: done
- Where: `web/src`. Why: the card and `/open-app` are the web app's (see docs/REPOSITORY-RULES.md)
- Version impact: patch, one press less on an existing button; no API or data change

## Goal

A member who presses Open app on Home's card lands on `/open-app` and presses a second button that says the same thing.
The first press should open the app.

## Scope

In: the card's app line for members and admins. Out: `/open-app` itself (after making a team, and from the files lines
and the owner's row), the app's own question before it connects, and its "Signed in as" page.

## Steps

1. The button's work in `pages/OpenApp.tsx` (make a code, open the link) becomes a hook, `lib/useOpenApp.ts`.
2. The card's Open app uses it. After the press its line says what to do if nothing opened, as `/open-app` does.
3. Tests, a decision file, a changelog note.

## Decisions

`docs/decisions/20261231-open-app-one-press.md`

## Risks

The page's one real job, saying what to do without the app, moves into the card. Security is unchanged: same endpoint,
same code, and the app still asks.

## Tests

`bun run typecheck`, `check:i18n`, `check:docs`, web unit tests, web e2e for the card and `/open-app`.

## Result

Built as planned. Typecheck, i18n and docs checks, web unit tests and the listed e2e specs pass.
