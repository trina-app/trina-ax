# Admin › System: an unconnected second AI is optional when the other one already works

- Date (UTC): 2026-12-07 10:16
- Branch: `fix/ai-status-cloud-app-agree`
- Status: done
- Where: server (system diagnostics, `server/src/system/ops.ts` and `messages.ts`). Why: wording of one check state
  (see docs/REPOSITORY-RULES.md)
- Version impact: patch. Wording of an existing check; no new feature, API, setting or schema value.

## Goal

The owner (2026-12-07, "Confusing"): the Trina Cloud console says the team's AI is connected, and the team server's
Admin › System health says "AI engine: Codex — Not set up yet. Connect an AI in Admin > AI providers to start."

Both read the same fact: the team's AI connections per family (`teamCredentialSummary`, used by
`server/src/system/engines.ts` for the diagnostics and by `server/src/system/cloud-tenant.ts` for the cloud). There is
no sync bug. The console sums them up ("connected" when Claude or Codex works); the app lists each engine, and the
Codex line says "to start" as if nothing works, while Claude Code already answers.

## Scope

In:
- An engine with no AI connection (`credential_none`) while the other engine works: the line says it is not
  connected and optional, and names the AI the team already uses ("Not connected. Optional: your team already uses
  Claude Code."). Same rule both ways (Claude Code and Codex are peers). It stays a quiet step ahead (`pending:
  'setup'`, status `unknown`) with its "Connect an AI" link.
- No AI at all: unchanged ("Not set up yet. Connect an AI ... to start").
- en, ko, ja, zh, es, id.

Out: the console side (Trina Cloud names which AI is connected: a separate change in trina-cloud); the `not_installed`
Codex warning; no new `pending` value (the cloud protocol schema is strict).

## Steps

1. `M.engineCredentialOptional(other)` in `server/src/system/messages.ts`.
2. `ops.ts`: before the engine loop, find a working engine (logged in, not skipped by office mode); a
   `credential_none` engine uses the optional line naming it.
3. Unit test in `tests/unit/fresh-team-failing-checks.test.ts`: Claude connected + Codex none, and the reverse.
4. `changes/ai-status-optional-second-ai.md`.

## Decisions

none.

## Risks

Wording only; six languages; the status file the cloud reads keeps the same ids, statuses and `pending` value.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/fresh-team-failing-checks.test.ts
tests/unit/engine-limited-status.test.ts`.

## Result

Built as planned: with one engine working, the other engine with no AI connection says "Not connected. Optional: your team already uses <name>." (six languages); with none, the old line stays. Tests: fresh-team-failing-checks (new case, both ways), engine-limited-status, typecheck, check:prepush (guard tests that timed out on a loaded Mac pass alone). Paired console change: trina-cloud #242 names the AI that works.
