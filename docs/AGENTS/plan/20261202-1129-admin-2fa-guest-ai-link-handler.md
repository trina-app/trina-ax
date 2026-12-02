# Two-step sign-in: save and renew recovery codes; guests without AI are not a warning; test copies leave link handlers alone

- Date (UTC): 2026-12-02 11:29
- Branch: `fix/admin-2fa-guest-ai-link-handler`
- Status: done
- Where: server/src/auth, server/src/credentials, shared/src/api, web/src/pages, desktop/src. Why: three findings of
  the 2026-12-02 full audit (items 13, 14 and the internal P1 "test copy registers the link handler").
- Version impact: minor — a new endpoint (`POST /api/me/mfa/recovery-codes`) and a new Settings › Security section.

## Goal

1. An owner or admin who enrols an authenticator can copy or download the ten recovery codes, and later sees in
   Settings › Security that two-step sign-in is on, how many recovery codes are left, and can make new codes (after the
   password again, or a Google check for an account without one). The old codes stop working at once.
2. Admin Home and Members stop warning "no AI" for a guest who was invited without AI (the default). A guest who was
   given Team AI or their own login and cannot use it is still a warning.
3. A copy of the Mac app that is not the installed one (a dev/test copy with `MYCEL_DESKTOP_USER_DATA`, a mounted dmg,
   a build folder) never registers itself as the `trina-ax:` link handler.

## Scope

In: recovery codes screen (Copy, Download .txt, "I saved them" enabled after one of them or a short wait), a
"Two-step sign-in" section in Settings › Security (computer and phone layouts), the regenerate endpoint with re-auth,
`withoutAi` skipping guests whose AI is "none", the desktop registration guard.
Out: turning two-step sign-in off. It is required for every owner and admin (CASA 3.3.1) and nobody else is asked for
it, so no account may turn it off; the section says so. Changing the phone is still a reset by the owner
(Admin › Members) or `mfa-reset` on the server.

## Steps

1. Contract `regenerateMfaRecoveryCodes` (admin-reauth: owner/admin, a verified second factor, password or Google
   check), `regenerateRecoveryCodes` in auth/mfa.ts (one transaction, old codes deleted), audit
   `auth.mfa_recovery_renewed`.
2. Web: `RecoveryCodes` component (list, Copy, Download, done), used by MfaGate and the Settings section.
3. `withoutAi`: a guest whose guests row says `ai = 'none'` is skipped; contract doc updated.
4. Desktop: `registersLinkHandler` false with `MYCEL_DESKTOP_USER_DATA`; macOS `lsregister -f` only for a bundle in
   /Applications or ~/Applications and not with that variable.
5. Unit tests for all three, e2e for the codes screen and the Settings section, ui-polish 1440/390 ko/en.

## Decisions

None new. Follows docs/decisions/20261202-casa-admin-mfa-uploads.md (recovery codes shown once, only hashes stored)
and docs/decisions/20261122-google-reauth.md (re-checks).

## Risks

Security: the new endpoint hands out new working codes, so it needs the full admin-reauth gate (role, verified second
factor, password re-entry with the re-check limit). The codes are never logged or audited. No migration.

## Tests

`bun run typecheck`, unit tests for mfa, no-AI, desktop link handler, e2e for the codes screen and Settings.

## Result

- `POST /api/me/mfa/recovery-codes` (admin-reauth) and `renewRecoveryCodes`; audit `auth.mfa_recovery_renewed`
  (never the codes). Shared `RecoveryCodes` (Copy, Download .txt, a warning in place before leaving without either: no new confirm dialog) used by the
  enrolment screen and the new Settings › Security › Two-step sign-in section (computer rows, phone list group).
- Added from the deep server review (P2-1): a sign-in at its code step (`mfaPending`) may no longer change the password;
  only a temporary-password sign-in's forced change passes there (http/route.ts `mfaPendingMay`). Tests in
  tests/unit/a-admin-mfa-manage.test.ts.
- Enrolment at first sign-in (trust on first use) is left as it is: an owner or admin who has no authenticator yet has
  no verified sign-in to come from, and a password re-check proves nothing more than the sign-in did. Someone with the
  leaked password of a not-yet-enrolled admin can still enrol first; the real person then sees a code step for an app
  they never added and the owner resets it (Admin › Members) or `mfa-reset` on the server. Follow-up proposed: tell the
  person and the owner when an authenticator is added, and show the owner which admins have not enrolled yet.
- Asked by the coordinator after the TOFU finding: two-step changes (enrolled, new codes, reset by the owner or on the
  server) record a sign-in change notice (`notifySignInChange` with `owners`): the person and the owners, and every
  admin when the account is an owner's. No e-mail: this server sends no notification mail (Activity only).
  `GET /api/admin/users` gains `mfaMissing` (active owners and admins without a confirmed authenticator); Admin ›
  Members shows them with "Copy reminder" (a message with the team address). A reminder inside the app would wait
  unseen: until they enrol they reach nothing but the code step.
- `withoutAi` skips guests whose AI is "none"; Admin Home and Members follow.
- Desktop: `macRegistersBundle` (desktop/src/common/link-handler.ts) gates `lsregister -f`: packaged, in
  /Applications or ~/Applications, no `MYCEL_DESKTOP_USER_DATA`. Windows and Linux unchanged (they register the
  installer's fixed path; the Linux install check runs the installed .deb with its own data folder and expects the
  handler).
