# Google data apps connect only with the company's own Google app (the Google data broker goes)

- Date (UTC): 2026-11-30 06:54
- Branch: `feat/google-own-app-only`
- Status: done
- Where: server/src/integrations/google-drive, google-apps, auth, web/src/components/integrations, docs. Why: the
  Google integrations live in the core (see docs/REPOSITORY-RULES.md)
- Version impact: minor. A team that used the hosting service's Google app for Drive, Gmail, Calendar, Docs or Sheets
  must add its company's own Google app and its people sign in to Google again; nothing else is removed. We are on 0.x,
  so this breaking change goes out as a MINOR, with the admin step in the release notes (docs/RELEASE-CI.md).

## Goal

Each company connects Google with its own Google app, as Onyx, Omni, Open WebUI and LibreChat do: an Internal app on
its Google Workspace (no Google review, no user limit), or an External app in Testing for personal Gmail (at most 100
test users, Google's "unverified app" screen, a new sign-in every 7 days). The team server stops reaching Google Drive,
Gmail, Google Calendar, Google Docs and Google Sheets through the hosting service's single shared Google client (the
Google data broker on the console host). That shared client asks for restricted scopes (`gmail.modify`,
`gmail.settings.basic`, `drive.readonly`), so Google requires a paid yearly CASA assessment for it. Without the broker
nobody needs CASA.

## Scope

In:
- Team server: Drive, Gmail, Calendar, Docs and Sheets never start, redeem, refresh or forget through the hosting
  service. `GoogleDrive` loses its broker (status checks, self-registration for Drive, `begin` through the broker,
  `handoff` returns, broker refresh); `setupOf` loses the "service" source; `refreshGoogleApp` loses the broker branch.
- The company's own Google app (own-app.ts) is available on every server without an operator-set client and with a
  public address, hosted and self-installed alike (no more `not_service`). The per-card setup (admin-setup.ts,
  google-apps setClient) is no longer blocked on hosted servers. While the company's app is set the cards keep no setup
  of their own (blocked `own_app`, was `hosted`). Removing the company's app turns Google off (there is nothing to go
  back to: `canGoBack` goes).
- Cards: no "Set up by the hosting service", no hosted-only "turns on by itself". Not set up: an owner or admin is told
  to add the company's Google app (link to the guide); a member is told to ask an admin.
- Old connections made through the broker (config_key `broker:…`, sealed `ev1.` refresh tokens): they already fail the
  config_key check once another client is in use (the "a new app ends old sign-ins" rule) and show as needing a new
  sign-in; with no client at all Google is off and they show as not set up. A sealed token is never sent to Google.
- Sign in with Google through the hosting service stays (openid email profile, no CASA): its signed `register` call,
  `GOOGLE_BROKER_KEY_PATH`, `admin.js google-broker-key` and `MYCEL_GOOGLE_DRIVE_BROKER_URL` (the console's address)
  move to `server/src/auth/hosting-service.ts`, which keeps only what sign-in, the setup console, the team name and the
  problem reports use.
- `shared/src/cloud-protocol/drive-broker.ts` (MIT, also the control plane's): nothing deleted; comments and the README
  mark start, redeem, refresh, revoke and Drive's status as retired for team servers from this version; `register`,
  the key path, the signing format and the scope lists stay in use.
- Docs (English only): docs/site/use/google-own-app.md becomes the one main page; the other site pages and the
  engineering docs lose the hosting service path for Google data apps. A new decision file; the decisions it supersedes
  get their Status line changed. `changes/google-own-app-only.md`.

Out (follow-ups): translations of the site docs (es, id, ja, ko, zh); new screenshots; the control plane turning its
data broker off after this release; the privacy policy on ax.trina.app; the customer e-mail; telling Google.

## Steps

1. Plan (this file).
2. Server: hosting-service.ts; oauth.ts, google-apps service/config/tokens, admin-setup.ts, own-app.ts, share-admin.ts,
   routes, sign-in broker, cli; delete google-drive/broker.ts.
3. Shared API: drop `service` sources, `hosted` blocked (→ `own_app`), `not_service`, `canGoBack`, `hostedApp`,
   `service_limited`.
4. Web: Drive and Google app cards, admin pages, Google sign-in row; i18n in the five app languages.
5. Tests: remove the broker tests, keep the ones for what stays, add tests for "no broker" and old broker connections.
6. Docs, decision, changes fragment.
7. typecheck, check:prepush, check:docs, tests/unit, tests/security. PR into dev.

## Decisions

New: `docs/decisions/20261130-google-broker-removed.md`. Supersedes
[20261125-google-broker-self-install-default.md](../../decisions/20261125-google-broker-self-install-default.md),
[20261128-google-broker-grant-kept.md](../../decisions/20261128-google-broker-grant-kept.md) and
[20261120-team-gmail-broker-redeem.md](../../decisions/20261120-team-gmail-broker-redeem.md) for the team server's data
apps.

## Risks

- No migration. Stored rows stay; old broker rows only ask for a new sign-in.
- Hosted teams that use Drive or Gmail today lose them until an admin adds the company's app: release notes, e-mail.
- The five app languages for the changed lines (check:i18n).
- Sign in with Google must keep working on hosted and self-installed servers (a-google-login-broker tests).

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:prepush`, `bun run check:docs`, `tests/unit`,
`tests/security`.

## Result

Built as planned. Differences:
- `GOOGLE_APPS_GUIDE`'s anchor changed with its heading (`#set-up-the-google-apps-admins`), since the section now applies
  to every server.
- The English google-own-app.md keeps the translated pages' component shape (docs-site test), so it still shows the
  three screenshots that now show old text (row-trina, dialog-start, row-company); they are listed in the PR for
  replacement with the translations.
- The web mock server offers the company's app unless a card has its own client (its `hosted` flag is gone).
- SAFE-OPS-1A.md has no Google broker content (its "broker" is the native file broker): unchanged.
PR: see the pull request for feat/google-own-app-only.
