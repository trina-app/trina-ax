# Admin two-step sign-in: required only for teams with Google connected, trust a device 30 days

- Date (UTC): 2026-12-03 03:34
- Branch: `feat/admin-mfa-google`
- Status: done
- Where: server/src/auth (mfa.ts, service.ts, routes/auth.ts), server/src/admin/users.ts, shared/src/api,
  web/src (code step, Admin › Sign-in methods, Admin › Members, Settings › Security, Google connect), desktop/src/main.
  Why: the owner's decision of 2026-12-03 (CASA 3.3.1: admins who can reach Google data must use MFA), in the auth core
  where the policy already lives (see docs/REPOSITORY-RULES.md).
- Version impact: minor. A new policy level, a new "trust this device" choice and two new endpoints; nothing removed.

## Goal

The owner decided (2026-12-03): two-step sign-in (TOTP) for owners and admins is **mandatory only when the team uses
Google data through the service**. Teams without Google keep today's opt-in behaviour (hotfix #985). A device that
entered a code may be trusted for 30 days so the phone and desktop apps do not ask at every sign-in.

## Scope

In:
1. `mfaPolicy` gets the level `google` (order off < personal < team < google < server): every owner and admin is asked
   while the server holds any Google data connection: a member's own Drive (`drive_connections`), a Drive shared with
   the team (`drive_team_shares` with tokens), a Google app (Gmail, Calendar, Docs, Sheets: `integrations.google_app`
   with tokens), personal or team, direct or made through the service's broker. "Sign in with Google"
   (`login_identities`) does not count. One indexed EXISTS query, only for owners and admins.
   - Sessions that exist when Google is connected are asked at their next sign-in: the time Google was first seen
     connected is kept (`auth.adminMfaGoogleSince`, the oldest live connection's `created_at`); an unverified session
     created before it is not pending under the `google` rule (the `team` and `server` rules and a person's own
     authenticator still ask at once). Cleared when no connection is left.
   - Google removed: back to the team setting; people who enrolled keep being asked.
   - There is no self-removal of an authenticator today (owner reset and server CLI only); nothing to refuse.
2. Trusted device, 30 days (plan/admin-mfa-lighter Part A item 2): "Trust this device for 30 days" on the code step
   (ticked by default in the apps, not in a browser); only a TOTP code makes one; 32 random bytes, SHA-256 stored in
   `mfa_trusted_devices` (migration `138_a`); cookie `__Host-mfa_device` (HttpOnly, Secure, SameSite=Lax, Path=/,
   Max-Age 30 days; plain-http dev servers `mycel-dev-mfa_device`); absolute 30-day expiry; bound to the person; a new
   sign-in (every path goes through `AuthService.signIn`) with a live token of the same person counts as verified,
   audited `auth.mfa_trusted_device_used`. All of a person's devices end with every "end all sessions" event
   (`endUserSessions`: password change/reset, mfa reset by owner, CLI and tenant command, disable, delete, Google
   disconnect), a role change to member, and "Forget trusted devices" in Settings › Security. The desktop app's cookie
   mirror between its two team addresses copies it too.
3. Web: Admin › Sign-in methods › Security shows the switch on and read-only with the reason "Google connected";
   Admin › Members banner of owners/admins without an authenticator (already there, now also for `google`, with the
   reason); a notice when an owner or admin without an authenticator connects Google; Me exposes
   `session.mfaPolicy` for owners and admins. All strings in en, ko, ja, es, id, zh.
4. Decision `docs/decisions/20261203-admin-mfa-google.md`, `changes/admin-mfa-google.md`.

Out: Part B of plan/admin-mfa-lighter (step-up, effective role); the current gate stays. Passkeys.

## Steps

1. Plan (this file).
2. Migration, auth/mfa.ts (policy, Google check, trusted devices), service.ts signIn/endUserSessions/resolve/me,
   routes/auth.ts (trustDevice body, list/forget endpoints), admin users role change, admin-mfa answer.
3. shared/src/api contracts; web code step, Admin, Members, Settings, Google connect notice; i18n; desktop mirror.
4. Tests in tests/unit/a-admin-mfa.test.ts; typecheck, check:i18n, check:docs, check:prepush, area and web unit tests.

## Decisions

New `docs/decisions/20261203-admin-mfa-google.md` (supersedes, for servers with Google data, the opt-in default of
[20261202-admin-mfa-opt-in](../../decisions/20261202-admin-mfa-opt-in.md)).

## Risks

- Migration `138_a` (highest `_a` on dev: 137; no open PR uses 138_a). Additive.
- Lockout (v0.34.0): the code step and enrolment must be reachable on every sign-in path when the policy flips; tests
  cover password, Google sign-in, invite and the desktop app code.
- A grandfathered session (made before Google was connected) keeps working without a code until it ends (at most the
  30-day session life); stated in the decision.
- Six web languages; phone WebView and desktop keep the cookie (WebView shared cookies; Electron partition).

## Tests

`tests/unit/a-admin-mfa.test.ts`: policy per case (no Google, team Google, member's own Google, Google app, sign-in with
Google only, Google removed, env forced, demo), grandfathered sessions, lockout paths, trusted device (made only from
TOTP, 30 days absolute, other person ignored, each revoke event, cookie flags). `bun run typecheck`,
`bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, area unit tests, web unit tests.

## Result

Built as planned on `feat/admin-mfa-google`; decision
[20261203-admin-mfa-google](../../decisions/20261203-admin-mfa-google.md).

- `mfaPolicy` level `google` (`googleDataConnected`, `googleSince` kept in `auth.adminMfaGoogleSince`); sessions made
  before Google was connected are asked at their next sign-in; `Me.session.mfaPolicy`; `GET /api/admin/admin-mfa`
  answers `google`.
- Trusted devices: migration `138_a_mfa_trusted_devices.sql`, `trustDevice` / `useTrustedDevice` /
  `forgetTrustedDevices` in auth/mfa.ts, checked in `AuthService.signIn`, ended in `endUserSessions`, `resetMfa` and a
  role change to member; `GET`/`DELETE /api/me/mfa/trusted-devices`; audit actions
  `auth.mfa_trusted_device_added|used`, `auth.mfa_trusted_devices_forgotten`.
- Web: the code step's "Trust this device for 30 days", Admin › Sign-in methods reason, Admin › Members reason, Settings ›
  Security trusted devices and Forget, `GoogleMfaNote` before Google opens; six locales. Desktop: the cookie mirror
  copies the device cookie too.
- Differences: the cookie names live in `shared/src/api/auth.ts`, not `common.ts` (the Chrome extension bundles
  `common.ts`; a change there would need an extension release). There is no self-removal of an authenticator, so
  nothing to refuse under `google`. Forget is for all devices at once.

### Review change (2026-12-03)

The independent review found that the grace period for sign-ins made before Google was connected (`auth.adminMfaGoogleSince`)
could be reset by removing and adding Google again, after which a sign-in held at its code step did admin work without a
code. The grace period is removed: with Google connected every owner and admin sign-in without a code is held at its code
step on its next request, whenever it was made. Scope items at lines 26-29, the risk at line 67 and the Result line 83-84 above describe the
first draft; the decision file and auth/mfa.ts describe what ships.

