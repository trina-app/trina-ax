# Team CLI tools: polish after the QA walk of 0.48.1-dev

- Date (UTC): 2026-12-11 12:56
- Branch: `fix/team-cli-polish` (off origin/dev, which has #1381, #1383, #1391 and #1404)
- Status: in progress
- Where: `server/src/devenv/team-cli/` (run output, tool environment), `server/src/chat/i18n.ts`, `web/`
  (Admin › Connected apps › CLI tools). Why: the team CLI tools are core (docs/REPOSITORY-RULES.md).
- Version impact: patch: fixes of shown words and output, no new behaviour.
- Parent plan: [20261211-0342-team-cli-admin](20261211-0342-team-cli-admin.md).

## Goal

The QA walk passed with rough edges: a tool's printed output showed raw colour codes and Node and proxy warnings; the
check result's heading always said "right after it was added", even after a later Test; the Korean button read "시험";
the Connected apps search box stood above the add page where it does nothing; the card wrote "{name} 님이" with a space
where the app writes "{name}님이".

## Scope

In:
1. `run.ts`: strip ANSI escape sequences from a run's output once, where it is cleaned (so the admin's Test and the AI
   both get plain text), and drop Node's process warnings (`(node:N) [CODE] Warning: …` and its "Use `node
   --trace-warnings`" line) and wrangler's "Proxy environment variables detected" warning. The tool environment sets
   `NODE_NO_WARNINGS=1`, `FORCE_COLOR=0`, `NO_COLOR=1`.
2. The tool page shows one check result at a time, under "Last used", with its own heading: after the add, after a new
   token, or a Test click (six languages).
3. Korean "시험" becomes "테스트"; the other languages' words read again.
4. The Connected apps search box is hidden on the CLI tools' add page and tool pages (it led back to the list).
5. The card's Korean "{name} 님이 추가" becomes "{name}님이 추가", as the app's other strings.
6. A test with a real guest in a shared chat's audience: team_cli is not offered and a call is refused.

Out: anything else.

## Steps

The six items above, with unit tests for 1, 5 and 6, the web e2e spec for 2 and 4.

## Decisions

None.

## Risks

Output cleaning must never undo the hiding of the token: ANSI codes are stripped before the token values are replaced.

## Tests

`bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`; team-cli unit tests (Bun 1.3.12), ask-registry, the
web i18n test, the web e2e `admin-team-cli.spec.ts`.

## Result

Filled in at the end.
