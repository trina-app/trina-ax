# The dialogs of two-step verification use the app's dialog footer, and an authenticator app is added in two screens

- Date: 2026-12-16
- Status: accepted
- Supersedes: in the plan [20261206-0931-mfa-setup-page](../AGENTS/plan/20261206-0931-mfa-setup-page.md), the three
  steps under a step bar when an authenticator app is added
- Branch: fix/security-settings-layout (the owner, 2026-12-16; plan
  [security-settings-layout](../AGENTS/plan/20261216-0650-security-settings-layout.md))

- **Ask (owner, 2026-12-16):** the buttons of "Add an authenticator app" look awkward, and the rows of Settings ›
  Security & devices do not line up.
- **Rule:**
  - In a dialog the buttons of a step are the dialog's footer (`stepup/FlowActions.tsx` over `ModalFooter`): the way back
    on the left, else Cancel beside the one main button on the right. On the Admin page the main button keeps the
    column's width. The accent colour is the main button's alone; the other ways are plain rows.
  - Adding an authenticator app is two screens: get the app, then scan and type the code on the same screen. No step bar.
    The setup key shows when its button is pressed. Store links show on a phone only: on a computer they would open the
    store on the computer.
  - A passkey try where nothing went wrong (the sheet was closed, the device has a passkey already) is a calm line; a
    failure is an error.
  - An item kept under a setting (a passkey) has its action in the same column as the rows' buttons (`SettingRow`
    `belowFull`), never inside the description.
  - Remove in these rows is a text button (`ghost-danger`, no border) in the same box as the bordered Add and Change.
- **Unchanged:** the API calls and when they are made (the key is made on Next, after the password where it is asked),
  and what needs a confirmation.
- **Version impact:** patch (layout and words of existing screens).
