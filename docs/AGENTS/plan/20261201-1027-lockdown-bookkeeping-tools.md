# A later answer is never stopped for a bookkeeping tool the session still carries

- Date (UTC): 2026-12-01 10:27
- Branch: `fix/lockdown-bookkeeping-tools`
- Status: done
- Where: trina-ax `server/src/proxy/model-proxy.ts`, `server/src/chat/subagents.ts` (initProblem),
  `server/src/mcp/protocol.ts`, a new `server/src/engine/bookkeeping-tools.ts`. Why: the engine lockdown and the team
  tool server are core chat (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a bug fix (a follow-up answer stopped "for safety")

## Goal

QA on qa.trina.app (0.31.1-dev, 2026-12-01): a follow-up in a chat whose first answer named it ("팀 채널 최근 대화
요약", then "그럼 지난번에 … 대화도 찾아줘") ended twice with "The answer was stopped for safety", server log
`engine lockdown broken … tools outside the lockdown: mcp__team__set_title`. The same ask as a first message works.

Root cause: `set_title` is offered only in a chat's first answer (chat/title.ts titleToolOffered), so later turns'
lockdown lists (the proxy token's `team`, `lockdown.team`) leave it out. The resumed Claude Code session still carries
the tools it used in earlier turns (since tool search, #883, the request carries their definitions again), so the
model request names `mcp__team__set_title` and the model proxy stops the answer. Any tool offered on some turns and
not others can do this; the harmless bookkeeping ones (the chat's title, the answer's to-do list) never need to stop
an answer.

## Scope

In:
- One list, BOOKKEEPING_TOOLS (`set_title`, `todo_write`): tools that change nothing outside this chat's own title and
  the answer's list. A model request or the engine's init may name them on any turn of a turn with a team lockdown;
  every other name keeps today's rule.
- A call of one of them on a turn that does not offer it answers plainly and harmlessly ("this chat already has its
  title; go on") instead of an unknown-tool error.
- Tests: the proxy check and the init check accept them when not offered and still refuse every other team tool not
  offered; the handler's answer.

Out: other conditionally offered tools (a separate decision: they can change things).

## Steps

1. engine/bookkeeping-tools.ts; model-proxy.ts checkToolNames; subagents.ts initProblem; mcp/protocol.ts handler.
2. Unit tests; typecheck, check:prepush, the proxy/lockdown/subagents unit tests and tests/security.

## Decisions

none (a fix inside docs/decisions/20261201-parity-batch1.md's tool search).

## Risks

The lockdown stays exact for every tool that can change anything; only two bookkeeping names are added.

## Tests

`tests/unit/lockdown-bookkeeping.test.ts`, the existing model-proxy and subagents tests.

## Result

Built as planned: BOOKKEEPING_TOOLS in engine/bookkeeping-tools.ts, used by the model proxy, the init check and the tool handler; tests/unit/lockdown-bookkeeping.test.ts.
