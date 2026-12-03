# A sign-in that still needs its code never looks like an expired one

- Date (UTC): 2026-12-02 23:55
- Branch: `fix/mfa-pending-bounce`
- Status: done
- Where: web/src (session, live link, api client), server/src/realtime/hub.ts, shared/src/api/ws.ts. Why: the client
  and live-link side of the admin second factor (docs/decisions/20261202-casa-admin-mfa-uploads.md)
- Version impact: patch: a fix of how windows react to a sign-in that still needs its code; no new feature

## Goal

After 0.34.0 an owner or admin could not get in: the sign-in page came back with "로그인이 만료됐어요. 다시 로그인해
주세요." after every sign-in, and the code step never showed. Cause: a window opened before the update (the desktop app
stays open for days) runs the old page. The server's live link closes a sign-in that still needs its code with 4401
("signed out"), and the old page signs out as "expired" at 4401 without asking the server. The fresh page handles it, but
nothing made the old page load again: it learns about a new version only from the live link's hello, which such a
sign-in never gets. The page's own sign-out kept the sign-in alive on the server, so each new sign-in looped.

The same class in the current page: a request refused with 403 `mfa_required` while the app is open (made admin
meanwhile, or a server that started asking for the code) shows an error, not the code step.

## Scope

In:
1. Live link: a sign-in that still needs its code is closed with its own code (4428, `WsClose.signInStep`), not 4401.
   An older page reconnects quietly at an unknown code instead of signing out; this page asks the server and the app
   shows the code step.
2. The page loads again when, at a live-link sign-out, the server answers with another version than the one the page
   started with (an older page cannot know the new sign-in steps). Once per server version (no loop).
3. A request refused with 403 `mfa_required` reads /api/me again, so the app shows the code step (all clients: browser,
   desktop app and phone app load the same page).

Out: the server's policy of who must enter a code (fix/admin-mfa-opt-in, server/src/auth/mfa.ts).

## Steps

1. Plan (this file).
2. shared WsClose.signInStep; hub closes mfaPending with it; web realtime client stops at it like at 4401.
3. live.ts: version check + reload; no "expired" with a live sign-in.
4. api.ts: 403 mfa_required listener; session store refreshes /api/me.
5. Unit tests (web/test/unit, tests/unit) that fail before and pass after.

## Decisions

none (follows docs/decisions/20261202-casa-admin-mfa-uploads.md).

## Risks

No migration. Older pages at 4428 retry with backoff (they stay up, no sign-out); a reload fixes them. The reload is
guarded per server version in sessionStorage.

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit tests for live/session, tests/unit admin MFA.

## Result

Built as planned (steps 1-4). Evidence: potenlab.trina.app on 0.34.0, the admin's desktop window signed in twice in 6 s
(23:42Z) and never reached the code step (no `auth.mfa_enrol_started` from it): a page of 0.33.1 signs out "expired" at
4401 with no /api/me read. Reproduced the current page on a local server: a fresh sign-in and an open window across a
restart both show the code step; with this branch the open window gets 4428 and shows it too. Tests:
web/test/unit/mfa-pending-bounce.test.ts, web/test/unit/mfa-pending-live.test.tsx (the real lifecycle with sockets),
web/test/unit/realtime.test.ts (4428), tests/unit/b-realtime.test.ts (hub).

Review follow-ups: the close code reaches afterLinkSignedOut; after 4428 a sign-in /api/me takes as complete is never
signed out, the link opens again (at most once a minute); the reload keeps unsent text as drafts first; the Chrome side
panel is unchanged (4428 falls to its usual backoff, up to 10 s).
