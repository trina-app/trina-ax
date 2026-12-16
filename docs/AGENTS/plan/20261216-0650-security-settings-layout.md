# Security & devices: one row pattern, one dialog footer, two steps to add an authenticator app

- Date (UTC): 2026-12-16 06:50
- Branch: `fix/security-settings-layout`
- Status: done
- Where: `web/`. Why: layout and wording faults the owner saw on Settings › Security & devices and in its dialogs (see docs/REPOSITORY-RULES.md)
- Version impact: patch, layout and words of existing screens, no new behaviour (see docs/RELEASE-CI.md "Version numbers")

## Goal

Settings › Security & devices and every dialog it opens read as one system. Found by walking each state (passkey add,
duplicate, cancelled, failed; the authenticator steps and a wrong code; recovery codes; trusted devices; text messages;
"Confirm it's you" with each method) at 1040 and 390 px:

- The password fields run across the whole column.
- A passkey's Remove stands alone, left of the other rows' buttons: the list is inside the row's description, which the
  column of the Add button narrows.
- "This device already has a passkey ... use it to confirm" in red, where nothing is wrong and nothing needs confirming.
  A closed system sheet is red too.
- The dialogs end in a full-width bar inside the body; every other dialog of the app has Cancel and one button in its
  footer. "I have the app" is a statement; the store links on a computer open a store there, for an app that goes on the
  phone. The other ways and "Previous step" are in the accent colour, beside the accent button.
- Three steps and a step bar for what is two things to do; the setup key is always on screen; ten boxes around ten codes.
- With no trusted device: a line that ends in a colon, "none", and a dead button.

## Scope

In:
- `ChangePasswordForm` (pages/Auth.tsx) in Settings: the settings' text field width (288 px) from 768 px.
- `TwoStepSignIn`: the passkeys in `SettingRow`'s existing `belowFull` area, Remove as the other rows' Remove; a calm
  note for "already registered" (new line `settings.twoStep.passkeyExists`) and for a closed sheet, gone on the next
  press; a failure stays red.
- `stepup/FlowActions.tsx`: the buttons of a step go to the dialog's footer (`ModalFooter`); on the Admin page they stay
  in the column. Used by every step-up dialog.
- `AuthenticatorSetup`: two screens (get the app; scan and type the code), no step bar.
- `RecoveryCodes`: one quiet panel for the ten codes.

Out: API calls, what needs a confirmation, the Admin step-up page's layout, password and key fields in other dialogs and
admin forms.

## Steps

1. Pictures before. 2. The changes. 3. The same pictures after, e2e checks of widths, edges and footers. 4. Checks, PR.

## Decisions

[20261216-step-up-dialogs](../../decisions/20261216-step-up-dialogs.md)

## Risks

A submit button outside its form (it names the form; Enter and a press are both tested). Long words (Spanish) in the
footer at 390 px. The QR code and the code field on one phone screen: the sheet scrolls, its footer stays in sight.

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit tests, the two-step, auth, google-login, settings and a11y e2e,
pictures at 1440, 1040, 1000 and 390 px in light and dark, Korean and Spanish, with 0, 1 and 2 passkeys.

## Result

Built as above. PR: https://github.com/trina-app/trina-ax/pull/1526
