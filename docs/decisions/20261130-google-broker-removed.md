# Google data apps connect only with the company's own Google app; the Google data broker is removed from the team server

- Date: 2026-11-30
- Status: accepted
- Supersedes: [20261125-google-broker-self-install-default.md](20261125-google-broker-self-install-default.md) (for Google
  Drive and the Google apps), [20261128-google-broker-grant-kept.md](20261128-google-broker-grant-kept.md) (its first
  half: the hosting service's grant), [20261120-team-gmail-broker-redeem.md](20261120-team-gmail-broker-redeem.md), and
  the archive's "Self-installed servers sign in to Google through the hosting service" (2026-11-11) and the hosted Drive
  broker default (`fix/hosted-drive-broker-default`)
- Branch: feat/google-own-app-only (plan: docs/AGENTS/plan/20261130-0654-google-own-app-only.md)

- **Ask (owner, 2026-11-30):** connect Google the way Onyx, Omni, Open WebUI and LibreChat do: each company uses its own
  Google app. Remove the path where a team server without a Google client reaches Google Drive, Gmail, Google Calendar,
  Google Docs and Google Sheets through the hosting service's single shared Google OAuth client (the "Google data
  broker" on the console host).
- **Why:** the shared client asks for restricted scopes (`gmail.modify`, `gmail.settings.basic`, `drive.readonly`).
  Google requires a paid security assessment (CASA, renewed every year) before a published app may ask for them from
  the public. A company's own app needs no assessment: an **Internal** app on its Google Workspace has no Google review
  and no user limit; an **External** app left in **Testing** (personal Gmail) has at most 100 test users, Google's
  "unverified app" screen and a new sign-in every 7 days. Without the broker nobody needs CASA, and the Google data goes
  from Google to the team's server only, through an app the company controls. Onyx, Omni, Open WebUI and LibreChat all
  ask the deploying organization for its own Google OAuth client for Drive and Gmail.
- **Rule:**
  - The team server never calls the hosting service for Drive, Gmail, Calendar, Docs or Sheets: no `status`, `start`,
    `redeem`, `refresh` or `revoke` of `shared/src/cloud-protocol/drive-broker.ts`, whatever `MYCEL_GOOGLE_DRIVE_BROKER_URL`
    says. They sign in only with a client this server holds: the company's own Google app
    (`integrations/google-drive/own-app.ts`), a card's own client (`admin-setup.ts`, google-apps `setClient`), or the
    operator's (`MYCEL_GOOGLE_DRIVE_CLIENT_FILE`, `MYCEL_GOOGLE_<APP>_CLIENT_FILE`, `client.json`).
  - The company's own Google app can be set on every server, hosted or self-installed, that has a public address and no
    client set by the operator or on a card's page (`not_service` is gone). The per-card setup is open on hosted
    servers too. While the company's app is set, the cards keep no setup of their own (`blocked: "own_app"`, was
    `"hosted"`). Removing it turns Google off for everyone (`canGoBack` is gone: there is nothing to go back to).
  - Without a client the Google cards say "Not set up yet": an owner or admin is sent to set it up with a link to the
    guide (docs/site/use/google-own-app.md); a member is told to ask an admin. No "Set up by the hosting service", no
    "turns on by itself", no "unverified app" line, no `service_limited`, no `hostedApp`, no hosting service start page
    (`connectUrl`), no `consent_denied_service`.
  - Connections made through the broker stay in the database and never crash anything. Their key (`broker:…`) never
    matches a client of this server, so they follow the existing "a new app ends old sign-ins" rule: off while there is
    no client, **Reconnect** once the company's app is set; a refresh ends with `client_changed`. Their sealed `ev1.`
    refresh token is useless to Google and is never sent there: Disconnect, Stop sharing and a share whose admin left
    answer `kept` (the person removes the old grant at myaccount.google.com/connections, which the page links). The
    console is not told to forget them either; it stops serving them when the control plane turns its data broker off.
- **What stays:** Sign in with Google through the hosting service (`auth/google-login-broker.ts`, `google-login.ts`,
  [20261127-google-signin-selfhost.md](20261127-google-signin-selfhost.md)): it asks only for `openid email profile`,
  non-sensitive scopes that need no assessment. Its self-registration keeps the signed `register` call of
  `drive-broker.ts`, `GOOGLE_BROKER_KEY_PATH` (which now answers only while sign-in registers itself) and
  `admin.js google-broker-key`; `MYCEL_GOOGLE_DRIVE_BROKER_URL` keeps its name and now only names that console. They
  moved from `integrations/google-drive/broker.ts` (deleted) to `server/src/auth/hosting-service.ts`, with what the setup
  console, the team name and problem reports use. The Slack broker is unchanged.
- **Shared protocol:** `shared/src/cloud-protocol/drive-broker.ts` (MIT) is not trimmed: the control plane loads it and
  older team servers still call the data broker until it is turned off. Its header and the folder's README mark
  `status`, `start`, `redeem`, `refresh` and `revoke` as retired for team servers; `register`, the signed header and the
  scope lists stay in use.
- **Left out:** translations of the customer docs (es, id, ja, ko, zh), new screenshots, the control plane turning its
  data broker off after this release, the privacy policy on ax.trina.app, the customer e-mail, and telling Google that
  the shared client no longer asks for the restricted scopes.
- **Tests:** `tests/unit/c-google-own-app.test.ts` (no client on hosted and self-installed, set and removed, old broker
  connections), `c-google-apps-signin.test.ts`, `c-drive-admin-setup.test.ts`, `a-hosting-service.test.ts` (what sign-in
  keeps), `a-google-login-broker.test.ts`; web `drive-not-set-up`, `connectors-page`, `drive-sign-in`, e2e
  `google-apps.spec.ts`, `google-signin-words.spec.ts`. Removed: `c-drive-broker.test.ts` and
  `c-google-apps-team-broker.test.ts` (the broker paths they tested no longer exist; their tests of what stays moved to
  `a-hosting-service.test.ts`), and `tests/lib/fake-drive-broker.ts`.
- **Version impact:** minor (0.x): a team that used the hosting service's Google app must add its company's own Google
  app and its people connect Google again. The release notes say so in the admin section (docs/RELEASE-CI.md).
