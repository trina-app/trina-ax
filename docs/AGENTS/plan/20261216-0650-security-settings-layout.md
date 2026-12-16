# Security settings: password fields at the settings width, a passkey's Remove in the actions' column

- Date (UTC): 2026-12-16 06:50
- Branch: `fix/security-settings-layout`
- Status: in progress
- Where: `web/`. Why: two layout faults the owner saw on Settings › Security & devices (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a layout fix with no new behaviour (see docs/RELEASE-CI.md "Version numbers")

## Goal

On a computer the three password fields run across the whole settings column, and a passkey's Remove button stands
alone, left of the other rows' buttons. Both should line up with the rest of the settings.

## Scope

In:
- `ChangePasswordForm` (pages/Auth.tsx) in Settings: its fields take the settings' text field width (288 px,
  docs/DESIGN-SYSTEM.md "Settings group") from 768 px. Phones and the forced change page stay as they are.
- `TwoStepSignIn`: the passkeys are drawn inside the row's description, so the column of the Add button pushes their
  Remove left. They move to `SettingRow`'s existing `belowFull` area, the full width of the row, and Remove is the same
  small button as the other rows' Remove.

Out: words, behaviour, test ids, the phone's lists, password fields in dialogs and admin grids.

## Steps

1. Take pictures before the change. 2. The two changes. 3. The same pictures after, and e2e checks of the widths and
the edges. 4. Checks, PR.

## Decisions

None: both reuse existing patterns.

## Risks

Long words (Spanish, Indonesian) in a 288 px hint; a long passkey name beside Remove.

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit tests, the two-step and auth e2e, pictures at 1440, 1000 and
390 px in light and dark, Korean and Spanish, with 0, 1 and 2 passkeys.

## Result

