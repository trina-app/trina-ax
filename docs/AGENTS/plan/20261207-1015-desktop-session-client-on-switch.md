# Demo person switch in the desktop app keeps the desktop session kind

- Date (UTC): 2026-12-07
- Branch: `fix/desktop-session-client-on-switch`
- Status: done
- Where: server (routes/demo.ts). Why: a session minted inside the desktop app recorded the wrong client kind
- Version impact: patch. A fix; no API, contract or setting change.

## Goal

A connector OAuth sign-in (seen with Higgsfield on a demo server) started in the desktop app after a demo person
switch never completed: the system browser showed "link expired". `answerReturn`
(server/src/integrations/connections/service.ts) completes a return only for the same browser's session (direct) or a
flow whose session is `client = 'desktop'` (held, finished by the app's one-time code). The demo switch
(`POST /api/demo/persona`) always made a `'web'` session, even inside the desktop app, so the held path never applied.

## Scope

In:
- The switch's new session takes the client kind of the session it replaces (`auth.session.client`): desktop stays
  desktop, mobile stays mobile; no session before (the free-roam gate's first sign-in) stays `'web'`. Its audit row says
  the same kind.
- The body stays strict (`{ key }`): no caller can name a kind, so a web page cannot claim `'desktop'`; a web session
  switching gets a web session.
- Audit of every other place that mints a session (AuthService.signIn callers) for the same flaw.

Out: the held path itself (unchanged); Google sign-up/join returns (they land in a real browser, so `'web'` is right).

## Audit of other session mints

- Password login, invite, team link, reset, setup console: `b.client` from the page (`clientKind()`), as before.
- Desktop app one-time code (app-signin.ts), Google app sign-in (google-login-apps.ts): the app's own client.
- Google sign-in in a browser (google-login.ts 'web' branch), Google sign-up/join (google-signup.ts): a real browser.
- Step-up (MFA, Google confirm): marks the existing session, mints none. Team switch in the desktop app: a sign-in
  per team through the paths above (or the same cookie copied).
- Only the demo switch hard-coded `'web'` for a caller that may be the desktop app.

## Steps

1. routes/demo.ts: `const client = auth?.session.client ?? 'web'`; use it in signIn and the audit row.
2. tests/unit/a-demo-mode.test.ts: a desktop session switches to a desktop session; a web session stays web; signed
   out gets web; a body naming `client` is refused (400).
3. changes/desktop-session-client-on-switch.md.

## Decisions

none (keeps docs/decisions/20261121-connect-browser-handoff.md: only the starter's desktop session redeems a held code).

## Risks

Low: one route on development demo servers only. The inherited kind can only be one the caller already had.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/a-demo-mode.test.ts tests/unit/a-demo-free-roam.test.ts`,
the security suite cases for the demo routes.

## Result

Built as planned. The demo switch now takes `auth.session.client` (or `'web'` with no session) for its session and its
audit row. The audit of the other session mints found no other place that hard-codes `'web'` for a caller that may be
the desktop app. Test: a-demo-mode.test.ts "the new session is the same client kind…" (fails on dev, passes here).
