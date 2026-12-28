# Trina AX in Chrome: a long call never ends its own run; a cancelled window opening lets the next call try

- Date (UTC): 2026-12-23 08:54
- Branch: `fix/chrome-run-idle-during-call`
- Status: done
- Where: `chrome-extension/local/src/mcp.ts`, `chrome-extension/local/src/host.ts`, `chrome-extension/src/runs.ts`.
  Why: the local MCP's idle end, the helper's run ownership and the extension's window opening live there.
- Version impact: patch (extension and local program 0.20.3 -> 0.20.4: 0.20.3 is on dev now, and chrome:check wants a higher version for any change against dev; nothing tagged): two
  fixes, no frame changes.

## Goal

Review of #1565 (LOW, two):

1. The local MCP arms a task's idle timers when a call starts. A call longer than 120 s (one waiting for the person to
   allow a site may take up to 6 min) sends `run.end` close for its own run while it runs; the helper (since #1565)
   frees the id, the extension ignores the close (busy). If the MCP process then dies, the helper's close on the
   socket no longer names that run: its window holds a local slot for up to 10 min.
2. When the call that opens a run's window is cancelled, the calls waiting for that window get its error
   (PROFILE_BUSY / LOCAL_BUSY / the cancel) instead of opening it themselves.

## Scope

In:
- `mcp.ts`: no idle timer runs while a call of that run is running; they are armed when its last running call returns.
- `host.ts`: a `run.end` close for a run the session still has a call open on is dropped (defence in depth: an older
  MCP still arms timers at call start).
- `runs.ts`: a call stopped while it waits for a slot says so (`WINDOW_WAIT_STOPPED`), not "busy"; a waiter takes the opener's error only when it is the profile being busy for the full wait; any other
  failure (cancel, a run ended, Chrome) lets the waiter try opening itself.
- Tests for each in `tests/unit/chrome-multi-session.test.ts`.

Out: nothing else.

## Steps

1. Plan (this commit). 2. The three fixes and tests. 3. Version 0.20.4 (chrome:bump patch), changes note.

## Decisions

None new (follows docs/decisions/20261223-chrome-runs-per-task.md).

## Risks

A call that hangs forever keeps its run from ending by idle: the call's own timeout (CHROME_LOCAL_CALL_MS + 5 s) ends
it, then the timers arm.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/chrome-*.test.ts`, `tests/unit/e-desktop-chrome-local.test.ts`.

## Result

Built as planned. The three new tests in `tests/unit/chrome-multi-session.test.ts` fail without the fix and pass with it.
