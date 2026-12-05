# Two-step sign-in for owners and admins is opt-in

- Date: 2026-12-02
- Status: superseded by [20261205-admin-step-up-mfa](20261205-admin-step-up-mfa.md)
- Supersedes: "every owner and admin has a second factor" in
  [20261202-casa-admin-mfa-uploads](20261202-casa-admin-mfa-uploads.md) (3.3.1); everything else of 3.3.1 (how the
  code is checked, stored and recovered, what a pending sign-in reaches) stays
- Branch: fix/admin-mfa-opt-in (the owner: the team cannot work since 0.34.0; no forced second factor now)

- **Ask:** since 0.34.0 every owner's and admin's sign-in waits at the code step before anything works. The owner wants
  no forced two-step sign-in now.
- **Rule:** one policy decides who is asked (`server/src/auth/mfa.ts` `mfaPolicy`, `mfaRequired`), read by every place
  that decides "pending" (`session.mfaPending` and `Me.session.mfa`, which enforceAuth, the realtime hub, downloads,
  `mayGrantAdmin`, the Chrome side panel and the web code step follow):
  - default (`personal`): nobody is asked, except a person who set up an authenticator (their own choice; owners and
    admins may still set one up);
  - `team`: the owner turned on "Require two-step sign-in for owners and admins" (Admin › Sign-in methods ›
    Security, setting `auth.adminMfa`). Turning it on needs the password again; turning it off needs the password and a
    sign-in that entered its code. Audited `auth.admin_mfa_set`. Only that endpoint writes it; a restore keeps the
    current value (`system/backup.ts` SERVER_OWN_SETTINGS), except a restore onto a server with no live database
    (a new install), which resets it to off;
  - `server`: `MYCEL_ADMIN_MFA=required` (spaces and case ignored) in the server's environment asks every owner and
    admin, whatever the setting. Only the environment sets it; nothing at runtime lowers it. Any other non-empty value
    is ignored with a warning at start-up;
  - demo servers, a developer's own server and unit-test harnesses: nobody (unchanged).
  Pending is worked out per request, so a sign-in left pending by the old rule is usable at once after the update.
- **CASA impact:** 3.3.1 is met only where the policy is `team` or `server`. For a CASA scan or revalidation, set
  `MYCEL_ADMIN_MFA=required` on the assessed servers (the hosted ones); no code change is needed. Until then the
  assessed servers do not enforce it.
- **Why:** the forced step stopped the team's daily work; the owner chose speed now and CASA enforcement by switch.
- **Left out:** trusted devices for 30 days and step-up for admin work only (plan/admin-mfa-lighter); removing one's
  own authenticator without an owner or the server CLI.
