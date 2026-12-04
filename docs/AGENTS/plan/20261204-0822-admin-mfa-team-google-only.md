# Admin two-step sign-in: required only when the TEAM uses Google, not for a person's own Google connection

- Date (UTC): 2026-12-04 08:22
- Branch: `fix/admin-mfa-team-google-only`
- Status: draft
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

1. **The counting rule: "the team uses Google"** = at least one team-level Google connection that can reach Google now:
   - `drive_team_shares` (a Drive an admin shared with the team; migration 337; every row is team-level, there is no
     personal row in this table) with `secret_enc IS NOT NULL AND status = 'connected'`; or
   - `integrations` with `scope = 'team' AND google_app IS NOT NULL AND secret_enc IS NOT NULL AND status != 'needs_auth'`
     (Gmail, Calendar, Docs or Sheets connected once for the team; migration 349; `owner_user_id` is NULL for these
     rows by the table's CHECK; at most one per app, partial index `integrations_google_app_team`).
   Not counted any more: `drive_connections` (one row per person, always personal: migration 312) and
   `integrations` rows with `scope = 'personal'` and `google_app` set (migration 341). Still not counted:
   `login_identities` (Sign in with Google) and generic team MCP/HTTP connections without `google_app` (as today).
   - **Why "can reach Google now"** (the `status` filters): a team row whose tokens Google refused (`needs_auth`,
     `last_error = 'sign_in'`, set by `connections/service.ts` on a `GrantError` or a missing refresh token) or a share
     marked `needs_reconnect` reaches no Google data, and the product itself already treats such rows as unusable
     (`google-apps/service.ts` `stateOf`, the usable count at line ~739, `sweep`). Signing it in again goes through an
     admin's Google sign-in and flips the status to `connected`; from that request on every owner and admin is held at
     the code step (no grace period, unchanged), and the admin sees the GoogleMfaNote before Google opens.
     Alternative if the reviewer prefers the stricter reading: drop the two `status` filters (stored tokens alone
     count); a dead team row then keeps MFA on until an admin removes it.
2. **`googleDataConnected` → `teamGoogleConnected(db)`** (renamed so no caller keeps the old meaning; the old name is
   not kept as an alias): one query of two `EXISTS`, both on tiny tables (drive_team_shares has a handful of rows; the
   team google_app rows sit under the partial index). `mfaPolicy` and `mfaRequired` call it where they call
   `googleDataConnected` today; the level stays `'google'` (API values `Me.session.mfaPolicy = 'google'` and
   `AdminMfaSetting.google` are kept for older apps; only their meaning narrows). The header comment of `mfa.ts`
   (levels list, the `'google'` bullet) is rewritten to the new rule. `mfaMissing`, `mfaState`,
   `connectors/remote-mcp/oauth.ts` `adminScopeVerified`, `realtime/hub.ts`, `routes/downloads.ts` and the Chrome
   panel all go through `mfaPolicy`/`mfaRequired` and follow without change.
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
6. **Decision** `docs/decisions/20261204-admin-mfa-team-google-only.md`: supersedes, in
   [20261203-admin-mfa-google](../../decisions/20261203-admin-mfa-google.md), only the "Google data" definition and the
   sentence "A member's connection counts as much as the team's: an admin can change where the team's data goes either
   way". The `google` level, no grace period, lockout safety, MCP connectors, screens and the whole **trusted device**
   part stay as written. Reason: the owner's intent; a personal connection reaches only its owner's own Google account
   and is offered to nobody else, so it is not "the team's Google data"; an admin cannot reach it through an admin
   function. (The build step confirms the last claim in `integrations` and `google-apps` routes: admins may see or
   remove a person's connection but never use its tokens; if any admin path can use them, the decision says so and
   the rule is revisited before merge.) Header line in the old decision is not edited (decisions are append-only);
   the new file's `Supersedes:` names it.
7. **Changelog** `changes/admin-mfa-team-google-only.md`:
   `- Two-step sign-in is required of owners and admins only when Google is connected for the whole team (a Drive shared with the team, or a team Gmail, Calendar, Docs or Sheets). A person's own Google connection no longer turns it on; otherwise it stays optional.`

Out: a migration (none needed); a separate level for team Google vs the owner's switch; counting generic MCP
connections that happen to point at Google; any change to the trusted device, code limits or recovery.

## Steps

1. This plan (first commit).
2. `mfa.ts`: `teamGoogleConnected` + header comment; `mfaPolicy`, `mfaRequired` call it.
3. `routes/admin.ts` `adminMfaOf`; shared doc comments.
4. Web: GoogleMfaNote placement; i18n wording in every language; unit test.
5. Tests (below), docs, decision, changes note.
6. `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`,
   `bun test tests/unit/a-admin-mfa*.test.ts tests/unit/a-r2-auth.test.ts`, `tests/security`, web unit tests.

## Tests

`tests/unit/a-admin-mfa.test.ts`, describe "two-step sign-in is required while the team has Google data", rewritten as
"…while Google is connected for the whole team":

- **Personal only = not required**: a member's own Drive, an admin's own Drive, a member's own Gmail, an admin's own
  Calendar/Docs/Sheets (all with tokens, `connected`): `mfaPolicy` = `personal`, `mfaRequired(owner)` false,
  `GET /api/admin/admin-mfa` `.google` false, `Me.session.mfaPolicy` `personal`, `mfaMissing` null, an owner's sign-in
  is not held.
- **Team share = required**: `addTeamShare` with tokens → `google`; one without tokens (signed out) or
  `status = 'needs_reconnect'` → not.
- **Team-scope app = required**: `addGoogleApp({ owner: null, app })` for each of gmail/calendar/docs/sheets → `google`;
  the same row with `status = 'needs_auth'` or `secret_enc` NULL → not.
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
  with the switch; CASA-assessed hosted servers keep `MYCEL_ADMIN_MFA=required` (unchanged). A team connection made
  later turns the level on at once (no grace period, unchanged).
- The `status` filters: a row could in theory be `needs_auth` for a reason other than a refused grant while its refresh
  token still works; it is still unusable by the product until signed in again, which flips it to `connected`.
- Cost: unchanged order (two EXISTS on tiny/partial-indexed tables, owners' and admins' requests only).
- No migration (highest on dev unchanged). App languages: wording only. Phone/desktop: no change (they follow
  `mfa_required` and `Me.session.mfaPolicy`).

## CASA 3.3.1 (draft note)

For the 3.3.1 answer: owners and admins must use a second factor (TOTP, with recovery codes and a 30-day trusted
device) whenever the team has connected Google for the whole team, a Drive shared with the team or a team-scope Gmail,
Calendar, Docs or Sheets connection, because that is the Google data an owner or admin can reach, share with members or
re-point through admin functions. A person's own Google connection is used only by that person, through their own
Google consent, is offered to no one else and is not usable through any admin function, so it does not by itself make
admin access a path to Google data; on such servers the second factor stays available to every owner and admin and the
owner can require it for all of them. The hosted servers in the CASA assessment scope run with
`MYCEL_ADMIN_MFA=required`, so every owner and admin there is asked regardless of what is connected.

## Decisions

- New: `docs/decisions/20261204-admin-mfa-team-google-only.md` (supersedes the "Google data" definition of
  20261203-admin-mfa-google; trusted device part unchanged).

## Result

(filled in at the end)
