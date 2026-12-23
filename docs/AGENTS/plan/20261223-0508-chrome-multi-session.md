# Trina AX in Chrome: several AI sessions on one profile never take each other's tabs

- Date (UTC): 2026-12-23 05:08
- Branch: `fix/chrome-multi-session`
- Status: done
- Where: `chrome-extension/` (extension `src/runs.ts`, the local program `local/src/mcp.ts`, `local/src/host.ts`,
  `local/src/tools.ts`), `shared/src/chrome-local.ts`. Why: the run and window rules of the extension and its local
  program live there (docs/REPOSITORY-RULES.md).
- Version impact: patch (extension and local program 0.20.2 -> 0.20.3): a fix of how runs share one profile; the
  frames between the extension, the helper and the server do not change (0.19.1 and 0.20.2 keep working with it).

## Goal

Owner report (12-23): "한 프로필을 3개 세션이 쓰니깐 서로가 서로꺼를 뺏고 있는데?" Several AI sessions that use one
Chrome profile at once take each other's tabs. Each session should work in its own window and tab group, see and act
on its own tabs only, and a new session must never take a working session's tabs (as Claude in Chrome: each session
in its own tab group).

## What takes the tabs (found)

1. **One MCP connection = one run.** The local MCP server gives its whole process one run id and one turn
   (`mcp.ts` `runId`, `turnId`). Claude Code runs its sub-agents over the parent's connection (checked 2026-12-23 with a
   probe MCP server and `claude -p`: two parallel sub-agents' calls arrived on the one connection, `_meta` carries only
   `claudecode/toolUseId`); the Claude app serves all its chats from one MCP process. So parallel agents share one tab
   group and one "tab this turn used last" (`runs.ts` `lastTabs[turnId]`): agent B's `navigate` without a tabId
   navigates agent A's tab, `tabs_context` lists A's tabs to B, B may close them.
2. **An idle working session's window is given away.** When a profile's windows are all taken (4 for local apps), a
   new run takes the window of a run idle 15 s (`RUN_YIELD_MS`), a session that is only thinking between two steps.
   Its tabs close; it opens a new window on its next call and takes someone else's: they take turns taking.
3. **Calls at once made a window each.** Several calls of one run that had no window yet each opened a window; the run
   kept the last, the other windows and tabs were nobody's (found by the repro test).
4. **A run id is not bound to its session in the helper.** `host.ts admitFromSession` lets any session send calls for
   any `mcp:local:` run id: one session that knows another's id would see and drive its tabs (ids are random, but
   nothing enforces it).

Separate sessions (each its own MCP process) were otherwise isolated: other runs' tab ids are "no such tab".

## Scope

In:
- Local MCP: a `task` argument on every browser tool. Agents working at once in one session (sub-agents, the Claude
  app's chats) each pass their own; each task is a run of its own (own window, tab group, turn, idle timers, stop).
  Without it: the session's one run, as before. The tool descriptions and the skill say when to pass it.
- Extension: a window is given to another run only from a run whose app or server said its work ended (`finished`),
  never from a working run because it was quiet for 15 s. A new run waits (`RUN_SLOT.waitMs`) and then hears busy.
- `LOCAL_RUNS_MAX` 4 -> 6 (a session with a few parallel agents; all runs still at most `MAX_RUNS` 8).
- Helper: a run id belongs to the session that used it first; another session's call for it is answered with an error
  at once, its `run.end` dropped. Security property, tested.
- Tests: three sessions at once against the real helper and the extension's run/call code (fake chrome.*): separate
  sessions, and three agents of one session with and without `task`; the eviction case.

Out:
- The team server's MCP (`server/src/connectors/remote-mcp/browser.ts`) has the same one-run-per-session shape for
  sub-agents, and calls without an Mcp-Session-Id share one run per connection. Follow-up (needs the same `task`
  argument there and a server release).

## Steps

1. Repro tests on fresh dev (fail where they show taking).
2. `mcp.ts` workspaces per task; `tools.ts` / `skill-text.ts` words; `host.ts` run owner; `runs.ts` reclaim rule;
   `LOCAL_RUNS_MAX`.
3. Update the tests that relied on the 15 s yield. Version bump, changes note.

## Decisions

`docs/decisions/20261223-chrome-runs-per-task.md`: one run per task of an MCP session; a working run's window is never
given away.

## Risks

- A profile full of working runs now says busy after 45 s instead of taking an idle one's window.
- Older extensions (0.19.1, 0.20.2) still yield after 15 s and cap local runs at 4; a newer program's `task` works with
  them (more runs, each its own).

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/chrome-ext-*.test.ts`, `tests/unit/chrome-local-*.test.ts`,
`tests/unit/chrome-link.test.ts`, `tests/unit/chrome-ext-link.test.ts`, protocol fixtures.

## Result

Built as planned, plus the one-window-per-run fix (found by the repro). On origin/dev 5 cases of
`tests/unit/chrome-multi-session.test.ts` fail (tasks see each other's tabs, three windows for one run, another
session's run id answered ok, a working session's window taken); all pass here. `chrome-ext-stop.test.ts` cases that
relied on the 15 s yield now use finished runs. PR: https://github.com/trina-app/trina-ax/pull/1565
