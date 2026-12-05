# Admin step-up: the CASA material matches the code; mycel-ctl mfa-reset on hosted VMs

- Date (UTC): 2026-12-05 13:28
- Branch: `fix/admin-step-up-docs`
- Status: done
- Where: docs/, shared/src/api/auth.ts (one summary), native/cmd/mycel-ctl. Why: the CASA draft check of #1094 found the
  docs and one endpoint summary out of step with the code, and the hosted reset path missing on the VM tool
- Version impact: patch: one new mycel-ctl subcommand that the existing tenant command already names; docs and a
  summary text

## Goal

Findings of the CASA draft check after #1094:
1. docs/MFA-RESET.md says another admin can reset someone's two-step verification; the code allows the owner only.
2. docs/CASA-ADMIN-MFA.md's walkthrough uses an owner on a new team, where the owner's Welcome setup window lets
   `GET /api/admin/users` answer 200 before any step-up. Use a password-only admin on a team whose Welcome is
   finished.
3. The walkthrough says 10 wrong codes lock the step-up; the 5-per-15-minutes per-sign-in limit answers first. Say
   what really happens.
4. The startMfaEnrolment summary still names a google_first error the server no longer sends.
5. Check whether `mycel-ctl mfa-reset` works on a hosted VM; if the root tool does not pass it to the server, add it.

## Steps

1. This plan.
2. Docs 1 to 3 and the summary 4 (and `bun run docs:api`).
3. mycel-ctl `mfa-reset --username U` passing through to `admin.js mfa-reset` (the tenant command TENANT_COMMANDS
   mfa-reset already sends `mfa-reset --json --username U`), its Go test, the help text.
4. Checks: `bun run typecheck`, `bun run check:prepush`, the mfa unit tests, go vet and the tenant Go test on Linux.

## Decisions

None new; docs/decisions/20261205-admin-step-up-mfa.md stands.

## Risks

None for data or migrations. The new subcommand runs as root like reset-link and validates the username the same way.

## Tests

`go test ./cmd/mycel-ctl/` (TestTenantAdminCommands: argv passed on, bad arguments refused before admin.js runs),
`bun run check:prepush`, `tests/unit/a-admin-mfa.test.ts`.

## Result

- Finding 5: `mycel-ctl` had no `mfa-reset`: the tenant command TENANT_COMMANDS `mfa-reset` (which the control plane runs
  as `mycel-ctl mfa-reset --json --username U`) would have ended "unknown command" on a hosted VM, and an operator had
  no root-tool way either. Added `mycel-ctl mfa-reset --username U` (JSON always), passing through to `admin.js
  mfa-reset --username U` as reset-link does, with the username checked before admin.js runs; Go tests extended.
- Docs 1 to 3 and the summary 4 fixed; `docs/site/reference/http-api.md` regenerated.
