# The activity log keeps one row per AI browser action and per AI call to an app on a computer, like its terminal runs

- Date: 2026-12-02
- Status: accepted
- Supersedes: none (extends the audit of [20261130-desktop-terminal-ai](20261130-desktop-terminal-ai.md))
- Branch: feat/audit-browser-local-app

- **Ask:** admins see the AI's terminal runs in Admin › Audit, but not what it did in a browser or in an app on a
  person's computer. Record those the same way: who, which chat, what action, which target, the outcome.
- **Rule:** one `audit_log` row per call, in the terminal row's shape (actor = the person, target = the chat id,
  detail `chatId`, `turnId`, `tool`, `result`). `ai.browser` for every browser tool call of Trina's own AI (the desktop
  app's browser and the person's Chrome profiles; `browser: app | chrome`, `profile`), with the computer/batch steps by
  name (`actions`) and the address(es) it opens (`url` / `urls`). `ai.local_app` for every call to a local-app
  connection: the app's name, the tool, and an address argument if there is one. `result`: `ok`, `error`, `not_run`
  (with the server's `reason`: a rule, a declined card, a site nobody allowed) or `stopped` (Stop in the browser).
  Code: `server/src/chat/ai-action-audit.ts`.
- **Never kept:** page contents, screenshots, typed text, form values, scripts, an app's other arguments or its answer.
  An address is kept as a step shows it (shared `stepUrl`: host and path, no scheme, user, query, fragment or id-like
  segment), then the person's stored keys and typed secrets are hidden (the turn's redactor, as for terminal lines).
- **Screen:** the existing Admin › Audit list; the two actions have words, and the fields people read (tool, steps,
  address, app, where, result) are named rows. Members see nothing new: no card, no prompt, no step.
- **Left out:** a person's own outside AI apps driving their Chrome over the Trina AX MCP (`remote-mcp/browser.ts`):
  they are in the tool log already (via connector), and no Trina chat holds them.
- **Tests:** `tests/unit/b-ai-action-audit.test.ts`; web `test/e2e/activity-log.spec.ts`.
- **Version impact:** minor (admins see new rows; nothing removed).
