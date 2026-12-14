# The admin step-up is off by default until after launch

- Date: 2026-12-07
- Status: superseded by [20261213-admin-mfa-passkey-sms](20261213-admin-mfa-passkey-sms.md)
- Supersedes: for now, the rule of [20261207-step-up-google-data-only](20261207-step-up-google-data-only.md) that the
  team's Google data connections ask an owner's or admin's sign-in for a step-up. That rule and all its code stay, and
  come back with one switch.
- Branch: fix/step-up-off-for-launch

- **Ask (owner, 2026-12-07, before launch):** "그냥 2차 인증 다 빼. 이거 런칭하고 나서 하자" (take out all two-step
  verification; do it after launch).
- **Rule:**
  - The step-up is off on every team server, hosted included, unless the server's environment has
    `MYCEL_ADMIN_STEP_UP=on` (spaces and case ignored). Unset, empty, `off` or any other value: off.
  - Off means `auth/mfa.ts mfaOff` is true, as on a demo server: no endpoint answers `step_up_required` (`google-data`
    and `method` endpoints, the password change, the Google re-check), `Me.session.stepUp` is absent, so the web shows
    no step-up dialog, setup page or Settings › Two-step verification section. Google data management works with no
    prompt.
  - Authenticators, text-message numbers, recovery codes and trusted devices already enrolled stay stored and are never
    asked for. With `on` they work again as before.
  - `MYCEL_ADMIN_STEP_UP=off` keeps its other effect on a self-hosted server without a Trina broker: no implicit
    self-install Google broker default (`integrations/google-drive/broker.ts`).
  - Signing in never asked for a second factor (password or Google) and still does not.
  - Turning it back on: set `MYCEL_ADMIN_STEP_UP=on` in the team server's environment (the hosting service sets it per
    server). No UI and no team setting.
- **Tests:** the step-up tests turn it on explicitly for their server (`tests/unit/a-lib.ts` `mfa`,
  `tests/lib/b-harness.ts` `stepUp`: `mfaOnForTests`); `tests/unit/a-admin-step-up.test.ts` "off by default" checks a
  fresh owner (self-hosted and hosted) and every `google-data` and `method` endpoint get no `step_up_required`.
- **After launch:** decide whether `on` becomes the default again (a new decision file).
