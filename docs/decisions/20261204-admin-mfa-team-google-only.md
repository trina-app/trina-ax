# Two-step sign-in is required for owners and admins only when Google is connected for the whole team

- Date: 2026-12-04
- Status: accepted (its team-Google rule superseded by [20261205-admin-step-up-mfa](20261205-admin-step-up-mfa.md); the drop of a person's own Google tokens stays)
- Supersedes: in [20261203-admin-mfa-google](20261203-admin-mfa-google.md), only the definition of "Google data", the
  sentence "A member's connection counts as much as the team's", and the sentence "The hosted servers keep
  `MYCEL_ADMIN_MFA=required` where TAC wants every admin asked regardless" (nothing sets it; see the Rule below). The
  `google` level, no grace period, lockout safety, MCP connectors, screens and the whole trusted-device part stay as
  written there.
- Branch: fix/admin-mfa-team-google-only (the owner, 2026-12-04)

- **Ask (owner, 2026-12-04):** two-step sign-in is mandatory only when the TEAM uses Google, meaning a connection set
  up once for the whole team. A member's or an admin's own Google connection must not turn it on. Otherwise it stays
  optional (the opt-in `personal` default of [20261202-admin-mfa-opt-in](20261202-admin-mfa-opt-in.md)). Since 0.37.1
  a few people connecting their own Drive, Gmail or Calendar forced every owner and admin of the team into it.
- **Rule:** an owner or admin is asked for a code at sign-in when any of these is true:
  - the team has a team-level Google connection with stored tokens, whatever its status (`server/src/auth/mfa.ts`
    `teamGoogleConnected`): a Drive shared with the team (`drive_team_shares.secret_enc IS NOT NULL`), or a Gmail,
    Calendar, Docs or Sheets connection at team scope (`integrations` with `scope = 'team'`, `google_app` set,
    `secret_enc IS NOT NULL`). Level `google`;
  - the person set up an authenticator themselves;
  - the owner turned on "Require two-step sign-in for owners and admins" (`auth.adminMfa`, level `team`);
  - the server's environment sets `MYCEL_ADMIN_MFA=required` (level `server`). An operator may set it; nothing sets it
    today, hosted servers included.
  Not counted: a person's own Drive (`drive_connections`) or Google app (`integrations` with `scope = 'personal'`),
  Sign in with Google (`login_identities`).
- **A dead team connection still counts.** A team row whose tokens Google refused (`needs_auth`, `needs_reconnect`)
  keeps the requirement on: otherwise an admin's password alone could sign it in again with another Google account and
  re-point the team's Google use without a code. To go back to optional, remove the team connection.
- **An admin's reset drops the person's own Google tokens.** An owner or admin who resets a person's password
  (temporary password) or makes them a reset link could then sign in as that person. So the temporary password, the
  making of a link and the use of an admin-made link each drop the person's own Google data connections
  (`integrations/account-cleanup.ts` `takePersonalGoogle`), in the same write as the password or before the link
  exists, so a failure never leaves the new way in live with the tokens intact; using the link drops them again, since
  the person may have connected again in between. Their Google Drive and every open Drive sign-in flow go as account
  cleanup removes them; their Gmail, Calendar, Docs and Sheets connections lose their tokens and show "Reconnect" (the
  rows, tool switches and rules stay); their open personal Google app sign-ins end; after the commit Google is asked to
  revoke by the rule of a Disconnect (not while the same Google account backs a team connection; the hosting service's
  shared app only forgets the token). Audited `user.google_data_dropped` (the admin, which apps, whether
  Drive; never an account or a token). The person sees it in Settings › Connectors; there is no Activity notice of its
  own. A reset link made by the server's CLI (no admin) does not drop them: whoever runs the server holds the database.
- **Why this is enough:** a team-level Google connection is the Google data an owner or admin can reach, share with
  members or sign in again through admin functions, so it always requires the factor. A person's own connection is
  used only by that person, through their own Google consent, and the only admin path to act as them now removes it.
- **Screens:** the line before Google opens (`GoogleMfaNote`) shows only in the team Drive and team Google app dialogs;
  the wording of the code step, Admin › Sign-in methods and Admin › Members says "connected Google for the whole team".
  `GET /api/admin/admin-mfa` `google` and `Me.session.mfaPolicy = 'google'` keep their names; only what turns them on
  narrows.
- **Out:** generic team MCP or HTTP connections to a Google endpoint with their own OAuth app
  (`integrations/connections/oauth.ts`, `google_app` NULL) are not counted; non-Google personal connections are not
  dropped on a reset.
- **Version impact:** patch (fewer connections turn an existing level on; a reset drops personal Google tokens; no
  endpoint, setting or migration).
