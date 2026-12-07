# The admin step-up is off by default for launch

- Date (UTC): 2026-12-07 11:04
- Branch: `fix/step-up-off-for-launch`
- Status: done
- Where: server (auth/step-up-off.ts, auth/mfa.ts), tests, docs. Why: one switch for the step-up (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch. A default changes; no new feature, API or UI.

## Goal

The owner (2026-12-07, before launch): "그냥 2차 인증 다 빼. 이거 런칭하고 나서 하자". No second factor anywhere for
now; come back to it after launch.

## Scope

In:
- `mfaOff` (auth/mfa.ts) is true unless the server's environment says `MYCEL_ADMIN_STEP_UP=on`, on every server, hosted
  included. One place: every gate (`stepUpNeeded`, `mfaEligible`, `Me.session.stepUp`, route `google-data` and `method`,
  password change, Google re-check) reads it.
- `MYCEL_ADMIN_STEP_UP=on` turns the whole step-up back on as #1214 left it. The hosting service can set it per server.
- `MYCEL_ADMIN_STEP_UP=off` keeps its other meaning (no implicit self-install Google broker default).
- Tests of the step-up turn it on explicitly (harness `mfa` / `stepUp` options); one test shows the default.
- Decision file and a `changes/` note.

Out: removing any step-up code, enrolments or migrations; any UI or team setting for the switch.

## Sign-in

Password sign-in and Google sign-in never ask for a second factor (auth/accounts.ts login has none; checked). Nothing to
change there.
