# CASA: multi-factor authentication for the administrative interface

The material for the assessor about CASA 3.3.1 ("administrative interfaces enforce MFA for all administrative
accounts") and the session cookie under 2.2.1. Decision: [20261205-admin-step-up-mfa](decisions/20261205-admin-step-up-mfa.md).

## Reply to 3.3.1 (draft; replaces item 3 of the earlier comment)

> Every owner and admin account must pass a second factor before any administrative function answers. Sign-in itself
> asks for a password or Google; the administrative interface (every endpoint and in-process action that manages the
> team: people and roles, groups, connections, credentials, settings, billing, updates, backups, plugins, audit) answers
> an owner's or admin's session only after that session passed a second factor, and refuses it with 403 before. The
> check is one rule on the server (`server/src/http/route.ts` enforceAuth for every administrative endpoint,
> `canManage` / `isManager` for in-process actions, pinned by a contract test over every endpoint and a test that
> refuses new role checks that bypass it). Factors: an authenticator app (TOTP, RFC 6238) with single-use recovery
> codes, or Google's own 2-Step Verification proven by the `amr` and `auth_time` claims of a Google id_token for the
> linked account. A verified device is remembered with a random token (only its hash stored) that ends after 30 days
> without use, and at once on a password change, a factor reset, a role change or a sign-out of all devices. Wrong
> codes are limited per session, per person and per network. The owner's own first-run setup screens are the only
> administrative screens before the factor: for the owner only, and only until the setup is finished or dismissed, the
> owner has a method, or 7 days after the team was made, whichever comes first. There is no configuration that
> turns the factor off on a server we host or that uses our Google client.

## Assessor walkthrough

On the test team (qa.trina.app), whose owner's Welcome is finished, with a test **admin** account that signs in with a
password and has no two-step method yet. (Use an admin, not the owner of a new team: during the owner's first-run setup,
at most 7 days and only until the owner has a method or finishes the Welcome, the owner's own setup screens answer
before the factor, so `GET /api/admin/users` would answer 200 there.)

1. Sign in as the test admin with the password: the app opens; no second factor is asked.
2. Open Admin (any page): the "Confirm it's you" screen opens instead of the page. Call any admin endpoint with the
   session cookie, e.g. `GET /api/admin/users`: `403` with `{"error":{"code":"forbidden","params":{"reason":"step_up_required"}}}`.
3. The account has no method yet: the screen leads through the forced first enrolment (the password again, an
   authenticator app, a 6-digit code, ten recovery codes to save). After it, the admin page opens and
   `GET /api/admin/users` answers `200`.
4. Sign out; sign in again on another browser (no device cookie): the app opens; Admin asks for the code again.
5. Enter wrong codes: after 5 wrong codes in one sign-in within 15 minutes, that sign-in's next tries answer `429`
   (`rate_limited`, with `Retry-After`) until the 15 minutes pass, and the owners get a notice. After 10 wrong codes in
   that sign-in in all, its authenticator step-up locks for 15 minutes (`429`, reason `step_up_locked`); 10 wrong codes
   of the person within 15 minutes, across sign-ins from devices they have not trusted, lock the person's step-up the
   same way. The rest of the app keeps working. Confirm with Google steps up at once. A recovery code shares the
   per-sign-in limit (5 tries per 15 minutes), so it works from another sign-in at once, or from this sign-in once
   its 15 minutes have passed; neither lock stops it.
6. As the owner: Admin › Members › the test admin › "Reset two-step verification" (the owner's password again; only
   the owner can): every session of the test admin ends; on the next sign-in, Admin asks for a first enrolment again.
7. With a Google test account linked (2-Step Verification on): sign in with Google; Admin opens without a code. With
   2-Step Verification off on that Google account: Admin asks for a code (Google's `amr` has no "mfa").

## 2.2.1: the trusted device cookie

- `__Host-mfa_device`: HttpOnly, Secure, SameSite=Lax, Path=/, no Domain; `Max-Age` 30 days, re-issued at most hourly
  while the device is used.
- Value: 32 random bytes (`crypto.randomBytes`), base64url. The server stores only its SHA-256 with the person, the
  device kind and the user agent, bound to a hash of the person's id, password hash, authenticator enrolment and linked
  Google account.
- It never authenticates by itself: it only stands in for the second factor of a session that already proved the
  password or Google. It ends after 30 days without use, and at once with the events listed above.

## Federated `amr` (Google)

- Google sends `amr` and `auth_time` only for a client with "Authentication strength claims" and "Session age claims"
  turned on (Google Auth Platform › Settings › Advanced). **Release gate:** both are on for our client before the
  release that uses them; a screenshot of the setting is part of this evidence.
- This needs our verified client: hosted servers use it directly or through the hosting service. A self-hosted
  server's own client usually cannot (and is outside our CASA scope): its admins use the authenticator app.
- Accepted: `amr` containing "mfa" with an `auth_time` no older than 30 days at sign-in, or 5 minutes on "Confirm with
  Google". Absent `amr` or `auth_time` is never MFA. `hwk` / `swk` alone do not count until the real-account test shows
  "mfa" with them.

## Evidence to capture before the assessment

1. The decision and the code paths above, and the test runs (contract table test, role-check guard, step-up tests,
   `tests/security`).
2. HTTP traces from qa.trina.app (redacted): an owner without the step-up calling three admin endpoints (403), then
   after a code (200).
3. Screenshots (English, 1440 and 390 wide): the step-up screen (code, Google, recovery), the first-enrolment flow,
   Settings › Two-step verification, Admin › Members "Reset two-step verification".
4. Audit log extracts: `auth.mfa_enrolled`, `auth.mfa_verified`, `auth.mfa_trusted_device_used`,
   `auth.mfa_trusted_devices_forgotten`, `auth.mfa_locked`, `auth.mfa_reset`.
5. Google: the console screenshot of both Advanced settings, and decoded (redacted) id_token claims of a 2-Step-on, a
   2-Step-off and a security-key account with the step-up outcome of each.
6. A response header capture of the device cookie.
7. The hosted-server version list at the time of the assessment (all on 0.39.0 or later).
8. Phase 1b only: the SMS notice screenshot, the provider keys only on the hosting service, and the real delivery test
   to SKT, KT and LG U+ numbers.
