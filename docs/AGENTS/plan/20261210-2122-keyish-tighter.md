# A pasted program is kept on a key-like stderr only for a real key problem, not for any "token" or "login"

- Date (UTC): 2026-12-10 21:22
- Branch: `fix/keyish-tighter` (stacked on #1372, `fix/setup-recipe-not-connector`)
- Status: done
- Where: server/src/integrations/connections/service.ts. Why: the paste card's not-a-connector rule (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch: a narrower match in one rule; no new feature, setting or API field

## Goal

#1372 keeps a pasted program that exited before MCP's `initialize` when its stderr looks like a key problem (KEYISH).
The match was too wide: bare `token`, `auth`, `log in` and `sign in` hit "SyntaxError: Unexpected token" and "run
`x auth login` first", which is exactly the setup-command case the rule is for (review of #1372).

## Scope

In: keep such a program only when its stderr names one of the command's own setting or secret names (its env names and
secret arguments), or a clear phrase: "api key", "unauthorized", "401", "403", "missing/invalid/expired token/key".
Move the pattern above integrationsOf's comment.
Out: everything else in #1372.

## Steps

1. `keyProblem(tail, names)` in service.ts; createProgram passes the spec's env and secret-argument names.
2. Tests: "Run x auth login first" and "SyntaxError: Unexpected token" are removed; a stderr naming the command's own
   setting or "Invalid API key" is kept.

## Decisions

none (narrows Rule 2 of [20261210-setup-recipe-not-connector](../../decisions/20261210-setup-recipe-not-connector.md)).

## Risks

A real server whose key error uses none of these words is removed: the person pastes it again with the key. The
words are English only: a key error in another language falls through the same way (review of #1374). No migration.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/connector-srt.test.ts, connect-paste-cli.

## Result

As planned.
