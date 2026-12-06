# A team that has not connected an AI yet is in setup, not broken (diagnosis "set up" state)

- Date (UTC): 2026-12-06 00:07
- Branch: `fix/diagnosis-setup-not-fail`
- Status: done
- Where: server/src/system/ops.ts (the diagnosis), system-packages.ts, shared/src/api/system.ts (DiagnosticCheck),
  web/src/pages/admin/System.tsx + overview.tsx (Health card, Home). Why: the diagnosis is built there, the web shows it
- Version impact: patch, a status fix with one optional field added to DiagnosticCheck (older clients ignore it)

## Goal

QA on 0.38.3, brand-new hosted teams (a free team on pve-free-kr1, a trial on ls-kr1): the first screen says there is a
problem. The engine check of Claude Code is `fail` ("No AI connection for this engine") when nobody has connected an
AI yet, and one `fail` makes the whole server `fail`. A team that has not connected an AI is in setup, not broken. The
same for every check that has a "not set up yet" state, and for the system packages line that only waits for the next
update (`warn` today) when the next update does it by itself.

## Scope

In:
- DiagnosticCheck gets an optional `pending: 'setup' | 'scheduled'`. Such a check has status `unknown`, so it never
  counts toward `overall` (status file, menubar, TenantStatus), Home's "Needs attention" or the phone's "N to fix".
- Setup: engine `credential_none` (Claude Code and Codex: no AI connection in Admin › AI providers). Real failures
  stay: not installed, missing/expired/invalid token file (a lost token cannot be told from one never stored),
  missing Codex engine login, unusable connection, not signed in.
- Scheduled: system packages not yet at this version's list when the update timer or the hosting service does it.
  Automatic updates off (an administrator must run it) stays `warn`.
- Health card: these lines in their own group "To set up" with a neutral icon; an engine line links to AI providers.
- Texts in all six locales (en first); `FRESH_TEAM_FAILING_CHECKS` becomes empty (the control plane's update gate only
  gets fewer fails; nothing to change there).

Out: the control plane console (reads `app.health` and `ai`, not these checks), new CheckStatus values (strict enums
in the control plane, menubar and status file).

## Steps

1. shared: `pending` on DiagnosticCheck; FRESH_TEAM_FAILING_CHECKS = [].
2. ops.ts: the setup reasons and the scheduled packages line; status `unknown` + `pending`.
3. web: Health card group, the phone badge and Home skip `pending`.
4. Texts, tests (fresh-team test, ops diagnostics tests, web unit if any), `changes/diagnosis-setup-not-fail.md`.

## Decisions

none (status wording; the owner asked for "set up" over "fail")

## Risks

The control plane's gate compares fails before and after an update: fewer fails only. Older web builds show a pending
line as "Not checked" (web ships with the server, so only for minutes during an update).

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit for ops diagnostics, fresh-team-failing-checks, system packages.

## Result
`DiagnosticCheck.pending` (shared/src/api/system.ts); `ahead()` in server/src/system/ops.ts for `credential_none` and
the scheduled system packages line (`systemPackagesDiagnostic` returns `scheduled`); Health card "To set up" rows with
a "Connect an AI" link (web/src/pages/admin/System.tsx); Home says "Connect an AI to start"; FRESH_TEAM_FAILING_CHECKS
is empty. Tests: tests/unit/fresh-team-failing-checks.test.ts, tests/unit/system-packages.test.ts.
