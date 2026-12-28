# The browser-ask and connector consent pages stand on their own

- Date (UTC): 2026-12-19 15:45
- Branch: `fix/standalone-ask-pages`
- Status: done
- Where: web/. Why: two single-decision pages opened by outside AI apps (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a layout fix of two existing pages (no API, no new feature)

## Goal

A real-Chrome QA walk opened `/browser-ask/<id>` (the tab an outside AI app opens to ask for a site,
docs/decisions/20261218-mcp-ask-tab.md) and saw the whole team app around it: sidebar, chat list. The page is one
decision, like an OAuth consent screen. The connector consent page `/connectors/authorize` has the same problem.
Both now show only the brand mark, the question, its buttons and the done state.

## Scope

In: move both routes out of `<Layout />` in web/src/App.tsx (still in the signed-in branch, so sign-in, the forced
password change and `NotForGuests` stay as they are); one small frame next to `AuthFrame` (pages/Auth.tsx) with the
brand mark and a centred card that scrolls on its own; a "Go to Home" link on the browser-ask page's end states;
rail.test DECIDED and lib/rail.ts follow.
Out: the Chrome extension side panel's placeholder ("Trina AX에게" while the web app says "트리나"): it is in
chrome-extension/ and would change the extension while 0.19.1 is in store review; reported, not changed.

## Steps

1. A `FocusFrame` in pages/Auth.tsx (brand mark, card, own scroll area with the page's scroll test id).
2. BrowserAsk and ConnectorConsent render in it; the consent page keeps its sticky Allow/Deny row.
3. Routes out of `<Layout />`; rail.ts/rail.test updated.
4. Check 6 locales × 390/1440 × light/dark with the web mock server.

## Decisions

none (follows docs/decisions/20261218-mcp-ask-tab.md).

## Risks

Auth: the routes stay inside the signed-in `<Routes>`; no server change. Phone app and desktop app: no bottom tabs or
sidebar on these pages, so the end states get a Home link.

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit tests browser-ask, connector-consent-*, rail, phone-nav,
screens; web e2e connectors.spec.ts consent scroll test.

## Result

Built as planned: `components/FocusFrame.tsx` (brand mark, card, own scroll area), both pages in it, both routes
outside `<Layout />` in the signed-in branch (auth, the forced password change and `NotForGuests` unchanged; no server
change). The browser-ask buttons stack at the card's width; its end states (done, disconnected, gone) get a "Go to
Home" link (`notFound.home`, no new string). Checked in 6 locales × 390/1440 × light/dark on the mock server.
The extension side panel's placeholder name is left out (chrome-extension/, 0.19.1 in store review).
