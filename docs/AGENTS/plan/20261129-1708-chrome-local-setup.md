# One Set up button for the side panel's Claude Code and Codex

- Date (UTC): 2026-11-29 17:08
- Branch: `ux/local-setup`
- Status: done
- Where: `chrome-extension/` (the panel's note), `shared/src/local-engine.ts` (the request), `desktop/` (the app runs the
  CLI's own commands; the native helper streams the request). Decision 20261129-chrome-local-engines.
- Version impact: minor (a new request through the desktop app and its helper; the extension's version is bumped once by
  the lead).

## Goal

QA item a: the panel told the person to run `claude mcp add …` / `codex mcp add … && codex mcp login …` in Terminal.
Users are not developers. The note becomes plain words and one **Set up** button; the desktop app does the rest.

## Scope

In:
- `engine.setup` {engine, origin} (strict, the same origin check). The app (fixed argv, no shell, the found program
  only): add the team's server when the CLI does not list it (Claude Code `mcp add --transport http --scope user`,
  Codex `mcp add <name> --url`), for Codex add `default_tools_approval_mode = "approve"` to that server's table in
  `config.toml` (one line, only when absent, atomic, mode kept), then the CLI's own `mcp login` (browser), at most
  3 minutes; the answer carries the fresh status. One setup per engine at a time; the CLI's own name when it already
  lists the team's server.
- The helper streams `engine.setup` like a run (a one-shot answer has 30 s).
- Panel: the words, the button, "Connecting…" while it runs, a plain line when it did not connect, "update the
  desktop app" for an older app.

Out: a second team on one computer under the same server name (the add fails with the CLI's words; the panel says it
could not connect).

## Tests

`tests/unit/e-desktop-local-engine-setup.test.ts` (schema, argv, config edit, the runner with a stand-in spawn),
`tests/unit/chrome-ext-local-engine.test.ts` (note and button), the helper's stream test in
`tests/unit/e-desktop-local-engine.test.ts`.
