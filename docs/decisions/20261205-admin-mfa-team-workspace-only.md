# Two-step sign-in is required for owners and admins only when a Google Workspace account is connected for the team

- Date: 2026-12-05
- Status: accepted
- Supersedes: in [20261204-admin-mfa-team-google-only](20261204-admin-mfa-team-google-only.md), only which team
  connections count: now only those made with a Google Workspace account. Everything else there stays: dead team rows
  count, generic team MCP connections do not, and an admin's reset drops the person's own Google tokens. The `google`
  level, no grace period, lockout safety and the trusted device of
  [20261203-admin-mfa-google](20261203-admin-mfa-google.md) stay too.
- Branch: fix/admin-mfa-no-auto-google (the owner, 2026-12-05, final)

- **Ask (owner, 2026-12-05):** a team that uses Google Workspace must keep two-step sign-in for owners and admins. A
  team connection made with a consumer Google account (@gmail.com) is not "the team on Google Workspace" and must not
  force it. Personal connections never count. Self-enrolment, the owner's switch and the server's variable stay.
- **Rule:** an owner or admin is asked for a code at sign-in when any of these is true:
  - the team has a team-level Google connection with stored tokens, whatever its status, made with a **Google
    Workspace** account (`server/src/auth/mfa.ts` `teamWorkspaceGoogleConnected`, level `google`). That is a Drive
    shared with the team (`drive_team_shares.secret_enc IS NOT NULL`), or a Gmail, Calendar, Docs or Sheets connection
    at team scope (`integrations`, `scope = 'team'`, `google_app` set, `secret_enc IS NOT NULL`);
  - the person set up an authenticator themselves;
  - the owner turned on "Require two-step sign-in for owners and admins" (`auth.adminMfa`, level `team`);
  - the server's environment sets `MYCEL_ADMIN_MFA=required` (level `server`). Nothing sets it today, hosted servers
    included.
- **How "Workspace" is told:**
  - **Google apps (Gmail, Calendar, Docs, Sheets):** Google's hosted domain `hd` from userinfo, which the server
    already asks at connect, is now kept in the connection's `account` JSON. A value means Workspace; `null` means
    Google said consumer, whatever the address.
  - **Drive shares:** Drive asks for no identity scope (`drive.readonly` only), so there is no `hd`. The address
    decides, the same fallback as below.
  - **No `hd` kept** (a Drive share, or an app connected before this): the stored address's domain must not be
    `gmail.com` or `googlemail.com`. A row with no stored address is not counted, because it cannot be told.
  - No migration: `account` is an existing JSON column.
- **Not counted:** a team connection made with a consumer account; a person's own Drive or Google app; Sign in with
  Google; generic team MCP connections; a Google sign-in domain list.
- **Dead rows** (`needs_auth`, `needs_reconnect`, tokens kept) count as before. Dropping them would let an admin's
  password alone sign the team connection in again with another account. To go back to optional, remove the team
  connection.
- **Known gaps, said plainly:**
  - A consumer Google account that uses a non-Gmail address (a Google account made for bob@example.com) has no `hd`.
    As a Google app it is told apart (`hd: null`). As a Drive share, or an app connected before `hd` was kept, it is
    counted as Workspace by its address. That is the safe side: it asks for the code.
  - A Workspace account whose address is @gmail.com does not exist.
- **CASA, said plainly:** CASA 3.3.1 asks that administrative interfaces enforce MFA for all administrative accounts.
  This rule makes admin MFA required only on teams with a team-level Workspace connection, and optional elsewhere. That
  includes teams whose Google data comes only through members' own connections or through a consumer account shared
  with the team. An internal review on 2026-12-05 judged that optional admin MFA may not satisfy 3.3.1. We do not know
  whether an assessor will accept this scope; if not, the answers are the owner's switch, `MYCEL_ADMIN_MFA=required`,
  or a new decision.
- **Screens:** the code step, Admin › Sign-in methods and Admin › Members say "your team connected a Google Workspace
  account". The line before Google opens in the team Drive and team Google app dialogs says connecting a Workspace
  account (a company address) turns it on and a personal @gmail.com one does not; the account is not known before
  Google opens. `GET /api/admin/admin-mfa` `google` and `Me.session.mfaPolicy = 'google'` keep their names.
- **Version impact:** patch (removes a forced prompt for teams whose team Google connection is a consumer account; a
  fix to the 0.38.1 rule; no endpoint, setting or migration).
