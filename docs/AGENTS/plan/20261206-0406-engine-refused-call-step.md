# A call the engine refused before it ran leaves no failed step

- Date (UTC): 2026-12-06
- Branch: `fix/demo-room-search-step`
- Status: in progress
- Where: server/src/engine/claude-parse.ts, server/src/chat/turn.ts, shared/src/engine.ts, tests. Why: the Show HN
  demo scene (Daniel asks for the salary bands) showed a red "Find in conversations · Everyone" step before a correct
  answer
- Version impact: patch, a step that did nothing is no longer shown as failed

## Goal

When the AI calls a tool by a name the engine does not have (Claude Code answers
`<tool_use_error>Error: No such tool available: rooms</tool_use_error>`) or with input the engine itself rejects
(`InputValidationError`), nothing ran: no tool handler, no audit row. The AI tries again with the right call. Today
that slip shows as a red failed step under the answer ("Find in conversations · Everyone"), which reads as a bug.
After this change such a call leaves no step at all; real tool errors (a refusal, a denied read, a tool that failed)
stay red.

## Root cause (demo.trina.app, instance 6f25fb22, 2026-12-06 03:52 UTC)

Daniel's turn: the model's first call was `rooms` (no `mcp__team__` prefix). Claude Code answered "No such tool
available: rooms" in 2 ms; the server never saw the call (tool_events has only the retry `mcp__team__rooms`, ok=1).
turn.ts names steps by the bare tool name, so the slip got the rooms label and `status: 'error'`. Nothing about
Daniel, #Everyone or the room tools: any persona and any tool can hit it.

## Scope

In:
1. `tool_end` gets `notRun: true` when Claude Code's result is one of its own "the call never ran" errors (unknown
   tool name, input validation).
2. turn.ts drops the main AI's step of such a call (and its step note); the saved answer and `message.done` no longer
   carry it. A sub-agent's slip is dropped the same way.
3. Tests: parser unit test; fake engine directive for a call by a wrong name; a turn test that the answer's steps hold
   no such step and real errors stay red.

Out: the API engine and Codex (their unknown names reach our tool server, which answers and audits them).

## Decisions

none

## Risks

A real error text that starts like Claude Code's own: matched only at the very start of the result and only in its
exact `<tool_use_error>` form.
