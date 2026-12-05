# Two-step sign-in for owners and admins: required by a team Google connection only when it is a Workspace account

- Date (UTC): 2026-12-05 00:07 (rewritten the same day for the owner's final rule)
- Branch: `fix/admin-mfa-no-auto-google`
- Status: done
- Where: server/src/auth, server/src/integrations/google-apps, shared/src/api, web. Why: the sign-in policy, the Google
  app sign-in and its screens live there (see docs/REPOSITORY-RULES.md)
- Version impact: patch: removes a forced prompt for teams whose team Google connection is a consumer account; a fix
  to the 0.38.1 rule; no endpoint, setting or migration

## Goal

Owner's final rule (2026-12-05): owners and admins must use two-step sign-in only when the team has a team-level
Google connection made with a Google Workspace account (a company domain). A team connection made with a consumer
account (@gmail.com, @googlemail.com) does not count. Personal connections never count. Self-enrolment, the owner's
switch `auth.adminMfa` and `MYCEL_ADMIN_MFA=required` stay as they are. Earlier the same day the owner considered and
dropped "no Google trigger at all", a Workspace-domain-list trigger and an admin step-up.

## Scope

In:
- `server/src/auth/mfa.ts`: `teamGoogleConnected` becomes `teamWorkspaceGoogleConnected`. It covers the same rows
  (`drive_team_shares` and `integrations` with `scope = 'team'` and `google_app`, tokens stored, any status), counted
  only when the account is Workspace:
  - `account.hd` set: Workspace;
  - `hd` null: consumer;
  - no `hd` kept: the stored address's domain is not gmail.com or googlemail.com;
  - no address: not counted.
- `server/src/integrations/google-apps/service.ts`: keep Google's `hd` from userinfo (already asked at connect) in the
  connection's `account` JSON. Drive asks for no identity scope, so a Drive share is judged by its address. No
  migration: `account` is an existing JSON column.
- Dead rows count as today. Dropping them would let an admin's password alone sign the team row in again with another
  account.
- Wording, in 6 languages: "your team connected a Google Workspace account" (`mfa.enrolSubGoogle`,
  `signIn.adminMfaGoogle`, `members.mfaMissing.descGoogle`). The note before Google opens (`google.mfaNotice`) says a
  Workspace account (a company address) turns it on and a personal @gmail.com one does not.
- Kept: #1068, where an admin's password reset or reset link drops the person's own Google tokens.
- Docs: decision `docs/decisions/20261205-admin-mfa-team-workspace-only.md` (truthful about CASA), the 20261204 Status
  line, `docs/CONNECTIONS.md`, `docs/features.ts`, `changes/admin-mfa-no-auto-google.md`.

Out: Drive asking for an identity scope to get `hd`; a migration; dropping dead rows.

## Steps

1. Plan (first commit).
2. `teamWorkspaceGoogleConnected` and its callers (`mfaPolicy`, `mfaRequired`, `GET /api/admin/admin-mfa`); keep `hd`
   on Google app sign-ins.
3. Texts in 6 languages, comments, docs, decision, changes note.
4. Tests, then `bun run typecheck`, `bun run check:prepush`, the auth/MFA and Google app unit tests, `tests/security`.

## Decisions

New: `docs/decisions/20261205-admin-mfa-team-workspace-only.md`. It narrows which team connections count in
[20261204-admin-mfa-team-google-only](../../decisions/20261204-admin-mfa-team-google-only.md).

## Risks

- A consumer Google account with a non-Gmail address, connected as a Drive share (no `hd`), counts as Workspace by its
  address. That is the safe side: it asks for the code. Written in the decision.
- CASA 3.3.1 may not accept admin MFA that is optional on teams without a team Workspace connection. Written in the
  decision.
- No migration; older builds ignore the extra `hd` key in `account`.

## Tests

`tests/unit/a-admin-mfa.test.ts`:
- a consumer team share (@gmail.com, @googlemail.com) and a team app with `hd: null` do not force it;
- a team app with `hd`, and an older one known by its company address, do;
- a personal Workspace connection never does;
- no address: not counted;
- dead team rows still count;
- the reset-drops test is unchanged.

`tests/unit/c-google-apps-team-broker.test.ts`: a team Gmail sign-in keeps `hd` and counts. Also `a-admin-mfa-opt-in`,
`a-admin-mfa-setup-entry`, `c-google-apps-team`, `a-google-login`, `web/test/unit/google-mfa-note.test.ts`,
`tests/security`.

## Result

Built as planned on `fix/admin-mfa-no-auto-google` (PR #1084, which first carried the "no Google trigger" version of
the same day and was reworked before review). Not built: `hd` for Drive shares (Drive has no identity scope).
