# The AI's terminal run waits for a slow shell to show the line

- Date (UTC): 2026-12-03 16:53
- Branch: `fix/terminal-slow-shell-echo`
- Status: done
- Where: desktop (`desktop/src/main/terminal.ts`). Why: the desktop app owns the terminal (see docs/REPOSITORY-RULES.md)
- Version impact: patch (a run that worked is now reported as started instead of "may not have run")

## Goal

Found in the signed-in Windows run of 2026-12-03 (Always allow on Windows PowerShell, #1017): the first AI tab after
the app starts runs Windows PowerShell 5.1 cold, which takes longer than the 4 s + 5 s the run waits. The line is typed
and runs, but the result says "Typed into new tab t2, but the shell did not show the line back, so it may not have
run" with an empty screen. A terminal_read 15 s later showed it ran. It happened twice in a row, after each app restart.
The AI then tells the person it cannot confirm the run.

## Scope

In: after typing the line, keep waiting for the shell to show it back, up to 20 s more, while the tab is alive; then
collect the output as before. A shell that shows the line at once (macOS, Linux, a warm PowerShell) is unchanged.
Out: the prompt wait before typing (ConPTY keeps typed input until the shell reads it).

## Steps

1. This plan.
2. `aiRun`: a bounded wait for the echo (`echoedLine`) after the first settle.
3. Unit test: a fake helper that shows the line back only after 6 s; the run reports "Started".
4. `changes/terminal-slow-shell-echo.md`; typecheck, unit tests, check:prepush; the Windows run again.

## Decisions

none

## Risks

A line that never shows (a full-screen program, a shell that does not echo) now waits up to 20 s more before the
result goes back; the server waits 4 minutes for a call, so nothing times out.

## Tests

`tests/unit/e-terminal-tabs.test.ts`, `bun run typecheck`, `bun run check:prepush`; the signed-in Windows run.

## Result

Built as planned: `ECHO_WAIT_MS` (20 s) in `desktop/src/main/terminal.ts`. The new unit test fails without it (a
helper that shows the line after 12 s gets "may not have run") and passes with it. On the Windows QA PC, the same
signed-in run after an app restart now answers "Started in new tab t2 ..." for the first AI tab (before: "Typed into
new tab t2, but the shell did not show the line back").
