# A page right after joining: "You're in Acme, Sam!" with Download the app

- Date (UTC): 2026-12-31 07:28
- Branch: `feat/after-join-page` (on `feat/open-app-one-press`, PR 1587: it uses its `useOpenApp`)
- Status: review
- Where: web (one page, the join pages' landing, Home's card), server (where Google's sign-up returns). Why: this is the
  team's own web page (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a new page after joining; nothing removed)

## Goal

After joining in the browser a member lands on Home, where the way to the app is one line in a card. After this they see
one page first: they are in, and one button gets the app. Home stays one press away.

## Scope

In: `/joined` for a member who just joined (invite link, team link, Google), on a computer and on a phone; Home's card with
Download as its main button.
Out: guests, the join form, the app's own first screen ("Sign in", PR of feat/app-sign-in), setup of a new team.

## Steps

1. `/joined` (`web/src/pages/Joined.tsx`) and the four ways into it.
2. Home's card: Download is the main button.
3. Six languages, tests, screenshots.

## Decisions

docs/decisions/20261231-after-join-page.md. The design is not confirmed yet, so it is one page and one landing address: taking it
out is one route and three `/joined`.

## Risks

- One more page before Home. "Continue in the browser" is always there, and a browser that cannot offer an app never sees it.

## Tests

`bun run typecheck`, `check:i18n`, web unit tests, tests/unit/a-google-signup.test.ts, web e2e `joined.spec.ts` and
`invite-browser-first.spec.ts`.

## Result

Built as planned. The page shows for the invite link, the team link and Google's sign-up; guests and places with no app to
offer go Home as before. Four older e2e specs that joined and expected Home now press "Continue in the browser" first.
