# The lockdown includes the tools a resumed engine session replays

- Date (UTC): 2026-12-01
- Branch: `fix/lockdown-session-replay` (folds #903: covers its set_title case and every other tool)
- Status: done
- Where: trina-ax `server/src/engine/session-tools.ts` (new), `server/src/proxy/model-proxy.ts`,
  `server/src/chat/turn.ts`. Why: the engine lockdown is core chat
  (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a bug fix (a later answer stopped "for safety")

## Goal

#903 (not merged; folded here) let `set_title` and `todo_write` through the lockdown on every turn. The cause is wider: Claude Code (2.1.305,
also 2.1.333) records the tool list of a session in its transcript (`prompt_snapshot` attachments with `tools`,
`api-request-shape`, `deferred_tools_record`, `tool_offer_record`) and a resumed session sends that recorded list
again (`prompt_snapshot_tool_replay`), even for a tool our tool server no longer lists this turn. Seen on qa.trina.app
2026-12-01: the session file of chat 01a23114… holds `mcp__team__set_title` in its recorded shape; the next turn's
request reused the same shape hash and named it. Any tool offered on one turn and not the next does the same: a
connector disconnected, browser tools after a phone turn, a service tool, Agent when sub-agents are off, a tool loaded
on demand. Every resume path (a card answer, an approval, the side panel, a continuation after a connect, MCP) goes
through the same stash, so the fix is there.

## Scope

In:
- `replayedTools(stash)`: the tool names the resumed session's transcript records. Only our `mcp__team__` names and
  Claude Code's Agent / WebSearch / ToolSearch count; anything else stays refused.
- The proxy token's policy gets them (`replayed`). The init check is unchanged: Claude Code's init lists the tools our
  server lists now; only its model requests replay the record (every QA failure was the proxy's): a request may name them as client tools. Calls
  are still checked: our tool server runs only the turn's own tools (an unknown name is refused), and Claude Code's
  deny list (`--disallowedTools`) refuses Agent / WebSearch the turn does not offer. The web_search server tool still
  needs the turn's web search.
- Tests: a recorded session's tools pass the proxy check; a name it never recorded still stops the
  answer; the reader handles every record kind and broken lines.

Out: changing Claude Code's replay (it keeps the prompt cache).

## Steps

1. engine/session-tools.ts; model-proxy ToolPolicy `replayed`; initProblem; turn.ts reads the stash before the token.
2. Unit tests; typecheck, check:prepush, the proxy/lockdown/subagents unit tests.

## Decisions

none (a fix inside docs/decisions/20261201-parity-batch1.md).

## Risks

A name the session recorded earlier is allowed in the model's tool list; calling it is still refused unless the turn
offers it. The recorded names come from our own server's earlier lists in the same session.

## Tests

`tests/unit/lockdown-session-replay.test.ts`, `lockdown-bookkeeping.test.ts`, model-proxy and subagents tests.

## Result

Built as planned: engine/session-tools.ts replayedTools/isReplayable; ToolPolicy.replayed (model proxy) from the
resumed stash, read before the token is issued in chat/turn.ts; tests/unit/lockdown-session-replay.test.ts (record
reader, proxy check, a resumed turn through the runtime). Rebuilt on dev without #903 (its init-check edit conflicted
with #904's; the replay covers set_title).
