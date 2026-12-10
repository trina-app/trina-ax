# A Local Claude Code chat reads back as Local Claude Code

- Date (UTC): 2026-12-09 01:12
- Branch: `fix/local-claude-chat-engine`
- Status: done
- Where: server (chat store, runtime). Why: the server reads the chat's engine back wrong (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a bug fix with no new feature

## Goal

Picking Local Claude Code in a chat's AI picker keeps it. Today the picker jumps back to Claude: the chat is saved
with `local-claude`, but the chat the server sends back says `claude-code`, so the page shows the server's engine and
no permission mode.

## Scope

- `server/src/chat/store.ts`: the chat view and the message view keep `local-claude`.
- `server/src/chat/runtime.ts`: a queued turn put back in line after a restart keeps `local-claude` (the gate,
  chat/dev-agent.ts devAgentOff, then refuses it with its own words instead of running it on the server's engine).

## Steps

1. Keep `local-claude` in the three places that turn an engine row into a view.
2. Unit test: PATCH a chat to `local-claude`, GET it back; the answer's message keeps its engine.

## Decisions

None new (docs/decisions/20261208-dev-mode-local-claude.md).

## Risks

None: these places only read the stored engine.

## Tests

`tests/unit/b-dev-agent-turn.test.ts`.

## Result

Done: three engine reads keep `local-claude`; a test PATCHes, GETs and lists the chat.
