# Owner can reset two-step verification for a passkey-only or phone-only person

- Date (UTC): 2026-12-14 04:13
- Branch: `fix/admin-mfa-reset-any-method`
- Status: done
- Where: server/src/auth, server/src/routes/admin.ts, web settings, i18n. Why: a release blocker in the admin
  two-step check (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a backward-compatible fix; the reset item shows where it was promised (docs/MFA-RESET.md)

## Goal

Admin › Members shows the owner "Reset two-step verification" only for people in `mfaOn`. `mfaOn` lists Google-seen
people and authenticator-app people only, so an admin whose only way to confirm is a passkey or a text number cannot
be reset, though docs/MFA-RESET.md promises a reset for a lost passkey.

## Scope

In:
- `mfaOn` also lists people with any passkey (`user_webauthn`, 145_a) or a verified text number (`mfa_sms`, 141_a). One
  query in `auth/mfa.ts` (`usersWithStepUpMethod`), used by the route.
- `resetMfa` already removes passkeys, the number, recovery codes, trusted devices and the step-up: unit tests prove it
  for a passkey-only and a phone-only person (nothing left after).
- API summary of `resetUserMfa` names passkeys and the phone number; API docs regenerated if needed.
- Recovery-code lines ("if you lose your phone") made method-neutral in all 6 languages.
- Settings › Two-step verification on a phone (390 px): the passkey, number and trusted-device descriptions wrap in full
  instead of ending in an ellipsis after two lines.

Out: any change to how a reset works or who may do it.

## Steps

1. `usersWithStepUpMethod(db)` in `server/src/auth/mfa.ts`; `mfaOnOf` in `routes/admin.ts` uses it.
2. Unit tests in `tests/unit/a-admin-mfa-manage.test.ts`.
3. API summary, i18n lines, `PhoneListRow` `wrap="all"`.
4. typecheck, check:prepush, area unit tests.

## Decisions

None.

## Risks

No migration. Owner-only list; the reset path itself is unchanged. Wording in 6 languages (ko 해요체).

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/a-admin-mfa-manage.test.ts` and the other `a-*mfa*`,
`a-passkeys`, `a-admin-step-up*` tests, i18n word tests.

## Result

Built as planned in https://github.com/trina-app/trina-ax/pull/1490. Added after the review: the other lines that
spoke of a lost phone or the authenticator app only (the reset dialog, "lost everything" help, the recovery-code file
note, the reset notice) are method-neutral too, and removing your own authenticator app is told as its own notice
(`signin_mfa_app_removed`) instead of as a reset. The test also checks the known networks, the step-up lock and that a
number still being confirmed does not count.
