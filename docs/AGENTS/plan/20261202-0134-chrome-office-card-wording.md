# Chrome office-address card names Chrome and the profile

- Date (UTC): 2026-12-02 01:34
- Branch: `fix/chrome-office-card-wording`
- Status: in progress
- Where: `server/src/chat/tools.ts` (office-network cards), `shared/src/api/ws.ts` (BrowserSiteRequest),
  `web/src/components/chat/AskCard.tsx`, web and server i18n. QA TC-9642.
- Version impact: patch, a wrong sentence on an allow card, no behaviour change.

## Goal

"In my Chrome, open events.dawnroute.lan:8088": the AI works in the person's linked Chrome, but the office-network allow
card says "The AI wants to open events.dawnroute.lan in the in-app browser". Every allow card on the Chrome path should
name Chrome and the profile.

## Cause

Two office-network cards in tools.ts are sent without `chrome`/`profile`: the one before the call (an address that is
an office address by its name or by lookup) and the one in askChromeSite (the extension reports `needSite.office`).
AskCard then falls back to the in-app browser card (`ask.siteBody`). The public-site card in askChromeSite already names
the profile.

## Steps

1. One builder for the office-network card in tools.ts, used by both places. In a linked Chrome profile (not the desktop
   app's own browser, profile "app") it carries `chrome: true`, `profile`, and a new `office: true`, and its reason
   names the profile.
2. BrowserSiteRequest: `office` (optional; older web apps ignore it and show the Chrome card).
3. AskCard: a Chrome card with `office` says "office-network address ... in your browser profile" and its Always is the
   plain "Always allow" (the office grant), not "Always allow this site (...)".
4. Strings in all six web locales and the server's reason/lead lines.
5. Unit test with the harness and a fake extension: both office cards in a Chrome profile carry chrome/profile/office;
   the in-app browser's office card does not.
6. `changes/chrome-office-card-wording.md`, typecheck, prepush, unit tests.
