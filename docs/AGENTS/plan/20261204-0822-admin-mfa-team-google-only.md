# Admin two-step sign-in: required only when the TEAM uses Google, not for a person's own Google connection

- Date (UTC): 2026-12-04 08:22
- Branch: `fix/admin-mfa-team-google-only`
- Status: done
- Where: `server/src/auth/mfa.ts`, `server/src/routes/admin.ts`, `shared/src/api` (doc comments only), `web/src`
  (GoogleMfaNote placement, wording in every app language), tests, docs. Why: the policy lives in the auth core; only the
  "what counts as Google" query changes (see docs/REPOSITORY-RULES.md).
- Version impact: **patch**. The `google` level, its API fields and screens stay; only the set of connections that
  turn it on gets smaller (a bug fix of the owner's intent). No migration, no endpoint, no setting.

## Goal

PR #1002 (decision [20261203-admin-mfa-google](../../decisions/20261203-admin-mfa-google.md), shipped in 0.37.1) made
two-step sign-in mandatory for every owner and admin as soon as the server holds **any** Google connection, a member's
own included. On a real team a few people connected their own Drive, Gmail and Calendar, and every owner and admin was
forced into MFA. The owner's intent (2026-12-04): MFA is mandatory only when the **team** uses Google, that is a
connection set up once for the whole team. A member's or admin's personal Google connection must not trigger it.
Otherwise MFA stays opt-in (the 0.36.0 `personal` default; the owner's switch `auth.adminMfa` and
`MYCEL_ADMIN_MFA=required` keep working as before).

## Scope

In:

1. **The counting rule: "the team uses Google"** = at least one team-level Google connection with stored tokens,
   whatever its status:
   - `drive_team_shares` (a Drive an admin shared with the team; migration 337; every row is team-level, there is no
     personal row in this table) with `secret_enc IS NOT NULL`; or
   - `integrations` with `scope = 'team' AND google_app IS NOT NULL AND secret_enc IS NOT NULL` (Gmail, Calendar, Docs
     or Sheets connected once for the team; migration 349; `owner_user_id` is NULL for these rows by the table's CHECK;
     at most one per app, partial index `integrations_google_app_team`).
   Not counted any more: `drive_connections` (one row per person, always personal: migration 312) and
   `integrations` rows with `scope = 'personal'` and `google_app` set (migration 341). Still not counted:
   `login_identities` (Sign in with Google) and generic team MCP/HTTP connections without `google_app` (as today).
   - **No status filter (review):** a dead team row (`needs_auth`, `needs_reconnect`) still counts. Otherwise an
     admin password alone could sign that row in again with another Google account and re-point the team's Google use
     without a code. A dead team connection keeps MFA on; removing it goes back to optional.
   - **Generic team MCP connections** to a Google endpoint with their own OAuth app (`connections/oauth.ts`,
     `google_app` NULL) are not counted (named in the decision's "Out").
2. **`googleDataConnected` → `teamGoogleConnected(db)`** (renamed so no caller keeps the old meaning; the old name is
   not kept as an alias): one query of two `EXISTS`, both on tiny tables (drive_team_shares has a handful of rows; the
   team google_app rows sit under the partial index). `mfaPolicy` and `mfaRequired` call it where they call
   `googleDataConnected` today; the level stays `'google'` (API values `Me.session.mfaPolicy = 'google'` and
   `AdminMfaSetting.google` are kept for older apps; only their meaning narrows). The header comment of `mfa.ts`
   (levels list, the `'google'` bullet) is rewritten to the new rule. `mfaMissing`, `mfaState`,
   `connectors/remote-mcp/oauth.ts` `adminScopeVerified`, `realtime/hub.ts`, `routes/downloads.ts` and the Chrome
   panel all go through `mfaPolicy`/`mfaRequired` and follow without change. Comment fixes: `mfa.ts` doc comments,
   `SignInMethods.tsx` header (line 11), `GoogleMfaNote.tsx` header.
3. **`GET /api/admin/admin-mfa`** (`routes/admin.ts` `adminMfaOf`): `google` = `!mfaOff(ctx) && teamGoogleConnected(db)`;
   the comment says "the team has Google connected for the whole team". `PUT` unchanged. Shared API doc comments
   (`shared/src/api/admin.ts` `AdminMfaSetting.google`, `shared/src/api/auth.ts` `mfaPolicy`) reworded; no schema change.
4. **Screens (web)**:
   - `GoogleMfaNote` is shown only where a team-level connection is made: `DriveShares.tsx` and `GoogleAppTeam.tsx`.
     Removed from `DriveConnector.tsx` and `GoogleAppConnector.tsx` (a person's own Drive or Google app no longer asks
     anything). Update `web/test/unit/google-mfa-note.test.ts`.
   - Wording in every app language (en, ko, ja, zh, es, id under `web/src/i18n`; `bun run check:i18n`):
     `google.mfaNotice`, `mfa.enrolSubGoogle`, `signIn.adminMfaGoogle`, `members.mfaMissing.descGoogle` say "this team
     connected Google for the whole team (a shared Drive or a team Gmail, Calendar, Docs or Sheets)" instead of "has
     Google data connected", and `signIn.adminMfaGoogle` says the switch applies again "once the team's Google
     connections are removed".
5. **Docs**: `docs/CONNECTIONS.md` "Google data and two-step sign-in" bullet (required by CLAUDE.md for a change to a
   team/personal connection surface); `docs/features.ts` `auth.admin-mfa` line ("while the team has connected Google
   for the whole team").
6. **An admin's reset drops the person's own Google tokens (review fix 4).** An owner or admin can reset a member's
   password (`routes/admin.ts` `resetPassword` → `admin/users.ts resetPassword`) or make a reset link
   (`createResetLink`), then sign in as that member; today their personal Drive and Google app tokens survive that, so
   a personal connection would be a path to Google data without MFA. After either action:
   - personal Google apps (`integrations` `scope='personal'`, `google_app` set): tokens removed at once
     (`secret_enc=NULL, status='needs_auth'`), the row with its tool switches stays and shows "Reconnect"; open personal
     Google app sign-ins end (new `GoogleApps.dropPersonal`);
   - personal Drive: removed exactly as account cleanup does (`googleDriveOf(ctx).forgetAccount`);
   - then Google is asked to revoke by the rule of a Disconnect (not while the same Google account backs a team share or
     a team app, broker tokens only forgotten at the hosting service), not waited for;
   - audited `user.google_data_dropped` (actor: the admin; detail: `via`, `drive`, `apps`; never an account or token);
     audit label in every app language;
   - the member sees it in Settings › Connectors (Drive "Connect", apps "Reconnect"); there is no existing Activity
     notice for data connections, so no new UI. They already get the reset notice.
   - A reset link made by the server CLI (no admin) is not changed: whoever runs the server has the database anyway.
   - Helper in `integrations/account-cleanup.ts` (`takePersonalGoogle`, synchronous, inside the caller's write; returns
     the revocation step for after the commit), called from `admin/users.ts resetPassword` (same write as the
     password), the `createResetLink` route (before the link exists) and `auth/accounts.ts completeReset` for an
     admin-made link (same write; the person may have connected again in between). Open Drive sign-in flows go too.
7. **Decision** `docs/decisions/20261204-admin-mfa-team-google-only.md`: supersedes, in
   [20261203-admin-mfa-google](../../decisions/20261203-admin-mfa-google.md), only the "Google data" definition and the
   sentence "A member's connection counts as much as the team's: an admin can change where the team's data goes either
   way". The `google` level, no grace period, lockout safety, MCP connectors, screens and the whole **trusted device**
   part stay as written. Records: a dead team connection still counts (remove it to go back to optional); an admin's
   reset drops personal Google tokens; Out: generic team MCP connections to Google endpoints. The old file is not
   edited; the new file's `Supersedes:` names it.
8. **Changelog** `changes/admin-mfa-team-google-only.md`:
   `- Two-step sign-in is required of owners and admins only when Google is connected for the whole team (a Drive shared with the team, or a team Gmail, Calendar, Docs or Sheets). A person's own Google connection no longer turns it on; otherwise it stays optional.`
   `- An admin's password reset now disconnects the person's own Google connections.`

Out: a migration (none needed); a separate level for team Google vs the owner's switch; counting generic team MCP
connections that point at Google with their own OAuth app; any change to the trusted device, code limits or recovery;
non-Google personal connections on a reset.

## Steps

1. This plan (first commit).
2. `mfa.ts`: `teamGoogleConnected` + header comment; `mfaPolicy`, `mfaRequired` call it.
3. `routes/admin.ts` `adminMfaOf`; shared doc comments.
4. `GoogleApps.dropPersonal`, `GoogleDrive.dropForReset`, `takePersonalGoogle`, calls from the resets and the link's use, audit label.
5. Web: GoogleMfaNote placement; i18n wording in every language; unit test.
6. Tests (below), docs, decision, changes note.
7. `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`,
   `bun test tests/unit/a-admin-mfa*.test.ts tests/unit/a-r2-auth.test.ts` and the auth, admin, google, drive and
   integrations unit tests, `tests/security`, web unit tests.

## Tests

`tests/unit/a-admin-mfa.test.ts`, describe "two-step sign-in is required while the team has Google data", rewritten as
"…while Google is connected for the whole team":

- **Personal only = not required**: a member's own Drive, an admin's own Drive, a member's own Gmail, an admin's own
  Calendar/Docs/Sheets (all with tokens, `connected`): `mfaPolicy` = `personal`, `mfaRequired(owner)` false,
  `GET /api/admin/admin-mfa` `.google` false, `Me.session.mfaPolicy` `personal`, `mfaMissing` null, an owner's sign-in
  is not held.
- **Team share = required**: `addTeamShare` with tokens → `google` (also with `status = 'needs_reconnect'`); one
  without tokens (signed out) → not.
- **Team-scope app = required**: `addGoogleApp({ owner: null, app })` for each of gmail/calendar/docs/sheets → `google`;
  with `status = 'needs_auth'` and tokens still → `google`; `secret_enc` NULL → not.
- **Personal connected + dead team row**: a member's `connected` Gmail and a `needs_auth` team Gmail with tokens →
  `google` (the team row decides).
- **Admin reset drops personal Google**: a member with own Drive and Gmail; an admin's temporary password removes the
  Drive row and empties the Gmail tokens (`needs_auth`), audited `user.google_data_dropped`; the same for a reset link;
  a team share/team app is untouched.
- **Removing drops back**: delete the team share / team app (personal ones still present) → `personal`; with
  `auth.adminMfa` on → `team`; `MYCEL_ADMIN_MFA=required` → `server`; demo → `off` (unchanged cases).
- A held sign-in made before a team connection is held at once and released when the team connection goes (existing
  "remove + re-add" test switched from a personal Drive to a team share).
- Tests that used a personal Drive only to turn the level on (`addDrive` in `a-admin-mfa.test.ts` lockout and MCP
  connector cases; the raw `drive_connections` inserts in `a-r2-auth.test.ts` around lines 483, 533, 561) switch to
  `addTeamShare`, so they keep testing the `google` level.
- `web/test/unit/google-mfa-note.test.ts`: the note renders in the team dialogs, not in the personal rows.

## Risks

- **Security**: lowers the requirement for servers whose Google use is personal only. Owners can still require MFA
  with the switch, and an operator may set `MYCEL_ADMIN_MFA=required` (unchanged; nothing sets it today, hosted
  servers included). A team connection made
  later turns the level on at once (no grace period, unchanged).
- A dead team row keeps MFA on until an admin removes it (intended: see the rule).
- A legitimate password reset now also costs the person their own Google sign-ins (they connect again); said in the
  changes note.
- Cost: unchanged order (two EXISTS on tiny/partial-indexed tables, owners' and admins' requests only).
- No migration (highest on dev unchanged). App languages: wording only. Phone/desktop: no change (they follow
  `mfa_required` and `Me.session.mfaPolicy`).

## CASA 3.3.1 (draft note)

For the 3.3.1 answer: an owner or admin is asked for a second factor (TOTP, with recovery codes and a 30-day trusted
device) at sign-in when any of these is true: the team has a team-level Google connection (a Drive shared with the
team, or a team-scope Gmail, Calendar, Docs or Sheets connection) with stored tokens, whatever its status; the person
set up an authenticator themselves; the owner turned on "Require two-step sign-in for owners and admins"; or the
server's operator set `MYCEL_ADMIN_MFA=required`. A team-level Google connection is the Google data an owner or admin
can reach, share with members or sign in again through admin functions, so it always requires the factor. A person's
own Google connection is used only by that person through their own Google consent and is offered to no one else; the
only admin paths to act as that person, a password reset or a reset link made by an owner or admin, drop the person's
own Google tokens (and ask Google to revoke them) at once, so an admin without a second factor cannot reach personal
Google data by signing in as them. No server sets `MYCEL_ADMIN_MFA` today, hosted ones included.

## Decisions

- New: `docs/decisions/20261204-admin-mfa-team-google-only.md` (supersedes the "Google data" definition of
  20261203-admin-mfa-google; trusted device part unchanged; dead team rows count; admin resets drop personal Google).

## Result

PR [#1068](https://github.com/trina-app/trina-ax/pull/1068). Built as planned, with the review's changes:

- `teamGoogleConnected` counts a team share or a team-scope Google app with stored tokens, any status; personal Google
  no longer counts. Generic team MCP connections to Google are out.
- An owner's or admin's temporary password, reset link (when made) and the use of an admin-made link drop the
  person's own Google tokens and open Drive sign-in flows inside the same write (`takePersonalGoogle`), revoke after
  the commit by the Disconnect rule, audited `user.google_data_dropped`. CLI-made links do not.
- `GoogleMfaNote` only in the team dialogs; wording in every app language; decision
  `20261204-admin-mfa-team-google-only` (also supersedes the old "hosted servers keep `MYCEL_ADMIN_MFA=required`"
  sentence: nothing sets it).
- Tests: `a-admin-mfa` (policy cases, reset / link / link use), `a-r2-auth` (team share instead of a personal Drive),
  `c-google-apps-team` (real sealed tokens: no revoke while the same account backs the team's Gmail), web
  `google-mfa-note`.
