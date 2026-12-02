# A tool the instructions route a kind of request to is always loaded, never deferred

- Date (UTC): 2026-12-01 19:12
- Branch: `fix/past-chat-search-reach`
- Status: done
- Where: trina-ax `server/src/engine/api-tools-defer.ts`, `server/src/mcp/protocol.ts`. Why: which tools an engine
  loads at once is core chat (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a bug fix (the AI said it cannot search earlier chats)

## Goal

QA on qa.trina.app (Claude Code, 0.31.1-dev.20261201183745): in 1 of 5 runs of "그럼 지난번에 11월 광고 예산 회의록 얘기한
대화도 찾아줘" (after a room-summary turn) the AI said it cannot search earlier AI chats and sent the person to the chat
list.

Root cause: since tool search (#883) the on-demand list (ON_DEMAND_TOOLS, also CLAUDE_ON_DEMAND_TOOLS) holds
`search_chats`, so Claude Code sees only its name until it searches for it, and the API engine only a line. The
instructions (PAST_CHATS_RULE) send every "find that earlier chat" ask to it, but the words of such an ask ("대화",
"chat") match the always-loaded room tools first, so the model sometimes answers from those and never loads it. The
same holds for `shared_with_me` ("the file Mina shared with me"). The class: a tool the instructions route a kind of
request to, in everyday words, must be loaded with every request.

## Scope

In:
- `search_chats` and `shared_with_me` leave the on-demand lists (every engine; a small API model still never gets
  `search_chats`: SMALL_MODEL_OFF).
- A test: every tool a rule in chat/prompt.ts sends "when the user asks / refers / means …" requests to is in no
  on-demand list (fails when a later rule or list change breaks it).
- Held-out measure (12 asks, Korean and English, first turn and follow-up after a room summary, 2 runs each) with
  Claude Code on the real member tool list and instructions (the engine-prompt-pin fixtures), before and after.

Out: anything else in tool search.

## Steps

1. The two lists; engine prompt pins re-recorded (only the two tools' load flag); the on-demand count test.
2. The class test; the measure; typecheck, check:prepush, the related tests.

## Decisions

none (a fix inside docs/decisions/20261201-parity-batch1.md).

## Risks

Two small tools more in every request (about 700 tokens). Nothing else changes.

## Tests

`tests/unit/routed-tools-loaded.test.ts`, `api-engine-stable-prompt`, `engine-prompt-pin`.

## Result

Built as planned. Measure: Claude Code (opus, ENABLE_TOOL_SEARCH, the real member tool list and instructions from the
engine-prompt-pin fixtures, a stub tool server that logs calls), 12 held-out asks (6 Korean, 6 English; 6 first turn,
6 follow-up after a room summary), then 6 follow-ups after a room summary whose question card went unanswered.
search_chats reached: before 41 of 41 valid runs, after 41 of 41 (2 runs were harness errors, a lost session, one on
each side). The QA miss (1 of 5) did not reproduce on this set, so the measure shows no regression rather than a
gain; the fix removes the way the miss can happen (the tool was only a deferred name), and the class test keeps every
routed tool loaded.
