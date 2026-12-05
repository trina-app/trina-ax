# Two-step sign-in for owners and admins is optional again: no automatic Google trigger

- Date (UTC): 2026-12-05 00:07
- Branch: `fix/admin-mfa-no-auto-google`
- Status: in progress
- Where: server/src/auth, shared/src/api, web. Why: the sign-in policy and its screens live there (see docs/REPOSITORY-RULES.md)
- Version impact: patch: fewer owners and admins are asked for a code; no endpoint, setting or migration is added
  (one optional answer field and one enum value that only the removed rule set are dropped)

## Goal

Owner decision (2026-12-05): two-step sign-in for owners and admins must not be forced because the team has a Google
connection, not even a team-level one (a team Gmail, a Drive shared with the team). One team Google connection is not
"the whole team on Google Workspace". It stays optional. It becomes required only when:

- the person set up an authenticator themselves (`personal`);
- the owner turns on "Require two-step sign-in for owners and admins" (`auth.adminMfa`, `team`);
- the server's environment sets `MYCEL_ADMIN_MFA=required` (`server`).

## Scope

In:
- Remove the `google` policy level and `teamGoogleConnected` from `server/src/auth/mfa.ts` (`mfaPolicy`,
  `mfaRequired`, `asksAllAdmins`, header comment).
- `GET/PUT /api/admin/admin-mfa`: drop the `google` field (server `routes/admin.ts`, `shared/src/api/admin.ts`).
- `Me.session.mfaPolicy`: drop `'google'` (`shared/src/api/auth.ts`, `auth/service.ts`).
- Web: delete `GoogleMfaNote` (team Drive and team Google app dialogs) and its unit test; the code step, Admin ›
  Sign-in methods and Admin › Members lose their Google wording. Keys `google.mfaNotice`, `mfa.enrolSubGoogle`,
  `signIn.adminMfaGoogle`, `members.mfaMissing.descGoogle` removed in all six languages.
- Tests: the Google-trigger tests in `tests/unit/a-admin-mfa.test.ts` become "a team Google connection does not ask";
  `a-admin-mfa-opt-in.test.ts` answers lose `google`.
- Docs: `docs/CONNECTIONS.md`, `docs/features.ts`, comments that point at the old decisions.
- Decision `docs/decisions/20261205-admin-mfa-optional-no-google-trigger.md`; old ones marked superseded.
- `changes/admin-mfa-no-auto-google.md`.

Kept (owner did not object): an owner's or admin's password reset, reset link (made and used) still drops the
person's own Google tokens (`takePersonalGoogle`, audit `user.google_data_dropped`), and its tests.

Out: the trusted-device part, recovery codes, code limits (unchanged).

## Steps

1. Plan (this commit).
2. Server + shared API + web + i18n + tests.
3. Decision, docs, changes note.
4. `bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, the auth/MFA unit tests,
   `web/test/unit`, `tests/security`.

## Decisions

New: `docs/decisions/20261205-admin-mfa-optional-no-google-trigger.md`. Supersedes the Google-trigger parts of
`20261203-admin-mfa-google.md` and `20261204-admin-mfa-team-google-only.md` (their trusted-device and
reset-drops-personal-Google parts stay).

## Risks

- Security: owners and admins of a team with a team Google connection are no longer asked unless enrolled or the
  switch is on. That is the owner's decision; `auth.adminMfa` and `MYCEL_ADMIN_MFA=required` still force it.
- Older clients: responses are not parsed with the schemas, so an older app never sees `google` from this server and a
  newer one simply treats an older server's `'google'` as an unknown policy (no Google wording).
- No migration.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/a-admin-mfa*.test.ts`, the Google reset tests in
`tests/unit/c-google-apps-team.test.ts`, `web/test/unit`, `tests/security`.

## Result

Filled in at the end.
