# Team MCP browser tools: a run per task, as the local MCP has

- Date (UTC): 2026-12-23 10:12
- Branch: `fix/remote-mcp-browser-tasks`
- Status: done
- Where: server/src/connectors/remote-mcp (the team server's MCP). Why: follow-up named in
  docs/decisions/20261223-chrome-runs-per-task.md "Left out" (see docs/REPOSITORY-RULES.md)
- Version impact: patch: an optional tool argument on the team MCP's browser tools; no frame between the server, the
  extension or the helper changes, no extension or local program change

## Goal

#1565 gave every browser tool of the local MCP an optional `task`: agents working at once over one MCP connection
(Claude Code's sub-agents, the Claude app's chats) each pass their own, and each task is a run of its own (own window,
tab group, turn, idle end, Stop). The team server's MCP (`remote-mcp/browser.ts`) is still one run per Mcp-Session-Id:
sub-agents of one client share it (one tab group, one "tab this turn used last"), so one agent's `navigate` without a
tabId moves another's page, and their calls wait behind each other in the session's one queue.

## Scope

In:
- `task` on every browser tool the team MCP lists (not list/connect profile, not history), with the local MCP's
  semantics: per (connection, Mcp-Session-Id or none, task) its own run id (random, `mcp:` + 20 hex), own turn, own
  call queue, own idle end; at most 16 live tasks per session, at most 256 task names remembered per session (a task
  that comes back keeps its run id, the oldest ended one is forgotten past the cap); the name loses control,
  zero-width and bidi characters, at most 40 characters, case folded for the match; the window's title says
  `<app> · <task>`.
- Idle timers stay paused while any call of that run runs (already so for the session run; the same code for tasks).
- DELETE /mcp ends the session's run and all its tasks' runs.
- `task` stripped from the tool's own arguments and from a batch's steps (as `panel`).
- The tool descriptions and the initialize lines tell parallel agents to pass `task`.
- Calls without Mcp-Session-Id: already one run per connection (the grant: one person, one OAuth client, its token
  chain), never one shared by two connections; tested here, and `task` works for them too.
- Tests: a run per task, parallel tasks do not wait for each other, caps, name cleaning; isolation between different
  people, different OAuth clients of one person, different sessions of one connection, with the same session id and
  task names; a task name never reaches another run; DELETE ends the tasks.

Out:
- Any extension or local program change (none needed: run ids are opaque to the extension, `mcp:` prefix kept).
- Stop stays as it is: a Stop in the browser of any run of a connection pauses the whole connection (B-44), now also
  for a task's run.

## Steps

1. Plan (this file).
2. `browser.ts`: `taskOf` (same cleaning as the local MCP's), per-session works map, per-work queue/turn/run id, run
   entries remember their session key, `endSession` ends all of them, tool schema `task`, guide text.
3. Tests in new files `tests/unit/remote-mcp-browser-tasks.test.ts` and
   `tests/security/remote-mcp-browser-tasks.test.ts`.
4. `changes/remote-mcp-browser-tasks.md`, decision file `docs/decisions/20261223-remote-mcp-browser-tasks.md` (the
   older decision file is not edited to point to it: docs/decisions/README.md).

## Decisions

docs/decisions/20261223-remote-mcp-browser-tasks.md (extends docs/decisions/20261223-chrome-runs-per-task.md to the team
MCP).

## Risks

Security: a task must never let one connection or session reach another's run. Run ids of tasks are random and kept
per (grant, session key), never derived from what the client sends. No migration.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/remote-mcp-*.test.ts`, `tests/security/remote-mcp-*.test.ts`,
`tests/unit/chrome-link.test.ts`, `tests/unit/chrome-*.test.ts`.

## Result

Built as planned. Differences: the task limits are one object `TASK_LIMITS` (tests lower them); task names are kept in
order of last use, so past the cap the one used longest ago goes (the local MCP drops the oldest made). The session's
own run keeps its derived id (`runIdOf`), so existing runs and DELETE behave as before; only task runs are random.
