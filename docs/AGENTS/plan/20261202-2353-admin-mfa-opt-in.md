# Two-step sign-in for owners and admins: opt-in, off by default (hotfix)

- Date (UTC): 2026-12-02 23:53
- Branch: `fix/admin-mfa-opt-in`
- Status: in progress
- Where: server/src/auth/mfa.ts, auth/service.ts, routes/auth.ts, routes/admin.ts, system/backup.ts,
  shared/src/api/admin.ts, web/src/pages/admin/SignInMethods.tsx, web/src/i18n. Why: since 0.34.0 every owner's and
  admin's sign-in is pending until an authenticator code is entered (#935, CASA 3.3.1); the owner says the team cannot
  work and wants no forced second factor now (see docs/REPOSITORY-RULES.md).
- Version impact: patch. A live-outage fix: the forced step goes back to opt-in; one new owner setting and one
  environment variable, nothing removed from the API.

## Goal

Owners and admins sign in without a code again by default, right after the update, with no new sign-in. The second
factor stays for people who set it up, for teams whose owner turns it on, and for servers that must have it (CASA).

## Scope

In:
1. `mfaPolicy(ctx)` in auth/mfa.ts: `off` (demo, dev, unit-test harnesses), `personal` (default), `team` (setting
   `auth.adminMfa` = true), `server` (`MYCEL_ADMIN_MFA=required` in the environment). `mfaRequired(ctx, role, userId)`:
   owners/admins under `team`/`server`, anyone with a confirmed authenticator otherwise. It is the one input of
   `session.mfaPending` and `Me.session.mfa` (auth/service.ts), which enforceAuth, the realtime hub, downloads,
   `mayGrantAdmin`, the Chrome side panel and the web `/mfa` gate already follow. Pending is worked out per request, so
   sessions pending under the old rule are usable at once.
2. Owners and admins may still set up an authenticator themselves (`mfaEligible`).
3. Owner endpoints `GET/PUT /api/admin/admin-mfa` (owner-reauth); turning it off also needs a verified sign-in;
   audited `auth.admin_mfa_set`. The setting is a server-own setting: a restore keeps the current value.
4. Admin › Sign-in methods: a "Security" section with the switch, in all six languages.
5. `mfaMissing` (Admin › Members banner) only under `team`/`server`.
6. Decision file, changes file; tests.

Out: trusted devices and step-up (plan/admin-mfa-lighter), a self-service "remove my authenticator", setting the
variable on hosted servers (deploy side).

## Steps

1. Plan (this file). 2. Policy + endpoints + UI + i18n. 3. Tests (tests/unit/a-admin-mfa-opt-in.test.ts; the old
MFA tests run with the setting on). 4. typecheck, check:prepush, MFA unit tests, tests/security. 5. PR into dev.

## Decisions

docs/decisions/20261202-admin-mfa-opt-in.md
