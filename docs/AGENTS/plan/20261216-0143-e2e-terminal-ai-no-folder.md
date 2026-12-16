# Desktop e2e: the no-folder run test reads terminal.json only when there is one

- Date (UTC): 2026-12-16 01:43
- Branch: `fix/e2e-terminal-ai-no-folder`
- Status: done
- Where: `desktop/e2e/terminal-ai.spec.ts`. Why: Desktop e2e has been red on `dev` since #1514 (see docs/REPOSITORY-RULES.md)
- Version impact: none, only a test changes

## Goal

Desktop e2e (Linux and macOS) is green again, so a red run means a real break. Nothing changes for users.

## Cause

Until #1514 the first run of a chat with no folder asked for one, and picking it wrote `terminal.json`. #1514
(bba576e4f5) removed that question and made the test check after a declined run that nothing was linked, by reading
`terminal.json`. The app writes that file only when a setting changes (`TerminalHost.write`), so in a new user data
folder it is not there yet: ENOENT, on every run and on both systems. The product is right: a declined run in the home
folder has nothing to save.

## Scope

In: the test reads the linked folders through one helper where no file means no linked folder. A file that is there must
still parse and hold `projects`; the check that nothing was linked stays.
Out: product code; the advisory status of the Desktop jobs; the separate `downloads.spec.ts` failures on macOS.

## Steps

1. Add the helper and use it for the check after the declined run and for the poll after a folder is linked.
2. Run the Desktop jobs on the PR: the steps after the failing line have never run since #1514.

## Decisions

none

## Risks

Steps later in the same test may hide another failure. The PR's own Desktop jobs show it.

## Tests

`bun run typecheck`, `bun run check:prepush`, Desktop e2e (Linux, subset) and Desktop e2e (macOS) on the PR.

## Result

Built as planned: https://github.com/trina-app/trina-ax/pull/1523. Desktop e2e (Linux, subset) passed on the first
attempt (69 passed, 3 skipped, run 49696131089), with the steps after the old failing line. macOS: the PR's own job.
