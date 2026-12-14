# CASA: multi-factor authentication for the administrative interface

Material for the assessor about CASA 3.3.1 ("administrative interfaces enforce MFA for all administrative accounts")
and the trusted-device cookie under 2.2.1, for the team server. Decisions:
[20261213-admin-mfa-passkey-sms](decisions/20261213-admin-mfa-passkey-sms.md), which restores the rule of
[20261205-admin-step-up-mfa](decisions/20261205-admin-step-up-mfa.md) with passkeys, the phone check and a fixed 30-day
trusted device. Plan: [20261213-0539-admin-mfa-passkey-sms](AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md). The
help page people read: [Two-step verification](site/use/settings-and-search.md#two-step-verification). The hosting
service's own console has its own check (trina-cloud, decision W-57); it is not described here.

## The rule

- **Who:** every owner and admin account. Members have no administrative interface and are never asked.
- **What:** the administrative interface is every contract endpoint with auth `admin`, `admin-reauth`, `owner` or
  `owner-reauth` (`server/src/http/route.ts` `enforceAuth`) and every in-process management action (`canManage` /
  `isManager`, for example a chat tool that manages a project). It answers an owner's or admin's sign-in only after that
  sign-in passed a second factor (`sessions.mfa_at`); before, `403` with
  `{"error":{"code":"forbidden","params":{"reason":"step_up_required"}}}`. The web app shows the "Confirm it's you
  before changing team settings" card in place of Admin.
- **When:** signing in never asks. The first factor is the password or Google sign-in; the second is asked when the
  person opens Admin or reaches an admin action, once per device per 30 days (trusted device, below).
- **Named exceptions**, each pinned by a contract tag and a test that walks every endpoint
  (`tests/unit/a-admin-step-up.test.ts`, `tests/unit/a-step-up-welcome-scope.test.ts`,
  `tests/unit/a-step-up-new-owner-walk.test.ts`):
  - `setup`: the owner's own Welcome endpoints, for the owner only, while the Welcome is not finished or dismissed, the
    owner has no method yet, and the team is less than 7 days old (`server/src/onboarding/welcome-open.ts`). Admins
    never get it.
  - `exempt-ai`: connecting the team's first AI, or signing the same ChatGPT account in again. A second connection,
    a change to who uses one, or a Claude sign-in again asks.
  - `member-view`: reads that ordinary screens make; without the check they answer only what a member would see.
  - `own`: the person's own Welcome state (its progress, the end screen seen, closing it).
- **Where it is on** (`server/src/auth/step-up-off.ts`): always on a server we host (`MYCEL_ADMIN_STEP_UP` is ignored
  there and the attempt is logged; no setting turns it off); on by default on a self-install that uses a Trina Google
  or Slack broker; off by default on other self-installs (`MYCEL_ADMIN_STEP_UP=on` turns it on). Demo and developer
  servers are off.

## Second factors

| Factor | How it is checked |
|---|---|
| **Passkey** (WebAuthn) | `@simplewebauthn/server`; the relying party is the team's own host (never a parent domain); user verification required, attestation `none`, ES256 and RS256; the challenge is 32 random bytes, single use, 5 minutes, bound to the sign-in, the person and the page's origin; a sign counter that does not go up marks the passkey suspect and refuses it (`server/src/auth/passkeys.ts`, migration `145_a`). The Android app's answers carry our app's signing-certificate origin and are accepted only for the asking page's host. |
| **Text-message check** (hosted servers, when the hosting service has it on) | Google Firebase phone verification on the hosting service's page `https://account.trina.app/phone-check`, framed by the team page. The team server signs a single-use ticket (5 minutes, this sign-in, the number, the purpose) with its tenant key, then fetches the result over its signed channel and compares the number's keyed hash. The team server never makes, sends or sees a code (`server/src/auth/sms.ts`, `shared/src/cloud-protocol/sms.ts`). |
| **Authenticator app** (TOTP, RFC 6238) | HMAC-SHA1, 6 digits, 30-second steps, one step of drift, a step accepted once; the secret is AES-256-GCM sealed with the server's credentials key (`server/src/auth/mfa.ts`). |
| **Google 2-Step Verification** | A Google id_token for the linked account whose `amr` contains "mfa" with a recent `auth_time` (`server/src/auth/google-login.ts`). |
| **Recovery codes** | Ten, made with the first factor and shown once; about 50 bits each, stored only as salted scrypt; each works once; a recovery code never trusts a device. |

The card offers a passkey and "Text me a code" first; the authenticator app and Google are under "Other ways". "Text me
a code" shows only while the hosting service has the phone check on. A device that cannot make a passkey opens on "Text
me a code" when it shows, otherwise on the authenticator app; a number the hosting service cannot text also opens on
the authenticator app. The first factor of a person with none is added after their password again (or a Google check); the owners and
the person are told. Adding a factor later needs a check from the last 10 minutes (`STEP_UP_RECENT_MS`), so a sign-in
left open, or kept by a trusted device, cannot quietly gain one.

**Text messages and NIST SP 800-63B.** SMS is a restricted authenticator: allowed when a non-restricted one is offered
too. The passkey and the authenticator app are always offered with it. Caps on the team server: per person 3 checks a
minute, 5 an hour, 10 a day (`SMS_PER_MINUTE`, `SMS_PER_HOUR`, `SMS_PER_DAY`). On the hosting service, per number and
team 1 text a minute, 5 an hour, 10 a day; per team a fifth of the daily total, at most 50 (trial and Free plan teams at most 10); 3 texts per ticket;
per country and in total a day (default 30), enforced in Google's `beforeSmsSent` function (fails closed), Google's region allow list and reCAPTCHA SMS defense, and
a budget switch that turns texts off. A paused number still counts as the person's factor, so nobody falls back to
trust on first use.

## Wrong codes

Wrong authenticator codes never end a sign-in. After 5 in one sign-in the next code waits (`429`, reason
`step_up_wait`, up to 15 minutes); after 10 in one sign-in, or 10 from the person's untrusted devices within 15
minutes, the authenticator step locks for 15 minutes (`429`, reason `step_up_locked`) and the owners get a notice.
Recovery codes have their own limit (5 wrong in 15 minutes per sign-in). Limits also count per network
([20261203-mfa-code-limits-per-network](decisions/20261203-mfa-code-limits-per-network.md)).

## 2.2.1: the trusted device cookie

- `__Host-mfa_device`: HttpOnly, Secure, SameSite=Lax, Path=/, no Domain; `Max-Age` 30 days.
- Value: 32 random bytes (`crypto.randomBytes`), base64url. The server stores only its SHA-256 with the person, the
  method that trusted it (`passkey:<id>`, `sms:<id>`, `totp`, `google`) and the user agent, bound to the person's
  password hash and linked Google account.
- A **fixed 30 days** from the check that trusted it; use does not extend it. It ends at once when that method is
  removed, on a password change or reset, a factor reset, a role change, the account disabled or deleted, "End
  sign-ins" by the owner, and "Forget all" in Settings. A recovery code never trusts a device. People on a shared
  computer tick "This is a shared computer" and no cookie is set.
- It never authenticates by itself: it only stands in for the second factor of a session that already proved the
  password or Google.

## Recovery

A person with one factor left uses it and manages the others in Settings › Security & devices › Two-step verification
(a passkey or a number that is the last factor cannot be removed). A person who lost every factor is reset by the team
owner (Admin › Members & invites, with the owner's password), by the server's operator (`mycel-ctl mfa-reset`), or on
a hosted team by our operators after an identity check: [MFA-RESET.md](MFA-RESET.md). A reset removes every factor,
ends trusted devices and sign-ins, and is audited (`auth.mfa_reset`).

## Assessor walkthrough

On the hosted test team, from the release tag, with a test **admin** who signs in with a password and has no factor
yet, on a team whose owner finished the Welcome:

1. Sign in with the password: the app opens; nothing is asked.
2. Open Admin: the "Confirm it's you before changing team settings" card instead of the page. `GET /api/admin/users`
   with the session cookie answers `403` `step_up_required`.
3. **Use a passkey** (Chrome on a Mac: the password once, then the Touch ID sheet), then the ten recovery codes, shown
   once. Admin opens; `GET /api/admin/users` answers `200`.
4. Another browser: sign in; Admin asks again (trust is per device). DevTools shows the `__Host-mfa_device` flags.
5. Run once the phone check is enabled. A second test admin: **Text me a code** with a test number (digits hidden in the capture); "Other country" shows
   "We can't text this number yet".
6. Wrong authenticator codes: the wait and the lock messages.
7. As the owner: Admin › Members & invites › the test admin's menu › "Reset two-step verification": the admin is signed
   out; their next Admin visit starts the first set-up again.
8. A member: nothing is asked anywhere. A new owner's sign-up, Welcome and first AI connection: nothing is asked.

## Evidence to capture

1. The decisions and code paths above, and the test runs: the contract walk and role-check guard
   (`tests/unit/a-admin-step-up.test.ts`), passkeys (`tests/unit/a-passkeys.test.ts`,
   `tests/security/step-up-passkey.test.ts`), the phone check (`tests/security/step-up-sms.test.ts`,
   `tests/unit/a-admin-step-up-sms.test.ts`), the new-owner walk (`tests/unit/a-step-up-new-owner-walk.test.ts`).
2. HTTP traces from the test team (redacted): admin endpoints `403` before the check, `200` after.
3. Screenshots (English, 1440 and 390 wide): the card, the passkey sheet, the text check, the recovery codes, Settings ›
   Security & devices › Two-step verification, the owner's reset.
4. Audit rows: `auth.mfa_verified` (with `method`), `auth.mfa_passkey_added`, `auth.mfa_passkey_removed`,
   `auth.mfa_sms_added`, `auth.mfa_trusted_device_used`, `auth.mfa_trusted_devices_forgotten`, `auth.mfa_locked`,
   `auth.mfa_reset`.
5. A response header capture of the device cookie.
6. The hosted-server version list at the time of the assessment.
