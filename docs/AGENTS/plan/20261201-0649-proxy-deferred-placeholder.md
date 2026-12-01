# Hotfix: the model proxy refuses every managed Claude turn with tool search

- Date (UTC): 2026-12-01 06:49
- Branch: `fix/proxy-deferred-placeholder`
- Status: in progress
- Where: `server/src/proxy/model-proxy.ts` (checkToolNames). Why: since #883 every managed Claude turn without a
  gateway stops with "The answer was stopped for safety" (see docs/REPOSITORY-RULES.md).
- Version impact: patch, a bug fix with no other change.

## Goal

#883 (docs/decisions/20261201-parity-batch1.md) turns on Claude Code's tool search. With it, Claude Code 2.1.305 and
2.1.333 add their own stand-in tool to every model request:

`{"name":"DeferredToolPlaceholder","description":"Reserved placeholder that keeps deferred tool loading active; never call this tool.","input_schema":{"type":"object","properties":{}},"defer_loading":true}`

The proxy's tool check refuses that name, so every managed request with tool search is refused (lockdown) and the turn
stops. Local-login turns (office, dev) never reach this check.

## Scope

In: `checkToolNames` allows exactly that entry, and only when the turn's policy has `toolSearch`. The entry must have
the name `DeferredToolPlaceholder`, no `type`, `defer_loading: true`, no fields besides name / description /
input_schema / defer_loading, a text description, and an empty object schema (`{"type":"object","properties":{}}`). It
is refused in every other case.
Out: the lockdown tests for tool search (the Claude Code 2.1.333 PR).

## Steps

1. The check and its unit tests: allowed with toolSearch; refused without toolSearch, without defer_loading, with
   another name, with extra fields, with a real schema, or with a type.
2. Rerun `lockdown-claude-subagents.ts` with and without `--oauth` on the pinned 2.1.305. Also run typecheck and
   check:prepush.

## Decisions

None. This follows docs/decisions/20261201-parity-batch1.md.

## Risks

The placeholder has no executable surface: it has an empty schema, Claude Code never calls it, and a call to it would
still be refused at the engine's tool rules. If a future Claude Code sends a different shape, it is refused again, and
the lockdown test catches that.

## Tests

`bun test tests/unit/proxy.test.ts`, the sub-agent lockdown in both modes, typecheck, check:prepush.

## Result

(filled in at the end)
