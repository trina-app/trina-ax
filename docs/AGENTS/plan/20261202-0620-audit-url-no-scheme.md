# Activity log: an address without a scheme is still logged; a local-app row names the connection the call used

- Date (UTC): 2026-12-02 06:20
- Branch: `fix/audit-url-no-scheme`
- Status: done
- Where: server/src/chat/ai-action-audit.ts, server/src/integrations/connections/tools.ts. Why: security review
  follow-up of #941 (in batch #946).
- Version impact: patch: the rows #941 adds keep an address and the right connection name they missed.

## Goal

`auditUrl` passes the address to `stepUrl`, which needs a scheme, so `bank.example.com/transfer` (which the browser
tools open as https) left no address in the `ai.browser` / `ai.local_app` row. And `withLocalAudit` named the
connection the tool was built with, not the one the call actually used after it was read again during the call.

## Scope

In:
- `auditUrl`: read the address as `browserUrl` does (https when there is no scheme), then `stepUrl` as before.
- `ai.local_app`: the app name and `connectionId` of the connection the call was sent with (kept per call context).
- Tests in `tests/unit/b-ai-action-audit.test.ts`.

Out: anything else in the audit rows. Based on origin/dev with #941's branch merged in (#946 not merged yet).

## Steps

1. Fix `auditUrl`; per-call used-connection record in `mcpTool` read by `withLocalAudit`.
2. Tests; typecheck, check:prepush, related unit tests.

## Result

Built as planned. `auditUrl` reads the address through `browserUrl` first; `mcpTool` records the connection it sent a
local-app call with per call context (WeakMap) and `withLocalAudit` logs its name and `connectionId`. Tests added in
`tests/unit/b-ai-action-audit.test.ts`.
