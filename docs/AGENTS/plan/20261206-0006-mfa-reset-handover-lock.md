# mfa-reset honors the post-handover owner-recovery lock

- Date (UTC): 2026-12-06 00:06
- Branch: `fix/mfa-reset-handover-lock`
- Status: done
- Where: `server/src/system/cli.ts`, `native/cmd/mycel-ctl/`. Why: the tenant commands live there (docs/REPOSITORY-RULES.md)
- Version impact: patch. A security fix in a tenant command; no new feature, no contract shape change.

## Goal

After a hosted team changes hands with handoverSafe on, `reset-link` refuses owners and admins (exit 3,
`owner_recovery_locked`) until the new owner claims recovery. `mfa-reset` (added in PR #1106, batch #1113) has no such
check, so a support action could remove an owner's or admin's authenticator in the same window, a second account-recovery
path around the lock. trina-cloud PR #237 already treats exit 3 from `mfa-reset` as a refusal.

## Scope

In:
- admin.js `mfa-reset`: look up the account's role, refuse with `resetLinkRefused` (admin/handover.ts) and exit 3,
  `owner_recovery_locked` on stderr, nothing removed, nothing audited as a reset.
- mycel-ctl `mfa-reset`: admin.js exit 3 → exit 3 with `errOwnerRecoveryLocked`, as `reset-link` does; other failures
  stay exit 1. Its message names both actions.
- `shared/src/cloud-protocol/tenant-commands.ts`: the `mfa-reset` doc comment says exit 3 (comment only; the schema is
  unchanged; trina-cloud re-copies the file to stay byte-identical).
- Usage text in cli.ts and cli.go.

Out: the owner's own in-app reset (`POST /api/admin/users/:id/mfa-reset`) is unchanged: the signed-in owner acts there,
not support.

## Steps

1. cli.ts `mfa-reset`: select role, `resetLinkRefused` → exit 3.
2. tenant.go `cmdMfaReset`: pass exit 3 through.
3. Comments: tenant-commands.ts, cli.ts header, cli.go usage.
4. Tests: a-handover.test.ts (admin.js mfa-reset locked for owner/admin, member allowed, after claim allowed);
   tenant_test.go (mycel-ctl mfa-reset exit 3 / exit 1).

## Decisions

none (extends the handover recovery lock, docs/DECISIONS.md W6 "Hosted teams", to mfa-reset).

## Risks

Security: closes a bypass. No migration, no UI, no i18n.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/a-handover.test.ts tests/unit/a-admin-mfa.test.ts
tests/unit/cloud-protocol.test.ts`, `go test ./cmd/mycel-ctl/` in `native/`.

## Result

Built as planned. admin.js and mycel-ctl `mfa-reset` exit 3 (`owner_recovery_locked`) for an owner or admin while
the handover lock is set; the shared `errOwnerRecoveryLocked` message now names both actions. Review added the account CLI
(`server/src/auth/cli.ts`, `account.sh`): its `mfa-reset` is refused the same way, and its locked `reset-link` now also
exits 3 (was 2). The contract change is a doc comment only; trina-cloud re-copies `tenant-commands.ts` at its next sync.
