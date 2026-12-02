# Admin activity log: the AI's browser and local-app actions, like its terminal runs

- Date (UTC): 2026-12-02 03:48
- Branch: `feat/audit-browser-local-app`
- Status: done
- Where: server/src/chat (browser tools), server/src/integrations/connections (local apps), web admin Audit page.
  Why: admins see the AI's terminal runs in Admin › Audit but not what it did in a browser or in an app on a computer.
- Version impact: minor: admins see new rows in the activity log (new behaviour, nothing removed).

## Goal

Admins read every AI action on a person's computer in one place. Today `ai.terminal` rows cover the desktop terminal;
browser actions (the in-app browser and the person's own Chrome profiles) and local-app connector calls (Aside,
Playwright, any program the desktop app runs) leave only a bare `tool_events` line with no address or app.

## Scope

In:
- One `audit_log` row per AI browser tool call, action `ai.browser`: who (actor), which chat (target), the tool,
  the computer/batch action names, the address (host and path only, as a step shows it: no query, fragment, user or
  id-like part; the person's stored keys and typed secrets hidden), where it ran (the app's browser or a profile), the
  result (ok, error, not_run with the server's reason, stopped).
- One `audit_log` row per AI call to a local-app connection, action `ai.local_app`: who, which chat, the app's
  name, the tool, an address argument if the call has one (same masking), the result.
- Never page contents, screenshots, typed text, form values, scripts or the app's answer.
- Admin › Audit: plain-word labels for the two actions (en.ts first, then es, id, ja, ko, zh), and named rows for the
  fields people read (what it did, address, app, result). Reuses `listAudit` and the existing screen.
- Nothing changes for members: no new cards, prompts or steps.

Out: the person's own outside AI apps using their Chrome over MCP (remote-mcp/browser.ts; already in tool_events with
via connector). No migration: `audit_log` exists.

## Steps

1. `server/src/chat/ai-action-audit.ts`: `auditBrowser`, `auditLocalApp`, shared masking (`stepUrl` + redact).
2. Hook `browserTool` (chat/tools.ts) once around its call; hook `mcpTool` for local connections.
3. Web: action labels, rows in Details; i18n in six locales.
4. Unit tests `tests/unit/b-ai-action-audit.test.ts`; `changes/audit-browser-local-app.md`.
5. typecheck, check:prepush, unit tests for chat/audit/connections, web e2e for the activity log.

## Decisions

- Same store and row shape as `ai.terminal` (target = chat id, detail.chatId/turnId/tool/result) so one filter reads
  all three.
- Address kept as a step shows it (shared `stepUrl`): a query string or an id in a path can carry a form value or a
  token.

## Result

Built as planned. `ai.browser` and `ai.local_app` rows (server/src/chat/ai-action-audit.ts), hooked once around
`browserTool` and `mcpTool` (local connections only). Admin › Audit names the fields in words; decision in
docs/decisions/20261202-audit-browser-local-app.md. Tests: tests/unit/b-ai-action-audit.test.ts (9, also on Bun
1.3.12), web e2e activity-log.spec.ts (7), 65 related browser/terminal/local-app/chrome unit files green.
