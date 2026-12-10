# The AI's terminal result says when the user approved the run

- Date (UTC): 2026-12-03 17:03
- Branch: `fix/terminal-approved-wording`
- Status: done
- Where: desktop (`desktop/src/main/terminal.ts`). Why: the desktop app answers the terminal tools (see docs/REPOSITORY-RULES.md)
- Version impact: patch (clearer tool result text for the AI; nothing the person sees changes)

## Goal

Found in the signed-in Windows run of 2026-12-03: a run the person clicked (Run, or Always allow) returned only
"Started in new tab t3 ...", and the AI told the person "it ran without a question". The result now says so: "The
user approved it." or "The user approved it and allowed it for good (<rules>)." on every system.

## Scope

In: the `terminal_run` result text after a click on the bar. Out: the audit row (it already has no `rule` for a click
and `added` for Always allow).

## Steps

1. This plan. 2. The words in `aiRun`. 3. Unit tests in `tests/unit/e-terminal-tabs.test.ts`. 4. Changes note, checks.

## Decisions

none

## Risks

none (text only; the server passes it to the AI as is)

## Tests

`tests/unit/e-terminal-tabs.test.ts`, `bun run typecheck`, `bun run check:prepush`.

## Result

As planned.
