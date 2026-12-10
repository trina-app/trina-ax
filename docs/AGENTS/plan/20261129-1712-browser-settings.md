# Settings › Browser: one site choice per profile, one profile name everywhere, a clear "connected"

- Date (UTC): 2026-11-29 17:12
- Branch: `ux/browser-settings`
- Status: done
- Where: web (Settings › Browser, the app-link notice), shared (profile name), desktop (Local State), server (shared-chat name), chrome-extension (popup, pair page). Why: final QA 11-29 (A-01, A-03, A-07, A-46).
- Version impact: patch: wording and layout of existing settings, the same server state; no extension version bump in this PR (the lead bumps it).

## Goal

A non-developer sees one clear site choice per browser profile, the same profile name on every way of linking, and is
told that the browser connected and what Chrome's own prompt will ask.

## Scope

1. (d) Each linked profile: one "Sites" choice (Ask for each site · Allow all sites · Only listed sites) with its sites
   under it. Removed: the "Sites (n)" fold, the "Ask for each site" switch, the "Only these sites" switch. The team's
   "no allow all": that option is not offered, one line says why. The account-wide radio above stays (it is the app's
   browser and web reads, not the profiles): one line says the profiles have their own choice.
2. (e) One name rule (shared chromeProfileLabel): the profile's own name + its account ("Work (ann@x.com)"); a name the
   browser made up ("Your Chrome", "Person 1", Local State `is_using_default_name`) gives way to the account; else
   "Chrome on Mac"; the server numbers repeats. Shared chats show "Work (ann@…)". The notice: "'<name>' 프로필을 연결했어요".
3. (f) In-profile Connect: the tab with the code closes and the extension's pair page shows the result with a close
   button. The popup says before Connect what Chrome's prompt will ask and why (its window is in the browser's language).

## Tests

web/test/unit/chrome-link.test.tsx, tests/unit/e-desktop-chrome-pair.test.ts, tests/unit/e-desktop-chrome-profiles.test.ts,
tests/unit/chrome-link.test.ts, typecheck.
