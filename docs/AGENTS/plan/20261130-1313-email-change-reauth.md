# Changing one's own e-mail asks for the password again

- Date (UTC): 2026-11-30 13:13
- Branch: `fix/email-change-reauth`
- Status: done
- Where: server (`routes/auth.ts` PATCH /api/me), shared (`UpdateMeBody`), web (Settings › Profile). Why: the e-mail is
  a sign-in name (users.ts signInUser), so changing it is an account-security change like the password.
- Version impact: patch (a security fix: PATCH /api/me refuses an e-mail change without the re-check; older apps never
  sent e-mail changes, the web page that does ships with the server)

## Goal

A security assessment (Google OAuth CASA, requirement 2.4.1 / ASVS "re-authenticate before changing an
authentication factor or identifier") found that PATCH /api/me changes a signed-in person's e-mail with the session
alone. The e-mail signs the account in, so someone at an unlocked browser, or with a stolen session cookie, could
change it and then use it. After this change an e-mail change needs the current password, the same re-check the
other sensitive changes use (auth/reauth.ts `requireReauth`).

## Scope

In:
1. `UpdateMeBody` takes the re-check fields (`password` or `reauthFlow`, shared `ReauthFields`).
2. PATCH /api/me: when `email` is sent and differs from the stored one (a new address, a first one, or taking it away),
   `requireReauth` runs before anything else about the e-mail (so the 409 "address taken" and the 429 tries cannot be
   reached without it). Missing: 400 with `body.password: required`; wrong: 403 `body.password`, counted on the
   person's re-check limit (locks like other wrong passwords). Name, language, theme and other preferences need no
   re-check; sending the same e-mail needs none.
3. Accounts with no password (made with Google): the existing Google check (`reauthFlow`, a fresh Google sign-in of
   the same connected Google account in this session, within 5 minutes, once). Safe default: they never change their
   e-mail with the session alone; in the desktop and phone apps, where the Google check cannot run, the dialog says to
   use a browser (as every other re-check).
4. Web, Settings › Profile: Save with a changed e-mail opens the re-check dialog (ReauthDialog: password, or the Google
   line); a wrong password stays in the dialog. The other fields save as before.
5. Copy: one title and one sentence, in all six languages.

Out: Admin › Members editing someone else's e-mail (an admin action, already behind the admin's session rules).

## Steps

1. Contract, server check, tests (tests/unit, tests/security).
2. Web dialog, mock server, i18n.
3. `bun run typecheck`, `bun run check:prepush`, the auth unit tests, the web unit tests.

## Decisions

none (follows docs/decisions/20261122-google-reauth.md)

## Risks

Existing tests that change an e-mail with the session alone now send the password. No migration.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, tests/unit (a-login-email, a-guests-email,
a-google-reauth, new a-email-change-reauth), tests/security (new email-change-reauth), web unit tests.

## Result

Built as planned. PATCH /api/me runs `requireReauth` when the e-mail differs from the stored one, before the
guest/taken/hourly checks; the web Profile asks in `ReauthDialog` (Ask registry entry `ui.settings.profile.emailReauth`
in docs/ASKS.md). Also: the b-harness test sessions check a password a test gives (its people have none), so the two
Slack tests that change an e-mail through Settings › Profile can send one. Tests: tests/unit/a-email-change-reauth,
a Google-check case in a-google-reauth, tests/security/email-change-reauth, web/test/unit/profile-email-reauth;
existing e-mail tests send the password.
