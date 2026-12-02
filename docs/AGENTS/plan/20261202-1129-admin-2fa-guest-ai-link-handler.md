# Two-step sign-in: save and renew recovery codes; guests without AI are not a warning; test copies leave link handlers alone

- Date (UTC): 2026-12-02 11:29
- Branch: `fix/admin-2fa-guest-ai-link-handler`
- Status: in progress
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

(to fill in)
